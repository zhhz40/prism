// How the person in the picture stands: twelve points of the body (shoulders, elbows, wrists, hips, knees, ankles; nothing of the face), and what the game makes of them:
// how far away they are, which way they face, where the cloth of their top and their trousers is, and which part of them a shot meets. The network is run by finder.worker.js
// on a cut round one person; the sums are here, without a page, for the tests. Left and right are the person's own.
//
// All places are shares of the square the finder looked at (0..1, y down), like its boxes. p: 36 numbers, x, y, sure for each of
export const POINTS = ['shoulderL', 'shoulderR', 'elbowL', 'elbowR', 'wristL', 'wristR', 'hipL', 'hipR', 'kneeL', 'kneeR', 'ankleL', 'ankleR'];
export const PW = 192, PH = 256;                   // the cut the network looks at, px
const PAD = 1.25;                                  // ... is this much larger than the box
const ACROSS = 2 * PW, DOWN = 2 * PH;              // it answers in half pixels: for each point one row for x and one for y, and the highest number in each is the place
const SURE = 0.25, BEYOND = 0.02;                  // a point counts as seen when it is this sure, and not further outside the finder's box than this share of its height: what a wall hides is guessed below or beside the box

/** The cut for a box (shares) -> out [x, y, w, h]: three wide, four tall, the box in the middle. It may reach beyond the square: black there. */
export function cutFor(b, out) {
  let w = b.w * PAD, h = b.h * PAD; if (w > h * PW / PH) h = w * PH / PW; else w = h * PW / PH;
  out[0] = b.x + (b.w - w) / 2; out[1] = b.y + (b.h - h) / 2; out[2] = w; out[3] = h; return out;
}
/** The network's two answers (12 rows each) and the cut -> out: 36 numbers */
export function pointsOf(xs, ys, c, out) {
  for (let j = 0; j < 12; j++) {
    let a = j * ACROSS, b = j * DOWN; for (let i = a + 1, e = a + ACROSS; i < e; i++) if (xs[i] > xs[a]) a = i; for (let i = b + 1, e = b + DOWN; i < e; i++) if (ys[i] > ys[b]) b = i;
    out[3 * j] = c[0] + (a - j * ACROSS) / ACROSS * c[2]; out[3 * j + 1] = c[1] + (b - j * DOWN) / DOWN * c[3]; out[3 * j + 2] = Math.min(xs[a], ys[b]);
  }
  return out;
}
/** Is this point seen? b: the finder's box it belongs to. */
export function isSeen(p, j, b) { const x = p[3 * j], y = p[3 * j + 1], e = BEYOND * b.h; return p[3 * j + 2] > SURE && x > b.x - e && x < b.x + b.w + e && y > b.y - e && y < b.y + b.h + e; }

const TORSO = 0.3, FRONT = 0.62;      // from the middle of the shoulders to the middle of the hips: this share of somebody's height; and so wide are the shoulders from the front, in lengths of the torso (116 people in photographs, labelled by hand)
const WHOLE = 1.35, SQUAT = 1.5, BOX = 0.7, EDGE = 0.015;          // box and torso agree when neither says more than this much more than the other, a foot is seen and the edge of the square cuts nothing off; then the box counts this much
/** What the points say of somebody -> out { tall: how tall they are in the picture from hair to shoes, whole or not (a share of the square), whole: their box shows all of them, torso, turn: 1 faces me, 0 stands sideways,
 *  -1 shows me their back, sx, sy: the middle of the shoulders, hx, hy: of the hips }, or null when shoulders or hips are not seen. own: this person's torso as a share of their height, where a look at all of them has told it (0: not known). */
export function bodyOf(p, b, out = {}, own = 0) {
  const L = isSeen(p, 0, b), R = isSeen(p, 1, b), l = isSeen(p, 6, b), r = isSeen(p, 7, b); if (!(L || R) || !(l || r)) return null;
  // one shoulder or hip behind a wall: the network's guess of the other one is good enough for a length
  out.sx = (p[0] + p[3]) / 2; out.sy = (p[1] + p[4]) / 2; out.hx = (p[18] + p[21]) / 2; out.hy = (p[19] + p[22]) / 2;
  const t = out.torso = Math.hypot(out.hx - out.sx, out.hy - out.sy), by = t / (own || TORSO); if (!(t > 0.01)) return null;
  out.whole = by < WHOLE * b.h && by * SQUAT > b.h && b.y > EDGE && b.y + b.h < 1 - EDGE && (isSeen(p, 10, b) || isSeen(p, 11, b)); out.tall = out.whole ? b.h ** BOX * by ** (1 - BOX) : by; out.share = t / b.h;
  const wide = (p[0] - p[3]) / (FRONT * t), hips = (p[18] - p[21]) / (FRONT * 0.62 * t); out.turn = Math.max(-1, Math.min(1, 0.7 * wide + 0.3 * hips)); return out;
}
const TRUNK = 0.45, TRUNK_DARK = 0.4;
/** Is it a person at all? The finder alone is not sure of somebody far away or in the dark; shoulders and hips where a body has them say so at once. Things in a room have some too, but seldom surer than this (by day a motorcycle and a dog that sits lie between the two numbers, of 88 places without people); in the dark people are no surer themselves (dark). */
export const isSomebody = (p, b, dark = false) => Math.min(Math.max(p[2], p[5]), Math.max(p[20], p[23])) > (dark ? TRUNK_DARK : TRUNK) && !!bodyOf(p, b, SPARE);
const SPARE = {};
/* The finder often tells of one person more than once: all of them, and fainter their trunk, or a leg, or something wider. */
const lies = (a, b) => { const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x), h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y); return w > 0 && h > 0 && w * h > 0.5 * Math.min(a.w * a.h, b.w * b.h); };      // the smaller of the two lies for the most part in the other
/** Is b (a box of this list) such a piece of somebody who has a surer box? Where both have a trunk (o: bodyOf) the trunks say it, half a torso apart or not, wherever the boxes lie: asked about a faint box beside somebody the network finds that somebody. Where one has none the boxes do. */
export const isPiece = (b, list) => list.some((a) => a !== b && a.score > b.score && (a.o && b.o ? Math.hypot(a.o.sx + a.o.hx - b.o.sx - b.o.hx, a.o.sy + a.o.hy - b.o.sy - b.o.hy) < Math.max(a.o.torso, b.o.torso) : lies(a, b)));
const offMiddle = (b) => Math.hypot(Math.max(0, Math.abs(b.x + b.w / 2 - 0.5) - b.w / 2), Math.max(0, Math.abs(b.y + b.h / 2 - 0.5) - b.h / 2)) + 1e-3 * Math.hypot(b.x + b.w / 2 - 0.5, b.y + b.h / 2 - 0.5);
/** Whom does a look ask next how they stand? Of those who have no points yet (p) the one nearest to the crosshair, which is the middle of the square. A box inside one that is twice as sure waits until nobody else is left: unless that one was asked and has shown nobody. null: all have been asked. */
export function nextOf(list) {
  let best = null, low = Infinity; for (const b of list) if (!b.p) { const d = offMiddle(b) + (list.some((a) => a !== b && a.score >= 2 * b.score && lies(a, b) && (!a.p || isSomebody(a.p, a, true))) ? 9 : 0); if (d < low) { low = d; best = b; } } return best;
}
/** Metres to somebody who is so tall in the picture. g: the side of the square as a tangent (vision.js geo): what the sights call 1.7 m. */
export const metres = (tall, g) => 1.7 / (tall * g);

const CHEST_AT = 0.5, BOTH = 0.35, BUST = 0.4, FEW = 0.15;      // the chest is read from here on, in lengths of the torso under the shoulders; hips hidden: both shoulders have to be so sure, no nearer to the hair, and there has to be so much under them
/** Where are the clothes of their chest and legs -> out [x, y, w, h of the chest, x, y, w, h of the legs] (shares of the square; h 0: not to be seen). The chest is the lower half of the trunk, between shoulders and hips: a phone that knows only the box reads it there as well
 *  (partsOf in outfit.js), so the numbers of both are of one kind. A wall that hides the hips leaves what is between the shoulders and the wall; how long the trunk is say the shoulders, by how far they are apart. No shoulders, no chest: a head over a wall. o: bodyOf of them, or null. */
export function clothOf(p, o, b, out) {
  for (let i = 0; i < 8; i++) out[i] = 0; const foot = b.y + b.h, a = Math.hypot(p[0] - p[3], p[1] - p[4]); let sx, sy, ax = 0, ay = 1, t, wide; if (o && o.torso < a / FRONT / 2) o = null;      // hips that close under the shoulders are a guess at the edge of the wall
  if (o) { sx = o.sx; sy = o.sy; t = o.torso; ax = (o.hx - sx) / t; ay = (o.hy - sy) / t; wide = 0.36 * Math.abs((p[0] - p[3]) * ay - (p[1] - p[4]) * ax); }
  else { t = a / FRONT; sx = (p[0] + p[3]) / 2; sy = Math.max(p[1], p[4]); wide = 0.36 * a; if (!isSeen(p, 0, b) || !isSeen(p, 1, b) || Math.min(p[2], p[5]) < BOTH || sy - b.y < BUST * t || foot - sy < (CHEST_AT + FEW) * t) return out; }
  // half of the patch along the body, half across it: as a rectangle that lies straight in the picture, also for somebody who leans or lies
  const along = (1 - CHEST_AT) / 2 * t, mid = (1 + CHEST_AT) / 2 * t, w = Math.max(wide, 0.13 * t), hw = Math.max(along * Math.abs(ax), w * Math.abs(ay)), hh = Math.max(along * Math.abs(ay), w * Math.abs(ax)), x = sx + ax * mid, y = sy + ay * mid, top = Math.max(b.y, y - hh), h = Math.min(foot, y + hh) - top;
  out[0] = x - hw; out[1] = top; out[2] = 2 * hw; out[3] = h > (o ? hh : FEW * t) ? h : 0;
  let l = Infinity, r = -Infinity, u = Infinity, d = -Infinity; if (o) for (let j = 6; j < 8; j++) if (isSeen(p, j, b) && isSeen(p, j + 2, b)) for (let k = j; k < 10; k += 2) { l = Math.min(l, p[3 * k]); r = Math.max(r, p[3 * k]); u = Math.min(u, p[3 * k + 1]); d = Math.max(d, p[3 * k + 1]); }      // from the thighs to under the knees, as wide as the two stand
  if (d - u > 0.25 * t) { out[4] = l - 0.05 * t; out[6] = r - l + 0.1 * t; out[5] = u + 0.3 * (d - u); out[7] = Math.min(foot, d + 0.3 * (d - u)) - out[5]; } return out;
}

/* ---------- which part of them is there ---------- */
// two points, and how thick they are there, in lengths of the torso; a foot goes further than an ankle
const BONES = [['torso', 0, 6, 0.18, 0.18], ['torso', 1, 7, 0.18, 0.18], ['torso', 0, 7, 0.18, 0.18], ['torso', 1, 6, 0.18, 0.18], ['legs', 6, 8, 0.2, 0.15], ['legs', 7, 9, 0.2, 0.15], ['legs', 8, 10, 0.15, 0.3], ['legs', 9, 11, 0.15, 0.3], ['arms', 0, 2, 0.12, 0.12], ['arms', 2, 4, 0.12, 0.12], ['arms', 1, 3, 0.12, 0.12], ['arms', 3, 5, 0.12, 0.12]];
/** How far is the place x, y from their body, and from which part of it -> out { part: 'torso' | 'legs' | 'arms' | 'head', off } (off: shares of the square; 0 or less: on it). Limbs that are not seen stop no shot.
 *  The head is where the neck ends, a round place over the shoulders: no point of the face is ever asked for. */
export function partAt(p, o, b, x, y, out = {}) {
  const t = o.torso; out.part = ''; out.off = Infinity;
  for (const [part, i, j, r0, r1] of BONES) {
    if (part !== 'torso' && !(isSeen(p, i, b) && isSeen(p, j, b))) continue;
    const ax = p[3 * i], ay = p[3 * i + 1], bx = p[3 * j] - ax, by = p[3 * j + 1] - ay, k = Math.max(0, Math.min(1, ((x - ax) * bx + (y - ay) * by) / (bx * bx + by * by + 1e-12))), off = Math.hypot(x - ax - k * bx, y - ay - k * by) - (r0 + (r1 - r0) * k) * t;
    if (off < out.off) { out.off = off; out.part = part; }
  }
  const off = Math.hypot(x - headX(o), y - headY(o, b)) - HEAD * t; if (off < out.off) { out.off = off; out.part = 'head'; }
  return out;
}
const HEAD = 0.3, headX = (o) => o.sx - (o.hx - o.sx) * 0.38, headY = (o, b) => Math.max(b.y + 0.17 * o.torso, Math.min(o.sy - (o.hy - o.sy) * 0.38, b.y + 0.3 * o.torso));
/** How far does the box reach beyond the body that the points show, on the side where it does so most (lengths of the torso)? The finder's box ends where somebody ends. What sticks out is a leg or an arm that the points have not found, or somebody else: then nobody knows what the corners of this box hold. */
export function sticksOut(p, o, b) {
  const t = o.torso, h = HEAD * t, x = headX(o), y = o.sy - (o.hy - o.sy) * 0.38; let l = x - h, r = x + h, u = y - h, d = y + h;
  for (const [part, i, j, r0, r1] of BONES) {
    if (part !== 'torso' && !(isSeen(p, i, b) && isSeen(p, j, b))) continue;
    l = Math.min(l, p[3 * i] - r0 * t, p[3 * j] - r1 * t); r = Math.max(r, p[3 * i] + r0 * t, p[3 * j] + r1 * t); u = Math.min(u, p[3 * i + 1] - r0 * t, p[3 * j + 1] - r1 * t); d = Math.max(d, p[3 * i + 1] + r0 * t, p[3 * j + 1] + r1 * t);
  }
  return Math.max(l - b.x, b.x + b.w - r, u - b.y, b.y + b.h - d) / t;
}

const LEGS = [[8, 0.43, 0.48], [9, 0.61, 0.5], [10, 0.4, 0.81], [11, 0.58, 0.83]];      // knees and ankles of the soldier in the known picture (finder.js KNOWN), where three different networks have them, within 0.02
/** Does this answer to the known picture show how its person stands? */
export const stands = (p) => !!p && LEGS.every(([j, x, y]) => p[3 * j + 2] > 0.3 && Math.hypot(p[3 * j] - x, p[3 * j + 1] - y) < 0.07);
