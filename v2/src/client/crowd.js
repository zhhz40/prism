// Prism Tag - everybody a look shows (SPEC 11.2.1, 13.20). vision.js follows one person, whoever is in my sights; this follows the others too, from look to look, so that
// a friend who is out goes on carrying their mark when I aim at the next one. A track is a place in the world and a number, never a name: who it is, stands.js says. It keeps
// its number only as long as nothing else can be meant: when two people come so close that a look could have taken one for the other, both get new numbers, and what stood
// on them by number is gone. Directions and sizes, no picture. Nothing in here allocates.
import { View } from '../core/view.js';
import { DEG, angDiff, clamp } from '../core/util.js';
import { rayOut, rayIn, partOf } from './sights.js';

const EDGE = 0.02;            // a box this close to the edge of the cut (share of its side) is cut off there
const WIDE = 0.57, OVER = 0.25, UP = 1.47;      // metres: how wide somebody is (0.45 standing sideways to 0.9 in stride), how far their hair is above the phone that looks, and how far that is above the ground
const STEP = 0.45, WALK = 2.2, FAR = 1.8;      // metres, metres a second, metres: how far from where they were somebody may be found again
const DOUBT = 0.4;            // metres: the next best answer has to be this much worse
const SIZE = 1.45;            // ... and they are no more than this much larger or smaller
const LOST = 2, FORGET = 2.5; // looks with their place in the picture that do not show them; seconds without one that does
const APART = 1.5;            // metres: two who are seen so far from each other are two
const HOME = 0.45, AWAY = 2;  // metres, seconds: a track that has left the place where they stood no longer than this, and now somebody new is seen there: it has gone off with whoever walked past in front of them
const NEW = 0.32;             // how sure a look must be of somebody it has not known, unless shoulders and hips say who that is
const SMALL = 0.14;           // whoever is a smaller share of the cut than this may be missed by it
const ON = 1.2, SLOW = 0.5, RUN = 5;        // seconds somebody goes on walking without a look; metres a second under which nobody walks, and over which nobody does
export const BRIEF = 0.5;            // ... and somebody with a mark on them: they may just as well stop, and stripes that run on past them are worse than stripes that lag a step behind
const GLIDE = 14;             // how fast the body on the glass comes to where a look shows it, a second
const TURNS = 1.5;            // degrees in an eighth of a second: from here on the phone turns, and a place is only as good as its picture and its direction fit together
const LATE = 0.5, STOOD = 1.8, WALKED = 1, WIDE_BEAT = 0.5;   // seconds without a look that shows them, after which nobody knows; a slow phone needs longer, but not longer than this for somebody who stood there, or who walked
const NEAR = 0.2;             // metres beside somebody that count as them (there)
const LOOK_AT = 0.2;          // seconds: somebody who is marked (keep) and has not been seen for so long is worth a look at the whole picture

const TORSO = 0.3, NECK = 0.18, MET = 1.7;      // shoulders to hips, and hair to shoulders, as shares of how tall somebody is; metres: so tall is a friend until we know better
const SHOWN = 3, ALIKE = 1.25;      // seconds and times larger or smaller: as long, and as little changed, a box without points shows as much of them as the one before it
export const CHEST_UP = 0.65; const CHEST = 0.285;      // from the hair to the middle of the chest, a share of their height; the chest lies this much nearer to the shoulders than to the hips
const LEAST = 0.8;                  // nobody is smaller than this share of the box that shows them: that is both arms up. Somebody who bends towards me has a short back in the picture, and is not far away for that

let ids = 0, births = 0;
/** A number nobody has had. */
export const newId = () => ++ids;
/** The whole body behind a box whose half sides are hw, hh and whose middle is v above the crosshair (tangents) -> k: away (metres), up, down, side (from the middle of the box). The box ends where the
 *  picture ends (l, r, t, f: left, right, top, foot), the person does not. When all of them is to be seen their height says how far away they are, and how wide they are and how far above the phone their
 *  hair is (k.wide, k.over, metres) is remembered. When the picture cuts them off, those two say it, or what people measure as a rule: somebody in stride is twice as wide as somebody who stands, so width
 *  alone would have them half as far away. With the head cut off it is how far the shoes are below the horizon, which is as high as the phone that looks.
 *  Hair on the other side of the horizon than it should be says nothing: a child, or a phone that has the horizon wrong; and nobody is nearer than their width allows (0.8 of `one`: 0.71 m wide). same: k was about them before.
 *  Where shoulders and hips are known (o: pose.js bodyOf, b: the box it belongs to) they say how tall the whole person is in the picture, whatever a wall or the edge of the picture hides (tallIn); k.told says that it was so. */
export function bodyOf(k, hw, hh, v, l, r, t, f, part, job, same, o = null, b = null) {
  const sky = -Math.tan(job.pitch * DEG) - v, side = l || r;                       // sky: the horizon, seen from the middle of the box
  if (!same) { k.wide = WIDE; k.over = OVER; k.known = false; k.share = TORSO; k.shown = 0; }
  const whole = !(side || t || f) && part < 0.3 && (!o || o.whole), one = tallIn(k, hh, job, o, b); k.told = one > 0;
  if (k.told) {
    k.away = MET / one; if (whole && o) { k.known = true; k.wide += (clamp(2 * hw * k.away, 0.4, 0.95) - k.wide) * 0.3; k.over += (clamp((hh - sky) * k.away, -0.5, 0.5) - k.over) * 0.3; }
    const hair = o && t ? (b.y + b.h / 2 - o.sy) * 2 * hh / b.h + NECK * one : hh;
    k.up = t ? Math.max(hh, o ? hair : one - hh) : hh; k.down = f ? Math.max(hh, one - k.up) : hh; k.side = side ? Math.max(hw, k.wide / 2 / k.away) : hw; return;
  }
  if (whole) {
    k.away = 0.86 / hh; const e = k.known ? 0.3 : 1; k.known = true;
    k.wide += (clamp(2 * hw * k.away, 0.4, 0.95) - k.wide) * e; k.over += (clamp((hh - sky) * k.away, -0.5, 0.5) - k.over) * e;
  } else if (part >= 0.3 || t || f) {
    // each answer counts as much as it can be trusted: the width; hair and shoes, by a phone that knows the horizon to a degree; and where they were at the look before
    const one = k.wide / 2 / hw, w = 1 / ((side ? 0.6 : k.known ? 0.2 : 0.3) * one) ** 2, top = t || (hh - sky) * k.over < 0 ? 0 : hh - sky, foot = f || part >= 0.3 ? 0 : hh + sky, s = 1 / ((k.known ? 0.07 : 0.12) ** 2 + (0.02 * one) ** 2);
    const was = same && k.away > 0 ? 1 / (0.1 * k.away + 1.6 * Math.max(0, job.t - k.at)) ** 2 : 0;
    k.away = clamp((w * one + s * (top * k.over + foot * UP) + was * k.away) / (w + s * (top ** 2 + foot ** 2) + was), side ? 0.4 : Math.max(0.4, 0.8 * one), 0.86 / hh);
  } else k.away = 0.86 / hh;
  const tall = (UP + k.over) / k.away;
  k.up = t ? Math.max(hh, f ? sky + k.over / k.away : tall - hh) : hh; k.down = f ? Math.max(hh, t ? UP / k.away - sky : tall - hh) : hh; k.side = side ? Math.max(hw, k.wide / 2 / k.away) : hw;
}

/** How tall is the person of k in this look, hair to shoes, whatever it shows of them (tangent; 0: nobody knows)? By the points of the body; or, in a look that asked others or nobody, as much taller than the box as they were a moment ago.
 *  Whoever has been seen whole is measured by their own build from then on (k.share: shoulders to hips, a share of their height). */
function tallIn(k, hh, job, o, b) {
  if (o) {
    if (o.whole) k.share += (clamp(o.share, 0.22, 0.4) - k.share) * 0.25;
    const g = 2 * hh / b.h, tall = Math.max((o.whole ? o.tall : o.torso / k.share) * g, LEAST * 2 * hh); k.shown = tall / hh; k.size = hh; k.toldAt = job.t; return tall;
  }
  return k.shown > 0 && job.t - k.toldAt < SHOWN && hh < ALIKE * k.size && hh * ALIKE > k.size ? k.shown * hh : 0;
}

/** Where is the middle of their chest in this look -> out, a direction of the world? After bodyOf(), while k still has the box of the look before. u, v, hw, hh: the box in this look; mid: the middle of them by the box alone. By shoulders and hips, two thirds
 *  up between them. A look without points goes on from the chest of the look before, and as far as both sides of the box have gone the same way: an arm that reaches out moves one of them, a step moves both. */
export function chestAt(k, job, u, v, hw, hh, mid, o, b, on, out) {
  let x = mid, y = v + k.up - CHEST * MET / k.away;
  if (o) { const g = 2 * hh / b.h; x = (CHEST_UP * o.sx + (1 - CHEST_UP) * o.hx - 0.5) * g; y = (0.5 - CHEST_UP * o.sy - (1 - CHEST_UP) * o.hy) * g; }
  else if (k.told) {
    rayIn(job, going(k, k.d, job.t, NOW, on), Q); const a = Q[0], c = Q[1], ahead = Q[2] > 0; rayIn(job, going(k, k.c, job.t, NOW, on), Q);
    if (ahead && Q[2] > 0) { x = Q[0] + both(u - hw - a + k.hw, u + hw - a - k.hw); y = Q[1] + both(v - hh - c + k.hh, v + hh - c - k.hh); }
  }
  rayOut(job, x, y, out);
}
/** In a look (job) that has not asked how they stand: how far above the middle of their box does track k's hair begin (tangent)? As far above their chest as they are large, and both have been told a moment ago. Not above their box, unless it is the picture that ends there: then the box alone cannot say it, for a wall may hide their shoes. */
export function hairOf(k, job) { rayIn(job, k.c, Q); const up = Q[1] + CHEST * MET / k.away - k.lv; return k.up > k.hh ? up : Math.min(k.hh, up); }
const both = (a, b) => (a * b > 0 ? (Math.abs(a) < Math.abs(b) ? a : b) : 0);
/** A direction that goes with them (d: k.d or k.c) at `now`, when they go on walking for `on` seconds at the most. */
export function going(k, d, now, out, on) {
  const a = k.v ? k.v * Math.min(on, Math.max(-0.4, now - k.at)) : 0, c = Math.cos(a), i = Math.sin(a);
  out[0] = d[0] * c - d[2] * i; out[1] = d[1]; out[2] = d[2] * c + d[0] * i; return out;
}

/** What the game sees of a track, as G.pose.box and G.pose.found: id, yaw and pitch (degrees, the middle of the body), away, m, part, at, body {x, y, w, h, cx, cy: the middle of their chest} (stage px, every frame), miss; late: no look has confirmed the place for so long that a mark there may stand on nobody. keep: whoever draws
 *  a mark on them says so every frame (`now`). who, asked: for the one who asks who it is. dye: how likely each of us is by what they wear (outfit.js), or null; lu, lv: where the last look had the middle of their box, b: that box (with the points, p, if it was asked for them); bare: when it was asked last it showed no clothes. born: the same as long as the track goes on, whatever becomes of its number; since: the looks have been following this one person without a doubt from then on. */
const track = () => ({ on: false, id: 0, born: 0, since: -9, yaw: 0, pitch: 0, hw: 0, hh: 0, m: 0, away: 0, part: 0, at: -9, was: -9, miss: 0, late: false, body: { x: 0, y: 0, w: 0, h: 0, cx: 0, cy: 0 }, keep: -9, who: null, asked: -9,
  d: [0, 0, -1], o: [0, 0, 0], c: [0, 0, -1], q: [0, 0, 0], w: 0, h: 0, up: 0, down: 0, side: 0, U: 0, D: 0, S: 0, v: 0, wide: 0, over: 0, known: false, share: TORSO, shown: 0, size: 0, toldAt: -9, told: false, home: [0, 0, -1], stood: -9, swap: false, turn: 0, cut: false, out: false, u: 0, seen: false, fresh: false, dye: null, odd: false, lu: 0, lv: 0, b: null, bare: false });
const box = () => ({ u: 0, v: 0, w: 0, h: 0, hw: 0, hh: 0, score: 0, sure: false, b: null, o: null, part: 0, l: false, r: false, t: false, f: false, to: -1 });
const T = Array.from({ length: 6 }, track), B = Array.from({ length: 8 }, box), COST = new Float64Array(T.length * B.length), BEAT = [0, WIDE_BEAT]; let n = 0, clock = 0;       // BEAT: how old a place gets before the next look confirms it: in the square of the looks at the crosshair, and beside it, where only a look at the whole picture does
const Q = [0, 0, 0], NOW = [0, 0, -1], MID = [0, 0, -1], RAY = [0, 0, -1];

/** Where the person of track t is at `now`: they go on walking between two looks. */
const place = (t, now, out, on = ON) => going(t, t.d, now, out, on);

export const Crowd = {
  /** Everybody who is followed, whoever is in my sights too (their number is G.pose.box.id). The same objects for as long as they are followed. */
  list: [],
  clear() { n = 0; BEAT[0] = 0; BEAT[1] = WIDE_BEAT; for (const t of T) t.on = false; Crowd.list.length = 0; },
  begin() { n = 0; },
  /** This look shows somebody: a box `b` {x, y, w, h: shares of the cut's side, score}, its middle and half sides as tangents. bar: the share of the cut above the picture, and below it (a look at
   *  the whole width). sure: shoulders and hips say that it is somebody, however faint the find is. -> its place in the list of this look. */
  add(b, u, v, hw, hh, bar = 0, sure = false) {
    let i = 0; for (; i < n; i++) if (Math.abs(B[i].u - u) < 0.6 * Math.min(B[i].hw, hw) && Math.abs(B[i].v - v) < Math.max(B[i].hh, hh)) break;      // twice the same person, or one behind the other: the surer one
    if (i >= B.length) return -1; if (i < n) { if (sure) B[i].sure = true; if (b.score <= B[i].score) return i; } else { B[n].sure = sure; n++; }
    const o = B[i]; o.u = u; o.v = v; o.hw = hw; o.hh = hh; o.score = b.score; o.b = b; o.o = b.o || null; o.part = partOf(b.w / b.h); o.l = b.x < EDGE; o.r = b.x + b.w > 1 - EDGE; o.t = b.y < bar + EDGE; o.f = b.y + b.h > 1 - bar - EDGE; o.to = -1; return i;
  },
  /** That was the look `job`, a square with the half side `half` (tangent; high: half of its height, where the picture ends before it does). */
  end(job, half, high = half) {
    const turn = Math.abs(job.lag[2]), M = B.length; let blur = 0; for (const e of job.lag) blur = Math.max(blur, Math.abs(e) * DEG);
    for (let i = 0; i < T.length; i++) {
      const t = T[i]; t.seen = false; t.fresh = false; t.swap = false; for (let j = 0; j < n; j++) COST[i * M + j] = Infinity;
      if (!t.on || t.at > job.t) continue;
      rayIn(job, place(t, job.t, NOW), Q); t.u = Q[2] > 0 ? Q[0] : 99; const dt = job.t - t.at, here = Math.abs(t.u) + t.side < half, reach = here ? Math.min(FAR, STEP + WALK * dt) : Math.min(dt, 0.6);
      for (let j = 0; j < n; j++) {
        const o = B[j], one = Math.max(o.hh, t.hh) / 0.85, off = Math.abs(o.u - t.u); let k = o.hh / t.hh; if (o.o && t.told && !(k < SIZE && k > 1 / SIZE)) k = (o.o.whole ? o.o.tall : o.o.torso / t.share) * 2 * o.hh / o.b.h * t.away / MET;      // one look shows half of them, the next one all: how tall they are by shoulders and hips
        if (off < reach * one + (here ? blur : Math.max(t.side, o.hw)) + (here && (o.l || o.r) ? o.hw : 0) && (o.t || o.f || t.cut || (k < SIZE && k > 1 / SIZE))) COST[i * M + j] = off / one;
      }
    }
    // the nearest two belong together, then the next two; but where another answer is nearly as good nobody keeps a number
    for (;;) {
      let low = Infinity, a = 0, b = 0; for (let i = 0; i < T.length; i++) if (T[i].on && !T[i].seen) for (let j = 0; j < n; j++) if (B[j].to < 0 && COST[i * M + j] < low) { low = COST[i * M + j]; a = i; b = j; }
      if (low === Infinity) break;
      let next = Infinity; for (let j = 0; j < n; j++) if (j !== b) next = Math.min(next, COST[a * M + j]); for (let i = 0; i < T.length; i++) if (i !== a && T[i].on) next = Math.min(next, COST[i * M + b]);
      const t = T[a]; if (next < low + DOUBT) { t.id = newId(); t.since = job.t; t.fresh = true; t.dye = null; forget(t); } t.seen = true; B[b].to = a; const a0 = clock - t.at, z = t.out ? 1 : 0; if (!t.miss && a0 < 2) BEAT[z] = a0 > BEAT[z] ? a0 : job.wide && !t.out ? BEAT[z] : BEAT[z] + (a0 - BEAT[z]) * 0.3; put(t, B[b], job, turn, true);
    }
    for (let j = 0; j < n; j++) if (B[j].to < 0 && (B[j].score >= NEW || B[j].sure)) for (let i = 0; i < T.length; i++) if (!T[i].on) { const t = T[i]; t.on = t.seen = t.fresh = true; t.id = newId(); t.born = ++births; t.since = job.t; t.keep = -9; t.who = null; t.asked = -9; t.was = -9; B[j].to = i; put(t, B[j], job, turn, false); swapped(t, job); break; }
    for (const t of T) if (t.on && !t.seen && t.at < job.t && Math.abs(t.u) + t.side < half && 2 * t.hh > SMALL * 2 * half && 2 * t.hh < 6 * high) t.miss++;
    fill();
  },
  /** ... and whoever is in my sights is the box `i` of it. id: their number now in vision.js, which knows only them -> the number they have here and there: that one, so whoever has just come into my sights
   *  has a new one (their name may have been a guess, and is asked for again; a mark stays, it goes by the track), and when two pass each other it stays with whom my dot goes on following: nothing that is
   *  followed beside the dot changes who is under it. Only where the one who had it is seen a good step away from there it is another number: they are two. */
  mine(i, id) {
    const t = i >= 0 && B[i].to >= 0 ? T[B[i].to] : null; if (!t) return id;
    for (const o of T) if (o !== t && o.on && o.id === id) { if (o.seen && !o.fresh && beside(t.d, o.d, Math.min(t.away, o.away)) > APART) id = newId(); else o.id = newId(); break; }
    t.id = id; return id;
  },
  /** Is the box `i` of this look somebody whom the looks have been following already, under another number than `id`? */
  another(i, id) { const t = i >= 0 && B[i].to >= 0 ? T[B[i].to] : null; return !!t && t.was > 0 && !t.fresh && t.id !== id; },
  /** How fast they walk, sideways: radians a second. */
  pace(i) { return T[B[i].to].v; },
  /** ... and what the sights say of it, for whoever is in them: they know how much of it was the phone's own turning. */
  paced(id, v) { for (const t of T) if (t.on && t.id === id) { t.v = v; return; } },
  /** Does whoever has this number carry a mark? */
  marked(id, now) { for (const t of T) if (t.on && t.id === id) return now - t.keep < 1; return false; },
  /** Every frame: where they are on the glass now, and whether that is still known. Whoever is in the sights (k and s: K and S in vision.js) is one person in one place: their body here is the
   *  one the plate hangs on, as long as no look at the whole picture has shown them since. How the boxes of the next look are told apart stays this file's own affair. */
  move(now, dt, aim, zoom, k = null, s = null) {
    clock = now; const mid = View.h / 2 * zoom;
    const g = View.w / 2 / aim.tan * zoom, e = 1 - Math.exp(-GLIDE * Math.max(0, dt)); let gone = false;
    for (const t of T) {
      if (!t.on) continue;
      if (t.miss >= LOST || now - t.at > FORGET) { t.on = false; gone = true; continue; }
      t.late = now - t.at > (t.miss ? LATE : Math.min(t.v ? WALKED : STOOD, Math.max(LATE, 1.8 * BEAT[t.out ? 1 : 0]))); const held = k !== null && t.id === k.id && t.at <= k.at, on = Crowd.marked(t.id, now) ? BRIEF : ON; place(t, now, NOW, on); for (let i = 0; i < 3; i++) t.o[i] = held ? s.d[i] - NOW[i] : t.o[i] * (1 - e);
      t.U = held ? s.up : t.U + (t.up - t.U) * e; t.D = held ? s.down : t.D + (t.down - t.D) * e; t.S = held ? s.side : t.S + (t.side - t.S) * e;
      RAY[0] = NOW[0] + t.o[0]; RAY[1] = NOW[1] + t.o[1]; RAY[2] = NOW[2] + t.o[2]; rayIn(aim, RAY, Q); const b = t.body, back = Q[2] > 0 ? 0 : 1e5;
      b.w = 2 * t.S * g; b.h = (t.U + t.D) * g; b.x = View.w / 2 + Q[0] * g - b.w / 2 + back; b.y = View.h / 2 - (Q[1] + t.U) * g; t.out = Math.abs(b.x + b.w / 2 - View.w / 2) > mid - b.w / 4;
      going(t, t.c, now, NOW, on); for (let i = 0; i < 3; i++) t.q[i] = held ? s.c[i] - NOW[i] : t.q[i] * (1 - e); RAY[0] = NOW[0] + t.q[0]; RAY[1] = NOW[1] + t.q[1]; RAY[2] = NOW[2] + t.q[2]; rayIn(aim, RAY, Q); b.cx = View.w / 2 + Q[0] * g + (Q[2] > 0 ? 0 : 1e5); b.cy = View.h / 2 - Q[1] * g;
    }
    if (gone) fill();
  },
  /** Is somebody else than `id` in this direction (of the world) at the moment t, or a hand beside them? */
  there(d, t, id) {
    const yaw = Math.atan2(d[0], -d[2]), pitch = Math.atan2(d[1], Math.hypot(d[0], d[2]));
    for (const o of T) if (o.on && o.id !== id && o.miss === 0 && Math.abs(t - o.at) < 1) {
      place(o, t, NOW); const near = NEAR / o.away, mid = Math.atan2(NOW[1], Math.hypot(NOW[0], NOW[2]));
      if (Math.abs(angDiff(yaw / DEG, Math.atan2(NOW[0], -NOW[2]) / DEG)) * DEG < o.side + near && pitch < mid + o.up + near && pitch > mid - o.down - near) return true;
    }
    return false;
  },
  /** How many of them stand wholly in the square that the looks at the crosshair take (side: its half, stage px)? They need no look at the whole picture. */
  inside(side) { let n = 0; for (const t of T) if (t.on && !t.late && t.miss === 0) { const b = t.body; if (Math.abs(b.x + b.w / 2 - View.w / 2) + b.w / 2 < side) n++; } return n; },
  /** Is there somebody with a mark on them on the glass? 1: only a look at the whole picture shows them, they are beside the square that the looks take (side: its half, stage px), or the looks have
   *  been at somebody far away; 2: the next look at the crosshair does; 0: nobody. */
  asks(now, side) {
    let n = 0;
    for (const t of T) if (t.on && now - t.keep < 0.1) { const b = t.body, x = Math.abs(b.x + b.w / 2 - View.w / 2), out = x > side - b.w / 4; if (x < View.w / 2 && now - t.at > (out ? LOOK_AT : 0.3)) return 1; if (!out) n = 2; }
    return n;
  },
};
function fill() { const L = Crowd.list; let k = 0; for (const t of T) if (t.on) L[k++] = t; L.length = k; }
/** Metres between two directions at this distance, along the ground. */
const beside = (a, b, away) => Math.abs(angDiff(Math.atan2(a[0], -a[2]) / DEG, Math.atan2(b[0], -b[2]) / DEG)) * DEG * away;
/** Track t may be about somebody else from now on: how they are built, how tall they are in the picture and where their chest is has been told of the one before. */
function forget(t) { t.share = TORSO; t.shown = 0; t.told = false; }
/** Somebody new (n) is seen. Whose track has just gone from there? While two are in line the finder shows only the nearer one, so it may well have gone off with them: the number stays with the one who stands where they stood. */
function swapped(n, job) {
  for (const t of T) if (t !== n && t.on && !t.fresh && !t.swap && t.stood < t.at && job.t - t.stood < AWAY && beside(n.d, t.home, n.away) < HOME && beside(t.d, t.home, t.away) > HOME) {
    n.id = t.id; n.keep = t.keep; n.who = t.who; n.fresh = false; n.dye = t.dye; t.dye = null; if (t.toldAt < job.t) forget(t); t.share = TORSO; t.id = newId(); t.keep = -9; t.who = null; t.asked = -9; t.swap = true; return;
  }
}
/** Track t is about the person in the box o now. known: it was before. */
function put(t, o, job, turn, known) {
  const dt = job.t - t.at, was = t.on && known; going(t, t.c, job.t, NOW, ON); const cx = NOW[0], cy = NOW[1], cz = NOW[2]; place(t, job.t, NOW); const x = NOW[0], y = NOW[1], z = NOW[2];
  const had = t.told; bodyOf(t, o.hw, o.hh, o.v, o.l, o.r, o.t, o.f, o.part, job, known, o.o, o.b);
  const u = o.l === o.r ? o.u : o.l ? o.u + o.hw - t.side : o.u - o.hw + t.side;                  // the edge of the look cuts them off: the side that is there says where they are
  rayOut(job, u, o.v, RAY); const l = Math.hypot(RAY[0], RAY[1], RAY[2]), l0 = Math.hypot(t.d[0], t.d[1], t.d[2]);
  // a picture is a little older or newer than the direction the phone says it points in: in a swing whoever stands seems to go with it. Where a calmer look had them is better then
  const stay = known && turn > TURNS && turn > t.turn && dt < 1.5;
  if (!stay) {
    chestAt(t, job, o.u, o.v, o.hw, o.hh, u, o.o, o.b, ON, MID); const torso = had && t.told, by = torso ? MID : RAY, from = torso ? t.c : t.d;      // how fast they walk: by their chest where it is known
    const one = o.hh / 0.85, a = known && dt > 0.05 && dt < 1.6 && turn <= TURNS && t.turn <= TURNS && !(o.l || o.r) ? angDiff(Math.atan2(by[0], -by[2]) / DEG, Math.atan2(from[0], -from[2]) / DEG) * DEG / dt : 0;
    const v = a && t.v * a > 0 ? a + (t.v - a) * Math.max(0, 0.5 - dt) : a; t.v = Math.abs(v) > SLOW * one && Math.abs(v) < RUN * one ? v : 0;
    t.d[0] = RAY[0]; t.d[1] = RAY[1]; t.d[2] = RAY[2]; t.turn = turn; for (let k = 0; k < 3; k++) t.c[k] = MID[k];
  }
  if (!known) t.dye = null; if (t.fresh) t.bare = false; t.b = o.b; t.lu = o.u; t.lv = o.v; t.hw = o.hw; t.hh = o.hh; t.cut = o.t || o.f; t.part = t.told ? 0 : o.part; t.m = t.told ? t.away : o.l || o.r || o.t ? 0 : 0.85 / o.hh; t.was = known ? t.at : -9; t.at = job.t; t.miss = 0;
  if (was) { place(t, job.t, NOW); t.o[0] += x - NOW[0]; t.o[1] += y - NOW[1]; t.o[2] += z - NOW[2]; if (Math.abs(l / l0 - 1) > 0.5) t.o[0] = t.o[1] = t.o[2] = 0; going(t, t.c, job.t, NOW, ON); t.q[0] += cx - NOW[0]; t.q[1] += cy - NOW[1]; t.q[2] += cz - NOW[2]; if (Math.abs(l / l0 - 1) > 0.5) t.q.fill(0); } else { t.o[0] = t.o[1] = t.o[2] = 0; t.q.fill(0); t.U = t.up; t.D = t.down; t.S = t.side; if (!known) t.v = 0; }
  rayOut(job, u, o.v + (t.up - t.down) / 2, RAY); t.yaw = Math.atan2(RAY[0], -RAY[2]) / DEG; t.pitch = Math.atan2(RAY[1], Math.hypot(RAY[0], RAY[2])) / DEG;
  if (stay) t.yaw = Math.atan2(t.d[0], -t.d[2]) / DEG;
  if (!known || job.t - t.stood > AWAY) { t.home[0] = t.d[0]; t.home[1] = t.d[1]; t.home[2] = t.d[2]; t.stood = job.t; } else if (beside(t.d, t.home, t.away) < HOME) t.stood = job.t;      // where they stand
}
