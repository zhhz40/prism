// Demo for the money screens (SPEC 12.5): the wallet and the daily reward on the home screen, every shop tab, locked
// items, the confirm sheet, the results screen with cash, and the lobby with Fair play. It starts the screens bench
// (demo/screens.demo.js: fake G, Flow, Sensors, Sound, Pay and Ads) and adds its own steps to it.
//   node tools/shot.cjs demo/shop.demo.js --steps home,blasters,finishes,beams,boosts,cash,locked,confirm,end,lobby-fair --w 844 --h 390
import './screens.demo.js';

const D = window.__demo, { G, Pay, Ads, demo, STEPS, reseed, goHome, goLobby, goEnd, tap, frames } = D;
const $ = (sel) => document.querySelector(sel);
const card = (id) => '#shopItem-' + id.replace(/:/g, '-');
const down = (sel, to) => { const b = $(sel); if (b) b.scrollTop = to == null ? b.scrollHeight : to; };

/** Every step starts from the same player and the same switches. o: see reseed() + { store, ads }. */
function start(o = {}) {
  Pay.provider = o.store ? 'test' : 'off'; Pay.enabled = !!o.store; Pay.canRedeem = !!o.store;
  Ads.on = !!o.ads; demo.payWhy = ''; demo.adWhy = ''; demo.adMs = null;
  reseed(o);
  goHome();
}
function shop(tab, o) { start(o); tap('#btnShop'); if (tab) tap('#shopTab-' + tab); }

Object.assign(STEPS, {
  // home
  home: () => start(),
  'home-claimed': async () => { start(); tap('#dailyClaim'); await frames(2); },
  'home-new': () => start({ fresh: true }),
  // the shop, tab by tab
  blasters: () => shop('blasters'),
  'blasters-2': () => { shop('blasters'); down('.sh-body'); },
  finishes: () => shop('finishes'),
  'finishes-2': () => { shop('finishes'); down('.sh-body'); },
  beams: () => shop('beams'),
  boosts: () => shop('boosts'),
  cash: () => shop('cash'),
  'cash-claimed': () => shop('cash', { claimed: true }),
  'cash-store': () => shop('cash', { store: true }),
  'cash-store-2': () => { shop('cash', { store: true }); down('.sh-body'); },
  // locked items say what is missing
  locked: async () => { shop('blasters', { fresh: true }); tap(card('b:volt') + ' .sh-act'); await frames(2); },
  'locked-cash': async () => { shop('finishes'); tap(card('f:gold') + ' .sh-act'); await frames(2); },
  // buying asks once, then shows the new balance
  confirm: () => { shop('blasters'); tap(card('b:volt') + ' .sh-act'); },
  bought: async () => { shop('blasters'); tap(card('b:volt') + ' .sh-act'); tap('#shopBuy'); await frames(2); },
  'confirm-upgrade': () => { shop('blasters', { cash: 4000 }); tap(card('m:scatter:2') + ' .sh-act'); },
  slot: () => { shop('blasters'); tap(card('b:scatter') + ' .sh-act'); },
  'confirm-pack': async () => { shop('cash', { store: true }); await frames(2); tap('#shopPack-cash2 .sh-act'); },
  // results with cash
  end: () => { start(); goEnd('win'); },
  'end-ad': () => { start({ ads: true }); goEnd('win'); },
  'end-ad-done': async () => { start({ ads: true }); goEnd('win'); await frames(2); demo.adMs = 0; tap('#btnAdCash'); await new Promise((r) => setTimeout(r, 60)); },
  'end-levels': () => { start({ ads: true }); goEnd('horde', { role: 'host' }); },
  'end-levels-2': async () => { start({ ads: true }); goEnd('horde', { role: 'host' }); await frames(2); down('.sc-end-body'); },
  'end-2': async () => { start({ ads: true }); goEnd('win'); await frames(2); down('.sc-end-body'); },
  // lobby
  'lobby-fair': () => { start(); goLobby({ fair: true }); },
  'lobby-fair-2': async () => { start(); goLobby({ fair: true }); await frames(3); down('.sc-lb-body'); },
  'lobby-fair-guest': () => { start(); goLobby({ guest: true, fair: true }); },
});

/** Controls of the money screens that are smaller than a thumb (44 px). */
window.__small = () => {
  const out = [];
  for (const el of document.querySelectorAll('.sc-m-shop button, .sc-m-shop input, #dailyClaim, #btnShop, #btnAdCash, #lbFair')) {
    if (!el.getClientRects().length || el.closest('[inert]')) continue;
    const r = el.getBoundingClientRect();
    if (Math.min(r.width, r.height) < 43.5) out.push((el.id || el.getAttribute('data-k') || el.className) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
  }
  return out;
};
const info = window.__info;
window.__info = () => ({ ...info(), small: window.__small(), cash: G.profile.cash });
