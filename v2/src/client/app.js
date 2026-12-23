// The game as an app on the home screen (SPEC 14.13): the service worker that lets it open without a network, and one
// quiet hint, once, after the first finished match. The worker itself is written by build.cjs (sw.js).
import { Store } from '../core/store.js';
import { bus } from '../core/bus.js';
import { isApple } from './camera.js';

const LEAST = 25;                          // s of play before a match counts as one that was played
let G = null, ask = null, card = null, played = 0, due = false;

const media = (q) => { try { return !!window.matchMedia && window.matchMedia(q).matches; } catch (e) { return false; } };
/** Opened from the home screen already. */
export const installed = () => !!navigator.standalone || (!document.fullscreenElement && (media('(display-mode: standalone)') || media('(display-mode: fullscreen)')));
const framed = () => { try { return window.self !== window.top; } catch (e) { return true; } };

/** Which hint fits this browser: 'prompt' (it can ask itself), 'share' (iPhone, iPad) or '' (none, or not on a phone). */
export function hintKind(env) {
  if (env.seen || env.installed || env.framed || env.test || !env.touch) return '';
  return env.prompt ? 'prompt' : env.apple ? 'share' : '';
}

function register() {
  const l = window.location, local = l.hostname === 'localhost' || l.hostname === '127.0.0.1';
  if (G.test || framed() || !('serviceWorker' in navigator) || !(l.protocol === 'https:' || (l.protocol === 'http:' && local))) return;
  // after the page has settled: the first visit has better things to load
  window.setTimeout(() => navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).catch(() => {}), 3000);
}

function close() { if (card) { card.remove(); card = null; } }
function show() {
  const kind = hintKind({ seen: !!Store.get('app', 0), installed: installed(), framed: framed(), test: G.test, touch: (navigator.maxTouchPoints || 0) > 0, prompt: !!ask, apple: isApple(navigator.userAgent || '', navigator.maxTouchPoints || 0) });
  if (!kind || card) return;
  Store.set('app', 1); due = false;
  card = document.createElement('div'); card.className = 'app-hint'; card.setAttribute('role', 'note');
  const text = document.createElement('p');
  text.textContent = kind === 'share' ? 'For full screen: Share, then Add to Home Screen.' : 'Play full screen.';
  card.append(text);
  const button = (label, cls, on) => { const b = document.createElement('button'); b.type = 'button'; b.className = cls; b.textContent = label; b.addEventListener('click', on); card.append(b); };
  if (kind === 'prompt') button('Add to home screen', 'app-yes', () => { const p = ask; ask = null; close(); try { p.prompt(); } catch (e) { /* used up */ } });
  button(kind === 'share' ? 'Got it' : 'Not now', 'app-no', close);
  document.getElementById('stage').append(card);
}

export const App = {
  init(ctx) {
    G = ctx.G; due = Store.get('appDue', 0) === 1;
    window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); ask = e; });
    window.addEventListener('appinstalled', () => { ask = null; Store.set('app', 1); close(); });
    let from = 0;
    bus.on('phase', ({ from: was, to }) => {
      if (to === 'play') from = G.now;
      if (was === 'play' && to === 'end') { played = G.now - from; if (played >= LEAST) { due = true; Store.set('appDue', 1); } }
      if (to !== 'home') close();
      else if (due) window.setTimeout(() => { if (G.phase === 'home') show(); }, 1200);      // back on the first page, never over the results or in play
    });
    if (due) window.setTimeout(() => { if (G.phase === 'home') show(); }, 6000);
    register();
  },
};
