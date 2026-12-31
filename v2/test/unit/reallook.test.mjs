// The real look after the blind comparison and the review (SPEC 13.22, "After the blind comparison"): what was found, as rules.
//   node --test test/unit/reallook.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { preprocess } from './glsl.mjs';
globalThis.self = globalThis; vm.runInThisContext(fs.readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'));
const { FILM, filmSoft, filmSlot, filmBlack, filmLift, SOFT_MAX } = await import('../../src/render/film.js');
const { hullShare, lineDots, LINE_FRAG, make, Trooper } = await import('../../src/render/trooper.js');
{ const text = fs.readFileSync(new URL('../../assets/trooper-pack.js', import.meta.url), 'utf8'); Trooper._load(JSON.parse(text.slice('window.PT_TROOPER='.length, text.lastIndexOf(';')))); }
const { figureMix, hueLeft, lineOf, stepFigures, veilOf } = await import('../../src/render/actors.js');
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

test('film: the black of what is drawn follows the camera\'s own: a pale yard in the sun lifts it, a dark room does not, and it comes slowly and goes within a second', () => {
  const after = (seen, sec, was = 0) => { for (let t = 0; t < sec; t += 1 / 60) was = filmBlack(was, seen, 1 / 60); return was; };
  const yard = after(0.215, 40) * 255; assert.ok(Math.abs(yard - 0.8 * 0.215 * 255) < 1, `the yard shows its darkest things at 57 of 255, the drawn ones end at ${yard.toFixed(0)} (11 before)`);
  assert.ok(after(0.5, 200) <= 0.18, 'fog or a white wall: no more than this'); assert.ok(after(0.004, 60) < 0.004, 'a dark room keeps its black'); assert.equal(after(-1, 60), 0, 'not known: nothing');
  assert.ok(after(0.5, 5) < 0.06, 'five seconds before a white wall (after the eight that vision.js remembers) do not make the weapon grey'); assert.ok(after(0.14, 13) > 0.11 && after(0.215, 20) > 0.16, 'a quarter of a minute in the yard does its work');
  // something dark comes into the picture: gone in under a second, and never a jump (1 of 255 is the least one can see)
  let was = 0.172, step = 0; for (let t = 0; t < 0.9; t += 1 / 60) { const now = filmBlack(was, 0.02, 1 / 60); step = Math.max(step, was - now); was = now; } assert.ok(was < 0.017, 'after 0.9 s: ' + was); assert.ok(step * 255 < 1.5, 'at most in one frame: ' + step * 255);
});

test('film: under the open sky by day the lift is small, or every man and the weapon would be milky in the sun: how far a man is told from a pale yard is his dark cloth', () => {
  assert.equal(filmLift(0.17, 0), 0.17, 'in a room as the camera shows it'); assert.ok(Math.abs(filmLift(0.17, 1) - 0.045) < 1e-9, 'under the sky no more than it was before'); assert.equal(filmLift(0.02, 1), 0.02); assert.ok(filmLift(0.18, 0.5) < 0.12);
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

test('outline: a far figure is drawn a second time for its line: in a draw of its own on the top tier, in the same draw on the middle one, not at all on the lowest', () => {
  assert.equal(hullShare(8, 1, 2), 1); assert.equal(hullShare(3, 1, 2), 0); assert.equal(hullShare(15, 4, 2), 0, 'through a scope it is near again');
  for (const d of [1, 5, 15, 40]) assert.equal(hullShare(d, 1, 0), 0);
  assert.equal(hullShare(15, 1, 1), 1); assert.equal(hullShare(20, 1, 1), 1); assert.equal(hullShare(15, 4, 1), 0, 'through a scope he is near'); assert.equal(hullShare(11.2, 1, 1), 0, 'nothing before the last level is surely there: ' + Trooper.levelFor(11.34, 1, 1, 2)); assert.equal(Trooper.levelFor(11.35, 1, 1, 2), 3);
  const mat = (t) => make(null, t), lines = (t, s) => preprocess(mat(t).mat[s].replace(/^\s*#(include|define).*$/gm, ''), mat(t).mat.defines); assert.ok(mat(1).u.uRing && !mat(0).u.uRing); assert.match(lines(1, 'vertexShader'), /aTan\.w == 0\.0/); for (const s of ['vertexShader', 'fragmentShader']) assert.ok(!/uRing|vEdge\.x > 5/.test(lines(0, s)), 'the lowest step has no line of it');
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
  const own = [9, 9, 9]; assert.equal(hueLeft(1, 1, 1, 0, own), own); assert.equal(hueLeft(...lamp, 1, own), own); assert.doesNotMatch(hueLeft.toString(), /\[\s*\w+\s*,/, 'asked three times a frame: it makes no list of its own');
  assert.ok(figureMix(true, 0.73).fill > 0.22 && figureMix(true, 0.73).fill < 0.3, 'seen, but not lit up: ' + figureMix(true, 0.73).fill);
});

test('outline: every step of the ladder draws the same thin line, the lowest one too', () => {
  const kept = (m) => { const out = [], on = [true]; for (const l of m.fragmentShader.split('\n')) { const t = l.trim(), q = /^#ifdef (\w+)/.exec(t); if (q) on.push(on[on.length - 1] && q[1] in m.defines); else if (/^#if /.test(t)) on.push(on[on.length - 1]); else if (t === '#endif') on.pop(); else if (on[on.length - 1]) out.push(l); } return out.join('\n'); };
  for (const tier of [0, 1]) { const m = make(null, tier).mat; assert.ok(kept(m).includes(LINE_FRAG), 'step ' + tier); assert.ok(m.extensions && m.extensions.derivatives, 'fwidth on an old phone'); }
});

test('before a bright window a man gets the veil a lens lays over everything dark there, and a lit fringe; without the engine\'s number he is drawn as before', () => {
  const glare = (k) => ({ dir: { x: 0, y: 0, z: -1 }, glare: () => k, glareCol: { r: 1, g: 0.9, b: 0.8 } }), v = new THREE.Vector4(9, 9, 9, 9);
  for (const none of [null, undefined, {}, { glare: null }, { glare: () => null, dir: {} }, { glare: () => NaN }, glare(0)]) { assert.equal(veilOf(none, 0, 0, -5, v.set(9, 9, 9, 9)), 0); assert.deepEqual(v.toArray(), [0, 0, 0, 0]); }
  assert.equal(veilOf(glare(1), 0, 0, -5, v), 1, 'how strong, for the outline: it must stand out from the lit edge'); assert.ok(v.x > 0.03 && v.x < 0.05 && v.y < v.x && v.z < v.y && v.w > 4, v.toArray().join()); const all = v.x;
  veilOf(glare(0.5), 0, 0, -5, v); assert.ok(v.x < 0.6 * all); veilOf(glare(0.6), 0, 0, -5, v); assert.ok(v.x < 0.12 * all, 'with a corner of the sky somewhere over his head he stays as dark as the stone beside him: ' + (v.x / all).toFixed(2)); assert.ok(veilOf(glare(0.95), 0, 0, -5, v) > 0.9); veilOf(glare(0.8), 0, 0, -5, v); assert.ok(v.x < 0.6 * all, 'beside the window, before the wall: half'); veilOf(glare(1), 5, 0, 0, v); assert.ok(v.x > 0.03 && v.w < 0.05, 'the lamp stands beside him: no fringe'); veilOf(glare(1), 0, 0, 5, v); assert.equal(v.w, 0, 'the lamp is behind the player');
  let asked = null; veilOf({ ...glare(1), glare: (...a) => { asked = a; return 1; } }, 3, 0, -4, v); assert.ok(Math.abs(Math.hypot(...asked) - 1) < 1e-6 && asked[0] > 0.59 && asked[2] < -0.79, 'asked with a direction: ' + asked);
  // near by a man fills the glass and is dark in every photo; the air and the lens lay their light over the far ones. The lit edge stays, and is a thin one
  const lay = [1.6, 3, 5, 9].map((d) => { veilOf(glare(1), 0, 0, -d, v); return [v.x, v.x * v.w]; }); assert.ok(lay[0][0] < 0.004 && lay[1][0] < 0.015, 'at 1.6 and 3 m his helmet stays as dark as the furniture: ' + lay); assert.ok(lay[2][0] > 0.6 * lay[3][0], 'at 5 m most of it');
  assert.ok(lay.every((q) => q[1] > 0.08 && q[1] < 0.3), 'the edge: ' + lay);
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

// ---- the sight up: numbers read out of the shaders' own text
const ss = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); }, mixed = (a, b, k) => a + (b - a) * k;
const js = (text, names) => new Function('smoothstep', 'mix', 'cos', 'max', ...names, 'return ' + text.replace(/\bdot\( [^()]* \)/g, 'facing') + ';').bind(null, ss, mixed, Math.cos, Math.max);

test('sight up: the flat of the receiver under it is no white slab, whatever its polish; bare metal and what faces the eye keep their gleam, and the lowest tier is not asked', () => {
  const g = src('realgun.js'), at = g.indexOf('rgLid = mix( 0.05'), text = /rgLid = (mix\( [\d.]+, rgLid, .*\));/.exec(g); assert.ok(text, 'a limit by the slant');
  const lid = js(text[1], ['rgLid', 'metalnessFactor', 'facing']);
  for (const open of [0.2, 1, 3]) {                                            // the limit by polish alone: dull, half polished, polished
    assert.ok(lid(open, 0, 0.15) <= 0.06, 'the deck, seen along it'); assert.ok(Math.abs(lid(open, 0, 0.8) - open) < 1e-9, 'a side that faces the eye'); assert.ok(Math.abs(lid(open, 1, 0.15) - open) < 1e-9, 'bare metal');
  }
  const gate = g.lastIndexOf('#if', at); assert.match(g.slice(gate, at), /^#if defined\( REAL_BUMP \) && ! defined\( REAL_HAND \)/, 'off on quality 0, and never on the gloves'); assert.ok(g.indexOf('#endif', gate) > at);
});

test('sight up: no coloured ring round the window; from the side the glass keeps the colour of its coating, and in the light of a lamp it takes the share of its colour the weapon takes', () => {
  const g = src('realgun.js'), text = /vec3 gCoat = (.*);\n/.exec(g)[1], one = js(text.replace('vec3( 0.0, 0.33, 0.67 )', 'band').replace(/ \+ 0\.06 \* vRim\.x/, ''), ['gGrey', 'gNv', 'band']);
  const strength = (thru, facing) => { const c = [0, 0.33, 0.67].map((b) => one(thru, facing, b)); return (Math.max(...c) - Math.min(...c)) / Math.max(...c); };
  for (const facing of [0.9, 0.95, 1]) assert.ok(strength(1, facing) <= 0.2, `looked through: ${strength(1, facing).toFixed(2)}`);
  assert.ok(strength(0, 0.75) > 0.6, 'from the side a coated lens is seen to be one');
  const grey = js(/float gGrey = (.*?);/.exec(g)[1].replace('vRim.x', 'rim'), ['gThru', 'rim']);
  assert.ok(grey(1, 0.75) === 1 && grey(1, 1) === 1 && grey(1, 0.4) === 0 && grey(0, 1) === 0, 'grey from the tube\'s wall outwards, not behind the lit mark, and not from the side');
  assert.match(g, /gSee = mix\( vec3\( gLum \), gSee, uEnvHue \);/); assert.match(g, /uEnvTint: PLACE\.tint, uEnvHue: PLACE\.hue, uFade/);
});

test('the lit mark of a sight on a white sky: a rim that takes four fifths of the light all round its bright heart; the heart is as large as it was', () => {
  const g = src('gunskin.js'), core = js(/float core = (smoothstep\(.*\));/.exec(g)[1], ['a']), cover = js('max( core, ' + /max\( core, (0\.42 .*? a \)) \) \) \* uFade/.exec(g)[1] + ' )', ['core', 'a']), glow = +/core \+ ([\d.]+) \* a/.exec(g)[1];
  const sky = 0.94, seen = (a) => { const c = core(a); return 0.8 * (c + glow * a * (1 - c)) + (1 - cover(c, a)) * sky; };      // 0.8: the least bright of the marks
  let dark = 1; for (let a = 0; a <= 1; a += 0.01) dark = Math.min(dark, seen(a));
  assert.ok(dark <= 0.20, `the rim before a white sky: ${dark.toFixed(2)}`); assert.equal(core(1), 1); assert.equal(cover(0, 0.02), 0, 'and no veil beyond it');
  const half = (() => { let a = 0; while (core(a) < 0.5) a += 0.001; return a; })(); assert.ok(half <= 0.655 && half >= 0.60, `the heart starts at ${half.toFixed(3)} of the picture's light, as it did at 0.65`);
});

test('weapon: a black coat turned flat to a window stays black; bare steel, rubbed edges and the paints of the shop may shine; the lowest step has no line of it', async () => {
  const { SHEEN } = await import('../../src/render/realgun.js'), body = (src('realgun.js').match(/\{ vec3 rgSum = [^]*?\n[^\n]*\n/) || [''])[0]; assert.ok(body && SHEEN <= 0.12);
  // the block itself, worked out for one grey: what is mirrored and what a lamp gleams go in, what is left of both comes out
  const js = body.trim().replace(/^\{|\}$/g, '').replace('${SHEEN}', SHEEN).replace(/vec3 (rgSum)/, 'let $1').replace(/float (rgY)/, 'let $1').replace(/max\( rgSum\.r, max\( rgSum\.g, rgSum\.b \) \)/, 'rgSum').replace(/reflectedLight\./g, 'L.').replace(/\b(max|min)\(/g, 'Math.$1(').replace(/mix\(/g, 'mix(');
  const run = new Function('L', 'metalnessFactor', 'uStock', 'mix', js + '; return L.indirectSpecular + L.directSpecular;'), f = (seen, lamp, metal = 0, stock = 1) => run({ indirectSpecular: seen, directSpecular: lamp }, metal, stock, (a, b, k) => a + (b - a) * k);
  assert.ok(Math.abs(f(0.05, 0.02) - 0.07) < 1e-9, 'a dull day: as it was'); assert.ok(f(0.6, 0.2) < 0.2, 'a bright window: ' + f(0.6, 0.2)); assert.ok(Math.abs(f(0.6, 0.2, 1) - 0.8) < 1e-9, 'steel'); assert.ok(Math.abs(f(0.6, 0.2, 0, 0) - 0.8) < 1e-9, 'paint');
  let was = 0; for (let v = 0; v < 3; v += 0.05) { assert.ok(f(v, 0) > was - 1e-9); was = f(v, 0); }
  assert.match(src('realgun.js'), /#if defined\( REAL_BUMP \) && ! defined\( REAL_HAND \)\n\/\/ a black coat stays black/);
});

test('outline: near by the line stays out of the folds on the top tier as on the two below: a red line between vest and arm is no outline', () => {
  const m = make(null, 2).mat, sh = { uniforms: {}, vertexShader: THREE.ShaderLib.standard.vertexShader, fragmentShader: THREE.ShaderLib.standard.fragmentShader }; m.onBeforeCompile.call(m, sh);
  const at = (s) => s.slice(s.indexOf(LINE_FRAG) + LINE_FRAG.length).match(/^\*max\(uWear\.w, .*?saturate\([\w.]+\*2\.5 - 0\.5\)\*saturate\(3\.4 - [\w.]+\*4\.0\)\)/);
  for (const s of [sh.fragmentShader, make(null, 1).mat.fragmentShader, make(null, 0).mat.fragmentShader]) { assert.ok(s.includes(LINE_FRAG)); assert.ok(at(s), s.slice(s.indexOf(LINE_FRAG), s.indexOf(LINE_FRAG) + 400)); }
});

test('outline: strong enough from a few steps away on, on the two lower tiers by day and on all three at night; and in a place that is nearly black it may fall on the weapon before his chest again', () => {
  // off: metres as they look in a picture 90 degrees wide (5, 6 and 8 m on a phone held level are 3.2, 3.9 and 5.2)
  const at = (tier, off, line, dark, level) => lineOf(tier, off, line, dark, level, []), was = (line) => 0.42 + 0.48 * line, night = 0.9;
  for (const tier of [0, 1, 2]) for (const off of [0.7, 1.3, 2]) { assert.ok(Math.abs(at(tier, off, 0, 0, 1)[0] - was(0)) < 1e-9 && Math.abs(at(tier, off, night, night, 0.72)[0] - was(night)) < 1e-9, 'at arm\'s length and at three metres as it was: a red sticker edge is no outline'); }
  for (const tier of [0, 1]) for (const [off, lo, hi] of [[3.2, 1.15, 1.25], [3.9, 1.25, 1.4], [5.2, 1.25, 1.4]]) { const k = at(tier, off, 0, 0, 1)[0] / was(0); assert.ok(k >= lo && k <= hi, `by day, tier ${tier}, ${off}: ${k.toFixed(2)}`); }
  for (const off of [3.2, 5.2, 9, 20]) assert.ok(Math.abs(at(2, off, 0, 0, 1)[0] - was(0)) < 1e-9, 'the best tier by day needs none');
  for (const tier of [0, 1, 2]) for (const off of [3.2, 3.9, 5.2]) { const k = at(tier, off, night, night, 0.72)[0]; assert.ok(k / was(night) >= 1.09 && k <= 1, `at night, tier ${tier}, ${off}: ${k.toFixed(2)}`); }
  for (const tier of [0, 1, 2]) for (const line of [0, 0.5, 1]) assert.ok(at(tier, 30, line, 0, 1)[0] <= 0.9 + 1e-9, 'far off by day no stronger than it was');
  // inside him: folds, belt and weapon
  for (const off of [2, 5, 9, 18.9]) assert.equal(at(1, off, 0, 0, 1)[1], 0, 'by day only where nobody sees a fold any more'); assert.ok(Math.abs(at(1, 27, 1, 0, 1)[1] - 0.5) < 1e-9);
  for (const level of [0.75, 0.72]) for (const off of [2, 5, 8]) assert.equal(at(1, off, night, 1, level)[1], 0, 'a dim room and a street at night: the edge alone');
  for (const off of [0.7, 1.7, 3.2]) assert.ok(at(1, off, night, 1, 0.37)[1] < 0.05, 'nearly black, but near by: the edge alone'); for (const off of [5.2, 8, 12]) assert.ok(at(1, off, night, 1, 0.37)[1] >= 0.75, 'nearly black, eight metres off: the weapon shows whose he is'); assert.ok(at(1, 7.8, night, 1, 0.563)[1] >= 0.6, 'an unlit street');
  let old = at(1, 6, night, 1, 0.8)[1]; for (let l = 0.8; l > 0.3; l -= 0.01) { const v = at(1, 6, night, 1, l)[1]; assert.ok(v >= old - 1e-9 && v - old < 0.08, 'no jump as it gets dark: ' + l); old = v; }
  for (const [dark, level] of [[0, 1], [1, 0.4]]) { let p = at(1, 0, dark, dark, level).slice(); for (let o = 0; o < 40; o += 0.05) { const q = at(1, o, dark, dark, level); assert.ok(q[0] >= p[0] - 1e-9 && q[0] - p[0] < 0.02 && q[1] >= p[1] - 1e-9 && q[1] - p[1] < 0.03, 'no jump on the way: ' + o); p = q.slice(); } }
  const own = [9, 9]; assert.equal(lineOf(1, 5, 0, 0, 1, own), own); assert.doesNotMatch(lineOf.toString(), /\[\s*\w+\s*,/, 'asked every frame for every man: no list of its own');
});
