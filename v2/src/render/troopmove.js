// Prism Tag v2 - how the opponents and the players of the training yard move (render/trooper.js draws them, actors.js says
// what happens to them). A bone is a position and a rotation in actor space (feet at y 0, facing -z, right hand +x, metres);
// every limb bone runs down its own -y. Nothing here is a recording: feet stay where they are put down until the next step
// lifts them, springs carry recoil and weight, the arms and the weapon of someone going down fall by themselves.
/* global THREE */
import { DEG, clamp, lerp, damp, angDiff } from '../core/util.js';

const EXTRA = ['kneeL', 'kneeR', 'elbL', 'elbR', 'mag', 'plA', 'plB', 'cape'];
export const B = {}, BIND_P = [], BIND_Q = [];
const OFF = [], PAR = [];
let N = 0, LEN = { uarm: 0.265, farm: 0.265, thigh: 0.437, shin: 0.446 }, H = null, T = null;
const POLE = { L: [-0.45, -0.85, 0.15], R: [0.72, -0.62, 0.28] }, FOOT_YAW = 8, G9 = 9.8;

/** The shapes a figure can carry: muzzle and butt along the barrel (gun space, -z = forward), where the magazine is taken,
 *  how far the support hand moves from the rifle's place, hold 0 at the shoulder, 1 at arm's length in both hands, 2 the blade. */
export const HOLD = {
  rifle: { muz: -0.475, bore: 0.0345, butt: 0.25, mag: [0, -0.15, -0.105], lh: 0, hold: 0, wt: 1 },
  smg: { muz: -0.368, bore: 0.0345, butt: 0.222, mag: [0, -0.16, -0.09], lh: 0, hold: 0, wt: 0.8 },
  shotgun: { muz: -0.62, bore: 0.042, butt: 0.258, mag: [0, -0.03, -0.08], lh: -0.02, hold: 0, wt: 1.1, shells: 4, pump: 0.085 },
  sniper: { muz: -0.832, bore: 0.0345, butt: 0.282, mag: [0, -0.07, -0.065], lh: -0.01, hold: 0, wt: 1.3 },
  pistol: { muz: -0.112, bore: 0.04, butt: 0.11, mag: [0, -0.15, 0.10], lh: 0, hold: 1, wt: 0.5 },
  heavy: { muz: -0.71, bore: 0.0345, butt: 0.282, mag: [-0.01, -0.13, -0.085], lh: -0.01, hold: 0, wt: 1.7 },
  blade: { muz: -0.03, bore: 0.16, butt: 0.10, mag: [0, 0, 0], lh: 0, hold: 2, wt: 0.4 },
};
const FAM = { rifle: 'rifle', smg: 'smg', shotgun: 'shotgun', sniper: 'sniper', sidearm: 'pistol', heavy: 'heavy', blade: 'blade' };
export const shapeOf = (w) => (w && FAM[w.fam]) || 'rifle';
/** Proportions: girth of trunk, arms, legs, head; length of arms and legs; how it moves (pace of the sway, weight of the step). */
export const BUILD = {
  man: { trunk: 1, arms: 1, legs: 1, head: 1, la: 1, ll: 1, sway: 1, hunch: 0, wide: 0 },
  anvil: { trunk: 1.12, arms: 1.12, legs: 1.12, head: 1, la: 1, ll: 0.97, sway: 0.7, hunch: 0.03, wide: 0.05 },
  mauler: { trunk: 1.14, arms: 1.24, legs: 1.08, head: 1, la: 1.05, ll: 0.94, sway: 1.5, hunch: 0.15, wide: 0.07 },
  lancer: { trunk: 0.93, arms: 0.92, legs: 0.93, head: 0.97, la: 1.03, ll: 1.05, sway: 0.6, hunch: -0.03, wide: -0.03 },
  tempest: { trunk: 1, arms: 1.04, legs: 1, head: 1, la: 1, ll: 1.01, sway: 1.2, hunch: 0, wide: 0.01 },
  colossus: { trunk: 1.22, arms: 1.26, legs: 1.24, head: 1, la: 1, ll: 0.95, sway: 0.5, hunch: 0.05, wide: 0.08 },
};
const builds = {};
/** Eight men: slighter or broader, shorter or longer in the leg and the back (2.5 % of the height at most, so every one fills the volumes shots are counted in). */
export const MEN = 8;
for (let i = 0; i < MEN; i++) {
  const r = (n) => ((i + 1) * n * 0.6180339887) % 1, g = 0.95 + 0.13 * r(1), tall = 0.972 + 0.056 * r(3);
  BUILD['man' + i] = { trunk: g, arms: 0.95 + 0.13 * r(5), legs: 0.96 + 0.09 * r(1), head: 1, la: lerp(1, tall, 0.6), ll: tall, lt: lerp(1, tall, 0.8), sway: 0.85 + 0.3 * r(7), hunch: 0.022 * (r(11) - 0.4), wide: 0.012 * (r(1) - 0.5), sh: 0.95 + 0.1 * r(9) };
}
/** Who somebody is in the way they stand: a few numbers from their id (a.kin, 0..1), the same in every frame. No id: the plain stance. */
function ownOf(a, m) {
  if (m.own && m.kin === a.kin) return m.own;
  const k = a.kin, none = k === undefined || a.boss, r = (n) => (none ? 0.5 : (k * n) % 1), s = (n) => r(n) * 2 - 1;
  m.kin = k;
  return (m.own = { build: none ? 'man' : 'man' + Math.floor(r(13) * MEN) % MEN, w: s(17), stag: 0.78 + 0.44 * r(29), wide: 0.022 * s(43), head: 0.20 * s(59), tilt: 0.04 * s(67), low: 0.7 + 0.6 * r(83), yaw: 0.07 * s(97), lean: 0.03 * s(101), rate: 0.85 + 0.3 * r(113), at: none ? 0 : 6.283 * r(127) });
}

// ------------------------------------------------------------------------------------------------ the skeleton
const frame = (f, n) => {                       // a hand: fingers along f, palm facing n (gun space)
  const y = new THREE.Vector3(-f[0], -f[1], -f[2]).normalize(), z = new THREE.Vector3(-n[0], -n[1], -n[2]); z.addScaledVector(y, -z.dot(y)).normalize();
  return new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(new THREE.Vector3().crossVectors(y, z), y, z));
};
export function setBind(D) {
  scratch(D.bones.length + EXTRA.length);
  const m = new THREE.Matrix4();
  D.bones.concat(EXTRA).forEach((b, i) => { B[b] = i; }); N = D.bones.length + EXTRA.length;
  D.bones.forEach((b, i) => {
    const r = D.bind[b]; m.set(r[0], r[1], r[2], 0, r[4], r[5], r[6], 0, r[8], r[9], r[10], 0, 0, 0, 0, 1);
    BIND_Q[i] = new THREE.Quaternion().setFromRotationMatrix(m); BIND_P[i] = new THREE.Vector3(r[3], r[7], r[11]);
  });
  const add = (b, q, p) => { BIND_Q[B[b]] = q.clone(); BIND_P[B[b]] = p.clone(); }, half = (a, b) => BIND_Q[B[a]].clone().slerp(BIND_Q[B[b]], 0.5);
  for (const s of 'LR') { add('knee' + s, half('thigh' + s, 'shin' + s), BIND_P[B['shin' + s]]); add('elb' + s, half('uarm' + s, 'farm' + s), BIND_P[B['farm' + s]]); }
  add('mag', BIND_Q[B.gun], BIND_P[B.gun]); add('plA', BIND_Q[B.uarmL], BIND_P[B.uarmL]); add('plB', BIND_Q[B.chest], BIND_P[B.chest]); add('cape', BIND_Q[B.chest], new THREE.Vector3(0, 1.44, 0.15));
  D.parent.forEach((p, i) => { const k = B[p]; PAR[i] = p ? k : -1; OFF[i] = p ? BIND_P[i].clone().sub(BIND_P[k]).applyQuaternion(BIND_Q[k].clone().conjugate()) : BIND_P[i].clone(); });
  LEN = D.len;
  const g = B.gun, gi = BIND_Q[g].clone().conjugate(), rel = (b) => ({ q: gi.clone().multiply(BIND_Q[b]), p: BIND_P[b].clone().sub(BIND_P[g]).applyQuaternion(gi) });
  H = { L: rel(B.handL), R: rel(B.handR), rest: ['L', 'R'].map((s) => BIND_Q[B['farm' + s]].clone().conjugate().multiply(BIND_Q[B['hand' + s]])) };
  H.pocket = new THREE.Vector3(0, 0, 0.25).applyQuaternion(BIND_Q[g]).add(BIND_P[g]).sub(BIND_P[B.chest]);
  H.twist = H.rest.map((r) => 2 * Math.atan2(r.y, r.w));
  H.cup = { q: frame([0.34, 0.16, -0.93], [0.93, 0.30, 0.10]), p: new THREE.Vector3(-0.050, -0.088, 0.125) };       // round the trigger hand
  for (const k in builds) delete builds[k];
}
/** Lengths, offsets and girths of a build, once. */
function buildOf(id) {
  if (builds[id]) return builds[id];
  const b = BUILD[id] || BUILD.man, off = OFF.map((o) => o.clone()), s = new Array(N).fill(null), set = (n, w, l) => { if (Math.abs(w - 1) + Math.abs(l - 1) > 1e-3) s[B[n]] = [w, l]; };
  for (const x of 'LR') {
    for (const n of ['uarm', 'farm', 'ftw', 'elb']) set(n + x, b.arms, n === 'elb' ? 1 : b.la);
    set('thigh' + x, b.legs, b.ll); set('shin' + x, b.legs, b.ll); set('knee' + x, b.legs, 1); set('hand' + x, lerp(1, b.arms, 0.5), 1); set('foot' + x, lerp(1, b.legs, 0.5), 1); set('toe' + x, lerp(1, b.legs, 0.5), 1);
    off[B['uarm' + x]].x *= b.trunk * (b.sh || 1); off[B['clav' + x]].x *= b.trunk; off[B['thigh' + x]].x *= lerp(1, b.trunk, 0.8);
  }
  for (const n of ['hips', 'spine', 'chest', 'clavL', 'clavR', 'plB']) set(n, b.trunk, 1);
  if (b.lt) for (const n of ['spine', 'chest', 'neck', 'head']) off[B[n]].y *= b.lt;
  set('neck', lerp(1, b.trunk, 0.5), 1); set('head', b.head, b.head); set('plA', b.arms, b.la);
  const dy = (LEN.thigh + LEN.shin) * (b.ll - 1);
  return (builds[id] = { ...b, id, off, s, any: s.some(Boolean), uarm: LEN.uarm * b.la, farm: LEN.farm * b.la, thigh: LEN.thigh * b.ll, shin: LEN.shin * b.ll, dy });
}
function scratch(n) {
  const q = () => new THREE.Quaternion(), v = () => new THREE.Vector3();
  T = { q: [], p: [], e: new THREE.Euler(), m: new THREE.Matrix4(), vx: v(), vy: v(), vz: v(), a: v(), b: v(), c: v(), d: v(), g: v(), A: q(), B: q(), C: q(), F: q(), G: q(), X: new THREE.Vector3(1, 0, 0), Y: new THREE.Vector3(0, 1, 0), Z: new THREE.Vector3(0, 0, 1) };
  for (let i = 0; i < n; i++) { T.q.push(q()); T.p.push(v()); }
}
const ease = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x));
const fall = (x) => (x <= 0 ? 0 : x >= 1 ? 1 : x * x);
const bump = (x, a, b, c, d) => ease((x - a) / (b - a)) * (1 - ease((x - c) / (d - c)));
const wrap1 = (x) => x - Math.floor(x);

/** Two-bone IK: root o, end t, pole p. flip: +z of the bones towards the pole (arms). Returns how far the end falls short. */
function ik2(qa, qb, o, t, p, l1, l2, flip) {
  let dx = t.x - o.x, dy = t.y - o.y, dz = t.z - o.z, d = Math.sqrt(dx * dx + dy * dy + dz * dz);
  if (d < 1e-5) { dy = -1; d = 1e-5; } else { dx /= d; dy /= d; dz /= d; }
  const dc = clamp(d, Math.abs(l1 - l2) + 0.03, (l1 + l2) * 0.998), k = p.x * dx + p.y * dy + p.z * dz;
  let ex = p.x - k * dx, ey = p.y - k * dy, ez = p.z - k * dz, el = Math.sqrt(ex * ex + ey * ey + ez * ez);
  if (el < 1e-4) { ex = 1; ey = 0; ez = 0; el = 1; }
  ex /= el; ey /= el; ez /= el;
  const ca = clamp((l1 * l1 + dc * dc - l2 * l2) / (2 * l1 * dc), -1, 1), sa = Math.sqrt(1 - ca * ca), f = flip ? 1 : -1;
  T.vy.set(-(dx * ca + ex * sa), -(dy * ca + ey * sa), -(dz * ca + ez * sa));
  T.vz.set((ex * ca - dx * sa) * f, (ey * ca - dy * sa) * f, (ez * ca - dz * sa) * f);
  T.vx.crossVectors(T.vy, T.vz);
  qa.setFromRotationMatrix(T.m.makeBasis(T.vx, T.vy, T.vz));
  const flex = (Math.PI - Math.acos(clamp((l1 * l1 + l2 * l2 - dc * dc) / (2 * l1 * l2), -1, 1))) * f;
  qb.setFromAxisAngle(T.X, flex).premultiply(qa);
  return d - dc;
}

// ------------------------------------------------------------------------------------------------ what a figure remembers
const newFoot = () => ({ x: 0, z: 0, yaw: 0, h: 0, k: -1, fx: 0, fz: 0, fy: 0, dur: 0.28, age: 9 });
const spring = () => ({ x: 0, v: 0 });
/** One step of a damped spring towards `to` (w = speed, z = damping). */
function pull(s, to, w, z, dt) { const n = dt > 0.012 ? Math.ceil(dt / 0.01) : 1, h = dt / n; for (let i = 0; i < n; i++) { s.v += ((to - s.x) * w * w - 2 * z * w * s.v) * h; s.x += s.v * h; } return s.x; }
export function memory() {
  const v = () => new THREE.Vector3();
  return {
    feet: [newFoot(), newFoot()], fresh: true, leanX: spring(), leanZ: spring(), hipX: 0, hipZ: 0, back: spring(), up: spring(), side: spring(), body: spring(), cape: spring(), fl: 0, flK: 0, stX: 0, stZ: 0, drop: 0,
    gun: '', want: '', swap: 9, relAt: -9, relDur: 0, shotAt: -9, crouch: 0, yawV: 0,
    hand: [{ p: v(), v: v(), l: v() }, { p: v(), v: v(), l: v() }], lastHand: false,
    dn: null, wa: v(), wb: v(), va: v(), vb: v(), roll: 0, rollV: 0, gq: new THREE.Quaternion(), gp: v(), free: false,
    plate: [{ s: 0, t: 0, p: v(), v: v(), q: new THREE.Quaternion(), w: v(), sp: 0 }, { s: 0, t: 0, p: v(), v: v(), q: new THREE.Quaternion(), w: v(), sp: 0 }],
  };
}
/** A shot leaves: the weapon jumps back into the shoulder and climbs, by its weight. amp about 0.6 (SMG) to 2 (sniper, shotgun). */
export function shot(m, amp, side, now) {
  m.back.v += 0.95 * amp; m.up.v += 1.15 * amp; m.side.v += 0.35 * amp * side; m.body.v += 0.75 * amp; m.shotAt = now;
}
/** A hard hit: the figure is shoved (px, pz: actor space, metres) and steps to catch itself. */
export function shove(m, px, pz) { m.stX = clamp(m.stX + px, -0.24, 0.24); m.stZ = clamp(m.stZ + pz, -0.24, 0.24); }
export function reload(m, now, dur) { m.relAt = now; m.relDur = Math.max(0.6, dur); }
export function reset(m) { m.fresh = true; m.dn = null; m.free = false; m.relAt = -9; m.stX = m.stZ = 0; for (const s of [m.leanX, m.leanZ, m.back, m.up, m.side, m.body]) s.x = s.v = 0; m.fl = m.flK = 0; }

// ------------------------------------------------------------------------------------------------ feet
/** Metres covered by one full cycle (two steps) at a speed. */
export const stride = (sp) => Math.max(0.42, sp / (0.45 + 1.25 * (1 - Math.exp(-sp / 2.6))));
const dutyAt = (sp) => clamp(0.71 - 0.115 * sp, 0.34, 0.61);
const P = {}, LO = [0, 0];
function toLocal(a, X, Z) { const y = -a.bodyYaw * DEG, c = Math.cos(y), s = Math.sin(y), dx = (X - a.x) / a.size, dz = (Z - a.z) / a.size; LO[0] = dx * c - dz * s; LO[1] = dx * s + dz * c; }
function toWorld(a, x, z) { const y = -a.bodyYaw * DEG, c = Math.cos(y), s = Math.sin(y); LO[0] = a.x + (x * c + z * s) * a.size; LO[1] = a.z + (z * c - x * s) * a.size; }
/** Feet live in the arena: one that is down does not move. Walking lifts them by the phase of the step; standing, a foot
 *  steps when the body has left it behind or has turned away from it, one after the other. */
/** Shooting makes the head lead: the whole figure stands this much further back, so the head stays over the spot the host aims at. */
const backBy = (a, b) => 0.105 + 0.75 * Math.max(0, b.hunch) + 0.012 * a.spd * a.moveW;
function stepFeet(a, m, b, dt, wide, own) {
  const mv = a.moveW, sp = a.spd, walk = mv > 0.12 && sp > 0.22, lam = stride(sp), duty = dutyAt(sp), per = lam / Math.max(0.2, sp), idle = 1 - mv, c = m.crouch;
  const tw = angDiff(a.legYaw, a.bodyYaw) * DEG, ct = Math.cos(tw), st = Math.sin(tw), w = lerp(0.165 + own.wide, 0.105, mv) + wide + b.wide + 0.02 * c, dph = walk ? dt * sp / lam : 0;
  const back = backBy(a, b);
  if (walk && !m.walk) a.phase = wrap1(duty * 0.45 + (a.phase < 0.5 ? 0 : 0.5));                     // whoever sets off lifts a foot at once, the other one under him
  m.walk = walk;
  for (let i = 0; i < 2; i++) {
    const f = m.feet[i], o = m.feet[1 - i], s = i ? 1 : -1;
    const bx = s * w, bz = lerp(lerp(-0.055 + (i ? 0.17 : -0.17) * own.stag, i ? 0.27 : -0.33, c), -0.145, mv);
    let hx = bx * ct - bz * st + m.stX * idle, hz = bx * st + bz * ct + m.stZ * idle + back;        // its place under the body, actor space
    const yaw = a.legYaw + s * FOOT_YAW * (1 + 0.6 * c);
    if (m.fresh) { toWorld(a, hx, hz); f.x = LO[0]; f.z = LO[1]; f.yaw = yaw; f.h = 0; f.k = -1; f.age = 9; }
    const k0 = (wrap1(a.phase + (i ? 0.5 : 0)) - duty) / (1 - duty);
    if (f.k < 0 && !m.fresh) {
      toLocal(a, f.x, f.z); const away = Math.hypot(LO[0] - hx, LO[1] - hz), dy = Math.abs(angDiff(yaw, f.yaw));
      let go = false;
      if (walk) go = (k0 >= 0 && k0 < 0.6) || (away > 0.62 * duty * lam + 0.22 && o.k < 0);
      else if (o.k < 0 || o.k > 0.75) go = away > (o.age < 0.3 ? 0.07 : 0.13) || dy > (o.age < 0.3 ? 9 : 24);
      if (go) { f.s = walk ? clamp(k0, 0, 0.6) : 0; f.k = 0; f.fx = f.x; f.fz = f.z; f.fy = f.yaw; f.dur = clamp(0.24 + away * 0.18, 0.24, 0.36) / Math.sqrt(b.sway < 0.8 ? 0.7 : 1); } else f.age += dt;
    } else if (f.k >= 0) f.k += walk ? Math.min(dt * 7, Math.max(dph / (1 - duty), k0 - f.s - f.k * (1 - f.s)) / (1 - f.s)) : dt / f.dur;      // as far as the step is, also while the speed comes up and the steps change
    const fwd = -(-a.dirX * st + a.dirZ * ct);
    if (f.k >= 0) {
      if (walk) { const ahead = 0.43 - 0.10 * fwd; const rem = Math.max(0, 1 - f.k) * (1 - f.s) * (1 - duty) * per; hx += a.dirX * (sp * rem + duty * lam * ahead); hz += a.dirZ * (sp * rem + duty * lam * ahead); }
      toWorld(a, hx, hz); const e = ease(f.k); f.x = lerp(f.fx, LO[0], e); f.z = lerp(f.fz, LO[1], e); f.yaw = f.fy + angDiff(yaw, f.fy) * e;
      f.h = (walk ? 0.035 + 0.05 * sp : 0.065) * Math.pow(Math.max(0, Math.sin(Math.PI * Math.pow(clamp(f.k, 0, 1), 0.72))), 1.15);
      if (f.k >= 1) { f.k = -1; f.h = 0; f.age = 0; }
    }
    // how the foot rolls: heel first, flat, off over the toes
    const toe = fwd >= 0 ? 1 : 0.35, ph = clamp(1 + k0 * (1 - duty) / duty, 0, 1);
    const push = 0.80 + 0.10 * sp;
    const roll = f.k >= 0 ? lerp(-push, 0.30, ease(f.k * 1.15)) : 0.30 * Math.max(0, 1 - ph / 0.18) - push * ease((ph - 0.52) / 0.48);
    toLocal(a, f.x, f.z); const L = i ? 'fR' : 'fL';
    const ox = LO[0] - (bx * ct - bz * st), oz = LO[1] - (bx * st + bz * ct + back), far = Math.hypot(ox, oz), most = 0.48 + 0.065 * sp * mv;
    if (far > most) { toWorld(a, LO[0] - ox * (1 - most / far), LO[1] - oz * (1 - most / far)); f.x = LO[0]; f.z = LO[1]; toLocal(a, f.x, f.z); }      // a phone that stutters: no leg is left behind
    P[L + 'x'] = LO[0]; P[L + 'z'] = LO[1]; P[L + 'y'] = f.h; P[L + 'p'] = roll * fwd * toe * mv - (walk ? 0 : 0.25 * Math.max(0, Math.sin(Math.PI * clamp(f.k, 0, 1)))) - (i ? 0.62 * c * idle : 0); P[L + 'w'] = -angDiff(f.yaw, a.bodyYaw) * DEG;
  }
}

// ------------------------------------------------------------------------------------------------ standing, walking, shooting
export function poseStand(a, dt, now, ts) {
  const m = a.mo, own = ownOf(a, m), b = buildOf(a.boss ? a.bossId : own.build), t = now * (0.6 + 0.4 * b.sway) + a.seed * 40, mv = a.moveW, sp = a.spd, idle = 1 - mv, hold = HOLD[m.gun] || HOLD.rifle;
  if (m.want !== m.gun) { if (!m.gun || m.fresh) { m.gun = m.want; m.swap = 9; } else { if (m.swap > 0.4) m.swap = 0; m.swap += dt; if (m.swap >= 0.16) m.gun = m.want; } } else m.swap += dt;
  const arrive = ts < 1.0 ? 1 - ease((ts - 0.12) / 0.85) : 0;
  m.crouch = m.fresh ? arrive : damp(m.crouch, Math.max(a.crouch || 0, arrive), arrive ? 30 : 7, dt);
  const brace = Math.max(a.hurt * 0.75, a.brace || 0), c = m.crouch;
  m.stX = damp(m.stX, 0, 1.7, dt); m.stZ = damp(m.stZ, 0, 1.7, dt);
  stepFeet(a, m, b, dt, 0.03 * brace, own);
  const tw = P.tw = a.tw, ct = Math.cos(tw), st = Math.sin(tw), mx = a.dirX, mz = a.dirZ, fwd = -(-mx * st + mz * ct), duty = dutyAt(sp), run = clamp((sp - 1.9) / 2.2, 0, 1);
  const aim = Math.max(a.ads, a.alert), sway = Math.sin(t * 0.55) * idle, breath = Math.sin(t * 1.7 * own.rate), easy = idle * (1 - 0.55 * aim) * (1 - m.crouch),
    wgt = clamp(own.w + 0.55 * Math.sin(t * 0.13 * own.rate + own.at), -1, 1) * easy,                       // the leg it rests on, and now and then the other
    c2 = Math.cos(4 * Math.PI * (a.phase - duty * 0.5)), s1 = Math.sin(2 * Math.PI * a.phase), c1 = Math.cos(2 * Math.PI * a.phase);
  // weight: the body leans into a start, tips over its feet at a stop, and stands over the foot that is down
  const ax = clamp((a.accX || 0) * 0.022, -0.2, 0.2), az = clamp((a.accZ || 0) * 0.022, -0.2, 0.2), lx = pull(m.leanX, ax, 8.5, 0.5, dt), lz = pull(m.leanZ, az, 8.5, 0.5, dt);
  const back = backBy(a, b), L = m.feet[0], R = m.feet[1], wl = L.k >= 0 ? 0.3 : 1, wr = R.k >= 0 ? 0.3 : 1, k = lerp(0.62, 0.22, mv), ex = (P.fLx * wl + P.fRx * wr) / (wl + wr), ez = (P.fLz * wl + P.fRz * wr) / (wl + wr) + 0.055 * idle + 0.145 * mv - back;
  if (m.fresh) { m.hipX = ex * k; m.hipZ = ez * k; }
  m.hipX = damp(m.hipX, clamp(ex * k, -0.12, 0.12), 9, dt); m.hipZ = damp(m.hipZ, clamp(ez * k, -0.12, 0.12), 9, dt);
  const lean = (0.03 + 0.048 * sp) * mv * (fwd < 0 ? 0.4 : 1);
  P.k = 0; P.lie = 0; P.toe = -0.5; P.fx = 0; P.fy = 0; P.fz = 0; P.b = b; P.hw = 0; P.mag = 1; P.magX = P.magY = P.magZ = 0; P.pump = 0; P.limp = 0; P.free = false;
  P.hipX = m.hipX + 0.014 * sway * b.sway - mx * lean * 0.2 + 0.014 * mv * s1 * ct + 0.034 * wgt;
  P.hipY = 1.006 + b.dy - 0.032 - 0.024 * aim * idle - 0.085 * brace - mv * (0.018 + 0.045 * run) + lerp(0.014, -0.034, run) * c2 * mv + breath * 0.0025 - 0.42 * c - 0.05 * Math.abs(b.hunch) - 0.007 * Math.abs(wgt);
  P.hipZ = back + m.hipZ - mz * lean * 0.2 + 0.02 * brace + 0.03 * c;
  P.hipYaw = -0.14 * mv * c1 * fwd; P.hipPitch = (-0.05 - 0.10 * brace) - 0.05 * mv * Math.max(0, fwd) - 0.10 * c;
  P.hipRoll = 0.02 * sway + 0.045 * mv * s1 + 0.03 * ((L.k >= 0 ? 1 : 0) - (R.k >= 0 ? 1 : 0)) * idle - 0.042 * wgt;
  P.leanX = mz * lean + lz * 0.9 - 0.075 - 0.055 * aim - 0.10 * brace - 0.16 * c - b.hunch + own.lean * easy; P.leanZ = -mx * lean - lx * 0.9 + 0.030 * wgt;
  P.hipX += lx * 0.18; P.hipZ += lz * 0.18;
  P.chestYaw = (hold.hold === 1 ? -0.08 : hold.hold === 2 ? 0.22 : -0.33) - P.hipYaw * 0.55 + 0.02 * Math.sin(t * 0.4) * idle - clamp(a.yawRate * 0.0009, -0.18, 0.18) - 0.05 * run * c1;
  P.hipZ += 0.14 * Math.max(0, -a.pitch); P.chestPitch = a.pitch * (a.pitch < 0 ? 0.30 : 0.42) + breath * 0.010 * (1 + brace); P.chestRoll = -0.03 * mv * s1;
  const scan = 0.22 * (ease(0.5 + Math.sin(t * 0.42) * 1.3) * 2 - 1) * idle * (1 - aim);
  P.headYaw = scan + own.head * idle * (1 - aim) + 0.02 * Math.sin(t * 0.9) + clamp(a.yawRate * 0.0012, -0.25, 0.25) * -1; P.headPitch = a.pitch * 0.92 - 0.05 - 0.05 * aim - 0.05 * brace; P.headRoll = (hold.hold ? -0.02 : -0.10) * aim - 0.02 + own.tilt * (1 - aim) - 0.02 * wgt; P.neck = 0.012 * aim + 0.3 * Math.max(0, b.hunch) * 0.2;
  // the weapon: level with the eye line when it means it, muzzle a hand lower while it only watches, across the chest at a run
  const low = (1 - aim) * (0.55 + 0.45 * mv * run) * lerp(1, own.low, idle), carry = (1 - aim) * run * mv;
  P.gunYaw = 0.10 * low + 0.014 * mv * s1 + 0.30 * carry + own.yaw * idle * (1 - aim); P.gunPitch = a.pitch * (1 - 0.6 * carry) - 0.40 * low + 0.010 * breath * (1 - 0.5 * aim); P.gunRoll = -0.05 + 0.10 * low + 0.18 * carry;
  P.gunBack = 0; P.gunUp = 0.03 * aim - 0.045 * low + 0.006 * mv * Math.sin(4 * Math.PI * a.phase + 0.6) + breath * 0.002 - 0.02 * carry; P.gunSide = 0.004 * mv * s1;
  // recoil
  const gb = pull(m.back, 0, 24, 0.62, dt), gu = pull(m.up, 0, 17, 0.6, dt), gs = pull(m.side, 0, 17, 0.6, dt), bo = pull(m.body, 0, 13, 0.7, dt);
  P.gunBack += clamp(gb, -0.02, 0.075); P.gunPitch += gu; P.gunYaw += gs; P.chestPitch += 0.55 * bo; P.headPitch += 0.35 * bo; P.hipZ += 0.22 * bo; P.chestYaw -= 0.35 * bo; P.leanX += 0.25 * bo;
  const since = now - m.shotAt;
  if (hold.pump && since < 0.8) P.pump = hold.pump * bump(since, 0.22, 0.36, 0.42, 0.56);
  if (m.swap < 0.42) { const d = bump(m.swap, 0, 0.16, 0.18, 0.42); P.gunPitch -= 0.95 * d; P.gunUp -= 0.07 * d; P.headPitch -= 0.12 * d; }
  poseReload(a, m, hold, now);
  // a hit: the zone decides what gives. It comes in over two or three frames, never in one
  m.fl = damp(m.fl, a.flinch, a.flinch > m.fl ? 42 : 60, dt); m.flK = damp(m.flK, a.flinchK, a.flinchK > m.flK ? 42 : 60, dt);
  const f = m.fl, fk = m.flK, z = a.hitZone;
  if (f > 0.002) {
    const head = z === 'head', leg = z === 'legs', belly = z === 'belly', body = head ? 0.4 : leg ? 0.35 : 1;
    P.leanX += a.pushZ * f * 0.26 * body - (belly ? 0.34 * f : 0); P.leanZ -= a.pushX * f * 0.26 * body;
    P.hipX += a.pushX * fk * 0.05; P.hipZ += a.pushZ * fk * 0.05 + (belly ? 0.07 * fk : 0); P.hipY -= (leg ? 0.17 : belly ? 0.08 : 0.035) * f;
    if (leg) { P.hipRoll += 0.22 * f * a.kickSide; P.leanX -= 0.16 * f; }
    P.chestYaw += (head ? 0.05 : 0.24) * f * (a.pushX >= 0 ? -1 : 1);
    P.headPitch += (head ? 0.62 * (a.pushZ >= 0 ? 1 : -0.7) : -0.14) * f; P.headRoll -= a.pushX * fk * (head ? 0.4 : 0.12); P.headYaw -= a.pushX * fk * (head ? 0.35 : 0.1);
    P.gunPitch -= (leg || belly ? 0.26 : 0.10) * f; P.gunYaw -= a.pushX * fk * 0.14; P.gunUp -= 0.03 * f;
  }
  P.hipX += m.stX * 0.55; P.hipZ += m.stZ * 0.55; P.leanX += m.stZ * 0.5; P.leanZ -= m.stX * 0.5;                      // caught off balance
  if (a.hurt > 0.05) { const g = a.hurt * mv * Math.max(0, s1); P.hipY -= 0.035 * g; P.leanZ += 0.05 * g; }             // it favours one leg
  if (arrive > 0) { P.headPitch -= 0.30 * arrive; P.gunPitch -= 0.45 * arrive; }                                      // rising from one knee
  // never higher than the planted legs reach; one that comes down or leaves has its say little by little
  for (let i = 0; i < 2; i++) {
    const n = i ? 'fR' : 'fL', th = b.off[B[i ? 'thighR' : 'thighL']], cy = Math.cos(-tw + P.hipYaw), sy = Math.sin(-tw + P.hipYaw), hx = P.hipX + th.x * cy, hz = P.hipZ - th.x * sy, w = P[n + 'w'];
    const back = 0.145 * Math.cos(P[n + 'p']), ay = 0.10 + 0.145 * Math.max(0, -Math.sin(P[n + 'p'])), dx = P[n + 'x'] + Math.sin(w) * back - hx, dz = P[n + 'z'] + Math.cos(w) * back - hz, l = (b.thigh + b.shin) * 0.992;
    P.hipY = Math.min(P.hipY, ay + Math.sqrt(Math.max(0.12, l * l - dx * dx - dz * dz)) - th.y + 2.5 * P[n + 'y']);
  }
  P.hipY = m.hipY = m.fresh ? P.hipY : Math.min(P.hipY, m.hipY + 1.3 * dt);                                  // nobody is thrown up by his own legs
  m.fresh = false;
}
/** The support hand of a reload, r = 0..1: to the magazine, out and down to the belt, a fresh one up and in, the bolt, back.
 *  P.hw: how free that hand is; P.hs: which of the places (G = gun space, S = the belt) it goes between. */
const PATH = [[0, 'A'], [0.12, 'M'], [0.17, 'M'], [0.28, 'D'], [0.42, 'S'], [0.47, 'S'], [0.61, 'D'], [0.69, 'M'], [0.74, 'M'], [0.83, 'C'], [0.87, 'C'], [0.97, 'A']];
const SHELLS = [[0, 'A'], [0.10, 'S'], [0.13, 'S'], [0.22, 'M'], [0.27, 'M'], [0.36, 'S'], [0.38, 'S'], [0.46, 'M'], [0.51, 'M'], [0.60, 'S'], [0.62, 'S'], [0.71, 'M'], [0.76, 'M'], [0.90, 'A']];
function poseReload(a, m, hold, now) {
  const r = (now - m.relAt) / m.relDur;
  if (!(r >= 0 && r < 1) || hold.hold === 2) return;
  const path = hold.shells ? SHELLS : PATH, g = bump(r, 0, 0.11, 0.84, 0.97), one = hold.hold === 1;
  let i = 0; while (i < path.length - 2 && r >= path[i + 1][0]) i++;
  P.hw = 1; P.hA = path[i][1]; P.hB = path[i + 1][1]; P.hk = ease((r - path[i][0]) / (path[i + 1][0] - path[i][0])); P.hr = r;
  P.gunPitch = lerp(P.gunPitch, a.pitch * 0.3 + (one ? 0.45 : hold.shells ? 0.10 : 0.26), g); P.gunRoll -= (hold.shells ? -0.5 : 0.42) * g; P.gunYaw += (one ? 0.12 : 0.22) * g; P.gunUp -= (one ? -0.02 : 0.035) * g; P.gunBack += (one ? 0.14 : 0) * g;
  P.headPitch -= 0.20 * g; P.headYaw += 0.10 * g; P.chestYaw += 0.12 * g; P.gunPitch += 0.05 * bump(r, 0.67, 0.70, 0.71, 0.76) + 0.04 * bump(r, 0.84, 0.87, 0.88, 0.92);
  if (!hold.shells) P.mag = r > 0.405 && r < 0.48 ? 0 : r > 0.17 && r < 0.69 ? 2 : 1;                        // 2 = in the hand
}

// ------------------------------------------------------------------------------------------------ going down
export const WAYS = 5;
/** 0 knees, then forward; 1 knees, then onto its side; 2 straight over backwards (a head hit); 3 driven back, sits, tips over;
 *  4 the legs go and it turns round itself. Hit from the front it goes back more often than not; running, it falls the way it ran. */
export function pickWay(a, head, r) {
  if (head) return r < 0.72 ? 2 : 0;
  if (a.hitZone === 'legs') return r < 0.5 ? 4 : r < 0.8 ? 0 : 1;
  if (a.spd > 2.2) return a.dirZ < -0.4 ? 0 : r < 0.5 ? 4 : 1;
  return a.pushZ > 0.4 ? (r < 0.42 ? 3 : r < 0.66 ? 1 : r < 0.85 ? 0 : 4) : r < 0.5 ? 0 : r < 0.75 ? 1 : 4;
}
export function poseDown(a, dt, t) {
  const m = a.mo, way = a.downWay, b = P.b;
  if (!m.dn) {
    const r = (n) => { const x = Math.sin((a.seed * 91.7 + a.downAt * 3.1 + n) * 127.1) * 43758.5453; return x - Math.floor(x); };
    m.dn = { side: Math.abs(a.pushX) > 0.45 ? Math.sign(a.pushX) : r(1) > 0.5 ? 1 : -1, turn: (r(2) - 0.5) * 0.9, tilt: (r(3) - 0.5) * 0.16, hx: r(4) - 0.5, slide: Math.min(0.45, a.spd * 0.13), dx: a.dirX, dz: a.dirZ, l: r(5), relL: 0.04 + 0.08 * r(6), relR: 0.16 + 0.14 * r(7) };
    a.downSide = m.dn.side;
  }
  const D = m.dn, side = D.side, l = (n, v, k) => { P[n] = lerp(P[n], v, k); };
  const fy = (way === 4 ? side * -1.25 : way === 2 || way === 3 ? D.turn * 0.5 : D.turn) * ease((t - 0.05) / 0.8);
  P.fy = fy; const tw = P.tw - fy, ct = Math.cos(tw), st = Math.sin(tw);
  const foot = (s, x, z, y, p, k) => { const L = s < 0 ? 'fL' : 'fR'; l(L + 'x', x * ct - z * st, k); l(L + 'z', x * st + z * ct, k); l(L + 'y', y, k); l(L + 'p', p, k); l(L + 'w', -tw - s * 0.14, k); };
  const dead = ease(t / 0.18); P.chestPitch *= 1 - dead; P.leanX = lerp(P.leanX, -0.12, dead); P.leanZ *= 1 - dead; P.hipYaw *= 1 - dead; P.hw = 0; P.mag = 1;
  P.limp = ease((t - 0.10) / 0.45); P.free = true;
  const settle = (at) => Math.max(0, Math.sin(Math.PI * clamp((t - at) / 0.26, 0, 1))) * (t < at + 0.26 ? 1 : 0);
  if (way < 2 || way === 4) {
    const q = way === 4 ? 0.40 : 0.46, k1 = fall(t / q), k2 = fall((t - q + 0.04) / 0.50), set = settle(q + 0.46);
    l('hipY', 0.50 + 0.03 * D.hx, k1); l('hipZ', -0.02, k1); l('hipPitch', 0.10, k1); l('headPitch', -0.55, k1);
    foot(-1, -0.15 - 0.05 * D.l, 0.30, 0.02, -1.25, k1); foot(1, 0.15 + 0.05 * D.l, 0.36, 0.02, -1.25, k1);
    if (way === 0) {
      l('hipY', 0.165 + 0.012 * set, k2); l('hipZ', -0.34, k2); P.fx = -1.47 * k2; P.fz = side * (0.16 + D.tilt) * k2; l('leanX', 0.03, k2); l('chestYaw', (-0.1 + 0.3 * D.hx) * side, k2); l('headPitch', 0.12 + 0.05 * set, k2); l('headYaw', side * (0.9 + 0.3 * D.hx), k2); l('headRoll', 0, k2);
      P.lie = k2; P.toe = -1.15; foot(-1, -0.17 - 0.06 * D.l, 0.52, 0.095, -1.45, k2); foot(1, 0.21, 0.40 + 0.10 * D.hx, side > 0 ? 0.13 : 0.095, -1.45, k2);
    } else {
      l('hipY', 0.20 + 0.010 * set, k2); l('hipZ', -0.12, k2); l('hipX', side * 0.24, k2); P.fz = -side * (1.42 - 0.10 * D.l) * k2; P.fx = (-0.18 + D.tilt) * k2; l('chestYaw', side * (0.25 + 0.3 * D.hx), k2); l('leanX', -0.30 + 0.2 * D.hx, k2); l('headRoll', -side * (0.18 - 0.06 * set), k2); l('headPitch', -0.30 + 0.3 * D.hx, k2);
      P.lie = k2; P.toe = -0.45; foot(-1, side * (side < 0 ? -0.50 : -0.42), side < 0 ? 0.12 : -0.04, side < 0 ? 0.075 : 0.13, -0.5, k2); foot(1, side * (side < 0 ? -0.42 : -0.50), side < 0 ? -0.04 : 0.12, side < 0 ? 0.13 : 0.075, -0.5, k2);
    }
  } else {
    const sit = way === 3, q = sit ? 0.50 : 0.36, k1 = fall(t / q), k2 = fall((t - q + (sit ? 0.0 : 0.10)) / (sit ? 0.46 : 0.52)), set = settle(q + (sit ? 0.44 : 0.42));
    if (sit) { const c = ease(t / 0.2) * (1 - k2); l('headPitch', -0.45, ease(t / 0.16)); l('hipY', 0.24, k1); l('hipZ', 0.34, k1); l('leanX', 0.05 - 0.45 * c, ease(t / 0.2)); foot(-1, -0.17, -0.16, 0, 0.1, k1); foot(1, 0.20, -0.02, 0, 0.0, k1); } else { l('headPitch', 0.7 * (1 - 0.5 * k2), ease(t / 0.09)); l('hipY', 0.62, k1); l('hipZ', 0.16, k1); l('leanX', 0.24, k1); }
    l('hipY', 0.195 + 0.014 * set, k2); l('hipZ', 0.42, k2); P.fx = (1.46 - 0.03 * set) * k2; P.fz = side * (0.10 + D.tilt) * k2; l('leanX', 0.02, k2); l('chestYaw', side * (0.12 + 0.3 * D.hx), k2); l('headYaw', side * (0.5 + 0.7 * D.hx), k2); l('headPitch', 0.05 + 0.10 * set, k2);
    P.lie = k2 * (sit ? 0.9 : 1); P.toe = -0.42; foot(-1, -0.17 - 0.08 * D.l, side > 0 ? (sit ? -0.10 : -0.24) : -0.42, 0.08, 0.2, k2); foot(1, 0.20, side > 0 ? -0.42 : sit ? -0.12 : -0.26, 0.08, 0.2, k2);
  }
  // it keeps some of the way it had
  const go = D.slide * ease(t / 0.55), gx = D.dx * go, gz = D.dz * go; P.hipX += gx; P.hipZ += gz; P.fLx += gx * 0.8; P.fRx += gx * 0.8; P.fLz += gz * 0.8; P.fRz += gz * 0.8;
  if (b.trunk > 1.05) P.hipY += 0.05 * (b.trunk - 1) * 4 * P.lie;
  P.relL = D.relL; P.relR = D.relR; P.dt = t; P.k = 1;
}

// ------------------------------------------------------------------------------------------------ loose things
const FLOOR = 0.032;
/** A point under gravity: floor, friction, a dead little bounce. */
function drop(p, v, h, floor, bounce, grip) {
  v.y -= G9 * h; p.x += v.x * h; p.y += v.y * h; p.z += v.z * h;
  if (p.y < floor) { p.y = floor; v.y = v.y < -0.35 ? -v.y * bounce : 0; const f = Math.exp(-grip * h); v.x *= f; v.z *= f; }
}
function looseHand(h, sh, reach, chest, hips, dt) {
  const n = Math.max(1, Math.ceil(dt / 0.009)), s = dt / n, d = T.g;
  for (let i = 0; i < n; i++) {
    drop(h.p, h.v, s, 0.055, 0.12, 16); const f = Math.exp(-1.6 * s); h.v.x *= f; h.v.z *= f;
    for (const c of [chest, hips]) { d.copy(h.p).sub(c); const l = d.length(), r = c === chest ? 0.215 : 0.19; if (l < r && l > 1e-4) { d.multiplyScalar(1 / l); h.p.addScaledVector(d, r - l); const k = h.v.dot(d); if (k < 0) h.v.addScaledVector(d, -k); } }
    d.copy(h.p).sub(sh); const l = d.length(); if (l > reach) { d.multiplyScalar(1 / l); h.p.copy(sh).addScaledVector(d, reach); const k = h.v.dot(d); if (k > 0) h.v.addScaledVector(d, -k); if (h.p.y < 0.055) h.p.y = 0.055; }
  }
}
/** The weapon: two ends with a stiff line between them, and a roll that ends on one of its flat sides. */
function looseGun(m, len, dt) {
  const n = Math.max(1, Math.ceil(dt / 0.008)), s = dt / n, d = T.g; let down = 0;
  for (let i = 0; i < n; i++) {
    drop(m.wa, m.va, s, FLOOR, 0.34, 9); drop(m.wb, m.vb, s, FLOOR + 0.012, 0.30, 9);
    d.copy(m.wb).sub(m.wa); const l = d.length() || 1e-3; d.multiplyScalar(1 / l); const e = (l - len) / 2, k = (m.vb.dot(d) - m.va.dot(d)) / 2;
    m.wa.addScaledVector(d, e); m.wb.addScaledVector(d, -e); m.va.addScaledVector(d, k); m.vb.addScaledVector(d, -k);
    down = (m.wa.y < 0.09 ? 0.5 : 0) + (m.wb.y < 0.10 ? 0.5 : 0);
    const flat = Math.PI / 2 * (Math.sin(m.roll) >= 0 ? 1 : -1), er = angDiff(flat / DEG, m.roll / DEG) * DEG; m.rollV += (down * er * 90 - (1 + down * 11) * m.rollV) * s; m.roll += m.rollV * s;
  }
  d.copy(m.wb).sub(m.wa).normalize(); T.vy.set(0, 1, 0); if (Math.abs(d.y) > 0.98) T.vy.set(0, 0, -1); T.vx.crossVectors(T.vy, d).normalize(); T.vy.crossVectors(d, T.vx);
  m.gq.setFromRotationMatrix(T.m.makeBasis(T.vx, T.vy, d)); m.gq.multiply(T.A.setFromAxisAngle(T.Z, m.roll));
}
/** A plate shot off a boss: thrown by `n` (actor space), it tumbles, lies and is gone after three seconds. */
export function breakPlate(a, i, nx, nz) {
  const l = a.mo.plate[i]; if (l.s) return false;
  l.s = 1; l.t = 0; l.v.set(nx * 0.9 + (i ? 0 : -1.3), 1.7, nz * 0.9 - (i ? 1.3 : 0.2)); l.w.set(0.6, 0.2 + nx, 0.7).normalize(); l.sp = 6.5; l.far = false; return true;
}

// ------------------------------------------------------------------------------------------------ the bones
const local = (i, parent, b) => T.p[i].copy(b.off[i]).applyQuaternion(T.q[parent]).add(T.p[parent]);
const place = (n, m, hold, grab) => {           // a place of the support hand during a reload -> T.d (actor space)
  const g = B.gun, q = T.q, p = T.p;
  if (n === 'S') return T.d.set(-0.215, 0.03, -0.10).applyQuaternion(q[B.hips]).add(p[B.hips]);
  if (n === 'A') T.d.copy(grab.p); else if (n === 'C') T.d.set(-0.055, 0.045, 0.085); else T.d.set(hold.mag[0] - 0.038, hold.mag[1] - (n === 'D' ? 0.17 : 0), hold.mag[2] + 0.075);
  return T.d.applyQuaternion(q[g]).add(p[g]);
};
/** P -> T.p, T.q (every bone in actor space). */
export function solveBones(a, dt) {
  const m = a.mo, q = T.q, p = T.p, e = T.e, b = P.b, hold = HOLD[m.gun] || HOLD.rifle, g = B.gun;
  T.F.setFromEuler(e.set(P.fx, P.fy, P.fz, 'YXZ'));
  // trunk
  q[B.hips].setFromEuler(e.set(P.hipPitch, -P.tw * (1 - 0.7 * P.k) + P.hipYaw, P.hipRoll, 'YXZ')).premultiply(T.F);
  const lean = Math.hypot(P.leanX, P.leanZ);
  T.C.setFromEuler(e.set(P.chestPitch, P.chestYaw, P.chestRoll, 'XYZ'));
  if (lean > 1e-4) T.C.premultiply(T.A.setFromAxisAngle(T.a.set(P.leanX / lean, 0, P.leanZ / lean), lean));
  q[B.chest].copy(T.C).premultiply(T.F); q[B.spine].copy(q[B.hips]).slerp(q[B.chest], 0.5);
  p[B.hips].set(P.hipX, P.hipY, P.hipZ); local(B.spine, B.hips, b); local(B.chest, B.spine, b);
  q[B.head].setFromEuler(e.set(P.headPitch, P.headYaw, P.headRoll, 'YXZ')).premultiply(T.F);
  q[B.neck].copy(q[B.chest]).slerp(q[B.head], 0.5); local(B.neck, B.chest, b); local(B.head, B.neck, b); p[B.head].z -= P.neck;
  // the weapon points along the aim, whatever the trunk does
  const letGo = P.free && P.dt >= P.relR;
  if (!letGo) {
    q[g].setFromEuler(e.set(P.gunPitch + (hold.hold === 2 ? -0.75 : 0), P.gunYaw, P.gunRoll, 'YXZ')).premultiply(T.F);
    if (hold.hold === 1) { T.a.set(0.015, 0.075, -0.02).applyQuaternion(q[B.chest]).add(p[B.chest]); p[g].set(P.gunSide, P.gunUp - 0.02, P.gunBack - 0.525).applyQuaternion(q[g]).add(T.a); }
    else if (hold.hold === 2) { T.a.set(0.15 * b.trunk, -0.10 + P.gunUp, -0.335 + P.gunBack).applyQuaternion(T.F).add(p[B.chest]); p[g].copy(T.a); }
    else { T.a.copy(H.pocket); T.a.x *= b.trunk; T.a.z *= lerp(1, b.trunk, 0.8); T.a.applyQuaternion(q[B.chest]).add(p[B.chest]); p[g].set(P.gunSide, P.gunUp, P.gunBack - hold.butt).applyQuaternion(q[g]).add(T.a); }
    m.free = false;
  } else {
    if (!m.free) {                            // let go now: with the way it had
      m.free = true; const k = 1 / Math.max(dt, 1 / 120);
      m.wa.set(0, 0, hold.muz * 0.8).applyQuaternion(m.gq).add(m.gp); m.wb.set(0, 0, hold.butt).applyQuaternion(m.gq).add(m.gp);
      T.a.copy(p[B.chest]).sub(m.chestWas || p[B.chest]).multiplyScalar(0.7 * k); if (T.a.length() > 2.4) T.a.setLength(2.4);
      const s = a.downSide || 1; m.va.copy(T.a); m.vb.copy(T.a); m.va.x += 0.5 * s; m.va.y += 0.5; m.vb.x += 0.25 * s; m.vb.z -= 0.3;
      T.a.set(0, 1, 0).applyQuaternion(m.gq); T.b.set(1, 0, 0).applyQuaternion(m.gq); m.roll = Math.atan2(-T.b.y, T.a.y) * -1; m.rollV = 2.2 * s;
    }
    looseGun(m, hold.butt - hold.muz * 0.8, dt); q[g].copy(m.gq); T.a.set(0, 0, hold.butt).applyQuaternion(m.gq); p[g].copy(m.wb).sub(T.a);
  }
  if (!letGo) { m.gq.copy(q[g]); m.gp.copy(p[g]); }
  (m.chestWas = m.chestWas || new THREE.Vector3()).copy(p[B.chest]);
  // arms
  a.reach = 0;
  for (let i = 0; i < 2; i++) {
    const S_ = i ? 'R' : 'L', s = i ? 1 : -1, cl = B['clav' + S_], ua = B['uarm' + S_], fa = B['farm' + S_], tw = B['ftw' + S_], ha = B['hand' + S_], h = i ? H.R : hold.hold === 1 ? H.cup : H.L, mh = m.hand[i];
    q[cl].copy(q[B.chest]).multiply(BIND_Q[cl]); local(cl, B.chest, b); local(ua, cl, b);
    const off = P.free && P.dt >= (i ? P.relR : P.relL), alone = !i && hold.hold === 2;
    let loose = 0;
    if (off) {
      if (!mh.off) { mh.off = true; mh.p.copy(mh.l); mh.v.copy(mh.w || T.a.set(0, 0, 0)); if (mh.v.length() > 3) mh.v.setLength(3); }
      looseHand(mh, p[ua], (b.uarm + b.farm) * 0.97, p[B.chest], p[B.hips], dt); p[ha].copy(mh.p); loose = ease((P.dt - (i ? P.relR : P.relL)) / 0.16); q[ha].copy(m.hq ? m.hq[i] : q[fa]);
    } else {
      mh.off = false;
      if (alone) { T.a.set(-0.13 * b.trunk, -0.07, -0.30).applyQuaternion(q[B.chest]).add(p[B.chest]); p[ha].copy(T.a); q[ha].copy(q[g]).multiply(H.cup.q); loose = 0.55; } else {
        T.a.copy(h.p); if (!i) T.a.z += hold.lh + P.pump;
        p[ha].copy(T.a).applyQuaternion(q[g]).add(p[g]); q[ha].copy(q[g]).multiply(h.q);
        if (!i && P.hw > 0) {                 // a reload: the hand is on its way between two places
          const A = place(P.hA, m, hold, { p: T.a.clone() }).clone(), Z = place(P.hB, m, hold, { p: T.a }); p[ha].copy(A).lerp(Z, P.hk);
          const on = (P.hA === 'A' ? 1 - P.hk : 0) + (P.hB === 'A' ? P.hk : 0); loose = 0.6 * (1 - on);
        }
      }
    }
    const po = POLE[S_]; T.c.set(po[0], po[1], po[2]).applyQuaternion(q[B.chest]);
    if (P.k) {                                // lying: the elbow goes out along the floor
      T.d.set(s * 0.8, 0, -0.55).applyQuaternion(q[B.chest]); T.d.y = 0; T.d.normalize(); T.d.y = 0.25; T.c.lerp(T.d, P.limp); if (p[ua].y < 0.12) p[ua].y = 0.12;
    }
    a.reach = Math.max(a.reach, off || P.hw > 0 || alone ? 0 : ik2(q[ua], q[fa], p[ua], p[ha], T.c, b.uarm, b.farm, true));
    if (off || P.hw > 0 || alone) ik2(q[ua], q[fa], p[ua], p[ha], T.c, b.uarm, b.farm, true);
    p[fa].set(0, -b.uarm, 0).applyQuaternion(q[ua]).add(p[ua]);
    if (p[fa].y < 0.055) { T.c.y += (0.06 - p[fa].y) * 14; ik2(q[ua], q[fa], p[ua], p[ha], T.c, b.uarm, b.farm, true); p[fa].set(0, -b.uarm, 0).applyQuaternion(q[ua]).add(p[ua]); }
    p[ha].set(0, -b.farm, 0).applyQuaternion(q[fa]).add(p[fa]);
    if (loose > 0) q[ha].slerp(T.A.copy(q[fa]).multiply(H.rest[i]), loose);              // a loose hand hangs as it was built
    if (!off) { if (m.lastHand) { mh.w = mh.w || new THREE.Vector3(); mh.w.copy(p[ha]).sub(mh.l).multiplyScalar(1 / Math.max(dt, 1 / 240)); } mh.l.copy(p[ha]); if (!m.hq) m.hq = [new THREE.Quaternion(), new THREE.Quaternion()]; m.hq[i].copy(q[ha]); }
    // half of the hand's turn goes into the forearm
    T.A.copy(q[fa]).conjugate().multiply(q[ha]); let d = 2 * Math.atan2(T.A.y, T.A.w) - H.twist[i]; d -= Math.PI * 2 * Math.round(d / (Math.PI * 2));
    q[tw].copy(q[fa]).multiply(T.B.setFromAxisAngle(T.Y, (H.twist[i] + clamp(d, -2.4, 2.4)) / 2)); p[tw].copy(p[fa]).add(p[ha]).multiplyScalar(0.5);
    const el = B['elb' + S_]; q[el].copy(q[ua]).slerp(q[fa], 0.5); p[el].copy(p[fa]);
  }
  m.lastHand = true;
  // the magazine, or the pump
  const mg = B.mag; q[mg].copy(q[g]); p[mg].copy(p[g]);
  if (P.pump) { T.a.set(0, 0, P.pump).applyQuaternion(q[g]); p[mg].add(T.a); }
  if (P.mag === 2) { T.a.set(hold.mag[0] - 0.038, hold.mag[1], hold.mag[2] + 0.075).applyQuaternion(q[g]).add(p[g]); p[mg].add(T.b.copy(p[B.handL]).sub(T.a)); }
  // legs: the ball of the foot is planted, the ankle follows, the toes stay flat while the heel lifts
  a.legReach = 0;
  for (let i = 0; i < 2; i++) {
    const L = i ? 'fR' : 'fL', S_ = i ? 'R' : 'L', s = i ? 1 : -1, th = B['thigh' + S_], sh = B['shin' + S_], fo = B['foot' + S_], to = B['toe' + S_], fp = P[L + 'p'], yaw = P[L + 'w'];
    q[fo].setFromEuler(e.set(fp, yaw, 0, 'YXZ')); q[to].setFromEuler(e.set(Math.max(fp, P.k ? fp * 0.8 : 0), yaw, 0, 'YXZ'));
    T.a.set(OFF[to].x, -0.102, OFF[to].z).applyQuaternion(q[fo]);
    const heel = fp > 0 && !P.k ? 0.22 * Math.sin(fp) : 0;
    p[fo].set(P[L + 'x'] - T.a.x, P[L + 'y'] + heel - T.a.y, P[L + 'z'] - T.a.z);
    if (P.lie > 0) { T.d.set(P[L + 'x'], P[L + 'y'], P[L + 'z']); p[fo].lerp(T.d, P.lie); }
    local(th, B.hips, b);
    T.c.set(s * 0.20, 0.0, -1).applyQuaternion(q[B.hips]); T.d.set(0, 0, -0.9).applyQuaternion(T.A.setFromEuler(e.set(0, yaw, 0))); T.c.add(T.d); if (P.k) { T.d.set(s * 0.5, 0, -0.6).applyQuaternion(q[B.hips]); T.d.y = Math.max(T.d.y, 0.1); T.c.lerp(T.d, P.lie); }
    a.legReach = Math.max(a.legReach, ik2(q[th], q[sh], p[th], p[fo], T.c, b.thigh, b.shin, false));
    p[sh].set(0, -b.thigh, 0).applyQuaternion(q[th]).add(p[th]);
    if (P.k && p[sh].y < 0.06) for (let n = 0; n < 3 && p[sh].y < 0.06; n++) { T.c.y += 0.5 + n; ik2(q[th], q[sh], p[th], p[fo], T.c, b.thigh, b.shin, false); p[sh].set(0, -b.thigh, 0).applyQuaternion(q[th]).add(p[th]); }
    p[fo].set(0, -b.shin, 0).applyQuaternion(q[sh]).add(p[sh]);
    if (P.lie > 0) { T.B.copy(q[sh]).multiply(T.A.setFromAxisAngle(T.X, P.toe)); q[fo].slerp(T.B, P.lie); q[to].slerp(T.B, P.lie); }
    local(to, fo, b); const kn = B['knee' + S_]; q[kn].copy(q[th]).slerp(q[sh], 0.5); p[kn].copy(p[sh]);
  }
  // the cape hangs, trails behind a walk and swings on after it
  const cp = B.cape; T.a.copy(BIND_P[cp]).sub(BIND_P[B.chest]).applyQuaternion(T.B.copy(q[B.chest]).multiply(T.A.copy(BIND_Q[B.chest]).conjugate())); p[cp].copy(T.a).add(p[B.chest]); q[cp].copy(q[B.chest]);
  if (a.boss && !P.k) { const sw = pull(m.cape, clamp(-a.dirZ * a.spd * 0.14, -0.10, 0.62), 5.5, 0.32, dt); T.A.setFromEuler(e.set(-Math.max(-0.02, sw), P.chestYaw - P.tw * 0.3, 0.03 * Math.sin(a.phase * 6.28) * a.moveW, 'YXZ')); q[cp].slerp(T.A, 0.85); }
  // plates
  q[B.plA].copy(q[B.uarmL]); p[B.plA].copy(p[B.uarmL]); q[B.plB].copy(q[B.chest]); p[B.plB].copy(p[B.chest]);
  if (a.boss) for (let i = 0; i < 2; i++) loosePlate(a, m.plate[i], B[i ? 'plB' : 'plA'], dt);
}
function loosePlate(a, l, bone, dt) {
  if (!l.s) return;
  const y = -a.bodyYaw * DEG, q = T.q[bone], p = T.p[bone];
  if (!l.far) { l.far = true; T.A.setFromAxisAngle(T.Y, y); toWorld(a, p.x, p.z); l.p.set(LO[0], p.y, LO[1]); l.q.copy(T.A).multiply(q); l.v.applyQuaternion(T.A); }      // from here on it belongs to the place, not to the figure
  l.t += dt; const n = Math.max(1, Math.ceil(dt / 0.01)), s = dt / n;
  for (let i = 0; i < n; i++) { l.v.y -= G9 * s; l.p.x += l.v.x * s * a.size; l.p.y += l.v.y * s; l.p.z += l.v.z * s * a.size; if (l.p.y < 0.12) { l.p.y = 0.12; const f = l.v.y < -0.5; l.v.y = f ? -l.v.y * 0.32 : 0; l.v.x *= f ? 0.7 : 0.9; l.v.z *= f ? 0.7 : 0.9; l.sp *= f ? 0.55 : 0.85; } }
  l.q.premultiply(T.B.setFromAxisAngle(l.w, l.sp * dt)).normalize();
  toLocal(a, l.p.x, l.p.z); p.set(LO[0], l.p.y, LO[1]); q.copy(T.A.setFromAxisAngle(T.Y, -y)).multiply(l.q);
  if (l.t > 3) l.s = 2;
}

/** The bones -> 3 x vec4 a bone in M (current pose x inverse bind, girth in between), and the points actors.js wants (arena space). */
export function writeRows(a, M) {
  const q = T.q, p = T.p, b = P.b, m = a.mo;
  for (let i = 0; i < N; i++) {
    const o = i * 12, c = BIND_P[i];
    if ((i === B.mag && P.mag === 0) || (i === B.plA && m.plate[0].s === 2) || (i === B.plB && m.plate[1].s === 2)) { for (let j = 0; j < 12; j++) M[o + j] = 0; continue; }
    const s = b.any ? b.s[i] : null; let r0, r1, r2, r4, r5, r6, r8, r9, r10;
    if (!s) {
      T.A.copy(BIND_Q[i]).conjugate().premultiply(q[i]); const x = T.A.x, y = T.A.y, z = T.A.z, w = T.A.w;
      r0 = 1 - 2 * (y * y + z * z); r1 = 2 * (x * y - w * z); r2 = 2 * (x * z + w * y); r4 = 2 * (x * y + w * z); r5 = 1 - 2 * (x * x + z * z); r6 = 2 * (y * z - w * x); r8 = 2 * (x * z - w * y); r9 = 2 * (y * z + w * x); r10 = 1 - 2 * (x * x + y * y);
    } else {                                    // current rotation x girth x bind rotation back
      const E = T.m.makeRotationFromQuaternion(q[i]).elements, a0 = E[0] * s[0], a4 = E[1] * s[0], a8 = E[2] * s[0], a1 = E[4] * s[1], a5 = E[5] * s[1], a9 = E[6] * s[1], a2 = E[8] * s[0], a6 = E[9] * s[0], a10 = E[10] * s[0];
      const F = T.m.makeRotationFromQuaternion(BIND_Q[i]).elements;
      r0 = a0 * F[0] + a1 * F[4] + a2 * F[8]; r1 = a0 * F[1] + a1 * F[5] + a2 * F[9]; r2 = a0 * F[2] + a1 * F[6] + a2 * F[10];
      r4 = a4 * F[0] + a5 * F[4] + a6 * F[8]; r5 = a4 * F[1] + a5 * F[5] + a6 * F[9]; r6 = a4 * F[2] + a5 * F[6] + a6 * F[10];
      r8 = a8 * F[0] + a9 * F[4] + a10 * F[8]; r9 = a8 * F[1] + a9 * F[5] + a10 * F[9]; r10 = a8 * F[2] + a9 * F[6] + a10 * F[10];
    }
    M[o] = r0; M[o + 1] = r1; M[o + 2] = r2; M[o + 3] = p[i].x - (r0 * c.x + r1 * c.y + r2 * c.z);
    M[o + 4] = r4; M[o + 5] = r5; M[o + 6] = r6; M[o + 7] = p[i].y - (r4 * c.x + r5 * c.y + r6 * c.z);
    M[o + 8] = r8; M[o + 9] = r9; M[o + 10] = r10; M[o + 11] = p[i].z - (r8 * c.x + r9 * c.y + r10 * c.z);
  }
  points(a);
}
const LIMBS = [['hips', 'chest', 0.16], ['chest', 'neck', 0.17], ['head', '', 0.13]]; for (const s of 'LR') LIMBS.push(['uarm' + s, 'farm' + s, 0.06], ['farm' + s, 'hand' + s, 0.05], ['thigh' + s, 'shin' + s, 0.09], ['shin' + s, 'foot' + s, 0.065]);
/** Where a place on a figure as it stands (M: its bones, writeRows; x, y, z: actor space) is on the figure as it was modelled -> out. The nearest limb decides, and the place is on its skin. */
export function bindPlace(M, x, y, z, out) {
  let best = 9; const row = (o, p) => M[o] * p.x + M[o + 1] * p.y + M[o + 2] * p.z, at = (o, p, v) => v.set(row(o, p) + M[o + 3], row(o + 4, p) + M[o + 7], row(o + 8, p) + M[o + 11]);
  for (const [i, j, r] of LIMBS) {
    const o = B[i] * 12, p = BIND_P[B[i]], q = j ? BIND_P[B[j]] : T.d.set(p.x, p.y + 0.16, p.z); at(o, p, T.a); at(j ? B[j] * 12 : o, q, T.b).sub(T.a); const c = T.c.set(x, y, z).sub(T.a);
    const k = clamp(c.dot(T.b) / T.b.lengthSq(), 0, 1), d = c.addScaledVector(T.b, -k).length() || 1e-3; if (d - r >= best) continue;
    best = d - r; const s = r / d / Math.hypot(M[o], M[o + 4], M[o + 8]);
    ['x', 'y', 'z'].forEach((e, n) => { out[n] = lerp(p[e], q[e], k) + s * (M[o + n] * c.x + M[o + 4 + n] * c.y + M[o + 8 + n] * c.z); });
  }
}
const out3 = (a, v, o, c, s) => { const k = a.size; a.pt[o] = a.x + (v.x * c + v.z * s) * k; a.pt[o + 1] = v.y * k; a.pt[o + 2] = a.z + (v.z * c - v.x * s) * k; };
/** Face, muzzle, chest, where the face looks, both feet, hips (arena space). */
function points(a) {
  const q = T.q, p = T.p, hold = HOLD[a.mo.gun] || HOLD.rifle, g = B.gun, yaw = -a.bodyYaw * DEG, c = Math.cos(yaw), sn = Math.sin(yaw);
  out3(a, T.a.set(0, 0.04, -0.13).applyQuaternion(q[B.head]).add(p[B.head]), 0, c, sn);
  out3(a, T.a.set(0, hold.bore, hold.muz).applyQuaternion(q[g]).add(p[g]), 3, c, sn);
  out3(a, p[B.chest], 6, c, sn);
  T.a.set(0, 0, -1).applyQuaternion(q[B.head]); a.pt[9] = T.a.x * c + T.a.z * sn; a.pt[10] = T.a.y; a.pt[11] = -T.a.x * sn + T.a.z * c;
  for (let i = 0; i < 2; i++) { const fo = B[i ? 'footR' : 'footL']; out3(a, T.a.set(0, -0.06, -0.06).applyQuaternion(q[fo]).add(p[fo]), 12 + i * 3, c, sn); }
  out3(a, p[B.hips], 18, c, sn);
}
/** One frame of one figure: pose, bones, rows. */
export function move(a, M, dt, now, ts, down, td) { poseStand(a, down ? 1e-4 : dt, now, down ? 9 : ts); if (down) poseDown(a, dt, td); solveBones(a, dt); writeRows(a, M); }
export const bones = () => T, pose = () => P, count = () => N;
