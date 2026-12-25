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
const sorted = (l) => l.slice().sort((a, b) => a - b);
const mid = (l) => (l.length ? sorted(l)[l.length >> 1] : 0);

/** opts: tiers (how many), qualities [per tier], start, lo, hi, frozen, tries (failed steps up before one is given up).
 *  pass(t)               every animation frame, t in ms: false = leave this one out (that is how 30 stays an even 30)
 *  sample(ms, now, work) every drawn frame: its length, the clock in seconds, the script's share of it (ms, optional).
 *                        Returns '' or what changed: 'tier' | 'rate' | 'heat'
 *  most, spare           set by who gives way (order.js): how far heat may count; spare() is asked before the last effects or half the
 *                        frames go, and true means: something else went instead ('spare')
 *  settle(now, secs)     something else happened (a phase, a resize): look again after so many seconds
 *  halve(now)            half the frames, evenly, where that is still 60 a second or more: true = done. top: not above this rate until order.js takes it back */
export function makeGovernor(opts = {}) {
  const Q = opts.qualities || LADDER.map((l) => l[1]), last = (opts.hi === undefined ? Q.length - 1 : opts.hi);
  const raw = new Float64Array(48), tries = opts.tries || 1;
  let rawN = 0, rawAt = 0, drawnAt = 0, win = [], works = [], span = 0;
  let bad = 0, good = 0, hold = 0, upWait = 10, up = null, changedAt = -99, flat = null;
  let block = [], blockSpan = 0, blocks = [], heatAt = 0;
  const no = new Map();                                                // steps up that did not hold: what -> not before (s)
  const fails = new Map();
  const G = {
    tier: clamp(opts.start || 0, opts.lo || 0, last), lo: opts.lo || 0, hi: last, frozen: !!opts.frozen,
    hz: 60, known: false, rate: 60, heat: 0, capped: false, most: 2, spare: null, top: Infinity,
    pass(t) {
      const d = t - rawAt; rawAt = t;
      if (d > 0 && d < 250) { raw[rawN++ % raw.length] = d; if (rawN % 24 === 0) this.look(); }
      if (this.frozen || this.rate >= this.hz) { drawnAt = t; return true; }
      if (t - drawnAt < 1000 / this.rate - 400 / this.hz && t >= drawnAt) return false;
      drawnAt = t; return true;
    },
    /** The screen's own rate, from the shortest gaps between animation frames. It only ever proves a faster screen. */
    look() {
      const n = Math.min(rawN, raw.length); if (n < 24) return;
      const p = sorted(Array.from(raw.subarray(0, n)))[n >> 2], hz = 1000 / p;
      let best = 60; for (const r of RATES) if (Math.abs(hz / r - 1) < Math.abs(hz / best - 1)) best = r;
      if (Math.abs(hz / best - 1) > 0.1) return;
      if (best > this.hz || (this.capped && best > 30)) { const native = this.rate >= this.hz; this.hz = best; this.capped = false; if (native) this.rate = best; }
    },
    settle(now, secs) { hold = Math.max(hold, now + secs); win = []; works = []; span = 0; bad = 0; good = 0; block = []; blockSpan = 0; blocks = []; },
    sample(ms, now, work = 0) {
      if (this.frozen || !(ms > 0)) return '';
      if (ms > 250) { win = []; works = []; span = 0; return ''; }     // a tab switch or a load, not a slow phone
      if (now < hold) return '';
      win.push(ms); works.push(work); span += ms;
      if (span < 1000 || win.length < 8) return '';
      const period = 1000 / this.rate, med = mid(win), w = mid(works), late = win.filter((m) => m > NEAR * period).length / win.length, secs = span / 1000;
      const mean = span / win.length;
      win = []; works = []; span = 0;
      if (med > 1.3 * period) bad += 2; else if (late > 0.15) bad += 1; else bad = 0;
      if (late < 0.04 && med < 1.15 * period) { good += secs; flat = null; } else if (late > 0.08) good = 0;
      if (bad >= 2 && this.down(now, med, w)) return this.why;
      if (this.warmth(now, w, mean, secs)) return 'heat';
      if (good >= upWait && this.climb(now, w)) return this.why;
      return '';
    },
    halve(now) { if (this.frozen || this.rate < this.hz || this.hz < 115) return false; this.top = this.rate = this.hz / 2; return this.moved('rate', now, 1.5); },
    moved(why, now, secs) { this.why = why; changedAt = now; this.settle(now, secs); return true; },
    down(now, med, w) {
      // A browser that never goes above 30 (an iPhone in low power mode) is not a slow phone: fewer pixels change nothing.
      if (this.rate > 45 && med > 30.5 && med < 36.5 && w < 14) {
        if (!flat) flat = { tier: this.tier, n: 0 };
        if (++flat.n > 2) { this.capped = true; this.hz = this.rate = 30; this.tier = flat.tier; flat = null; up = null; return this.moved('tier', now, 3); }
      } else flat = null;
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
        this.tier = to; return this.moved('tier', now, 1.2);
      }
      if (this.rate > 30 && this.spare && this.spare()) return this.moved('spare', now, 1.5);
      if (this.rate > 30) { this.rate = 30; return this.moved('rate', now, 1.5); }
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
      if (n > BLOCKS && best > 2 && low > HOT * best && blocks[n - 1] >= blocks[n - 3] && this.heat < this.most) { this.heat++; heatAt = now; return this.moved('heat', now, 1.5); }
      if (this.heat > 0 && now - heatAt > 120 && n > BLOCKS && Math.max(blocks[n - 1], blocks[n - 2]) < COOL * best) { this.heat--; heatAt = now; return this.moved('heat', now, 1.5); }
      return false;
    },
  };
  return G;
}
