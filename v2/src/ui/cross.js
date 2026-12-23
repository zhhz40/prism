// Prism Tag v2 - the crosshair page of Settings (SPEC 14.7, 14.12): a preview over a bright and a dark scene drawn in
// code that never scrolls away, five presets after the default, every part of the crosshair, and the code friends swap.
import { CROSS_DEFAULT, CROSS_STYLES, CROSS_COLORS, CROSS_RANGE, cleanCross, crossCode, crossFrom } from '../core/crosshair.js';
import { paintCross } from '../hud/cross.js';

/** The default first, then five that read well over a camera picture. */
export const PRESETS = [
  ['Dot', CROSS_DEFAULT],
  ['Cross', { style: 'cross', color: 1, size: 6, gap: 3, thick: 2, outline: true, alpha: 10, move: false }],
  ['Open cross', { style: 'crossdot', color: 0, size: 7, gap: 5, thick: 2, outline: true, alpha: 10, move: true }],
  ['T', { style: 'tee', color: 2, size: 7, gap: 4, thick: 2, outline: true, alpha: 10, move: false }],
  ['Ring', { style: 'circledot', color: 3, size: 9, gap: 3, thick: 2, outline: true, alpha: 9, move: false }],
  ['Chevron', { style: 'chevron', color: 5, size: 8, gap: 0, thick: 3, outline: true, alpha: 10, move: false }],
];
const same = (a, b) => crossCode(a) === crossCode(b);
/** A crosshair out of whatever was pasted: the bare code, or a message with one in it. Null when there is none. */
export function readCode(text) {
  const t = String(text == null ? '' : text), whole = crossFrom(t); if (whole) return whole;
  for (const m of t.toUpperCase().match(/PX[-\s]?[2-9A-Z]{6}(?![2-9A-Z])/g) || []) { const c = crossFrom(m); if (c) return c; }
  return null;
}
/** Which parts change the picture for a style: the rest is not shown. */
export const partsOf = (style) => ({ size: true, gap: style !== 'dot', thick: style !== 'dot', move: style !== 'dot' });

let pad = null;
/** Puts a crosshair with its middle on x, y, exactly as the play screen draws it; k = canvas px per crosshair px, open = how far the spread pushes it apart. */
export function putCross(g, cross, x, y, k, open) {
  const c = cleanCross(cross), n = 2 * Math.ceil(52 * k);
  if (!pad) pad = document.createElement('canvas'); pad.width = pad.height = n;
  paintCross(pad.getContext('2d'), c, open, k, n, n);
  g.save(); g.globalAlpha = c.alpha / 10; g.drawImage(pad, Math.round(x - n / 2), Math.round(y - n / 2)); g.restore();
}

// ---------------------------------------------------------------- the two scenes: a street at noon, a room at night
function box(g, x, y, w, h, c) { g.fillStyle = c; g.fillRect(x, y, w, h); }
function drone(g, x, y, r, body, eye) {
  g.fillStyle = 'rgba(0,0,0,.18)'; g.beginPath(); g.ellipse(x, y + r * 2.5, r * 1.1, r * 0.22, 0, 0, 6.2832); g.fill();
  box(g, x - r * 1.7, y - r * 0.2, r * 3.4, r * 0.22, body);
  for (const s of [-1, 1]) { g.fillStyle = body; g.beginPath(); g.ellipse(x + s * r * 1.7, y - r * 0.28, r * 0.7, r * 0.12, 0, 0, 6.2832); g.fill(); }
  g.fillStyle = body; g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill();
  g.fillStyle = eye; g.beginPath(); g.arc(x, y + r * 0.1, r * 0.34, 0, 6.2832); g.fill();
}
function scenes(g, w, h) {
  const m = w / 2, sky = g.createLinearGradient(0, 0, 0, h * 0.62);
  g.save(); g.beginPath(); g.rect(0, 0, m, h); g.clip();
  sky.addColorStop(0, '#9cc9ee'); sky.addColorStop(1, '#eef6fa'); box(g, 0, 0, m, h * 0.62, sky);
  box(g, 0, h * 0.18, m * 0.4, h * 0.5, '#f1e9da'); box(g, m * 0.06, h * 0.28, m * 0.09, h * 0.14, '#b9c9d2'); box(g, m * 0.22, h * 0.28, m * 0.09, h * 0.14, '#b9c9d2');
  g.fillStyle = '#87b26a'; for (const [x, y, r] of [[0.86, 0.36, 0.17], [0.98, 0.42, 0.18], [0.76, 0.46, 0.11]]) { g.beginPath(); g.arc(m * x, h * y, m * r, 0, 6.2832); g.fill(); }
  box(g, 0, h * 0.62, m, h * 0.38, '#d9d5cb'); box(g, 0, h * 0.62, m, h * 0.05, '#c3beb2'); box(g, m * 0.1, h * 0.86, m * 0.3, h * 0.035, '#fbfaf5'); box(g, m * 0.6, h * 0.86, m * 0.3, h * 0.035, '#fbfaf5');
  drone(g, m * 0.27, h * 0.3, h * 0.07, '#5a625c', '#ff4a3d'); g.restore();
  g.save(); g.beginPath(); g.rect(m, 0, m, h); g.clip();
  const wall = g.createLinearGradient(m, 0, w, h); wall.addColorStop(0, '#12161d'); wall.addColorStop(1, '#0a0c10'); box(g, m, 0, m, h, wall);
  const lamp = g.createRadialGradient(w - m * 0.14, h * 0.22, 0, w - m * 0.14, h * 0.22, m * 0.5); lamp.addColorStop(0, 'rgba(255,196,120,.55)'); lamp.addColorStop(0.2, 'rgba(255,170,90,.2)'); lamp.addColorStop(1, 'rgba(255,160,80,0)'); box(g, m, 0, m, h, lamp);
  box(g, m + m * 0.08, h * 0.14, m * 0.2, h * 0.34, '#1c2736'); box(g, m + m * 0.175, h * 0.14, m * 0.012, h * 0.34, '#0c1016');
  box(g, m, h * 0.7, m, h * 0.3, '#0d0f12'); box(g, m + m * 0.62, h * 0.56, m * 0.38, h * 0.18, '#191d24');
  drone(g, m + m * 0.5, h * 0.26, h * 0.07, '#2c3238', '#ff4a3d'); g.restore();
}

/** Opens the page. K: the DOM kit of screens.js (h, button, seg, slider, toggle, openModal, sfx). o: { get(), set(cross),
 *  scale(): stage height / 390, still: no moving preview, back(): to Settings, opener }. */
export function openCross(K, o) {
  const { h } = K;
  return K.openModal('cross', 'Crosshair', (body, foot, m) => {
    let cur = cleanCross(o.get()), raf = 0, bg = null, W = 0, H = 0, D = 1;
    const cv = h('canvas', { class: 'cr-view', id: 'crView', role: 'img', 'aria-label': 'Your crosshair in daylight and in the dark' });
    const say = h('p', { class: 'cr-say sc-hint', id: 'crSay', role: 'status' });
    const code = h('input', { class: 'sc-in cr-code', id: 'crCode', type: 'text', maxlength: '200', autocomplete: 'off', autocapitalize: 'characters', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done', 'aria-label': 'Crosshair code' });
    const tell = (text, bad) => { say.textContent = text; say.classList.toggle('cr-bad', !!bad); };

    function size() {
      const w = cv.clientWidth, ht = cv.clientHeight; D = Math.min(2, window.devicePixelRatio || 1);
      if (!w || !ht || (w === W && ht === H)) return;
      W = w; H = ht; cv.width = Math.round(W * D); cv.height = Math.round(H * D);
      bg = document.createElement('canvas'); bg.width = cv.width; bg.height = cv.height;
      const g = bg.getContext('2d'); g.scale(D, D); scenes(g, W, H);
    }
    function draw(t) {
      size(); if (!bg) return;
      const g = cv.getContext('2d'), open = cur.move && t != null ? 5 + 5 * Math.sin(t / 420) : 0, k = o.scale() * D;
      g.drawImage(bg, 0, 0);
      for (const x of [0.25, 0.75]) putCross(g, cur, Math.round(cv.width * x), Math.round(cv.height * 0.52), k, open);
    }
    function loop(t) { raf = 0; if (!cv.isConnected) return; draw(t); if (cur.move && !o.still) raf = window.requestAnimationFrame(loop); }
    const kick = () => { if (!raf) raf = window.requestAnimationFrame(loop); };

    const icon = (c, k, px) => { const n = h('canvas', { 'aria-hidden': 'true', class: 'cr-ic' }), d = Math.min(2, window.devicePixelRatio || 1); n.width = n.height = Math.round(px * d); n.style.width = n.style.height = px + 'px'; putCross(n.getContext('2d'), c, n.width / 2, n.height / 2, k * d, 0); return n; };
    const styles = K.seg({ label: 'Style', k: 'cr-style', id: 'crStyle', cls: 'cr-styles', value: cur.style, onpick: (v) => put({ style: v }),
      options: CROSS_STYLES.map(([v, label]) => ({ v, label, art: icon({ style: v, color: 0, size: v === 'dot' ? 6 : 6, gap: v === 'chevron' ? 0 : v === 'circle' || v === 'circledot' ? 1 : 3, thick: 2, outline: false, alpha: 10 }, 1, 26) })) });
    const colors = K.seg({ label: 'Colour', k: 'cr-color', id: 'crColor', cls: 'cr-colors', value: cur.color, onpick: (v) => put({ color: v }),
      options: CROSS_COLORS.map(([hex, label], i) => { const art = h('i', { class: 'cr-sw', 'aria-hidden': 'true' }); art.style.background = hex; return { v: i, label, art }; }) });
    const num = (k, label, fmt) => K.slider({ id: 'cr-' + k, label, min: CROSS_RANGE[k][0], max: CROSS_RANGE[k][1], step: 1, value: cur[k], fmt: fmt || String, oninput: (v) => put({ [k]: v }) });
    const sl = { size: num('size', 'Size'), thick: num('thick', 'Thickness'), gap: num('gap', 'Gap'), alpha: num('alpha', 'Opacity', (v) => v * 10 + '%') };
    const outline = K.toggle({ id: 'cr-outline', label: 'Dark outline', value: cur.outline, onchange: (v) => put({ outline: v }) });
    const move = K.toggle({ id: 'cr-move', label: 'Moves with the spread', hint: 'Opens up while your aim is less steady.', value: cur.move, onchange: (v) => put({ move: v }) });
    const presets = PRESETS.map(([name, c], i) => {
      const b = h('button', { type: 'button', class: 'cr-preset', id: 'crPreset' + i, 'data-k': 'cr-p:' + i, 'aria-label': i ? name : name + ', the default', 'aria-pressed': 'false' }, icon(c, 1, 34));
      b.addEventListener('click', () => { put(c); tell((i ? name : 'The default') + '.'); });
      return b;
    });

    function paint() {
      const p = partsOf(cur.style);
      styles.set(cur.style); colors.set(cur.color); outline.set(cur.outline); move.set(cur.move);
      for (const k in sl) { sl[k].set(cur[k]); sl[k].el.hidden = p[k] === false; }
      move.el.hidden = !p.move;
      presets.forEach((b, i) => b.setAttribute('aria-pressed', same(PRESETS[i][1], cur) ? 'true' : 'false'));
      if (document.activeElement !== code) code.value = crossCode(cur);
      kick();
    }
    function put(part) { cur = cleanCross({ ...cur, ...part }); tell(''); if (document.activeElement === code) code.blur(); paint(); o.set({ ...cur }); }
    function take(text) {
      const c = readCode(text);
      if (!c) { K.sfx('ui_deny'); tell(String(text || '').trim() ? 'That is not a crosshair code. Check it and try again.' : 'There is no code to paste. Copy one first.', true); return false; }
      put(c); tell('Crosshair changed.'); return true;
    }
    async function copy() {
      const text = crossCode(cur); let ok = false;
      try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(text); ok = true; } } catch (e) { ok = false; }
      if (!cv.isConnected) return;
      if (ok) { tell('Copied. Send it to a friend.'); return; }
      code.value = text; code.focus(); code.select(); tell('Copying is blocked here. The code is selected: copy it.');
    }
    async function paste() {
      let text = null;
      try { if (navigator.clipboard && navigator.clipboard.readText) text = await navigator.clipboard.readText(); } catch (e) { text = null; }
      if (!cv.isConnected) return;
      if (text == null) { code.value = ''; code.focus(); tell('Paste or type the code in the field.'); return; }
      take(text);
    }
    code.addEventListener('focus', () => code.select());
    code.addEventListener('input', () => { if (readCode(code.value)) take(code.value); });         // a whole code works at once
    code.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); if (take(code.value)) code.blur(); } });
    code.addEventListener('blur', () => { if (code.value.trim() && !readCode(code.value)) tell('That is not a crosshair code. Check it and try again.', true); code.value = crossCode(cur); });

    const head = m.box.querySelector('.sc-modal-head'), x = head.lastChild;
    const reset = K.button('Reset', { id: 'crReset', on: () => { put(CROSS_DEFAULT); tell('Back to the white dot.'); } });
    if (o.back) head.insertBefore(K.button('', { id: 'crBack', cls: 'sh-back', icon: 'back', aria: 'Back to settings', snd: 'ui_back', on: o.back }), head.firstChild);
    head.insertBefore(reset, x);
    const row = (label, el) => h('div', { class: 'cr-row' }, h('span', { class: 'cr-k', text: label }), el);
    body.append(h('div', { class: 'cr-l' }, cv, h('div', { class: 'cr-presets', role: 'group', 'aria-label': 'Ready-made crosshairs' }, presets),
      h('div', { class: 'cr-share' }, code, K.button('Copy', { id: 'crCopy', on: copy }), K.button('Paste', { id: 'crPaste', on: paste })), say),
    h('div', { class: 'cr-r', id: 'crParts' }, row('Style', styles.el), row('Colour', colors.el), sl.size.el, sl.thick.el, sl.gap.el, sl.alpha.el, outline.el, move.el));
    paint();
    m.sync = () => { const c = cleanCross(o.get()); if (!same(c, cur)) { cur = c; paint(); } };
    m.resize = () => { W = 0; kick(); };
    m.esc = o.back ? () => { o.back(); return true; } : null;
    m.onclose = () => { window.cancelAnimationFrame(raf); raf = 0; cv.width = 0; if (bg) bg.width = 0; bg = null; };
  }, o.opener);
}
