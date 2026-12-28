// The packed blasters: every pack opens, is whole, stays small, and carries what the viewmodel asks of it.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { PACKED, IN_HAND, openMesh, openSteps, inflate, nextPacks } from '../../src/render/gunpack.js';
import { handRig, handBones, handSkin } from '../../src/render/handpose.js';
import { deflateRawSync } from 'node:zlib';

const read = (id) => { const w = {}, src = fs.readFileSync(new URL(`../../assets/guns/gun-${id}.js`, import.meta.url), 'utf8'); new Function('window', src)(w); return { data: w.PT_GUNS[id], size: src.length }; };
test('inflate undoes deflate for stored, fixed and dynamic blocks', () => {
  for (const n of [0, 5, 300, 70000]) { const a = new Uint8Array(n).map((_, i) => (i * i * 7 + (i >> 5)) & 255); for (const level of [0, 1, 9]) assert.deepEqual(inflate(new Uint8Array(deflateRawSync(a, { level })), n), a); }
});
test('packs come most urgent first, two at a time, and a slow one holds up nobody', () => {
  const e = (id, pri, no, state = 'wait', at = 0) => ({ id, pri, no, state, at });
  assert.deepEqual(nextPacks([e('volt', 2, 1), e('spark', 1, 2), e('hands', 0, 3), e('pulse', 0, 4)], 0), ['hands', 'pulse']);
  assert.deepEqual(nextPacks([e('hands', 0, 1, 'asked'), e('volt', 2, 2), e('spark', 1, 3)], 100), ['spark'], 'one lane left: what is carried goes before what is shown');
  assert.deepEqual(nextPacks([e('a', 1, 1, 'asked'), e('b', 1, 2, 'asked'), e('c', 1, 3), e('d', 0, 4)], 100), ['d'], 'what is in the hand never waits');
  assert.deepEqual(nextPacks([e('a', 1, 1, 'asked', 0), e('b', 1, 2, 'asked', 9500), e('c', 1, 3)], 10000), ['c'], 'a pack that hangs gives its place away');
  assert.deepEqual(nextPacks([e('a', 1, 1, 'gone'), e('b', 1, 2, 'open'), e('c', 1, 3)], 0), ['c'], 'a missing pack is passed over');
});
test('a pack can be opened in small steps, with the same result', () => {
  const m = read('pulse').data.mesh, g = openSteps(m); let n = 0, r; while (!(r = g.next()).done) n++;
  assert.ok(n > 15, `${n} steps`); assert.deepEqual(r.value.index, openMesh(m).index);
});
for (const id of [...Object.keys(PACKED), 'hands']) {
  test(`pack ${id}: whole mesh, small file, pictures inside`, () => {
    const { data, size } = read(id), m = openMesh(data.mesh);
    assert.ok(size < 350 * 1024, `${size} bytes`);
    assert.ok(m.index.every((i) => i < m.n) && m.index.length === m.t * 3);
    for (const a of [m.pos, m.nrm, m.tan]) assert.ok(a.every(Number.isFinite));
    for (let i = 0; i < m.n; i++) assert.ok(Math.abs(Math.hypot(m.nrm[i * 3], m.nrm[i * 3 + 1], m.nrm[i * 3 + 2]) - 1) < 0.03);
    for (const k of ['col', 'orm', 'nrm']) assert.match(data[k].slice(0, 30), /^data:image\/webp;base64,/);
    if (id === 'edge') { const d = data.def; assert.ok(d.hands.R && !d.hands.hold && m.names.includes('body') && d.swing.quick && d.swing.heavy); assert.equal(d.poses.grip.curl.length, 4); return; }      // one hand, nothing to load
    if (id !== 'hands') { const d = data.def; for (const k of ['muzzle', 'sight', 'eject']) assert.equal(d[k].length, 3, k); for (const k of ['R', 'hold', 'cell']) assert.ok(d.hands[k], k); for (const k of ['grip', 'hold']) assert.equal(d.poses[k].curl.length, 4); assert.ok(m.names.includes('body') && m.names.includes('bolt') && m.names.includes('cell')); }
  });
}
test('the hand bends without tearing: every vertex stays near the hand in every pose', () => {
  const { data } = read('hands'), m = openMesh(data.mesh), rig = handRig(data.joints, data.tback), far = (data.sleeve || 0.35) + 0.1;      // the sleeve reaches that far behind the wrist
  for (const p of [...Object.values(data.poses), ...Object.values(read('pulse').data.def.poses), ...['grip', 'free', 'hold', 'cell', 'pull'].map((k) => data.fit.pulse[k])]) { const s = handSkin(m, handBones(rig, { ...data.poses.hold, ...p })); assert.ok(s.pos.every((v) => Number.isFinite(v) && Math.abs(v) < far)); }
  assert.ok(data.sleeve > 0.5 && data.sleeve < 0.7, 'an arm long, so that nothing has to draw it out'); for (const id of [...Object.keys(PACKED), 'nade', 'flash']) assert.ok(data.fit[id] && data.fit[id].grip.curl.length === 4 && data.fit[id].shade.R, 'fitted on ' + id);
});
for (const id of Object.keys(IN_HAND)) {
  test(`pack ${id}: what is thrown by hand, both hands on it, lever and ring apart`, () => {
    const { data, size } = read(id), m = openMesh(data.mesh), d = data.def;
    assert.ok(size < 250 * 1024, `${size} bytes`); assert.ok(m.index.every((i) => i < m.n)); assert.ok(m.t < 2600, `${m.t} triangles`);
    for (const k of ['col', 'orm', 'nrm']) assert.match(data[k].slice(0, 30), /^data:image\/webp;base64,/);
    assert.deepEqual([...m.names].sort(), ['body', 'lever', 'ring']); assert.equal(d.tie.length, 3);
    for (const k of ['R', 'hold']) assert.ok(d.hands[k], k); for (const k of ['grip', 'hold']) assert.equal(d.poses[k].curl.length, 4, k);
  });
}
