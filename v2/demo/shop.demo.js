// Demo for the money screens (SPEC 12.5): the wallet and the daily reward on the home screen, every shop tab, locked
// items, the confirm sheet, the results screen with cash, and the lobby with Fair play. It starts the screens bench
// (demo/screens.demo.js: fake G, Flow, Sensors, Sound, Pay and Ads) and adds its own steps to it.
//   node tools/shot.cjs demo/shop.demo.js --steps home,blasters,fam-sniper,gun,gun-buy,cross,finishes,beams,boosts,cash,locked,confirm,end,lobby-fair --w 844 --h 390
import './screens.demo.js';

const D = window.__demo, { G, Pay, Ads, demo, STEPS, reseed, goHome, goLobby, goEnd, tap, frames, C, ctx } = D;
const $ = (sel) => document.querySelector(sel);
const card = (id) => '#shopItem-' + id.replace(/:/g, '-');
const down = (sel, to) => { const b = $(sel); if (b) b.scrollTop = to == null ? b.scrollHeight : to; };

// ---- stand-ins for the halves other modules bring: the picture of a model (here a painted block with the finish's
// colours and the blaster's code on it) and the try-out on the range
Object.assign(demo, { pics: 'on', asked: [], dropped: 0 });
ctx.mods.Viewmodel = {
  picture(id, skin, cb, o) {
    demo.asked.push({ id, skin, ...o });
    if (demo.pics === 'none') { cb(null); return; }
    setTimeout(() => {
      const c = document.createElement('canvas'), w = C.WEAPONS[id], s = C.SKINS.find((x) => x.id === skin) || C.SKINS[0], hex = (n) => '#' + n.toString(16).padStart(6, '0');
      c.width = o.w; c.height = o.h;
      const g = c.getContext('2d'), long = { sidearm: 0.42, smg: 0.6, blade: 0.5 }[w.fam] || 0.88, L = o.w * long, x = (o.w - L) / 2, y = o.h * 0.42, t = Math.min(o.h * 0.22, L * 0.16), paint = g.createLinearGradient(x, y, x + L, y + t);
      paint.addColorStop(0, hex(s.body)); paint.addColorStop(1, hex(s.alt != null ? s.alt : s.accent));
      g.fillStyle = paint; g.fillRect(x, y, L * 0.72, t); g.fillRect(x + L * 0.72, y + t * 0.3, L * 0.28, t * 0.35); g.fillRect(x + L * 0.26, y + t, L * 0.09, t * 1.3); g.fillRect(x + L * 0.46, y + t, L * 0.1, t * 1.7);
      g.fillStyle = hex(w.tint); g.fillRect(x + L * 0.2, y + t * 0.35, L * 0.3, t * 0.2);
      cb(c);
    }, 10);
  },
  dropPictures() { demo.dropped++; },
};
ctx.mods.Client = Object.assign(ctx.mods.Client || {}, { async tryOut(id) {
  D.rec('tryOut', id);
  if (demo.tryFails) return false;
  G.role = 'solo'; G.meId = 'me'; G.tryOut = id; G.world = 'sim'; D.setPhase('countdown'); D.setPhase('play');
  return true;
} });
D.bus.on('phase', (e) => { if (e.to === 'home' && e.from === 'play') Promise.resolve().then(() => { G.tryOut = ''; }); });

/** Every step starts from the same player and the same switches. o: see reseed() + { store, ads }. */
function start(o = {}) {
  Pay.provider = o.store ? 'test' : 'off'; Pay.enabled = !!o.store; Pay.canRedeem = !!o.store;
  demo.pics = 'on'; demo.tryFails = false; G.tryOut = '';
  Ads.on = !!o.ads; demo.payWhy = ''; demo.adWhy = ''; demo.adMs = null;
  reseed(o);
  goHome();
}
const gun = (id) => { tap('#shopFams [data-v="' + C.WEAPONS[id].fam + '"]'); tap(card('b:' + id)); };
function cross(c) { start(); if (c) D.setCfg(G, 'cross', c); tap('#btnSettings'); tap('#btnCross'); }
function shop(tab, o) { start(o); tap('#btnShop'); if (tab) tap('#shopTab-' + tab); }

const PHONES = {
  good: { os: 'Android', osv: 16, model: 'Pixel 8', browser: 'Chrome', bv: 143, chip: 'Mali-G715', fps: 58, slow: 24, cam: { w: 1920, h: 1080, fps: 30, delay: 96 }, turn: 60, north: true, step: 60, find: { state: 'on', ms: 40, where: 'worker', gpu: true },
    cover: { route: 'gpu', why: '', here: true, ms: 120, state: 'on', step: 0 }, line: 2, sound: 2, mem: 8, cores: 9 },
  long: { os: 'Android', osv: 16, model: 'motorola edge 60 neo 5G', browser: 'Samsung', bv: 129, chip: 'Immortalis-G925', fps: 118, slow: 124, cam: { w: 1920, h: 1080, fps: 60, delay: 96 }, turn: 118, north: false, step: 118, find: { state: 'loading', ms: 0, where: 'page', gpu: false },
    cover: { route: 'cpu', why: '', here: false, ms: 0, state: 'absent', step: 0, wire: 25.6e6 }, line: 1, sound: 1, mem: 8, cores: 9 },
  old: { os: 'iOS', osv: 17, model: 'iPhone', browser: 'In an app', bv: 0, chip: '', fps: 0, slow: 0, cam: { w: 0, h: 0, fps: 0, delay: 0 }, turn: 0, north: false, step: 0, find: { state: 'failed', ms: 0, where: 'worker', gpu: false }, cover: { route: '', why: 'old', here: false, ms: 0, state: 'off', step: 0 }, line: 0, sound: 0, mem: 0, cores: 0 },
  held: { os: 'iOS', osv: 26, model: 'iPhone', browser: 'Safari', bv: 26, chip: 'Apple GPU', fps: 60, slow: 18, cam: { w: 1920, h: 1080, fps: 30, delay: 80 }, turn: 60, north: true, step: 60, find: { state: 'on', ms: 40, where: 'worker', gpu: true },
    cover: { route: 'cpu', why: '', here: false, ms: 0, state: 'absent', step: 0, wire: 25.6e6 }, line: 2, sound: 2, mem: 0, cores: 4, held: true, last: { secs: 170, first: 60, end: 30, held: 2, tier: 0, heat: 1, w: 1920, h: 1080, cam: 30, cover: 160, find: 0 } },
  no: { os: 'iOS', osv: 0, model: 'iPhone', browser: 'Safari', bv: 0, chip: 'Apple GPU', fps: 60, slow: 18, cam: { w: 0, h: 0, fps: 0, delay: 0 }, no: { camera: true, motion: true }, help: 'Motion sensor access was refused. Close this app, open it again and tap Allow when the phone asks for motion and orientation.', turn: 0, north: false, step: 0,
    find: { state: 'off', ms: 0, where: 'worker', gpu: false }, cover: { route: '', why: 'old', here: false, ms: 0, state: 'off', step: 0 }, line: 0, sound: 2, mem: 0, cores: 6 },
};
ctx.mods.Check = async (env, say) => { demo.checks = (demo.checks || 0) + 1; demo.stop = env.stop; demo.ended = 0; env.stop.end = () => { demo.ended++; }; const r = { no: {}, ...demo.found }; say(r, 0.4); if (demo.half) { await new Promise(() => {}); } say(r, 1); return r; };
function checked(r) { demo.found = r; G.cfg.arSafety = true; tap('#btnSettings'); tap('#cfgTab-place'); tap('#btnCheck'); }

Object.assign(STEPS, {
  // home
  home: () => start(),
  'home-claimed': async () => { start(); tap('#dailyClaim'); await frames(2); },
  'home-new': () => start({ fresh: true }),
  // the shop, tab by tab
  blasters: () => shop('blasters'),
  'blasters-2': () => { shop('blasters'); down('.sh-body'); },
  ...Object.fromEntries(C.FAMS.map(([f]) => ['fam-' + f, () => { shop('blasters'); tap('#shopFams [data-v="' + f + '"]'); }])),
  gun: () => { shop('blasters'); tap(card('b:pulse')); },
  'gun-buy': () => { shop('blasters', { cash: 9000 }); gun('forge'); },
  'gun-locked': () => { shop('blasters'); gun('cadence'); },
  'gun-equip': () => { shop('blasters'); gun('spark'); },
  'gun-nums': () => { shop('blasters'); gun('scatter'); tap('#shopNums'); },
  'gun-max': () => { shop('blasters'); D.Econ.grant(G.profile, { items: ['m:longshot:3'] }, Date.now(), 'demo'); gun('longshot'); },
  'gun-blade': () => { shop('blasters'); gun('edge'); },
  'gun-flat': () => { shop('blasters'); demo.pics = 'none'; gun('scatter'); },
  'end-shop': async () => { start(); goEnd('win'); await frames(2); tap('#btnEndShop'); },
  'pause-try': async () => { shop('blasters'); gun('volt'); await ctx.mods.Client.tryOut('volt'); D.Flow.pause(true); },
  'code-bad': async () => { shop('cash', { store: true }); down('.sh-body'); $('#shopCode').value = 'NOPE-1234'; tap('#shopRedeem'); await new Promise((r) => setTimeout(r, 120)); },
  cross: () => cross(),
  'cross-2': () => { cross({ style: 'crossdot', color: 1, size: 8, gap: 5, thick: 2, outline: true, alpha: 10, move: true }); down('#crParts'); },
  'cross-bad': () => { cross(); const f = $('#crCode'); f.focus(); f.value = 'PX-000000'; f.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); },
  // the phone check with a phone that is not there: demo.found = what it finds, demo.half = it stays in the middle of the run
  check: () => { start(); demo.half = true; checked(PHONES.good); },
  'check-done': async () => { start(); demo.half = false; checked(PHONES.good); await frames(3); },
  'check-long': async () => { start(); demo.half = false; checked(PHONES.long); await frames(3); },
  'check-old': async () => { start(); demo.half = false; checked(PHONES.old); await frames(3); },
  'check-held': async () => { start(); demo.half = false; checked(PHONES.held); await frames(3); },
  'check-no': async () => { start(); demo.half = false; checked(PHONES.no); await frames(3); },
  finishes: () => shop('finishes'),
  'finishes-look': () => { shop('finishes'); tap(card('f:frost')); },
  'finishes-2': () => { shop('finishes'); down('.sh-body'); },
  beams: () => shop('beams'),
  boosts: () => shop('boosts'),
  cash: () => shop('cash'),
  'cash-claimed': () => shop('cash', { claimed: true }),
  'cash-store': () => shop('cash', { store: true }),
  'cash-store-2': () => { shop('cash', { store: true }); down('.sh-body'); },
  // locked items say what is missing
  locked: async () => { shop('blasters', { fresh: true }); gun('volt'); tap('#shopBuyGun'); await frames(2); },
  'locked-cash': async () => { shop('finishes'); tap(card('f:gold')); tap('#shopTake'); await frames(2); },
  // buying asks once, then shows the new balance
  confirm: () => { shop('blasters'); gun('volt'); tap('#shopBuyGun'); },
  bought: async () => { shop('blasters'); gun('volt'); tap('#shopBuyGun'); tap('#shopBuy'); await frames(2); },
  'confirm-upgrade': () => { shop('blasters', { cash: 4000 }); gun('scatter'); tap(card('m:scatter:2') + ' .sh-act'); },
  slot: () => { shop('blasters'); gun('scatter'); tap('#shopEquip1'); },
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
  'lobby-fair-2': async () => { start(); goLobby({ fair: true }); await frames(3); tap('#btnMatch'); tap('#btnMatchMore'); down('.sc-modal-body'); },
  'lobby-fair-guest': () => { start(); goLobby({ guest: true, fair: true }); },
});

/** Controls of the money screens that are smaller than a thumb (44 px). */
window.__small = () => {
  const out = [];
  for (const el of document.querySelectorAll('.sc-m-shop button, .sc-m-shop input, .sc-m-cross input, .sc-m-cross button:not(.sc-seg-b), .sc-m-check button, #btnCross, #btnCheck, #btnEndShop, #dailyClaim, #btnShop, #btnAdCash, #lbFair')) {
    if (!el.getClientRects().length || el.closest('[inert]')) continue;
    const r = el.getBoundingClientRect();
    if (Math.min(r.width, r.height) < (el.classList.contains('cr-preset') ? 40 : 43.5)) out.push((el.id || el.getAttribute('data-k') || el.className) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height));
  }
  return out;
};
const info = window.__info;
window.__info = () => ({ ...info(), small: window.__small(), cash: G.profile.cash });
