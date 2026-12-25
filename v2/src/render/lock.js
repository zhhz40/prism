// Prism Tag v2 — lock-on (SPEC 13.10): where the person in my sights is in the camera picture.
// A real person's plate and hit numbers hang over their GPS position, and GPS is metres off. While the camera sees
// the person I am aiming at, they hang over that person in the picture instead. Every detector pass gives a box in
// stage pixels (G.pose.box) with the whole body in it (box.body), which the finder moves every frame, by day and in the dark. The point just over the head and
// the middle of the body are turned into directions in the arena with the camera as it is now, so the plate, the OUT sign and the light stay on the person
// while they walk and while the phone turns; when nothing is seen for a moment they stay put in the world. Actors (marker, plate) and Fx (numbers) read Lock.id, k, x, y, z and dist; nothing else changes:
// who is hit is still decided by Client.resolveVictim.
// Somebody who is out is nobody's target any more, but they still stand there: the lock stays on them (Lock.out) for as
// long as the camera has them, so that everybody can see that they are out. Client gives no shot at them to anybody. Who it is that
// the camera shows, somebody who is out or somebody who is in, is asked anew at every look (client/stands.js); when nothing tells
// (Lock.maybe) the lock takes hold of nobody: no name is better than the wrong one.
import { G } from '../core/state.js';
import { View } from '../core/view.js';
import { REACH } from '../core/const.js';
import { clamp, damp, located, DEG } from '../core/util.js';
import { Who } from '../client/stands.js';
import { passed } from '../client/sights.js';

const HEIGHT = 1.7;                  // metres: a standing person, for telling the distance from the box
const OVER = 0.05;                   // the anchor sits this share of the box height above the box
const TOP = 0.27, LOW = 0.8;         // ...kept between these shares of the stage height: the plate above it stays on the stage
const SIDE = 0.1;                    // ...and this share of the width away from the side edges
const NEAR = 1.5, FAR = REACH;       // metres: limits of the distance (as far as a weapon reaches)
const GRACE = 0.3;                   // seconds a lock outlives the last frame it was live (a target that flickers)
const BESIDE = 1.2, LOOKS = 2;       // whoever is out and stands beside the dot: seconds a look at them holds, and how many looks at their place that show nobody there end it
const WHOLE = 1.5;                   // seconds a sighting of the whole person outranks boxes that are cut off (box.cut)
const LONG = 8, ANSWER = 1.5;        // Lock.landed: seconds they must have been out; seconds the host's word may take
const BODY_W = 0.44, BODY_THIN = 0.26;          // how wide a standing person is, by their height: facing me, from the side
const IN = 18, OUT = 7, GONE = 24, TURN = 16, FOLLOW = 45;   // easing per second: taking hold, letting go, the cover when nobody stands there any more, following a new sighting, following a body that moves smoothly already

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

/** The person in the picture, standing, for the light round them: stage px -> out = [middle x, middle y, width, height]. `box.body` (vision.js) is the whole of
 *  them, hair to shoes, also where the picture cuts them off. Without it: the detector's box, which is as wide as their arms reach and ends where a wall hides the rest. */
export function figureOf(box, out) {
  const b = box.body, whole = !!b && b.w > 0 && b.h > 0, h = whole ? b.h : box.h * (1 + 1.5 * clamp(Number(box.part) || 0, 0, 1.4));
  out[0] = whole ? b.x + b.w / 2 : box.x + box.w / 2; out[1] = (whole ? b.y : box.y) + h / 2;
  out[2] = clamp(whole ? b.w : box.w, h * BODY_THIN, h * BODY_W); out[3] = h;
  return out;
}

const S = { ctx: null, gone: null, seenBox: null, box: null, has: false, rough: false, smooth: false, wholeAt: -9, liveAt: -9, foundAt: -9, beside: false, d: 0, td: 0, dir: [0, 0, -1], to: [0, 0, -1],
  mid: [0, 0, -1], midTo: [0, 0, -1], w: 0, h: 0, tw: 0, th: 0 };
const P2 = [0, 0], RAY = [0, 0, -1], F4 = [0, 0, 0, 0], AT = [0, 0, -1];

/** A stage point as a direction in the arena (length 1), with the camera as it is now. */
function worldDir(cam, x, y, out) {
  const P = cam.projectionMatrix.elements, M = cam.matrixWorld.elements;
  rayOf(x, y, View.w, View.h, P[0], P[5], RAY);
  const a = M[0] * RAY[0] + M[4] * RAY[1] - M[8], b = M[1] * RAY[0] + M[5] * RAY[1] - M[9], c = M[2] * RAY[0] + M[6] * RAY[1] - M[10], l = Math.hypot(a, b, c) || 1;
  out[0] = a / l; out[1] = b / l; out[2] = c / l;
  return out;
}

const W2 = { yaw: 0, away: 0 };
/** Where the person in the box stands -> W2: the direction of their middle (degrees), and how far away they are by their size. */
function whereIs(cam, box) {
  figureOf(box, F4); worldDir(cam, F4[0], F4[1], AT);
  W2.yaw = Number.isFinite(box.yaw) ? box.yaw : Math.atan2(AT[0], -AT[2]) / DEG;
  W2.away = box.away > 0 ? box.away : distOf(F4[3], 0.5 * View.h * cam.projectionMatrix.elements[5]);
}
/** Aim S.to (arena direction), S.midTo and S.td (metres) at the person in the box, with the camera as it is now: every frame at their body, which the finder moves
 *  between its looks, or once a look at the box when it says nothing about the body. A box that is cut off (the detector looked at a part of the picture too small
 *  for them) then says less than a sighting of the whole person: it is only used while there is no fresh one of those. */
function sight(cam, box, p, me, now) {
  const body = box.body && box.body.h > 0 ? box.body : null, rough = !body && !!box.cut;
  if (rough && S.has && !S.rough && now - S.wholeAt < WHOLE) return;
  S.rough = rough; if (!rough) S.wholeAt = now; S.smooth = !!body;
  const P = cam.projectionMatrix.elements, pose = G.pose, to = S.to, pxTan = 0.5 * View.h * P[5];
  headPoint(body || box, View.w, View.h, P2);
  worldDir(cam, P2[0], P2[1], to);
  figureOf(box, F4); worldDir(cam, F4[0], F4[1], S.midTo); S.tw = F4[2] / pxTan; S.th = F4[3] / pxTan;
  // GPS tells the distance only when both of us have a fix; the camera refines it within what GPS cannot tell
  const fix = pose && !pose.anchor && pose.fix ? pose.fix : null, px = p.rx !== undefined ? p.rx : p.x, pz = p.rz !== undefined ? p.rz : p.z;
  const known = fix && located(p) && Number.isFinite(px) && Number.isFinite(pz);
  const gps = known ? Math.hypot(px - me.x, pz - me.z) : NaN, slack = known ? (Number(fix.acc) || 20) + (Number(p.acc) || 20) : 0;
  S.td = distOf(body && box.away > 0 ? HEIGHT * pxTan / box.away : box.h, pxTan, gps, slack);
  if (!S.has) { S.has = true; S.d = S.td; S.w = S.tw; S.h = S.th; for (let i = 0; i < 3; i++) { S.dir[i] = to[i]; S.mid[i] = S.midTo[i]; } }      // the first one: no glide from nowhere
}

function turn(a, b, e) {
  a[0] += (b[0] - a[0]) * e; a[1] += (b[1] - a[1]) * e; a[2] += (b[2] - a[2]) * e;
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  a[0] /= l; a[1] /= l; a[2] /= l;
}

/** Nobody is under the dot. Does the finder have somebody beside it, in the picture, who is out? One answer a look -> S.gone. They may have walked: whoever
 *  answers later who stands there (stands.js) remembers them where they are now. */
function goneBeside(cam, f, now) {
  if (!f || !f.body || now - f.at > BESIDE || f.miss >= LOOKS) return false;
  if (f.at !== S.foundAt) { S.foundAt = f.at; S.gone = Who.ask(f, f.yaw, f.away, now, true) > 1 && Who.near(Who.out, f.away, f.at) ? Who.out : null; if (S.gone !== null) Who.remember(S.gone, f, f.yaw, f.away, f.at); }
  const p = S.gone !== null ? G.players.get(S.gone) : null, M = cam.matrixWorld.elements;
  return !!p && p.alive === false && M[10] * Math.cos(f.yaw * DEG) - M[8] * Math.sin(f.yaw * DEG) > 0.6;
}

export const Lock = {
  /** The person the lock is on (or null), how firmly (0..1), and the arena point over their head, `dist` metres from the camera. */
  id: null, k: 0, x: 0, y: 0, z: 0, dist: 0,
  /** Their id when the person in the picture is out, else null. */
  out: null,
  /** The id of somebody who is out when the person in the picture may be them, or somebody who is in, and nothing tells which; else null. */
  maybe: null,
  /** The person themself: the arena point in their middle, how large they are on the stage now (px), and how firmly the light on them holds (0..1). Valid while the lock is on. */
  body: { x: 0, y: 0, z: 0, w: 0, h: 0, k: 0 },
  /** It lets go: nobody stands where it is any more, or nobody knows. */
  going: false,

  init(ctx) { S.ctx = ctx; },

  /** Every frame, before Actors and Fx. */
  update(dt, now) {
    const R = S.ctx && S.ctx.R, cam = R && R.camera, me = G.self, pose = G.pose, t = me && me.target, box = pose && pose.seen === true ? pose.box : null;
    const see = !!(cam && R.isAR && G.phase === 'play' && me && box), was = Lock.id !== null ? G.players.get(Lock.id) : null;
    let p = null, look = box; Lock.maybe = null; S.beside = false;
    if (see) {
      if (box !== S.seenBox) { S.seenBox = box; whereIs(cam, box); }
      Who.ask(box, W2.yaw, W2.away, now); Lock.maybe = Who.maybe;            // the answer Client has given the shot by
      if (Who.out !== null) p = G.players.get(Who.out);
      else if (me.alive && t && Lock.maybe === null) { const q = passed(box, View.w) ? was : G.players.get(t.id); if (q && !(q.bot > 0) && q.alive !== false) p = q; }
    } else {
      S.seenBox = null; if (G.phase !== 'play') Who.clear();
      else if (cam && R.isAR && me && pose && pose.seen === false && goneBeside(cam, pose.found, now)) { S.beside = true; look = pose.found; p = G.players.get(S.gone); }
    }
    const live = !!p;
    if (live) {
      if (Lock.id !== p.id) { Lock.id = p.id; Lock.k = 0; S.has = false; S.box = null; }     // somebody else: start over
      if (look !== S.box || look.body) sight(cam, look, p, me, now);
      if (look !== S.box) { S.box = look; if (!S.beside) Who.remember(p.id, look, W2.yaw, W2.away, now); }      // one sighting per detector pass
      S.liveAt = now;
    }
    // the rules mean somebody else: no plate stays for a flicker; and when a look says that nobody is there, nothing stays that says who is out
    const hold = live || (Lock.id !== null && now - S.liveAt < GRACE && !(see && t && t.id !== Lock.id) && !(was && was.alive === false && pose && pose.seen === false));
    Lock.k = S.has && cam ? damp(Lock.k, hold ? 1 : 0, hold ? IN : OUT, dt) : 0;
    Lock.out = p ? (p.alive === false ? p.id : null) : !see && hold && was && was.alive === false ? Lock.id : null;      // the camera shows somebody and it is not them: at once
    Lock.going = !hold && Lock.id !== null; Lock.body.k = Lock.going ? damp(Lock.body.k, 0, GONE, dt) : Lock.k;
    if (!hold && Lock.k < 0.02) { Lock.id = null; Lock.k = 0; Lock.going = false; S.has = false; S.box = null; return; }
    if (!S.has || !cam) return;
    const e = 1 - Math.exp(-(S.smooth ? FOLLOW : TURN) * dt), M = cam.matrixWorld.elements, B = Lock.body, pxTan = 0.5 * View.h * cam.projectionMatrix.elements[5];
    turn(S.dir, S.to, e); turn(S.mid, S.midTo, e);
    S.d += (S.td - S.d) * e; S.w += (S.tw - S.w) * e; S.h += (S.th - S.h) * e;
    Lock.x = M[12] + S.dir[0] * S.d; Lock.y = M[13] + S.dir[1] * S.d; Lock.z = M[14] + S.dir[2] * S.d; Lock.dist = S.d;
    B.x = M[12] + S.mid[0] * S.d; B.y = M[13] + S.mid[1] * S.d; B.z = M[14] + S.mid[2] * S.d; B.w = S.w * pxTan; B.h = S.h * pxTan;
  },

  /** A shot at the one who is out was given to nobody (stands.js). */
  refused(now) { if (Lock.out !== null && !S.beside) { Who.refused(Lock.out, G.pose && G.pose.box, now); if (Who.out === null) Lock.out = null; } },

  /** Actors tells: my shot has landed on this one, who is in. Nobody knew whether the person in the picture was them; the rules have said it now. tag: it was the one
   *  that puts them out. Then whoever I shot at is them, for everybody and at once, or they would go on under the name of the one I tagged before them. */
  landed(id, now, tag = false) {
    const q = tag ? G.players.get(id) : null;
    if (q && now - q._shotAt < ANSWER) { Who.remember(id, { id: q._shotId }, q._shotYaw, q._shotAway, q._shotAt, q._shotGuess); Who.again(); return; }      // not where the phone looks by now: where that shot went
    const p = Lock.maybe !== null ? G.players.get(Lock.maybe) : null, cam = S.ctx && S.ctx.R && S.ctx.R.camera, box = G.pose && G.pose.box;
    if (!tag && p && cam && box && now - p.diedAt >= LONG) { whereIs(cam, box); Who.remember(id, box, W2.yaw, W2.away, now); Who.again(); }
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
