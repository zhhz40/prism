// Friends in the match: the places where a bot is in reach of each of them, as their own phones say (SPEC 18.3; src/room/seats.js finds them). Every phone knows only its own surroundings: a guest's
// says three places a second (onIn: seats), the one of the host is asked here. Bots come in there (host.js: arSpawn), keep near them and go there when nobody sees them any more (bots.js: settle).
// Nobody has said any (no real cover, an older page), or one player is alone: of() is null for everybody, any() is false, and the match is to the tick what it was without this file.
//
//   hear(p, v)       the field of a guest's pose: words of a stranger
//   tick()           once a step of the host, before the bots; reset(): a new match
//   any() of(q)      has anybody said some? the places of this person, or null
//                    who are held at one spot (two without a GPS fix) share those of the one who has the least room: nobody knows where they really are, and what fits him fits both
//   least(q)         how near bots come to him
//   reaches(b, q)    can q see bot b where he stands, near enough to fight, and not on a side his phone knows nothing of?
//   behind(q, x, z)  is that place behind something for q, as far as anybody here knows? His own phone was asked, or a bot who stood there was named in `hid`
//   watched(b)       does somebody have b before his eyes?
//   faced(b)         is b inside somebody's picture, hidden or not?
//   pick(p, q)       the best free place of q for bot p that nobody is looking at -> { x, z } or null
//   beside(p, q)     where he comes in when q has all of them before his eyes: just outside the picture, and not where a wall is known
//   place(p, q)      one or the other; if somebody else has them all before his eyes from farther off than bots come in anyway, he may see it: when p comes in, or q has nobody in reach
//   come(p)          p comes in: { hub: whom he is for, at: the place, or null: nothing is known of this person's surroundings, or everything is taken: the ring round him, as ever; hub null: he is nobody's foe and takes no place from one who is }
import { angDiff, bearing, dist2 } from '../core/util.js';
import { AR_RADIUS } from '../core/arena.js';
import { AT_SPOT } from '../core/const.js';
import { leastOf, LEAST } from '../room/seats.js';

const SAID = 3, HELD = 3.5, MOST = 8, SAME = 0.8, OWN = 0.5;                       // places in one message; s one counts after it was said (one message may be lost); places kept of one person; m between two that are the same; s between two questions to the own room
const VIEW = 48, SEEN = 38, SIDE = 40, EDGE = 14, FREE = 1.5, CLEAR = 0.05, LONG = 12, ROUND = 0.4, SURE = 1.2, OUTSIDE = 8, WAY = 100;      // deg from the middle of a picture to its edge and a little; to where one is surely in it; between two places this far apart and a little he is in reach, past the last one no farther than EDGE; m between two bots; m more than the least from everybody; m that count as reach in the smallest room; m about him that have to be hidden too; or s he has been hidden on end; deg past the edge of the picture where he is set down when all places are in it, and how far round from there to one of them at most
const DIRS = 36, SHADE = 20, MOVED = 2, SMALL = 10;                                              // what `hid` has taught, by direction: s it holds, m the person may have walked; s somebody's place counts as a small one after a place that says so

export function makePosts({ H, alone, eyes, space, apart, selfId, rng }) {
  let on = false, ownAt = -99; const gone = new Map();
  const people = () => { const l = []; for (const q of H.players.values()) if (!q.bot && !q.away && Number.isFinite(q.x) && Number.isFinite(q.z)) l.push(q); return l; };
  const live = (b) => !!b.bot && b.alive && !b.away && !b.perk && Number.isFinite(b.x), dirOf = (q, x, z) => Math.round(bearing(q.x, q.z, x, z) / 360 * DIRS) % DIRS, off = (q, x, z) => Math.abs(angDiff(bearing(q.x, q.z, x, z), q.yaw || 0));
  const has = (q) => !!q.posts && q.posts.length > 0, small = (q) => H.now - q.close < SMALL, of = (q) => (on && q && !q.bot && has(q.as || q) ? (q.as || q).posts : null);
  function fits(p, x, z) { const sp = space(), d = dist2(x, z, p.x, p.z); return Math.hypot(x - H.centre.x, z - H.centre.z) < AR_RADIUS && d >= LEAST && d <= sp.far + 2; }
  function hear(p, v) {
    if (H.world !== 'ar' || p.id === selfId() || !Array.isArray(v) || v.length > SAID * 2 || v.length % 2 || !v.every(Number.isFinite)) return; if (!v.length) { p.posts = null; return; } on = true;
    const l = p.posts || (p.posts = []); for (let i = 0; i < v.length; i += 2) { const x = v[i], z = v[i + 1]; if (!fits(p, x, z)) continue; const k = l.findIndex((s) => dist2(s.x, s.z, x, z) < SAME); if (k >= 0) l.splice(k, 1); l.push({ x, z, at: H.now }); } while (l.length > MOST) l.shift();
  }
  function own() {
    const me = H.players.get(selfId()), E = eyes(); if (!me || me.bot) return; if (!E || !E.mapped || !E.seats) { me.posts = null; return; } E.seats.tick(H.now, space());
    if (H.now - ownAt < OWN && H.now >= ownAt) return; ownAt = H.now; me.posts = E.seats.list(H.now).filter((s) => fits(me, s.x, s.z)).map((s) => ({ x: s.x, z: s.z, at: H.now }));
  }
  /** A bot who is hidden from q stands behind something as tall as a man, and so does everybody farther off on that side. */
  function learn(q) {
    let s = q.shade; if (!s || dist2(s.x, s.z, q.x, q.z) > MOVED) s = q.shade = { m: new Float32Array(DIRS), at: new Float32Array(DIRS).fill(-99), x: q.x, z: q.z };
    for (const b of H.players.values()) { if (!live(b)) continue; const i = dirOf(q, b.x, b.z), d = dist2(b.x, b.z, q.x, q.z), known = H.now - s.at[i] < SHADE; if (apart(b, q)) { s.m[i] = known ? Math.min(s.m[i], d) : d; s.at[i] = H.now; } else if (known && d > s.m[i] - 0.3) s.at[i] = -99; }
  }
  const reset = () => { on = false; ownAt = -99; gone.clear(); };
  function tick() {
    if (H.world !== 'ar' || alone()) { if (on) for (const q of H.players.values()) { q.posts = q.shade = q.as = null; q.close = -99; } reset(); return; }
    own(); on = false; for (const q of H.players.values()) { if (q.bot || !q.posts) continue; q.posts = q.posts.filter((s) => H.now - s.at <= HELD && fits(q, s.x, s.z)); if (q.posts.length) on = true; const l = leastOf(space()); if (q.posts.some((s) => dist2(s.x, s.z, q.x, q.z) < l)) q.close = H.now; }
    if (!on) { gone.clear(); return; } const l = people(); for (const q of l) q.as = small(q) ? null : l.find((h) => h !== q && small(h) && has(h) && dist2(h.x, h.z, q.x, q.z) < AT_SPOT) || null; count(); for (const q of people()) if (q.id !== selfId() && q.posts) learn(q);
  }
  function behind(q, x, z) {
    if (q.id === selfId()) { const E = eyes(); return !!E && (!E.meets(x, z) || (!!E.aside && E.aside(x, z) !== 0)); }
    const s = q.shade, i = dirOf(q, x, z); return !!s && H.now - s.at[i] < SHADE && dist2(s.x, s.z, q.x, q.z) <= MOVED && dist2(x, z, q.x, q.z) > s.m[i] - 0.3;
  }
  /** No bot comes nearer to this person than that: what the sheet says for the space that was picked, or for a room, where his phone says places that near: he has no others. */
  const least = (q) => (small(q.as || q) ? LEAST : leastOf(space()));
  const reach = () => Math.max(LONG, space().far * 1.5);
  function reaches(b, q) {
    if (dist2(b.x, b.z, q.x, q.z) > reach() || apart(b, q)) return false; const l = of(q); if (!l || off(q, b.x, b.z) < SEEN) return true;
    return side(q, l, b.x, b.z) === 0;
  }
  /** 0: on a side of q that his places speak for: between two of them, or right beside one. Else so many degrees round to the nearest (right is positive). */
  function side(q, l, x, z) {
    const at = bearing(q.x, q.z, x, z); let right = 360, left = 360; for (const s of l) { const d = angDiff(bearing(q.x, q.z, s.x, s.z), at); if (d >= 0) right = Math.min(right, d); if (d <= 0) left = Math.min(left, -d); }
    return Math.min(right, left) <= EDGE || (right <= SIDE && left <= SIDE) ? 0 : right < left ? right : -left;
  }
  /** Behind something, and not at its edge: what a guest says is a moment old, and a step farther he may be seen. */
  function deep(q, x, z) { const d = dist2(x, z, q.x, q.z) || 1, a = (x - q.x) / d, b = (z - q.z) / d, r = d - ROUND; return behind(q, x, z) && behind(q, q.x + a * r, q.z + b * r) && behind(q, x - b * ROUND, z + a * ROUND) && behind(q, x + b * ROUND, z - a * ROUND); }
  /** Would somebody see him come in there? me: the person he comes to, asked when there is no other place: then of the others only those count who have the spot nearer than the ring on which bots have always
   *  come in before people's eyes (Arena.arrival). A friend next door without real cover who holds his phone this way sees all of my yard, and must not keep every bot out of it. */
  const looks = (x, z, me = null) => people().some((q) => off(q, x, z) < VIEW && !(me && q !== me && dist2(q.x, q.z, x, z) > space().far) && !deep(q, x, z)), long = (b, q) => H.now - (gone.get(b.id + ' ' + q.id) ?? H.now) >= SURE;
  const watched = (b) => people().some((q) => off(q, b.x, b.z) < VIEW && !(apart(b, q) && (long(b, q) || deep(q, b.x, b.z))));
  /** Inside somebody's picture, hidden or not. */
  const faced = (b) => people().some((q) => off(q, b.x, b.z) < VIEW);
  /** Since when who has been hidden from whom, on end. */
  function count() { for (const q of people()) for (const b of H.players.values()) { if (!b.bot) continue; const k = b.id + ' ' + q.id; if (!live(b) || !apart(b, q)) gone.delete(k); else if (!gone.has(k)) gone.set(k, H.now); } }
  function pick(p, q, comes = false, me = null) {
    const l = of(q); if (!l) return null; const all = people(), keep = p.boss ? space().fight * 1.3 : 0, fell = comes && H.phase === 'play' && p.d > 0 && Number.isFinite(p.x) ? bearing(q.x, q.z, p.x, p.z) : NaN; let best = null, most = -Infinity;
    for (const s of l) {
      if (all.some((h) => dist2(h.x, h.z, s.x, s.z) < least(h) + CLEAR) || behind(q, s.x, s.z) || looks(s.x, s.z, me)) continue; const at = bearing(q.x, q.z, s.x, s.z); let gap = 90, taken = false;
      for (const b of H.players.values()) { if (b === p || !live(b)) continue; if (dist2(b.x, b.z, s.x, s.z) < FREE) taken = true; gap = Math.min(gap, Math.abs(angDiff(at, bearing(q.x, q.z, b.x, b.z)))); } if (taken) continue;
      let v = gap + rng() * 20 - Math.abs(off(q, s.x, s.z) - 80) * 0.3; if (fell === fell) v += Math.min(60, Math.abs(angDiff(at, fell))) * 0.5; if (keep) v -= Math.abs(dist2(q.x, q.z, s.x, s.z) - keep) * 6;
      for (const h of all) if (h !== q && dist2(h.x, h.z, s.x, s.z) < reach()) v += behind(h, s.x, s.z) ? -60 : 20;      // one that is good for both, if there is a choice
      if (v > most) { most = v; best = s; }
    }
    return best;
  }
  /** All his places are before his eyes: just outside the picture, as far off as the nearest of them; from there the bot walks round to it. -> { x, z } or null */
  function beside(p, q, me = null) {
    const l = of(q); if (!l) return null; const all = people(), yaw = q.yaw || 0; let best = null, most = WAY;
    for (const s of l) for (const way of [-1, 1]) {
      const at = yaw + way * (VIEW + OUTSIDE), d = dist2(q.x, q.z, s.x, s.z), far = Math.abs(angDiff(bearing(q.x, q.z, s.x, s.z), at)), a = at * Math.PI / 180, x = q.x + Math.sin(a) * d, z = q.z - Math.cos(a) * d; if (far >= most) continue;
      if (all.some((h) => dist2(h.x, h.z, x, z) < least(h) + CLEAR) || !fits(q, x, z) || behind(q, x, z) || looks(x, z, me)) continue; let free = true; for (const b of H.players.values()) if (b !== p && live(b) && dist2(b.x, b.z, x, z) < FREE) free = false; if (free) { most = far; best = { x, z }; }
    }
    return best;
  }
  const lonely = (p, q) => { for (const b of H.players.values()) if (b !== p && live(b) && reaches(b, q)) return false; return true; };
  /** Where he goes to be in reach of q, or null. comes: he is new or was out, and not where he fell; whoever was about already is set down before somebody else's far eyes only when q has nobody at all. */
  const place = (p, q, comes = false) => pick(p, q, comes) || beside(p, q) || (comes || lonely(p, q) ? pick(p, q, comes, q) || beside(p, q, q) : null);
  /** Those he can fight, the living first; whom the fewest bots are in reach of before the others. */
  function needy(p) {
    let l = people(); const foes = l.filter((q) => !p.team || q.team !== p.team); if (foes.length) l = foes; const up = l.filter((q) => q.alive); if (up.length) l = up;
    const n = new Map(); for (const q of l) { let k = rng() * 0.5; for (const b of H.players.values()) if (b !== p && live(b) && !(b.team && b.team === q.team) && reaches(b, q)) k++; n.set(q, k); } return l.sort((a, b) => n.get(a) - n.get(b));
  }
  function come(p) { const l = needy(p); if (p.team && l.every((q) => q.team === p.team)) return { hub: null, at: null }; for (const q of l) { if (!of(q)) return { hub: q, at: null }; const s = place(p, q, true); if (s) return { hub: q, at: { x: s.x, z: s.z, yaw: bearing(s.x, s.z, q.x, q.z) } }; } return { hub: l[0] || null, at: null }; }
  return { side, hear, tick, reset, any: () => on, of, reaches, least, behind, watched, faced, pick, beside, place, needy, come, hides: apart };
}
