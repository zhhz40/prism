// Sound engine logic that needs no AudioContext: import safety, the id table, world positioning and the announcer
// queue. Everything that makes a noise is measured in a browser by test/e2e/audio.cjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Sound } from '../../src/audio/audio.js';
import { bus } from '../../src/core/bus.js';
import { G, resetSelf } from '../../src/core/state.js';
import { EYE, LINES, STREAKS, WEAPONS, WEAPON_IDS } from '../../src/core/const.js';

const lab = Sound.lab;
const GUN_IDS = WEAPON_IDS.filter((id) => !WEAPONS[id].melee);
const SPEC_IDS = ('shot_pulse shot_scatter shot_longshot shot_volt shot_forge shot_trident shot_meridian shot_wasp shot_cyclone shot_spark shot_hush shot_buzz '
  + 'shot_brute shot_skylark shot_cadence shot_torrent shot_monsoon blade_quick blade_heavy blade_hit blade_miss dry reload bolt swap draw_side draw_sniper '
  + 'draw_shotgun draw_heavy draw_blade scope_in scope_step scope_out inspect hit hit_head hit_shield hit_break kill tagged out back hurt shield_on shield_break pin lever throw flash boom '
  + 'rocket turret_place turret_fire strike_siren strike_fall drop pickup zone_cap zone_lost beep go ui_tap ui_back ui_buy ui_cash ui_deny ui_claim level_up step whiz wall_hard wall_soft heartbeat '
  + 'respawn win lose').split(' ');
const EVENTS = {
  phase: { from: 'countdown', to: 'play' }, cfg: { key: 'vol', value: 0.5 }, pause: { on: true },
  shot: { by: 'b1', w: 'pulse', o: [3, 1.5, 0], d: [-1, 0, 0], len: 30, pellet: 0, mine: false, hit: null },
  soaked: { id: 'b1' }, maybe: { id: 'b1', x: 0, y: 1.3, z: -4, part: 'body', k: 1 }, hitconfirm: { to: 'b1', zone: 'head', dmg: 30, kill: true, head: true },
  damage: { to: 'me', by: 'b1', amt: 12, src: 'pulse', zone: 'body', hp: 70, absorbed: 0, me: true, mine: false, fromYaw: 90 },
  kill: { by: 'me', to: 'b1', src: 'pulse', head: false, streak: 2, assists: [], first: true, mine: true, me: false },
  streak: { n: 2, label: 'Double', line: 'double' }, spawn: { id: 'me', x: 0, z: 0, yaw: 0, me: true },
  prime: { op: 'pin', g: 'nade', mine: true }, reload: { by: 'me', w: 'pulse', dur: 1.7, mine: true }, swap: { by: 'me', w: 'volt', from: 'pulse', draw: 0.5, mine: true }, dry: {},
  swing: { by: 'me', heavy: true, hit: { kind: 'player', id: 'b1', zone: 'body', p: [0, 1, -2] }, wind: 0.22, mine: true }, inspect: { by: 'me', w: 'pulse', mine: true },
  gadget: { by: 'me', g: 'strike', from: [0, 1, 0], to: [5, 0, 5], dur: 3, mine: true }, boom: { kind: 'nade', p: [4, 0, 4], r: 5 },
  blind: { id: 'me', dur: 2.8, me: true }, turret: { op: 'fire', id: 't1', to: [1, 1, 1], hit: null },
  drop: { op: 'land', id: 'd1', kind: 'energy', x: 3, z: 3, eta: 0, by: null, me: false }, zone: { op: 'cap', team: 1, x: 0, z: 0, mine: true },
  wave: { n: 2, count: 6 }, say: { line: 'first', text: 'First tag' }, energy: { amt: 1, why: 'time' },
  perk: { op: 'take', id: 'medic', by: 'me', at: [2, 1.1, 3] },
  result: { result: { mode: 'ffa', reason: 'time', winner: { team: 0, id: 'me', draw: false } } },
};

test('exports the 6.14 contract and survives every call without WebAudio', () => {
  for (const m of ['init', 'unlock', 'update', 'play', 'say', 'music']) assert.equal(typeof Sound[m], 'function', m);
  resetSelf(); G.meId = 'me';
  Sound.init({}); Sound.init({});
  Sound.unlock(); Sound.update(0.016, 1); Sound.play('hit'); Sound.play('boom', { x: 3, z: 4, vol: 0.5, rate: 1.2 });
  Sound.play('no_such_id'); Sound.say('first'); Sound.say('nope'); Sound.music('menu'); Sound.update(0.016, 1.016);
  const s = lab.state();
  assert.equal(s.unlocked, false); assert.equal(s.state, 'none'); assert.equal(s.started, 0); assert.deepEqual(s.queue, []);
});

test('bus events are handled without an audio context, complete or empty', () => {
  const seen = []; const orig = console.error; console.error = (...a) => seen.push(a.map(String).join(' '));
  try {
    for (const [name, data] of Object.entries(EVENTS)) { bus.emit(name, data); bus.emit(name, {}); }
    for (const to of ['home', 'lobby', 'countdown', 'play', 'end']) bus.emit('phase', { from: 'home', to });
    for (let i = 0; i < 30; i++) Sound.update(0.05, 2 + i * 0.05);
  } finally { console.error = orig; }
  assert.deepEqual(seen, []);
});

test('music() keeps the three names of the contract and treats anything else as none', () => {
  Sound.music('match'); assert.equal(lab.state().musicWant, 'match');
  Sound.music('menu'); assert.equal(lab.state().musicWant, 'menu');
  Sound.music('disco'); assert.equal(lab.state().musicWant, 'none');
  Sound.music('none'); assert.equal(lab.state().musicWant, 'none');
});

test('every id of SPEC 6.14 has a synthesized definition with sane voice settings', () => {
  assert.deepEqual(lab.ids, SPEC_IDS);
  for (const id of SPEC_IDS) {
    const d = lab.defs[id];
    assert.equal(typeof d.build, 'function', id);
    assert.ok(d.pk <= -0.5 && d.pk >= -18, `${id} design peak ${d.pk}`);
    assert.ok(d.g > 0.05 && d.g < 4, `${id} gain ${d.g}`);
    assert.ok(d.dur >= 0.05 && d.dur <= 3.1, `${id} dur ${d.dur}`);
    assert.ok(d.cool >= 0.03 && d.poly >= 1 && d.poly <= 4 && d.prio >= 0 && d.prio <= 3, `${id} voice settings`);
  }
  assert.equal(lab.defs.reload.len({ dur: 2.6 }), 2.74);
  assert.deepEqual(Object.keys(lab.music), ['menu', 'match']);
});

test('every blaster has its own report; quiet ones are softer and do not carry', () => {
  for (const id of GUN_IDS) {
    const d = lab.defs['shot_' + id], w = WEAPONS[id];
    assert.ok(d, 'report of ' + id);
    assert.ok(d.cool < Math.min(w.gap, w.burstGap || 9) * 0.86, `${id}: a shot is never swallowed by its own rate limit`);
    assert.ok(d.vars >= 2 || w.gap > 0.5, `${id}: more than one take, so a burst does not sound like a machine`);
  }
  for (const id of GUN_IDS.filter((g) => WEAPONS[g].quiet)) {
    const d = lab.defs['shot_' + id];
    for (const other of GUN_IDS.filter((g) => !WEAPONS[g].quiet)) {
      const o = lab.defs['shot_' + other];
      assert.ok(d.pk < o.pk && d.ref < (o.ref || lab.ref) * 0.6, `${id} is softer and shorter-ranged than ${other}`);
    }
  }
  assert.equal(new Set(GUN_IDS.map((id) => lab.defs['shot_' + id].build)).size, GUN_IDS.length);
});

test('what the hands do has a sound for every family, as long as the action itself', () => {
  for (const id of WEAPON_IDS) {
    const w = WEAPONS[id], draw = lab.defs[lab.hands[w.fam].draw];
    assert.ok(draw && draw.live, id + ' is drawn with a sound');
    const len = draw.len({ dur: w.draw });
    assert.ok(len >= w.draw && len <= w.draw + 0.6, `${id}: ${len} s for a draw of ${w.draw} s`);
    if (!w.melee) assert.ok(typeof lab.hands[w.fam].load === 'string', id + ' has reload steps');
  }
  assert.notEqual(lab.hands.sidearm.draw, lab.hands.shotgun.draw); assert.notEqual(lab.hands.heavy.draw, lab.hands.sniper.draw);
  assert.ok(lab.defs.scope_step.pk < lab.defs.scope_in.pk, 'the second scope step is a softer click');
});

test('far shots are duller and quieter, and the place decides how long the tail is', () => {
  const near = lab.spatial(0, 0, 0, 0, -5, 9, {}), far = lab.spatial(0, 0, 0, 0, -50, 9, {});
  assert.ok(far.gain < near.gain * 0.2 && far.lp < near.lp * 0.3 && far.wet > near.wet * 2);
  assert.ok(lab.tail('room') < lab.tail('yard') && lab.tail('yard') < lab.tail('field'));
  assert.equal(lab.tail('nowhere'), lab.tail('yard'));
});

test('spatial: pan follows the bearing relative to my yaw', () => {
  const sp = (lyaw, sx, sz) => lab.spatial(0, 0, lyaw, sx, sz, 9, {});
  assert.ok(sp(0, 8, 0).pan > 0.85, 'east of a north-facing listener is right');
  assert.ok(sp(0, -8, 0).pan < -0.85, 'west is left');
  assert.ok(Math.abs(sp(0, 0, -8).pan) < 1e-9, 'north is centre');
  assert.ok(Math.abs(sp(0, 0, 8).pan) < 1e-9, 'directly behind is centre');
  assert.ok(sp(90, 0, -8).pan < -0.85, 'north of an east-facing listener is left');
  assert.ok(sp(180, 8, 0).pan < -0.85, 'east of a south-facing listener is left');
  assert.equal(sp(0, 0, 0).pan, 0);
  assert.ok(Math.abs(sp(0, 0.3, 0).pan) < 0.2, 'a source on top of me is not thrown to one side');
  for (let a = 0; a < 360; a += 15) { const p = sp(a, 20, -7).pan; assert.ok(p >= -0.96 && p <= 0.96, `pan range at yaw ${a}`); }
});

test('spatial: distance attenuates, darkens and adds reverb; behind is duller than in front', () => {
  let prev = lab.spatial(0, 0, 0, 0, -0.5, 9, {});
  assert.ok(prev.gain > 0.97);
  for (const d of [2, 5, 9, 15, 25, 40, 60, 80]) {
    const s = lab.spatial(0, 0, 0, 0, -d, 9, {});
    assert.ok(s.gain < prev.gain && s.lp <= prev.lp && s.wet >= prev.wet, `monotonic at ${d} m`);
    assert.equal(Math.round(s.dist * 1000), d * 1000);
    prev = s;
  }
  assert.ok(Math.abs(lab.spatial(0, 0, 0, 0, -9, 9, {}).gain - 0.5) < 1e-9, 'half level at the reference distance');
  assert.ok(lab.spatial(0, 0, 0, 0, -16, 16, {}).gain > lab.spatial(0, 0, 0, 0, -16, 9, {}).gain, 'a larger reference carries further');
  const front = lab.spatial(0, 0, 0, 0, -10, 9, {}), back = lab.spatial(0, 0, 0, 0, 10, 9, {});
  assert.ok(Math.abs(back.gain / front.gain - 0.78) < 1e-9 && Math.abs(back.lp / front.lp - 0.11) < 1e-9 && back.wet > front.wet + 0.05, 'two speakers tell behind from in front by its tone and its room');
  assert.equal(back.lpEar, front.lpEar, 'headphones: the panner does that part');
  const side = lab.spatial(0, 0, 0, 10, 0, 9, {}); assert.ok(side.lp < front.lp && side.lp > back.lp, 'the side lies between');
  const far = lab.spatial(0, 0, 0, 0, 200, 9, {});
  assert.ok(far.lp === 900 && far.wet === 0.55 && far.gain > 0 && far.gain < 0.02);
});

test('spatial: above and below, and the way a sound comes from as headphones need it', () => {
  const at = (sx, sy, sz) => lab.spatial(0, 0, 0, sx, sz, 9, {}, 0, sy), up = at(0, 8, -4), down = at(0, 0.1, -1.5), level = at(0, EYE, -4);
  assert.ok(up.ey > 0.75 && down.ey < -0.5 && Math.abs(level.ey) < 1e-9); assert.ok(level.ez < -0.99 && at(0, EYE, 4).ez > 0.99 && at(4, EYE, 0).ex > 0.99);
  assert.ok(down.lp < level.lp, 'from below a little duller'); for (const s of [up, down, level]) assert.ok(Math.hypot(s.ex, s.ey, s.ez) > 0.9 && Math.hypot(s.ex, s.ey, s.ez) < 1.01);
});

test('spatial: a recording made far off has its air in it already', () => {
  const plain = lab.spatial(0, 0, 0, 0, -50, 9, {}, 0), mid = lab.spatial(0, 0, 0, 0, -50, 9, {}, 24), far = lab.spatial(0, 0, 0, 0, -50, 9, {}, 60);
  assert.ok(plain.lp < mid.lp && mid.lp < far.lp && far.lp === 19000);
});

test('announcer: one line at a time, in order, with a gap', () => {
  const a = lab.announcer();
  assert.equal(a.next(0), null);
  assert.ok(a.push('zone_ours', 10)); assert.ok(a.push('drop', 10.1));
  assert.equal(a.next(10.1), 'zone_ours'); a.hold(10.1, 0.8);
  assert.equal(a.next(10.5), null, 'still speaking');
  assert.equal(a.next(10.9), null, 'still speaking (0.8 s line)');
  assert.equal(a.next(11.01), null, 'inside the 0.12 s gap');
  assert.equal(a.next(11.03), 'drop');
  assert.equal(a.next(11.03), null);
});

test('announcer: lines that waited more than 2.5 s are dropped, countdown lines much sooner', () => {
  const a = lab.announcer();
  a.push('wave_clear', 0); assert.equal(a.next(0), 'wave_clear'); a.hold(0, 3.2);
  a.push('drop', 0.1); a.push('zone_move', 1.5);
  assert.equal(a.next(2.0), null);
  assert.equal(a.next(3.4), 'zone_move', 'drop waited 3.3 s and is gone, zone_move waited 1.9 s');
  assert.equal(a.q.length, 0);
  const b = lab.announcer();
  b.push('zone_ours', 0); assert.equal(b.next(0), 'zone_ours'); b.hold(0, 0.9);
  b.push('three', 0.1); b.push('turret_up', 0.2);
  assert.equal(b.next(1.05), 'turret_up', 'a countdown number is worthless 0.95 s late');
  const c = lab.announcer();
  c.push('first', 0); assert.equal(c.next(2.4), 'first'); c.push('payback', 3); assert.equal(c.next(5.6), null);
});

test('announcer: result lines beat streak lines beat the rest; equal priority keeps arrival order', () => {
  const a = lab.announcer();
  for (const [line, t] of [['zone_ours', 0], ['drop', 0.01], ['double', 0.02], ['win', 0.03], ['triple', 0.04]]) assert.ok(a.push(line, t));
  const order = []; let now = 0.05;
  for (let i = 0; i < 5; i++) { order.push(a.next(now)); a.hold(now, 0.3); now += 0.43; }
  assert.deepEqual(order, ['win', 'double', 'triple', 'zone_ours', 'drop']);
  for (const s of STREAKS) assert.ok(LINES[s.line], 'streak line exists: ' + s.line);
});

test('announcer: a grenade warning is said before whatever else waits, and not at all once it is 0.7 s late', () => {
  const a = lab.announcer();
  assert.ok(a.push('wave', 0)); assert.ok(a.push('double', 0.01)); assert.ok(a.push('nade_near', 0.02));
  assert.equal(a.next(0.05), 'nade_near');
  const b = lab.announcer();
  assert.ok(b.push('wave', 0)); assert.equal(b.next(0), 'wave'); b.hold(0, 1.2);          // a line is being spoken
  assert.ok(b.push('nade_near', 0.3));
  assert.equal(b.next(1.33), null, 'the blast has gone off: a warning now would be noise');
  assert.ok(LINES.nade_near && LINES.out && LINES.last_alive && LINES.duel && LINES.level_up, 'the lines exist');
});

test('announcer: "clutch" comes before the verdict it belongs to; a flank call is dropped after a second', () => {
  const a = lab.announcer();
  assert.ok(a.push('clutch', 0)); assert.ok(a.push('win', 0.01));
  assert.equal(a.next(0.05), 'clutch'); a.hold(0.05, 0.6); assert.equal(a.next(0.8), 'win');
  const b = lab.announcer();
  assert.ok(b.push('wave', 0)); assert.equal(b.next(0), 'wave'); b.hold(0, 1.5);
  assert.ok(b.push('behind', 0.2)); assert.equal(b.next(1.63), null);
  const d = lab.announcer(); assert.ok(LINES.new_best, 'the line exists');
  assert.ok(d.push('wave_clear', 0)); assert.ok(d.push('new_best', 0.01)); assert.ok(d.push('win', 0.02)); assert.equal(d.next(0.05), 'new_best', 'a record is said first, too');
  const c = lab.announcer();
  assert.ok(c.push('flawless', 0)); assert.ok(c.push('win', 0.01)); assert.equal(c.next(0.05), 'flawless');
});

test('announcer: the same line twice within 1.5 s is said once; the queue is bounded and keeps the important lines', () => {
  const a = lab.announcer();
  assert.ok(a.push('double', 0)); assert.equal(a.push('double', 0.4), false); assert.equal(a.push('double', 1.4), false);
  assert.ok(a.push('double', 3.1), 'later it may be said again');
  const b = lab.announcer(), plain = ['zone_ours', 'zone_lost', 'zone_move', 'drop', 'strike_in', 'turret_up'];
  for (const line of plain) assert.ok(b.push(line, 0));
  assert.equal(b.q.length, 6);
  assert.ok(b.push('wave', 0.1), 'a newer plain line replaces an older one');
  assert.equal(b.q.length, 6);
  assert.ok(b.push('rampage', 0.1)); assert.ok(b.push('win', 0.1));
  assert.equal(b.q.length, 6);
  assert.equal(b.next(0.2), 'win'); b.hold(0.2, 0.1); assert.equal(b.next(0.5), 'rampage');
  const c = lab.announcer();
  for (const line of ['win', 'lose', 'draw', 'double', 'triple', 'rampage']) c.push(line, 0);
  assert.equal(c.push('drop', 0.1), false, 'a plain line cannot push out priority lines');
  c.clear(); assert.equal(c.q.length, 0); assert.equal(c.next(1), null);
});

test('announcer: wait() keeps the voice back without cutting into a line being spoken', () => {
  const a = lab.announcer();
  a.wait(10.45); a.push('win', 10);
  assert.equal(a.next(10.2), null); assert.equal(a.next(10.44), null); assert.equal(a.next(10.46), 'win');
  a.hold(10.46, 2); a.wait(11); a.push('drop', 11.5);
  assert.equal(a.next(12.5), null, 'the 2 s line still holds the voice'); assert.equal(a.next(12.6), 'drop');
});

test('announcer accepts every LINES key', () => {
  const a = lab.announcer(); let now = 0;
  for (const line of Object.keys(LINES)) { assert.ok(a.push(line, now), line); assert.equal(a.next(now), line); a.hold(now, 0.2); now += 0.5; }
});
