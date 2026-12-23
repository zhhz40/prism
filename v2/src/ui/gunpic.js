// Prism Tag v2 - pictures of the real blasters for the shop and the home screen (SPEC 14.8, 14.12). Two kinds:
//   studio   pics-pack.js beside the page: every blaster in the Stock finish, taken once by tools/gunpics.cjs with the
//            game's own renderer. Small, all of them in one file, there at once: no weapon pack is loaded for them.
//   live     drawn now by Viewmodel.picture from the weapon's own pack: the chosen finish, the upgrade mark, a large view.
// A place shows the studio picture first and the live one takes over when it is there; both are taken from the same angle
// and cut to the weapon, so only the finish changes. A picture is asked for when its place is on screen, at the size it is
// shown, and let go when the shop closes. Where there is neither, a flat drawing stands in its place.
const MOST = 40;                      // pictures kept while the shop is open: a repaint of the sheet reuses them at once

let asked = false; const queue = [], IMG = new Map();
/** The studio picture of blaster `id` as an image, or null when there is none. */
export function studio(id, done) {
  const now = () => {
    const P = window.PT_PICS, src = P && P.v === 1 && P.pics[id]; if (!src) { done(null); return; }
    const have = IMG.get(id); if (have) { if (have.complete && have.naturalWidth) done(have); else { have.addEventListener('load', () => done(have)); have.addEventListener('error', () => done(null)); } return; }
    const im = new Image(); IMG.set(id, im); im.addEventListener('load', () => done(im)); im.addEventListener('error', () => done(null)); im.src = src;
  };
  if (window.PT_PICS) { now(); return; }
  queue.push(now); if (asked) return; asked = true;
  const s = document.createElement('script'), go = () => { s.remove(); asked = !!window.PT_PICS; for (const f of queue.splice(0)) f(); };
  s.src = 'pics-pack.js'; s.async = true; s.onload = s.onerror = go; document.head.appendChild(s);
}
/** A copy of a picture cut to what is drawn in it, so a weapon fills its place whatever its shape. */
export function trim(src) {
  const w = src.width, ht = src.height, c = document.createElement('canvas'), g = c.getContext('2d'); c.width = w; c.height = ht; g.drawImage(src, 0, 0);
  const d = g.getImageData(0, 0, w, ht).data; let x0 = w, x1 = 0, y0 = ht, y1 = 0;
  for (let y = 0; y < ht; y += 2) for (let x = 0; x < w; x += 2) if (d[(y * w + x) * 4 + 3] > 24) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  if (x1 <= x0 || y1 <= y0) return c;
  x0 = Math.max(0, x0 - 2); y0 = Math.max(0, y0 - 2); const W = Math.min(w, x1 + 4) - x0, H = Math.min(ht, y1 + 4) - y0;
  c.width = W; c.height = H; g.drawImage(src, x0, y0, W, H, 0, 0, W, H);
  return c;
}
/** Is a live picture worth it? Not where the studio one already shows the same thing, small; and the cards of a whole
 *  family do not each fetch their pack: they show a finish only if the weapon is at hand anyway. */
export const wantsLive = (a, here) => (a.big || a.skin !== 'stock' || a.mk > 1) && (!a.card || here);

/** o: { vm(): the Viewmodel or null, art(id, skin, plain): the flat drawing, h }. */
export function makePics(o) {
  const kept = new Map(), waiting = new Map();
  let eye = null, turn = 0;
  const px = (v, k) => Math.max(8, Math.round(v * k));
  function free(c) { if (c) { c.width = 0; c.height = 0; } }
  function show(el, c) { el.classList.add('is-real'); el.replaceChildren(c); }
  function plain(el, a) { if (!el.classList.contains('is-real')) el.replaceChildren(o.art(a.id, a.skin, false)); }
  function ask(el) {
    const a = waiting.get(el); if (!a) return;
    waiting.delete(el); if (eye) eye.unobserve(el);
    const W = el.clientWidth, H = el.clientHeight, vm = o.vm(), mine = turn;
    if (!el.isConnected || !W || !H) return;
    const k = Math.min(2, window.devicePixelRatio || 1), w = px(W, k), h = px(H, k), key = a.key + '|' + w + 'x' + h, have = kept.get(key);
    if (have) { kept.delete(key); kept.set(key, have); show(el, have); return; }
    const live = !!vm && wantsLive(a, typeof vm.here !== 'function' || vm.here(a.id)); let there = false;
    const put = (src, at, name) => {
      const c = document.createElement('canvas'), s = Math.min(w / src.width, h / src.height) * 0.96, dw = src.width * s, dh = src.height * s;      // my own copy: the same picture may stand in two places
      c.width = w; c.height = h; c.setAttribute('aria-hidden', 'true'); c.dataset.pic = name;
      const g = c.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(src, (w - dw) / 2, (h - dh) / 2, dw, dh);
      if (at) { free(kept.get(at)); kept.set(at, c); for (const [q, old] of kept) { if (kept.size <= MOST) break; if (!old.isConnected) { free(old); kept.delete(q); } } }
      if (el.isConnected) show(el, c);
    };
    studio(a.id, (im) => {
      if (mine !== turn || there) return;
      if (im) put(im, live ? '' : key, 'studio'); else if (!live) { if (vm) drawn(); else plain(el, a); }
    });
    const drawn = () => vm.picture(a.id, a.skin, (src) => {
      if (mine !== turn) return; there = true;
      if (src && src.width && src.height) { const c = trim(src); put(c, key, 'live'); free(c); } else plain(el, a);
    }, { w, h, mk: a.mk, view: 'stage' });
    if (live) drawn();
  }
  return {
    /** A place for the picture of a blaster; its size comes from the style sheet (class cls). a: { mk, cls, view }. */
    el(id, skin, a = {}) {
      const el = o.h('span', { class: 'sh-pic' + (a.cls ? ' ' + a.cls : ''), 'aria-hidden': 'true' }, o.art(id, skin, true));
      waiting.set(el, { id, skin, mk: a.mk || 1, big: a.view === 'stage', card: a.cls === 'sh-card-pic', key: id + '|' + skin + '|' + (a.mk || 1) + (a.view || '') });
      return el;
    },
    /** The sheet was painted: watch the new places inside `box`, the element that scrolls. Those already seen before fill in at once. */
    watch(box) {
      if (!box.isConnected) { const mine = turn; window.requestAnimationFrame(() => { if (mine === turn && box.isConnected) this.watch(box); }); return; }      // the sheet is still being put together
      for (const el of waiting.keys()) if (!el.isConnected) waiting.delete(el);
      if (eye) eye.disconnect();
      if (typeof window.IntersectionObserver !== 'function') { for (const el of [...waiting.keys()]) ask(el); return; }
      eye = new window.IntersectionObserver((list) => { for (const e of list) if (e.isIntersecting) ask(e.target); }, { root: box, rootMargin: '90px 0px' });
      const b = box.getBoundingClientRect();
      for (const el of [...waiting.keys()]) { const r = el.getBoundingClientRect(); if (r.bottom > b.top && r.top < b.bottom && r.right > b.left && r.left < b.right) ask(el); else eye.observe(el); }
    },
    /** The shop closed: give the memory back. */
    drop() {
      turn++; waiting.clear(); if (eye) eye.disconnect(); eye = null;
      for (const c of kept.values()) free(c);
      kept.clear();
      const vm = o.vm(); if (vm) vm.dropPictures();
    },
    get size() { return kept.size; },
  };
}
