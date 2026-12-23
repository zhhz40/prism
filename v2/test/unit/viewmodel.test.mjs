// The blaster in hand, the parts that are plain numbers: where it is staged, how it trails a turn, how it kicks,
// the reload timeline and how it takes the room's light.   node --test test/unit/viewmodel.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { Viewmodel, HIP, HELD, FEEL, RL, critStep, lagTarget, recoilTrace, stagePoint, roomLight, reloadCell } from '../../src/render/viewmodel.js';
import { WEAPONS, WEAPON_IDS } from '../../src/core/const.js';

const ASPECTS = [844 / 390, 640 / 360, 932 / 430, 667 / 375];
const MUZZLE = { pulse: [0, 0, -0.352], scatter: [0, 0, -0.412], longshot: [0, 0, -0.626], volt: [0, 0, -0.260] };

test('staging: every blaster has a hip pose, and it is the same one in both worlds', () => {
  for (const w of WEAPON_IDS) { assert.ok(HIP[w] && HIP[w].p.length === 3 && HIP[w].r.length === 3, w); }
  assert.deepEqual(Array.from(Viewmodel._dbg.arHip), [0, 0, 0], 'no extra offset over the camera picture');
});

test('staging: the grip sits bottom-centre to right, the muzzle below and right of the centre dot, pointing at it', () => {
  for (const w of WEAPON_IDS) for (const asp of ASPECTS) {
    const g = stagePoint(HIP[w], [0, 0, 0], asp), m = stagePoint(HIP[w], MUZZLE[w], asp), tag = `${w} @${asp.toFixed(2)}`;
    assert.ok(g[0] > 0.15 && g[0] < 0.62, `${tag}: grip between the centre and the right thumb (x ${g[0].toFixed(2)})`);
    assert.ok(g[1] < -0.35 && g[1] > -0.95, `${tag}: grip in the lower part of the picture (y ${g[1].toFixed(2)})`);
    assert.ok(m[0] > 0.02 && m[0] < g[0], `${tag}: muzzle between the centre and the grip (x ${m[0].toFixed(2)})`);
    assert.ok(m[1] < -0.14 && m[1] > g[1], `${tag}: muzzle below the centre dot and above the grip (y ${m[1].toFixed(2)})`);
    assert.ok(m[2] > g[2] + 0.15, `${tag}: muzzle further from the eye than the grip`);
    // the barrel's line on screen passes close to the centre dot (in units of the picture's height)
    const ax = g[0] * asp / 2, ay = g[1] / 2, bx = m[0] * asp / 2, by = m[1] / 2, len = Math.hypot(bx - ax, by - ay);
    const off = Math.abs(ax * (by - ay) - ay * (bx - ax)) / len;
    assert.ok(off < 0.16, `${tag}: barrel points at the centre dot (misses by ${off.toFixed(3)} of the height)`);
    assert.ok(Math.hypot(bx, by) > 0.10, `${tag}: muzzle keeps clear of the centre dot`);
  }
});

test('held feel: the blaster trails a turn by a few degrees at most and settles without overshoot', () => {
  assert.ok(HELD.maxYaw > 1 && HELD.maxYaw <= 4 && HELD.maxPitch > 0.8 && HELD.maxPitch <= 4);
  for (const fps of [20, 60, 120]) {
    const s = { x: 0, v: 0 }, dt = 1 / fps, want = lagTarget(150, HELD.maxYaw, false);
    assert.ok(want > 0.8 && want < HELD.maxYaw, 'a brisk turn trails by more than a hair and less than the limit');
    let peak = 0;
    for (let t = 0; t < 1; t += dt) { critStep(s, want, HELD.w, dt); peak = Math.max(peak, s.x); }
    assert.ok(Math.abs(s.x - want) < want * 0.03, `${fps} fps: settles on the lag (${s.x.toFixed(3)} of ${want.toFixed(3)})`);
    assert.ok(peak <= want + 1e-6, `${fps} fps: never swings past it`);
    let low = 0, at = -1;
    for (let t = 0; t < 1; t += dt) { critStep(s, 0, HELD.w, dt); low = Math.min(low, s.x); if (at < 0 && Math.abs(s.x) < 0.05) at = t; }
    assert.ok(low > -1e-6, `${fps} fps: comes back without crossing over`);
    assert.ok(at >= 0 && at < 0.7, `${fps} fps: back at rest in ${at.toFixed(2)} s`);
  }
  const a = { x: 0, v: 0 }, b = { x: 0, v: 0 };
  for (let i = 0; i < 6; i++) critStep(a, 2, HELD.w, 1 / 20);
  for (let i = 0; i < 36; i++) critStep(b, 2, HELD.w, 1 / 120);
  assert.ok(Math.abs(a.x - b.x) < 0.01, 'the same at any frame rate');
});

test('held feel: a whip of the phone is capped, and reduced motion calms it', () => {
  assert.equal(lagTarget(5000, HELD.maxYaw, false), HELD.maxYaw);
  assert.equal(lagTarget(-5000, HELD.maxYaw, false), -HELD.maxYaw);
  assert.equal(lagTarget(0, HELD.maxYaw, false), 0);
  assert.ok(lagTarget(150, HELD.maxYaw, true) <= 0.4 * lagTarget(150, HELD.maxYaw, false));
  assert.ok(lagTarget(5000, HELD.maxYaw, true) <= 0.4 * HELD.maxYaw);
});

test('firing: each blaster climbs, comes back, and kicks as hard as it should', () => {
  const one = {};
  for (const w of WEAPON_IDS) {
    const r = one[w] = recoilTrace(w), W = WEAPONS[w];
    assert.ok(r.peakRise >= 1, `${w}: a climb you can see (${r.peakRise.toFixed(2)} deg)`);
    assert.ok(r.peakBack >= 0.008, `${w}: a push back you can see (${(r.peakBack * 1000).toFixed(1)} mm)`);
    assert.ok(r.peakAt > 0.01 && r.peakAt < 0.13, `${w}: the kick lands at once (${r.peakAt.toFixed(3)} s)`);
    assert.ok(r.settleAt < Math.max(0.42, W.gap * 0.75), `${w}: back on aim in ${r.settleAt.toFixed(2)} s`);
    assert.ok(r.dip > -0.35 * r.peakRise, `${w}: recovers without nodding far below the aim`);
    if (W.auto) {
      const many = recoilTrace(w, 12);
      assert.ok(many.peakRise < 2.4 * r.peakRise, `${w}: held fire stays bounded (${many.peakRise.toFixed(2)} deg)`);
      assert.ok(many.peakRise > 1.05 * r.peakRise, `${w}: held fire climbs a little more than one shot`);
    }
  }
  assert.ok(one.scatter.peakRise > 2 * one.pulse.peakRise && one.longshot.peakRise > 2 * one.pulse.peakRise, 'the heavy blasters kick hardest');
  assert.ok(one.pulse.peakRise > one.volt.peakRise, 'the Volt is the lightest');
  for (const w of WEAPON_IDS) assert.ok(FEEL[w].light >= 1.5, `${w}: the flash throws light`);
});

test('reload: one timeline for every blaster: old cell out, dropped, a fresh one fetched and seated, then the hand comes back', () => {
  const seq = [];
  for (let i = 0; i <= 1000; i++) { const st = reloadCell(i / 1000); if (seq[seq.length - 1] !== st) seq.push(st); }
  assert.deepEqual(seq, ['seated', 'old in hand', 'falling', 'fetching', 'new in hand', 'seated']);
  assert.equal(reloadCell(RL.seat), 'seated');
  assert.ok(RL.reach > 0.05 && RL.reach < RL.pull && RL.pull < RL.away && RL.away < RL.back && RL.back < RL.ready && RL.ready < RL.seat && RL.seat < RL.toCharge && RL.toCharge < RL.charge && RL.charge < 1);
  assert.ok(RL.seat <= 0.7, 'the fresh cell is in with time left to charge it');
  assert.ok(RL.seat - RL.back >= 0.15, 'the fresh cell is in view long enough to be seen');
});

test('light: follows the camera light when the engine has one, neutral when it has none', () => {
  const out = [0, 0, 0];
  for (const none of [undefined, null, {}, { level: NaN }, { level: 'x' }, 7]) assert.deepEqual(roomLight(none, out), [1, 1, 1]);
  assert.deepEqual(roomLight({ level: 1, r: 1, g: 1, b: 1 }, out), [1, 1, 1]);
  const dark = roomLight({ level: 0.35, r: 1, g: 1, b: 1 }, [0, 0, 0]), sun = roomLight({ level: 1.6, r: 1, g: 1, b: 1 }, [0, 0, 0]);
  assert.ok(dark[0] < 0.5 && dark[0] >= 0.3, 'a dark room dims the blaster, never to black');
  assert.ok(sun[0] > 1.4 && sun[0] <= 1.7, 'sunlight lifts it');
  assert.ok(roomLight({ level: 40 }, [0, 0, 0])[1] <= 1.8 && roomLight({ level: -3 }, [0, 0, 0])[1] >= 0.25, 'silly values are held in range');
  const warm = roomLight({ level: 1, r: 1.08, g: 1, b: 0.9 }, [0, 0, 0]);
  assert.ok(warm[0] > warm[1] && warm[1] > warm[2], 'the tint carries over');
  assert.ok(roomLight({ level: 1, r: 9, g: 1, b: 0 }, [0, 0, 0]).every((v) => v >= 0.7 && v <= 1.3), 'a tint stays gentle');
  assert.equal(roomLight({ level: 1.2 }, out), out, 'writes into the array it is given');
});
