// Host rules (SPEC 6.2, 7, 8) driven the way the game drives them: messages in, a fake clock, a recording Net.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Host } from '../../src/host/host.js';
import { VERSION, TICK_HZ, NET, RULES, WEAPONS, GADGETS, MODES, DROPS, LINES, STREAKS, EYE, HEAD_Y, MOVE_R, BOOSTS, MARKS, gunAt,
  BOSS_EVERY, BOSSES, bossOf, PERKS, PERK_IDS, PICK_S, SPACES, WEAPON_IDS, GUN_IDS, CHANCE, WAVE_HP, SHIELD_PEN, zoneMul, botDmg, botHead, BLADE, BODY_R, ZONES, isReadyName } from '../../src/core/const.js';
import * as Arena from '../../src/core/arena.js';
import * as U from '../../src/core/util.js';

const STEP = 1 / TICK_HZ, H = Host.H;
const near = (a, b, eps = 0.011) => Math.abs(a - b) <= eps;
const SNAP_FIELDS = ['id', 'name', 'team', 'bot', 'skin', 'beam', 'mk', 'w', 'x', 'z', 'yaw', 'pitch', 'ads', 'hp', 'alive', 'guard', 'shield', 'over', 'energy',
  'k', 'd', 'a', 'score', 'streak', 'lives', 'away', 'acc', 'at'];
/** SPEC 13.3 / 13.4: only a boss carries boss, only a record whose full health is not RULES.hp carries hpMax, only an upgrade target carries perk. */
const SNAP_MAY = ['boss', 'hpMax', 'perk', 'dark', 'see', 'still'];
const WAVE_FIELDS = ['n', 'left', 'next', 'boss', 'perks', 'pick', 'chance'];

// SPEC section 7, checked on every message the host sends in every test below.
const MSG = { welcome: ['id', 'ver', 'set', 'phase', 'hid'], kick: ['why'], hostbye: [], lobby: ['set', 'players', 'canStart', 'why'],
  wear: ['of'], phase: ['phase', 'n', 'set', 'countdown', 'origin'], snap: ['at', 'left', 'players', 'ents', 'score'], ev: ['e'], end: ['n', 'result'] };
/** Fields a message may carry on top: phase.boosts is only in the copy for a player whose boost receipt the host holds. */
const MSG_MAY = { phase: ['boosts', 'wait'], wear: ['w', 'was'] };
const EV = {
  shot: { must: ['by', 'w', 'o', 'd', 'len', 'n', 'hits'] }, dmg: { must: ['to', 'by', 'amt', 'src', 'zone', 'hp', 'absorbed'] },
  kill: { must: ['by', 'to', 'src', 'head', 'streak', 'assists', 'first'] }, spawn: { must: ['id', 'x', 'z', 'yaw'] },
  reload: { must: ['by', 'w', 'dur'] }, swap: { must: ['by', 'w'] }, swing: { must: ['by', 'heavy', 'hit'] },
  gadget: { must: ['by', 'g'], may: ['from', 'to', 'dur', 'd', 'speed', 'maxT', 'fuse', 'id'] },
  boom: { must: ['kind', 'p', 'r'] }, blind: { must: ['id', 'dur'] }, turret: { must: ['op', 'id'], may: ['to', 'hit'] },
  drop: { must: ['op', 'id', 'kind', 'x', 'z'], may: ['eta', 'by'] }, zone: { must: ['op', 'team', 'x', 'z'] },
  wave: { must: ['n', 'count', 'boss'] }, say: { must: ['line', 'to'] }, energy: { must: ['id', 'amt', 'why'] }, toast: { must: ['text', 'to'], may: ['who', 'left', 'id'] },
  near: { must: ['by', 'to', 'off'] }, perk: { must: ['op'], may: ['ids', 'id', 'by', 'at'] }, chance: { must: ['op'], may: ['secs'] },
};
const SET_FIELDS = ['mode', 'mins', 'world', 'botCount', 'botLevel', 'hit', 'space', 'fair', 'lives'];
const LOBBY_ROW = ['id', 'name', 'team', 'bot', 'host', 'fix', 'cam', 'find', 'aim', 'level', 'skin', 'beam', 'mk'];
const seen = { msg: new Set(), ev: new Set(), line: new Set() };
const perkIds = new Set();                   // ids of upgrade targets of the session under test (cleared by boot)
const dec = (v, n, what) => assert.ok(Number.isFinite(v) && Math.abs(v * 10 ** n - Math.round(v * 10 ** n)) < 1e-6, what + ' has at most ' + n + ' decimals: ' + v);
const sameKeys = (o, keys, what) => assert.deepEqual(Object.keys(o).sort(), keys.slice().sort(), what);
const vec = (a, what) => { assert.ok(Array.isArray(a) && a.length === 3, what + ' is [x, y, z]'); a.forEach((v) => dec(v, 2, what)); };

/** Every message must survive JSON unchanged (no NaN, Infinity, undefined, Map) and follow the protocol. */
function wire(m) {
  const copy = JSON.parse(JSON.stringify(m));
  assert.deepEqual(copy, m, 'message is wire-clean: ' + m.t);
  assert.ok(MSG[m.t], 'known message type: ' + m.t);
  sameKeys(Object.fromEntries(Object.entries(m).filter(([k]) => !(MSG_MAY[m.t] || []).includes(k))), ['t', ...MSG[m.t]], m.t + ' fields');
  if (m.n !== undefined) assert.ok(Number.isInteger(m.n) && m.n >= 0, 'the match number is a whole number');
  if (m.boosts !== undefined) assert.ok(Array.isArray(m.boosts) && m.boosts.length <= 2 && m.boosts.every((id) => typeof BOOSTS[id] === 'object'), 'boosts are known ids, two at most');
  seen.msg.add(m.t);
  if (m.set) { const { free, ...rest } = m.set; sameKeys(rest, SET_FIELDS, 'set fields'); assert.ok(free === undefined || free === true, 'the range for trying things says so'); }
  if (m.t === 'snap') {
    dec(m.left, 1, 'left'); assert.ok(Number.isInteger(m.at) && m.players.every((p) => Number.isInteger(p.at) && p.at <= m.at + 67), 'the time of the match and of every pose in whole ms');
    for (const p of m.players) { sameKeys(Object.fromEntries(Object.entries(p).filter(([k]) => !SNAP_MAY.includes(k))), SNAP_FIELDS, 'snapshot player fields'); assert.ok([1, 2, 3].includes(p.mk) && typeof p.beam === 'string', 'a mark and a beam'); dec(p.x, 2, 'x'); dec(p.z, 2, 'z'); dec(p.yaw, 1, 'yaw'); dec(p.pitch, 1, 'pitch'); assert.ok(Number.isInteger(p.hp) && p.hp >= 0 && Number.isInteger(p.shield) && Number.isInteger(p.energy), 'whole numbers in a snapshot');
      if ('boss' in p) assert.ok(bossOf(p.boss) && p.bot === 3 && p.hpMax > RULES.hp && p.name === bossOf(p.boss).name.toUpperCase(), 'a boss: a known id, an Elite, its own health and name');
      if ('perk' in p) assert.ok(PERK_IDS.includes(p.perk) && p.bot === 1 && p.hpMax === 1 && p.hp <= 1 && p.name === PERKS[p.perk].name.toUpperCase(), 'an upgrade target');
      if ('hpMax' in p) assert.ok(Number.isInteger(p.hpMax) && p.hpMax !== RULES.hp && ('boss' in p || 'perk' in p || (p.bot && p.hpMax === WAVE_HP)), 'hpMax only where full health is not RULES.hp');
      assert.ok(Number.isInteger(p.lives) && p.lives >= 0 && p.lives <= MODES.horde.lives, 'lives');
      assert.ok(p.acc === null || (Number.isInteger(p.acc) && p.acc >= 0 && p.acc <= 150), 'acc is metres, or null for a position nobody knows: ' + p.acc); }
    sameKeys(m.ents, ['turrets', 'drops', 'zone', 'wave'], 'ents');
    for (const u of m.ents.turrets) sameKeys(u, ['id', 'owner', 'team', 'x', 'z', 'yaw', 'hp'], 'turret entity');
    for (const d of m.ents.drops) { sameKeys(d, ['id', 'kind', 'x', 'z', 'state'], 'drop entity'); assert.ok(d.state === 'falling' || d.state === 'ground'); }
    if (m.ents.zone) sameKeys(m.ents.zone, ['x', 'z', 'r', 'owner', 'cap', 'prog', 'contested'], 'zone entity');
    if (m.ents.wave) {
      const w = m.ents.wave;
      sameKeys(w, WAVE_FIELDS, 'wave entity'); sameKeys(w.perks, PERK_IDS, 'every upgrade has a count');
      for (const id of PERK_IDS) assert.ok(Number.isInteger(w.perks[id]) && w.perks[id] >= 0 && w.perks[id] <= PERKS[id].max, 'stacks of ' + id);
      dec(w.pick, 1, 'pick'); assert.ok(w.pick >= 0 && w.pick <= PICK_S);
      dec(w.chance, 1, 'chance'); assert.ok(w.chance >= 0 && w.chance <= CHANCE.hold);
      const boss = m.players.find((p) => p.boss && p.alive), targets = m.players.filter((p) => p.perk);
      assert.equal(w.boss, boss ? boss.id : null, 'wave.boss is the living boss');
      assert.equal(targets.length > 0, w.pick > 0, 'upgrade targets stand exactly while the pick runs');
      assert.ok(Number.isInteger(w.left) && w.left >= m.players.filter((p) => p.bot && p.alive && !p.perk).length, 'left counts the drones on the field and at the gate, never a target');
    }
    sameKeys(m.score, ['1', '2'], 'score');
  }
  if (m.t === 'lobby') for (const r of m.players) sameKeys(r, LOBBY_ROW, 'lobby row');
  if (m.t === 'phase') assert.ok(['countdown', 'play', 'lobby'].includes(m.phase));
  if (m.t === 'ev') for (const e of m.e) {
    const def = EV[e.k];
    assert.ok(def, 'known event kind: ' + e.k);
    seen.ev.add(e.k);
    const keys = Object.keys(e).filter((k) => k !== 'k');
    for (const k of def.must) assert.ok(keys.includes(k), e.k + ' carries ' + k);
    for (const k of keys) assert.ok(def.must.includes(k) || (def.may || []).includes(k), e.k + ' has no field ' + k);
    if (e.k === 'say') { assert.ok(typeof LINES[e.line] === 'string', 'announcer line exists: ' + e.line); seen.line.add(e.line); assert.ok(e.to === null || typeof e.to === 'string'); }
    if (e.k === 'shot') { vec(e.o, 'shot.o'); e.d.forEach((v) => dec(v, 4, 'shot.d')); dec(e.len, 2, 'len'); for (const h of e.hits) { vec(h.p, 'hit.p'); assert.ok((typeof h.id === 'string') !== (typeof h.turret === 'string')); } }
    if (e.k === 'reload') { dec(e.dur, 2, 'reload.dur'); assert.ok(e.dur > 0); }
    if (e.k === 'spawn') { dec(e.x, 2, 'spawn.x'); dec(e.z, 2, 'spawn.z'); dec(e.yaw, 1, 'spawn.yaw'); }
    if (e.k === 'boom') { vec(e.p, 'boom.p'); assert.ok(['nade', 'rocket', 'strike', 'flash', 'turret'].includes(e.kind)); }
    if (e.k === 'gadget') for (const k of ['from', 'to']) if (e[k]) vec(e[k], 'gadget.' + k);
    if (e.k === 'dmg') assert.ok(Number.isInteger(e.amt) && e.amt >= 1 && Number.isInteger(e.hp) && Number.isInteger(e.absorbed), 'whole numbers in dmg');
    if (e.k === 'kill') assert.ok(Array.isArray(e.assists) && typeof e.head === 'boolean' && typeof e.first === 'boolean');
    if (e.k === 'wave') assert.ok(e.boss === null ? e.n % BOSS_EVERY !== 0 : e.n % BOSS_EVERY === 0 && !!bossOf(e.boss), 'a boss id on every fifth wave, null otherwise');
    if (e.k === 'perk') {
      sameKeys(e, { offer: ['k', 'op', 'ids'], take: ['k', 'op', 'id', 'by', 'at'], gone: ['k', 'op'] }[e.op] || [], 'perk ' + e.op);
      if (e.op === 'take') { vec(e.at, 'perk.at'); assert.ok(PERK_IDS.includes(e.id) && typeof e.by === 'string'); }
      if (e.op === 'offer') assert.ok(e.ids.length >= 1 && e.ids.length <= 3 && e.ids.every((id) => typeof id === 'string'));
    }
    if (e.k === 'chance') sameKeys(e, { offer: ['k', 'op', 'secs'], take: ['k', 'op'], gone: ['k', 'op'] }[e.op] || [], 'chance ' + e.op);
    for (const id of [e.to, e.by]) if (e.k === 'dmg' || e.k === 'kill') assert.equal(perkIds.has(id), false, 'an upgrade target is never part of a dmg or kill event');
  }
  if (m.t === 'snap') for (const p of m.players) if (p.perk) perkIds.add(p.id);
  if (m.t === 'end') {
    sameKeys(m.result, ['mode', 'reason', 'winner', 'teamScore', 'waves', 'bosses', 'secs', 'board'], 'result');
    assert.ok(['time', 'limit', 'wiped', 'left', 'last', 'quit'].includes(m.result.reason));
    assert.ok(Number.isInteger(m.result.secs) && m.result.secs >= 0 && Number.isInteger(m.result.bosses) && m.result.bosses >= 0, 'whole seconds, whole bosses');
    // winner.ids: only on a free-for-all draw, the players who share the top (everyone below them lost)
    sameKeys(Object.fromEntries(Object.entries(m.result.winner).filter(([k]) => k !== 'ids')), ['team', 'id', 'draw'], 'winner');
    if ('ids' in m.result.winner) assert.ok(m.result.winner.draw && !MODES[m.result.mode].teams && m.result.winner.ids.length > 1 && m.result.winner.ids.every((id) => m.result.board.some((r) => r.id === id)), 'ids name the tied players of a free-for-all draw');
    for (const r of m.result.board) {
      sameKeys(r, ['id', 'name', 'team', 'bot', 'k', 'd', 'a', 'score', 'heads', 'shots', 'hits', 'dmg', 'best', 'obj', 'out', 'w', 'secs', 'waves', 'bosses', 'awards'], 'board row');
      assert.ok(typeof r.out === 'boolean' && WEAPON_IDS.includes(r.w), 'out is a flag, w a blaster');
      assert.ok(Number.isInteger(r.secs) && r.secs >= 0 && r.secs <= m.result.secs, 'a row was there for whole seconds, never longer than the match');
      assert.ok(Number.isInteger(r.waves) && r.waves >= 0 && r.waves <= m.result.waves && Number.isInteger(r.bosses) && r.bosses >= 0 && r.bosses <= m.result.bosses, 'a row has its share of the waves and bosses');
    }
  }
  return copy;
}
/** Test-only blockers. The range is open for good (ARENA.boxes stays empty: real things are the cover), but the rules
 *  still respect solid things, and the host takes its geometry from ctx.Arena. So a test can stand a wall on the range:
 *  the real arena with these boxes {x, z (centre), w, d, h} added to rays, sight lines and collisions. */
function walled(boxes) {
  const slab = (b, ox, oy, oz, dx, dy, dz, max) => {
    let t0 = 0, t1 = max, axis = -1, sign = 0;
    const axes = [[ox, dx, b.x - b.w / 2, b.x + b.w / 2], [oy, dy, 0, b.h], [oz, dz, b.z - b.d / 2, b.z + b.d / 2]];
    for (let i = 0; i < 3; i++) {
      const [o, d, lo, hi] = axes[i];
      if (Math.abs(d) < 1e-9) { if (o < lo || o > hi) return null; continue; }
      let a = (lo - o) / d, c = (hi - o) / d, sg = -1;
      if (a > c) { const q = a; a = c; c = q; sg = 1; }
      if (a > t0) { t0 = a; axis = i; sign = sg; }
      if (c < t1) t1 = c;
      if (t0 > t1) return null;
    }
    return { t: t0, axis, sign };
  };
  const ray = (world, ox, oy, oz, dx, dy, dz, max = 200) => {
    const out = Arena.ray(world, ox, oy, oz, dx, dy, dz, max);
    if (world !== 'sim') return out;
    for (const b of boxes) {
      const h = slab(b, ox, oy, oz, dx, dy, dz, out.t);
      if (!h || h.t >= out.t) continue;
      out.t = h.t; out.kind = 'box'; out.box = b;
      out.nx = h.axis === 0 ? h.sign : 0; out.ny = h.axis === 1 ? h.sign : h.axis === -1 ? 1 : 0; out.nz = h.axis === 2 ? h.sign : 0;
    }
    return out;
  };
  const los = (world, ax, ay, az, bx, by, bz) => {
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    return world !== 'sim' || len < 0.05 || ray(world, ax, ay, az, dx / len, dy / len, dz / len, len).kind !== 'box';
  };
  const canSee = (world, ax, az, bx, bz) => los(world, ax, EYE, az, bx, 1.1, bz) || los(world, ax, EYE, az, bx, EYE, bz);
  const inside = (b, x, z, r) => { const cx = U.clamp(x, b.x - b.w / 2, b.x + b.w / 2), cz = U.clamp(z, b.z - b.d / 2, b.z + b.d / 2); return (x - cx) ** 2 + (z - cz) ** 2 < r * r; };
  const blocked = (world, x, z, r = MOVE_R) => Arena.blocked(world, x, z, r) || (world === 'sim' && boxes.some((b) => inside(b, x, z, r)));
  const collide = (world, x, z, r = MOVE_R) => {
    if (world !== 'sim') return { x, z };
    for (let it = 0; it < 3; it++) {
      for (const b of boxes) {
        if (!inside(b, x, z, r)) continue;
        const hx = b.w / 2, hz = b.d / 2, cx = U.clamp(x, b.x - hx, b.x + hx), cz = U.clamp(z, b.z - hz, b.z + hz), d = Math.hypot(x - cx, z - cz);
        if (d > 1e-6) { x += (x - cx) * (r - d) / d; z += (z - cz) * (r - d) / d; continue; }
        if (hx - Math.abs(x - b.x) < hz - Math.abs(z - b.z)) x = b.x + (x >= b.x ? 1 : -1) * (hx + r); else z = b.z + (z >= b.z ? 1 : -1) * (hz + r);
      }
      const c = Arena.collide(world, x, z, r); x = c.x; z = c.z;
    }
    return { x, z };
  };
  return { ...Arena, ray, los, canSee, blocked, collide };
}
/** The wall the cover tests stand on the range: 12.2 m long, 2.5 m thick, 2.6 m high, its south face 3.95 m north of the middle. */
const WALL = { x: 0, z: -5.2, w: 12.2, d: 2.5, h: 2.6 };
const WALLED = walled([WALL]);
let standing = null;                         // the arena handed to the next boot(): null = the open range
/** A test that runs with the test wall standing. */
const wallTest = (name, fn) => test(name, () => { standing = WALLED; try { fn(); } finally { standing = null; } });

function boot({ role = 'host', set = {}, seed = '1', hello = 'Ann', test = false } = {}) {
  if (Host.active) Host.close();             // the previous test's session ends on its own Net and Bots
  perkIds.clear();
  const sent = [];
  const Net = { role, id: 'host', toAll(m) { sent.push({ to: '*', m: wire(m) }); }, to(id, m) { sent.push({ to: id, m: wire(m) }); } };
  const Bots = { api: null, made: [], removed: [], ticks: [], resets: 0, onTick: null,
    init(ctx, api) { this.ctx = ctx; this.api = api; }, create(p) { this.made.push(p.id); p.ai = { born: H.now }; },
    remove(p) { this.removed.push(p.id); }, tick(dt, now) { this.ticks.push([dt, now]); if (this.onTick) this.onTick(dt, now); }, reset() { this.resets++; } };
  const ctx = { G: { paused: false, test }, mods: { Net, Bots }, query: new URLSearchParams(seed === null ? '' : 'seed=' + seed) };
  if (standing) ctx.Arena = standing;
  Host.init(ctx);
  Host.open(set);
  const T = { ctx, sent, bots: Bots, api: Bots.api, clock: 500, guests: [] };
  Host.update(T.clock);
  T.tick = (n = 1) => {
    for (let i = 0; i < n; i++) {
      for (const id of T.guests) if (H.players.has(id)) Host.onMessage(id, { t: 'in' });
      T.clock += STEP; Host.update(T.clock);
    }
  };
  T.run = (secs) => T.tick(Math.round(secs * TICK_HZ));
  T.clear = () => { sent.length = 0; };
  T.msgs = (t, to) => sent.filter((s) => s.m.t === t && (to === undefined || s.to === to)).map((s) => s.m);
  T.last = (t, to) => T.msgs(t, to).pop();
  T.ev = (k) => T.msgs('ev').flatMap((m) => m.e).filter((e) => !k || e.k === k);
  T.says = (line) => T.ev('say').filter((e) => e.line === line);
  T.p = (id) => H.players.get(id);
  T.join = (id, name, extra = {}) => {
    Host.onMessage(id, { t: 'hello', pid: 'pid-' + id + '-x', name, ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 4, ...extra });
    if (id !== 'host' && !T.guests.includes(id)) T.guests.push(id);
    return T.p(id);
  };
  T.put = (id, x, z, yaw = 0) => { const p = T.p(id); p.x = x; p.z = z; p.yaw = yaw; p.hold = null; p.hist.length = 0; return p; };
  /** Start and run through the countdown into play, spawn guards off, everyone parked far apart unless placed later. */
  T.begin = () => {
    assert.equal(Host.start(), true, 'match starts');
    T.run(H.playAt - H.now + 0.2);
    assert.equal(H.phase, 'play');
    for (const p of H.players.values()) p.guardUntil = 0;
    T.clear();
  };
  T.fire = (by, to, o = {}) => {
    const a = T.p(by), v = T.p(to), dist = U.dist2(a.x, a.z, v.x, v.z);
    Host.onMessage(by, { t: 'fire', w: o.w || a.w, yaw: o.yaw === undefined ? U.bearing(a.x, a.z, v.x, v.z) : o.yaw, pitch: 0,
      hits: Array.from({ length: o.n || 1 }, () => ({ id: to, zone: o.zone || 'body', dist: o.dist === undefined ? dist : o.dist })) });
  };
  /** One clean tag: the victim is left on its last point and shot once. */
  T.tag = (by, to, o = {}) => { T.p(to).hp = 1; T.p(to).shield = 0; T.p(by).tok = {}; T.p(by).tokAt = {}; T.fire(by, to, o); };
  if (hello) T.join('host', hello);
  return T;
}

// =====================================================================================================================
// Lobby
// =====================================================================================================================
test('hello is answered with welcome then lobby; the row carries the public profile', () => {
  const T = boot({ hello: null, set: { mode: 'ffa', mins: 5 } });
  assert.equal(Host.active, true);
  assert.equal(H.phase, 'lobby');
  T.join('host', '  Ann\u0007   Lee  ', { skin: 'frost', level: 7, slots: ['longshot', 'volt'], mk: [3, 2], beam: 'ice', use: ['armor'] });
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['host:welcome', '*:lobby']);
  const w = T.sent[0].m, l = T.sent[1].m;
  assert.deepEqual(w, { t: 'welcome', id: 'host', ver: VERSION, set: { mode: 'ffa', mins: 5, world: 'sim', botCount: 0, botLevel: 2, hit: 'both', space: 'yard', fair: false, lives: 0 }, phase: 'lobby', hid: 1 });
  assert.deepEqual(l.players, [{ id: 'host', name: 'Ann Lee', team: 0, bot: 0, host: true, fix: false, cam: null, find: null, aim: null, level: 7, skin: 'frost', beam: 'ice', mk: 3 }]);
  assert.deepEqual(Object.keys(l).sort(), ['canStart', 'players', 'set', 't', 'why']);
  assert.deepEqual(T.p('host').slots, ['longshot', 'volt']);
  assert.deepEqual([T.p('host').mk, T.p('host').beam, T.p('host').use], [[3, 2], 'ice', ['armor']], 'the loadout is kept on the record');
  assert.equal(T.p('host').w, 'longshot');
});

test('names are trimmed to 14 characters, defaulted and kept unique; bad loadouts fall back', () => {
  const T = boot();
  const a = T.join('g1', 'Ann'), b = T.join('g2', 'ann'), c = T.join('g3', ''), d = T.join('g4', 'A very long player name indeed');
  const e = T.join('g5', 'Zed', { slots: ['pulse', 'pulse'], skin: 'nope', level: 'x' }), f = T.join('g6', 42, { slots: ['pulse', 'laser'] });
  assert.equal(a.name, 'Ann 2');
  assert.equal(b.name, 'ann 3');
  assert.ok(isReadyName(c.name), 'no name: a friendly one (' + c.name + ')');
  assert.equal(d.name, 'A very long pl');
  assert.equal(d.name.length, 14);
  assert.deepEqual([e.slots, e.skin, e.level], [['pulse', 'scatter'], 'stock', 1]);
  assert.deepEqual([f.name, f.slots], ['42', ['pulse', 'scatter']]);
  assert.equal(e.host, false);
});

test('a client on another version is kicked and gets no record', () => {
  const T = boot();
  T.clear();
  Host.onMessage('g1', { t: 'hello', pid: 'pid-g1-xyz', name: 'Old', ver: '1.9' });
  Host.onMessage('g2', { t: 'hello', pid: 'pid-g2-xyz', name: 'None' });
  assert.equal(H.players.size, 1);
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['g1:kick', 'g2:kick']);
  assert.match(T.sent[0].m.why, /version 2\.1/);
  assert.match(T.sent[0].m.why, /Reload/);
});

test('the lobby holds RULES.maxPlayers including drones; the ninth is told it is full', () => {
  const T = boot();
  for (let i = 1; i <= 4; i++) T.join('g' + i, 'P' + i);
  assert.equal(Host.addBot(2), 'b1');
  assert.equal(Host.addBot(3), 'b2');
  assert.equal(Host.addBot(1), 'b3');
  assert.equal(H.players.size, RULES.maxPlayers);
  assert.equal(Host.addBot(1), null, 'no ninth seat for a drone');
  T.clear();
  Host.onMessage('g9', { t: 'hello', pid: 'pid-g9-xyz', name: 'Late', ver: VERSION });
  assert.equal(H.players.has('g9'), false);
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['g9:kick']);
  assert.match(T.sent[0].m.why, /full \(8 players\)/);
});

test('team modes: joiners balance the teams, the team message picks or toggles, each change is pushed', () => {
  const T = boot({ set: { mode: 'team' } });
  assert.equal(T.p('host').team, 1);
  assert.equal(T.join('g1', 'Bo').team, 2);
  assert.equal(T.join('g2', 'Cy').team, 1);
  assert.equal(T.join('g3', 'Di').team, 2);
  T.clear();
  Host.onMessage('g3', { t: 'team', team: 1 });
  assert.equal(T.p('g3').team, 1);
  Host.onMessage('g3', { t: 'team' });
  assert.equal(T.p('g3').team, 2, 'no team given: toggle');
  Host.onMessage('g3', { t: 'team', team: 7 });
  assert.equal(T.p('g3').team, 1, 'nonsense team: toggle');
  assert.equal(T.msgs('lobby').length, 3);
  assert.equal(T.last('lobby').players.find((r) => r.id === 'g3').team, 1);
  Host.setOption('mode', 'ffa');
  assert.deepEqual([...H.players.values()].map((p) => p.team), [0, 0, 0, 0]);
  T.clear();
  Host.onMessage('g3', { t: 'team', team: 2 });
  assert.equal(T.p('g3').team, 0, 'no teams in free for all');
  assert.equal(T.msgs('lobby').length, 0);
});

test('setOption validates every key, rebroadcasts the lobby and only works in the lobby', () => {
  const T = boot({ set: { mode: 'ffa' } });
  T.clear();
  const good = [['mode', 'zone'], ['mins', 8], ['world', 'ar'], ['botLevel', 3], ['hit', 'gps'], ['hit', 'cam'], ['space', 'room'], ['fair', true], ['lives', 1]];
  for (const [k, v] of good) assert.equal(Host.setOption(k, v), true, k);
  assert.equal(T.msgs('lobby').length, good.length);
  assert.deepEqual(T.last('lobby').set, { mode: 'zone', mins: 8, world: 'ar', botCount: 0, botLevel: 3, hit: 'cam', space: 'room', fair: true, lives: 1 });
  assert.equal(H.world, 'ar', 'api.H.world follows the setting');
  const bad = [['mode', 'ctf'], ['mins', 0], ['mins', 'soon'], ['world', 'moon'], ['botLevel', NaN], ['hit', 'psychic'], ['name', 'x'], ['__proto__', 1],
    ['space', 'moon'], ['space', 3], ['fair', 'yes'], ['fair', 1], ['fair', null], ['lives', 2], ['lives', 3], ['lives', -1], ['lives', '1'], ['lives', true], ['lives', null], ['lives', 0.5]];
  for (const [k, v] of bad) assert.equal(Host.setOption(k, v), false, k + '=' + v);
  assert.equal(T.msgs('lobby').length, good.length, 'rejected options are not broadcast');
  assert.equal(Host.setOption('botLevel', 9), true);
  assert.equal(H.set.botLevel, 3, 'clamped');
  Host.setOption('world', 'sim'); Host.setOption('mode', 'ffa'); Host.setOption('lives', 0); Host.addBot(1);
  T.begin();
  assert.equal(Host.setOption('mins', 3), false, 'not during a match');
  assert.equal(H.set.mins, 8);
});

test('addBot / removeBot: ids, skill clamp, team choice, Bots.create and Bots.remove, botCount follows online', () => {
  const T = boot({ set: { mode: 'team' } });
  assert.equal(Host.addBot(3, 1), 'b1');
  assert.equal(Host.addBot(9), 'b2');
  assert.equal(Host.addBot(), 'b3');
  const [b1, b2, b3] = ['b1', 'b2', 'b3'].map(T.p);
  assert.deepEqual([b1.bot, b1.team], [3, 1], 'asked team');
  assert.deepEqual([b2.bot, b2.team], [3, 2], 'clamped skill, smaller team');
  assert.deepEqual([b3.bot, b3.team], [2, 2], 'default skill is set.botLevel; Frost is still smaller (host + b1 on Ember)');
  assert.deepEqual(T.bots.made, ['b1', 'b2', 'b3']);
  assert.ok(b1.ai && b2.ai, 'the AI attached its state');
  assert.equal(new Set([b1.name, b2.name, b3.name, 'Ann']).size, 4, 'unique names');
  for (const b of [b1, b2, b3]) { assert.equal(b.slots.length, 2); assert.notEqual(b.slots[0], b.slots[1]); assert.ok(WEAPONS[b.slots[0]] && WEAPONS[b.slots[1]]); }
  assert.equal(H.set.botCount, 3);
  assert.deepEqual(T.last('lobby').players.map((r) => [r.id, r.bot, r.host]), [['host', 0, true], ['b1', 3, false], ['b2', 3, false], ['b3', 2, false]]);
  assert.equal(Host.removeBot('b1'), true);
  assert.equal(Host.removeBot(), true, 'no id: the last one added');
  assert.deepEqual(T.bots.removed, ['b1', 'b3']);
  assert.deepEqual([...H.players.keys()], ['host', 'b2']);
  assert.equal(Host.removeBot('host'), false, 'people are not drones');
  assert.equal(Host.removeBot('zz'), false);
  assert.equal(H.set.botCount, 1);
  assert.equal(Host.setOption('botCount', 4), true);
  assert.equal(lobbyBotCount(), 4);
  assert.equal(Host.setOption('botCount', 1), true);
  assert.equal(lobbyBotCount(), 1);
  Host.setOption('mode', 'horde');
  assert.equal(lobbyBotCount(), 0, 'Last Stand brings its own drones');
  assert.equal(Host.addBot(2), null);
  assert.equal(H.set.botCount, 0);
});
function lobbyBotCount() { return [...H.players.values()].filter((p) => p.bot).length; }

test('leaving: bye and a closed connection remove a guest at once; the host is never removed', () => {
  const T = boot();
  T.join('g1', 'Bo'); T.join('g2', 'Cy');
  T.clear();
  Host.onMessage('g1', { t: 'bye' });
  assert.equal(H.players.has('g1'), false);
  assert.deepEqual(T.last('lobby').players.map((r) => r.id), ['host', 'g2']);
  Host.onPeer('g2', 'open');
  assert.equal(H.players.has('g2'), true);
  Host.onPeer('g2', 'close');
  assert.equal(H.players.has('g2'), false);
  Host.onMessage('host', { t: 'bye' });
  Host.onPeer('host', 'close');
  assert.equal(H.players.has('host'), true);
  Host.onMessage('nobody', { t: 'in', x: 1, z: 1 });
  Host.onMessage('g1', null);
  Host.onMessage('g1', 'hello');
  assert.equal(H.players.size, 1);
});

test('silence: away after 15 s, dropped after 75 s; a host that slept does not blame its guests', () => {
  const T = boot();
  T.join('g1', 'Bo'); T.join('g2', 'Cy');
  T.guests = ['g2'];                         // g1 goes quiet
  T.run(14.5);
  assert.equal(T.p('g1').away, false);
  T.run(1);
  assert.equal(T.p('g1').away, true);
  assert.equal(T.p('g2').away, false);
  Host.onMessage('g1', { t: 'in' });
  assert.equal(T.p('g1').away, false, 'any message brings a player back');
  T.clock += 600; Host.update(T.clock);      // the host phone slept for ten minutes
  assert.equal(T.p('g1').away, false, 'the sleep is forgiven');
  assert.equal(H.players.has('g1'), true);
  T.run(74.5);
  assert.equal(H.players.has('g1'), true);
  T.run(1);
  assert.equal(H.players.has('g1'), false, 'dropped after 75 s');
  assert.equal(T.p('host').away, false);
  assert.deepEqual(T.last('lobby').players.map((r) => r.id), ['host', 'g2']);
});

test('rejoin by pid: a new connection takes over the old record, but never one that is still talking', () => {
  const T = boot({ set: { mode: 'team' } });
  const bo = T.join('g1', 'Bo');
  Host.onMessage('g1', { t: 'team', team: 1 });
  T.guests = [];
  T.run(3);                                  // the old connection has gone quiet
  Host.onMessage('g1b', { t: 'hello', pid: 'pid-g1-x', name: 'Bo', ver: VERSION });
  assert.equal(T.p('g1b'), bo, 'same record under the new id');
  assert.equal(H.players.has('g1'), false);
  assert.deepEqual([bo.id, bo.team], ['g1b', 1]);
  assert.equal(T.last('welcome', 'g1b').id, 'g1b');
  // a second device with a copied pid (two tabs of one browser) is its own player
  Host.onMessage('g1b', { t: 'in' });
  Host.onMessage('twin', { t: 'hello', pid: 'pid-g1-x', name: 'Bo', ver: VERSION });
  assert.equal(H.players.size, 3);
  assert.notEqual(T.p('twin'), bo);
  assert.equal(T.p('twin').name, 'Bo 2');
  // and nobody takes over the host by copying its pid
  Host.onMessage('thief', { t: 'hello', pid: 'pid-host-x', name: 'Mallory', ver: VERSION });
  assert.equal(T.p('host').name, 'Ann');
  assert.equal(T.p('host').host, true);
  assert.equal(T.p('thief').host, false);
});

test('canStart and why: alone online needs a drone or a friend; the lobby refreshes every 1.5 s', () => {
  const T = boot({ set: { mode: 'ffa' } });
  let l = T.last('lobby');
  assert.deepEqual([l.canStart, l.why], [false, 'Add a bot or invite a friend to start.']);
  assert.equal(Host.start(), false);
  assert.equal(H.phase, 'lobby');
  Host.addBot(1);
  l = T.last('lobby');
  assert.deepEqual([l.canStart, l.why], [true, '']);
  Host.removeBot();
  Host.setOption('mode', 'horde');
  assert.equal(T.last('lobby').canStart, true, 'Last Stand can be played alone');
  T.clear();
  T.run(6.2);
  assert.equal(T.msgs('lobby').length, 4, 'periodic refresh (every 23 ticks)');
  assert.equal(T.msgs('snap').length, 0, 'no snapshots in the lobby');
});

// =====================================================================================================================
// Solo practice (role 'solo') — the same path as an online host
// =====================================================================================================================
test('practice, free for all: start() adds set.botCount hostile drones and goes straight to the countdown', () => {
  const T = boot({ role: 'solo', set: { mode: 'ffa', mins: 3, botCount: 3, botLevel: 1 } });
  assert.equal(T.last('lobby').canStart, true, 'practice never waits for anyone');
  assert.equal(H.players.size, 1, 'no drones before start');
  T.clear();
  assert.equal(Host.start(), true);
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['*:phase', '*:snap', '*:ev'], 'phase, then the players, then their spawns');
  assert.deepEqual(T.sent[0].m, { t: 'phase', phase: 'countdown', n: 1, set: { mode: 'ffa', mins: 3, world: 'sim', botCount: 3, botLevel: 1, hit: 'both', space: 'yard', fair: false, lives: 0 }, countdown: RULES.countdown, origin: null });
  const ps = [...H.players.values()];
  assert.deepEqual(ps.map((p) => [p.id, p.bot, p.team]), [['host', 0, 0], ['b1', 1, 0], ['b2', 1, 0], ['b3', 1, 0]]);
  assert.deepEqual(T.bots.made, ['b1', 'b2', 'b3']);
  assert.deepEqual(T.sent[2].m.e.map((e) => e.k + ':' + e.id), ['spawn:host', 'spawn:b1', 'spawn:b2', 'spawn:b3']);
  for (const p of ps) {
    assert.equal(Arena.blocked('sim', p.x, p.z), false, 'free spawn');
    assert.ok(Arena.ARENA.spawns[0].some((s) => s.x === p.x && s.z === p.z), 'on a free-for-all spawn');
    for (const q of ps) if (q !== p) assert.ok(U.dist2(p.x, p.z, q.x, q.z) > 5, 'spread out');
    assert.equal(T.api.foes(p).length, 3, 'everyone is hostile');
  }
});

test('practice, team battle and hold the zone: teams come out even with the human on Ember', () => {
  for (const [mode, botCount, ember, frost] of [['team', 3, 2, 2], ['team', 1, 1, 1], ['zone', 5, 3, 3], ['team', 4, 3, 2], ['zone', 7, 4, 4]]) {
    const T = boot({ role: 'solo', set: { mode, botCount, botLevel: 3 } });
    assert.equal(Host.start(), true);
    const ps = [...H.players.values()], count = (t) => ps.filter((p) => p.team === t).length;
    assert.equal(ps.length, botCount + 1, mode + ' ' + botCount);
    assert.equal(T.p('host').team, 1, 'human on Ember');
    assert.deepEqual([count(1), count(2), count(0)], [ember, frost, 0], mode + ' ' + botCount);
    assert.ok(ps.filter((p) => p.bot).every((p) => p.bot === 3));
    for (const p of ps) assert.equal(p.x, p.team === 1 ? -29.5 : 29.5, 'own base');
    assert.equal(new Set(ps.map((p) => p.x + ':' + p.z)).size, ps.length, 'nobody shares a spawn');
  }
});

test('practice, last stand: no fill, three lives, the first wave walks in after the countdown', () => {
  const T = boot({ role: 'solo', set: { mode: 'horde', botCount: 5, botLevel: 2 } });
  assert.equal(Host.start(), true);
  assert.equal(H.players.size, 1, 'no lobby drones');
  const me = T.p('host');
  assert.deepEqual([me.team, me.lives, me.out], [0, MODES.horde.lives, false]);
  assert.ok(U.dist2(me.x, me.z, 0, 0) < 3, 'starts in the middle of the yard');
  T.run(RULES.countdown);
  assert.deepEqual(T.last('snap').ents.wave, { n: 0, left: 0, next: 2.9, boss: null, perks: { medic: 0, overclock: 0, plating: 0, siphon: 0 }, pick: 0, chance: 0 }, 'three seconds of calm, counting down');
  T.run(3.2);
  assert.deepEqual(T.ev('wave'), [{ k: 'wave', n: 1, count: 4, boss: null }]);
  assert.equal(T.says('wave').length, 1);
});

test('practice fill is capped by the seats, drones start on free ground and solo rematch restarts at once', () => {
  const T = boot({ role: 'solo', set: { mode: 'ffa', botCount: 99, botLevel: 2, mins: 3 } });
  assert.equal(H.set.botCount, RULES.maxPlayers - 1, 'clamped on open');
  Host.start();
  assert.equal(H.players.size, RULES.maxPlayers);
  T.run(RULES.countdown + 1);
  T.p('host').k = 5;
  T.clear();
  assert.equal(Host.rematch(), true);
  assert.equal(H.phase, 'countdown', 'practice goes straight back in');
  assert.equal(H.players.size, RULES.maxPlayers, 'same drones, no extras');
  assert.equal(T.p('host').k, 0);
  assert.deepEqual(T.msgs('phase').map((m) => m.phase), ['lobby', 'countdown']);
});

// =====================================================================================================================
// Countdown, play, end
// =====================================================================================================================
test('countdown lasts RULES.countdown seconds: nobody can fire, drones do not think, then play begins', () => {
  const T = boot({ set: { mode: 'ffa', mins: 3 } });
  Host.addBot(2);
  Host.start();
  assert.equal(H.phase, 'countdown');
  const me = T.put('host', -2, 0), bot = T.put('b1', 2, 0);
  T.clear();
  T.fire('host', 'b1');
  Host.onMessage('host', { t: 'use', g: 'shield' });
  T.tick();
  assert.equal(T.ev('shot').length + T.ev('gadget').length, 0, 'no shots or gadgets before GO');
  assert.equal(bot.hp, RULES.hp);
  assert.equal(me.energy, RULES.energyStart);
  T.tick(RULES.countdown * TICK_HZ - 2);
  assert.equal(H.phase, 'countdown');
  assert.equal(T.bots.ticks.length, 0);
  assert.ok(near(T.last('snap').left, 180), 'the clock waits');
  T.tick();
  assert.equal(H.phase, 'play');
  assert.deepEqual(T.last('phase'), { t: 'phase', phase: 'play', n: 1, set: T.last('phase').set, countdown: 0, origin: null });
  assert.equal(T.bots.ticks.length, 1, 'Bots.tick runs from the first play step');
  assert.ok(near(T.bots.ticks[0][0], STEP, 1e-9) && near(T.bots.ticks[0][1], H.now, 1e-9), 'tick(dt, now)');
  assert.equal(T.last('snap').players.some((p) => p.guard), false, 'nobody is safe at the start: a shot counts from "Go" on');
});

test('alone, a stalled countdown frame is not caught up: the 3-2-1 waits for the page; with friends it keeps real time', () => {
  const A = boot({ role: 'solo', set: { mode: 'ffa', mins: 3, botCount: 3, botLevel: 1 } });
  assert.equal(Host.start(), true); assert.equal(H.phase, 'countdown');
  A.tick(); const left = H.playAt - H.now;
  A.clock += 0.9; Host.update(A.clock);                      // the range is built and first drawn: one long frame
  assert.ok(near(left - (H.playAt - H.now), 0.25, STEP), 'a quarter second is counted, as the page counts it: ' + (left - (H.playAt - H.now)));
  A.run(left - 0.25 - 4 * STEP); assert.equal(H.phase, 'countdown', 'the countdown still takes its three seconds of frames');
  A.run(8 * STEP); assert.equal(H.phase, 'play');
  const t0 = H.now; A.clock += 0.9; Host.update(A.clock);
  assert.ok(near(H.now - t0, 0.9, STEP), 'in play a slow frame is caught up as before: ' + (H.now - t0));
  const B = boot({ set: { mode: 'ffa', mins: 3 } }); Host.addBot(2);
  assert.equal(Host.start(), true); B.tick(); const left2 = H.playAt - H.now;
  B.clock += 0.9; Host.update(B.clock);
  assert.ok(near(left2 - (H.playAt - H.now), 0.9, STEP), 'with friends the countdown keeps real time: ' + (left2 - (H.playAt - H.now)));
});

test('every tick sends exactly one snap; ev only when something happened; players carry the SPEC 4.2 fields', () => {
  const T = boot({ set: { mode: 'team', mins: 5 } });
  Host.addBot(2);
  T.begin();
  T.put('host', -3.123456, 0.987654, 12.3456).pitch = -7.777;
  T.tick(30);
  assert.equal(T.msgs('snap').length, 30);
  assert.equal(T.msgs('ev').length, 0, 'quiet ticks send no ev');
  const s = T.last('snap');
  assert.deepEqual(Object.keys(s).sort(), ['at', 'ents', 'left', 'players', 'score', 't']);
  assert.deepEqual(Object.keys(s.players[0]), SNAP_FIELDS);
  assert.deepEqual(s.score, { 1: 0, 2: 0 });
  assert.deepEqual(s.ents, { turrets: [], drops: [], zone: null, wave: null });
  const me = s.players.find((p) => p.id === 'host');
  assert.deepEqual([me.x, me.z, me.yaw, me.pitch], [-3.12, 0.99, 12.3, -7.8], 'positions 2 decimals, angles 1');
  assert.deepEqual([me.hp, me.alive, me.energy, me.team, me.bot, me.w, me.away, me.acc, me.lives], [100, true, RULES.energyStart, 1, 0, 'pulse', false, 0, 0]);
  assert.ok(s.left < 300 && s.left > 296);
  T.clear();
  Host.onMessage('host', { t: 'reload', w: 'pulse' });
  Host.onMessage('host', { t: 'swap', w: 'scatter' });
  Host.onMessage('host', { t: 'swap', w: 'longshot' });
  T.tick();
  assert.deepEqual(T.msgs('ev'), [{ t: 'ev', e: [{ k: 'reload', by: 'host', w: 'pulse', dur: WEAPONS.pulse.reload }, { k: 'swap', by: 'host', w: 'scatter' }] }], 'one batch, in order');
  assert.equal(T.last('snap').players.find((p) => p.id === 'host').w, 'scatter');
  assert.deepEqual(T.sent.map((x) => x.m.t), ['snap', 'ev'], 'the snapshot goes first so events find their players');
});

test('a match ends when the clock runs out: announcer warnings, result, then only a keepalive', () => {
  const T = boot({ set: { mode: 'ffa', mins: 3 } });
  Host.addBot(1);
  T.begin();
  T.put('host', -2, 0); T.put('b1', 2, 0);
  T.tag('host', 'b1');
  T.run(118);
  assert.equal(T.says('one_min').length + T.says('final_min').length, 0);
  T.run(2);
  assert.deepEqual(T.says('final_min'), [{ k: 'say', line: 'final_min', to: null }], 'against people the last minute is called as the one without healing');
  assert.equal(T.says('one_min').length, 0);
  T.run(48);
  assert.equal(T.says('ten_sec').length, 0);
  T.run(2);
  assert.equal(T.says('ten_sec').length, 1);
  T.run(9.5);
  assert.equal(H.phase, 'play');
  T.clear();
  T.run(0.5);
  assert.equal(H.phase, 'end');
  assert.equal(T.last('snap').left, 0);
  const end = T.last('end');
  assert.deepEqual(Object.keys(end.result).sort(), ['board', 'bosses', 'mode', 'reason', 'secs', 'teamScore', 'waves', 'winner']);
  assert.deepEqual([end.result.mode, end.result.reason, end.result.waves, end.result.bosses, end.result.secs], ['ffa', 'time', 0, 0, 180]);
  assert.deepEqual(end.result.winner, { team: 0, id: 'host', draw: false });
  assert.equal(T.sent[T.sent.length - 1].m.t, 'end', 'the result is the last word of the match');
  T.clear();
  T.fire('host', 'b1');
  T.run(4);
  assert.equal(T.msgs('snap').length + T.msgs('lobby').length + T.msgs('end').length, 0, 'nothing moves on the result screen');
  assert.deepEqual(T.msgs('ev'), [{ t: 'ev', e: [] }, { t: 'ev', e: [] }], 'an empty batch keeps the guests\' watchdog quiet');
  assert.equal(T.bots.ticks.length > 0 && T.bots.ticks[T.bots.ticks.length - 1][1] < H.now - 3.9, true, 'drones stopped thinking');
});

test('endNow(): whoever runs the match ends it properly with reason "quit": a result for everyone, nobody wins, only in play', () => {
  const T = boot({ set: { mode: 'ffa', mins: 3 } });
  Host.addBot(1);
  assert.equal(Host.endNow(), false, 'nothing to end in the lobby');
  assert.equal(Host.start(), true);
  assert.equal(Host.endNow(), false, 'nor during the countdown');
  T.run(RULES.countdown + 0.2);
  assert.equal(H.phase, 'play');
  for (const p of H.players.values()) p.guardUntil = 0;
  T.put('host', -2, 0); T.put('b1', 2, 0);
  T.tag('host', 'b1');
  T.run(20);
  T.clear();
  assert.equal(Host.endNow(), true);
  assert.equal(Host.endNow(), false, 'once is enough');
  T.tick(1);
  assert.equal(H.phase, 'end');
  const r = T.last('end').result;
  assert.deepEqual([r.mode, r.reason, r.secs], ['ffa', 'quit', 20]);
  assert.deepEqual(r.winner, { team: 0, id: null, draw: true }, 'ahead or not, ending it from the menu wins nothing');
  assert.equal(r.board.find((b) => b.id === 'host').k, 1, 'what was done is on the board, to be paid');
  assert.equal(T.sent[T.sent.length - 1].m.t, 'end');
  assert.equal(Host.endNow(), false, 'nothing to end on the results');
});

test('endNow() in solo Last Stand ends the run where it stands; a paused host ends it as soon as it runs again', () => {
  const T = boot({ role: 'solo', set: { mode: 'horde' } });
  assert.equal(Host.start(), true);
  T.run(RULES.countdown + 5);
  assert.equal(H.phase, 'play');
  T.ctx.G.paused = true;                         // the pause menu is open: the clock stands still
  assert.equal(Host.endNow(), true);
  T.run(2);
  assert.equal(H.phase, 'play', 'still on hold');
  T.ctx.G.paused = false;
  T.tick(1);
  assert.equal(H.phase, 'end');
  const r = T.last('end').result;
  assert.deepEqual([r.mode, r.reason, r.waves], ['horde', 'quit', 0], 'no wave was cleared yet');
  assert.deepEqual(r.winner, { team: 0, id: null, draw: false });
  assert.equal(r.board.length, 1, 'the squad is on the board');
});

test('free for all ends at the tag limit; a draw at time when the top two are level', () => {
  const T = boot({ set: { mode: 'ffa', mins: 3 } });
  Host.addBot(1); Host.addBot(1);
  T.begin();
  T.put('host', -2, 0); T.put('b1', 2, 0); T.put('b2', 0, 3);
  T.p('host').k = MODES.ffa.limit - 1;
  T.tag('host', 'b1');
  assert.equal(H.phase, 'play', 'the result follows this tick\'s events');
  T.tag('host', 'b2');
  assert.equal(T.p('b2').alive, true, 'no more tags once the match is decided');
  T.tick();
  assert.equal(H.phase, 'end');
  const order = T.sent.map((s) => s.m.t);
  assert.deepEqual(order.slice(-3), ['snap', 'ev', 'end']);
  assert.equal(T.ev('kill').length, 1, 'the winning tag is in the last batch');
  const r = T.last('end').result;
  assert.deepEqual([r.reason, r.winner], ['limit', { team: 0, id: 'host', draw: false }]);
  assert.equal(r.board[0].k, MODES.ffa.limit);

  const D = boot({ set: { mode: 'ffa', mins: 3 } });
  Host.addBot(1);
  D.begin();
  D.run(180);
  assert.deepEqual(D.last('end').result.winner, { team: 0, id: null, draw: true, ids: ['host', 'b1'] }, 'the two at the top are named');
});

test('team battle: team tags score, the limit ends it, the winner is a team', () => {
  const T = boot({ set: { mode: 'team', mins: 5 } });
  T.join('g1', 'Bo'); Host.addBot(2, 1); Host.addBot(2, 2);
  T.begin();
  assert.deepEqual([T.p('host').team, T.p('g1').team, T.p('b1').team, T.p('b2').team], [1, 2, 1, 2]);
  T.put('host', -2, 0); T.put('g1', 2, 0); T.put('b1', -2, 2); T.put('b2', 2, 2);
  T.tag('g1', 'host');
  T.tick();
  assert.deepEqual(T.last('snap').score, { 1: 0, 2: 1 });
  H.score[2] = MODES.team.limit - 1;
  T.tag('g1', 'b1');
  T.tick();
  assert.equal(H.phase, 'end');
  const r = T.last('end').result;
  assert.deepEqual([r.reason, r.winner, r.teamScore], ['limit', { team: 2, id: null, draw: false }, { 1: 0, 2: MODES.team.limit }]);
});

test('rematch online: everyone returns to the lobby with clean scores, drones stay, the lobby is pushed again', () => {
  const T = boot({ set: { mode: 'ffa', mins: 3 } });
  T.join('g1', 'Bo'); Host.addBot(3);
  T.begin();
  T.put('host', -2, 0); T.put('g1', 2, 0);
  T.tag('host', 'g1');
  T.run(180);
  assert.equal(H.phase, 'end');
  assert.equal(Host.start(), false, 'start only works from the lobby');
  T.clear();
  assert.equal(Host.rematch(), true);
  assert.equal(H.phase, 'lobby');
  assert.deepEqual(T.sent.map((s) => s.m.t), ['phase', 'lobby']);
  assert.deepEqual(T.sent[0].m, { t: 'phase', phase: 'lobby', n: 1, set: T.sent[0].m.set, countdown: 0, origin: null });
  assert.deepEqual(T.last('lobby').players.map((r) => r.id), ['host', 'g1', 'b1']);
  assert.deepEqual([T.p('host').k, T.p('g1').d, T.p('host').score, H.result], [0, 0, 0, null]);
  assert.equal(Host.rematch(), false, 'already in the lobby');
  assert.equal(Host.start(), true, 'and it can start again');
});

test('pause in solo practice stops the clock: nothing expires, timers resume where they were', () => {
  const T = boot({ role: 'solo', set: { mode: 'ffa', mins: 3, botCount: 1 } });
  Host.start();
  T.run(2);
  const now = H.now;
  T.ctx.G.paused = true;
  T.clear();
  T.run(30);
  assert.equal(H.now, now, 'the host clock stands still');
  assert.equal(H.phase, 'countdown');
  assert.equal(T.sent.length, 0, 'no snapshots while paused');
  T.ctx.G.paused = false;
  T.tick(RULES.countdown * TICK_HZ - 31);
  assert.equal(H.phase, 'countdown', 'the two seconds that were left are still left');
  T.tick(2);
  assert.equal(H.phase, 'play');
  Host.onMessage('host', { t: 'use', g: 'shield' });
  T.run(2);
  T.ctx.G.paused = true;
  T.run(60);
  T.ctx.G.paused = false;
  T.tick();
  assert.equal(T.p('host').shield, GADGETS.shield.absorb, 'a shield does not run out during a pause');
  assert.ok(T.last('snap').left > 175, 'nor does the match');
  T.run(GADGETS.shield.dur - 2);
  assert.equal(T.p('host').shield, 0);

  const O = boot({ role: 'host', set: { mode: 'ffa' } });
  Host.addBot(1); Host.start();
  O.ctx.G.paused = true;
  O.run(5);
  assert.equal(H.phase, 'play', 'an online host cannot pause the match for everyone');
});

test('update(): fixed steps with an accumulator; a long gap is treated as sleep, not simulated', () => {
  const T = boot({ set: { mode: 'ffa', mins: 3 } });
  Host.addBot(1); T.begin();
  const steps = () => T.msgs('snap').length;
  T.clock += STEP * 0.4; Host.update(T.clock);
  assert.equal(steps(), 0, 'less than a step: nothing yet');
  T.clock += STEP * 0.7; Host.update(T.clock);
  assert.equal(steps(), 1);
  T.clock += 1; Host.update(T.clock);
  assert.equal(steps(), 16, 'one second in one frame: fifteen catch-up steps');
  const left = T.last('snap').left;
  T.clock += 40; Host.update(T.clock);
  assert.equal(steps(), 17, 'the phone slept: one step, not six hundred');
  assert.ok(left - T.last('snap').left < 0.2, 'and the match clock did not jump');
  Host.update(T.clock - 5);
  assert.equal(steps(), 17, 'a clock that runs backwards is ignored');
  Host.update(T.clock - 5 + STEP);
  assert.equal(steps(), 18, 'and time goes on from there');
});

// =====================================================================================================================
// Fire: validation and damage
// =====================================================================================================================
/** Two humans and a drone on Frost facing each other across the open middle of the yard, guards off. */
function duel(set = {}) {
  const T = boot({ set: { mode: 'team', mins: 5, ...set } });
  T.join('g1', 'Bo');
  Host.addBot(2, 2);
  T.begin();
  T.put('host', -3, 0, 90); T.put('g1', 3, 0, 270); T.put('b1', 3, 2.5, 270);
  return T;
}

wallTest('a valid hit: shot and dmg events with the contract fields, health drops by the weapon damage', () => {
  const T = duel();
  T.fire('host', 'g1');
  T.tick();
  assert.deepEqual(T.ev().map((e) => e.k), ['shot', 'dmg']);
  const [shot, dmg] = T.ev();
  assert.deepEqual(shot, { k: 'shot', by: 'host', w: 'pulse', o: [-3, EYE, 0], d: [1, 0, 0], len: 6, n: 1, hits: [{ id: 'g1', zone: 'body', p: [3, 1.1, 0] }] });
  assert.deepEqual(dmg, { k: 'dmg', to: 'g1', by: 'host', amt: 22, src: 'pulse', zone: 'body', hp: 78, absorbed: 0 });
  assert.equal(T.p('g1').hp, RULES.hp - WEAPONS.pulse.dmg);
  assert.equal(T.last('snap').players.find((p) => p.id === 'g1').hp, 78);
  assert.deepEqual([T.p('host').shots, T.p('host').hits, T.p('host').dmg], [1, 1, 22]);
  // a miss still shows: the tracer runs to the wall the host finds along the aim
  T.clear();
  Host.onMessage('host', { t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: [] });
  T.tick();
  const miss = T.ev('shot')[0];
  assert.deepEqual([miss.hits, miss.d], [[], [0, 0, -1]]);
  assert.ok(near(miss.len, 3.95), 'stops at the test wall north of the middle: ' + miss.len);
  assert.deepEqual([T.p('host').shots, T.p('host').hits], [2, 1]);
});

test('fire rate: a token bucket per weapon lets a short bunch through, then holds the legal cadence', () => {
  const T = duel();
  T.p('g1').hp = 1e6;
  for (let i = 0; i < 20; i++) T.fire('host', 'g1');
  T.tick();
  assert.equal(T.ev('shot').length, 5, 'pulse: five bunched packets at most');
  T.clear();
  for (let n = 0; n < 5 * TICK_HZ; n++) { for (let i = 0; i < 3; i++) T.fire('host', 'g1'); T.tick(); }
  const legal = 5 / WEAPONS.pulse.gap, got = T.ev('shot').length;
  assert.ok(got >= legal * 0.97 && got <= legal * 1.06, `five seconds of spam gave ${got} shots, the rifle allows ${legal.toFixed(1)}`);
  // each weapon has its own bucket, and slow weapons a small one
  T.clear();
  for (let i = 0; i < 6; i++) T.fire('host', 'g1', { w: 'scatter', n: 1 });
  T.tick();
  assert.equal(T.ev('shot').length, 1, 'scatter: one - a slow blaster never lands two pulls together');
  T.clear();
  T.run(WEAPONS.scatter.gap * 0.5);
  T.fire('host', 'g1', { w: 'scatter', n: 1 });
  T.tick();
  assert.equal(T.ev('shot').length, 0, 'too soon');
  T.run(WEAPONS.scatter.gap * 0.5);
  T.fire('host', 'g1', { w: 'scatter', n: 1 });
  T.tick();
  assert.equal(T.ev('shot').length, 1, 'one gap later');
});

// ---------- what the shooter saw counts, on a slow line too (SPEC 6.1.2) ----------
/** A message that left the other phone `ago` seconds before now (net/lane.js says so on the message, not in it). */
const sentAgo = (T, m, ago) => Object.defineProperty(m, 'when', { value: T.clock - ago });
const nowMs = () => Math.round(H.now * 1000);
/** g1 walks over a slow line: the pose of `ago` seconds ago comes in now, once a tick, path(match time) -> [x, z]. */
function strolls(T, path, ago, secs) {
  for (let i = 0; i < Math.round(secs * TICK_HZ); i++) { const [x, z] = path(H.now - ago); Host.onMessage('g1', sentAgo(T, { t: 'in', x, z, yaw: 0, pitch: 0 }, ago)); T.clock += STEP; Host.update(T.clock); }
}
const claim = (T, o = {}) => ({ t: 'fire', w: 'pulse', yaw: o.yaw || 0, pitch: 0, hits: [{ id: 'g1', zone: 'body', dist: o.dist === undefined ? 20 : o.dist, ...(o.at === undefined ? {} : { at: o.at }) }] });

test('every pose in a snapshot carries the time it was true, not the time it came in', () => {
  const T = duel(); T.put('host', 0, 0); T.put('g1', 0, -20);
  strolls(T, () => [0, -20], 0.12, 1);
  const s = T.last('snap'), g = s.players.find((p) => p.id === 'g1');
  assert.equal(s.at, nowMs()); assert.ok(near(s.at - g.at, 120 + 1000 * STEP, 3), 'sent 0.12 s before a tick that ended one step later: ' + (s.at - g.at));
  T.tick(); assert.ok(T.last('snap').at - T.last('snap').players.find((p) => p.id === 'g1').at <= 1000 * STEP + 3, 'a pose without a word about it (an older version): the moment it came in');
});

wallTest('a hit counts where the shooter saw the target, even when it has got behind something since', () => {
  const T = duel(); T.put('host', 0, 5); T.p('g1').hp = 1e6;
  const t0 = H.now + 0.5, path = (t) => [U.clamp(-14 + 6 * (t - t0), -14, -7), -9];        // from the open into the shadow of the wall within a second
  T.put('g1', -14, -9); strolls(T, path, 0.1, 1.65);
  const at = (ago) => nowMs() - Math.round(ago * 1000), then = (ago) => { const [x, z] = path(H.now - ago); return { at: at(ago), yaw: U.bearing(0, 5, x, z), dist: U.dist2(0, 5, x, z) }; };
  const lands = (o) => { T.clear(); T.p('host').tok = {}; T.p('host').tokAt = {}; Host.onMessage('host', claim(T, o)); T.tick(); return T.ev('dmg').length; };
  assert.equal(lands(then(0)), 0, 'where they are now nobody can see them');
  strolls(T, path, 0.1, 0.05);
  const seen = then(0.75); assert.equal(WALLED.canSee('sim', 0, 5, path(H.now - 0.75)[0], -9), true, 'three quarters of a second ago they stood in the open');
  assert.equal(lands(seen), 1, 'and that is what the shooter had on the screen');
  assert.equal(T.ev('shot').length, 1);
  strolls(T, path, 0.1, 0.4);
  assert.equal(lands({ ...seen }), 0, 'a second later the same claim is too old: whoever got away is safe');
  assert.equal(lands({ ...then(0), at: nowMs() + 5000 }), 0, 'and a moment that has not been yet is now');
});

test('the shooter is taken where they fired from, and the marker sits where the target was seen', () => {
  const T = duel(); T.put('host', 0, 0); T.put('g1', 0, -10); T.p('g1').hp = 1e6;
  const t0 = H.now; strolls(T, (t) => [6 * (t - t0), -10], 0.1, 0.8);
  T.clear(); const ago = 0.4, x = 6 * (H.now - ago - t0);
  Host.onMessage('host', claim(T, { at: nowMs() - ago * 1000, yaw: U.bearing(0, 0, x, -10), dist: Math.hypot(x, 10) })); T.tick();
  assert.ok(near(T.ev('shot')[0].hits[0].p[0], x, 0.15), `at ${x}: ${T.ev('shot')[0].hits[0].p}`);
});

test('nobody is hit for where they stood before they came back into the match', () => {
  const T = duel(); T.put('host', 0, 0); T.put('g1', 0, -20); T.tag('host', 'g1'); T.tick(); assert.equal(T.p('g1').alive, false);
  T.run(RULES.respawn + 0.1); const v = T.p('g1'); assert.equal(v.alive, true); v.guardUntil = 0;
  T.clear(); T.p('host').tok = {}; T.p('host').tokAt = {}; Host.onMessage('host', claim(T, { at: Math.round(v.placedAt * 1000) - 60, yaw: U.bearing(0, 0, v.x, v.z), dist: U.dist2(0, 0, v.x, v.z) })); T.tick();
  assert.equal(T.ev('shot').length, 1); assert.equal(T.ev('dmg').length, 0);
});

test('a shot older than the first pose after a spawn is judged at that first pose', () => {
  const T = duel(); T.put('host', 0, 0); T.run(1); T.put('g1', 0, -20); T.p('g1').trail.length = 0;
  Host.onMessage('g1', sentAgo(T, { t: 'in', x: 0, z: -20, yaw: 180, pitch: 0 }, 0.05)); assert.equal(T.p('g1').trail.length, 1);
  T.clear(); Host.onMessage('g1', sentAgo(T, { t: 'fire', w: 'pulse', yaw: 180, pitch: 0, hits: [{ id: 'host', zone: 'body', dist: 20 }] }, 0.1)); T.tick();
  assert.equal(T.ev('dmg').length, 1, 'the shot overtook a pose that was lost');
});

test('shots a bad line held up and brings in one go all count, because they say when they were fired', () => {
  const T = duel(), gap = WEAPONS.pulse.gap; T.p('g1').hp = 1e6; T.run(1);
  const n = Math.floor(0.7 / gap); assert.ok(n > 5);
  for (let i = 0; i < n; i++) { const m = claim(T, { dist: U.dist2(T.p('host').x, T.p('host').z, T.p('g1').x, T.p('g1').z), yaw: U.bearing(T.p('host').x, T.p('host').z, T.p('g1').x, T.p('g1').z) }); Host.onMessage('host', sentAgo(T, m, 0.7 - i * gap)); }
  T.tick(); assert.equal(T.ev('shot').length, n, 'the cadence was legal'); assert.equal(T.ev('dmg').reduce((a, e) => a + e.amt, 0) > 0, true);
  T.clear(); for (let i = 0; i < 3 * n; i++) Host.onMessage('host', sentAgo(T, claim(T), 0.2 - i * 0.001)); T.tick();
  assert.ok(T.ev('shot').length <= 5, 'many at one moment are still held to it: ' + T.ev('shot').length);
});

test('a shot fired before its shooter went down lands; one fired after, or longer ago than the limit when they are down, does not', () => {
  const T = duel(); T.put('host', 0, 0); T.put('g1', 0, -20); T.run(0.5);
  const aim = (by, to, ago) => { const a = T.p(by), v = T.p(to); return sentAgo(T, { t: 'fire', w: 'pulse', yaw: U.bearing(a.x, a.z, v.x, v.z), pitch: 0, hits: [{ id: to, zone: 'body', dist: U.dist2(a.x, a.z, v.x, v.z) }] }, ago); };
  T.p('g1').hp = 1; T.fire('host', 'g1'); T.tick(2); assert.equal(T.p('g1').alive, false); T.clear();
  Host.onMessage('g1', aim('g1', 'host', 0.3)); T.tick(); assert.equal(T.ev('dmg').length, 1, 'both pulled the trigger in time');
  T.clear(); Host.onMessage('g1', aim('g1', 'host', 0.02)); T.tick(); assert.equal(T.ev('shot').length, 0, 'the dead do not shoot');
  T.run(NET.lookBack + 0.4); T.p('g1').tok = {}; T.p('g1').tokAt = {}; T.clear(); Host.onMessage('g1', aim('g1', 'host', NET.lookBack + 0.9)); T.tick(); assert.equal(T.ev('shot').length, 0, 'fired in time, but whoever has been down for longer than the limit is out of it');
});

// ---------- nothing is void because the line is slow: what is older than the limit is judged at the limit ----------
const rested = (T, id) => { T.p(id).tok = {}; T.p(id).tokAt = {}; };
/** What g2 fires at g1 from where the host has them both: `ago` s on its way, at a picture `pic` s old (null: a real person in the camera). */
function threeUp(set = {}) { const T = boot({ set: { mode: 'ffa', mins: 5, ...set } }); T.join('g1', 'Bo'); T.join('g2', 'Cy'); T.begin(); T.put('host', 0, 0); T.put('g1', 0, -20); T.put('g2', 20, 20); T.p('g1').hp = 1e6; return T; }
const fireAt = (T, by, to, pic = null, x = null, z = null) => { const a = T.p(by), v = x === null ? T.p(to) : { x, z }; return { t: 'fire', w: 'pulse', yaw: U.bearing(a.x, a.z, v.x, v.z), pitch: 0, hits: [{ id: to, zone: 'body', dist: U.dist2(a.x, a.z, v.x, v.z), ...(pic === null ? {} : { at: Math.round((H.now - pic) * 1000) }) }] }; };

test('a slow line does not make anybody untouchable: a picture older than the limit is judged at the limit', () => {
  for (const pic of [0.7, NET.lookBack + 0.05, 1.2, 5]) {
    const T = threeUp(); T.run(3); T.clear();
    Host.onMessage('g2', sentAgo(T, fireAt(T, 'g2', 'g1', pic), 0.02)); T.tick();
    assert.equal(T.ev('dmg').length, 1, `a picture ${pic} s old of somebody who has not moved since`);
  }
  // somebody on the move: judged where they were NET.lookBack ago, a little further on than they were drawn
  const T = threeUp(); T.put('g1', -10, -20); const t0 = H.now, path = (t) => [-10 + 4 * (t - t0), -20]; strolls(T, path, 0.02, 2.5);
  const [x, z] = path(H.now - 1.1); T.clear(); Host.onMessage('g2', sentAgo(T, fireAt(T, 'g2', 'g1', 1.1, x, z), 0.4)); const limit = path(H.now - NET.lookBack)[0]; T.tick();
  assert.equal(T.ev('dmg').length, 1); assert.ok(near(T.ev('shot')[0].hits[0].p[0], limit, 0.15), `the marker sits at ${T.ev('shot')[0].hits[0].p[0]}, they were at ${limit} at the limit`);
});

test('a shot or a swing the line held up for longer than the limit still counts, at a real person in the camera too', () => {
  for (const ago of [0.5, NET.lookBack + 0.1, 2]) {
    const T = threeUp(); T.run(3); T.clear();
    Host.onMessage('g2', sentAgo(T, fireAt(T, 'g2', 'g1'), ago)); T.tick();
    assert.equal(T.ev('dmg').length, 1, `fired ${ago} s ago at a person the camera confirmed`);
    T.put('g2', 0, -18.5); T.run(1); T.clear();
    Host.onMessage('g2', sentAgo(T, { t: 'swing', heavy: false, yaw: 0, hits: [{ id: 'g1', zone: 'body', dist: 1.5 }] }, ago)); T.tick();
    assert.equal(T.ev('dmg').length, 1, `a swing of ${ago} s ago`);
  }
  // held up for long is no licence: what comes in one go is still held to the cadence of about one second
  const T = threeUp(); T.run(3); T.clear(); const gap = WEAPONS.pulse.gap;
  for (let i = 0; i < 40; i++) Host.onMessage('g2', sentAgo(T, fireAt(T, 'g2', 'g1'), 0.02 + (40 - i) * gap)); T.tick();
  assert.ok(T.ev('shot').length < 1.6 / gap && T.ev('shot').length > 0.7 / gap, `of 40 shots over ${(40 * gap).toFixed(1)} s that came in one go ${T.ev('shot').length} counted`);
});

test('whoever came back into the match since is not hit for their life before, however old the claim is', () => {
  const T = threeUp(); T.tag('host', 'g1'); T.tick(); T.run(RULES.respawn + 0.1); const v = T.p('g1'); assert.equal(v.alive, true); v.guardUntil = 0;
  T.run(NET.lookBack + 0.6); assert.ok(H.now - NET.lookBack > v.placedAt, 'they have been back for longer than the limit');
  const old = H.now - v.placedAt + 0.05; v.guardUntil = 0;
  for (const m of [sentAgo(T, fireAt(T, 'g2', 'g1', old), 0.02), sentAgo(T, fireAt(T, 'g2', 'g1'), old)]) { T.clear(); rested(T, 'g2'); Host.onMessage('g2', m); T.tick(); assert.equal(T.ev('shot').length, 1); assert.equal(T.ev('dmg').length, 0); }
  T.clear(); rested(T, 'g2'); Host.onMessage('g2', sentAgo(T, fireAt(T, 'g2', 'g1', 0.1), 0.02)); T.tick(); assert.equal(T.ev('dmg').length, 1, 'their life now counts');
});

test('a pose that comes in between two steps of the match is stamped with its own moment, not with that of the step before', () => {
  const T = threeUp(), at = () => T.last('snap').players.find((p) => p.id === 'g1').at;
  for (const part of [0.2, 0.45, 0.7, 0.95]) {
    const was = H.now + STEP * part; T.clear(); Host.onMessage('g1', Object.defineProperty({ t: 'in', x: 0, z: -20 + part, yaw: 0, pitch: 0 }, 'when', { value: T.clock + STEP * part })); T.tick();
    assert.ok(Math.abs(at() - was * 1000) <= 1, `off by ${(at() - was * 1000).toFixed(0)} ms`);
  }
});

test('a guest that says its poses are old does not become untouchable by it', () => {
  const T = threeUp();
  for (let i = 0; i < 45; i++) { Host.onMessage('g1', Object.defineProperty({ t: 'in', x: 0, z: -20 + i * 0.01, yaw: 0, pitch: 0 }, 'when', { value: -1e6 })); T.clock += STEP; Host.update(T.clock); }
  const g = T.last('snap').players.find((p) => p.id === 'g1'); assert.ok(nowMs() - g.at <= NET.lookBack * 1000 + 70, `their pose is stamped ${nowMs() - g.at} ms ago`);
  T.clear(); Host.onMessage('host', fireAt(T, 'host', 'g1', (nowMs() - g.at) / 1000 + 0.1)); T.tick(); assert.equal(T.ev('dmg').length, 1, 'and a claim on what others see of them counts');
});

// ---------- the length of a guest's line: msg.trip, there and back, measured by net/lane.js ----------
/** A pose over a line of `ago` s each way, as the lane brings it: when = the moment the quickest news would have come in. */
const poseBy = (T, id, x, z, ago) => Host.onMessage(id, Object.defineProperties({ t: 'in', x, z, yaw: 0, pitch: 0 }, { when: { value: T.clock }, trip: { value: 2 * ago } }));

test('two people shoot each other at nearly the same time: both shots land, however long the way to the host is', () => {
  for (const [ago, after, lands] of [[0.08, 0.03, 1], [0.15, 0.1, 1], [0.08, -0.03, 0], [0.02, -0.05, 0]]) {      // a line of `ago` s each way; the host fires `after` s after the guest (or before it)
    const T = threeUp(); T.p('g1').hp = 1; T.run(0.5); poseBy(T, 'g1', 0, -20, ago); T.clear(); const t0 = T.clock, theirs = fireAt(T, 'g1', 'host');
    const go = (t) => { T.clock = t; Host.update(T.clock); };
    for (const [t, fn] of [[t0 + Math.max(0, after), () => T.fire('host', 'g1')], [t0 + Math.max(0, -after) + ago, () => Host.onMessage('g1', Object.defineProperty(theirs, 'when', { value: T.clock }))]]) { go(t); fn(); }
    T.tick(2); assert.equal(T.ev('kill').filter((e) => e.to === 'g1').length, 1);
    assert.equal(T.ev('dmg').filter((e) => e.to === 'host').length, lands, `a line of ${ago} s, the host fired ${after} s after the guest`);
  }
});

wallTest('a shot fired from the open counts although its shooter has stepped behind something since', () => {
  const T = boot({ set: { mode: 'ffa', mins: 5 } }); T.join('g1', 'Bo'); T.begin(); T.put('host', 0, 5); T.p('host').hp = 1e6;
  let hid = -14; while (WALLED.canSee('sim', hid, -9, 0, 5)) hid += 0.05;
  const t0 = H.now + 0.7, path = (t) => [U.clamp(hid - 0.3 + 4 * (t - t0), hid - 0.3, hid + 1.5), -9];
  T.put('g1', hid - 0.3, -9); T.run(0.1); strolls(T, path, 0.05, 0.5);
  const a = { x: T.p('g1').x, z: -9 }, fired = T.clock; assert.ok(WALLED.canSee('sim', a.x, a.z, 0, 5));
  const shot = fireAt(T, 'g1', 'host', 0.05), tur = { t: 'fire', w: 'pulse', yaw: 180, pitch: 0, hits: [{ turret: 't9' }] };
  strolls(T, path, 0.05, 0.4); assert.equal(WALLED.canSee('sim', T.p('g1').x, -9, 0, 5), false, 'by now out of sight');
  T.clear(); Host.onMessage('g1', Object.defineProperty(shot, 'when', { value: fired })); T.tick();
  assert.equal(T.ev('dmg').length, 1, 'fired in plain sight');
  H.ents.turrets.push({ id: 't9', owner: 'host', team: 0, x: 0, z: 5, yaw: 0, hp: 60, until: H.now + 60, readyAt: H.now + 60 }); rested(T, 'g1');
  Host.onMessage('g1', Object.defineProperty(tur, 'when', { value: fired })); assert.ok(H.ents.turrets[0].hp < 60, 'a turret in sight then is hit as well');
  T.clear(); rested(T, 'g1'); Host.onMessage('g1', sentAgo(T, fireAt(T, 'g1', 'host', 0.05), 0.01)); T.tick(); assert.equal(T.ev('dmg').length, 0, 'fired from behind it: nothing');
});

wallTest('a picture is at most as old as the line of its shooter explains: on a quick line nobody is hit who got behind something long ago', () => {
  for (const [ago, hit] of [[0.02, 0], [0.3, 1]]) {
    const T = boot({ set: { mode: 'ffa', mins: 5 } }); T.join('g1', 'Bo'); T.join('g2', 'Cy'); T.begin(); T.put('g2', 0, 5); T.p('g1').hp = 1e6;
    let hid = -14; while (WALLED.canSee('sim', 0, 5, hid, -9)) hid += 0.05;
    const t0 = H.now + 0.3, path = (t) => [U.clamp(hid - 0.2 + 4 * (t - t0), hid - 0.2, hid + 3.5), -9];
    T.put('g1', hid - 0.2, -9); strolls(T, path, 0.02, 0.3 + 0.76); poseBy(T, 'g2', 0, 5, ago);
    const [x, z] = path(H.now - 0.75); T.clear(); Host.onMessage('g2', sentAgo(T, fireAt(T, 'g2', 'g1', 0.75, x, z), 0)); T.tick();
    assert.equal(T.ev('dmg').length, hit, `a claim on a picture 0.75 s old over a line of ${ago} s each way, ${(T.p('g1').x - hid).toFixed(2)} m past the edge`);
  }
});

test('range: nothing beyond weapon range x 1.15, and the claimed distance has to agree with the host', () => {
  const T = duel();
  T.p('host').slots = ['volt', 'scatter']; T.p('host').w = 'volt';
  T.put('host', -29, 0, 90); T.put('g1', 26, 0, 270);          // 55 m along the open centre line; volt reaches 45
  T.fire('host', 'g1');
  T.put('g1', 21, 0, 270);                                      // 50 m: inside 45 x 1.15
  T.fire('host', 'g1', { dist: 20 });                           // but the client says 20 m
  T.tick();
  assert.equal(T.ev('dmg').length, 0);
  assert.equal(T.ev('shot').length, 2, 'the shots are still seen');
  assert.ok(near(T.ev('shot')[0].len, WEAPONS.volt.range), 'and travel the weapon range');
  T.clear();
  T.fire('host', 'g1');
  T.tick();
  assert.deepEqual(T.ev('dmg').map((e) => e.amt), [Math.round(WEAPONS.volt.dmg * WEAPONS.volt.falloff[1])], 'at range the minimum falloff applies');
  T.clear();
  T.put('g1', -22, 0);                                          // scatter: 24 m range, 7 m away
  T.fire('host', 'g1', { w: 'scatter', n: 1 });
  T.put('g1', 1, 0);                                            // 30 m
  T.fire('host', 'g1', { w: 'scatter', n: 1 });
  T.tick();
  assert.equal(T.ev('dmg').length, 1);
});

wallTest('line of sight: a wall stops hits, but a victim who was visible a moment ago is still hit (lag)', () => {
  const T = duel();
  T.put('host', 0, 0); T.put('g1', 0, -12);                     // the test wall stands between them
  assert.equal(T.api.canSee(T.p('host'), T.p('g1')), false);
  T.fire('host', 'g1');
  T.tick();
  assert.equal(T.ev('dmg').length, 0);
  assert.ok(T.ev('shot')[0].len < 4, 'the tracer ends on the wall');
  // g1 steps from the open behind the wall; the shooter still sees the old position
  T.clear();
  T.put('g1', 8, -1);
  T.tick(3);
  assert.equal(WALLED.canSee('sim', 0, 0, 8, -1), true);
  T.p('g1').x = 0; T.p('g1').z = -12;
  T.tick(2);
  T.fire('host', 'g1', { yaw: U.bearing(0, 0, 8, -1), dist: 8.06 });
  T.tick();
  assert.equal(T.ev('dmg').length, 0, 'a claim 8 m from where the host has the victim is refused');
  T.clear();
  T.put('g1', 8, -1);
  T.tick(3);
  T.p('g1').x = 6.5; T.p('g1').z = -4.6;                        // ducked behind the corner of the wall, 4 m away
  assert.equal(WALLED.canSee('sim', 0, 0, 6.5, -4.6), false);
  T.tick(2);
  T.fire('host', 'g1', { yaw: U.bearing(0, 0, 8, -1), dist: 8.06 });
  T.tick();
  assert.equal(T.ev('dmg').length, 1, 'visible a fifth of a second ago: the shooter gets the hit');
  T.clear();
  T.tick(8);
  T.fire('host', 'g1');
  T.tick();
  assert.equal(T.ev('dmg').length, 0, 'half a second behind the wall: safe');
});

test('foes only: no friendly fire, no self hits, nobody dead, away or unknown', () => {
  const T = duel();
  const mate = T.join('g2', 'Cy');                              // joins the running match on the smaller team
  T.tick();
  T.p('g2').guardUntil = 0;
  assert.equal(mate.team, 1, 'Ember had one player, Frost two');
  T.put('g2', -3, 2, 90);
  T.clear();
  T.fire('host', 'g2');
  T.fire('host', 'host');
  Host.onMessage('host', { t: 'fire', w: 'pulse', yaw: 90, pitch: 0, hits: [{ id: 'ghost', zone: 'head', dist: 3 }, null, 7, { zone: 'body' }] });
  T.p('g1').alive = false;
  T.fire('host', 'g1');
  T.p('g1').alive = true; T.p('g1').away = true;                // lost its connection
  T.guests = ['g2'];
  T.fire('host', 'g1');
  T.fire('host', 'g1');
  assert.deepEqual(T.api.foes(T.p('host')).map((p) => p.id), ['b1'], 'api.foes: alive, connected enemies');
  T.tick();
  assert.equal(T.ev('dmg').length, 0);
  assert.equal(T.ev('shot').length, 5, 'five went out (the bucket held the sixth), all without hits');
  assert.ok(T.ev('shot').every((e) => e.hits.length === 0));
  assert.deepEqual([T.p('g2').hp, T.p('host').hp, T.p('g1').hp], [100, 100, 100]);
});

test('who comes back can be hurt at once, as at the start of a round; only bots hold their fire for a moment', () => {
  const T = duel(), g = T.p('g1');
  assert.equal(H.now < g.guardUntil, false, 'the start of a round');
  T.tag('host', 'g1'); T.run(RULES.respawn + 0.1);
  assert.equal(g.alive, true); assert.equal(g.hp, RULES.hp);
  assert.equal(T.last('snap').players.find((p) => p.id === 'g1').guard, false, 'no shield is shown either');
  assert.ok(g.easyUntil > H.now + 1, 'a bot gives them a moment');
  T.clear(); T.fire('host', 'g1'); T.tick();
  assert.equal(T.ev('dmg').length, 1, 'the first shot at them counts'); assert.ok(g.hp < RULES.hp);
  T.fire('g1', 'host'); assert.equal(g.easyUntil, 0, 'who fires is fair game for bots too');
});

test('a guard (the second chance) protects the victim and ends the moment the protected player fires', () => {
  const T = duel();
  T.p('g1').guardUntil = H.now + 2;
  T.p('host').guardUntil = H.now + 2;
  T.fire('host', 'g1');
  T.tick();
  assert.equal(T.ev('dmg').length, 0, 'guarded');
  assert.equal(T.p('host').guardUntil, 0, 'firing gave up my own guard');
  assert.equal(T.last('snap').players.find((p) => p.id === 'host').guard, false);
  T.clear();
  T.fire('g1', 'host');
  T.tick();
  assert.equal(T.ev('dmg').length, 1, 'so I can be hit');
  T.clear();
  T.fire('host', 'g1');
  T.tick();
  assert.equal(T.ev('dmg').length, 1, 'and so can they, having fired');
});

test('pellets: at most WEAPONS[w].pellets claims count, summed into one dmg per victim', () => {
  const T = duel();
  T.put('g1', 1, 0);                                             // 4 m: inside the scatter's full-damage range
  T.p('g1').hp = 1000;
  T.fire('host', 'g1', { w: 'scatter', n: 20 });
  T.tick();
  const shot = T.ev('shot')[0], dmg = T.ev('dmg');
  assert.deepEqual([shot.n, shot.hits.length], [WEAPONS.scatter.pellets, WEAPONS.scatter.pellets]);
  assert.deepEqual(dmg.map((e) => [e.to, e.amt]), [['g1', WEAPONS.scatter.pellets * WEAPONS.scatter.dmg]], 'eight pellets, one number');
  assert.equal(T.p('g1').hp, 1000 - 120);
  assert.deepEqual([T.p('host').shots, T.p('host').hits], [1, 1], 'one trigger pull, one hit for the accuracy stat');
  // pellets may spread over two victims; a single-shot weapon takes one claim
  T.clear();
  T.put('b1', 1, 1.5);
  const two = [{ id: 'g1', zone: 'body', dist: 4 }, { id: 'b1', zone: 'head', dist: 4.3 }, { id: 'b1', zone: 'body', dist: 4.3 }];
  T.p('host').tok = {}; T.p('host').tokAt = {};
  Host.onMessage('host', { t: 'fire', w: 'scatter', yaw: 85, pitch: 0, hits: two });
  Host.onMessage('host', { t: 'fire', w: 'longshot', yaw: 85, pitch: 0, hits: two });
  T.tick();
  assert.deepEqual(T.ev('dmg').map((e) => [e.to, e.amt, e.zone]), [['g1', 15, 'body'], ['b1', Math.round(15 * 1.5 + 15), 'head']]);
  assert.equal(T.ev('shot').length, 1, 'the longshot is not in this loadout');
});

test('damage maths: head multiplier per weapon, distance falloff, overcharge x1.6, a shield and what gets past it', () => {
  const T = duel();
  const big = () => { T.p('g1').hp = 1000; T.p('host').tok = {}; T.p('host').tokAt = {}; T.clear(); };
  const hit = (o) => { big(); T.fire('host', 'g1', o); T.tick(); return T.ev('dmg')[0]; };
  T.p('host').slots = ['pulse', 'longshot'];
  assert.equal(hit({ zone: 'head' }).amt, 88, 'pulse head: 22 x 4');
  assert.equal(hit({ w: 'longshot', zone: 'head' }).amt, 220, 'longshot head: 110 x 2');
  assert.equal(hit({ w: 'longshot' }).amt, 110);
  T.p('host').slots = ['volt', 'scatter'];
  assert.equal(hit({ w: 'volt', zone: 'head' }).amt, Math.round(17 * 3.5));
  // falloff: volt is full to 10 m, half at 45 m, linear between
  T.put('host', -13.5, 0, 90); T.put('g1', 14, 0, 270);
  const d27 = hit({ w: 'volt' });
  assert.ok(near(1000 - T.p('g1').hp, 17 * U.falloffMul(27.5, WEAPONS.volt.falloff, WEAPONS.volt.range), 1e-9));
  assert.ok(near(1000 - T.p('g1').hp, 17 * 0.75, 1e-9), 'halfway down the slope');
  assert.equal(d27.amt, 13);
  // overcharge multiplies weapon damage
  T.put('host', -3, 0, 90); T.put('g1', 3, 0, 270);
  T.p('host').overUntil = H.now + 5;
  assert.ok(near(hit({ w: 'volt' }).amt, Math.round(17 * DROPS.overcharge.mul)));
  assert.ok(near(1000 - T.p('g1').hp, 17 * 1.6, 1e-9));
  assert.equal(T.last('snap').players.find((p) => p.id === 'host').over, true);
  T.p('host').overUntil = 0;
  // a shield does most of the work: pen x SHIELD_PEN of a hit gets past it, the rest wears it down, what it cannot hold goes through
  T.p('host').slots = ['pulse', 'longshot']; T.p('host').w = 'pulse';
  const shielded = (shield, o) => { big(); Object.assign(T.p('g1'), { hp: 100, shield, shieldUntil: H.now + 5 }); T.fire('host', 'g1', o); T.tick(); return T.ev('dmg')[0]; };
  const past = 22 * WEAPONS.pulse.pen * SHIELD_PEN;
  assert.deepEqual([shielded(80, {}).absorbed, T.p('g1').hp, T.p('g1').shield].map((v) => +v.toFixed(6)), [Math.round(22 - past), 100 - past, 80 - (22 - past)].map((v) => +v.toFixed(6)));
  assert.ok(past > 6 && past < 8, 'a third of a rifle hit at most: ' + past);
  assert.deepEqual([shielded(50, { w: 'longshot' }).hp, T.p('g1').shield, T.ev('dmg')[0].absorbed], [40, 0, 50], '110 on a shield of 50: 60 to health');
  assert.equal(shielded(80, { w: 'longshot', zone: 'head' }).hp, 0, 'a sniper head hit downs through a full shield');
});

test('zones: head, body, belly and legs price a hit (SPEC 14.2), the events name the zone, anything unknown is the body', () => {
  const T = duel();
  const hit = (zone, o = {}) => { T.p('g1').hp = 1000; T.p('host').tok = {}; T.p('host').tokAt = {}; T.clear(); T.fire('host', 'g1', { zone, ...o }); T.tick(); return [T.ev('dmg')[0], T.ev('shot')[0].hits[0]]; };
  const want = { head: [88, HEAD_Y], body: [22, 1.1], belly: [28, 0.8], legs: [17, 0.35] };
  for (const [zone, [amt, y]] of Object.entries(want)) {
    const [d, h] = hit(zone);
    assert.deepEqual([d.zone, d.amt, h.zone, h.p[1]], [zone, amt, zone, y], zone);
    assert.ok(near(1000 - T.p('g1').hp, 22 * zoneMul(WEAPONS.pulse, zone), 1e-9));
  }
  for (const zone of ['arm', '__proto__', 'constructor', null, 7]) assert.deepEqual(hit(zone).map((e) => e.zone), ['body', 'body'], 'not a zone: ' + zone);
  // eight pellets over several zones: one number, called a head hit when any pellet found the head, else by its best pellet
  T.p('g1').hp = 1000; T.p('host').tok = {}; T.p('host').tokAt = {}; T.clear();
  const mix = (zones) => { T.p('g1').hp = 1000; T.p('host').tok = {}; T.p('host').tokAt = {}; T.clear();
    Host.onMessage('host', { t: 'fire', w: 'scatter', yaw: 90, pitch: 0, hits: zones.map((zone) => ({ id: 'g1', zone, dist: 6 })) }); T.tick(); return T.ev('dmg').map((e) => [e.zone, e.amt]); };
  assert.deepEqual(mix(['legs', 'belly', 'body']), [['belly', Math.round(15 * 3)]]);
  assert.deepEqual(mix(['belly', 'head', 'legs']), [['head', Math.round(15 * (1.25 + 1.5 + 0.75))]]);
  // a real person found by compass or camera has no zones but the body and the head; a drone in the real world has them all
  const A = boot({ set: { mode: 'team', world: 'ar', hit: 'both' } });
  A.join('g1', 'Bo'); Host.addBot(2, 2);
  for (const id of ['host', 'g1']) Host.onMessage(id, { t: 'fix', lat: 52, lon: 4, acc: 4 });
  A.begin();
  A.put('host', 0, 0, 90); A.put('g1', 5, 0); A.put('b1', 5, 0);
  for (const [id, zone] of [['g1', 'body'], ['b1', 'legs']]) { A.p('host').tok = {}; A.p('host').tokAt = {}; A.clear(); A.fire('host', id, { zone: 'legs' }); A.tick(); assert.deepEqual(A.ev('dmg').map((e) => e.zone), [zone], id); }
});

test('bursts: the bucket holds one whole burst and refills by the gap between bursts', () => {
  const T = boot({ set: { mode: 'team', mins: 5 } }), w = WEAPONS.trident;
  T.join('g1', 'Bo', { slots: ['trident', 'spark'] }); T.begin();
  T.put('host', -3, 0, 90); T.put('g1', 3, 0, 270); T.p('host').hp = 1e6;
  for (let i = 0; i < 12; i++) T.fire('g1', 'host', { w: 'trident' });
  T.tick();
  const first = T.ev('shot').length;
  assert.ok(first >= w.burst && first <= 2 * w.burst, 'one burst passes in one packet: ' + first);
  T.run(3); T.clear();
  for (let i = 0; i < 5 * TICK_HZ; i++) { for (let k = 0; k < 4; k++) T.fire('g1', 'host', { w: 'trident' }); T.tick(); }
  const legal = 5 / w.gap * w.burst, got = T.ev('shot').length;
  assert.ok(got >= legal * 0.95 && got <= legal * 1.06 + w.burst, `five seconds of spam gave ${got} shots, the Trident allows ${legal.toFixed(1)}`);
});

const swing = (T, by, to, o = {}) => { const a = T.p(by), v = T.p(to); Host.onMessage(by, { t: 'swing', heavy: !!o.heavy, yaw: o.yaw === undefined ? U.bearing(a.x, a.z, v.x, v.z) : o.yaw, hits: to ? [{ id: to, zone: o.zone || 'body', dist: 1 }] : [] }); };
test('blade: in reach and in front of you, a quick and a heavy swing, double from behind, held to its cadence', () => {
  const T = duel(), w = WEAPONS.edge, foe = T.p('g1');
  const go = (o = {}) => { foe.hp = 1000; T.clear(); swing(T, 'host', 'g1', o); T.tick(); return T.ev('dmg').map((e) => [e.amt, e.zone, e.src]); };
  T.put('host', 0, 0, 90); T.put('g1', 2, 0, 270);                // face to face
  assert.deepEqual(go(), [[w.dmg, 'body', 'edge']]);
  assert.deepEqual(T.ev('swing').map((e) => [e.by, e.heavy, e.hit.id, e.hit.zone]), [['host', false, 'g1', 'body']]);
  assert.equal(T.last('snap').players.find((p) => p.id === 'host').w, 'edge', 'in hand for everyone to see');
  assert.deepEqual(go(), [], 'a tenth of a second later: too soon');
  T.run(w.gap); assert.deepEqual(go({ heavy: true }), [[w.heavy.dmg, 'body', 'edge']]);
  T.run(0.4); assert.deepEqual(go(), [], 'after a heavy swing you wait longer');
  T.run(w.heavy.gap); T.put('g1', 2, 0, 100); assert.deepEqual(go(), [[w.dmg * 2, 'body', 'edge']], 'from behind: double');
  T.run(1); assert.deepEqual(go({ yaw: 270 }), [], 'swung the other way');
  T.run(1); T.put('g1', w.range * 1.15 + BODY_R - 0.05, 0, 270); assert.equal(go().length, 1, 'just in reach');
  T.run(1); T.put('g1', w.range * 1.15 + BODY_R + 0.1, 0, 270); assert.deepEqual(go(), [], 'just out of reach');
  assert.equal(T.ev('swing')[0].hit, null, 'the swing is still seen');
  T.put('g1', 2, 0, 270); T.run(1); foe.guardUntil = H.now + 5; assert.deepEqual(go(), [], 'spawn guard');
  foe.guardUntil = 0; T.join('g2', 'Cy'); T.p('g2').guardUntil = 0; T.p('g2').team = 1; T.put('g2', 1, 0); T.run(1); T.clear(); swing(T, 'host', 'g2'); T.tick();
  assert.deepEqual(T.ev('dmg'), [], 'not a friend');
  for (const hits of [null, [null], [{ id: 'nobody' }], 7]) { T.run(1); Host.onMessage('host', { t: 'swing', heavy: 1, hits }); }
  T.run(1); foe.hp = 30; T.clear(); swing(T, 'host', 'g1'); T.tick();
  assert.deepEqual(T.ev('kill').map((e) => [e.by, e.to, e.src, e.head]), [['host', 'g1', 'edge', false]]);
});

test('blade in the real world: drones only - never a person, however close', () => {
  const T = boot({ set: { mode: 'team', world: 'ar', hit: 'both' } });
  T.join('g1', 'Bo'); Host.addBot(2, 2);
  for (const id of ['host', 'g1']) Host.onMessage(id, { t: 'fix', lat: 52, lon: 4, acc: 4 });
  T.begin();
  T.put('host', 0, 0, 90); T.put('g1', 1.5, 0, 270); T.put('b1', 1.5, 0, 270);
  for (const heavy of [false, true]) { T.run(1.2); T.put('host', 0, 0, 90); T.put('g1', 1.5, 0, 270); T.clear(); swing(T, 'host', 'g1', { heavy }); T.tick(); assert.deepEqual([T.ev('dmg').length, T.ev('swing')[0].hit], [0, null]); }
  T.run(1.2); T.put('host', 0, 0, 90); T.put('b1', 1.5, 0, 270); T.clear(); swing(T, 'host', 'b1'); T.tick();
  assert.deepEqual(T.ev('dmg').map((e) => [e.to, e.src]), [['b1', 'edge']]);
});

test('claims that cannot be true are refused: aiming elsewhere, a weapon not carried, firing while down', () => {
  const T = duel();
  T.fire('host', 'g1', { yaw: 270 });                           // facing west, the victim is east
  T.fire('host', 'g1', { w: 'longshot' });
  Host.onMessage('host', { t: 'fire', w: 'toString', yaw: 90, pitch: 0, hits: [{ id: 'g1', zone: 'body', dist: 6 }] });
  T.p('host').alive = false;
  T.fire('host', 'g1');
  T.tick();
  assert.equal(T.ev('dmg').length, 0);
  assert.equal(T.ev('shot').length, 1, 'only the first one was a shot at all');
  T.p('host').alive = true;
  T.clear();
  Host.onMessage('host', { t: 'fire', w: 'pulse', yaw: 'east', pitch: NaN, hits: 'g1' });
  T.tick();
  assert.equal(T.ev('shot').length, 1, 'garbage angles fall back to the last pose');
  assert.deepEqual(T.ev('shot')[0].d, [1, 0, 0]);
});

// =====================================================================================================================
// Tags, assists, streaks, energy, respawn
// =====================================================================================================================
test('a tag: kill event, tag and down counted, +2 energy, streak, first-tag call; the victim is down for RULES.respawn', () => {
  const T = duel();
  T.p('g1').shield = 0;
  T.tag('host', 'g1', { zone: 'head' });
  T.tick();
  const me = T.p('host'), v = T.p('g1');
  assert.deepEqual(T.ev().map((e) => e.k), ['shot', 'dmg', 'energy', 'kill', 'say']);
  assert.deepEqual(T.ev('dmg')[0].hp, 0);
  assert.deepEqual(T.ev('kill')[0], { k: 'kill', by: 'host', to: 'g1', src: 'pulse', head: true, streak: 1, assists: [], first: true });
  assert.deepEqual(T.ev('energy')[0], { k: 'energy', id: 'host', amt: RULES.energyPerTag, why: 'tag' });
  assert.deepEqual(T.says('first'), [{ k: 'say', line: 'first', to: null }]);
  assert.deepEqual([me.k, me.streak, me.best, me.heads, me.energy, me.score], [1, 1, 1, 1, RULES.energyStart + 2, 100]);
  assert.deepEqual([v.alive, v.hp, v.d, v.streak], [false, 0, 1, 0]);
  assert.deepEqual(T.last('snap').score, { 1: 1, 2: 0 }, 'team battle counts team tags');
  const snapV = T.last('snap').players.find((p) => p.id === 'g1');
  assert.deepEqual([snapV.alive, snapV.hp, snapV.d], [false, 0, 1]);
  T.clear();
  T.fire('host', 'g1');
  T.run(RULES.respawn - 0.2);
  assert.equal(v.alive, false);
  assert.equal(T.ev('dmg').length, 0, 'the downed cannot be hit');
  T.run(0.3);
  assert.equal(v.alive, true);
  assert.equal(v.hp, RULES.hp);
});

test('assists: everyone who hurt the victim in the last assistWindow seconds gets an assist and +1 energy', () => {
  const T = boot({ set: { mode: 'ffa', mins: 5 } });
  T.join('g1', 'Bo'); T.join('g2', 'Cy'); T.join('g3', 'Di');
  T.begin();
  T.put('host', -3, 0); T.put('g1', 3, 0); T.put('g2', 0, 3); T.put('g3', 0, -3);
  T.fire('g2', 'g1');
  T.run(RULES.assistWindow + 0.5);                             // too long ago by the time of the tag
  T.fire('g3', 'g1');
  T.run(1);
  T.clear();
  T.tag('host', 'g1');
  T.tick();
  assert.deepEqual(T.ev('kill')[0].assists, ['g3']);
  assert.deepEqual([T.p('g3').a, T.p('g2').a], [1, 0]);
  assert.deepEqual(T.ev('energy').map((e) => [e.id, e.amt, e.why]), [['g3', 1, 'assist'], ['host', 2, 'tag']]);
  assert.equal(T.p('g3').score, 0, 'free for all ranks by tags alone');
  assert.equal(T.p('host').score, 100);
});

test('streaks: milestone lines go to the tagger, a down resets the streak, tagging your last tagger is payback', () => {
  const T = boot({ set: { mode: 'ffa', mins: 5 } });
  T.join('g1', 'Bo'); Host.addBot(1); Host.addBot(1);
  T.begin();
  T.put('host', -3, 0); T.put('g1', 3, 0); T.put('b1', 0, 3); T.put('b2', 0, -3);
  const again = (id) => { const p = T.p(id); p.alive = true; p.hp = 100; p.guardUntil = 0; };
  const lines = () => T.ev('say').map((e) => e.line + '>' + e.to);
  T.tag('host', 'b1'); T.tick();
  assert.deepEqual(lines(), ['first>null']);
  T.clear(); T.tag('host', 'b2'); T.tick();
  assert.deepEqual([T.ev('kill')[0].streak, lines()], [2, ['double>host']]);
  again('b1'); T.clear(); T.tag('host', 'b1'); T.tick();
  assert.deepEqual(lines(), ['triple>host']);
  again('b2'); T.clear(); T.tag('host', 'b2'); T.tick();
  assert.deepEqual(lines(), [], 'four in a row is not a milestone');
  again('b1'); T.clear(); T.tag('host', 'b1'); T.tick();
  assert.deepEqual(lines(), ['rampage>host']);
  assert.equal(T.p('host').best, 5);
  T.clear(); T.tag('g1', 'host'); T.tick();
  assert.deepEqual([T.p('host').streak, T.p('host').best, T.p('g1').streak], [0, 5, 1]);
  assert.deepEqual(lines(), [], 'one tag against five: no lead, no streak');
  again('host'); T.clear(); T.tag('host', 'g1'); T.tick();
  assert.deepEqual(lines(), ['payback>host']);
  assert.equal(T.ev('kill')[0].streak, 1, 'the streak started over');
  again('g1'); T.clear(); T.tag('host', 'g1'); T.tick();
  assert.deepEqual(lines(), ['double>host'], 'payback is only said once per grudge');
  again('b1'); T.clear();                                       // the drone I tagged three times gets me back
  const drone = T.p('b1');
  T.p('host').hp = 1;
  assert.equal(T.api.fire(drone, { w: drone.w, yaw: 0, pitch: 0, hit: { id: 'host', zone: 'body' } }), true);
  T.tick();
  assert.deepEqual([T.ev('kill').map((e) => e.by + '>' + e.to), lines()], [['b1>host'], []], 'payback for a drone: nobody to tell');
  again('host'); again('b2'); T.p('host').streak = 9; T.clear(); T.tag('host', 'b2'); T.tick();
  assert.deepEqual([T.ev('kill')[0].streak, lines()], [10, ['legendary>host']]);
  assert.deepEqual(STREAKS.map((s) => s.line), ['double', 'triple', 'rampage', 'unstoppable', 'legendary']);
});

test('lead changes: free for all tells the two players, team modes the two teams', () => {
  const T = boot({ set: { mode: 'ffa', mins: 5 } });
  T.join('g1', 'Bo'); Host.addBot(1);
  T.begin();
  T.put('host', -3, 0); T.put('g1', 3, 0); T.put('b1', 0, 3);
  const again = () => { const p = T.p('b1'); p.alive = true; p.hp = 100; p.guardUntil = 0; };
  const lines = () => T.ev('say').map((e) => e.line + '>' + e.to);
  T.tag('host', 'b1'); T.tick();                                // host 1 (first tag: the lead is implied)
  again(); T.clear(); T.tag('g1', 'b1'); T.tick();              // 1 : 1
  assert.deepEqual(lines(), [], 'a tie changes nothing');
  T.p('g1').streak = 0;
  again(); T.clear(); T.tag('g1', 'b1'); T.tick();              // g1 leads 2 : 1
  assert.deepEqual(lines(), ['lead_lost>host', 'lead_taken>g1']);
  T.p('host').streak = 0; T.p('host').k = 2;
  again(); T.clear(); T.tag('host', 'b1'); T.tick();            // host back in front 3 : 2
  assert.deepEqual(lines(), ['lead_lost>g1', 'lead_taken>host']);

  const M2 = boot({ set: { mode: 'team', mins: 5 } });
  M2.join('g1', 'Bo'); Host.addBot(1, 1); Host.addBot(1, 2);
  M2.begin();
  M2.put('host', -3, 0); M2.put('g1', 3, 0); M2.put('b1', -3, 3); M2.put('b2', 3, 3);
  H.score[1] = 3; H.score[2] = 3;
  M2.tag('host', 'b2'); M2.tick();
  assert.deepEqual(M2.ev('say').map((e) => e.line + '>' + e.to), ['first>null'], 'the first tag outranks the lead line');
  const up = (id) => { const p = M2.p(id); p.alive = true; p.hp = 100; p.guardUntil = 0; };
  M2.p('g1').streak = 5;
  M2.clear(); M2.tag('g1', 'b1'); M2.tick();                    // 4 : 4
  up('b1'); M2.clear(); M2.tag('g1', 'b1'); M2.tick();          // Frost leads 4 : 5
  assert.deepEqual(M2.ev('say').map((e) => e.line + '>' + e.to), ['lead_lost>t1', 'unstoppable>g1', 'lead_taken>t2']);
});

test('energy: +1 every energyEvery seconds alive, never past energyMax, and the clock stops while down', () => {
  const T = boot({ set: { mode: 'ffa', mins: 10 } });
  T.join('g1', 'Bo');
  T.begin();
  T.put('host', -3, 0); T.put('g1', 3, 0);
  const t0 = T.p('host').energyT;
  T.run(RULES.energyEvery - t0 - 0.2);
  assert.equal(T.p('host').energy, RULES.energyStart);
  T.run(0.3);
  assert.equal(T.p('host').energy, RULES.energyStart + 1);
  assert.deepEqual(T.ev('energy').filter((e) => e.id === 'host'), [{ k: 'energy', id: 'host', amt: 1, why: 'time' }]);
  T.p('host').energy = RULES.energyMax - 1;
  T.clear();
  T.run(RULES.energyEvery * 3);
  assert.equal(T.p('host').energy, RULES.energyMax, 'capped');
  assert.equal(T.ev('energy').filter((e) => e.id === 'host').length, 1, 'no event when nothing was gained');
  T.tag('host', 'g1');
  assert.equal(T.p('host').energy, RULES.energyMax, 'a tag cannot overfill either');
  const g = T.p('g1');
  g.energy = 0; g.energyT = RULES.energyEvery - 1; g.respawnAt = H.now + 30;
  T.run(5);
  assert.equal(g.energy, 0, 'no trickle while down');
  g.respawnAt = H.now; T.run(1.2);
  assert.equal(g.energy, 1, 'it picks up where it left off');
});

test('respawn: a spawn away from the foes, a spawn event, fresh health and no guard; stale poses are ignored', () => {
  const T = boot({ set: { mode: 'team', mins: 5 } });
  T.join('g1', 'Bo'); Host.addBot(2, 2);
  T.begin();
  T.put('host', -3, 0); T.put('g1', 3, 0); T.put('b1', 20, 5);
  T.p('g1').shield = 0;
  T.tag('host', 'g1');
  T.clear();
  T.run(RULES.respawn + 0.1);
  const g = T.p('g1'), sp = T.ev('spawn')[0];
  assert.deepEqual(sp, { k: 'spawn', id: 'g1', x: 29.5, z: g.z, yaw: 270 });
  assert.ok(Arena.ARENA.spawns[2].some((s) => s.x === g.x && s.z === g.z), 'a Frost spawn');
  assert.deepEqual([g.alive, g.hp, g.shield], [true, RULES.hp, 0]);
  assert.equal(T.last('snap').players.find((p) => p.id === 'g1').guard, false);
  // the guest's client has not heard yet and still reports where it fell
  Host.onMessage('g1', { t: 'in', x: 3, z: 0, yaw: 10, pitch: 0, w: 'pulse', ads: false });
  assert.deepEqual([g.x, g.z], [29.5, sp.z], 'held at the spawn');
  Host.onMessage('g1', { t: 'in', x: 28.9, z: sp.z, yaw: 265, pitch: 3, w: 'scatter', ads: true });
  assert.deepEqual([g.x, g.yaw, g.pitch, g.w, g.ads], [28.9, 265, 3, 'scatter', true], 'a pose from the new place is accepted');
  T.fire('host', 'g1');
  T.tick();
  assert.ok(g.hp < RULES.hp, 'no guard: the first shot counts');
  T.run(RULES.spawnGuard);
  assert.equal(T.last('snap').players.find((p) => p.id === 'g1').guard, false);
  // two tagged at once do not come back on top of each other
  T.put('g1', 3, 0); T.put('b1', 3, 2);
  T.p('g1').guardUntil = 0;
  T.tag('host', 'g1'); T.tag('host', 'b1');
  T.run(RULES.respawn + 0.2);
  assert.ok(U.dist2(T.p('g1').x, T.p('g1').z, T.p('b1').x, T.p('b1').z) > 1.5);
  // free for all: the spawn is chosen away from the others
  const F = boot({ set: { mode: 'ffa', mins: 5 } });
  F.join('g1', 'Bo');
  F.begin();
  F.put('host', -29, -15); F.put('g1', -27, -15);
  F.tag('host', 'g1');
  F.run(RULES.respawn + 0.1);
  assert.ok(U.dist2(F.p('g1').x, F.p('g1').z, -29, -15) > 25, 'far from the tagger');
});

wallTest('poses: in updates the record, sanitised — no walking through boxes, no teleporting, no garbage', () => {
  const T = boot({ set: { mode: 'ffa', mins: 5 } });
  T.join('g1', 'Bo');
  T.begin();
  const g = T.put('g1', 0, 0);
  T.tick();
  Host.onMessage('g1', { t: 'in', x: 0.3, z: 0.1, yaw: 725.26, pitch: -200, w: 'scatter', ads: 1, fix: false, acc: 0, seen: null });
  assert.deepEqual([g.x, g.z, g.yaw, g.pitch, g.w, g.ads], [0.3, 0.1, 725.26 - 720, -80, 'scatter', true]);
  assert.ok(near(g.yaw, 5.26, 1e-9));
  Host.onMessage('g1', { t: 'in', x: NaN, z: 5, yaw: 'north', pitch: null, w: 'longshot' });
  assert.deepEqual([g.x, g.z, g.w], [0.3, 0.1, 'scatter'], 'bad numbers and a weapon not carried are ignored');
  Host.onMessage('g1', { t: 'in', x: 0, z: -5.2 });             // inside the test wall
  assert.equal(WALLED.blocked('sim', g.x, g.z, 0.37), false, 'pushed out of the wall');
  assert.ok(Math.abs(g.z + 5.2) > 1.25 + 0.37, 'and standing beside it: ' + g.z);
  T.put('g1', 0, 0);
  T.tick();
  Host.onMessage('g1', { t: 'in', x: 25, z: 0 });
  assert.ok(g.x < 2.5, 'a 25 m jump in one tick is cut down to a sprint: ' + g.x);
  T.run(1);
  Host.onMessage('g1', { t: 'in', x: 25, z: 0 });
  assert.ok(g.x > 4 && g.x < 9.5, 'and catches up at walking pace: ' + g.x);
  Host.onMessage('g1', { t: 'in', x: 500, z: 500 });
  assert.ok(g.x <= Arena.ARENA.maxX && g.z <= Arena.ARENA.maxZ, 'never outside the yard');
  // the downed do not move in the yard
  T.put('g1', 0, 0); T.put('host', 3, 0);
  T.tag('host', 'g1');
  Host.onMessage('g1', { t: 'in', x: 1, z: 1, ads: true });
  assert.deepEqual([g.x, g.z, g.ads], [0, 0, false]);
});

// =====================================================================================================================
// Gadgets
// =====================================================================================================================
const use = (id, g, o = {}) => Host.onMessage(id, { t: 'use', g, ...o });
/** A team match with guests on chosen teams, e.g. squad({ g1: 2, g2: 1 }). The host is on Ember (1). Guards off. */
function squad(teams, set = {}) {
  const T = boot({ set: { mode: 'team', mins: 5, ...set } });
  for (const [id, team] of Object.entries(teams)) { T.join(id, id.toUpperCase()); Host.onMessage(id, { t: 'team', team }); }
  T.begin();
  return T;
}

test('gadgets spend exactly their cost; refused without energy, while down, without a spot, or by an unknown name', () => {
  const T = duel();
  const me = T.p('host');
  assert.equal(me.energy, RULES.energyStart);
  use('host', 'strike', { x: 3, z: 0 });                       // costs 7, I have 3
  use('host', 'banana'); use('host', 'toString'); use('host');
  use('host', 'nade');                                         // no spot
  use('host', 'nade', { x: 'left', z: null });
  me.alive = false;
  use('host', 'shield');
  me.alive = true;
  T.tick();
  assert.equal(T.ev('gadget').length, 0);
  assert.equal(me.energy, RULES.energyStart);
  me.energy = 10;
  use('host', 'shield'); use('host', 'shield');                // a double tap is one shield
  T.tick();
  assert.equal(T.ev('gadget').length, 1);
  assert.equal(me.energy, 8);
  for (const g of Object.values(GADGETS)) {
    T.run(0.4); me.energy = 10; T.clear();
    use('host', g.id, { x: 20, z: 15, yaw: 90, pitch: 30 });
    T.tick();
    assert.equal(me.energy, 10 - g.cost, g.id + ' costs ' + g.cost);
    assert.deepEqual(T.ev('gadget').map((e) => [e.by, e.g]), [['host', g.id]]);
  }
});

test('shield: 80 points for 6 seconds in front of health; raising it does not end spawn protection', () => {
  const T = duel();
  const me = T.p('host'), mine = () => T.last('snap').players.find((p) => p.id === 'host');
  me.guardUntil = H.now + 1;
  use('host', 'shield');
  T.tick();
  assert.deepEqual(T.ev('gadget'), [{ k: 'gadget', by: 'host', g: 'shield', dur: GADGETS.shield.dur }]);
  assert.deepEqual([me.shield, me.energy, mine().shield, mine().guard], [80, 1, 80, true]);
  me.guardUntil = 0;
  T.clear();
  T.fire('g1', 'host', { w: 'scatter', n: 4 });                // 4 x 15 at 6 m
  T.tick();
  const past = 60 * WEAPONS.scatter.pen * SHIELD_PEN;            // 13.5 gets past the shield
  assert.deepEqual(T.ev('dmg')[0], { k: 'dmg', to: 'host', by: 'g1', amt: 60, src: 'scatter', zone: 'body', hp: 87, absorbed: 47 });
  assert.deepEqual([me.shield, me.hp], [80 - 60 + past, 100 - past]);
  T.clear();
  T.run(1);
  T.fire('g1', 'host', { w: 'scatter', n: 4 });
  T.tick();
  assert.deepEqual([T.ev('dmg')[0].absorbed, T.ev('dmg')[0].hp, me.shield, me.hp], [34, 60, 0, 60], 'what the shield cannot take goes through');
  me.energy = 2;
  use('host', 'shield');
  T.run(GADGETS.shield.dur - 0.2);
  assert.equal(me.shield, 80);
  T.run(0.3);
  assert.deepEqual([me.shield, mine().shield], [0, 0], 'it runs out by itself');
});

wallTest('flash: arcs to the spot, pops after flight + fuse, blinds by line of sight — foes fully, friends and the thrower half', () => {
  const T = squad({ g1: 2, g2: 1, g3: 2, g4: 2, g5: 2 });
  T.put('host', -3, 0); T.put('g1', 3, 0); T.put('g2', -2, 2);
  T.put('g3', 3, -6.9);                                         // 7.9 m away but behind the test wall
  T.put('g4', 4, 1).guardUntil = H.now + 30;                    // fresh from a respawn
  T.put('g5', 12, 1);                                           // 9 m: outside the radius
  use('host', 'flash', { x: 3, z: 1 });
  T.tick();
  assert.deepEqual(T.ev('gadget'), [{ k: 'gadget', by: 'host', g: 'flash', from: [-3, 1.42, 0], to: [3, 0, 1], dur: 0.7, fuse: 0.35 }]);
  assert.equal(T.p('host').energy, 0);
  T.tick(14);
  assert.equal(T.ev('boom').length, 0, 'one second: still in the air');
  T.tick();
  assert.deepEqual(T.ev('boom'), [{ k: 'boom', kind: 'flash', p: [3, 0.5, 1], r: 8 }]);
  assert.deepEqual(T.ev('blind'), [{ k: 'blind', id: 'host', dur: 1.4 }, { k: 'blind', id: 'g1', dur: 2.8 }, { k: 'blind', id: 'g2', dur: 1.4 }]);
  assert.ok(near(T.p('g1').blindUntil, H.now + GADGETS.flash.blind, 1e-9), 'p.blindUntil is what the drone AI reads');
  assert.ok(near(T.p('g2').blindUntil, H.now + 1.4, 1e-9));
  assert.deepEqual([T.p('g3').blindUntil, T.p('g4').blindUntil, T.p('g5').blindUntil], [0, 0, 0]);
  assert.equal(T.ev('dmg').length, 0, 'a flash does no damage');
});

wallTest('grenade: damage falls off with distance, a wall gives shelter, friends are safe, the thrower takes half', () => {
  const T = squad({ g1: 2, g2: 1, g3: 2 });
  const me = T.put('host', -3, 0);
  T.put('g1', 3, 0); T.put('g2', 3.5, 1); T.put('g3', 3, 2.5);
  use('host', 'nade', { x: 3, z: 0 });
  T.tick();
  assert.deepEqual(T.ev('gadget'), [{ k: 'gadget', by: 'host', g: 'nade', from: [-3, 1.42, 0], to: [3, 0, 0], dur: 0.8, fuse: 1.1 }]);
  T.clear();
  T.tick(27);
  assert.equal(T.ev('boom').length, 0, '1.87 s: the fuse is still burning');
  T.tick();
  assert.deepEqual(T.ev('boom'), [{ k: 'boom', kind: 'nade', p: [3, 0.5, 0], r: 6.5 }]);
  assert.deepEqual(T.ev('dmg'), [
    { k: 'dmg', to: 'host', by: 'host', amt: 15, src: 'nade', zone: 'body', hp: 85, absorbed: 0 },   // 6 m: 30.4, halved
    { k: 'dmg', to: 'g1', by: 'host', amt: 95, src: 'nade', zone: 'body', hp: 5, absorbed: 0 },      // at the centre
    { k: 'dmg', to: 'g3', by: 'host', amt: 68, src: 'nade', zone: 'body', hp: 32, absorbed: 0 },     // 2.5 m
  ]);
  assert.ok(near(T.p('g3').hp, 100 - U.blastDmg(2.5, 6.5, GADGETS.nade.dmg), 1e-9));
  assert.ok(near(me.hp, 100 - U.blastDmg(6, 6.5, GADGETS.nade.dmg) * 0.5, 1e-9), 'own explosives: 50 %');
  assert.equal(T.p('g2').hp, 100, 'no friendly fire');
  assert.equal(me.dmg, 95 + U.blastDmg(2.5, 6.5, GADGETS.nade.dmg), 'damage dealt counts foes only');
  // shelter: the test wall stands between the blast and g3; g1 is in the open and goes down
  T.put('g3', 3, -6.9);
  me.energy = 10; T.clear();
  use('host', 'nade', { x: 3, z: -3.3 });
  T.run(2);
  assert.deepEqual(T.ev('boom').map((e) => e.p), [[3, 0.5, -3.3]]);
  assert.deepEqual(T.ev('dmg').map((e) => e.to), ['g1'], 'g3 is 3.6 m away behind the wall, the thrower is out of reach');
  assert.deepEqual(T.ev('kill'), [{ k: 'kill', by: 'host', to: 'g1', src: 'nade', head: false, streak: 1, assists: [], first: true }]);
  assert.ok(near(T.p('g3').hp, 31.923, 1e-3), 'untouched by the second one');
  // a throw past the gadget range lands at the range; a spot outside the fence is moved inside it
  T.put('host', -29, 0); me.energy = 10; T.clear();
  use('host', 'nade', { x: 31, z: 0 });
  T.tick();
  assert.deepEqual(T.ev('gadget')[0].to, [-3, 0, 0], '26 m');
  T.run(0.4);
  use('host', 'nade', { x: -29, z: 60 });
  T.tick();
  assert.deepEqual(T.ev('gadget')[1].to, [-29, 0, 21.7], 'kept inside the yard');
});

test('grenade: blowing yourself up is a down, not a tag; spawn guard shrugs explosions off', () => {
  const T = duel();
  const me = T.p('host'), foe = T.p('g1');
  me.hp = 30;
  T.fire('g1', 'host');                                         // g1 softens me up: 19 left
  T.tick();
  foe.guardUntil = H.now + 30;
  T.put('g1', -2, 0.5);                                         // and stands right next to my own grenade
  T.put('b1', 20, 15);
  T.clear();
  use('host', 'nade', { x: -3, z: 0.5 });
  T.run(2);
  assert.deepEqual(T.ev('dmg'), [{ k: 'dmg', to: 'host', by: 'host', amt: 45, src: 'nade', zone: 'body', hp: 0, absorbed: 0 }]);
  assert.deepEqual(T.ev('kill'), [{ k: 'kill', by: 'host', to: 'host', src: 'nade', head: false, streak: 0, assists: ['g1'], first: false }]);
  assert.deepEqual([me.k, me.d, me.alive, me.score, me.dmg], [0, 1, false, 0, 0]);
  assert.deepEqual([foe.k, foe.a, foe.energy, foe.hp], [0, 1, RULES.energyStart + 1, 100], 'the foe who hurt me gets the assist; guarded, it takes no blast');
  assert.deepEqual(T.last('snap').score, { 1: 0, 2: 0 }, 'nobody scored a tag');
  assert.equal(T.says('first').length, 0, 'and the first tag is still to come');
});

test('real world: nobody is hurt by their own blast (there is no stepping back from it); the range still halves it', () => {
  for (const world of ['ar', 'sim']) {
    const T = boot({ role: 'solo', set: { mode: 'ffa', world, botCount: 1, botLevel: 1, mins: 5, space: 'room' } });
    T.begin();
    const me = T.p('host'), foe = T.p('b1');
    foe.guardUntil = 0; me.guardUntil = 0;
    T.put('host', 0, 0, 90); T.put('b1', 4, 0, 270);
    T.clear();
    use('host', 'nade', { x: 2, z: 0 });                          // 2 m from me, 2 m from the drone: both well inside the 6.5 m blast
    T.run(2);
    const dmg = T.ev('dmg').filter((e) => e.src === 'nade'), hit = dmg.find((e) => e.to === 'b1'), own = dmg.find((e) => e.to === 'host');
    assert.ok(hit && hit.amt > 40, world + ': the drone is hurt: ' + JSON.stringify(dmg));
    if (world === 'ar') assert.ok(!own && me.hp === 100, 'real world: the thrower takes nothing: ' + JSON.stringify(dmg));
    else assert.ok(own && own.amt > 15 && own.amt < hit.amt, 'range: the thrower takes the halved blast: ' + JSON.stringify(dmg));
  }
});

wallTest('rocket: flies along the aim, bursts beside the first foe it passes, or just short of the wall it hits', () => {
  const T = duel();
  const me = T.p('host');
  me.energy = 10;
  use('host', 'rocket', { yaw: 90, pitch: 0 });
  T.tick();
  assert.deepEqual(T.ev('gadget'), [{ k: 'gadget', by: 'host', g: 'rocket', from: [-3, 1.5, 0], d: [1, 0, 0], speed: 30, maxT: 1.17 }]);
  T.tick();
  assert.equal(T.ev('boom').length, 0, 'two ticks: 4 m out, still 2 m short of g1');
  T.tick();
  assert.deepEqual(T.ev('boom'), [{ k: 'boom', kind: 'rocket', p: [2, 1.5, 0], r: 4.5 }], 'within 1.4 m of g1');
  assert.deepEqual(T.ev('dmg').map((e) => [e.to, e.by, e.amt, e.src, e.hp]), [['g1', 'host', 92, 'rocket', 8], ['b1', 'host', 62, 'rocket', 38]]);
  assert.ok(near(T.p('b1').hp, 100 - U.blastDmg(Math.hypot(1, 2.5), 4.5, GADGETS.rocket.dmg), 1e-9));
  assert.equal(me.hp, 100, '5 m behind it: outside the blast');
  // into the test wall 3.95 m north of me; a drone hides right behind it
  T.put('b1', -3, -6.9);
  T.run(0.4); T.clear();
  use('host', 'rocket', { yaw: 0, pitch: 0 });
  T.tick();
  assert.equal(T.ev('gadget')[0].maxT, 0.13);
  assert.equal(T.ev('boom').length, 0);
  T.tick();
  assert.deepEqual(T.ev('boom'), [{ k: 'boom', kind: 'rocket', p: [-3, 1.5, -3.7], r: 4.5 }], '25 cm short of the wall');
  assert.deepEqual(T.ev('dmg'), [{ k: 'dmg', to: 'host', by: 'host', amt: 22, src: 'rocket', zone: 'body', hp: 78, absorbed: 0 }], 'my own rocket: half');
  assert.ok(near(T.p('b1').hp, 37.87, 0.01), 'the wall sheltered the drone 3.2 m from the blast');
  // into the sky: it flies its 70 m and bursts harmlessly
  T.run(0.4); T.clear(); me.energy = 10;
  use('host', 'rocket', { yaw: 90, pitch: 80 });
  T.run(2.2);
  assert.equal(T.ev('boom').length, 0);
  T.run(0.3);
  assert.equal(T.ev('boom').length, 1);
  assert.ok(T.ev('boom')[0].p[1] > 65, 'high above the yard');
  assert.equal(T.ev('dmg').length, 0);
  assert.equal(H.fx.length, 0, 'nothing left in flight');
});

wallTest('turret: arms, locks on the nearest visible foe, fires three times a second, tags for its owner, expires', () => {
  const T = duel();
  const me = T.p('host'), foe = T.p('g1'), tur = () => T.last('snap').ents.turrets;
  me.energy = 10;
  T.put('b1', 3, -12);                                          // in reach, but the test wall hides it from the turret
  use('host', 'turret', { x: 0, z: 0 });
  T.tick();
  assert.deepEqual(T.ev('gadget'), [{ k: 'gadget', by: 'host', g: 'turret', to: [0, 0, 0], id: 't1' }]);
  assert.deepEqual(T.says('turret_up'), [{ k: 'say', line: 'turret_up', to: 'host' }]);
  assert.deepEqual(tur(), [{ id: 't1', owner: 'host', team: 1, x: 0, z: 0, yaw: 90, hp: GADGETS.turret.hp }]);
  assert.equal(me.energy, 5);
  T.tick(13);
  assert.equal(T.ev('turret').length, 0, 'the first second it only arms');
  T.clear();
  T.run(3);
  const fires = T.ev('turret'), hits = fires.filter((e) => e.hit), dmg = T.ev('dmg');
  assert.equal(fires.length, 9, 'one shot every third of a second');
  assert.ok(fires.every((e) => e.op === 'fire' && e.id === 't1' && e.to[1] === 1.1 && Math.abs(e.to[0] - 3) <= 0.9));
  assert.ok(hits.every((e) => e.to[0] === 3 && e.to[2] === 0), 'hits point at the chest');
  assert.ok(fires.filter((e) => !e.hit).every((e) => near(Math.abs(e.to[0] - 3), 0.9, 1e-9) && near(Math.abs(e.to[2]), 0.45, 1e-9)), 'misses pass beside the target');
  assert.ok(hits.length >= 4 && hits.length <= 9, 'most shots land at 3 m: ' + hits.length);
  assert.equal(dmg.length, hits.length);
  assert.ok(dmg.every((e) => e.to === 'g1' && e.by === 'host' && e.amt === GADGETS.turret.dmg && e.src === 'turret' && e.zone === 'body'));
  assert.equal(foe.hp, 100 - 6 * hits.length);
  assert.equal(T.p('b1').hp, 100, 'never fired at what it cannot see');
  foe.guardUntil = H.now + 100;                                 // a spawn-guarded target is left alone
  T.clear();
  T.run(2);
  assert.equal(T.ev('turret').length, 0);
  assert.notEqual(tur()[0].yaw, 90, 'idle turrets sweep');
  foe.guardUntil = 0; foe.hp = 1;
  T.run(2);
  assert.deepEqual(T.ev('kill'), [{ k: 'kill', by: 'host', to: 'g1', src: 'turret', head: false, streak: 1, assists: [], first: true }]);
  assert.equal(me.k, 1);
  T.clear();
  T.run(GADGETS.turret.life - 8.2);
  assert.equal(tur().length, 1, '29.7 seconds after it was placed');
  T.run(0.4);
  assert.deepEqual(T.ev('turret').filter((e) => e.op !== 'fire'), [{ k: 'turret', op: 'expire', id: 't1' }]);
  assert.deepEqual(tur(), []);
});

wallTest('turret: foes shoot it down (its own side cannot), explosions break it, one per owner, it leaves with its owner', () => {
  const T = squad({ g1: 2, g2: 1, g3: 2 });
  const me = T.put('host', -3, 0, 90), owner = T.put('g1', 3, 0), tur = () => T.last('snap').ents.turrets;
  T.put('g2', -3, 2); T.put('g3', 3, 2);
  const shoot = (by, w, id, n = 1) => {
    const a = T.p(by); a.tok = {}; a.tokAt = {};
    Host.onMessage(by, { t: 'fire', w, yaw: U.bearing(a.x, a.z, 1, 0), pitch: -12, hits: Array.from({ length: n }, () => ({ turret: id, dist: 4 })) });
  };
  owner.energy = 10;
  use('g1', 'turret', { x: 1, z: 0 });
  T.tick();
  assert.deepEqual(tur(), [{ id: 't1', owner: 'g1', team: 2, x: 1, z: 0, yaw: 270, hp: 90 }]);
  shoot('g1', 'pulse', 't1'); shoot('g3', 'pulse', 't1'); shoot('host', 'pulse', 'nope');
  T.tick();
  assert.equal(tur()[0].hp, 90, 'the owner, a team-mate and a made-up id do nothing');
  T.clear();
  shoot('host', 'pulse', 't1');
  T.tick();
  assert.deepEqual(T.ev('shot')[0].hits, [{ turret: 't1', zone: 'body', p: [1, 0.7, 0] }]);
  assert.equal(tur()[0].hp, 68);
  shoot('host', 'scatter', 't1', 4);
  T.tick();
  assert.equal(tur()[0].hp, 8);
  T.clear();
  shoot('host', 'pulse', 't1');
  T.tick();
  assert.deepEqual(T.ev('turret').filter((e) => e.op !== 'fire'), [{ k: 'turret', op: 'die', id: 't1' }]);
  assert.deepEqual(T.ev('boom'), [{ k: 'boom', kind: 'turret', p: [1, 0.7, 0], r: 2 }]);
  assert.deepEqual(T.ev('energy').filter((e) => e.id === 'host'), [{ k: 'energy', id: 'host', amt: 1, why: 'turret' }]);
  assert.deepEqual(tur(), []);
  assert.deepEqual([me.shots, me.hits], [4, 3], 'turret hits count for accuracy');
  // one each: a second turret replaces the first
  owner.energy = 10; T.run(0.4);
  use('g1', 'turret', { x: 1, z: 0 });
  T.run(0.4); T.clear();
  use('g1', 'turret', { x: 2, z: 1 });
  T.tick();
  assert.deepEqual(T.ev().filter((e) => e.k === 'turret' && e.op !== 'fire' || e.k === 'gadget').map((e) => e.k + ':' + (e.op || e.g) + ':' + e.id), ['turret:expire:t2', 'gadget:turret:t3']);
  assert.deepEqual(tur().map((u) => [u.id, u.x, u.z]), [['t3', 2, 1]]);
  // no line of sight, no damage
  T.put('host', 0, -12);
  shoot('host', 'pulse', 't3');
  T.tick();
  assert.equal(tur()[0].hp, 90);
  // a grenade next to it breaks it
  T.put('host', -3, 0); me.energy = 10; me.hp = 1000; T.clear();
  use('host', 'nade', { x: 2, z: 1 });
  T.run(2);
  assert.deepEqual(T.ev('turret').filter((e) => e.op !== 'fire'), [{ k: 'turret', op: 'die', id: 't3' }]);
  assert.equal(T.ev('energy').filter((e) => e.id === 'host' && e.why === 'turret').length, 1);
  // and a turret does not outlive its owner's connection
  owner.alive = true; owner.hp = 100; owner.energy = 10; T.run(0.4);
  use('g1', 'turret', { x: 1, z: 0 });
  T.tick(); T.clear();
  Host.onMessage('g1', { t: 'bye' });
  T.tick();
  assert.deepEqual(T.ev('turret'), [{ k: 'turret', op: 'expire', id: 't4' }]);
  assert.deepEqual(T.ev('toast'), [{ k: 'toast', text: 'G1 left the match.', who: 'G1', to: null }]);
  assert.deepEqual(tur(), []);
});

test('airstrike: a warning for those under it, then three blasts over 1.2 s around the mark', () => {
  const T = squad({ g1: 2, g2: 1, g3: 2 });
  const me = T.put('host', -3, 0);
  T.put('g1', 3, 0); T.put('g2', 5, 3); T.put('g3', 25, 15);
  me.energy = 10;
  use('host', 'strike', { x: 3, z: 0 });
  T.tick();
  assert.deepEqual(T.ev('gadget'), [{ k: 'gadget', by: 'host', g: 'strike', to: [3, 0, 0], dur: GADGETS.strike.warn }]);
  assert.deepEqual(T.ev('say').map((e) => e.line + '>' + e.to), ['strike_in>host', 'strike_in>g1'], 'me (6 m from the mark) and the foe on it; not my team-mate');
  assert.equal(me.energy, 3);
  T.clear();
  T.tick(43);
  assert.equal(T.ev('boom').length, 0, 'three seconds of siren');
  T.tick();
  assert.deepEqual(T.ev('boom'), [{ k: 'boom', kind: 'strike', p: [3, 0.5, 0], r: 6.3 }], 'the first one lands on the mark');
  assert.deepEqual(T.ev('dmg').map((e) => [e.to, e.amt, e.src, e.hp]), [['host', 17, 'strike', 84], ['g1', 100, 'strike', 0]]);
  assert.deepEqual(T.ev('kill'), [{ k: 'kill', by: 'host', to: 'g1', src: 'strike', head: false, streak: 1, assists: [], first: true }]);
  assert.equal(T.p('g2').hp, 100, 'friends are safe under my strike');
  T.tick(8);
  assert.equal(T.ev('boom').length, 1);
  T.tick();
  assert.equal(T.ev('boom').length, 2, '0.6 s later');
  T.tick(8);
  assert.equal(T.ev('boom').length, 2);
  T.tick();
  const booms = T.ev('boom');
  assert.equal(booms.length, 3, 'and 0.6 s after that');
  assert.ok(booms.every((b) => b.kind === 'strike' && b.r === 6.3 && b.p[1] === 0.5 && U.dist2(b.p[0], b.p[2], 3, 0) <= GADGETS.strike.radius * 0.4 + 0.7));
  assert.ok(booms.slice(1).some((b) => U.dist2(b.p[0], b.p[2], 3, 0) > 0.2), 'the others scatter');
  assert.equal(H.fx.length, 0);
  // from a safe distance the owner hears the other line; a mark past the range is pulled in and kept in the yard
  T.put('host', -20, 0); me.energy = 10; me.hp = 100; T.clear();
  use('host', 'strike', { x: 3, z: 0 });
  T.tick();
  assert.deepEqual(T.ev('say').map((e) => e.line + '>' + e.to), ['strike_out>host']);
  T.run(0.4); me.energy = 10; T.clear();
  use('host', 'strike', { x: 500, z: 0 });
  T.tick();
  assert.deepEqual(T.ev('gadget')[0].to, [31.7, 0, 0]);
});

test('airstrike in the real world: my own strike cannot hurt me, so I hear strike_out and never "take cover"; the range still warns me', () => {
  for (const world of ['ar', 'sim']) {
    const T = boot({ role: 'solo', set: { mode: 'ffa', world, botCount: 1, botLevel: 1, mins: 5, space: 'room' } });
    T.begin();
    const me = T.put('host', 0, 0);
    T.put('b1', 30, 20);
    me.energy = 10;
    use('host', 'strike', { x: 0, z: -6 });                       // a Room throw at nobody: 6 m ahead, inside the 9 m the warning covers
    T.tick();
    assert.deepEqual(T.ev('say').map((e) => e.line + '>' + e.to), [(world === 'ar' ? 'strike_out' : 'strike_in') + '>host'], world);
    T.run(GADGETS.strike.warn + GADGETS.strike.spreadT + 0.2);
    assert.equal(T.ev('boom').length, 3, world + ': the strike came down');
    assert.equal(me.hp < 100, world === 'sim', world + ': the line told the truth (health ' + me.hp + ')');
  }
});

// =====================================================================================================================
// What the drone AI may do (SPEC 6.3)
// =====================================================================================================================
/** duel() with the drone holding a known loadout. */
function droneDuel() {
  const T = duel();
  const bot = T.p('b1');
  bot.slots = ['pulse', 'scatter']; bot.w = 'pulse'; bot.ammo = { pulse: WEAPONS.pulse.mag, scatter: WEAPONS.scatter.mag };
  return T;
}

wallTest('drone API: api.H is the live host state; foes and canSee answer for records', () => {
  const T = droneDuel();
  const api = T.api, bot = T.p('b1'), me = T.p('host');
  assert.equal(api.H, Host.H);
  assert.deepEqual(Object.keys(api).sort(), ['H', 'alone', 'canSee', 'eyes', 'fire', 'foes', 'posts', 'reload', 'room', 'set', 'swap', 'use']);
  for (const k of ['players', 'set', 'world', 'phase', 'now', 'centre', 'ents', 'rng']) assert.ok(k in api.H, 'api.H.' + k);
  assert.ok(api.H.players instanceof Map && api.H.players.get('b1') === bot);
  assert.deepEqual([api.H.phase, api.H.world, api.H.set.mode, api.H.centre], ['play', 'sim', 'team', { x: 0, z: 0 }]);
  assert.deepEqual(Object.keys(api.H.ents).sort(), ['drops', 'turrets', 'wave', 'zone']);
  const r = api.H.rng();
  assert.ok(r >= 0 && r < 1);
  assert.deepEqual(api.foes(bot).map((p) => p.id), ['host']);
  assert.deepEqual(api.foes(me).map((p) => p.id), ['g1', 'b1']);
  assert.deepEqual(api.foes(null), []);
  assert.equal(api.canSee(bot, me), true);
  T.put('host', 0, -12);
  assert.equal(api.canSee(bot, me), false, 'the test wall is in the way');
  assert.equal(api.canSee(bot, null), false);
  me.alive = false;
  assert.deepEqual(api.foes(bot), [], 'the downed are not targets');
  for (const k of ['guardUntil', 'blindUntil', 'shield', 'energy', 'ai', 'slots', 'w', 'x', 'z', 'yaw', 'pitch', 'hp', 'alive', 'team', 'bot']) assert.ok(k in bot, 'record field ' + k);
});

test('drone API: fire keeps the weapon cadence and magazine; reload and swap take their time', () => {
  const T = droneDuel();
  const api = T.api, bot = T.p('b1'), me = T.p('host');
  me.hp = 1e6;
  const pull = (o = {}) => api.fire(bot, { w: bot.w, yaw: 247, pitch: 0, hit: { id: 'host', zone: 'body' }, ...o });
  bot.guardUntil = H.now + 5;
  assert.equal(pull(), true);
  assert.equal(bot.guardUntil, 0, 'firing ends the drone\'s spawn guard too');
  assert.equal(pull(), false, 'one trigger pull at a time');
  T.tick();
  const shot = T.ev('shot')[0], len = Math.hypot(6, 1.1 - EYE, 2.5);
  assert.deepEqual(shot, { k: 'shot', by: 'b1', w: 'pulse', o: [3, EYE, 2.5], d: [+(-6 / len).toFixed(4), +((1.1 - EYE) / len).toFixed(4), +(-2.5 / len).toFixed(4)],
    len: +len.toFixed(2), n: 1, hits: [{ id: 'host', zone: 'body', p: [-3, 1.1, 0] }] });
  assert.deepEqual(T.ev('dmg')[0], { k: 'dmg', to: 'host', by: 'b1', amt: 7, src: 'pulse', zone: 'body', hp: 999994, absorbed: 0 });
  let n = 1;
  for (let i = 1; i < 38; i++) { if (pull()) n++; T.tick(); }
  assert.ok(n >= 26 && n <= 28, 'two and a half seconds of holding the trigger: ' + n + ' of 2.53 / 0.095 shots');
  while (bot.ammo.pulse > 0) { pull(); T.tick(); }
  T.clear();
  assert.equal(pull(), false, 'empty: the pull starts a reload instead');
  T.tick();
  assert.deepEqual(T.ev('reload'), [{ k: 'reload', by: 'b1', w: 'pulse', dur: WEAPONS.pulse.reload }]);
  assert.equal(api.reload(bot), false, 'already reloading');
  T.run(WEAPONS.pulse.reload - 0.2);
  assert.equal(pull(), false);
  T.run(0.3);
  assert.equal(bot.ammo.pulse, WEAPONS.pulse.mag);
  assert.equal(pull(), true);
  assert.equal(api.reload(bot), true, 'topping up by choice');
  assert.equal(api.reload({ ...bot, ammo: { pulse: WEAPONS.pulse.mag } }), false, 'a full magazine needs no reload');
  // swapping: a short delay, and asking to fire the other weapon swaps first
  T.run(2); T.clear();
  assert.equal(api.swap(bot, 'pulse'), false, 'already in hand');
  assert.equal(api.swap(bot, 'longshot'), false, 'not carried');
  assert.equal(pull({ w: 'scatter' }), false);
  assert.equal(bot.w, 'scatter');
  T.tick();
  assert.deepEqual(T.ev('swap'), [{ k: 'swap', by: 'b1', w: 'scatter' }]);
  assert.equal(T.last('snap').players.find((p) => p.id === 'b1').w, 'scatter');
  T.run(WEAPONS.scatter.draw - 0.2);
  assert.equal(pull(), false, 'still raising it');
  T.run(0.2); T.clear();
  assert.equal(pull(), true);
  T.tick();
  const blast = T.ev('shot')[0], hurt = T.ev('dmg')[0];
  assert.equal(blast.n, WEAPONS.scatter.pellets);
  assert.ok(blast.hits.length >= 1 && blast.hits.length <= 8);
  assert.equal(hurt.amt, Math.round(blast.hits.length * botDmg(WEAPONS.scatter)), 'pellets that connect at 6.5 m, each worth what a drone\'s pellet is worth');
  assert.equal(pull(), false, 'and no second blast for 0.85 s');
  T.tick(11);
  assert.equal(pull(), false);
  T.tick(2);
  assert.equal(pull(), true);
  // a rested drone cannot double-tap
  T.run(5);
  assert.equal(pull(), true);
  T.tick();
  assert.equal(pull(), false);
  bot.alive = false; bot.respawnAt = H.now + 60;
  T.run(1);
  assert.equal(pull(), false, 'down means down');
  assert.equal(api.swap(bot, 'pulse'), false);
});

wallTest('drone API: the host still checks every hit (foe, range, sight, guard) and gadgets cost drones energy too', () => {
  const T = droneDuel();
  const api = T.api, bot = T.p('b1'), me = T.p('host'), mate = T.p('g1');
  const tryHit = (id, zone = 'body') => { bot.tok = {}; bot.tokAt = {}; T.clear(); const ok = api.fire(bot, { w: 'pulse', yaw: 250, pitch: 2, hit: id ? { id, zone } : null }); T.tick(); return ok; };
  assert.equal(tryHit(null), true, 'a miss the AI chose');
  assert.deepEqual([T.ev('shot')[0].hits, T.ev('dmg').length, bot.shots, bot.hits], [[], 0, 1, 0]);
  assert.deepEqual(T.ev('shot')[0].d, U.dirFrom(250, 2).map((v) => +v.toFixed(4)), 'missed shots fly where the drone aimed');
  assert.equal(tryHit('host', 'head'), true);
  assert.deepEqual([T.ev('dmg')[0].amt, T.ev('dmg')[0].zone, T.ev('shot')[0].hits[0].p], [Math.round(botDmg(WEAPONS.pulse) * botHead(WEAPONS.pulse)), 'head', [-3, HEAD_Y, 0]]);
  assert.equal(bot.hits, 1);
  tryHit('g1');
  assert.equal(T.ev('dmg').length, 0, 'no friendly fire');
  assert.equal(mate.hp, 100);
  tryHit('ghost');
  assert.equal(T.ev('dmg').length, 0);
  me.guardUntil = H.now + 5;
  tryHit('host');
  assert.equal(T.ev('dmg').length, 0, 'spawn guard');
  me.guardUntil = 0;
  T.put('host', 0, -12);
  tryHit('host');
  assert.equal(T.ev('dmg').length, 0, 'out of sight');
  assert.equal(T.ev('shot').length, 1, 'the shot still goes out');
  T.put('host', -29, 0); T.put('b1', 25, 0); bot.slots = ['volt', 'scatter']; bot.w = 'volt';
  assert.equal(api.canSee(bot, me), true);
  bot.tok = {}; bot.tokAt = {}; T.clear(); assert.equal(api.fire(bot, { w: 'volt', yaw: 270, pitch: 0, hit: { id: 'host', zone: 'body' } }), true); T.tick();
  assert.equal(T.ev('dmg').length, 0, '54 m is past the Volt\'s 45');
  bot.slots = ['pulse', 'scatter']; bot.w = 'pulse';
  T.put('b1', 15, 0);
  tryHit('host');
  assert.deepEqual(T.ev('dmg').map((e) => e.amt), [Math.round(botDmg(WEAPONS.pulse) * U.falloffMul(44, WEAPONS.pulse.falloff, WEAPONS.pulse.range))], 'falloff at 44 m');
  // gadgets: the same rules as for people
  T.put('host', -3, 0); T.put('b1', 3, 2.5);
  T.clear();
  assert.equal(bot.energy, RULES.energyStart);
  assert.equal(api.use(bot, 'strike', { x: -3, z: 0 }), false, 'cannot afford it');
  assert.equal(api.use(bot, 'nade', {}), false, 'no spot');
  assert.equal(api.use(bot, 'nade', { x: -3, z: 0 }), true);
  assert.equal(api.use(bot, 'shield'), false, 'no energy left');
  assert.equal(bot.energy, 0);
  T.run(2);
  assert.deepEqual(T.ev('gadget').map((e) => [e.by, e.g, e.to]), [['b1', 'nade', [-3, 0, 0]]]);
  assert.deepEqual(T.ev('dmg').map((e) => [e.to, e.by, e.amt, e.src]), [['host', 'b1', 95, 'nade']]);
  assert.equal(T.ev('energy').filter((e) => e.id === 'b1').length, 0, 'energy events are for people');
  bot.energy = 10; T.clear();
  assert.equal(api.use(bot, 'rocket', { yaw: 247, pitch: 0 }), true);
  assert.equal(api.use(bot, 'shield'), false, 'gadget cooldown');
  T.run(0.4);
  assert.equal(api.use(bot, 'shield'), true);
  assert.equal(bot.shield, GADGETS.shield.absorb);
  assert.equal(api.use(null, 'shield'), false);
});

// =====================================================================================================================
// Supply drops
// =====================================================================================================================
/** Tick until an event of kind k (matching pred) shows up; returns the seconds it took, or -1 after max seconds. */
function until(T, k, max, pred = () => true) {
  const seen = T.ev(k).filter(pred).length;
  for (let n = 1; n <= max * TICK_HZ; n++) { T.tick(); if (T.ev(k).filter(pred).length > seen) return n / TICK_HZ; }
  return -1;
}

test('supply drops: called every 40-60 s to a marked spot, 6 s in the air, then the nearest player within 2 m takes it', () => {
  const T = duel({ mins: 10 });
  T.put('host', -28, 20); T.put('g1', 28, 20); T.put('b1', 28, -20);
  const t = until(T, 'drop', 61);
  assert.ok(t >= 39.7 && t <= 60, 'first call ' + t + ' s into the match');
  const call = T.ev('drop')[0], spot = { x: call.x, z: call.z };
  assert.deepEqual(Object.keys(call), ['k', 'op', 'id', 'kind', 'x', 'z', 'eta']);
  assert.deepEqual([call.op, call.id, call.eta], ['call', 'd1', 6]);
  assert.ok(Object.keys(DROPS).includes(call.kind));
  assert.ok(Arena.ARENA.drops.some((s) => s.x === spot.x && s.z === spot.z), 'on a marked drop spot');
  assert.deepEqual(T.says('drop'), [{ k: 'say', line: 'drop', to: null }]);
  assert.deepEqual(T.last('snap').ents.drops, [{ id: 'd1', kind: call.kind, ...spot, state: 'falling' }]);
  T.put('g1', spot.x + 1.5, spot.z);                            // waiting under it does not help
  T.clear();
  T.tick(89);
  assert.equal(T.ev('drop').length, 0, '5.9 s: still falling');
  T.tick();
  assert.deepEqual(T.ev('drop'), [{ k: 'drop', op: 'land', id: 'd1', kind: call.kind, ...spot }]);
  assert.equal(T.last('snap').ents.drops[0].state, 'ground');
  T.put('host', spot.x - 1, spot.z);                            // closer than g1
  T.clear();
  T.tick();
  assert.deepEqual(T.ev('drop'), [{ k: 'drop', op: 'pick', id: 'd1', kind: call.kind, ...spot, by: 'host' }]);
  assert.deepEqual(T.last('snap').ents.drops, []);
  // the next one comes 40-60 s after the first call and, left alone, is cleared away after 75 s on the ground
  T.put('host', -28, 20); T.put('g1', 28, 20);
  const t2 = until(T, 'drop', 61, (e) => e.op === 'call');
  assert.ok(t2 + 6.07 >= 39.9 && t2 + 6.07 <= 60.1, 'second call ' + (t2 + 6.07).toFixed(1) + ' s after the first');
  T.run(6 + 74.5);
  assert.equal(T.last('snap').ents.drops.filter((d) => d.id === 'd2').length, 1);
  T.run(1);
  assert.equal(T.last('snap').ents.drops.filter((d) => d.id === 'd2').length, 0, 'nobody came: gone');
  const live = T.last('snap').ents.drops;
  assert.ok(live.length <= 3 && new Set(live.map((d) => d.x + ':' + d.z)).size === live.length, 'never two on one spot');
});

test('supply drops: Energy Cell +4 energy, Med Kit full health and a 40-point shield, Overcharge x1.6 damage for 12 s', () => {
  const T = duel({ mins: 10 });
  const me = T.put('host', -3, 0), foe = T.p('g1');
  const give = (kind, x = -3, z = 0.5) => { H.ents.drops.push({ id: 'x-' + kind, kind, x, z, state: 'ground', landAt: 0, until: H.now + 60 }); T.clear(); T.tick(); };
  me.energy = 8;
  give('energy');
  assert.deepEqual(T.ev('drop'), [{ k: 'drop', op: 'pick', id: 'x-energy', kind: 'energy', x: -3, z: 0.5, by: 'host' }]);
  assert.deepEqual(T.ev('energy'), [{ k: 'energy', id: 'host', amt: 2, why: 'drop' }], 'capped at energyMax');
  assert.equal(me.energy, RULES.energyMax);
  me.energy = 1;
  give('energy');
  assert.equal(me.energy, 1 + DROPS.energy.give);
  me.hp = 12;
  give('health');
  assert.deepEqual([me.hp, me.shield], [100, DROPS.health.shield]);
  assert.deepEqual([T.last('snap').players[0].hp, T.last('snap').players[0].shield], [100, 40]);
  T.run(19.5);
  assert.equal(me.shield, 40, 'the kit\'s shield lasts 20 s');
  T.run(1);
  assert.equal(me.shield, 0);
  me.shield = 70; me.shieldUntil = H.now + 3;
  give('health');
  assert.equal(me.shield, 70, 'a stronger shield is kept');
  give('overcharge');
  assert.equal(T.last('snap').players[0].over, true);
  foe.hp = 1000; T.clear();
  T.fire('host', 'g1');
  T.tick();
  assert.equal(T.ev('dmg')[0].amt, Math.round(22 * DROPS.overcharge.mul));
  T.run(DROPS.overcharge.dur - 0.3);
  assert.equal(T.last('snap').players[0].over, true);
  T.run(0.4);
  assert.equal(T.last('snap').players[0].over, false);
  T.clear();
  T.fire('host', 'g1');
  T.tick();
  assert.equal(T.ev('dmg')[0].amt, 22);
  // the downed and the disconnected cannot pick up; anyone else can, drones included
  me.alive = false; me.respawnAt = H.now + 60;
  give('energy');
  assert.equal(T.ev('drop').length, 0);
  T.put('b1', -3, 1.5); T.p('b1').energy = 0;
  T.clear(); T.tick();
  assert.deepEqual(T.ev('drop').map((e) => e.by), ['b1']);
  assert.equal(T.p('b1').energy, 4);
  assert.equal(T.ev('energy').length, 0, 'no energy events for drones');
});

// =====================================================================================================================
// Hold The Zone
// =====================================================================================================================
function zoneMatch() {
  const T = boot({ set: { mode: 'zone', mins: 10 } });
  T.join('g1', 'Bo'); T.join('g2', 'Cy'); T.join('g3', 'Di');   // Ember: host, g2 — Frost: g1, g3
  assert.equal(Host.start(), true);
  T.run(RULES.countdown);
  T.zone = () => T.last('snap').ents.zone;
  return T;
}

test('zone: stand in it alone for 4 s to take it, then score a point a second while you hold it', () => {
  const T = zoneMatch();
  assert.deepEqual([T.p('host').team, T.p('g1').team, T.p('g2').team, T.p('g3').team], [1, 2, 1, 2]);
  assert.deepEqual(T.ev('zone'), [{ k: 'zone', op: 'move', team: 0, x: 0, z: 0 }], 'the first zone is the middle of the yard');
  assert.equal(T.says('zone_move').length, 0);
  assert.deepEqual(T.zone(), { x: 0, z: 0, r: MODES.zone.zoneR, owner: 0, cap: 0, prog: 0, contested: false });
  const me = T.put('host', 1, 1);
  T.clear();
  T.run(2);
  assert.deepEqual([T.zone().cap, T.zone().prog, T.zone().owner], [1, 0.5, 0]);
  T.put('host', 9, 0);                                          // step out: the capture drains twice as fast as it built
  T.run(0.5);
  assert.deepEqual([T.zone().cap, T.zone().prog], [1, 0.23]);
  T.run(0.6);
  assert.deepEqual([T.zone().cap, T.zone().prog], [0, 0]);
  T.put('host', 3, -3.9);                                       // 4.92 m from the centre: inside
  T.tick(59);
  assert.equal(T.ev('zone').length, 0);
  T.tick();
  assert.deepEqual(T.ev('zone'), [{ k: 'zone', op: 'cap', team: 1, x: 0, z: 0 }]);
  assert.deepEqual(T.says('zone_ours'), [{ k: 'say', line: 'zone_ours', to: 't1' }]);
  assert.deepEqual(T.zone(), { x: 0, z: 0, r: 5, owner: 1, cap: 0, prog: 0, contested: false });
  assert.deepEqual([me.obj, me.score], [5, 50], 'capturing is worth 50');
  T.clear();
  T.tick(14);
  assert.deepEqual(T.last('snap').score, { 1: 1, 2: 0 }, 'one second of holding');
  assert.deepEqual(T.ev('say').map((e) => e.line + '>' + e.to), ['lead_taken>t1']);
  T.run(4);
  assert.deepEqual(T.last('snap').score, { 1: 5, 2: 0 });
  assert.deepEqual([me.obj, me.score], [10, 100], '10 a second for the holder');
  T.put('g2', 0, 2);                                            // a team-mate in the zone scores for herself, not twice for the team
  T.run(2);
  assert.deepEqual(T.last('snap').score, { 1: 7, 2: 0 });
  assert.deepEqual([T.p('g2').obj, T.p('g2').score], [2, 20]);
  T.put('host', 9, 0); T.put('g2', 9, 2);                       // nobody home: owned, but no points
  T.run(3);
  assert.deepEqual([T.last('snap').score, T.zone().owner], [{ 1: 7, 2: 0 }, 1]);
  assert.equal(T.says('zone_lost').length, 0);
});

test('zone: contested while both teams stand in it; the other team takes it by clearing it out', () => {
  const T = zoneMatch();
  T.put('host', 1, 1);
  T.run(4);
  assert.equal(T.zone().owner, 1);
  const foe = T.put('g1', -1, -1);
  T.run(3);
  assert.deepEqual([T.zone().contested, T.zone().cap, T.zone().prog, T.last('snap').score], [true, 0, 0, { 1: 0, 2: 0 }], 'nobody scores, nobody captures');
  foe.alive = false; foe.respawnAt = H.now + 60;                // tagged: the zone is Ember's again
  T.run(2);
  assert.deepEqual([T.zone().contested, T.last('snap').score], [false, { 1: 2, 2: 0 }]);
  foe.alive = true; foe.respawnAt = 0;
  T.put('host', 9, 0);                                          // Ember leaves, Frost stays
  T.clear();
  T.run(2);
  assert.deepEqual([T.zone().owner, T.zone().cap, T.zone().prog], [1, 2, 0.5]);
  T.run(2);
  assert.deepEqual(T.ev('zone'), [{ k: 'zone', op: 'cap', team: 2, x: 0, z: 0 }, { k: 'zone', op: 'lost', team: 1, x: 0, z: 0 }]);
  assert.deepEqual(T.ev('say').map((e) => e.line + '>' + e.to), ['zone_ours>t2', 'zone_lost>t1']);
  assert.equal(T.zone().owner, 2);
  T.clear();
  T.run(3);
  assert.deepEqual(T.last('snap').score, { 1: 2, 2: 3 });
  assert.deepEqual(T.ev('say').map((e) => e.line + '>' + e.to), ['lead_lost>t1', 'lead_taken>t2'], 'Frost went in front at 3 : 2');
  T.guests = ['g2', 'g3'];                                      // g1's phone goes dark while it stands in the zone
  T.run(15.2);
  assert.equal(foe.away, true);
  const frozen = H.score[2];
  T.run(3);
  assert.equal(H.score[2], frozen, 'a player who lost the connection holds nothing');
  assert.equal(T.zone().owner, 2);
});

test('zone: it moves every 60 s to another spot, neutral again; first team to the limit wins', () => {
  const T = zoneMatch();
  const me = T.put('host', 1, 1);
  T.run(4.5);
  T.clear();
  T.run(MODES.zone.zoneMove - 4.5 - 0.2);
  assert.equal(T.ev('zone').length, 0);
  T.run(0.3);
  const move = T.ev('zone')[0], banked = H.score[1];
  assert.ok(banked >= 55 && banked <= 56, 'held it for the rest of the minute: ' + banked);
  assert.deepEqual([move.op, move.team], ['move', 0]);
  assert.ok(Arena.ARENA.zones.some((s) => s.x === move.x && s.z === move.z) && (move.x !== 0 || move.z !== 0), 'another marked spot');
  assert.deepEqual(T.says('zone_move'), [{ k: 'say', line: 'zone_move', to: null }]);
  assert.deepEqual(T.zone(), { x: move.x, z: move.z, r: 5, owner: 0, cap: 0, prog: 0, contested: false });
  T.run(3);
  assert.equal(H.score[1], banked, 'the old spot is worth nothing');
  T.put('host', move.x + 1, move.z);
  T.run(4.2);
  assert.equal(T.zone().owner, 1);
  H.score[1] = MODES.zone.limit - 1; H.score[2] = 40;
  T.clear();
  T.run(1.2);
  assert.equal(H.phase, 'end');
  const r = T.last('end').result;
  assert.deepEqual([r.mode, r.reason, r.winner, r.teamScore], ['zone', 'limit', { team: 1, id: null, draw: false }, { 1: 100, 2: 40 }]);
  assert.equal(r.board[0].id, 'host');
  assert.ok(r.board[0].obj > 60 && r.board[0].score === r.board[0].obj * 10, 'the board carries objective points');
  assert.equal(me.k, 0);
});

// =====================================================================================================================
// Last Stand
// =====================================================================================================================
/** ents.wave outside a boss wave and a pick. */
const CALM = { boss: null, perks: { medic: 0, overclock: 0, plating: 0, siphon: 0 }, pick: 0, chance: 0 };
function horde({ humans = 2, role = 'host', mins = 10, test = false, set = {}, seed = '1' } = {}) {
  const T = boot({ role, test, seed, set: { mode: 'horde', mins, ...set } });
  for (let i = 1; i < humans; i++) T.join('g' + i, 'P' + i);
  assert.equal(Host.start(), true);
  T.run(RULES.countdown);
  for (const p of H.players.values()) p.guardUntil = 0;
  T.put('host', 0, 0);
  T.drones = () => [...H.players.values()].filter((p) => p.wave && p.alive && !p.perk);
  T.targets = () => [...H.players.values()].filter((p) => p.perk);
  T.boss = () => [...H.players.values()].find((p) => p.boss && p.alive);
  T.wave = () => T.last('snap').ents.wave;
  /** Tag every drone on the field: each is put in front of the shooter first. */
  T.sweep = (by = 'host') => { const a = T.p(by); for (const d of T.drones()) { T.put(d.id, a.x + 3, a.z); d.guardUntil = 0; T.tag(by, d.id); } };
  /** A drone tags a human through the drone API, the way the AI would. */
  T.zap = (id) => {
    const d = T.drones()[0], v = T.put(id, 0, 0);
    T.put(d.id, 2, 0);
    v.hp = 1; v.shield = 0; v.guardUntil = 0;
    Object.assign(d, { tok: {}, tokAt: {}, swapUntil: 0, reloadUntil: 0 }); d.ammo[d.w] = 3;
    assert.equal(T.api.fire(d, { w: d.w, yaw: 270, pitch: 0, hit: { id, zone: 'body' } }), true);
    T.tick();
  };
  return T;
}

test('last stand: wave n brings 2 + n + humans rookie drones from the yard edges, one every 0.6 s; humans fight as one team', () => {
  const T = horde();
  const a = T.p('host'), b = T.put('g1', 0, 2);
  assert.deepEqual([a.team, b.team, a.lives, b.lives], [0, 0, MODES.horde.lives, MODES.horde.lives]);
  assert.deepEqual(T.api.foes(a), [], 'no human is a foe');
  T.fire('host', 'g1');
  T.tick(43);
  assert.equal(b.hp, 100, 'friendly fire is off');
  assert.deepEqual([T.ev('wave'), T.wave().n], [[], 0]);
  T.clear();
  T.tick();
  assert.deepEqual(T.ev('wave'), [{ k: 'wave', n: 1, count: 5, boss: null }], '2 + 1 + two humans, three seconds in');
  assert.deepEqual(T.says('wave'), [{ k: 'say', line: 'wave', to: null }]);
  assert.deepEqual(T.wave(), { n: 1, left: 5, next: 0, ...CALM });
  T.tick();
  assert.equal(T.drones().length, 1);
  T.tick(8);
  assert.equal(T.drones().length, 1, 'the next one follows 0.6 s later');
  T.tick(28);
  const drones = T.drones();
  assert.equal(drones.length, 5);
  for (const d of drones) {
    assert.deepEqual([d.bot, d.wave, d.team, d.lives], [1, true, 0, 0], 'wave one is all Rookies');
    assert.ok(/^b\d+$/.test(d.id) && T.bots.made.includes(d.id) && d.ai, 'the AI was given the record');
    assert.deepEqual(T.api.foes(d).map((p) => p.id), ['host', 'g1']);
  }
  assert.equal(new Set(drones.map((d) => d.name)).size, 5);
  const spawns = T.ev('spawn');
  assert.deepEqual(spawns.map((e) => e.id), drones.map((d) => d.id));
  assert.ok(spawns.every((e) => Math.abs(e.x) > 20 || Math.abs(e.z) > 17), 'they walk in from the edges');
  assert.ok(spawns.every((e) => !Arena.blocked('sim', e.x, e.z)));
  assert.equal(T.api.foes(a).length, 5);
  assert.deepEqual(T.last('snap').players.filter((p) => p.bot).map((p) => p.bot), [1, 1, 1, 1, 1]);
  // their supplies are not for drones
  H.ents.drops.push({ id: 'x1', kind: 'health', x: drones[0].x, z: drones[0].z, state: 'ground', landAt: 0, until: H.now + 60 });
  T.clear(); T.tick();
  assert.equal(T.ev('drop').length, 0);
  H.ents.drops.length = 0;
  // clearing the wave
  T.sweep();
  T.tick();
  assert.equal(T.ev('kill').length, 5);
  assert.deepEqual(T.says('wave_clear'), [{ k: 'say', line: 'wave_clear', to: null }]);
  assert.deepEqual(T.ev('energy').filter((e) => e.why === 'wave'), [{ k: 'energy', id: 'g1', amt: 2, why: 'wave' }], 'I am already full from five tags');
  assert.deepEqual([a.k, a.energy, a.score, a.obj, b.score, b.obj, b.energy], [5, 10, 600, 1, 100, 1, 5]);
  assert.deepEqual(T.wave(), { n: 1, left: 0, next: 8, ...CALM });
  T.run(2.8);
  assert.equal(H.players.size, 7, 'the fallen stay on the ground for three seconds');
  T.tick(2);
  assert.equal(H.players.size, 2);
  assert.deepEqual(T.bots.removed, drones.map((d) => d.id), 'and are handed back to the AI module');
  T.clear();
  T.run(4.9);
  assert.equal(T.ev('wave').length, 0);
  T.run(0.3);
  assert.deepEqual(T.ev('wave'), [{ k: 'wave', n: 2, count: 6, boss: null }], 'eight seconds after the clear');
});

test('last stand: three lives, a warning on the last one, reinforcements when a wave is cleared, over when everyone is out', () => {
  const T = horde();
  const me = T.p('host'), pal = T.put('g1', 0, 2), mine = () => T.last('snap').players.find((p) => p.id === 'host');
  T.run(3.2);
  T.clear();
  T.zap('host');
  assert.deepEqual([me.alive, me.lives, me.out, mine().lives], [false, 2, false, 2]);
  assert.equal(T.ev('kill')[0].to, 'host');
  T.run(RULES.respawn + 0.1);
  assert.equal(me.alive, true);
  assert.equal(T.says('last_life').length, 0);
  T.zap('host');
  T.run(RULES.respawn + 0.1);
  assert.deepEqual([me.alive, me.lives], [true, 1]);
  assert.deepEqual(T.says('last_life'), [{ k: 'say', line: 'last_life', to: 'host' }]);
  T.zap('host');
  T.run(RULES.respawn + 3);
  assert.deepEqual([me.alive, me.lives, me.out, mine().alive, mine().lives], [false, 0, true, false, 0], 'out: no more respawns');
  assert.equal(H.phase, 'play', 'my partner is still standing');
  const before = me.score;
  T.clear();
  T.sweep('g1');
  T.tick();
  assert.equal(T.says('wave_clear').length, 1);
  assert.deepEqual([me.alive, me.lives, me.out], [true, 1, false], 'back in with one life');
  assert.deepEqual(T.ev('spawn').map((e) => e.id), ['host']);
  assert.deepEqual(T.says('last_life'), [{ k: 'say', line: 'last_life', to: 'host' }]);
  assert.equal(me.score, before, 'no wave bonus for the one who sat it out');
  assert.equal(pal.score, 5 * 100 + 100);
  T.run(8.3);                                                   // wave two is coming in
  assert.equal(T.wave().n, 2);
  T.zap('host');
  assert.equal(me.out, true);
  T.zap('g1'); T.run(RULES.respawn + 0.1);
  T.zap('g1'); T.run(RULES.respawn + 0.1);
  assert.equal(H.phase, 'play');
  T.clear();
  T.zap('g1');
  assert.equal(H.phase, 'end');
  const r = T.last('end').result;
  assert.deepEqual([r.mode, r.reason, r.waves, r.winner], ['horde', 'wiped', 1, { team: 0, id: null, draw: false }]);
  assert.deepEqual(r.board.map((x) => [x.id, x.bot, x.k, x.d, x.score]), [['g1', 0, 5, 3, 600], ['host', 0, 0, 4, 0]], 'people only, best first');
  assert.equal(T.ev('kill').length, 1, 'the last tag is in the final batch');
});

test('last stand: skill climbs from Rookie to Elite over nine waves, the fifth is a boss wave, and the yard never holds more than eight drones', () => {
  const T = horde({ humans: 1, role: 'solo', mins: 30 });
  const waves = [], levels = {}, known = new Set();
  let most = 0, read = 0;
  for (let n = 0; n < 4000 && waves.length < 10; n++) {
    T.tick();
    for (; read < T.sent.length; read++) if (T.sent[read].m.t === 'ev') for (const e of T.sent[read].m.e) if (e.k === 'wave') waves.push(e);
    const alive = T.drones(), w = H.ents.wave;
    most = Math.max(most, alive.length);
    for (const d of alive) if (!known.has(d.id)) { known.add(d.id); (levels[w.n] = levels[w.n] || []).push(d.bot); }
    if (alive.length && alive.length >= Math.min(8, w.left)) T.sweep();   // let them pile up first, then clear the field
  }
  const size = (n) => (n === BOSS_EVERY ? 1 + BOSSES[0].escorts : 2 + n + 1);
  assert.deepEqual(waves.slice(0, 9).map((e) => [e.n, e.count, e.boss]), [1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => [n, size(n), n === BOSS_EVERY ? BOSSES[0].id : null]));
  assert.equal(most, 8, 'waves of nine and more wait at the gate');
  for (let n = 1; n <= 9; n++) assert.equal(levels[n].length, size(n), 'every drone of wave ' + n + ' came in');
  assert.deepEqual([...new Set(levels[1])], [1]);
  assert.deepEqual(levels[5], [3, 2, 2], 'the boss first, then its Veteran escorts');
  assert.deepEqual([...new Set(levels[9])], [3]);
  const mean = (a) => a.reduce((s, v) => s + v, 0) / a.length;
  for (let n = 2; n <= 9; n++) assert.ok(mean(levels[n]) >= mean(levels[n - 1]) - 0.35, 'wave ' + n + ' is not easier than the one before');
  assert.ok(levels[3].includes(2) || levels[4].includes(2), 'Veterans show up from wave three or four');
  const me = T.p('host');
  assert.equal(me.k, [1, 2, 3, 4, 5, 6, 7, 8, 9].reduce((sum, n) => sum + size(n), 0), 'every drone of nine waves tagged, the boss among them');
  assert.deepEqual([me.k, H.ents.wave.perks], [67, { medic: 0, overclock: 0, plating: 0, siphon: 0 }], 'nobody chose an upgrade: the offer ran out');
  assert.equal(me.score, me.k * 100 + 9 * 100);
  assert.equal(H.ents.wave.n, 10);
  assert.equal(H.phase, 'play');
});

test('last stand: holding out until the clock runs down ends the match with the waves cleared so far', () => {
  const T = horde({ humans: 1, role: 'solo', mins: 0.5 });
  T.run(6);
  T.sweep();
  T.run(30);
  assert.equal(H.phase, 'end');
  const r = T.last('end').result;
  assert.deepEqual([r.reason, r.waves, r.winner, r.board.length], ['time', 1, { team: 0, id: null, draw: false }, 1]);
  assert.equal(T.says('one_min').length + T.says('ten_sec').length, 1, 'a 30 s match gets the ten-second call only');
});

// =====================================================================================================================
// Real world (AR): GPS gating, origin, poses
// =====================================================================================================================
const fix = (id, lat, lon, acc = 8) => Host.onMessage(id, { t: 'in', lat, lon, acc, fix: true });
const live = (id, x, z, acc = 5) => Host.onMessage(id, { t: 'in', x, z, fix: true, acc });

test('real world: start waits for a fresh location fix from every human whenever positions matter (v1 needFix)', () => {
  const T = boot({ set: { mode: 'team', world: 'ar', hit: 'gps', mins: 5 } });
  T.join('g1', 'Bo');
  const lobby = () => { const l = T.last('lobby'); return [l.canStart, l.why]; };
  assert.deepEqual(lobby(), [false, 'Waiting for a location fix from Ann, Bo.']);
  assert.equal(Host.start(), false);
  assert.equal(H.phase, 'lobby');
  fix('host', 52.52, 13.405);
  assert.deepEqual(lobby(), [false, 'Waiting for a location fix from Bo.'], 'pushed the moment the fix arrives');
  assert.deepEqual(T.last('lobby').players.map((r) => r.fix), [true, false]);
  Host.onMessage('g1', { t: 'in', lat: 91, lon: 13, acc: 5, fix: true });        // not a place on Earth
  Host.onMessage('g1', { t: 'in', lat: 52.5, lon: 13.4, acc: 5, fix: false });   // the client says it has no fix
  Host.onMessage('g1', { t: 'in', lat: '52.5', lon: null, acc: 5, fix: true });
  assert.equal(T.p('g1').fix, null);
  fix('g1', 52.52018, 13.405, 500);
  assert.deepEqual(lobby(), [true, '']);
  assert.equal(T.p('g1').fix.acc, 150, 'accuracy is clamped to 3..150 m');
  T.run(44);
  assert.equal(lobby()[0], true);
  T.run(2.6);
  assert.deepEqual(lobby(), [false, 'Waiting for a location fix from Ann, Bo.'], 'a fix is only good for 45 s');
  Host.setOption('hit', 'both');
  assert.equal(lobby()[0], true, 'two people: the camera settles a duel');
  T.join('g2', 'Cy');
  assert.deepEqual(lobby(), [false, 'Waiting for a location fix from Cy.'], 'three people: the place helps, so who has just come gets 10 s; the others had theirs');
  T.run(12); assert.deepEqual(lobby(), [true, ''], '... and then it starts without');
  Host.setOption('hit', 'cam');
  assert.equal(lobby()[0], true, 'camera only');
  Host.setOption('mode', 'zone');
  assert.equal(lobby()[0], false, 'Hold The Zone is about where you stand');
  Host.setOption('world', 'sim');
  assert.equal(lobby()[0], true, 'the yard needs no GPS');
});

test('real world: a page that was loaded again knows no place yet and says 0, 0: the friend stays where he stood, he is not put at the centre of the map', () => {
  const T = boot({ set: { mode: 'ffa', world: 'ar', hit: 'both', mins: 5 } }); T.join('g1', 'Bo'); fix('host', 52.52, 13.405, 6); fix('g1', 52.52018, 13.405, 9); T.begin();
  live('host', 0, 10); live('g1', 2, -10, 9); T.tick(); Host.onPeer('g1', 'close'); T.guests = []; T.run(3);
  Host.onMessage('g1x', { t: 'hello', pid: 'pid-g1-x', name: 'Bo', ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 1 });
  T.guests = ['g1x']; const row = () => T.last('snap').players.find((q) => q.id === 'g1x'), blind = () => Host.onMessage('g1x', { t: 'in', x: 0, z: 0, yaw: 90, fix: false, acc: null });
  for (let i = 0; i < 30; i++) { blind(); T.tick(); } assert.deepEqual([row().x, row().z, row().yaw], [2, -10, 90], 'where he was last known to be'); assert.ok(row().acc >= 9);
  live('g1x', 3, -9, 9); T.tick(); assert.deepEqual([row().x, row().z], [3, -9], 'his phone knows again');
});

test('real world: origin at the centroid of the fixes, people placed from GPS, drones on a ring; poses are metres from the origin', () => {
  const T = boot({ set: { mode: 'ffa', world: 'ar', hit: 'gps', mins: 5 } });
  T.join('g1', 'Bo'); Host.addBot(2);
  fix('host', 52.52, 13.405, 6); fix('g1', 52.52018, 13.405, 9);        // Bo stands 20 m north of Ann
  T.clear();
  assert.equal(Host.start(), true);
  assert.deepEqual(T.msgs('phase')[0].origin, { lat: 52.52009, lon: 13.405 });
  assert.deepEqual([H.world, H.origin, H.centre], ['ar', { lat: 52.52009, lon: 13.405 }, { x: 0, z: 0 }]);
  const [a, b, c] = T.ev('spawn');
  assert.deepEqual([a, b], [{ k: 'spawn', id: 'host', x: 0, z: 9.95, yaw: 0 }, { k: 'spawn', id: 'g1', x: 0, z: -9.95, yaw: 0 }], 'north is -z');
  const gaps = [Math.hypot(c.x - a.x, c.z - a.z), Math.hypot(c.x - b.x, c.z - b.z)], ring = Math.min(...gaps);
  assert.ok(c.id === 'b1' && ring >= 3 && gaps.some((g) => g >= 13 - 1e-6 && g <= 18 + 1e-6), 'the drone starts on the yard ring (13-18 m) around one of the two: ' + gaps.map((g) => g.toFixed(1)));
  assert.deepEqual(T.last('snap').players.map((p) => p.acc), [6, 9, 0], 'GPS accuracy is published for people');
  const me = T.p('host'), bo = T.p('g1'), bot = T.p('b1');
  assert.equal(T.api.canSee(bot, me), true, 'no boxes out here');
  T.run(H.playAt - H.now + 0.1);
  for (const p of H.players.values()) p.guardUntil = 0;
  Host.onMessage('g1', { t: 'in', x: 12.34, z: -7.89, yaw: 181.26, pitch: 4, w: 'pulse', ads: false, fix: true, acc: 4.6, seen: true });
  assert.deepEqual([bo.x, bo.z], [12.34, -7.89]);
  Host.onMessage('g1', { t: 'in', x: 99999, z: 0, fix: true, acc: 4.6 });
  assert.equal(bo.x, 12.34, 'kilometres off is not a pose');
  T.tick();
  assert.equal(T.last('snap').players[1].acc, 5);
  // positions decide in 'gps' mode — but only while both fixes are live
  const shoot = () => { me.tok = {}; me.tokAt = {}; T.clear(); T.fire('host', 'g1'); T.tick(); return T.ev('dmg').map((e) => e.amt); };
  bo.hp = 1e6;
  live('host', 0, 10); live('g1', 0, -10);
  assert.deepEqual(shoot(), [22], '20 m');
  live('g1', 0, -120);
  assert.deepEqual(shoot(), [], '130 m is out of reach even with both GPS errors added');
  live('g1', 0, -90);
  assert.deepEqual(shoot(), [17], '100 m: inside range + accuracies + 10, at minimum falloff');
  live('g1', 0, -80);
  T.guests = [];
  T.run(12.5);                                                  // neither phone has reported a fix for 12 s
  assert.deepEqual(shoot(), [17], 'stale GPS cannot veto what the camera saw');
  assert.equal(T.last('snap').players[1].acc, Math.round(5 + (12.5 + 2 / 15 - 3) * 1.5), 'and the published accuracy widens with age');
  T.run(33);
  assert.equal(T.last('snap').players[1].acc, null, 'no fix for 45 s: nobody knows where Bo is (v1 pub)');
  // drones are checked by distance with the shooter's accuracy as slack
  const atBot = () => { me.tok = {}; me.tokAt = {}; T.clear(); T.fire('host', 'b1'); T.tick(); return T.ev('dmg').length; };
  live('host', 0, 10); T.put('b1', 0, -98);
  assert.equal(atBot(), 1, '108 m with a 5 m fix: 90 x 1.15 + 2 + 5');
  T.put('b1', 0, -104);
  assert.equal(atBot(), 0, '114 m');
  // people come back where they stand, drones on the ring
  live('g1', 3, -12); bo.hp = 5; bot.hp = 5; T.put('b1', 0, 0);
  T.fire('host', 'g1'); me.tok = {}; me.tokAt = {}; T.fire('host', 'b1');
  T.tick();
  assert.deepEqual([bo.alive, bot.alive], [false, false]);
  live('g1', 6, -14);                                           // Bo keeps walking while down
  T.clear();
  T.run(RULES.respawn + 0.1);
  const back = T.ev('spawn');
  assert.deepEqual(back[0], { k: 'spawn', id: 'g1', x: 6, z: -14, yaw: 181.3 });
  const from = [me, bo].map((q) => Math.hypot(back[1].x - q.x, back[1].z - q.z));
  assert.ok(back[1].id === 'b1' && Math.min(...from) >= 3 && from.some((g) => g >= 13 - 1e-6 && g <= 18 + 1e-6), 'the drone comes back on the yard ring around one of them: ' + from.map((g) => g.toFixed(1)));
  // gadget spots stay inside the play radius around the centre
  live('host', 0, 40); me.energy = 10; T.clear();
  use('host', 'nade', { x: 0, z: 90 });
  T.tick();
  assert.deepEqual(T.ev('gadget')[0].to, [0, 0, Arena.AR_RADIUS]);
});

test('real world: a shot that was left open is claimed a moment later, once, for as many pellets as it had left', () => {
  const T = boot({ set: { mode: 'ffa', world: 'ar', hit: 'both', mins: 5 } }); T.join('g1', 'Bo', { slots: ['scatter', 'pulse'] }); fix('host', 52.52, 13.405, 5); fix('g1', 52.52, 13.405, 5); T.begin();
  const v = T.p('host'), bo = T.p('g1'), hits = (n) => Array.from({ length: n }, () => ({ id: 'host', zone: 'body', dist: 3 })), one = gunAt('pulse', 1).dmg;
  const stand = () => { v.guardUntil = 0; v.hp = 100; bo.tok = {}; bo.tokAt = {}; live('host', 0, -3, 5); live('g1', 0, 0, 5); }, fire = (o) => Host.onMessage('g1', { t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: [], ...o }), late = (o) => Host.onMessage('g1', { t: 'late', n: 1, hits: hits(1), ...o });
  stand(); fire({ n: 1 }); assert.equal(v.hp, 100); late(); assert.ok(near(100 - v.hp, one, 1e-6), 'it counts'); assert.equal(bo.hits, 1); assert.equal(bo.shots, 1);
  late(); assert.ok(near(100 - v.hp, one, 1e-6), 'once'); stand(); fire({}); late({ n: undefined }); late({ n: 2 }); assert.equal(v.hp, 100, 'a shot nobody left open, a number nobody gave');
  stand(); fire({ n: 3 }); for (let i = 0; i < 1.3 * TICK_HZ; i++) T.tick(); v.hp = 100; late({ n: 3 }); assert.equal(v.hp, 100, 'too late');
  stand(); fire({ n: 4, w: 'scatter' }); late({ n: 4, hits: hits(40) }); const blast = 100 - v.hp, w = gunAt('scatter', 1); assert.ok(blast <= w.dmg * w.pellets + 1e-6 && blast > w.dmg * w.pellets * 0.7, 'no more than the pattern: ' + blast);
  stand(); fire({ n: 5, hits: hits(1) }); const was = v.hp; late({ n: 5 }); assert.equal(v.hp, was, 'one pellet, and it has hit already');
  stand(); for (let k = 0; k < 40; k++) fire({ n: 100 + k }); let sum = 0; for (let k = 0; k < 40; k++) { v.hp = 100; late({ n: 100 + k }); sum += 100 - v.hp; } assert.ok(sum <= one * 8 + 1e-6, 'a cheat gets no more shots than the weapon has: ' + sum / one);
  for (const m of [{ hits: 'x' }, { hits: null }, { n: 'a' }, { n: NaN }, { n: {} }]) late(m);
});
test('real world: a round that went past a friend is passed on to them, with the side and how far, right after the shot; seven times a second at most, and never about anybody else', () => {
  const T = boot({ set: { mode: 'team', world: 'ar', hit: 'both', mins: 5, botCount: 1 } }); T.join('g1', 'Bo'); T.join('g2', 'Cy'); T.join('g3', 'Di'); for (const id of ['host', 'g1', 'g2', 'g3']) fix(id, 52.52, 13.405, 5); T.begin();
  const bo = T.p('g1'), foe = [...H.players.values()].find((p) => !p.bot && p.team !== bo.team), mate = [...H.players.values()].find((p) => !p.bot && p !== bo && p.team === bo.team), bot = [...H.players.values()].find((p) => p.bot && p.team !== bo.team) || [...H.players.values()].find((p) => p.bot);
  const fire = (near, o = {}) => { for (let i = 0; i < 4; i++) T.tick(); T.sent.length = 0; bo.tok = {}; bo.tokAt = {}; Host.onMessage('g1', { t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: [], near, ...o }); T.tick(); return T.sent.filter((s) => s.m.t === 'ev').flatMap((s) => s.m.e).filter((e) => e.k === 'near' || e.k === 'shot'); };
  let e = fire([foe.id, -12]); assert.deepEqual(e.map((q) => q.k), ['shot', 'near'], 'right after its shot'); assert.deepEqual(e[1], { k: 'near', by: 'g1', to: foe.id, off: -12 }); assert.equal(fire([foe.id, 900])[1].off, 25); assert.equal(fire([foe.id, 4.6])[1].off, 5);
  for (const bad of [undefined, null, 'x', [], [foe.id], [foe.id, 'a'], [foe.id, NaN], [{}, 3], ['nobody', 3], [mate.id, 3], ['g1', 3], [bot && bot.id, 3], ['__proto__', 3]]) assert.deepEqual(fire(bad).map((q) => q.k), ['shot'], JSON.stringify(bad));
  foe.alive = false; foe.respawnAt = Infinity; assert.equal(fire([foe.id, 3]).length, 1, 'somebody who is out'); foe.alive = true; foe.guardUntil = 0; live('g1', 0, 0, 5); live(foe.id, 0, -3, 5); e = fire([foe.id, 3], { hits: [{ id: foe.id, zone: 'body', dist: 3 }] }); assert.deepEqual(e.map((q) => q.k), ['shot'], 'who is hit hears that');
  let n = 0; for (let i = 0; i < 15; i++) { T.sent.length = 0; for (let j = 0; j < 2; j++) { bo.tok = {}; bo.tokAt = {}; Host.onMessage('g1', { t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: [], near: [foe.id, 5] }); } T.tick(); n += T.sent.filter((s) => s.m.t === 'ev').flatMap((s) => s.m.e).filter((q) => q.k === 'near').length; } assert.ok(n >= 4 && n <= 7, n + ' in a second');
});
test('real world: one trigger pull is one hit, also when a pellet lands at once and the others count a moment later', () => {
  const T = boot({ set: { mode: 'ffa', world: 'ar', hit: 'both', mins: 5 } }); T.join('g1', 'Bo', { slots: ['scatter', 'pulse'] }); T.join('g2', 'Cy'); for (const id of ['host', 'g1', 'g2']) fix(id, 52.52, 13.405, 5); T.begin();
  const bo = T.p('g1'), go = (now, then) => { for (const p of H.players.values()) { p.guardUntil = 0; p.hp = 100; } live('g1', 0, 0, 5); live('g2', 0, -3, 5); live('host', 1, -3, 5); bo.tok = {}; bo.tokAt = {}; const h = bo.hits, s = bo.shots, n = 100 + s;
    Host.onMessage('g1', { t: 'fire', w: 'scatter', yaw: 0, pitch: 0, n, hits: now }); Host.onMessage('g1', { t: 'late', n, hits: then }); return [bo.shots - s, bo.hits - h]; };
  const a = { id: 'g2', zone: 'body', dist: 3 }, b = { id: 'host', zone: 'body', dist: 3 };
  assert.deepEqual(go([a], [b]), [1, 1]); assert.deepEqual(go([], [b]), [1, 1]); assert.deepEqual(go([a], []), [1, 1]); assert.deepEqual(go([], []), [1, 0]);
});
test('real world: a hit is as strong as the distance the camera saw, as far as both phones can be wrong; without a word about it GPS counts', () => {
  const T = boot({ set: { mode: 'ffa', world: 'ar', hit: 'both', mins: 5 } });
  T.join('g1', 'Bo', { slots: ['scatter', 'pulse'] }); T.join('g2', 'Cy'); fix('host', 52.52, 13.405, 15); fix('g1', 52.52, 13.405, 15); fix('g2', 52.52015, 13.405, 15); T.begin();
  const w = gunAt('scatter', 1), bo = T.p('g1'), cy = T.p('g2'), mul = (d) => w.dmg * U.falloffMul(d, w.falloff, w.range), gap = () => U.dist2(bo.x, bo.z, cy.x, cy.z);
  const one = (claim, acc = 15) => { live('g1', 0, 0, acc); live('g2', 0, -17, acc); bo.tok = {}; bo.tokAt = {}; cy.hp = 100; Host.onMessage('g1', { t: 'fire', w: 'scatter', yaw: 0, pitch: 0, hits: [{ id: 'g2', zone: 'body', ...claim }] }); return 100 - cy.hp; };
  for (let i = 0; i < 80; i++) { live('g1', 0, 0, 15); live('g2', 0, -17, 15); T.tick(); }
  assert.ok(near(one({ dist: 2 }), mul(2), 1e-6), 'the camera: 2 m, the phones 17 m apart and 15 m wrong each'); assert.ok(gap() > 12, 'GPS: ' + gap());
  assert.ok(near(one({ dist: 2 }, 3), mul(gap() - 6), 1e-6), 'two good fixes: not nearer than they can be'); assert.ok(near(one({}), mul(gap()), 1e-6), 'no distance told: GPS');
});

test('real cover, alone: bots, upgrades and drops are set down where the room has space; with friends nobody\'s room decides (SPEC, the real room)', () => {
  const asked = [], wall = (max) => ({ ready: true, stand(x, z, out) { asked.push(x); const d = Math.hypot(x, z), k = d > max ? max / d : 1; out[0] = x * k; out[1] = z * k; return true; } });
  const T = boot({ role: 'solo', set: { mode: 'ffa', world: 'ar', botCount: 3, botLevel: 1, mins: 5, space: 'room' } }); T.ctx.mods.Room = wall(3.4); T.clear(); T.begin();
  for (const b of H.players.values()) if (b.bot) assert.ok(Math.hypot(b.x, b.z) < 3.41, 'before the wall: ' + Math.hypot(b.x, b.z)); assert.equal(T.api.room(), T.ctx.mods.Room);
  T.ctx.mods.Room.ready = false; assert.equal(T.api.room(), null, 'nothing known: as it was');
  const F = boot({ set: { mode: 'ffa', world: 'ar', hit: 'both', mins: 5 } }); F.ctx.mods.Room = wall(3.4); assert.equal(F.api.room(), F.ctx.mods.Room, 'a match of his own nobody else is in yet'); F.join('g1', 'Bo'); asked.length = 0; assert.equal(F.api.room(), null, 'the host\'s sofa is no friend\'s sofa'); assert.equal(asked.length, 0);
  const S = boot({ role: 'solo', set: { mode: 'ffa', world: 'sim', botCount: 1, botLevel: 1, mins: 5 } }); S.ctx.mods.Room = wall(3.4); assert.equal(S.api.room(), null, 'the training yard');
});
test('real cover, alone: the 3-2-1 waits while the player shows the phone his floor, and with friends it does not', () => {
  const T = boot({ role: 'solo', set: { mode: 'ffa', world: 'ar', botCount: 1, botLevel: 1, mins: 5, space: 'room' } }), R = T.ctx.mods.Room = { hold: true, ready: false }; Host.start(); T.run(RULES.countdown + 0.5); assert.equal(H.phase, 'countdown');
  R.hold = false; T.run(RULES.countdown - 0.2); assert.equal(H.phase, 'play', 'and then a whole 3-2-1');
  const F = boot({ set: { mode: 'ffa', world: 'sim', mins: 5 } }); F.ctx.mods.Room = { hold: true }; F.join('g1', 'Bo'); Host.start(); F.run(RULES.countdown + 0.1); assert.equal(H.phase, 'play');
});
test('real world: the play space decides where drones arrive, and at "Go" the ones nobody faces come round to the front (SPEC 11.4)', () => {
  const RING = { room: [6, 8], yard: [13, 18], field: [24, 45] };
  for (const space of ['room', 'yard', 'field']) {
    const T = boot({ role: 'solo', set: { mode: 'ffa', world: 'ar', botCount: 3, botLevel: 1, mins: 5, space } }), [lo, hi] = RING[space];
    T.clear();
    assert.equal(Host.start(), true);
    const first = T.ev('spawn').filter((e) => e.id !== 'host');
    assert.equal(first.length, 3);
    for (const e of first) assert.ok(Math.hypot(e.x, e.z) >= lo - 0.01 && Math.hypot(e.x, e.z) <= hi + 0.01, `${space}: a drone starts ${Math.hypot(e.x, e.z).toFixed(1)} m away (ring ${lo}-${hi})`);
    // the player turns to face south-east during the countdown
    const me = T.p('host'); me.yaw = 135;
    const off = (b) => Math.abs(U.angDiff(U.bearing(me.x, me.z, b.x, b.z), 135));
    const before = new Map([...H.players.values()].filter((p) => p.bot).map((b) => [b.id, { x: b.x, z: b.z, behind: off(b) > 80 }]));
    T.clear();
    T.run(H.playAt - H.now + 0.1);
    assert.equal(H.phase, 'play');
    const moved = new Set(T.ev('spawn').map((e) => e.id));
    let front = 0;
    for (const b of H.players.values()) {
      if (!b.bot) continue;
      const was = before.get(b.id), d = Math.hypot(b.x - me.x, b.z - me.z);
      assert.equal(moved.has(b.id), was.behind, `${space}: ${b.id} ${was.behind ? 'was out of view and is set down again' : 'was in view and stays where it was'}`);
      if (!was.behind) assert.deepEqual([b.x, b.z], [was.x, was.z]);
      assert.ok(d >= lo - 0.01 && d <= hi + 0.01, `${space}: still on the ring (${d.toFixed(1)} m)`);
      if (off(b) <= 100) front++;
    }
    assert.ok(front >= 2, `${space}: ${front} of 3 drones are in front of the player at "Go"`);
    // a drone that is tagged out comes back on the same ring
    const bot = [...H.players.values()].find((p) => p.bot);
    for (const p of H.players.values()) p.guardUntil = 0;
    bot.hp = 1; T.put(bot.id, 0, -lo); me.yaw = 0; me.tok = {}; me.tokAt = {}; T.clear();
    T.fire('host', bot.id); T.tick();
    assert.equal(bot.alive, false);
    T.clear(); T.run(RULES.respawn + 0.2);
    const back = T.ev('spawn').find((e) => e.id === bot.id), gap = Math.hypot(back.x - me.x, back.z - me.z);
    assert.ok(gap >= lo - 0.01 && gap <= hi + 0.01, `${space}: it comes back ${gap.toFixed(1)} m away`);
  }
});

test('real world practice needs no GPS: the player is pinned at the origin, the zone and the drops come to them', () => {
  const T = boot({ role: 'solo', set: { mode: 'zone', world: 'ar', botCount: 3, botLevel: 1, mins: 5 } });
  assert.equal(T.last('lobby').canStart, true);
  T.clear();
  assert.equal(Host.start(), true);
  assert.equal(T.msgs('phase')[0].origin, null);
  const spawns = T.ev('spawn');
  assert.deepEqual(spawns[0], { k: 'spawn', id: 'host', x: 0, z: 0, yaw: 0 });
  assert.ok(spawns.slice(1).every((e) => Math.hypot(e.x, e.z) >= 13 - 1e-6 && Math.hypot(e.x, e.z) <= 18 + 1e-6), 'the default space is the yard: drones arrive 13-18 m out');
  assert.deepEqual(T.last('snap').players.map((p) => p.acc), [null, 0, 0, 0], 'acc null tells the clients there is no position');
  T.run(H.playAt - H.now + 0.1);
  const z = T.ev('zone')[0];
  assert.ok(z.op === 'move' && Math.hypot(z.x, z.z) <= 18 * 0.6 + 1e-6, 'the zone is marked within reach of the yard (' + Math.hypot(z.x, z.z).toFixed(1) + ' m)');
  for (const p of H.players.values()) p.guardUntil = 0;
  const me = T.p('host');
  T.put('b1', 0, -60); T.clear();
  T.fire('host', 'b1');
  T.tick();
  assert.equal(T.ev('dmg').length, 1, 'without GPS the range check allows 15 m of slack: 60 m is in');
  T.put('b1', 0, -75); me.tok = {}; T.clear();
  T.fire('host', 'b1');
  T.tick();
  assert.equal(T.ev('dmg').length, 0, '75 m is not');
  for (const b of ['b1', 'b2', 'b3']) T.put(b, 40, 40);
  const t = until(T, 'drop', 61);
  const call = T.ev('drop')[0];
  assert.ok(t > 39 && Math.hypot(call.x, call.z) <= 14, 'the drop is called within 14 m of the centre');
  T.clear();
  T.run(6.2);
  assert.deepEqual(T.ev('drop').map((e) => [e.op, e.by]), [['land', undefined], ['pick', 'host']], 'and reaches a player who cannot walk to it');
});

/** Two people in the real world who started without a location fix (a duel needs none): the rules hold both at the
 *  origin, whatever room they really stand in. bots: drones added in the lobby (inert here: the test Bots do nothing). */
function noFixDuel({ bots = 0, set = {} } = {}) {
  const T = boot({ set: { mode: 'ffa', world: 'ar', hit: 'both', space: 'room', mins: 5, ...set } });
  const bo = T.join('g1', 'Bo');
  for (let i = 0; i < bots; i++) Host.addBot(1);
  T.begin();
  T.tick();
  const me = T.p('host');
  assert.deepEqual([me.x, me.z, bo.x, bo.z, T.last('snap').players.slice(0, 2).map((p) => p.acc)], [0, 0, 0, 0, [null, null]], 'nobody knows where either stands');
  for (let i = 1; i <= bots; i++) T.put('b' + i, 30, 30);
  /** One gadget from `by`, with everybody healthy and awake again; returns the events of kind k it caused as [id, amount]. */
  T.go = (by, g, o, k = 'dmg', secs = 2.1) => {
    for (const p of H.players.values()) { p.hp = 1000; p.blindUntil = 0; p.energy = 10; }
    T.clear();
    if (T.p(by).bot) assert.equal(T.api.use(T.p(by), g, o), true); else use(by, g, o);
    T.run(secs);
    return T.ev(k).map((e) => (k === 'dmg' ? [e.to, e.amt] : [e.id, e.dur]));
  };
  return T;
}

test('real world, two people without a location fix: a grenade counts on the other only when it was thrown at their own spot; drones go by distance as before', () => {
  const T = noFixDuel({ bots: 1 });
  assert.deepEqual(T.go('host', 'nade', { x: 0, z: 6 }), [], 'thrown at nobody (in a Room that is 6 m out, inside the 6.5 m blast): the friend is not hurt');
  assert.deepEqual(T.go('host', 'nade', { x: 0, z: 0 }), [['g1', 95]], 'the friend in the sights: it lands at their spot and counts in full; the thrower takes nothing (13.14)');
  assert.deepEqual(T.go('host', 'nade', { x: 0.6, z: -0.7 }).map((d) => d[0]), ['g1'], 'within a metre of their spot is at them');
  assert.deepEqual(T.go('g1', 'nade', { x: 0, z: 1.2 }), [], 'more than a metre off is not, whoever throws');
  // drones stand where the rules put them: people against drones and drones against people are settled by distance
  T.put('b1', 3, 0);
  assert.deepEqual(T.go('host', 'nade', { x: 5, z: 0 }).map((d) => d[0]), ['b1'], 'a grenade 2 m from a drone hurts the drone, and not the friend 5 m from it');
  assert.deepEqual(T.go('b1', 'nade', { x: 0, z: 3 }).map((d) => d[0]), ['host', 'g1'], 'a drone\'s grenade 3 m from two people without a fix hurts both');
  // a live fix on both phones: the rules know how far apart they stand, and distance decides again
  T.put('b1', 30, 30);
  live('host', 0, 0); live('g1', 0, 4);
  assert.deepEqual(T.go('host', 'nade', { x: 0, z: 6 }), [['g1', Math.round(U.blastDmg(2, 6.5, GADGETS.nade.dmg))]], '2 m from where the friend is known to stand');
  T.run(12.5);                                                    // neither phone has reported a fix for 12 s ...
  live('g1', 0, 4);                                               // ... and only the friend's comes back
  assert.deepEqual(T.go('host', 'nade', { x: 0, z: 6 }), [], 'one live fix is not enough to know the distance');
  assert.deepEqual(T.go('host', 'nade', { x: 0, z: 4 }).map((d) => d[0]), ['g1'], 'at their spot it still counts');
});

test('flash in the real world: never blinds its thrower; between two people without a fix it blinds only when thrown at the other\'s spot', () => {
  const T = noFixDuel();
  const F = GADGETS.flash, pop = (by, o) => T.go(by, 'flash', o, 'blind', F.flight + F.fuse + 0.2);
  assert.deepEqual(pop('host', { x: 0, z: 6 }), [], 'thrown at nobody, 6 m out and inside its own 8 m: neither the thrower nor the friend is blinded');
  assert.deepEqual(pop('host', { x: 0, z: 0 }), [['g1', F.blind]], 'the friend in the sights is blinded in full; the thrower, held at the same spot, is not');
  live('host', 0, 0); live('g1', 0, 4);
  assert.deepEqual(pop('host', { x: 0, z: 6 }), [['g1', F.blind]], 'with a live fix on both distance decides again - and still never the thrower');
  // alone against drones: my own flash at my feet leaves me my sight, the drone next to me loses its own
  const S = boot({ role: 'solo', set: { mode: 'ffa', world: 'ar', botCount: 1, botLevel: 1, mins: 5, space: 'room' } });
  S.begin();
  S.put('b1', 2, 0); S.p('host').energy = 10;
  use('host', 'flash', { x: 1, z: 0 });
  S.run(F.flight + F.fuse + 0.2);
  assert.deepEqual(S.ev('blind'), [{ k: 'blind', id: 'b1', dur: F.blind }]);
});

test('rocket in the real world: its fuse passes a person nobody can place; aimed at their spot it still lands there and counts', () => {
  const T = noFixDuel({ bots: 1 });
  const fly = (o) => { const dmg = T.go('host', 'rocket', o, 'dmg', 2.6); return [T.ev('boom').map((b) => Math.round(Math.hypot(b.p[0], b.p[2]))), dmg.map((d) => d[0])]; };
  assert.deepEqual(fly({ yaw: 0, pitch: 0 }), [[70], []], 'fired level with nobody in the sights: it does not go off at launch on the friend held at my own spot');
  assert.deepEqual(fly({ yaw: 0, pitch: -80 }), [[0], ['g1']], 'put into the ground at their spot it counts - and not on me');
  T.put('b1', 0, -20);
  assert.deepEqual(fly({ yaw: 0, pitch: 0 }), [[19], ['b1']], 'a drone on its way is met by the fuse as before');
  T.put('b1', 30, 30);
  live('host', 0, 0); live('g1', 0, -10);
  assert.deepEqual(fly({ yaw: 0, pitch: 0 }), [[9], ['g1']], 'with a live fix on both the fuse finds the friend 10 m ahead');
});

test('real world, three people: a phone that lost its fix mid-match is no longer hit by distance - only what is thrown or called at its last spot counts', () => {
  const T = boot({ set: { mode: 'ffa', world: 'ar', hit: 'both', mins: 5 } });
  T.join('g1', 'Bo'); T.join('g2', 'Cy');
  fix('host', 52.52, 13.405); fix('g1', 52.52009, 13.405); fix('g2', 52.5203, 13.405);
  T.begin();
  const go = (g, o, k = 'dmg', secs = 2.1) => {
    for (const p of H.players.values()) { p.hp = 1000; p.energy = 10; }
    live('host', 0, 0); live('g2', 0, 30);                        // these two keep reporting where they are
    T.clear(); use('host', g, o); T.run(secs);
    return T.ev(k).map((e) => (k === 'dmg' ? e.to : e.line + '>' + e.to));
  };
  live('g1', 0, -10);
  assert.deepEqual(go('nade', { x: 0, z: -6 }), ['g1'], 'every fix is live: 4 m from Bo hurts Bo');
  T.run(12.5);                                                    // Bo's phone has not reported a fix for 12 s: it stays where it last was
  assert.equal(T.p('g1').z, -10);
  assert.deepEqual(go('nade', { x: 0, z: -6 }), [], 'nobody knows how far Bo is from that blast any more');
  assert.deepEqual(go('nade', { x: 0, z: -10 }), ['g1'], 'thrown at Bo (the camera has them, so it lands at their last spot) it counts');
  const strike = GADGETS.strike.warn + GADGETS.strike.spreadT + 0.2;
  assert.deepEqual(go('strike', { x: 0, z: -5 }, 'say', strike), ['strike_out>host'], 'a strike called 5 m from that spot: no "take cover" for Bo ...');
  assert.deepEqual(T.ev('dmg'), [], '... and no harm');
  assert.deepEqual(go('strike', { x: 0, z: -10 }, 'say', strike), ['strike_in>g1', 'strike_out>host'], 'called on Bo, Bo is warned ...');
  assert.deepEqual(T.ev('dmg').map((e) => e.to), ['g1', 'g1', 'g1'], '... and all three blasts of it count, as on the range');
});

// =====================================================================================================================
// Connections during a match
// =====================================================================================================================
test('a guest who drops mid-match keeps score and health for a rejoin by pid on a new connection', () => {
  const T = boot({ set: { mode: 'ffa', mins: 5 } });
  T.join('g1', 'Bo'); T.join('g2', 'Cy');
  T.begin();
  T.put('host', -3, 0); T.put('g1', 3, 0); T.put('g2', 0, 3);
  T.tag('g1', 'g2');
  T.tick();
  const bo = T.p('g1');
  bo.hp = 40;
  T.clear();
  Host.onPeer('g1', 'close'); T.guests = ['g2'];
  T.tick();
  assert.deepEqual(T.ev('toast'), [{ k: 'toast', text: 'Bo lost the line.', who: 'Bo', left: 20, to: null }]);
  assert.deepEqual(T.last('snap').players.map((p) => p.id), ['host', 'g1', 'g2'], 'his place is kept');
  T.clear();
  Host.onMessage('g1x', { t: 'hello', pid: 'pid-g1-x', name: 'Renamed', ver: VERSION, slots: ['volt', 'longshot'], skin: 'gold', level: 50 });
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['g1x:welcome', 'g1x:phase', 'g1x:snap'], 'straight back into the running match');
  assert.deepEqual(T.sent[0].m, { t: 'welcome', id: 'g1x', ver: VERSION, set: T.sent[0].m.set, phase: 'play', hid: 1 });
  assert.deepEqual([T.sent[1].m.phase, T.sent[1].m.countdown], ['play', 0]);
  assert.equal(T.p('g1x'), bo, 'the same record');
  assert.deepEqual([bo.id, bo.name, bo.k, bo.hp, bo.slots], ['g1x', 'Bo', 1, 40, ['pulse', 'scatter']], 'name and loadout are fixed for the match');
  assert.equal(T.sent[2].m.players.find((p) => p.id === 'g1x').k, 1);
  T.guests = ['g1x', 'g2'];
  T.tick();
  assert.deepEqual(T.ev('toast'), [{ k: 'toast', who: 'Bo', text: 'Bo is back.', to: null }]);
  assert.deepEqual(T.ev('spawn'), [{ k: 'spawn', id: 'g1x', x: 3, z: 0, yaw: 0 }], 'its client is told where it stands');
  // the grudge follows the new id: Cy tags Bo back
  const cy = T.p('g2');
  cy.alive = true; cy.hp = 100; cy.guardUntil = 0; T.put('g2', 0, 3); T.put('g1x', 3, 0);
  T.clear();
  T.tag('g2', 'g1x');
  T.tick();
  assert.deepEqual(T.says('payback'), [{ k: 'say', line: 'payback', to: 'g2' }]);
  // the same connection saying hello again (its watchdog fired) changes nothing
  T.clear();
  Host.onMessage('g2', { t: 'hello', pid: 'pid-g2-x', name: 'Other', ver: VERSION });
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['g2:welcome', 'g2:phase', 'g2:snap']);
  T.tick();
  assert.deepEqual([cy.name, cy.k, T.ev('toast').length], ['Cy', 1, 0]);
});

test('joining a running match: a team, a spawn, no guard, and the running state at once', () => {
  const T = squad({ g1: 2, g2: 2 });
  T.clear();
  const late = T.join('g9', 'Late');
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['g9:welcome', 'g9:phase', 'g9:snap']);
  assert.equal(late.team, 1, 'the smaller team');
  assert.ok(Arena.ARENA.spawns[1].some((s) => s.x === late.x && s.z === late.z), 'an Ember spawn');
  assert.deepEqual([late.alive, late.hp, late.energy, late.k], [true, 100, RULES.energyStart, 0]);
  assert.ok(T.sent[2].m.players.some((p) => p.id === 'g9' && !p.guard), 'already in the snapshot it gets, and no shield');
  T.tick();
  assert.deepEqual(T.ev('toast'), [{ k: 'toast', text: 'Late joined the match.', to: null }]);
  assert.deepEqual(T.ev('spawn').map((e) => e.id), ['g9']);
  assert.equal(T.msgs('lobby').length, 0, 'nobody is thrown back to the lobby screen');
});

test('when one side is gone the match waits 20 s for it to return, then ends with reason "left"', () => {
  const T = squad({ g1: 2 });
  T.put('host', -3, 0); T.put('g1', 3, 0);
  T.tag('g1', 'host');
  T.tick();
  Host.onMessage('g1', { t: 'bye' });
  T.run(19);
  assert.equal(H.phase, 'play');
  Host.onMessage('g1b', { t: 'hello', pid: 'pid-g1-x', name: 'G1', ver: VERSION });
  T.guests = ['g1b'];
  T.run(5);
  assert.equal(H.phase, 'play', 'Frost came back in time');
  assert.equal(T.p('g1b').k, 1);
  Host.onPeer('g1b', 'close'); T.guests = [];
  T.run(19.8);
  assert.equal(H.phase, 'play');
  T.run(0.4);
  assert.equal(H.phase, 'end');
  const r = T.last('end').result;
  assert.deepEqual([r.reason, r.winner, r.teamScore], ['left', { team: 1, id: null, draw: false }, { 1: 0, 2: 1 }], 'the team that stayed wins');
  assert.deepEqual(r.board.map((x) => [x.name, x.k]), [['G1', 1], ['Ann', 0]], 'those who left are still on the board');
  // on the result screen. A returning player on a new connection: the roster first (a reloaded page waits in the
  // lobby; a client still in its match is not moved by it), then the result with its row under the new id
  T.clear();
  Host.onMessage('g1c', { t: 'hello', pid: 'pid-g1-x', name: 'G1', ver: VERSION });
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['g1c:welcome', 'g1c:lobby', 'g1c:end']);
  assert.deepEqual([T.sent[0].m.phase, T.sent[1].m.canStart, T.sent[1].m.why], ['end', false, 'Waiting for the host to open the lobby.']);
  assert.deepEqual(T.sent[2].m.result.board.map((x) => [x.id, x.k]), [['g1c', 1], ['host', 0]], 'so that its client finds its own row');
  T.clear();                                                    // the same connection asks again: only what it may have missed
  Host.onMessage('g1c', { t: 'hello', pid: 'pid-g1-x', name: 'G1', ver: VERSION });
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['g1c:welcome', 'g1c:end']);
  T.clear();                                                    // a stranger waits for the next match
  Host.onMessage('new', { t: 'hello', pid: 'pid-new-x', name: 'New', ver: VERSION });
  Host.onMessage('new', { t: 'hello', pid: 'pid-new-x', name: 'New', ver: VERSION });
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['new:welcome', 'new:lobby', 'new:welcome', 'new:lobby']);
  assert.deepEqual(T.sent[1].m.players.map((x) => x.name), ['Ann', 'G1', 'New']);
  T.clear();
  assert.equal(Host.rematch(), true);
  assert.deepEqual(T.last('lobby').players.map((x) => [x.id, x.name]), [['host', 'Ann'], ['g1c', 'G1'], ['new', 'New']], 'and they are all in the next lobby');
  // drones count as a side: a host alone with drones plays on
  const S = boot({ set: { mode: 'ffa', mins: 3 } });
  S.join('g1', 'Bo'); Host.addBot(1);
  S.begin();
  Host.onPeer('g1', 'close');
  S.run(30);
  assert.equal(H.phase, 'play');
});

test('close(): guests are told the host left — the host\'s own client is not — and everything stops', () => {
  const T = duel();
  assert.equal(T.bots.resets, 1, 'Bots.reset() on open');
  T.clear();
  Host.close();
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['g1:hostbye']);
  assert.equal(Host.active, false);
  assert.equal(T.bots.resets, 2, 'and on close');
  assert.deepEqual([H.players.size, H.phase, H.ents.turrets.length, H.fx.length, H.now], [0, 'lobby', 0, 0, 0], 'nothing left, the session clock included');
  T.clear();
  Host.onMessage('g1', { t: 'hello', pid: 'pid-g1-x', name: 'Bo', ver: VERSION });
  T.run(1);
  assert.equal(Host.start(), false);
  assert.equal(Host.addBot(1), null);
  assert.equal(Host.setOption('mins', 3), false);
  assert.equal(Host.rematch(), false);
  assert.equal(T.sent.length, 0, 'a closed host says nothing');
  Host.close();
  // open() on a running session closes it first
  const A = boot({ set: { mode: 'ffa' } });
  A.join('g1', 'Bo');
  A.clear();
  Host.open({ mode: 'team', mins: 8 });
  assert.deepEqual(A.sent.map((s) => s.to + ':' + s.m.t), ['g1:hostbye']);
  assert.deepEqual([Host.active, H.players.size, H.set.mode, H.set.mins, H.set.botCount], [true, 0, 'team', 8, 0]);
});

// =====================================================================================================================
// Results, awards, and the rest of the contract
// =====================================================================================================================
test('result: board sorted by score with every stat; one award per player and one player per award', () => {
  const T = boot({ set: { mode: 'team', mins: 0.25 } });
  T.join('g1', 'Bo'); T.join('g2', 'Cy'); T.join('g3', 'Di'); Host.addBot(3);
  T.begin();
  const stat = (id, o) => Object.assign(T.p(id), o);
  stat('host', { score: 900, k: 8, d: 2, a: 1, heads: 1, shots: 40, hits: 20, dmg: 1234.6, best: 4 });
  stat('g1', { score: 700, k: 6, d: 5, a: 2, heads: 4, shots: 10, hits: 9, dmg: 800, best: 3 });       // 90 % accuracy
  stat('g2', { score: 400, k: 2, d: 1, a: 6, heads: 0, shots: 7, hits: 7, dmg: 300.4, best: 1 });      // 7 shots: too few to judge
  stat('g3', { score: 150, k: 1, d: 0, a: 1, heads: 0, shots: 30, hits: 3, dmg: 90, best: 1 });
  stat('b1', { score: 100, k: 1, d: 9, a: 0, heads: 1, shots: 50, hits: 10, dmg: 150, best: 1 });
  H.score[1] = 11; H.score[2] = 7;
  T.run(15);
  assert.equal(H.phase, 'end');
  const r = T.last('end').result;
  assert.deepEqual([r.mode, r.reason, r.winner, r.teamScore, r.waves], ['team', 'time', { team: 1, id: null, draw: false }, { 1: 11, 2: 7 }, 0]);
  assert.deepEqual(Object.keys(r.board[0]), ['id', 'name', 'team', 'bot', 'k', 'd', 'a', 'score', 'heads', 'shots', 'hits', 'dmg', 'best', 'obj', 'out', 'w', 'secs', 'waves', 'bosses', 'awards']);
  assert.deepEqual(r.board[0], { id: 'host', name: 'Ann', team: 1, bot: 0, k: 8, d: 2, a: 1, score: 900, heads: 1, shots: 40, hits: 20, dmg: 1235, best: 4, obj: 0, out: false, w: 'pulse', secs: 15, waves: 0, bosses: 0, awards: ['mvp'] });
  assert.deepEqual(r.board.map((x) => [x.id, x.score, x.awards]), [
    ['host', 900, ['mvp']], ['g1', 700, ['sharpshooter']], ['g2', 400, ['support']], ['g3', 150, ['survivor']], ['b1', 100, ['headhunter']]]);
  assert.deepEqual([r.board[4].bot, r.board[2].dmg], [3, 300], 'drones are on the board (and can win awards)');
  assert.deepEqual(H.result, r, 'Host.H.result keeps it for late arrivals');
});
test('awards: Sharpshooter needs one hit in four', () => {
  const board = (hits) => {
    const T = boot({ set: { mode: 'ffa', mins: 0.25 } });
    T.join('g1', 'Bo'); T.begin();
    Object.assign(T.p('host'), { score: 500, k: 3, shots: 20, hits: 18 });   // the MVP: its accuracy wins it nothing more
    Object.assign(T.p('g1'), { score: 0, k: 0, a: 0, heads: 0, shots: 40, hits });
    T.run(15);
    return T.last('end').result.board.map((x) => [x.id, x.awards]);
  };
  assert.deepEqual(board(4), [['host', ['mvp']], ['g1', []]], '10 %: nobody is called a sharpshooter for that');
  assert.deepEqual(board(10), [['host', ['mvp']], ['g1', ['sharpshooter']]], '25 % is enough');
});

test('result: ties are broken by tags, fewer downs, assists, then name; a quiet match hands out no awards and is a draw', () => {
  const T = boot({ set: { mode: 'team', mins: 0.25 } });
  T.join('g1', 'Bo'); T.join('g2', 'Cy'); T.join('g3', 'Di');
  T.begin();
  const stat = (id, o) => Object.assign(T.p(id), o);
  stat('host', { score: 300, k: 2, d: 4, a: 2 });
  stat('g1', { score: 300, k: 3, d: 4, a: 0 });
  stat('g2', { score: 300, k: 3, d: 1, a: 0 });
  stat('g3', { score: 300, k: 3, d: 1, a: 1 });
  T.run(15);
  const r = T.last('end').result;
  assert.deepEqual(r.board.map((x) => x.name), ['Di', 'Cy', 'Bo', 'Ann']);
  assert.deepEqual(r.winner, { team: 0, id: null, draw: true }, '0 : 0');
  assert.deepEqual(r.board.map((x) => x.awards), [['mvp'], ['survivor'], [], ['support']], 'nobody fired eight shots or scored a head tag');
  const Q = boot({ set: { mode: 'ffa', mins: 0.25 } });
  Q.join('g1', 'Bo'); Q.join('g2', 'Cy');
  Q.begin();
  Q.run(15);
  const q = Q.last('end').result;
  assert.deepEqual(q.board.map((x) => [x.name, x.awards]), [['Ann', []], ['Bo', []], ['Cy', []]], 'alphabetical when nothing happened');
  assert.deepEqual(q.winner, { team: 0, id: null, draw: true, ids: ['host', 'g1', 'g2'] });
});

test('result: a free-for-all winner who reconnects keeps the win under the new connection id', () => {
  const T = boot({ set: { mode: 'ffa', mins: 0.25 } });
  T.join('g1', 'Bo'); T.join('g2', 'Cy');
  T.begin();
  T.put('host', -3, 0); T.put('g1', 3, 0); T.put('g2', 0, 3);
  T.tag('g1', 'g2');
  T.run(15);
  assert.deepEqual(T.last('end').result.winner, { team: 0, id: 'g1', draw: false });
  Host.onPeer('g1', 'close');
  T.clear();
  Host.onMessage('g1', { t: 'hello', pid: 'pid-g1-x', name: 'Bo', ver: VERSION });      // the wire came back: same id
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['g1:welcome', 'g1:lobby', 'g1:end']);
  Host.onPeer('g1', 'close');
  T.clear();
  Host.onMessage('g1z', { t: 'hello', pid: 'pid-g1-x', name: 'Bo', ver: VERSION });     // a new dial: new id
  const r = T.last('end', 'g1z').result;
  assert.deepEqual([r.winner, r.board[0].id, r.board[0].k], [{ team: 0, id: 'g1z', draw: false }, 'g1z', 1]);
});

test('reload and swap are relayed to the others, at most four times a second each', () => {
  const T = duel();
  T.clear();
  Host.onMessage('g1', { t: 'reload', w: 'pulse' });
  Host.onMessage('g1', { t: 'reload', w: 'pulse' });
  Host.onMessage('g1', { t: 'swap', w: 'scatter' });
  Host.onMessage('g1', { t: 'swap', w: 'pulse' });
  Host.onMessage('g1', { t: 'reload', w: 'longshot' });          // not one of its blasters
  Host.onMessage('g1', { t: 'swap', w: 'volt' });
  T.tick();
  assert.deepEqual([T.ev('reload'), T.ev('swap')], [[{ k: 'reload', by: 'g1', w: 'pulse', dur: WEAPONS.pulse.reload }], [{ k: 'swap', by: 'g1', w: 'scatter' }]]);
  assert.equal(T.last('snap').players.find((p) => p.id === 'g1').w, 'pulse', 'the pose still says what it holds');
  T.run(1); T.clear();
  for (let i = 0; i < 30; i++) { Host.onMessage('g1', { t: 'swap', w: i % 2 ? 'pulse' : 'scatter' }); Host.onMessage('g1', { t: 'reload', w: 'pulse' }); T.tick(); }
  assert.deepEqual([T.ev('swap').length, T.ev('reload').length], [8, 8], '2 s of spam: eight each (one every fourth tick)');
  assert.equal(T.p('g1').w, 'pulse', 'the weapon held follows every swap, told or not');
  T.p('g1').alive = false; T.p('g1').respawnAt = Infinity; T.clear();
  T.run(0.5);
  Host.onMessage('g1', { t: 'reload', w: 'pulse' }); Host.onMessage('g1', { t: 'swap', w: 'scatter' });
  T.tick();
  assert.deepEqual([T.ev('reload'), T.ev('swap')], [[], []], 'not while down');
});

test('all randomness comes from one seeded generator: the same seed replays the same match, another seed a different one', () => {
  const play = (seed, role = 'solo') => {
    const T = boot({ role, seed, set: { mode: 'ffa', mins: 3, botCount: 5, botLevel: 3 } });
    Host.start();
    T.run(62);
    return JSON.stringify(T.sent);
  };
  const a = play('7'), b = play('7'), c = play('8'), d = play('range-night'), e = play('range-night');
  assert.equal(a, b, 'seed 7 twice');
  assert.notEqual(a, c, 'seed 8 is another match');
  assert.equal(d, e, 'any text works as a seed');
  assert.notEqual(a, d);
  assert.ok(a.includes('"k":"drop"'), 'far enough to include a supply drop');
  // without a seed the match still runs; with ?test=1 it is seed 1
  const T = boot({ role: 'solo', seed: null, set: { mode: 'ffa', botCount: 2 } });
  assert.equal(Host.start(), true);
  assert.equal(H.players.size, 3);
  const names = (g) => { const X = boot({ role: 'solo', seed: null, set: { mode: 'ffa', botCount: 7 } }); X.ctx.G.test = g; Host.open({ mode: 'ffa', botCount: 7 }); X.join('host', 'Ann'); Host.start(); return [...H.players.values()].map((p) => p.name + p.x).join(); };
  assert.equal(names(true), names(true), 'test mode is repeatable');
});

test('a bug in the drone AI does not freeze the match: the tick completes, then update() reports it once', () => {
  const T = duel();
  T.bots.onTick = () => { throw new Error('ai broke'); };
  T.clear();
  assert.throws(() => T.tick(), /ai broke/);
  assert.deepEqual(T.sent.map((s) => s.m.t), ['snap'], 'the snapshot of that tick still went out');
  T.bots.onTick = null;
  T.tick();
  assert.equal(T.msgs('snap').length, 2, 'and the match goes on');
  const B = boot({ set: { mode: 'ffa' } });
  B.bots.create = () => { throw new Error('no brain'); };
  assert.equal(Host.addBot(1), 'b1', 'the record exists');
  assert.throws(() => B.tick(), /no brain/);
  B.tick();
});

// =====================================================================================================================
// Loadouts, upgrades, boosts and fair play (SPEC 12.4)
// =====================================================================================================================
test('hello: every loadout field is made safe, whatever a client sends', () => {
  const T = boot();
  const load = (id, extra) => { const p = T.join(id, id, extra); return [p.slots, p.mk, p.skin, p.beam, p.use]; };
  const stock = [['pulse', 'scatter'], [1, 1], 'stock', 'stock', []];
  assert.deepEqual(load('g1', {}), stock, 'an old client that sends no loadout plays stock');
  assert.deepEqual(load('g1', { slots: ['volt', 'longshot'], mk: [2, 3], skin: 'neon', beam: 'prism', use: ['hands', 'xp2'] }),
    [['volt', 'longshot'], [2, 3], 'neon', 'prism', ['hands', 'xp2']], 'a good loadout is taken as sent');
  // marks: 1, 2 or 3 and nothing else
  for (const mk of [[4, 0], ['3', '2'], [2.5, -1], [NaN, Infinity], [null, undefined], [[3], { mk: 3 }], 'x', 33, null, { 0: 3, 1: 3, length: 2 }, [true, true]]) {
    assert.deepEqual(load('g1', { mk })[1], [1, 1], 'marks ' + JSON.stringify(mk));
  }
  assert.deepEqual(load('g1', { mk: [3] })[1], [3, 1], 'a missing mark is Mk I');
  assert.deepEqual(load('g1', { mk: [2, 3, 3, 3] })[1], [2, 3], 'two marks, one per slot');
  assert.deepEqual(load('g1', { slots: ['pulse', 'pulse'], mk: [3, 3] }).slice(0, 2), [['pulse', 'scatter'], [1, 1]], 'marks never outlive a refused pair of blasters');
  for (const slots of [['pulse'], ['pulse', 'laser'], ['constructor', 'toString'], ['__proto__', 'pulse'], 'pulse,volt', null, [['pulse'], ['volt']], [1, 2]]) {
    assert.deepEqual(load('g1', { slots, mk: [3, 3] }).slice(0, 2), [['pulse', 'scatter'], [1, 1]], 'slots ' + JSON.stringify(slots));
  }
  // finish and beam: known ids only
  for (const bad of ['nope', '', 7, null, {}, ['ice'], '__proto__', 'constructor', 'toString', 'hasOwnProperty']) {
    const got = load('g1', { skin: bad, beam: bad });
    assert.deepEqual([got[2], got[3]], ['stock', 'stock'], 'finish and beam ' + JSON.stringify(bad));
  }
  // boosts: known ids, each once, two at most
  assert.deepEqual(load('g1', { use: ['armor', 'hands', 'xp2'] })[4], ['armor', 'hands'], 'two at most');
  assert.deepEqual(load('g1', { use: ['xp2', 'xp2', 'xp2', 'armor'] })[4], ['xp2', 'armor'], 'each once');
  assert.deepEqual(load('g1', { use: [null, {}, ['armor'], 5, '__proto__', 'constructor', 'toString', 'shield', 'hands'] })[4], ['hands'], 'unknown ones are dropped');
  for (const use of ['armor', 3, null, { 0: 'armor', length: 1 }, true]) assert.deepEqual(load('g1', { use })[4], [], 'use ' + JSON.stringify(use));
  assert.deepEqual(load('g1', { use: Array.from({ length: 5000 }, () => 'armor') })[4], ['armor'], 'a huge list is still one boost');
  // and the result is what everyone is shown
  T.join('g1', 'Bo', { slots: ['longshot', 'pulse'], mk: [2, 3], beam: 'gold', skin: 'tiger' });
  const row = T.last('lobby').players.find((r) => r.id === 'g1');
  assert.deepEqual([row.skin, row.beam, row.mk], ['tiger', 'gold', 2], 'the lobby row shows the finish, the beam and the mark of the first blaster');
  for (const m of T.sent) assert.deepEqual(JSON.parse(JSON.stringify(m.m)), m.m);
});

test('upgrades: a player\'s blaster numbers come from gunAt(weapon, mark); drones stay Mk I; views carry beam and mk', () => {
  const T = boot({ set: { mode: 'team', mins: 5 } });
  T.join('host', 'Ann', { mk: [3, 2], beam: 'ice' });
  T.join('g1', 'Bo');
  Host.addBot(2, 2);
  T.begin();
  T.put('host', -3, 0, 90); T.put('g1', 3, 0, 270); T.put('b1', 3, 2.5, 270);
  const me = T.p('host'), bot = T.p('b1'), mk3 = gunAt('pulse', 3), view = (id) => T.last('snap').players.find((p) => p.id === id);
  assert.ok(mk3.dmg > WEAPONS.pulse.dmg && mk3.mag > WEAPONS.pulse.mag && mk3.reload < WEAPONS.pulse.reload, 'Mk III is better on all three counts');
  assert.deepEqual(me.ammo, { pulse: mk3.mag, scatter: gunAt('scatter', 2).mag }, 'magazines are the upgraded ones');
  T.fire('host', 'g1');
  T.tick();
  assert.deepEqual(T.ev('dmg').map((e) => [e.amt, e.hp]), [[Math.round(mk3.dmg), Math.ceil(RULES.hp - mk3.dmg)]]);
  assert.ok(near(T.p('g1').hp, RULES.hp - mk3.dmg, 1e-9), 'Mk III damage, to the decimal');
  assert.deepEqual([view('host').mk, view('host').beam, view('g1').mk, view('g1').beam, view('b1').mk, view('b1').beam], [3, 'ice', 1, 'stock', 1, 'stock']);
  T.clear();
  Host.onMessage('host', { t: 'reload', w: 'pulse' });
  T.tick();
  assert.deepEqual(T.ev('reload'), [{ k: 'reload', by: 'host', w: 'pulse', dur: mk3.reload }], 'the others see the shorter reload');
  Host.onMessage('host', { t: 'swap', w: 'scatter' });
  T.tick();
  assert.equal(view('host').mk, 2, 'mk is the mark of the blaster in hand');
  // a headshot with the upgraded Scatter: every number is the Mk II one
  T.clear(); T.p('g1').hp = 100;
  T.fire('host', 'g1', { w: 'scatter', zone: 'head', n: 2 });
  T.tick();
  const mk2 = gunAt('scatter', 2), want = 2 * mk2.dmg * U.falloffMul(6, mk2.falloff, mk2.range) * mk2.headMul;
  assert.ok(near(T.p('g1').hp, 100 - want, 1e-9), 'two Mk II pellets to the head');
  // drones never get upgrades, whatever their record says
  bot.mk = [3, 3]; bot.slots = ['pulse', 'scatter']; bot.w = 'pulse'; bot.ammo = { pulse: 99, scatter: 99 }; bot.tok = {}; bot.tokAt = {};
  me.hp = 100; T.clear();
  assert.equal(T.api.fire(bot, { w: 'pulse', yaw: 270, pitch: 0, hit: { id: 'host', zone: 'body' } }), true);
  T.tick();
  assert.ok(near(me.hp, 100 - botDmg(WEAPONS.pulse) * U.falloffMul(U.dist2(3, 2.5, -3, 0), WEAPONS.pulse.falloff, WEAPONS.pulse.range), 1e-9), 'a drone\'s own damage (BOT_DMG), whatever the mark');
  assert.equal(view('b1').mk, 1);
  bot.ammo.pulse = 0; T.clear();
  T.api.fire(bot, { w: 'pulse', yaw: 270, pitch: 0, hit: null });
  T.run(WEAPONS.pulse.reload + 0.1);
  assert.deepEqual([T.ev('reload')[0].dur, bot.ammo.pulse], [WEAPONS.pulse.reload, WEAPONS.pulse.mag], 'a stock reload fills a stock magazine');
});

test('fair play: host only, lobby only, carried in every settings message; every blaster is Mk I', () => {
  const T = boot({ set: { mode: 'team', mins: 5 } });
  T.join('host', 'Ann', { mk: [3, 3], use: ['armor'] });
  T.join('g1', 'Bo', { mk: [2, 2] });
  assert.equal(H.set.fair, false, 'off unless the host asks for it');
  assert.deepEqual(T.last('lobby').players.map((r) => r.mk), [3, 2]);
  for (const m of [{ t: 'set', key: 'fair', value: true }, { t: 'option', fair: true }, { t: 'hello', pid: 'pid-g1-x', name: 'Bo', ver: VERSION, slots: ['pulse', 'scatter'], mk: [2, 2], set: { fair: true }, fair: true }]) Host.onMessage('g1', m);
  assert.equal(H.set.fair, false, 'no message from a guest changes it');
  T.clear();
  assert.equal(Host.setOption('fair', true), true);
  assert.deepEqual([T.last('lobby').set.fair, T.last('lobby').players.map((r) => r.mk)], [true, [1, 1]], 'everyone sees it, and the marks it levels');
  T.join('g2', 'Cy', { mk: [3, 3] });
  assert.equal(T.last('welcome', 'g2').set.fair, true, 'a late joiner is told');
  T.begin();
  assert.equal(Host.setOption('fair', false), false, 'not during a match');
  T.put('host', -3, 0, 90); T.put('g1', 3, 0, 270);
  assert.deepEqual(T.p('host').ammo, { pulse: WEAPONS.pulse.mag, scatter: WEAPONS.scatter.mag }, 'stock magazines');
  T.fire('host', 'g1');
  Host.onMessage('host', { t: 'reload', w: 'pulse' });
  T.tick();
  assert.equal(T.p('g1').hp, RULES.hp - WEAPONS.pulse.dmg, 'stock damage');
  assert.equal(T.ev('reload')[0].dur, WEAPONS.pulse.reload, 'stock reload');
  assert.ok(T.last('snap').players.every((p) => p.mk === 1), 'and every view says Mk I');
  assert.deepEqual(T.p('host').mk, [3, 3], 'the record keeps what the player owns');
  assert.equal(Host.rematch(), true);
  assert.equal(T.last('phase').set.fair, true, 'the setting stays for the next match');
  assert.equal(Host.setOption('fair', false), true, 'back in the lobby the host can switch it off');
  assert.deepEqual(T.last('lobby').players.map((r) => r.mk), [3, 2, 3]);
});

test('boosts: nothing without a receipt, one receipt a match, only what was armed; armor at every spawn, fast hands on reloads', () => {
  const T = boot({ set: { mode: 'team', mins: 5 } });
  T.join('host', 'Ann', { use: ['armor', 'hands'] });
  T.join('g1', 'Bo', { use: ['armor'] });
  T.join('g2', 'Cy', { use: ['armor'] });
  Host.onMessage('g2', { t: 'team', team: 2 });
  const me = T.p('host'), g1 = T.p('g1'), g2 = T.p('g2'), view = (id) => T.last('snap').players.find((p) => p.id === id);
  Host.onMessage('g1', { t: 'boost', use: ['armor'] });
  assert.deepEqual([g1.boosts, g1.paid], [[], false], 'a receipt in the lobby is for no match: ignored');
  T.begin();
  T.put('host', -3, 0, 90); T.put('g1', 3, 0, 270); T.put('g2', 3, 8, 270);
  T.tick();
  assert.deepEqual([me.boosts, g1.boosts, me.shield, g1.shield], [[], [], 0, 0], 'armed is not used up: no receipt, no boost');
  Host.onMessage('host', { t: 'reload', w: 'pulse' });
  T.tick();
  assert.equal(T.ev('reload')[0].dur, WEAPONS.pulse.reload);
  // the receipts arrive
  Host.onMessage('host', { t: 'boost', use: ['hands', 'armor'] });
  Host.onMessage('g1', { t: 'boost', use: ['armor', 'hands', 'xp2'] });
  assert.deepEqual([me.boosts, g1.boosts], [['hands', 'armor'], ['armor']], 'only what the hello armed');
  T.tick();
  assert.deepEqual([view('host').shield, view('g1').shield, view('g2').shield], [BOOSTS.armor.shield, BOOSTS.armor.shield, 0]);
  Host.onMessage('g1', { t: 'boost', use: ['armor'] });
  Host.onMessage('g1', { t: 'boost', use: [] });
  assert.deepEqual([g1.boosts, g1.shield], [['armor'], 30], 'a second receipt changes nothing: no stacking, no taking back');
  for (const use of ['armor', null, [{}], [['armor']], 7]) { Host.onMessage('g2', { t: 'boost', use }); assert.deepEqual([g2.boosts, g2.shield], [[], 0], 'receipt ' + JSON.stringify(use)); }
  Host.onMessage('g2', { t: 'boost', use: ['armor'] });
  assert.deepEqual([g2.boosts, g2.shield], [[], 0], 'and that was g2\'s one receipt for this match');
  // fast hands: reloads are 20 % shorter, for the others' eyes and ears too
  T.run(0.3); T.clear();
  Host.onMessage('host', { t: 'reload', w: 'pulse' });
  Host.onMessage('g1', { t: 'reload', w: 'pulse' });
  T.tick();
  assert.deepEqual(T.ev('reload').map((e) => [e.by, e.dur]), [['host', +(WEAPONS.pulse.reload * BOOSTS.hands.reload).toFixed(2)], ['g1', WEAPONS.pulse.reload]]);
  // armor soaks first and is not timed
  T.clear();
  T.fire('host', 'g1');
  T.tick();
  assert.deepEqual(T.ev('dmg').map((e) => [e.amt, e.absorbed, e.hp]), [[22, 15, 94]], 'a little of a rifle hit gets past armor too');
  T.run(30);
  assert.equal(Math.round(g1.shield), 15, 'what is left stays until it is shot away');
  // a shield gadget goes on top and leaves the armor behind when it runs out
  T.clear();
  Host.onMessage('g1', { t: 'use', g: 'shield' });
  const was = g1.armor;
  assert.equal(g1.shield, GADGETS.shield.absorb + was);
  T.fire('host', 'g1');
  T.run(GADGETS.shield.dur + 0.2);
  assert.equal(g1.shield, was, 'the gadget took the shot and then ran out; the armor is untouched');
  g1.shield = 0; g1.armor = 0;
  // down and back up: armor again, for the player who used one
  T.tag('host', 'g1');
  T.tick();
  assert.equal(g1.alive, false);
  T.run(RULES.respawn + 0.2);
  assert.deepEqual([g1.alive, g1.shield, view('g1').shield], [true, 30, 30], 'at every spawn');
  T.put('g2', 3, 8); T.tag('host', 'g2');
  T.run(RULES.respawn + 0.3);
  assert.deepEqual([g2.alive, g2.shield], [true, 0], 'never for someone without a receipt');
  // a rematch is a new match: everything starts from nothing again
  assert.equal(Host.rematch(), true);
  assert.deepEqual([me.boosts, me.paid, g1.boosts, g1.paid, g2.paid], [[], false, [], false, false]);
  T.begin();
  T.tick();
  assert.deepEqual([me.shield, g1.shield], [0, 0], 'no receipt for the second match yet');
  Host.onMessage('g1', { t: 'boost', use: [] });
  Host.onMessage('host', { t: 'boost', use: ['armor'] });
  T.tick();
  assert.deepEqual([me.shield, g1.shield, me.boosts, g1.boosts], [30, 0, ['armor'], []], 'g1 ran out of stock, the host used one more');
  Host.onMessage('b9', { t: 'boost', use: ['armor'] });
  assert.equal(H.players.has('b9'), false, 'strangers are nobody');
});

test('boosts in a fair match: only those that do not touch the fight; drones never have any', () => {
  const T = boot({ set: { mode: 'team', mins: 5, fair: true } });
  T.join('host', 'Ann', { use: ['armor', 'xp2'] });
  T.join('g1', 'Bo', { use: ['hands', 'armor'] });
  Host.addBot(2, 2);
  assert.equal(H.set.fair, true, 'open() takes the option');
  T.begin();
  Host.onMessage('host', { t: 'boost', use: ['armor', 'xp2'] });
  Host.onMessage('g1', { t: 'boost', use: ['hands', 'armor'] });
  Host.onMessage('b1', { t: 'boost', use: ['armor'] });
  T.tick();
  assert.deepEqual([T.p('host').boosts, T.p('g1').boosts, T.p('b1').boosts], [['xp2'], [], []]);
  assert.ok(T.last('snap').players.every((p) => p.shield === 0), 'no armor for anyone');
  Host.onMessage('g1', { t: 'reload', w: 'pulse' });
  T.tick();
  assert.equal(T.ev('reload').pop().dur, WEAPONS.pulse.reload, 'no fast hands');
  T.p('b1').boosts = ['armor']; T.p('b1').use = ['armor'];
  assert.equal(BOOSTS.xp2.fair, true);
  assert.ok(!BOOSTS.armor.fair && !BOOSTS.hands.fair);
});

test('boosts and reconnects: the host tells a returning player what it already holds, so nothing is used up twice', () => {
  const T = boot({ set: { mode: 'ffa', mins: 5 } });
  T.join('g1', 'Bo', { use: ['armor', 'xp2'] });
  T.join('g2', 'Cy', { use: ['armor'] });
  T.begin();
  assert.ok(T.sent.length === 0 && !('boosts' in phaseOf(T, 'g1', { pid: 'pid-g1-x', use: ['armor', 'xp2'] })), 'before a receipt the phase message carries no boosts: use yours up');
  Host.onMessage('g1', { t: 'boost', use: ['armor', 'xp2'] });
  T.tick();
  // g1 reloads the page: a new connection, the same device
  T.guests.splice(T.guests.indexOf('g1'), 1); T.run(2);                 // the old connection has gone quiet
  const back = phaseOf(T, 'g1b', { pid: 'pid-g1-x', use: [] });
  assert.deepEqual(back.boosts, ['armor', 'xp2'], 'the receipt the host holds comes back with the phase message');
  assert.equal(T.p('g1b').shield, 30, 'and the record kept its armor');
  Host.onMessage('g1b', { t: 'boost', use: ['armor'] });
  assert.deepEqual(T.p('g1b').boosts, ['armor', 'xp2'], 'a second receipt after the reload changes nothing');
  // g2 dropped before its receipt got through and comes back with something else armed
  T.guests.splice(T.guests.indexOf('g2'), 1); T.run(2);
  const late = phaseOf(T, 'g2b', { pid: 'pid-g2-x', use: ['hands'] });
  assert.equal('boosts' in late, false, 'no receipt held: the player may still use boosts up for this match');
  Host.onMessage('g2b', { t: 'boost', use: ['hands', 'armor'] });
  assert.deepEqual(T.p('g2b').boosts, ['hands'], 'what is armed now is what counts');
  // the broadcast copies never carry anybody's boosts
  assert.ok(T.sent.filter((x) => x.to === '*' && x.m.t === 'phase').every((x) => !('boosts' in x.m)));
  // match numbers: phase and end name the match, a rematch is the next one
  assert.equal(late.n, 1);
  T.p('g1b').k = MODES.ffa.limit - 1; T.put('g1b', -3, 0, 90); T.put('host', 3, 0); T.tag('g1b', 'host');
  T.tick(2);
  assert.equal(T.last('end').n, 1);
  Host.rematch(); Host.start();
  assert.deepEqual(T.msgs('phase').slice(-2).map((m) => [m.phase, m.n]), [['lobby', 1], ['countdown', 2]]);
});
/** A hello on a (new) connection during a match; returns the phase message the host answers with. */
function phaseOf(T, id, extra) { T.clear(); T.join(id, id, extra); const m = T.last('phase', id); T.clear(); return m; }

// =====================================================================================================================
// Healing (SPEC 13.1)
// =====================================================================================================================
/** The fire-rate bucket of a player refilled, so that a test can shoot again at once. */
const again = (T, id) => { T.p(id).tok = {}; T.p(id).tokAt = {}; };

test('healing: out of fire for exactly RULES.regenDelay seconds, then health grows back at regenRate a second up to RULES.hp', () => {
  const T = duel();
  const me = T.p('host'), ticks = Math.round(RULES.regenDelay * TICK_HZ), dmg = WEAPONS.pulse.dmg, past = dmg * WEAPONS.pulse.pen * SHIELD_PEN;
  T.put('b1', 20, 15);
  T.fire('g1', 'host');
  assert.equal(me.hp, RULES.hp - dmg);
  assert.equal(me.hurtAt, H.now, 'the hit is the moment the wait starts');
  T.tick(ticks - 1);
  assert.equal(me.hp, RULES.hp - dmg, 'one tick short of the delay: nothing yet');
  T.tick();
  assert.ok(near(me.hp, RULES.hp - dmg + RULES.regenRate * STEP, 1e-9), 'the tick the delay is over: the first ' + (RULES.regenRate * STEP).toFixed(2));
  T.tick(4);
  assert.ok(near(me.hp, RULES.hp - dmg + 5 * RULES.regenRate * STEP, 1e-9), 'regenRate a second');
  assert.equal(T.last('snap').players.find((p) => p.id === 'host').hp, Math.ceil(me.hp), 'whole numbers on the wire');
  T.run(dmg / RULES.regenRate);
  assert.equal(me.hp, RULES.hp, 'full, and never more');
  T.run(3);
  assert.equal(me.hp, RULES.hp);
  // every hit starts the wait again, a hit on a shield too
  me.hp = 40; me.hurtAt = H.now;
  T.run(RULES.regenDelay - 0.2);
  again(T, 'g1'); T.fire('g1', 'host');
  assert.equal(me.hp, 40 - dmg);
  T.run(RULES.regenDelay - 0.2);
  assert.equal(me.hp, 40 - dmg, 'hit again before the delay was over: still waiting');
  me.shield = 50; me.shieldUntil = H.now + 60;
  again(T, 'g1'); T.fire('g1', 'host');
  assert.ok(near(me.hp, 40 - dmg - past, 1e-9) && near(me.shield, 50 - dmg + past, 1e-9) && me.hurtAt === H.now, 'the shield took most of it, and the wait starts over');
  const low = me.hp;
  T.run(RULES.regenDelay - 0.2);
  assert.equal(me.hp, low);
  T.run(0.4);
  assert.ok(me.hp > low && me.hp < low + 0.5 * RULES.regenRate, 'and then it grows');
});

test('healing: a shield and armor are not healed; lobby drones heal like people; nobody heals while down', () => {
  const T = duel();
  const foe = T.p('g1'), bot = T.p('b1'), dmg = WEAPONS.pulse.dmg, past = dmg * WEAPONS.pulse.pen * SHIELD_PEN;
  foe.shield = 40; foe.shieldUntil = H.now + 60;
  T.fire('host', 'g1');
  assert.ok(near(foe.hp, RULES.hp - past, 1e-9) && near(foe.shield, 40 - dmg + past, 1e-9));
  again(T, 'host'); T.fire('host', 'b1');
  assert.equal(bot.hp, RULES.hp - dmg);
  T.run(RULES.regenDelay + 2);
  assert.ok(foe.hp === RULES.hp && near(foe.shield, 40 - dmg + past, 1e-9), 'the shield stays as it was shot');
  assert.equal(bot.hp, RULES.hp, 'the drone of the lobby is whole again');
  foe.shield = 30; foe.armor = 30; foe.shieldUntil = 0;         // the Armor boost
  again(T, 'host'); T.fire('host', 'g1');
  T.run(RULES.regenDelay + 2);
  assert.ok(foe.hp === RULES.hp && near(foe.shield, 30 - dmg + past, 1e-9) && foe.armor === foe.shield, 'armor does not grow back either');
  T.tag('host', 'g1');
  T.run(RULES.respawn - 0.2);
  assert.deepEqual([foe.alive, foe.hp], [false, 0], 'down is down');
});

test('healing stops in the final minute against people: the host says final_min instead of one_min', () => {
  for (const mode of ['ffa', 'team', 'zone']) {
    const T = boot({ set: { mode, mins: 2 } });
    T.join('g1', 'Bo'); Host.addBot(1);
    T.begin();
    const me = T.put('host', -20, -15);
    T.put('g1', 20, 15); T.put('b1', 20, -15);
    T.run(60 - 0.2 - RULES.regenDelay - 1);                     // one second of healing fits before the final minute
    me.hp = 20; me.hurtAt = H.now;
    const hp = [], line = [];
    for (let i = 0; i < (RULES.regenDelay + 3) * TICK_HZ; i++) { T.clear(); T.tick(); hp.push(me.hp); line.push(T.says('final_min').length); }
    const first = hp.findIndex((v) => v > 20), stop = line.indexOf(1);
    assert.equal(first, RULES.regenDelay * TICK_HZ - 1, mode + ': it starts on time');
    assert.ok(stop > first && T.last('snap').left <= 60, mode + ': the call comes with a minute on the clock');
    for (let i = first + 1; i < stop; i++) assert.ok(hp[i] > hp[i - 1], mode + ': growing until then');
    for (let i = stop; i < hp.length; i++) assert.equal(hp[i], hp[stop - 1], mode + ': not a point after the call');
    assert.ok(hp[stop] > 20 && hp[stop] < 20 + 1.2 * RULES.regenRate, 'about a second of healing was had');
    assert.deepEqual([line.reduce((s, v) => s + v, 0), T.says('one_min').length], [1, 0], 'said once, and never "one minute remaining"');
    T.run(RULES.regenDelay + 5);
    assert.equal(me.hp, hp[stop], mode + ': and none for the rest of the match');
  }
  // a match of 90 s or less has no final minute: no call, healing to the end
  const T = boot({ set: { mode: 'ffa', mins: 1.5 } });
  Host.addBot(1); T.begin();
  const me = T.put('host', -20, -15); T.put('b1', 20, 15);
  T.run(60); me.hp = 20; me.hurtAt = H.now - RULES.regenDelay;
  T.run(2);
  assert.ok(me.hp > 20 + RULES.regenRate, 'healing with 28 s on the clock');
  T.run(29);
  assert.equal(H.phase, 'end');
  assert.equal(T.says('final_min').length + T.says('one_min').length, 0);
});

test('healing in Last Stand: people heal to the last second and hear one_min; wave drones never heal', () => {
  const T = horde({ humans: 1, role: 'solo', mins: 2 });
  const me = T.p('host');
  T.run(4.5);
  const d = T.drones()[0];
  T.put(d.id, 3, 0); d.guardUntil = 0;
  T.fire('host', d.id);
  assert.deepEqual([d.hp, d.hpMax], [WAVE_HP - WEAPONS.pulse.dmg, WAVE_HP]);
  while (H.endsAt - H.now > 60.2) T.tick();
  assert.equal(T.says('one_min').length, 0);
  T.clear(); T.run(0.4);
  assert.deepEqual(T.says('one_min'), [{ k: 'say', line: 'one_min', to: null }], 'Last Stand keeps the plain call');
  assert.equal(T.says('final_min').length, 0);
  me.hp = 30; me.hurtAt = H.now;
  T.run(RULES.regenDelay + 2);
  assert.ok(me.hp > 30 + 1.5 * RULES.regenRate, 'healing inside the final minute: ' + me.hp);
  assert.equal(d.hp, WAVE_HP - WEAPONS.pulse.dmg, 'a wave drone stays as it was shot');
});

// =====================================================================================================================
// One-life rounds (SPEC 13.2)
// =====================================================================================================================
/** A one-life round with guests g1..gn (and drones), running, guards off. */
function round({ mode = 'ffa', guests = 2, bots = 0, mins = 3, teams = null } = {}) {
  const T = boot({ set: { mode, mins, lives: 1 } });
  for (let i = 1; i <= guests; i++) { T.join('g' + i, 'G' + i); if (teams) Host.onMessage('g' + i, { t: 'team', team: teams[i - 1] }); }
  for (let i = 0; i < bots; i++) Host.addBot(2);
  T.begin();
  T.secs = () => Math.floor(H.now - (H.endsAt - mins * 60) + 1e-6);
  T.row = (r, id) => r.board.find((x) => x.id === id);
  return T;
}
const mine = (T, id) => T.last('snap').players.find((p) => p.id === id);

test('one life: set.lives gives everyone one life in ffa and team (lobby drones too); zone ignores it, Last Stand keeps three', () => {
  for (const [mode, lives] of [['ffa', 1], ['team', 1], ['zone', 0]]) {
    const T = boot({ set: { mode, lives: 1 } });
    T.join('g1', 'Bo'); Host.addBot(1);
    assert.equal(Host.start(), true);
    assert.equal(T.last('phase').set.lives, 1, 'the setting travels with the match');
    assert.deepEqual([...H.players.values()].map((p) => p.lives), [lives, lives, lives], mode);
    assert.deepEqual(T.last('snap').players.map((p) => p.lives), [lives, lives, lives]);
  }
  const T = boot({ role: 'solo', set: { mode: 'horde', lives: 1 } });
  Host.start();
  assert.equal(T.p('host').lives, MODES.horde.lives);
  const Z = boot({ set: { mode: 'zone', lives: 1, mins: 3 } });   // Hold The Zone with the switch on: respawns as ever
  Z.join('g1', 'Bo'); Z.begin();
  Z.put('host', -3, 0); Z.put('g1', 3, 0);
  Z.fire('host', 'g1');
  assert.equal(Z.p('g1').hp, RULES.hp - WEAPONS.pulse.dmg, 'full damage');
  Z.tag('host', 'g1'); Z.run(RULES.respawn + 0.2);
  assert.deepEqual([Z.p('g1').alive, Z.p('g1').out, H.phase], [true, false, 'play']);
  const D = boot();                                              // the default is respawn
  assert.equal(D.last('lobby').set.lives, 0);
});

wallTest('one life: every point of damage to a player counts half, own explosives too; a turret takes the full amount', () => {
  const T = round({ guests: 1, bots: 1 });
  const me = T.put('host', -3, 0, 90), foe = T.put('g1', 3, 0, 270);
  T.put('b1', 25, 15);
  T.fire('host', 'g1');
  T.tick();
  assert.equal(foe.hp, RULES.hp - WEAPONS.pulse.dmg * RULES.oneLifeDmg);
  assert.deepEqual(T.ev('dmg'), [{ k: 'dmg', to: 'g1', by: 'host', amt: Math.round(WEAPONS.pulse.dmg * RULES.oneLifeDmg), src: 'pulse', zone: 'body', hp: 89, absorbed: 0 }]);
  assert.equal(me.dmg, WEAPONS.pulse.dmg * RULES.oneLifeDmg, 'the board counts what landed');
  foe.shield = 10; foe.shieldUntil = H.now + 60;                 // a shield soaks the halved amount
  again(T, 'host'); T.fire('host', 'g1', { zone: 'head' });
  assert.ok(foe.shield === 0 && near(foe.hp, 89 - (88 * RULES.oneLifeDmg - 10), 1e-9));
  // my own grenade at my feet: half for being mine, half again for the round
  T.put('g1', 20, 15); me.energy = 10; T.clear();
  use('host', 'nade', { x: -3, z: 0.2 });
  T.run(2);
  const self = T.ev('dmg').find((e) => e.to === 'host'), at = T.ev('boom')[0].p;
  const full = U.blastDmg(Math.hypot(me.x - at[0], me.z - at[2]), GADGETS.nade.radius, GADGETS.nade.dmg);
  assert.ok(full > 60 && near(RULES.hp - me.hp, full * 0.5 * RULES.oneLifeDmg, 1e-9), 'own grenade: ' + (RULES.hp - me.hp) + ' of ' + full);
  assert.equal(self.amt, Math.round(full * 0.5 * RULES.oneLifeDmg));
  // a turret: what it deals to a player is halved, what a player deals to it is not
  T.put('g1', 3, 0, 270); foe.energy = 10; foe.shield = 0; me.hp = RULES.hp; me.hurtAt = H.now;
  use('g1', 'turret', { x: 1, z: 0 });
  T.clear(); T.run(3);
  const shots = T.ev('dmg').filter((e) => e.src === 'turret');
  assert.ok(shots.length >= 2 && shots.every((e) => e.to === 'host' && e.amt === GADGETS.turret.dmg * RULES.oneLifeDmg), 'turret hits: ' + JSON.stringify(shots.map((e) => e.amt)));
  again(T, 'host');
  Host.onMessage('host', { t: 'fire', w: 'pulse', yaw: 90, pitch: 0, hits: [{ turret: 't1' }] });
  T.tick();
  assert.equal(T.last('snap').ents.turrets[0].hp, GADGETS.turret.hp - WEAPONS.pulse.dmg, 'the turret is not a player');
});

test('one life: tagged out is out for the round - no respawn, alive false and no lives in the snap; the last one standing wins at once', () => {
  const T = round({ guests: 2, bots: 1 });
  const me = T.put('host', -3, 0), a = T.put('g1', 3, 0), b = T.put('g2', 0, 20), bot = T.put('b1', 3, 20);
  T.tag('host', 'g1');
  assert.deepEqual([a.alive, a.lives, a.out, a.outAt], [false, 0, true, H.now]);
  T.tick();
  assert.deepEqual([mine(T, 'g1').alive, mine(T, 'g1').lives, mine(T, 'host').lives], [false, 0, 1]);
  T.clear();
  T.run(RULES.respawn + 3);
  assert.deepEqual([a.alive, a.out, T.ev('spawn').length, H.phase], [false, true, 0, 'play'], 'no way back in, and three are still at it');
  again(T, 'g1'); T.fire('g1', 'host');
  assert.equal(me.hp, RULES.hp, 'whoever is out cannot fire');
  T.tag('g2', 'b1');
  T.tick();
  assert.deepEqual([bot.out, H.phase], [true, 'play'], 'drones have one life too');
  T.put('g2', 3, 0);
  T.clear();
  T.tag('g2', 'host');
  assert.equal(H.phase, 'play');
  T.tick();
  assert.equal(H.phase, 'end', 'decided in the tick the second last one went out');
  const batch = T.sent.map((s) => s.m.t), r = T.last('end').result;
  assert.deepEqual(batch, ['snap', 'ev', 'end'], 'the last tag, then the result');
  assert.equal(T.ev('kill')[0].to, 'host');
  assert.deepEqual([r.mode, r.reason, r.winner, r.secs], ['ffa', 'last', { team: 0, id: 'g2', draw: false }, T.secs()]);
  assert.deepEqual(r.board.map((x) => [x.id, x.out, x.k, x.w]), [['g2', false, 2, 'pulse'], ['host', true, 1, 'pulse'], ['b1', true, 0, bot.w], ['g1', true, 0, 'pulse']],
    'who is still in first, then the others, the last one out first');
  assert.equal(T.says('last_life').length, 0, 'the last-life call belongs to Last Stand');
  assert.deepEqual([me.out, me.lives, b.out, b.lives], [true, 0, false, 1]);
});

test('one life: the last two tag each other out in the same tick - a draw', () => {
  const T = round({ guests: 1 });
  const me = T.put('host', -10, 0), foe = T.put('g1', 10, 0);
  me.hp = 5; foe.hp = 5; me.hurtAt = foe.hurtAt = H.now;
  use('host', 'nade', { x: 10, z: 0 }); use('g1', 'nade', { x: -10, z: 0 });
  T.run(GADGETS.nade.flight + GADGETS.nade.fuse - 0.1);
  assert.equal(H.phase, 'play');
  T.clear();
  T.run(0.2);
  assert.equal(H.phase, 'end');
  const r = T.last('end').result;
  assert.deepEqual(T.ev('kill').map((e) => [e.by, e.to, e.src]), [['host', 'g1', 'nade'], ['g1', 'host', 'nade']], 'both grenades went off in the tick that ended it');
  assert.deepEqual([r.reason, r.winner], ['last', { team: 0, id: null, draw: true }]);
  assert.deepEqual(r.board.map((x) => [x.id, x.out, x.k]), [['host', true, 1], ['g1', true, 1]]);
});

test('one life: the round waits for a shot the last guest out had already fired: first on the trigger is never the loser', () => {
  const duelOf = (ago, after, hits = true) => {                      // both have a sliver of health; the host fires `after` s after the guest, whose messages take `ago` s
    const T = round({ guests: 1 }); T.put('host', 0, 0); T.put('g1', 0, -10); for (const id of ['host', 'g1']) { T.p(id).hp = 1; T.p(id).hurtAt = H.now; }
    poseBy(T, 'g1', 0, -10, ago); T.clear(); const t0 = T.clock, theirs = fireAt(T, 'g1', 'host'); if (!hits) theirs.hits = [];
    const go = (t) => { while (T.clock + STEP < t) { T.clock += STEP; Host.update(T.clock); } T.clock = t; Host.update(t); };
    const todo = [[after, () => T.fire('host', 'g1')], [ago, () => Host.onMessage('g1', Object.defineProperty(theirs, 'when', { value: T.clock }))]].sort((a, b) => a[0] - b[0]);
    for (const [at, fn] of todo) { go(t0 + at); fn(); }
    const out = H.now; let n = 0; while (H.phase === 'play' && n++ < 30) T.tick(); assert.equal(H.phase, 'end'); return { r: T.last('end').result, waited: H.now - out, T };
  };
  for (const [ago, after] of [[0.03, 0.01], [0.08, 0.03], [0.08, 0.07], [0.2, 0.15]]) { const { r } = duelOf(ago, after); assert.deepEqual([r.reason, r.winner], ['last', { team: 0, id: null, draw: true }], `a line of ${ago} s, the host ${after} s later`); assert.deepEqual(r.board.map((x) => [x.out, x.k]), [[true, 1], [true, 1]]); }
  const miss = duelOf(0.08, 0.03, false); assert.deepEqual(miss.r.winner, { team: 0, id: 'host', draw: false }, 'a shot that missed changes nothing'); assert.ok(miss.waited < 0.3, 'and nobody waits long for it: ' + miss.waited);
  assert.deepEqual(duelOf(0.08, 0.12).r.winner, { team: 0, id: 'g1', draw: false }, 'a shot that is there before the host fires wins');
  // nobody whose shots are here at once is waited for: a drone, the host itself, a guest who left
  const T = round({ guests: 1 }); T.put('host', 0, 0); T.put('g1', 0, -10); poseBy(T, 'g1', 0, -10, 0.3); T.tag('g1', 'host'); T.tick(); assert.equal(H.phase, 'end');
  const S = round({ guests: 2 }); S.put('host', 0, 0); S.put('g1', 0, -10); S.put('g2', 9, 9); poseBy(S, 'g1', 0, -10, 0.3); S.tag('host', 'g1'); S.tick(); Host.onMessage('g1', { t: 'bye' }); Host.onMessage('g2', { t: 'bye' }); S.tick(); assert.equal(H.phase, 'end');
});

test('one life: a player who leaves mid-round ends it as soon as one side is left - no 20 s wait', () => {
  const T = round({ guests: 2 });
  T.put('host', -3, 0); T.put('g1', 3, 0); T.put('g2', 0, 20);
  Host.onMessage('g2', { t: 'bye' });
  T.run(2);
  assert.equal(H.phase, 'play', 'two are still in');
  T.clear();
  Host.onMessage('g1', { t: 'bye' });
  T.tick();
  assert.equal(H.phase, 'end');
  const r = T.last('end').result;
  assert.deepEqual([r.reason, r.winner, r.secs], ['last', { team: 0, id: 'host', draw: false }, T.secs()]);
  assert.deepEqual(r.board.map((x) => [x.name, x.out]), [['Ann', false], ['G1', true], ['G2', true]], 'whoever walked away is listed as out, the last to go first');
  // teams: Frost loses a player and plays on; when its last one leaves, Ember has won
  const S = round({ mode: 'team', guests: 3, teams: [2, 2, 1] });
  S.put('host', -3, 0); S.put('g1', 3, 0); S.put('g2', 3, 20); S.put('g3', -3, 20);
  S.tag('host', 'g1');
  S.run(1);
  assert.equal(H.phase, 'play');
  Host.onMessage('g2', { t: 'bye' });
  S.tick();
  assert.equal(H.phase, 'end');
  const s = S.last('end').result;
  assert.deepEqual([s.reason, s.winner, s.teamScore], ['last', { team: 1, id: null, draw: false }, { 1: 1, 2: 0 }]);
  assert.deepEqual(s.board.map((x) => [x.id, x.out]), [['host', false], ['g3', false], ['g2', true], ['g1', true]]);
});

test('one life: whoever joins or comes back to a running round is out until the next one; a returning player keeps their record', () => {
  const T = round({ guests: 3 });
  const me = T.put('host', -3, 0), a = T.put('g1', 3, 0), b = T.put('g2', 0, 20), c = T.put('g3', 20, 15);
  T.clear();
  const late = T.join('g9', 'Late');
  assert.deepEqual([late.alive, late.hp, late.lives, late.out], [false, 0, 0, true]);
  assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['g9:welcome', 'g9:phase', 'g9:snap']);
  const row = T.last('snap', 'g9').players.find((p) => p.id === 'g9');
  assert.deepEqual([row.alive, row.hp, row.lives], [false, 0, 0], 'the snap it gets says so');
  T.tick();
  assert.deepEqual(T.ev('toast'), [{ k: 'toast', text: 'Late joined. In from the next round.', to: null, id: 'g9' }]);
  assert.equal(T.ev('spawn').length, 0);
  T.run(RULES.respawn + 1);
  assert.deepEqual([late.alive, late.out, H.phase], [false, true, 'play']);
  Host.onMessage('g9', { t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: [{ id: 'host', zone: 'body', dist: 3 }] });
  assert.equal(me.hp, RULES.hp, 'and cannot fire');
  // g2 has a tag, leaves and comes back on a new connection: out, but the tag stays on the board
  T.tag('g2', 'g3'); T.tick();
  assert.equal(b.k, 1);
  Host.onMessage('g2', { t: 'bye' });
  const went = H.now;
  T.guests = ['g1', 'g9'];
  T.run(1);
  assert.equal(H.phase, 'play');
  T.clear();
  Host.onMessage('g2b', { t: 'hello', pid: 'pid-g2-x', name: 'G2', ver: VERSION });
  T.guests.push('g2b');
  const back = T.p('g2b');
  assert.deepEqual([back === b, back.alive, back.out, back.lives, back.hp, back.k, back.outAt], [true, false, true, 0, 0, 1, went], 'the same record, out since it went');
  T.tick();
  assert.deepEqual(T.ev('toast'), [{ k: 'toast', who: 'G2', text: 'G2 is back. In from the next round.', to: null }]);
  assert.equal(T.ev('spawn').length + T.ev('kill').length, 0, 'no tag, no way back in');
  assert.equal(H.phase, 'play', 'two are still at it');
  // g1 was tagged out, reloads the page and says hello again: still out, and told nothing new
  T.tag('host', 'g1'); T.tick();
  assert.equal(H.phase, 'end', 'the host is the last one standing');
  const r = T.last('end').result;
  assert.deepEqual([r.reason, r.winner.id], ['last', 'host']);
  assert.deepEqual(r.board.map((x) => [x.id, x.out, x.k]), [['host', false, 1], ['g1', true, 0], ['g2b', true, 1], ['g3', true, 0], ['g9', true, 0]],
    'the last one out first; who never was in comes last');
  Host.rematch(); T.begin();
  assert.deepEqual([...H.players.values()].map((p) => [p.id, p.alive, p.lives, p.out]),
    [['host', true, 1, false], ['g1', true, 1, false], ['g3', true, 1, false], ['g9', true, 1, false], ['g2b', true, 1, false]], 'the next round has everyone');
});

test('one life: joining during the countdown is in time; coming back after being tagged out changes nothing', () => {
  const T = boot({ set: { mode: 'ffa', mins: 3, lives: 1 } });
  T.join('g1', 'Bo');
  assert.equal(Host.start(), true);
  T.run(1);
  const late = T.join('g2', 'Cy');
  assert.deepEqual([H.phase, late.alive, late.lives, late.out], ['countdown', true, 1, false], 'the round has not begun');
  T.run(RULES.countdown);
  for (const p of H.players.values()) p.guardUntil = 0;
  T.put('host', -3, 0); T.put('g1', 3, 0); T.put('g2', 0, 20);
  T.tag('host', 'g1'); T.tick();
  const at = T.p('g1').outAt;
  assert.equal(H.phase, 'play', 'three were in: two still are');
  Host.onPeer('g1', 'close'); T.guests = ['g2']; T.run(1);
  T.clear();
  Host.onMessage('g1b', { t: 'hello', pid: 'pid-g1-x', name: 'Bo', ver: VERSION }); T.guests.push('g1b');
  T.tick();
  assert.deepEqual(T.ev('toast'), [{ k: 'toast', who: 'Bo', text: 'Bo is back.', to: null }]);
  assert.deepEqual([T.p('g1b').out, T.p('g1b').outAt, T.p('g1b').d, H.phase], [true, at, 1, 'play']);
});

test('one life: the only opponent leaves in the countdown - the round is over at "Go", not three minutes later', () => {
  for (const mode of ['team', 'ffa']) {
    const T = boot({ set: { mode, mins: 3, lives: 1 } });
    T.join('g1', 'Bo');
    assert.equal(Host.start(), true);
    T.run(2);
    Host.onMessage('g1', { t: 'bye' }); T.guests = [];
    T.run(RULES.countdown - 2 + 0.2);
    assert.equal(H.phase, 'end', mode + ': nobody is left to play against');
    const r = T.last('end').result;
    assert.deepEqual([r.reason, r.secs, r.board.map((x) => [x.name, x.out])], ['last', 0, [['Ann', false], ['Bo', true]]]);
    // back a few seconds later: the round is over, and they are told how it ended
    T.clear();
    Host.onMessage('g1b', { t: 'hello', pid: 'pid-g1-x', name: 'Bo', ver: VERSION });
    assert.deepEqual(T.sent.map((s) => s.to + ':' + s.m.t), ['g1b:welcome', 'g1b:lobby', 'g1b:end']);
    assert.ok(T.last('end', 'g1b').result.board.some((x) => x.id === 'g1b'), 'their row carries the new connection id');
  }
});

test('one life: when the clock runs out the most tags win, then the most health, else it is a draw', () => {
  const end = (prep) => {
    const T = round({ guests: 2, mins: 0.25 });
    T.put('host', -3, 0); T.put('g1', 3, 0); T.put('g2', 0, 20);
    T.run(14.5); prep(T); T.run(0.7);
    assert.equal(H.phase, 'end');
    return T.last('end').result;
  };
  const hp = (T, o) => { for (const id of Object.keys(o)) { T.p(id).hp = o[id]; T.p(id).hurtAt = H.now; } };
  let r = end((T) => { T.p('g1').k = 1; hp(T, { host: 100, g1: 3, g2: 90 }); });
  assert.deepEqual([r.reason, r.winner, r.secs], ['time', { team: 0, id: 'g1', draw: false }, 15], 'tags come before health');
  assert.deepEqual(r.board.map((x) => x.id), ['g1', 'host', 'g2'], 'still in: tags, then health');
  r = end((T) => hp(T, { host: 70, g1: 80.2, g2: 80.9 }));
  assert.deepEqual(r.winner, { team: 0, id: null, draw: true, ids: ['g1', 'g2'] }, '81 against 81 on the plates: a draw for those two');
  r = end((T) => hp(T, { host: 70, g1: 80, g2: 82 }));
  assert.deepEqual([r.winner, r.board.map((x) => x.id)], [{ team: 0, id: 'g2', draw: false }, ['g2', 'g1', 'host']]);
  r = end(() => {});
  assert.deepEqual(r.winner, { team: 0, id: null, draw: true, ids: ['host', 'g1', 'g2'] }, 'nobody touched anybody');
  r = end((T) => { T.put('g2', 3, 1); T.tag('host', 'g2'); hp(T, { host: 5, g1: 100 }); });
  assert.deepEqual([r.winner.id, r.board.map((x) => [x.id, x.out])], ['host', [['host', false], ['g1', false], ['g2', true]]], 'one tag beats full health');
  // teams: more players still in, then more team tags
  const team = (prep) => {
    const T = round({ mode: 'team', guests: 3, teams: [2, 2, 1], mins: 0.25 });
    T.put('host', -3, 0); T.put('g1', 3, 0); T.put('g2', 3, 20); T.put('g3', -3, 20);
    T.run(14); prep(T); T.run(1.2);
    return T.last('end').result;
  };
  r = team((T) => T.tag('g1', 'host'));
  assert.deepEqual([r.reason, r.winner, r.teamScore], ['time', { team: 2, id: null, draw: false }, { 1: 0, 2: 1 }], 'two against one');
  r = team((T) => { T.tag('g1', 'host'); T.put('g3', 3, 1); T.tag('g3', 'g1'); T.put('g2', 3, 2); H.score[1] = 2; });
  assert.deepEqual(r.winner, { team: 1, id: null, draw: false }, 'one each: the team tags decide');
  r = team((T) => { T.tag('g1', 'host'); T.put('g3', 3, 1); T.tag('g3', 'g1'); });
  assert.deepEqual([r.winner, r.teamScore], [{ team: 0, id: null, draw: true }, { 1: 1, 2: 1 }]);
  r = team(() => {});
  assert.deepEqual(r.winner, { team: 0, id: null, draw: true });
});

test('one life in practice: the round is over when the player is out; alone on the range it runs to the clock', () => {
  const T = boot({ role: 'solo', set: { mode: 'ffa', lives: 1, botCount: 3, botLevel: 1, mins: 3 } });
  assert.equal(Host.start(), true);
  T.run(RULES.countdown + 0.2);
  const me = T.put('host', 0, 0), bots = [...H.players.values()].filter((p) => p.bot), d = bots[0];
  assert.deepEqual(bots.map((p) => p.lives), [1, 1, 1]);
  for (const p of H.players.values()) p.guardUntil = 0;
  T.put(d.id, 2, 0); T.put(bots[1].id, 20, 15); T.put(bots[2].id, -20, 15);
  me.hp = 1; bots[1].hp = 40;
  Object.assign(d, { tok: {}, tokAt: {}, swapUntil: 0, reloadUntil: 0 }); d.ammo[d.w] = 3;
  assert.equal(T.api.fire(d, { w: d.w, yaw: 270, pitch: 0, hit: { id: 'host', zone: 'body' } }), true);
  T.tick();
  assert.equal(H.phase, 'end', 'three drones are still in, but nobody is there to watch them');
  const r = T.last('end').result;
  assert.deepEqual([r.reason, r.winner, r.board.map((x) => x.out)], ['last', { team: 0, id: d.id, draw: false }, [false, false, false, true]]);
  assert.equal(r.board[0].id, d.id, 'the drone with the tag tops the board');
  const A = boot({ role: 'solo', set: { mode: 'ffa', lives: 1, botCount: 0, mins: 0.25 } });
  assert.equal(Host.start(), true);
  A.run(RULES.countdown + 10);
  assert.equal(H.phase, 'play', 'nobody to be the last of');
  A.run(6);
  const a = A.last('end').result;
  assert.deepEqual([a.reason, a.winner.id, a.secs], ['time', 'host', 15]);
});

// =====================================================================================================================
// Boss waves and upgrades (SPEC 13.3, 13.4)
// =====================================================================================================================
/** Last Stand with the test switch on, jumped to wave n: the wave has just started, nothing has come in yet. */
function bossWave({ humans = 1, n = BOSS_EVERY, set = {}, mins = 10, seed = '1' } = {}) {
  const T = horde({ humans, role: humans > 1 ? 'host' : 'solo', mins, test: true, set, seed });
  assert.equal(Host.skipToWave(n), true);
  T.run(3.1);
  assert.equal(H.ents.wave.n, n);
  /** Everything that comes in is tagged until the wave is cleared; stops in the tick the upgrades appear. */
  T.fight = () => { for (let i = 0; i < 600 && H.ents.wave.next === 0; i++) { if (i % 10 === 0) T.sweep(); T.tick(); } };
  return T;
}
/** A boss wave fought and cleared: the three upgrades have just appeared. skip: an upgrade left out of the offer. */
function picking(o = {}) {
  const T = bossWave(o);
  if (o.skip) H.ents.wave.perks[o.skip] = PERKS[o.skip].max;
  T.fight();
  if (o.skip) H.ents.wave.perks[o.skip] = 0;
  assert.equal(T.targets().length, 3);
  T.target = (id) => T.targets().find((t) => t.perk === id);
  /** The pick is armed and by takes the upgrade: one shot at its target. */
  T.take = (id, by = 'host') => { for (const t of T.targets()) t.guardUntil = 0; again(T, by); T.fire(by, T.target(id).id); T.tick(); };
  return T;
}
const snapOf = mine;
const r2 = (v) => Math.round(v * 100) / 100;

test('skipToWave is a test hook: it does nothing unless ctx.G.test is set', () => {
  const T = horde({ humans: 1, role: 'solo' });
  for (const n of [5, 1, 0, -3, NaN, '5', undefined]) assert.equal(Host.skipToWave(n), false, 'no test switch: ' + n);
  T.run(3.2);
  assert.deepEqual(T.ev('wave'), [{ k: 'wave', n: 1, count: 4, boss: null }], 'the first wave is the first wave');
  Host.close();
  assert.equal(Host.skipToWave(5), false, 'no session');
  const S = horde({ humans: 1, role: 'solo', test: true });
  for (const n of [0, -3, NaN, 'x', undefined, null]) assert.equal(Host.skipToWave(n), false, 'not a wave: ' + n);
  assert.equal(Host.skipToWave(7.9), true);
  S.run(3.2);
  assert.deepEqual(S.ev('wave'), [{ k: 'wave', n: 7, count: 10, boss: null }], 'the next wave that starts is wave 7');
  S.clear();
  for (let i = 0; i < 300 && !S.ev('wave').length; i++) { if (i % 10 === 0) S.sweep(); S.tick(); }
  assert.deepEqual(S.ev('wave').map((e) => e.n), [8], 'and it counts on from there');
  Host.skipToWave(5); Host.close();
  const N = horde({ humans: 1, role: 'solo', test: true });        // a wish left over from an earlier session is forgotten
  N.run(3.2);
  assert.equal(N.ev('wave')[0].n, 1);
});

test('boss wave: every fifth wave is the next boss of the list with its escorts; its health grows with the squad and, past the list, with every round', () => {
  const hpOf = (def, humans, round) => Math.round(def.hp * (1 + 0.25 * round) * (1 + 0.35 * (humans - 1)));
  const cases = [[5, 1, 0, 0], [5, 2, 0, 0], [5, 3, 0, 0], [10, 1, 1, 0], [15, 2, 2, 0], [20, 1, 3, 0], [25, 1, 4, 0], [30, 1, 4, 1], [35, 2, 4, 2]];
  for (const [n, humans, i, round] of cases) {
    const T = bossWave({ humans, n }), def = BOSSES[i], hp = hpOf(def, humans, round);
    assert.deepEqual(T.ev('wave'), [{ k: 'wave', n, count: 1 + def.escorts + humans - 1, boss: def.id }], 'wave ' + n + ' for ' + humans);
    assert.deepEqual([T.says('boss'), T.says('wave')], [[{ k: 'say', line: 'boss', to: null }], []], 'announced as a boss');
    T.tick();
    const b = T.boss();
    assert.deepEqual([b.wave, b.bot, b.boss, b.hpMax, b.hp, b.name, b.lives], [true, 3, def.id, hp, hp, def.name.toUpperCase(), 0], 'the boss comes in first');
    assert.deepEqual(b.slots, ['pulse', 'volt'], 'no new weapons');
    const s = snapOf(T, b.id);
    assert.deepEqual([s.boss, s.hpMax, s.hp, s.bot, s.name], [def.id, hp, hp, 3, def.name.toUpperCase()]);
    assert.equal(T.wave().boss, b.id, 'ents.wave.boss is its player id');
    assert.ok(T.bots.made.includes(b.id), 'the drone AI drives it');
    T.run(0.6 * (def.escorts + humans) + 0.2);
    const esc = T.drones().filter((d) => !d.boss);
    assert.equal(esc.length, Math.min(def.escorts + humans - 1, U.clamp(11 - humans, 4, 8) - 1), 'the escorts follow, one every 0.6 s');
    assert.ok(esc.every((d) => d.bot >= 2 && d.wave && d.hpMax === WAVE_HP && d.hp === WAVE_HP), 'Veterans or better: ' + esc.map((d) => d.bot));
    assert.ok(esc.every((d) => { const q = snapOf(T, d.id); return !('boss' in q) && q.hpMax === WAVE_HP && !('perk' in q); }), 'plain drones only say how much health is full');
    assert.ok(T.last('snap').players.filter((p) => !p.bot).every((p) => !('boss' in p) && !('hpMax' in p) && !('perk' in p)));
  }
  assert.deepEqual([hpOf(BOSSES[0], 1, 0), hpOf(BOSSES[0], 2, 0), hpOf(BOSSES[4], 1, 1), hpOf(BOSSES[4], 1, 2)], [1500, 2025, 5625, 6750], 'the numbers of SPEC 13.3 and 14.2');
});

test('boss wave: under two thirds and under one third of its health the boss calls two more escorts - once each', () => {
  const T = bossWave();
  T.run(2.5);
  const b = T.boss(), me = T.p('host'), dmg = WEAPONS.pulse.dmg, third = b.hpMax / 3;
  T.put(b.id, 3, 0); b.guardUntil = 0;
  for (const d of T.drones()) if (!d.boss) T.put(d.id, -25, 15);
  const shoot = () => { again(T, 'host'); T.fire('host', b.id); T.tick(); return T.wave().left; };
  assert.equal(T.wave().left, 3);
  b.hp = 2 * third + dmg;
  assert.equal(shoot(), 3, 'exactly two thirds: not yet');
  assert.equal(shoot(), 5, 'under two thirds: two more');
  assert.equal(shoot(), 5, 'once');
  b.hp = b.hpMax; shoot(); b.hp = 2 * third - 1;
  assert.equal(shoot(), 5, 'back up and down again: still once');
  T.run(2);
  const called = T.drones().filter((d) => !d.boss);
  assert.equal(called.length, 4, 'they walk in');
  assert.ok(called.every((d) => d.bot >= 2), 'Veterans or better');
  b.hp = third + dmg;
  assert.equal(shoot(), 5);
  assert.equal(shoot(), 7, 'under one third: two more');
  for (let i = 0; i < 5; i++) assert.equal(shoot(), 7, 'and no more after that');
  assert.equal(b.hp, third - 6 * dmg, 'a boss does not heal either');
  // straight from full to under a third: both calls at once
  const S = bossWave();
  S.tick();
  const c = S.boss();
  S.put(c.id, 3, 0); c.guardUntil = 0; c.hp = c.hpMax / 3 + 1;
  again(S, 'host'); S.fire('host', c.id); S.run(0.2);
  assert.equal(S.wave().left, 3 + 4);
  assert.equal(me.k, 0);
});

test('boss wave: a bigger body takes hits a drone would not; the head is its weak point; bringing it down says boss_down and counts in the result', () => {
  const T = bossWave({ mins: 0.5 });
  T.run(2.5);
  const b = T.boss(), e = T.drones().find((d) => !d.boss), me = T.p('host'), size = bossOf(b.boss).size, w = WEAPONS.pulse;
  for (const d of T.drones()) d.guardUntil = 0;
  T.put(b.id, 10, 0); T.put(e.id, 10, 0);
  const off = 10 + w.spreadHip * 2 + Math.atan2(3, 10) / U.DEG + 3;      // 3 degrees further off than a drone's body allows
  assert.ok(off < 10 + w.spreadHip * 2 + Math.atan2(3 * size, 10) / U.DEG);
  T.clear();
  T.fire('host', e.id, { yaw: 90 + off }); again(T, 'host'); T.fire('host', b.id, { yaw: 90 + off });
  T.tick();
  assert.deepEqual(T.ev('dmg').map((x) => x.to), [b.id], 'the same aim: past the escort, into the boss');
  assert.deepEqual(T.ev('shot')[1].hits, [{ id: b.id, zone: 'body', p: [10, r2(1.1 * size), 0] }], 'the hit point is on its bigger chest');
  T.clear(); again(T, 'host');
  T.fire('host', b.id, { zone: 'head' });
  T.tick();
  assert.equal(T.ev('dmg')[0].amt, Math.round(w.dmg * w.headMul * U.falloffMul(10, w.falloff, w.range)), 'head multiplier');
  assert.deepEqual(T.ev('shot')[0].hits, [{ id: b.id, zone: 'head', p: [10, r2(HEAD_Y * size), 0] }]);
  T.put(b.id, 3, 0); T.clear();
  T.tag('host', b.id);
  T.tick();
  assert.deepEqual(T.says('boss_down'), [{ k: 'say', line: 'boss_down', to: null }]);
  assert.deepEqual(T.ev('kill').map((x) => [x.by, x.to]), [['host', b.id]], 'a tag like any other');
  assert.deepEqual([me.k, me.score, T.wave().boss, T.wave().left], [1, 100, null, 2]);
  assert.equal(T.says('wave_clear').length + T.ev('perk').length, 0, 'the escorts are still here');
  T.run(30);
  const r = T.last('end').result;
  assert.deepEqual([r.reason, r.bosses, r.waves, r.board.map((x) => x.id)], ['time', 1, 0, ['host']], 'one boss brought down; neither it nor anything else of the wave is on the board');
});

test('upgrades: a cleared boss wave puts three different upgrades in front of the first living human, 24 degrees apart, 6 m away', () => {
  const T = bossWave({ humans: 2 });
  T.put('host', 5, 5, 90); T.put('g1', -20, 0);
  T.fight();
  const ts = T.targets(), w = H.ents.wave, offer = T.ev('perk');
  assert.deepEqual(offer, [{ k: 'perk', op: 'offer', ids: ts.map((t) => t.id) }]);
  assert.deepEqual([T.says('perk'), T.says('wave_clear')], [[{ k: 'say', line: 'perk', to: null }], []], 'the announcer says "choose an upgrade", not "wave cleared"');
  assert.equal(new Set(ts.map((t) => t.perk)).size, 3);
  for (const t of ts) {
    assert.ok(PERK_IDS.includes(t.perk));
    assert.deepEqual([t.wave, t.bot, t.hp, t.hpMax, t.name, t.alive, t.ai], [true, 1, 1, 1, PERKS[t.perk].name.toUpperCase(), true, null], 'a wave drone record without a mind');
    const s = snapOf(T, t.id);
    assert.deepEqual([s.perk, s.hp, s.hpMax, s.bot, s.alive, s.name], [t.perk, 1, 1, 1, true, t.name]);
    assert.equal(T.bots.made.includes(t.id), false, 'never created in Bots');
  }
  ts.forEach((t, i) => {
    const b = (90 + (i - 1) * 24) * U.DEG;
    assert.ok(near(t.x, 5 + Math.sin(b) * 6, 1e-9) && near(t.z, 5 - Math.cos(b) * 6, 1e-9), 'target ' + i + ' at ' + t.x + ', ' + t.z);
    assert.ok(near(U.angDiff(t.yaw, U.bearing(t.x, t.z, 5, 5)), 0, 1e-6), 'facing the player');
  });
  assert.deepEqual([ts[1].x, ts[1].z].map(r2), [11, 5], 'the middle one straight ahead');
  assert.deepEqual([w.left, w.pick, w.next, w.boss, T.wave().pick, T.wave().left], [0, PICK_S, PICK_S + 3, null, PICK_S, 0], 'not drones of the wave; the clock for the choice starts');
  assert.deepEqual([T.p('host').obj, T.p('host').score, T.p('g1').score], [1, 100 * T.p('host').k + 100, 100], 'the wave counts as cleared');
  // they never move, never shoot, and the AI never hears of them
  const made = T.bots.made.length, at = ts.map((t) => [t.x, t.z, t.yaw]);
  T.clear(); T.run(5);
  assert.deepEqual(T.targets().map((t) => [t.x, t.z, t.yaw]), at);
  assert.deepEqual([T.bots.made.length, T.ev('shot').length, T.targets().map((t) => t.shots)], [made, 0, [0, 0, 0]]);
  assert.equal(T.wave().pick, r2(PICK_S - 5));
  // the real world: around the player, one step further than drones may come
  for (const [space, r] of [['room', SPACES.room.near + 1], ['yard', SPACES.yard.near + 1], ['field', SPACES.field.near + 1]]) {
    const A = bossWave({ set: { world: 'ar', space } });
    A.p('host').yaw = 180;
    A.fight();
    assert.deepEqual(A.targets().map((t) => [r2(t.x), r2(t.z)]), [-24, 0, 24].map((d) => [r2(Math.sin((180 + d) * U.DEG) * r), r2(-Math.cos((180 + d) * U.DEG) * r)]), space + ': ' + r + ' m');
  }
});

test('upgrades: never one that is at its limit; with nothing left to offer the wave is simply cleared', () => {
  const seenIds = new Set();
  for (const seed of ['1', '2', '3', '4', '5', '6']) {
    const T = bossWave({ seed });
    H.ents.wave.perks.plating = PERKS.plating.max;
    T.fight();
    const ids = T.targets().map((t) => t.perk);
    assert.deepEqual([...ids].sort(), ['medic', 'overclock', 'siphon'], 'seed ' + seed + ': the three that are left');
    seenIds.add(ids.join());
  }
  const all = new Set();
  for (const seed of ['1', '2', '3', '4', '5', '6', '7', '8']) { const T = bossWave({ seed }); T.fight(); for (const t of T.targets()) all.add(t.perk); assert.equal(T.targets().length, 3); }
  assert.deepEqual([...all].sort(), PERK_IDS.slice().sort(), 'with nothing at its limit every upgrade gets its turn');
  assert.ok(seenIds.size > 1, 'the order is drawn from the match seed: ' + [...seenIds].join(' | '));
  const one = bossWave();
  Object.assign(H.ents.wave.perks, { overclock: 3, plating: 3, siphon: 3 });
  one.put('host', 0, 0, 0);
  one.fight();
  assert.deepEqual(one.targets().map((t) => [t.perk, r2(t.x), r2(t.z)]), [['medic', 0, -6]], 'one left: straight ahead');
  const none = bossWave();
  Object.assign(H.ents.wave.perks, { medic: PERKS.medic.max, overclock: 3, plating: 3, siphon: 3 });
  none.clear(); none.fight();
  assert.deepEqual([none.targets().length, none.ev('perk').length, none.says('perk').length, none.says('wave_clear').length, H.ents.wave.pick, H.ents.wave.next], [0, 0, 0, 1, 0, 8]);
});

test('upgrades: the first hit of a living human takes one for the squad - no tag, no score; all three leave and the next wave starts 3 s later', () => {
  const T = picking({ humans: 2, skip: 'medic' });
  const me = T.p('host'), mate = T.p('g1'), t = T.target('siphon'), ids = T.targets().map((x) => x.id);
  const before = [me.k, me.score, me.streak, me.energy, me.dmg, me.heads, mate.score];
  T.clear();
  T.fire('host', t.id); T.tick();
  assert.deepEqual([T.ev('perk').length, T.targets().length, T.ev('shot')[0].hits.length], [0, 3, 0], 'for a second after they appear a shot does not choose');
  T.run(1); T.clear(); again(T, 'host');
  me.alive = false;
  T.fire('host', t.id); T.tick();
  assert.equal(T.ev('perk').length, 0, 'whoever is down cannot choose');
  me.alive = true; again(T, 'host');
  const shots = me.shots, hits = me.hits;
  T.fire('host', t.id, { zone: 'head' }); T.tick();
  assert.deepEqual(T.ev('perk'), [{ k: 'perk', op: 'take', id: 'siphon', by: 'host', at: [r2(t.x), 1.1, r2(t.z)] }]);
  assert.deepEqual(T.ev('shot')[0].hits, [{ id: t.id, zone: 'body', p: [r2(t.x), 1.1, r2(t.z)] }], 'the beam ends on it');
  assert.deepEqual(T.ev().filter((e) => ['kill', 'dmg', 'energy', 'death'].includes(e.k)), [], 'it is no tag');
  assert.deepEqual([me.k, me.score, me.streak, me.energy, me.dmg, me.heads, mate.score], before, 'nothing scored, nothing earned');
  assert.deepEqual([me.shots, me.hits], [shots + 1, hits + 1], 'the shot did land');
  assert.deepEqual([T.targets().length, T.last('snap').players.some((p) => p.perk), ids.some((id) => H.players.has(id))], [0, false, false], 'all three left in the same tick');
  assert.deepEqual(T.wave(), { n: 5, left: 0, next: 2.9, boss: null, perks: { medic: 0, overclock: 0, plating: 0, siphon: 1 }, pick: 0, chance: 0 }, 'three seconds to the next wave, one tick gone');
  assert.equal(ids.some((id) => T.bots.removed.includes(id) || T.bots.made.includes(id)), false, 'the drone AI never heard of them');
  T.clear(); T.run(2.8);
  assert.equal(T.ev('wave').length, 0);
  T.run(0.3);
  assert.deepEqual(T.ev('wave'), [{ k: 'wave', n: 6, count: 2 + 6 + 2, boss: null }], 'three seconds after the choice');
  assert.equal(T.ev('perk').length, 0, 'no "gone" after a choice');
  // a guest may choose as well, and one burst takes one upgrade only
  const S = picking({ humans: 2 });
  const [a, b] = S.targets();
  for (const x of S.targets()) x.guardUntil = 0;
  S.put('g1', a.x + 0.5, a.z + 3); S.clear();
  Host.onMessage('g1', { t: 'fire', w: 'scatter', yaw: U.bearing(S.p('g1').x, S.p('g1').z, a.x, a.z), pitch: 0, hits: [{ id: b.id, zone: 'body' }, { id: a.id, zone: 'body' }, { id: a.id, zone: 'body' }] });
  S.tick();
  assert.deepEqual(S.ev('perk').map((e) => [e.op, e.id, e.by]), [['take', b.perk, 'g1']], 'the first target the shot names');
  assert.equal(Object.values(H.ents.wave.perks).reduce((s, v) => s + v, 0), 1);
});

test('upgrades: nobody chooses - after PICK_S seconds they are gone and the next wave starts 3 s later', () => {
  const T = picking();
  const ids = T.targets().map((t) => t.id);
  T.clear();
  T.run(PICK_S - 0.2);
  assert.deepEqual([T.targets().length, T.ev('perk').length, T.wave().pick], [3, 0, 0.2]);
  T.run(0.3);
  assert.deepEqual(T.ev('perk'), [{ k: 'perk', op: 'gone' }]);
  assert.deepEqual([T.targets().length, ids.some((id) => H.players.has(id)), T.wave().pick, T.ev('wave').length], [0, false, 0, 0]);
  assert.deepEqual(H.ents.wave.perks, { medic: 0, overclock: 0, plating: 0, siphon: 0 });
  T.run(2.6);
  assert.equal(T.ev('wave').length, 0);
  T.run(0.4);
  assert.deepEqual(T.ev('wave'), [{ k: 'wave', n: 6, count: 9, boss: null }]);
  assert.equal(T.ev('perk').length, 1);
  assert.equal(ids.some((id) => T.bots.removed.includes(id)), false);
});

// ---------- second chance (SPEC 13.16) ----------
/** A solo Last Stand run in its first wave, the player on the last life. T.down() = a drone takes it. */
function lastLife(o = {}) {
  const T = horde({ humans: o.humans || 1, role: (o.humans || 1) > 1 ? 'host' : 'solo', mins: o.mins || 10 });
  T.run(3.2);
  assert.equal(H.ents.wave.n, 1);
  const me = T.p('host');
  me.lives = 1;
  T.down = (id = 'host') => { T.clear(); T.zap(id); };
  T.chance = () => T.ev('chance');
  return T;
}
const answer = (id, o) => Host.onMessage(id, { t: 'chance', ...o });

test('second chance: a solo run does not end with the last life - an offer stands for CHANCE.secs, the clock and the wave wait', () => {
  const T = lastLife(), me = T.p('host');
  const left = () => Math.round((H.endsAt - H.now) * 100) / 100, before = left();
  T.down();
  assert.deepEqual([me.out, me.alive, H.phase], [true, false, 'play'], 'out, but the run goes on');
  T.tick();
  assert.deepEqual(T.chance(), [{ k: 'chance', op: 'offer', secs: CHANCE.secs }]);
  const drones = T.wave().left;
  T.run(CHANCE.secs - 1);
  assert.equal(H.phase, 'play'); assert.equal(T.chance().length, 1, 'offered once, not every tick');
  assert.ok(Math.abs(left() - before) < 0.2, `the match clock waits (${before} -> ${left()})`);
  assert.equal(T.wave().left, drones, 'no drone arrives or leaves while the offer stands');
  T.clear();
  T.run(1.2);
  assert.equal(H.phase, 'end', 'nobody answered: the run ends');
  assert.deepEqual(T.chance(), [{ k: 'chance', op: 'gone' }]);
  assert.deepEqual([T.last('end').result.reason, T.last('end').result.waves], ['wiped', 0]);
});

test('second chance: taken - back in at once with full health, one life and CHANCE.guard seconds of protection; once a run', () => {
  const T = lastLife(), me = T.p('host');
  T.down(); T.tick(); T.run(2);
  T.clear();
  answer('host', { take: true });
  assert.deepEqual([me.out, me.alive, me.hp, me.lives], [false, true, RULES.hp, 1]);
  assert.ok(Math.abs(me.guardUntil - (H.now + CHANCE.guard)) < 1e-6, 'protected for CHANCE.guard seconds');
  T.tick();
  assert.deepEqual(T.chance(), [{ k: 'chance', op: 'take' }]);
  assert.deepEqual(T.ev('spawn').map((e) => e.id).filter((id) => id === 'host'), ['host'], 'everyone is told where the player stands again');
  assert.equal(H.phase, 'play');
  T.run(CHANCE.secs + 2);
  assert.equal(H.phase, 'play', 'the offer is over; the run goes on');
  me.guardUntil = 0; me.lives = 1;
  T.down(); T.tick();
  assert.deepEqual([H.phase, T.chance().length], ['end', 0], 'the second time the run ends at once');
  assert.equal(T.last('end').result.reason, 'wiped');
});

test('second chance: the blaster comes back rested - a Longshot or Scatter fired just before the last life went fires with the first pull after "Carry on"', () => {
  for (const id of ['longshot', 'scatter']) {
    const T = lastLife(), me = T.p('host');
    me.slots = [id, 'pulse'];
    T.run(2);                                                       // a rested blaster
    const pull = () => Host.onMessage('host', { t: 'fire', w: id, yaw: 0, pitch: 0, hits: [] });
    const shots = () => T.ev('shot').filter((e) => e.by === 'host').length;
    pull(); T.tick();
    assert.equal(shots(), 1, id + ': the last shot of the life');
    const at = H.now;
    T.down(); T.tick();                                             // the next tick takes the last life: the offer stands
    assert.deepEqual([me.out, T.chance().map((e) => e.op)], [true, ['offer']]);
    T.run(4);                                                       // four real seconds on the card; the host waits (no host time)
    answer('host', { take: true });
    T.tick(); T.clear();
    assert.ok(H.now - at < WEAPONS[id].gap / 2, id + ': far less host time than its gap has passed since that shot: ' + (H.now - at));
    pull(); T.tick();
    assert.equal(shots(), 1, id + ': the first pull after "Carry on" is a shot (the phone has fired it: its blaster was reset with the respawn)');
    pull(); T.tick();
    assert.equal(shots(), 1, id + ': and from there the gap holds as ever - no second shot a tick later');
  }
});

test('second chance: turned down - the run ends in that tick; answers nobody asked for do nothing', () => {
  let T = lastLife(), me = T.p('host');
  answer('host', { take: true });                                   // no offer yet
  T.tick();
  assert.deepEqual([me.alive, me.lives, T.chance().length], [true, 1, 0]);
  T.down(); T.tick(); T.clear();
  answer('host', { take: 'yes' });                                  // only true takes it
  T.tick();
  assert.deepEqual([H.phase, T.chance(), T.last('end').result.reason], ['end', [{ k: 'chance', op: 'gone' }], 'wiped']);
  T = lastLife(); me = T.p('host');
  T.down(); T.tick(); T.run(CHANCE.secs + 0.5);
  assert.equal(H.phase, 'end');
  answer('host', { take: true });                                   // too late
  T.tick();
  assert.deepEqual([H.phase, me.out], ['end', true]);
});

test('second chance: "hold" keeps the offer open while an ad plays (once), then the answer decides', () => {
  const T = lastLife(), me = T.p('host');
  T.down(); T.tick(); T.run(CHANCE.secs - 2);
  answer('host', { hold: true });
  T.run(CHANCE.secs + 20);
  assert.equal(H.phase, 'play', 'still waiting for the ad');
  answer('host', { hold: true });                                   // a second hold adds nothing
  T.run(CHANCE.hold - CHANCE.secs - 25);
  assert.equal(H.phase, 'play');
  T.clear();
  answer('host', { take: true });
  T.tick();
  assert.deepEqual([me.alive, T.chance()], [true, [{ k: 'chance', op: 'take' }]]);
  const T2 = lastLife();
  T2.down(); T2.tick();
  answer('host', { hold: true });
  T2.run(CHANCE.hold + 1);
  assert.equal(H.phase, 'end', 'an ad that never comes back does not hold the run for ever');
});

test('second chance: only for a run played alone - with a friend in the squad the wipe ends it as before', () => {
  const T = lastLife({ humans: 2 }), me = T.p('host'), pal = T.p('g1');
  pal.lives = 1;
  T.down('host');
  assert.equal(H.phase, 'play');
  T.down('g1');
  assert.deepEqual([H.phase, T.chance().length], ['end', 0]);
  assert.equal(T.last('end').result.reason, 'wiped');
  assert.equal(me.out, true);
});

test('second chance: while the offer stands the run waits as a paused one does - no host time passes, so nothing flies, fires, lands or scores for the player who is out', () => {
  const T = lastLife(), me = T.p('host'), w = H.ents.wave;
  T.run(2);                                                         // the whole first wave is on the field
  assert.equal(T.drones().length, 4);
  T.drones().forEach((d, i) => { T.put(d.id, i - 1, 6); d.hp = GADGETS.turret.dmg; });   // one turret hit tags any of them
  me.energy = 10; use('host', 'rocket', { yaw: 90, pitch: 80 });    // into the sky: 35 ticks of flight
  T.run(0.4);
  me.energy = 10; use('host', 'nade', { x: -20, z: 0 });            // far from everything: goes off 29 ticks from now
  T.run(0.4);
  me.energy = 10; use('host', 'turret', { x: 0, z: 3 });            // arms for a second (15 ticks), the drones 3 m in front of it
  H.ents.drops.push({ id: 'dx', kind: 'energy', x: 10, z: 10, state: 'falling', landAt: H.now + 3, until: 0 });   // a supply drop on its way down
  T.down();                                                         // one tick later the last life goes: the offer is made in that tick
  assert.deepEqual([me.out, H.phase, T.chance().map((e) => e.op), T.ev('boom').length, T.ev('turret').length], [true, 'play', ['offer'], 0, 0]);
  const at = { now: H.now, left: T.last('snap').left, thinks: T.bots.ticks.length, energy: me.energy, next: w.next, yaw: H.ents.turrets[0].yaw, drones: T.drones().map((d) => [d.id, d.x, d.z, d.hp]) };
  const still = (what) => assert.deepEqual([H.now, T.bots.ticks.length, me.k, me.score, me.energy, w.next, H.fx.length, H.ents.turrets[0].yaw, H.ents.drops[0].state, T.drones().map((d) => [d.id, d.x, d.z, d.hp])],
    [at.now, at.thinks, 0, 0, at.energy, at.next, 2, at.yaw, 'falling', at.drones], what);
  T.clear();
  T.run(6);                                                         // long enough for the rocket, the grenade, the turret and the drop
  still('six seconds on the card: not one tick of the match was played');
  assert.deepEqual(T.ev().map((e) => e.k), [], 'no boom, no turret shot, no tag, no energy, no drop: nothing happened at all');
  const snaps = T.msgs('snap');
  assert.equal(snaps.length, 90, 'the snapshot still goes out every tick ...');
  assert.deepEqual([snaps[0].ents.wave.chance, snaps[89].ents.wave.chance, snaps.every((s) => s.left === at.left)], [7.9, 2, true], '... carrying the seconds of the offer as they run down, and a match clock that stands');
  T.ctx.G.paused = true;                                            // the pause sheet over the card: the offer waits too
  T.run(20);
  T.ctx.G.paused = false;
  assert.equal(T.msgs('snap').length, 90, 'paused: the host is silent');
  assert.ok(near(w.chance, CHANCE.secs - 6, 1e-6), 'and the offer has lost no second: ' + w.chance);
  // "Carry on": everything goes on from where it stood
  T.clear();
  answer('host', { take: true });
  T.tick(13);
  assert.ok(near(H.now, at.now + 13 * STEP, 1e-9), 'time runs again');
  assert.deepEqual([T.chance(), T.ev('turret').length, T.ev('boom').length], [[{ k: 'chance', op: 'take' }], 0, 0], 'the turret still had 14 of its 15 ticks of arming to go');
  T.tick(8);
  assert.equal(T.ev('boom').length, 0, 'rocket and grenade still had 22 ticks to go');
  T.tick();
  assert.deepEqual(T.ev('boom').map((e) => e.kind).sort(), ['nade', 'rocket'], 'and go off on the tick they would have');
  T.run(3);
  assert.ok(T.ev('turret').some((e) => e.op === 'fire') && me.k >= 1 && me.score >= 100 && me.energy > at.energy, 'back in the run the turret tags for its owner again: ' + me.k);
  assert.ok(T.ev('drop').some((e) => e.op === 'land'), 'and the drop comes down');
});

test('second chance during the upgrade pick: the pick and the gap to the next wave wait with the run, and run on after "Carry on"', () => {
  const T = picking(), me = T.p('host'), w = H.ents.wave;
  me.lives = 1; me.hp = 3; me.energy = 10; me.hurtAt = H.now;
  use('host', 'nade', { x: me.x + 0.3, z: me.z });                  // my own grenade takes the last life while the targets stand
  T.run(GADGETS.nade.flight + GADGETS.nade.fuse + 0.2);
  assert.deepEqual([me.out, H.phase, w.chance > 0, T.targets().length], [true, 'play', true, 3]);
  const at = [w.pick, w.next, w.n, T.targets().map((t) => [t.id, t.x, t.z])];
  T.run(5);
  assert.deepEqual([w.pick, w.next, w.n, T.targets().map((t) => [t.id, t.x, t.z])], at, 'five seconds on the card: the choice has lost none of its time');
  answer('host', { take: true });
  T.tick(15);
  assert.ok(near(w.pick, at[0] - 1, 1e-6) && near(w.next, at[1] - 1, 1e-6), 'back in: the pick runs on from where it stood');
  T.take(T.targets()[0].perk);
  assert.deepEqual([T.targets().length, w.pick], [0, 0], 'and can still be made');
});

test('second chance: no gear scores while the offer stands - turned down, run out or ended from the pause sheet, the board is the one of the tick the last life went', () => {
  const play = (how) => {
    const T = lastLife(), me = T.p('host');
    T.run(2);
    T.drones().forEach((d, i) => { T.put(d.id, i - 1, 6); d.hp = GADGETS.turret.dmg; });
    me.energy = 10; use('host', 'nade', { x: 1, z: 6 });            // a grenade on its way to the drones
    T.run(1.5);
    me.energy = 10; use('host', 'turret', { x: 0, z: 3 });          // and a turret that will be armed in a second
    T.down();
    assert.deepEqual([me.out, H.phase, me.k], [true, 'play', 0], how);
    if (how === 'turned down at once') answer('host', { take: false });
    else if (how === 'ended from the pause sheet') { T.run(3); assert.equal(Host.endNow(), true); }
    else if (how === 'held for an ad that did not pay') { answer('host', { hold: true }); T.run(60); answer('host', { hold: false }); T.run(CHANCE.secs + 1); }
    else T.run(CHANCE.secs + 1);
    T.tick();
    assert.equal(H.phase, 'end', how);
    const r = T.last('end').result, row = r.board[0];
    assert.equal(T.last('snap').ents.wave.chance, 0, how + ': the last snapshot shows no offer');
    return [row.k, row.score, row.a, row.dmg, me.energy, T.ev('boom').length, T.ev('kill').filter((e) => e.by === 'host').length, r.secs, r.waves];
  };
  const base = play('turned down at once');
  assert.deepEqual(base.slice(0, 7), [0, 0, 0, 0, 10 - GADGETS.turret.cost, 0, 0], 'no tag, no score, no energy from gear left behind');
  for (const how of ['left to run out', 'held for an ad that did not pay', 'ended from the pause sheet']) assert.deepEqual(play(how), base, how);
});

test('second chance: the seconds on the card and in the ad are not time played - result.secs is the same however the offer ends', () => {
  const play = (how) => {
    const T = lastLife(), t0 = H.endsAt - 600, played = () => Math.round((H.now - t0) * TICK_HZ);
    while (played() % TICK_HZ !== TICK_HZ - 2) T.tick();            // the last life goes on the last tick of a second of play,
    T.down();                                                       // so one more tick played would already show in secs
    const whole = Math.floor(played() / TICK_HZ);
    assert.deepEqual([H.phase, played() % TICK_HZ], ['play', TICK_HZ - 1], how);
    if (how === 'turned down at once') answer('host', { take: false });
    else if (how === 'ended from the pause sheet') { T.run(5); Host.endNow(); }
    else if (how === 'held for an ad that did not pay') { answer('host', { hold: true }); T.run(85); answer('host', { hold: false }); T.run(1); answer('host', { take: false }); }
    else if (how === 'held for an ad that never came back') { answer('host', { hold: true }); T.run(CHANCE.hold + 1); }
    else T.run(CHANCE.secs + 1);
    T.tick();
    assert.equal(H.phase, 'end', how);
    return [T.last('end').result.secs, whole];
  };
  for (const how of ['turned down at once', 'left to run out', 'held for an ad that did not pay', 'held for an ad that never came back', 'ended from the pause sheet']) {
    const [secs, whole] = play(how);
    assert.equal(secs, whole, how + ': paid for the ' + whole + ' s that were played');
  }
  // taken: the seconds after "Carry on" count again, the ones on the card never do
  const T = lastLife(), t0 = H.endsAt - 600;
  T.down();
  const before = H.now - t0;
  T.run(5); answer('host', { take: true }); T.run(4);
  assert.ok(near(H.endsAt, t0 + 600, 1e-9), 'the match clock was never moved');
  assert.equal(Host.endNow(), true);
  T.tick();
  assert.equal(T.last('end').result.secs, Math.floor(before + 4 + STEP + 1e-6), 'the time before the card, and the time after it');
});

test('second chance: no offer when the run clock runs out in the tick the last life goes - the run ends "wiped", not as held to the end', () => {
  for (const ticks of [1, 2]) {
    const T = lastLife();
    H.endsAt = H.now + ticks * STEP;                                // the clock runs out on the next tick / the one after it
    T.down();
    if (ticks === 1) {
      assert.deepEqual([H.phase, T.chance(), T.last('end').result.reason], ['end', [], 'wiped'], 'lost on the last tick: lost');
    } else {
      assert.deepEqual([H.phase, T.chance().map((e) => e.op)], ['play', ['offer']], 'a tick earlier there is still a run to carry on');
      T.run(3);
      assert.equal(H.phase, 'play', 'and its clock waits with it');
    }
  }
});

test('second chance: once the run is ending no answer counts - "Carry on" right after "End run" takes nothing', () => {
  for (const end of ['pause sheet', 'card']) {
    const T = lastLife(), me = T.p('host');
    T.down(); T.run(2); T.clear();
    if (end === 'card') answer('host', { take: false }); else assert.equal(Host.endNow(), true);
    answer('host', { take: true });                                 // in the same frame, before the host's next tick
    T.tick();
    assert.deepEqual([H.phase, me.out, me.alive, T.chance().filter((e) => e.op === 'take').length, T.ev('spawn').length], ['end', true, false, 0, 0], end);
    assert.equal(T.last('end').result.reason, end === 'card' ? 'wiped' : 'quit');
  }
});

test('upgrades: all humans out during the pick ends the match - nothing is taken and no target is on the board or left behind', () => {
  const T = picking();
  const me = T.p('host'), ids = T.targets().map((t) => t.id);
  me.lives = 1; me.hp = 3; me.energy = 10; me.hurtAt = H.now;
  T.clear();
  use('host', 'nade', { x: me.x + 0.3, z: me.z });
  T.run(GADGETS.nade.flight + GADGETS.nade.fuse + 0.2);
  assert.deepEqual([me.out, H.phase], [true, 'play'], 'alone: the second chance is offered first (13.16)');
  Host.onMessage('host', { t: 'chance', take: false });
  T.tick();
  assert.deepEqual([me.out, H.phase], [true, 'end']);
  const r = T.last('end').result;
  assert.deepEqual([r.reason, r.waves, r.bosses, r.board.map((x) => x.id)], ['wiped', 5, 1, ['host']]);
  assert.deepEqual(T.ev('perk'), [], 'no choice was made, and none is called off');
  T.run(3);
  assert.equal(Host.rematch(), true);
  assert.deepEqual([[...H.players.keys()], ids.some((id) => T.bots.removed.includes(id))], [['host'], false], 'the next match starts without them');
  T.run(RULES.countdown + 3.2);
  assert.deepEqual([T.last('snap').ents.wave.n, T.last('snap').ents.wave.perks, T.last('snap').players.length > 1], [1, { medic: 0, overclock: 0, plating: 0, siphon: 0 }, true], 'upgrades last one match');
  // one of two goes out during the pick: the other still chooses, and the Medic brings the first one back
  const S = picking({ humans: 2, skip: 'siphon' });
  const mate = S.p('g1');
  mate.lives = 1; mate.hp = 3; mate.energy = 10; mate.hurtAt = H.now;
  use('g1', 'nade', { x: mate.x + 0.3, z: mate.z });
  S.run(GADGETS.nade.flight + GADGETS.nade.fuse + 0.2);
  assert.deepEqual([mate.out, mate.alive, H.phase, S.targets().length], [true, false, 'play', 3]);
  S.clear(); S.take('medic');
  assert.deepEqual([mate.out, mate.alive, mate.lives, mate.hp], [false, true, 1, RULES.hp], 'back in with one life');
  assert.deepEqual(S.ev('spawn').map((e) => e.id), ['g1']);
});

test('upgrade Medic: everyone back to full health and one life more, never above three', () => {
  const T = picking({ humans: 3, skip: 'plating' });
  const a = T.p('host'), b = T.p('g1'), c = T.p('g2');
  Object.assign(a, { hp: 12, lives: 3 }); Object.assign(b, { hp: 55, lives: 1 }); Object.assign(c, { lives: 2, alive: false, hp: 0, respawnAt: H.now + 2 });
  for (const p of [a, b, c]) p.hurtAt = H.now;
  T.take('medic');
  assert.deepEqual([a.hp, a.lives], [RULES.hp, MODES.horde.lives], 'full lives stay full');
  assert.deepEqual([b.hp, b.lives], [RULES.hp, 2]);
  assert.deepEqual([c.alive, c.lives, c.out], [false, 3, false], 'whoever is down gets the life and comes back as usual');
  assert.deepEqual(H.ents.wave.perks, { medic: 1, overclock: 0, plating: 0, siphon: 0 });
  assert.deepEqual(T.last('snap').players.filter((p) => !p.bot).map((p) => p.lives), [3, 2, 3]);
  T.run(2.2);
  assert.deepEqual([c.alive, c.hp], [true, RULES.hp]);
});

test('upgrade Overclock: +15 % blaster damage on drones for every stack, on top of an Overcharge', () => {
  const T = picking({ skip: 'medic' });
  const me = T.p('host'), dmg = WEAPONS.pulse.dmg;
  T.take('overclock');
  T.run(3.8);
  const d = T.drones()[0];
  T.put(d.id, 3, 0); d.guardUntil = 0;
  const hit = (o) => { const hp = d.hp; again(T, 'host'); T.clear(); T.fire('host', d.id, o); T.tick(); return hp - d.hp; };
  assert.ok(near(hit(), dmg * 1.15, 1e-9));
  assert.equal(T.ev('dmg')[0].amt, Math.round(dmg * 1.15));
  H.ents.wave.perks.overclock = 3;
  assert.ok(near(hit(), dmg * 1.45, 1e-9), 'three stacks');
  me.overUntil = H.now + 5;
  assert.ok(near(hit({ zone: 'head' }), dmg * 1.45 * 1.6 * WEAPONS.pulse.headMul, 1e-9), 'and it multiplies with the rest');
  // a drone's blaster is as it was
  const v = T.put('host', 0, 0); T.put(d.id, 2, 0);
  Object.assign(d, { tok: {}, tokAt: {}, swapUntil: 0, reloadUntil: 0 }); d.ammo[d.w] = 3; v.guardUntil = 0; v.shield = 0; v.armor = 0;
  T.clear();
  assert.equal(T.api.fire(d, { w: d.w, yaw: 270, pitch: 0, hit: { id: 'host', zone: 'body' } }), true);
  T.tick();
  const e = T.ev('dmg')[0], w = WEAPONS[d.w];
  assert.ok(e.amt <= Math.round(botDmg(w) * w.pellets) && e.amt >= 1, 'no bonus for drones: ' + e.amt);
});

test('upgrade Plating: at the start of every wave each human has at least 30 armor per stack; it is not refilled in between', () => {
  const T = picking({ humans: 2, skip: 'medic' });
  const me = T.p('host'), mate = T.p('g1');
  T.take('plating');
  assert.deepEqual([me.armor, me.shield], [0, 0], 'nothing until a wave starts');
  T.run(3.2);
  assert.equal(H.ents.wave.n, 6);
  assert.deepEqual([me.armor, me.shield, mate.armor, mate.shield], [30, 30, 30, 30]);
  assert.equal(snapOf(T, 'host').shield, 30);
  // a drone shoots some of it away: it stays away until the next wave
  T.run(1);
  const d = T.drones()[0];
  T.put('host', 0, 0); T.put(d.id, 2, 0); me.guardUntil = 0;
  Object.assign(d, { tok: {}, tokAt: {}, swapUntil: 0, reloadUntil: 0 }); d.ammo[d.w] = 3;
  assert.equal(T.api.fire(d, { w: d.w, yaw: 270, pitch: 0, hit: { id: 'host', zone: 'body' } }), true);
  const left = me.armor;
  assert.ok(left < 30 && me.shield === left && me.hp > RULES.hp - 10, 'armor takes the hit first: ' + left);
  mate.shield = 80; mate.shieldUntil = H.now + 600;                // a longer-lived shield on top of the armor
  H.ents.wave.perks.plating = 2;
  T.fight();
  assert.equal(H.ents.wave.n, 6, 'wave six cleared');
  assert.deepEqual([me.armor, me.shield], [left, left], 'no top-up between waves');
  T.run(8.2);
  assert.equal(H.ents.wave.n, 7);
  assert.deepEqual([me.armor, me.shield], [60, 60], 'two stacks: raised to 60 as wave seven starts');
  assert.deepEqual([mate.armor, mate.shield], [60, 110], 'only the armor part is raised');
  me.armor = 75; me.shield = 75; me.alive = true;
  T.fight(); T.run(8.2);
  assert.equal(H.ents.wave.n, 8);
  assert.deepEqual([me.armor, me.shield], [75, 75], 'more armor than the upgrade gives is left alone');
});

test('upgrade Siphon: the human who tags a drone gains 8 health per stack, never above RULES.hp', () => {
  const T = picking({ humans: 2, skip: 'medic' });
  const me = T.p('host'), mate = T.p('g1');
  T.take('siphon');
  T.run(3.8);
  const tagOne = (by = 'host') => { const d = T.drones()[0]; T.put(d.id, T.p(by).x + 3, T.p(by).z); d.guardUntil = 0; T.tag(by, d.id); };
  me.hp = 50; me.hurtAt = H.now; mate.hp = 50; mate.hurtAt = H.now;
  tagOne();
  assert.deepEqual([me.hp, mate.hp], [58, 50], 'the one who made the tag');
  me.hp = 97;
  T.run(0.7); tagOne();
  assert.equal(me.hp, RULES.hp, 'never above full');
  H.ents.wave.perks.siphon = 3; me.hp = 10; me.hurtAt = H.now;
  T.run(0.7); tagOne();
  assert.equal(me.hp, 34, 'three stacks');
  T.run(0.7); tagOne('g1');
  assert.equal(mate.hp, 74);
  assert.equal(snapOf(T, 'host').hp <= RULES.hp, true);
});

test('upgrade targets are immune to everything but a human shot: turrets, grenades, rockets and flashes leave them alone', () => {
  const T = picking({ skip: 'medic' });
  const me = T.p('host'), [a, b, c] = T.targets();
  for (const t of T.targets()) t.guardUntil = 0;
  me.energy = 10;
  T.clear();
  use('host', 'turret', { x: b.x + 1.5, z: b.z });
  T.run(4);
  assert.equal(T.ev('turret').length, 0, 'a turret 1.5 m away never locks on');
  assert.equal(T.last('snap').ents.turrets.length, 1);
  me.energy = 10; use('host', 'nade', { x: b.x, z: b.z });
  T.run(GADGETS.nade.flight + GADGETS.nade.fuse + 0.3);
  assert.equal(T.ev('boom').filter((e) => e.kind === 'nade').length, 1, 'the grenade went off on it');
  me.energy = 10; use('host', 'rocket', { yaw: U.bearing(me.x, me.z, b.x, b.z), pitch: 0 });
  T.run(2);
  const rocket = T.ev('boom').find((e) => e.kind === 'rocket');
  assert.ok(Math.hypot(rocket.p[0] - me.x, rocket.p[2] - me.z) > 6 + 4.5, 'the rocket flew straight through: ' + rocket.p);
  me.energy = 10; use('host', 'flash', { x: a.x, z: a.z });
  T.run(2);
  assert.deepEqual(T.ev('blind').filter((e) => e.id !== 'host'), [], 'nothing there to blind');
  assert.deepEqual(T.ev().filter((e) => ((e.k === 'dmg' || e.k === 'kill') && e.to !== 'host') || e.k === 'perk'), [], 'only the thrower felt the grenade');
  assert.deepEqual(T.targets().map((t) => [t.hp, t.alive, t.hurtAt]), [[1, true, -99], [1, true, -99], [1, true, -99]], 'untouched');
  assert.equal(T.wave().pick > 0, true);
  T.take(c.perk);
  assert.deepEqual(T.ev('perk').map((e) => e.op), ['take'], 'a blaster shot is what chooses');
});

test('host.js is pure logic: it imports core only and touches no DOM, network, timers or console', () => {
  const src = readFileSync(new URL('../../src/host/host.js', import.meta.url), 'utf8');
  const imports = [...src.matchAll(/^import [^;]* from '([^']+)';$/gm)].map((m) => m[1]);
  assert.deepEqual(imports, ['../core/const.js', '../core/economy.js', '../core/arena.js', './posts.js', '../core/util.js', '../core/told.js', '../core/form.js'], 'rules tables, the economy tables, geometry, where bots are in reach of friends, helpers, what one phone tells the others about whom it sees and how good the bots of a match alone are');
  assert.equal(src.split(/^import /m).length - 1, imports.length, 'no other import');
  const more = ['host/posts.js', 'room/seats.js'].map((f) => readFileSync(new URL('../../src/' + f, import.meta.url), 'utf8')); assert.deepEqual(more.flatMap((s) => [...s.matchAll(/^import [^;]* from '([^']+)';$/gm)].map((m) => m[1])), ['../core/util.js', '../core/arena.js', '../core/const.js', '../room/seats.js', '../core/util.js', '../core/const.js']);
  for (const word of ['window', 'document', 'navigator', 'localStorage', 'setTimeout', 'setInterval', 'requestAnimationFrame', 'fetch(', 'XMLHttpRequest',
    'WebSocket', 'performance', 'THREE', 'console.', 'alert(', 'TODO', 'FIXME', 'import(']) for (const s of [src, ...more]) assert.equal(s.includes(word), false, 'no ' + word);
  assert.equal(src.split('Math.random').length - 1, 1, 'Math.random only seeds an unseeded session');
  assert.equal(src.split('Date.now').length - 1, 1);
  assert.deepEqual(Object.keys(Host).sort(), ['H', '_place', 'active', 'addBot', 'alone', 'close', 'endNow', 'forms', 'init', 'next', 'onMessage', 'onPeer', 'open', 'rematch', 'removeBot', 'setOption', 'skipToWave', 'start', 'update'],
    'the SPEC 6.2 interface (alone, forms: 6.3.1), plus two hooks for the browser playtest: _place stands players where a scene needs them, skipToWave (SPEC 13.3) reaches a boss wave at once');
  for (const id of [...src.matchAll(/say\('([a-z_]+)'/g)].map((m) => m[1])) assert.ok(typeof LINES[id] === 'string', 'announcer line ' + id + ' exists in LINES');
});

test('across this suite the host sent every message type, every event kind and every announcer line of the contract', () => {
  assert.deepEqual([...seen.msg].sort(), Object.keys(MSG).sort());
  assert.deepEqual([...seen.ev].sort(), Object.keys(EV).sort());
  assert.deepEqual([...seen.line].sort(), ['boss', 'boss_down', 'double', 'drop', 'final_min', 'first', 'last_life', 'lead_lost', 'lead_taken', 'legendary', 'one_min', 'payback', 'perk', 'rampage',
    'strike_in', 'strike_out', 'ten_sec', 'triple', 'turret_up', 'unstoppable', 'wave', 'wave_clear', 'zone_lost', 'zone_move', 'zone_ours']);
});

// =====================================================================================================================
// Review round: a host that slept, slow blasters, away players, late joiners, a tied top, the camera in the lobby
// =====================================================================================================================
test('a host whose own page stood still for half a minute is not handed the win when its guests are gone (respawn and one life)', () => {
  // respawn team match: the guest leads 2 : 0, the host's phone sleeps for 40 s, the guest's page gives the host up
  const T = squad({ g1: 2 });
  T.put('host', -3, 0); T.put('g1', 3, 0);
  H.score[2] = 2; T.p('g1').k = 2;
  T.run(5);
  T.clock += 40; Host.update(T.clock);          // the page wakes
  assert.equal(H.phase, 'play', 'the sleep itself is forgiven');
  Host.onPeer('g1', 'close'); T.guests = [];
  T.run(21);
  assert.equal(H.phase, 'end');
  let r = T.last('end').result;
  assert.deepEqual([r.reason, r.winner, r.teamScore], ['left', { team: 0, id: null, draw: true }, { 1: 0, 2: 2 }], 'nobody wins a match the host slept through');
  // the same match without the sleep: whoever stays wins it, as before
  const W = squad({ g1: 2 });
  W.run(5); Host.onPeer('g1', 'close'); W.guests = []; W.run(21);
  assert.deepEqual([W.last('end').result.reason, W.last('end').result.winner], ['left', { team: 1, id: null, draw: false }]);
  // one life: the round would end at once as 'last' for the host; after its own sleep it is a 'left' draw instead
  for (const mode of ['team', 'ffa']) {
    const O = round({ mode, guests: 1 });
    O.run(5);
    O.clock += 45; Host.update(O.clock);
    Host.onPeer('g1', 'close'); O.guests = [];
    O.run(20.2);
    assert.equal(H.phase, 'end');
    r = O.last('end').result;
    assert.deepEqual([r.reason, r.winner], ['left', { team: 0, id: null, draw: true }], mode + ': no "last one standing" for the phone that slept');
  }
  // a short hitch (3 to 28 s) blames nobody: a guest who then leaves has left
  const S = round({ mode: 'team', guests: 1 });
  S.run(5); S.clock += 10; Host.update(S.clock);
  Host.onMessage('g1', { t: 'bye' }); S.guests = []; S.tick();
  assert.deepEqual([S.last('end').result.reason, S.last('end').result.winner.team], ['last', 1]);
});

test('fire rate: a slow blaster keeps its gap on the host - no second Longshot or Scatter shot half a second after the first', () => {
  for (const id of ['longshot', 'scatter']) {
    const T = boot({ set: { mode: 'team', mins: 5 } });
    T.join('g1', 'Bo', { slots: [id, 'pulse'] }); T.begin();
    T.put('host', -3, 0, 90); T.put('g1', 3, 0, 270); T.p('host').hp = 1e6;
    const gap = WEAPONS[id].gap, shots = () => T.ev('shot').length;
    T.fire('g1', 'host', { w: id }); T.tick();
    assert.equal(shots(), 1);
    const early = Math.floor((gap - 0.1) * TICK_HZ);             // ticks from the first pull to one that comes a tenth of a second early
    T.tick(8); T.fire('g1', 'host', { w: id }); T.tick();
    assert.equal(shots(), 1, id + ': 0.6 s after the first pull is too soon');
    T.tick(early - 10); T.fire('g1', 'host', { w: id }); T.tick();
    assert.equal(shots(), 2, id + ': a pull that arrives a tenth of a second early is still taken');
    // the legal cadence, pull after pull, is never refused
    T.clear();
    for (let i = 0; i < 6; i++) { T.run(gap - STEP); T.fire('g1', 'host', { w: id }); T.tick(); }
    assert.equal(shots(), 6, id + ': six pulls at its own gap, six shots');
  }
});

test('one life: a player whose phone has gone quiet cannot win the round on time and is listed as out', () => {
  const T = round({ guests: 3, mins: 0.5 });
  T.put('host', -3, 0); T.put('g1', 3, 0); T.put('g2', 0, 20); T.put('g3', 20, 15);
  T.tag('g1', 'g3'); T.tick();                  // Bo takes a tag, then his phone goes quiet for the rest of the round
  T.guests = ['g2', 'g3'];
  T.run(16);
  assert.equal(T.p('g1').away, true);
  T.fire('host', 'g1'); T.tick();
  assert.equal(T.p('g1').hp, RULES.hp, 'nobody can touch an away player');
  T.run(14);
  assert.equal(H.phase, 'end');
  const r = T.last('end').result;
  assert.deepEqual([r.reason, r.winner], ['time', { team: 0, id: null, draw: true, ids: ['host', 'g2'] }], 'the two who were there to be tagged share it');
  assert.deepEqual(r.board.map((x) => [x.id, x.out]), [['host', false], ['g2', false], ['g1', true], ['g3', true]]);
  // teams: the side whose only player is away has nobody still in
  const S = round({ mode: 'team', guests: 1, mins: 0.5 });
  S.guests = []; S.run(29.5);
  assert.equal(S.p('g1').away, true);
  S.run(1);
  assert.deepEqual([S.last('end').result.reason, S.last('end').result.winner], ['time', { team: 1, id: null, draw: false }]);
});

test('Last Stand: whoever joins a run late is on the board for the waves, bosses and seconds since they came', () => {
  const T = horde({ humans: 1, mins: 10 });
  for (let n = 0; n < 2; n++) { for (let i = 0; i < 900 && H.ents.wave.n <= n; i++) T.tick(); for (let i = 0; i < 900 && H.ents.wave.next === 0; i++) { if (i % 10 === 0) T.sweep(); T.tick(); } }
  const cleared = H.result ? -1 : H.ents.wave.n;
  assert.equal(cleared, 2, 'two waves cleared');
  const late = T.join('g1', 'Lou');
  assert.deepEqual([late.alive, late.w0, late.b0], [true, 2, 0]);
  T.run(1);
  assert.equal(Host.endNow(), true); T.tick();
  const r = T.last('end').result, row = (id) => r.board.find((x) => x.id === id);
  assert.deepEqual([r.waves, row('host').waves, row('g1').waves], [2, 2, 0], 'the squad cleared two; none of them with Lou in it');
  assert.deepEqual([row('host').secs, row('g1').secs], [r.secs, 1]);
  // a wave cleared with the late joiner in the squad counts for them too
  const S = horde({ humans: 1, mins: 10 });
  for (let i = 0; i < 900 && H.ents.wave.n < 1; i++) S.tick();
  for (let i = 0; i < 900 && H.ents.wave.next === 0; i++) { if (i % 10 === 0) S.sweep(); S.tick(); }
  S.join('g1', 'Lou');
  for (let i = 0; i < 900 && H.ents.wave.n < 2; i++) S.tick();
  for (let i = 0; i < 900 && H.ents.wave.next === 0; i++) { if (i % 10 === 0) S.sweep(); S.tick(); }
  Host.endNow(); S.tick();
  const q = S.last('end').result;
  assert.deepEqual([q.waves, q.board.find((x) => x.id === 'g1').waves], [2, 1]);
});

test('free for all at time-up: a tie at the top names the tied players, so the others are not told "draw"', () => {
  const T = boot({ set: { mode: 'ffa', mins: 0.25 } });
  T.join('g1', 'Bo'); T.join('g2', 'Cy'); T.join('g3', 'Di');
  T.begin();
  Object.assign(T.p('g1'), { k: 4, score: 400 }); Object.assign(T.p('g2'), { k: 4, score: 400 }); Object.assign(T.p('g3'), { k: 3, score: 300 });
  T.run(15);
  assert.deepEqual(T.last('end').result.winner, { team: 0, id: null, draw: true, ids: ['g1', 'g2'] });
  // a returning connection keeps its place among them
  Host.onPeer('g2', 'close');
  Host.onMessage('g2b', { t: 'hello', pid: 'pid-g2-x', name: 'Cy', ver: VERSION });
  assert.deepEqual(T.last('end', 'g2b').result.winner.ids, ['g1', 'g2b']);
});

test('lobby: the row says whose camera is off once the phone has told the host', () => {
  const T = boot({ set: { mode: 'team', mins: 3, world: 'ar' } });
  T.join('g1', 'Bo');
  const cam = () => T.last('lobby').players.map((p) => p.cam);
  assert.deepEqual(cam(), [null, null], 'not said yet');
  T.clear();
  Host.onMessage('g1', { t: 'in', lat: 52.1, lon: 4.3, acc: 8, fix: true, cam: false });
  assert.deepEqual(cam(), [null, false]);
  T.clear();
  Host.onMessage('g1', { t: 'in', lat: 52.1, lon: 4.3, acc: 8, fix: true, cam: false });
  assert.equal(T.msgs('lobby').length, 0, 'said once, pushed once');
  Host.onMessage('g1', { t: 'in', lat: 52.1, lon: 4.3, acc: 8, fix: true, cam: true });
  assert.deepEqual(cam(), [null, true]);
  Host.onMessage('g1', { t: 'in', cam: 'yes' });
  assert.equal(T.p('g1').cam, true, 'anything but a flag is ignored');
});

test('a player whose own phone says its picture is dark: the others hear it, while it is so', () => {
  const T = boot({ set: { mode: 'ffa', mins: 3, world: 'ar', hit: 'both' } }); T.join('g1', 'Bo'); fix('host', 52.52, 13.405, 5); fix('g1', 52.52, 13.405, 5); T.begin();
  const row = () => { T.clock += STEP; Host.update(T.clock); return T.last('snap').players.find((p) => p.id === 'g1'); };
  assert.ok(!('dark' in row())); Host.onMessage('g1', { t: 'in', x: 1, z: 1, yaw: 0, pitch: 0, dark: true }); assert.equal(row().dark, true);
  Host.onMessage('g1', { t: 'in', x: 1, z: 1, yaw: 0, pitch: 0, dark: 'yes' }); assert.ok(!('dark' in row()), 'anything but true is no'); Host.onMessage('g1', { t: 'in', x: 1, z: 1, yaw: 0, pitch: 0 }); assert.ok(!('dark' in row()));
});

test('a phone says whom its camera has and where: the others hear it with the time of the match it was true, for as long as a lost snapshot needs; and that somebody stands still', () => {
  const T = boot({ set: { mode: 'ffa', mins: 3, world: 'ar', hit: 'both' } }); T.join('g1', 'Bo'); T.join('g2', 'Cy'); for (const id of ['host', 'g1', 'g2']) fix(id, 52.52, 13.405, 5); T.begin();
  const row = (id = 'g1') => { T.clock += STEP; Host.update(T.clock); return T.last('snap').players.find((p) => p.id === id); }, say = (see, id = 'g1', o = {}) => Host.onMessage(id, { t: 'in', x: 1, z: 1, yaw: 0, pitch: 0, see, ...o });
  assert.ok(!('see' in row()) && !('still' in row())); say(['host', 213, 42, 3, 120, 417, -132]); const r = row(); assert.deepEqual([...r.see.slice(0, 4), ...r.see.slice(5)], ['host', 213, 42, 3, 417, -132]); assert.ok(Math.abs(r.at - 120 - r.see[4]) <= 1, r.at + ' ' + r.see[4]);
  const at = r.see[4]; say(undefined); assert.equal(row().see[4], at, 'the next pose says nothing of it: it is still that look, taken then'); for (let i = 0; i < 8; i++) row(); assert.ok(!('see' in row()), 'and then it is gone');
  say([17, 1, 30, 2, 0, 5]); assert.equal(row().see[0], 17, 'somebody'); for (let i = 0; i < 8; i++) row();
  say(['g2', 5, 30, 3, 0, 5], 'host'); assert.equal(row('host').see[0], 'g2', 'the phone of the host is one like the others');
  say(undefined, 'g1', { still: true }); assert.equal(row().still, true); for (let i = 0; i < 20; i++) row(); assert.ok(!('still' in row())); say(undefined, 'g1', { still: 1 }); assert.ok(!('still' in row()));
});

test('whom a phone sees is the word of a stranger: nonsense, a name that is nobody, a bot or himself, and too many of them, go no further', () => {
  const T = boot({ set: { mode: 'ffa', mins: 3, world: 'ar', hit: 'both', botCount: 1 } }); T.join('g1', 'Bo'); for (const id of ['host', 'g1']) fix(id, 52.52, 13.405, 5); T.begin(); const bot = [...H.players.values()].find((p) => p.bot);
  const row = () => { T.clock += STEP; Host.update(T.clock); return T.last('snap').players.find((p) => p.id === 'g1'); }, ok = ['host', 213, 42, 3, 120, 417, -132], say = (see) => { for (let i = 0; i < 9; i++) row(); Host.onMessage('g1', { t: 'in', x: 1, z: 1, yaw: 0, pitch: 0, see }); return row().see; };
  assert.ok(say(ok)); const swap = (i, v) => ok.map((w, k) => (k === i ? v : w));
  for (const bad of [null, 1, 'host', {}, [], ok.slice(0, 5), ['host'], swap(0, 'nobody'), swap(0, 'g1'), swap(0, bot && bot.id), swap(0, null), swap(0, 100), swap(0, -1), swap(0, 1.5), swap(0, '__proto__'), swap(0, 'x'.repeat(9000)), swap(1, 360), swap(1, -1), swap(1, 1e99), swap(1, 2.5), swap(1, 'x'), swap(1, NaN), swap(2, 0), swap(2, 99999), swap(2, null), swap(3, 9), swap(4, -5), swap(4, 60000), swap(5, 1e6), swap(5, [1])])
    assert.equal(say(bad), undefined, JSON.stringify(bad) || String(bad));
  assert.equal(say(swap(6, 999)).length, 6, 'a compass that cannot be is left out'); const more = [...ok, 'x'.repeat(5000), { a: 1 }]; assert.equal(say(more).length, 7, 'and so is whatever else he puts in');
  let n = 0, last = null; for (let i = 0; i < 9; i++) row(); for (let i = 0; i < 60; i++) { Host.onMessage('g1', { t: 'in', x: 1, z: 1, yaw: 0, pitch: 0, see: swap(1, i) }); const s = row().see; if (s && s[1] !== last) { n++; last = s[1]; } } assert.ok(n <= 60 * STEP / 0.15 + 1 && n >= 15, n + ' looks in 4 s');
});

test('drones carry blasters from the whole table: easy ones from the simple half, distance decides, never the blade', () => {
  const seen = { 1: new Map(), 2: new Map(), 3: new Map() };
  const count = (o, first) => { const n = new Map(); for (let k = 0; k < 40; k++) { boot({ role: 'solo', seed: String(k + 1), set: { mode: 'ffa', botCount: 7, ...o } }); Host.start(); for (const p of H.players.values()) if (p.bot) for (const id of first ? p.slots.slice(0, 1) : p.slots) n.set(id, (n.get(id) || 0) + 1); } return n; };
  for (const lv of [1, 2, 3]) seen[lv] = count({ botLevel: lv });
  for (const lv of [1, 2, 3]) for (const id of seen[lv].keys()) assert.ok(GUN_IDS.includes(id), id + ' has a magazine');
  assert.deepEqual([...seen[3].keys()].sort(), [...GUN_IDS].sort(), 'an Elite may bring anything');
  for (const id of ['longshot', 'skylark', 'cadence', 'monsoon', 'forge']) assert.ok(!seen[1].has(id), 'a Rookie does not bring a ' + id);
  boot({ role: 'solo', set: { mode: 'ffa', botCount: 7, botLevel: 3 } }); Host.start();
  for (const p of H.players.values()) if (p.bot) assert.notEqual(WEAPONS[p.slots[0]].fam, WEAPONS[p.slots[1]].fam, 'two different kinds');
  const share = (n, fam) => [...n].reduce((s, [id, k]) => s + (fam.includes(WEAPONS[id].fam) ? k : 0), 0) / [...n.values()].reduce((a, b) => a + b, 0);
  const room = count({ botLevel: 3, world: 'ar', space: 'room' }, true), field = count({ botLevel: 3, world: 'ar', space: 'field' }, true);
  assert.ok(share(room, ['smg', 'shotgun']) > 1.5 * share(field, ['smg', 'shotgun']), 'a room is for quick blasters');
  assert.ok(share(field, ['sniper']) > 2 * share(room, ['sniper']), 'a field is for far ones');
});

test('trying a blaster: the range has no tag limit, and only the one who opens it can say so', () => {
  const T = boot({ role: 'solo', set: { mode: 'ffa', mins: 3, botCount: 1, botLevel: 1, free: true } });
  assert.equal(H.set.free, true); Host.start(); T.run(RULES.countdown + 0.2); assert.equal(H.phase, 'play');
  T.p('host').k = MODES.ffa.limit + 5; T.p('b1').guardUntil = 0; T.tag('host', 'b1'); T.tick();
  assert.equal(H.phase, 'play', 'it goes on');
  const N = boot({ set: { mode: 'ffa' } });
  assert.equal('free' in H.set, false, 'not carried over'); assert.equal(Host.setOption('free', true), false); assert.equal('free' in H.set, false);
});
