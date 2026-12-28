// What the weapon does while the hands work on it, and how the arms follow, as plain numbers.   node --test test/unit/handmove.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { reloadBody, shellSeats, shellCell, shellTrack, boltTrack, boltBody, PUMP_BODY, CARRY, carryWant, firstDraw, bendArm, HAND_GO, HAND_SHOT, handLeft, triggerFinger, ON_TRIGGER, armLife, ARM_KICK } from '../../src/render/handmove.js';
import { handFit, armEnds } from '../../src/render/handpose.js';
import { keyPose, CH } from '../../src/render/gunmotion.js';
import { RL, RL_COVER, pressTrace } from '../../src/render/viewmodel.js';
import { RL as HEARD, reloadPlan } from '../../src/audio/takes.js';
import { WEAPONS } from '../../src/core/const.js';

const at = (rows, t) => Array.from(keyPose(rows, t, new Float64Array(CH))), still = (r) => r.slice(1).every((v) => v === 0);
const sound = (rows, end) => { assert.ok(rows.every((r, i) => r.length === 7 && r.every(Number.isFinite) && (!i || r[0] > rows[i - 1][0]))); assert.equal(rows[0][0], 0); assert.equal(rows[rows.length - 1][0], end); assert.ok(still(rows[0]) && still(rows[rows.length - 1])); };
const size = (p) => Math.hypot(p[0], p[1], p[2]) * 1000 + Math.hypot(p[3], p[4], p[5]) * 2;

test('reload: the weapon is never still while it is worked on, from rest to rest, for every kind', () => {
  for (const [R, kind] of [[RL, 'bolt'], [RL, 'pump'], [RL, 'slap'], [RL, 'slide'], [RL, null], [RL_COVER, 'bolt'], [RL_COVER, null]]) {
    const rows = reloadBody(R, kind, -50), tag = `${kind}${R.lid ? ' cover' : ''}`; sound(rows, 1);
    let calm = 0, worst = 0, last = at(rows, 0);
    for (let t = 0.02; t < (kind ? 0.95 : R.seat + 0.08); t += 0.02) { const p = at(rows, t), d = size(p.map((v, i) => v - last[i])); calm = d < 0.6 ? calm + 0.02 : 0; worst = Math.max(worst, calm); last = p; }
    assert.ok(worst <= 0.10 + 1e-9, `${tag}: still for ${worst.toFixed(2)} of the reload`);
  }
});

test('reload: pulled down with the old magazine, springs up when it is out, bumped up by the new one', () => {
  for (const [R, kind] of [[RL, 'bolt'], [RL, null], [RL_COVER, 'bolt']]) {
    const rows = reloadBody(R, kind, -50), y = (t) => at(rows, t)[1];
    assert.ok(y(R.pull) < -0.010 && y(R.pull + 0.045) > 0.004, 'out');
    assert.ok(y(R.seat - 0.02) < 0 && y(R.seat + 0.018) > 0.012 && y(R.seat + 0.06) < 0, 'in: met, pushed up, dropped back');
  }
  assert.ok(at(reloadBody(RL, 'bolt', -50), 0.8)[5] > 20, 'turned back level for the hand on the bolt');
  assert.ok(at(reloadBody(RL, 'bolt', -50), RL.toCharge + 0.6 * (RL.charge - RL.toCharge))[2] > 0.015, 'hauled back with the bolt');
});

test('shells: one after the other, exactly when each is heard', () => {
  const W = WEAPONS.scatter;
  for (const left of [0, 1, 3, 5]) for (const dur of [W.reload, W.reload * 0.8]) {
    const seats = shellSeats(W.mag, left, dur), heard = reloadPlan('scatter', dur, left).filter((s) => s.id === 'shell_in');
    assert.equal(seats.length, heard.length, 'as many as are heard');
    heard.forEach((s, i) => assert.ok(Math.abs(s.at + 0.13 / s.rate - seats[i] * dur) < 1e-6, `shell ${i} of ${heard.length}`));      // 0.13: where inside the clip the metal meets
    const rows = shellTrack(seats, left > 0 ? null : 'pump'); assert.ok(rows.every((r, i) => !i || r[0] > rows[i - 1][0])); assert.equal(rows[0][1], 'hold'); assert.equal(rows[rows.length - 1][1], 'hold');
    assert.deepEqual(rows.filter((r) => r[1] === 'cell').map((r) => r[0]), seats);
    const seen = []; for (let t = 0; t <= 1; t += 0.002) { const s = shellCell(t, seats); if (s !== seen[seen.length - 1]) seen.push(s); }
    assert.equal(seen.filter((s) => s === 'new in hand').length, seats.length); assert.ok(!seen.includes('old in hand') && !seen.includes('falling'), 'nothing is taken out of it');
    assert.equal(seen[seen.length - 1], 'seated'); sound(reloadBody(RL, left > 0 ? null : 'pump', -26, seats), 1);
  }
  assert.equal(HEARD.seat, RL.seat);
});

test('bolt action: the hand is on the handle for the whole travel and home before the next shot', () => {
  for (const [bo, gap] of [[{ delay: 0.34, rise: 0.13, slow: 0.24 }, WEAPONS.longshot.gap], [{ delay: 0.24, rise: 0.10, slow: 0.19 }, WEAPONS.skylark.gap]]) {
    const rows = boltTrack(bo), on = rows.filter((r) => r[1] === 'onBolt'); assert.ok(rows.every((r, i) => !i || r[0] > rows[i - 1][0]));
    assert.ok(on[0][0] <= bo.delay && on[on.length - 1][0] >= bo.delay + bo.rise + bo.slow - 1e-9);
    assert.ok(rows[rows.length - 1][0] < gap - 0.03 && rows[rows.length - 1][1] === 'hold');
    const b = boltBody(bo); sound(b, rows[rows.length - 1][0]); assert.ok(at(b, bo.delay + bo.rise)[2] > 0.015 && at(b, bo.delay)[5] < -6, 'turned to show the handle, hauled back');
  }
  sound(PUMP_BODY, PUMP_BODY[PUMP_BODY.length - 1][0]); assert.ok(at(PUMP_BODY, 0.11)[2] > 0.008 && at(PUMP_BODY, 0.27)[2] < -0.005);
});

test('fast walking: the weapon is carried lower, and comes up at once for a shot', () => {
  assert.equal(carryWant(1.4, 9, 9), 0, 'not at a stroll'); assert.equal(carryWant(3.5, 9, 9), 1); assert.equal(carryWant(3.5, 9, 0.2), 0, 'not while firing'); assert.equal(carryWant(3.5, 0.1, 9), 0, 'not for one quick step');
  assert.ok(CARRY[1] < -0.01 && CARRY[3] < 0 && Math.hypot(CARRY[3], CARRY[4], CARRY[5]) < 30);
});

test('first draw of a match: longer than any other, over well before the go', () => { for (const id of Object.keys(WEAPONS)) { const d = WEAPONS[id].draw; assert.ok(firstDraw(d) >= d * 1.4 && firstDraw(d) <= 1.9, id); } });

test('arms: the forearm points at the elbow, the wrist only bends so far', () => {
  const rot = (q, v) => { const [x, y, z, w] = q, c = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], t = c([x, y, z], v).map((n) => 2 * n), u = c([x, y, z], t); return v.map((n, i) => n + w * t[i] + u[i]); };
  const q = [0, 0, 0, 1], fore = [0, -1, 0], deg = (a, b) => Math.acos(Math.min(1, a[0] * b[0] + a[1] * b[1] + a[2] * b[2])) * 180 / Math.PI;
  bendArm(fore, [0, -1, 0], 60, q); assert.ok(deg(rot(q, fore), fore) < 1e-3, 'at rest: as it was made');
  const small = [Math.sin(0.4), -Math.cos(0.4), 0]; bendArm(fore, small, 60, q); assert.ok(deg(rot(q, fore), small) < 1, 'a small way is gone nearly all of it');
  let last = 0; for (let a = 0; a <= 180; a += 2) { const w = [Math.sin(a * Math.PI / 180), -Math.cos(a * Math.PI / 180), 0]; bendArm(fore, w, 60, q); const got = deg(rot(q, fore), fore); assert.ok(got <= 60 + 1e-6 && got - last < 2.1 && got > last - 2.5, `${a}: ${got}`); last = got; assert.ok(q.every(Number.isFinite)); }
});

test('held fire: leaned into after a few shots, past rest once when let go, still soon after; a single shot is only its kick', () => {
  for (const [w, W] of Object.entries(WEAPONS)) {
    if (W.melee) continue;
    const one = pressTrace(w, 1), many = pressTrace(w, 10); assert.equal(one.peak, 0, w);
    if (W.gap >= 0.25) { assert.equal(many.peak, 0, `${w}: each shot stands alone`); continue; }
    assert.ok(many.peak > 0.9 && many.peak < 1.25, `${w}: ${many.peak}`); assert.ok(many.dip < -0.04 && many.dip > -0.25, `${w}: swings past rest a little (${many.dip})`); assert.ok(many.still < 0.75, `${w}: at rest ${many.still} s after the last shot`);
  }
});

test('a shot calls the support hand back: on the weapon within a tenth of a second at 20 to 60 frames, from as far as any move takes it', () => {
  for (const fps of [20, 30, 60]) {
    let off = 0; for (let i = 1; 0.40 * handLeft(i / fps, HAND_SHOT) > 0.04; i++) off += 1 / fps;      // 40 cm: the farthest measured was 37, in a turret put down
    assert.ok(off < 0.1, `${fps} frames a second: more than 4 cm off the weapon for ${(off * 1000).toFixed(0)} ms`);
  }
  assert.ok(handLeft(0, HAND_SHOT) === 1 && handLeft(0, HAND_GO) === 1, 'from where it is: it never jumps');
  assert.ok(handLeft(0.6, HAND_GO) === 0 && handLeft(0.1, HAND_GO) > 0.2, 'at any other time it takes its time');
});

test('trigger finger: pulled through at the shot, resting on the trigger while shots may follow, beside the guard again after', () => {
  assert.equal(triggerFinger(0), 1); assert.equal(triggerFinger(0.08), 1);
  assert.ok(ON_TRIGGER > 0.7 && ON_TRIGGER < 0.95 && Math.abs(triggerFinger(0.3) - ON_TRIGGER) < 1e-9, 'between shots it lies on the trigger');
  assert.equal(triggerFinger(1.2), 0); assert.equal(triggerFinger(9), 0);
  for (let t = 0, last = 1; t < 1.5; t += 1 / 120) { const v = triggerFinger(t); assert.ok(v <= last + 1e-9 && last - v < 0.05, 'no jump at ' + t); last = v; }
});
test('fitted hands: the trigger finger lies beside the guard, the other pose has it on the trigger; the gloves get their shade and the sleeve its own length', () => {
  const pose = (c) => ({ curl: [[c, c, c], [50, 60, 30], [50, 60, 30], [50, 60, 30]], spread: [-4, 0, 2, 5], thumb: { base: [1, 2, 3], bend: [4, 5] }, arm: [7, 8, 9] });
  const H = { sleeve: 0.62, mesh: { n: 7 }, fit: { pulse: { grip: { curl: [[9, 5, 3], [51, 61, 31], [50, 60, 30], [50, 60, 30]], spread: [-30, 0, 2, 5], thumb: { base: [3, 2, 1], bend: [5, 4] } }, free: { curl: [[20, 46, 26], [51, 61, 31], [50, 60, 30], [50, 60, 30]], spread: [-4, 0, 2, 5] }, hold: { curl: pose(33).curl }, shade: { R: 'AA', hold: 'BB' } } } };
  const def = { poses: { grip: pose(40), hold: pose(20), cell: pose(21), open: pose(5) } }, P = { shade: { n: 3, R: 'old' } };
  assert.equal(handFit(def, H, P, 'pulse'), def);
  assert.deepEqual(def.poses.grip.curl[0], [9, 5, 3]); assert.equal(def.poses.grip.spread[0], -30); assert.deepEqual(def.poses.grip.arm, [7, 8, 9], 'the arm stays as the blaster asks');
  assert.deepEqual(def.poses.grip.thumb, { base: [3, 2, 1], bend: [5, 4] }); assert.equal(def.poses.hold.curl[0][0], 33); assert.equal(def.poses.cell.curl[0][0], 21, 'not fitted: as it was');
  assert.ok(def.free.curl[0][1] > 46 && def.free.curl[0][1] < 60 && def.free.spread[0] === -4, 'pulled a little further than where it lies on the trigger'); assert.deepEqual(def.free.arm, [7, 8, 9]); assert.deepEqual(def.free.curl[1], [51, 61, 31]);
  assert.deepEqual(P.shade, { n: 7, R: 'AA', hold: 'BB' }); assert.ok(def.long > 0 && def.long < 1e-3, 'nothing draws the sleeve out');
  const bare = { poses: { grip: pose(40) } }, Q = {}; handFit(bare, H, Q, 'edge'); assert.ok(bare.long > 0 && !bare.free && !Q.shade && bare.poses.grip.curl[0][0] === 40, 'no fit for it: only the sleeve');
  const kept = { poses: { grip: pose(40) }, free: pose(5), long: 1.4 }; handFit(kept, H, {}, 'pulse'); assert.equal(kept.free.curl[0][0], 5, 'a hand that opens instead keeps that'); assert.ok(kept.long < 1e-3);
  const old = { poses: { grip: pose(40) } }; handFit(old, { mesh: { n: 7 } }, P, 'pulse'); assert.ok(!old.long && !old.free && old.poses.grip.curl[0][0] === 40, 'a pack with the short sleeve: as before');
  const d = { arms: { R: { fore: [0, -0.12, 0], end: [0, -0.3, 0] }, L: { fore: [0.06, -0.06, 0], end: [0.2, -0.2, 0] } } }; armEnds(d, { sleeve: 0.6 });
  assert.ok(Math.abs(d.arms.R.end[1] + 0.6) < 1e-9 && Math.abs(Math.hypot(...d.arms.L.end) - 0.6) < 1e-9 && Math.abs(d.arms.L.end[0] + d.arms.L.end[1]) < 1e-9, 'the forearm ends where the sleeve does');
  armEnds({}, { sleeve: 0.6 }); const o = { arms: { R: { fore: [0, -0.12, 0], end: [0, -0.3, 0] } } }; armEnds(o, {}); assert.equal(o.arms.R.end[1], -0.3);
});

test('living arms: the elbows breathe, swing with a step, trail a turn and take a kick, a little and never in jumps', () => {
  const o = [0, 0, 0], at = (...a) => Array.from(armLife(o, ...a)), len = (v) => Math.hypot(v[0], v[1], v[2]);
  let most = 0, last = null;
  for (let t = 0; t < 12; t += 1 / 60) { const v = at(1, t, t * 9, 1, 0, 0, 0, 1); most = Math.max(most, len(v)); if (last) assert.ok(len(v.map((x, i) => x - last[i])) < 0.004, 'a jump at ' + t); last = v; }
  assert.ok(most > 0.008 && most < 0.03, 'walking: seen, but small: ' + most);
  let still = 0; for (let t = 0; t < 12; t += 0.1) still = Math.max(still, len(at(1, t, 0, 0, 0, 0, 0, 1))); assert.ok(still > 0.003 && still < 0.012, 'standing: only the breath: ' + still);
  const kick = at(1, 0.53, 0, 0, 0, 0, 0.03, 1), none = at(1, 0.53, 0, 0, 0, 0, 0, 1), kl = at(-1, 0.53, 0, 0, 0, 0, 0.03, 1), nl = at(-1, 0.53, 0, 0, 0, 0, 0, 1);
  assert.ok(kick[2] - none[2] > 0.03 && kick[0] - none[0] > 0.005 && kl[0] - nl[0] < -0.005 && kick[1] < none[1], 'a kick drives both elbows back, down and apart');
  const turn = at(1, 0.53, 0, 0, 2, 0, 0, 1), tl = at(-1, 0.53, 0, 0, 2, 0, 0, 1); assert.ok(turn[0] - none[0] < -0.005 && Math.abs((turn[0] - none[0]) - (tl[0] - nl[0])) < 1e-12, 'both elbows trail a turn the same way');
  assert.equal(len(at(1, 3.3, 2, 1, 1, 1, 0.02, 0)), 0); assert.ok(len(at(1, 3.3, 2, 1, 1, 1, 0.02, 0.4)) < len(at(1, 3.3, 2, 1, 1, 1, 0.02, 1)) * 0.41);
  assert.ok(len(at(1, 1, 0, 0, 0, 0, 9, 1)) < 0.12, 'a wild number does not throw the arm away'); assert.ok(ARM_KICK > 5 && ARM_KICK < 16, 'slower than the weapon comes back, but back within half a second');
});
