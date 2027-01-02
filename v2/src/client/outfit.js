// Prism Tag - who is who, by what they wear (SPEC 11.2.1, "The clothes"). With three of us or more the phones alone often cannot say who stands in the sights: a compass is 20 degrees wrong, GPS says nothing in a room,
// and whoever turns round points at nobody. Clothes stay with whoever wears them. Every look gives eleven numbers about a person: the colour and the light of the chest and of the legs (readCloth; no picture, no face,
// no shape of a body). From them:
//   1. looks that are alike are one outfit, whoever it is;
//   2. the phones say a little about who that is at every look (client.js: compass and GPS), and that is added up for the outfit, not for the look, and not for the number of a track, which is gone when two cross;
//   3. a roll call says it at once (ui/roll.js): "Point at Ben", and his outfit has his name on all phones of the match;
//   4. all names are given out together, one each, over all outfits, so the last one nobody has named is known too.
// It goes on learning: another light or his back is a second outfit of the same name, and a name that was learnt wrong is outweighed in time. Kept in memory only, and gone with the lobby.
// Numbers in, numbers out: nothing in here sees a canvas, and nothing in here allocates once everybody has been seen.
import { clamp } from '../core/util.js';

export const NUMS = 11, SEATS = 8;      // numbers of a look (the first CHEST of them are the chest's), and as many players as a match holds
const CHEST = 5, WIDE = 8, HIGH = 6, E = 0.04;
/** How much each number differs for one and the same person from one light to another (98 people in free photographs, in sun, shade and lamp light): what they are counted in. */
const SPREAD = [0.44, 0.41, 0.31, 0.09, 0.19, 0.31, 0.37, 0.33, 0.11, 0.19, 0.29];
const LR = new Float64Array(24), LB = new Float64Array(24), LY = new Float64Array(48), HALF = new Float64Array(12), ALL = new Float64Array(24);
const middle = (a) => { a.sort(); const n = a.length; return (a[n / 2 - 1] + a[n / 2]) / 2; };
/** px: 8 x 6 dots (RGBA), the chest in the left four columns and the legs in the right four (legs: are they to be seen at all?) -> out, eleven numbers; without legs the last six are 0. */
export function readCloth(px, legs, out) {
  for (let side = 0; side < 2; side++) {
    const o = side * CHEST; if (side && !legs) { for (let k = CHEST; k < NUMS; k++) out[k] = 0; break; }
    let n = 0, mean = 0, sq = 0;
    for (let y = 0; y < HIGH; y++) for (let x = 0; x < WIDE / 2; x++, n++) {
      const i = (y * WIDE + side * WIDE / 2 + x) * 4, r = px[i] / 255, g = px[i + 1] / 255, b = px[i + 2] / 255, l = Math.log(0.2126 * r + 0.7152 * g + 0.0722 * b + E);
      LR[n] = Math.log((r + E) / (g + E)); LB[n] = Math.log((b + E) / (g + E)); LY[side * 24 + n] = l; mean += l / 24; sq += l * l / 24;
    }
    out[o] = 2.2 * middle(LR); out[o + 1] = 2.2 * middle(LB); out[o + 2] = light(side); out[o + 3] = 0.5 * Math.sqrt(Math.max(0, sq - mean * mean));
    out[o + 4] = 0.8 * (part(side * 24) - part(side * 24 + 12));
  }
  if (legs) out[10] = 1.2 * (out[2] - out[7]);
  for (let k = 0; k < (legs ? NUMS : CHEST); k++) out[k] /= SPREAD[k]; return out;
}
function light(side) { for (let i = 0; i < 24; i++) ALL[i] = LY[side * 24 + i]; return middle(ALL); }
function part(from) { for (let i = 0; i < 12; i++) HALF[i] = LY[from + i]; return middle(HALF); }

const CHEST_AT = 0.35, CHEST_TO = 0.5, LEGS_AT = 0.56, LEGS_TO = 0.84, NARROW = 0.385;      // shares of the whole body, from the hair down. A face ends 14 % down; with a wall before his legs the box looks like all of somebody further away, and 35 % of what is left is still under it. Whoever is wider than this share of his height may stand behind a wall like that: his belt would be read as his knees.
/** Where chest and legs are in a box (x, y, w, h: shares of the cut) -> out [x, y, w, h of the chest, x, y, w, h of the legs], h 0: not to be seen. up, down: from the middle of the box to the ends of the whole body, which
 *  reaches on where the picture ends (crowd.js). piece: only head and shoulders, or the head alone, over a wall: the two have the same shape, and how far away he is nobody knows; so nothing is read of him. Never the head. */
export function partsOf(x, y, w, h, up, down, piece, out) {
  out[0] = x + 0.3 * w; out[2] = 0.4 * w; out[4] = x + 0.27 * w; out[6] = 0.46 * w; out[1] = out[5] = y; out[3] = out[7] = 0; if (piece && down <= h * 0.52) return out;
  const top = y + h / 2 - up, tall = up + down, foot = Math.min(1, y + h), lo = Math.max(0, y, top + CHEST_AT * tall), hi = Math.min(foot, top + CHEST_TO * tall), a = top + LEGS_AT * tall, b = Math.min(foot, top + LEGS_TO * tall);
  out[1] = lo; out[3] = hi - lo > 0.05 * tall ? hi - lo : 0; out[5] = a; out[7] = b - a > 0.14 * tall && w < NARROW * tall ? b - a : 0; return out;
}

const NEW = 1.7, ALIKE = 0.5, LAST = 12;                // from this distance on it is another outfit; under this they are one; so many are kept
const TOP = 0.6;                                        // ... and so much the top alone weighs against the mean of all eleven: two of its numbers that are far off (2.16) are another outfit, one (1.08) is not: a light can do that
const LOOKS = 4, GAP = 0.5;                             // the first looks at somebody all count, then two a second: their light changes as they walk
const CAP = 9, CAP_GPS = 3, FADE = 60;                  // logarithms: no more than this is ever said against a name, and by GPS, which is wrong in the same way for minutes, much less; seconds of looking that compasses are remembered
const HEARD = 5;                                        // looks until half of what the phones say counts: after a few seconds it is still the same mistake, said again and again
const TOLD = 7, NOBODY = 5, AGAIN = 3;                  // ... by a roll call; an outfit that is none of us; a second outfit of the same name
const SHARP = 6, LIKE = 1.5;                            // how much nearer an outfit must be to be the one; how much a new one that looks nearly like an old one is the same person in another light
const TWIN = 0.6, SHARED = 2, NEAR_BY = 1, RUNS = 4, WHILE = 2;                           // so near each other two who have been called are hard to tell apart; so many looks have shown two people at once in one outfit: then two of us wear it
const EACH = 1, SWAP = 6;       // so much must the phones say against each of two names of a roll call, and so much against both together, before the two change round
const MARGIN = 1.2;            // so much further from his clothes of the roll call is somebody who is not him, when he stands beside them
const SURE_OF = 2, WELL = 3, LOOKED = 6, OTHER = 2, CHEST_ONLY = 0.6;      // a friend's outfit is known: so much speaks for it, and so many looks; from this distance on somebody is not them (by the chest alone: further)
const group = () => ({ on: false, m: new Float64Array(NUMS), legs: false, night: false, n: 0, at: -99, told: new Float64Array(SEATS), face: new Float64Array(SEATS), gps: new Float64Array(SEATS), plain: new Float64Array(SEATS), is: new Float64Array(SEATS), done: 0, meant: -1, two: 0, seen: 0, seenAt: -99, x: 0, z: 0 });
const record = () => ({ id: 0, m: new Float64Array(NUMS), legs: false, night: false, n: 0, all: 0, at: -99, g: null, was: null, toldAt: -99, face: new Float64Array(SEATS), gps: new Float64Array(SEATS), plain: new Float64Array(SEATS), dye: new Float64Array(SEATS), sure: 0, who: null, how: 0 });
const A = new Float64Array(1 << SEATS), B = new Float64Array(1 << SEATS), W = new Float64Array(SEATS), F = new Float64Array(SEATS), TWINS = new Float64Array(SEATS), ON = [];

/** How far apart are two looks, or a look and an outfit: 1 is as much as one person differs from himself in another light. Without legs in one of them, by the chest. One number that is far off counts no more than 9. The top speaks for itself (TOP) by the chest's numbers and by how much lighter it
 *  is than the legs: friends in the same jeans are told apart by it, for a red T-shirt and a blue one, or a black and a white, differ in two of the eleven numbers alone. */
export const apart = (a, b) => between(a.m, b.m, a.legs && b.legs, 1);
function between(a, b, legs, unit) { const n = legs ? NUMS : CHEST; let s = 0, top = 0; for (let i = 0; i < n; i++) { const d = (a[i] - b[i]) / unit, q = Math.min(9, d * d); s += q; if (i < CHEST || i === NUMS - 1) top += q; } return Math.max(s / n, legs ? TOP * top / CHEST : 0); }

export class Outfits {
  constructor() { this.ids = new Array(SEATS).fill(null); this.here = new Uint8Array(SEATS); this.g = Array.from({ length: LAST }, group); this.r = Array.from({ length: 10 }, record); this.night = false; this.turn = 1; this.calls = new Map(); this.mine = new Map(); this.twin = new Uint8Array(SEATS); this.said = 0; this.count = 0; }
  /** The lobby is closed: nothing is kept, not of anybody, nor of the last look that was worked on. */
  clear() { this.ids.fill(null); this.here.fill(0); for (const g of this.g) { g.on = false; empty(g); } for (const r of this.r) { empty(r); r.g = r.was = r.who = null; } for (const a of scraps()) a.fill(0); ON.length = 0; this.calls.clear(); this.mine.clear(); this.pairs(); this.said++; this.count = 0; this.turn++; }
  /** The same player has come back under another id. */
  rename(was, pid) { if (this.mine.has(was)) { this.mine.set(pid, this.mine.get(was)); this.mine.delete(was); } const i = this.ids.indexOf(was); if (i < 0 || this.ids.indexOf(pid) >= 0) return; this.ids[i] = pid; if (this.calls.has(was)) { this.calls.set(pid, this.calls.get(was)); this.calls.delete(was); } this.pairs(); this.said++; this.turn++; }
  /** The number of this player in here: 0 to 7; -1: no room. */
  seat(pid) {
    let i = this.ids.indexOf(pid); if (i >= 0) return i; i = this.ids.indexOf(null); if (i < 0) for (let k = 0; k < SEATS; k++) if (!this.here[k]) { i = k; break; } if (i < 0) return -1;
    this.ids[i] = pid; for (const g of this.g) { g.told[i] = g.told.some((v) => v < 0) ? -TOLD : 0; g.face[i] = g.gps[i] = g.plain[i] = 0; } for (const r of this.r) r.face[i] = r.gps[i] = r.plain[i] = 0; this.turn++; return i;
  }
  /** Who could be in the picture: everybody in the match but me. */
  folk(pids) { let same = true, n = 0; for (let i = 0; i < SEATS; i++) { const on = this.ids[i] !== null && pids.has(this.ids[i]) ? 1 : 0; if (on !== this.here[i]) { this.here[i] = on; same = false; } } for (const p of pids) { n++; if (this.ids.indexOf(p) < 0) { const s = this.seat(p); if (s >= 0) this.here[s] = 1; same = false; } } this.count = n; if (!same) this.turn++; }

  find(id) { for (const r of this.r) if (r.id === id && id > 0) return r; return null; }
  /** Is another look at this one worth it now? */
  due(id, now) { const r = this.find(id); return !r || r.all < LOOKS || now - r.at >= GAP; }
  /** A look at the track `id`: f, its numbers (readCloth). */
  look(id, f, legs, now) {
    let r = this.find(id); if (!r) { r = this.r[0]; for (const o of this.r) if (o.at < r.at) r = o; r.id = id; r.n = r.all = 0; r.g = r.was = null; r.who = null; r.sure = r.how = 0; r.toldAt = now - 0.3; r.face.fill(0); r.gps.fill(0); r.plain.fill(0); }
    LOOK.m = f; LOOK.legs = legs; r.at = now; r.all++;
    if (r.n && (r.night !== this.night || apart(LOOK, r) > NEW)) { r.n = 0; r.was = r.g; }      // he has turned round, or the light has changed: the number is still his, so most likely the name is too
    if (!r.n) { r.m.fill(0); r.legs = legs; r.night = this.night; }
    r.n++; const k = 1 / Math.min(r.n, 4), e = r.legs ? k : 1; for (let i = 0; i < CHEST; i++) r.m[i] += (f[i] - r.m[i]) * k; if (legs) { for (let i = CHEST; i < NUMS; i++) r.m[i] += (f[i] - r.m[i]) * e; r.legs = true; }
    let best = null, low = Infinity, was = r.g && r.g.on && r.g.night === r.night ? apart(r, r.g) : Infinity; for (const g of this.g) if (g.on && g.night === r.night) { const d = apart(r, g); if (d < low) { low = d; best = g; } }
    if (was < NEW && was < low + 0.3) { best = r.g; low = was; }
    if (r.n < 2) { r.g = low < NEW ? best : null; this.chance(r); return r; }      // one look: whom it looks like, but nothing is learnt from it
    if (!best || low > NEW) best = this.found(r, now); r.g = best; r.was = null; best.n++; best.at = now; const q = 1 / Math.min(best.n + 2, 40), l = best.legs ? q : 1;
    for (let i = 0; i < CHEST; i++) best.m[i] += (r.m[i] - best.m[i]) * q; if (r.legs) { for (let i = CHEST; i < NUMS; i++) best.m[i] += (r.m[i] - best.m[i]) * l; best.legs = true; }
    for (const o of this.r) if (o !== r && o.id > 0 && o.at === now && o.n > 1 && o.g === best && apart(r, o) < TWIN) best.two = Math.min(9, best.two + 1);      // two people in one look, and both in this: it says of neither who he is
    this.add(best, r); this.join(best); this.turn++; this.chance(r); return r;
  }
  /** A new outfit: the one of record r. Whoever it looks nearly like is most likely the one who wears it, in another light; and whoever had this number a moment ago, from another side. */
  found(r, now) {
    let g = null; for (const o of this.g) if (!o.on) { g = o; break; } if (!g) { let low = Infinity; for (const o of this.g) { const v = o.n + (o.told.some((v) => v < 0) ? 1e4 : 0) + Math.max(0, 30 - now + o.at); if (v < low) { low = v; g = o; } } }
    const was = r.was && r.was.on && r.was !== g ? r.was : null, plain = was ? this.sureOf(was) : -1; g.on = false; F.fill(-AGAIN); let near = Infinity; for (const o of this.g) if (o.on) near = Math.min(near, o === was ? 0 : apart(r, o));
    for (const o of this.g) if (o.on) { const P = this.names(o), d = o === was ? 0 : (apart(r, o) - near) * LIKE; for (let p = 0; p < SEATS; p++) if (this.here[p]) F[p] = Math.max(F[p], Math.log(P[p] + 1e-3) - d); }
    let top = -AGAIN; for (let p = 0; p < SEATS; p++) top = Math.max(top, F[p]); const k = was ? 1 : near < 3.5 ? 0.5 : 0;
    g.on = true; g.m.set(r.m); g.legs = r.legs; g.night = r.night; g.n = 0; g.meant = -1; g.two = 0; g.seen = 0; g.seenAt = -99; g.told.fill(0); g.face.fill(0); g.gps.fill(0); g.plain.fill(0); for (let p = 0; p < SEATS; p++) g.face[p] = k * (F[p] - top); if (plain >= 0) g.plain[plain] = 1; return g;
  }
  /** What the phones have said while it was not known yet which outfit it is. */
  add(g, r) { for (let p = 0; p < SEATS; p++) { g.face[p] += r.face[p]; g.gps[p] += r.gps[p]; g.plain[p] = clamp(g.plain[p] + r.plain[p], -CAP, CAP); } r.face.fill(0); r.gps.fill(0); r.plain.fill(0); level(g.face, this.here, CAP); level(g.gps, this.here, CAP_GPS); }
  /** Two that have become alike are one; but not where a roll call has given them two names: friends in the same shirt are told apart by the phones. */
  join(a) {
    for (const b of this.g) if (b !== a && b.on && b.night === a.night && apart(a, b) < ALIKE) {
      let two = false, toldA = false, toldB = false; for (let p = 0; p < SEATS; p++) { if (a.told[p] < 0) toldA = true; if (b.told[p] < 0) toldB = true; } if (toldA && toldB) for (let p = 0; p < SEATS; p++) if (this.here[p] && (a.told[p] < 0) !== (b.told[p] < 0)) two = true; if (two) continue;
      for (let p = 0; p < SEATS; p++) { a.told[p] = Math.min(a.told[p], b.told[p]); a.face[p] += b.face[p]; a.gps[p] += b.gps[p]; a.plain[p] = Math.max(a.plain[p], b.plain[p]); } level(a.face, this.here, CAP); level(a.gps, this.here, CAP_GPS);
      a.n += b.n; a.two = Math.max(a.two, b.two); if (a.meant < 0) a.meant = b.meant; b.on = false; for (const r of this.r) if (r.g === b) r.g = a; return;
    }
  }
  /** The track `id` stands at x, z (metres from me). Was this outfit over there a moment ago, further off than anybody runs? Then two of us wear it. */
  stands(id, x, z, now) {
    const r = this.find(id), g = r && r.n > 1 && r.g && r.g.on ? r.g : null; if (!g) return;
    const dt = now - g.seenAt; if (g.seen !== id && dt < WHILE && Math.hypot(x - g.x, z - g.z) > NEAR_BY + RUNS * dt && apart(r, g) < TWIN) { g.two = Math.min(9, g.two + 1); this.turn++; }
    if (g.seen !== id || dt > 0) { g.seen = id; g.seenAt = now; g.x = x; g.z = z; }
  }
  /** What the phones say about the track `id` now, for each of us: face, by the compasses, and gps (logarithms), and plain: how much more that is than for anybody at all. tau: seconds of looking that count as one answer. */
  tell(id, face, gps, plain, tau, now) {
    const r = this.find(id); if (!r || now <= r.toldAt) return r; const dt = Math.min(1, now - r.toldAt), w = Math.min(1, dt / tau), to = r.g && r.n > 1 ? r.g : r; r.toldAt = now; let f = -Infinity, s = -Infinity;
    for (let p = 0; p < SEATS; p++) if (this.here[p]) { f = Math.max(f, face[p]); s = Math.max(s, gps[p]); } const keep = to === r ? 1 : Math.exp(-dt / FADE);
    for (let p = 0; p < SEATS; p++) if (this.here[p]) { to.face[p] = to.face[p] * keep + w * Math.max(-6, face[p] - f); to.gps[p] += w * Math.max(-6, gps[p] - s); to.plain[p] = clamp(to.plain[p] * keep + w * plain[p], -CAP, CAP); }
    if (to !== r) { level(to.face, this.here, CAP); level(to.gps, this.here, CAP_GPS); this.doubt(to); this.turn++; } this.chance(r); return r;
  }

  /** "Point at Ben", and Cara stood there: the two go by each other's names. One outfit alone may have a bad compass against it; where the phones say of both that they are the other one, the two names change round. */
  doubt(g) {
    const a = whose(g, this.here); if (a < 0) return;
    for (const h of this.g) {
      if (h === g || !h.on) continue; const b = whose(h, this.here); if (b < 0 || b === a) continue;
      const x = g.face[b] - g.face[a], y = h.face[a] - h.face[b]; if (x > EACH && y > EACH && x + y > SWAP) { this.change(a, b); return; }
    }
  }
  /** What a roll call has said of these two seats changes round, on this phone. */
  change(a, b) {
    const p = this.ids[a], q = this.ids[b], m = this.calls.get(p), n = this.calls.get(q); if (n) this.calls.set(p, n); else this.calls.delete(p); if (m) this.calls.set(q, m); else this.calls.delete(q);
    for (const g of this.g) if (g.on && told(g)) { let v = g.told[a]; g.told[a] = g.told[b]; g.told[b] = v; v = g.plain[a]; g.plain[a] = g.plain[b]; g.plain[b] = v; } this.pairs(); this.said++; this.turn++;
  }
  /** How likely is each of us this outfit, when everybody wears one? Every way to give out the names is weighed: an outfit may be nobody's, and a name may have a second one. */
  names(g) {
    if (g.done === this.turn) return g.is; g.done = this.turn; ON.length = 0; const P = g.is; for (const o of this.g) if (o.on) { if (o !== g) ON.push(o); if (this.shared(o)) ON.push(o); } let free = Math.exp(-NOBODY), again = Math.exp(-AGAIN), size = 1 << SEATS, all = 0;
    let from = A, to = B; from.fill(0); from[0] = 1;
    for (const o of ON) { const t = o.at > 0 && (o.n > 2 || told(o)); if (!t) continue; this.weights(o); to.fill(0); for (let m = 0; m < size; m++) { const v = from[m]; if (!(v > 1e-12)) continue; to[m] += v * free; for (let p = 0; p < SEATS; p++) if (W[p] > 0) { const b = 1 << p; if (m & b) to[m] += v * W[p] * again; else to[m | b] += v * W[p]; } } const x = from; from = to; to = x; }
    this.weights(g); P.fill(0); for (let m = 0; m < size; m++) { const v = from[m]; if (!(v > 1e-12)) continue; all += v * free; for (let p = 0; p < SEATS; p++) if (W[p] > 0) { const q = v * W[p] * (m & 1 << p ? again : 1); P[p] += q; all += q; } }
    for (let p = 0; p < SEATS; p++) P[p] /= all || 1; return P;
  }
  /** Do two of us wear it? Not where a roll call has shown it, and nobody is left whom none has: then the second one is a stranger. */
  shared(g) { if (!(g.two >= SHARED)) return false; if (told(g)) { for (let p = 0; p < SEATS; p++) if (this.here[p] && !this.calls.has(this.ids[p])) return true; return false; } return true; }
  /** ... of one outfit -> W. Two of us wear it: which of the two likeliest this one is, it does not say. */
  weights(g) { let top = -Infinity, next = -Infinity; const k = told(g) ? 1 : g.n / (g.n + HEARD); for (let p = 0; p < SEATS; p++) if (!this.here[p] && g.told[p] === 0 && told(g)) top = 0;      // whose it is, is not in the picture's reach: me, or somebody who has left
    for (let p = 0; p < SEATS; p++) if (this.here[p]) { const w = W[p] = g.told[p] + (g.face[p] + g.gps[p]) * k; if (w > top) { next = top; top = w; } else if (w > next) next = w; } if (this.shared(g) && next > -Infinity) { top = next; for (let p = 0; p < SEATS; p++) if (W[p] > top) W[p] = top; } for (let p = 0; p < SEATS; p++) W[p] = this.here[p] ? Math.exp(Math.max(-CAP, W[p] - top)) : 0; }
  /** ... and the track: by the outfits it can be -> r.dye, r.sure: the likeliest. */
  chance(r) {
    const d = r.dye; d.fill(0); let all = 0, low = Infinity; for (const g of this.g) if (g.on && g.night === r.night) low = Math.min(low, apart(r, g));
    if (low < NEW) for (const g of this.g) if (g.on && g.night === r.night) { const a = apart(r, g); if (a > low + 1) continue; const k = Math.exp(-SHARP * (a - low)), P = this.names(g); all += k; for (let p = 0; p < SEATS; p++) d[p] += k * P[p]; }
    for (let p = 0; p < SEATS; p++) if (this.twin[p] && this.here[p]) { let s = d[p], n = 1; for (let q = 0; q < SEATS; q++) if (this.here[q] && this.twin[p] & 1 << q) { s += d[q]; n++; } TWINS[p] = s / n; } for (let p = 0; p < SEATS; p++) if (this.twin[p] && this.here[p]) d[p] = TWINS[p];      // two who wore the same at the roll call: the clothes know them from everybody else, never one from the other
    r.sure = 0; if (all) for (let p = 0; p < SEATS; p++) { d[p] /= all; r.sure = Math.max(r.sure, d[p]); } r.how = all ? 1 : 0;
  }
  /** How likely is the track `id` each of us (by seat), or null: nothing is known. */
  of(id) { const r = this.find(id); return r && r.how ? r.dye : null; }

  /** A roll call: the one with this number is pid -> the numbers, for the others, or null: not seen well enough yet. */
  call(id, pid, now) { const r = this.find(id); if (!r || r.n < 2) return null; const list = [Array.from(r.m.subarray(0, r.legs ? NUMS : CHEST), (v) => Math.round(v * 10) + 0)]; if (r.night) list[0].push(1); this.named(pid, list, now); r.g = null; this.chance(r); return list; }
  /** The last name of a roll call is taken back: that outfit is nobody's any more, and what an earlier roll call said of pid (was: its lists, or undefined) counts again. */
  uncall(pid, was) { const s = this.ids.indexOf(pid); if (s < 0 || !this.calls.delete(pid)) return; for (const g of this.g) if (g.on && told(g) && g.told[s] === 0) { g.on = false; for (const r of this.r) if (r.g === g) r.g = null; } this.pairs(); this.said++; this.turn++; if (was) this.named(pid, was); }
  /** What a roll call, on this phone or another, says pid wears: up to three lists of whole numbers (cleanWear). It takes the place of what an earlier one said, and of what was learnt. */
  named(pid, list, now = 0) {
    const s = this.seat(pid); if (s < 0 || JSON.stringify(this.calls.get(pid)) === JSON.stringify(list)) return; this.calls.set(pid, list); this.pairs(); this.said++;
    for (const g of this.g) if (g.on && told(g) && g.told[s] === 0) { let other = false, same = false; for (const q of list) if (g.night === read(q)) { other = true; if (apart(LOOK, g) < ALIKE) same = true; } if (other && !same) { for (let p = 0; p < SEATS; p++) g.told[p] = p === s ? -TOLD : 0; if (!g.face.some((v) => v < -1)) g.on = false; } }
    for (const q of list) {
      const night = read(q);
      let g = null, low = ALIKE; for (const o of this.g) if (o.on && o.night === night && !(told(o) && o.told[s] < 0)) { const d = apart(LOOK, o); if (d < low) { low = d; g = o; } }
      if (!g) { const was = this.night; LOOK.night = night; g = this.found(LOOK, now); this.night = was; }
      g.n = Math.max(g.n, 6); g.at = Math.max(now, 1e-3); for (let p = 0; p < SEATS; p++) { g.told[p] = p === s ? 0 : -TOLD; g.face[p] = g.gps[p] = 0; } g.plain.fill(0); g.plain[s] = CAP;
    }
    this.turn++;
  }
  /** Is there a roll call for this player? */
  knows(pid) { return this.calls.has(pid); }
  /** ... or for everybody but him? Then he is the one who is left. */
  shown(pid) { if (this.calls.has(pid)) return true; let n = 0; for (let p = 0; p < SEATS; p++) if (this.here[p] && this.calls.has(this.ids[p])) n++; return n > 0 && n >= this.count - 1; }
  /** Does the track `id` look like one of these, whom a roll call has named? */
  alike(id, pids) { const r = this.find(id); if (r) for (const p of pids) for (const q of this.calls.get(p) || []) { const night = read(q); if (night === r.night && apart(LOOK, r) < TWIN) return true; } return false; }
  /** Two of those who have been called look alike to the phones -> [pid, pid] or null. */
  twins() { for (const p of this.calls.keys()) for (const q of this.calls.keys()) if (p !== q && this.same(p, q)) return [p, q]; return null; }
  /** Did these two wear the same at the roll call? Then clothes say nothing of which of the two it is. */
  same(p, q) { const i = this.ids.indexOf(p), k = this.ids.indexOf(q); return i >= 0 && k >= 0 && (this.twin[i] & 1 << k) > 0; }
  pairs() {
    this.twin.fill(0); for (const [p, l] of this.calls) for (const [q, m] of this.calls) if (p !== q && l.some((a) => m.some((b) => near(a, b)))) { const i = this.ids.indexOf(p), k = this.ids.indexOf(q); if (i >= 0 && k >= 0) this.twin[i] |= 1 << k; }
  }

  /** Whose outfit is this, for sure (his seat), or -1. */
  sureOf(g) { for (let p = 0; p < SEATS; p++) if (this.here[p] && g.plain[p] >= SURE_OF && g.n >= LOOKED) return p; return -1; }
  /** Nobody of us: every one of us has an outfit that is known for sure, and this person wears none of them. Two looks say so, not one. skip(seat): 1: that one could be meant all the same; 2: he stands somewhere else, whatever this one wears. */
  stranger(id, skip, more = 0) {
    const r = this.find(id); if (!r || r.n < 2 || !this.count) return false;
    for (let p = 0; p < SEATS; p++) if (this.here[p]) { const k = skip ? Number(skip(p)) : 0; if (k !== 2 && (k || !this.unlike(r, p, more))) return false; }
    return true;
  }
  /** Is this outfit his? After a roll call only what that has shown, and what I insisted on: compasses alone give nobody a second one (whoever stands beside him for a while would get his name). */
  his(g, p) { return told(g) ? g.told[p] === 0 && g.plain[p] > 0.5 : this.calls.has(this.ids[p]) ? g.meant === p : g.plain[p] > 0.5; }
  /** ... and by the same rule not this one of us. */
  unlike(r, p, more) {
    const legs = r.legs; let known = false;
    for (const g of this.g) if (g.on && g.night === r.night && this.his(g, p)) { if (g === r.g || apart(r, g) < (told(g) ? NEW : OTHER) + (legs ? 0 : CHEST_ONLY) + more) return false; if (g.plain[p] >= SURE_OF && g.n >= LOOKED) known = true; }
    return known;
  }
  /** Has this one an outfit that is known beyond doubt? */
  well(p) { for (const g of this.g) if (g.on && g.plain[p] >= WELL && g.n >= LOOKED && (!told(g) || g.told[p] === 0)) return true; return false; }
  /** Could the track `id` be this one, by what he has been seen in? Not seen well enough yet: yes. least: so much must speak for an outfit to be his (the camera shows him elsewhere: more). */
  could(id, p, least = 0.5) { const r = this.find(id); if (!r || r.n < 2) return true; for (const g of this.g) if (g.on && g.night === r.night && g.plain[p] > least && (!told(g) || g.told[p] === 0) && (g === r.g || apart(r, g) < NEW)) return true; return false; }
  /** Is the track `id` seen in an outfit that is known to be this one's, and that no roll call has given to somebody else? */
  wearer(id, p) { const r = this.find(id); return !!r && !!r.g && r.g.on && r.n > 1 && r.g.plain[p] >= SURE_OF && (!told(r.g) || r.g.told[p] === 0) && apart(r, r.g) < NEW; }
  /** How far is the track `id` from what a roll call has seen this one in? Infinity: there was none, or not in this light. */
  off(id, p) { const r = this.find(id), l = this.calls.get(this.ids[p]); let low = Infinity; if (l && r && r.n) for (const q of l) if (read(q) === r.night) low = Math.min(low, apart(LOOK, r)); return low; }
  /** Two in one picture: does the first wear what this one was seen in at the roll call, and the second something clearly else? Then that is him, and the second is not: whatever has been learnt of the second since. */
  rather(a, b, p) { for (let q = 0; q < SEATS; q++) if (this.here[q] && this.twin[p] & 1 << q) return false; const d = this.off(a, p); return d < NEW && this.off(b, p) > d + MARGIN; }
  /** He is one of us after all: whoever shoots at the same person again and again means it. */
  admit(id, pid) { const r = this.find(id), s = this.seat(pid); if (!r || !r.g || s < 0) return; r.g.plain[s] = CAP; r.g.face[s] = 0; r.g.meant = s; this.turn++; }
}
const LOOK = { m: null, legs: true, night: false }, NAMED = new Float64Array(NUMS);
function empty(o) { for (const k in o) { const v = o[k]; if (v instanceof Float64Array) v.fill(0); else if (typeof v === 'number') o[k] = k === 'at' || k === 'toldAt' || k === 'seenAt' ? -99 : k === 'meant' ? -1 : 0; } }
/** What the sums write on while they work. */
export const scraps = () => [LR, LB, LY, HALF, ALL, NAMED, W, F, TWINS, A, B];
/** One list of a roll call -> LOOK, and whether it was dark. */
function read(q) { const legs = q.length >= NUMS; NAMED.fill(0); for (let i = 0; i < (legs ? NUMS : CHEST); i++) NAMED[i] = q[i] / 10; LOOK.m = NAMED; LOOK.legs = legs; return q.length === CHEST + 1 || q.length === NUMS + 1; }
/** Two lists of roll calls that hardly differ. */
const near = (a, b) => between(a, b, a.length >= NUMS && b.length >= NUMS, 10) < TWIN;
const told = (g) => { for (let p = 0; p < SEATS; p++) if (g.told[p] < 0) return true; return false; };
/** Whose outfit is it by a roll call (his seat); -1: nobody's, or of somebody who is not in the match. */
function whose(g, here) { let s = -1, t = false; for (let p = 0; p < SEATS; p++) if (g.told[p] < 0) t = true; else if (here[p]) s = p; return t ? s : -1; }
function level(a, here, cap) { let top = -Infinity; for (let p = 0; p < SEATS; p++) if (here[p]) top = Math.max(top, a[p]); if (top > -Infinity) for (let p = 0; p < SEATS; p++) if (here[p]) a[p] = Math.max(-cap, a[p] - top); }

/** How much more likely (logarithm) does what they wear (dye: of()) make the player with the number `top` in here? Nothing known: 0. */
export const wears = (dye, top) => (dye && top >= 0 ? Math.log(4 * (dye[top] || 0) + 0.04) : 0);
/** The surer the clothes are, the less a place counts: metres that every phone may be wrong on top of what it says, up to BLURRED (sights.js, floor). */
export const BLURRED = 60;
export function blur(dye) { if (!dye) return 0; let m = 0; for (let p = 0; p < SEATS; p++) m = Math.max(m, dye[p]); return BLURRED * clamp((m - 0.6) / 0.3, 0, 1); }

/** The match I am in. */
export const Cloth = new Outfits();
