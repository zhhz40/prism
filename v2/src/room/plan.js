// The floor plan bots walk by in a real room (SPEC, real things in the rules): where round the player one can stand, what of it he sees, and the way from
// one place to another round the sofa. Only for the host, only around the player whose phone knows the room (room.js: Room.plan).
//
//   tick(n, near, far)          n of the 60 directions are looked at anew (a few every tick: the whole circle in under a second); from near to far metres round the player
//   back(x, z, spot)            how many metres nearer to the player Room.stand() has put somebody
//   ok                          every direction has been looked at once
//   way(ax, az, bx, bz, out, one) points to walk from a to b, the last one is b -> out, or null: no way known
//   hide(x, z, out, one)        the nearest place he cannot see, 0.6 to 8 m to walk -> out (the way there), or null; out.half: only the lower half of a man is hidden there
//   see(x, z, out, one)         the nearest place he does see, one step clear of the edge -> out, or null
//   seats(min)                  how many bots this room holds: 1 or 2 where hardly anywhere one can stand min metres from the player, else Infinity
//   spot(x, z, min, out, taken, sure) the place nearest to (x, z) where somebody can stand, at least min metres from the player where the room has such a place, else as far as it lets him;
//                               taken(x, z): is somebody there already? sure: where the camera has never looked only when there is nothing else -> true, or false: none
//   reach                       metres one can stand from the player at most in this place, by the directions the camera has seen: a yard with a wall at 16 m says 13; Infinity: open country, or too little seen
//   side(x, z)                  0: the camera has looked there. Else it never has, and the shorter way round to where it has is so many radians to the right (below 0: to the left)
//   lost(x, z)                  is that farther than reach, where nobody has looked? Behind the player the yard ends as it does before him, whatever play space was picked
// Behind something low is where the far side of along() begins: how much of him still shows there is asked at the place itself, and Room.beyond() whether the camera
// has seen what stands behind it (the foot of a wall alone looks like a low thing with open ground behind).
// The plan knows 60 directions and the room has more: a door frame may stand between two of them. So every way is walked through once in thought with the question
// that holds the bot on the real one, Room.stand(); where it would throw him back, that spot is barred and another way is looked for.
// That may take several tries, too many for one picture: with one = 1, as bots ask, a question makes a single try; null with .more set means: ask again on the next tick. What was
// barred stays for every bot until the plan has gone round once more.
// Nothing here is new knowledge: it asks Room.along() and Room.hideFrom() and keeps the numbers, so that a search costs no looks. The player walks: the
// numbers are then up to a second old; whoever goes by them still asks Room.stand() at every step.
const N = 60, M = 18, TURN = 2 * Math.PI / N, FAR = 1e6;
const PART = 0.4, BACK = 0.55, QUARTER = 15, KNOWN = 10, TIGHT = 1.8, TWO = 8, MOSTLY = 0.75;      // seats: a share PART of what is known (BACK once it was called small), or so many directions, with min metres of room: a room for everyone; less than KNOWN directions say nothing; MOSTLY of the directions seen go no farther than reach; with TWO directions of TIGHT metres two bots have room
const SLACK = 0.08, NEAR = 0.6, LONG = 8, WHOLE = 0.25, HALF = 0.67, DETOUR = 3, TRY = 6, WAYS = 5, MOST = 8, THROWN = 0.5, PACE = 0.1, ROUND = 0.9;      // metres kept from what a man just fits by; metres to walk to a hiding place; how much of him may still show there; so much farther he goes to be hidden wholly; places looked at closely; ways looked at for one whole question; tries of all bots together until the plan has gone round once; metres Room.stand() may put somebody back on his way; metres between two looks along it; the share of near that a way keeps from the player

export function makePlan(R, self) {
  const e0 = new Float32Array(N), b1 = new Float32Array(N), e1 = new Float32Array(N), tall = new Float32Array(N), cost = new Float32Array(N * M), prev = new Int16Array(N * M), done = new Uint8Array(N * M);
  const heap = new Int16Array(N * M * 8), key = new Float32Array(N * M * 8), S = [0, 0, 0], D = [0, 0, 0], P = { x: 0, z: 0 }; let size = 0, next = 0, known = 0, near = 2, step = 0.4, far = 8, small = false;
  const px = (k) => self().x + Math.sin((k / M | 0) * TURN) * (near + k % M * step), pz = (k) => self().z - Math.cos((k / M | 0) * TURN) * (near + k % M * step);
  const open = (b, r) => r < e0[b] - SLACK || (r > b1[b] + SLACK && r < e1[b] - SLACK);
  /** Spots where he would be thrown back, for one question: the 60 directions and the 60 between them, by the distances of the cells. */
  const bars = new Uint8Array(2 * N * M), at = [0, 0]; let barred = false, more = false, tries = 0; const wipe = () => { if (barred) bars.fill(0); barred = false; tries = 0; }; const bar = (h, r) => ((h % (2 * N)) + 2 * N) % (2 * N) * M + Math.max(0, Math.min(M - 1, Math.round((r - near) / step)));
  const dirOf = (x, z) => Math.round((Math.atan2(x - self().x, self().z - z) + 2 * Math.PI) / TURN) % N, farOf = (x, z) => Math.hypot(x - self().x, z - self().z);

  function push(k, c) { let i = size++; while (i > 0) { const u = i - 1 >> 1; if (key[u] <= c) break; heap[i] = heap[u]; key[i] = key[u]; i = u; } heap[i] = k; key[i] = c; }
  function pop() {
    const top = heap[0], k = heap[--size], c = key[size]; let i = 0;
    for (;;) { let u = 2 * i + 1; if (u >= size) break; if (u + 1 < size && key[u + 1] < key[u]) u++; if (key[u] >= c) break; heap[i] = heap[u]; key[i] = key[u]; i = u; }
    heap[i] = k; key[i] = c; return top;
  }
  /** The cell somebody at (x, z) stands in, or the nearest one where one can stand. */
  function cellAt(x, z) {
    const b = dirOf(x, z), j = Math.round((farOf(x, z) - near) / step); let best = -1, least = 1e9;
    for (let q = -3; q <= 3; q++) for (let i = 0; i < M; i++) { const c = (b + q + N) % N, r = near + i * step; if (Math.abs(i - j) > 4 && i !== 0 && i !== M - 1) continue; if (!open(c, r)) continue; const k = c * M + i, d = Math.hypot(px(k) - x, pz(k) - z); if (d < least) { least = d; best = k; } }
    return best;
  }
  /** From (x, z): how far it is to walk to every place. */
  function spread(x, z) {
    cost.fill(FAR); done.fill(0); size = 0; const s = cellAt(x, z); if (s < 0) return -1; cost[s] = 0; prev[s] = -1; push(s, 0);
    while (size) {
      const k = pop(); if (done[k]) continue; done[k] = 1; const b = k / M | 0, j = k % M, r = near + j * step, side = r * TURN;
      for (let q = -1; q <= 1; q++) for (let i = -1; i <= 1; i++) {
        if ((!q && !i) || j + i < 0 || j + i >= M) continue; const c = (b + q + N) % N, m = c * M + j + i; if (done[m] || !open(c, r + i * step)) continue;
        if (q && i && !(open(c, r) && open(b, r + i * step))) continue;                       // not across the corner of a thing
        if (barred && (bars[2 * c * M + j + i] || (q && (bars[bar(2 * b + q, r)] || bars[bar(2 * b + q, r + i * step)])))) continue;
        const v = cost[k] + Math.hypot(q * side, i * step); if (v < cost[m]) { cost[m] = v; prev[m] = k; push(m, v); }
      }
    }
    return s;
  }
  /** Between two of the directions both have to be open: a corner seen from one side only is a corner. */
  function clear(x, z) { const b = (Math.atan2(x - self().x, self().z - z) + 2 * Math.PI) / TURN, r = farOf(x, z); return open(Math.floor(b) % N, r) && open(Math.ceil(b) % N, r) && !(barred && bars[bar(Math.round(2 * b), r)]); }
  /** How near the player the way from a to b goes by. */
  function past(ax, az, bx, bz) { const x = bx - ax, z = bz - az, l = x * x + z * z, u = self().x - ax, v = self().z - az, t = l > 0 ? Math.max(0, Math.min(1, (u * x + v * z) / l)) : 0; return Math.hypot(u - x * t, v - z * t); }
  /** May one walk straight there? Not past the player closer than one has to: he stands there. */
  function straight(ax, az, bx, bz) { const l = Math.hypot(bx - ax, bz - az), n = Math.ceil(l / 0.25); if (past(ax, az, bx, bz) < Math.min(Math.max(1.05, near * ROUND), farOf(ax, az), farOf(bx, bz)) - 0.05) return false; for (let i = 1; i < n; i++) { const x = ax + (bx - ax) * i / n, z = az + (bz - az) * i / n; if (!clear(x, z)) return false; } return true; }
  /** The way back from cell k, with the corners it does not need cut off -> out: [{x, z}, ...] */
  function trace(x, z, k, out) {
    const cells = []; for (let c = k; c >= 0; c = prev[c]) cells.push(c); cells.reverse(); out.length = 0; let ax = x, az = z, i = 0;
    while (i < cells.length) { let far = i; for (let j = cells.length - 1; j > i; j--) if (straight(ax, az, px(cells[j]), pz(cells[j]))) { far = j; break; } ax = px(cells[far]); az = pz(cells[far]); out.push({ x: ax, z: az }); i = far + 1; }
    return out;
  }
  /** Would Room.stand() throw him back on this way? Then those spots are barred. */
  function thrown(x, z, way) {
    let any = false;
    for (const g of way) {
      const n = Math.max(1, Math.ceil(Math.hypot(g.x - x, g.z - z) / PACE));
      for (let i = 1; i <= n; i++) {
        const u = x + (g.x - x) * i / n, v = z + (g.z - z) * i / n; if (!wrong(u, v)) continue;
        bars[bar(Math.round(2 * (Math.atan2(u - self().x, self().z - v) + 2 * Math.PI) / TURN), farOf(u, v))] = 1; any = barred = true;
      }
      x = g.x; z = g.z;
    }
    return any;
  }
  /** So many metres nearer to the player he is put than where he wanted to be. Farther away does not count: behind a thing he is moved on, not back. */
  const back = (u, v, o) => farOf(u, v) - farOf(o[0], o[1]), wrong = (u, v) => R.stand(u, v, at) && back(u, v, at) > THROWN;
  /** Ask find() until it gives a way he can really walk -> that way, or null. one: a single try, see above. */
  function sure(x, z, find, one) {
    if (!one) wipe(); more = false; let way = null;
    for (;;) { way = find(); if (!way || !thrown(x, z, way)) break; way = null; if (++tries >= (one ? MOST : WAYS)) break; if (one) { more = true; break; } }
    if (!one) wipe(); return way;
  }
  /** The nearest cell with want(b, r) that also passes check(x, z) -> its number or -1 */
  function nearest(from, to, want, check) {
    for (let n = 0; n < TRY; n++) {
      let best = -1, least = to; for (let k = 0; k < N * M; k++) if (cost[k] < least && cost[k] >= from && want(k / M | 0, near + k % M * step)) { least = cost[k]; best = k; }
      if (best < 0) return -1; if (check(px(best), pz(best))) return best; const b = best / M | 0; for (let q = -1; q <= 1; q++) for (let i = -1; i <= 1; i++) { const j = best % M + i; if (j >= 0 && j < M) tried[((b + q + N) % N) * M + j] = 1; }
    }
    return -1;
  }
  const tried = new Uint8Array(N * M), fresh = (b, r) => !tried[b * M + Math.round((r - near) / step)];
  const show = (x, z) => { P.x = x; P.z = z; return R.share(P, 1); };
  /** How far from the player one can stand in direction b; has the camera seen anything there? */
  const most = (b) => (e1[b] > b1[b] ? e1[b] : e0[b]), seen = (b) => e0[b] < far - 0.01 || (tall[b] < Infinity && !(tall[b] < far));      // the picture alone may say that nobody far off can be seen there (a house wall, no metres): that is no place yet
  /** In direction b: the distance nearest to r where one can stand, not under min unless there is no other -> metres, 0: none */
  function fits(b, r, min) {
    const a = e0[b] - SLACK, c = b1[b] + SLACK, d = e1[b] - SLACK; let best = 0, off = Infinity; if (a >= min) { best = Math.max(min, Math.min(a, r)); off = Math.abs(best - r); }
    if (d > c && d >= min) { const q = Math.max(min, c, Math.min(d, r)); if (Math.abs(q - r) < off) best = q; } return best || Math.max(a, d > c ? d : 0, 0);
  }

  const sizes = new Float32Array(N); let reachAt = -1, reachIs = Infinity;
  function reach() {
    if (known < N || reachAt === known) return reachIs;      // while it goes round anew: what it was
    reachAt = known; let k = 0; for (let b = 0; b < N; b++) if (seen(b)) sizes[k++] = most(b);
    if (k < KNOWN) return reachIs = Infinity; sizes.subarray(0, k).sort(); const m = sizes[Math.floor(k * MOSTLY)]; return reachIs = m > far * 0.9 ? Infinity : m;
  }
  function side(x, z) { if (known < N) return 0; const b = dirOf(x, z); for (let q = 0; q <= N / 2; q++) { if (seen((b + q) % N)) return q * TURN; if (seen((b - q + N) % N)) return -q * TURN; } return 0; }
  const wall = (b, r) => !!R.aside && R.aside(self().x + Math.sin(b * TURN) * r, self().z - Math.cos(b * TURN) * r) !== 0;      // the picture showed something nearer there, and nobody has its metres
  const lost = (x, z) => !seen(dirOf(x, z)) && farOf(x, z) > Math.max(reach(), near);

  return {
    get ok() { return known >= N; }, get reach() { return reach(); }, side, lost,
    get more() { return more; }, back,
    clear() { known = 0; small = false; reachAt = -1; reachIs = Infinity; wipe(); },
    seats(min) {
      let k = 0, wide = 0, tight = 0; for (let b = 0; b < N; b++) { if (!seen(b)) continue; k++; const m = most(b); if (m >= min) wide++; if (m >= TIGHT) tight++; }
      small = k >= KNOWN && wide < QUARTER && wide < k * (small ? BACK : PART); return small ? (tight >= TWO ? 2 : 1) : Infinity;
    },
    spot(x, z, min, out, taken, sure) {
      const r = farOf(x, z), a = Math.atan2(x - self().x, self().z - z), most = Math.max(min, reach()); tried.fill(0);
      for (let n = 0; n < TRY * 2; n++) {
        let best = -1, least = Infinity, at = 0; for (let b = 0; b < N; b++) { if (tried[b * M]) continue; const m = fits(b, seen(b) ? r : Math.min(r, most), min); if (!(m > 0.9)) continue; const d = Math.abs(((b * TURN - a) % (2 * Math.PI) + 3 * Math.PI) % (2 * Math.PI) - Math.PI), c = Math.min(d, 1.2) * 2 + d + Math.max(0, min - m) * 6 + (seen(b) ? 0 : sure || wall(b, m) ? 9 : small ? 3 : 0.5); if (c < least) { least = c; best = b; at = m; } }
        if (best < 0) return false; const u = self().x + Math.sin(best * TURN) * at, v = self().z - Math.cos(best * TURN) * at; if (!(R.stand(u, v, out) && Math.hypot(out[0] - u, out[1] - v) > 0.25)) { if (!(taken && taken(out[0], out[1]))) return true; }
        tried[best * M] = 1;
      }
      return false;
    },
    tick(n, a, z) {
      far = z; const s = (z - a) / (M - 1); if (Math.abs(a - near) + Math.abs(s - step) > 0.001) { near = a; step = s; known = 0; }
      for (let i = 0; i < n; i++, next = (next + 1) % N, known++) { const b = next; if (!b) wipe(); const x = Math.sin(b * TURN), y = -Math.cos(b * TURN); R.along(x, y, z + 0.5, S); e0[b] = S[0]; b1[b] = S[1]; e1[b] = S[2]; D[0] = x; D[1] = 0.005; D[2] = y; tall[b] = R.hideFrom(D); }
    },
    way(ax, az, bx, bz, out, one) { return sure(ax, az, () => {
      if (straight(ax, az, bx, bz)) { out.length = 0; out.push({ x: bx, z: bz }); return out; } if (spread(ax, az) < 0) return null; const k = cellAt(bx, bz); if (k < 0 || !(cost[k] < FAR)) return null; trace(ax, az, k, out); out.push({ x: bx, z: bz }); return out; }, one); },
    hide(x, z, out, one) { return sure(x, z, () => {
      if (spread(x, z) < 0) return null; tried.fill(0); const whole = nearest(NEAR, LONG, (b, r) => r > tall[b] + 0.3 && fresh(b, r), (u, v) => R.beyond(u, v) && show(u, v) <= WHOLE), c = whole < 0 ? LONG : cost[whole] - DETOUR; tried.fill(0);
      const half = c > NEAR ? nearest(NEAR, c, (b, r) => r > b1[b] + SLACK && r < tall[b] && fresh(b, r), (u, v) => R.beyond(u, v) && show(u, v) <= HALF) : -1; if (whole < 0 && half < 0) return null; out.half = half >= 0; return trace(x, z, half >= 0 ? half : whole, out);
    }, one); },
    see(x, z, out, one) { return sure(x, z, () => { if (spread(x, z) < 0) return null; tried.fill(0); const k = nearest(0, FAR, (b, r) => r < tall[b] - 0.1 && r < tall[(b + 1) % N] && r < tall[(b + N - 1) % N] && fresh(b, r), (u, v) => R.meets(u, v)); return k < 0 ? null : trace(x, z, k, out); }, one); },
  };
}
