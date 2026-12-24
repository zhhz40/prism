// Prism Tag v2 — lock-on (SPEC 13.10): where the person in my sights is in the camera picture.
// A real person's plate and hit numbers hang over their GPS position, and GPS is metres off. While the camera sees
// the person I am aiming at, they hang over that person in the picture instead. Every detector pass gives a box in
// stage pixels (G.pose.box); the point just over its top is turned into a direction in the arena with the camera as
// it is at that pass. Between passes the direction stays put in the world, so the plate stays on the person while
// the phone turns. Actors (marker, plate) and Fx (numbers) read Lock.id, k, x, y, z and dist; nothing else changes:
// who is hit is still decided by Client.resolveVictim.
import { G } from '../core/state.js';
import { View } from '../core/view.js';
import { REACH } from '../core/const.js';
import { clamp, damp, located } from '../core/util.js';

const HEIGHT = 1.7;                  // metres: a standing person, for telling the distance from the box
const OVER = 0.05;                   // the anchor sits this share of the box height above the box
const TOP = 0.27, LOW = 0.8;         // ...kept between these shares of the stage height: the plate above it stays on the stage
const SIDE = 0.1;                    // ...and this share of the width away from the side edges
const NEAR = 1.5, FAR = REACH;       // metres: limits of the distance (as far as a weapon reaches)
const GRACE = 0.3;                   // seconds a lock outlives the last frame it was live (a target that flickers)
const WHOLE = 1.5;                   // seconds a sighting of the whole person outranks boxes that are cut off (box.cut)
const IN = 18, OUT = 7, TURN = 16;   // easing per second: taking hold, letting go, following a new sighting

/** The stage point (px) a locked plate hangs from: just over the top middle of the person's box, kept on the stage. */
export function headPoint(box, w, h, out) {
  out[0] = clamp(box.x + box.w / 2, w * SIDE, w * (1 - SIDE));
  out[1] = clamp(box.y - box.h * OVER, h * TOP, h * LOW);
  return out;
}

/** Camera-space direction through a stage point (not normalised). p0, p5: elements 0 and 5 of the projection matrix. */
export function rayOf(x, y, w, h, p0, p5, out) {
  out[0] = ((x / w) * 2 - 1) / p0; out[1] = (1 - (y / h) * 2) / p5; out[2] = -1;
  return out;
}

/** Distance (m) to a person whose box is `bh` px tall; pxTan = stage px per unit of view tangent. With a GPS distance
 *  and its slack (both m) the camera only refines it: the answer stays within the slack of the GPS distance. */
export function distOf(bh, pxTan, gps, slack) {
  const cam = (HEIGHT * pxTan) / Math.max(1, bh);
  return clamp(Number.isFinite(gps) ? clamp(cam, gps - slack, gps + slack) : cam, NEAR, FAR);
}

/** How large the plate of a real person is drawn, by distance (m): a little larger at arm's length, full size to 40 m,
 *  and never so small that name, health and metres cannot be read, as far as a weapon reaches. Actors draws the plate,
 *  Fx puts the hit numbers beside it. A team-mate's (`mate`) goes on shrinking to half: all of theirs are up all the time, and two
 *  of them far away must not cover each other. */
export const markScale = (d, mate) => 1.18 * (d < 5 ? Math.min(1.45, 5 / Math.max(1.5, d)) : d > 40 ? Math.max(mate ? 0.5 : 0.72, 1 - (d - 40) / (mate ? 80 : 300)) : 1);

const S = { ctx: null, box: null, has: false, rough: false, wholeAt: -9, liveAt: -9, d: 0, td: 0, dir: [0, 0, -1], to: [0, 0, -1] };
const P2 = [0, 0], RAY = [0, 0, -1];

/** A new sighting: aim S.to (arena direction) and S.td (metres) at the person in the box, with the camera as it is now.
 *  A box that is cut off (the detector looked at a part of the picture too small for them) says less than a sighting
 *  of the whole person: it is only used while there is no fresh one of those. */
function sight(cam, box, p, me, now) {
  const rough = !!box.cut;
  if (rough && S.has && !S.rough && now - S.wholeAt < WHOLE) return;
  S.rough = rough; if (!rough) S.wholeAt = now;
  const P = cam.projectionMatrix.elements, M = cam.matrixWorld.elements, pose = G.pose;
  headPoint(box, View.w, View.h, P2);
  rayOf(P2[0], P2[1], View.w, View.h, P[0], P[5], RAY);
  const x = M[0] * RAY[0] + M[4] * RAY[1] - M[8], y = M[1] * RAY[0] + M[5] * RAY[1] - M[9], z = M[2] * RAY[0] + M[6] * RAY[1] - M[10];
  const l = Math.hypot(x, y, z) || 1, to = S.to;
  to[0] = x / l; to[1] = y / l; to[2] = z / l;
  // GPS tells the distance only when both of us have a fix; the camera refines it within what GPS cannot tell
  const fix = pose && !pose.anchor && pose.fix ? pose.fix : null, px = p.rx !== undefined ? p.rx : p.x, pz = p.rz !== undefined ? p.rz : p.z;
  const known = fix && located(p) && Number.isFinite(px) && Number.isFinite(pz);
  const gps = known ? Math.hypot(px - me.x, pz - me.z) : NaN, slack = known ? (Number(fix.acc) || 20) + (Number(p.acc) || 20) : 0;
  S.td = distOf(box.h, 0.5 * View.h * P[5], gps, slack);
  if (!S.has) { S.has = true; S.d = S.td; S.dir[0] = to[0]; S.dir[1] = to[1]; S.dir[2] = to[2]; }      // the first one: no glide from nowhere
}

export const Lock = {
  /** The person the lock is on (or null), how firmly (0..1), and the arena point over their head, `dist` metres from the camera. */
  id: null, k: 0, x: 0, y: 0, z: 0, dist: 0,

  init(ctx) { S.ctx = ctx; },

  /** Every frame, before Actors and Fx. */
  update(dt, now) {
    const R = S.ctx && S.ctx.R, cam = R && R.camera, me = G.self, pose = G.pose, t = me && me.target, p = t ? G.players.get(t.id) : null;
    const live = !!(p && cam && R.isAR && G.phase === 'play' && me.alive && !(p.bot > 0) && p.alive !== false && pose && pose.seen === true && pose.box);
    if (live) {
      if (Lock.id !== p.id) { Lock.id = p.id; Lock.k = 0; S.has = false; S.box = null; }     // somebody else: start over
      if (pose.box !== S.box) { S.box = pose.box; sight(cam, pose.box, p, me, now); }        // one sighting per detector pass
      S.liveAt = now;
    }
    const hold = live || (Lock.id !== null && now - S.liveAt < GRACE);
    Lock.k = S.has && cam ? damp(Lock.k, hold ? 1 : 0, hold ? IN : OUT, dt) : 0;
    if (!hold && Lock.k < 0.02) { Lock.id = null; Lock.k = 0; S.has = false; S.box = null; return; }
    if (!S.has || !cam) return;
    const e = 1 - Math.exp(-TURN * dt), a = S.dir, b = S.to, M = cam.matrixWorld.elements;
    a[0] += (b[0] - a[0]) * e; a[1] += (b[1] - a[1]) * e; a[2] += (b[2] - a[2]) * e;
    const l = Math.hypot(a[0], a[1], a[2]) || 1;
    a[0] /= l; a[1] /= l; a[2] /= l;
    S.d += (S.td - S.d) * e;
    Lock.x = M[12] + a[0] * S.d; Lock.y = M[13] + a[1] * S.d; Lock.z = M[14] + a[2] * S.d; Lock.dist = S.d;
  },

  /** Is the lock on this player? (Its anchor is then valid.) */
  on(id) { return Lock.id === id && Lock.k > 0.02; },

  /** Where this person's plate hangs -> out = [x, y, z]: over their GPS position (x, y0, z), over the person in the
   *  picture while the lock is on them, in between while it takes hold. known false = no GPS position: only the lock
   *  can place them. Returns how much of the answer is the lock (0..1). */
  anchor(id, x, y0, z, known, out) {
    const k = Lock.id === id ? Lock.k : 0;
    if (!known && k > 0) { out[0] = Lock.x; out[1] = Lock.y; out[2] = Lock.z; return k; }
    out[0] = x + (Lock.x - x) * k; out[1] = y0 + (Lock.y - y0) * k; out[2] = z + (Lock.z - z) * k;
    return k;
  },

  /** Tests and demos. */
  state() { return S; },
};
