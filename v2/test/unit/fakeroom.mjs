// A room that is simply there, for the tests of the rules: the questions of src/room/room.js answered from boxes [x0, x1, y0, y1, z0, z1] instead of from
// a camera. What hides begins 5 % behind the thing, as in the game (Memory.needs). Not a test itself.
import { EYE } from '../../src/core/const.js';
import { makePlan } from '../../src/room/plan.js';
import { makePhysics } from '../../src/render/physics.js';
const MAN = [[0, 1.66], [-0.17, 1.38], [0.17, 1.38], [0, 1.12], [-0.13, 0.9], [0.13, 0.9], [-0.13, 0.5], [0.13, 0.5], [0, 0.18]];
/** Where the way from o along d (one metre long) meets the first box -> { t, n } or null. */
export function meet(boxes, o, d, max = 60) {
  let best = null;
  for (const b of boxes) {
    let t0 = -Infinity, t1 = Infinity, axis = 0, ok = true;
    for (let k = 0; k < 3; k++) { if (Math.abs(d[k]) < 1e-9) { if (o[k] < b[2 * k] || o[k] > b[2 * k + 1]) ok = false; continue; } let p = (b[2 * k] - o[k]) / d[k], q = (b[2 * k + 1] - o[k]) / d[k]; if (p > q) [p, q] = [q, p]; if (p > t0) { t0 = p; axis = k; } t1 = Math.min(t1, q); }
    if (ok && t0 < t1 && t0 > 1e-6 && t0 < max && (!best || t0 < best.t)) { const n = [0, 0, 0]; n[axis] = d[axis] > 0 ? -1 : 1; best = { t: t0, n, box: b }; }
  }
  return best;
}
/** boxes with a sixth-and-one entry 'soft' give like a sofa. self() = where the player stands. */
export function fakeRoom(boxes, self = () => ({ x: 0, z: 0 })) {
  let solid = null, had = null;
  const unit = (x, y, z) => { const l = Math.sqrt(x * x + y * y + z * z); return [x / l, y / l, z / l, l]; };
  const R = {
    ready: true, sure: 1, boxes, asked: 0,
    hideFrom(d) { R.asked++; if (!R.ready) return Infinity; const s = self(), h = meet(R.boxes, [s.x, EYE, s.z], d); return h ? h.t * 1.05 : Infinity; },
    hides(x, y, z) { const s = self(), u = unit(x - s.x, y - EYE, z - s.z); return u[3] > R.hideFrom(u); },
    share(p, k = 1) { let n = 0; const s = self(), x = p.rx === undefined ? p.x : p.rx, z = p.rz === undefined ? p.z : p.rz, l = Math.hypot(x - s.x, z - s.z) || 1; for (const m of MAN) if (!R.hides(x - (z - s.z) / l * m[0] * k, m[1] * k, z + (x - s.x) / l * m[0] * k)) n++; return n / MAN.length; },
    meets(x, z, k = 1) { const s = self(), l = Math.hypot(x - s.x, z - s.z) || 1; return !R.ready || MAN.slice(0, 4).some((m) => !R.hides(x - (z - s.z) / l * m[0] * k, m[1] * k, z + (x - s.x) / l * m[0] * k)); },
    wall(d, max, out) { const s = self(), h = R.ready ? meet(R.boxes, [s.x, EYE, s.z], d, max) : null; out.t = h ? h.t : Infinity; out.soft = !!h && !!h.box[6]; out.flat = !!h && h.n[1] > 0.6; if (h) for (let i = 0; i < 3; i++) out.n[i] = h.n[i]; return out.t; },
    ray(o, d, max = 60) { const u = unit(...d), h = R.ready ? meet(R.boxes, o, u, max) : null; return h ? h.t : null; },
    normal(d, out) { const s = self(), h = meet(R.boxes, [s.x, EYE, s.z], unit(...d)); for (let i = 0; i < 3; i++) out[i] = h ? h.n[i] : i === 1 ? 1 : 0; return out; },
    touch(p, i, n) { if (!R.ready) return; if (had !== R.boxes) { had = R.boxes; solid = makePhysics(had.map((b) => ({ x: (b[0] + b[1]) / 2, z: (b[4] + b[5]) / 2, w: b[1] - b[0], d: b[5] - b[4], y: b[2], h: b[3] })), null); } if (solid.touch(p[i], p[i + 1], p[i + 2], n[4]) && solid.normal[3] > n[3] && solid.normal[1] >= 0) for (let k = 0; k < 4; k++) n[k] = solid.normal[k]; },
    between(ax, ay, az, bx, by, bz) { const l = Math.hypot(bx - ax, by - ay, bz - az); return R.ready && l > 1.2 && !!meet(R.boxes, [ax, ay, az], [(bx - ax) / l, (by - ay) / l, (bz - az) / l], l); },
    inside: (x, z, r = 0.3) => R.boxes.some((b) => b[2] < 1.4 && x > b[0] - r && x < b[1] + r && z > b[4] - r && z < b[5] + r),
    free: (x, z) => !R.ready || !R.inside(x, z), beyond: () => R.ready,
    way(ax, az, bx, bz) { if (!R.ready) return true; const l = Math.hypot(bx - ax, bz - az), n = Math.max(1, Math.ceil(l / 0.1)); for (let i = 1; i <= n; i++) if (R.inside(ax + (bx - ax) * i / n, az + (bz - az) * i / n)) return false; return true; },
    stand(x, z, out) { out[0] = x; out[1] = z; if (!R.ready) return false; const s = self(); let l = Math.hypot(x - s.x, z - s.z) || 1; if (l < 1) { out[0] = x = s.x + (x - s.x) / l; out[1] = z = s.z + (z - s.z) / l; l = 1; } for (let k = 1; k < 80 && R.inside(out[0], out[1]); k++) for (const m of k < 25 ? [Math.max(1, l - k * 0.1), l + k * 0.1] : [Math.max(1, l - k * 0.1)]) { const u = s.x + (x - s.x) / l * m, v = s.z + (z - s.z) / l * m; if (R.inside(u, v)) continue; out[0] = u; out[1] = v; break; } return true; },      // the nearer side of it
    along(ux, uz, max, out) { const s = self(); out[0] = max; out[1] = out[2] = Infinity; if (!R.ready) return out; let k = 0; for (let t = 1; t <= max; t += 0.05) { const f = !R.inside(s.x + ux * t, s.z + uz * t); if (!f && k === 0) { out[0] = t - 0.05; k = 1; } else if (f && k === 1) { out[1] = t; out[2] = max; k = 2; } else if (!f && k === 2) { out[2] = t - 0.05; break; } } return out; },
  };
  R.plan = makePlan(R, self); return R;
}
/** KITCHEN: 2.9 by 4.7 m, nowhere 2.5 m from the player. A sofa 2.7 m ahead (it gives), a wardrobe to the right, walls: the room of test/unit/roomscene.mjs with one more thing in it. */
export const SOFA = [-1.6, 0.6, 0, 0.85, -3.6, -2.7, true], ROBE = [1.2, 2.4, 0, 2.1, -3.2, -2.6], KITCHEN = [[-12, -1.3, 0, 3, -12, 12], [1.6, 12, 0, 3, -12, 12], [-12, 12, 0, 3, -12, -2.7], [-12, 12, 0, 3, 2, 12]], WALLS = [[-12, 12, 0, 3, -12, -7], [-12, 12, 0, 3, 6, 12], [-12, -5, 0, 3, -12, 12], [5, 12, 0, 3, -12, 12]];
