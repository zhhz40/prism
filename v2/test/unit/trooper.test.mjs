// The figures' pack: small enough, whole, read back by the game's own inflate exactly as it was written; and the bodies it
// holds stand inside the volumes the host shoots at (const.js), with every weapon, at every level, for the men and the five.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import zlib from 'node:zlib';
import * as C from '../../src/core/const.js';
globalThis.self = globalThis; vm.runInThisContext(fs.readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'));
const { Trooper: T, LOOKS, BOSS_LOOKS, LEVELS, KITS, KEY_SEEN, geometry } = await import('../../src/render/trooper.js');
const text = fs.readFileSync(new URL('../../assets/trooper-pack.js', import.meta.url), 'utf8');
const D = JSON.parse(text.slice('window.PT_TROOPER='.length, text.lastIndexOf(';')));
const GUNS = ['rifle', 'smg', 'shotgun', 'sniper', 'pistol', 'heavy', 'blade'], BOSSES = C.BOSSES.map((b) => b.id), B = T._b;
const tris = (l, g, b) => geometry(l, g || 'rifle', b).index.count / 3;
T._load(D);

test('figures: the pack is at most 1.25 MB (1.6 MB is the budget), two WebP pictures of 1024, one set of vertices, lists for every weapon, leader and piece of kit at four levels', () => {
  assert.ok(text.length <= 1250e3, String(text.length)); assert.equal(D.v, 2); assert.ok(D.verts < 32768);
  assert.match(D.a, /^data:image\/webp;base64,/); assert.match(D.b, /^data:image\/webp;base64,/);
  for (const k of ['base', 'std', 'hv', ...GUNS.map((g) => 'g:' + g), ...BOSSES.map((b) => 'b:' + b), ...new Set(KITS.flat().map((n) => 'k:' + n))]) { assert.equal(D.sets[k].length, LEVELS, k); assert.ok(D.sets[k].every(([at, n], l) => n % 3 === 0 && (n > 0 || l > 1) && at + n <= D.idx), k); }
  assert.deepEqual(D.bones, Object.keys(B).slice(0, D.bones.length)); assert.ok(Math.max(...geometry(0, 'heavy', 'anvil').attributes.aJoint.array.filter((v, i) => i % 4 < 3)) < T._count()); assert.ok(LOOKS.length >= 3); assert.deepEqual(Object.keys(BOSS_LOOKS).sort(), BOSSES.slice().sort());
});
test('figures: triangles for each distance, whoever it is and whatever it carries', () => {
  const most = [15500, 6900, 2900, 1200], leader = [17500, 8000, 3600, 1550];
  for (let l = 0; l < LEVELS; l++) { for (const g of GUNS) assert.ok(tris(l, g) <= most[l] && tris(l, g) > most[l] * 0.4, `${g} level ${l}: ${tris(l, g)}`); for (const b of BOSSES) assert.ok(tris(l, 'heavy', b) <= leader[l], `${b} level ${l}: ${tris(l, 'heavy', b)}`); }
});
test('figures: the ring of a far one on the middle tier: the same triangles once more in the same list, of corners of their own that lie on the first ones and are marked', () => {
  const g = geometry(3, 'rifle', '', 1), r = geometry(3, 'rifle', '', 1, true), n = g.index.count, at = r.attributes, p = at.position.array, t = at.aTan.array, j = at.aJoint.array;
  assert.equal(r.index.count, 2 * n); assert.deepEqual(Array.from(r.index.array.subarray(0, n)), Array.from(g.index.array), 'the man first: he hides the most of it'); assert.equal(geometry(2, 'rifle', '', 1, true).index.count, geometry(2, 'rifle', '', 1).index.count, 'only at the last level');
  for (let i = 0; i < n; i++) { const a = r.index.array[i], b = r.index.array[n + i]; assert.ok(t[a * 4 + 3] !== 0 && t[b * 4 + 3] === 0); for (let k = 0; k < 3; k++) assert.equal(p[a * 3 + k], p[b * 3 + k]); for (let k = 0; k < 4; k++) assert.equal(j[a * 4 + k], j[b * 4 + k]); }
  for (const q of [...GUNS.map((w) => [w, '']), ...BOSSES.map((b) => ['heavy', b])]) assert.ok(Math.max(...geometry(3, q[0], q[1], 2, true).index.array) < at.position.count && at.position.count < 32768, q.join());
});
test('figures: near ones are drawn fine, far ones light; a scope brings them near again; nothing flickers on a border', () => {
  for (const tier of [0, 1, 2]) { const l = [1.2, 4, 8, 18, 40].map((d) => T.levelFor(d, 1, tier, -1)); assert.ok(l.every((v, i) => !i || v >= l[i - 1]), l.join()); assert.equal(l[0], 0); assert.equal(l[4], 3); }
  assert.ok(T.levelFor(18, 4, 1, -1) < T.levelFor(18, 1, 1, -1)); assert.ok(T.levelFor(8, 1, 0, -1) >= T.levelFor(8, 1, 2, -1));
  let l = T.levelFor(10.3, 1, 1, -1), turns = 0; for (let i = 0; i < 60; i++) { const n = T.levelFor(10.5 + Math.sin(i) * 0.4, 1, 1, l); if (n !== l) turns++; l = n; } assert.ok(turns <= 1);
});
test('figures: the small inflate reads what zlib wrote (this pack, stored and fixed blocks)', () => {
  const geo = Buffer.from(D.geo, 'base64'), want = zlib.inflateRawSync(geo);
  assert.equal(want.length, D.raw); assert.ok(Buffer.from(T._inflate(geo, D.raw)).equals(want));
  const some = want.subarray(0, 70000);
  for (const opt of [{ level: 0 }, { strategy: zlib.constants.Z_FIXED }]) assert.ok(Buffer.from(T._inflate(zlib.deflateRawSync(some, opt), some.length)).equals(some));
});

const NAMES = Object.keys(B), DEG = Math.PI / 180, ROWS = new Float32Array(T._count() * 12);
function actor(o) { return { x: 0, z: 0, size: 1, bodyYaw: 0, legYaw: 20, tw: 20 * DEG, pitch: 0, spd: 0, dirX: 0, dirZ: -1, moveW: 0, phase: 0, ads: 1, alert: 1, hurt: 0, flinch: 0, flinchK: 0, pushX: 0, pushZ: 1, hitZone: 'body', kickSide: 1, yawRate: 0, accX: 0, accZ: 0, crouch: 0, brace: 0, seed: 0.37, boss: null, bossId: undefined, downWay: 0, downAt: 1, pt: new Float32Array(21), mo: T.memory(), ...o }; }
function settle(a, sp, sec) { for (let i = 0; i < sec * 60; i++) { a.spd = sp; a.moveW = sp > 0.3 ? 1 : 0; a.phase = (a.phase + sp / 60 / T.stride(sp)) % 1; a.x += a.dirX * sp / 60; a.z += a.dirZ * sp / 60; T.move(a, ROWS, 1 / 60, 1 + i / 60, 9, false, 0); } return a; }
/** Every corner of the figure as the graphics chip puts it, in the figure's own metres; `main` = the bone that moves it most. */
function skin(g) {
  const p = g.attributes.position.array, j = g.attributes.aJoint.array, w = g.attributes.aWeight.array, out = [];
  for (const i of new Set(g.index.array)) {
    const q = [0, 0, 0]; let best = 0; for (let k = 0; k < 3; k++) { const we = w[i * 4 + k] / 255; if (!we) continue; if (w[i * 4 + k] > w[i * 4 + best]) best = k; for (let r = 0; r < 3; r++) { const o = j[i * 4 + k] * 12 + r * 4; q[r] += we * (ROWS[o] * p[i * 3] + ROWS[o + 1] * p[i * 3 + 1] + ROWS[o + 2] * p[i * 3 + 2] + ROWS[o + 3]); } }
    out.push({ x: q[0], y: q[1], z: q[2], main: NAMES[j[i * 4 + best]], slot: j[i * 4 + 3] });
  }
  return out;
}
const HEAD = (v) => v.main === 'head', TORSO = (v) => /^(hips|spine|chest)$/.test(v.main), LEG = (v) => /^(shin|foot|toe)/.test(v.main), ARMS = (v) => /arm|hand|ftw|elb|gun|mag|pl|cape|clav/.test(v.main);
const share = (list, f) => list.filter(f).length / list.length;
test('figures: helmet and mask fill the head volume; chest, belly and legs lie in their bands: standing, shooting, on the run, at every level', () => {
  for (const [name, o, sp] of [['stand', {}, 0], ['watch', { ads: 0, alert: 0 }, 0], ['walk', {}, 1.8], ['run', {}, 4.2], ['aim up', { pitch: 25 * DEG }, 0], ['hurt', { hurt: 1 }, 1]]) for (let l = 0; l < LEVELS; l++) {
    const a = actor(o); settle(a, sp, 1.4); const v = skin(geometry(l, 'rifle', '')), head = v.filter(HEAD), torso = v.filter(TORSO), leg = v.filter(LEG), id = `${name}, level ${l}`;
    const r = (q) => Math.hypot(q.x, q.y - C.HEAD_Y, q.z); assert.ok(share(head, (q) => r(q) < C.HEAD_R + 0.03) > 0.86, `${id}: ${(share(head, (q) => r(q) < C.HEAD_R + 0.03) * 100).toFixed(0)} % of the head in the head volume`);
    let top = 0; for (let n = 0; n < (sp > 4 && !l ? 12 : 1); n++) { if (n) settle(a, sp, 0.05); top = Math.max(top, ...(n ? skin(geometry(l, 'rifle', '')).filter(HEAD) : head).map((q) => q.y)); } assert.ok(l && sp > 4 || top > C.HEAD_Y + (o.hurt ? 0 : 0.06), `${id}: ${top.toFixed(2)}`); assert.ok(share(torso, (q) => Math.hypot(q.x, q.z) < C.BODY_R && q.y < C.BODY_H + 0.09 && q.y > C.LEGS_Y) > 0.95, `${id}: torso ${share(torso, (q) => Math.hypot(q.x, q.z) < C.BODY_R && q.y < C.BODY_H + 0.09 && q.y > C.LEGS_Y).toFixed(3)}`);
    assert.ok(share(leg, (q) => q.y < C.LEGS_Y + 0.08) > 0.95, `${id}: legs`); if (!sp) assert.ok(Math.min(...leg.map((q) => q.y)) > -0.035 && Math.min(...leg.map((q) => q.y)) < 0.03, `${id}: soles at ${Math.min(...leg.map((q) => q.y)).toFixed(3)}`);
  }
});
test('figures: the five stand in the same volumes at their own size, and differ from each other in outline', () => {
  const box = {}; for (const b of BOSSES) {
    const a = actor({ boss: {}, bossId: b, size: C.bossOf(b).size }); settle(a, 0, 1.2); const v = skin(geometry(1, 'rifle', b)), head = v.filter((q) => HEAD(q)), torso = v.filter(TORSO);
    assert.ok(share(head, (q) => Math.hypot(q.x, q.y - C.HEAD_Y, q.z) < C.HEAD_R + 0.10) > 0.75, `${b}: head ${share(head, (q) => Math.hypot(q.x, q.y - C.HEAD_Y, q.z) < C.HEAD_R + 0.10).toFixed(2)}`); assert.ok(share(torso, (q) => Math.hypot(q.x, q.z) < C.BODY_R + 0.06) > 0.86, `${b}: torso ${share(torso, (q) => Math.hypot(q.x, q.z) < C.BODY_R + 0.06).toFixed(2)}`);
    const grid = new Set(v.filter((q) => q.main !== 'gun' && q.main !== 'mag').map((q) => Math.round(q.x / 0.06) + ':' + Math.round(q.y / 0.06))); box[b] = grid;
  }
  for (const a of BOSSES) for (const b of BOSSES) if (a < b) { let same = 0; box[a].forEach((k) => { if (box[b].has(k)) same++; }); const like = same / (box[a].size + box[b].size - same); assert.ok(like < 0.90, `${a} and ${b} are ${(like * 100).toFixed(0)} % the same shape`); }
});
test('figures: four ways a man is fitted out, each of them one list of triangles of the same vertices; head and mask are in all of them, and a leader wears his own', () => {
  const tri = KITS.map((_, k) => geometry(0, 'rifle', '', k)), n = tri.map((g) => g.index.count / 3);
  assert.equal(new Set(n).size, KITS.length, n.join()); assert.ok(Math.max(...n) === n[0] && Math.min(...n) > 0.8 * n[0], n.join());
  for (const g of tri) { assert.equal(g.attributes.position, tri[0].attributes.position); const v = skin(g), head = v.filter(HEAD); assert.ok(share(head, (q) => Math.hypot(q.x, q.y - C.HEAD_Y, q.z) < C.HEAD_R + 0.03) > 0.86); assert.ok(v.some((q) => q.slot === 5), 'the lens: no bare face'); }
  assert.equal(geometry(0, 'rifle', '', 0), geometry(0, 'rifle', '')); assert.equal(geometry(1, 'rifle', 'anvil', 3), geometry(1, 'rifle', 'anvil', 0));
  for (let l = 1; l < LEVELS; l++) for (let k = 0; k < KITS.length; k++) assert.ok(tris(l, 'rifle', '') >= geometry(l, 'rifle', '', k).index.count / 3);
});
test('figures: the patch of the team is dyed cloth, darker than the colour itself, and the lens is dark glass', () => {
  const u = { uTint: { value: Array.from({ length: 15 }, () => new THREE.Vector3()) }, uCloth: { value: [new THREE.Vector3(), new THREE.Vector3()] }, uBare: { value: new THREE.Vector4() }, uDust: { value: new THREE.Vector3() }, uWear: { value: new THREE.Vector3() }, uTeam: { value: new THREE.Color() } };
  for (const l of [...LOOKS, ...Object.values(BOSS_LOOKS)]) for (const team of [new THREE.Color(1, 0.12, 0.08), new THREE.Color(0.1, 0.5, 1)]) {
    T.dress(u, l, team, null, [0.5, 1, 1]); const t = u.uTint.value, patch = t[6], most = Math.max(team.r, team.g, team.b);
    assert.ok(Math.max(patch.x, patch.y, patch.z) < 0.45 * most, 'the patch is no lamp'); assert.ok(Math.max(t[5].x, t[5].y, t[5].z) <= 0.035, 'the lens is dark');
    assert.ok((team.r > team.b) === (patch.x > patch.z), 'and still the team\'s colour');
  }
  for (const l of LOOKS) { assert.equal(l.a.length, 3); assert.equal(l.c.length, 3); assert.equal(l.d.length, 3); const sat = (c) => (Math.max(...c) - Math.min(...c)) / Math.max(...c); assert.ok(sat(l.a) < 0.62, l.id + ' is no toy colour'); }
});
test('figures: who somebody is comes from the id alone: the same in every frame and match, and a squad of bots is spread over the uniforms and the kits', async () => {
  const { kinOf, lookOf, kitOf, tintsOf } = await import('../../src/render/actors.js'), ids = Array.from({ length: 40 }, (_, i) => 'b' + (i + 1)).concat(['host', 'p7k2', 'x']);
  for (const id of ids) { const k = kinOf(id); assert.ok(k >= 0 && k < 1, id + ' ' + k); assert.equal(kinOf(id), k); assert.ok(LOOKS[lookOf(k)] && KITS[kitOf(k)], id); }
  const bots = ids.slice(0, 12).map(kinOf), looks = bots.map(lookOf), kits = bots.map(kitOf);
  assert.equal(LOOKS[looks[0]].id, 'olive');                                                      // the first one a player meets
  assert.equal(new Set(looks.slice(0, 4)).size, 4, 'the first four bots wear four uniforms: ' + looks);
  for (const l of LOOKS.keys()) { assert.equal(looks.slice(0, 8).filter((x) => x === l).length, 2, 'of eight, each uniform twice: ' + looks); }
  assert.equal(new Set(kits.slice(0, 3)).size, 3, 'the first three are fitted out three ways: ' + kits); assert.equal(new Set(kits).size, KITS.length);
  assert.equal(new Set(bots.map((k, i) => looks[i] + '/' + kits[i])).size, 12, 'no two of twelve are the same man');
  const own = bots.map((k) => tintsOf(k).join()); for (let i = 0; i < 4; i++) for (let j = 0; j < i; j++) assert.ok((looks[i] !== looks[j]) + (kits[i] !== kits[j]) + (own[i] !== own[j]) >= 2, `b${j + 1} and b${i + 1}`);
  for (let n = 0; n < 3; n++) assert.equal(new Set(ids.map((i) => tintsOf(kinOf(i))[n])).size, 3, 'three lenses, three masks, three helmets'); assert.ok(new Set(own).size >= 7, 'of twelve: ' + own.join(' '));
  const n = LOOKS.map((_, l) => ids.filter((i) => lookOf(kinOf(i)) === l).length); assert.ok(Math.min(...n) >= 5, 'every uniform is worn: ' + n);
});
test('a hit: the place on the figure as it stands is found again on the figure as it was modelled, so the mark stays on the cloth when the man moves', () => {
  const out = [0, 0, 0];
  for (const [o, sp] of [[{}, 0], [{}, 3], [{ crouch: 1 }, 0]]) {
    settle(actor(o), sp, 1.2); const g = geometry(1, 'rifle', '', 1), p = g.attributes.position.array, v = skin(g), ids = [...new Set(g.index.array)], far = [];
    v.forEach((q, n) => { if (!/^(uarm|farm|thigh|shin|chest|hips)/.test(q.main) || q.slot > 3) return; T.bindPlace(ROWS, q.x, q.y, q.z, out); const i = ids[n] * 3; far.push(Math.hypot(out[0] - p[i], out[1] - p[i + 1], out[2] - p[i + 2])); });
    far.sort((a, b) => a - b); assert.ok(far.length > 800); assert.ok(far[far.length >> 1] < 0.05, 'half of all places within 5 cm: ' + far[far.length >> 1].toFixed(3)); assert.ok(far[Math.floor(far.length * 0.9)] < 0.13, 'nine of ten within 13 cm: ' + far[Math.floor(far.length * 0.9)].toFixed(3));
  }
});
test('the pack says what it is made from: every scan the baker names, and the body', () => {
  const mats = fs.readFileSync(new URL('../../tools/trooper/mats.py', import.meta.url), 'utf8'); for (const n of new Set(mats.match(/(Fabric|Leather|Plastic)\d+/g))) assert.ok(D.src.includes(n), n);
  assert.match(D.src, /MakeHuman base mesh \(CC0\).*ambientCG.*\(CC0\)/);
});
test('light on a figure: what the picture of the folds says is shut off is dark for a lamp from the side, not for one from the front', () => {
  const m = T.make(null, 1).mat, src = KEY_SEEN('occ', 'ndl').replace(/\bfloat (\w+) =/g, 'let $1 ='), f = new Function('occ', 'ndl', 'const { max, min, sqrt } = Math, inversesqrt = (x) => 1 / sqrt(x), saturate = (x) => min(1, max(0, x)); ' + src + ' return trSeen;');
  assert.ok(Math.abs(f(1, 0.3) - 1) < 1e-6, 'nothing near by: all of it'); assert.ok(Math.abs(f(0.5, 0.3) - 0.18) < 0.005, 'half shut off, light from the side: ' + f(0.5, 0.3)); assert.equal(f(0.5, 0.8), 1);
  let was = 0; for (let n = 0; n <= 1; n += 0.05) { assert.ok(f(0.6, n) >= was - 1e-9); was = f(0.6, n); }
  assert.ok(m.fragmentShader.includes(KEY_SEEN('a.b', 'ndl'))); assert.ok('TR_MORE' in m.defines && !('TR_MORE' in T.make(null, 0).mat.defines), 'the lowest step keeps its cheap one');
});
test('figures: the muzzle the tracers start from is where the drawn barrel ends', () => {
  for (const g of GUNS) { if (g === 'blade') continue; const a = actor({}); a.mo.want = g; settle(a, 0, 1); const v = skin(geometry(0, g, '')).filter((q) => q.main === 'gun'), end = v.reduce((m, q) => (q.z < m.z ? q : m)), d = Math.hypot(a.pt[3] - end.x, a.pt[4] - end.y, a.pt[5] - end.z); assert.ok(d < 0.06, `${g}: ${d.toFixed(3)} m`); }
});

test('figures over the camera picture: light with a direction, not an even haze; the fill from the front comes back only in the dark', async () => {
  const { figureMix } = await import('../../src/render/actors.js'), yard = figureMix(false, 1);
  assert.deepEqual(yard, { env: 1.4, fill: 0.34, lamps: 1, key: 1 });                      // the yard is lit by its own sun and sky: untouched
  for (const level of [0.9, 1.2, 1.6]) { const m = figureMix(true, level); assert.ok(m.env <= 0.8 && m.fill <= 0.1 && m.lamps < 0.8, JSON.stringify(m)); assert.ok(m.env * level < 0.52, 'the light from all round does not bleach the cloth: ' + m.env * level); assert.ok(m.key > m.env * 1.4, 'the lamp gives him his shape'); assert.ok(m.key * level < 0.95, 'a bright picture does not make him glow: ' + m.key * level); }
  assert.ok(figureMix(true, 0.3).fill >= 0.33); assert.ok(figureMix(true, 0.6).fill > figureMix(true, 0.9).fill && figureMix(true, 0.6).fill < figureMix(true, 0.3).fill);
});
test('figures: their file is fetched while the player is still on the home screen, so no stand-in is seen in the first match; not on a phone that saves data', async () => {
  const { figuresDue } = await import('../../src/render/actors.js');
  assert.equal(figuresDue('home', 0.5, false), false); assert.equal(figuresDue('home', 3, false), true); assert.equal(figuresDue('home', 60, true), false);
  for (const p of ['lobby', 'countdown', 'play']) assert.equal(figuresDue(p, 0, true), true); assert.equal(figuresDue('', 9, false), false);
});

test('figures: boots and gloves are dark leather on every uniform, never the colour of skin', () => {
  const luma = (c) => 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  for (const l of [...LOOKS, ...Object.values(BOSS_LOOKS)]) { assert.ok(luma(l.skin) <= 0.05 && luma(l.skin) < 0.5 * luma(l.a) + 0.012, (l.id || 'leader') + ' ' + luma(l.skin).toFixed(3)); assert.ok(l.skin[0] / l.skin[2] < 1.9, 'too red'); }
});
test('armour (the shield gear): no glowing ball round a soldier; a steel bar on the name plate says how much is left, down to the last point', async () => {
  const { armourBits } = await import('../../src/render/actors.js'), { GADGETS } = await import('../../src/core/const.js'), full = GADGETS.shield.absorb;
  const read = (e) => ({ thin: e % 2, share: Math.floor(e / 2) / 20 });                 // what the plate's shader makes of it
  for (const thin of [0, 1]) {
    assert.deepEqual(read(armourBits(thin, 0)), { thin, share: 0 }, 'none: no bar'); assert.deepEqual(read(armourBits(thin, full)), { thin, share: 1 });
    assert.equal(read(armourBits(thin, full / 2)).share, 0.5); assert.ok(read(armourBits(thin, 0.6)).share > 0, 'a last point still shows'); assert.equal(read(armourBits(thin, 300)).share, 1);
    for (const bad of [undefined, null, NaN, -4, 'x']) assert.deepEqual(read(armourBits(thin, bad)), { thin, share: 0 }, String(bad));
  }
  const src = (await import('node:fs')).readFileSync(new URL('../../src/render/actors.js', import.meta.url), 'utf8');
  assert.ok(!/hexLine|SphereGeometry\( ?1, 20, 12/.test(src), 'the ball is gone');
});

test('the plate of a real person can be read as far as a weapon reaches, and never jumps in size', async () => {
  const { markScale } = await import('../../src/render/lock.js'), { REACH } = await import('../../src/core/const.js');
  assert.ok(markScale(1) > markScale(10), 'larger at arm\'s length'); assert.equal(markScale(10), markScale(39.9));
  for (let d = 1.5; d < REACH; d += 0.5) { assert.ok(markScale(d) >= 0.7 * markScale(20), d + ' m: ' + markScale(d)); assert.ok(markScale(d) - markScale(d + 0.5) < (d < 5 ? 0.25 : 0.01), d + ' m: no jump'); }
  for (let d = 1.5; d < REACH; d += 0.5) { assert.ok(markScale(d, true) <= markScale(d) && markScale(d, true) >= 0.45 * markScale(20), 'a team-mate: ' + d); if (d <= 40) assert.equal(markScale(d, true), markScale(d)); }
  assert.ok(markScale(80, true) < 0.75 * markScale(80), 'two team-mates far away do not cover each other');
});
