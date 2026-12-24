// The blaster in hand, the parts that are plain numbers: where it is staged, how it trails a turn, how it kicks,
// the reload timeline and how it takes the room's light.   node --test test/unit/viewmodel.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Viewmodel, HIP, HELD, FEEL, RL, RL_COVER, reloadTrack, drawTrack, stylesOf, critStep, lagTarget, recoilTrace, stagePoint, roomLight, reloadCell } from '../../src/render/viewmodel.js';
import { WEAPONS } from '../../src/core/const.js';
import { BUILDERS } from '../../src/render/guns/index.js';
import { Kit, flashCards, buildMarks, MAX_PARTS } from '../../src/render/gunkit.js';
import { DRAW, makeMotion, stepMotion, stopMotion, takeUp } from '../../src/render/gunmotion.js';
import { AUTOS } from '../../src/render/guns/autos.js';
import { SIDEARMS, SWING } from '../../src/render/guns/sidearms.js';

vm.runInThisContext(fs.readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'));   // the global THREE of the page
const IDS = Object.keys(BUILDERS), GUNS = IDS.filter((w) => !WEAPONS[w].melee);                          // every blaster there is a model for
const build = (w, lite) => { const k = new Kit(1, lite), def = BUILDERS[w](k); buildMarks(k, def.mark); flashCards(k, stylesOf(WEAPONS[w], def).muzzle); return { k, def, model: k.fuse(def.hands.hold ? null : ['handL', 'handLopen']) }; };

const ASPECTS = [844 / 390, 640 / 360, 932 / 430, 667 / 375];
const MUZZLE = Object.fromEntries(GUNS.map((w) => [w, build(w).def.muzzle]));

test('staging: every blaster has a hip pose, and it is the same one in both worlds', () => {
  for (const w of IDS) { assert.ok(HIP[w] && HIP[w].p.length === 3 && HIP[w].r.length === 3, w); }
  assert.deepEqual(Array.from(Viewmodel._dbg.arHip), [0, 0, 0], 'no extra offset over the camera picture');
});

test('the heavies are there: Skylark, Cadence, Torrent, Monsoon', () => {
  for (const w of ['skylark', 'cadence', 'torrent', 'monsoon']) { assert.equal(typeof BUILDERS[w], 'function', w); assert.ok(HIP[w] && FEEL[w], w); }
});

test('staging: the grip sits bottom-centre to right, the muzzle below and right of the centre dot, pointing at it', () => {
  for (const w of GUNS) for (const asp of ASPECTS) {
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

test('sidearms: all five have a model, a pose and a kick, and the blade moves by its keys', () => {
  for (const w of ['spark', 'hush', 'buzz', 'brute', 'edge']) assert.ok(typeof SIDEARMS[w].build === 'function' && SIDEARMS[w].hip && SIDEARMS[w].feel, w);
  const peak = (w) => recoilTrace(w).peakRise;
  assert.ok(peak('brute') > 3 * peak('spark') && peak('spark') > peak('hush'), 'the Brute throws the hand up, the Hush barely');
  const rest = (k) => k.slice(1).every((v) => v === 0);
  for (const [name, limit] of [['quick', WEAPONS.edge.gap], ['back', WEAPONS.edge.gap], ['heavy', WEAPONS.edge.heavy.gap]]) {
    const keys = SWING[name].rows;
    assert.ok(keys[0][0] === 0 && rest(keys[0]) && rest(keys[keys.length - 1]), `${name}: from rest to rest`);
    assert.ok(keys.every((k, i) => !i || k[0] > keys[i - 1][0]) && keys[keys.length - 1][0] <= limit, `${name}: in order, over before the next one can start`);
  }
  assert.equal(SWING.heavy.at, WEAPONS.edge.heavy.wind, 'the heavy swing is drawn landing when it lands');
  for (const h of ['quick', 'back', 'heavy']) assert.ok(SWING[h].rows.some((k) => k[0] === SWING[h].at), `${h}: a key at the moment of contact`);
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
  for (const w of GUNS) {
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
  for (const w of GUNS) assert.ok(FEEL[w].light >= 1.5, `${w}: the flash throws light`);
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

test('reload: with shots left the control is not worked, and a cover is opened first and shut after', () => {
  const keys = (rows) => rows.map((r) => r[1]), rising = (rows) => rows.every((r, i) => !i || r[0] >= rows[i - 1][0]);
  const full = reloadTrack(RL, 'bolt'), part = reloadTrack(RL, null), lid = reloadTrack(RL_COVER, 'bolt');
  for (const rows of [full, part, lid]) { assert.ok(rising(rows)); assert.equal(rows[0][1], 'hold'); assert.deepEqual([rows[rows.length - 1][0], rows[rows.length - 1][1]], [1, 'hold']); }
  assert.ok(keys(full).includes('pre') && keys(full).includes('post') && !keys(part).includes('pre'));
  assert.deepEqual(full.filter((r) => r[1] === 'cell').map((r) => r[0]), part.filter((r) => r[1] === 'cell').map((r) => r[0]), 'the cell goes in at the same moment');
  assert.ok(keys(lid).indexOf('lid') < keys(lid).indexOf('cell') && keys(lid).lastIndexOf('lid') > keys(lid).lastIndexOf('cell'));
  assert.equal(reloadCell(0.3, RL_COVER), 'old in hand');
});

test('draw: the support hand works the control in the very stretch in which that control moves', () => {
  for (const style of ['lift', 'heave']) {
    const rows = drawTrack(style, 'bolt', true), act = DRAW[style].act, at = (k) => rows.find((r) => r[1] === k)[0];
    assert.ok(Math.abs(at('pre') - act[0]) < 1e-9 && Math.abs(at('post') - act[1]) < 1e-9, style);
  }
  assert.ok(drawTrack('lift', null, true).some((r) => r[1] === 'cell'), 'nothing to pull: a tap on the cell');
  assert.equal(drawTrack('flick', null, false), null, 'one hand for the blade');
});

test('styles: what the model says, or what suits its family', () => {
  assert.equal(stylesOf(WEAPONS.pulse).draw, 'lift'); assert.equal(stylesOf(WEAPONS.scatter).draw, 'rack'); assert.equal(stylesOf(WEAPONS.spark).draw, 'snap');
  assert.equal(stylesOf(WEAPONS.monsoon).draw, 'heave'); assert.equal(stylesOf(WEAPONS.edge).draw, 'flick');
  assert.equal(stylesOf(WEAPONS.hush).muzzle, 'quiet'); assert.equal(stylesOf(WEAPONS.pulse, { drawStyle: 'nonsense', muzzleStyle: 'wide', inspectStyle: 'spin' }).draw, 'lift');
});

test('models: every blaster fuses into at most four meshes, within budget, with the parts the runtime moves', () => {
  for (const w of IDS) {
    const { def, model } = build(w), plain = build(w, true).model, P = model.names, tag = w + ': ';
    const calls = Object.keys(model.geo).filter((n) => n !== 'decalM').length;
    assert.ok(calls <= 4, tag + calls + ' draw calls'); assert.ok(P.length <= MAX_PARTS, tag + 'at most ' + MAX_PARTS + ' moving groups');
    assert.ok(model.tris <= 14000 && plain.tris <= 10000 && plain.tris < model.tris, `${tag}${model.tris} triangles, ${plain.tris} plain`);
    if (def.bolt) assert.ok(P.includes('bolt'), tag + 'bolt'); if (def.pump) assert.ok(P.includes('pump'), tag + 'pump');
    if (def.reload && !WEAPONS[w].melee) assert.ok(P.includes('cell'), tag + 'cell');
    for (const m of def.moving || []) assert.ok(P.includes(m.group), tag + m.group);
    if (def.hands.hold) assert.ok(P.includes('handL')); else assert.ok(!P.includes('handL'), tag + 'no second hand');
    for (const g of Object.keys(model.geo)) for (const v of model.geo[g].attributes.position.array) if (!(Math.abs(v) < 2)) assert.fail(`${tag}a broken vertex in ${g}`);
  }
});

test('submachine blasters and rifles: each has its own model, hold and kick', () => {
  for (const w of Object.keys(AUTOS)) assert.ok(typeof AUTOS[w].build === 'function' && HIP[w] === AUTOS[w].hip && FEEL[w] === AUTOS[w].feel, w);
  assert.deepEqual(Object.keys(AUTOS).sort(), ['cyclone', 'forge', 'meridian', 'trident', 'wasp']);
  const rise = (w) => recoilTrace(w).peakRise;
  assert.ok(rise('forge') > 1.2 * rise('pulse') && rise('pulse') > rise('meridian') && rise('meridian') > rise('trident'), 'the Forge kicks hardest of the rifles');
  assert.ok(rise('wasp') < rise('cyclone') && rise('cyclone') < rise('volt') && FEEL.wasp.light < FEEL.cyclone.light, 'the quiet Wasp is the softest');
});

test('respawn: Fire works from the first moment, so the weapon is in the picture at the first shot with the support hand on it, and nothing jumps', () => {
  const LIMIT = [4.5, 7.5, 8, 2000, 2000, 2300, 6000];                     // per second, as for a move broken into (gunmotion.test.mjs)
  for (const w of GUNS) {
    const { def } = build(w); if (!def.hands.hold) continue;
    const style = stylesOf(WEAPONS[w], def).draw, hold = def.hands.hold.p.toArray();
    for (const fps of [60, 30, 20]) {
      const m = makeMotion(), tag = `${w} at ${fps} frames`; takeUp(m, style, WEAPONS[w].draw, true); stepMotion(m, 1 / fps, -1);
      assert.notEqual(m.kind, 'up', `${tag}: the support hand is still on its way up at the shot`);
      const pose = { p: HIP[w].p.map((v, i) => v + m.off[i]), r: HIP[w].r.map((v, i) => v + m.off[i + 3]) };
      for (const asp of ASPECTS) {
        const q = stagePoint(pose, def.muzzle, asp), h = stagePoint(pose, hold, asp)[1], rest = stagePoint(HIP[w], hold, asp)[1];      // the wrist: at the lower edge even at rest with three sidearms
        assert.ok(Math.abs(q[0]) < 0.9 && Math.abs(q[1]) < 0.9, `${tag}: the muzzle is not in the picture at the shot (${q.map((v) => v.toFixed(2))})`);
        assert.ok(h > rest - 0.15, `${tag}: the support hand is lower than where it is held (${h.toFixed(2)}, at rest ${rest.toFixed(2)})`);
      }
      if (m.kind) stopMotion(m);                                            // what a shot does (onShot)
      let last = Array.from(m.off); for (let t = 0; t < 0.5; t += 1 / fps) { stepMotion(m, 1 / fps, -1); m.off.forEach((v, i) => assert.ok(Math.abs(v - last[i]) * fps <= LIMIT[i], `${tag}: jumps`)); last = Array.from(m.off); }
      assert.ok(last.every((v, i) => Math.abs(v) < (i < 3 ? 0.001 : 0.2)), `${tag}: at rest half a second later`);
    }
  }
  const c = makeMotion(); takeUp(c, 'lift', 0.6, false); assert.equal(c.kind, 'up', 'while the rules still hold the fire it is drawn as ever');
});
