// Prism Tag v2 - the stage of the home screen (SPEC 15.4): the weapon in the player's first slot, large, on a table in the
// sun with our yard behind it. Nothing 3D runs behind the menus for it: a still, a cut-out of the weapon, and the shadow
// that this very cut-out casts on the table (shade, below), so every weapon stands there whatever its shape.
//
// Where the real files go: `stage-pack.js` beside index.html (made by tools/stagepack.cjs from assets/stage/) sets
//   window.PT_STAGE = { still: 'data:image/webp;base64,…',      the place, 2.2 : 1, with an empty table top from 64% down
//                       aim: 'data:image/webp;…',             two halves for the crosshair page (tools/look/aim.py)
//                       guns: { forge: 'data:image/webp;…' } }   finished pictures of blasters in the Stock finish, muzzle to
//                                                               the left, clear ground, trimmed to the model, BOX.w : BOX.h
//                       modes: { horde: 'data:image/webp;…' } }   one picture of each mode, 8 : 5, taken in the game itself (tools/look/modes.cjs)
// Every weapon (and every other finish) without a picture there: its studio picture (gunpic.js) at once, and the live one,
// drawn large by Viewmodel.picture with { view: 'stage' }, as soon as its pack is in.
// Without the pack the ground stays plain graphite and the blaster still stands on it.
import { WEAPONS } from '../core/const.js';
import { markOf } from '../core/economy.js';
import { studio, trim } from './gunpic.js';

/** The blaster's place in the still, in parts of its width and height (see .st-gun in screens.css). */
export const BOX = { x: 0.33, y: 0.3, w: 0.57, h: 0.46, still: 2.2 };
/** How the sun of the still falls on the table: for each part of height a shadow point goes this far right and up the picture. */
const SUN = { x: 0.2, y: 0.2, dark: 0.66 }, FOOT = 0.05;
/** The weapon (a canvas or a picture) with its own shadow under it: the outline laid flat on the table, soft where it is
 *  high above the wood and dark where it touches it. No canvas filter: Safari has none. */
function shade(src) {
  const w = src.naturalWidth || src.width, ht = src.naturalHeight || src.height, out = document.createElement('canvas'), g = out.getContext('2d');
  const foot = Math.ceil(ht * FOOT), W = w + Math.ceil(ht * SUN.x) + foot, H = ht + foot; out.width = W; out.height = H;
  const k = Math.min(1, 300 / W), sw = Math.ceil(W * k), sh = Math.ceil(H * k);
  const flat = (from) => {                                             // from: only what is lower than this part of the height
    const c = document.createElement('canvas'), q = c.getContext('2d'), y = Math.round(ht * from); c.width = sw; c.height = sh;
    q.setTransform(k, 0, -SUN.x * k, SUN.y * k, SUN.x * k * ht, (ht - ht * SUN.y) * k); q.drawImage(src, 0, y, w, ht - y, 0, y, w, ht - y);
    q.setTransform(1, 0, 0, 1, 0, 0); q.globalCompositeOperation = 'source-in'; q.fillStyle = '#0a0705'; q.fillRect(0, 0, sw, sh);
    return c;
  };
  g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  const soft = (c, r, a) => { const n = 18; g.globalAlpha = a / n * 1.6; for (let i = 0; i < n; i++) { const d = r * Math.sqrt((i + 0.5) / n), t = i * 2.4; g.drawImage(c, 0, 0, sw, sh, Math.cos(t) * d, Math.sin(t) * d * 0.45, W, H); } };
  const far = flat(0), low = flat(0.8), toe = flat(0.94);
  soft(far, ht * 0.03, SUN.dark); soft(low, ht * 0.018, 0.4); soft(toe, ht * 0.03, 0.8); soft(toe, ht * 0.01, 0.7);
  g.globalAlpha = 1; g.drawImage(src, 0, 0, w, ht);
  for (const c of [low, far, toe]) c.width = c.height = 0;
  return out;
}
let asked = false; const waiting = new Set();
/** The still is there as `--still` for every screen that stands in front of it (lobby, shop). */
export const askStill = () => pack(() => {});
/** The two halves the crosshair page aims at (noon and after dark) as a loaded picture; nothing when the pack is not there. */
export const askAim = (then) => pack((p) => { if (p.aim) load(p.aim, then); });
/** The picture of a mode (Solo practice, Match): a box of its shape at once, the picture in it as soon as the pack is there, so nothing moves. */
export function modePic(h, id) {
  const el = h('span', { class: 'st-mode', 'aria-hidden': 'true' });
  pack((p) => { const src = p.modes && p.modes[id]; if (src) load(src, (im) => { if (im) { im.alt = ''; el.replaceChildren(im); } }); });
  return el;
}
function pack(then) {
  if (window.PT_STAGE) { then(window.PT_STAGE); return; }
  waiting.add(then);
  if (asked) return; asked = true;
  const s = document.createElement('script'); s.src = 'stage-pack.js'; s.async = true;
  s.onload = () => { const p = window.PT_STAGE; if (p && p.still) document.documentElement.style.setProperty('--still', 'url(' + p.still + ')'); if (p) for (const f of waiting) f(p); waiting.clear(); };
  s.onerror = () => waiting.clear();
  document.head.appendChild(s);
}
const load = (src, done) => { const im = new Image(); im.onload = () => done(im); im.onerror = () => done(null); im.src = src; };

/** o: { h, vm(): the Viewmodel or null, G }. Returns { el, paint(), drop() }. */
export function makeStage(o) {
  const { h, G } = o, ground = h('div', { class: 'st-still' }), gun = h('div', { class: 'st-gun' });
  const name = h('b'), plate = h('div', { class: 'st-plate' }, name);
  const el = h('div', { class: 'st-stage', 'aria-hidden': 'true' }, h('div', { class: 'st-box' }, ground, gun), h('div', { class: 'sc-scrim' }), plate);
  let key = '', turn = 0, live = true, there = 0, shown = -1;
  G.still = true;                                                      // the stage covers the whole screen: Engine draws nothing behind it
  pack((p) => { if (live && p.still) load(p.still, (im) => { if (im && live) { ground.replaceChildren(im); ground.classList.add('is-in'); } }); });
  /** The first picture of a weapon slides in; the live one that takes its place does not. */
  function put(src) { const again = shown === turn, node = shade(src); shown = turn; if (src.getContext) src.width = src.height = 0; gun.replaceChildren(node); if (again) return; gun.classList.remove('is-in'); void gun.offsetWidth; gun.classList.add('is-in'); }
  function shoot(id, skin, mk, mine) {
    const vm = o.vm(), r = gun.getBoundingClientRect(), W = gun.offsetWidth, H = gun.offsetHeight;
    if (!vm || typeof vm.picture !== 'function' || !W || !r.width) return;
    const k = Math.min(1024 / W, 2, Math.max(1.5, window.devicePixelRatio || 1));
    vm.picture(id, skin, (src) => {
      if (!live || mine !== turn || !src || !src.width) return;
      there = mine; put(trim(src));
    }, { w: Math.round(W * k), h: Math.round(H * k), mk, view: 'stage' });
  }
  return {
    el,
    /** The blaster in the first slot, again only when it, its finish or its mark changed. */
    paint() {
      const p = G.profile, id = p.slots[0], w = WEAPONS[id], mk = markOf(p, id), skin = p.skin || 'stock', now = id + '|' + skin + '|' + mk;
      if (now === key || !w) return;
      key = now; const mine = ++turn;
      name.textContent = w.name + (mk > 1 ? ' Mk ' + 'I'.repeat(mk) : '');
      const done = window.PT_STAGE && window.PT_STAGE.guns && skin === 'stock' && window.PT_STAGE.guns[id];
      if (done) load(done, (im) => { if (im && live && mine === turn) put(im); else if (live) shoot(id, skin, mk, mine); });
      else { if (skin === 'stock') studio(id, (im) => { if (im && live && mine === turn && there !== mine) { const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0); put(c); } }); shoot(id, skin, mk, mine); }
    },
    drop() { live = false; turn++; G.still = false; for (const c of gun.querySelectorAll('canvas')) { c.width = 0; c.height = 0; } },
  };
}
