// The game as an app on the Home Screen (SPEC 14.13): the service worker that lets it open without a network, and one
// quiet line on the first page. An iPhone can only fill its whole glass that way, so there the line stays until it is
// closed for good or the game runs from the Home Screen; the player's progress goes along (move.js). Everywhere else it
// is one offer, once, after the first finished match. The worker itself is written by build.cjs (sw.js).
import { Store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { isApple } from './camera.js';
import { Move, blank, canAdd, stepsFor } from './move.js';

const LEAST = 25;                          // s of play before a match counts as one that was played
let G = null, ask = null, card = null, played = 0, due = false, asked = false;

const media = (q) => { try { return !!window.matchMedia && window.matchMedia(q).matches; } catch (e) { return false; } };
/** Opened from the home screen already. */
export const installed = () => !!navigator.standalone || (!document.fullscreenElement && (media('(display-mode: standalone)') || media('(display-mode: fullscreen)')));
const framed = () => { try { return window.self !== window.top; } catch (e) { return true; } };
const ua = () => navigator.userAgent || '', touch = () => navigator.maxTouchPoints || 0;

/** Which line fits: 'prompt' (this browser can ask itself), 'share' (iPhone, iPad: the player has to), 'bring' (opened from the Home Screen of an iPhone with nothing in it) or ''. */
export function hintKind(env) {
  if (env.framed || env.test || !env.touch) return '';
  if (env.apple) return env.asked && !env.installed ? 'share' : env.closed || env.invited ? '' : env.installed ? (env.empty && !env.played ? 'bring' : '') : env.add && env.played ? 'share' : '';
  return env.seen || env.installed || !env.played || !env.prompt ? '' : 'prompt';
}
function kindNow() {
  const apple = isApple(ua(), touch()), empty = blank(G.profile);
  return hintKind({ seen: !!Store.get('app', 0), closed: !!Store.get('full', 0), installed: installed(), framed: framed(), test: G.test, touch: touch() > 0, prompt: !!ask, apple, add: canAdd(ua()), asked, empty, played: due || (apple && !empty), invited: window.location.hash.length > 1 });
}

function register() {
  const l = window.location, local = l.hostname === 'localhost' || l.hostname === '127.0.0.1';
  if (G.test || framed() || !('serviceWorker' in navigator) || !(l.protocol === 'https:' || (l.protocol === 'http:' && local))) return;
  // after the page has settled: the first visit has better things to load
  window.setTimeout(() => navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).catch(() => {}), 3000);
}

function close() { if (card) { card.remove(); card = null; } }
/** The browser read the start address when the page was opened. What was won since is only in a new one: open the page again and say then what to tap. */
export function again() { Store.set('how', Date.now()); window.location.reload(); }
function show() {
  const kind = kindNow(); if (!kind || card || document.querySelector('.sc-modal')) return;
  card = document.createElement('div'); card.className = 'app-hint'; card.dataset.kind = kind; card.setAttribute('role', 'note');
  const text = document.createElement('p'); card.append(text);
  const button = (label, cls, on) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label; b.addEventListener('click', on); card.append(b); };
  const good = () => { Store.set('full', 1); asked = false; close(); };
  if (kind === 'prompt') {
    Store.set('app', 1); due = false; text.textContent = 'Play full screen.';
    button('Add to home screen', 'app-yes', () => { const p = ask; ask = null; close(); try { p.prompt(); } catch (e) { /* used up */ } }); button('Not now', 'app-no', close);
  } else if (kind === 'bring') {
    text.textContent = 'Played in the browser before? Your progress can come here.';
    button('Bring it', 'app-yes', () => { close(); bus.emit('move', {}); }); button('No thanks', 'app-no', good);
  } else {
    Move.offer(); const old = Move.stale();
    text.textContent = old ? 'Play full screen, from your Home Screen.' : stepsFor(ua());
    if (old) button('Show me how', 'app-yes', again);
    button('Hide this', 'app-no', good);
  }
  document.getElementById('stage').append(card); place();
}
/** Under the cards at the top, beside the buttons on the left: right there the first page is free. */
function place() {
  const cards = card && document.querySelector('.sc-home-side'), left = card && document.querySelector('.sc-home .sc-actions'); if (!cards || !left) return;
  const a = cards.getBoundingClientRect(), b = left.getBoundingClientRect(), st = document.getElementById('stage').getBoundingClientRect(), s = card.style;
  s.top = Math.round(a.bottom - st.top + 8) + 'px'; s.right = Math.round(st.right - a.right) + 'px'; s.maxWidth = Math.round(a.right - b.right - 16) + 'px';
}
const soon = (ms) => window.setTimeout(() => { if (G.phase === 'home') show(); }, ms);

export const App = {
  init(ctx) {
    G = ctx.G; due = Store.get('appDue', 0) === 1; Move.init(ctx);
    asked = Date.now() - Store.get('how', 0) < 60000; Store.set('how', 0);
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ask = e; });
    window.addEventListener('appinstalled', () => { ask = null; Store.set('app', 1); close(); });
    // whoever taps Share without having read anything takes it along too; and the icon of a guest, or of somebody with a gift link, opens the game, not what stands in the address
    if (!G.test && !framed() && !installed() && Move.apple() && (!blank(G.profile) || window.location.hash.length > 1 || window.location.search.length > 1)) Move.offer();
    let t0 = 0;
    bus.on('phase', ({ from: was, to }) => {
      if (to === 'play') t0 = G.now;
      if (was === 'play' && to === 'end') { played = G.now - t0; if (played >= LEAST) { due = true; Store.set('appDue', 1); } }
      if (to !== 'home') close();
      else soon(1200);                                     // back on the first page, never over the results or in play
    });
    bus.on('sheet', (on) => { if (card && card.dataset.kind === 'prompt') card.hidden = on; else if (on) close(); else if (G.phase === 'home') soon(600); });
    bus.on('econ', () => { if (card && card.dataset.kind === 'share') { close(); show(); } });      // the daily reward, taken beside it: what the browser has read is old now
    bus.on('resize', place);
    soon(asked ? 700 : Move.apple() ? 3000 : 6000);
    if (Store.get('said', 1) === 0) { Store.set('said', 1); window.setTimeout(() => bus.emit('toast', { text: Move.arrived(), kind: 'good' }), 1500); }
    register();
  },
};
