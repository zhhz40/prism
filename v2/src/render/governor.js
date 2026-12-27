// Keeps play smooth (SPEC 14.13). Pure logic, no three.js, no page: feed it every frame time and it says how sharp the
// picture may be (`tier`), how many frames a second to aim for (`rate`) and how warm the phone is getting (`heat`).
// One thing changes at a time: down quickly, resolution first, then effects, 30 frames a second last; up slowly, and a
// step up that did not hold is not tried over and over.
import { clamp } from '../core/util.js';

/** Quality ladder, best first: [share of the pixel ratio this phone may use, R.quality]. */
export const LADDER = [[1, 2], [0.86, 2], [0.74, 2], [0.74, 1], [0.62, 1], [0.62, 0], [0.5, 0]];
/** Pixel ratio cap by GPU class: a phone screen has far more pixels than a moving picture needs. */
export const PR_CAP = { high: 2, mid: 1.6, low: 1.25 };
const PR_MIN = 0.7;

/** What the graphics chip is worth: 'high' | 'mid' | 'low'. name = the unmasked renderer string ('' = hidden). Safari
 *  always says "Apple GPU"; every iPhone that runs a current Safari is at least a fast mid-range Android phone. */
export function gpuClass(name, cores = 4, mem = 4, mobile = true) {
  const n = String(name || ''), num = (re) => { const m = re.exec(n); return m ? +m[1] : 0; };
  if (/swiftshader|llvmpipe|software|basic render/i.test(n)) return 'low';
  if (/apple/i.test(n)) return 'high';
  const adreno = num(/adreno\D*(\d{3})/i);
  if (adreno) return adreno >= 800 || (adreno >= 730 && adreno < 800) || adreno === 690 ? 'high' : adreno >= 640 ? 'mid' : 'low';
  const mali = num(/mali-g(\d{2,3})/i) || num(/immortalis-g(\d{2,3})/i);
  if (mali) return mali >= 710 ? 'high' : mali >= 610 || (mali >= 76 && mali < 100) ? 'mid' : 'low';
  const xclipse = num(/xclipse\D*(\d{3})/i);
  if (xclipse) return xclipse >= 900 ? 'high' : 'mid';
  if (/mali|powervr|videocore|adreno/i.test(n)) return 'low';
  if (!mobile) return 'high';
  return cores <= 4 || mem <= 3 ? 'low' : mem >= 8 ? 'high' : 'mid';
}
/** The ladder of one device: [pixel ratio, quality] a tier, best first. mode: the quality setting. */
export function ladderFor(dpr, cls, mode) {
  const base = Math.min(dpr || 1, PR_CAP[cls] || 2), floor = Math.min(base, PR_MIN);
  if (mode === 'high') return [[Math.min(dpr || 1, 2), 2]];
  if (mode === 'low') return [[Math.min(base, Math.max(1, base * 0.62)), 0], [Math.max(floor, base * 0.5), 0]];
  return LADDER.map(([k, q]) => [Math.max(floor, base * k), q]);
}

const RATES = [30, 60, 72, 90, 120, 144];
const HOT = 1.22, COOL = 1.08, BLOCK = 10, BLOCKS = 5;   // heat: the work of a frame this much above its best block of ten seconds, once it has seen this many
const NEAR = 1.45;                                       // a frame this many periods long came late
// A browser that gives the page 30 pictures a second and no more (an iPhone in Low Power Mode does, and some phones that are saving) looks like a phone that
// is too slow for 60, and is the opposite: fewer pixels change nothing there. Its beats need not come evenly either (17 ms, 50 ms, 17 ms ...), only their MEAN is 30 a second.
// What tells the two apart is a frame that is left out of the drawing. A phone that was too slow has its next beat at once (17 ms); a browser that holds the page takes as long as
// after a frame that was drawn. In uneven beats a short one says little by itself: each answer is weighed against how often a long beat came at that place in the beats just before.
const HELD = [30.5, 37], GONE = 24, WORSE = 41;          // ms: the mean of the beats that raise the question; longer than this is a long beat; from here on it is no hold
const ODD = 0.06, SURE = 6, CLEAR = -4;                  // how often a slow phone has a long beat although nothing was drawn (other work in the page); the odds (logarithm) at which it is the browser | the phone
const DOUBT = 1.2, OPEN = 60;                            // s it may look like it without being asked; beats a question stays open
const AGAIN = [2, 4, 8, 16, 32, 60], CHECK = [4, 12, 40, 120];      // s until it is asked again: after the answer that it is the phone (longer every time), and, held, whether that is still so
// A held page may lose beats all the same: the chip is a little too slow even for 30, or something else in the page takes its time. A tenth of them lost is no bad second and no good one, and it is 26 uneven pictures
// instead of 30. So while it is held they are counted over a longer time: a step is taken, and it has to show what it helped. Fewer pixels make a frame of a slow chip shorter by a sixth; where they do not, the pixels come back.
const LOST = 0.06, MUCH = 0.25, COUNT = 6, MOST = 20, SIXTH = 0.82;   // share of the beats of an even 30 that may be lost, and so many that it is plain sooner; s until that is judged, and what counts at most; a frame of a slow chip after a step
const sorted = (l) => l.slice().sort((a, b) => a - b);
/** The mean without the longest tenth. The clock of an iPhone ticks in whole milliseconds: a middle one of those hops from 3 to 4 for nothing, the mean does not. */
const usual = (l) => { const n = Math.ceil(l.length * 0.9), s = sorted(l); let t = 0; for (let i = 0; i < n; i++) t += s[i]; return n ? t / n : 0; };
const mid = (l) => (l.length ? sorted(l)[l.length >> 1] : 0);

/** opts: tiers (how many), qualities [per tier], start, lo, hi, frozen, tries (failed steps up before one is given up), asks (frozen: find out all the same
 *  whether the browser holds the page at 30, for the phone check; it changes nothing).
 *  pass(t)               every animation frame, t in ms: false = leave this one out (that is how 30 stays an even 30)
 *  sample(ms, now, work) every drawn frame: its length, the clock in seconds, the script's share of it (ms, optional).
 *                        Returns '' or what changed: 'tier' | 'rate' | 'heat'
 *  most, spare           set by who gives way (order.js): how far heat may count; spare() is asked before the last effects or half the
 *                        frames go, and true means: something else went instead ('spare')
 *  settle(now, secs)     something else happened (a phase, a resize): look again after so many seconds
 *  capped, unsure        the browser holds the page at 30 | it looks like it and is not known yet: nobody is to judge by these frames, and no step is taken until it is
 *  wide                  a frame was left out for the question right before this one: its length says nothing
 *  busy                  set by who knows (order.js): something else fills the chip in this frame, so its beats answer nothing
 *  comes                 frames a second the browser hands out, drawn or not
 *  halve(now)            half the frames, evenly, where that is still 60 a second or more: true = done. top: not above this rate until order.js takes it back */
export function makeGovernor(opts = {}) {
  const Q = opts.qualities || LADDER.map((l) => l[1]), last = (opts.hi === undefined ? Q.length - 1 : opts.hi);
  const raw = new Float64Array(48), tries = opts.tries || 1;
  let rawN = 0, rawAt = 0, drawnAt = 0, win = [], works = [], span = 0;
  let bad = 0, good = 0, hold = 0, upWait = 10, up = null, changedAt = -99;
  let block = [], blockSpan = 0, blocks = [], heatAt = 0;
  const free = new Uint8Array(48);                                     // beside raw: the frame before this beat was left out
  let ask = null, askFrom = 0, asks = 0, since = -99, likeAt = -99, told = '', left = false, probed = false, due = null, before = null, then = 0, was = null;
  const near = (m) => m > HELD[0] && m < HELD[1];
  const beat = (n) => { n = Math.min(n, rawN, raw.length); let s = 0; for (let i = 1; i <= n; i++) s += raw[(rawN - i) % raw.length]; return n ? s / n : 0; };      // the mean of the last n beats, ms
  let gone = LADDER.map(() => [0, 0]), took = null, vain = 0, still = 0;      // held: beats lost at each tier and the seconds that is over, the step that has to prove itself, how many did not, until when no other is tried
  const no = new Map();                                                // steps up that did not hold: what -> not before (s)
  const fails = new Map();
  const G = {
    tier: clamp(opts.start || 0, opts.lo || 0, last), lo: opts.lo || 0, hi: last, frozen: !!opts.frozen,
    hz: 60, known: false, rate: 60, heat: 0, capped: false, unsure: false, wide: false, busy: false, comes: 60, most: 2, spare: null, top: Infinity,
    pass(t) {
      const d = t - rawAt; rawAt = t;
      if (d > 0 && d < 250) {
        const i = rawN++ % raw.length; raw[i] = Math.min(d, 100); free[i] = left ? 1 : 0; if (left && ask && !this.busy) this.hear(d, t / 1000);
        if (rawN % 24 === 0) this.look(); if (rawN % 3 === 0) this.suspect(t / 1000);
      } else { rawN = 0; ask = null; this.unsure = false; }            // away for a while: count anew
      if (ask && this.probe(d)) { left = probed = true; return false; }
      left = !this.frozen && this.rate < this.hz && t >= drawnAt && t - drawnAt < 1000 / this.rate - 400 / this.hz; if (left) return false;
      this.wide = probed; probed = false; drawnAt = t; return true;
    },
    /** The screen's own rate, from the shortest gaps between animation frames. It only ever proves a faster screen. */
    look() {
      const n = Math.min(rawN, raw.length); if (n < 24) return;
      if (this.capped && (n < raw.length || beat(n) > 25)) return;      // short beats among long ones are not the end of the hold: all of them have to come faster
      const p = sorted(Array.from(raw.subarray(0, n)))[n >> 2], hz = 1000 / p;
      let best = 60; for (const r of RATES) if (Math.abs(hz / r - 1) < Math.abs(hz / best - 1)) best = r;
      if (Math.abs(hz / best - 1) > 0.1) return;
      if (best > this.hz || (this.capped && best > 30)) { const native = this.rate >= this.hz; this.hz = best; this.capped = false; ask = null; if (native) this.rate = Math.min(best, this.top); }
    },
    /** Every few beats: do they come as from a browser that holds the page at 30? Then the question is asked. While it is held: is it still? */
    suspect(now) {
      if (rawN < 6) return; this.comes = 1000 / beat(24); if (this.frozen && !opts.asks) return;
      const like = rawN >= 12 && near(beat(12)); if (like) { if (now - likeAt > 5) asks = 0; if (now - likeAt > 1) since = now; likeAt = now; }
      if (!ask && now >= askFrom && rawN >= 18 && (this.capped || (like && near(beat(18))))) ask = { p: [0, 0], s: this.capped ? 1.5 : 0, n: 0, gap: 9, from: 0 };
      this.unsure = !this.capped && (!!ask || (like && now >= askFrom && now - since < DOUBT));      // like it now and then, never long enough to ask: judged as any other phone
    },
    /** How often a long beat follows a short one, and a long one: in the beats since it began to look like it, and a little of what is usual where there are few. */
    odds(n) {
      const long = [2.4, 1], of = [3, 2]; for (let i = Math.min(rawN - 1, raw.length - 1, n); i > 0; i--) { const k = (rawN - i) % raw.length, a = raw[(rawN - i - 1) % raw.length] > GONE ? 1 : 0; if (!free[k]) { of[a]++; if (raw[k] > GONE) long[a]++; } }
      ask.p[0] = long[0] / of[0]; ask.p[1] = long[1] / of[1];
    },
    /** One beat of the question; d: how long it was. -> true: nothing is drawn in this one. Never two of three, and where a long one is due: there the answer says most. */
    probe(d) {
      ask.gap++; ask.from = d > GONE ? 1 : 0; if (this.busy) return false; if (++ask.n > OPEN) { this.answer(0); return false; }
      this.odds(16 + ask.n); if (ask.gap < 3 || ask.p[ask.from] < 0.45) return false; ask.gap = 0; return true;
    },
    /** The beat after a frame that was left out, for whatever reason. */
    hear(d, now) {
      const p = clamp(ask.p[ask.from], 0.05, 0.95); ask.s += d > GONE ? Math.log(p / ODD) : Math.log((1 - p) / (1 - ODD));
      if (ask.s >= SURE) this.answer(1, now); else if (ask.s <= CLEAR) this.answer(-1, now);
    },
    /** 1: the browser holds it, -1: it is the phone, 0: it cannot be told. */
    answer(what, now = rawAt / 1000) {
      ask = null; this.unsure = false;
      if (what > 0) {
        if (this.capped) { askFrom = now + CHECK[Math.min(++asks, CHECK.length - 1)]; return; }
        was = { hz: this.hz, rate: this.rate, tier: this.tier }; this.capped = true; gone = LADDER.map(() => [0, 0]); took = null; vain = still = 0; rawN = asks = 0; askFrom = now + CHECK[0]; if (this.frozen) return;
        const back = before === null ? this.tier : Math.max(this.lo, Math.min(this.tier, before)); told = back === this.tier ? 'rate' : 'tier'; this.tier = back; this.hz = this.rate = 30; up = due = before = null; this.moved(told, now, 1); return;      // the steps it took for nothing are taken back
      }
      const wrong = this.capped && what < 0; if (wrong) { this.capped = false; asks = 0; if (!this.frozen) this.rate = was.rate; }
      askFrom = now + AGAIN[Math.min(asks++, AGAIN.length - 1)] * (this.rate > 30 ? 1 : 4);
      if (!wrong || this.frozen) return;                               // it was the phone after all: all as it was before, and the ladder goes on
      this.hz = was.hz; this.rate = Math.min(this.rate, this.top); this.tier = Math.max(this.tier, was.tier); up = null; told = 'rate'; this.moved('rate', now, 0.2);
    },
    settle(now, secs) { hold = Math.max(hold, now + secs); due = null; win = []; works = []; span = 0; bad = 0; good = 0; block = []; blockSpan = 0; blocks = []; },
    sample(ms, now, work = 0) {
      if (told) { const x = told; told = ''; return x; }
      if (this.frozen || !(ms > 0)) return '';
      if (due && !this.unsure) { const [m, w] = due; due = null; if (this.down(now, m, w)) return this.why; }
      if (this.wide) return '';                                        // a frame was left out for the question: this one says nothing
      if (ms > 250) { win = []; works = []; span = 0; return ''; }     // a tab switch or a load, not a slow phone
      if (now < hold) return '';
      win.push(ms); works.push(work); span += ms;
      if (span < 1000 || win.length < 8) return '';
      const period = 1000 / this.rate, mean = span / win.length, made = mean < 1.06 * period;      // what came late was made up for by what came early: none is lost, they only come unevenly. A held page is judged by what is lost, not by its long beats
      const med = made || this.capped ? mean : mid(win), w = usual(works), late = made ? 0 : this.capped ? 1 - period / mean : win.filter((m) => m > NEAR * period).length / win.length, secs = span / 1000;
      win = []; works = []; span = 0;
      if (med > 1.3 * period) bad += 2; else if (late > 0.15) bad += 1; else bad = 0;
      if (late < 0.04 && med < 1.15 * period) good += secs; else if (late > 0.08) good = 0;
      if (this.capped && this.losing(now, 1 - period / mean, secs)) return this.why;
      if (good > 0 || mean > WORSE) before = null; else if (mean < 28) then = 99;      // the steps down were worth it, or it is something else by now; they helped, but not enough
      if (bad >= 2) { if (this.unsure) due = [med, w]; else if (this.down(now, med, w)) return this.why; }
      if (this.warmth(now, w, mean, secs)) return 'heat';
      if (good >= upWait && this.climb(now, w)) return this.why;
      return '';
    },
    /** Held at 30: is this tier too much for the chip, and did the last step help? share: of the beats lost in this second. -> true: a step was taken */
    losing(now, share, secs) {
      const l = gone[this.tier]; l[0] += share * secs; l[1] += secs; if (l[1] > MOST) { l[0] *= MOST / l[1]; l[1] = MOST; } const part = l[0] / l[1], ms = 1 / (1 - part);
      if (l[1] < (part > MUCH ? COUNT / 2 : COUNT)) { if (took) bad = 0; return false; }
      if (took && took.to === this.tier) {
        const { tier, ms: was } = took, helps = ms < (was + Math.max(1, was * SIXTH)) / 2; took = null;
        if (!helps && LADDER[this.tier][0] === LADDER[tier][0] && this.tier < this.hi) { this.down(now, 0, 0); if (took) { took.tier = tier; took.ms = was; } return true; }      // only the effects went: with fewer pixels too, before it is called vain
        if (!helps) { still = now + 60 * Math.pow(2, vain++); this.tier = tier; up = null; return this.moved('tier', now, 1.2); }
      }
      if (part > LOST) bad = 2; return false;
    },
    halve(now) { if (this.frozen || this.rate < this.hz || this.hz < 115) return false; this.top = this.rate = this.hz / 2; return this.moved('rate', now, 1.5); },
    moved(why, now, secs) { this.why = why; changedAt = now; this.settle(now, secs); return true; },
    down(now, med, w) {
      if (this.capped && now < still) { bad = 0; return false; }
      if (up && now - changedAt < 14) {                                 // the last step up did not hold
        const n = (fails.get(up) || 0) + 1; fails.set(up, n); no.set(up, n >= tries ? Infinity : now + 60 * Math.pow(2, n));
      }
      if (up) upWait = Math.min(160, upWait * 2);
      up = null;
      const cpu = w > 0.8 * 1000 / this.rate;                           // the script alone fills the frame: fewer pixels would not help
      if (this.rate > 75 && (this.tier >= Math.min(2, this.hi) || cpu)) {   // a steady 60 (45) beats a soft picture that still stutters
        this.rate = this.hz / 2; this.tier = Math.min(this.tier, Math.max(this.lo, opts.start || 0)); return this.moved('rate', now, 1.5);
      }
      if (this.tier < this.hi) {
        const q = Q[this.tier]; let to = this.tier + 1;
        if (cpu) while (to < this.hi && Q[to] === q) to++;
        if (q > 0 && Q[to] === 0 && this.spare && this.spare()) return this.moved('spare', now, 1.5);
        if (before === null && !this.capped && beat(24) > GONE && beat(24) < WORSE) { before = this.tier; then = beat(24); }      // perhaps for nothing: the question is asked again soon
        if (this.capped) { const l = gone[this.tier]; took = l[1] > 0 ? { tier: this.tier, to, ms: 1 / (1 - l[0] / l[1]) } : null; gone[to] = [0, 0]; }
        this.tier = to; return this.moved('tier', now, 1.2);
      }
      if (this.rate > 30 && this.spare && this.spare()) return this.moved('spare', now, 1.5);
      if (this.rate > 30) { this.rate = 30; if (before !== null && then < 35) this.tier = Math.max(this.lo, Math.min(this.tier, before)); before = null; return this.moved('rate', now, 1.5); }      // steps that changed nothing are taken back: it drew 30 a second before them too
      bad = 0; return false;
    },
    climb(now, w) {
      const may = (k) => !(now < (no.get(k) || 0));
      if (this.rate < Math.min(this.hz, this.top)) {                    // back to a faster rate first, but only with plenty in hand
        const next = this.rate === 30 && this.hz > 75 ? this.hz / 2 : this.hz, k = 'rate' + next;
        if (good >= 2 * upWait && w < 550 / next && may(k) && (next === this.hz / 2 || this.tier <= Math.max(this.lo, opts.start || 0) || this.rate === 30)) { this.rate = next; up = k; return this.moved('rate', now, 1.5); }
      }
      const k = 'tier' + (this.tier - 1);
      if (this.tier > this.lo && w < 650 / this.rate && may(k)) { this.tier--; up = k; return this.moved('tier', now, 1.5); }
      good = Math.min(good, 2 * upWait); return false;
    },
    /** Heat shows before frames are lost: the same work takes longer and longer as the phone slows itself down. */
    warmth(now, w, mean, secs) {
      block.push(w > 0 ? w : mean); blockSpan += secs;
      if (blockSpan < BLOCK) return false;
      blocks.push(mid(block)); block = []; blockSpan = 0; if (blocks.length > 60) blocks.shift();
      const n = blocks.length, best = Math.min(...blocks), low = Math.min(blocks[n - 1], blocks[n - 2] || 0);
      if (n > BLOCKS && best > 1.5 && low > HOT * best && blocks[n - 1] >= blocks[n - 3] && this.heat < this.most) { this.heat++; heatAt = now; return this.moved('heat', now, 1.5); }
      if (this.heat > 0 && now - heatAt > 120 && n > BLOCKS && Math.max(blocks[n - 1], blocks[n - 2]) < COOL * best) { this.heat--; heatAt = now; return this.moved('heat', now, 1.5); }
      return false;
    },
  };
  return G;
}
