// Real cover: when the network looks, and when it looks less. No page, no clock of its own; depth.js asks due() once a frame.
//   standing: 2 looks a second · walking, or turning to where nothing was looked at lately: 4 · a warm phone: half, a hot one: a quarter
//   the network works at most 40 % of the time (all the time in the three seconds of the floor look), one look at a time, never in the frame in which the person finder cuts out its picture
//   passes over the limit (route.js PASS_MAX), or a game that stutters only while the network works: one step down. Never up again before
//   the next match: going up and down is what a player would notice.
import { PASS_MAX } from './route.js';

/** The steps. 252 x 140 is not among them on purpose: in the checker's rooms it hid 9 times as many open soldiers as 322 x 182 did. */
export const STEPS = [{ w: 322, h: 182, slow: 1 }, { w: 322, h: 182, slow: 2 }, { w: 280, h: 154, slow: 2 }];
const STAND = 0.5, MOVE = 0.25, DUTY = 0.4, EASE = [1, 2, 4];               // s between looks; share of the time; longer gaps on a warm phone
const PASSES = 5, FAILS = 3;                                                // the middle one of this many passes counts; failures in a row that end it
const COLS = 36, ROWS = 3, WIDE = 2, OLD = 8;                               // directions of 10 degrees; a look covers this many to each side; s after which one is "not seen lately"
const STUTTER = 1.25, STUTTER_MS = 19, FRAMES = 60;                         // frames this much longer, and longer than this, over this many

/** limit: ms a pass may take, for tests (then a stutter counts for nothing either); else route.js knows. */
export function makePace(route, limit) {
  const seen = new Float64Array(COLS * ROWS).fill(-1e9), last = new Float64Array(PASSES), max = limit || PASS_MAX[route] || PASS_MAX.gpu;
  let next = 0, n = 0, fails = 0, busyMs = 0, busyN = 0, idleMs = 0, idleN = 0, hard = false;
  const col = (yaw) => ((Math.floor(yaw / 10) % COLS) + COLS) % COLS, row = (pitch) => (pitch < -25 ? 2 : pitch < 15 ? 1 : 0);
  const fresh = (now, s) => { const c = col(s.yaw), r = row(s.pitch) * COLS; for (let i = -WIDE; i <= WIDE; i++) if (now - seen[r + (c + i + COLS) % COLS] > OLD) return true; return false; };
  const clean = () => { n = 0; busyMs = busyN = idleMs = idleN = 0; };
  const down = (why) => { clean(); if (++p.step >= STEPS.length) { p.off = true; p.why = why; return; } p.w = STEPS[p.step].w; p.h = STEPS[p.step].h; };
  const middle = () => { const a = Array.from(last).sort((x, y) => x - y); return a[PASSES >> 1]; };
  const p = {
    step: 0, w: STEPS[0].w, h: STEPS[0].h, off: false, why: '', out: false, ms: 0, looks: 0,
    /** Look in this frame? s = { yaw, pitch (degrees), moving, sweep: the floor look, calm: 0..2, cut: the person finder cut its picture out in this frame }. */
    due(now, s) {
      if (p.off || p.out || s.cut || now < next) return false;
      return s.sweep || s.moving || now - p.at >= STAND * STEPS[p.step].slow * (EASE[s.calm] || 1) - 0.004 || fresh(now, s);
    },
    at: -1e9,
    sent(now, s) {
      p.out = true; p.at = now; p.looks++;
      const c = col(s.yaw), r = row(s.pitch) * COLS; for (let i = -WIDE; i <= WIDE; i++) seen[r + (c + i + COLS) % COLS] = now;
      hard = !!s.sweep; next = now + (hard ? MOVE - 0.004 : Math.max(MOVE * STEPS[p.step].slow * (EASE[s.calm] || 1) - 0.004, p.ms / 1000 / DUTY));
    },
    /** An answer came. ms: the network's own time. */
    done(now, ms) {
      p.out = false; fails = 0; p.ms = p.ms ? p.ms + (ms - p.ms) * 0.3 : ms; if (!hard) next = Math.max(next, p.at + ms / 1000 / DUTY);
      last[n++ % PASSES] = ms; if (n >= PASSES && middle() > max) down('slow');
    },
    failed(now) { p.out = false; next = now + 1; if (++fails >= FAILS) { p.off = true; p.why = 'error'; } },
    /** The length of every frame of the game, ms: is it the network that makes it stutter? */
    frame(dt) {
      if (limit || !(dt > 0 && dt < 250)) return;
      if (p.out) { busyMs += dt; busyN++; } else { idleMs += dt; idleN++; }
      if (busyN < FRAMES || idleN < FRAMES) return;
      const b = busyMs / busyN, i = idleMs / idleN; if (b > STUTTER_MS && b > i * STUTTER) down('slow'); else { busyMs *= 0.5; busyN *= 0.5; idleMs *= 0.5; idleN *= 0.5; }
    },
  };
  return p;
}
