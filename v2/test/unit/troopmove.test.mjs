// How the figures move (render/troopmove.js), without a screen: feet that stay where they are put down, bodies that stay
// inside the volumes the host shoots at, hands that hold what they carry, falls that end on the floor.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { BODY_R, HEAD_Y, HEAD_R, LEGS_Y, BELLY_Y, WEAPONS } from '../../src/core/const.js';
vm.runInThisContext(fs.readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'));
const M = await import('../../src/render/troopmove.js');
const text = fs.readFileSync(new URL('../../assets/trooper-pack.js', import.meta.url), 'utf8');
const D = JSON.parse(text.slice('window.PT_TROOPER='.length, text.lastIndexOf(';')));
M.setBind(D);

const DEG = Math.PI / 180, ROWS = new Float32Array(M.count() * 12);
/** An actor as render/actors.js keeps it, standing at the origin and looking to -z. */
const actor = (o) => ({ x: 0, z: 0, size: 1, bodyYaw: 0, legYaw: 20, tw: 20 * DEG, pitch: 0, spd: 0, dirX: 0, dirZ: -1, moveW: 0, phase: 0, ads: 1, alert: 1, hurt: 0, flinch: 0, flinchK: 0, pushX: 0, pushZ: 1, hitZone: 'body', kickSide: 1,
  yawRate: 0, accX: 0, accZ: 0, crouch: 0, brace: 0, seed: 0.37, boss: null, bossId: undefined, downWay: 0, downAt: 1, pt: new Float32Array(21), mo: M.memory(), ...o });
const DT = 1 / 60;
/** Walk (dir: 0 forward, 90 right, 180 back) for a while; f sees every frame. */
function walk(a, dir, sp, sec, f, dt = DT) {
  let t = a.t || 1; a.dirX = Math.sin(dir * DEG); a.dirZ = -Math.cos(dir * DEG);
  for (let i = 0; i < sec / dt; i++) {
    a.spd = sp; a.moveW = sp > 0.3 ? 1 : Math.max(0, a.moveW - dt * 6); const y = a.bodyYaw * DEG, step = sp * dt;
    a.x += (Math.cos(y) * a.dirX - Math.sin(y) * a.dirZ) * step * a.size; a.z += (Math.sin(y) * a.dirX + Math.cos(y) * a.dirZ) * step * a.size; a.phase = (a.phase + step / M.stride(sp)) % 1; t += dt;
    M.move(a, ROWS, dt, t, 9, false, 0); if (f) f(t, a);
  }
  a.t = t; return a;
}
const at = (b) => M.bones().p[M.B[b]];

test('figures: the head is where a head shot counts, the chest, belly and legs in their bands, standing, shooting, walking, limping', () => {
  for (const hold of Object.keys(M.HOLD)) for (const [name, o, dir, sp] of [['stand', {}, 0, 0], ['watch', { ads: 0, alert: 0 }, 0, 0], ['walk', {}, 0, 2], ['run', {}, 0, 4.4], ['side', {}, 90, 3], ['back', {}, 180, 2.4], ['hurt', { hurt: 1 }, 0, 1.5], ['up', { pitch: 30 * DEG }, 0, 0], ['down', { pitch: -30 * DEG }, 0, 0]]) {
    const a = actor(o); a.mo.want = hold;
    walk(a, dir, sp, 1.6, (t) => {
      if (t < 1.4) return;
      const x = a.pt[0] - a.x, y = a.pt[1], z = a.pt[2] - a.z, l = Math.hypot(at('head').x, at('head').y + 0.10 - HEAD_Y, at('head').z - 0.03);
      assert.ok(l < HEAD_R + 0.03, `${hold} ${name}: head ${l.toFixed(2)} m from the middle of the head volume (${at('head').x.toFixed(2)}, ${at('head').y.toFixed(2)}, ${at('head').z.toFixed(2)})`);
      assert.ok(Math.hypot(x, z) < 0.42 && y > 1.38 && y < 1.92, `${hold} ${name}: face`);
      assert.ok(at('chest').y > BELLY_Y + 0.08 && Math.hypot(at('chest').x, at('chest').z) < 0.27, `${hold} ${name}: chest ${[at('chest').x, at('chest').y, at('chest').z].map((v) => v.toFixed(2))}`);
      assert.ok(at('hips').y > LEGS_Y + 0.12 && at('hips').y < BELLY_Y + 0.08, `${hold} ${name}: hips at ${at('hips').y.toFixed(2)}`);
      for (const s of 'LR') assert.ok(at('shin' + s).y < LEGS_Y + 0.22 && Math.hypot(at('shin' + s).x, at('shin' + s).z) < BODY_R + 0.22, `${hold} ${name}: knee`);
    });
  }
});
test('figures: who somebody is (a number from their id) decides build and stance; every one stays in the volumes, feet on the floor, and no two of three stand alike', () => {
  const seen = [];
  for (const kin of [0.03, 0.21, 0.38, 0.52, 0.67, 0.81, 0.96]) for (const [name, o, sp] of [['stand', {}, 0], ['watch', { ads: 0, alert: 0 }, 0], ['run', {}, 4.2]]) {
    const a = actor({ kin, ...o }); let low = 9, slid = 0, was = null;
    walk(a, 0, sp, 6, (t) => {
      if (t < 2) return;
      const l = Math.hypot(at('head').x, at('head').y + 0.10 - HEAD_Y, at('head').z - 0.03), id = `kin ${kin} ${name}`;
      assert.ok(l < HEAD_R + 0.03, `${id}: head ${l.toFixed(2)} m from the middle of the head volume`);
      assert.ok(at('chest').y > BELLY_Y + 0.08 && Math.hypot(at('chest').x, at('chest').z) < 0.27, `${id}: chest`);
      assert.ok(at('hips').y > LEGS_Y + 0.12 && at('hips').y < BELLY_Y + 0.08, `${id}: hips at ${at('hips').y.toFixed(2)}`);
      for (const s of 'LR') { const f = at('foot' + s); low = Math.min(low, f.y); if (!sp && was) slid = Math.max(slid, Math.hypot(f.x - was[s].x, f.z - was[s].z)); }
      if (!sp) was = { L: at('footL').clone(), R: at('footR').clone() };
    });
    assert.ok(low > 0.02 && low < 0.16, `kin ${kin} ${name}: ankles at ${low.toFixed(3)} m, on the floor and not in it`);
    assert.ok(slid < 0.004, `kin ${kin} ${name}: a standing foot moved ${(slid * 1000).toFixed(1)} mm in a frame`);
    if (name === 'watch') seen.push([at('head').y, at('hips').x, at('footL').z - at('footR').z, M.bones().q[M.B.head].y]);
  }
  const span = (i) => Math.max(...seen.map((v) => v[i])) - Math.min(...seen.map((v) => v[i]));
  assert.ok(span(0) > 0.03 && span(0) < 0.10, `heights differ by ${(span(0) * 100).toFixed(1)} cm`); assert.ok(span(1) > 0.02, `weight on a leg: hips ${(span(1) * 100).toFixed(1)} cm apart`);
  assert.ok(span(2) > 0.04, `stance: ${(span(2) * 100).toFixed(1)} cm`); assert.ok(span(3) > 0.08, `head turn: ${span(3).toFixed(3)}`);
  const plain = actor({ ads: 0, alert: 0 }), same = actor({ ads: 0, alert: 0, kin: undefined }); walk(plain, 0, 0, 1); walk(same, 0, 0, 1);
  assert.ok(Math.abs(plain.pt[1] - same.pt[1]) < 1e-9, 'no id: the plain figure');
});
test('figures: a foot that is down does not slide, at every speed and in every direction', () => {
  for (const dir of [0, 45, 90, 135, 180, 270]) for (const sp of [0.8, 1.6, 2.8, 4.4]) {
    const a = actor(); let was = null, worst = 0, down = 0, n = 0, drift = 0; const ball = [null, null];
    walk(a, dir, sp, 2.5, (t) => {
      const f = a.mo.feet.map((q) => ({ x: q.x, z: q.z, k: q.k }));
      if (was && t > 1.8) f.forEach((q, i) => { n++; if (q.k < 0 && was[i].k < 0) { down++; worst = Math.max(worst, Math.hypot(q.x - was[i].x, q.z - was[i].z)); } });
      was = f;
      const y = a.bodyYaw * DEG; ['toeL', 'toeR'].forEach((b, i) => { const q = at(b), w = f[i].k < 0 && t > 1.8 ? [a.x + q.x * Math.cos(y) - q.z * Math.sin(y), a.z + q.z * Math.cos(y) + q.x * Math.sin(y)] : null; if (w && ball[i]) drift = Math.max(drift, Math.hypot(w[0] - ball[i][0], w[1] - ball[i][1])); ball[i] = w; });
      for (let i = 0; i < 2; i++) if (t > 1.8 && f[i].k < 0) { const b = i ? 15 : 12; assert.ok(Math.hypot(a.pt[b] - f[i].x, a.pt[b + 2] - f[i].z) < 0.17, `${dir} at ${sp}: the drawn foot is ${Math.hypot(a.pt[b] - f[i].x, a.pt[b + 2] - f[i].z).toFixed(2)} m from where it stands`); }
    });
    assert.equal(worst, 0); assert.ok(drift < 0.012 + 0.006 * sp, `${dir} at ${sp}: the drawn foot slides ${(drift * 1000).toFixed(0)} mm in a frame`); assert.ok(down / n > 0.25, `${dir} at ${sp}: on the ground ${(down / n).toFixed(2)}`);
  }
});
test('figures: legs in the rhythm people have: how many steps a second at a walk, a brisk walk, a jog and a run; the hips rise and fall under 5 cm (a run with both feet off the ground: 7)', () => {
  for (const [sp, want] of [[1.4, 1.9], [2.2, 2.4], [3, 2.7], [4.4, 3.0]]) { const n = 2 * sp / M.stride(sp); assert.ok(Math.abs(n / want - 1) < 0.08, `${sp} m/s: ${n.toFixed(2)} steps a second for ${want}`); }
  for (const sp of [1.4, 2.2, 3, 4.4]) { const a = actor(), y = []; walk(a, 0, sp, 3, (t) => { if (t > 2.5) y.push(a.pt[19]); }); const d = Math.max(...y) - Math.min(...y); assert.ok(d < (sp > 4 ? 0.075 : 0.05) && d > 0.005, `${sp} m/s: ${(d * 100).toFixed(1)} cm`); }
});
/** Somebody starts to run, the way render/actors.js feeds it: the speed comes up to v, the phase of the step is what it happens to be. f sees every frame. */
function start(v, phase, dir, sec, f) {
  const a = actor({ phase }), g = (u, k) => u * (1 - Math.exp(-k * DT)), D = { x: Math.sin(dir * DEG), z: -Math.cos(dir * DEG) }; let own = 0, t = 1; a.dirX = D.x; a.dirZ = D.z;
  for (let i = -36; i < sec / DT; i++) {
    if (i >= 0) own += g(v - own, 9); const was = a.spd, step = own * DT; a.x += D.x * step; a.z += D.z * step; a.spd += g(own - a.spd, 10); a.phase = (a.phase + step / M.stride(a.spd)) % 1; const c = (a.spd - was) / DT; a.accX += g(c * D.x - a.accX, 14); a.accZ += g(c * D.z - a.accZ, 14);
    const m = Math.min(1, Math.max(0, (a.spd - 0.3) / 0.8)); a.moveW += g(m * m * (3 - 2 * m) - a.moveW, 9); if (a.moveW > 0.3) { a.legYaw += g((dir > 112 ? 6 : Math.min(52, dir) + 6) - a.legYaw, 9); a.tw = a.legYaw * DEG; }
    t += DT; M.move(a, ROWS, DT, t, 9, false, 0); if (i >= 0) f(i, a);
  }
}
test('figures: starting to run is no hop: whatever the step was at, one boot stays on the floor until the other is nearly down, and no foot jumps', () => {
  for (const dir of [0, 90, 180]) for (const [v, most, high] of [[1.4, 2, 0.02], [2.2, 4, 0.05], [3.6, 6, 0.09], [4.4, 7, 0.11]]) for (let ph = 0; ph < 1; ph += 0.05) {
    let run = 0, worst = 0, up = 0, jump = 0, was = null, y0 = 0, low = 9;
    start(v, ph, dir, 1.6, (i, a) => {
      const h = Math.min(a.mo.feet[0].h, a.mo.feet[1].h), f = a.mo.feet.map((q) => [q.x, q.h, q.z]); run = h > 0.008 ? run + 1 : 0; worst = Math.max(worst, run); up = Math.max(up, h); if (!i) y0 = a.pt[19]; if (i < 45) low = Math.min(low, a.pt[19]);
      if (was) f.forEach((q, n) => { jump = Math.max(jump, Math.hypot(q[0] - was[n][0], q[1] - was[n][1], q[2] - was[n][2])); }); was = f;
    });
    const id = `${v} m/s, ${dir} degrees, phase ${ph.toFixed(2)}`; assert.ok(worst <= most && up <= high, `${id}: both boots off the floor for ${worst} frames, ${(up * 1000).toFixed(0)} mm`);
    assert.ok(jump < 0.06 + 0.055 * v, `${id}: a foot moved ${(jump * 1000).toFixed(0)} mm in one frame`); assert.ok(y0 - low < 0.115 + 0.0135 * v, `${id}: the hips drop ${((y0 - low) * 1000).toFixed(0)} mm`);
  }
});
test('figures: turning on the spot is done in steps, and it stands still again', () => {
  const a = actor(); walk(a, 0, 0, 0.5); let lifted = 0; const seen = new Set();
  for (let i = 0; i < 40; i++) { a.bodyYaw += 3; a.legYaw += 3; walk(a, 0, 0, DT, () => a.mo.feet.forEach((f, k) => { if (f.k >= 0) { lifted++; seen.add(k); } })); assert.ok(!(a.mo.feet[0].k >= 0 && a.mo.feet[1].k >= 0 && a.mo.feet[0].k < 0.7 && a.mo.feet[1].k < 0.7), 'one foot after the other'); }
  assert.equal(seen.size, 2); assert.ok(lifted > 20);
  walk(a, 0, 0, 1.2); let moving = 0; walk(a, 0, 0, 0.6, () => a.mo.feet.forEach((f) => { if (f.k >= 0) moving++; })); assert.equal(moving, 0, 'at rest nothing fidgets');
});
test('figures: a hard hit makes it catch itself with a step; a light one does not', () => {
  for (const [push, want] of [[0.17, true], [0.03, false]]) { const a = actor(); walk(a, 0, 0, 1); let stepped = false; M.shove(a.mo, push, push * 0.5); walk(a, 0, 0, 0.6, () => { stepped = stepped || a.mo.feet.some((f) => f.k >= 0); }); assert.equal(stepped, want); }
});
test('figures: the weapon points along the aim, its muzzle a barrel ahead; both hands reach it', () => {
  for (const [id, w] of Object.entries(WEAPONS)) {
    const shape = M.shapeOf(w), a = actor({ pitch: 12 * DEG }); a.mo.want = shape; walk(a, 0, 0, 1);
    assert.ok(M.HOLD[shape], id); if (shape === 'blade') continue;
    const q = M.bones().q[M.B.gun], d = new THREE.Vector3(0, 0, -1).applyQuaternion(q);
    assert.ok(Math.abs(Math.asin(d.y) - 12 * DEG) < 4 * DEG && Math.abs(d.x) < 0.12, `${id}: points ${(Math.asin(d.y) / DEG).toFixed(1)} up, ${d.x.toFixed(2)} aside`);
    assert.ok(a.pt[5] < -0.45 && a.pt[4] > 1.25 && a.pt[4] < 1.95, `${id}: muzzle at ${Array.from(a.pt.slice(3, 6), (v) => v.toFixed(2))}`);
    assert.ok(a.reach < 0.02, `${id}: the arms fall ${a.reach.toFixed(3)} m short`);
  }
});
test('figures: a shot throws the weapon back and it returns; a reload takes the hand to the magazine and home', () => {
  const a = actor(); walk(a, 0, 0, 1); const z0 = a.pt[5]; let back = 0;
  M.shot(a.mo, 1, 1, a.t); walk(a, 0, 0, 0.12, () => { back = Math.max(back, a.pt[5] - z0); }); assert.ok(back > 0.008 && back < 0.10, String(back));
  walk(a, 0, 0, 0.8); assert.ok(Math.abs(a.pt[5] - z0) < 0.012);
  for (const shape of ['rifle', 'pistol', 'shotgun', 'heavy']) {
    const b = actor(); b.mo.want = shape; walk(b, 0, 0, 1); const rest = at('handL').clone(); let far = 0, jump = 0, last = null;
    M.reload(b.mo, b.t, 2); walk(b, 0, 0, 2.1, () => { const h = at('handL'); far = Math.max(far, h.distanceTo(rest)); if (last) jump = Math.max(jump, h.distanceTo(last)); last = h.clone(); });
    assert.ok(far > 0.2, `${shape}: the hand goes ${far.toFixed(2)}`); assert.ok(jump < 0.09, `${shape}: ${jump.toFixed(3)} m in one frame`); assert.ok(at('handL').distanceTo(rest) < 0.04);
  }
});
test('figures: every way of going down ends flat on the floor, nothing under it, the weapon out of the hands', () => {
  for (let way = 0; way < M.WAYS; way++) for (const seed of [0.1, 0.45, 0.8]) for (const id of ['man', 'colossus', 'lancer']) {
    const a = actor({ seed, downWay: way, boss: id === 'man' ? null : {}, bossId: id }); walk(a, 0, 0, 0.6); let last = null, jump = 0;
    for (let i = 0; i < 150; i++) {
      a.t += DT; M.move(a, ROWS, DT, a.t, 9, true, i * DT); const h = at('head').clone(); if (last) jump = Math.max(jump, h.distanceTo(last)); last = h;
      for (const b of ['head', 'chest', 'hips', 'handL', 'handR', 'farmL', 'farmR', 'gun', 'shinL', 'shinR']) assert.ok(at(b).y > -0.03, `${way} ${id}: ${b} ${at(b).y.toFixed(2)} at ${(i * DT).toFixed(2)}`);
    }
    for (const b of ['head', 'chest', 'hips']) assert.ok(at(b).y < 0.40, `${way} ${id}: ${b} lies at ${at(b).y.toFixed(2)}`);
    assert.ok(at('gun').y < 0.16 && at('handR').y < 0.45, `${way} ${id}: weapon ${at('gun').y.toFixed(2)} hand ${at('handR').y.toFixed(2)}`); assert.ok(jump < 0.16, `${way}: the head jumps ${jump.toFixed(2)}`);
  }
});
test('figures: it arrives from one knee, and comes back whole after it was down', () => {
  const a = actor(); M.move(a, ROWS, DT, 1, 0.05, false, 0); const low = at('hips').y; a.t = 1; let t = 0.05;
  for (let i = 0; i < 80; i++) { t += DT; a.t += DT; M.move(a, ROWS, DT, a.t, t, false, 0); }
  assert.ok(low < 0.72 && at('hips').y > 0.88, `${low.toFixed(2)} -> ${at('hips').y.toFixed(2)}`);
  for (let i = 0; i < 60; i++) { a.t += DT; M.move(a, ROWS, DT, a.t, 9, true, i * DT); }
  M.reset(a.mo); walk(a, 0, 0, 1); assert.ok(at('head').y > 1.4 && a.pt[5] < -0.45 && at('handR').distanceTo(at('gun')) < 0.2);
});
test('figures: the two plates of a leader fly off once, land and are gone', () => {
  const a = actor({ boss: {}, bossId: 'anvil', size: 1.8 }); walk(a, 0, 0, 0.5); assert.equal(M.breakPlate(a, 0, 0.6, 0.8), true); assert.equal(M.breakPlate(a, 0, 0.6, 0.8), false);
  walk(a, 0, 0, 1.5); assert.ok(at('plA').y < 0.3 && at('plA').distanceTo(at('uarmL')) > 0.8); walk(a, 0, 0, 2); assert.equal(ROWS[M.B.plA * 12], 0); assert.notEqual(ROWS[M.B.plB * 12], 0);
});
test('figures: a frame rate of 20 gives the same picture as 60, and nothing is ever not a number', () => {
  const p = [60, 20].map((r) => { const a = actor({ accX: 5 }); M.shot(a.mo, 2, 1, 1); walk(a, 90, 3, 2, () => { for (const v of ROWS) assert.ok(v === v); }, 1 / r); return Array.from(a.pt); });
  assert.ok(Math.hypot(p[0][0] - p[1][0], p[0][1] - p[1][1], p[0][2] - p[1][2]) < 0.12);
});
test('figures: on a phone that stutters the legs keep up with the body', () => {
  for (const dt of [1 / 8, 1 / 4]) for (const dir of [0, 90, 180]) {
    const a = actor({}); walk(a, dir, 0, 0.5, null, dt); let far = 0; const f = () => { for (const q of a.mo.feet) far = Math.max(far, Math.hypot(q.x - a.x, q.z - a.z)); };
    walk(a, dir, 4, 2, f, dt); walk(a, dir, 0, 1, f, dt); assert.ok(far < 1.05, `${dt} s a frame, ${dir}: a foot is ${far.toFixed(2)} m away`);
  }
});
