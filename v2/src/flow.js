// Match flow glue: menus -> Net/Host/Client. Owner: orchestrator (do not edit; report needed changes).
import { G, setPhase, resetMatch, resetSelf } from './core/state.js';
import { bus } from './core/bus.js';
import { View } from './core/view.js';

let M = null, dom = null, lastPractice = null, wake = null, aimAsked = false;

/** On a phone the phone itself is the aim, in both worlds: switch its motion sensors on. Asked once per session, from
 *  the tap that starts or joins a game where there is one (an iPhone answers only inside a tap). Never waited for:
 *  until the sensors answer, and where they never do, a drag on the glass aims. */
function wantAim() {
  if (aimAsked || (G.pose && G.pose.ok) || !Flow.motionAim()) return;
  aimAsked = true;
  M.Sensors.prep({ motion: true });
}

async function keepAwake(on) {
  try {
    if (on && !wake && navigator.wakeLock) { wake = await navigator.wakeLock.request('screen'); wake.addEventListener('release', () => { wake = null; }); }
    if (!on && wake) { const w = wake; wake = null; await w.release(); }
  } catch (e) { /* not available */ }
}

function onPhase({ to }) {
  const inMatch = to === 'countdown' || to === 'play';
  dom.stage.dataset.phase = to;
  document.body.classList.toggle('ar', G.world === 'ar' && to !== 'home');
  View.setLock(inMatch);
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
   *  worlds, and a drag on the glass does not aim. */
  motionAim() {
    try {
      const s = M.Sensors.support();
      const touch = (navigator.maxTouchPoints || 0) > 0 || !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
      return !!(s && s.secure && s.motion && touch);
    } catch (e) { return false; }
  },

  /** Solo match against drones. opts: {mode, world:'sim'|'ar', botCount, botLevel, mins}. Call from a click handler.
   *  No world given = defaultWorld(). When the camera or motion sensors are refused the match runs on the range. */
  async practice(opts = {}) {
    const set = { mode: 'ffa', mins: 5, world: this.defaultWorld(), botCount: 3, botLevel: 2, hit: 'both', space: (G.cfg && G.cfg.arSpace) || 'yard', ...opts };
    this.reset();
    if (set.world === 'ar') {
      const s = await M.Sensors.prep({ camera: true, motion: true, gps: false });
      if (!s.camera || !s.motion) {
        M.Screens.toast('No camera or motion sensors here, so this match runs on the training range. Open the game on your phone for the real thing.', 'warn');
        set.world = 'sim';
      }
    } else wantAim();                                                  // the training range: the phone aims there too. Asked inside this tap.
    lastPractice = set;
    await M.Net.solo();
    G.role = 'solo';
    M.Host.open(set);
    M.Net.send(M.Client.hello());
    M.Net.flush();
    M.Host.start();
    M.Net.flush();
    return true;
  },

  /** Open an online lobby as host. Resolves with the 4-letter code. Throws with a readable message on failure. */
  async host(set = {}) {
    this.reset();
    wantAim();                                                         // inside the tap, whichever world the match will use
    const code = await M.Net.host();
    G.role = 'host'; G.net.code = code;
    M.Host.open({ mode: 'team', mins: 5, world: this.defaultWorld(), botCount: 0, botLevel: 2, hit: 'both', space: (G.cfg && G.cfg.arSpace) || 'yard', ...set });
    M.Net.send(M.Client.hello());
    M.Net.flush();
    return code;
  },

  /** Join a lobby by code. Throws with a readable message on failure. */
  async join(code) {
    this.reset();
    wantAim();
    await M.Net.join(String(code || '').toUpperCase());
    G.role = 'guest'; G.net.code = M.Net.code;
    return true;
  },

  /** Ask for what a real-world match with friends needs: camera, motion, location and the person detector.
   *  Call from a click handler. On the training range only the motion sensors are wanted: prepAR({ motion: true }). */
  prepAR(opts = { camera: true, motion: true, gps: true, vision: true }) { return M.Sensors.prep(opts); },

  start() { if (M.Host.active) M.Host.start(); },
  again() {
    if (G.role === 'solo' && lastPractice) return this.practice(lastPractice);
    if (M.Host.active) M.Host.rematch();
  },
  setOption(key, value) { if (M.Host.active) M.Host.setOption(key, value); },
  addBot(level) { if (M.Host.active) M.Host.addBot(level || G.set.botLevel || 2); },
  removeBot(id) { if (M.Host.active) M.Host.removeBot(id); },
  setTeam(team) { M.Client.setTeam(team); },
  pause(on) { G.paused = !!on; bus.emit('pause', { on: G.paused }); },

  /** Tear down any session without changing screen. */
  reset() {
    try { if (M.Host.active) M.Host.close(); } catch (e) { console.error(e); }
    try { M.Net.close(); } catch (e) { console.error(e); }
    resetMatch(); resetSelf(G.profile && G.profile.slots);
    G.role = null; G.meId = null; G.net.code = ''; G.net.status = 'idle'; G.paused = false; G.lobby = { players: [], canStart: false, why: '' };
    aimAsked = false;
  },
  /** Leave to the home screen. reason (optional) is shown as a toast. */
  leave(reason) {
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
