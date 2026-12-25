// The rules (client.js) and the lock (lock.js) in one match with friends: the name under the dot, the OUT sign and the tag say the same
// about who stands in my sights (SPEC 13.20). The real Client and the real Lock, a made-up finder; no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as C from '../../src/core/const.js';
import * as Arena from '../../src/core/arena.js';
import * as U from '../../src/core/util.js';
import { bus } from '../../src/core/bus.js';
import { G, resetSelf, resetMatch, setPhase } from '../../src/core/state.js';
import { DEFAULT_CFG, newProfile } from '../../src/core/store.js';
import { View } from '../../src/core/view.js';
import { Client } from '../../src/client/client.js';
import { Lock } from '../../src/render/lock.js';
import { Who } from '../../src/client/stands.js';
import { passed } from '../../src/client/sights.js';

const ORIGIN = { lat: 52, lon: 13 }, W = 844, H = 390, F = 1 / Math.tan(30 * U.DEG), P0 = F / (W / H), PX = 0.5 * H * F;
const fixAt = (x, z, acc) => { const g = U.fromArena(x, z, ORIGIN); return { lat: g.lat, lon: g.lon, acc, t: 0 }; };
const sent = [], R = { isAR: true, camera: null };
const ctx = { G, bus, C, Arena, U, R, Flow: { leave() { } }, mods: { Net: { send: (m) => sent.push(m) }, Input: { rumble() { } }, Lock }, query: new URLSearchParams('seed=7'), wall: () => Date.UTC(2026, 5, 15, 12) };
function aimAt(yaw) {
  const c = Math.cos(yaw * U.DEG), s = Math.sin(yaw * U.DEG), P = new Array(16).fill(0); P[0] = P0; P[5] = F; P[10] = -1; P[11] = -1;
  R.camera = { projectionMatrix: { elements: P }, matrixWorld: { elements: [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0, G.self.x, 1.6, G.self.z, 1] } };
}
const NOBODY = { name: '', team: 0, bot: 0, skin: 'stock', w: 'pulse', x: 0, z: 0, yaw: 0, pitch: 0, ads: false, hp: 100, alive: true, guard: false, shield: 0, over: false, energy: 3, k: 0, d: 0, a: 0, score: 0, streak: 0, lives: 0, away: false, acc: 0 };
let T = 100, folk = [], ids = 0, snapAt = 0, mine = 0;
/** folk: [{ id, at (degrees), d (metres), x, z (what their phone says; none: no fix) }]. acc: of every phone, null = nobody has a fix. */
function match({ acc = null, space = 'room', one = false, team = 0, others }) {
  if (G.phase !== 'home') setPhase('home');
  resetMatch(); G.role = 'guest'; G.meId = null; G.world = 'sim'; G.origin = null; G.paused = false;
  G.set = { mode: team ? 'team' : 'ffa', mins: 5, world: 'ar', botCount: 0, botLevel: 2, hit: 'both', space, fair: false, lives: one ? 1 : 0 };
  G.lobby = { players: [], canStart: false, why: '' }; G.cfg = { ...DEFAULT_CFG, aimAssist: false }; G.profile = { ...newProfile(), name: 'Ada' }; G.profile.cfg = G.cfg;
  G.input = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, reload: false, swap: false, gadget: null, gadgetHold: null, board: false, pause: false, touch: false, locked: false };
  G.pose = { ok: true, yaw: 0, pitch: 0, roll: 0, heading: acc ? 0 : null, fix: acc ? fixAt(0, 0, acc) : null, acc: acc || 999, camera: true, seen: false, box: null, found: null, vision: 'on', blind: false, dark: false, anchor: !acc, err: '' };
  View.w = W; View.h = H; resetSelf(); T += 60; mine = team; G.now = T; G.dt = 0;
  folk = others.map((p) => ({ alive: true, lives: one ? 1 : 0, acc, x: null, z: null, ...p })); ids = 0; snapAt = 0;
  Client.init(ctx); Lock.init(ctx);
  Client.onMessage({ t: 'welcome', id: 'me', ver: C.VERSION, set: { ...G.set }, phase: 'lobby' }); Client.onMessage({ t: 'phase', phase: 'countdown', n: 1, set: { ...G.set }, countdown: 4, origin: ORIGIN });
  aimAt(0); Lock.update(1 / 60, T);                                    // the countdown: what the last match remembers of anybody is gone
  snap(); Client.onMessage({ t: 'ev', e: [{ k: 'spawn', id: 'me', x: 0, z: 0, yaw: 0 }] }); Client.onMessage({ t: 'phase', phase: 'play', n: 1, set: { ...G.set }, countdown: 0, origin: ORIGIN });
  frames(0.1, 200); sent.length = 0;
}
function snap() {
  const row = (p) => ({ ...NOBODY, id: p.id, name: p.id.toUpperCase(), x: p.x, z: p.z, acc: p.x === null ? null : p.acc, yaw: p.yaw || 0, alive: p.alive, hp: p.alive ? 100 : 0, lives: p.lives, team: p.team || 0 });
  Client.onMessage({ t: 'snap', left: 200, players: [{ ...NOBODY, id: 'me', name: 'Ada', team: mine }, ...folk.map(row)], ents: { turrets: [], drops: [], zone: null, wave: null }, score: { 1: 0, 2: 0 } });
}
const who = (id) => folk.find((p) => p.id === id);
/** The finder has looked: it shows this one (null: nobody). same: it has not lost them since the last look. sights: false = beside the crosshair. */
function look(p, { same = true, sights = true, at = G.now } = {}) {
  const pose = G.pose; if (!p) { pose.seen = false; pose.box = null; return; }
  if (!same || !ids) ids++;
  const h = 1.7 * PX / p.d, x = W / 2 + Math.tan(U.angDiff(p.at, pose.yaw) * U.DEG) * PX;
  pose.seen = sights; pose.box = sights ? { x: x - h * 0.17, y: H / 2 - h * 0.3, w: h * 0.34, h, m: p.d, away: p.d, part: 0, id: ids, yaw: p.at, score: 0.8, cut: false, body: { x: x - h * 0.17, y: H / 2 - h * 0.3, w: h * 0.34, h } } : null;
  pose.found = { yaw: p.at, pitch: -5, hw: 4, hh: 20, at, m: p.d, part: 0, away: p.d, id: ids };
}
/** The body of the last look moves with the phone, as Vision does it every frame. */
function turned() { const b = G.pose.box; if (b) { const off = U.angDiff(b.yaw, G.pose.yaw); b.body.x = Math.abs(off) < 80 ? W / 2 + Math.tan(off * U.DEG) * PX - b.body.w / 2 : -9999 * Math.sign(-off); } }
/** ... for `secs` of play with the phone pointing at `yaw`; p: a look at them every 0.12 s. */
function frames(secs, yaw, p) {
  const n = Math.max(1, Math.round(secs * 60));
  for (let i = 0; i < n; i++) {
    T += 1 / 60; G.now = T; G.dt = 1 / 60; G.pose.yaw = yaw; if (G.pose.heading !== null) G.pose.heading = yaw;
    if (T >= snapAt) { snapAt = T + 0.1; snap(); }
    if (p && i % 7 === 0) look(p); turned();
    Client.update(1 / 60, T); aimAt(yaw); Lock.update(1 / 60, T);
    const t = G.self.target, sign = Lock.out;
    if (G.pose.seen === true) {
      assert.ok(!(sign !== null && t), `OUT stands on ${sign} and the name under the dot is ${t && t.id}`);
      assert.ok(!(t && Lock.id !== null && Lock.k > 0.5 && Lock.maybe === null && Lock.id !== t.id && !passed(G.pose.box, W)), `the plate over them says ${Lock.id}, the name under the dot ${t && t.id}`);
    }
  }
}
/** One pull of the trigger -> who the host is told was hit, at once or a moment later. */
function pull(yaw = G.pose.yaw, wait = 0.2, during = null) {
  G.self.nextFire = 0; G.self.ammo[G.self.weapon] = 30; sent.length = 0; G.input.fire = true; frames(1 / 60, yaw); G.input.fire = false; if (during) during(); frames(wait, yaw);
  return sent.filter((m) => (m.t === 'fire' || m.t === 'late') && m.hits.length).map((m) => m.hits[0].id);
}
const goesOut = (id) => { const p = who(id); p.alive = false; if (p.lives) p.lives = 0; Client.onMessage({ t: 'ev', e: [{ k: 'kill', to: id, by: 'me', src: 'pulse', head: false, mine: true }] }); snap(); };
const rested = () => frames(0.3, G.pose.yaw);
/** My shot has tagged them, as the host says it: the damage, then the tag. Actors hands the first word of it to the lock (the last test here holds that line). */
const tagged = (id) => { Client.onMessage({ t: 'ev', e: [{ k: 'dmg', to: id, by: 'me', amt: 25, hp: 0, src: 'pulse', zone: 'body' }] }); goesOut(id); };
bus.on('hitconfirm', (e) => Lock.landed(e.to, G.now, !!e.kill));

test('I swing from the one who is out to the one beside them: the first shot at them counts, in the very frame the camera shows them', () => {
  match({ others: [{ id: 'b', at: 0, d: 4 }, { id: 'c', at: 60, d: 4 }] });
  frames(0.6, 0, who('b')); goesOut('b'); frames(0.6, 0, who('b')); assert.equal(Lock.out, 'b'); assert.deepEqual(pull(0), [], 'nobody is hit through somebody who is out');
  frames(0.1, 60); frames(0.02, 60); look(who('c'), { same: false });
  assert.deepEqual(pull(60, 0.05), ['c']); assert.equal(Lock.out, null);
});

test('a shot judged a moment later goes by who the picture shows: beside the dot stands somebody who is out, and nobody else gets it', () => {
  match({ others: [{ id: 'b', at: 0, d: 4 }, { id: 'c', at: 120, d: 4 }] });
  frames(0.6, 0, who('b')); goesOut('b'); frames(0.6, 0, who('b')); look(null); frames(0.8, 0); assert.equal(Lock.out, null, 'the camera has lost them for a moment');
  assert.deepEqual(pull(0, 0.3, () => look(who('b'), { sights: false, at: T - 0.02 })), [], 'the picture of that moment shows the one who is out');
  look(null); frames(0.8, 120); assert.deepEqual(pull(120, 0.3, () => look(who('c'), { same: false, sights: false, at: T - 0.02 })), ['c'], 'and here the one who is in');
});

test('whoever was hit a moment ago and has walked on is still hit, though somebody else is out', () => {
  match({ acc: 15, others: [{ id: 'b', at: 0, d: 4, x: 0, z: 0, yaw: 90 }, { id: 'c', at: 40, d: 4, x: 0, z: 0, yaw: 220 }] });      // GPS says nothing in here; c points a phone at me
  frames(0.5, 40, who('c')); assert.deepEqual(pull(40), ['c']); look(who('b'), { same: false }); frames(0.4, 0, who('b')); goesOut('b'); frames(0.3, 0, who('b')); look(null); frames(0.2, 90);
  who('c').at = 90; who('c').yaw = 270; snap(); look(who('c'), { same: false }); frames(0.02, 90); assert.deepEqual(pull(90), ['c'], 'three metres further on: it can only be them');
});

test('I tag one friend, swing to the next and tag them two seconds later: the sign over them carries their own name, and nobody comes back in over them', () => {
  for (const later of [0, 0.4]) {                                      // later: the host's answer finds me on the way to somewhere else
    match({ others: [{ id: 'b', at: 0, d: 3 }, { id: 'c', at: 28, d: 3.2 }] });
    frames(0.6, 0, who('b')); pull(0); tagged('b'); frames(0.6, 0, who('b')); assert.equal(Lock.out, 'b'); frames(0.7, 14);
    look(who('c'), { same: false }); for (let i = 0; i < 3; i++) assert.deepEqual(pull(28, 0.1), ['c']);
    if (later) { look(null); frames(later, 90); } tagged('c'); if (later) { frames(0.3, 90); look(who('c'), { same: false }); }
    frames(0.6, 28, who('c')); assert.equal(Lock.out, 'c', `the answer ${later} s later: it is c who lies in my sights, says the sign: ${Lock.out}`);
    who('b').alive = true; Client.onMessage({ t: 'ev', e: [{ k: 'spawn', id: 'b', x: 0, z: 0, yaw: 0 }] }); snap(); frames(0.6, 28, who('c'));
    assert.equal(Lock.out, 'c'); assert.equal(Lock.id, 'c', 'b is back in, and not here');
    look(null); frames(0.2, 14); look(who('b'), { same: false }); frames(0.4, 0, who('b')); assert.equal(Lock.id, 'b'); assert.equal(Lock.out, null);
  }
});

test('a tag that was not my shot at them (a grenade, a turret, somebody else) names nobody in my sights', () => {
  match({ others: [{ id: 'b', at: 0, d: 4 }, { id: 'c', at: 120, d: 4 }, { id: 'e', at: 240, d: 4 }] });
  goesOut('b'); look(who('c')); frames(0.5, 120, who('c')); assert.equal(Lock.out, null); tagged('e'); frames(0.5, 120, who('c')); assert.equal(Lock.out, null, 'nobody knows which of them it is');
});

test('one life each, no GPS: nobody knows who it is, the one who is left can be tagged and the round ends', () => {
  match({ one: true, others: [{ id: 'b', at: 0, d: 4 }, { id: 'c', at: 120, d: 4 }] });
  goesOut('b'); look(who('c')); frames(0.4, 120, who('c')); assert.equal(Lock.maybe, 'b'); assert.equal(Lock.out, null);
  assert.deepEqual(pull(120), ['c'], 'at the first pull');
});

test('one life each: the last one left is taken for the one who is out, by the camera or by phones that are wrong: a while after the tag my shots say that it is them', () => {
  for (const acc of [null, 5]) {
    // their own phones have changed places: GPS says that b, who is out, stands where c stands
    match({ one: true, acc, space: 'yard', others: [{ id: 'b', at: 0, d: 14, x: acc ? 0 : null, z: acc ? -14 : null }, { id: 'c', at: 0, d: 14, x: acc ? 20 : null, z: acc ? 0 : null }] });
    if (!acc) frames(0.5, 0, who('b'));
    goesOut('b'); frames(0.5, 0, who('c')); assert.equal(Lock.out, 'b');
    const shots = (n) => { const got = []; for (let i = 0; i < n; i++) { got.push(...pull(0, 0.05)); frames(0.2, 0, who('c')); } return got; };
    assert.deepEqual(shots(4), [], 'the trigger still down right after it changes nothing');
    frames(2, 0, who('c')); const got = shots(8);
    assert.ok(got.length >= (acc ? 2 : 8) && got.every((id) => id === 'c'), 'acc ' + acc + ': ' + got.join());      // their name was a guess: from the first shot; the phones said it: after a second and a half of shots
    frames(1, 0, who('c')); assert.equal(Lock.out, null);
  }
});

test('two or three opponents, and the first name was the wrong one: whoever goes on playing is hit again within two seconds, carries no OUT from then on, and keeps their hits when the other one is back', () => {
  for (const [space, acc, d] of [['room', null, 4], ['room', 15, 4], ['yard', 15, 12], ['field', null, 25]]) for (const one of [false, true]) for (const mine of [true, false]) for (const n of [2, 3]) {
    const kind = `${n} opponents, ${space}, GPS ${acc}, ${one ? 'one life' : 'they come back'}, ${mine ? 'my tag' : 'the tag of somebody else'}`, here = acc ? { x: 0, z: 0 } : {};      // their phones say nothing about who stands where
    match({ acc, space, one, others: [{ id: 'b', at: 0, d, ...here }, { id: 'c', at: 40, d, ...here }, { id: 'e', at: 80, d, ...here }].slice(0, n) });
    frames(0.4, 0, who('b')); const [name] = pull(0, 0.1); assert.ok(name, kind);
    if (name === 'b') { who('b').at = 40; who('c').at = 0; } const p = folk.find((q) => q.at === 0);                 // whoever stands in front of me goes by the name of somebody else
    if (mine) tagged(name); else goesOut(name);
    const t0 = T; let next = null; while (next === null && T - t0 < 3.9) { frames(0.15, 0, p); next = pull(0, 0.05)[0] || null; }
    assert.ok(next !== null && T - t0 < (n > 2 ? 1.2 : 2.1), `${kind}: the next hit on them after ${(T - t0).toFixed(1)} s`);
    for (let i = 0; i < 12; i++) { frames(0.1, 0, p); assert.equal(Lock.out, null, `${kind}: OUT over somebody who is in`); assert.deepEqual(pull(0, 0.05), [next], kind); }
    if (one) continue;
    who(name).alive = true; Client.onMessage({ t: 'ev', e: [{ k: 'spawn', id: name, x: 0, z: 0, yaw: 0 }] }); snap();
    for (let i = 0; i < 12; i++) { frames(0.1, 0, p); assert.deepEqual(pull(0, 0.05), [next], `${kind}: ${name} is back in, and not here`); }
  }
});

test('teams, one opponent left: a look at my team-mate, or shots at them, take nothing from the shots at that opponent', () => {
  for (const acc of [null, 15]) for (const shots of [0, 3]) {
    const x = (at) => (acc ? 4 * Math.sin(at * U.DEG) : null), z = (at) => (acc ? -4 * Math.cos(at * U.DEG) : null);
    match({ acc, one: true, team: 1, others: [{ id: 'mate', at: 0, d: 4, team: 1, x: x(0), z: z(0), yaw: 90 }, { id: 'b', at: 120, d: 4, team: 2, x: x(120), z: z(120), yaw: 300 }, { id: 'c', at: 60, d: 4, team: 2, x: x(60), z: z(60), yaw: 240 }] });
    goesOut('b'); frames(10, 200); look(who('mate')); frames(0.5, 0, who('mate')); for (let i = 0; i < shots; i++) pull(0, 0.1); look(null); frames(0.2, 30);
    look(who('c'), { same: false }); for (let i = 0; i < 6; i++) assert.deepEqual(pull(60, 0.1), ['c'], `pull ${i + 1} at the one who is left, my phones say ${acc} m, ${shots} shots into my mate before`);
  }
});

test('teams, two opponents: whom I have only looked at is remembered, so a swing to the one beside them is a swing to somebody else', () => {
  match({ team: 1, others: [{ id: 'mate', at: 200, d: 4, team: 1 }, { id: 'b', at: 0, d: 4, team: 2 }, { id: 'c', at: 60, d: 4, team: 2 }] });
  look(who('b')); frames(0.5, 0, who('b')); const first = G.self.target.id; look(null); frames(0.2, 30); look(who('c'), { same: false }); const [next] = pull(60, 0.1);
  assert.ok(next && next !== first, `${first}, then ${next}`);
});

test('a slow phone, the trigger held, a swing from one friend to the other: until the next look the shots go where the phone points, and what stands on the first one stays there', () => {
  for (const [space, acc, d] of [['field', 5, 20], ['room', null, 4]]) {
    const at = (a) => (acc ? { x: Math.sin(a * U.DEG) * d, z: -Math.cos(a * U.DEG) * d } : {});
    match({ acc, space, others: [{ id: 'b', at: 0, d, ...at(0) }, { id: 'c', at: 40, d, ...at(40) }] });
    look(who('b')); frames(0.4, 0); const [first] = pull(0, 0.05), next = first === 'b' ? 'c' : 'b'; assert.equal(Lock.id, first);
    const box = G.pose.box, got = []; for (let i = 0; i < 4; i++) got.push(...pull(40, 0.05)); assert.equal(G.pose.box, box, 'no look since');
    assert.deepEqual(got, [next, next, next, next], `${space}: the phone points at the other one`); assert.ok(Lock.id === first, `${space}: the plate over the first one says ${Lock.id}`);
    tagged(next); frames(0.1, 40); look(who('b'), { same: true }); frames(0.4, 0, who('b')); assert.equal(Lock.out, null, `${space}: whoever I left is not the one my last shot tagged`); assert.deepEqual(pull(0), [first]);
    look(who('c'), { same: false }); frames(0.3, 40, who('c')); assert.equal(Lock.out, next);
  }
});

test('a passer-by carries no OUT sign: nobody\'s phone is there', () => {
  match({ acc: 4, space: 'field', others: [{ id: 'b', at: 90, d: 25, x: 25, z: 0 }, { id: 'c', at: 180, d: 40, x: 0, z: 40 }] });
  goesOut('b'); frames(0.6, 0, { at: 0, d: 20 }); assert.equal(Lock.out, null); assert.deepEqual(pull(0), [], 'and gets no tag for anybody');
});

test('friends who move, swing and shoot for a while: never two answers to who it is', () => {
  let seed = 9; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }, nrm = () => Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.2832 * rnd());
  for (const [space, acc, far] of [['room', null, 4], ['room', 15, 4], ['yard', 8, 11], ['field', 4, 25]]) for (let round = 0; round < 12; round++) {
    const s = (acc || 0) / 1.5, others = ['b', 'c', 'e'].slice(0, 2 + round % 2).map((id, i) => ({ id, at: rnd() * 90 + 110 * i, d: far * (0.6 + 0.8 * rnd()) }));
    for (const p of others) if (acc) { p.x = Math.sin(p.at * U.DEG) * p.d + s * nrm(); p.z = -Math.cos(p.at * U.DEG) * p.d + s * nrm(); }
    match({ acc, space, one: round % 3 === 2, others });
    for (let leg = 0; leg < 6; leg++) {
      const p = folk[Math.floor(rnd() * folk.length)]; look(null); frames(0.15, p.at + 40); look(p, { same: false }); G.input.fire = leg % 2 === 0; sent.length = 0; frames(0.5, p.at, p); G.input.fire = false;
      if (Lock.out !== null) { const last = sent.filter((m) => m.hits && m.hits.length).pop(); if (last) { sent.length = 0; frames(0.2, p.at, p); assert.equal(sent.filter((m) => m.hits && m.hits.length).length, 0, 'no tag while OUT stands there'); } }
      if (leg === 1) goesOut('b'); if (leg === 4 && round % 3 !== 2) { who('b').alive = true; snap(); }
    }
  }
});

test('what the looks see beside the dot changes no answer about whoever is under it', () => {
  // the same evening twice: with nobody followed beside the dot, and with everybody followed there and asked about. The one I aim at is judged by what I have seen under the dot, or a mistake beside it would take my shots and the sign with it
  for (const [space, acc, far] of [['room', null, 4], ['room', 15, 4], ['yard', 5, 11], ['field', 4, 25]]) { let marks = 0; for (let round = 0; round < 15; round++) {
    const told = [];
    for (const more of [false, true]) {
      let seed = 77 + round; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
      const others = ['b', 'c', 'e'].slice(0, 2 + round % 2).map((id, i) => ({ id, at: -20 + 20 * i, d: far * (0.7 + 0.6 * rnd()) })); for (const p of others) if (acc) { p.x = Math.sin(p.at * U.DEG) * p.d + (rnd() - 0.5) * acc; p.z = -Math.cos(p.at * U.DEG) * p.d + (rnd() - 0.5) * acc; }
      match({ acc, space, others }); Who.clear(); const t0 = G.now, said = [], num = others.map((p, i) => i + 1), list = others.map((p, i) => ({ on: true, id: i + 1, yaw: p.at, away: p.d, m: p.d, part: 0, at: t0, who: null })); let top = others.length, aim = 0;
      for (let k = 1; k < 120; k++) {
        const now = t0 + k * 0.12; G.now = now; for (const [i, p] of others.entries()) { p.at += (rnd() - 0.5) * 3; if (rnd() < 0.05) num[i] = ++top; const q = list[i]; q.id = rnd() < 0.04 ? 500 + k : num[i]; q.yaw = p.at; q.at = now; }
        if (rnd() < 0.12) aim = Math.floor(rnd() * others.length); const r = rnd(), gone = G.players.get(others[Math.floor(rnd() * others.length)].id); if (r < 0.05 && gone.alive !== false) { gone.alive = false; gone.diedAt = now; } else if (r > 0.96) gone.alive = true;
        G.pose.others = more ? list : []; if (more) for (const o of list) if (o.id !== num[aim]) { o.who = Who.beside(o); if (o.who !== null) marks++; }
        const s = { ...list[aim], id: num[aim] }; said.push([k, Who.ask(s, s.yaw, s.away, now), Who.out, Who.maybe, Who.gone].join());
        if (k % 9 === 0) { const p = G.players.get(others[aim].id); if (p.alive !== false) Who.remember(p.id, s, s.yaw, s.away, now); }
      }
      told.push(said);
    }
    assert.deepEqual(told[1], told[0], `${space}, GPS ${acc}, round ${round}`);
  } assert.ok(marks > 0, `${space}, GPS ${acc}: somebody beside the dot was named`); }
});

test('Actors hands every hit of mine on a friend to the lock, and says whether it was the tag', () => {
  assert.match(readFileSync(new URL('../../src/render/actors.js', import.meta.url), 'utf8'), /a\.kind === K_MARK && \(e\.kill \|\| a\.p\.alive !== false\)\) Lock\.landed\(a\.p\.id, S\.time, !!e\.kill\);/);
});
