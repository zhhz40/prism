// Client against the real Net loopback, Host and Bots, wired the way main.js and Flow wire them (no DOM, fake clock).
// node --test test/unit/client.integration.test.mjs
// The drones play for real, so the assertions are invariants of the protocol and of G, not exact scores.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as C from '../../src/core/const.js';
import * as Arena from '../../src/core/arena.js';
import * as U from '../../src/core/util.js';
import { bus } from '../../src/core/bus.js';
import { G, resetSelf, resetMatch, setPhase } from '../../src/core/state.js';
import { DEFAULT_CFG, newProfile, Store } from '../../src/core/store.js';
import * as Econ from '../../src/core/economy.js';
import { createNet } from '../../src/net/net.js';
import { Host } from '../../src/host/host.js';
import { Bots } from '../../src/host/bots.js';
import { Client, matchOutcome, matchXp, rayBody } from '../../src/client/client.js';

const { EYE, RULES, WEAPONS, GADGETS, XP, LINES, MODES, BOOSTS, gunAt } = C;
const near = (a, b, eps, msg = '') => assert.ok(Math.abs(a - b) <= eps, `${msg} expected ${b} +/- ${eps}, got ${a}`);

// ------------------------------------------------------------------------------------------------ the rig
const Net = createNet();
const left = [], inbox = [], outbox = [], log = [];
const Flow = { leave: (why) => left.push(why) };
const ctx = { G, bus, C, Arena, U, Flow, mods: { Net, Host, Bots, Client, Flow, Input: { rumble() {} } }, query: new URLSearchParams('local=1&seed=' + (process.env.PT_SEED || 11)) };
Net.init(ctx); Host.init(ctx);
Net.onHost = (id, msg) => { if (id === Net.id) outbox.push(msg); Host.onMessage(id, msg); };
Net.onClient = (msg) => { inbox.push(msg); Client.onMessage(msg); };
Net.onPeer = (id, what) => Host.onPeer(id, what);
Net.hello = () => Client.hello();
Net.onStatus = (status) => { G.net.status = status; };

/** Every Client bus event with the exact field list of SPEC section 5. */
const SHAPES = {
  shot: 'by,w,o,d,len,pellet,mine,hit', hitconfirm: 'to,zone,dmg,kill,head', maybe: 'id,x,y,z,part,k', mark: 'w,d,p,n,soft', near: 'by,w,x,z,d,miss,far', soaked: 'id', damage: 'to,by,amt,src,zone,hp,absorbed,me,mine,fromYaw',
  kill: 'by,to,src,head,streak,assists,first,mine,me,byName,toName', streak: 'n,label,line', spawn: 'id,x,z,yaw,me',
  reload: 'by,w,dur,mine', swap: 'by,w,from,draw,mine', swing: 'by,heavy,hit,wind,mine', tryout: 'id,on', dry: '', gadget: 'by,g,from,to,dur,d,speed,maxT,mine', boom: 'kind,p,r', blind: 'id,dur,me',
  turret: 'op,id,to,hit', drop: 'op,id,kind,x,z,eta,by,me', zone: 'op,team,x,z,mine', wave: 'n,count,boss', perk: 'op,ids,id,by,at,mine', say: 'line,text', energy: 'amt,why',
  result: 'result', toast: 'text,kind', phase: 'from,to',
};
const misshapen = [];
for (const name of Object.keys(SHAPES)) bus.on(name, (e) => {
  log.push({ name, t: G.now, e });
  if (Object.keys(e).join(',') !== SHAPES[name] && misshapen.length < 5) misshapen.push(name + ' {' + Object.keys(e).join(',') + '}');
});
const got = (name) => log.filter((x) => x.name === name).map((x) => x.e);
const sent = (t) => outbox.filter((m) => m.t === t);

let T = 100;
/** One frame in main.js order; the flush stands in for the microtask that delivers loopback messages after it. */
function frame(dt = 1 / 60) {
  T += dt; G.now = T; G.dt = dt;
  Net.update(T);
  Client.update(dt, T);
  if (Host.active) Host.update(T);
  Net.flush();
  const inp = G.input; inp.lookX = 0; inp.lookY = 0; inp.aimX = 0; inp.reload = false; inp.swap = false; inp.gadget = null;
}
/** Run for a while; `each` runs before every frame and stops the run by returning false. */
function run(sec, each = null) {
  const n = Math.round(sec * 60);
  for (let i = 0; i < n; i++) { if (each && each() === false) return false; frame(); }
  return true;
}
const hands = () => { const inp = G.input; inp.mx = 0; inp.mz = 0; inp.fire = false; inp.ads = false; };

function resetSession(o = {}) {
  if (Host.active) Host.close();
  Net.close();
  if (G.phase !== 'home') setPhase('home');
  resetMatch();
  G.cfg = { ...DEFAULT_CFG, aimAssist: false, ...o.cfg };
  G.profile = { ...newProfile(), name: 'Ada', ...o.profile }; G.profile.cfg = G.cfg;
  resetSelf(G.profile.slots);
  G.role = null; G.meId = null; G.world = 'sim'; G.origin = null; G.paused = false; G.lobby = { players: [], canStart: false, why: '' };
  G.input = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, reload: false, swap: false, gadget: null, board: false, pause: false, touch: false, locked: false };
  G.pose = { ok: false, yaw: 0, pitch: 0, roll: 0, heading: null, fix: null, acc: 999, camera: false, seen: null, anchor: true, err: '', ...o.pose };
  Store.set('profile', null);
  Client.init(ctx);
  log.length = 0; inbox.length = 0; outbox.length = 0; left.length = 0; misshapen.length = 0; behind.clear();
}
/** Flow.practice */
async function practice(set, o) {
  resetSession(o);
  await Net.solo(); G.role = 'solo';
  Host.open({ mode: 'ffa', mins: 5, world: 'sim', botCount: 3, botLevel: 2, hit: 'both', ...set });
  Net.send(Client.hello()); Net.flush();
  Host.start(); Net.flush();
}
/** Flow.host */
async function hostLobby(set, o) {
  resetSession(o);
  const code = await Net.host();
  G.role = 'host'; G.net.code = code;
  Host.open({ mode: 'team', mins: 5, world: 'sim', botCount: 0, botLevel: 2, hit: 'both', ...set });
  Net.send(Client.hello()); Net.flush();
  return code;
}
test.after(() => { if (Host.active) Host.close(); Net.close(); });

const rec = (id = G.meId) => Host.H.players.get(id);
const foes = () => [...G.players.values()].filter((v) => v.foe && v.alive && !v.isMe);
/** Turn towards a point at a human rate; returns the aim error left (degrees). */
function turnTo(x, z, y = 1.1, rate = 420) {
  const s = G.self, d = U.dist2(s.x, s.z, x, z), dt = 1 / 60;
  const dy = U.angDiff(U.bearing(s.x, s.z, x, z), s.yaw), dp = Math.atan2(y - EYE, Math.max(0.5, d)) / U.DEG - s.pitch;
  G.input.lookX = U.clamp(dy, -rate * dt, rate * dt); G.input.lookY = U.clamp(dp, -rate * dt, rate * dt);
  return Math.abs(dy) + Math.abs(dp);
}
/** Push the stick along the walkable route to a point. */
function walkTo(x, z) {
  const s = G.self, p = Arena.findPath(G.world, s.x, s.z, x, z)[0] || { x, z }, rel = U.angDiff(U.bearing(s.x, s.z, p.x, p.z), s.yaw) * U.DEG;
  G.input.mz = Math.cos(rel); G.input.mx = Math.sin(rel);
}
/** A plain player: go to the nearest opponent, face them, hold the trigger while on target, strafe a little. */
function autoplay() {
  const s = G.self;
  hands();
  if (!s.alive || G.phase !== 'play') return;
  let best = null, bd = Infinity;
  for (const v of foes()) { const d = U.dist2(s.x, s.z, v.rx, v.rz); if (d < bd) { bd = d; best = v; } }
  if (!best) return;
  if (!Arena.canSee('sim', s.x, s.z, best.rx, best.rz) || bd > WEAPONS[s.weapon].range * 0.8) { walkTo(best.rx, best.rz); turnTo(best.rx, best.rz, 1.1, 240); return; }
  const off = turnTo(best.rx, best.rz);
  G.input.mx = Math.sin(T * 1.3) > 0 ? 0.6 : -0.6;
  G.input.fire = off < 2.5;
}
const finite = (o, keys) => keys.every((k) => Number.isFinite(o[k]));
/** XP for playing (and winning) a match of this length: a round shorter than 90 s pays its share (SPEC 13.2). */
const basePay = (r, outcome) => (XP.played + (outcome === 'win' ? XP.win : 0)) * (Number.isFinite(r.secs) ? Math.min(1, r.secs / 90) : 1);

/** The host acts on a message when it arrives but tells everyone at its next tick: allow that long to catch up. */
const behind = new Map();
function soon(key, ok, what) {
  if (ok) { behind.delete(key); return; }
  if (!behind.has(key)) behind.set(key, T);
  assert.ok(T - behind.get(key) < 0.25, what);
}
/** What must hold after every frame of a sim match: my state is the host's state, and nothing is NaN. */
function inStep(where) {
  const s = G.self, r = rec(), v = G.players.get(G.meId);
  assert.ok(finite(s, ['x', 'z', 'yaw', 'pitch', 'vx', 'vz', 'speed', 'hp', 'shield', 'overcharge', 'spread', 'kickPitch', 'kickYaw', 'ads', 'energy', 'nextFire', 'reloadUntil', 'respawnAt']), where + ': G.self has a non-number');
  assert.ok(s.pitch >= -80 && s.pitch <= 80 && s.yaw >= 0 && s.yaw < 360, where + ': view angles in range');
  for (const id of s.slots) assert.ok(s.ammo[id] >= 0 && s.ammo[id] <= gunAt(id, s.marks[id]).mag, where + ': ammo within the magazine');
  soon('alive', s.alive === r.alive, where + ': alive agrees with the host');
  soon('hp', s.hp === (r.alive ? Math.ceil(r.hp) : 0), where + `: hp agrees with the host (${s.hp} / ${r.hp})`);
  soon('lives', s.lives === r.lives, where + ': lives agree with the host');
  if (s.alive && T - v.spawnedAt > 0.5) assert.ok(U.dist2(s.x, s.z, r.x, r.z) < 2, where + ': the host has me where I am');
  assert.ok(v && v.isMe && v.rx === s.x && v.rz === s.z && v.ryaw === s.yaw && v.hp === s.hp && v.alive === s.alive, where + ': my player view mirrors G.self');
  for (const o of G.players.values()) {
    assert.ok(finite(o, ['x', 'z', 'rx', 'rz', 'ryaw', 'rpitch', 'speed', 'hp']), where + ': view of ' + o.id + ' has a non-number');
    const h = rec(o.id);
    if (h && !o.isMe) soon(o.id, o.alive === h.alive && o.hp === (h.alive ? Math.ceil(h.hp) : 0), where + ': ' + o.id + ' alive and hp agree with the host');
    if (h && !o.isMe && o.alive && T - o.spawnedAt > 0.5) assert.ok(U.dist2(o.rx, o.rz, h.x, h.z) < 2.5, where + ': ' + o.id + ' is drawn near where the host has them');
  }
}

// ------------------------------------------------------------------------------------------------ practice
test('practice: hello, welcome and straight into the countdown; the host follows my pose', async () => {
  await practice({ mode: 'ffa', mins: 1, botCount: 3 });
  assert.equal(G.meId, Net.id); assert.equal(G.phase, 'countdown'); assert.deepEqual(got('phase'), [{ from: 'home', to: 'countdown' }], 'practice never shows a lobby');
  assert.equal(G.players.size, 4); assert.equal(foes().length, 3, 'every drone is an opponent in free for all');
  assert.equal(G.world, 'sim'); assert.equal(G.clock.countdown, RULES.countdown); assert.equal(G.clock.left, 60);
  const hello = sent('hello')[0];
  assert.deepEqual(Object.keys(hello), ['t', 'pid', 'name', 'ver', 'slots', 'mk', 'skin', 'beam', 'use', 'level']); assert.equal(rec().name, 'Ada'); assert.deepEqual(rec().slots, G.self.slots);
  assert.deepEqual([rec().mk, rec().skin, rec().beam, rec().use], [[1, 1], 'stock', 'stock', []], 'a new player: the host has the stock loadout');
  const s = G.self, x0 = s.x, z0 = s.z;
  near(s.x, rec().x, 0.006); near(s.z, rec().z, 0.006); near(s.yaw, rec().yaw, 0.06, 'placed on the spawn the host chose');
  assert.equal(Arena.blocked('sim', s.x, s.z), false);
  // the countdown: frozen feet, free look, the numbers called once each, GO on the dot
  G.input.mz = 1; G.input.fire = true; G.input.lookX = 0.5;
  run(RULES.countdown - 0.1, () => { G.input.lookX = 0.5; });
  assert.equal(G.phase, 'countdown'); assert.equal(s.x, x0); assert.equal(s.z, z0); assert.equal(sent('fire').length, 0); assert.ok(Math.abs(U.angDiff(s.yaw, rec().yaw)) < 2, 'the host sees me look around');
  run(0.3); hands();
  assert.equal(G.phase, 'play'); assert.deepEqual(got('say').map((e) => e.line), ['three', 'two', 'one', 'go']);
  near(got('say').pop() && log.find((x) => x.name === 'say' && x.e.line === 'go').t - 100, RULES.countdown, 0.1, 'GO');
  near(G.clock.left, 60, 0.3);
  // walking: the host record keeps up, tick by tick
  const before = sent('in').length;
  run(2, () => { const f = foes()[0]; walkTo(f.rx, f.rz); inStep('walking'); });
  hands();
  assert.ok(U.dist2(s.x, s.z, x0, z0) > 4, 'I moved'); near(sent('in').length - before, 2 * C.TICK_HZ, 2, 'pose reports at the tick rate');
  assert.deepEqual(Object.keys(sent('in').pop()), ['t', 'x', 'z', 'yaw', 'pitch', 'w', 'ads', 'fix', 'acc', 'seen']);
  assert.deepEqual(misshapen, []); assert.deepEqual(left, []);
});

test('practice (free for all): a played match stays in step with the host and pays XP exactly once', async () => {
  await practice({ mode: 'ffa', mins: 0.75, botCount: 3, botLevel: 1 });
  let frames = 0;
  const done = !run(60, () => { autoplay(); if (G.phase === 'end') return false; if (frames++ % 3 === 0 && G.phase === 'play') inStep('t+' + (T - 100).toFixed(2)); });
  assert.ok(done, 'the match ended on the clock'); assert.equal(G.phase, 'end'); assert.deepEqual(misshapen, [], 'every bus event has exactly the SPEC fields');
  const r = G.result, row = r.board.find((b) => b.id === G.meId), kills = got('kill'), mine = kills.filter((k) => k.mine && !k.me);
  assert.equal(r.mode, 'ffa'); assert.equal(r.reason, 'time'); assert.ok(row, 'I am on the board');
  assert.ok(G.self.stats.shots > 20 && got('shot').filter((e) => e.mine).length === G.self.stats.shots, 'one local tracer per pulse shot');
  assert.ok(row.shots <= G.self.stats.shots && row.shots >= G.self.stats.shots - 3, `the host took my trigger pulls (${row.shots} of ${G.self.stats.shots})`);
  assert.ok(row.hits > 0 && row.hits <= G.self.stats.hits, `and confirmed hits (${row.hits} of ${G.self.stats.hits} claimed)`);
  assert.equal(row.k, mine.length, 'my tags on the board are the kill events I was credited with'); assert.equal(row.d, kills.filter((k) => k.me).length);
  const dealt = got('damage').filter((d) => d.mine && !d.me);
  assert.ok(dealt.length >= row.hits && got('hitconfirm').length >= dealt.length, 'every hit the host confirmed lit a hit marker');
  assert.ok(got('shot').some((e) => !e.mine && e.hit === null) && got('shot').some((e) => !e.mine), 'the drones shoot too');
  for (const e of got('say')) assert.equal(e.text, LINES[e.line]);
  // the pay-out
  const outcome = matchOutcome(r, G.meId, 0), gained = Math.round(basePay(r, outcome) + XP.tag * row.k + XP.assist * row.a + XP.head * row.heads);
  assert.equal(matchXp(r, row, outcome), gained); const level = C.levelForXp(gained), opens = [...new Set(Econ.ITEMS.filter((it) => it.lvl > 1 && it.lvl <= level).sort((x, y) => x.lvl - y.lvl).map((it) => (it.kind === 'mark' ? C.MARKS[it.mk].name + ' upgrades' : it.name)))];
  assert.deepEqual(r.xp, { gained, before: 0, after: gained, levelBefore: 1, levelAfter: level, unlocked: opens });
  // cash: the match pay and a reward for every level gained, on the profile and saved
  const pay = r.pay, cash = Econ.matchCash({ result: r, row, outcome, humans: 1 }, G.profile).total, rewards = pay.levels.reduce((sum, l) => sum + l.cash, 0);
  assert.deepEqual(pay.levels.map((l) => l.level), Array.from({ length: level - 1 }, (_, i) => i + 2));
  assert.ok(cash >= Econ.CASH.played && pay.cash.gained >= cash + rewards, 'the match cash and the level rewards (and any task finished) were paid');
  assert.deepEqual([pay.cash.before, pay.cash.after, G.profile.cash, Store.get('profile').cash], [Econ.START_CASH, Econ.START_CASH + pay.cash.gained, pay.cash.after, pay.cash.after]);
  assert.ok(!pay.cash.parts.some((x) => x.bonus), 'alone with drones: no friends bonus');
  assert.equal(G.profile.xp, gained); assert.equal(Store.get('profile').xp, gained, 'saved');
  assert.deepEqual({ matches: G.profile.stats.matches, tags: G.profile.stats.tags, downs: G.profile.stats.downs, shots: G.profile.stats.shots }, { matches: 1, tags: row.k, downs: row.d, shots: row.shots });
  assert.equal(got('result').length, 1); assert.equal(got('say').pop().line, outcome);
  // the host keeps in touch behind the results; nothing more happens and nothing is paid twice
  const ins = sent('in').length;
  run(3); Client.onMessage(JSON.parse(JSON.stringify(inbox.find((m) => m.t === 'end'))));
  assert.equal(G.phase, 'end'); assert.equal(G.profile.xp, gained); assert.equal(G.profile.cash, pay.cash.after); assert.equal(got('result').length, 1);
  near(sent('in').length - ins, 6, 1, 'a 2 Hz heartbeat on the results screen');
});

test('practice (hold the zone): my team, the zone and its lines', async () => {
  await practice({ mode: 'zone', mins: 0.75, botCount: 3, botLevel: 1 });
  const zoneAt = () => (G.ents.zone ? G.ents.zone : { x: 0, z: 0 });
  run(60, () => {
    hands();
    if (G.phase === 'end') return false;
    if (G.phase !== 'play' || !G.self.alive) return;
    const z = zoneAt(), s = G.self, f = foes().find((v) => Arena.canSee('sim', s.x, s.z, v.rx, v.rz));
    if (U.dist2(s.x, s.z, z.x, z.z) > 1.5) walkTo(z.x, z.z);
    if (f) G.input.fire = turnTo(f.rx, f.rz) < 2.5; else turnTo(z.x, z.z, 1.1, 240);
    inStep('zone');
  });
  assert.equal(G.phase, 'end'); assert.deepEqual(misshapen, []);
  const me = G.result.board.find((b) => b.id === G.meId), team = me.team;
  assert.equal(team, 1, 'practice puts the human on Ember');
  const zones = got('zone');
  assert.ok(zones.length >= 1 && zones[0].op === 'move' && zones[0].mine === false, 'the zone was marked');
  for (const e of zones) assert.equal(e.mine, e.team === team, 'zone news is flagged for my team only');
  assert.ok(zones.some((e) => e.op === 'cap' && e.mine) && got('say').some((e) => e.line === 'zone_ours'), 'standing in it took the zone, and the announcer said so');
  assert.ok(!got('say').some((e) => e.line === 'zone_ours') || G.result.teamScore[team] > 0);
  assert.deepEqual(G.teamScore, { 1: G.result.teamScore[1], 2: G.result.teamScore[2] });
  const outcome = matchOutcome(G.result, G.meId, team);
  assert.equal(outcome, G.result.winner.draw ? 'draw' : G.result.winner.team === team ? 'win' : 'lose');
  assert.equal(G.result.xp.gained, Math.round(basePay(G.result, outcome) + XP.tag * me.k + XP.assist * me.a + XP.head * me.heads + XP.zone * G.result.teamScore[team]));
});

test('practice (last stand): lives run down with the host, the last one is called, and out means out', async () => {
  await practice({ mode: 'horde', mins: 5 });
  assert.equal(G.players.size, 1, 'no drones before the first wave'); assert.equal(G.self.lives, MODES.horde.lives);
  const seen = [];
  let was = true;
  run(280, () => {
    hands();
    const s = G.self;
    if (s.alive !== was) { was = s.alive; seen.push({ alive: s.alive, lives: s.lives, wait: s.respawnAt ? s.respawnAt - T : 0, by: s.killedBy }); }
    if (G.phase === 'end') return false;
    if (G.phase === 'play') inStep('last stand');
  });
  assert.equal(G.phase, 'end', 'standing still in front of the waves ends it'); assert.deepEqual(misshapen, []);
  assert.deepEqual(seen.map((x) => [x.alive, x.lives]), [[false, 2], [true, 2], [false, 1], [true, 1], [false, 0]]);
  near(seen[0].wait, RULES.respawn, 0.1); near(seen[2].wait, RULES.respawn, 0.1); assert.equal(seen[4].wait, 0, 'no respawn countdown once I am out');
  for (const i of [0, 2, 4]) assert.ok(typeof seen[i].by === 'string' && seen[i].by.length > 0, 'the drone that got me is named');
  const lines = got('say').map((e) => e.line);
  assert.ok(!lines.includes('wave') && lines.includes('last_life'), 'no "next wave" over the first one'); assert.equal(lines.pop(), 'lose');
  assert.ok(got('wave').length >= 1 && got('wave')[0].n === 1 && got('wave')[0].count === 4);
  assert.equal(G.result.reason, 'wiped'); assert.equal(G.result.xp.gained, Math.round(basePay(G.result, 'lose') + XP.wave * G.result.waves + XP.boss * G.result.bosses));
  assert.equal(G.profile.stats.wins, 0); assert.equal(G.profile.stats.downs, 3); assert.equal(G.profile.stats.waves, G.result.waves);
});

test('practice (last stand), second chance: time on the card or in an ad pays nothing and gear left behind scores nothing; "Carry on" is charged once and the run goes on', async () => {
  const Ads = { done: null, ready: () => true, rewarded() { return new Promise((res) => { this.done = res; }); } };
  const tick = () => new Promise((r) => setTimeout(r, 0));
  /** Wave 1, a turret two metres ahead, then I stand still until the drones' own fire has taken my last life. */
  const untilOut = async () => {
    await practice({ mode: 'horde', mins: 10 }, { profile: { cash: 500 } });
    run(RULES.countdown + 3.5);
    const me = rec();
    me.lives = 1; me.energy = 10;
    Net.send({ t: 'use', g: 'turret', x: me.x + 2, z: me.z }); Net.flush();
    assert.equal(Host.H.ents.turrets.length, 1, 'the turret stands');
    run(60, () => { hands(); const m = rec(); if (m.out) return false; if (m.alive) { m.hp = 1; m.shield = 0; m.guardUntil = 0; } });
    frame();
    assert.ok(rec().out && G.chance && G.phase === 'play', 'out, and the offer is up');
    return { now: Host.H.now, k: rec().k, cash: G.profile.cash };
  };
  ctx.mods.Ads = Ads;
  try {
    const ended = async (how) => {
      const at = await untilOut();
      if (how === 'the card left alone') run(C.CHANCE.secs + 1);
      else if (how === 'an ad sat through for 30 s that did not pay') {
        assert.equal(Client.secondChance('ad'), true); await tick(); run(30);
        assert.equal(Host.H.now, at.now, 'the host has not played a tick while the ad ran');
        Ads.done({ ok: false }); await tick(); await tick(); run(0.1);
        assert.equal(Client.secondChance('no'), true); run(0.5);
      } else { assert.equal(Client.secondChance('no'), true); run(0.5); }
      assert.equal(G.phase, 'end', how);
      const r = G.result, row = r.board.find((b) => b.id === G.meId);
      assert.deepEqual([r.reason, row.k, G.profile.cash], ['wiped', at.k, at.cash + r.pay.cash.gained], how + ': no tag after the last life went, and nothing was charged');
      return { k: row.k, score: row.score, secs: r.secs, xp: r.xp.gained, cash: r.pay.cash.gained };
    };
    const base = await ended('End run at once');
    for (const how of ['the card left alone', 'an ad sat through for 30 s that did not pay']) assert.deepEqual(await ended(how), base, how + ' pays what "End run" at once pays');
    // Carry on: charged when the host takes it, and the run is on again from where it stood
    const at = await untilOut(), drones = () => [...Host.H.players.values()].filter((p) => p.wave && p.alive).map((p) => [p.id, p.x, p.z]);
    const stood = drones();
    run(2);
    assert.deepEqual([Host.H.now, drones(), G.profile.cash], [at.now, stood, at.cash], 'two seconds on the card: the host waits, nobody moved, nothing is charged for looking');
    assert.equal(Client.secondChance('cash'), true); run(0.3);
    assert.deepEqual([G.phase, rec().out, rec().alive, G.self.alive, G.chance, G.profile.cash], ['play', false, true, true, null, at.cash - Econ.CHANCE_COST]);
    assert.ok(Host.H.now > at.now, 'and time runs again');
    // "End run" on the pause sheet and "Carry on" on the card in the same frame: the run ends and nothing is charged
    const late = await untilOut();
    assert.equal(Host.endNow(), true); Client.secondChance('cash'); run(0.3);
    assert.deepEqual([G.phase, G.result.reason, G.profile.cash], ['end', 'quit', late.cash + G.result.pay.cash.gained]);
  } finally { delete ctx.mods.Ads; }
});

// ------------------------------------------------------------------------------------------------ the feel round (SPEC 13)
test('practice: health grows back out of fire, G.self.healing shows it, and the final minute stops it', async () => {
  await practice({ mode: 'ffa', mins: 3, botCount: 0 });
  run(RULES.countdown + 0.5);
  const s = G.self, r = rec();
  assert.equal(s.healing, false); assert.equal(G.noHeal, false); assert.equal(s.hp, RULES.hp);
  r.hp = 40; r.hurtAt = Host.H.now;
  run(RULES.regenDelay - 1); assert.equal(s.hp, 40, 'nothing for the first seconds out of fire'); assert.equal(s.healing, false);
  let first = 0, full = 0, off = 0;
  run(RULES.regenDelay + 60 / RULES.regenRate + 3, () => {
    if (!first && s.hp > 40) first = T;
    if (first && !full && s.hp >= RULES.hp) full = T;
    if (first && !full && T - first > 0.05) off += s.healing ? 0 : 1;
    assert.equal(G.noHeal, false);
  });
  assert.ok(first && full, 'back to full health'); near(full - first, 60 / RULES.regenRate, 0.4, 'at the pace of the rules');
  assert.equal(off, 0, 'healing shows on every frame of the way up'); assert.equal(s.healing, false, 'and stops when I am whole'); assert.equal(s.hp, RULES.hp);
  // the final minute: the host calls it, G.noHeal says so, and nothing grows back
  Host.H.endsAt = Host.H.now + 60.6; run(1.2);
  assert.equal(G.noHeal, true); assert.ok(G.clock.left < 60);
  const lines = got('say').map((e) => e.line); assert.ok(lines.includes('final_min') && !lines.includes('one_min'), 'final minute instead of one minute: ' + lines.join(' '));
  r.hp = 40; r.hurtAt = -99; run(3);
  assert.equal(s.hp, 40); assert.equal(s.healing, false); assert.deepEqual(misshapen, []);
});

test('practice (one life): tagged out is out, the last one standing ends the round, the end moment is stamped', async () => {
  await practice({ mode: 'ffa', mins: 3, botCount: 1, botLevel: 3, lives: 1 });
  const s = G.self;
  assert.equal(G.set.lives, 1); assert.equal(s.lives, 1); assert.equal(G.endAt, 0);
  let endT = 0;
  run(150, () => {
    hands();
    if (G.phase === 'end') { endT = T; return false; }
    if (!s.alive) assert.equal(s.respawnAt, 0, 'no respawn countdown in a one-life round');
  });
  assert.equal(G.phase, 'end', 'standing still in front of an Elite drone ends it'); assert.deepEqual(misshapen, []);
  const r = G.result, mine = r.board.find((b) => b.id === G.meId), drone = r.board.find((b) => b.bot);
  assert.equal(r.reason, 'last'); assert.equal(r.winner.id, drone.id); assert.equal(got('say').pop().line, 'lose');
  assert.deepEqual([mine.out, drone.out], [true, false]); assert.ok(WEAPONS[mine.w] && WEAPONS[drone.w], 'every row names a blaster');
  assert.ok(Number.isInteger(r.secs) && r.secs > 0 && r.secs < 150); assert.equal(r.bosses, 0);
  assert.equal(s.alive, false); assert.equal(s.lives, 0); assert.equal(s.respawnAt, 0); assert.equal(got('kill').filter((k) => k.me).length, 1, 'tagged exactly once');
  near(G.endAt, endT, 0.02, 'G.endAt is when the result arrived'); assert.equal(G.noHeal, false);
  assert.equal(r.xp.gained, Math.round(basePay(r, 'lose')), 'a short round pays its share');
  // play again: a clean slate, and this time the drone goes first
  Host.rematch(); Net.flush();
  assert.equal(G.phase, 'countdown'); assert.equal(G.endAt, 0); assert.equal(s === G.self, false); assert.equal(G.self.lives, 1); assert.equal(G.self.alive, true);
  run(120, () => {
    if (G.phase === 'end') return false;
    for (const v of foes()) rec(v.id).hp = Math.min(rec(v.id).hp, 1);
    rec().hp = RULES.hp; autoplay();
  });
  assert.equal(G.phase, 'end'); assert.equal(G.result.reason, 'last'); assert.equal(G.result.winner.id, G.meId); assert.equal(got('say').pop().line, 'win');
  assert.deepEqual(G.result.board.map((b) => [!!b.bot, b.out]), [[false, false], [true, true]], 'those still in come first');
  assert.equal(G.self.alive, true); assert.equal(G.self.lives, 1);
});

test('practice (last stand): the boss wave, a hit only a boss can take, and an upgrade taken by tagging it', async () => {
  G.test = true;
  try {
    await practice({ mode: 'horde', mins: 10 });
    assert.equal(Host.skipToWave(C.BOSS_EVERY), true);
    const s = G.self, def = C.BOSSES[0], drones = () => [...Host.H.players.values()].filter((p) => p.wave && !p.perk);
    const safe = () => { rec().hp = RULES.hp; };
    run(20, () => { safe(); hands(); return !(G.ents.wave && G.ents.wave.boss); });
    // the wave, the announcer, the boss on the roster
    assert.deepEqual(got('wave'), [{ n: C.BOSS_EVERY, count: def.escorts + 1, boss: def.id }]); assert.ok(got('say').some((e) => e.line === 'boss_' + def.id) && !got('say').some((e) => e.line === 'wave' || e.line === 'boss'), 'called by the name of the boss, with the real host');
    const b = G.players.get(G.ents.wave.boss);
    assert.ok(b, 'G.ents.wave.boss is a player I know'); assert.deepEqual([b.boss, b.hpMax, b.hp, b.name, b.bot, b.foe, b.perk], [def.id, def.hp, def.hp, def.name.toUpperCase(), def.level, true, null]);
    assert.deepEqual(G.ents.wave.perks, { medic: 0, overclock: 0, plating: 0, siphon: 0 }); assert.equal(G.ents.wave.pick, 0);
    // sights up, aimed over the head of any drone: only the size of the boss makes this a hit, and the host takes it
    const high = C.HEAD_Y + C.HEAD_R + 0.35, hitsOn = () => got('hitconfirm').filter((h) => h.to === b.id).length, claimed = [];
    assert.ok(high < C.BODY_H * def.size - 0.2);
    // for every shot of mine that lands on the boss: would a drone standing there have taken it? (asked as the tracer is drawn)
    const unhook = bus.on('shot', (e) => { if (e.mine && e.hit && e.hit.id === b.id) claimed.push(rayBody(e.o[0], e.o[1], e.o[2], e.d[0], e.d[1], e.d[2], b.rx, b.rz)); });
    run(40, () => {
      safe(); hands(); G.input.ads = true;
      const off = turnTo(b.rx, b.rz, high), far = U.dist2(s.x, s.z, b.rx, b.rz);
      if (far > 14) walkTo(b.rx, b.rz);                             // close in, then stand: single aimed shots, sights up
      G.input.fire = off < 0.4 && far < 20 && s.spread < 0.3;
      return hitsOn() < 3;
    });
    unhook();
    assert.ok(hitsOn() >= 3, 'the host confirmed hits on the boss');
    assert.ok(claimed.length >= 3 && claimed.every((h) => h === null), 'and every one of them passed over where a drone would be');
    assert.ok(rec(b.id).hp < def.hp && b.hp < def.hp, 'and its health went down');
    // bring the wave down (every drone on its last point), then the upgrades stand there
    const done = !run(240, () => { safe(); for (const d of drones()) if (d.alive) d.hp = Math.min(d.hp, 1); autoplay(); return !got('perk').length; });
    assert.ok(done, 'the boss wave was cleared and upgrades were offered'); hands();
    const offer = got('perk')[0], lines = got('say').map((e) => e.line);
    assert.equal(offer.op, 'offer'); assert.equal(offer.ids.length, 3); assert.ok(lines.includes('boss_down') && lines.includes('perk'));
    run(0.3, safe);
    const ups = offer.ids.map((id) => G.players.get(id));
    assert.ok(ups.every((v) => v && v.alive && v.foe && v.boss === null && C.PERK_IDS.includes(v.perk) && v.name === C.PERKS[v.perk].name.toUpperCase()), 'three upgrade targets on the roster');
    assert.equal(new Set(ups.map((v) => v.perk)).size, 3); assert.equal(G.ents.wave.boss, null); assert.ok(G.ents.wave.pick > C.PICK_S - 1.5 && G.ents.wave.pick <= C.PICK_S);
    assert.ok(ups.every((v) => { const d = U.dist2(s.x, s.z, v.rx, v.rz); return d > 3 && d < 9; }), 'within reach');
    // tag one: taken for the squad, and never a tag
    const pick = ups[1], kills = got('kill').length, tags = rec().k, score = rec().score;
    const taken = () => got('perk').find((e) => e.op === 'take');
    run(8, () => { safe(); hands(); const off = turnTo(pick.rx, pick.rz, 1.1); G.input.fire = off < 0.5; return !taken(); });
    hands(); run(0.4, safe);
    const take = taken();
    assert.ok(take, 'my shot took it'); assert.deepEqual([take.id, take.by, take.mine, take.ids], [pick.perk, G.meId, true, []]);
    near(take.at[0], pick.x, 0.02); near(take.at[2], pick.z, 0.02); assert.ok(take.at[1] > 0.5 && take.at[1] < 1.6);
    assert.equal(G.ents.wave.perks[pick.perk], 1); assert.equal(G.ents.wave.pick, 0); assert.equal([...G.players.values()].filter((v) => v.perk).length, 0, 'all three left together');
    assert.equal(got('kill').length, kills, 'no feed line'); assert.equal(rec().k, tags); assert.equal(rec().score, score);
    for (const name of ['kill', 'damage', 'hitconfirm']) assert.ok(got(name).every((e) => !offer.ids.includes(e.to)), 'no ' + name + ' event names an upgrade target');
    assert.equal(got('perk').length, 2); assert.deepEqual(misshapen, []);
    // the end: the boss is on the result and in the pay
    run(120, () => { hands(); const r = rec(); r.lives = Math.min(r.lives, 1); if (r.alive) r.hp = Math.min(r.hp, 1); return G.phase !== 'end'; });
    assert.equal(G.phase, 'end'); assert.equal(G.result.reason, 'wiped'); assert.equal(G.result.bosses, 1); assert.ok(G.result.waves >= C.BOSS_EVERY);
    const row = G.result.board.find((r) => r.id === G.meId);
    assert.equal(G.result.xp.gained, Math.round(basePay(G.result, 'lose') + XP.tag * row.k + XP.assist * row.a + XP.head * row.heads + XP.wave * G.result.waves + XP.boss));
  } finally { G.test = false; }
});

test('practice: a pause stops the whole match, and it carries on seamlessly', async () => {
  await practice({ mode: 'ffa', mins: 2, botCount: 3 });
  run(7, autoplay); hands();
  G.self.ammo.pulse = Math.min(G.self.ammo.pulse, 5); Client.reload();
  const others = () => [...G.players.values()].filter((v) => !v.isMe).map((v) => [v.rx, v.rz, v.ryaw]);
  const snaps = () => inbox.filter((m) => m.t === 'snap').length;
  const at = { left: G.clock.left, snaps: snaps(), others: others(), reload: G.self.reloadUntil - T, x: G.self.x };
  assert.ok(at.reload > 0, 'a reload is running');
  G.paused = true; G.input.fire = true; G.input.mz = 1; run(5);
  assert.equal(G.clock.left, at.left, 'the clock waits'); assert.equal(snaps(), at.snaps, 'the host stands still'); assert.deepEqual(others(), at.others, 'nobody moves, not even by a frame of interpolation');
  near(G.self.reloadUntil - T, at.reload, 1e-9, 'my reload waits'); assert.equal(G.self.x, at.x); assert.equal(sent('fire').filter((m) => m).length, sent('fire').length);
  const fired = sent('fire').length;
  G.paused = false; run(0.05);
  assert.equal(sent('fire').length, fired, 'the trigger held through the menu does not fire');
  let jump = 0; others().forEach((p, i) => { jump = Math.max(jump, U.dist2(p[0], p[1], at.others[i][0], at.others[i][1])); });
  assert.ok(jump < 0.4, `the others carry on from where they stood (moved ${jump.toFixed(2)} m in three frames)`);
  hands(); run(2); near(G.clock.left, at.left - 2.05, 0.15); near(G.clock.left, Host.H.endsAt - Host.H.now, 0.15, 'and my clock is the host clock');
});

test('practice: every gadget is taken by the host, costs its energy and comes back as events', async () => {
  await practice({ mode: 'ffa', mins: 3, botCount: 0 });
  run(RULES.countdown + 0.5);
  const s = G.self, fill = () => { rec().energy = RULES.energyMax; run(0.6); assert.equal(s.energy, RULES.energyMax); };
  const use = (id) => { fill(); log.length = 0; outbox.length = 0; assert.equal(Client.useGadget(id), true, id); assert.equal(s.energy, RULES.energyMax - GADGETS[id].cost, id + ' is paid for at once'); run(0.2); return got('gadget')[0]; };
  // walk to the open lane along the south wall and look down it at the ground 18 m away, so every spot is on clear ground
  run(20, () => { if (U.dist2(s.x, s.z, 0, 21) < 0.4) return false; walkTo(0, 21); turnTo(-18, 21, 0, 300); });
  hands(); run(1.5, () => { turnTo(-18, 21, 0, 300); });
  near(s.aim.dist, 18, 0.5, 'looking down the lane at the ground'); assert.equal(s.aim.ok, true);

  let g = use('shield');
  assert.deepEqual([g.by, g.g, g.mine, g.dur, g.from, g.to], [G.meId, 'shield', true, GADGETS.shield.dur, null, null]); assert.equal(s.shield, GADGETS.shield.absorb, 'the shield shows on me');
  assert.equal(rec().energy, s.energy, 'the host agrees on the energy');

  for (const id of ['flash', 'nade']) {
    g = use(id);
    const u = sent('use')[0], far = Math.min(s.aim.dist, GADGETS[id].range);
    assert.deepEqual(Object.keys(u), ['t', 'g', 'x', 'z', 'yaw', 'pitch']); near(U.dist2(s.x, s.z, u.x, u.z), far, 0.05, id + ' goes to the aim point, within its range');
    assert.ok(g && g.mine && g.g === id && g.dur === GADGETS[id].flight); near(g.to[0], u.x, 0.011); near(g.to[2], u.z, 0.011); near(g.from[0], s.x, 0.3);
    run(GADGETS[id].flight + GADGETS[id].fuse + 0.2);
    const boom = got('boom').find((b) => b.kind === id);
    assert.ok(boom, id + ' went off'); near(boom.p[0], u.x, 0.011); assert.equal(boom.r, GADGETS[id].radius);
  }

  g = use('rocket');
  assert.ok(g.mine && g.g === 'rocket' && g.speed === GADGETS.rocket.speed && g.maxT > 0 && g.to === null);
  const aim = U.dirFrom(s.yaw, s.pitch); near(g.d[0], aim[0], 0.02); near(g.d[1], aim[1], 0.02); near(g.d[2], aim[2], 0.02);
  run(g.maxT + 0.3); assert.ok(got('boom').some((b) => b.kind === 'rocket'), 'the rocket went off where it was aimed');

  g = use('turret');
  assert.ok(g.mine && g.g === 'turret'); assert.equal(G.ents.turrets.length, 1); assert.equal(G.ents.turrets[0].owner, G.meId);
  near(U.dist2(s.x, s.z, G.ents.turrets[0].x, G.ents.turrets[0].z), GADGETS.turret.range, 0.3, 'the turret stands at the edge of its range, towards the aim');
  assert.ok(got('say').some((e) => e.line === 'turret_up'));

  g = use('strike');
  assert.ok(g.mine && g.g === 'strike' && g.dur === GADGETS.strike.warn); near(U.dist2(s.x, s.z, g.to[0], g.to[2]), s.aim.dist, 0.05);
  assert.ok(got('say').some((e) => e.line === 'strike_out'), 'I am clear of my own strike');
  run(GADGETS.strike.warn + GADGETS.strike.spreadT + 0.3);
  assert.equal(got('boom').filter((b) => b.kind === 'strike').length, GADGETS.strike.blasts);

  // not enough energy: refused here, with a hint, and nothing is sent
  rec().energy = 1; run(0.6); outbox.length = 0; log.length = 0;
  assert.equal(Client.useGadget('strike'), false); assert.equal(sent('use').length, 0); assert.deepEqual(got('toast'), [{ text: 'Airstrike needs 7 energy.', kind: 'warn' }]);
  assert.deepEqual(misshapen, []);
});

// ------------------------------------------------------------------------------------------------ hosted lobby
// ------------------------------------------------------------------------------------------------ loadout, upgrades, boosts (SPEC 12.4)
const KIT = { own: { 'b:pulse': true, 'b:scatter': true, 'f:stock': true, 'f:frost': true, 't:stock': true, 't:ice': true }, slots: ['pulse', 'scatter'], marks: { pulse: 3 }, skin: 'frost', beam: 'ice' };
const stockOf = (id) => Econ.stock(G.profile, id);
/** Stand a drone 8 m in front of me (both parked, the drone harmless) and hold the trigger on it for a moment. */
function shootDrone(sec) {
  const s = G.self, bot = [...Host.H.players.values()].find((p) => p.bot);
  for (const p of Host.H.players.values()) if (p.bot) p.blindUntil = Host.H.now + 99;      // blinded drones do not shoot back
  assert.equal(Host._place(G.meId, 0, 10, 0), true); assert.equal(Host._place(bot.id, 0, 2, 180), true);
  run(0.3);
  run(sec, () => { hands(); bot.x = 0; bot.z = 2; bot.guardUntil = 0; bot.shield = 0; bot.hp = 100; G.input.fire = turnTo(0, 2) < 1; });
  hands();
  return bot;
}

test('practice with upgrades and boosts: the host plays my loadout, boosts are used up once a match, a rematch uses them up again', async () => {
  await practice({ mode: 'ffa', mins: 1, botCount: 2, botLevel: 1 }, { profile: { ...KIT, boosts: { armor: 2, hands: 1, xp2: 1 }, use: ['armor', 'hands'] } });
  const mk3 = gunAt('pulse', 3), hello = sent('hello')[0];
  assert.deepEqual([hello.slots, hello.mk, hello.skin, hello.beam, hello.use], [['pulse', 'scatter'], [3, 1], 'frost', 'ice', ['armor', 'hands']]);
  assert.deepEqual([rec().mk, rec().skin, rec().beam, rec().use], [[3, 1], 'frost', 'ice', ['armor', 'hands']], 'the host took the loadout');
  assert.deepEqual([G.self.marks, G.self.ammo, rec().ammo], [{ pulse: 3, scatter: 1 }, { pulse: mk3.mag, scatter: WEAPONS.scatter.mag }, { pulse: mk3.mag, scatter: WEAPONS.scatter.mag }]);
  // the countdown costs nothing
  run(RULES.countdown - 0.3);
  assert.deepEqual([G.phase, stockOf('armor'), stockOf('hands'), sent('boost').length, rec().boosts, rec().shield], ['countdown', 2, 1, 0, [], 0]);
  run(0.6);
  assert.equal(G.phase, 'play');
  assert.deepEqual([stockOf('armor'), stockOf('hands'), stockOf('xp2')], [1, 0, 1], 'GO: one of each armed boost is used up; Double XP was not armed');
  assert.deepEqual([sent('boost'), G.self.boosts, rec().boosts, rec().paid], [[{ t: 'boost', use: ['armor', 'hands'] }], ['armor', 'hands'], ['armor', 'hands'], true], 'the host holds my receipt');
  assert.deepEqual([rec().shield, G.self.shield, G.players.get(G.meId).shield], [BOOSTS.armor.shield, BOOSTS.armor.shield, BOOSTS.armor.shield], 'Armor: +30 shield from the first spawn on');
  const me = G.players.get(G.meId);
  assert.deepEqual([me.skin, me.beam, me.mk], ['frost', 'ice', 3], 'my view: finish, beam and the mark in hand');
  for (const v of G.players.values()) if (v.bot) assert.deepEqual([v.skin, v.beam, v.mk], ['stock', 'stock', 1], 'drones are stock and Mk I');
  // Mk III damage on a drone, to the point
  const bot = shootDrone(1);
  const hurt = got('damage').filter((d) => d.mine && d.to === bot.id && d.zone === 'body');
  assert.ok(hurt.length >= 3 && hurt.every((d) => d.amt === Math.round(mk3.dmg)), `Mk III body hits at 8 m: ${Math.round(mk3.dmg)} each (${hurt.map((d) => d.amt)})`);
  assert.ok(Math.round(mk3.dmg) > WEAPONS.pulse.dmg);
  // Fast Hands on top of the Mk III reload, here and for everybody else
  log.length = 0;
  assert.equal(Client.reload(), true); run(0.2);
  const dur = mk3.reload * BOOSTS.hands.reload;
  near(got('reload')[0].dur, dur, 1e-9, 'my reload'); assert.equal(inbox.filter((m) => m.t === 'ev').flatMap((m) => m.e).filter((e) => e.k === 'reload' && e.by === G.meId).pop().dur, +dur.toFixed(2), 'what the host tells the others');
  // tagged and back: Armor again
  rec().guardUntil = 0; rec().shield = 0; rec().armor = 0; rec().hp = 1;
  const b2 = [...Host.H.players.values()].find((p) => p.bot);
  Host._place(b2.id, 0, 7, 0); b2.blindUntil = 0;
  run(25, () => { hands(); if (!G.self.alive) return false; rec().hp = Math.min(rec().hp, 1); rec().shield = 0; rec().armor = 0; rec().guardUntil = 0; });
  assert.deepEqual([G.phase, G.self.alive, rec().shield], ['play', false, 0], 'a drone tagged me');
  run(RULES.respawn + 0.4);
  assert.deepEqual([G.phase, G.self.alive, rec().shield, G.self.shield], ['play', true, BOOSTS.armor.shield, BOOSTS.armor.shield], 'at every spawn');
  run(60, () => { hands(); return G.phase !== 'end'; });
  assert.equal(G.phase, 'end'); assert.deepEqual(misshapen, []);
  assert.deepEqual([G.result.pay.xp.boosted, stockOf('armor'), stockOf('hands'), stockOf('xp2')], [false, 1, 0, 1], 'the end of the match uses nothing more');
  assert.deepEqual(G.profile.use, ['armor'], 'Fast Hands ran out and is no longer armed');
  // again (practice goes straight to the next countdown): Armor is used up once more, Fast Hands is gone
  Econ.arm(G.profile, 'xp2', true);
  outbox.length = 0;
  assert.equal(Host.rematch(), true); Net.flush();
  assert.equal(G.phase, 'countdown'); assert.deepEqual([G.self.boosts, rec().boosts, rec().paid, stockOf('armor')], [[], [], false, 1]);
  run(RULES.countdown + 0.3);
  assert.deepEqual([G.phase, G.self.boosts, rec().boosts, stockOf('armor'), stockOf('xp2')], ['play', ['armor', 'xp2'], ['armor'], 0, 0],
    'Double XP was armed after my hello: I used it up (it only counts on my side), and the host applies what it was told about');
  assert.deepEqual([rec().shield, G.self.shield], [30, 30]);
  log.length = 0; G.self.ammo.pulse = 3; Client.reload(); run(0.1);
  near(got('reload')[0].dur, mk3.reload, 1e-9, 'no Fast Hands this time');
  run(70, () => { hands(); return G.phase !== 'end'; });
  assert.equal(G.phase, 'end'); assert.equal(G.result.pay.xp.boosted, true, 'and this match pays double XP');
  assert.equal(G.result.xp.gained, 2 * matchXp(G.result, G.result.board.find((b) => b.id === G.meId), matchOutcome(G.result, G.meId, 0)));
  // the third match runs without boosts
  assert.equal(Host.rematch(), true); Net.flush(); run(RULES.countdown + 0.3);
  assert.deepEqual([G.phase, G.self.boosts, rec().boosts, rec().paid, rec().shield, sent('boost').pop()], ['play', [], [], true, 0, { t: 'boost', use: [] }]);
  assert.deepEqual(G.profile.boosts, {}); assert.deepEqual(left, []);
});

test('hosted match with fair play: the switch reaches every client, blasters are Mk I, fight boosts stay in the bag', async () => {
  await hostLobby({ mode: 'team', mins: 1 }, { profile: { ...KIT, boosts: { armor: 1, xp2: 1 }, use: ['armor', 'xp2'] } });
  Host.onMessage('g1', { t: 'hello', pid: 'guestpid02', name: 'Grace', ver: C.VERSION, slots: ['pulse', 'volt'], mk: [3, 2], skin: 'tiger', beam: 'gold', use: ['armor', 'hands'], level: 9 }); Net.flush();
  assert.equal(G.set.fair, false);
  assert.deepEqual(G.lobby.players.map((p) => [p.name, p.skin, p.beam, p.mk]), [['Ada', 'frost', 'ice', 3], ['Grace', 'tiger', 'gold', 3]], 'the lobby shows what everyone brings');
  Host.onMessage('g1', { t: 'set', key: 'fair', value: true }); Net.flush();
  assert.equal(G.set.fair, false, 'a guest cannot switch it');
  assert.equal(Host.setOption('fair', true), true); Net.flush();
  assert.equal(G.set.fair, true, 'the host can, and my client hears it with the lobby');
  assert.deepEqual(G.lobby.players.map((p) => p.mk), [1, 1], 'the marks it levels show at once');
  Host.start(); Net.flush();
  const guestIn = () => Host.onMessage('g1', { t: 'in', x: rec('g1').x, z: rec('g1').z, yaw: 0, pitch: 0, w: 'pulse', ads: false, fix: true, acc: 0, seen: null });
  run(RULES.countdown + 0.3, guestIn);
  assert.equal(G.phase, 'play'); assert.equal(G.set.fair, true);
  Host.onMessage('g1', { t: 'boost', use: ['armor', 'hands'] });
  run(0.3, guestIn);
  assert.deepEqual([G.self.marks, G.self.ammo.pulse, rec().ammo.pulse], [{ pulse: 1, scatter: 1 }, WEAPONS.pulse.mag, WEAPONS.pulse.mag], 'stock blasters on both sides of the wire');
  assert.deepEqual([G.self.boosts, rec().boosts, rec('g1').boosts], [['xp2'], ['xp2'], []], 'only Double XP: it does not touch the fight');
  assert.deepEqual([stockOf('armor'), stockOf('xp2'), G.profile.use], [1, 0, ['armor']], 'my Armor was not used up and stays armed');
  assert.deepEqual([rec().shield, rec('g1').shield, G.self.shield], [0, 0, 0]);
  assert.ok([...G.players.values()].every((v) => v.mk === 1), 'every view says Mk I');
  assert.deepEqual([G.players.get('g1').skin, G.players.get('g1').beam], ['tiger', 'gold'], 'looks are still worn');
  assert.equal(Host.setOption('fair', false), false, 'not during a match'); assert.equal(G.set.fair, true);
  assert.deepEqual(left, []); assert.deepEqual(misshapen, []);
});

const GUEST_HELLO = { t: 'hello', pid: 'guestpid01', name: 'Grace', ver: C.VERSION, slots: ['longshot', 'volt'], mk: [1, 1], skin: 'stock', beam: 'stock', use: [], level: 4 };

test('hosted match: lobby, teams, tagging a person, being tagged, results, rematch', async () => {
  const code = await hostLobby({ mode: 'team', mins: 1.2 });
  assert.equal(G.phase, 'lobby'); assert.equal(G.meId, 'host'); assert.match(code, /^[A-Z]{4}$/);
  assert.deepEqual(G.lobby.players.map((p) => [p.name, p.host, p.bot]), [['Ada', true, 0]]); assert.equal(G.lobby.canStart, false); assert.ok(G.lobby.why.length > 5, 'the lobby says what is missing');
  // a second player joins (their side of the wire is played by this test)
  Host.onMessage('g1', GUEST_HELLO); Net.flush();
  assert.deepEqual(G.lobby.players.map((p) => p.name), ['Ada', 'Grace']); assert.equal(G.lobby.canStart, true);
  const mine = () => G.lobby.players.find((p) => p.id === G.meId).team, theirs = () => G.lobby.players.find((p) => p.id === 'g1').team;
  assert.notEqual(mine(), theirs());
  // switching sides goes through the host
  const t0 = mine();
  assert.equal(Client.setTeam(t0 === 1 ? 2 : 1), true); Net.flush(); assert.equal(mine(), t0 === 1 ? 2 : 1);
  assert.equal(Client.setTeam(7), false); Client.setTeam(t0); Net.flush(); assert.equal(mine(), t0);
  run(1.2); near(sent('in').length, 2.5, 1.5, 'a 2 Hz heartbeat in the lobby');
  Host.start(); Net.flush();
  assert.equal(G.phase, 'countdown'); assert.equal(G.players.size, 2); assert.equal(G.players.get('g1').foe, true); assert.equal(G.players.get('g1').bot, 0);

  // the guest stands on their spawn; I walk over and tag them with the pulse
  const guest = { x: rec('g1').x, z: rec('g1').z };
  const guestIn = () => Host.onMessage('g1', { t: 'in', x: guest.x, z: guest.z, yaw: 0, pitch: 0, w: 'longshot', ads: false, fix: true, acc: 0, seen: null });
  run(RULES.countdown + 0.2, guestIn); assert.equal(G.phase, 'play');
  const tagged = !run(45, () => {
    guestIn(); hands();
    const v = G.players.get('g1'), s = G.self;
    if (!v.alive) return false;
    if (Arena.canSee('sim', s.x, s.z, v.rx, v.rz) && U.dist2(s.x, s.z, v.rx, v.rz) < 25) G.input.fire = turnTo(v.rx, v.rz) < 1.5; else { walkTo(v.rx, v.rz); turnTo(v.rx, v.rz, 1.1, 240); }
    inStep('hunting');
  });
  hands();
  assert.ok(tagged, 'I found and tagged the other player');
  const kill = got('kill')[0], hurt = got('damage').filter((d) => d.to === 'g1');
  assert.deepEqual({ by: kill.by, to: kill.to, src: kill.src, mine: kill.mine, me: kill.me, first: kill.first, byName: kill.byName, toName: kill.toName }, { by: 'host', to: 'g1', src: 'pulse', mine: true, me: false, first: true, byName: 'Ada', toName: 'Grace' });
  assert.ok(hurt.length >= 2 && hurt.every((d) => d.mine && !d.me && d.src === 'pulse' && d.amt >= 7), `pulse hits, each confirmed by the host (${hurt.length})`);
  assert.equal(hurt.reduce((sum, d) => sum + (d.zone === 'head' ? 1 : 0), 0), got('hitconfirm').filter((h) => h.head).length, 'head hits are marked as such');
  assert.equal(got('hitconfirm').length, hurt.length); assert.equal(got('hitconfirm').pop().kill, true);
  assert.ok(got('say').some((e) => e.line === 'first')); assert.equal(G.teamScore[t0], 1, 'a team tag is a team point');
  frame(); assert.equal(G.players.get('g1').alive, false); assert.equal(G.self.target, null, 'nobody under the crosshair any more');

  // they come back and shoot me in the legs twice with the longshot
  run(RULES.respawn + 0.5, guestIn); assert.equal(G.players.get('g1').alive, true);
  guest.x = rec('g1').x; guest.z = rec('g1').z;
  let shots = 0, lastAt = 0;
  const down = !run(60, () => {
    guestIn(); hands();
    const s = G.self;
    if (!s.alive) return false;
    if (!Arena.canSee('sim', guest.x, guest.z, rec().x, rec().z)) { walkTo(guest.x, guest.z); turnTo(guest.x, guest.z, 1.1, 240); return; }
    if (T - lastAt < WEAPONS.longshot.gap + 0.1 || T - G.players.get('g1').spawnedAt < RULES.spawnGuard + 0.2) return;
    lastAt = T; shots++;
    Host.onMessage('g1', { t: 'fire', w: 'longshot', yaw: U.bearing(guest.x, guest.z, rec().x, rec().z), pitch: 0, hits: [{ id: 'host', zone: 'legs', dist: U.dist2(guest.x, guest.z, rec().x, rec().z) }] });
  });
  assert.ok(down && shots === 2, `two longshot hits put me down (${shots})`);
  const s = G.self, took = got('damage').filter((d) => d.me);
  assert.deepEqual(took.map((d) => [d.by, d.amt, d.src, d.hp, d.mine]), [['g1', 83, 'longshot', 18, false], ['g1', took[1].amt, 'longshot', 0, false]]);
  near(took[1].fromYaw, U.bearing(s.x, s.z, guest.x, guest.z), 3, 'the hit came from where they stand'); near(s.lastDamageYaw, took[1].fromYaw, 1e-9);
  assert.equal(s.alive, false); assert.equal(s.hp, 0); assert.equal(s.killedBy, 'Grace'); near(s.respawnAt - T, RULES.respawn, 0.1);
  assert.equal(got('shot').filter((e) => e.by === 'g1').length, 2, 'their tracers are drawn from the host event'); assert.equal(got('shot').filter((e) => e.by === 'g1')[0].hit.id, 'host');
  run(RULES.respawn + 0.3, guestIn);
  assert.equal(s.alive, true); assert.equal(s.hp, RULES.hp); assert.equal(s.guard, false, 'back in and no shield'); assert.equal(s.x, rec().x); assert.equal(s.z, rec().z, 'respawned where the host put me');
  assert.equal(s.ammo.pulse, WEAPONS.pulse.mag, 'with full magazines');

  // to the whistle: one tag each is a draw
  run(80, () => { guestIn(); hands(); return G.phase !== 'end'; });
  assert.equal(G.phase, 'end'); assert.equal(G.result.winner.draw, true); assert.equal(got('say').pop().line, 'draw');
  const paid = Math.round(basePay(G.result, 'draw') + XP.tag + (kill.head ? XP.head : 0));
  assert.equal(G.result.xp.gained, paid); assert.deepEqual(misshapen, []);
  // results stay up while the host keeps in touch; rematch reopens the lobby; the next match starts clean
  run(4, guestIn); assert.equal(G.phase, 'end');
  assert.equal(Host.rematch(), true); Net.flush();
  assert.equal(G.phase, 'lobby'); assert.deepEqual(G.lobby.players.map((p) => p.name), ['Ada', 'Grace']);
  Host.start(); Net.flush();
  assert.equal(G.phase, 'countdown'); assert.equal(G.result, null); assert.equal(s === G.self, false, 'a fresh local player'); assert.equal(G.self.hp, RULES.hp); assert.deepEqual(G.teamScore, { 1: 0, 2: 0 });
  assert.equal(G.profile.xp, paid, 'paid once'); assert.deepEqual(left, []);
});

test('hosted match: an enemy turret hurts me from where it stands, takes my shots and is destroyed', async () => {
  await hostLobby({ mode: 'ffa', mins: 4 });
  Host.onMessage('g1', GUEST_HELLO); Net.flush();
  Host.start(); Net.flush();
  const guest = { x: rec('g1').x, z: rec('g1').z }, s0 = G.self;
  const guestIn = () => Host.onMessage('g1', { t: 'in', x: guest.x, z: guest.z, yaw: 0, pitch: 0, w: 'longshot', ads: false, fix: true, acc: 0, seen: null });
  run(RULES.countdown + 0.2, guestIn);
  // I walk up to Grace; she sets a turret down beside her, in my view and within its reach of me
  run(60, () => { guestIn(); hands(); const s = G.self; if (Arena.canSee('sim', s.x, s.z, guest.x, guest.z) && U.dist2(s.x, s.z, guest.x, guest.z) < 11) return false; walkTo(guest.x, guest.z); turnTo(guest.x, guest.z, 1.1, 240); });
  hands(); run(0.5, guestIn);
  const s = G.self; let spot = null;
  assert.equal(s, s0, 'still the same life'); assert.ok(U.dist2(s.x, s.z, guest.x, guest.z) < 12, 'I reached the other player');
  for (let r = 3; r <= 6 && !spot; r++) for (let a = 0; a < 360 && !spot; a += 20) {
    const x = guest.x + Math.sin(a * U.DEG) * r, z = guest.z - Math.cos(a * U.DEG) * r, d = U.dist2(s.x, s.z, x, z);
    const aside = Math.abs(U.angDiff(U.bearing(s.x, s.z, x, z), U.bearing(s.x, s.z, guest.x, guest.z)));
    if (d > 5 && d < 15 && aside > 12 && !Arena.blocked('sim', x, z, 0.8) && Arena.los('sim', s.x, EYE, s.z, x, 0.7, z) && Arena.los('sim', x, 0.9, z, s.x, 1.1, s.z)) spot = { x, z };
  }
  assert.ok(spot, 'there is room for a turret beside her');
  rec('g1').energy = RULES.energyMax; log.length = 0; outbox.length = 0;
  Host.onMessage('g1', { t: 'use', g: 'turret', x: spot.x, z: spot.z, yaw: 0, pitch: 0 }); run(0.2, guestIn);
  const u0 = G.ents.turrets[0];
  assert.ok(u0 && u0.owner === 'g1' && u0.hp === GADGETS.turret.hp, 'her turret is in my world'); near(u0.x, spot.x, 0.02); near(u0.z, spot.z, 0.02);
  assert.deepEqual(got('gadget'), [{ by: 'g1', g: 'turret', from: null, to: [u0.x, 0, u0.z], dur: null, d: null, speed: null, maxT: null, mine: false }]);
  assert.equal(got('say').some((e) => e.line === 'turret_up'), false, 'the turret line is for its owner');
  // it arms, locks on and opens fire: the damage comes from the turret, not from its owner 5 m away
  let seen = 0, stung = 0;
  run(10, () => {
    guestIn();
    const hurt = got('damage').filter((d) => d.me);
    for (; seen < hurt.length; seen++) {
      const d = hurt[seen];
      assert.deepEqual({ by: d.by, src: d.src, amt: d.amt, zone: d.zone, mine: d.mine }, { by: 'g1', src: 'turret', amt: GADGETS.turret.dmg, zone: 'body', mine: false });
      near(d.fromYaw, U.bearing(s.x, s.z, u0.x, u0.z), 0.5, 'the hit is shown coming from the turret'); near(s.lastDamageYaw, d.fromYaw, 1e-9); stung++;
    }
    return stung < 2;
  });
  assert.ok(stung >= 2, 'the turret hit me'); assert.ok(s.hp <= RULES.hp - 2 * GADGETS.turret.dmg && s.hp === Math.ceil(rec().hp));
  const shots = got('turret').filter((e) => e.op === 'fire');
  assert.ok(shots.length >= 2 && shots.every((e) => e.id === u0.id && Array.isArray(e.to) && typeof e.hit === 'boolean'));
  // shoot it down
  const hps = [u0.hp];
  const gone = !run(60, () => {
    guestIn(); hands();
    const me = G.self, u = G.ents.turrets.find((q) => q.id === u0.id);
    if (!u) return false;
    if (u.hp !== hps[hps.length - 1]) hps.push(u.hp);
    if (!me.alive) return;
    if (Arena.los('sim', me.x, EYE, me.z, u.x, 0.7, u.z) && U.dist2(me.x, me.z, u.x, u.z) < 30) G.input.fire = turnTo(u.x, u.z, 0.7) < 1;
    else { walkTo(u.x, u.z); turnTo(u.x, u.z, 0.7, 240); }
  });
  hands(); run(0.3, guestIn);
  assert.ok(gone, 'the turret is gone'); assert.deepEqual(got('turret').filter((e) => e.op !== 'fire'), [{ op: 'die', id: u0.id, to: null, hit: null }]);
  assert.ok(hps.length >= 4 && hps.every((hp, i) => i === 0 || hp < hps[i - 1]), `the host took my hits one after the other (${hps.join(' ')})`);
  const mine = got('shot').filter((e) => e.mine && e.hit && e.hit.kind === 'turret'), marks = got('hitconfirm').filter((h) => h.to === u0.id);
  assert.ok(mine.length >= 5 && mine.every((e) => e.hit.id === u0.id && e.hit.zone === null), 'my tracers end on the turret');
  assert.ok(marks.length >= 5 && marks.length <= mine.length, `every hit the host accepted lit a hit marker (${marks.length} of ${mine.length})`);
  assert.ok(marks.every((h) => h.zone === 'body' && !h.head && h.dmg === WEAPONS.pulse.dmg)); assert.deepEqual(marks.map((h) => h.kill), marks.map((h, i) => i === marks.length - 1), 'the last one says it is destroyed');
  assert.ok(marks.reduce((sum, h) => sum + h.dmg, 0) >= GADGETS.turret.hp, 'the markers add up to the turret');
  near(got('boom').find((b) => b.kind === 'turret').p[0], u0.x, 0.02); assert.ok(got('energy').some((e) => e.amt === 1 && e.why === 'turret'), 'and it paid a point of energy');
  assert.equal(got('hitconfirm').filter((h) => h.to === 'g1').length, got('damage').filter((d) => d.to === 'g1').length, 'people are still confirmed by their own damage');
  assert.deepEqual(misshapen, []);
});

// ------------------------------------------------------------------------------------------------ real world
const POSE = { ok: true, yaw: 0, pitch: 0, roll: 0, heading: 0, camera: true, seen: null };
const PLACE = { lat: 52.52, lon: 13.405 };
const gps = (x, z, acc = 5) => { const p = U.fromArena(x, z, PLACE); return { lat: p.lat, lon: p.lon, acc, t: 0 }; };
const point = (yaw, pitch = 0) => { G.pose.yaw = yaw; G.pose.heading = yaw; G.pose.pitch = pitch; };

test('real-world practice without GPS: pinned at the origin, the phone aims, drones are ray-tested', async () => {
  await practice({ mode: 'ffa', mins: 1, world: 'ar', botCount: 2, botLevel: 1 }, { pose: { ...POSE, fix: null, anchor: true } });
  assert.equal(G.world, 'ar'); assert.equal(G.origin, null); assert.equal(G.players.size, 3);
  run(RULES.countdown + 0.2);
  const s = G.self, m = sent('in').pop();
  assert.equal(s.x, 0); assert.equal(s.z, 0); assert.deepEqual({ x: m.x, z: m.z, fix: m.fix, acc: m.acc }, { x: 0, z: 0, fix: false, acc: null });
  G.input.mz = 1; G.input.lookX = 3; run(0.5); assert.equal(s.x, 0, 'the stick does nothing out here'); hands();
  const tagged = !run(50, () => {
    G.input.fire = false;
    if (got('kill').some((k) => k.mine)) return false;
    let best = null, bd = Infinity;
    for (const v of foes()) { const d = U.dist2(0, 0, v.rx, v.rz); if (d < bd) { bd = d; best = v; } }
    if (!best || !s.alive) return;
    const want = U.bearing(0, 0, best.rx, best.rz), err = U.angDiff(want, G.pose.yaw);
    point(U.wrap360(G.pose.yaw + U.clamp(err, -4, 4)), Math.atan2(1.1 - EYE, bd) / U.DEG);       // sweep the phone round to the drone
    G.input.fire = Math.abs(err) < 1 && bd < WEAPONS.pulse.range;
  });
  assert.ok(tagged, 'a drone was tagged by pointing the phone at it');
  assert.ok(got('hitconfirm').length >= 2); assert.ok(Math.abs(U.angDiff(s.yaw, G.pose.yaw)) < 2.5, 'my view is the phone pose (plus a little kick)');
  assert.ok(sent('fire').every((f) => f.hits.every((h) => typeof h.id === 'string' && rec(h.id).bot > 0 && h.dist > 0)), 'claims name drones with ray distances');
  run(70, () => { G.input.fire = false; return G.phase !== 'end'; });
  assert.equal(G.phase, 'end'); assert.deepEqual(misshapen, []);
});

test('real-world match with GPS: fixes in the lobby, the origin, compass tags on people, the camera veto', async () => {
  await hostLobby({ mode: 'ffa', mins: 1, world: 'ar', hit: 'both' }, { pose: { ...POSE, anchor: false, fix: gps(0, -10), acc: 5 } });
  assert.equal(G.world, 'ar'); assert.equal(G.phase, 'lobby');
  const people = { g1: { name: 'Grace', x: 0, z: 10 }, g2: { name: 'Hedy', x: 14, z: -10 } };
  for (const id in people) Host.onMessage(id, { ...GUEST_HELLO, pid: 'pid-' + id + '-0001', name: people[id].name, slots: ['pulse', 'scatter'] });
  run(0.2);
  assert.equal(G.lobby.canStart, false); assert.match(G.lobby.why, /location fix/);
  const m = sent('in').pop();
  assert.deepEqual(Object.keys(m), ['t', 'lat', 'lon', 'acc', 'fix', 'cam', 'find', 'aim'], 'no arena frame yet: raw GPS, whether the camera is on, how far the finder of people is and whether it can aim'); near(m.lat, gps(0, -10).lat, 1e-9); assert.equal(m.fix, true); assert.equal(m.acc, 5);
  run(2, () => { for (const id in people) { const p = gps(people[id].x, people[id].z, 6); Host.onMessage(id, { t: 'in', lat: p.lat, lon: p.lon, acc: 6, fix: true }); } });
  assert.deepEqual(G.lobby.players.map((p) => p.fix), [true, true, true]); assert.equal(G.lobby.canStart, true);
  Host.start(); Net.flush();
  assert.equal(G.phase, 'countdown'); assert.ok(G.origin && Number.isFinite(G.origin.lat), 'the host named the arena origin');
  const arena = (x, z) => { const p = gps(x, z); return U.toArena(p.lat, p.lon, G.origin); };
  const peopleIn = () => { for (const id in people) { const a = arena(people[id].x, people[id].z); Host.onMessage(id, { t: 'in', x: a.x, z: a.z, yaw: 0, pitch: 0, w: 'pulse', ads: false, fix: true, acc: 6, seen: null }); } };
  run(Host.H.playAt - Host.H.now + RULES.spawnGuard + 0.3, peopleIn);
  const s = G.self, here = arena(0, -10);
  assert.equal(G.phase, 'play'); near(s.x, here.x, 0.01, 'I stand where my GPS says'); near(s.z, here.z, 0.01); near(rec().x, here.x, 0.02, 'and so does my record on the host');
  near(U.dist2(s.x, s.z, G.players.get('g1').rx, G.players.get('g1').rz), 20, 0.1); assert.equal(G.players.get('g1').acc, 6);
  assert.deepEqual(Object.keys(sent('in').pop()), ['t', 'x', 'z', 'yaw', 'pitch', 'w', 'ads', 'fix', 'acc', 'seen']);

  // Grace is 20 m south: point the phone there and the pulse tags her; Hedy (14 m east) is left alone
  const face = (id) => point(U.bearing(s.x, s.z, G.players.get(id).rx, G.players.get(id).rz));
  G.pose.seen = true; face('g1'); run(0.2, peopleIn);
  assert.deepEqual({ id: s.target.id, zone: s.target.zone }, { id: 'g1', zone: 'body' }); near(s.target.dist, 20, 0.1);
  outbox.length = 0; log.length = 0; G.input.fire = true; run(0.25, peopleIn); G.input.fire = false; run(0.2, peopleIn);
  const fires = sent('fire');
  assert.ok(fires.length >= 3 && fires.every((f) => f.hits.length === 1 && f.hits[0].id === 'g1' && f.hits[0].zone === 'body'), 'one body claim on Grace per trigger pull');
  assert.equal(got('hitconfirm').length, fires.length, 'the host confirmed each'); assert.equal(G.players.get('g1').hp, RULES.hp - fires.length * WEAPONS.pulse.dmg); assert.equal(G.players.get('g2').hp, RULES.hp);
  // the phone tilted at the ground still tags: out here only compass, GPS and the camera decide
  point(G.pose.yaw, -25); log.length = 0; G.input.fire = true; run(0.05, peopleIn); G.input.fire = false; run(0.2, peopleIn);
  assert.ok(got('hitconfirm').length >= 1 && got('hitconfirm').every((h) => h.to === 'g1'));
  // east: Hedy
  point(0, 0); face('g2'); run(0.2, peopleIn); assert.equal(s.target.id, 'g2');
  // the camera works and shows nobody: no claim, whatever the compass says
  G.pose.seen = false; run(0.2, peopleIn); assert.equal(s.target, null);
  outbox.length = 0; G.input.fire = true; run(0.3, peopleIn); G.input.fire = false;
  assert.ok(sent('fire').length >= 2 && sent('fire').every((f) => f.hits.length === 0), 'shots without a claim');
  // the scatter gun reaches a person with fewer pellets the further away they are
  G.pose.seen = true; G.input.swap = true; run(0.8, peopleIn);
  outbox.length = 0; G.input.fire = true; run(0.05, peopleIn); G.input.fire = false; run(0.3, peopleIn);
  const blast = sent('fire')[0];
  assert.equal(blast.w, 'scatter'); assert.ok(blast.hits.length >= 1 && blast.hits.length < WEAPONS.scatter.pellets && blast.hits.every((h) => h.id === 'g2'), `some of the pellets at 14 m (${blast.hits.length})`);

  // I walk 6 m east: I glide there and the host follows; then the fix drops and I stay put
  G.pose.fix = gps(6, -10); run(2.5, peopleIn);
  const there = arena(6, -10);
  near(s.x, there.x, 0.05); near(rec().x, there.x, 0.1);
  G.pose.fix = null; G.pose.anchor = true; run(1, peopleIn);
  near(s.x, there.x, 0.05, 'no jump to the origin when the fix drops'); assert.equal(sent('in').pop().fix, false);
  assert.ok(rec().acc >= 5, 'the host knows how good my last fix was');
  // back to raw GPS once the match is over, for the next origin
  run(70, () => { peopleIn(); return G.phase !== 'end'; });
  assert.equal(G.phase, 'end'); outbox.length = 0; G.pose.fix = gps(1, 1); G.pose.anchor = false; run(1.1);
  assert.ok(sent('in').length >= 2 && sent('in').every((q) => Object.keys(q).join() === 't,lat,lon,acc,fix,cam,find,aim' && q.fix === true));
  Host.rematch(); Net.flush(); assert.equal(G.phase, 'lobby'); assert.equal(G.origin, null);
  assert.deepEqual(misshapen, []); assert.deepEqual(left, []);
});

test('against bots alone GPS may have rested the whole match: the next one still has an origin, for a friend who comes into it', async () => {
  await hostLobby({ mode: 'ffa', mins: 1, world: 'ar', hit: 'both' }, { pose: { ...POSE, anchor: false, fix: gps(0, -10), acc: 17 } });
  Host.addBot(2); run(1.1); Host.start(); Net.flush(); run(4); assert.equal(G.phase, 'play'); assert.ok(G.origin); const x = G.self.x, z = G.self.z;
  G.pose.fix = null; G.pose.anchor = true; G.pose.last = { ...gps(0, -10), acc: 17 }; outbox.length = 0;       // sensors.js, restGps
  run(5); near(G.self.x, x, 0.01); near(G.self.z, z, 0.01); assert.ok(sent('in').every((q) => q.fix === false && q.lat === undefined), 'in the match an old place is no fix');
  run(70, () => G.phase !== 'end'); assert.equal(G.phase, 'end'); run(1.1); Host.rematch(); Net.flush(); run(0.6); Host.start(); Net.flush();
  assert.equal(G.phase, 'countdown'); assert.ok(G.origin && Math.abs(G.origin.lat - gps(0, -10).lat) < 1e-6, 'laid out by the last place known');
});

test('trying a blaster on the real host: bursts and the blade land, a tag is no end, and nothing sticks to the profile', async () => {
  resetSession({ profile: { cash: 700 } });
  const before = JSON.stringify(G.profile);
  Flow.practice = async (set) => {
    if (Host.active) Host.close(); Net.close();
    await Net.solo(); G.role = 'solo'; Host.open(set); Net.send(Client.hello()); Net.flush(); Host.start(); Net.flush();
  };
  try {
    assert.equal(await Client.tryOut('trident'), true);
    assert.deepEqual([G.tryOut, G.self.slots, G.self.weapon, G.players.size], ['trident', ['trident', 'spark'], 'trident', 4]);
    assert.ok(foes().every((v) => v.bot === 1), 'three Rookies'); run(RULES.countdown + 0.3);
    run(60, () => {                                                 // bursts until one is down, then the blade until it lands
      hands(); const s = G.self; if (!s.alive) return;
      const v = foes().sort((a, b) => U.dist2(s.x, s.z, a.rx, a.rz) - U.dist2(s.x, s.z, b.rx, b.rz))[0]; if (!v) return;
      const d = U.dist2(s.x, s.z, v.rx, v.rz); turnTo(v.rx, v.rz); walkTo(v.rx, v.rz); turnTo(v.rx, v.rz);
      if (s.weapon !== 'edge' && got('kill').some((k) => k.mine)) Client.swap(2);
      G.input.fire = s.weapon === 'edge' ? d < 2 : Math.floor(T * 4) % 2 === 0;
      return !got('damage').some((e) => e.mine && e.src === 'edge');
    });
    hands(); assert.equal(G.phase, 'play');
    assert.ok(got('shot').filter((e) => e.mine && e.w === 'trident').length >= 6); assert.ok(got('damage').some((e) => e.mine && e.src === 'edge'), 'the blade landed');
    assert.ok(got('kill').some((k) => k.mine)); assert.equal(rec().shots, sent('fire').length, 'the host let every shot through, bursts too');
    assert.deepEqual(misshapen, []);
    Host.close(); setPhase('home');
    assert.equal(G.tryOut, null); assert.equal(JSON.stringify(G.profile), before); assert.equal(got('result').length, 0);
  } finally { delete Flow.practice; }
});
