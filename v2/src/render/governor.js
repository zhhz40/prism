// Keeps play smooth (SPEC 14.13). Pure logic, no three.js, no page: feed it every frame time and it says how sharp the
// picture may be (`tier`) and how warm the phone is getting (`heat`). It never says how many frames there are: the game
// draws in every animation frame the browser hands out, and nothing in here can leave one out. What it can do for more of
// them is to make each one less work: resolution first, then effects. Down quickly, up slowly; a step that does not help is
// taken back, and a step up that did not hold is not tried over and over.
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
const TINY = 0.35, MAX_PX = 3.4e6;                       // the smallest pixel ratio of a trial; never shade more than this many pixels
/** The pixel ratio of the next picture. area: the page's own pixels; cooler (order.js picture): 0 | 1 | 2 tenths fewer on a warm phone. In a trial (gov.trial) it is far
 *  smaller than now, and smaller than on the last step: were it not, "fewer pixels do not help" would be wrong for a step that is smaller still. */
export function ratioOf(ladder, gov, area, cooler = 0) {
  const of = (k) => { const pr = ladder[k][0] * (1 - 0.1 * cooler); return Math.max(0.5, area * pr * pr > MAX_PX ? Math.sqrt(MAX_PX / area) : pr); }, pr = of(gov.tier);
  return !gov.trial ? pr : gov.small < -1 ? TINY : Math.max(TINY, gov.small < 0 ? Math.min(0.6 * pr, 0.9 * of(gov.hi)) : Math.min(pr, of(gov.small)));
}

/** The ladder aims for this many pictures a second. A faster screen runs free up to its own rate, but only the first steps (FREE), pixels that hardly show, are ever paid for it. */
export const AIM = 60, FREE = 2;
const SCREENS = [60, 72, 90, 120, 144, 165, 240];
const HOT = 1.22, COOL = 1.08, BLOCK = 10, BLOCKS = 5;   // heat: the work of a frame this much above its best block of ten seconds, once it has seen this many
const NEAR = 1.45, MANY = 0.15, SOME = [0.05, 0.03];     // a frame this many periods long came late; so many of them in a second are a bad one; so many over some seconds are worth a look, fewer are not (on a faster screen: so many pictures fewer than 60)
// A browser that gives the page 30 pictures a second and no more (an iPhone in Low Power Mode does, and some phones that are saving) looks like a phone that
// is too slow for 60, and is the opposite: fewer pixels change nothing there. Its beats need not come evenly either (17 ms, 50 ms, 17 ms ...), only their MEAN is 30 a second.
// What tells the two apart is a trial: for about half a second the picture is much smaller. Beats that stay as they were have nothing to do with pixels, whoever is at fault: all pixels come back at once.
// Beats that get faster are the chip's: from there the ladder goes down step by step, a third of a second each, to the first one that keeps them (walk).
const LIKE = [30.5, 37], STILL = 28.5;                   // ms: the mean of the beats that raise the question; and of those in the trial that are still a hold
const SEEN = 18;                                         // so many beats in a row have to look like it: 0.6 s
const SKIP = 2, NEWFX = 6, ENOUGH = 16, LEAST = 8, RUN = 6;       // beats that still belong to the picture before, and where the effects change; that are judged in the trial; at least, when its time is over; short ones in a row that say it at once
const HELPS = [0.8, 0.9], CLOSE = 0.87, LAST = 0.7, CUT = 0.95;     // the mean against the one before: clearly shorter | clearly not | what counts in the end; s after which a trial is over; and when it has not seen enough by then either
const MILD = 1.3, FINE = 30, FINER = 24;                 // below this many periods only some beats come late: that takes more of them to tell, in the trial and in a step of the walk; it helps when half of what was too much is gone
const STEP = 12, SOON = 6;                               // beats a step of the walk is judged by; fewer where it is plain
const START = 8;                                         // s: 60 in the menu and 30 as soon as there is a match to draw: that is the chip, a browser that saves would have done so before
const AGAIN = [45, 120, 300, 600];                       // s until the question is asked again, longer every time. A question that comes again waits for a moment without a fight (quiet)
const FULL = 15.5;                                       // ms of script a frame: with so much the page itself misses every second beat, and that is no hold
// Half a second can be chance, or the end of a fight. So the steps that were taken have to prove themselves over some seconds of play: far fewer late frames, or more pictures than before. What brought neither is taken back.
const PROOF = 8, SHORT = 4, FEWER = 0.55, NONE = 0.02, SOMEWHAT = 0.85, GAIN = 1.05, SURE = 1.15;          // s; for a single step nobody was asked about; the share of the late frames that may be left; so few are none; with so much left one more step is worth it; so many times the pictures
// And 'fewer pixels are no cure' holds for a minute, then two, four, eight: until then no step is taken for beats like those it was said of. Quite other beats, longer or shorter, are a new question; but after every no they have to be more different.
const OTHER = 0.12, WORSE = 1.6, OTHERS = 3, SPACE = 20;              // so much longer or shorter, or so many times as many of them late as right after the no, for so many seconds in a row; s between two such questions, twice as long each time
// A held page may lose beats all the same: the chip is a little too slow even for 30, or something else in the page takes its time. A few of them lost is no bad second and no good one, and it is 27 uneven pictures
// instead of 30. So while it is held they are counted over a longer time, and the same trial tells whether fewer pixels bring them back.
const LOST = 0.03, KEPT = 0.6, MUCH = 0.2, COUNT = 8, MOST = 20;     // share of the beats of an even 30 that may be lost, how much of what was lost has to be there still for a step to have been no cure, and so many that it is plain sooner (below that, chance alone can make a step look like one); s until that is judged, and what counts at most
const PAGE = 1000 / 30, EVEN = 22, HALF = 0.5, WAIT = 10;         // a held page: ms a beat, beats of its trial, share of what was lost or too much that has to be gone, s it waits for a quiet moment before a step is taken without asking
const sorted = (l) => l.slice().sort((a, b) => a - b);
/** The mean without the longest tenth. The clock of an iPhone ticks in whole milliseconds: a middle one of those hops from 3 to 4 for nothing, the mean does not. */
const usual = (l) => { const n = Math.ceil(l.length * 0.9), s = sorted(l); let t = 0; for (let i = 0; i < n; i++) t += s[i]; return n ? t / n : 0; };
/** Seconds of play, those with shots and those without apart, for a fight costs more: [late ones, seconds, beats, the script's work] each. A step taken in a fight and judged in the calm after it would always seem to help. */
const tally = () => [[0, 0, 0, 0], [0, 0, 0, 0]], add = (l, x) => { for (let i = 0; i < 4; i++) l[i] += x[i]; }, both = (t) => t[0].map((x, i) => x + t[1][i]);
const mid = (l) => (l.length ? sorted(l)[l.length >> 1] : 0);

/** opts: tiers (how many), qualities [per tier], start, lo, hi, frozen, tries (failed steps up before one is given up), asks (frozen: find out all the same
 *  whether the browser holds the page at 30, for the phone check; it changes nothing but the half second of the trial, and only where nobody plays: quiet).
 *  beat(t)               every animation frame, t in ms, before it is drawn. It says nothing: every one is drawn
 *  sample(ms, now, work) every frame too: its length, the clock in seconds, the script's share of it (ms, optional).
 *                        Returns '' or what changed: 'tier' | 'trial' | 'held' | 'heat' | 'spare' | 'other'
 *  most, spare           set by who gives way (order.js): how far heat may count; spare() is asked before the last effects go and when no step is left,
 *                        and true means: something else went instead ('spare')
 *  settle(now, secs)     something else happened (a phase, a resize): look again after so many seconds
 *  begin()               a match begins: its first question may be asked at once
 *  press(now)            too few pictures come over all beats, although no part of them is at fault alone (order.js): fewer pixels, one step, if there is one with the same effects; unpress(now, to): it brought nothing, back to step `to`
 *  tier, trial, small    the step it stands on; while trial is true the pixels of step `small` are drawn (-1: far fewer, a third of the present ones and fewer than the last step has; -2: hardly any, where nobody is in a fight: the surest answer)
 *  held, thirty          the browser holds the page at 30 | there are 30 a second and no picture is small enough for more: by the browser, or by a chip or a script that needs longer than a sixtieth for anything
 *  asking                it is being found out, or looked for a step: nobody is to judge by these frames
 *  busy, quiet           set by who knows (order.js, engine.js): something else fills the chip in this frame, so its beats answer nothing | nobody shoots just now
 *  other, easy           set by who knows: there is another picture beside this one that could do with less work, the one at night (night.js) | it is to be drawn in its cheapest way: in a trial, and for a moment after it.
 *                        sample returns 'other' when that alone was the cure: then it takes a step, and the ladder none
 *  aim, screen, comes    pictures a second: what the ladder aims for | the screen's own rate, as far as it has shown it | how many there are */
export function makeGovernor(opts = {}) {
  const Q = opts.qualities || LADDER.map((l) => l[1]), last = (opts.hi === undefined ? Q.length - 1 : opts.hi);
  const raw = new Float64Array(48), tries = opts.tries || 1;
  let rawN = 0, rawAt = 0, n5 = 0, ms5 = 0, win = [], works = [], span = 0, load = 0;
  let bad = 0, good = 0, miss = tally(), hold = 0, upWait = 10, up = null, changedAt = -99, lateAt = 0;                      // miss: the last seconds at this step
  let block = [], blockSpan = 0, blocks = [], heatAt = 0;
  let told = '', test = null, walk = null, likeAt = -1, asked = 0, asks = 0, askAt = 0, askedAt = -99, cure = '', fasts = 0, fastAt = 0;      // the trial, the steps after it; how many questions this match has had, when the next may come, what the last one said: '' | 'yes' | 'no'
  let still = 0, stillMs = 0, stillPart = -1, vain = 0, unlike = 0, proof = null, undone = null, fx = false, seen = new Map(), seenAt = -99;      // fewer pixels are no cure: until when, for which beats, how often it was said, seconds unlike those | steps that have to prove themselves: { from, ref: how it was before, got: how it is, single, fx } | the effects had their try against a script | the mean each step had on the way down
  let took = null, slip = null, smooth = -99, before = 0, gone = [0, 0];      // held: the step that was taken and what was lost before it | the last step up that did not hold, in case it was the browser after all | when a match began, if the page had 60 until then | the step before the hold | beats lost at this step and the seconds that is over
  let presses = new Map(), pressAt = 0, pressed = 0, no = new Map(), noMore = null;                                   // steps up that did not hold: what -> not before (s)
  const fails = new Map();
  const near = (m) => m > LIKE[0] && m < LIKE[1];
  const beat = (n) => { n = Math.min(n, rawN, raw.length); let s = 0; for (let i = 1; i <= n; i++) s += raw[(rawN - i) % raw.length]; return n ? s / n : 0; };      // the mean of the last n beats, ms
  const G = {
    tier: clamp(opts.start || 0, opts.lo || 0, last), lo: opts.lo || 0, hi: last, frozen: !!opts.frozen,
    screen: 60, heat: 0, held: false, thirty: false, trial: false, small: -1, other: false, easy: false, busy: false, quiet: true, comes: 60, most: 2, spare: null,
    get aim() { return this.thirty ? 30 : AIM; },
    get asking() { return !!(test || walk) || (likeAt >= 0 && !this.thirty); },
    beat(t) {
      let d = t - rawAt; const now = t / 1000; rawAt = t;
      if (!(d > 0 && d < 250)) { rawN = 0; likeAt = -1; if (test) this.over(); return; }      // away for a while: count anew
      n5++; ms5 += d; if (ms5 > 500) { this.comes = 1000 * n5 / ms5; n5 = ms5 = 0; }
      if (test && now - test.at > CUT) { this.over(now); return; } if (this.busy) return;
      d = Math.min(d, 100); raw[rawN++ % raw.length] = d; if (rawN % 24 === 0) this.look(now);
      if (test) this.count(d, now); else if (walk) this.judge(d, now); else if (rawN % 3 === 0) this.suspect(now);
    },
    /** The screen's own rate, from the shortest gaps between animation frames. It only ever proves a faster screen. And the end of a hold: all beats have to come faster, short ones among long ones say nothing. */
    look(now) {
      const n = Math.min(rawN, raw.length); if (this.thirty) { if (n < raw.length || beat(n) > 25) return; this.free(); asks = askAt = 0; if (!this.frozen) this.tier = Math.max(this.tier, Math.min(before, this.hi)); this.settle(now, 0.2); told = 'held'; return; }
      const p = sorted(Array.from(raw.subarray(0, n)))[n >> 2], hz = 1000 / p;
      let best = 60; for (const r of SCREENS) if (Math.abs(hz / r - 1) < Math.abs(hz / best - 1)) best = r;
      if (Math.abs(hz / best - 1) < 0.1 && best > this.screen) this.screen = best;
    },
    /** Every few beats: do they come as from a browser that holds the page at 30? Then it is tried. */
    suspect(now) {
      if (this.frozen && !opts.asks) return;
      if (this.thirty) { if (now >= askAt && this.may(now)) this.ask('hold', now, beat(48)); return; }
      const like = rawN >= 6 && near(beat(6)) && load < FULL; if (!like && !(likeAt >= 0 && rawN >= SEEN && near(beat(SEEN)))) likeAt = -1; else if (likeAt < 0) likeAt = now;
      if (rawN < SEEN || !near(beat(SEEN)) || load >= FULL || now < askAt) { if (likeAt >= 0 && (now - likeAt > 5 || now < askAt)) likeAt = -1; return; }
      if (up && now - changedAt < 14 && now >= hold && !this.frozen) { likeAt = -1; this.fell(now); this.tier++; this.moved('tier', now, 0.5); told = 'tier'; return; }      // it began with the step up: no need to ask
      if (this.may(now)) this.ask('hold', now, beat(SEEN)); else if (now - likeAt > 5) likeAt = -1;
    },
    /** The first question of a match is asked as soon as it comes up, but never in the seconds after a phase began (hold); every other one waits until nobody shoots. */
    may(now) { return !test && !walk && !this.busy && now >= hold && (this.quiet || (!asked && !this.frozen)); },
    /** The trial begins: from the next picture on, much smaller. */
    ask(kind, now, was) {
      asked++; askedAt = now; likeAt = -1;
      test = { kind, was, mild: kind === 'lost' ? PAGE : kind === 'slow' && was < MILD * 1000 / AIM ? 1000 / AIM : 0, n: 0, sum: 0, run: 0, skip: SKIP, at: now, ref: this.lately(was), lost: gone[1] >= COUNT ? gone[0] / gone[1] : 1 - PAGE / was }; this.small = kind === 'fast' ? Math.min(FREE, this.hi) : kind === 'hold' && this.quiet ? -2 : -1; this.trial = true; this.easy = kind !== 'fast'; told = 'trial'; return true;
    },
    /** One beat of the trial. */
    count(d, now) {
      if (test.skip-- > 0) return; const T = test; T.n++; T.sum += d; T.run = d < 0.66 * T.was ? T.run + 1 : 0; const mean = T.sum / T.n, r = mean / T.was, end = now - T.at > LAST && T.n >= LEAST;
      if (T.kind === 'fast') { if (T.n >= ENOUGH || end) this.known(r < 0.92, mean, now); return; }
      if (T.mild && !(T.kind === 'lost' && T.run >= RUN)) { if (T.n >= (T.kind === 'lost' ? EVEN : FINE) || end) this.known(T.was - mean > HALF * (T.was - T.mild) || (T.kind === 'lost' && r < CLOSE), mean, now); return; }
      if (T.run >= RUN) this.known(true, beat(RUN), now); else if (T.n >= ENOUGH && (r < HELPS[0] || r > HELPS[1])) this.known(r < HELPS[0], mean, now); else if (end) this.known(r < CLOSE, mean, now);
    },
    /** It was cut short (another app, the network): as if it had not been asked. */
    over(now) { if (!test) return; asked--; test = null; this.trial = this.easy = false; told = 'trial'; if (now) askAt = Math.max(askAt, now + 3); },
    /** The answer: fewer pixels help, or they do not. */
    known(helps, mean, now) {
      const { kind, was, mild, run, ref, lost } = test; test = null; this.trial = this.easy = false; told = 'trial'; rawN = 0;
      if (kind === 'fast' && !helps) { fastAt = now + 60 * Math.pow(4, fasts++); this.settle(now, 0.3); return; }
      if (kind === 'hold' || kind === 'slow') askAt = now + AGAIN[Math.min(asks++, AGAIN.length - 1)];
      if (this.frozen) { if (kind === 'hold') this.held = this.thirty = !helps && mean > STILL; return; }
      if (kind !== 'fast') cure = helps ? 'yes' : 'no';
      if (helps) {
        if (!this.thirty && near(mean)) this.holds(false, now); const page = this.thirty && mean > STILL; if (this.thirty && !page) this.free(); const most = kind === 'fast' ? Math.min(FREE, this.hi) : this.hi; const other = this.other && kind !== 'fast'; if (this.tier >= most && !other) { this.settle(now, 0.3); return; }
        const aim = page ? 30 : kind === 'fast' ? this.screen : AIM; walk = { kind, was, ref, lost, most, from: this.tier, goal: Math.max(1060 / aim, (page ? 1.03 : 1.08) * mean), step: mild ? FINER : STEP, n: 0, sum: 0, skip: SKIP, means: new Map([[this.tier, was]]), other, both: other, sure: run >= RUN }; up = null; if (other) this.easy = true; else this.tier++; return;
      }
      if (proof) { this.tier = Math.min(this.tier, Math.max(this.lo, proof.from)); proof = null; }      // what was taken before was none either
      if (mean > STILL && (kind === 'hold' || (!this.thirty && (near(was) || (near(mean) && was > LIKE[0]))))) { if (!this.thirty) this.holds(load < FULL, now); else if (near(was) && smooth < 0) this.held = true; this.settle(now, 0.5); if (kind !== 'lost' && !this.held) this.lighter(now, ref); return; }
      if (kind === 'lost' && took) this.back(lost); this.vainly(now, was); this.settle(now, 0.3); if (kind === 'slow') this.lighter(now, ref);
    },
    /** The script alone fills the frame. Fewer pixels are no cure, but whoever throws a shadow is drawn a second time for it: once a match the effects go a step down, and have to prove themselves. */
    lighter(now, ref) { let to = this.tier; if (fx || load < 0.8 * 1000 / AIM) return; while (to < this.hi && Q[to] === Q[this.tier]) to++; if (Q[to] === Q[this.tier] || (Q[to] === 0 && this.spare)) return; fx = true; this.prove(this.tier, ref); proof.fx = true; this.tier = to; told = 'tier'; this.settle(now, 1.2); still = 0; },
    /** 30 it is, whatever the picture costs: twice the time for each one, so what did not hold at 60 is open again. browser: fewer pixels changed nothing at all, it is not the chip. And the end of it: back to where 60 was held. */
    holds(browser, now) { this.thirty = true; this.held = browser && now - smooth > START; before = this.tier; if (browser && slip && now - slip.at < 6) { no.set(slip.k, slip.was); fails.set(slip.k, slip.n - 1); before = Math.max(this.lo, this.tier - 1); } took = proof = null; noMore = no; no = new Map(); gone = [0, 0]; up = null; still = 0; upWait = Math.min(upWait, 10); told = 'held'; },
    free() { this.thirty = this.held = false; smooth = -99; if (noMore) no = noMore; noMore = null; up = null; still = 0; cure = ''; },
    /** Fewer pixels are no cure: the ladder leaves the picture alone for a while. */
    vainly(now, ms) { still = now + 60 * Math.pow(2, Math.min(vain++, 4)); stillMs = ms; stillPart = -1; unlike = 0; },
    /** One beat of the walk: down to the first step that keeps what the trial showed. */
    judge(d, now) {
      const W = walk; if (now < hold) { W.n = W.sum = 0; W.skip = SKIP; return; } if (W.skip-- > 0) return;
      W.n++; W.sum += d; const mean = W.sum / W.n; if (W.n < W.step && !(W.n >= SOON && mean > 1.35 * W.goal)) return;
      W.n = W.sum = 0; W.skip = SKIP;
      if (W.other) { W.other = this.easy = false; if (mean <= W.goal) { walk = null; told = 'other'; this.settle(now, 1.5); } else if (this.tier < W.most) { this.tier++; told = 'tier'; } else { walk = null; this.settle(now, 0.3); } return; }      // all pixels are back and only the other picture is easy: was it that?
      W.means.set(this.tier, mean);
      if (mean <= W.goal) { this.arrived(now, mean); return; }
      if (this.tier < W.most) {
        if (Q[this.tier] > 0 && Q[this.tier + 1] === 0 && this.spare && this.spare()) { told = 'spare'; W.means = new Map([...W.means].filter(([k]) => k === W.from)); return; }
        if (Q[this.tier + 1] !== Q[this.tier]) W.skip = NEWFX; this.tier++; told = 'tier'; return;
      }
      // No step was enough. The other picture has its part in it: that goes first, then it is asked anew. Else the sharpest of those that helped most stays; and where nothing did there are 30 a second: by the chip, if the trial was plainly faster, else by the browser
      const best = Math.min(...W.means.values()), t = this.tier; for (const [k, ms] of [...W.means].sort((a, b) => a[0] - b[0])) if (ms <= 1.05 * best) { this.tier = k; break; }
      if (this.tier !== t) told = 'tier'; if (this.tier <= W.from) { this.tier = W.from; walk = null; if (W.both) { told = 'other'; askAt = 0; this.settle(now, 1.5); return; } if (W.kind === 'hold' && !this.thirty && near(best)) { this.holds(!W.sure, now); if (W.sure) askAt = now + AGAIN[AGAIN.length - 1]; } else if (W.kind === 'fast') fastAt = now + 60 * Math.pow(4, fasts++); else { cure = 'no'; this.vainly(now, W.was); } this.settle(now, 0.5); return; }
      this.arrived(now, W.means.get(this.tier));
    },
    /** The walk is over. The step above was seen not to hold: it is not tried again at once. And where even the smallest picture was no 60, no other step is needed to find that out again. */
    arrived(now, ms) {
      const { from, kind, was, ref, lost } = walk; walk = null; if (this.tier > from) { const k = 'tier' + (this.tier - 1); no.set(k, Math.max(no.get(k) || 0, now + 120)); }
      if (kind !== 'fast' && ms > 1.2 * 1000 / this.aim) this.vainly(now, ms); if (kind !== 'fast' && this.tier > from && !this.thirty) this.prove(from, ref);
      took = !this.thirty || this.tier <= from ? null : took ? { ...took, n: took.n + 1 } : was < PAGE / (1 - MUCH) ? { from, share: lost, n: 1 } : null; changedAt = now; up = null; gone = [0, 0]; this.settle(now, 0.5);
    },
    /** How it was here over the last seconds. */
    lately(ms) { return both(miss)[1] >= 2 ? miss.map((l) => l.slice()) : [[1, 1, 1000 / ms, load * 1000 / ms], [1, 1, 1000 / ms, load * 1000 / ms]]; },
    /** The steps from `from` to here are on trial themselves, against how it was before them (ref). single: steps nobody was asked about, so many. */
    prove(from, ref, single = 0) { proof = { from, ref, single, got: tally(), fx: false }; },
    /** Did they bring anything? null: it is not known yet. Fights are held against fights and calm against calm, unless there is only the other for a long time. What the script needs less or more by itself is no merit of the pixels. */
    pays(more = 0) {
      const p = proof, due = p.single ? SHORT : PROOF; let k = -1; for (const i of [0, 1]) if (p.got[i][1] >= due && p.ref[i][1] >= 1 && (k < 0 || p.got[i][1] > p.got[k][1])) k = i;
      const g = k < 0 ? both(p.got) : p.got[k], r = k < 0 ? both(p.ref) : p.ref[k]; if (k < 0 && g[1] < 3 * due) return null; const share = g[0] / g[1], ms = 1000 * g[1] / g[2];
      return !more && !this.thirty && (share <= NONE || share <= FEWER * r[0] / r[1]) || 1000 * r[1] / r[2] + g[3] / g[2] - r[3] / r[2] >= (more || GAIN) * ms;
    },
    /** They brought something, only not enough: one more, once, held against the same. Not where that costs the last effects: something else would go for them first (spare). */
    further(now, mean) {
      const p = proof, i = +(p.got[1][1] > p.got[0][1]), g = p.got[i], r = p.ref[i][1] >= 1 ? p.ref[i] : both(p.ref); if (p.fx || p.more || p.single > 1 || this.thirty || this.tier <= p.from || this.tier >= this.hi || (Q[this.tier + 1] === 0 && Q[this.tier] > 0 && this.spare) || !(g[0] / g[1] < SOMEWHAT * r[0] / r[1])) return false;
      this.tier++; this.prove(p.from, p.ref, p.single ? 2 : 0); proof.more = true; return this.moved('tier', now, 1.2);
    },
    /** They brought nothing: they are taken back, and no step is taken for a while. */
    failed(now) {
      const p = proof, g = both(p.got); proof = null; seen.clear(); cure = 'no'; if (!this.thirty) this.vainly(now, 1000 * g[1] / g[2]); if (this.tier <= p.from || this.tier <= this.lo) return false;
      const was = this.tier; this.tier = Math.max(this.lo, p.from); undone = p.fx ? null : { tier: was, from: this.tier, got: p.got }; return this.moved('tier', now, 1.2);
    },
    begin() { presses.clear(); pressAt = pressed = 0; if (!this.thirty) smooth = this.comes > 50 ? rawAt / 1000 : -99; asked = 0; if (!this.thirty) { asks = askAt = 0; cure = ''; } still = vain = 0; proof = undone = null; fx = false; if (test) this.over(); walk = null; this.easy = false; seen.clear(); },
    settle(now, secs) { hold = Math.max(hold, now + secs); win = []; works = []; span = 0; bad = 0; miss = tally(); good = 0; block = []; blockSpan = 0; blocks = []; unlike = 0; if (secs >= 2) { if (proof && proof.fx) { this.tier = Math.max(this.lo, proof.from); fx = false; told = 'tier'; } proof = undone = null; seen.clear(); gone = [0, 0]; } if (test) this.over(now); },
    sample(ms, now, work = 0) {
      if (work > 0) load += (work - load) * (load ? 0.08 : 1);
      if (told) { const x = told; told = ''; return x; }
      if (this.frozen || !(ms > 0) || test || walk) return '';
      if (ms > 250) { win = []; works = []; span = 0; return ''; }     // a tab switch or a load, not a slow phone
      if (now < hold) return '';
      win.push(ms); works.push(work); span += ms;
      if (span < 1000 || win.length < 8) return '';
      const period = 1000 / this.aim, fast = this.screen > 70, n = win.length, mean = span / n, made = mean < 1.06 * period, w = usual(works), secs = span / 1000;      // made: what came late was made up for by what came early, they only come unevenly
      const less = Math.max(0, 1 - period / mean), late = this.thirty || fast ? less : Math.min(less, win.filter((m) => m > NEAR * period).length / n), med = made || this.thirty ? mean : mid(win);      // the share of the pictures that is missing: one hitch of three beats is one late frame, and a screen that is faster than 60 may take 22 ms for some if others make up for it. A held page is judged by what is lost, not by its long beats
      win = []; works = []; span = 0; const here = [late * secs, secs, n, w * n], q = +!!this.quiet; add(miss[q], here); if (miss[q][1] > MOST) miss[q] = miss[q].map((x) => x * MOST / miss[q][1]); const all = both(miss);
      const mild = all[1] >= PROOF && all[0] > SOME[+fast] * all[1];
      if (med > 1.3 * period) bad += 2; else if (late > MANY || mean > 1.2 * period) bad += 1; else if (mild && !made) bad += 1; else bad = Math.max(0, bad - 0.5);
      if ((made || late < 0.04) && (fast ? mean < 1.03 * period : med < 1.15 * period)) good += secs; else if (late > 0.08) good = 0;
      if (this.thirty) bad = this.loses(1 - period / mean, secs) ? 2 : 0; if (bad < 2) lateAt = now;
      const part = all[0] / all[1]; if (still && stillPart < 0 && all[1] >= PROOF) stillPart = part;
      if (still && (Math.abs(mean / stillMs - 1) > OTHER * Math.min(vain, 3) || (stillPart >= 0 && all[1] >= PROOF && part > WORSE * stillPart + 0.04))) { if (++unlike >= OTHERS * vain) { still = 0; unlike = 0; askAt = Math.min(askAt, askedAt + SPACE * Math.pow(2, vain - 1)); } } else unlike = 0;
      // Taken back, and now far more of them are late than on that step: it was right, the phone had only got slower meanwhile (it warms up). There again, once
      if (undone && miss[q][1] >= PROOF && undone.got[q][1] >= SHORT) { const u = undone, had = u.got[q][0] / u.got[q][1], has = miss[q][0] / miss[q][1]; undone = null; if (this.tier === u.from && !this.thirty && !proof && has > SOME[+fast] && had < FEWER * has && u.tier <= this.hi) { this.tier = u.tier; still = 0; cure = 'yes'; this.prove(u.from, this.lately(mean)); return this.moved('tier', now, 1.2) && this.why; } }
      if (proof && (!this.thirty || proof.fx)) { add(proof.got[q], here); if (both(proof.got)[1] >= PROOF) { const did = this.pays(); if (did) { if (!proof.single && !proof.fx && this.pays(SURE)) cure = 'sure'; proof = null; } else if (did === false && (this.further(now, mean) || this.failed(now))) return this.why; } }
      if (bad >= 2) { if (likeAt >= 0) bad = 2; else if (this.slow(now, mild && mean < MILD * period ? 1000 * all[1] / all[2] : mean, w)) return this.why; }
      else if (!bad && this.faster(now, mean, w)) return this.why;
      if (this.warmth(now, w, mean, secs)) return 'heat';
      if (good >= upWait && this.climb(now, mean, w)) return this.why;
      return '';
    },
    /** Told by who gives way (order.js): over all beats, those with the network's work among them, too few come. Fewer pixels, one step, never the effects; the step it left waits, longer every time. -> what changed, or '' */
    press(now) {
      if (this.frozen || test || walk || now < hold || now < pressAt || this.tier >= this.hi || Q[this.tier + 1] !== Q[this.tier]) return ''; const k = 'tier' + this.tier, n = (presses.get(k) || 0) + 1;
      presses.set(k, n); no.set(k, Math.max(no.get(k) || 0, now + 120 * Math.pow(2, n))); up = proof = null; this.tier++; this.moved('tier', now, 1.2); return this.why;
    },
    /** It brought nothing: back to step `to`, and no other try for a while. */
    unpress(now, to) { if (test || walk || !(to < this.tier) || to < this.lo) return ''; this.tier = to; pressAt = now + 120 * Math.pow(2, Math.min(pressed++, 4)); return this.moved('tier', now, 1.2) && this.why; },
    /** Pictures come late. Do fewer pixels help? Only a trial tells. Where none may be now it waits, or, if the last one said yes, a step is taken as it is. */
    slow(now, mean, w) {
      if (now < still) { bad = 0; return false; }
      if (this.thirty && took && gone[0] < MUCH * gone[1] && gone[1] < 2 * COUNT) return false;
      if (this.thirty && took && this.same(gone[0] / gone[1])) { const on = this.back(gone[0] / gone[1]); this.vainly(now, mean); bad = 0; return on && this.moved('tier', now, 1.2); }
      const ms = this.thirty ? PAGE / (1 - gone[0] / gone[1]) : mean; if (up && now - changedAt < 14) return this.down(now, ms);      // the last step up did not hold: back to where it was good
      if (this.tier < this.hi && (this.thirty || now >= askAt) && this.may(now)) { this.ask(this.thirty ? 'lost' : 'slow', now, ms); told = ''; this.why = 'trial'; bad = 0; return true; }
      if (this.thirty && now - lateAt < WAIT) return false;      // a few of 30 are lost: that can wait for a quiet moment, but not for ever
      if (this.thirty || (cure === 'sure' && w <= 0.8 * 1000 / AIM)) return this.down(now, ms); if (this.tier < this.hi && cure !== 'yes' && (w > 0.8 * 1000 / AIM || now - lateAt < 2 * WAIT)) return false;      // nobody knows whether pixels are the cure: a quiet moment will come. A fight that does not end waits long, not for ever
      let from = this.tier, single = 1, ref = this.lately(mean); if (proof) { const did = proof.single ? this.pays() : null; if (did === null) return false; if (!did) { if (proof.single > 1 || this.tier >= this.hi) return this.failed(now); from = proof.from; ref = proof.ref; single = 2; } }      // one at a time, and at most two that show nothing: a screen shows whole beats
      const on = this.down(now, ms); if (on && this.why === 'tier' && this.tier > from) this.prove(from, ref, single); return on;
    },
    same(share) { return share > KEPT * took.share && share > took.share - 0.02 && !(took.up && share > 1.5 * took.share + 0.03); },
    /** Held, and as many beats are lost as before the steps that were taken against it: they helped nothing, it only looked so. (After a step up: far more are lost than before it, and it did hurt.) */
    back(share) { const f = took.from, on = this.same(share) && f < this.tier; if (on) { took = null; this.tier = f; told = 'tier'; } return on; },
    /** All is well for 60. A faster screen: do the first two steps, which hardly show, bring more of what it can do? */
    faster(now, mean, w) {
      const own = 1000 / this.screen, most = Math.min(FREE, this.hi); if (this.thirty || this.screen < 70 || this.heat || this.tier >= most || Q[most] !== Q[this.tier] || mean < 1.1 * own || w > 0.9 * own) return false;
      if (up && now - changedAt < 14) { this.fell(now); this.tier++; return this.moved('tier', now, 1.2); }
      if (good < 3 || now < fastAt || !this.may(now)) return false; this.ask('fast', now, mean); told = ''; this.why = 'trial'; return true;
    },
    /** Held at 30: are beats lost all the same, counted over some time? */
    loses(share, secs) { const l = gone; l[0] += share * secs; l[1] += secs; if (l[1] > MOST) { l[0] *= MOST / l[1]; l[1] = MOST; } const part = l[0] / l[1]; return part > LOST && l[1] >= (part > MUCH ? COUNT / 4 : COUNT); },
    moved(why, now, secs) { if (why !== 'tier' || (undone && this.tier !== undone.from)) undone = null; this.why = why; changedAt = now; gone = [0, 0]; this.settle(now, secs); return true; },
    /** The last step up did not hold: not again for a while. */
    fell(now) { const n = (fails.get(up) || 0) + 1; fails.set(up, n); slip = { k: up, n, at: now, was: no.get(up) || 0 }; no.set(up, n >= tries ? Infinity : now + 60 * Math.pow(2, n)); upWait = Math.min(160, upWait * 2); up = null; },
    /** One step down. */
    down(now, mean) {
      const slipped = up && now - changedAt < 14; if (slipped) this.fell(now); else if (up) { upWait = Math.min(160, upWait * 2); up = null; }
      if (now - seenAt > MOST) seen.clear(); seenAt = now; for (const k of [...seen.keys()]) if (k < this.lo) seen.delete(k); seen.set(this.tier, mean);
      if (this.tier < this.hi) {
        if (Q[this.tier] > 0 && Q[this.tier + 1] === 0 && this.spare && this.spare()) { seen.clear(); proof = null; return this.moved('spare', now, 1.5); }
        this.tier++; return this.moved('tier', now, 1.2);
      }
      if (this.spare && this.spare()) { seen.clear(); proof = null; return this.moved('spare', now, 1.5); }
      const best = Math.min(...seen.values()), t = this.tier; for (const [k, ms] of [...seen].sort((a, b) => a[0] - b[0])) if (ms <= 1.05 * best) { this.tier = Math.min(t, k); break; }      // no step is left: the sharpest one that was as good. What changed nothing is taken back
      seen.clear(); this.vainly(now, mean); if (this.tier !== t) { proof = null; cure = 'no'; return this.moved('tier', now, 1.2); } bad = 0; return false;
    },
    climb(now, mean, w) {
      const k = 'tier' + (this.tier - 1), own = 1000 / this.screen;
      const gains = this.screen > 70 && !this.thirty && this.tier <= FREE && mean > 1.06 * own && mean < 0.9 * 1000 / this.aim;      // it stands here for more than 60, and gets it
      if (this.tier > this.lo && !gains && w < 650 / this.aim && !(now < (no.get(k) || 0))) { took = this.thirty && gone[0] > LOST / 2 * gone[1] ? { from: this.tier - 1, share: gone[0] / gone[1], n: 2, up: true } : null; this.tier--; up = k; proof = null; seen.clear(); return this.moved('tier', now, 1.5); }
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
