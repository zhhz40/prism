// Real cover out of doors: a farm yard with a wall round it, seen from the veranda (test/unit/yardmatch.mjs). Whatever play space was picked, bots stand where one can stand: inside the yard, not
// behind its wall, and nobody has to wait for one who can never come out.
import test from 'node:test';
import assert from 'node:assert/strict';
import { yardMatch, wander, YARD } from './yardmatch.mjs';
import { fakeRoom } from './fakeroom.mjs';
import { DEG } from './roomscene.mjs';
import { SPACES, spaceSeen, spaceLook, TICK_HZ } from '../../src/core/const.js';

/** The player looks over his yard for p seconds, then at the house behind him for p seconds, and so on. */
const turning = (p) => (t) => { const h = (t - 100) / p % 2 >= 1; return [(h ? 180 : 0) + 20 * Math.sin(t * 0.7), h ? 4 : -7]; };
/** secs of a match after the first `settle` -> { far: metres, behind: share of the bots' time wholly behind something real, most: s one of them was at a stretch, none: s without one to be seen at a stretch, alone: the share of the time, hits, through: hits he took, those of them from bots wholly behind something } */
async function watch(T, secs, settle = 6, go = wander) {
  const run = new Map(), W = { far: 0, behind: 0, most: 0, none: 0 }; let n = 0, gone = 0, all = 0, alone = 0, ev = 0; W.through = W.hits = 0; await T.start(go); const from = T.t + settle, last = new Map();
  await T.run(settle + secs, go, () => {
    const me = T.me(); me.hp = 100; me.alive = true; for (const b of T.bots()) last.set(b.id, T.true(b)); for (; ev < T.events.length; ev++) { const e = T.events[ev]; if (T.t >= from && e.k === 'dmg' && e.to === 'host' && last.has(e.by)) { W.hits++; if (!last.get(e.by)) W.through++; } }
    if (T.t < from) return; let there = 0;
    for (const b of T.bots()) { if (!b.alive) continue; n++; const no = b.away || T.true(b) === 0, s = no ? (run.get(b.id) || 0) + 1 / TICK_HZ : 0; run.set(b.id, s); W.most = Math.max(W.most, s); if (no) W.behind++; else there++; if (!b.away) W.far = Math.max(W.far, Math.hypot(b.x - me.x, b.z - me.z)); }
    gone = there || !T.bots().some((b) => b.alive) ? 0 : gone + 1 / TICK_HZ; W.none = Math.max(W.none, gone); all++; if (gone) alone++;
  });
  W.behind /= Math.max(1, n); W.alone = alone / Math.max(1, all); return W;
}
test('a field was picked and the camera sees a yard: the bots come as near as in a yard and fight inside its wall, from the ground and from a veranda', async () => {
  for (const up of [0, 0.35]) for (const mode of ['ffa', 'horde']) {
    const T = yardMatch({ space: 'field', mode, up, bots: mode === 'horde' ? 0 : 3, seed: 'afield' }), W = await watch(T, 24), told = `${up} m, ${mode}: ` + JSON.stringify(W);
    assert.equal(T.H.space, SPACES.yard, told); assert.ok(W.far < 17.5, told); assert.ok(W.behind < 0.35, told); assert.ok(W.most < 16, told); assert.ok(W.none < 3, told);
  }
});
test('one bot, a field picked: the player is not left alone in his yard for long', async () => {
  for (const [seed, up] of [['afield', 0], ['afield', 0.35], ['broom', 0]]) {
    const T = yardMatch({ space: seed.slice(1), mode: 'ffa', up, bots: 1, seed }), W = await watch(T, 45, 0), told = `${seed}, ${up} m: ` + JSON.stringify(W); assert.ok(W.none < 9, told); assert.ok(W.behind < 0.25, told);
  }
});
test('from a veranda, over a yard that is not level: nobody who stands in the open is hidden, and the wall under the open sky hides', async () => {
  for (const up of [0.2, 0.45]) {
    const T = yardMatch({ space: 'yard', mode: 'ffa', up, seed: 'steps', boxes: [...YARD, [-30, 30, 0, up, -1.6, 2.2], [-9, 7, 0, 0.15, -10, -6.5]] }); await T.start(wander); let open = 0, gone = 0, over = 0, wall = 0;
    await T.run(24, wander, () => {
      T.me().hp = 100; T.me().alive = true; if (!T.R.ready) return; const at = (deg, d) => ({ x: Math.sin((T.yaw + deg) * DEG) * d, z: -Math.cos((T.yaw + deg) * DEG) * d });
      for (const deg of [-24, -12, 0, 12, 24]) { for (const d of [4, 7, 10]) { const b = at(deg, d); if (T.true(b) === 1) { open++; if (T.R.share(b) < 0.4) gone++; } } const f = at(deg, 32); if (T.true(f) === 0) { wall++; if (T.R.share(f) > 0.4) over++; } }
    });
    const told = `${up} m: ${gone} of ${open} in the open gone, ${over} of ${wall} behind the wall shown`; assert.ok(open > 1000 && wall > 300, told); assert.ok(gone < open * 0.01, told); assert.ok(over < wall * 0.1, told);
  }
});
test('a house at his back that he never looks at: a bot who was put there does not stay in it', async () => {
  for (const seed of ['aroom', 'croom', 'droom']) { const T = yardMatch({ space: 'room', mode: 'ffa', up: 0.35, seed }), W = await watch(T, 36); assert.ok(W.most < 16, seed + JSON.stringify(W)); assert.ok(W.behind < 0.35, seed + JSON.stringify(W)); }      // whatever he does there meanwhile: to and fro at its edge, or shifting because he was stuck
});
test('two steps from a wall and never a look at the floor: who is far behind the wall is hidden and does not shoot, and nobody waits for him for long', async () => {
  const T = yardMatch({ space: 'field', mode: 'ffa', up: 0, boxes: [[-30, 30, 0, 3.2, -1.9, -1.5]], seed: 'b', held: true }), go = (t) => [12 * Math.sin(t * 0.4), -4 + 2 * Math.sin(t)], run = new Map(); let hid = 0, most = 0, none = 0, gone = 0; await T.start(go);
  await T.run(40, go, () => {
    const me = T.me(); me.hp = 100; me.alive = true; assert.equal(T.R.mapped, false); let met = 0; for (const b of T.bots()) { if (!b.alive || b.away) continue; const no = T.R.ready && !T.R.meets(b.x, b.z), s = no ? (run.get(b.id) || 0) + 1 / TICK_HZ : 0; run.set(b.id, s); most = Math.max(most, s); if (no) { hid++; assert.ok(Math.hypot(b.x - me.x, b.z - me.z) > 4, 'nobody near'); } else met++; }
    gone = met ? 0 : gone + 1 / TICK_HZ; none = Math.max(none, gone);
  });
  assert.ok(hid > 60, 'hidden at times: ' + hid); assert.ok(most < 30, most + ' s behind it at a stretch, the walk from the far end of the field in it'); assert.ok(none < 3, none + ' s without anybody');
});
test('a match made for friends and nobody has come: the bots know the yard as they do in practice, and forget it when a friend is in', async () => {
  const T = yardMatch({ role: 'host', space: 'field', mode: 'ffa', up: 0.35, bots: 1, seed: 'afield' }), W = await watch(T, 40), told = JSON.stringify(W);
  assert.equal(T.H.space, SPACES.yard, told); assert.ok(W.far < 17.5, told); assert.ok(W.alone < 0.12, told); assert.ok(W.none < 4, told); assert.ok(W.through <= W.hits * 0.05, told);
  T.friend('g1'); await T.run(1, wander); assert.equal(T.H.space, SPACES.field, 'his yard is another one'); T.friend('g1', true); await T.run(2, wander); assert.equal(T.H.space, SPACES.yard, 'he has gone home: as before');
});
test('he looks at his house for a while and back over the yard: nobody has moved, so the yard is as it was, and the bots stay in it', async () => {
  for (const [p, seed] of [[8, 'six'], [20, 'five'], [20, 'b']]) {
    const T = yardMatch({ space: 'field', mode: 'ffa', up: 0.35, bots: 1, seed }), W = await watch(T, 80, 8, turning(p)), told = `${p} s, ${seed}: ` + JSON.stringify(W);
    assert.equal(T.H.space, SPACES.yard, told); assert.ok(W.alone < 0.12, told); assert.ok(W.none < 9, told); assert.ok(W.through <= W.hits * 0.06, told);
  }
});
test('a wall one step before him, no metres and no look back for a minute: the only bot does not stay behind it, he comes round to where nobody has seen a wall', async () => {
  for (const seed of ['4', '5', '6']) {
    const T = yardMatch({ space: 'field', mode: 'ffa', up: 0, bots: 1, seed, boxes: [[-20, 20, 0, 3, -1.3, -1], [-20, 20, 0, 2, 14, 14.3]] }), W = await watch(T, 60, 20, (t) => [28 * Math.sin(t * 0.7), -5 + 4 * Math.sin(t * 0.5)]), told = seed + JSON.stringify(W);
    assert.ok(W.alone < 0.5, told); assert.ok(W.none < 25, told);
  }
});
test('two seconds of steps without GPS in a yard he has looked round: a rough idea of where its walls are is better than none, so it stays until he has looked at the floor again', async () => {
  let hits = 0, through = 0; const level = (t) => [70 * Math.sin((t - 100) * 0.5), 10];      // held a little up: no look says how far things are
  for (const seed of ['3', 'b', 'six']) {
    const T = yardMatch({ space: 'yard', bots: 3, seed }); await T.start(wander); await T.run(14, wander); assert.equal(T.R.mapped, true); T.pose.steps = true; await T.run(2, level); T.pose.steps = false;
    assert.equal(T.R.mapped, true, seed + ': the host still knows where bots can stand'); assert.equal(T.R.debug().stale, true); const last = new Map(); let ev = T.events.length;
    await T.run(24, level, () => { const me = T.me(); me.hp = 100; me.alive = true; assert.equal(T.R.mapped, true, seed); for (const b of T.bots()) last.set(b.id, b.away ? 1 : T.true(b)); for (; ev < T.events.length; ev++) { const e = T.events[ev]; if (e.k === 'dmg' && e.to === 'host' && last.has(e.by)) { hits++; if (!last.get(e.by)) through++; } } });
    await T.run(3, () => [0, -34]); assert.equal(T.R.debug().stale, false, 'a look at the floor, and it is known anew'); assert.equal(T.R.mapped, true);
  }
  assert.ok(hits > 60 && through <= hits * 0.04, `${through} of ${hits} hits from behind the wall`);
});
test('open country stays as big as it was picked', async () => {
  const T = yardMatch({ space: 'field', mode: 'ffa', up: 0, boxes: YARD.slice(0, 2), seed: 'open' }); await T.start(wander); await T.run(12, wander, () => { T.me().hp = 100; T.me().alive = true; }); assert.equal(T.R.plan.reach, Infinity); assert.equal(T.H.space, SPACES.field);
});
test('how big it is here: never more than was picked, and not to and fro between two', () => {
  const at = (pick, reach, was) => spaceSeen({ space: pick }, reach, was && SPACES[was]).id;
  assert.equal(at('field', Infinity), 'field'); assert.equal(at('field', 13), 'yard'); assert.equal(at('field', 3), 'room'); assert.equal(at('yard', 40), 'yard'); assert.equal(at('room', 40), 'room');
  const edge = SPACES.field.open; assert.equal(at('field', edge * 0.95, 'yard'), 'yard'); assert.equal(at('field', edge * 0.95, 'field'), 'field'); assert.equal(at('field', edge * 0.8, 'field'), 'yard'); assert.ok(spaceLook(SPACES.yard) > edge && spaceLook(SPACES.room) > SPACES.yard.open);
});
test('the plan knows how far it goes here, and which way round the camera has looked', () => {
  const R = fakeRoom([[-60, 60, 0, 2.2, -60, -14], [-60, -14, 0, 2.2, -60, 60], [14, 60, 0, 2.2, -60, 60], [-60, 60, 0, 2.2, 14, 60]]), had = R.along, half = (x, z) => z < 0;      // looked at: what is before him
  R.along = (ux, uz, max, out) => { if (half(ux, uz)) return had(ux, uz, max, out); out[0] = max; out[1] = out[2] = Infinity; return out; }; R.beyond = half; const hid = R.hideFrom; R.hideFrom = (d) => (half(d[0], d[2]) ? hid(d) : Infinity);
  for (let i = 0; i < 12; i++) R.plan.tick(60, 5, 30); const P = R.plan; assert.ok(P.reach > 13 && P.reach < 20, 'reach ' + P.reach);
  assert.equal(P.side(0, -9), 0); assert.ok(P.side(9, 6) < 0, 'back to the left'); assert.ok(P.side(-9, 6) > 0, 'back to the right'); assert.ok(Math.abs(P.side(0.5, 9)) > 1.3);
  assert.ok(P.lost(0, 28)); assert.ok(!P.lost(0, 9)); assert.ok(!P.lost(0, -28), 'there he is stopped by what is seen'); const o = [0, 0]; assert.ok(P.spot(1, 20, 5, o, () => false)); assert.ok(Math.hypot(...o) < 20, 'not farther than it goes elsewhere: ' + o); assert.ok(P.spot(1, 20, 5, o, () => false, true)); assert.ok(o[1] < 0.5, 'where it was seen: ' + o);
});
