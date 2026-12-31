// The flash at the player's own weapon: a torn cloud of hot gas for a frame or two, another one every shot.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
vm.runInThisContext(fs.readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'));
import { GAS_GLSL, BODY, CLEAR, gapOf, fitGas, SHAPES, FLASH_T, GLARE_T, WISP, flashSizes, flashNow, stepGlare, gasCell, gasCards, newFlash, setGas, threadOf } from '../../src/render/muzzle.js';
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

test('held fire: the light on weapon, sight and glove comes up once, stays and goes; it does not blink with every shot', () => {
  for (const gap of [0.07, 0.095, 0.13]) for (const dt of [1 / 60, 1 / 120, 1 / 30]) {
    const A = {}, r = makeRng(5), L = []; let next = 0, n = 0;
    for (let t = 0; t < 2; t += dt) { if (t >= next && n < 1 / gap) { newFlash(A, r, n ? gap * 1.6 + 0.03 : 0); next += gap; n++; } L.push(flashNow(A, 0, false, 1).glare); stepGlare(A, dt); }
    let hi = L[0], lo = 9, up = 1; for (const v of L) { if (v > lo + 0.1) { up++; hi = v; lo = 9; } else if (v < hi - 0.1) lo = Math.min(lo, v); }
    assert.ok(up <= 2, `every ${gap} s at ${Math.round(1 / dt)} a second: ${up} times up`); assert.equal(L[0], 1, 'a single shot as before'); assert.equal(L.at(-1), 0, 'and it goes out'); const on = L.slice(Math.ceil(2 * gap / dt), Math.floor(0.9 / dt)); assert.ok(Math.min(...on) > 0.2 && Math.max(...on) - Math.min(...on) < 0.02, 'steady between the shots');
  }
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

/** The shader's own sum, read out of its text one colour at a time (0 red, 1 green, 2 blue): what the eye gets from gas this dense
 *  before something `behind` (0 to 1 on the glass), and how much of the gas there is. */
function gasSum(A, F, least = 0.1) {
  const V = Array.from({ length: 4 }, () => ({ set(x, y, z, w) { Object.assign(this, { x, y, z, w }); } })), shine = Array.from({ length: 7 }, () => ({ setRGB(r, g, b) { this.c = [r, g, b]; }, lerp() {} })); setGas(V, shine, A, F, null);
  const js = GAS_GLSL.slice(GAS_GLSL.indexOf('float d ='), GAS_GLSL.lastIndexOf('}')).replace(/\/\/.*$/gm, '').replace(/d -= AIM_GAP[^;]*;/, '').replace(/vec3\(([^()]*)\)/g, '[$1][ch]').replace(/\b(float|vec3) /g, 'let ')
    .replace(/return vec4\( linearToOutputTexel\( vec4\( c, 1\.0 \) \)\.rgb \* a, (.*) \);/, (_, x) => `return [ enc( c ) * a, a, () => ${x.replace(/c\.b/g, 'blue')} ];`);
  const mix = (p, q, k) => p + (q - p) * k, smoothstep = (p, q, x) => { const t = Math.min(1, Math.max(0, (x - p) / (q - p))); return t * t * (3 - 2 * t); }, enc = (c) => c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055;
  const run = new Function('dens', 'torn', 'uGas', 'power', 'rim', 'ch', 'blue', 'mix', 'smoothstep', 'enc', js), rim = shine[4].c;
  return (dens, torn, behind) => {
    const one = (ch, blue) => run(dens, torn, V, V[1].w, rim[ch], ch, blue, mix, smoothstep, enc), a = one(2, 0)[1]; if (a < least) return null;
    const dec = (v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4, cover = one(2, dec(one(2, 0)[0] / a))[2]();
    return [0, 1, 2].map((ch) => Math.min(1, one(ch, 0)[0] + (1 - cover) * behind));
  };
}
test('a flame is white inside on both frames, orange only at its rim, and nowhere darker than what is behind it', () => {
  const N = 48, B = Array.from({ length: SHAPES }, (_, i) => gasCell('ball', i, N)), G = gasCell('grain', 0, N), lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  const look = (left, behind, room, calm) => {
    const r = makeRng(4), A = {}; let all = 0, white = 0, darker = 0, most = 0;
    for (let s = 0; s < 24; s++) {
      newFlash(A, r); A.flash = FLASH_T * left; const sum = gasSum(A, flashNow(A, 0, calm, room, 0.65));
      for (let i = 0; i < N * N; i += 3) { const c = sum(Math.max(B[A.gasA][i], B[A.gasB][N * N - 1 - i]) / 255, G[(i * 5 + s * 97) % (N * N)] / 255, behind); if (!c) continue; all++; if (Math.min(...c) >= 235 / 255) white++; if (lum(c) < behind - 2 / 255) darker++; most = Math.max(most, Math.min(...c)); }
    }
    return { white: white / all, darker: darker / all, most };
  };
  for (const [frame, left] of [['first', 1], ['second', 0.444]]) {
    const w = look(left, 0.35, 1, false).white; assert.ok(w >= 0.20 && w <= 0.75, `${frame} frame: ${(w * 100).toFixed(0)} % of it is white`);
    for (const behind of [0.1, 0.35, 0.7, 0.94]) { const d = look(left, behind, behind < 0.2 ? 0.05 : 1, false).darker; assert.ok(d <= 0.005, `${frame} frame before ${behind}: ${(d * 100).toFixed(1)} % of it is darker than that`); }
  }
  assert.ok(look(1, 0.1, 1, true).most < 0.6 && look(0.444, 0.1, 1, true).most < 0.6, 'for somebody who asked for less movement it never gets white');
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
test('loading and drawing go on low on the right: on both sizes of phone the muzzle, the magazine and whatever is pulled keep clear of the dot and of somebody under it', async () => {
  const { stagePoint } = await import('../../src/render/viewmodel.js'), { ASIDE } = await import('../../src/render/handmove.js'), { raisePose, DRAW } = await import('../../src/render/gunmotion.js'), box = { window: {} }; vm.createContext(box); let n = 0;
  for (const w of Object.keys(WEAPONS)) {
    const file = new URL(`../../assets/guns/gun-${w}.js`, import.meta.url); if (WEAPONS[w].melee || !fs.existsSync(file)) continue; vm.runInContext(fs.readFileSync(file, 'utf8'), box); n++;
    const d = box.window.PT_GUNS[w].def, h = d.hands, o = d.reload.pose, by = w === 'trident' ? [ASIDE[0], 0] : ASIDE, stance = { p: [o.p[0] + by[0], o.p[1] - by[1], o.p[2]], r: o.r }, style = stylesOf(WEAPONS[w], d).draw;
    for (const [W, H] of [[844, 390], [667, 375]]) {
      const px = (pose, p) => { const q = stagePoint(pose, p, W / H); return Math.hypot(q[0] * W / 2, q[1] * H / 2); };
      assert.ok(px(stance, d.muzzle) > 60, `${w} ${W}: loading, the muzzle ${px(stance, d.muzzle).toFixed(0)} px from the dot`);
      for (const k of ['cellAt', 'chargeAt', 'rackAt']) if (h[k]) assert.ok(px(stance, h[k]) > 115, `${w} ${W}: loading, ${k} ${px(stance, h[k]).toFixed(0)} px from the dot`);
      const act = DRAW[style].act; if (!act) continue;
      for (let u = act[0] + 0.05; u < act[1]; u += 0.02) { const m = raisePose(style, u, false, []), pose = { p: d.hip.p.map((v, i) => v + m[i]), r: d.hip.r.map((v, i) => v + m[i + 3]) }; assert.ok(px(pose, d.muzzle) > 50, `${w} ${W}: drawn, the muzzle ${px(pose, d.muzzle).toFixed(0)} px from the dot at ${u.toFixed(2)}`); if (h.chargeAt) assert.ok(px(pose, h.chargeAt) > 115, `${w} ${W}: drawn, the handle ${px(pose, h.chargeAt).toFixed(0)} px at ${u.toFixed(2)}`); }
    }
  }
  assert.ok(n >= 17, n + ' weapons');
});

test('every shot blazes, whatever is fired and however fast', () => {
  for (const w of LOUD) { const A = {}, r = makeRng(5), gap = WEAPONS[w].gap; for (let n = 0; n < 40; n++) { newFlash(A, r, n && gap <= 0.33 ? gap * 1.6 + 0.03 : 0, 50 + n * gap, false); assert.ok(!A.dull && flashNow(A, 0, false, 1).power > 0.5, `${w}, shot ${n + 1}`); } }
});

test('with reduced motion at most three bright flames in any one second, with a held trigger and with a quick finger, evenly apart in fast fire; every shot between them still leaves a faint glow', () => {
  const fire = (gap, held, secs = 6) => { const A = {}, r = makeRng(7), out = []; for (let n = 0; n * gap < secs; n++) { newFlash(A, r, n && held ? gap * 1.6 + 0.03 : 0, 50 + n * gap, true); const F = flashNow(A, 0, true, 1); assert.ok(F.on && F.power > 0.02 && F.size > 0.2, 'something is seen of every shot'); out.push({ t: n * gap, bright: !A.dull && F.power > 0.4 }); } return out; };
  const most = (s) => Math.max(...s.map((a) => s.filter((b) => b.bright && b.t >= a.t && b.t < a.t + 1).length));
  for (const w of LOUD) { const s = fire(WEAPONS[w].gap, WEAPONS[w].gap <= 0.33); assert.ok(most(s) <= 3, `${w}: ${most(s)}`); assert.ok(s[0].bright, 'the first always'); const n = s.filter((a) => a.bright).length; assert.ok(n >= Math.min(s.length, 6 * 2.2), `${w}: ${n} bright ones in six seconds`); if (WEAPONS[w].gap > 0.34) assert.ok(s.every((a) => a.bright), w + ': fires so slowly that nothing changes'); }
  for (const gap of [0.09, 0.14, 0.2, 0.25, 0.3]) assert.ok(most(fire(gap, false)) <= 3, 'a quick finger, every ' + gap);
  for (const gap of [0.062, 0.095, 0.12]) { const t = fire(gap, true).filter((a) => a.bright).map((a) => a.t), d = t.slice(1).map((v, i) => v - t[i]); assert.ok(Math.max(...d) - Math.min(...d) < 1e-6 && d[0] < 0.42, 'evenly: ' + d.map((v) => v.toFixed(2))); }
  const A = {}, r = makeRng(3); for (let i = 0; i < 9; i++) newFlash(A, r, 0, 200 + i * 0.1, true); newFlash(A, r, 0, 3, true); assert.equal(A.dull, false, 'the clock of the next match starts again');
  for (let i = 1; i < 6; i++) newFlash(A, r, 0, 3 + i * 0.1, true); A.glare = 0; newFlash(A, r, 0, 3.65, true); assert.ok(A.dull && flashNow(A, 0, false, 1).glare < 0.12, 'and the light on weapon and glove does not blink for it');
});

test('the glow of a shot between two bright ones has no white in it and changes the light of a place by less than a tenth, by day and at night, in the room and in the dark', () => {
  const N = 48, B = Array.from({ length: SHAPES }, (_, i) => gasCell('ball', i, N)), G = gasCell('grain', 0, N), lin = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), lum = (c) => 0.2126 * lin(c[0]) + 0.7152 * lin(c[1]) + 0.0722 * lin(c[2]);
  for (const [room, walls] of [[0.05, [0.03, 0.1, 0.2]], [0.37, [0.1, 0.3, 0.45]], [0.75, [0.1, 0.35, 0.6]], [1.1, [0.2, 0.5, 0.75]]]) for (const behind of walls) for (const calm of [false, true]) {
    const r = makeRng(4), A = {}; let all = 0, much = 0, seen = 0;
    for (let s = 0; s < 12; s++) {
      newFlash(A, r); A.dull = true; const sum = gasSum(A, flashNow(A, 0, calm, room, 0.65), 0.01);
      for (let i = 0; i < N * N; i += 5) { const c = sum(Math.max(B[A.gasA][i], B[A.gasB][N * N - 1 - i]) / 255, G[(i * 5 + s * 97) % (N * N)] / 255, behind); if (!c) continue; all++; const d = Math.abs(lum(c) - lum([behind, behind, behind])); if (d >= 0.1) much++; if (Math.max(...c.map((v) => v - behind)) > 0.04) seen++; assert.ok(c[0] >= c[2], 'red, not white'); }
    }
    assert.ok(much <= 0.01 * all, `light ${room}, wall ${behind}: ${(100 * much / (all || 1)).toFixed(0)} % of it changes by a tenth or more`); if (!calm) assert.ok(all > 0 && seen > 0.2 * all, `light ${room}, wall ${behind}: it is seen`);
  }
});
