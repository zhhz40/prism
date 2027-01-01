// Who is alone (SPEC 6.3.1): practice, and a match of his own in which nobody else is. There the bots follow the player, know his real room and so on; as soon as a friend is
// in the list they are what they always were with friends. Real host, real bots, no page.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Host } from '../../src/host/host.js';
import { Bots } from '../../src/host/bots.js';
import { GROW, formKey } from '../../src/core/form.js';
import { BOT_LEVELS, RULES, TICK_HZ, VERSION } from '../../src/core/const.js';
import * as U from '../../src/core/util.js';
import { fakeRoom, KITCHEN, ROBE, SOFA, WALLS } from './fakeroom.mjs';

const STEP = 1 / TICK_HZ, H = Host.H, HOME = [...WALLS, ROBE, SOFA], from = (p, q) => U.bearing(p.x, p.z, q.x, q.z), dist = (p, q) => Math.hypot(p.x - q.x, p.z - q.z);
/** A lobby of this phone: levels = one bot each. T.join(id) and T.leave(id) are a friend, T.mute(id) one whose phone has gone quiet. */
function lobby({ role = 'host', mode = 'ffa', world = 'ar', space = 'yard', lives = 0, levels = [2, 2, 2], seed = '1', room = null, forms, mins = 30 } = {}) {
  if (Host.active) Host.close(); const friends = new Set(), T = { t: 100, events: [], msgs: [], api: null, look: () => 0, room: room && fakeRoom(room, () => H.players.get('host') || { x: 0, z: 0 }) };
  const Net = { role, id: 'host', toAll(m) { T.msgs.push(m); if (m.t === 'ev') for (const e of m.e) T.events.push({ ...e, at: H.now }); }, to() {} };
  Host.init({ G: { paused: false }, mods: { Net, Bots: { ...Bots, init(c, api) { T.api = api; Bots.init(c, api); } }, Room: T.room }, query: new URLSearchParams('seed=' + seed) });
  Host.open({ mode, world, space, mins, lives, hit: 'both', botCount: levels.length, botLevel: levels[0] || 2, form: forms });
  const hello = (id) => Host.onMessage(id, { t: 'hello', pid: 'pid-' + id + '-x', name: id, ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 9 }), at = (id) => (id === 'host' ? 0 : 1.5);
  hello('host'); if (role === 'host') for (const l of levels) Host.addBot(l);
  T.p = (id) => H.players.get(id); T.bots = () => [...H.players.values()].filter((p) => p.bot && !p.perk);
  T.join = (id) => { friends.add(id); hello(id); }; T.leave = (id) => { friends.delete(id); Host.onMessage(id, { t: 'bye' }); }; T.mute = (id) => friends.delete(id);
  T.run = (secs, every) => { for (let i = 0; i < Math.round(secs * TICK_HZ); i++) { for (const id of ['host', ...friends]) if (T.p(id)) Host.onMessage(id, { t: 'in', x: at(id), z: 0, yaw: U.wrap360(T.look(T.t, id)), pitch: 0, w: 'pulse', ads: false, fix: true, acc: 5, lat: 52, lon: 13 + at(id) * 1.46e-5 }); T.t += STEP; Host.update(T.t); if (every) every(H.now); } return T; };
  T.full = () => { for (const p of H.players.values()) if (!p.bot && p.alive) p.hp = RULES.hp; }; T.play = () => { T.run(0.2); assert.ok(Host.start()); T.run(H.playAt - H.now + 0.2); assert.equal(H.phase, 'play'); return T; };
  T.tag = (b) => { b.guardUntil = 0; b.hp = 0.5; Host.onMessage('host', { t: 'fire', w: 'pulse', yaw: from(T.p('host'), b), pitch: 0, hits: [{ id: b.id, zone: 'body', dist: dist(b, T.p('host')) }] }); return T; };
  T.run(0.1); return T;
}
/** Everything about the bots that goes by who is here. friend: is one here? */
function judge(T, friend, say) {
  assert.equal(Host.alone(), !friend, say + ': alone'); assert.equal(!!H.form, !friend, say + ': the skill follows him');
  for (const b of T.bots()) { if (!b.alive || b.away) continue; const a = b.ai; if (friend) { assert.ok(a.lvl === BOT_LEVELS[b.bot] && a.q === 0, say + ': the row of the table itself'); assert.equal(a.holdUntil, 0); } else assert.ok(a.q > 0 && Math.abs(a.q - b.bot) <= 1, say + ': as good as the match has made him, ' + a.q); }
}

test('alone is practice, or a match of his own nobody else is in; a friend who is away for a moment is still here, one who has gone is not, and bots are nobody', () => {
  assert.equal(lobby({ role: 'solo' }) && Host.alone(), true); const T = lobby(); assert.equal(Host.alone(), true); assert.equal(T.api.alone(), true, 'the bots are told the same');
  T.join('ann'); assert.equal(Host.alone(), false); T.leave('ann'); assert.equal(Host.alone(), true); T.join('ann'); T.play(); assert.equal(Host.alone(), false);
  T.mute('ann'); T.run(20, () => T.full()); assert.equal(T.p('ann').away, true); assert.equal(Host.alone(), false, 'away for a moment'); T.run(60, () => T.full()); assert.equal(T.p('ann'), undefined); assert.equal(Host.alone(), true, 'gone for good');
});
test('a match of his own without friends has the bots of practice: they follow him, are back sooner, do not see through smoke; each starts at his own skill', () => {
  const T = lobby({ levels: [1, 3] }).play(), [a, b] = T.bots(); T.run(3, () => T.full()); judge(T, false, 'alone'); assert.ok(b.ai.q > a.ai.q + 0.9, `a Rookie ${a.ai.q} and an Elite ${b.ai.q}`);
  const was = [a.ai.q, b.ai.q]; T.tag(a); assert.equal(a.alive, false); assert.ok(a.respawnAt - a.downAt < RULES.respawn); T.run(0.2); assert.ok(b.ai.q > was[1], 'and both get better');
  const me = T.p('host'); me.energy = 5; me.gadgetAt = 0; Host.onMessage('host', { t: 'use', g: 'nade', x: 0, z: -4, yaw: 0, pitch: 0 }); b.x = 6; b.z = 6; T.events.length = 0; for (let i = 0; i < 60 && !T.events.some((e) => e.k === 'boom'); i++) T.run(STEP); b.x = 0; b.z = -8; assert.equal(T.api.canSee(b, me), false);
});
test('with a friend from the start the bots are what was picked, are back like everybody, and nothing else of it runs; nor in Last Stand', () => {
  const T = lobby({ levels: [1, 3] }); T.join('ann'); T.play(); T.run(3, () => T.full()); judge(T, true, 'with a friend'); const [a, b] = T.bots(); T.tag(a); assert.ok(Math.abs(a.respawnAt - a.downAt - RULES.respawn) < 1e-9);
  const me = T.p('host'); me.energy = 5; me.gadgetAt = 0; Host.onMessage('host', { t: 'use', g: 'nade', x: 0, z: -4, yaw: 0, pitch: 0 }); b.x = 6; b.z = 6; T.events.length = 0; for (let i = 0; i < 60 && !T.events.some((e) => e.k === 'boom'); i++) T.run(STEP); b.x = 0; b.z = -8; assert.equal(T.api.canSee(b, me), true);
  const W = lobby({ mode: 'horde', levels: [] }).play(); W.run(12, () => W.full()); assert.equal(H.form, null); assert.ok(W.bots().length > 0); for (const q of W.bots()) assert.equal(q.ai.q, 0);
});
test('a friend comes and goes in the middle of a match: the bots change over at once, nobody jumps, nobody is stuck', () => {
  for (const [world, seed] of [['ar', '1'], ['ar', '2'], ['ar', '3'], ['sim', '1']]) {
    const T = lobby({ world, seed, levels: [1, 2, 3, 2] }).play(), was = new Map(); let far = 0, still = new Map(), most = 0, shots = 0;
    const each = () => { T.full(); for (const e of T.events.splice(0)) if (e.k === 'shot' && e.by !== 'host' && e.by !== 'ann') shots++; for (const b of T.bots()) { const q = was.get(b.id); if (q && b.alive && q.up) far = Math.max(far, dist(q, b)); const moved = !q || !b.alive || dist(q, b) > 0.002; still.set(b.id, moved ? 0 : (still.get(b.id) || 0) + STEP); most = Math.max(most, still.get(b.id)); was.set(b.id, { x: b.x, z: b.z, up: b.alive }); } };
    T.run(12, each); T.tag(T.bots()[0]); T.run(8, each); judge(T, false, 'before'); const q = H.form.q;
    T.join('ann'); assert.equal(H.form, null, 'at once'); T.run(STEP, each); judge(T, true, 'the very next step'); shots = 0; T.run(15, each); judge(T, true, 'with her'); assert.ok(shots > 5, 'they go on');
    T.leave('ann'); assert.ok(H.form && Math.abs(H.form.q - (H.form.level + (q - H.form.level) * GROW.keep)) < 0.006, 'as good as he had made them'); T.run(STEP, each); judge(T, false, 'gone, the next step'); shots = 0; T.run(15, each); judge(T, false, 'after'); assert.ok(shots > 5, 'they go on');
    assert.ok(far < 0.5, `${world}: at most ${far.toFixed(2)} m in one step`); assert.ok(most < 8, `${world}: still for ${most.toFixed(1)} s`);
  }
});
test('the same in the countdown and in the lobby: at "Go" everybody is what he should be, and has a place', () => {
  for (const seed of ['1', '3', '5', '7']) for (const room of [null, HOME, KITCHEN]) for (const [first, then] of [['join', 'stay'], ['here', 'leave']]) {
    const T = lobby({ seed, room, space: 'room', levels: [2, 2, 2, 2] }); if (first === 'here') T.join('ann'); T.run(0.2); assert.ok(Host.start()); T.run(1.5); if (first === 'join') T.join('ann'); else T.leave('ann'); T.run(H.playAt - H.now + STEP); assert.equal(H.phase, 'play'); T.run(2, () => T.full());
    judge(T, then === 'stay', 'countdown, ' + first); if (then === 'stay') for (const b of T.bots()) assert.equal(b.away, false, 'nobody waits outside a room that counts no more'); else if (room) for (const b of T.bots()) assert.ok(b.away || !T.room.inside(b.x, b.z, 0.05), 'in a wall');
  }
  const T = lobby(); T.join('ann'); T.run(1); T.leave('ann'); T.run(1); T.play(); T.run(1); judge(T, false, 'she left the lobby'); const S = lobby(); S.run(1); S.join('ann'); S.play(); S.run(1); judge(S, true, 'she came into the lobby');
});
test('alone he plays in his real room also in a match of his own; with a friend nobody knows her room and the bots go by none; when she has gone, whoever stands in a wall is out of it at once', () => {
  for (const seed of ['1', '2', '3']) {
    const T = lobby({ room: HOME, space: 'room', seed, levels: [2, 2, 3] }).play(); T.look = (t) => t * 25; let wall = 0; const look = () => { T.full(); for (const b of T.bots()) if (b.alive && !b.away && T.room.inside(b.x, b.z, 0.05)) wall++; };
    T.run(20, look); assert.equal(wall, 0, 'alone nobody stands in a wall'); T.join('ann'); T.run(20, look); for (const b of T.bots()) assert.ok(!b.away, 'with her nobody waits outside');
    T.bots().forEach((b, i) => { b.x = 1.8; b.z = -2.9 - i * 0.02; }); T.leave('ann'); T.run(0.3); wall = 0; const out = new Map(); let most = 0; T.run(25, () => { look(); for (const b of T.bots()) { out.set(b.id, b.away ? (out.get(b.id) || 0) + STEP : 0); most = Math.max(most, out.get(b.id)); } }); assert.equal(wall, 0, 'she has gone: nobody is left in a wall'); assert.ok(most < 6, `out for ${most.toFixed(1)} s`);
  }
});
test('the 3-2-1 waits for the look round the floor when he is alone, in a match of his own too, and never with a friend', () => {
  for (const [role, friend, waits] of [['solo', false, true], ['host', false, true], ['host', true, false]]) {
    const T = lobby({ role, room: HOME, space: 'room' }); T.room.hold = true; if (friend) T.join('ann'); T.run(0.2); assert.ok(Host.start()); T.run(H.playAt - H.now + 1); assert.equal(H.phase, waits ? 'countdown' : 'play', role + (friend ? ' with a friend' : '')); if (!waits) continue; T.room.hold = false; T.run(H.playAt - H.now + STEP); assert.equal(H.phase, 'play');
  }
  const T = lobby({ room: HOME, space: 'room' }); T.room.hold = true; assert.ok(Host.start()); T.run(3); T.join('ann'); T.run(H.playAt - H.now + STEP); assert.equal(H.phase, 'play', 'somebody came: no more waiting');
});
test('what the last match came to is looked up when a match starts, by what is set then: world, skill and lives', () => {
  const forms = { [formKey({ mode: 'ffa', world: 'ar', lives: 0 }, 2)]: 0.5, [formKey({ mode: 'ffa', world: 'ar', lives: 0 }, 1)]: -0.25 }; const T = lobby({ forms }); T.play(); assert.ok(Math.abs(H.form.q - (2 + 0.5 * GROW.keep)) < 1e-9);
  const S = lobby({ forms, levels: [2] }); Host.removeBot(); Host.addBot(1); S.play(); assert.ok(Math.abs(H.form.q - (1 - 0.25 * GROW.keep)) < 1e-9); for (const bad of [null, 7, 'x', [], { ar2: 'x' }, { ar2: NaN }]) { lobby({ forms: bad }).play(); assert.equal(H.form.q, 2); }
});
