// Safe persistence (localStorage may be missing or throw) + player profile and settings. READ-ONLY for module authors.
import { CROSS_DEFAULT } from './crosshair.js';
import { DEFAULT_SLOTS, levelForXp } from './const.js';
import { bus } from './bus.js';
import { uid } from './util.js';
import { upgradeProfile } from './economy.js';

const KEY = 'prismtag2';
const mem = {};
export const Store = {
  get(k, d) { try { const v = window.localStorage.getItem(KEY + ':' + k); return v == null ? (k in mem ? mem[k] : d) : JSON.parse(v); } catch (e) { return k in mem ? mem[k] : d; } },
  set(k, v) { mem[k] = v; try { window.localStorage.setItem(KEY + ':' + k, JSON.stringify(v)); } catch (e) { /* storage unavailable */ } },
};

export const DEFAULT_CFG = {
  sens: 1,            // look sensitivity multiplier (0.3 - 2.5)
  adsSens: 0.6,       // extra multiplier while aiming down sights
  invertY: false,
  vol: 0.8, sfx: 1, voice: 1, music: 0.5,   // 0..1
  haptics: true,
  flick: true,        // snap the phone down to reload (only where the phone itself aims)
  lefty: false,       // mirror the touch layout
  quality: 'auto',    // auto | low | high
  aimAssist: true,    // touch only
  arFov: 66,          // horizontal field of view of the phone camera, degrees (AR overlay calibration)
  arSpace: 'room',    // play space a new real-world match starts with: room | yard | field (Settings; the lobby and practice can change it per match)
  cover: false,       // real cover: real things the camera sees hide the bots behind them (src/room; the switch in Settings brings the files)
  arSafety: false,    // the one-time "look where you walk" note has been read
  controls: 'simple', // simple = scope, fire, reload and the grenade on the play screen | pro = also swap and all the gear buttons
  nade: true,         // simple controls: show the grenade button (SPEC 13.14)
  scopeTap: false,    // false = hold Scope to raise it, lift the thumb to lower it | true = a quick tap switches it (SPEC 13.18)
  radar: false,       // the small radar on the play screen
  cross: { ...CROSS_DEFAULT },   // the crosshair (core/crosshair.js, SPEC 14.7)
};

const bareProfile = () => ({ pid: uid(10), name: '', xp: 0, skin: 'stock', slots: DEFAULT_SLOTS.slice(), cfg: { ...DEFAULT_CFG },
  stats: { matches: 0, wins: 0, tags: 0, downs: 0, assists: 0, heads: 0, bestStreak: 0, shots: 0, hits: 0, waves: 0, bestWave: 0 } });
/** A new player: the bare profile plus the economy fields (cash, owned items, daily reward, tasks: SPEC 12.2). */
export function newProfile() { return upgradeProfile(bareProfile()); }
export function loadProfile() {
  const p = bareProfile(), saved = Store.get('profile', null);
  if (saved && typeof saved === 'object' && !Array.isArray(saved)) {
    Object.assign(p, saved);
    p.cfg = { ...DEFAULT_CFG, ...(saved.cfg || {}) };
    p.stats = { ...bareProfile().stats, ...(saved.stats || {}) };
    if (typeof p.pid !== 'string' || !p.pid) p.pid = uid(10);
    if (!Array.isArray(p.slots) || p.slots.length !== 2) p.slots = DEFAULT_SLOTS.slice();
  }
  return upgradeProfile(p);
}
export function saveProfile(p) { Store.set('profile', p); }
/** After any change to cash, items or what is worn: save and tell everyone ('econ' event: { why, cash }). */
export function commit(G, why) { saveProfile(G.profile); bus.emit('econ', { why: why || '', cash: (G.profile && G.profile.cash) || 0 }); }
/** Change one setting, persist, and tell everyone ('cfg' event: {key, value}). */
export function setCfg(G, key, value) { G.cfg[key] = value; G.profile.cfg = G.cfg; saveProfile(G.profile); bus.emit('cfg', { key, value }); }
export const profileLevel = (p) => levelForXp(p.xp || 0);
