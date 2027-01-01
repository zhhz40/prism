// Prism Tag v2 — two lanes to one other phone (SPEC 6.1.1). No page, no wire of its own: net.js hands in the ways to send.
//   the sure lane   reliable and in order: every message of the game, numbered
//   the fast lane   nothing is sent twice, nothing waits: the host's snapshots, a guest's pose, and for as long as the other side
//                   has not confirmed them, copies of the newest messages of the sure lane, so that a lost packet does not
//                   hold up a shot
// Both ends must know this file: they agree with '#f1' over the sure lane, which older versions of the game ignore. Until
// then, and with them for good, everything goes as readable JSON over the one channel, as it always did.
// Frames of the two lanes are JSON lists:
//   ["r", number, mark, gate, message]                         a message on the sure lane
//   ["s", got, hears, copies, n, base, changes]                host: snapshot n as the difference to snapshot base (0 = all of it)
//   ["i", got, hears, copies, n, sent, newest snapshot, pose]  guest: its pose, sent at its own time `sent` (ms)
//   ["k", got, hears, copies]                                  either: just the news
// got: every sure message up to this number is handled. hears: 1 = the fast lane reaches me. copies: [[number, mark, gate, message], ...].
// mark: with the host's messages the snapshot they followed (events that leave between two: half a number more, for the first one does not know of them and the second one does), with a guest's the time it was sent. gate: a copy may be handled
// before ones that are still on their way, once all up to this number are: a shot does not wait for the one before it.
import { NET } from '../core/const.js';
import { take, give as giveSnap, diff, join, packMsg, openMsg, packPose, openPose } from './lean.js';

export const HELLO = '#f1';
const wide = /[^\x00-\x7f]/;
const enc = typeof TextEncoder === 'function' ? new TextEncoder() : null;
const bytes = (s) => (enc && wide.test(s) ? enc.encode(s).length : s.length);
/** Something about a message's journey, not part of the message: it is not listed among its fields. */
const tag = (msg, key, value) => Object.defineProperty(msg, key, { value, configurable: true });
/** Only this phone notes such things. What the other end sent under these names is thrown away: a guest that says its poses
 *  are old could not be hit otherwise. */
export function bare(msg) { delete msg.when; delete msg.old; delete msg.trip; return msg; }
/** Messages that may overtake each other: what a guest does in a fight, and the events of one. Those that lead from one
 *  state to the next (a new phase, a wave, an upgrade, a second chance on offer) never do. */
const LOOSE = new Set(['fire', 'swing', 'reload', 'swap', 'use']), STEPS = new Set(['wave', 'perk', 'chance']);
const loose = (m) => (m.t === 'ev' ? Array.isArray(m.e) && !m.e.some((e) => e && STEPS.has(e.k)) : LOOSE.has(m.t));
const count = (v) => Number.isSafeInteger(v) && v >= 0;

/** The host's snapshots, one numbered list for all guests: most of them build on the same one, so its difference is made once. */
export function createBook() {
  const kept = new Map(); let n = 0, made = new Map();
  return {
    get last() { return n; },
    /** The number this snapshot gets, or 0 when it has no short form. */
    add(msg) {
      const q = take(msg);
      if (!q) return 0;
      kept.set(++n, q); kept.delete(n - NET.keep); made = new Map();
      return n;
    },
    has: (k) => kept.has(k),
    /** The text of the newest snapshot as the difference to snapshot base. */
    text(base) {
      let t = made.get(base);
      if (t === undefined) { t = JSON.stringify(diff(base ? kept.get(base) : null, kept.get(n))); made.set(base, t); }
      return t;
    },
  };
}

/** The least of what was read in the last one or two windows. read(value, now) -> that. */
function createLow() {
  let low = Infinity, before = Infinity, turn = null;
  return (v, now) => {
    if (turn === null) turn = now;
    if (now - turn > NET.clockWindow) { before = low; low = Infinity; turn = now; }
    low = Math.min(low, v);
    return Math.min(low, before);
  };
}
/** Where the other phone's clock stands on mine, for messages that say when they were sent: the quickest of the last few
 *  seconds counts as "on time". read(sent, now, learn) -> when it was sent, in my time, never later than now. A phone that
 *  sleeps stops its clock: when several messages in a row are late by much, one after the other and not in a heap as after a
 *  hole in the line, that is what happened, and the quickest of those counts. */
export function createOffset() {
  let off = null, low = null, at = 0, born = 0, late = 0, lateAt = 0, lateLow = 0;
  const start = (d, now) => { off = d; low = createLow(); at = born = now; late = 0; };
  return {
    read(sent, now, learn) {
      const d = now - sent;
      if (off === null || (learn && d - off > NET.clockJump)) start(d, now);                                                         // new, or a long sleep
      else if (learn && d - off <= NET.clockLate) late = 0;
      else if (learn && (!late || now - lateAt > 0.01)) { late++; lateLow = late === 1 ? d : Math.min(lateLow, d); lateAt = now; if (late >= 5) start(lateLow, now); }
      if (learn) {
        const want = low(d, now), gap = want - off, most = (now - at) * (gap < 0 ? 0.1 : 0.03);
        off = Math.abs(gap) > 0.25 || now - born < 1.5 ? want : off + Math.max(-most, Math.min(most, gap)); at = now;
      }
      return Math.min(now, sent + off);
    },
  };
}

/** o = { host: is this the host's end, put(text, soft): send on the sure lane (soft: may be left out when it is busy),
 *  fling(text): send on the fast lane -> did it leave, give(msg): a message arrived (msg.when at the host: the moment on its
 *  own clock it was sent, msg.trip with a pose: how long the way to that guest and back is; msg.old at a guest: a newer
 *  snapshot came first; none is listed among the fields), book: the host's snapshots,
 *  clock(): seconds, open(): make the fast channel, the other side knows how to }. */
export function createLane({ host = false, put, fling, give, clock, book = null, open = null }) {
  const most = host ? NET.copiesDown : NET.copiesUp;
  let on, sure, gate, handled, early, owed, copies, fastAt, heard, saidAt, ackSnap, newest, floor, fullAt, held, posed, inAt, kept, offset, leftAt, trips, trip;
  function reset() {
    on = false; sure = 0; gate = 0; handled = 0; early = new Set(); owed = []; copies = 0;
    fastAt = -1e9; heard = false; saidAt = -1e9;                 // when the fast lane last brought something, does the other side hear it, when I last used it
    ackSnap = 0; newest = 0; floor = 0; fullAt = 0; held = false;  // host: newest snapshot the guest has, ... guest: newest one read, and the last one a sure message followed
    posed = 0; inAt = 0; kept = new Map(); offset = createOffset();
    leftAt = new Map(); trips = createLow(); trip = null;           // host: when each snapshot left for this guest, and from that the way there and back (s)
  }
  reset();
  const hears = () => (clock() - fastAt < NET.quiet ? 1 : 0);
  /** Over the fast lane; also over the sure one for as long as nobody has confirmed that the fast one gets through. */
  function out(text) {
    saidAt = clock();
    const left = text.length <= NET.packet * 2 && fling(text);
    if (!(left && heard && hears())) put(text, true);
  }
  /** Copies of the sure messages the other side has not confirmed, oldest first, as many as still fit. */
  function riders(room) {
    const now = clock(), list = [];
    for (const m of owed) {
      if (m.told >= most || now - m.at > 1 || m.size > room) continue;
      m.told++; room -= m.size + 1; list.push(m.text); copies++;
    }
    return '[' + list.join() + ']';
  }
  const news = (kind, room, rest = '') => `["${kind}",${handled},${hears()},${riders(room)}${rest}]`;
  function flush() {
    if (!held) return;
    held = false;
    const n = book.last, now = clock(), base = ackSnap && n - ackSnap < NET.keep && book.has(ackSnap) ? ackSnap : 0;
    let from = base, body = book.text(from);
    if (base && n - fullAt >= NET.fullEvery) { const all = book.text(0); fullAt = n; if (bytes(all) < NET.packet * 0.9) { from = 0; body = all; } }
    if (!from) fullAt = n;
    leftAt.set(n, now); for (const k of leftAt.keys()) if (k <= n - NET.keep) leftAt.delete(k);
    const room = NET.packet - bytes(body) - 40;
    out(news('s', room, `,${n},${from},${body}`));
    return now;
  }

  function deliver(m, at, fast) {
    const msg = openMsg(m);
    if (!msg) return;
    bare(msg);
    if (host) { if (count(at)) tag(msg, 'when', offset.read(at / 1000, clock(), false)); } else if (at < newest) tag(msg, 'old', true);      // a newer snapshot has told the outcome already
    else if (at > floor) floor = at;
    give(msg, fast);
  }
  /** A sure message, by either lane: each number counts once, and in order unless it is one that may overtake. */
  function sureIn(n, at, after, m, fast) {
    if (on) {
      if (n <= handled || early.has(n) || (n > handled + 1 && !(count(after) && after <= handled && early.size < 200))) return;
      if (n > handled + 1) early.add(n); else { handled = n; while (early.delete(handled + 1)) handled++; }
    }
    deliver(m, at, fast);
  }
  function ridersIn(list, fast, upTo = Infinity) {
    if (Array.isArray(list)) for (const c of list) if (Array.isArray(c) && count(c[0]) && c[1] < upTo) sureIn(c[0], c[1], c[2], c[3], fast);
  }
  function snapIn(a, fast) {
    const n = a[4], base = a[5];
    if (!count(n) || !count(base)) return;
    ridersIn(a[3], fast, n);
    if (n > newest) {
      const q = base ? kept.get(base) : null, got = base && !q ? null : join(q, a[6]);
      if (got) {
        newest = n; kept.set(n, got);
        for (const k of kept.keys()) if (k < base || k <= n - NET.keep) kept.delete(k);
        if (n >= floor) give(giveSnap(got), fast);
      }
    }
    ridersIn(a[3], fast);
  }
  function poseIn(a, fast) {
    const now = clock();
    if (count(a[6]) && a[6] > ackSnap && book && a[6] <= book.last) { ackSnap = a[6]; if (leftAt.has(ackSnap)) trip = trips(now - leftAt.get(ackSnap), now); }
    const when = count(a[5]) ? offset.read(a[5] / 1000, now, true) : now;
    ridersIn(a[3], fast);
    const m = count(a[4]) && a[4] > inAt ? openPose(a[7]) : null;
    if (m) { inAt = a[4]; tag(bare(m), 'when', when); if (trip !== null) tag(m, 'trip', trip); give(m, fast); }
    if (now - saidAt > 0.45) { saidAt = now; fling(news('k', 0)); }                                                               // between matches there are no snapshots to say it with
  }

  return {
    /** Both sides know the two lanes. */
    get on() { return on; },
    /** The fast lane carries what it is there for (what the tests and the lab page look at). */
    get fast() { return on && heard && !!hears(); },
    get stats() { return { on, fast: on && heard && !!hears(), sent: sure, got: handled, owed: owed.length, copies, newest, acked: ackSnap }; },
    /** A new wire: back to the beginning. The guest asks whether the other side knows the lanes. */
    start() { reset(); if (!host) put(HELLO, false); },
    /** '#f1'. The host answers it, and it always means: from here on, counted from one. */
    control() { reset(); if (host) put(HELLO, false); on = true; if (open) open(); },
    /** A message of the game. json: its short form as text, when the caller has it at hand. */
    send(msg, json = JSON.stringify(packMsg(msg))) {
      const n = ++sure; if (!loose(msg)) gate = n;
      const at = host ? book.last + (msg.t === 'ev' && !held ? 0.5 : 0) : Math.max(0, Math.round(clock() * 1000)), text = `[${n},${at},${gate === n ? n - 1 : gate},${json}]`;
      put(`["r",${text.slice(1)}`, false);
      const size = bytes(text);
      if (size <= NET.packet - 60) owed.push({ n, at: clock(), text, size, told: 0 });
      if (owed.length > 40) owed.shift();
      if (held) flush(); else if (!host && size <= NET.packet - 60) { saidAt = clock(); fling(news('k', NET.packet - 60)); }          // a shot does not wait for the next pose
    },
    /** host: the newest snapshot of the book. more: a message of the same tick follows and will take it along. */
    snap(more = false) { held = true; if (!more) flush(); },
    flush,
    /** guest: my pose. */
    pose(msg) { const text = `,${++posed},${Math.max(0, Math.round(clock() * 1000))},${newest},${JSON.stringify(packPose(msg))}`; out(news('i', NET.packet - text.length - 40, text)); },
    /** A frame that is a JSON list. fast: it came by the fast lane. */
    frame(a, fast) {
      if (fast) fastAt = clock();
      if (a[0] === 'r') { if (count(a[1])) sureIn(a[1], a[2], a[3], a[4], fast); return; }
      if (a[0] !== 's' && a[0] !== 'i' && a[0] !== 'k') return;
      if (on) { heard = a[2] === 1; if (count(a[1])) while (owed.length && owed[0].n <= a[1]) owed.shift(); }
      if (a[0] === 's') { if (!host) snapIn(a, fast); } else if (a[0] === 'i') { if (host) poseIn(a, fast); } else ridersIn(a[3], fast);
    },
  };
}
