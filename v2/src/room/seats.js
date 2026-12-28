// Where a bot would be in reach of the player who holds this phone (SPEC 18.3, friends): open ground, or half behind something, that the camera has metres for. With friends in the match the
// host cannot know that of anybody but himself, so every phone looks for its own player; a guest's says three places a second (client.js: seats), and nothing about why they are good ones.
// A place is never put as near to a wall as there is room: it stands on fixed steps of a metre from the player, and how far out he would have a bot of his own accord is drawn for every direction and told
// to nobody. So whoever reads the places (the host, or a changed game that sees where bots are set down) learns that it is open so far, and no distance to a wall (SPEC 18.6). The host's own phone does the same.
//
//   tick(now, space)     looks at one direction closely (of N round the player; the whole circle takes about two seconds). Nothing while the room is not mapped. space: what was picked; where the
//                        camera sees that the walls are nearer the places are those of a smaller one, as for a player alone (spaceSeen)
//   list(now)            the best of what it knows: up to HOLD of [{ x, z }], round him, those beside his picture first
//   shows(x, z)          would a bot who stands there be in reach? Asked by the host's desk of places that a friend beside him says (posts.js: firm)
//   words(now)           for the pose: [x, z, x, z, x, z] in 0.1 m once every EVERY seconds, the places in turn; [] once when there are none any more; null: nothing to say now
// It asks Room as a bot's step does (along, stand, meets, share, aside, beyond) and keeps nothing but the places. Room.plan is left alone: it belongs to the bots of a match alone.
import { angDiff } from '../core/util.js';
import { SPACES, spaceSeen } from '../core/const.js';

const N = 24, TURN = 2 * Math.PI / N, KEEP = 4, EVERY = 1, SAID = 3, HOLD = 6, GAP = 0.06, SKIP = 6, KNOWN = 4, MOSTLY = 0.75, OPEN = 9, SIZES = 0.5, MORE = 3;      // directions; s a place counts after it was looked at; s between two messages, places in one, places in turn; s between two looks; directions passed over in one tick because nothing is known of them; so many directions say how big it is here, and this share of them goes no farther (plan.js: reach); metres looked at least, a yard needs 8; s between two questions how big it is; so many directions more are a good deal more
const STEP = 1, FIRST = 0.15, WALL = 0.35, SLACK = 0.3, SHOWS = 0.45, JUMP = 1.5, PICTURE = 50, APART = 25;                          // metres from one step to the next, and from the nearest a bot may come to the first (the message rounds to 0.1 m, and nobody stands quite still); metres kept before a wall and by which Room.stand() may move him; so much of him has to show; metres the player moves at once when it is not he who moved; degrees from the middle of the picture to where one is beside it; degrees between two places
/** Not all as far away as each other: how much of the way from near to fight; one of these is drawn for each direction. */
const FAR = [0.35, 1, 1.7, 0.7];

export function makeSeats(R, self, rnd = Math.random) {
  const X = new Float64Array(N), Z = new Float64Array(N), T = new Float64Array(N).fill(-99), E = new Float64Array(N).fill(-1), S = [0, 0, 0], O = [0, 0], P = { x: 0, z: 0 }, order = [], used = new Uint8Array(N); let next = 0, at = -99, said = -99, full = false, turn = 0, px = 0, pz = 0, size = null, sizeAt = -99, by = 0;
  const W = new Float64Array(N); let wx = NaN, wz = NaN;
  function clear() { T.fill(-99); E.fill(-1); at = sizeAt = -99; size = null; by = 0; }
  /** Anew when he has walked to another spot, and not before: asked again and again on one spot it would tell the farthest place, and so the wall. */
  function draw() { for (let b = 0; b < N; b++) W[b] = FAR[Math.floor(rnd() * FAR.length) % FAR.length]; wx = self().x; wz = self().z; }
  /** How big the place is, by how far one can stand on most of the sides that were looked at. In doubt it is what was picked, and that is asked afresh when he has seen a good deal more of it: the first look at a yard may be at its shed. */
  function measure(sp) {
    let k = 0; for (let b = 0; b < N; b++) if (E[b] >= 0) FARS[k++] = E[b]; const reach = k < KNOWN ? Infinity : FARS.subarray(0, k).sort()[Math.floor(k * MOSTLY)], fresh = !size || k > by + MORE; if (fresh) by = k; size = spaceSeen({ space: sp.id }, reach, fresh ? sp : size);
  }
  const FARS = new Float64Array(N);
  /** Can somebody stand there, and is enough of him seen? */
  function shows(x, z) {
    P.x = x; P.z = z; O[0] = x; O[1] = z; if (R.stand(x, z, O) && Math.hypot(O[0] - x, O[1] - z) > SLACK) return false;
    return R.meets(x, z) && !(R.aside && R.aside(x, z) !== 0) && R.share(P) >= SHOWS;
  }
  /** Somebody stands r metres off in the direction (ux, uz): is he seen there? Then it is a place. */
  function good(b, ux, uz, r, now) { const x = self().x + ux * r, z = self().z + uz * r; if (!shows(x, z)) return false; X[b] = x; Z[b] = z; T[b] = now; return true; }
  /** -> false: nothing is known there, and it cost next to nothing */
  function look(b, sp, now) {
    T[b] = -99; E[b] = -1; const ux = Math.sin(b * TURN), uz = -Math.cos(b * TURN); if (!R.beyond(self().x + ux, self().z + uz)) return false;
    const least = leastOf(sp) + FIRST, want = sp.near + (sp.fight - sp.near) * W[b]; R.along(ux, uz, Math.max(sp.far, OPEN), S); const open = S[0], low = S[1] + WALL; E[b] = S[2] > S[1] ? S[2] : open;
    const past = least + Math.max(0, Math.ceil((low - least) / STEP)) * STEP, to = least + Math.max(0, Math.floor((Math.min(open - WALL, want) - least) / STEP)) * STEP;
    if (b % 2 && low >= sp.near && past < Math.min(sp.far, S[2]) && good(b, ux, uz, past, now)) return true;      // half behind something low
    if (open >= least) good(b, ux, uz, to, now); return true;
  }
  function list(now) {
    order.length = 0; used.fill(0); const off = (b) => Math.abs(angDiff(b * 360 / N, self().yaw || 0));
    while (order.length < HOLD) {
      let best = -1, most = -Infinity;
      for (let b = 0; b < N; b++) {
        if (used[b] || now - T[b] > KEEP || now < T[b]) continue; let gap = 180; for (const s of order) gap = Math.min(gap, Math.abs(angDiff(b * 360 / N, s.b * 360 / N))); if (gap < APART) continue;
        const v = order.length ? gap : off(b) < PICTURE ? -off(b) - 180 : -off(b); if (v > most) { most = v; best = b; }
      }
      if (best < 0) break; used[best] = 1; order.push({ x: X[best], z: Z[best], b: best });
    }
    return order;
  }
  return {
    clear, list, shows,
    tick(now, sp) {
      if (!R.mapped) { if (at >= 0) clear(); return; } if (now - at < GAP && now >= at) return; const s = self(); if (now < at || Math.hypot(s.x - px, s.z - pz) > JUMP) T.fill(-99); at = now; px = s.x; pz = s.z; if (!(Math.hypot(s.x - wx, s.z - wz) < JUMP)) draw();
      if (now - sizeAt >= SIZES || now < sizeAt) { sizeAt = now; measure(sp); } sp = size;
      for (let i = 0; i < SKIP; i++) { const b = next; next = (next + 7) % N; if (look(b, sp, now)) return; }
    },
    words(now) {
      if (now - said < EVERY - 0.01 && now >= said) return null; const l = list(now); if (!l.length) { if (!full) return null; full = false; said = now; return []; }
      const out = [], n = Math.min(SAID, l.length); if (turn >= l.length) turn = 0; for (let i = 0; i < n; i++) { const q = l[(turn + i) % l.length]; out.push(Math.round(q.x * 10) / 10, Math.round(q.z * 10) / 10); } turn += SAID; full = true; said = now; return out;
    },
  };
}
/** No bot stands nearer to a person than this (bots.js: arRoom). */
export const leastOf = (sp) => Math.min(3.5, sp.near * 0.75);
export const LEAST = leastOf(SPACES.room);
