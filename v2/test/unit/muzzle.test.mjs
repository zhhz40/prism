// The flash at the player's own weapon: a torn cloud of hot gas for a frame or two, another one every shot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
vm.runInThisContext(fs.readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'));
import { GAS_GLSL, BODY, CLEAR, gapOf, fitGas, SHAPES, FLASH_T, GLARE_T, WISP, flashSizes, flashNow, gasCell, gasCards, newFlash, threadOf } from '../../src/render/muzzle.js';
const { WEAPONS } = await import('../../src/core/const.js');
const { Kit } = await import('../../src/render/gunkit.js');
const { BUILDERS } = await import('../../src/render/guns/index.js');
const { stylesOf } = await import('../../src/render/viewmodel.js');
const { makeRng } = await import('../../src/core/util.js');

const GUNS = Object.keys(WEAPONS).filter((w) => !WEAPONS[w].melee), LOUD = GUNS.filter((w) => !WEAPONS[w].quiet);
const made = (w) => { const k = new Kit(1, true), def = BUILDERS[w](k), st = stylesOf(WEAPONS[w], def); delete k.out.flash; gasCards(k, st.muzzle, WEAPONS[w].fam); return { k, def, st, cards: k.out.flash || {} }; };

test('life: two frames at 60 a second, one at 30 and below, never none', () => {
  for (const [fps, want] of [[120, 4], [90, 3], [60, 2], [30, 1], [20, 1], [10, 1]]) {
    const A = { flash: 0, glare: 0 }; newFlash(A, makeRng(3)); let seen = 0, lit = 0;
    for (let i = 0; i < 30; i++) { const L = flashNow(A, 0, false, 1); if (L.on) seen++; if (L.glare > 0.02) lit++; if (i === 0) assert.ok(L.on && L.power === 1 && L.burn === 0 && L.glare === 1, 'full on the frame of the shot'); A.flash -= 1 / fps; A.glare = Math.max(0, A.glare - 1 / fps / GLARE_T); }
    assert.equal(seen, want, `${fps} frames a second`); assert.ok(lit >= seen && lit <= seen + 2, `${fps}: the light goes with it (${lit} frames, flash ${seen})`);
  }
  assert.ok(FLASH_T <= 0.034);
});

test('never the same twice in a row, and all of them come up', () => {
  const A = {}, r = makeRng(9), had = new Set(); let was = null;
  assert.ok(SHAPES >= 4);
  for (let i = 0; i < 400; i++) {
    newFlash(A, r); assert.ok(A.gasA >= 0 && A.gasA < SHAPES && A.gasB >= 0 && A.gasB < SHAPES); assert.notEqual(A.gasA, A.gasB, 'the two clouds of one flash differ');
    if (was) assert.ok(A.gasA !== was.a, 'another shape than the shot before'); had.add(A.gasA); was = { a: A.gasA };
    assert.ok(A.flashSize >= 0.8 && A.flashSize <= 1.2);
  }
  assert.equal(had.size, SHAPES);
});

test('the painted clouds: ragged, no star, nothing cut off at the edge of the cell', () => {
  const N = 64, cells = [];
  for (let i = 0; i < SHAPES; i++) {
    const d = gasCell('ball', i, N); cells.push(d);
    for (let q = 0; q < N; q++) for (const at of [q, (N - 1) * N + q, q * N, q * N + N - 1]) assert.equal(d[at], 0, 'empty along the rim');
    // the outline as seen from the middle: how far out the gas reaches in 72 directions
    const reach = Array.from({ length: 72 }, (_, a) => { let far = 0; for (let r = 1; r < N / 2; r++) { const x = Math.round(N / 2 + Math.cos(a / 72 * 2 * Math.PI) * r), y = Math.round(N / 2 + Math.sin(a / 72 * 2 * Math.PI) * r); if (d[Math.min(N - 1, y) * N + Math.min(N - 1, x)] > 90) far = r; } return far / (N / 2); });
    const mean = reach.reduce((a, b) => a + b, 0) / 72, dev = Math.sqrt(reach.reduce((a, b) => a + (b - mean) ** 2, 0) / 72);
    assert.ok(mean > 0.32 && mean < 0.8, `cloud ${i} fills its card: ${mean.toFixed(2)}`); assert.ok(dev > 0.05, `cloud ${i} is not a disc: ${dev.toFixed(2)}`);
    assert.ok(Math.max(...reach) < mean * 1.9, `cloud ${i} has no spike`);
    // turned by a third, a quarter, a fifth, a sixth it does not fall on itself
    for (const n of [2, 3, 4, 5, 6, 8]) { let c = 0; for (let a = 0; a < 72; a++) c += (reach[a] - mean) * (reach[(a + Math.round(72 / n)) % 72] - mean); assert.ok(c / 72 / (dev * dev) < 0.72, `cloud ${i} is no ${n}-pointed star`); }
  }
  for (let i = 0; i < SHAPES; i++) for (let j = 0; j < i; j++) { let diff = 0; for (let q = 0; q < N * N; q++) diff += Math.abs(cells[i][q] - cells[j][q]); assert.ok(diff / N / N > 12, `clouds ${i} and ${j} differ`); }
});

test('by class: pistol small, shotgun broad, sniper largest with jets to the sides, silenced none', () => {
  const D = {}; for (const w of GUNS) { const m = made(w); D[w] = flashSizes(m.def.flash || m.k.flash, m.st.muzzle, WEAPONS[w].fam); if (WEAPONS[w].quiet) { assert.equal(D[w], null, w + ': silenced, no flash'); assert.equal(Object.keys(m.cards).length, 0, w); } else { assert.ok(m.cards.star && m.cards.hot, w); assert.equal(!!m.cards.flash, D[w].side > 0, w); } }
  const max = (f) => Math.max(...LOUD.filter((w) => WEAPONS[w].fam === f).map((w) => D[w].ball)), min = (f) => Math.min(...LOUD.filter((w) => WEAPONS[w].fam === f).map((w) => D[w].ball));
  assert.ok(max('sidearm') < min('rifle') && max('smg') < min('rifle'), 'pistols and SMGs smaller than rifles');
  assert.ok(max('rifle') < min('shotgun') && max('rifle') < min('sniper'), 'shotguns and snipers larger than rifles');
  assert.ok(max('sniper') >= max('shotgun'));
  for (const w of LOUD) { assert.ok(D[w].ball >= 0.10 && D[w].ball <= 0.36, `${w}: ${D[w].ball}`); assert.ok(D[w].reach > 0 && D[w].reach <= 0.42, 'pushed forward, not a beam'); }
  for (const w of LOUD.filter((q) => WEAPONS[q].fam === 'sniper')) assert.ok(D[w].side > 0.1, w + ': side jets');
  assert.equal(D.pulse.side, 0, 'no brake, no side jets');
});

test('seen by day, no blinding in the dark, softer behind the sight and for people who asked for less movement', () => {
  const A = {}; newFlash(A, makeRng(1)); const at = (ads, calm, room) => ({ ...flashNow(A, ads, calm, room) }), day = at(0, false, 1), dark = at(0, false, 0.05), sight = at(1, false, 1), calm = at(0, true, 1);
  assert.equal(day.power, 1); assert.ok(dark.cool > day.cool && dark.power >= 0.9 && dark.size <= 0.85 * day.size && dark.glare < day.glare, 'smaller, less white and with less glare in the dark');
  A.flash = 0.013; assert.ok(at(0, false, 1).burn > 0.2 && at(0, false, 1).cool > 0.05, 'the second frame is torn and cooler'); A.flash = FLASH_T;
  assert.equal(sight.size, 0.64, 'under two thirds of its full width when the sight is up'); assert.ok(sight.drop > 0, 'and lower');
  assert.match(GAS_GLSL, /AIM_GAP \* uGas\[ 3 \]\.y \* \( 1\.0 - smoothstep/, 'torn open round the aim point, by as much as the sight is up'); assert.equal(sight.hole, 1); assert.equal(day.hole, 0, 'no hole at the hip: the gas never gets to the dot');
  assert.ok(calm.on && calm.core === 1 && day.core === 0, 'calm: the core alone'); assert.ok(calm.power <= 0.6 && calm.size <= 0.55 * day.size && calm.glare <= 0.5 && calm.glare > 0, 'small, soft, with a weak light');
  assert.ok(WISP.quiet < WISP.loud, 'a silenced weapon leaves a little smoke after every shot');
});

test('at the hip it is a third smaller than with its full width', () => {
  for (const w of LOUD) { const m = made(w), D = flashSizes(m.def.flash || m.k.flash, m.st.muzzle, WEAPONS[w].fam), want = /rifle|smg|sidearm/.test(WEAPONS[w].fam) ? 0.67 : 0.71; assert.ok(D.hip >= 0.6 && D.hip <= want, `${w}: ${D.hip}`); }
  const A = {}; newFlash(A, makeRng(2)); assert.equal(flashNow(A, 0, false, 1, 0.65).size, 0.65); assert.equal(flashNow(A, 1, false, 1, 0.65).size, 0.64, 'with the sight up as it was');
});

test('wherever the muzzle is held, the gas keeps clear of the dot and of the middle of somebody at nine metres', () => {
  const r = makeRng(11); let whole = 0, n = 0;
  for (const w of LOUD) {
    const m = made(w), s = flashSizes(m.def.flash || m.k.flash, m.st.muzzle, WEAPONS[w].fam);
    for (let i = 0; i < 200; i++) {
      const x = (r() < 0.5 ? -1 : 1) * (0.03 + r() * 0.12), y = -0.10 + r() * 0.12, z = 0.45 + r() * 0.6, lx = -0.12 + r() * 0.24, ly = -0.08 + r() * 0.16, size = s.hip * (0.88 + r() * 0.22), long = 0.8 + r() * 0.4;
      const fit = fitGas(x, y, z, lx, ly, s, size, long), k = size * fit; if (gapOf(x, y, z, 0) < 0.04) continue; n++; if (fit === 1) whole++;      // a muzzle this close to the dot has no room for any gas
      assert.ok(fit >= 0.12 && fit <= 1);
      for (const [ahead, rad] of [[0.3, 0.58 * s.ball], [1, 0.383 * s.ball], [0, s.side]]) if (rad) { const d = ahead * s.reach * k * long; assert.ok(gapOf(x + lx * d, y + ly * d, z + d, rad * k) >= CLEAR - 1e-9, `${w} at ${[x, y, z].map((q) => q.toFixed(3))}`); }
    }
  }
  assert.ok(n > 1500 && whole > 0.2 * n, `${whole} of ${n} at their full size`); assert.ok(BODY > 0.02);
});

test('less than a third of it is left on the second frame', () => {
  const N = 48, B = Array.from({ length: SHAPES }, (_, i) => gasCell('ball', i, N)), G = gasCell('grain', 0, N), r = makeRng(4), A = {}; let one = 0, two = 0;
  const cl = (v, a, b) => Math.min(b, Math.max(a, v)), at = (d, x, y) => d[cl(((cl(y, -0.484, 0.484) + 0.5) * N) | 0, 0, N - 1) * N + cl(((cl(x, -0.484, 0.484) + 0.5) * N) | 0, 0, N - 1)] / 255;
  const area = (F) => {                                                        // the shader's own sum (GAS_GLSL): how much of the card is covered
    const ca = Math.cos(A.flashRoll), sa = Math.sin(A.flashRoll), cb = Math.cos(A.gasTurn), sb = Math.sin(A.gasTurn); let c = 0;
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const x = (i + 0.5) / N - 0.5, y = (j + 0.5) / N - 0.5, dens = Math.max(at(B[A.gasA], x * ca - y * sa, x * sa + y * ca), at(B[A.gasB], (x * cb - y * sb) * 1.16 + 0.05, (x * sb + y * cb) * 1.16 - 0.04));
      const d = dens * 1.5 - 0.31 + (at(G, (x + 0.5) * 0.55 + A.tearX - 0.5, (y + 0.5) * 0.55 + A.tearY - 0.5) - 0.5) * 0.42 - F.burn, q = cl((d + 0.05) / 0.39, 0, 1); if (q * q * (3 - 2 * q) > 0.1) c++;
    }
    return c * F.size * F.size;
  };
  for (let i = 0; i < 40; i++) { newFlash(A, r); one += area(flashNow(A, 0, false, 1)); A.flash -= 1 / 60; two += area(flashNow(A, 0, false, 1)); }
  assert.ok(two > 0.08 * one && two <= one / 3, (two / one).toFixed(2));
});

test('gas leaves in front of a muzzle: on the glass the middle of the cloud is never on the stock side of it, on the first frame and on the second', () => {
  const r = makeRng(11), A = {};
  for (const w of LOUD) {
    const m = made(w), s = flashSizes(m.def.flash || m.k.flash, m.st.muzzle, WEAPONS[w].fam);
    for (let i = 0; i < 200; i++) {
      const x = (r() < 0.5 ? -1 : 1) * (0.03 + r() * 0.12), y = -0.10 + r() * 0.12, z = 0.45 + r() * 0.6, lx = -0.12 + r() * 0.24, ly = -0.08 + r() * 0.16; newFlash(A, r); let fit = 1;
      for (const frame of [1, 2]) {
        const F = flashNow(A, 0, false, 1, s.hip), size = A.flashSize * F.size; fit = Math.min(fit, fitGas(x, y, z, lx, ly, s, size, A.flashLong));
        const d = 0.3 * s.reach * size * fit * A.flashLong, cx = (x + lx * d) / (z + d), cy = (y + ly * d) / (z + d);        // the middle of the cloud on the glass
        const fx = lx * z - x, fy = ly * z - y, l = Math.hypot(fx, fy);                                                      // which way the barrel points there
        assert.ok(((cx - x / z) * fx + (cy - y / z) * fy) / l >= -1e-9, `${w}, frame ${frame}, muzzle at ${[x, y, z].map((q) => q.toFixed(3))}: ${(((cx - x / z) * fx + (cy - y / z) * fy) / l).toFixed(3)} behind it`);
        A.flash -= 1 / 60;
      }
    }
  }
});

test('smoke after a shot: from the hip a thread that thins out, longer off a hot barrel, and none before the target with the sight up', () => {
  const run = (heat, o = {}) => { const out = []; for (let t = 0; t < 2; t += 1 / 60) out.push(threadOf(heat * Math.exp(-1.1 * t), !!o.quiet, t, o.gap ?? 0.85, o.ads ?? 0)); return out; };
  const secs = (s) => s.filter((k) => k > 0).length / 60;
  const one = run(0.55), hot = run(1);
  assert.ok(secs(one) > 0.25 && secs(one) < 0.6, `one shot of the shotgun smokes for ${secs(one).toFixed(2)} s`);
  assert.ok(secs(hot) > 1.4 * secs(one) && secs(hot) < 1.1, `a hot barrel for ${secs(hot).toFixed(2)} s`);
  for (const s of [one, hot]) { const last = s.filter((k) => k > 0).pop(); assert.ok(last < 0.2 && Math.max(...s) > 0.5 && Math.max(...s) <= 1, 'it thins out, it does not stop'); }
  assert.equal(secs(run(0.55, { ads: 1 })) + secs(run(1, { ads: 1 })) + secs(run(1, { ads: 0.4 })), 0, 'sight up: the muzzle is under the dot, the thread would stand before the target');
  assert.ok(threadOf(1, false, 0.3, 0.85, 0.2) < threadOf(1, false, 0.3, 0.85, 0), 'thinner while the sight comes up');
  assert.equal(threadOf(1, false, 0.05, 0.1, 0), 0, 'not between the rounds of held fire'); assert.ok(threadOf(1, false, 0.2, 0.1, 0) > 0, 'but once it stops');
  assert.equal(threadOf(0.05, false, 0.2, 0.3, 0), 0, 'cold'); assert.ok(threadOf(0.05, true, 0.2, 0.3, 0) > 0, 'a silenced one shows it sooner');
});

test('the packed weapons are held so that their fire has room beside the dot: on a small phone a shotgun shows at least as much of it as a rifle', async () => {
  const { edgeFor } = await import('../../src/render/viewmodel.js'), box = { window: {} }; vm.createContext(box); const wide = {};
  for (const w of LOUD) {
    vm.runInContext(fs.readFileSync(new URL(`../../assets/guns/gun-${w}.js`, import.meta.url), 'utf8'), box);
    const d = box.window.PT_GUNS[w].def, s = flashSizes(d.flash, stylesOf(WEAPONS[w], d).muzzle, WEAPONS[w].fam), { p, r } = d.hip, feel = d.feel || BUILDERS[w](new Kit(1, true)).feel, D = Math.PI / 180;
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler((r[0] + 0.77 * feel.rise) * D, r[1] * D, r[2] * D, 'YXZ'));      // on the frame of the shot the kick has lifted it most of the way
    const m = new THREE.Vector3(...d.muzzle).applyQuaternion(q), f = new THREE.Vector3(0, 0, -1).applyQuaternion(q), x = m.x + p[0] * edgeFor(667 / 375), y = m.y + p[1], z = -(m.z + p[2]);
    const k = s.hip * fitGas(x, y, z, f.x / -f.z, f.y / -f.z, s, s.hip, 1); wide[w] = s.ball * k / (z + 0.3 * s.reach * k);
  }
  const all = Object.entries(wide).map(([w, v]) => w + ' ' + v.toFixed(3)).join(', '), of = (fam) => LOUD.filter((w) => WEAPONS[w].fam === fam).map((w) => wide[w]);
  assert.ok(Math.min(...of('shotgun')) >= wide.pulse, all); assert.ok(Math.min(...Object.values(wide)) >= 0.075, all);
});
