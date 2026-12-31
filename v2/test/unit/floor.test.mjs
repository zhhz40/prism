// The soft shadows on the floor (src/render/floor.js): the quad each figure's shadow is drawn in.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { makeSoftShadows } from '../../src/render/floor.js';
import { shader } from './glsl.mjs';

// three.js as far as the shadows need it
const V = class { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
const T = { DynamicDrawUsage: 1, DoubleSide: 2, CustomBlending: 5, OneFactor: 201, OneMinusSrcAlphaFactor: 205, Vector2: V, Vector3: V,
  InstancedBufferGeometry: class { constructor() { this.attributes = {}; this.instanceCount = 0; } setAttribute(n, a) { this.attributes[n] = a; } setIndex() {} },
  Float32BufferAttribute: class { constructor(a) { this.array = Float32Array.from(a); } }, InstancedBufferAttribute: class { constructor(a) { this.array = a; } setUsage() {} },
  ShaderMaterial: class { constructor(o) { Object.assign(this, o); } }, Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; this.userData = {}; this.children = []; } add(o) { this.children.push(o); } } };
const RAD = { iA: 0.105, iB: 0.17, iC: 0.17, iD: 0.075, iE: 0.075, iF: 0.05 };     // head, chest, hips, feet, muzzle: the rods of the shader on the lowest quality
const MADE = new Map(), numbers = (v) => (v && v.x !== undefined ? [v.x, v.y].concat(v.z !== undefined ? [v.z] : []) : v);
/** What the shadow's own shader paints on the floor for figure i: (along the shadow, across it, metres from the figure) -> { a, rgb }. only: 'cast' leaves the pool and the soles out. */
function painted(S, i = 0, only = '') {
  const m = S.mesh.material, key = JSON.stringify(m.defines || {}) + m.fragmentShader.length, u = {}, at = S.mesh.geometry.attributes; if (!MADE.has(key)) MADE.set(key, shader(m.fragmentShader, m.defines || {}));
  for (const n in m.uniforms) { const v = numbers(m.uniforms[n].value); u[n] = Array.isArray(v) && n !== 'uCol' ? v.slice(0, 2) : v; } if (only === 'cast') u.uPool = u.uTouch = 0;
  const four = (n) => Array.from(at[n].array.slice(i * 4, i * 4 + 4)), v = { vK: four('iAt'), vA: four('iA'), vB: four('iB'), vC: four('iC'), vD: four('iD'), vE: four('iE'), vF: four('iF') }, d = u.uDir;
  return (al, ac) => { const c = MADE.get(key)({ ...u, ...v, vQ: [d[0] * al - d[1] * ac, d[1] * al + d[0] * ac] }); return c ? { a: c[3], rgb: c.slice(0, 3) } : { a: 0, rgb: [0, 0, 0] }; };
}
/** One soldier before the camera under a key light; o: his own things, light: those of the place. */
function soldier(key, o = {}, light = {}, R = {}) {
  const S = makeSoftShadows(T);
  S.update({ isAR: true, quality: 1, camera: { position: { x: 0, y: 1.5, z: 3 } }, ...R }, { G: { phase: 'play', players: [{ id: 'b', bot: 1, x: 0, z: 0, yaw: 0, speed: 0, alive: true, ...o }] }, mods: o.mods || {} }, key, 1, light && { soft: 0.03, share: 0.62, fill: [1, 1, 1], tints: [[1, 1, 1]], sky: 1, black: 0, film: 0, ...light });
  return S;
}
const unit = (v) => { const l = Math.hypot(...v); return v.map((x) => x / l); };

/** One soldier 3 m ahead under a key light; -> the quad (along the shadow from..to, across from..to) and what must lie in it. */
function shadowOf(key, soft, boss = false) {
  const S = makeSoftShadows(T), R = { isAR: true, quality: 0, camera: { position: { x: 0, y: 1.5, z: 0 } } };
  S.update(R, { G: { phase: 'play', players: [{ id: 'b', bot: 1, x: 0.4, z: -3, yaw: 30, speed: 0, alive: true, boss }] }, mods: {} }, key, 1, { soft, share: 0.25, fill: [1, 1, 1], tints: [[1, 1, 1]], sky: 0, black: 0, film: 0 });
  const at = S.mesh.geometry.attributes, u = S.mesh.material.uniforms, box = Array.from(at.iBox.array.slice(0, 4)), g = at.iAt.array[3], must = [];
  for (const n of Object.keys(RAD)) { const [x, y, z] = at[n].array; must.push({ n, al: x * u.uDir.value.x + z * u.uDir.value.y + y * u.uCot.value, ac: -x * u.uDir.value.y + z * u.uDir.value.x, r: RAD[n] * g + 0.012 + soft * y, x, z }); }
  return { S, box, must, g, u, n: S.mesh.geometry.instanceCount };
}

test('the quad of a shadow holds all of it: every rod with its blur, the pool under the body, the soles', () => {
  for (const [key, soft, boss] of [[[-0.419, 0.857, -0.299], 0.12, false], [[0.6, 0.3, 0.742], 0.03, false], [[-0.294, 0.8, -0.523], 0.3, true]]) {
    const { box, must, g, u, n, S } = shadowOf(key, soft, boss); assert.equal(n, 1);
    for (const m of must) assert.ok(box[0] <= m.al - m.r && box[1] >= m.al + m.r && box[2] <= m.ac - m.r && box[3] >= m.ac + m.r, `${m.n} of ${JSON.stringify(key)}: ${JSON.stringify(box)} against ${m.al.toFixed(2)}, ${m.ac.toFixed(2)} +- ${m.r.toFixed(2)}`);
    // the wide pool ends where the shader says, and the quad reaches as far round hips and chest
    const wide = Math.sqrt(+/1\.0 - pd \* pd \/ ([\d.]+)/.exec(S.mesh.material.fragmentShader)[1]) * g; assert.ok(wide > 0.6 * g && wide < 0.9 * g, 'the wide pool: ' + wide);
    for (const m of must.filter((q) => q.n === 'iB' || q.n === 'iC')) { const al = m.x * u.uDir.value.x + m.z * u.uDir.value.y; assert.ok(box[0] <= al - wide && box[1] >= al + wide && box[2] <= m.ac - wide && box[3] >= m.ac + wide, 'the pool under ' + m.n); }
    for (const m of must.filter((q) => q.n === 'iD' || q.n === 'iE')) { const al = m.x * u.uDir.value.x + m.z * u.uDir.value.y; assert.ok(box[0] <= al - 0.38 * g && box[1] >= al + 0.38 * g && box[2] <= m.ac - 0.38 * g && box[3] >= m.ac + 0.38 * g, 'the sole ' + m.n); }
  }
});

test('...and is no wider than that: every pixel of it is worked out, on the slowest phone too', () => {
  const room = shadowOf([-0.419, 0.857, -0.299], 0.12).box, area = (b) => (b[1] - b[0]) * (b[3] - b[2]);
  assert.ok(area(room) < 4.6, 'the usual light of a room: ' + area(room).toFixed(2) + ' m2');              // the plain blob of before: 3.3 m2
  const low = shadowOf([0.6, 0.3, 0.742], 0.03).box;
  assert.ok(low[1] - low[0] > 3 && low[1] - low[0] < 4 && low[3] - low[2] < 1.9, 'a low sun: long, not wide: ' + JSON.stringify(low));
});

test('one owner for the shade under a figure: the floor says which figures it shades and how much, and takes their joints by name', () => {
  const S = makeSoftShadows(T), R = { isAR: true, quality: 1, camera: { position: { x: 0, y: 1.5, z: 0 } } }, told = [], asked = [];
  const pt = new Float32Array(21); pt.set([0.4, 1.7, -3, 0.9, 1.3, -3, 0.4, 1.3, -3, 0, 0, 0, 0.3, 0.03, -3, 0.5, 0.03, -3, 0.4, 0.95, -3]);
  const Actors = { figure: (id) => { asked.push(id); return id === 'near' ? { kind: 4, pt, x: 0.4, z: -3, state: 0 } : null; }, floorShade: (id, k) => told.push([id, +k.toFixed(2)]) };
  const players = [{ id: 'near', bot: 1, x: 0.4, z: -3, yaw: 0, speed: 0, alive: true }, { id: 'far', bot: 1, x: 0, z: -26, yaw: 0, speed: 0, alive: true },
    { id: 'gone', bot: 1, x: 0, z: -40, yaw: 0, speed: 0, alive: true }, { id: 'friend', x: 1, z: -2, yaw: 0, speed: 0, alive: true }];
  S.update(R, { G: { phase: 'play', players }, mods: { Actors } }, [-0.419, 0.857, -0.299], 1, { soft: 0.12, share: 0.25, fill: [1, 1, 1], tints: [[1, 1, 1]], sky: 0, black: 0, film: 0 });
  assert.deepEqual(told, [['near', 1], ['far', 0.5]], 'all of it near, half of it at 26 m, none past 30 m, and none for a real person');
  assert.ok(asked.includes('near') && S.mesh.geometry.instanceCount === 2);
  const at = S.mesh.geometry.attributes; assert.ok(Math.abs(at.iD.array[0] - (0.3 - 0.4)) < 1e-6 && Math.abs(at.iA.array[1] - 1.7) < 1e-6, 'the joints the figure is drawn with');
});

const SUNS = [0, 40, 90, 150, 180, 250, 310].map((d) => unit([Math.sin(d / 57.3), 0.95, -Math.cos(d / 57.3)]));
test('the sun shadow is that of a body: shoulders wider than hips, one piece from the boots to the helmet', () => {
  const key = unit([0, 0.95, 1]), S = soldier(key), at = painted(S, 0, 'cast'), dark = S.mesh.geometry.attributes.iAt.array[2], cot = S.mesh.material.uniforms.uCot.value, on = (x, y) => at(y * cot, x).a / dark;      // he looks along the light: a point of him at height y, x to his side
  for (const side of [-1, 1]) { assert.ok(on(side * 0.21, 1.42) > 0.8, `beside the chest, at the shoulders: ${on(side * 0.21, 1.42).toFixed(2)}`); assert.ok(on(side * 0.21, 0.92) < 0.45, `beside the hips: ${on(side * 0.21, 0.92).toFixed(2)}`); }
  const wide = (y) => { let n = 0; for (let x = -0.6; x <= 0.6; x += 0.01) if (on(x, y) > 0.5) n++; return n / 100; };
  assert.ok(wide(1.40) > 1.25 * wide(0.95), `${wide(1.40)} m at the shoulders, ${wide(0.95)} m at the hips`);
  for (const k of SUNS) { const Q = soldier(k), q = painted(Q, 0, 'cast'), c = Q.mesh.material.uniforms.uCot.value; for (let y = 0.95; y <= 1.7; y += 0.05) { let most = 0; for (let x = -0.15; x <= 0.15; x += 0.05) most = Math.max(most, q(y * c, x).a / Q.mesh.geometry.attributes.iAt.array[2]); assert.ok(most > 0.75, `a gap at ${y.toFixed(2)} m: ${most.toFixed(2)}`); } }
});

test('...and covers the shadow his own mesh would throw, whichever way he stands and whatever he holds', async () => {
  globalThis.self = globalThis; vm.runInThisContext(fs.readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'));
  const { Trooper: M, geometry } = await import('../../src/render/trooper.js'), text = fs.readFileSync(new URL('../../assets/trooper-pack.js', import.meta.url), 'utf8'); M._load(JSON.parse(text.slice('window.PT_TROOPER='.length, text.lastIndexOf(';'))));
  const ROWS = new Float32Array(M._count() * 12), C = 0.04, NA = 90, NC = 90, got = [];
  for (const [gun, ads] of [['rifle', 1], ['rifle', 0], ['pistol', 1], ['sniper', 1]]) {
    const a = { x: 0, z: 0, size: 1, bodyYaw: 0, legYaw: 20, tw: 0.35, pitch: 0, spd: 0, dirX: 0, dirZ: -1, moveW: 0, phase: 0, ads, alert: ads, hurt: 0, flinch: 0, flinchK: 0, pushX: 0, pushZ: 1, hitZone: 'body', kickSide: 1, yawRate: 0, accX: 0, accZ: 0, crouch: 0, brace: 0, seed: 0.37, boss: null, downWay: 0, downAt: 1, kind: 4, state: 0, pt: new Float32Array(21), mo: M.memory() }; a.mo.want = gun;
    for (let i = 0; i < 90; i++) M.move(a, ROWS, 1 / 60, 1 + i / 60, 9, false, 0);
    const g = geometry(2, gun, ''), p = g.attributes.position.array, j = g.attributes.aJoint.array, w = g.attributes.aWeight.array, ix = g.index.array, V = new Float32Array(p.length);
    for (const i of new Set(ix)) for (let k = 0; k < 3; k++) for (let r = 0; r < 3; r++) { const m = j[i * 4 + k] * 12 + r * 4; V[i * 3 + r] += w[i * 4 + k] / 255 * (ROWS[m] * p[i * 3] + ROWS[m + 1] * p[i * 3 + 1] + ROWS[m + 2] * p[i * 3 + 2] + ROWS[m + 3]); }
    for (const key of SUNS.filter((_, i) => i % 2 === 0)) {
      const S = soldier(key, { mods: { Actors: { figure: () => a } } }, { soft: 0.001 }), at = painted(S, 0, 'cast'), dark = S.mesh.geometry.attributes.iAt.array[2], h = Math.hypot(key[0], key[2]), d = [-key[0] / h, -key[2] / h], cot = h / key[1], real = new Uint8Array(NA * NC);
      const X = (i) => (V[i * 3] * d[0] + V[i * 3 + 2] * d[1] + V[i * 3 + 1] * cot + 0.9) / C, Y = (i) => (-V[i * 3] * d[1] + V[i * 3 + 2] * d[0] + 1.8) / C;
      for (let t = 0; t < ix.length; t += 3) {      // his mesh laid flat along the light
        const [ax, bx, cx] = [X(ix[t]), X(ix[t + 1]), X(ix[t + 2])], [ay, by, cy] = [Y(ix[t]), Y(ix[t + 1]), Y(ix[t + 2])], f = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay); if (Math.abs(f) < 1e-6) continue;
        for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x <= Math.min(NA - 1, Math.ceil(Math.max(ax, bx, cx))); x++) for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y <= Math.min(NC - 1, Math.ceil(Math.max(ay, by, cy))); y++) { const u = ((bx - x) * (cy - y) - (cx - x) * (by - y)) / f, v = ((cx - x) * (ay - y) - (ax - x) * (cy - y)) / f; if (u > -0.1 && v > -0.1 && u + v < 1.1) real[x * NC + y] = 1; }
      }
      let both = 0, any = 0; for (let x = 0; x < NA; x++) for (let y = 0; y < NC; y++) { const r = real[x * NC + y], s = at(x * C - 0.9, y * C - 1.8).a > dark / 2 ? 1 : 0; both += r & s; any += r | s; } got.push(both / any);
    }
  }
  if (process.env.SAY) console.log(got.map((v) => v.toFixed(2)).join(" ")); const mean = got.reduce((s, v) => s + v, 0) / got.length; assert.ok(mean > 0.68 && Math.min(...got) > 0.58, `shared share of the two shapes: ${mean.toFixed(3)}, least ${Math.min(...got).toFixed(3)} (the five rods of before: 0.54)`);
});

test('nothing of a shadow is cut off at the edge of its quad: on that edge the shader paints nothing, on every quality', () => {
  for (const quality of [0, 1, 2]) for (const key of SUNS.concat([unit([0.6, 0.3, 0.742])])) for (const [soft, yaw, boss] of [[0.03, 0, false], [0.12, 70, false], [0.3, 200, true]]) {
    const S = soldier(key, { yaw, boss, speed: 3 }, { soft }, { quality }), at = painted(S), [a0, a1, n0, n1] = S.mesh.geometry.attributes.iBox.array;
    for (let i = 0; i <= 40; i++) { const al = a0 + (a1 - a0) * i / 40, ac = n0 + (n1 - n0) * i / 40; for (const [x, y] of [[a0, ac], [a1, ac], [al, n0], [al, n1]]) assert.ok(at(x, y).a < 0.02, `quality ${quality}, light ${key.map((v) => v.toFixed(2))}, soft ${soft}: ${at(x, y).a.toFixed(3)} at the edge (${x.toFixed(2)}, ${y.toFixed(2)})`); }
  }
});

test('the lowest quality keeps its five rods, and what a step of the ladder brings stands ready in the scene (warm.js)', () => {
  const step = (q) => { const S = soldier(SUNS[1], {}, {}, { quality: q }); return { now: S.mesh.material, other: S.mesh.children[0], S }; };
  const low = step(0), mid = step(1), best = step(2), body = (m) => 'BODY' in (m.defines || {});
  assert.ok(!body(low.now) && body(mid.now) && body(best.now));
  for (const o of [low, mid, best]) { assert.ok(o.other.material !== o.now && body(o.other.material) !== body(o.now), 'the other shader'); assert.ok(o.other.visible === false && o.other.userData.spare > 0 && o.other.geometry === o.S.mesh.geometry, 'a hidden stand-in with the same quads'); }
});

/** What is left of a floor of brightness g (0..1 as displayed) in the middle of the shadow, and under the darkest point of all. */
function left(S, g) {
  const dark = S.mesh.geometry.attributes.iAt.array[2], cast = painted(S, 0, 'cast'), all = painted(S), cot = S.mesh.material.uniforms.uCot.value, over = (c, k) => (g * (1 - c.a) + c.rgb[k]) / g; let least = 9;
  for (let x = -0.4; x < 1; x += 0.04) for (let y = -0.4; y < 0.4; y += 0.04) { const c = all(x, y); for (let k = 0; k < 3; k++) least = Math.min(least, over(c, k) * g); }
  return { core: over(cast(1.25 * cot, 0), 1), red: over(cast(1.25 * cot, 0), 0), blue: over(cast(1.25 * cot, 0), 2), least, dark };
}
test('a shadow in the sun is a shade, not a hole: it ends on the black the camera itself shows, takes the colour of the sky, and its edge is as soft as the picture', () => {
  const key = unit([0, 0.8, 0.6]), at = (black, up = [1, 1, 1], sky = 1) => soldier(key, {}, { black, tints: [up], sky });
  const deep = left(at(0.02), 0.6), pale = left(at(0.2), 0.6);
  assert.ok(deep.core > 0.40 && deep.core < 0.50, `a picture with real black: ${deep.core.toFixed(3)} of the ground is left`); assert.ok(pale.core > 0.58 && pale.core < 0.68, `a pale picture: ${pale.core.toFixed(3)}`);
  assert.ok(pale.least > 0.17, `never much darker than the picture's black, under the soles either (there a little: the last test): ${pale.least.toFixed(3)}`);
  const blue = left(at(0.2, [0.85, 0.99, 1.3]), 0.6); assert.ok(blue.blue > 1.1 * blue.red, `the light left in a shadow is that of the sky: red ${blue.red.toFixed(2)}, blue ${blue.blue.toFixed(2)}`);
  assert.ok(at(0.02).mesh.material.uniforms.uSoft.value >= 0.06, 'outdoors'); assert.ok(soldier(key, {}, { film: 0.5 }).mesh.material.uniforms.uSoft.value > 0.07, 'a soft picture');
  // indoors the shade under a figure stays as it was: what holds him on the floor
  const room = soldier(unit([-0.419, 0.857, -0.299]), {}, { soft: 0.12, share: 0.25, sky: 0, black: 0 }), u = room.mesh.material.uniforms; assert.ok(Math.abs(room.mesh.geometry.attributes.iAt.array[2] - 0.38) < 0.02 && u.uSoft.value === 0.12, `${room.mesh.geometry.attributes.iAt.array[2]}, ${u.uSoft.value}`);
  // the training yard: as dark and as blue as the shadow map of the best quality draws it (measured on its asphalt: red 0.54, green 0.60, blue 0.67 of the lit ground)
  const Y = soldier(key, {}, {}, { isAR: false }), y = left(Y, 0.6); assert.ok(y.core > 0.5 && y.core < 0.64 && y.red < y.core && y.blue > y.core, `the training yard: ${[y.red, y.core, y.blue].map((v) => v.toFixed(2))}`);
});

test('in a low sun the whole body still lies within 3 m of the feet: further out the floor is seldom flat and free', () => {
  for (const quality of [0, 1]) { const S = soldier(unit([0, 0.35, 1]), {}, {}, { quality }), at = painted(S, 0, 'cast'), dark = S.mesh.geometry.attributes.iAt.array[2]; assert.ok(at(2.6, 0).a > 0.7 * dark, `the helmet: ${at(2.6, 0).a.toFixed(2)} of ${dark.toFixed(2)}`); for (let y = -0.4; y <= 0.4; y += 0.05) { const p = at(3, y); assert.ok(!p || p.a < 0.1 * dark, `3 m out: ${p && p.a}`); } assert.ok(S.mesh.geometry.attributes.iBox.array[1] <= 3.2, String(S.mesh.geometry.attributes.iBox.array[1])); }
});

test('in the training yard the best quality has a shadow map for those near by; everybody else gets this shadow, or they would have none', () => {
  const pt = new Float32Array(21); pt.set([0, 1.7, 0, 0.5, 1.3, 0, 0, 1.2, 0, 0, 0, 0, -0.1, 0.03, 0, 0.1, 0.03, 0, 0, 0.95, 0]); const fig = (more) => ({ mods: { Actors: { figure: () => ({ kind: 4, pt, x: 0, z: 0, state: 0, ...more }) } } });
  const drawn = (more, R) => soldier(SUNS[1], fig(more), {}, { isAR: false, quality: 2, ...R }).mesh.geometry.instanceCount;
  assert.equal(drawn({ casts: true }), 0, 'he is in the map'); assert.equal(drawn({ casts: false }), 1, 'he is not'); assert.equal(drawn({}), 0, 'nobody says: as before');
  assert.equal(drawn({ casts: true }, { quality: 1 }), 1, 'below the best quality there is no map'); assert.equal(drawn({ casts: true }, { isAR: true }), 1, 'nor is there a floor for it in the real world');
});
test('right under the soles it is darker than the camera\'s black out in the open: there no light comes from anywhere, and the man stands on the floor', () => {
  const at = (q) => { const S = soldier(unit([0.6, 0.6, 0.5]), {}, { black: 0.124, share: 0.62 }, { quality: q }), p = painted(S), f = S.mesh.geometry.attributes.iD.array, u = S.mesh.material.uniforms.uDir.value, al = f[0] * u.x + f[2] * u.y, ac = -f[0] * u.y + f[2] * u.x; let dark = p(al, ac), cast = 1; 
    for (let s = 0.5; s < 1.6; s += 0.05) { const c = p(al + s, ac); if (c.a > 0.4) cast = Math.min(cast, c.rgb[0] / c.a); } return { sole: dark.rgb[0] / dark.a, a: dark.a, cast }; };
  const p = at(1); assert.ok(p.a > 0.85); assert.ok(Math.abs(p.cast - 0.124) < 0.002, 'the cast shadow ends on the black of the camera: ' + p.cast); assert.ok(p.sole < 0.09 && p.sole > 0.06, 'under the sole two thirds of it: ' + p.sole);
  assert.ok(Math.abs(at(0).sole - 0.124) < 0.002, 'the lowest quality keeps its shader');
});
