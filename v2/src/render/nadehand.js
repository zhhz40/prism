// Prism Tag v2 - a grenade in the hands (SPEC 6.9): the hand that throws brings it up, the other pulls the ring, it is
// held while the button is, then the arm goes back and over. First the moves as pure functions of the clock in
// core/throwing.js (tested in Node), then what draws them: a model of its own that viewmodel.js shows in the blaster's place.
// View space: metres, +x right, +y up, -z forward, the eye at 0. The grenade stands upright on y, its middle at 0, the
// lever at +x under the palm, the ring at -x.
import { THROW, M_OVER } from '../core/throwing.js';
import { clamp, DEG } from '../core/util.js';
import { keyPose, CH } from './gunmotion.js';
import { Kit, buildHand, anchor, sat, smooth, seg } from './gunkit.js';
import { askPack, packState, CARRIED, NOW } from './gunpack.js';
import { pack } from './gunpack.js';
import { handFit } from './handpose.js';
import { realReady, realDef, realBounds, realSteps } from './realgun.js';

/* global THREE */

// ---------------------------------------------------------------- the moves
/** When the ring starts to move, and when it is clear of the grenade (THROW.pin). */
export const PULL = 0.455;
/** The grenade held ready: [x, y, z, pitch, yaw, roll]. */
export const HOLD = [0.052, -0.112, -0.365, 8, -6, -10];
const H = HOLD, from = (d) => d.map((v, i) => (i < 6 ? H[i] : 0) + v);
/** Up into view, the other hand's tug held against, and at rest. Seconds from the press. */
const RISE = [[0.09, 0.15, -0.36, -0.25, -46, 24, -48], [0.215, 0.080, -0.170, -0.345, -6, 7, -25], [0.325, ...from([0.002, 0.006, 0, 3, -1, 2])], [PULL - 0.02, ...from([-0.003, 0.001, 0.002, 0, 3, 4])], [THROW.pin - 0.012, ...from([0.017, 0.003, 0.004, 2, -7, -7])], [0.60, ...from([0.001, -0.001, 0, 0, 1, 0.6])], [THROW.ready, ...H]];
/** The throw. Seconds from the moment the arm starts. */
const OVER = [[0, ...H], [0.055, 0.105, -0.045, -0.300, 31, -14, 5], [THROW.wind, 0.195, 0.045, -0.180, 61, -22, 20], [0.19, 0.150, 0.098, -0.330, 58, -4, 56], [THROW.away, 0.055, 0.035, -0.540, 46, 13, 77], [0.31, -0.040, -0.075, -0.590, 30, 17, 75], [0.40, -0.100, -0.165, -0.550, 18, 20, 69], [0.50, -0.118, -0.262, -0.475, 11, 20, 68], [THROW.away + THROW.after, -0.120, -0.480, -0.370, 7, 19, 68]];
/** The hand that pulls, away from where it has hold of the ring: up from below, on it, off to the side with it, and a rest
 *  low in the picture. */
const TUG = [[0.10, -0.170, -0.300, 0.100, -20, 0, 30], [0.27, -0.060, -0.050, 0.012, -8, 4, 12], [0.375, 0, 0, 0, 0, 0, 0], [PULL, 0, 0, 0, 0, 0, 0], [THROW.pin, -0.052, -0.004, 0.008, 0, 8, 8], [0.60, -0.125, -0.060, 0.020, -4, 14, 20], [0.80, -0.158, -0.112, 0.030, -6, 14, 24], [1.05, -0.150, -0.098, 0.030, -5, 13, 22]];
const OFF = [[0, 0, 0, 0, 0, 0, 0], [0.13, 0.02, 0.018, -0.02, 6, -4, -4], [0.36, -0.05, -0.22, 0.04, -10, 6, 10], [0.60, -0.06, -0.34, 0.06, -10, 6, 10]];

/** What throwHands fills: rig, the hand with the grenade in it; left, how far the other hand is from its hold on the ring
 *  (metres and degrees); openR, openL: how open they are; ring: it is in the other hand; lever, body: seconds since they came
 *  free (-1: not yet); low: how far the blaster is out of the picture; shown: the hands are to be drawn. */
export const newHands = () => ({ rig: new Float64Array(CH), left: new Float64Array(CH), _a: new Float64Array(CH), openR: 0, openL: 0, ring: false, lever: -1, body: -1, low: 0, shown: false });

/** The hands t seconds after the press; go: t at which the arm starts, -1 while the button is down. */
export function throwHands(t, go, calm, P) {
  const a = go >= 0 && t >= go ? t - go : -1, r = P.rig, l = P.left, x = P._a;
  P.low = smooth(sat(t / THROW.down)); P.shown = t >= 0.09;
  if (a < 0) keyPose(RISE, Math.min(t, THROW.ready), r); else keyPose(OVER, Math.min(a, THROW.away + THROW.after), r);
  keyPose(TUG, clamp(t, 0.10, 1.05), l);
  if (a >= 0) { keyPose(OFF, Math.min(a, 0.60), x); for (let c = 0; c < CH; c++) l[c] += x[c]; }
  if (calm) for (let c = 3; c < 6; c++) { r[c] = H[c] + (r[c] - H[c]) * 0.5; l[c] *= 0.5; }
  P.ring = t >= PULL;
  P.openL = t < 0.40 ? 0.62 * (1 - smooth(seg(t, 0.29, 0.40))) : 0.25 * smooth(seg(t, 0.62, 0.95));
  P.openR = a >= 0 ? smooth(seg(a, THROW.away - 0.03, THROW.away + 0.03)) * (1 - 0.35 * smooth(seg(a, 0.33, 0.50))) : 0;
  P.lever = a >= THROW.lever ? a - THROW.lever : -1; P.body = a >= THROW.away ? a - THROW.away : -1;
  return P;
}

// ---------------------------------------------------------------- what draws them
const IDS = ['nade', 'flash'];
/** Metres a second: what the lever is flung with, and its spin. */
const FLING = [0.75, 1.15, 0.55, 900];
/** How large, against life, props.js draws a grenade in the moment it leaves a hand (`big` in drawThrown). */
const THERE = 1;
const N = { kit: null, group: null, at: 0, P: newHands(), made: {}, job: null, broken: {}, cur: null, g: '', off: null, t: 0, go: -1, sink: 1, from: false, calm: false, sway: [0, 0, 0] };
const T = {};
/** Kit: { assemble, look, draw } of viewmodel.js. The hands stand in `root` beside the blaster. */
export function initHands(kit, root) {
  const v = () => new THREE.Vector3(), q = () => new THREE.Quaternion(), m = () => new THREE.Matrix4();
  N.kit = kit; N.group = new THREE.Group(); N.group.name = 'vm-nade'; N.group.rotation.order = 'YXZ'; N.group.visible = false; root.add(N.group);
  Object.assign(T, { a: v(), b: v(), one: new THREE.Vector3(1, 1, 1), q: q(), q2: q(), e: new THREE.Euler(0, 0, 0, 'YXZ'), rig: m(), inv: m(), stay: m(), m: m(), key: new Float64Array(CH), n: m() });
}
/** What this player can throw: the packs to keep. */
export function handGear(G) {
  const c = G.cfg || {}; T.ids = T.ids || [[], ['nade'], IDS];
  return c.controls === 'pro' ? T.ids[2] : c.nade === false ? T.ids[0] : T.ids[1];
}

/** The model of `id` in both hands, in small steps. */
function* handModel(id, real, lite) {
  let def, model;
  if (real) {
    def = realDef(id); def.poses.grip = { ...def.poses.grip }; def.free = { ...def.poses.open, ...((def.poses || {}).free || {}), arm: def.poses.grip.arm }; def.long = 1.4;
    handFit(def, pack('hands'), pack(id), id);
    model = { names: [], geo: {}, parts: {}, tris: 0 }; yield; yield* realSteps(model, id, def, true);
    const s = realBounds(id).body; def.box = { lo: s[0], hi: s[1] };
  } else {
    const k = new Kit(77 + IDS.indexOf(id), lite); def = builtDef(k, id); yield; model = k.fuse();
    def.box = { lo: [-0.04, -0.05, -0.04], hi: [0.04, 0.06, 0.04] };
  }
  def.moving = []; def.muzzle = [0, 0, 0]; def.sight = [0, 0, 0]; def.relief = 0.2; def.feel = {};
  return { w: id, def, lite, ...model };
}
/** Stands in where the pack cannot be had: the same grenade in plain shapes, in the hands every built blaster has. */
function builtDef(k, id) {
  const flash = id === 'flash', top = flash ? 0.054 : 0.042, side = flash ? 0.0235 : 0.0335, up = (pts, surf, o) => k.lathe(pts, surf, { r: [-90, 0, 0], ...o });
  const paint = (c, i) => { const l = k.out.body.pbr, s = l[l.length - 1]; for (let v = 0; v < s.col.length; v++) s.col[v] = c[v % 3] * (i || 1); };
  k.to('body');
  if (flash) { up([[-0.048, 0.0222], [0.048, 0.0222]], 'gun', { seg: 16 }); paint([0.22, 0.23, 0.24]); for (const s of [-1, 1]) up([[s * 0.050 - 0.0055, 0.025], [s * 0.050 + 0.0055, 0.025]], 'gun', { seg: 8 }); for (const y of [-0.028, 0.028]) up([[y - 0.008, 0.0225], [y + 0.008, 0.0225]], 'hole', { seg: 16 }); }
  else { up([[-0.0445, 0.001], [-0.044, 0.0172], [-0.033, 0.0262], [-0.024, 0.030], [-0.009, 0.0316], [0.009, 0.0316], [0.025, 0.0292], [0.033, 0.0236], [0.0425, 0.014], [0.043, 0.001]], 'gun', { seg: 18 }); paint([0.051, 0.0645, 0.030]); }
  up([[-0.0066, side - 0.0012], [0.0066, side - 0.0012]], 'gun', { seg: 18 }); paint(flash ? [0.10, 0.30, 0.36] : [0.42, 0.36, 0.15]);
  k.cyl('y', 0.0145, 0.015, 'black', { p: [0, top + 0.007, 0] });
  k.to('lever'); k.box(0.028, 0.0018, 0.0118, 'gun', { p: [0.002, top + 0.0155, 0] }); k.box(0.0018, 0.030, 0.0118, 'gun', { p: [side - 0.006, top + 0.002, 0], r: [0, 0, 28] }); k.box(0.0018, 0.062, 0.0118, 'gun', { p: [side + 0.001, top - 0.042, 0] });
  k.to('ring'); k.cyl('x', 0.0012, 0.030, 'steel', { p: [-0.0105, top + 0.0092, 0], seg: 6 }); k.torus(0.014, 0.00135, 'steel', { p: [-0.0415, top + 0.0092, 0], r: [37, 0, 0] });
  buildHand(k, 'handR', 'hold', false, k.lite); buildHand(k, 'handRopen', 'open', false, k.lite); buildHand(k, 'handL', 'fist', true, k.lite); buildHand(k, 'handLopen', 'open', true, k.lite);
  return { built: true, tie: [-0.0555, top + 0.0092, 0], hands: { R: anchor([side + 0.002, 0.002, 0.012], [0.004, 0.066, -0.020], [-0.42, 0.16, -0.89], [0.89, 0.10, -0.40]), hold: anchor([-0.0555, top + 0.0092, 0], [0.024, 0.104, -0.020], [0.93, 0.25, -0.05], [-0.1, 0.62, -0.78]) } };
}
function finish(id, model) {
  const g = N.kit.assemble(model, N.kit.look(id, !!model.real)), h = model.def.hands, old = N.made[id];
  for (const n of ['body', 'lever', 'ring', 'handL']) if (g.parts[n]) g.parts[n].matrixAutoUpdate = false;
  if (g.parts.handRopen) { g.parts.handRopen.position.copy(h.R.p); g.parts.handRopen.quaternion.copy(h.R.q); g.parts.handRopen.visible = false; }
  g.hook = new THREE.Matrix4().compose(h.hold.p, h.hold.q, T.one); g.unhook = g.hook.clone().invert(); g.tie = new THREE.Vector3().fromArray(model.def.tie || [-0.0555, 0.0512, 0]);
  if (old) { N.group.remove(old.group); N.kit.free(old); }
  g.group.visible = false; N.group.add(g.group); N.made[id] = g; if (N.cur === old) N.cur = g; return g;
}
/** A little work a frame until everything this player can throw is ready to be drawn: true when it used the frame.
 *  busy: hands are out, so nothing changes under them. */
export function stepMake(ms, G, busy, builtOnly, lite) {
  if (!N.kit) return false;
  if (N.job) {
    const end = performance.now() + ms, j = N.job;
    try { for (;;) { const r = j.steps.next(); if (r.done) { j.model = r.value; break; } if (performance.now() > end) return true; } } catch (err) { N.broken[j.id] = true; N.job = null; if (typeof console !== 'undefined') console.warn('[hands]', j.id, err); return true; }
    if (busy) { const model = j.model; j.steps = { next: () => ({ done: true, value: model }) }; return true; }
    N.job = null; const g = finish(j.id, j.model); N.group.visible = true; N.kit.draw(g); N.group.visible = false; return true;
  }
  for (const id of handGear(G)) {
    const m = N.made[id], real = !builtOnly && !N.broken[id]; if (m && (m.model.real || !real)) continue;
    if (real && realReady(id)) { N.job = { id, steps: handModel(id, true, false), model: null }; return true; }
    if (real) askPack(id, CARRIED);
    if (!m && (!real || packState(id) === 'gone' || packState('hands') === 'gone')) { N.job = { id, steps: handModel(id, false, lite), model: null }; return true; }
  }
  return false;
}
function take(id, builtOnly) {
  if (N.made[id]) return N.made[id];
  const real = !builtOnly && !N.broken[id] && realReady(id); if (!real && !builtOnly) askPack(id, NOW);
  if (N.job && N.job.id === id) N.job = null;
  try { const s = handModel(id, real, false); for (;;) { const r = s.next(); if (r.done) return finish(id, r.value); } } catch (err) { if (typeof console !== 'undefined') console.warn('[hands]', id, err); if (!real) return null; N.broken[id] = true; return take(id, true); }
}
/** What stands in the hands now, for its light. */
export const handLook = () => (N.cur && N.group.visible ? N.cur.look : null);
export const handGuns = () => Object.values(N.made);
/** The grenade was seen leaving the hand, so the host's word for it needs no other move; true once a throw. */
export function handThrew() { const f = N.from; N.from = false; return f; }
/** Gone at once: a new round. */
export function dropHands() { N.sink = 1; N.g = ''; N.from = false; if (N.group) N.group.visible = false; if (N.cur) N.cur.group.visible = false; N.cur = null; }

const pose = (m, k) => m.compose(T.a.set(k[0], k[1], k[2]), T.q.setFromEuler(T.e.set(k[3] * DEG, k[4] * DEG, k[5] * DEG, 'YXZ')), T.one);
/** The pose of the hand `a` seconds into the throw, without moving anything. */
function armAt(a, calm, m) { keyPose(OVER, a, T.key); if (calm) for (let c = 3; c < 6; c++) T.key[c] = H[c] + (T.key[c] - H[c]) * 0.5; return pose(m, T.key); }
/** Free flight: the pose at `a0`, thrown with `f`, `s` seconds later, seen from the hand (m = where it is drawn there). */
function fly(m, a0, f, s, calm) {
  armAt(a0, calm, m); T.n.makeRotationX((calm ? 0.25 : 1) * f[3] * s * DEG); m.multiply(T.n);
  const e = m.elements; e[12] += f[0] * s; e[13] += f[1] * s - 4.9 * s * s; e[14] += f[2] * s; return m.premultiply(T.inv);
}
/** One frame. p: G.self.prime; alive: the hands are up; feel: { x, y, z, rx, ry, rz } how the walk, the breath and a turn
 *  move what is held. Returns how far the blaster is lowered: 0 it is not concerned, 1 it is out of the picture. */
export function stepHands(dt, p, feel, calm, builtOnly) {
  const P = N.P;
  if (p && p.on) {
    if (N.g !== p.g || p.at !== N.at) { if (N.cur) N.cur.group.visible = false; N.g = p.g; N.at = p.at; N.cur = take(p.g, builtOnly); N.from = false; }
    N.t = p.t; N.go = p.go; N.sink = 0;
  } else if (N.sink < 1) N.sink = p && p.last & M_OVER ? 1 : Math.min(1, N.sink + dt / 0.16);      // put away: whatever they were at, they sink; a throw is simply over (a hitch may have skipped its end)
  if (N.sink >= 1 || !N.cur) { if (N.group.visible) dropHands(); return p && p.on ? throwHands(p.t, p.go, calm, P).low : 0; }
  throwHands(N.t, N.go, calm, P); N.calm = calm;
  const g = N.cur, q = g.parts, r = P.rig, l = P.left, s = N.sink * N.sink, k = P.body >= 0 ? 0.4 : 1;
  N.group.visible = g.group.visible = P.shown; if (!P.shown) return P.low;
  N.sway[0] = feel.x; N.sway[1] = feel.y; N.sway[2] = feel.z;
  r[0] += feel.x * k; r[1] += feel.y * k - 0.34 * s; r[2] += feel.z * k + 0.05 * s; r[3] += feel.rx * k - 30 * s; r[4] += feel.ry * k; r[5] += feel.rz * k;
  N.group.position.set(r[0], r[1], r[2]); N.group.rotation.set(r[3] * DEG, r[4] * DEG, r[5] * DEG);
  pose(T.rig, r); T.inv.copy(T.rig).invert();
  // the other hand: its hold on the ring, seen from where the grenade is (or was when the arm set off), and its way from there
  if (N.go >= 0 && N.t >= N.go) { keyPose(RISE, THROW.ready, T.key); T.key[0] += feel.x; T.key[1] += feel.y - 0.34 * s; T.key[2] += feel.z; T.key[3] += feel.rx; T.key[4] += feel.ry; T.key[5] += feel.rz; pose(T.stay, T.key); } else T.stay.copy(T.rig);
  const at = T.b.copy(g.tie).applyMatrix4(T.stay), L = T.m.copy(T.stay).multiply(g.hook), e = L.elements;
  e[12] -= at.x; e[13] -= at.y; e[14] -= at.z;
  T.n.makeRotationFromEuler(T.e.set(l[3] * DEG, l[4] * DEG, l[5] * DEG, 'YXZ')); L.premultiply(T.n);
  e[12] += at.x + l[0]; e[13] += at.y + l[1]; e[14] += at.z + l[2];
  q.handL.matrix.copy(L).premultiply(T.inv);
  if (P.ring) q.ring.matrix.multiplyMatrices(q.handL.matrix, g.unhook); else q.ring.matrix.identity();
  if (P.lever >= 0) fly(q.lever.matrix, THROW.lever, FLING, P.lever, calm); else q.lever.matrix.identity();
  q.lever.visible = P.lever < 0.5 && N.off !== N.at;
  q.body.visible = P.body < 0;                             // from then on it is the one in the world (Client, props.js)
  g.look.open.value = P.openL; if (g.look.pull) g.look.pull.value = P.openR;
  if (q.handRopen) { q.handRopen.visible = P.openR > 0.5; q.handR.visible = !q.handRopen.visible; }
  return P.low;
}
/** The world point the thrown grenade starts from: where the hand lets go of it, on the same spot of the screen and as large
 *  there. viewCam and the main camera share the eye but not the field of view, so it is nearer or further along the same line
 *  of sight. left: the picture is mirrored. turn: how the grenade is tilted there, a quaternion in the world. */
export function handPoint(R, left, out, turn) {
  if (!N.kit || !N.cur) return false;
  armAt(THROW.away, N.calm, T.m); const v = T.a.setFromMatrixPosition(T.m), a = R.viewCam.projectionMatrix.elements, b = R.camera.projectionMatrix.elements, k = THERE * b[5] / a[5], w = N.sway;
  if (turn) {
    T.q.setFromRotationMatrix(T.m); if (left) { T.q.y = -T.q.y; T.q.z = -T.q.z; }
    T.q.premultiply(T.q2.setFromRotationMatrix(T.n.extractRotation(R.camera.matrixWorld))).toArray(turn);
  }
  v.x += w[0]; v.y += w[1]; v.z += w[2];
  if (left) v.x = -v.x;
  v.set(v.x * a[0] / b[0] * k, v.y * a[5] / b[5] * k, v.z * k).applyMatrix4(R.camera.matrixWorld);
  out[0] = v.x; out[1] = v.y; out[2] = v.z; N.from = true; return true;
}
/** In a real room the lever does not end in the air: LEFT seconds after it came off it is handed to the world (cases.js), once a throw. Where it is then, in the
 *  world, and how fast, into out and v; true in that one frame. */
const LEFT = 0.16;
export function leverPoint(R, left, out, v) {
  const P = N.P; if (!N.group || !N.group.visible || !N.cur || P.lever < LEFT || P.lever > LEFT + 0.2 || N.off === N.at) return false; N.off = N.at;
  armAt(THROW.lever, N.calm, T.m); const p = T.a.setFromMatrixPosition(T.m), s = P.lever, a = R.viewCam.projectionMatrix.elements, b = R.camera.projectionMatrix.elements, m = left ? -1 : 1;
  p.set((p.x + FLING[0] * s) * m * a[0] / b[0], (p.y + FLING[1] * s - 4.9 * s * s) * a[5] / b[5], p.z + FLING[2] * s); if (p.z > -0.12) p.z = -0.12; p.applyMatrix4(R.camera.matrixWorld);
  T.b.set(FLING[0] * m, FLING[1], FLING[2]).transformDirection(R.camera.matrixWorld).multiplyScalar(Math.hypot(FLING[0], FLING[1], FLING[2]));
  out.copy(p); v[0] = T.b.x; v[1] = T.b.y - 9.81 * s; v[2] = T.b.z; N.cur.parts.lever.visible = false; return true;
}
/** For tests and tools: what the hands are at. */
export function handProbe() {
  const g = N.cur, r3 = (n) => Math.round(n * 1000) / 1000;
  return { on: !!(N.group && N.group.visible), g: N.g, real: !!(g && g.model.real), t: r3(N.t), go: r3(N.go), sink: r3(N.sink), rig: Array.from(N.P.rig, r3), left: Array.from(N.P.left, r3), ring: N.P.ring, lever: r3(N.P.lever), body: !!(g && g.parts.body.visible), openR: r3(N.P.openR), low: r3(N.P.low), made: Object.keys(N.made).map((i) => i + (N.made[i].model.real ? '+' : '')), tris: g ? g.model.tris : 0 };
}
