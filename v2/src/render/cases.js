// Prism Tag v2 - spent cases (SPEC 14.11): small solid cases thrown from the port of the weapon in hand. Each is a rigid
// body: it tumbles freely, meets the floor with whichever end or edge is lowest, hops, rolls out and lies there for a
// few seconds. One instanced mesh a calibre, drawn only while cases of it are about. viewmodel.js throws them. In a real
// room the camera has seen (src/room/room.js) they also land on the table and come back off the wall, and so do the old
// magazine and the lever of a grenade.

/* global THREE */

/** Calibres, in metres: radius, length; mass in grams matters only against itself. shape: [part of the length, part of
 *  the radius, colour] from the head to the mouth: b brass, d dark inside, p the plastic of a shotgun hull, s its steel. */
const BRASS = [[0, 0], [0, 0.86], [0.012, 0.98], [0.045, 1], [0.055, 0.86], [0.09, 0.84], [0.115, 0.98]];
export const CASES = {
  pistol: { r: 0.0049, len: 0.0192, shape: [...BRASS.map((p) => [...p, 'b']), [0.97, 0.97, 'b'], [1, 0.94, 'b'], [1, 0.86, 'd'], [0.45, 0.84, 'd'], [0.45, 0, 'd']] },
  magnum: { r: 0.0068, len: 0.0330, shape: [...BRASS.map((p) => [...p, 'b']), [0.97, 0.96, 'b'], [1, 0.93, 'b'], [1, 0.86, 'd'], [0.45, 0.84, 'd'], [0.45, 0, 'd']] },
  rifle: { r: 0.0048, len: 0.0448, shape: [...BRASS.map((p) => [...p, 'b']), [0.78, 0.94, 'b'], [0.86, 0.68, 'b'], [0.99, 0.66, 'b'], [1, 0.63, 'b'], [1, 0.57, 'd'], [0.7, 0.55, 'd'], [0.7, 0, 'd']] },
  sniper: { r: 0.0062, len: 0.0690, shape: [...BRASS.map((p) => [...p, 'b']), [0.80, 0.93, 'b'], [0.87, 0.67, 'b'], [0.99, 0.65, 'b'], [1, 0.62, 'b'], [1, 0.56, 'd'], [0.7, 0.55, 'd'], [0.7, 0, 'd']] },
  heavy: { r: 0.0060, len: 0.0510, shape: [...BRASS.map((p) => [...p, 's']), [0.78, 0.94, 's'], [0.86, 0.72, 's'], [0.99, 0.70, 's'], [1, 0.67, 's'], [1, 0.60, 'd'], [0.7, 0.58, 'd'], [0.7, 0, 'd']] },
  shell: { r: 0.0104, len: 0.0640, shape: [[0, 0, 'b'], [0, 0.95, 'b'], [0.012, 1, 'b'], [0.03, 1, 'b'], [0.035, 0.955, 'b'], [0.23, 0.95, 'b'], [0.232, 0.93, 'p'], [0.92, 0.92, 'p'], [1, 0.88, 'p'], [0.985, 0.82, 'd'], [0.5, 0.80, 'd'], [0.5, 0, 'd']] },
  // not cases: a box, w x h across. Half the way between them is the radius they roll on
  mag: { r: 0.013, len: 0.165, box: [0.024, 0.062], tint: [0.055, 0.056, 0.06] },
  lever: { r: 0.0035, len: 0.066, box: [0.012, 0.004], tint: [0.20, 0.21, 0.17] },
};
/** What weapon W throws: by family, and the long guns of the sidearm family by their name. */
export function caseOf(id, W) { return W.fam === 'shotgun' ? 'shell' : W.fam === 'sniper' ? 'sniper' : W.fam === 'heavy' ? 'heavy' : W.fam === 'rifle' ? 'rifle' : id === 'brute' ? 'magnum' : 'pistol'; }

const MAG_S = 0.32, MAG_MOST = 0.5;
/** A reload of dur seconds, rlT of it done (0..1); rl.pull: when the old magazine is pulled out. Seconds the old one has fallen beside the weapon, from which on it is a thing in the
 *  room; 0: not yet, or it fell already. The first picture after its time lets it go, however late that picture comes; one later than MAG_MOST as if it were just now, or it would
 *  start below the floor. */
export function magOut(rlT, rl, dur, fell) { const tau = (rlT - rl.pull) * dur; return !fell && rlT >= 0 && tau >= MAG_S ? Math.min(tau, MAG_MOST) : 0; }

const G = 9.81, HOP = 0.44, RUB = 0.42, SLICE = 1 / 180;
export const LIFE = 5.0, FADE = 0.35, MOST = 18;                      // seconds on the floor, seconds to vanish, cases at once
/** One case in the air or on the floor. x y z: its middle; ax ay az: the way its mouth points; w: turning, radians a second. */
export const newCase = () => ({ on: false, kind: '', r: 0, h: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, ax: 0, ay: 0, az: 1, wx: 0, wy: 0, wz: 0, age: 0, still: 0, hits: 0 });
/** Move case c on by dt seconds over a floor at height `floor`. Returns how hard it struck (m/s), 0 when it did not. */
export function stepCase(c, dt, floor = 0) {
  let hard = 0; c.age += dt; if (c.still > 0.25) return 0;
  for (let left = Math.min(dt, 0.1); left > 1e-6; left -= SLICE) {
    const t = Math.min(left, SLICE);
    c.vy -= G * t; c.x += c.vx * t; c.y += c.vy * t; c.z += c.vz * t;
    // only the turning across the long axis is kept: a round case that spins about itself looks the same
    let ax = c.ax + (c.wy * c.az - c.wz * c.ay) * t, ay = c.ay + (c.wz * c.ax - c.wx * c.az) * t, az = c.az + (c.wx * c.ay - c.wy * c.ax) * t; const l = Math.hypot(ax, ay, az) || 1;
    c.ax = ax /= l; c.ay = ay /= l; c.az = az /= l; const own = c.wx * ax + c.wy * ay + c.wz * az; c.wx -= ax * own; c.wy -= ay * own; c.wz -= az * own;
    const side = Math.sqrt(Math.max(0, 1 - ay * ay)), low = c.h * Math.abs(ay) + c.r * side, deep = floor + low - c.y;
    if (deep <= 0) { c.still = 0; continue; }
    // the lowest point of the rim: along the axis to the lower end, then down across it
    // (so steep that it would balance on its end: as if the end were a point, and it tips over)
    const e = ay > 0 ? -1 : 1, flat = Math.abs(ay) < 0.02, k = side * c.h > c.r * Math.abs(ay) ? c.r / side : 0, s = flat ? 0 : c.h * e;
    const px = ax * s + ax * ay * k, py = -low, pz = az * s + az * ay * k;
    c.y += deep;
    const I = 1 / ((3 * c.r * c.r + 4 * c.h * c.h) / 12);   // a rod across its length; mass 1
    const push = (nx, ny, nz, most) => {      // an impulse at the point along n that stops what moves there (times 1 + hop), at most `most`
      const ux = c.vx + c.wy * pz - c.wz * py, uy = c.vy + c.wz * px - c.wx * pz, uz = c.vz + c.wx * py - c.wy * px, v = ux * nx + uy * ny + uz * nz;
      const tx = py * nz - pz * ny, ty = pz * nx - px * nz, tz = px * ny - py * nx, al = tx * ax + ty * ay + tz * az;
      const m = 1 / (1 + I * (tx * tx + ty * ty + tz * tz - al * al)), j = most(v, m);
      if (!j) return 0;
      c.vx += nx * j; c.vy += ny * j; c.vz += nz * j;
      c.wx += j * I * (tx - ax * al); c.wy += j * I * (ty - ay * al); c.wz += j * I * (tz - az * al); return j;
    };
    let v0 = 0; const jn = push(0, 1, 0, (v, m) => { v0 = v; return v < 0 ? -v * (1 + (v < -0.4 ? HOP : 0)) * m : 0; });
    if (jn > 0) {
      hard = Math.max(hard, -v0); if (v0 < -0.25) c.hits++;
      const ux = c.vx + c.wy * pz - c.wz * py, uz = c.vz + c.wx * py - c.wy * px, u = Math.hypot(ux, uz);
      if (u > 1e-4) push(ux / u, 0, uz / u, (v, m) => -Math.min(v * m, RUB * jn));
    }
    const calm = Math.exp(-(flat ? 5 : 1.5) * t), dull = Math.exp(-(Math.abs(ay) < 0.2 ? 9 : 2) * t); c.vx *= calm; c.vz *= calm; c.wx *= dull; c.wy *= dull; c.wz *= dull;
    if (Math.abs(c.vy) < 0.12 && Math.hypot(c.vx, c.vz) < 0.05 && Math.abs(ay) < 0.06) { c.still += t; if (c.still > 0.25) { c.vx = c.vy = c.vz = c.wx = c.wy = c.wz = 0; return hard; } } else c.still = 0;
  }
  return hard;
}

const TOUCH = new Float64Array(5), SPOT = new Float64Array(3);
/** The same in a real room R (null: open floor): on what is seen there. A wall or the side of a thing throws it back. */
export function moveCase(c, dt, R) {
  if (!R) return stepCase(c, dt); if (c.still > 0.25) { c.age += dt; return 0; } let hard = 0;
  for (let left = Math.min(dt, 0.1); left > 1e-6; left -= 1 / 90) {
    const reach = c.h * Math.abs(c.ay) + c.r * Math.sqrt(Math.max(0, 1 - c.ay * c.ay)), n = TOUCH; let floor = 0;
    n[0] = n[1] = n[2] = n[3] = 0; n[4] = reach; SPOT[0] = c.x; SPOT[1] = c.y; SPOT[2] = c.z; R.touch(SPOT, 0, n);
    if (n[3] > 0) {
      if (n[1] > 0.6) floor = Math.max(0, c.y - reach + n[3]);
      else { c.x += n[0] * n[3]; c.y += n[1] * n[3]; c.z += n[2] * n[3]; const v = c.vx * n[0] + c.vy * n[1] + c.vz * n[2]; if (v < 0) { c.vx -= 1.35 * v * n[0]; c.vy -= 1.35 * v * n[1]; c.vz -= 1.35 * v * n[2]; hard = Math.max(hard, -v); } }
    }
    hard = Math.max(hard, stepCase(c, Math.min(left, 1 / 90), floor));
  }
  return hard;
}

// ---------------------------------------------------------------- what is drawn
/** How much of its real size a case is drawn at: one that passes close to the eye, or is seen through a scope, would cover
 *  the picture, so it never takes more than a tenth of its height. len, dist: metres; tan: of half the angle of view. */
const PART = 0.1;
export function fit(len, dist, tan) { return Math.min(1, PART * 2 * dist * tan / len); }
const TINT = { b: [0.86, 0.61, 0.25], s: [0.34, 0.33, 0.31], d: [0.10, 0.075, 0.045], p: [0.30, 0.045, 0.030] };
function caseGeo(k, turns) {
  if (k.box) {
    const g = new THREE.BoxGeometry(k.box[0], k.box[1], k.len), c = []; for (let i = 0; i < 24; i++) c.push(...k.tint);
    g.setAttribute('color', new THREE.Float32BufferAttribute(c, 3)); return g;
  }
  const pos = [], col = [], met = [], ix = [], S = k.shape;
  for (let i = 0; i < S.length - 1; i++) {                               // each band has its own points: the edges stay crisp
    const a = S[i], b = S[i + 1], c = TINT[b[2]], base = pos.length / 3;
    for (let q = 0; q <= turns; q++) for (const p of [a, b]) { const t = q / turns * Math.PI * 2; pos.push(Math.cos(t) * p[1] * k.r, Math.sin(t) * p[1] * k.r, (p[0] - 0.5) * k.len); col.push(...c); met.push(b[2] === 'p' ? 0 : 1); }
    for (let q = 0; q < turns; q++) { const o = base + q * 2; ix.push(o, o + 2, o + 1, o + 1, o + 2, o + 3); }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(ix); g.computeVertexNormals(); return g;
}
/** o: { scene, env(): what they mirror, real(): the real room, or null }. */
export function makeCases(o) {
  const all = Array.from({ length: MOST }, newCase), mesh = {}; let next = 0, live = 0;
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), z = new THREE.Vector3(0, 0, 1), a = new THREE.Vector3(), p = new THREE.Vector3(), s = new THREE.Vector3();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, metalness: 0.92, roughness: 0.27, envMap: o.env() });
  const meshOf = (kind) => {
    if (mesh[kind]) return mesh[kind];
    const m = mesh[kind] = new THREE.InstancedMesh(caseGeo(CASES[kind], 10), mat, MOST); m.name = 'cases-' + kind; m.frustumCulled = false; m.count = 0; m.visible = false; m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); o.scene.add(m); return m;
  };
  return {
    list: all, get live() { return live; },
    /** Have the mesh of a calibre there before the first shot. */
    ready(kind) { return meshOf(kind); },
    /** kind; [x y z] where; [vx vy vz] how fast; the way the barrel points; r: random 0..1; turn: how lively. */
    throw(kind, at, v, dir, r, turn = 1) {
      const c = all[next], K = CASES[kind]; next = (next + 1) % MOST; meshOf(kind);
      Object.assign(c, { on: true, kind, r: K.r, h: K.len / 2, x: at.x, y: at.y, z: at.z, vx: v[0], vy: v[1], vz: v[2], ax: dir[0], ay: dir[1], az: dir[2], age: 0, still: 0, hits: 0 });
      const w = (11 + 15 * r()) * turn; c.wx = w * (r() - 0.5) * 0.7; c.wy = w * (r() < 0.8 ? 1 : -0.6); c.wz = w * (r() - 0.3);
      return c;
    },
    /** eye: the camera; now and then a strike: hit(case, metres a second) */
    step(dt, eye, hit) {
      const n = {}, E = eye && eye.matrixWorld.elements, tan = eye ? 1 / eye.projectionMatrix.elements[5] : 0; const R = o.real ? o.real() : null; live = 0;
      for (const c of all) if (c.on) {
        const h = moveCase(c, dt, R); if (h > 0.6 && hit) hit(c, h);
        if (c.age > LIFE) { c.on = false; continue; }
        live++; const m = mesh[c.kind], i = n[c.kind] = (n[c.kind] || 0) + 1, k = Math.min(1, (LIFE - c.age) / FADE) * (E ? fit(c.h * 2, Math.hypot(c.x - E[12], c.y - E[13], c.z - E[14]), tan) : 1);
        q.setFromUnitVectors(z, a.set(c.ax, c.ay, c.az)); m.setMatrixAt(i - 1, m4.compose(p.set(c.x, c.y, c.z), q, s.setScalar(k)));
      }
      for (const k of Object.keys(mesh)) { const m = mesh[k], c = n[k] || 0; m.visible = c > 0; m.count = c; if (c) m.instanceMatrix.needsUpdate = true; }
    },
    light(env, k) { if (mat.envMap !== env) { if (!mat.envMap !== !env) mat.needsUpdate = true; mat.envMap = env; } mat.envMapIntensity = 1.25 * k; },
    clear() { for (const c of all) c.on = false; for (const k of Object.keys(mesh)) { mesh[k].visible = false; mesh[k].count = 0; } live = 0; },
  };
}
