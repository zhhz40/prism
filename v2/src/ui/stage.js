// Prism Tag v2 - the stage of the home screen (SPEC 15.4): the blaster in the player's first slot, large, over a soft still
// of the training place. Nothing 3D runs behind the menus for it: a picture, a cut-out and one shadow that is in the still.
//
// Where the real files go: `stage-pack.js` beside index.html (made by tools/stagepack.cjs from assets/stage/) sets
//   window.PT_STAGE = { still: 'data:image/webp;base64,…',      the place, 2.2 : 1, with the shadow of a blaster at BOX
//                       guns: { forge: 'data:image/webp;…' } }   finished pictures of blasters in the Stock finish, muzzle to
//                                                               the left, clear ground, trimmed to the model, BOX.w : BOX.h
// Every blaster (and every other finish) without a picture there: its studio picture (gunpic.js) at once, and the live one,
// drawn large by Viewmodel.picture with { view: 'stage' }, as soon as its pack is in.
// Without the pack the ground stays plain graphite and the blaster still stands on it.
import { WEAPONS } from '../core/const.js';
import { markOf } from '../core/economy.js';
import { studio, trim } from './gunpic.js';

/** The blaster's place in the still, in parts of its width and height (see .st-gun in screens.css). */
export const BOX = { x: 0.325, y: 0.36, w: 0.54, h: 0.42, still: 2.2 };
let asked = false; const waiting = new Set();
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

/** o: { h, vm(): the Viewmodel or null, G, line(id): class of the quality step }. Returns { el, paint(), drop() }. */
export function makeStage(o) {
  const { h, G } = o, ground = h('div', { class: 'st-still' }), gun = h('div', { class: 'st-gun' });
  const name = h('b'), kind = h('span'), line = h('i', { class: 'q-line' }), plate = h('div', { class: 'st-plate' }, name, kind, line);
  const el = h('div', { class: 'st-stage', 'aria-hidden': 'true' }, h('div', { class: 'st-box' }, ground, gun), h('div', { class: 'sc-scrim' }), plate);
  let key = '', turn = 0, live = true, there = 0, shown = -1;
  G.still = true;                                                      // the stage covers the whole screen: Engine draws nothing behind it
  pack((p) => { if (live && p.still) load(p.still, (im) => { if (im && live) { ground.replaceChildren(im); ground.classList.add('is-in'); } }); });
  /** The first picture of a weapon slides in; the live one that takes its place does not. */
  function put(node) { const again = shown === turn; shown = turn; gun.replaceChildren(node); if (again) return; gun.classList.remove('is-in'); void gun.offsetWidth; gun.classList.add('is-in'); }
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
      name.textContent = w.name + (mk > 1 ? ' Mk ' + 'I'.repeat(mk) : ''); kind.textContent = w.cls; plate.className = 'st-plate ' + o.line(id);
      const done = window.PT_STAGE && window.PT_STAGE.guns && skin === 'stock' && window.PT_STAGE.guns[id];
      if (done) load(done, (im) => { if (im && live && mine === turn) put(im); else if (live) shoot(id, skin, mk, mine); });
      else { if (skin === 'stock') studio(id, (im) => { if (im && live && mine === turn && there !== mine) { const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight; c.getContext('2d').drawImage(im, 0, 0); put(c); } }); shoot(id, skin, mk, mine); }
    },
    drop() { live = false; turn++; G.still = false; for (const c of gun.querySelectorAll('canvas')) { c.width = 0; c.height = 0; } },
  };
}
