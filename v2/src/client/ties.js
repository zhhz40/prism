// Prism Tag - whose phone is tied to mine, and where does that put them? (SPEC 13.25) Every phone says whom its camera has, at which bearing of its own gyro and how far (core/told.js). Out of his look at me and mine at him comes
// the turn between our two gyros (pair.js, one for every friend): without compass and GPS, to about two degrees. From then on his looks place him on my map, also behind my back, and my camera tells him from everybody else.
// A wrong name must not tie two phones: at once they are tied only where just the two of us play and one person stands there. Else the turn has to prove itself: every pair of one whom I see and one whom he sees would make one; a right
// one stays the same whoever walks and comes back again and again, a wrong one does not. A tie that turns out wrong is given up by itself. Sums only. What goes out is a direction and a distance; nothing is kept beyond the match.
import { G } from '../core/state.js';
import { spaceOf } from '../core/const.js';
import { AGE, NAMED, STILL, TELL, WHOLE, cleanLook } from '../core/told.js';
import { DEG, angDiff, clamp, wrap360 } from '../core/util.js';
import { Cloth } from './outfit.js';
import { makePair, SAY } from './pair.js';

const SPIN = 120, SMEAR = 0.03;       // degrees a second: a phone that is swung faster says nothing exact; seconds by which the time of a picture may be wrong
const ROUGH = 0.5;                    // how wrong the metres are (share) where the camera has only a piece of somebody
const WIDE = 60, TIMES = 0.7;         // degrees: two compasses further apart than that mean two people; and logarithm: two distances that differ by more than twice
const FITS = 9, SHARP = 12;           // squared error: under that it can be him; degrees: his place is known that well
const TIED = 6;                       // degrees: a turn known to that tells who is who better than any compass
const SAME = 4.5, NEED = 3, CLEAR = 2.5, ONCE = 2.4, CROWD = 3.5;      // degrees between looks that agree; logarithms: how likely a turn has to be; how much likelier than the next one; what it says that the same turn comes back; how much more is asked the more people play
const NORTH = 25, DOUBT = 3;          // degrees: two compasses are wrong by about that much together; and a logarithm: more than that they never say against a turn, for some are wrong by any number
const ENOUGH = 8, MOST = 14;          // what counts at most for the turn we have, and for another one
const OTHER = 12, HELD = 10, STAYS = 3, GONE = 5;     // degrees: he or I have another direction now; so many looks over so many seconds at somebody who fits him while nothing speaks for the turn we have, or so many of his at me without anybody there: then it is given up
const FEW = 9, PAST = 8;
const MANY = 4;                       // with so many friends beside me nobody is tied before a roll call: measured in whole matches, they were tied 0.5 to 7 % of the time, and up to 31 (four of them) and 28 to 72 (five) of 100 such ties were wrong

/** One phone's view of it. g: the state of the game (G; tests have several phones). known: has a roll call been held? */
export function makeTies(g, known = () => true) {
  let had = new WeakMap(), marks = new WeakMap(), lag = Infinity, born = Math.floor(Math.random() * 1000), gaps = 0, swing = 0, turn = 0, sawAt = -1, tellAt = -9, stillAt = -9;
  const ONE = [null], AT = { x: 0, z: 0 }, THEN = { deg: 0, m: 0 }, ready = () => g.world === 'ar' && !!g.pose && g.pose.ok !== false && Number.isFinite(g.pose.turn);
  const list = () => { const p = g.pose; if (p.others && p.others.length) return p.others; ONE[0] = p.found; return p.found ? ONE : NONE; };
  const real = (v) => !(v.bot > 0) && !v.isMe && v.id !== g.meId && !v.away;
  /** What my compass has in degrees of my gyro: so much more. */
  const shift = () => angDiff(g.pose.turn, g.pose.yaw);
  const memo = (v) => { let r = had.get(v); if (!r) had.set(v, r = { pair: makePair(), at: -1, past: Array.from({ length: PAST }, () => ({ t: -99, x: 0, z: 0 })), n: 0, votes: Array.from({ length: FEW }, () => ({ k: null, id: 0, no: 0, turn: 0, n: 0, t0: 0, t: -99, from: 0, lo: 0, hi: 0, has: 0, odd: 0 })), turns: Array.from({ length: FEW }, () => ({ turn: 0, n: 0, t: -99, i: 0, p: new Float64Array(8) })), born: -1, north: null, was: -1,
    mine: -99, his: -99, both: -99, none: 0, noneAt: 0, tied: false, doubt: false, tie: { yaw: 0, dist: 0, aside: 0, along: 0, dir: null }, place: { at: 0, x: 0, z: 0, off: 0 } }); return r; };
  const stride = (v) => { const s = Math.sqrt(spaceOf(g.set).fight) / 4, a = g.pose.moving === false ? 0.05 : s, b = v.still ? 0.05 : s; return Math.sqrt((a * a + b * b) / 2); };
  const most = () => spaceOf(g.set).fight;
  /** His place as it was at t is as old as that now. */
  function until(v, r, t) { if (r.at >= 0) r.pair.tick(t - r.at, stride(v), most()); r.at = Math.max(r.at, t); }
  /** The turn was wrong, or is another one now. */
  function loosen(r, doubt, keep = false) { r.pair.loose(); r.tied = false; r.doubt = doubt; r.both = -99; r.none = 0; if (!keep) forget(r); }
  const forget = (r) => { for (const h of r.votes) h.n = h.has = h.odd = 0; for (const c of r.turns) c.n = 0; };

  /** My camera has him there: degrees of my gyro. */
  function have(v, r, t, deg, m, sd, sm) {
    until(v, r, t); if (!r.pair.look(deg, m, sd, sm)) return false; const w = r.pair.where(), e = r.past[r.n++ % PAST]; e.t = t; e.x = w.x; e.z = w.z; r.mine = t; return true;
  }
  /** Where I had him at the time t, less where I have him now -> AT. Nothing known of then: he has not moved. */
  function then(r, t) {
    let a = null, b = null; for (const e of r.past) { if (e.t < t - 0.8 || e.t > t + 0.8) continue; if (e.t <= t) { if (!a || e.t > a.t) a = e; } else if (!b || e.t < b.t) b = e; }
    AT.x = AT.z = 0; if (!a && !b) return; if (!a || !b) { if (!b && t > r.at - 0.05) return; a = a || b; b = b || a; } const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0, w = r.pair.where(); AT.x = a.x + (b.x - a.x) * f - w.x; AT.z = a.z + (b.z - a.z) * f - w.z;
  }
  /** Whoever says he has me at `deg` (his gyro, `m` metres), can he be the one whom my camera has as `k`? Both distances, and both compasses. */
  const size = (k, m, whole) => Math.abs(Math.log(k.m / m)) < (k.whole && whole ? TIMES : 2 * TIMES);
  const meets = (k, r, deg, m, whole) => size(k, m, whole) && (r.north === null || g.pose.heading === null || g.pose.heading === undefined || Math.abs(angDiff(deg + r.north + 180, k.deg - shift())) < WIDE);
  /** Who is it that my camera has as k? -> k.who (the player, or null) and k.sure. named, guess: what the rest of the game says to that (whereis.js). */
  function name(k, named, guess, alone) {
    let n = 0, only = null, best = null, low = Infinity, next = Infinity; k.who = null; k.sure = false; k.by = named; k.on = named ? (guess ? 0.8 : 2) : 0;
    for (const v of g.players.values()) { if (!real(v)) continue; n++; only = v; const r = memo(v); if (!r.tied) continue; until(v, r, k.at); const e = r.pair.misfit(k.deg, k.m, false, k.sd, k.sm); if (e >= FITS) { if (v === named) named = null; continue; } if (r.pair.where().aside > SHARP) continue; if (e < low) { next = low; low = e; best = v; } else if (e < next) next = e; }
    if (best) { if (next > low + 4) { k.who = best; k.sure = !named || named === best || guess; } return; }
    if (n === 1 && (alone || named)) { k.by = only; k.on = alone ? 1 : 0.5; }      // with one friend in the match whoever stands under my dot has his name
    if (n === 1) { const r = memo(only); if (r.tied) { const e = r.pair.misfit(k.deg, k.m, false, k.sd, k.sm); if (e < FITS) { k.who = only; k.sure = alone; } else if (k.at - r.his > 2) { k.who = only; k.sure = alone; } } else if (alone || named === only) { k.who = only; k.sure = alone; } return; }      // his own looks have him elsewhere: this one is a passer-by
    if (named) { k.who = named; k.sure = !guess; }
  }
  /** From now on my phone and his are tied: this one is him, and he has me there. What my camera has had of him in the last second tells where he was at that moment. */
  function bind(v, r, k, t, deg, m, sm) {
    r.pair.clear(); r.at = -1; for (const e of r.past) e.t = -99; for (let i = 0; i < PAST; i++) { const e = k.past[(k.n + i) % PAST]; if (e.t > k.at - 1.5) have(v, r, e.t, e.deg, e.m, k.sd, k.sm); }
    then(r, t); if (!r.pair.seen(deg, m, SAY.look, sm, AT.x, AT.z)) { r.tied = false; return false; } r.tied = true; r.doubt = false; r.his = r.both = t; return true;
  }
  /** Where my camera had the one it has as k at the time t -> THEN; false: it did not. */
  function was(k, t) {
    let a = null, b = null; for (const e of k.past) { if (e.t <= t) { if (!a || e.t > a.t) a = e; } else if (!b || e.t < b.t) b = e; } if (a && t - a.t > (b ? 0.8 : 0.3)) a = null; if (b && b.t - t > (a ? 0.8 : 0.3)) b = null; if (!a && !b) return false; a = a || b; b = b || a;
    const f = b.t > a.t ? (t - a.t) / (b.t - a.t) : 0; THEN.deg = wrap360(a.deg + angDiff(b.deg, a.deg) * f); THEN.m = a.m + (b.m - a.m) * f; return true;
  }
  /** He has somebody there, me or whom he does not know (`no`: his own number of them), and it is not known, or does not fit, which way his zero is. Whom of those in my picture can he be? Every pair of one whom I see and one whom
   *  he sees is tried: the turn it makes has to stay the same, look after look, and two looks that do not fit end it. The further I saw him walk meanwhile the more that says, and so does every other time that the same turn comes
   *  back, and a name. All of it is added up for each turn, as logarithms of how much more likely it is the right one; it has to stand well above everything else that could be. */
  function match(v, r, t, deg, m, whole, no, sure) {
    const sm = whole ? SAY.size : ROUGH, name = typeof no === 'string'; let n = 0, only = null;
    for (const o of list()) {
      const k = marks.get(o); if (!k || k.id !== o.id || (k.sure && k.who && k.who !== v) || !was(k, t) || !size(k, m, whole)) continue; if (meets(k, r, deg, m, whole)) { n++; only = k; }
      const at = THEN.deg, a = wrap360(at + 180 - deg); let h = null, old = r.votes[0]; for (const e of r.votes) { if (e.n && e.id === k.id && e.no === no) h = e; if (e.t < old.t) old = e; }
      const off = h ? angDiff(a, h.turn) : 0; if (h && Math.abs(off) > SAME && ++h.odd < 2 && t - h.t < 2) { h.t = t; continue; }
      if (!h || h.odd > 1 || t - h.t > 3) { if (h && h.has && h.odd > 1) add(r, h.turn, -h.has, t, 999, 999); h = h || old; h.k = k; h.id = k.id; h.no = no; h.turn = a; h.n = 1; h.has = h.odd = 0; h.t0 = h.t = t; h.from = at; h.lo = h.hi = 0; continue; }
      if (t - h.t < 0.1) continue; h.odd = 0; h.n++; h.turn = wrap360(h.turn + off / Math.min(h.n, 8)); h.t = t; const d = angDiff(at, h.from); h.lo = Math.min(h.lo, d); h.hi = Math.max(h.hi, d); if (h.n < 3) continue;
      const way = h.n >= 5 && t - h.t0 > 0.7 ? Math.min(4.5, 0.295 * (h.hi - h.lo) ** 0.7) : 0.3, says = way + (k.by === v ? k.on : k.by ? -1 : 0) + (name ? (sure ? 2 : 0.8) : 0) + 0.5 - 0.5 * (Math.log(THEN.m / m) / 0.3) ** 2;
      if (says > h.has + 0.1) { if (add(r, h.turn, says - h.has, t, h.has ? 999 : at, deg)) h.has = says; }
    }
    let folk = 0; for (const w of g.players.values()) if (real(w)) folk++; if (folk === 1 && n === 1 && sure && !r.doubt && !r.tied && bind(v, r, only, t, deg, m, sm)) { add(r, r.pair.where().turn, NEED, t, 999, 999); return; }
    const now = r.tied ? r.pair.where().turn : null; let top = null, high = -9, next = -9, own = 0;
    for (const c of r.turns) { if (!(c.n > 0)) continue; const l = Math.min(c.n, MOST) + likes(r, c.turn); if (now !== null && Math.abs(angDiff(c.turn, now)) < 2 * SAME) { c.turn = wrap360(now); c.n = Math.min(c.n, ENOUGH); own = Math.max(own, l); continue; } if (l > high) { next = high; high = l; top = c; } else if (l > next) next = l; }
    if (r.tied) for (const h of r.votes) if (h.t === t && h.n >= HELD && !h.odd && name && sure && t - h.t0 > STAYS && r.both < h.t0 && own < h.has + CLEAR && Math.abs(angDiff(h.turn, now)) > 2 * SAME) { loosen(r, true, true); return; }
    if (folk >= MANY && !known()) return;
    if (!top || high < NEED + ONCE + CROWD * Math.log(folk) || high - next < CLEAR || (r.tied && high - own < CLEAR)) return;
    for (const h of r.votes) if (h.n >= 3 && h.t === t && !h.odd && Math.abs(angDiff(h.turn, top.turn)) < SAME) { if (r.tied) for (const c of r.turns) if (c !== top) c.n = 0; bind(v, r, h.k, t, deg, m, sm); return; }
  }
  /** He has me, so nothing stands between us; he has to stand near my dot, and my camera has nobody there, look after look: then it is the turn that is wrong. */
  function nobody(r, t) {
    const p = g.pose, w = r.pair.where(); if (p.seen !== false || p.dark === true || p.blind || swing > SPIN / 2 || w.dist > 12 || w.aside > 5 || Math.abs(angDiff(w.yaw, p.turn)) > 7) { if (t - r.noneAt > 2) r.none = 0; return false; }
    for (const o of list()) if (sawAt - o.at < 0.6) { const k = marks.get(o); if (k && Math.abs(angDiff(k.deg, w.yaw)) < 15) { r.none = 0; return false; } } if (r.none === 0) r.noneAt = t; return ++r.none > GONE && t - r.noneAt > 1.5;
  }
  /** What both compasses say to this turn. */
  const likes = (r, a) => (r.north === null || g.pose.heading === null || g.pose.heading === undefined ? 0 : Math.max(-DOUBT, 0.6 - 0.5 * (angDiff(a, r.north + shift()) / NORTH) ** 2));
  /** So much speaks for the turn `a`, or no longer (n below 0). at, deg: how he and I stood when somebody new came into it (999: the same as before): the same turn once more, out of other directions, says ONCE more; out of the
   *  same ones nothing new, for two who stand still and are not the right ones come back to the same wrong turn as well -> false. */
  function add(r, a, n, t, at, deg) {
    let c = null, old = r.turns[0]; for (const e of r.turns) { if (e.n > 0 && Math.abs(angDiff(a, e.turn)) < 1.5 * SAME && (!c || Math.abs(angDiff(a, e.turn)) < Math.abs(angDiff(a, c.turn)))) c = e; if (e.n < old.n || (e.n === old.n && e.t < old.t)) old = e; }
    if (n < 0) { if (c) c.n += n; return true; } const first = !c; if (first) { c = old; c.turn = a; c.n = 0; c.p.fill(999); }
    if (at < 999) { for (let i = 0; i < c.p.length; i += 2) if (Math.abs(angDiff(at, c.p[i])) < OTHER && Math.abs(angDiff(deg, c.p[i + 1])) < OTHER && c.p[i] < 999) return false; c.i = (c.i + 2) % c.p.length; c.p[c.i] = at; c.p[c.i + 1] = deg; n += ONCE; }
    c.turn = wrap360(c.turn + angDiff(a, c.turn) * n / (c.n + n)); c.n += n; c.t = t; return true;
  }

  return {
    /** A new match, or my gyro has started anew: nothing of it is known any more, and the others are told that my degrees are others. */
    clear() { had = new WeakMap(); marks = new WeakMap(); lag = Infinity; born = (born + 1 + Math.floor(Math.random() * 900)) % 1000; sawAt = -1; tellAt = stillAt = -9; gaps = (g.pose && g.pose.gaps) || 0; },

    /** Every frame, after the one under the dot has a name. whose(o): who the rest of the game says it is, or null; guess(v, o): is that name only a guess? */
    see(now, whose, guess) {
      if (!ready()) return; const p = g.pose; if ((p.gaps || 0) !== gaps) this.clear();
      const dt = now - sawAt; if (sawAt >= 0 && dt > 0) swing = Math.max(Math.abs(angDiff(p.turn, turn)) / Math.max(dt, 0.008), swing * Math.exp(-dt / 0.15)); sawAt = now; turn = p.turn;
      const l = list(); let here = 0; for (const o of l) if (now - o.at < 1) here++;
      for (const o of l) {
        let k = marks.get(o); if (!k) marks.set(o, k = { past: Array.from({ length: PAST }, () => ({ t: -99, deg: 0, m: 0 })), n: 0, id: 0, at: -99, told: -99, by: null, on: 0, who: null, sure: false, deg: 0, m: 0, sd: 0, sm: 0, whole: false }); if (k.id !== o.id) { k.id = o.id; k.told = -99; k.at = -99; for (const e of k.past) e.t = -99; } if (!(o.at > k.at) || now - o.at > 1) continue;
        k.at = o.at; if (swing > SPIN) { k.told = Math.max(k.told, o.at); continue; } const part = o.m > 0 ? Number(o.part) || 0 : 2;
        k.deg = wrap360(o.yaw + shift()); k.m = clamp(Number(o.m) || Number(o.away) || 3, 0.3, 250); k.whole = part < 0.5; k.sm = k.whole ? SAY.size : ROUGH; k.sd = SAY.look + SMEAR * swing; const e = k.past[k.n++ % PAST]; e.t = k.at; e.deg = k.deg; e.m = k.m;
        const v = whose(o); name(k, v, !!v && guess(v, o), here < 2); const w = k.who, r = w && memo(w);
        if (w && (k.sure || (r.tied && r.pair.misfit(k.deg, k.m, false, k.sd, k.sm) < FITS)) && !have(w, r, k.at, k.deg, k.m, k.sd, k.sm)) { k.who = null; k.sure = false; }
      }
    },

    /** My next word about whom I see, for my pose message (core/told.js), or null: nothing new, or it is not time yet. Everybody in the picture in turn. */
    look(now) {
      if (!ready() || now - tellAt < TELL) return null; let k = null; for (const o of list()) { const e = marks.get(o); if (e && e.id === o.id && e.at > e.told && (now - e.at) * 1000 < AGE && (!k || e.told < k.told)) k = e; }
      if (!k) return null; k.told = k.at; tellAt = now; const p = g.pose, l = [k.who ? k.who.id : k.id % 100, Math.round(k.deg) % 360, clamp(Math.round(k.m * 10), 3, 2500), (k.who && k.sure ? NAMED : 0) + (k.whole ? WHOLE : 0), clamp(Math.round((now - k.at) * 1000), 0, AGE), born];
      if (p.heading !== null && p.heading !== undefined) l.push(Math.round(-shift())); return l;
    },
    /** Do I say now that I stand still? Twice a second for as long as it is so. */
    still(now) { if (!ready() || g.pose.moving !== false || now - stillAt < STILL) return false; stillAt = now; return true; },

    /** A snapshot of the time `at` (ms of the match) has come now: how far are the two clocks apart? */
    clock(at, now) { if (Number.isFinite(at) && at > 0) lag = Math.min(lag + 0.002, now - at / 1000); },
    /** His phone says whom it has (the row of a snapshot). */
    hear(v, l, now) {
      if (!ready() || !real(v) || lag === Infinity) return; const o = cleanLook(l, 1e9); if (!o) return; const r = memo(v), t = Math.min(now, o[4] / 1000 + lag); if (o[4] === r.was || now - t > 2) return; r.was = o[4];
      if (o[5] !== r.born) { if (r.born >= 0) loosen(r, false); r.born = o[5]; } r.north = o.length > 6 ? o[6] : null; const name = typeof o[0] === 'string'; if (name && o[0] !== g.meId) return;
      const deg = o[1], m = o[2] / 10, whole = (o[3] & WHOLE) > 0, sure = name && (o[3] & NAMED) > 0, sm = whole ? SAY.size : ROUGH;
      if (r.tied) {
        until(v, r, t); then(r, t); const e = r.pair.misfit(deg, m, true, SAY.look, sm, AT.x, AT.z);
        if ((sure || (e < FITS && r.pair.where().aside < SHARP)) && r.pair.seen(deg, m, SAY.look, sm, AT.x, AT.z)) { r.his = t; if (Math.abs(t - r.mine) < 0.8) { r.both = t; r.none = 0; } else if (sure && nobody(r, t)) { let c = null; for (const e of r.turns) if (e.n > 0 && Math.abs(angDiff(e.turn, r.pair.where().turn)) < 2 * SAME) c = e; if (c) c.n -= 4; loosen(r, true, true); } }
        else if (r.pair.where().turn === null) loosen(r, true);
      }
      match(v, r, t, deg, m, whole, o[0], sure);
    },

    /** Where his looks at me and mine at him have put him: { at: when that was, x, z: metres from me, as my phone points (G.pose.yaw); off: one sigma, one axis }, or null. */
    place(v) { const r = had.get(v); if (!r || !r.tied || !ready()) return null; const w = r.pair.where(), a = (w.yaw - shift()) * DEG, o = r.place; o.at = Math.max(r.his, r.mine); o.x = Math.sin(a) * w.dist; o.z = -Math.cos(a) * w.dist; o.off = w.off; return o; },
    /** What the tie says to who he is: he has to be that way (degrees, as my phone points) and so far, each with its error; null: it says less than a compass. dir: whom is it asked about? For whoever has no compass to ask with (sights.js). */
    of(v, now, dir = null) { const r = had.get(v); if (!r || !r.tied || !ready()) return null; const w = r.pair.where(now - r.at, stride(v), most()); if (w.turnOff > TIED) return null; const o = r.tie; o.yaw = wrap360(w.yaw - shift()); o.dist = w.dist; o.aside = w.aside; o.along = w.along; o.dir = dir; return o; },
    /** His phone points at `yaw` by his own compass: which way is that on mine? null: not known. */
    points(v, yaw) { const r = had.get(v), t = r && r.tied && r.north !== null && ready() ? r.pair.where() : null; return t && t.turnOff < 2 * TIED ? wrap360(yaw - r.north + t.turn - shift()) : null; },
    /** Tests. */
    state(v) { const r = had.get(v), w = r && r.pair.where(); return { tied: !!r && r.tied, doubt: !!r && r.doubt, born, lag, where: w && { ...w }, his: r ? r.his : -99, mine: r ? r.mine : -99 }; },
  };
}
const NONE = [];
export const Ties = makeTies(G, () => Cloth.calls.size > 0);
