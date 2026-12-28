// Arena geometry shared by host, bots, client and renderer. READ-ONLY for module authors.
// Frame: x east, y up, z south (north = -z), metres. World 'ar' = the real world (open ground, the camera shows it).
// World 'sim' = the training yard: an open, fenced lot (a photographed place, render/arena3d.js) for devices without a camera. Neither world has anything to hide behind.
import { EYE, MOVE_R } from './const.js';
import { clamp, DEG } from './util.js';

// The owner's rule: real things are the cover. Nothing stands in the yard - no crates or containers, and no walls,
// pillars, fountains or beds either; only its outer walls are solid. This list must stay empty.
const YARD = [];

/** Radius (m) of the open AR play area around the match origin; bots stay inside it. */
export const AR_RADIUS = 45;

/** Everything the game asks of a place, for the solids given. The game always plays on the empty yard below; a test that
 *  needs a wall or a pillar at a known spot makes its own place. A solid is a box {x, z (centre), w, d, h} or something
 *  round {x, z, r, h}; `y` is where it starts when it hangs overhead (from 2 m on nobody bumps into it, a shot can hit it). */
export function makeArena(list) {
  const boxes = list.map((b, id) => ({ id, y: 0, ...b }));
  const ARENA = {
    name: 'Training Range',
    w: 64, d: 44, wallH: 4,
    minX: -32, maxX: 32, minZ: -22, maxZ: 22,
    /** Solids: {id, kind} and the shape above. In the game always empty; only the outer walls are solid. */
    boxes,
    /** Spawn points per team; team 0 = free-for-all ring. yaw faces into the yard. */
    spawns: {
      1: [-15, -7.5, 0, 7.5, 15].map((z) => ({ x: -29.5, z, yaw: 90 })),
      2: [15, 7.5, 0, -7.5, -15].map((z) => ({ x: 29.5, z, yaw: 270 })),
      0: [[-29.5, -15], [29.5, 15], [-29.5, 15], [29.5, -15], [0, -20.5], [0, 20.5], [-12, 0], [12, 0], [-27, 3], [27, -3], [-12, -19], [12, 19]]
        .map(([x, z]) => ({ x, z, yaw: 0 })),
    },
    zones: [{ x: 0, z: 0 }, { x: -11.5, z: -11.5 }, { x: 11.5, z: 11.5 }],
    drops: [{ x: 0, z: -12 }, { x: 0, z: 12 }, { x: -19, z: -1 }, { x: 19, z: 1 }, { x: 0, z: 0 }],
  };
  ARENA.spawns[0].forEach((s) => { s.yaw = ((Math.atan2(-s.x, s.z) / DEG) + 360) % 360; });

  const perimeter = [
    { id: -1, x: 0, z: ARENA.minZ - 0.25, w: ARENA.w + 1, d: 0.5, h: ARENA.wallH, kind: 'perimeter' },
    { id: -2, x: 0, z: ARENA.maxZ + 0.25, w: ARENA.w + 1, d: 0.5, h: ARENA.wallH, kind: 'perimeter' },
    { id: -3, x: ARENA.minX - 0.25, z: 0, w: 0.5, d: ARENA.d + 1, h: ARENA.wallH, kind: 'perimeter' },
    { id: -4, x: ARENA.maxX + 0.25, z: 0, w: 0.5, d: ARENA.d + 1, h: ARENA.wallH, kind: 'perimeter' },
  ];
  const solids = boxes.concat(perimeter), standing = boxes.filter((b) => b.y < 2);       // what hangs higher is in nobody's way
  const GRAZE = 1e-9;

  /** True when a circle of radius r at (x,z) overlaps a box or leaves the yard. Always false in 'ar'. */
  function blocked(world, x, z, r = MOVE_R) {
    if (world !== 'sim') return false;
    if (x < ARENA.minX + r || x > ARENA.maxX - r || z < ARENA.minZ + r || z > ARENA.maxZ - r) return true;
    for (const b of standing) {
      if (b.r) { const dx = x - b.x, dz = z - b.z, far = b.r + r; if (dx * dx + dz * dz < far * far - GRAZE) return true; continue; }
      const cx = clamp(x, b.x - b.w / 2, b.x + b.w / 2), cz = clamp(z, b.z - b.d / 2, b.z + b.d / 2);
      const dx = x - cx, dz = z - cz;
      if (dx * dx + dz * dz < r * r - GRAZE) return true;
    }
    return false;
  }

  /** Resolve a circle against the yard: returns the nearest free {x,z} (slides along walls). No-op in 'ar'. */
  function collide(world, x, z, r = MOVE_R) {
    if (world !== 'sim') return { x, z };
    for (let it = 0; it < 3; it++) {
      for (const b of standing) {
        if (b.r) {
          const dx = x - b.x, dz = z - b.z, far = b.r + r, d = Math.sqrt(dx * dx + dz * dz);
          if (d >= far) continue;
          if (d > 1e-4) { x = b.x + dx * far / d; z = b.z + dz * far / d; } else z = b.z + far;
          continue;
        }
        const hx = b.w / 2, hz = b.d / 2;
        const cx = clamp(x, b.x - hx, b.x + hx), cz = clamp(z, b.z - hz, b.z + hz);
        let dx = x - cx, dz = z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;
        if (d2 > 1e-9) { const d = Math.sqrt(d2), push = (r - d) / d; x += dx * push; z += dz * push; continue; }
        // centre is inside the box: leave through the nearest face
        const px = hx - Math.abs(x - b.x), pz = hz - Math.abs(z - b.z);
        if (px < pz) x = b.x + (x >= b.x ? 1 : -1) * (hx + r); else z = b.z + (z >= b.z ? 1 : -1) * (hz + r);
      }
      x = clamp(x, ARENA.minX + r, ARENA.maxX - r); z = clamp(z, ARENA.minZ + r, ARENA.maxZ - r);
    }
    return { x, z };
  }

  /** A round solid: an upright cylinder with a flat top and bottom. */
  function rayRound(b, ox, oy, oz, dx, dy, dz, out) {
    const px = ox - b.x, pz = oz - b.z, A = dx * dx + dz * dz, B = px * dx + pz * dz, C = px * px + pz * pz - b.r * b.r;
    let t0 = 0, t1 = out.t, side = false, cap = 0;
    if (A < 1e-12) { if (C > 0) return; } else {
      const D = B * B - A * C; if (D <= 0) return;
      const q = Math.sqrt(D), a = (-B - q) / A, c = (-B + q) / A;
      if (a > t0) { t0 = a; side = true; } if (c < t1) t1 = c; if (t0 > t1) return;
    }
    if (Math.abs(dy) < 1e-9) { if (oy < b.y || oy > b.h) return; } else {
      let a = (b.y - oy) / dy, c = (b.h - oy) / dy, s = -1; if (a > c) { const q = a; a = c; c = q; s = 1; }
      if (a > t0) { t0 = a; side = false; cap = s; } if (c < t1) t1 = c; if (t0 > t1) return;
    }
    if (t0 >= out.t) return;
    out.t = t0; out.kind = 'box'; out.box = b; out.ny = side ? 0 : cap || 1;
    out.nx = side ? (px + dx * t0) / b.r : 0; out.nz = side ? (pz + dz * t0) / b.r : 0;
  }

  /** Cast a ray (direction must be unit length). Returns {t, kind:'none'|'ground'|'box', nx, ny, nz, box}.
   *  t = distance to the first hit, or max when nothing is hit. In 'ar' only the ground can be hit. */
  function ray(world, ox, oy, oz, dx, dy, dz, max = 200) {
    const out = { t: max, kind: 'none', nx: 0, ny: 1, nz: 0, box: null };
    if (dy < -1e-6) { const t = -oy / dy; if (t >= 0 && t < out.t) { out.t = t; out.kind = 'ground'; } }
    if (world !== 'sim') return out;
    for (const b of solids) {
      if (b.r) { rayRound(b, ox, oy, oz, dx, dy, dz, out); continue; }
      const y0 = b.y || 0;
      const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2;
      let t0 = 0, t1 = out.t, axis = -1, sign = 0, ok = true;
      // x slab
      if (Math.abs(dx) < 1e-9) { if (ox < x0 || ox > x1) ok = false; } else {
        let a = (x0 - ox) / dx, c = (x1 - ox) / dx, s = -1; if (a > c) { const q = a; a = c; c = q; s = 1; }
        if (a > t0) { t0 = a; axis = 0; sign = s; } if (c < t1) t1 = c; if (t0 > t1) ok = false;
      }
      if (ok) { if (Math.abs(dy) < 1e-9) { if (oy < y0 || oy > b.h) ok = false; } else {
        let a = (y0 - oy) / dy, c = (b.h - oy) / dy, s = -1; if (a > c) { const q = a; a = c; c = q; s = 1; }
        if (a > t0) { t0 = a; axis = 1; sign = s; } if (c < t1) t1 = c; if (t0 > t1) ok = false;
      } }
      if (ok) { if (Math.abs(dz) < 1e-9) { if (oz < z0 || oz > z1) ok = false; } else {
        let a = (z0 - oz) / dz, c = (z1 - oz) / dz, s = -1; if (a > c) { const q = a; a = c; c = q; s = 1; }
        if (a > t0) { t0 = a; axis = 2; sign = s; } if (c < t1) t1 = c; if (t0 > t1) ok = false;
      } }
      if (!ok || t0 >= out.t) continue;
      out.t = t0; out.kind = 'box'; out.box = b;
      out.nx = axis === 0 ? sign : 0; out.ny = axis === 1 ? sign : (axis === -1 ? 1 : 0); out.nz = axis === 2 ? sign : 0;
    }
    return out;
  }

  /** Clear line between two points (no box in the way). Always true in 'ar'. */
  function los(world, ax, ay, az, bx, by, bz) {
    if (world !== 'sim') return true;
    const dx = bx - ax, dy = by - ay, dz = bz - az, len = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (len < 0.05) return true;
    const h = ray(world, ax, ay, az, dx / len, dy / len, dz / len, len);
    return h.kind !== 'box';
  }
  /** Eye-to-chest/head visibility between two standing players at (ax,az) and (bx,bz). */
  function canSee(world, ax, az, bx, bz) {
    return los(world, ax, EYE, az, bx, 1.1, bz) || los(world, ax, EYE, az, bx, EYE, bz);
  }

  // ---------- navigation grid (sim only) ----------
  const CELL = 1, NX = ARENA.w / CELL, NZ = ARENA.d / CELL;
  const walk = new Uint8Array(NX * NZ);
  const cellX = (i) => ARENA.minX + (i + 0.5) * CELL, cellZ = (j) => ARENA.minZ + (j + 0.5) * CELL;
  for (let j = 0; j < NZ; j++) for (let i = 0; i < NX; i++) walk[j * NX + i] = blocked('sim', cellX(i), cellZ(j), 0.5) ? 0 : 1;
  const toI = (x) => clamp(Math.floor((x - ARENA.minX) / CELL), 0, NX - 1), toJ = (z) => clamp(Math.floor((z - ARENA.minZ) / CELL), 0, NZ - 1);
  const isWalk = (i, j) => i >= 0 && j >= 0 && i < NX && j < NZ && walk[j * NX + i] === 1;

  function nearestWalk(x, z) {
    const i0 = toI(x), j0 = toJ(z);
    if (isWalk(i0, j0)) return [i0, j0];
    for (let r = 1; r < 8; r++) {
      let best = null, bd = 1e9;
      for (let j = j0 - r; j <= j0 + r; j++) for (let i = i0 - r; i <= i0 + r; i++) {
        if (!isWalk(i, j)) continue;
        const d = (cellX(i) - x) ** 2 + (cellZ(j) - z) ** 2; if (d < bd) { bd = d; best = [i, j]; }
      }
      if (best) return best;
    }
    return null;
  }
  /** Straight walk between two points without touching a box (sampled). Always true in 'ar'. */
  function clearWalk(world, ax, az, bx, bz) {
    if (world !== 'sim') return true;
    const d = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(d / 0.4));
    for (let k = 0; k <= n; k++) { const t = k / n; if (blocked('sim', ax + (bx - ax) * t, az + (bz - az) * t, 0.42)) return false; }
    return true;
  }

  /** Walkable route from (x1,z1) to (x2,z2): array of {x,z} waypoints, start excluded, goal last.
   *  'ar' returns the goal directly. Returns [] when no route exists. */
  function findPath(world, x1, z1, x2, z2) {
    if (world !== 'sim') return [{ x: x2, z: z2 }];
    if (clearWalk('sim', x1, z1, x2, z2)) return [{ x: x2, z: z2 }];
    const s = nearestWalk(x1, z1), g = nearestWalk(x2, z2);
    if (!s || !g) return [];
    const N = NX * NZ, gScore = new Float32Array(N).fill(1e9), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
    const start = s[1] * NX + s[0], goal = g[1] * NX + g[0];
    const heap = [[0, start]];
    const push = (f, n) => { heap.push([f, n]); let c = heap.length - 1; while (c > 0) { const p = (c - 1) >> 1; if (heap[p][0] <= heap[c][0]) break; const q = heap[p]; heap[p] = heap[c]; heap[c] = q; c = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let p = 0; for (;;) { const l = p * 2 + 1, r = l + 1; let m = p; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === p) break; const q = heap[p]; heap[p] = heap[m]; heap[m] = q; p = m; } } return top; };
    gScore[start] = 0;
    const hx = g[0], hz = g[1];
    const heur = (i, j) => { const a = Math.abs(i - hx), b = Math.abs(j - hz); return Math.max(a, b) + 0.414 * Math.min(a, b); };
    let found = false;
    while (heap.length) {
      const cur = pop()[1]; if (closed[cur]) continue; closed[cur] = 1;
      if (cur === goal) { found = true; break; }
      const ci = cur % NX, cj = (cur / NX) | 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ni = ci + di, nj = cj + dj; if (!isWalk(ni, nj)) continue;
        if (di && dj && (!isWalk(ci + di, cj) || !isWalk(ci, cj + dj))) continue;
        const n = nj * NX + ni; if (closed[n]) continue;
        const cost = gScore[cur] + (di && dj ? 1.414 : 1);
        if (cost < gScore[n]) { gScore[n] = cost; from[n] = cur; push(cost + heur(ni, nj), n); }
      }
    }
    if (!found) return [];
    const cells = []; for (let n = goal; n !== -1 && n !== start; n = from[n]) cells.push(n); cells.reverse();
    const pts = cells.map((n) => ({ x: cellX(n % NX), z: cellZ((n / NX) | 0) }));
    if (!blocked('sim', x2, z2, 0.42)) pts.push({ x: x2, z: z2 });
    // string-pull: drop waypoints that can be skipped with a clear straight walk
    const out = []; let ax = x1, az = z1, k = 0;
    while (k < pts.length) {
      let far = k;
      for (let m = pts.length - 1; m > k; m--) { if (clearWalk('sim', ax, az, pts[m].x, pts[m].z)) { far = m; break; } }
      out.push(pts[far]); ax = pts[far].x; az = pts[far].z; k = far + 1;
    }
    return out;
  }

  /** A random free standing point. 'ar': a point within radius of centre {x,z}. */
  function randomOpen(world, rng, centre = { x: 0, z: 0 }, radius = AR_RADIUS * 0.6) {
    if (world !== 'sim') { const a = rng() * Math.PI * 2, r = radius * Math.sqrt(rng()); return { x: centre.x + Math.cos(a) * r, z: centre.z + Math.sin(a) * r }; }
    for (let n = 0; n < 200; n++) { const i = Math.floor(rng() * NX), j = Math.floor(rng() * NZ); if (isWalk(i, j)) return { x: cellX(i), z: cellZ(j) }; }
    return { x: 0, z: 0 };
  }

  /** Pick a spawn. foes = [{x,z}] positions to stay away from. Returns {x, z, yaw}.
   *  'sim': best of the team's spawn list.
   *  'ar' (drones only; real people spawn where they stand): a point on a ring around `centre`.
   *    ring = { near, far (metres, default 16-26), facing (compass degrees the player looks, optional), arc (degrees,
   *    default 200) }. With `facing`, 3 of 4 spawns land inside the arc in front of the player so a drone is rarely
   *    behind someone who has to turn their whole body; without it the whole circle is used. Keeps 3 m from `foes`. */
  function pickSpawn(world, team, foes, rng, centre = { x: 0, z: 0 }, ring = null) {
    if (world !== 'sim') {
      const near = ring && ring.near > 0 ? ring.near : 16, far = ring && ring.far > near ? ring.far : near + 10;
      const facing = ring && Number.isFinite(ring.facing) ? ring.facing : null, arc = ring && ring.arc > 0 ? ring.arc : 200;
      let best = null, bs = -1;
      for (let n = 0; n < 6; n++) {
        const front = facing !== null && rng() < 0.75;
        const deg = front ? facing + (rng() - 0.5) * arc : rng() * 360, r = near + rng() * (far - near);
        const x = centre.x + Math.sin(deg * DEG) * r, z = centre.z - Math.cos(deg * DEG) * r;
        let gap = 1e9; for (const f of foes || []) gap = Math.min(gap, Math.hypot(f.x - x, f.z - z));
        if (gap > bs) { bs = gap; best = { x, z }; }
        if (gap >= 3) break;
      }
      return { x: best.x, z: best.z, yaw: ((Math.atan2(centre.x - best.x, -(centre.z - best.z)) / DEG) + 360) % 360 };
    }
    const list = ARENA.spawns[team] || ARENA.spawns[0];
    let best = list[0], bs = -1;
    for (const s of list) {
      let near = 1e9; for (const f of foes || []) near = Math.min(near, Math.hypot(f.x - s.x, f.z - s.z));
      const score = Math.min(near, 40) + rng() * 6; if (score > bs) { bs = score; best = s; }
    }
    return { x: best.x, z: best.z, yaw: best.yaw };
  }

  /** The real world: where a drone arrives (SPEC 11.4). `sp` is the play space ({near, far, radius}). The spot lies on
   *  the ring sp.far..sp.radius around `hub` (one of the people, or null for the centre), mostly in the arc the hub
   *  faces (hub.yaw, degrees), never close to any of `people`, and inside the play circle: sp.radius around `centre`,
   *  pushed out to reach a hub who has walked off, and never past AR_RADIUS. Returns {x, z, yaw} (yaw looks at the hub). */
  function arrival(sp, people, hub, centre, rng) {
    const at = hub || centre, off = Math.hypot(at.x - centre.x, at.z - centre.z), most = Math.max(1, Math.min(AR_RADIUS, sp.radius + off) - 1);
    const ring = { near: sp.far, far: Math.max(sp.far + 1, sp.radius), facing: hub && Number.isFinite(hub.yaw) ? hub.yaw : undefined, arc: 200 };
    let best = null, bs = -1;
    for (let n = 0; n < 8; n++) {
      const s = pickSpawn('ar', 0, people, rng, at, ring), out = Math.hypot(s.x - centre.x, s.z - centre.z);
      if (out > most) { s.x = centre.x + (s.x - centre.x) * most / out; s.z = centre.z + (s.z - centre.z) * most / out; }
      let gap = 1e9; for (const q of people || []) gap = Math.min(gap, Math.hypot(q.x - s.x, q.z - s.z));
      if (gap > bs) { bs = gap; best = s; }
      if (gap >= sp.far - 1e-6) break;                                    // pulling it back inside the circle left it too close: try again
    }
    best.yaw = ((Math.atan2(at.x - best.x, -(at.z - best.z)) / DEG) + 360) % 360;
    return best;
  }

  /** A nearby standing point hidden from a threat at (tx,tz), or null. Sim only. */
  function findCover(world, x, z, tx, tz, rng, radius = 9) {
    if (world !== 'sim') return null;
    let best = null, bd = 1e9;
    for (let n = 0; n < 40; n++) {
      const px = x + (rng() * 2 - 1) * radius, pz = z + (rng() * 2 - 1) * radius;
      if (blocked('sim', px, pz, 0.5) || canSee('sim', px, pz, tx, tz)) continue;
      const d = Math.hypot(px - x, pz - z); if (d < bd) { bd = d; best = { x: px, z: pz }; }
    }
    return best;
  }
  /** `n` places in a fan around (x,z), `step` degrees apart, `r` metres away, the middle one at `yaw`. Where a wall is in
   *  the way the whole fan turns to the nearest side that has room for all of them; only in a narrow place it comes closer. */
  function fan(x, z, yaw, r, n, step) {
    for (const k of [1, 0.75, 0.5]) for (let i = 0; i <= 30; i++) {
      const turn = i * 6, sides = i === 0 || i === 30 ? [turn] : [turn, -turn];
      for (const t of sides) {
        const out = [];
        for (let j = 0; j < n; j++) {
          const b = (yaw + t + (j - (n - 1) / 2) * step) * DEG, px = x + Math.sin(b) * r * k, pz = z - Math.cos(b) * r * k;
          if (!blocked('sim', px, pz)) out.push({ x: px, z: pz, r: r * k, turn: t });
        }
        if (out.length === n) return out;
      }
    }
    return Array.from({ length: n }, (_, j) => { const b = (yaw + (j - (n - 1) / 2) * step) * DEG; return { ...collide('sim', x + Math.sin(b) * r, z - Math.cos(b) * r), r, turn: 0 }; });
  }

  return { ARENA, blocked, collide, ray, los, canSee, clearWalk, findPath, randomOpen, pickSpawn, arrival, findCover, fan, AR_RADIUS };
}
const yard = makeArena(YARD);
export const { ARENA, blocked, collide, ray, los, canSee, clearWalk, findPath, randomOpen, pickSpawn, arrival, findCover, fan } = yard;
