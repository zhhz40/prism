// What the weapon does while the hands work on it, and how the arms follow, as plain numbers.   node --test test/unit/handmove.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { reloadBody, shellSeats, shellCell, shellTrack, boltTrack, boltBody, PUMP_BODY, CARRY, carryWant, firstDraw, bendArm, HAND_GO, HAND_SHOT, handLeft } from '../../src/render/handmove.js';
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
