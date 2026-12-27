// Prism Tag v2 — from a browser tab to the Home Screen, with everything the player has (SPEC 14.13). A page on an iPhone
// cannot hide the browser's bars; opened from the Home Screen it has the whole glass, but also a storage of its own, and
// the player would start from nothing. So the start address of the icon carries the profile after its "#": the part of an
// address that no server ever sees. The address of the page itself never carries it: what the browser shares and what an
// invitation says stay clean. It counts once, in the opened app, and only where there is no profile yet. By hand the same
// text is a code to copy and paste (src/ui/move.js). There is no server: from then on the two copies go their own ways.
import { Store, cleanProfile, newProfile, saveProfile } from '../core/store.js';
import { levelForXp } from '../core/const.js';
import { isApple } from './camera.js';

export const MARK = '#my=';
const HEAD = 'PT1', LONGEST = 16000;            // characters of an address; a profile has 1,200 to 3,000
const LEFT = ['pid', 'log'];                    // stays behind: who I am to a host (two copies must never fight for one seat) and the list of what was paid when

const sum = (s) => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return ('000000' + (h >>> 0).toString(36)).slice(-7); };
const int = (v) => Math.floor(Number(v)) || 0;
const wide = (bytes) => { let s = ''; for (const b of bytes) s += String.fromCharCode(b); return s; };

/** The whole profile as one word of letters, digits, "-" and "_". */
export function pack(p) {
  const o = {}; for (const k of Object.keys(newProfile())) if (!LEFT.includes(k) && p[k] !== undefined) o[k] = p[k];
  const body = btoa(wide(new TextEncoder().encode(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return HEAD + sum(body) + body;
}
/** ... and back: a profile through the same check as a saved one, with a new id, or null. The word may stand in other text. */
export function unpack(text) {
  const s = String(text || '').slice(0, 400000), find = (t) => { const f = new RegExp(HEAD + '([0-9a-z]{7})([\\w-]{40,})').exec(t); return f && sum(f[2]) === f[1] ? f : null; };
  const m = find(s) || find(s.replace(/\s+/g, '')); if (!m) return null;                        // a mail may have broken it into lines
  let raw; try { raw = JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(m[2].replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0)))); } catch (e) { return null; }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || !(raw.econ >= 1)) return null;
  const own = {}; for (const k of Object.keys(newProfile())) if (!LEFT.includes(k) && Object.prototype.hasOwnProperty.call(raw, k)) own[k] = raw[k];
  const p = cleanProfile(own); p.cfg.cover = false;            // the files of real cover stay behind too: he is asked anew before the next real-world match (17.4)
  return p;
}
/** Nothing won, played or bought yet: there is nothing to lose here. */
export const blank = (p) => !p || (!(p.xp > 0) && !(p.stats && p.stats.matches > 0) && !(p.spent > 0) && !Object.keys(p.perks || {}).length && !Object.keys(p.codes || {}).length);
/** What tells two states of one player apart. */
export const state = (p) => [p.xp, p.cash, p.earned, p.spent, p.stats && p.stats.matches, Object.keys(p.codes || {}).length].join();

/** Does it go into the address of an icon? If not, the code by hand is the only way. */
export const fits = (p) => pack(p).length <= LONGEST;

/** The page's own address without anything behind it. */
export const baseOf = (l) => (l.origin && l.origin !== 'null' ? l.origin + l.pathname : String(l.href).split(/[?#]/)[0]);
/** The manifest for one player: the file of the site with full addresses (it has none of its own to be relative to) and the profile behind the start address. */
export function manifestFor(file, base, p) {
  const word = blank(p) ? '' : pack(p), full = (u) => new URL(u, base).href, home = full('./');
  return { ...file, id: home, start_url: base + (word && word.length <= LONGEST ? MARK + word : ''), scope: home, icons: (file.icons || []).map((i) => ({ ...i, src: full(i.src) })) };
}
/** What to tap, in the browser that is open. */
export const stepsFor = (ua) => (/CriOS\//.test(ua) ? 'For full screen: tap Share next to the address, then Add to Home Screen.' : 'For full screen: tap Share (it can be behind •••), then Add to Home Screen.');
/** Can this browser put a page on the Home Screen at all? A page opened inside another app cannot. */
export const canAdd = (ua) => /Safari\//.test(ua);

/** Saved here; the next start says so (app.js). The camera angle that came along was right for another camera, maybe: it counts as measured, so that this phone may put it right (room.js, angle()). */
function settle(p) { saveProfile(p); Store.set('came', state(p)); Store.set('said', 0); Store.set('cover', { ...(Store.get('cover', null) || {}), fov: p.cfg.arFov }); }
/** First thing at start-up, before the profile is read: a profile that comes in the address. Out of the address at once, whatever becomes of it. */
export function arrive(installed, win = window) {
  const l = win.location, h = l.hash || ''; if (h.slice(0, MARK.length) !== MARK) return '';
  try { win.history.replaceState(win.history.state, '', l.pathname + l.search); } catch (e) { /* it stays in an address nobody sees */ }
  if (!installed) return 'tab';                          // somebody opened a start address in a browser
  if (Store.get('profile', null)) return 'own';          // every later start: the icon keeps its address
  const p = unpack(h.slice(MARK.length)); if (!p) return 'bad';
  settle(p); return 'came';
}
/** May this progress take the place of what is here? Only where nothing is lost: nobody played here yet, or what is here came along itself, is untouched since, and is the older one. */
export const mayTake = (here, there) => blank(here) || (state(here) === Store.get('came', '') && int(there.earned) >= int(here.earned) && int(there.xp) >= int(here.xp));

const FILE = typeof __APP__ === 'undefined' ? null : __APP__;      // app/manifest.json, put in by build.cjs
let G = null, link = null, sent = '';
export const Move = {
  init(ctx) { G = ctx.G; },
  /** An iPhone or iPad in a browser tab: there the page has no manifest until this writes one. The browser reads it once in the life of a page. */
  offer() {
    if (link || !FILE || document.querySelector('link[rel=manifest]')) return;
    link = document.createElement('link'); link.rel = 'manifest';
    link.href = 'data:application/manifest+json,' + encodeURIComponent(JSON.stringify(manifestFor(FILE, baseOf(window.location), G.profile)));
    document.head.append(link); sent = state(G.profile);
  },
  /** Played on since the browser read the manifest: what the icon would carry is old. Only a fresh page has it new. */
  stale: () => !!link && sent !== state(G.profile),
  code: () => pack(G.profile),
  /** Will the icon bring everything along by itself? Not when the player's code is longer than an address may be. */
  goes: () => fits(G.profile),
  /** What the player has, in a few words. */
  words: () => 'level ' + levelForXp(G.profile.xp) + ' and ' + G.profile.cash.toLocaleString('en-US') + ' cash',
  arrived: () => 'Your progress is here: ' + Move.words() + '.',
  /** By hand: 'came' (saved; the page has to be loaded again), 'bad' (no code, or a piece of one) or 'own' (there is progress here: nothing is touched). */
  bring(text) {
    const p = unpack(text); if (!p) return 'bad';
    if (!mayTake(G.profile, p)) return 'own';
    G.profile = p; settle(p); return 'came';
  },
  /** Is there anything here a code must not touch? */
  busy: () => !mayTake(G.profile, { earned: 1e15, xp: 1e15 }),
  apple: () => isApple(navigator.userAgent || '', navigator.maxTouchPoints || 0),
};
