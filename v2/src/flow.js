// Match flow glue: menus -> Net/Host/Client. Owner: orchestrator (do not edit; report needed changes).
import { G, setPhase, resetMatch, resetSelf } from './core/state.js';
import { bus } from './core/bus.js';
import { View } from './core/view.js';

let M = null, dom = null, lastPractice = null, wake = null;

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
}

export const Flow = {
  init(ctx) {
    M = ctx.mods; dom = ctx.dom;
    bus.on('phase', onPhase);
    document.addEventListener('visibilitychange', () => { if (!document.hidden && G.phase !== 'home') keepAwake(true); });
  },

  /** Solo match against bots. opts: {mode, world:'sim'|'ar', botCount, botLevel, mins}. Call from a click handler. */
  async practice(opts = {}) {
    const set = { mode: 'ffa', mins: 5, world: 'sim', botCount: 3, botLevel: 2, hit: 'both', ...opts };
    lastPractice = set;
    this.reset();
    if (set.world === 'ar') {
      const s = await M.Sensors.prep({ camera: true, motion: true, gps: false });
      if (!s.camera || !s.motion) { M.Screens.toast('Camera or motion sensors are not available here. Starting in the training yard.', 'warn'); set.world = 'sim'; }
    }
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
    const code = await M.Net.host();
    G.role = 'host'; G.net.code = code;
    M.Host.open({ mode: 'team', mins: 5, world: 'sim', botCount: 0, botLevel: 2, hit: 'both', ...set });
    M.Net.send(M.Client.hello());
    M.Net.flush();
    return code;
  },

  /** Join a lobby by code. Throws with a readable message on failure. */
  async join(code) {
    this.reset();
    await M.Net.join(String(code || '').toUpperCase());
    G.role = 'guest'; G.net.code = M.Net.code;
    return true;
  },

  /** Ask for camera / motion / location for a real-world match. Call from a click handler. */
  prepAR(opts = { camera: true, motion: true, gps: true }) { return M.Sensors.prep(opts); },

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
