// Prism Tag v2 - Ads (SPEC 12.7): rewarded ads ("watch an ad: double the match cash"). Owner: money agent.
//
// 'off' (shipped default): nothing is loaded, nothing is offered.
// 'gpt': one Google Publisher Tag rewarded slot for the ad unit in ADS.unit. Google's script is loaded only then.
//        An ad is fetched while a match is on, kept until the player asks for it, and shown only on that tap.
// 'test': a 3 second stand-in for demos and tests. Only a harness that sets window.__ptAdsTest = true before the
//        page boots gets it: it is never reachable from a link or a setting.
// The reward counts only when the provider says "granted". Closing an ad early pays nothing.
import { ADS } from '../core/const.js';

export const GPT_URL = 'https://securepubads.g.doubleclick.net/tag/js/gpt.js';
/** Patience, in ms. load: for an ad to arrive · ask: a player waits for one that is still loading · show: an ad on
 *  screen that never reports back · retry: before asking again after "no ad" · keep: how long a loaded ad stays good. */
export const AD_TIMES = { load: 20000, ask: 8000, show: 240000, retry: 60000, keep: 30 * 60000, test: 3000 };
const UNIT_RE = /^\/[0-9]+(,[0-9]+)?\/[^\s]+$/;        // '/network/ad-unit'
const no = (why) => ({ ok: false, why });

/** Everything the module keeps. state: 'off' | 'idle' | 'loading' | 'ready' | 'showing'. */
const S = { env: null, state: 'off', unit: '', tag: null, wired: false, slot: null, event: null, granted: false, readyAt: 0, retryAt: 0,
  loadTimer: null, showTimer: null, done: null, waiters: [], offPhase: null };

function realEnv() {
  const w = typeof window !== 'undefined' ? window : null;
  return { win: w, doc: typeof document !== 'undefined' ? document : null, now: () => Date.now(),
    setTimeout: (fn, ms) => setTimeout(fn, ms), clearTimeout: (t) => clearTimeout(t) };
}
const stopTimer = (name) => { if (S[name] != null) { S.env.clearTimeout(S[name]); S[name] = null; } };
function setState(to) {
  const before = Ads.ready();
  S.state = to; Ads.state = to;
  const after = Ads.ready(), bus = Ads.ctx && Ads.ctx.bus;
  if (before !== after && bus && typeof bus.emit === 'function') bus.emit('ads', { ready: after });   // screens may repaint an offer
}

// ---------------------------------------------------------------- Google Publisher Tag
function loadGpt() {
  const { win, doc } = S.env;
  if (!win || !doc || typeof doc.createElement !== 'function') return false;
  const tag = (win.googletag = win.googletag || {}); tag.cmd = tag.cmd || [];
  S.tag = tag;
  try {
    const el = doc.createElement('script');
    el.async = true; el.src = GPT_URL;
    el.onerror = () => { S.tag = null; drop(); setState('off'); };      // blocked or offline: no ads this session
    (doc.head || doc.body || doc.documentElement).appendChild(el);
  } catch (e) { S.tag = null; return false; }
  tag.cmd.push(wire);
  return true;
}
/** Runs once, when Google's script is in: listen for the four events of our slot. */
function wire() {
  const tag = S.tag;
  if (S.wired || !tag) return;
  try {
    const pub = tag.pubads();
    pub.addEventListener('rewardedSlotReady', (ev) => { if (mine(ev)) onReady(ev); });
    pub.addEventListener('rewardedSlotGranted', (ev) => { if (mine(ev) && S.state === 'showing') S.granted = true; });   // the only signal that pays
    pub.addEventListener('rewardedSlotClosed', (ev) => { if (mine(ev)) onClosed(); });
    pub.addEventListener('slotRenderEnded', (ev) => { if (mine(ev) && ev.isEmpty && S.state === 'loading') noAd(); });
    tag.enableServices();
    S.wired = true;
  } catch (e) { S.tag = null; setState('off'); }
}
const mine = (ev) => !!ev && !!S.slot && ev.slot === S.slot;
function drop() {
  stopTimer('loadTimer'); stopTimer('showTimer');
  const slot = S.slot; S.slot = null; S.event = null;
  if (slot && S.tag) { try { S.tag.destroySlots([slot]); } catch (e) { /* already gone */ } }
}
function noAd() {
  drop(); S.retryAt = S.env.now() + AD_TIMES.retry; setState('idle');
  for (const w of S.waiters.splice(0)) w(false);
}
/** Ask Google for one rewarded ad. Never while one is loading, kept or on screen. */
function request() {
  if (S.state !== 'idle' || !S.wired || S.env.now() < S.retryAt) return false;
  const tag = S.tag;
  let slot = null;
  try { slot = tag.defineOutOfPageSlot(S.unit, tag.enums.OutOfPageFormat.REWARDED); } catch (e) { slot = null; }
  if (!slot) { noAd(); return false; }                            // null: this page or device cannot show a rewarded ad
  S.slot = slot; setState('loading');
  S.loadTimer = S.env.setTimeout(() => { S.loadTimer = null; if (S.state === 'loading') noAd(); }, AD_TIMES.load);
  try { slot.addService(tag.pubads()); tag.display(slot); } catch (e) { noAd(); return false; }
  return true;
}
function onReady(ev) {
  if (S.state !== 'loading') return;
  stopTimer('loadTimer');
  S.event = ev; S.readyAt = S.env.now(); setState('ready');
  for (const w of S.waiters.splice(0)) w(true);
}
function show() {
  const ev = S.event;
  S.event = null; S.granted = false; setState('showing');
  return new Promise((resolve) => {
    S.done = resolve;
    S.showTimer = S.env.setTimeout(() => { S.showTimer = null; onClosed(); }, AD_TIMES.show);   // an ad that never reports back must not hang the screen
    try { ev.makeRewardedVisible(); } catch (e) { onClosed(); }
  });
}
function onClosed() {
  if (S.state !== 'showing') { if (S.state === 'ready' || S.state === 'loading') noAd(); return; }
  const granted = S.granted, done = S.done;
  S.done = null; S.granted = false;
  drop(); setState('idle');
  if (done) done(granted ? { ok: true } : no('closed'));
}
const stale = () => S.state === 'ready' && S.env.now() - S.readyAt > AD_TIMES.keep;
async function gptRewarded() {
  if (S.state === 'showing' || S.waiters.length) return no('busy');
  if (stale()) { noAd(); S.retryAt = 0; }
  if (S.state === 'idle') request();
  if (S.state === 'loading') {
    const got = await new Promise((resolve) => {
      const t = S.env.setTimeout(() => { const i = S.waiters.indexOf(w); if (i >= 0) S.waiters.splice(i, 1); resolve(false); }, AD_TIMES.ask);
      const w = (ok) => { S.env.clearTimeout(t); resolve(ok); };
      S.waiters.push(w);
    });
    if (!got) return no('none');
  }
  if (S.state !== 'ready' || !S.event) return no('none');
  return show();
}

// ---------------------------------------------------------------- the stand-in
function testRewarded() {
  if (S.state === 'showing') return Promise.resolve(no('busy'));
  setState('showing');
  const { doc } = S.env;
  let el = null;
  try {
    if (doc && doc.body && typeof doc.createElement === 'function') {
      el = doc.createElement('div'); el.id = 'ptTestAd'; el.textContent = 'Test ad';
      el.setAttribute('role', 'status');
      el.style.cssText = 'position:fixed;inset:0;z-index:99999;display:flex;align-items:center;justify-content:center;background:rgba(8,10,12,.92);color:#fff;font:600 22px system-ui,sans-serif;letter-spacing:.04em';
      doc.body.appendChild(el);
    }
  } catch (e) { el = null; }
  return new Promise((resolve) => {
    S.showTimer = S.env.setTimeout(() => {
      S.showTimer = null;
      try { if (el && el.parentNode) el.parentNode.removeChild(el); } catch (e) { /* gone */ }
      setState('idle'); resolve({ ok: true });
    }, AD_TIMES.test);
  });
}

export const Ads = {
  provider: 'off',          // 'off' | 'gpt' | 'test'
  state: 'off',             // 'off' | 'idle' | 'loading' | 'ready' | 'showing' (for debugging and tests)

  /** env is for tests only: { win, doc, now, setTimeout, clearTimeout }. */
  init(ctx, env) {
    if (S.offPhase) { S.offPhase(); S.offPhase = null; }
    if (S.env) { stopTimer('loadTimer'); stopTimer('showTimer'); }
    Object.assign(S, { env: env || realEnv(), state: 'off', unit: '', tag: null, wired: false, slot: null, event: null, granted: false, readyAt: 0, retryAt: 0, done: null, waiters: [] });
    this.ctx = ctx || null;
    const w = S.env.win, unit = typeof ADS.unit === 'string' ? ADS.unit.trim() : '';
    this.provider = w && w.__ptAdsTest === true ? 'test' : ADS.provider === 'gpt' && UNIT_RE.test(unit) ? 'gpt' : 'off';
    this.state = 'off';
    if (this.provider === 'test') { setState('idle'); return; }
    if (this.provider !== 'gpt') return;
    S.unit = unit;
    if (!loadGpt()) { this.provider = 'off'; return; }
    S.state = this.state = 'idle';
    // Fetch one while a match is on, so it is there when the end screen offers it.
    const bus = ctx && ctx.bus;
    if (bus && typeof bus.on === 'function') S.offPhase = bus.on('phase', (e) => { if (e && (e.to === 'countdown' || e.to === 'play' || e.to === 'end')) Ads.preload(); });
  },

  /** Fetch an ad now if none is loading, kept or showing. Safe to call any time. */
  preload() {
    if (this.provider !== 'gpt') return false;
    if (stale()) { noAd(); S.retryAt = 0; }
    return request();
  },

  /** Can a rewarded ad be offered right now? */
  ready() {
    if (this.provider === 'test') return S.state === 'idle';
    if (this.provider === 'gpt') return S.state === 'ready' && !stale();
    return false;
  },

  /** Show one rewarded ad. Resolves { ok: true } only when the reward was earned, else { ok: false, why }.
   *  why: 'off' · 'busy' (one is already running) · 'none' (no ad to show right now) · 'closed' (closed before the reward). */
  async rewarded() {
    if (this.provider === 'test') return testRewarded();
    if (this.provider === 'gpt') return gptRewarded();
    return no('off');
  },
};
