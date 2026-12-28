// The real look after the blind comparison and the review (SPEC 13.22, "After the blind comparison"): what was found, as rules.
//   node --test test/unit/reallook.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
globalThis.self = globalThis; vm.runInThisContext(fs.readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'));
const { FILM, filmSoft, filmSlot, SOFT_MAX } = await import('../../src/render/film.js');
const { hullShare, lineDots, LINE_FRAG, make, Trooper } = await import('../../src/render/trooper.js');
{ const text = fs.readFileSync(new URL('../../assets/trooper-pack.js', import.meta.url), 'utf8'); Trooper._load(JSON.parse(text.slice('window.PT_TROOPER='.length, text.lastIndexOf(';')))); }
const { figureMix, hueLeft, stepFigures } = await import('../../src/render/actors.js');
const { viewStep, tintShare, dimOf, handHue } = await import('../../src/render/roomlight.js');
const { realLevel, realKey, stepLooks, stepReady } = await import('../../src/render/realgun.js');
const { makeWarmer } = await import('../../src/render/warm.js');
const src = (f) => fs.readFileSync(new URL('../../src/render/' + f, import.meta.url), 'utf8');

test('film: what is drawn is never softened by more than a dot, however soft the camera picture is', () => {
  assert.equal(SOFT_MAX, 0.5);
  assert.ok(filmSoft(0.26, 0.879) <= SOFT_MAX, 'a very soft picture (the yard of the photo set: 0.94 before)');
  assert.ok(filmSoft(0, 1) <= SOFT_MAX && filmSoft(0.05, 3) <= SOFT_MAX);
  assert.ok(Math.abs(filmSoft(0.609, 0.879) - 0.267) < 0.01, 'an ordinary room keeps its softness');
  assert.equal(filmSoft(0.9, 1), 0); assert.equal(filmSoft(-1, 1), 0.35);
  let was = 1; for (let s = 0; s <= 1; s += 0.05) { const v = filmSoft(s, 1); assert.ok(v <= was + 1e-9); was = v; }
  // the last pass (finish.js) takes its four neighbours from 0.55 + 0.9 x soft dots away
  assert.ok(0.55 + 0.9 * SOFT_MAX <= 1.0001);
});

test('film: a shader the driver still builds is not asked where its numbers go (that would wait for it); it is asked again later', () => {
  const calls = [], ext = { COMPLETION_STATUS_KHR: 0x91B1 }; let done = false;
  const gl = { getProgramParameter: (p, what) => { calls.push('param'); return what === ext.COMPLETION_STATUS_KHR ? done : true; }, getUniformLocation: (p, n) => { calls.push('loc'); return p.has ? { n } : null; } };
  assert.equal(filmSlot(gl, ext, { has: true }), undefined); assert.ok(!calls.includes('loc'));
  done = true; assert.deepEqual(filmSlot(gl, ext, { has: true }), { n: 'ptCam' }); assert.equal(filmSlot(gl, ext, { has: false }), null);
  assert.deepEqual(filmSlot(gl, null, { has: true }), { n: 'ptCam' }, 'a browser without the extension is asked at once, as before');
});

test('film: glass can leave the grain out, and the notice of the grain\'s numbers is in what ships', () => {
  assert.match(FILM, /#define PT_FILM/); assert.match(FILM, /vec3 ptFilm\( vec3 color, float ptG \)/); assert.match(FILM, /vec3 CustomToneMapping\( vec3 color \) \{ return ptFilm\( color, 1\.0 \); \}/);
  assert.match(FILM, /Hoskins[^\n]*MIT/); assert.match(src('finish.js'), /const LAST = `[^`]*Hoskins[^\n`]*MIT/);
  assert.match(src('realgun.js'), /ptFilm\( gl_FragColor\.rgb, 0\.0 \)/);
});

test('outline: only the top tier draws a far figure a second time for its line; the tiers below keep one draw a figure', () => {
  assert.equal(hullShare(8, 1, 2), 1); assert.equal(hullShare(3, 1, 2), 0); assert.equal(hullShare(15, 4, 2), 0, 'through a scope it is near again');
  for (const d of [1, 5, 15, 40]) { assert.equal(hullShare(d, 1, 1), 0); assert.equal(hullShare(d, 1, 0), 0); }
});

test('outline: about a dot and a half wide on the screen, the same on every phone', () => {
  assert.ok(lineDots(2) >= 1.4 && lineDots(2) <= 1.7, String(lineDots(2))); assert.ok(lineDots(1) >= 1.2 && lineDots(1.48) >= 1.2 && lineDots(1.48) < 1.5); assert.ok(lineDots(3) <= 2.5);
  assert.match(LINE_FRAG, /smoothstep\( 0\.1, 0\.4, vEdge\.y \)/, 'only where the edge points away from the body');
});

test('figures under the open sky by day take the light of ground and sky: nobody stands near black in the sun', () => {
  const room = figureMix(true, 1.15), sun = figureMix(true, 1.15, 0, 1), half = figureMix(true, 1.15, 0, 0.5);
  assert.deepEqual(figureMix(true, 1.15, 0, 0), room);
  assert.ok(sun.fill >= 0.25 && sun.lamps >= 1.5 * room.lamps && sun.env > room.env && sun.key === room.key, JSON.stringify(sun));
  assert.ok(half.lamps > room.lamps && half.lamps < sun.lamps);
  assert.deepEqual(figureMix(false, 1, 0, 1), figureMix(false, 1), 'the yard of the game has its own light');
});

test('figures in a dim place: a part of the lamp\'s colour stays on them and a little light comes from where you stand; a bright room, the sun and the yard are untouched', () => {
  for (const level of [0.9, 1, 1.15, 1.6]) assert.equal(dimOf(true, level), 0, 'bright: ' + level);
  for (const level of [0.75, 0.73, 0.5, 0.25]) assert.equal(dimOf(true, level), 1, 'dim: ' + level);
  assert.equal(dimOf(false, 0.3), 0, 'the yard has its own light'); let was = 1; for (let l = 0.7; l < 1; l += 0.01) { const d = dimOf(true, l); assert.ok(d <= was + 1e-9 && was - d < 0.08, 'no jump at ' + l); was = d; }
  // a warm lamp (the fire of the photo set): a man in its full colour sinks into the wall it lights
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], lamp = [2.2, 1.1, 0.5], left = hueLeft(...lamp, 1), on = left.map((v, i) => v * lamp[i]);
  assert.ok(Math.abs(lum(on) - lum(lamp)) < 1e-6, 'as bright as before'); for (let i = 0; i < 3; i++) assert.ok(Math.abs((on[i] / lum(on) - 1) / (lamp[i] / lum(lamp) - 1) - 0.3) < 1e-6, 'still the colour of the lamp, three tenths of it');
  assert.deepEqual(hueLeft(...lamp, 0), [1, 1, 1]); assert.deepEqual(hueLeft(0, 0, 0, 1), [1, 1, 1], 'no lamp yet'); assert.ok(hueLeft(1, 0.2, 0, 1).every(Number.isFinite));
  assert.ok(figureMix(true, 0.73).fill > 0.22 && figureMix(true, 0.73).fill < 0.3, 'seen, but not lit up: ' + figureMix(true, 0.73).fill);
});

test('outline: every step of the ladder draws the same thin line, the lowest one too', () => {
  const kept = (m) => { const out = [], on = [true]; for (const l of m.fragmentShader.split('\n')) { const t = l.trim(), q = /^#ifdef (\w+)/.exec(t); if (q) on.push(on[on.length - 1] && q[1] in m.defines); else if (/^#if /.test(t)) on.push(on[on.length - 1]); else if (t === '#endif') on.pop(); else if (on[on.length - 1]) out.push(l); } return out.join('\n'); };
  for (const tier of [0, 1]) { const m = make(null, tier).mat; assert.ok(kept(m).includes(LINE_FRAG), 'step ' + tier); assert.ok(m.extensions && m.extensions.derivatives, 'fwidth on an old phone'); }
});

test('the light against a window is eased: no jump from one camera sample to the next', () => {
  let v = 1.07, most = 0, t = 0; for (; t < 3; t += 1 / 60) { const n = viewStep(v, 0.4, 1 / 60); most = Math.max(most, v - n); assert.ok(n <= v && n >= 0.4); v = n; if (t < 0.99 && t > 0.95) assert.ok(v < 0.7 && v > 0.55, String(v)); }
  assert.ok(most < 0.012, String(most)); assert.ok(v < 0.45);
  assert.ok(Math.abs(viewStep(1, 0.4, 0.5) - viewStep(viewStep(1, 0.4, 0.25), 0.4, 0.25)) < 1e-9, 'the same at any frame rate');
  assert.equal(viewStep(0.8, 0.4, 0), 0.8); assert.equal(viewStep(0.8, 0.4, -1), 0.8);
});

test('the weapon takes the colour of a bright place part of the way: 65 % of the hue, all of the brightness', () => {
  const lum = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2], t = [1.46, 0.9, 0.6], o = tintShare(t, 0.65, []);
  assert.ok(Math.abs(lum(o) - lum(t)) < 1e-6); assert.ok(o[0] < t[0] && o[0] > 1 && o[2] > t[2] && o[2] < 1);
  assert.ok(Math.abs((o[0] / lum(o) - 1) / (t[0] / lum(t) - 1) - 0.65) < 1e-6);
  assert.deepEqual(tintShare([1, 1, 1], 0.65, []), [1, 1, 1]); assert.deepEqual(tintShare([0, 0, 0], 0.65, [9, 9, 9]), [0, 0, 0]);
});

test('weapon and gloves in a dim place take three tenths of the hue, as the figures do: a tan glove in the whole of an orange lamp is a bare hand', () => {
  for (const level of [0.9, 1, 1.6]) assert.ok(Math.abs(handHue(level) - 0.65) < 1e-9, 'bright: ' + level);
  for (const level of [0.75, 0.6, 0.25]) assert.ok(Math.abs(handHue(level) - 0.3) < 1e-9, 'dim: ' + level);
  let was = handHue(0.7); for (let l = 0.7; l < 1; l += 0.01) { const h = handHue(l); assert.ok(h >= was - 1e-9 && h - was < 0.03, 'no jump at ' + l); was = h; }
});

test('a packed weapon follows the ladder: stepped down, its material is the cheap one, not the one it was made with', () => {
  const mat = (d) => ({ defines: { ...d }, version: 0, set needsUpdate(v) { if (v) this.version++; } });
  const set = { real: true, level: 2, solid: mat({ REAL_BUMP: 1, REAL_MIX: 1 }), hand: mat({ REAL_HAND: 1, REAL_BUMP: 1 }) };
  assert.equal(realLevel(set, 2), false); assert.equal(set.solid.version, 0);
  assert.equal(realLevel(set, 0), true); assert.equal(set.level, 0);
  assert.ok(!('REAL_BUMP' in set.solid.defines) && !('REAL_MIX' in set.solid.defines) && !('REAL_BUMP' in set.hand.defines) && set.hand.defines.REAL_HAND === 1);
  assert.equal(set.solid.version, 1); assert.equal(set.hand.version, 1);
  assert.equal(realLevel(set, 1), true); assert.ok(set.solid.defines.REAL_BUMP === 1 && !('REAL_MIX' in set.solid.defines) && set.hand.defines.REAL_BUMP === 1);
  assert.equal(realLevel(set, 2), true); assert.ok(set.solid.defines.REAL_MIX === 1 && !('REAL_MIX' in set.hand.defines));
  // three.js names a shader by its defines in their order too: there and back again it must be the one that is there
  const to = lookOf(2, { env: null, left: 1 }), was = JSON.stringify(to.solid.defines); to.hand = { defines: {} }; realLevel(to, 0); realLevel(to, 2); assert.equal(JSON.stringify(to.solid.defines), was);
  assert.equal(realLevel({ real: false, solid: mat({}) }, 0), false, 'a built model has its own way (bumpLook)');
});

// ---- no shader is built at a step of the ladder: what a step needs stands ready in the scene from before the match
const lookOf = (level, o = {}) => ({ real: true, level, info: { pull: !!o.pull, mask: o.marks ? 2 : 1, flip: o.flip || [] }, solid: { envMap: o.env === null ? null : {}, defines: { ...(level > 0 ? { REAL_BUMP: 1 } : {}), ...(level > 1 ? { REAL_MIX: 1 } : {}), ...(o.env === null ? { REAL_PLAIN: 1 } : {}), ...(o.left ? { REAL_LEFT: 1 } : {}) }, userData: {} } });
test('the weapons: every shader a step of the ladder asks for has its stand-in, each only once, steps down before steps up', () => {
  const looks = [lookOf(1), lookOf(1, { marks: 1 }), lookOf(1, { pull: 1 })], at = (l, hand, q) => realKey(hand, q, l.info, !l.solid.envMap, 'REAL_LEFT' in l.solid.defines);
  const list = stepLooks(looks, [2, 1, 0], 1), keys = list.map((e) => e.key);
  assert.equal(new Set(keys).size, keys.length, 'none twice');
  for (const l of looks) for (const hand of [false, true]) assert.ok(keys.includes(at(l, hand, 0)), 'down: ' + at(l, hand, 0));
  for (const l of looks) assert.ok(keys.includes(at(l, false, 2)), 'up: the weapon itself');
  assert.ok(list.every((e) => e.spare === (e.level > 1 ? 2 : 1))); const first = list.findIndex((e) => e.spare === 2); assert.ok(list.slice(first).every((e) => e.spare === 2), 'steps down first');
  assert.deepEqual(stepLooks(looks, [2], 2), [], 'a ladder of one step needs nothing'); assert.deepEqual(stepLooks([{ real: false }], [2, 1, 0], 2), [], 'built models have one shader');
  assert.notEqual(at(lookOf(1, { left: 1, flip: [[1]] }), false, 0), at(lookOf(1), false, 0), 'left-handed is another shader');
});

test('the figures: a stand-in for each step down, whole and fading, and what a new figure wears then is the same shader', () => {
  const same = (a, b) => a.type === b.type && JSON.stringify(a.defines) === JSON.stringify(b.defines) && a.vertexShader === b.vertexShader && a.fragmentShader === b.fragmentShader && a.customProgramCacheKey() === b.customProgramCacheKey();
  const got = stepFigures(null, [2, 1, 0], 1), worn = (q) => got.filter((g) => g.tier === q).flatMap((g) => g.meshes.map((m) => m.material));
  for (const q of [1, 0]) { const m = make(null, q); assert.ok(worn(q).some((w) => same(w, m.mat)) && worn(q).some((w) => same(w, m.soft)), 'step ' + q); }
  assert.ok(worn(2).some((w) => w.isMeshStandardMaterial)); assert.ok(got.every((g) => g.meshes.every((m) => m.visible === false && m.userData.spare === (g.tier > 1 ? 2 : 1))));
  assert.deepEqual(stepFigures(null, [0], 0), []);
});

test('what is made ready for a step waits until everything the match needs is ready, and never holds that up', () => {
  const T = globalThis.THREE, drawn = [], info = { programs: [] }, gl = { getExtension: () => null, getProgramParameter: () => true };
  const r = { info, getContext: () => gl, getSize: (v) => v.set(4, 4), setViewport() {}, compile() {}, render(st) { drawn.push(st.children[st.children.length - 1].name + st.children.filter((c) => c.isPointLight).length); } };
  const W = makeWarmer(T, r), scene = new T.Scene(), geo = new T.BufferGeometry(), put = (name, spare, vis) => { const m = new T.Mesh(geo, new T.MeshStandardMaterial()); m.name = name; m.visible = !!vis; if (spare) m.userData.spare = spare; scene.add(m); return m; };
  scene.add(new T.PointLight()); for (const [n, k] of [['line', 1], ['dust', 0]]) put(n, k).material = new T.ShaderMaterial(); put('down', 1); put('up', 2); put('gun', 0, true); put('bot', 0);
  W.scan(scene, null); assert.ok(W.left > 0 && !W.free && scene.children.every((o) => !o.userData.ready)); W.hurry(); let guard = 0; while (!W.free && guard++ < 50) W.step(0.001); assert.ok(guard < 50);
  assert.ok(drawn.includes('gun1') && drawn.includes('bot1') && !drawn.some((d) => /down|up|line/.test(d)), drawn.join());
  put('late', 0); W.scan(scene, null); assert.ok(!W.free, 'something new came: it goes first'); while (W.left) W.step(1000);
  assert.ok(drawn.lastIndexOf('late1') < drawn.findIndex((d) => /down|up/.test(d)), drawn.join());
  assert.ok(scene.children.filter((o) => o.userData.spare).every((o) => o.userData.ready === true), 'and it says so');
  assert.deepEqual(drawn.filter((d) => /down/.test(d)).length, 2, 'with and without the lamp of a shot'); assert.deepEqual(drawn.filter((d) => /line/.test(d)).length, 2, 'a figure made while a shot lights the place is another shader, whether it takes light or not'); assert.deepEqual(drawn.filter((d) => /dust/.test(d)).length, 1); assert.deepEqual(drawn.filter((d) => /up/.test(d)).length, 2); assert.ok(drawn.findIndex((d) => /up/.test(d)) > drawn.map((d) => /down/.test(d)).lastIndexOf(true), 'a step up never comes in a match: last');
});

test('in the middle of a match a weapon takes the material of the step only if its shader is there; if not it keeps its own until the next menu', () => {
  const looks = [lookOf(2)], standing = new Map(stepLooks(looks, [2, 1, 0], 2).map((e) => [e.key, { userData: { spare: e.spare, ready: e.level === 1 } }])), l = looks[0]; l.been = new Set([2]);
  assert.equal(stepReady(l, 1, standing), true); assert.equal(stepReady(l, 0, standing), false, 'not ready yet: it would be built in the middle of a fight');
  assert.equal(stepReady(l, 2, standing), true, 'what it was made with is there'); assert.equal(stepReady(l, 0, new Map()), false);
  for (const m of standing.values()) m.userData.ready = true; assert.equal(stepReady(l, 0, standing), true);
});
