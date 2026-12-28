// The soft shadows on the floor (src/render/floor.js): the quad each figure's shadow is drawn in.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeSoftShadows } from '../../src/render/floor.js';

// three.js as far as the shadows need it
const V = class { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; } };
const T = { DynamicDrawUsage: 1, DoubleSide: 2, CustomBlending: 5, OneFactor: 201, OneMinusSrcAlphaFactor: 205, Vector2: V, Vector3: V,
  InstancedBufferGeometry: class { constructor() { this.attributes = {}; this.instanceCount = 0; } setAttribute(n, a) { this.attributes[n] = a; } setIndex() {} },
  Float32BufferAttribute: class { constructor(a) { this.array = Float32Array.from(a); } }, InstancedBufferAttribute: class { constructor(a) { this.array = a; } setUsage() {} },
  ShaderMaterial: class { constructor(o) { Object.assign(this, o); } }, Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; } } };
const RAD = { iA: 0.105, iB: 0.17, iC: 0.17, iD: 0.075, iE: 0.075, iF: 0.05 };     // head, chest, hips, feet, muzzle: the rods of the shader

/** One soldier 3 m ahead under a key light; -> the quad (along the shadow from..to, across from..to) and what must lie in it. */
function shadowOf(key, soft, boss = false) {
  const S = makeSoftShadows(T), R = { isAR: true, quality: 1, camera: { position: { x: 0, y: 1.5, z: 0 } } };
  S.update(R, { G: { phase: 'play', players: [{ id: 'b', bot: 1, x: 0.4, z: -3, yaw: 30, speed: 0, alive: true, boss }] }, mods: {} }, key, 1, { soft, share: 0.25, fill: [1, 1, 1] });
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
  assert.ok(low[1] - low[0] > 5 && low[3] - low[2] < 1.9, 'a low sun: long, not wide: ' + JSON.stringify(low));
});

test('one owner for the shade under a figure: the floor says which figures it shades and how much, and takes their joints by name', () => {
  const S = makeSoftShadows(T), R = { isAR: true, quality: 1, camera: { position: { x: 0, y: 1.5, z: 0 } } }, told = [], asked = [];
  const pt = new Float32Array(21); pt.set([0.4, 1.7, -3, 0.9, 1.3, -3, 0.4, 1.3, -3, 0, 0, 0, 0.3, 0.03, -3, 0.5, 0.03, -3, 0.4, 0.95, -3]);
  const Actors = { figure: (id) => { asked.push(id); return id === 'near' ? { kind: 4, pt, x: 0.4, z: -3, state: 0 } : null; }, floorShade: (id, k) => told.push([id, +k.toFixed(2)]) };
  const players = [{ id: 'near', bot: 1, x: 0.4, z: -3, yaw: 0, speed: 0, alive: true }, { id: 'far', bot: 1, x: 0, z: -24, yaw: 0, speed: 0, alive: true },
    { id: 'gone', bot: 1, x: 0, z: -40, yaw: 0, speed: 0, alive: true }, { id: 'friend', x: 1, z: -2, yaw: 0, speed: 0, alive: true }];
  S.update(R, { G: { phase: 'play', players }, mods: { Actors } }, [-0.419, 0.857, -0.299], 1, { soft: 0.12, share: 0.25, fill: [1, 1, 1] });
  assert.deepEqual(told, [['near', 1], ['far', 0.5]], 'all of it near, half of it at 24 m, none past 30 m, and none for a real person');
  assert.ok(asked.includes('near') && S.mesh.geometry.instanceCount === 2);
  const at = S.mesh.geometry.attributes; assert.ok(Math.abs(at.iD.array[0] - (0.3 - 0.4)) < 1e-6 && Math.abs(at.iA.array[1] - 1.7) < 1e-6, 'the joints the figure is drawn with');
});
