// Safe persistence (localStorage may be missing or throw) + player profile and settings. READ-ONLY for module authors.
import { DEFAULT_SLOTS, levelForXp } from './const.js';
import { bus } from './bus.js';
import { uid } from './util.js';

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
  lefty: false,       // mirror the touch layout
  quality: 'auto',    // auto | low | high
  aimAssist: true,    // touch only
  gyro: false,        // gyro aim in the sim arena when motion sensors exist
  arFov: 66,          // horizontal field of view of the phone camera, degrees (AR overlay calibration)
  arSpace: 'yard',    // last play space picked for the real world: room | yard | field
  arSafety: false,    // the one-time "look where you walk" note has been read
};

export function newProfile() {
  return { pid: uid(10), name: '', xp: 0, skin: 'stock', slots: DEFAULT_SLOTS.slice(), cfg: { ...DEFAULT_CFG },
    stats: { matches: 0, wins: 0, tags: 0, downs: 0, assists: 0, heads: 0, bestStreak: 0, shots: 0, hits: 0, waves: 0 } };
}
export function loadProfile() {
  const p = newProfile(), saved = Store.get('profile', null);
  if (saved && typeof saved === 'object') {
    Object.assign(p, saved);
    p.cfg = { ...DEFAULT_CFG, ...(saved.cfg || {}) };
    p.stats = { ...newProfile().stats, ...(saved.stats || {}) };
    if (!Array.isArray(p.slots) || p.slots.length !== 2) p.slots = DEFAULT_SLOTS.slice();
  }
  return p;
}
export function saveProfile(p) { Store.set('profile', p); }
/** Change one setting, persist, and tell everyone ('cfg' event: {key, value}). */
export function setCfg(G, key, value) { G.cfg[key] = value; G.profile.cfg = G.cfg; saveProfile(G.profile); bus.emit('cfg', { key, value }); }
export const profileLevel = (p) => levelForXp(p.xp || 0);
