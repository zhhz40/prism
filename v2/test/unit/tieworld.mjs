// A few friends who walk about, each with a phone of their own (gyro with its own zero, a compass that is wrong, a finder that sees who is in its picture), a host that passes on what they say, and a line that is late and
// loses things: for the tests of src/client/ties.js and for measuring. Made-up people, no picture. Nothing here is shipped.
import { makeTies } from '../../src/client/ties.js';
import { cleanLook } from '../../src/core/told.js';
import { rngOf } from './line.mjs';

const D = Math.PI / 180, w360 = (a) => ((a % 360) + 360) % 360;
export const ang = (a, b) => Math.abs(w360(a - b + 180) - 180);
const PLACE = { room: { r: 2.6, v: 0.7 }, yard: { r: 7, v: 1.2 }, field: { r: 18, v: 1.8 } };

/** n people; o: { seed, space, loss (share), delay (s, one way), compass (degrees, one sigma), names: how often the game has a name for whoever is seen, wrong: how many of these are somebody else's, face: how much of the time
 *  they look at a friend, walk: how much of it they walk, strangers, gps: metres or null, look: seconds between two looks of the finder, old: [ids] whose page says nothing of it, deaf: the host does not know the field, known: () => has a roll call been held (always, where it is left out), script(p, t): who stands and looks where }. */
export function world(n, o = {}) {
  const rng = rngOf(o.seed || 1), gauss = () => Math.sqrt(-2 * Math.log(rng() + 1e-12)) * Math.cos(2 * Math.PI * rng()), space = o.space || 'yard', S = PLACE[space], folk = [], air = []; let t = 100, seq = 0;
  const person = (id, phone) => { const a = rng() * 6.283, q = S.r * Math.sqrt(0.2 + 0.8 * rng()), p = { id, x: Math.cos(a) * q, z: Math.sin(a) * q, yaw: rng() * 360, tx: 0, tz: 0, next: 0, gaze: 0, aim: null, look: rng() * 360, tall: 1 + 0.06 * gauss(), still: 0, on: true, phone }; folk.push(p); return p; };
  const phoneOf = (p, k) => {
    const g = { world: 'ar', meId: p.id, self: { x: 0, z: 0 }, set: { space }, players: new Map(), pose: { ok: true, turn: 0, yaw: 0, heading: 0, others: [], found: null, gaps: 0, moving: null, fix: null, anchor: true } };
    return { g, ties: makeTies(g, o.known), zero: rng() * 360, off: (o.compass === undefined ? 14 : o.compass) * gauss(), steadyA: 0.7 * gauss(), steadyM: 1 + 0.08 * gauss(), drift: 0, next: k * 0.03, clock: rng() * 50, track: new Map(), sendAt: 0, row: { see: null, seeAt: -99, stoodAt: -99, poseAt: 0 }, said: 0, bytes: 0 };
  };
  const views = (p) => { for (const q of folk) if (q.phone && q !== p && !p.phone.g.players.has(q.id)) p.phone.g.players.set(q.id, { id: q.id, bot: 0, isMe: false, away: false, alive: true, acc: null, still: false }); };
  for (let i = 0; i < n; i++) { const p = person('p' + i, null); p.phone = phoneOf(p, i); } for (let i = 0; i < (o.strangers || 0); i++) person('x' + i, null);
  for (const p of folk) if (p.phone) views(p);
  const seesOf = (p) => {                                              // one look of the finder
    const F = p.phone, g = F.g, l = []; for (const q of folk) { if (q === p || !q.on) continue; const dx = q.x - p.x, dz = q.z - p.z, d = Math.hypot(dx, dz), b = Math.atan2(dx, -dz) / D; if (ang(b, p.yaw) > 30 || d < 0.6 || rng() < 0.08) continue;
      let tr = F.track.get(q.id); if (!tr || t - tr.at > 1.2) F.track.set(q.id, tr = { id: ++seq, at: 0, miss: 0, name: null, guess: false, q }); if (q.phone && !tr.asked) { tr.asked = true; if (rng() < (o.names || 0)) { tr.guess = rng() < (o.guess === undefined ? 0.5 : o.guess); tr.name = rng() < (o.wrong || 0) ? folk.filter((w) => w.phone && w !== p && w !== q)[0] || q : q; } }
      const a = b + F.steadyA + 1.3 * gauss(), m = d * q.tall * F.steadyM * (1 + 0.08 * gauss()); tr.yaw = w360(a - p.yaw + g.pose.yaw); tr.m = m; tr.away = m; tr.part = 0; tr.at = t + F.clock; l.push(tr); }
    return l;
  };
  const whose = (F) => [(tr) => (tr.name ? F.g.players.get(tr.name.id) : null), (v, tr) => tr.guess];
  const W = { folk, rng, get t() { return t; }, person: (p) => folk.find((q) => q.id === p),
    /** Somebody comes in later. */
    join(id) { const p = person(id, null); p.phone = phoneOf(p, 0); for (const q of folk) if (q.phone) views(q); return p; },
    /** His gyro starts anew (a call, the phone asleep): another zero, and his page knows it. */
    restart(p) { p.phone.zero = rng() * 360; p.phone.g.pose.gaps++; },
    /** His page is loaded again: everything on it is new. The others keep their view of him. */
    reload(p) { const old = p.phone; p.phone = phoneOf(p, 0); p.phone.row = old.row; views(p); },
    /** The real turn between two phones: his zero laid on mine. */
    turn: (a, b) => w360((b.phone.zero + b.phone.drift) - (a.phone.zero + a.phone.drift)),
    /** b as a has him. */
    state: (a, b) => a.phone.ties.state(a.phone.g.players.get(b.id)), view: (a, b) => a.phone.g.players.get(b.id),
    off(a, b) { const s = W.state(a, b); return s.tied ? ang(s.where.turn, W.turn(a, b)) : null; },
    step(dt = 1 / 30) {
      t += dt;
      for (const p of folk) {
        if (o.script) o.script(p, t - 100, W); else {
          if (t > p.next) { p.next = t + 1.5 + 3 * rng(); const a = rng() * 6.283, q = S.r * Math.sqrt(rng()); p.go = rng() < (o.walk === undefined ? 0.5 : o.walk); p.tx = Math.cos(a) * q; p.tz = Math.sin(a) * q; }
          const dx = p.tx - p.x, dz = p.tz - p.z, d = Math.hypot(dx, dz); if (p.go && d > 0.1) { p.x += dx / d * S.v * dt; p.z += dz / d * S.v * dt; p.still = 0; } else p.still += dt;
          if (t > p.gaze) { p.gaze = t + 1 + 3 * rng(); const all = folk.filter((q) => q !== p && q.phone && q.on); p.aim = all.length && rng() < (o.face === undefined ? 0.6 : o.face) ? all[Math.floor(rng() * all.length)] : null; p.look = rng() * 360; }
          const want = p.aim ? Math.atan2(p.aim.x - p.x, -(p.aim.z - p.z)) / D : p.look, e = w360(want - p.yaw + 180) - 180; p.yaw = w360(p.yaw + Math.max(-150 * dt, Math.min(150 * dt, e * 5 * dt)));
        }
        const F = p.phone; if (!F || !p.on) continue; const g = F.g, now = t + F.clock; F.drift += 0.15 * gauss() * Math.sqrt(dt);      // degrees of my gyro: the real direction less where its zero points
        g.pose.turn = w360(p.yaw - F.zero - F.drift); g.pose.yaw = w360(p.yaw + F.off); g.pose.heading = g.pose.yaw; g.pose.moving = p.still > 1 ? false : true;
        if (t >= F.next) { F.next = t + (o.look || 0.15) * (0.8 + 0.5 * rng()); g.pose.others = seesOf(p); const c = g.pose.others.filter((q) => ang(q.yaw, g.pose.yaw) < 8 && q.at === now); g.pose.seen = c.length > 0; }
        F.ties.see(now, ...whose(F));
        if (t >= F.sendAt) {
          F.sendAt = t + 1 / 15; const m = { t: 'in', see: undefined, still: undefined }; if (!(o.old || []).includes(p.id)) { m.see = F.ties.look(now) || undefined; m.still = F.ties.still(now) || undefined; } if (o.lie && o.lie[p.id]) m.see = o.lie[p.id](m.see, t, W);
          if (m.see || m.still) { F.said++; F.bytes += JSON.stringify(m).length - 10; } const at = t; if (rng() >= (o.loss || 0)) air.push({ t: t + (o.delay || 0.04) * (0.8 + 0.4 * rng()), f: () => { const R = F.row; R.poseAt = Math.max(R.poseAt, at); if (m.still) R.stoodAt = t; if (m.see && !o.deaf) { const c = cleanLook(m.see, 1000); if (c) { c[4] = Math.round(R.poseAt * 1000) - c[4]; R.see = JSON.parse(JSON.stringify(c)); R.seeAt = t; } } } });
        }
      }
      if (!W.snapAt || t >= W.snapAt) { W.snapAt = t + 1 / 15; const at = Math.round(t * 1000), rows = folk.filter((p) => p.phone && p.on).map((p) => ({ id: p.id, see: t - p.phone.row.seeAt < 0.4 ? p.phone.row.see : undefined, still: t - p.phone.row.stoodAt < 1.2 }));
        for (const p of folk) { const F = p.phone; if (!F || !p.on || rng() < (o.loss || 0)) continue; air.push({ t: t + (o.delay || 0.04) * (0.8 + 0.4 * rng()), f: () => { const now = t + F.clock; F.ties.clock(at, now); for (const r of rows) { const v = F.g.players.get(r.id); if (!v) continue; v.still = r.still; if (r.see) F.ties.hear(v, r.see, now); } } }); } }
      air.sort((a, b) => a.t - b.t); while (air.length && air[0].t <= t) air.shift().f();
    },
    run(secs, f) { const e = t + secs; while (t < e - 1e-9) { W.step(); if (f) f(); } },
    /** Where a has b by the tie alone, and how wrong: { deg, m, off } or null. */
    place(a, b) { const q = a.phone.ties.place(W.view(a, b)); if (!q) return null; const e = a.phone.off * D, x = q.x * Math.cos(e) + q.z * Math.sin(e), z = q.z * Math.cos(e) - q.x * Math.sin(e), rx = b.x - a.x, rz = b.z - a.z; return { at: q.at - a.phone.clock, off: q.off, dist: Math.hypot(x, z), m: Math.hypot(x - rx, z - rz), deg: ang(Math.atan2(x, -z) / D, Math.atan2(rx, -rz) / D) }; },
  };
  return W;
}
