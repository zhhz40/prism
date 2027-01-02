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
import { metres, passed, nearState, tooClose } from '../client/sights.js';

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

/** The stage point (px) a locked plate hangs from: just over the top middle of the person's box, kept on the stage. cx: where their chest is, which the box alone does not know: an arm that reaches out makes it wider on one side. */
export function headPoint(box, w, h, out) {
  out[0] = clamp(Number.isFinite(box.cx) ? box.cx : box.x + box.w / 2, w * SIDE, w * (1 - SIDE));
  out[1] = clamp(box.y - box.h * OVER, h * TOP, h * LOW);
  return out;
}

/** Camera-space direction through a stage point (not normalised). p0, p5: elements 0 and 5 of the projection matrix. */
export function rayOf(x, y, w, h, p0, p5, out) {
  out[0] = ((x / w) * 2 - 1) / p0; out[1] = (1 - (y / h) * 2) / p5; out[2] = -1;
  return out;
}

/** Distance (m) to a person whose box is `bh` px tall; pxTan = stage px per unit of view tangent. A GPS distance and its
 *  slack (both m) refine it, as far as the size can be wrong (metres in sights.js; part: a piece of them looks further away). */
export const distOf = (bh, pxTan, gps, slack, part = 0, tall = 0) => clamp(metres((HEIGHT * pxTan) / Math.max(1, bh), gps, slack, part, tall), NEAR, FAR);

/** How large the plate of a real person is drawn, by distance (m): a little larger at arm's length, full size to 40 m,
 *  and never so small that name, health and metres cannot be read, as far as a weapon reaches. Actors draws the plate,
 *  Fx puts the hit numbers beside it. A team-mate's (`mate`) goes on shrinking to half: all of theirs are up all the time, and two
 *  of them far away must not cover each other. */
export const markScale = (d, mate) => 1.18 * (d < 5 ? Math.min(1.45, 5 / Math.max(1.5, d)) : d > 40 ? Math.max(mate ? 0.5 : 0.72, 1 - (d - 40) / (mate ? 80 : 300)) : 1);

/** The person in the picture, standing, for the light round them: stage px -> out = [middle x, middle y, width, height]. `box.body` (vision.js) is the whole of
 *  them, hair to shoes, also where the picture cuts them off. Without it: the detector's box, which is as wide as their arms reach and ends where a wall hides the rest. */
export function figureOf(box, out) {
  const b = box.body, whole = !!b && b.w > 0 && b.h > 0, h = whole ? b.h : box.h * (1 + 1.5 * clamp(Number(box.part) || 0, 0, 1.4));
  out[0] = whole ? (Number.isFinite(b.cx) ? b.cx : b.x + b.w / 2) : box.x + box.w / 2; out[1] = (whole ? b.y : box.y) + h / 2;
  out[2] = clamp(whole ? b.w : box.w, h * BODY_THIN, h * BODY_W); out[3] = h;
  return out;
}

/** Where somebody is, as directions from me: seen (to, midTo, td, tw, th) and drawn (dir, mid, d, w, h), which glides there. */
const place = () => ({ has: false, rough: false, smooth: false, wholeAt: -9, d: 0, td: 0, dir: [0, 0, -1], to: [0, 0, -1], mid: [0, 0, -1], midTo: [0, 0, -1], w: 0, h: 0, tw: 0, th: 0 });
const S = { ctx: null, gone: null, seenBox: null, box: null, liveAt: -9, foundAt: -9, beside: false, no: 0, lost: 0, was: null, wasK: 0, wasB: 0, close: nearState(), ...place() };      // no: the number of whom the lock speaks about; lost: since when no look has confirmed that they still stand there (0: one has); was, wasK, wasB: whom it has just left, who is out, how firm it was and its light
const P2 = [0, 0], RAY = [0, 0, -1], F4 = [0, 0, 0, 0], AT = [0, 0, -1];

/** A stage point as a direction in the arena (length 1), with the camera as it is now. */
export function worldDir(cam, x, y, out) {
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
/** Aim S.to (S: a place(); an arena direction), S.midTo and S.td (metres) at the person in the box, with the camera as it is now: every frame at their body, which the finder moves
 *  between its looks, or once a look at the box when it says nothing about the body. A box that is cut off (the detector looked at a part of the picture too small
 *  for them) then says less than a sighting of the whole person: it is only used while there is no fresh one of those. */
function sight(S, cam, box, p, me, now) {
  const body = box.body && box.body.h > 0 ? box.body : null, rough = !body && !!box.cut;
  if (rough && S.has && !S.rough && now - S.wholeAt < WHOLE) return;
  S.rough = rough; if (!rough) S.wholeAt = now; S.smooth = !!body;
  const P = cam.projectionMatrix.elements, pose = G.pose, to = S.to, pxTan = 0.5 * View.h * P[5];
  headPoint(body || box, View.w, View.h, P2);
  worldDir(cam, P2[0], P2[1], to);
  figureOf(box, F4); worldDir(cam, F4[0], F4[1], S.midTo); S.tw = F4[2] / pxTan; S.th = F4[3] / pxTan;
  // GPS has a say in the distance only when both of us have a fix
  const fix = pose && !pose.anchor && pose.fix ? pose.fix : null, px = p.rx !== undefined ? p.rx : p.x, pz = p.rz !== undefined ? p.rz : p.z;
  const known = fix && located(p) && Number.isFinite(px) && Number.isFinite(pz);
  const gps = known ? Math.hypot(px - me.x, pz - me.z) : NaN, slack = known ? (Number(fix.acc) || 20) + (Number(p.acc) || 20) : 0;
  S.td = distOf(body && box.away > 0 ? HEIGHT * pxTan / box.away : box.h, pxTan, gps, slack, box.cut ? 1 : Number(box.part) || 0, Number(box.m) || 0);
  if (!S.has) { S.has = true; S.d = S.td; S.w = S.tw; S.h = S.th; for (let i = 0; i < 3; i++) { S.dir[i] = to[i]; S.mid[i] = S.midTo[i]; } }      // the first one: no glide from nowhere
}

function turn(a, b, e) {
  a[0] += (b[0] - a[0]) * e; a[1] += (b[1] - a[1]) * e; a[2] += (b[2] - a[2]) * e;
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  a[0] /= l; a[1] /= l; a[2] /= l;
}

/** Is any of this body in the picture? */
const inView = (b) => b.x < View.w && b.x + b.w > 0 && b.y < View.h && b.y + b.h > 0;
/** Nobody is under the dot. Does the finder have somebody beside it, in the picture, who is out? One answer a look -> S.gone. They may have walked: whoever
 *  answers later who stands there (stands.js) remembers them where they are now. */
function goneBeside(cam, f, now) {
  if (!f || !f.body || !inView(f.body) || now - f.at > BESIDE || f.miss >= LOOKS) return false;
  if (f.at !== S.foundAt) { S.foundAt = f.at; S.gone = Who.ask(f, f.yaw, f.away, now, true) > 1 && Who.near(Who.out, f.away, f.at) ? Who.out : null; if (S.gone !== null) Who.remember(S.gone, f, f.yaw, f.away, f.at); }
  const p = S.gone !== null ? G.players.get(S.gone) : null, M = cam.matrixWorld.elements;
  return !!p && p.alive === false && M[10] * Math.cos(f.yaw * DEG) - M[8] * Math.sin(f.yaw * DEG) > 0.6;
}

/** One frame on: the place S glides, and L (the lock, or a mark) is there. */
function settle(S, L, cam, dt) {
  const e = 1 - Math.exp(-(S.smooth ? FOLLOW : TURN) * dt), M = cam.matrixWorld.elements, B = L.body, pxTan = 0.5 * View.h * cam.projectionMatrix.elements[5];
  turn(S.dir, S.to, e); turn(S.mid, S.midTo, e);
  S.d += (S.td - S.d) * e; S.w += (S.tw - S.w) * e; S.h += (S.th - S.h) * e;
  L.x = M[12] + S.dir[0] * S.d; L.y = M[13] + S.dir[1] * S.d; L.z = M[14] + S.dir[2] * S.d; L.dist = S.d;
  B.x = M[12] + S.mid[0] * S.d; B.y = M[13] + S.mid[1] * S.d; B.z = M[14] + S.mid[2] * S.d; B.w = S.w * pxTan; B.h = S.h * pxTan;
}

/* Whoever is out keeps their mark when I aim at the next one (SPEC 13.20): the looks follow them beside the dot too (G.pose.others, crowd.js), and stands.js says who it is, for sure or not at
 * all. A mark has the fields of the lock that the light, the sign and the radar read (Lock.of). */
const MOST = 3, STAYS = 1.4;             // so many at once, the lock is one of them; seconds a mark stays once they are back in, which is said there (hud.js)
const HOLD = 0.15, SIGN = 0.3;           // seconds: when no look has confirmed the place for a while (`late`, crowd.js) the light goes this much later, for the next look is often only a little late and stripes that blink look broken; then the sign: stripes on an empty path are the worse mistake
const MARKS = Array.from({ length: MOST }, () => ({ id: null, k: 0, x: 0, y: 0, z: 0, dist: 0, body: { x: 0, y: 0, z: 0, w: 0, h: 0, k: 0 }, going: false, lost: 0, at: place(), track: null, back: 0 })), NONE = [];
/** The lock takes this one: their mark goes over into it. */
function drop(id) { Lock.k = Lock.body.k = 0; for (const m of MARKS) if (m.id === id) { if (!m.going) { Lock.k = m.k; Lock.body.k = m.body.k; } m.id = null; m.k = 0; m.track = null; } }
/** How firm the light on them is: it comes with the mark, and goes at once. */
const light = (L, off, dt) => { L.body.k = off ? damp(L.body.k, 0, GONE, dt) : Math.min(L.k, damp(L.body.k, 1, IN, dt)); };
/** Every frame, after the lock. */
function beside(dt, now) {
  const R = S.ctx && S.ctx.R, cam = R && R.camera, me = G.self, list = (cam && R.isAR && G.phase === 'play' && me && G.pose && G.pose.others) || NONE, sum = list.length ? Who.roll() : 0;
  const most = Lock.out !== null ? MOST - 1 : MOST; for (const m of MARKS) m.going = true;
  for (const o of list) {
    if (o.id === S.no) { if (Lock.out !== null) o.keep = now; o.asked = -9; continue; }                 // the lock says who that one is
    let p = o.who !== null ? G.players.get(o.who) : null;
    if (o.asked !== o.at || o.sum !== sum) { o.asked = o.at; o.sum = sum; if (!(p && p.alive !== false && Lock.of(p.id))) { o.who = Who.beside(o); p = o.who !== null ? G.players.get(o.who) : null; } }
    if (!p || (Lock.id === p.id && S.liveAt === now)) continue;
    let m = null; for (let i = most - 1; i >= 0; i--) { const q = MARKS[i]; if (q.id === p.id) { m = q; break; } if (q.id === null) m = q; }
    if (!m || (m.id !== null && m.track !== o && m.track.on && m.track.who === p.id)) continue;         // no room; or two may be them: whoever was it first
    if (m.id === null) {
      if (p.alive !== false) continue; o.keep = now; if (o.late || !inView(o.body)) continue;
      m.id = p.id; m.at.has = false; m.lost = 0; m.k = p.id === S.was ? S.wasK : 0; m.body.k = p.id === S.was ? S.wasB : 0;
      if (Lock.id === p.id) { m.k = Lock.k; m.body.k = S.lost ? Lock.body.k : Lock.k; Lock.id = Lock.out = null; Lock.k = 0; Lock.going = false; S.has = false; S.box = null; }      // the lock has just left them
    }
    if (p.alive === false) m.back = 0; else { if (!m.back) m.back = now + STAYS; if (now >= m.back && !p.guard) { o.who = null; continue; } }
    o.keep = now; m.lost = o.late ? m.lost || now : 0; if ((m.lost && now - m.lost > SIGN) || !inView(o.body)) continue;      // nobody knows whether they still stand there; or I have turned away from them
    m.track = o; m.going = false; sight(m.at, cam, o, p, me, now);
  }
  for (const m of MARKS) if (m.id !== null) {
    m.k = damp(m.k, m.going ? 0 : 1, m.going ? OUT : IN, dt); light(m, m.going || (m.lost && now - m.lost > HOLD), dt);
    if (m.going && m.k < 0.02) { m.id = null; m.k = 0; m.track = null; } else if (cam && m.at.has) settle(m.at, m, cam, dt);
  }
}

export const Lock = {
  /** The person the lock is on (or null), how firmly (0..1), and the arena point over their head, `dist` metres from the camera. */
  id: null, k: 0, x: 0, y: 0, z: 0, dist: 0,
  /** Their id when the person in the picture is out, else null. */
  out: null,
  /** The id of somebody who is out when the person in the picture may be them, or somebody who is in, and nothing tells which; else null. */
  maybe: null,
  /** Two of us fit the person in the picture about as well (client.js): the plate over them says no name. */
  vague: false,
  /** Whoever is in the sights stands at arm's length (tooClose in sights.js): the line under the dot says so and no plate hangs over the face meanwhile. True in the countdown too. */
  near: false,
  /** The person themself: the arena point in their middle, how large they are on the stage now (px), and how firmly the light on them holds (0..1). Valid while the lock is on. */
  body: { x: 0, y: 0, z: 0, w: 0, h: 0, k: 0 },
  /** It lets go: nobody stands where it is any more, or nobody knows. */
  going: false,

  init(ctx) { S.ctx = ctx; },

  /** The lock on this player, or the mark beside the dot, with the same fields: id, k, x, y, z, dist, going, body; null: neither. */
  of(id) { if (Lock.id === id) return Lock; for (const m of MARKS) if (m.id === id) return m; return null; },
  marks: MARKS,

  /** Every frame, before Actors and Fx. */
  update(dt, now) { S.was = null; Lock.one(dt, now); beside(dt, now); },
  /** The lock itself. */
  one(dt, now) {
    const R = S.ctx && S.ctx.R, cam = R && R.camera, me = G.self, pose = G.pose, t = me && me.target, box = pose && pose.seen === true ? pose.box : null;
    const see = !!(cam && R.isAR && G.phase === 'play' && me && box), was = Lock.id !== null ? G.players.get(Lock.id) : null;
    let p = null, look = box; Lock.maybe = null; S.beside = false; Lock.near = tooClose(S.close, cam && R.isAR && box ? box.span : 0, pose && pose.found ? pose.found.at : -9, now);
    if (see) {
      if (box !== S.seenBox) { S.seenBox = box; whereIs(cam, box); }
      Who.ask(box, W2.yaw, W2.away, now); Lock.maybe = Who.maybe;            // the answer Client has given the shot by
      if (Who.out !== null) p = G.players.get(Who.out);
      else if (me.alive && t && Lock.maybe === null) { const q = passed(box, View.w) ? was : G.players.get(t.id); if (q && !(q.bot > 0) && q.alive !== false) p = q; }
    } else {
      S.seenBox = null; if (G.phase !== 'play') Who.clear();
      else if (cam && R.isAR && me && pose && pose.seen === false && goneBeside(cam, pose.found, now)) { S.beside = true; look = pose.found; p = G.players.get(S.gone); }
    }
    const live = !!p; S.no = look && look.id > 0 ? look.id : 0;
    let late = false, at = look; if (live && p.alive === false && S.no && pose.others) for (const o of pose.others) if (o.id === S.no) { late = o.late; if (pose.found && o.at > pose.found.at + 0.05) at = o; }      // a look at the whole picture has shown them since
    Lock.vague = live ? p.alive !== false && !!t && t.id === p.id && t.vague === true : Lock.vague && Lock.id !== null;
    if (live) {
      if (Lock.id !== p.id) { S.was = Lock.out; S.wasK = Lock.k; S.wasB = Lock.body.k; Lock.id = p.id; drop(p.id); S.has = false; S.box = null; }     // somebody else: start over, or go on from the mark they have
      if (look !== S.box || look.body) sight(S, cam, at, p, me, now);
      if (look !== S.box) { S.box = look; if (!S.beside) Who.remember(p.id, look, W2.yaw, W2.away, now); }      // one sighting per detector pass
      S.liveAt = now;
    }
    // the rules mean somebody else: no plate stays for a flicker; and when a look says that nobody is there, nothing stays that says who is out
    S.lost = late ? S.lost || now : 0;                                                                       // whoever is out may have walked on: no mark where nobody has seen them for a while
    const hold = live ? !(late && now - S.lost > SIGN) : (Lock.id !== null && now - S.liveAt < GRACE && !(see && t && t.id !== Lock.id) && !(was && was.alive === false && pose && pose.seen === false));
    Lock.k = S.has && cam ? damp(Lock.k, hold ? 1 : 0, hold ? IN : OUT, dt) : 0;
    Lock.out = p ? (p.alive === false ? p.id : null) : !see && hold && was && was.alive === false ? Lock.id : null;      // the camera shows somebody and it is not them: at once
    Lock.going = !hold && Lock.id !== null; light(Lock, Lock.going || (late && now - S.lost > HOLD), dt);
    if (!hold && Lock.k < 0.02) { Lock.id = null; Lock.k = 0; Lock.going = false; S.has = false; S.box = null; return; }
    if (S.has && cam) settle(S, Lock, cam, dt);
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
  on(id) { const m = Lock.of(id); return m !== null && m.k > 0.02; },

  /** Where this person's plate hangs -> out = [x, y, z]: over their GPS position (x, y0, z), over the person in the
   *  picture while the lock is on them, in between while it takes hold. known false = no GPS position: only the lock
   *  can place them. Returns how much of the answer is the lock (0..1). */
  anchor(id, x, y0, z, known, out) {
    const m = Lock.of(id) || Lock, k = m.id === id ? m.k : 0;
    if (!known && k > 0) { out[0] = m.x; out[1] = m.y; out[2] = m.z; return k; }
    out[0] = x + (m.x - x) * k; out[1] = y0 + (m.y - y0) * k; out[2] = z + (m.z - z) * k;
    return k;
  },

  /** Tests and demos. */
  state() { return S; },
};
