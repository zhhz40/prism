// Match flow glue: menus -> Net/Host/Client. Owner: orchestrator (do not edit; report needed changes).
import { G, setPhase, resetMatch, resetSelf } from './core/state.js';
import { bus } from './core/bus.js';
import { View } from './core/view.js';
import { END_MOMENT } from './core/const.js';
import { Store } from './core/store.js';
import { Cloth } from './client/outfit.js';

let M = null, dom = null, lastPractice = null, wake = null, aimAsked = false;
let endFrom = -1;                      // G.now when a match I was in ended (-1 = no end moment to wait for)

/** On a phone the phone itself is the aim, in both worlds: switch its motion sensors on. Asked once per session, from
 *  the tap that starts or joins a game where there is one (an iPhone answers only inside a tap). Never waited for:
 *  where the sensors have not answered, the play screen offers one tap that asks again (a finger never aims). */
function wantAim() {
  if (aimAsked || (G.pose && G.pose.ok) || !Flow.motionAim()) return;
  aimAsked = true;
  M.Sensors.prep({ motion: true });
}

/** Alone, the bots start where the last match of this kind left them (SPEC 6.3.1): the host looks up its own part of it when the match starts. */
const kept = () => Store.get('form', null);
function keepForm() { if (M.Host.active) Store.set('form', M.Host.forms); }

async function keepAwake(on) {
  try {
    if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
    if (!on && wake) { const w = wake; wake = null; await w.release(); }
  } catch (e) { /* not available */ }
}

/** The win or lose moment plays over the live view (SPEC 13.5): the stage says so (data-moment="end") for as long as
 *  the results wait. Checked once a frame, after the frame loop, so the mark goes in the frame the results open in. */
function endMoment() {
  if (Flow.endWait() > 0) { dom.stage.dataset.moment = 'end'; window.requestAnimationFrame(endMoment); }
  else { delete dom.stage.dataset.moment; if (G.phase === 'end' && View.lock) View.setLock(false); }
}

/** The game a friend is in, kept for a page that goes away under him (a reload, a call that closes the browser): within SEAT ms this same tab opens on the way back into it (SPEC 15.9). Leave forgets it. */
const SEAT = 5 * 60000, SEAT_KEY = 'prismtag2:seat';
function seat(code) { try { if (code) window.sessionStorage.setItem(SEAT_KEY, code + Date.now()); else window.sessionStorage.removeItem(SEAT_KEY); } catch (e) { /* no storage: the page of the invite asks */ } }

function onPhase({ from, to }) {
  const inMatch = to === 'countdown' || to === 'play';
  endFrom = to === 'end' && (from === 'countdown' || from === 'play') ? G.now : -1;
  if (endFrom >= 0) keepForm();
  dom.stage.dataset.phase = to;
  endMoment();
  document.body.classList.toggle('ar', G.world === 'ar' && to !== 'home');
  View.setLock(inMatch || Flow.endWait() > 0);                        // the moment plays in the match's landscape; the results open as the phone is held
  M.Input.setMode(inMatch ? 'play' : 'menu');
  M.Engine.setWorld(to === 'home' ? 'sim' : G.world);
  keepAwake(to !== 'home');
  // A match can open without a tap on this phone. Where the sensors need no question the phone becomes the aim right
  // here; where they do (an iPhone that was not asked yet), the play screen offers one tap (Screens).
  if (to === 'countdown' && G.world === 'sim') wantAim();
}

export const Flow = {
  init(ctx) {
    M = ctx.mods; dom = ctx.dom;
    bus.on('phase', onPhase);
    window.addEventListener('pagehide', () => { if (G.role === 'guest' && G.phase !== 'home') seat(G.net.code); });
    document.addEventListener('visibilitychange', () => { if (!document.hidden && G.phase !== 'home') keepAwake(true); });
  },

  /** The world a new match starts in: the real world (camera) on a phone that can run it, else the training range. */
  defaultWorld() {
    try {
      const s = M.Sensors.support();
      const touch = (navigator.maxTouchPoints || 0) > 0 || !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      return s && s.secure && s.camera && s.motion && touch ? 'ar' : 'sim';
    } catch (e) { return 'sim'; }
  },

  /** True on a phone or tablet whose motion sensors this page may read: there you aim by moving the phone, in both
   *  worlds. (A drag on the glass never aims, here or anywhere.) */
  motionAim() {
    try {
      const s = M.Sensors.support();
      const touch = (navigator.maxTouchPoints || 0) > 0 || !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      return !!(s && s.secure && s.motion && touch);
    } catch (e) { return false; }
  },

  /** Seconds until the results may open: the win or lose moment plays for END_MOMENT s from the moment the result
   *  arrived (G.endAt; where Client set none for this match, the moment the phase turned). 0 outside that wait: a
   *  match that was left or started again has no results to wait for. */
  endWait() {
    if (G.phase !== 'end' || endFrom < 0 || (G.result && G.result.late)) return 0;     // late: the result of a match long over (Client)
    const at = G.endAt > 0 && G.endAt <= endFrom && endFrom - G.endAt < END_MOMENT ? G.endAt : endFrom;
    return Math.max(0, Math.min(END_MOMENT, END_MOMENT - (G.now - at)));
  },

  /** Solo match against drones. opts: {mode, world:'sim'|'ar', botCount, botLevel, mins, lives: 0 respawn | 1 one life}.
   *  Call from a click handler. No world given = defaultWorld(). When the camera or motion sensors are refused, the menu
   *  asks what now (opts.refused(why) -> true: the range); without that hook the match runs on the range and a toast says
   *  so. Resolves false when nothing was started. */
  async practice({ refused, ...opts } = {}) {
    const set = { mode: 'ffa', mins: 5, lives: 0, world: this.defaultWorld(), botCount: 3, botLevel: 2, hit: 'both', space: (G.cfg && G.cfg.arSpace) || 'room', ...opts };
    this.reset();
    if (set.world === 'ar') {
      const s = await M.Sensors.prep({ camera: true, motion: true, gps: false });
      if (!s.camera || !s.motion) {
        // Why, in the sensors' own words when they gave a reason (the camera was refused, another app holds it): that
        // sentence says how to put it right. Only a device that has neither is sent to a phone.
        const why = Array.isArray(s.errors) && s.errors[0] ? String(s.errors[0]) : '';
        if (refused) { if (!(await refused(why))) { M.Sensors.stop(); return false; } }
        else M.Screens.toast(why ? why + ' Until then this match runs on the training range.'
          : 'No camera or motion sensors here, so this match runs on the training range. Open the game on your phone for the real thing.', 'warn');
        set.world = 'sim';
      }
    } else wantAim();                                                  // the training range: the phone aims there too. Asked inside this tap.
    lastPractice = set;
    await M.Net.solo();
    G.role = 'solo';
    M.Host.open({ ...set, form: kept() });
    M.Net.send(M.Client.hello());
    M.Net.flush();
    M.Host.start();
    M.Net.flush();
    return true;
  },

  /** Open an online lobby as host. Resolves with the 4-letter code. Throws with a readable message on failure. Nothing
   *  is asked of the phone here: what this phone still needs is asked on Start (Screens). In a room the camera alone
   *  checks a tag, so no phone there is ever asked for its location; outdoors the location helps.
   *  A game with friends in the real world starts as a short one-life round; on the range it starts with respawns
   *  (SPEC 13.2). `set` (what the host chose last time) goes on top. */
  async host(set = {}) {
    this.reset();
    const code = await M.Net.host();
    G.role = 'host'; G.net.code = code;
    const world = set.world === 'sim' || set.world === 'ar' ? set.world : this.defaultWorld();
    const round = world === 'ar' ? { lives: 1, mins: 3 } : { lives: 0, mins: 5 }, space = set.space || (G.cfg && G.cfg.arSpace) || 'room';
    M.Host.open({ mode: 'team', ...round, world, botCount: 0, botLevel: 2, hit: space === 'room' ? 'cam' : 'both', ...set, space, form: kept() });
    M.Net.send(M.Client.hello());
    M.Net.flush();
    return code;
  },

  /** Join a lobby by code. Throws with a readable message on failure. again: the page tries by itself (SPEC 15.9), there is no tap to ask the phone anything in. */
  async join(code, { again = false } = {}) {
    this.reset();
    if (!again) wantAim();
    await M.Net.join(String(code || '').toUpperCase());
    G.role = 'guest'; G.net.code = M.Net.code; seat(G.net.code);
    return true;
  },
  /** The code of the game this page was in a moment ago, '' = none. */
  seat() { try { const s = window.sessionStorage.getItem(SEAT_KEY) || '', ago = Date.now() - s.slice(4); return ago >= 0 && ago < SEAT ? s.slice(0, 4) : ''; } catch (e) { return ''; } },

  /** Ask for what a real-world match with friends needs: camera, motion, location and the person detector.
   *  Call from a click handler. On the training range only the motion sensors are wanted: prepAR({ motion: true }). */
  prepAR(opts = { camera: true, motion: true, gps: true, vision: true }) { return M.Sensors.prep(opts); },

  start() { if (M.Host.active) M.Host.start(); },
  again() {
    if (G.role === 'solo' && lastPractice) return this.practice(lastPractice);
    if (M.Host.active) M.Host.next();
  },
  /** After a match with friends: back to the lobby, to change the match or to wait for somebody. */
  toLobby() { if (M.Host.active) M.Host.rematch(); },
  setOption(key, value) { if (M.Host.active) M.Host.setOption(key, value); },
  addBot(level) { if (M.Host.active) M.Host.addBot(level || G.set.botLevel || 2); },
  removeBot(id) { if (M.Host.active) M.Host.removeBot(id); },
  setTeam(team) { M.Client.setTeam(team); },
  pause(on) { G.paused = !!on; bus.emit('pause', { on: G.paused }); },

  /** End the match I run (solo, or as the host) now: the results come up and everyone is paid for what they did, with
   *  no win bonus (SPEC 13.11). With nothing to end (countdown, a guest) this is a plain leave. True when it ended one. */
  endMatch() {
    const mine = G.role === 'solo' || G.role === 'host';
    if (mine && G.phase === 'play' && M.Host.active && M.Host.endNow()) { this.pause(false); return true; }
    this.leave();
    return false;
  },

  /** The host is gone: the connection was lost for good, or the host closed the match. A guest in the middle of play
   *  ends the match on this phone and keeps what they earned (Client.endLocal, SPEC 13.11): the results come up, with
   *  the reason as a toast. Anywhere else there is nothing to keep, and it is a leave. True when a match was ended. */
  hostGone(reason) {
    let ended = false;
    try { ended = G.role === 'guest' && G.phase === 'play' && M.Client.endLocal(); } catch (e) { console.error(e); }
    if (!ended) { seat(''); this.leave(reason); return false; }
    seat(''); this.pause(false); Cloth.clear();                            // the lobby is closed for good: what we wore is forgotten now, not when I leave my results
    if (reason) M.Screens.toast(reason, 'warn');
    return true;
  },

  /** Tear down any session without changing screen. */
  reset() {
    try { if (M.Host.active) M.Host.close(); } catch (e) { console.error(e); }
    try { M.Net.close(); } catch (e) { console.error(e); }
    resetMatch(); resetSelf(G.profile && G.profile.slots);
    Cloth.clear();                                                        // what we wore is forgotten with the lobby
    G.role = null; G.meId = null; G.net.code = ''; G.net.status = 'idle'; G.paused = false; G.lobby = { players: [], canStart: false, why: '' };
    aimAsked = false;
  },
  /** Leave to the home screen. reason (optional) is shown as a toast. */
  leave(reason) {
    if (G.role === 'guest') { M.Net.send({ t: 'bye' }); seat(''); }      // said as a word of the game: a line that is only gone keeps its place for a while (Host)
    this.reset();
    M.Sensors.stop();
    G.world = 'sim';
    setPhase('home');
    if (reason) M.Screens.toast(reason, 'warn');
  },
  /** Best-effort fullscreen + landscape lock. Call from a click handler. */
  goFullscreen() {
    try {
      const el = document.documentElement, p = el.requestFullscreen ? el.requestFullscreen({ navigationUI: 'hide' }) : null;
      const lock = () => { try { const o = window.screen && window.screen.orientation; if (o && o.lock) o.lock('landscape').catch(() => {}); } catch (e) { /* unsupported */ } };
      if (p && p.then) p.then(lock, () => {}); else lock();
    } catch (e) { /* refused */ }
  },
};
