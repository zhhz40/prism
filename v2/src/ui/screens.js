// Prism Tag v2 — every screen that is not the in-match HUD: home, practice setup, lobby, end of match, settings,
// loadout, how to play, pause and toasts. DOM lives in #screens (+ #toasts). Contract: SPEC.md 6.13.
// Only the screen that is showing is attached, so #btnLeave always means "the leave button you can see".
import qrcode from 'qrcode-generator';
import { DEFAULT_CFG, setCfg, saveProfile } from '../core/store.js';
import { makeRng } from '../core/util.js';
import {
  VERSION, RULES, WEAPONS, WEAPON_IDS, DEFAULT_SLOTS, GADGETS, GADGET_IDS, MODES, MODE_IDS, MINUTES, BOT_LEVELS,
  TEAM, SKINS, XP, xpForLevel, levelForXp, rankForLevel,
} from '../core/const.js';

let ctx = null, G = null, bus = null, View = null, Store = null, Flow = null;
let root = null, layerEl = null, pauseHost = null, modalHost = null, toastBox = null;

const S = {
  phase: null, screen: null, el: null, parts: null, sig: {},
  modal: null, pause: null, net: 'idle', introDone: false,
  lobbyAt: 0, arAsked: false, arErrors: [], arBusy: false, botSkill: 2,
  end: null, toasts: [], sticky: {}, clock: 0, sup: null, supAt: -9, busyToken: 0, xpShown: -1,
};

const INK = '#e9eee4';
const NAME_MAX = 14;

// ---------------------------------------------------------------- DOM kit
const NS = 'http://www.w3.org/2000/svg';
function add(el, kids) {
  for (const kid of kids) {
    if (kid == null || kid === false) continue;
    if (Array.isArray(kid)) add(el, kid); else el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  }
  return el;
}
/** h('button', {class, id, text, onclick, ...attributes}, ...children). Text always goes in as text nodes. */
function h(tag, attrs, ...kids) {
  const el = document.createElement(tag);
  for (const k in attrs || {}) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (typeof v === 'function') el.addEventListener(k.replace(/^on/, ''), v);
    else el.setAttribute(k, v === true ? '' : String(v));
  }
  return add(el, kids);
}
function clear(el) { while (el.firstChild) el.removeChild(el.firstChild); return el; }
/** Replace the children of box and keep keyboard focus on the element with the same data-k. */
function swapKids(box, kids) {
  const a = document.activeElement, key = a && box.contains(a) ? a.getAttribute('data-k') : null;
  add(clear(box), kids);
  if (!key) return;
  for (const n of box.querySelectorAll('[data-k]')) if (n.getAttribute('data-k') === key) { try { n.focus({ preventScroll: true }); } catch (e) { /* gone */ } break; }
}
function svg(viewBox, cls, shapes) {
  const s = document.createElementNS(NS, 'svg');
  s.setAttribute('viewBox', viewBox); s.setAttribute('class', cls); s.setAttribute('aria-hidden', 'true'); s.setAttribute('focusable', 'false');
  for (const [tag, attrs] of shapes) { const n = document.createElementNS(NS, tag); for (const k in attrs) n.setAttribute(k, attrs[k]); s.append(n); }
  return s;
}
const ICONS = {
  arrow: 'M4 12h14M12 6l6 6-6 6', close: 'M6 6l12 12M18 6L6 18', check: 'M5 12.5l4.5 4.5L19 7.5', plus: 'M12 5v14M5 12h14',
  swap: 'M7 8h12l-3-3M17 16H5l3 3', lock: 'M8 11V8a4 4 0 0 1 8 0v3M6 11h12v9H6z', copy: 'M9 9h10v11H9zM5 15V4h10',
  share: 'M12 15V4M8 8l4-4 4 4M6 12v8h12v-8', expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
};
const icon = (name) => svg('0 0 24 24', 'sc-ic', [['path', { d: ICONS[name] }]]);

// ---------------------------------------------------------------- small helpers
function sfx(id) { try { const a = ctx.mods && ctx.mods.Sound; if (a && typeof a.play === 'function') a.play(id); } catch (e) { /* sound is optional */ } }
function support() {
  if (S.sup && S.clock - S.supAt < 2) return S.sup;
  let s = null;
  try { s = ctx.mods && ctx.mods.Sensors && ctx.mods.Sensors.support(); } catch (e) { s = null; }
  S.sup = s || { secure: false, camera: false, motion: false, gps: false }; S.supAt = S.clock;
  return S.sup;
}
const num = (n) => Math.round(n || 0).toLocaleString('en-US');
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
const errText = (e, fallback) => (e && typeof e.message === 'string' && e.message ? e.message : fallback);
const cleanCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
const cleanName = (v) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim().slice(0, NAME_MAX).trim();
const inMatch = (ph) => ph === 'countdown' || ph === 'play';
const hasTeams = (mode) => !!(MODES[mode] && MODES[mode].teams);
function changed(key, value) {
  const s = typeof value === 'string' ? value : JSON.stringify(value);
  if (S.sig[key] === s) return false;
  S.sig[key] = s; return true;
}
function levelInfo(xp) {
  const lvl = levelForXp(xp || 0), base = xpForLevel(lvl), next = xpForLevel(lvl + 1);
  return { lvl, rank: rankForLevel(lvl), into: (xp || 0) - base, span: Math.max(1, next - base), frac: Math.min(1, Math.max(0, ((xp || 0) - base) / Math.max(1, next - base))) };
}
function hashCode() { const m = /^#([A-Za-z]{4})$/.exec(window.location.hash || ''); return m ? m[1].toUpperCase() : ''; }
function inviteUrl() {
  const loc = window.location, base = loc.origin && loc.origin !== 'null' ? loc.origin + loc.pathname : String(loc.href).split(/[?#]/)[0];
  return base + '#' + (G.net.code || '');
}
/** Shrinks the font of a heading or field until its text fits its own box (wider fallback fonts, long links). */
function fitText(el, min) {
  if (!el || !el.isConnected) return;
  el.style.fontSize = '';
  const room = el.clientWidth, need = el.scrollWidth;
  if (room > 0 && need > room + 1) el.style.fontSize = Math.max(min || 10, Math.floor(parseFloat(window.getComputedStyle(el).fontSize) * room / need)) + 'px';
}
function ensureName() {
  const p = G.profile; if (!p) return;
  if (cleanName(p.name)) return;
  p.name = 'Player ' + (G.test ? 4821 : 1000 + Math.floor(Math.random() * 9000));
  saveProfile(p);
}
const fullscreenOn = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
const fullscreenCan = () => !!(document.fullscreenEnabled || document.webkitFullscreenEnabled);
/** Only ever called from a tap. The browser may refuse; the game plays on in the page. */
function goFull() { try { Flow.goFullscreen(); } catch (e) { /* refused */ } }

// ---------------------------------------------------------------- controls
function button(label, o = {}) {
  const b = h('button', { type: 'button', id: o.id, class: 'sc-btn' + (o.cls ? ' ' + o.cls : ''), 'data-snd': o.snd, 'data-k': o.k, 'aria-label': o.aria },
    o.icon ? icon(o.icon) : null, h('span', { class: 'sc-btn-l', text: label }), o.sub ? h('small', { text: o.sub }) : null, o.tail ? icon(o.tail) : null);
  if (o.on) b.addEventListener('click', o.on);
  return b;
}
const setLabel = (b, text) => { const l = b && b.querySelector('.sc-btn-l'); if (l && l.textContent !== text) l.textContent = text; };
function setBusy(b, text) {
  if (!b) return;
  if (text) { if (!b.dataset.idle) b.dataset.idle = b.querySelector('.sc-btn-l').textContent; setLabel(b, text); b.classList.add('sc-busy'); b.setAttribute('aria-busy', 'true'); return; }
  if (b.dataset.idle) { setLabel(b, b.dataset.idle); delete b.dataset.idle; }
  b.classList.remove('sc-busy'); b.removeAttribute('aria-busy');
}

/** Segmented choice (radio group). options: [{v, label, sub, tag, art}]. Returns {el, get, set, off}. */
function seg(o) {
  let cur = o.value;
  const el = h('div', { class: 'sc-seg' + (o.cls ? ' ' + o.cls : ''), role: 'radiogroup', 'aria-label': o.label, id: o.id });
  const btns = o.options.map((op) => {
    const b = h('button', { type: 'button', class: 'sc-seg-b', role: 'radio', 'data-v': String(op.v), 'data-k': (o.k || o.label) + ':' + op.v },
      op.art || null, h('span', { class: 'sc-seg-l', text: op.label }), op.tag ? h('em', { text: op.tag }) : null, op.sub ? h('small', { text: op.sub }) : null);
    b.addEventListener('click', () => pick(op.v));
    return b;
  });
  const paint = () => btns.forEach((b, i) => {
    const on = o.options[i].v === cur;
    b.setAttribute('aria-checked', on ? 'true' : 'false'); b.tabIndex = on || (cur == null && i === 0) ? 0 : -1;
  });
  function pick(v) { if (v === cur) return; cur = v; paint(); if (o.onpick) o.onpick(v); }
  el.addEventListener('keydown', (e) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    let i = Math.max(0, o.options.findIndex((op) => op.v === cur));
    for (let n = 0; n < btns.length; n++) { i = (i + d + btns.length) % btns.length; if (!btns[i].disabled) break; }
    pick(o.options[i].v); btns[i].focus();
  });
  add(el, btns); paint();
  return {
    el, get: () => cur, set(v) { if (v !== cur) { cur = v; paint(); } },
    off(v, on) { const i = o.options.findIndex((op) => op.v === v); if (i >= 0) btns[i].disabled = !!on; },
  };
}
const field = (label, control, hint) => h('div', { class: 'sc-field' }, h('span', { class: 'sc-label', text: label }), control, hint || null);
const hintEl = (text) => h('p', { class: 'sc-hint', text: text || '' });

function slider(o) {
  const input = h('input', { type: 'range', class: 'sc-range', id: o.id, 'aria-label': o.label });
  input.min = o.min; input.max = o.max; input.step = o.step; input.value = o.value;
  const out = h('output', { class: 'sc-range-v' });
  const paint = () => {
    const v = +input.value;
    out.textContent = o.fmt(v); input.style.setProperty('--p', ((v - o.min) / (o.max - o.min) * 100).toFixed(1) + '%');
  };
  input.addEventListener('input', () => { paint(); o.oninput(+input.value); });
  if (o.onchange) input.addEventListener('change', () => o.onchange(+input.value));
  paint();
  const el = h('label', { class: 'sc-slider' }, h('span', { class: 'sc-slider-t' }, h('b', { text: o.label }), out), input, o.hint ? h('small', { class: 'sc-hint', text: o.hint }) : null);
  return { el, set(v) { if (+input.value !== v) { input.value = v; paint(); } } };
}
function toggle(o) {
  const state = h('span', { class: 'sc-toggle-s', 'aria-hidden': 'true' });
  const b = h('button', { type: 'button', class: 'sc-toggle', role: 'switch', id: o.id },
    h('span', { class: 'sc-toggle-t' }, h('b', { text: o.label }), o.hint ? h('small', { text: o.hint }) : null), state, h('span', { class: 'sc-switch', 'aria-hidden': 'true' }, h('i')));
  const paint = (on) => { b.setAttribute('aria-checked', on ? 'true' : 'false'); state.textContent = on ? 'On' : 'Off'; };
  b.addEventListener('click', () => { const on = b.getAttribute('aria-checked') !== 'true'; paint(on); o.onchange(on); });
  paint(!!o.value);
  return { el: b, set: (v) => paint(!!v) };
}
/** Second tap confirms. o: {idle(), armed(), go()} — labels are functions so they can depend on the role. */
function twoTap(b, o) {
  let timer = 0;
  const disarm = () => { clearTimeout(timer); timer = 0; b.classList.remove('sc-armed'); setLabel(b, o.idle()); };
  b.addEventListener('click', () => {
    if (timer) { disarm(); o.go(); return; }
    b.classList.add('sc-armed'); setLabel(b, o.armed()); timer = setTimeout(disarm, 3200);
  });
  return disarm;
}

// ---------------------------------------------------------------- toasts
const TOAST_MS = { info: 3600, good: 3600, warn: 5600 };
function dropToast(t, now) {
  const i = S.toasts.indexOf(t); if (i < 0) return;
  S.toasts.splice(i, 1); clearTimeout(t.timer);
  if (now || G.test) { t.el.remove(); return; }
  t.el.classList.add('sc-out'); setTimeout(() => t.el.remove(), 220);
}
function toast(text, kind, stickyKey) {
  if (!toastBox || text == null || text === '') return null;
  const k = kind === 'warn' || kind === 'good' ? kind : 'info', msg = String(text);
  let t = stickyKey ? null : S.toasts.find((x) => x.msg === msg && !x.sticky);
  if (!t) {
    const el = h('div', { class: 'sc-toast sc-toast-' + k, role: k === 'warn' ? 'alert' : 'status' }, h('i', { 'aria-hidden': 'true' }), h('span', { text: msg }));
    t = { el, msg, timer: 0, sticky: stickyKey || null };
    S.toasts.push(t); toastBox.append(el);
    while (S.toasts.length > 3) { const old = S.toasts.find((x) => !x.sticky && x !== t) || S.toasts[0]; dropToast(old, true); }
  }
  clearTimeout(t.timer);
  if (!t.sticky) t.timer = setTimeout(() => dropToast(t), TOAST_MS[k]);
  return t;
}
/** A toast that stays until it is cleared (connection trouble). text = null clears it. */
function sticky(key, text, kind) {
  const old = S.sticky[key];
  if (old && (!text || old.msg !== text)) { dropToast(old, true); S.sticky[key] = null; }
  if (text && !S.sticky[key]) S.sticky[key] = toast(text, kind, key);
}

// ---------------------------------------------------------------- modal sheets
function openModal(name, title, build, opener) {
  closeModal();
  const body = h('div', { class: 'sc-modal-body' }), foot = h('div', { class: 'sc-modal-foot' });
  const x = button('Close', { cls: 'sc-x', icon: 'close', snd: 'ui_back', on: () => closeModal() });
  const box = h('div', { class: 'sc-modal sc-m-' + name, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'scModalTitle', tabindex: '-1' },
    h('header', { class: 'sc-modal-head' }, h('h2', { id: 'scModalTitle', text: title }), x), body, foot);
  const veil = h('div', { class: 'sc-veil' }, box);
  veil.addEventListener('click', (e) => { if (e.target === veil) { sfx('ui_back'); closeModal(); } });
  const m = { name, veil, box, opener: opener || document.activeElement, onclose: null, sync: null };
  S.modal = m;
  build(body, foot, m);
  if (!foot.firstChild) foot.remove();
  modalHost.append(veil);
  try { (box.querySelector('[data-autofocus]') || box).focus({ preventScroll: true }); } catch (e) { /* not focusable */ }
  return m;
}
function closeModal() {
  const m = S.modal; if (!m) return false;
  S.modal = null;
  if (m.onclose) m.onclose();
  m.veil.remove();
  if (m.opener && m.opener.isConnected) { try { m.opener.focus({ preventScroll: true }); } catch (e) { /* gone */ } }
  return true;
}
/** Tab stays inside the open sheet, or inside the pause box when that is on top. */
function trapTab(e, box) {
  const a = document.activeElement;
  const list = [...box.querySelectorAll('button, input')].filter((n) => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length);
  if (!list.length) return;
  const first = list[0], last = list[list.length - 1], outside = a === box || !box.contains(a);
  if (e.shiftKey && (a === first || outside)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (a === last || outside)) { e.preventDefault(); first.focus(); }
}

// ---------------------------------------------------------------- home
const regMark = (pos) => svg('0 0 24 24', 'sc-reg sc-reg-' + pos, [['circle', { cx: 12, cy: 12, r: 5 }], ['path', { d: 'M12 1v22M1 12h22' }]]);

function buildHome() {
  const invite = hashCode(), no3d = !ctx.R, intro = !S.introDone && !G.test;
  const yard = (ctx.Arena && ctx.Arena.ARENA && ctx.Arena.ARENA.name) || 'Foundry Yard';
  const titleText = h('span', { class: 'sc-title-t', text: 'Prism Tag' });
  const titleCanvas = h('canvas', { class: 'sc-title-c', 'aria-hidden': 'true' });
  const title = h('h1', { class: 'sc-title' }, titleText, titleCanvas, h('i', { class: 'sc-mist', 'aria-hidden': 'true' }));
  const head = h('div', { class: 'sc-home-head' },
    h('div', { class: 'sc-kicker' }, h('span', { text: yard }), h('span', { text: 'Night range' })),
    title, h('div', { class: 'sc-hazard', 'aria-hidden': 'true' }),
    h('p', { class: 'sc-promise', text: 'Laser tag on your phone. Train against drones, then take the match outside.' }));

  const practice = button('Practice', { id: 'btnPractice', cls: 'sc-big' + (invite ? '' : ' sc-primary'), sub: 'Solo against drones', tail: 'arrow', on: () => openPractice(practice) });
  const host = button('Host match', { id: 'btnHost', cls: 'sc-big', sub: 'Friends join with a code', on: doHost });
  const code = h('input', {
    id: 'joinCode', class: 'sc-in sc-code-in', type: 'text', maxlength: '4', inputmode: 'text', autocomplete: 'off', autocapitalize: 'characters',
    autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', placeholder: 'CODE', 'aria-label': 'Match code, 4 letters',
  });
  const join = button('Join', { id: 'btnJoin', cls: invite ? 'sc-primary' : '', on: doJoin });
  const err = h('p', { class: 'sc-err', id: 'homeErr', role: 'alert' }), joinRow = h('div', { class: 'sc-join' }, code, join);
  const actions = h('div', { class: 'sc-actions' },
    no3d ? h('div', { class: 'sc-notice', role: 'alert' }, h('b', { text: 'This device cannot draw 3D graphics.' }),
      h('span', { text: 'Prism Tag needs WebGL. Try another browser, or turn on hardware acceleration in your browser settings.' })) : null,
    invite ? h('p', { class: 'sc-invite', text: 'You have an invite. Join match ' + invite + '.' }) : null,
    practice, host, joinRow, err);

  const name = h('input', {
    id: 'nameInput', class: 'sc-in', type: 'text', maxlength: String(NAME_MAX), autocomplete: 'off', autocapitalize: 'words', autocorrect: 'off',
    spellcheck: 'false', enterkeyhint: 'done',
  });
  name.value = G.profile.name || '';
  const xpFill = h('i'), rank = h('b'), lvl = h('span', { class: 'sc-mono' }), xpText = h('span', { class: 'sc-mono' });
  const side = h('aside', { class: 'sc-home-side sc-plate', 'aria-label': 'Your profile' },
    h('label', { class: 'sc-field' }, h('span', { class: 'sc-label', text: 'Call sign' }), name),
    h('div', { class: 'sc-rank' }, rank, lvl), h('div', { class: 'sc-xpbar', 'aria-hidden': 'true' }, xpFill), h('div', { class: 'sc-xpline' }, xpText));

  const nav = h('nav', { class: 'sc-home-nav', 'aria-label': 'More' });
  const navBtn = (label, id, open) => { const b = button(label, { id, on: () => open(b) }); return b; };
  add(nav, [navBtn('Loadout', 'btnLoadout', openLoadout), navBtn('Settings', 'btnSettings', openSettings), navBtn('How to play', 'btnHowTo', openHowTo), h('span', { class: 'sc-version sc-mono', text: 'v' + VERSION })]);

  const el = h('section', { class: 'sc-screen sc-home' + (invite ? ' sc-invited' : '') + (intro ? ' sc-intro' : ''), 'aria-label': 'Home' },
    h('div', { class: 'sc-scrim', 'aria-hidden': 'true' }), regMark('tl'), regMark('tr'), regMark('bl'), regMark('br'), head, side, actions, nav);

  code.value = invite;
  code.addEventListener('input', (e) => {
    const v = cleanCode(code.value);
    if (!e.isComposing && code.value !== v) code.value = v;
    homeError('');
    if (v.length === 4 && document.activeElement === code) join.focus();
  });
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doJoin(); } });
  name.addEventListener('input', () => saveName(name.value));
  const tidyName = () => { saveName(name.value); ensureName(); if (name.value !== G.profile.name) name.value = G.profile.name; };
  name.addEventListener('change', tidyName); name.addEventListener('blur', tidyName);
  name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });
  if (no3d) for (const b of [practice, host, join, code]) { b.disabled = true; (b === code || b === join ? joinRow : b).hidden = true; }   // nothing here can work: the notice stands in

  S.parts = { title, titleText, titleCanvas, practice, host, join, code, err, name, xpFill, rank, lvl, xpText };
  paintProfile();
  if (intro) setTimeout(() => { S.introDone = true; el.classList.remove('sc-intro'); }, 1900);
  S.introDone = S.introDone || !intro;
  return el;
}
function afterHomeShown() {
  paintTitle();
  if (hashCode() && S.parts.join && !S.parts.join.disabled) { try { S.parts.join.focus({ preventScroll: true }); } catch (e) { /* not focusable */ } }
}
function saveName(raw) {
  const v = cleanName(raw);
  if (!v || v === G.profile.name) return;
  G.profile.name = v; saveProfile(G.profile);
}
function paintProfile() {
  const p = S.parts; if (S.screen !== 'home' || !p || !p.rank) return;
  const xp = G.profile.xp || 0, li = levelInfo(xp);
  p.rank.textContent = li.rank; p.lvl.textContent = 'Level ' + li.lvl;
  p.xpFill.style.width = (li.frac * 100).toFixed(1) + '%';
  p.xpText.textContent = num(li.into) + ' / ' + num(li.span) + ' XP';
}
function homeError(text) { const p = S.parts; if (S.screen === 'home' && p && p.err) p.err.textContent = text || ''; }
function homeBusy(which) {
  const p = S.parts; S.busyToken++;
  if (S.screen !== 'home' || !p) return;
  const lock = !!which || !ctx.R;
  for (const b of [p.practice, p.host, p.join]) { b.disabled = lock; setBusy(b, null); }
  if (which === 'host') setBusy(p.host, 'Opening a lobby…');
  if (which === 'join') setBusy(p.join, 'Joining…');
}
async function doHost() {
  homeError(''); homeBusy('host');
  const saved = Store.get('hostSet', null) || {}, set = {};
  if (MODE_IDS.includes(saved.mode)) set.mode = saved.mode;
  if (MINUTES.includes(saved.mins)) set.mins = saved.mins;
  try { await Flow.host(set); } catch (e) { homeBusy(null); homeError(errText(e, 'Could not open a lobby. Check your connection and try again.')); return; }
  releaseLater();
}
async function doJoin() {
  const p = S.parts, code = cleanCode(p.code.value);
  if (code.length !== 4) { homeError('Enter the 4-letter code from the host.'); p.code.focus(); return; }
  homeError(''); homeBusy('join');
  try { await Flow.join(code); } catch (e) {
    homeBusy(null); homeError(errText(e, 'Could not join. Check the code and try again.'));
    if (S.screen === 'home') { p.code.focus(); p.code.select(); }
    return;
  }
  releaseLater();
}
/** The lobby normally replaces the home screen within a moment. If it never comes, give the buttons back. */
function releaseLater() { const token = S.busyToken; setTimeout(() => { if (S.busyToken === token) homeBusy(null); }, 6000); }

/** The title is sprayed through a stencil: paint with pores, a soft overspray mist and speckle. Falls back to live text. */
function paintTitle() {
  const p = S.parts; if (S.screen !== 'home' || !p || !p.titleCanvas) return;
  const span = p.titleText, cv = p.titleCanvas;
  p.title.style.fontSize = '';
  const room = p.title.parentNode.clientWidth;
  if (room > 0 && span.offsetWidth > room) p.title.style.fontSize = Math.floor(parseFloat(window.getComputedStyle(p.title).fontSize) * room / span.offsetWidth) + 'px';
  const w = span.offsetWidth, ht = span.offsetHeight;
  if (!w || !ht) return;
  const g = cv.getContext && cv.getContext('2d'); if (!g) return;
  const cs = window.getComputedStyle(span), fs = parseFloat(cs.fontSize) || 64, dpr = Math.min(3, window.devicePixelRatio || 1);
  const bleed = Math.ceil(fs * 0.3), edge = S.el ? S.el.getBoundingClientRect().right - span.getBoundingClientRect().right : bleed;
  const W = w + bleed + Math.max(6, Math.min(bleed, Math.floor(edge))), H = ht + bleed * 2, text = span.textContent.toUpperCase();   // never wider than the screen
  const font = cs.fontStyle + ' ' + cs.fontWeight + ' ' + fs + 'px ' + cs.fontFamily;
  const layer = () => { const c = document.createElement('canvas'); c.width = Math.round(W * dpr); c.height = Math.round(H * dpr); const q = c.getContext('2d'); q.setTransform(dpr, 0, 0, dpr, 0, 0); return [c, q]; };
  cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr);
  cv.style.width = W + 'px'; cv.style.height = H + 'px'; cv.style.left = -bleed + 'px'; cv.style.top = -bleed + 'px';
  g.font = font;
  const m = g.measureText(text), asc = m.fontBoundingBoxAscent || fs * 0.8, desc = m.fontBoundingBoxDescent || fs * 0.2;
  const base = bleed + (ht - (asc + desc)) / 2 + asc, sx = w / Math.max(1, m.width);
  const draw = (q, color, dx) => { q.save(); q.font = font; q.textBaseline = 'alphabetic'; q.fillStyle = color; q.translate(bleed + (dx || 0), base); q.scale(sx, 1); q.fillText(text, 0, 0); q.restore(); };
  const rnd = makeRng(4821);

  const [cPaint, gPaint] = layer();                      // the paint itself, thinner in patches, with pores
  draw(gPaint, INK);
  gPaint.globalCompositeOperation = 'destination-out';
  for (let i = 0; i < 30; i++) {
    const x = rnd() * W, y = rnd() * H, r = fs * (0.1 + rnd() * 0.24), grad = gPaint.createRadialGradient(x, y, 0, x, y, r);
    grad.addColorStop(0, 'rgba(0,0,0,' + (0.1 + rnd() * 0.16).toFixed(3) + ')'); grad.addColorStop(1, 'rgba(0,0,0,0)');
    gPaint.fillStyle = grad; gPaint.fillRect(x - r, y - r, r * 2, r * 2);
  }
  const dot = (q, x, y, r) => { q.beginPath(); q.arc(x, y, r, 0, 6.2832); q.fill(); };
  for (let i = Math.round(W * H * 0.04); i > 0; i--) {
    gPaint.fillStyle = 'rgba(0,0,0,' + (0.2 + rnd() * 0.5).toFixed(3) + ')';
    dot(gPaint, rnd() * W, rnd() * H, 0.3 + rnd() * 0.55);
  }
  const OFF = W + 60, [cMist, gMist] = layer();           // blurred copy only (the glyphs are drawn off-canvas)
  gMist.shadowColor = INK; gMist.shadowBlur = fs * 0.085 * dpr; gMist.shadowOffsetX = OFF * dpr;
  draw(gMist, '#000', -OFF);
  const [cDots, gDots] = layer();                         // overspray speckle, kept only close to the glyphs
  gDots.fillStyle = INK;
  for (let i = Math.round(W * H * 0.06); i > 0; i--) { gDots.globalAlpha = 0.3 + rnd() * 0.7; dot(gDots, rnd() * W, rnd() * H, 0.3 + rnd() * 0.6); }
  gDots.globalAlpha = 1; gDots.globalCompositeOperation = 'destination-in'; gDots.setTransform(1, 0, 0, 1, 0, 0); gDots.drawImage(cMist, 0, 0);

  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  g.save(); g.shadowColor = 'rgba(0,0,0,.62)'; g.shadowBlur = fs * 0.22 * dpr; g.shadowOffsetY = fs * 0.035 * dpr; draw(g, 'rgba(5,7,6,.6)'); g.restore();
  g.setTransform(1, 0, 0, 1, 0, 0);
  g.globalAlpha = 0.2; g.drawImage(cMist, 0, 0);
  g.globalAlpha = 0.9; g.drawImage(cDots, 0, 0);
  g.globalAlpha = 1; g.drawImage(cPaint, 0, 0);
  p.title.classList.add('sc-painted');
}

// ---------------------------------------------------------------- practice setup
const modeFacts = (m) => (m.coop ? 'Co-op · ' + plural(m.lives || 3, 'life', 'lives') : (m.teams ? 'Teams' : 'Solo') + ' · first to ' + m.limit);

function openPractice(opener) {
  const sup = support(), canAR = !!(sup.secure && sup.camera && sup.motion), saved = Store.get('practice', null) || {};
  const int = (v, a, b, d) => (Number.isInteger(v) && v >= a && v <= b ? v : d);
  const st = {
    mode: MODE_IDS.includes(saved.mode) ? saved.mode : 'ffa', botCount: int(saved.botCount, 1, 7, 3), botLevel: int(saved.botLevel, 1, 3, 2),
    mins: MINUTES.includes(saved.mins) ? saved.mins : 5, world: saved.world === 'ar' && canAR ? 'ar' : 'sim',
  };
  openModal('practice', 'Practice', (body, foot) => {
    const summary = h('p', { class: 'sc-summary' }), err = h('p', { class: 'sc-err', role: 'alert' });
    const dronesHint = hintEl(''), worldHint = hintEl(''), hordeNote = h('p', { class: 'sc-note' }), modeLine = h('p', { class: 'sc-hint sc-pr-modeline' });
    const modes = seg({ label: 'Mode', k: 'mode', cls: 'sc-cards', value: st.mode, onpick: (v) => { st.mode = v; sync(); },
      options: MODE_IDS.map((id) => ({ v: id, label: MODES[id].name, tag: modeFacts(MODES[id]), sub: MODES[id].desc })) });
    const drones = seg({ label: 'Drones', k: 'drones', cls: 'sc-digits', id: 'scDrones', value: st.botCount, onpick: (v) => { st.botCount = v; sync(); },
      options: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ v: n, label: String(n) })) });
    const skill = seg({ label: 'Drone skill', k: 'skill', id: 'scSkill', value: st.botLevel, onpick: (v) => { st.botLevel = v; sync(); },
      options: [1, 2, 3].map((n) => ({ v: n, label: BOT_LEVELS[n].name })) });
    const mins = seg({ label: 'Match length', k: 'mins', cls: 'sc-digits', id: 'scMins', value: st.mins, onpick: (v) => { st.mins = v; sync(); },
      options: MINUTES.map((n) => ({ v: n, label: n + ' min' })) });
    const world = canAR ? seg({ label: 'World', k: 'world', id: 'scWorld', value: st.world, onpick: (v) => { st.world = v; sync(); },
      options: [{ v: 'sim', label: 'Training yard' }, { v: 'ar', label: 'Camera AR' }] }) : null;
    const dronesF = field('Drones', drones.el, dronesHint), skillF = field('Drone skill', skill.el);
    const start = button('Start practice', { id: 'btnPracticeStart', cls: 'sc-primary', tail: 'arrow', on: go });
    start.setAttribute('data-autofocus', '');

    function sync() {
      const m = MODES[st.mode], horde = st.mode === 'horde';
      dronesF.hidden = horde; skillF.hidden = horde; hordeNote.hidden = !horde; modeLine.textContent = m.desc;
      hordeNote.textContent = 'Drones arrive in waves and get sharper each wave. You have ' + plural(m.lives || 3, 'life', 'lives') + '.';
      dronesHint.textContent = m.teams ? 'You play for Ember. Drones fill both teams.' : 'Every drone is against you.';
      worldHint.textContent = st.world === 'ar' ? 'Drones appear in your camera view. Stand in an open space and turn to aim.' : 'A 3D yard you move through with a stick or keys.';
      const who = horde ? 'Waves of drones' : plural(st.botCount, BOT_LEVELS[st.botLevel].name + ' drone');
      summary.textContent = [m.name, who, st.mins + ' min', st.world === 'ar' ? 'Camera AR' : 'Training yard'].join(' · ');
    }
    async function go() {
      const opts = { mode: st.mode, world: st.world, botCount: st.botCount, botLevel: st.botLevel, mins: st.mins };
      Store.set('practice', opts);
      goFull();
      err.textContent = ''; start.disabled = true; setBusy(start, 'Starting…');
      try { await Flow.practice(opts); } catch (e) { err.textContent = errText(e, 'Could not start the match. Try again.'); }
      start.disabled = false; setBusy(start, null);
    }
    add(body, [
      h('div', { class: 'sc-pr-modes' }, field('Mode', modes.el, modeLine), world ? field('World', world.el, worldHint) : null),
      h('div', { class: 'sc-pr-opts' }, dronesF, skillF, hordeNote, field('Match length', mins.el)),
    ]);
    add(foot, [h('div', { class: 'sc-foot-text' }, summary, err), start]);
    sync();
  }, opener);
}

// ---------------------------------------------------------------- settings
const pct = (v) => Math.round(v * 100) + '%', mult = (v) => v.toFixed(2) + '×';
const CFG_GROUPS = [
  { title: 'Controls', items: [
    { k: 'sens', type: 'range', label: 'Look sensitivity', min: 0.3, max: 2.5, step: 0.05, fmt: mult },
    { k: 'adsSens', type: 'range', label: 'Aiming sensitivity', min: 0.2, max: 1.2, step: 0.05, fmt: mult, hint: 'Used while you aim down sights.' },
    { k: 'invertY', type: 'toggle', label: 'Invert vertical look' },
    { k: 'aimAssist', type: 'toggle', label: 'Aim assist', hint: 'Touch only. Never used on real people.' },
    { k: 'gyro', type: 'toggle', label: 'Gyro aim', hint: 'Tilt the phone to fine-tune your aim in the yard.' },
    { k: 'lefty', type: 'toggle', label: 'Left-handed layout', hint: 'Swaps the move stick and the fire button.' },
    { k: 'haptics', type: 'toggle', label: 'Vibration' },
  ] },
  { title: 'Sound', items: [
    { k: 'vol', type: 'range', label: 'Master volume', min: 0, max: 1, step: 0.05, fmt: pct },
    { k: 'sfx', type: 'range', label: 'Effects', min: 0, max: 1, step: 0.05, fmt: pct },
    { k: 'voice', type: 'range', label: 'Announcer', min: 0, max: 1, step: 0.05, fmt: pct },
    { k: 'music', type: 'range', label: 'Music', min: 0, max: 1, step: 0.05, fmt: pct },
  ] },
  { title: 'Graphics', items: [
    { k: 'quality', type: 'seg', label: 'Quality', options: [{ v: 'auto', label: 'Auto' }, { v: 'low', label: 'Low' }, { v: 'high', label: 'High' }], hint: 'Auto lowers detail when the frame rate drops.' },
  ] },
  { title: 'Real world', items: [
    { k: 'arFov', type: 'range', label: 'Camera field of view', min: 45, max: 90, step: 1, fmt: (v) => Math.round(v) + '°', hint: 'If markers slide off real players as you turn, change this to match your phone camera.' },
  ] },
];
/** Any setting added to DEFAULT_CFG later still gets a control. */
function cfgGroups() {
  const known = new Set(), groups = CFG_GROUPS.map((g) => ({ title: g.title, items: g.items.filter((it) => it.k in DEFAULT_CFG) }));
  for (const g of groups) for (const it of g.items) known.add(it.k);
  const extra = Object.keys(DEFAULT_CFG).filter((k) => !known.has(k)).map((k) => (typeof DEFAULT_CFG[k] === 'boolean'
    ? { k, type: 'toggle', label: k } : { k, type: 'range', label: k, min: 0, max: Math.max(1, DEFAULT_CFG[k] * 2), step: 0.05, fmt: (v) => String(Math.round(v * 100) / 100) }));
  if (extra.length) groups.push({ title: 'More', items: extra });
  return groups;
}
function cfgControl(it) {
  const apply = (v) => setCfg(G, it.k, v), v = G.cfg[it.k];
  if (it.type === 'toggle') { const c = toggle({ label: it.label, hint: it.hint, value: v, id: 'cfg-' + it.k, onchange: apply }); return { k: it.k, el: c.el, set: c.set }; }
  if (it.type === 'seg') {
    const c = seg({ label: it.label, k: 'cfg-' + it.k, id: 'cfg-' + it.k, options: it.options, value: v, onpick: apply });
    return { k: it.k, el: field(it.label, c.el, it.hint ? hintEl(it.hint) : null), set: c.set };
  }
  const c = slider({ ...it, id: 'cfg-' + it.k, value: typeof v === 'number' ? v : DEFAULT_CFG[it.k], oninput: apply, onchange: /^(vol|sfx)$/.test(it.k) ? () => sfx('ui_tap') : null });
  return { k: it.k, el: c.el, set: c.set };
}
function openSettings(opener) {
  openModal('settings', 'Settings', (body, foot, m) => {
    const controls = [];
    for (const g of cfgGroups()) {
      const box = h('section', { class: 'sc-group' }, h('h3', { class: 'sc-h', text: g.title }));
      for (const it of g.items) { const c = cfgControl(it); controls.push(c); box.append(c.el); }
      body.append(box);
    }
    m.sync = () => { for (const c of controls) c.set(G.cfg[c.k]); };
    add(foot, [
      h('p', { class: 'sc-foot-text sc-hint', text: 'Changes apply straight away and are saved on this device.' }),
      button('Reset to defaults', { id: 'btnCfgReset', on: () => { for (const k in DEFAULT_CFG) if (G.cfg[k] !== DEFAULT_CFG[k]) setCfg(G, k, DEFAULT_CFG[k]); m.sync(); } }),
    ]);
  }, opener);
}

// ---------------------------------------------------------------- loadout
// Side-on stencil silhouettes, muzzle to the right, in a 124 x 42 box (even-odd fill, so inner shapes are cut-outs).
// The last entry of each list is the glowing strip.
const GUN_ART = {
  pulse: ['M2 13L21 10.500h6v12h-6L8 28.500H2zM7 15.800l13-1.800v5.500L7 24.500z', 'M29 9h40l3 3v11.500H29z',
    'M74 11.500h23l3 2.500v6.500l-26 1zM78 14.500h4v2.400h-4zM84.500 14.500h4v2.400h-4zM91 14.500h4v2.400h-4z', 'M101.500 14.600H114V18h-12.500z',
    'M115.500 12.500h4l1.500 1.500v4.600l-1.500 1.500h-4z', 'M36.500 25H46l-3.500 12H34z', 'M51.500 25H63l-2.500 13.500h-8z', 'M31 5.500h7V8h-7zM40 7h26v1H40zM91 6.500h3.500v4H91z',
    'M52 14h14v2.400H52z'],
  scatter: ['M2 17l17-4h8v11.500h-7L7 32H2z', 'M29 11h28l2 2v11.500H29z', 'M61 9.500h52v5.700H61z', 'M114.500 8.200h5v8.300h-5z', 'M61 17h42v4.500H61z',
    'M69 16.200h24v10.300H69zM72.500 18.600h2v5.600h-2zM77.500 18.600h2v5.600h-2zM82.500 18.600h2v5.600h-2zM87.500 18.600h2v5.600h-2z', 'M32 26h9.500l-4 11h-8z', 'M108.500 7h3v2.500h-3z',
    'M34 14.500h16v2.400H34z'],
  longshot: ['M2 13.500L19 11l8 1.500v9l-9 1-5 6.500H2zM7 16.500L17 15l-1 5-6 5H7z', 'M29 12h34l3 2.500V22H29z', 'M67.500 15H112v3H67.500z', 'M113.500 13h7v7h-7zM116 14.800h2v3.400h-2z',
    'M29.500 2.600h6v7h-6zM36.500 3.800h23v4.800h-23zM60.500 2H69v8.400h-8.500zM45.500 1.200h5v2.600h-5zM40 8.600h3.500V12H40zM54 8.600h3.500V12H54z', 'M34.500 23.500H43l-3 11h-7.500z', 'M48 23.500h8.500v7H48z',
    'M84 18.300h2.500l7 15.200H91zM84.500 18.300H82l-4 15.200h2.500z', 'M45 15.800h15v2.400H45z'],
  volt: ['M9 12.500h23v3.300H13V27H9z', 'M33 9.800h38l3 2.700v11H33z', 'M75.500 12.300H97V21H75.500zM79 15.200h3v3h-3zM85 15.200h3v3h-3zM91 15.200h3v3h-3z', 'M98.500 14h6.500v5.300h-6.500z',
    'M38.500 25h9L44 36.500h-8z', 'M54 25h9.500v15.500H54z', 'M79.500 22.300h6l-1 9.700h-5z', 'M40 5.300h5v3.200h-5zM64 6h4v2.500h-4z', 'M42 14h19v2.400H42z'],
};
function gunArt(id) {
  const paths = GUN_ART[id] || GUN_ART.pulse, tint = '#' + ((WEAPONS[id] && WEAPONS[id].tint) || 0xffa040).toString(16).padStart(6, '0');
  const art = svg('0 0 124 42', 'sc-gun', paths.map((d, i) => ['path', i === paths.length - 1 ? { d, fill: tint, class: 'sc-gun-glow' } : { d, 'fill-rule': 'evenodd' }]));
  art.setAttribute('preserveAspectRatio', 'xMinYMid meet');
  return art;
}
const GUN_MAX = WEAPON_IDS.reduce((m, id) => {
  const w = WEAPONS[id];
  return { dmg: Math.max(m.dmg, w.dmg * w.pellets), rate: Math.max(m.rate, 1 / w.gap), range: Math.max(m.range, w.range), mag: Math.max(m.mag, w.mag) };
}, { dmg: 1, rate: 1, range: 1, mag: 1 });
function gunStats(w) {
  const curve = (v, max) => Math.max(0.06, Math.pow(v / max, 0.62));
  return [
    { k: 'Damage', v: curve(w.dmg * w.pellets, GUN_MAX.dmg), t: w.pellets > 1 ? w.dmg + ' × ' + w.pellets : String(w.dmg) },
    { k: 'Rate', v: curve(1 / w.gap, GUN_MAX.rate), t: Math.round(60 / w.gap) + ' rpm' },
    { k: 'Range', v: curve(w.range, GUN_MAX.range), t: w.range + ' m' },
    { k: 'Magazine', v: curve(w.mag, GUN_MAX.mag), t: String(w.mag) },
  ];
}
function gunTrait(w) {
  if (w.scope) return 'Scoped ' + w.zoom + '×. One shot at a time.';
  if (w.pellets > 1) return w.pellets + ' pellets a shot. Best up close.';
  if (w.move > 1) return 'Full auto. Fastest on your feet.';
  return 'Full auto. Steady at any range.';
}
function openLoadout(opener) {
  openModal('loadout', 'Loadout', (body) => {
    const prof = G.profile, lvl = levelForXp(prof.xp || 0);
    let slots = Array.isArray(prof.slots) && prof.slots.length === 2 && prof.slots[0] !== prof.slots[1] && prof.slots.every((s) => WEAPONS[s]) ? prof.slots.slice() : DEFAULT_SLOTS.slice();
    let active = 0;
    const note = h('p', { class: 'sc-hint sc-lo-note', role: 'status' });
    const slotBtns = [0, 1].map((i) => {
      const b = h('button', { type: 'button', class: 'sc-slot', role: 'tab', id: 'scSlot' + (i + 1), 'data-k': 'slot' + i },
        h('span', { class: 'sc-label', text: i ? 'Slot 2 · swap to' : 'Slot 1 · in hand' }), h('b'), h('small'));
      b.addEventListener('click', () => { active = i; paint(); });
      return b;
    });
    const cards = WEAPON_IDS.map((id) => {
      const w = WEAPONS[id];
      const b = h('button', { type: 'button', class: 'sc-gcard', id: 'scGun-' + id, 'data-k': 'gun-' + id },
        h('span', { class: 'sc-gcard-top' }, h('span', { class: 'sc-label', text: w.cls }), h('em', { class: 'sc-gcard-slot sc-mono' })),
        gunArt(id), h('b', { class: 'sc-gcard-name', text: w.name }),
        h('span', { class: 'sc-bars' }, gunStats(w).map((s) => {
          const fill = h('i'); fill.style.width = (s.v * 100).toFixed(0) + '%';
          return h('span', { class: 'sc-bar' }, h('span', { class: 'sc-bar-k', text: s.k }), h('span', { class: 'sc-bar-t' }, fill), h('span', { class: 'sc-bar-v sc-mono', text: s.t }));
        })),
        h('small', { class: 'sc-gcard-trait', text: gunTrait(w) }));
      b.addEventListener('click', () => choose(id));
      return b;
    });
    function choose(id) {
      const other = 1 - active;
      if (slots[active] === id) { note.textContent = WEAPONS[id].name + ' is already in slot ' + (active + 1) + '.'; return; }
      if (slots[other] === id) { slots = [slots[1], slots[0]]; note.textContent = 'Each slot needs a different blaster, so the two swapped places.'; }
      else { slots[active] = id; note.textContent = WEAPONS[id].name + ' is now in slot ' + (active + 1) + '.'; }
      prof.slots = slots.slice(); saveProfile(prof); paint();
    }
    const finishNote = h('p', { class: 'sc-hint', role: 'status' });
    const swatches = SKINS.map((s) => {
      const hex = (n) => '#' + n.toString(16).padStart(6, '0'), locked = s.lvl > lvl;
      const chip = h('span', { class: 'sc-swatch', 'aria-hidden': 'true' }, h('i')); chip.style.background = hex(s.body); chip.firstChild.style.background = hex(s.accent);
      const b = h('button', { type: 'button', class: 'sc-finish' + (locked ? ' sc-locked' : ''), id: 'scSkin-' + s.id, 'data-k': 'skin-' + s.id, 'aria-pressed': 'false' },
        chip, h('b', { text: s.name }), h('small', { class: 'sc-mono' }, locked ? icon('lock') : null, locked ? 'Level ' + s.lvl : 'Unlocked'));
      b.addEventListener('click', () => {
        if (locked) { finishNote.textContent = s.name + ' unlocks at level ' + s.lvl + '. You are level ' + lvl + '.'; return; }
        prof.skin = s.id; saveProfile(prof); finishNote.textContent = s.name + ' finish equipped.'; paint();
      });
      return b;
    });
    function paint() {
      slotBtns.forEach((b, i) => {
        b.setAttribute('aria-selected', i === active ? 'true' : 'false');
        b.children[1].textContent = WEAPONS[slots[i]].name; b.children[2].textContent = WEAPONS[slots[i]].cls;
      });
      cards.forEach((b, i) => {
        const at = slots.indexOf(WEAPON_IDS[i]);
        b.classList.toggle('sc-on', at >= 0); b.classList.toggle('sc-on-active', at === active);
        b.querySelector('.sc-gcard-slot').textContent = at >= 0 ? 'Slot ' + (at + 1) : '';
        b.setAttribute('aria-pressed', at >= 0 ? 'true' : 'false');
      });
      const skin = SKINS.some((s) => s.id === prof.skin) ? prof.skin : 'stock';
      swatches.forEach((b, i) => b.setAttribute('aria-pressed', SKINS[i].id === skin ? 'true' : 'false'));
    }
    add(body, [
      h('section', { class: 'sc-lo-guns' },
        h('div', { class: 'sc-slots', role: 'tablist', 'aria-label': 'Blaster slots' }, slotBtns),
        h('p', { class: 'sc-hint', text: 'Pick a slot, then pick a blaster for it. Carry two different ones.' }),
        h('div', { class: 'sc-gcards' }, cards), note),
      h('section', { class: 'sc-lo-finish' }, h('h3', { class: 'sc-h', text: 'Finish' }), h('div', { class: 'sc-finishes' }, swatches), finishNote, recordLine(prof, lvl)),
    ]);
    paint();
  }, opener);
}
function recordLine(prof, lvl) {
  const st = prof.stats || {}, acc = st.shots ? Math.round(100 * st.hits / st.shots) + '%' : '–';
  const cell = (k, v) => h('span', {}, h('b', { class: 'sc-mono', text: String(v) }), h('small', { text: k }));
  return h('div', { class: 'sc-record', 'aria-label': 'Your record' }, cell('Level', lvl), cell('Matches', num(st.matches)), cell('Wins', num(st.wins)), cell('Tags', num(st.tags)),
    cell('Best streak', num(st.bestStreak)), cell('Accuracy', acc));
}

// ---------------------------------------------------------------- how to play
function gadgetLine(g) {
  switch (g.id) {
    case 'shield': return 'Absorbs ' + g.absorb + ' damage for ' + g.dur + ' seconds.';
    case 'flash': return 'Lands where you aim, up to ' + g.range + ' m. Blinds anyone within ' + g.radius + ' m who can see it.';
    case 'nade': return 'Lands where you aim, up to ' + g.range + ' m, then bursts. ' + g.radius + ' m blast.';
    case 'rocket': return 'Flies straight along your aim. ' + g.radius + ' m blast where it hits.';
    case 'turret': return 'Place it within ' + g.range + ' m. It guards that spot for ' + g.life + ' seconds.';
    case 'strike': return 'Mark a spot up to ' + g.range + ' m away. After a ' + g.warn + ' second siren, ' + g.blasts + ' blasts land.';
    default: return '';
  }
}
function controlsDiagram() {
  const z = (cls, label) => h('span', { class: 'sc-dz ' + cls }, h('b', { text: label }));
  return h('div', { class: 'sc-diagram' + (G.cfg.lefty ? ' sc-lefty' : ''), role: 'img', 'aria-label': 'Phone held sideways. Move stick under one thumb, Fire under the other, drag anywhere else to look.' },
    z('sc-dz-move', 'Move'), z('sc-dz-look', 'Drag to look'), z('sc-dz-fire', 'Fire'), z('sc-dz-aim', 'Aim'), z('sc-dz-reload', 'Reload'), z('sc-dz-swap', 'Swap'));
}
function openHowTo(opener) {
  openModal('howto', 'How to play', (body) => {
    const rows = (list) => h('dl', { class: 'sc-keys' }, list.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]));
    const bullets = (list) => h('ul', { class: 'sc-list' }, list.map((t) => h('li', { text: t })));
    const sec = (title, ...kids) => h('section', { class: 'sc-group' }, h('h3', { class: 'sc-h', text: title }), kids);
    add(body, [
      sec('The idea', h('p', { class: 'sc-p', text: 'Tag the other side before they tag you. A tag that takes someone to zero puts them down for ' + RULES.respawn + ' seconds. Tags and time alive earn energy, and energy buys gadgets.' })),
      sec('Touch controls', controlsDiagram(), bullets([
        'Hold the phone sideways. One thumb moves, the other aims and fires.',
        'Drag anywhere that is not a button to look around. Dragging from Fire keeps aiming while you shoot.',
        'Aim tightens your shots and zooms in. Reload and Swap sit next to Fire.',
        'Gadgets show their energy cost and light up when you can afford them.',
      ])),
      sec('Keyboard and mouse', rows([
        ['Move', 'W A S D or the arrow keys'], ['Look', 'Mouse. Click the view to capture it.'], ['Fire', 'Left mouse button'], ['Aim', 'Hold the right mouse button'],
        ['Reload', 'R'], ['Swap blaster', 'Q or the mouse wheel'], ['Gadgets', '1 to 6'], ['Scoreboard', 'Hold Tab'], ['Pause', 'Esc or P'],
      ]), h('p', { class: 'sc-hint', text: 'A gamepad works too: sticks to move and look, right trigger to fire, left trigger to aim.' })),
      sec('Modes', h('div', { class: 'sc-modes' }, MODE_IDS.map((id) => h('div', { class: 'sc-mode' }, h('b', { text: MODES[id].name }), h('em', { class: 'sc-mono', text: modeFacts(MODES[id]) }), h('span', { text: MODES[id].desc }))))),
      sec('Gadgets', h('p', { class: 'sc-hint', text: 'You start with ' + RULES.energyStart + ' energy and hold up to ' + RULES.energyMax + '. You gain 1 every ' + RULES.energyEvery + ' seconds alive, ' + RULES.energyPerTag + ' for a tag and ' + RULES.energyPerAssist + ' for an assist.' }),
        h('div', { class: 'sc-gadgets' }, GADGET_IDS.map((id) => h('div', { class: 'sc-gadget' }, h('em', { class: 'sc-cost sc-mono', 'aria-label': GADGETS[id].cost + ' energy', text: String(GADGETS[id].cost) }), h('b', { text: GADGETS[id].name }), h('span', { text: gadgetLine(GADGETS[id]) }))))),
      sec('Playing in the real world', bullets([
        'Pick an open space such as a park or a field, well away from roads.',
        'Play in daylight. The camera and GPS both work best outdoors under open sky.',
        'Your phone is the blaster. Turn your whole body to aim, and stop walking before you look at the screen.',
        'GPS is only good to a few metres. Spread out, and tags get more reliable.',
        'Watch for traffic, bikes and people who are not playing.',
      ])),
    ]);
  }, opener);
}

// ---------------------------------------------------------------- lobby
const HITS = [
  { v: 'both', label: 'Camera + location', why: 'A tag counts when the camera sees a person and their GPS position is in your sights. Best outdoors.' },
  { v: 'cam', label: 'Camera', why: 'A tag counts when the camera sees a person in your sights. Good for two players, or indoors.' },
  { v: 'gps', label: 'Location', why: 'A tag counts when a player’s GPS position is in your sights. Use it when the camera struggles.' },
];
const WORLD_WHY = {
  sim: 'Everyone moves through the 3D yard with a stick or keys. Play from anywhere.',
  ar: 'Your phone camera is the view and you move on foot. Everyone needs to be in the same place, outdoors.',
};
const NET_TEXT = { connecting: 'Connecting…', open: 'Connected', reconnecting: 'Reconnecting…', lost: 'Connection lost', hostbye: 'Host left', closed: 'Offline', idle: '' };
const isHost = () => G.role !== 'guest';

function drawQr(canvas, text, cssPx) {
  let qr;
  try { qr = qrcode(0, 'M'); qr.addData(text); qr.make(); } catch (e) { return false; }
  const n = qr.getModuleCount(), quiet = 4, cells = n + quiet * 2, dpr = Math.min(3, window.devicePixelRatio || 1);
  const cell = Math.max(1, Math.floor(cssPx * dpr / cells)), px = cell * cells, g = canvas.getContext('2d');
  if (!g) return false;
  canvas.width = px; canvas.height = px;
  canvas.style.width = (px / dpr) + 'px'; canvas.style.height = (px / dpr) + 'px';
  g.fillStyle = '#f1f4ec'; g.fillRect(0, 0, px, px);
  g.fillStyle = '#0b0e0c';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) g.fillRect((c + quiet) * cell, (r + quiet) * cell, cell, cell);
  return true;
}

function buildLobby() {
  const host = isHost(), P = {};
  P.code = h('div', { id: 'lobbyCode', class: 'sc-code sc-mono' });
  P.qrCanvas = h('canvas', { class: 'sc-qr-c' });
  P.qr = h('button', { type: 'button', class: 'sc-qr', 'data-k': 'qr', 'aria-label': 'Show a large QR code to scan' }, P.qrCanvas);
  P.qr.addEventListener('click', () => openQr(P.qr));
  P.copy = button('Copy link', { icon: 'copy', k: 'copy', id: 'btnCopy', on: copyLink });
  P.share = navigator.share ? button('Share', { icon: 'share', k: 'share', id: 'btnShare', on: shareLink }) : null;
  P.link = h('input', { class: 'sc-in sc-link sc-mono', id: 'inviteLink', type: 'text', readonly: true, 'aria-label': 'Invite link', hidden: true });
  P.linkNote = h('p', { class: 'sc-hint', role: 'status' });
  P.net = h('span', { class: 'sc-net', role: 'status' });
  const codeBox = h('section', { class: 'sc-plate sc-lb-code', 'aria-label': 'Invite' },
    h('div', { class: 'sc-lb-head' }, h('h2', { class: 'sc-h', text: 'Match code' }), P.net),
    h('div', { class: 'sc-lb-coderow' },
      h('div', { class: 'sc-lb-codecol' }, P.code, h('p', { class: 'sc-hint sc-lb-tip', text: 'Friends type this code on the home screen, or scan the square.' }), h('div', { class: 'sc-row' }, P.copy, P.share)),
      P.qr),
    P.link, P.linkNote);

  P.count = h('span', { class: 'sc-mono sc-count' });
  P.list = h('div', { class: 'sc-plist' });
  P.setup = h('div', { class: 'sc-lb-setupbody' });
  const setupBox = h('section', { class: 'sc-plate sc-lb-setup', 'aria-label': 'Match setup' }, h('div', { class: 'sc-lb-head' }, h('h2', { class: 'sc-h', text: host ? 'Match setup' : 'Match' }),
    host ? null : h('span', { class: 'sc-hint', text: 'The host chooses' })), P.setup);
  if (host) { if (BOT_LEVELS[G.set.botLevel]) S.botSkill = G.set.botLevel; buildHostSetup(P); }
  const playersBox = h('section', { class: 'sc-plate sc-lb-players', 'aria-label': 'Players' }, h('div', { class: 'sc-lb-head' }, h('h2', { class: 'sc-h', text: 'Players' }), P.count), P.list, host ? P.bots : null);

  P.arList = h('ul', { class: 'sc-checks' });
  P.arBtn = button('Enable camera and location', { id: 'btnPrepAR', k: 'prep', on: prepAR });
  P.arErr = h('div', { class: 'sc-ar-errs', role: 'alert' });
  P.ar = h('section', { class: 'sc-plate sc-lb-ar', 'aria-label': 'Real world checks', hidden: true },
    h('div', { class: 'sc-lb-head' }, h('h2', { class: 'sc-h', text: 'Your phone' })), P.arList, P.arBtn, P.arErr,
    h('div', { class: 'sc-safety' }, h('div', { class: 'sc-hazard', 'aria-hidden': 'true' }), h('b', { text: 'Stay safe out there' }),
      h('p', { text: 'Play in an open space, in daylight. Watch for traffic and for people who are not playing. Stop walking before you look at the screen.' })));

  P.leave = button('Leave', { id: 'btnLeave', cls: 'sc-danger', k: 'leave', snd: 'ui_back' });
  twoTap(P.leave, { idle: () => 'Leave', armed: () => (isHost() ? 'Tap again to close the lobby' : 'Tap again to leave'), go: () => Flow.leave() });
  P.why = h('p', { class: 'sc-why', id: 'startWhy', role: 'status' });
  P.start = host ? button('Start match', { id: 'btnStart', cls: 'sc-primary', k: 'start', tail: 'arrow', on: () => { goFull(); Flow.start(); } }) : null;
  P.full = !host && fullscreenCan() ? button('Full screen', { id: 'btnFull', k: 'full', icon: 'expand', on: goFull }) : null;
  const foot = h('footer', { class: 'sc-lb-foot' }, P.leave, P.why, P.full, P.start);

  S.parts = P; S.sig = {}; S.arErrors = []; S.arAsked = false; S.arBusy = false;
  return h('section', { class: 'sc-screen sc-lobby' + (host ? ' sc-as-host' : ' sc-as-guest'), 'aria-label': 'Lobby' },
    h('div', { class: 'sc-lb-body' },
      h('div', { class: 'sc-lb-col sc-lb-a' }, codeBox, host ? null : P.ar),      // a guest's own phone checks come first
      h('div', { class: 'sc-lb-col sc-lb-b' }, playersBox),
      h('div', { class: 'sc-lb-col sc-lb-c' }, setupBox, host ? P.ar : null)), foot);
}
function rememberHostSet() { Store.set('hostSet', { mode: G.set.mode, mins: G.set.mins }); }
function buildHostSetup(P) {
  // The host's answer comes back through G.set; repaint from it shortly after in case a change was refused.
  const set = (key) => (v) => { Flow.setOption(key, v); setTimeout(() => { if (key === 'mode' || key === 'mins') rememberHostSet(); S.sig.setup = null; }, 700); };
  P.mode = seg({ label: 'Mode', k: 'lmode', id: 'lbMode', cls: 'sc-grid2', value: G.set.mode, onpick: set('mode'), options: MODE_IDS.map((id) => ({ v: id, label: MODES[id].name })) });
  P.modeHint = hintEl('');
  P.mins = seg({ label: 'Match length', k: 'lmins', id: 'lbMins', cls: 'sc-digits', value: G.set.mins, onpick: set('mins'), options: MINUTES.map((n) => ({ v: n, label: n + ' min' })) });
  P.world = seg({ label: 'World', k: 'lworld', id: 'lbWorld', value: G.set.world, onpick: set('world'), options: [{ v: 'sim', label: 'Training yard' }, { v: 'ar', label: 'Real world' }] });
  P.worldHint = hintEl('');
  P.hit = seg({ label: 'How a tag is confirmed', k: 'lhit', id: 'lbHit', cls: 'sc-rows', value: G.set.hit, onpick: set('hit'), options: HITS.map((x) => ({ v: x.v, label: x.label, sub: x.why })) });
  P.hitF = field('Tag check', P.hit.el);
  P.skill = seg({ label: 'Drone skill', k: 'lskill', id: 'lbSkill', value: S.botSkill, onpick: (v) => { S.botSkill = v; Flow.setOption('botLevel', v); }, options: [1, 2, 3].map((n) => ({ v: n, label: BOT_LEVELS[n].name })) });
  P.addBot = button('Add drone', { id: 'btnAddBot', k: 'addbot', icon: 'plus', on: () => Flow.addBot(S.botSkill) });
  P.botHint = hintEl('');
  P.bots = h('div', { class: 'sc-lb-bots' }, h('div', { class: 'sc-botrow' }, P.skill.el, P.addBot), P.botHint);
  add(P.setup, [field('Mode', P.mode.el, P.modeHint), field('Match length', P.mins.el), field('World', P.world.el, P.worldHint), P.hitF]);
}

function paintCode() {
  const P = S.parts, code = G.net.code || '';
  P.code.textContent = code || '····';
  P.code.setAttribute('aria-label', code ? 'Match code ' + code.split('').join(' ') : 'Match code');
  const ok = !!code && drawQr(P.qrCanvas, inviteUrl(), View.h < 400 ? 104 : 132);
  P.qr.hidden = !ok; P.copy.disabled = !code; if (P.share) P.share.disabled = !code;
  P.link.hidden = true; P.linkNote.textContent = '';
}
function playerRow(p, o) {
  const mine = p.id === G.meId, bits = [];
  if (mine) bits.push('You');
  if (p.host && !(mine && o.ar && !p.fix)) bits.push('Host');      // my own row is short on room: the warning matters more
  if (p.bot) bits.push(typeof p.bot === 'number' && BOT_LEVELS[p.bot] ? 'Drone · ' + BOT_LEVELS[p.bot].name : 'Drone');
  else if (p.level && !(mine && (p.host || o.ar))) bits.push('Level ' + p.level);
  if (o.ar && !p.bot) bits.push(p.fix ? 'Ready' : 'No location yet');
  const canSwitch = mine && o.teams, team = p.team === 1 || p.team === 2 ? p.team : 0;
  const row = h(canSwitch ? 'button' : 'div', { class: 'sc-prow' + (mine ? ' sc-me' : '') + (p.bot ? ' sc-drone' : '') + (o.ar && !p.bot && !p.fix ? ' sc-nofix' : ''), 'data-k': 'p:' + p.id, 'data-pid': p.id, type: canSwitch ? 'button' : null },
    h('span', { class: 'sc-prow-t' }, h('b', { text: p.name || 'Player' }), h('small', { text: bits.join(' · ') })));
  row.style.setProperty('--tc', o.teams && team ? TEAM[team].hex : 'var(--dim)');
  if (canSwitch) {
    const to = team === 1 ? 2 : 1;
    row.setAttribute('aria-label', (p.name || 'You') + '. Switch to ' + TEAM[to].name);
    row.append(h('span', { class: 'sc-prow-act' }, icon('swap'), h('span', { text: TEAM[to].name })));
    row.addEventListener('click', () => Flow.setTeam(to));
  } else if (p.bot && o.host) {
    const x = h('button', { type: 'button', class: 'sc-prow-x', 'data-k': 'rm:' + p.id, 'data-snd': 'ui_back', 'aria-label': 'Remove ' + (p.name || 'drone') }, icon('close'));
    x.addEventListener('click', () => Flow.removeBot(p.id));
    row.append(x);
  }
  return row;
}
function paintPlayers() {
  const P = S.parts, list = (G.lobby && G.lobby.players) || [], teams = hasTeams(G.set.mode);
  const o = { teams, ar: G.set.world === 'ar', host: isHost() };
  P.count.textContent = list.length + ' / ' + RULES.maxPlayers;
  P.list.className = 'sc-plist' + (teams ? ' sc-teams' : '');
  if (!list.length) { swapKids(P.list, [h('p', { class: 'sc-hint', text: 'Waiting for the lobby…' })]); return; }
  if (!teams) { swapKids(P.list, list.map((p) => playerRow(p, o))); return; }
  const col = (t) => {
    const mine = list.filter((p) => p.team === t), head = h('div', { class: 'sc-tcol-h' }, h('b', { text: TEAM[t].name }), h('span', { class: 'sc-mono', text: String(mine.length) }));
    const box = h('div', { class: 'sc-tcol sc-t' + t }, head, mine.map((p) => playerRow(p, o)), mine.length ? null : h('p', { class: 'sc-hint', text: 'Nobody yet' }));
    box.style.setProperty('--tc', TEAM[t].hex);
    return box;
  };
  const loose = list.filter((p) => p.team !== 1 && p.team !== 2);
  swapKids(P.list, [col(1), col(2), loose.length ? h('div', { class: 'sc-tcol sc-t0' }, h('div', { class: 'sc-tcol-h' }, h('b', { text: 'No team yet' })), loose.map((p) => playerRow(p, o))) : null]);
}
function setupSummary() {
  const set = G.set, m = MODES[set.mode] || MODES.ffa, ar = set.world === 'ar', hit = HITS.find((x) => x.v === set.hit) || HITS[0];
  const row = (k, v, why) => [h('dt', { text: k }), h('dd', {}, h('b', { text: v }), why ? h('small', { text: why }) : null)];
  return h('dl', { class: 'sc-facts' }, row('Mode', m.name, m.desc), row('Match length', set.mins + ' minutes'),
    row('World', ar ? 'Real world' : 'Training yard', WORLD_WHY[ar ? 'ar' : 'sim']), ar ? row('Tags confirmed by', hit.label, hit.why) : null);
}
function paintSetup() {
  const P = S.parts, set = G.set, m = MODES[set.mode] || MODES.ffa, ar = set.world === 'ar';
  if (!isHost()) { swapKids(P.setup, [setupSummary()]); return; }
  const sup = support(), canAR = !!(sup.secure && sup.camera && sup.motion && sup.gps), n = ((G.lobby && G.lobby.players) || []).length;
  P.mode.set(set.mode); P.mins.set(set.mins); P.world.set(set.world); P.hit.set(set.hit); P.skill.set(S.botSkill);
  P.modeHint.textContent = m.desc;
  P.world.off('ar', !canAR && !ar);
  P.worldHint.textContent = !canAR && !ar ? 'Real world needs a phone with a camera, motion sensors and GPS, opened over https.' : WORLD_WHY[ar ? 'ar' : 'sim'];
  P.hitF.hidden = !ar;
  const horde = set.mode === 'horde', full = n >= RULES.maxPlayers;
  P.skill.el.hidden = horde; P.addBot.hidden = horde; P.addBot.disabled = full;
  P.botHint.textContent = horde ? 'Drones arrive in waves in this mode.' : full ? 'The lobby is full.' : m.teams ? 'A new drone joins the smaller team.' : 'Drones fill empty places. They play against everyone.';
}
function arChecks() {
  const p = G.pose || {}, sup = support();
  const none = ['bad', 'Not available on this device'];
  const cam = !sup.camera ? none : p.camera ? ['ok', 'On'] : ['wait', 'Off'];
  const mot = !sup.motion ? none : p.ok ? ['ok', 'On'] : ['wait', 'Off'];
  let loc = none;
  if (sup.gps) {
    const a = p.fix ? Math.round(p.fix.acc != null ? p.fix.acc : p.acc) : null;
    loc = a == null ? ['wait', S.arAsked ? 'Looking for satellites…' : 'Off'] : a <= 20 ? ['ok', 'Good to ' + a + ' m'] : ['warn', 'Only good to ' + a + ' m. Move into the open.'];
  }
  return { rows: [['Camera', cam], ['Motion sensors', mot], ['Location', loc]], ready: cam[0] === 'ok' && mot[0] === 'ok' && (loc[0] === 'ok' || loc[0] === 'warn'), rough: loc[0] === 'warn', secure: !!sup.secure };
}
function paintAR() {
  const P = S.parts, ar = G.set.world === 'ar';
  P.ar.hidden = !ar; if (!ar) return;
  const c = arChecks();
  swapKids(P.arList, c.rows.map(([k, [state, text]]) => h('li', { class: 'sc-check sc-' + state }, h('i', { 'aria-hidden': 'true' }), h('b', { text: k }), h('span', { text }))));
  P.arBtn.hidden = c.ready; P.arBtn.disabled = S.arBusy; setBusy(P.arBtn, S.arBusy ? 'Asking your phone…' : null);
  const errs = S.arErrors.slice();
  if (!c.secure) errs.unshift('Open the game over https so the camera and location can work.');
  const pe = G.pose && G.pose.err; if (pe && !errs.includes(pe)) errs.push(pe);
  const fine = c.rough ? h('p', { class: 'sc-rough', text: 'Your phone is on. The location is still rough: stand under open sky for a minute.' }) : h('p', { class: 'sc-ready', text: 'Your phone is ready.' });
  swapKids(P.arErr, c.ready && !errs.length ? [fine] : errs.map((t) => h('p', { text: t })));
}
async function prepAR() {
  S.arAsked = true; S.arBusy = true; S.arErrors = []; syncLobby();
  let res = null;
  try { res = await Flow.prepAR(); } catch (e) { res = { errors: [errText(e, 'The camera and location could not be turned on. Check the permissions for this site and try again.')] }; }
  S.arBusy = false; S.arErrors = Array.isArray(res && res.errors) ? res.errors.map(String) : [];
  if (S.screen === 'lobby') syncLobby();
}
function paintFoot() {
  const P = S.parts, L = G.lobby || {}, n = (L.players || []).length;
  if (P.start) {
    P.start.disabled = !L.canStart;
    P.why.textContent = L.canStart ? plural(n, 'player') + ' ready. Start when everyone is in.' : (L.why || 'Waiting for players…');
    P.why.classList.toggle('sc-blocked', !L.canStart);
  } else {
    P.why.textContent = S.net === 'reconnecting' ? 'Reconnecting to the host…' : 'Waiting for the host to start the match.';
    P.why.classList.toggle('sc-blocked', false);
  }
  if (P.full) P.full.hidden = fullscreenOn();
  const role = isHost() ? 'Lobby open' : (NET_TEXT[S.net] || 'Connected');
  P.net.textContent = S.net === 'reconnecting' || S.net === 'connecting' ? NET_TEXT[S.net] : role;
  P.net.className = 'sc-net' + (S.net === 'reconnecting' || S.net === 'connecting' ? ' sc-warn' : '');
}
function syncLobby() {
  if (S.screen !== 'lobby' || !S.parts) return;
  const set = G.set, L = G.lobby || {}, list = L.players || [], ar = set.world === 'ar', p = G.pose || {};
  if (changed('who', [G.role, G.meId])) { showScreen('lobby', true); return; }
  if (changed('code', G.net.code || '')) paintCode();
  if (changed('players', [list, set.mode, ar])) paintPlayers();
  if (changed('setup', [set, list.length, S.botSkill, support()])) paintSetup();
  if (changed('ar', ar ? [p.camera, p.ok, p.fix ? Math.round(p.fix.acc != null ? p.fix.acc : p.acc) : null, p.err, S.arAsked, S.arBusy, S.arErrors, support()] : 0)) paintAR();
  if (changed('foot', [L.canStart, L.why, list.length, S.net, fullscreenOn()])) paintFoot();
}
function showLink(url, note) {
  const P = S.parts; if (S.screen !== 'lobby' || !P) return;
  P.link.hidden = false; P.link.value = url; P.linkNote.textContent = note;
  fitText(P.link, 10);
  P.link.focus(); P.link.select();
  try { P.link.setSelectionRange(0, url.length); } catch (e) { /* select() was enough */ }
}
async function copyLink() {
  const url = inviteUrl(), P = S.parts; let ok = false;
  try { if (navigator.clipboard && navigator.clipboard.writeText) { await navigator.clipboard.writeText(url); ok = true; } } catch (e) { ok = false; }
  if (S.parts !== P) return;
  if (!ok) { showLink(url, 'Copying is blocked here. The link is selected: copy it and send it to your friends.'); return; }
  P.link.hidden = true; P.linkNote.textContent = '';
  setLabel(P.copy, 'Link copied'); clearTimeout(P.copyT); P.copyT = setTimeout(() => setLabel(P.copy, 'Copy link'), 2200);
}
async function shareLink() {
  const url = inviteUrl();
  try { await navigator.share({ title: 'Prism Tag', text: 'Join my Prism Tag match. Code ' + G.net.code + '.', url }); }
  catch (e) { if (!e || e.name !== 'AbortError') showLink(url, 'Sharing is not available here. The link is selected: copy it and send it to your friends.'); }
}
function openQr(opener) {
  openModal('qr', 'Scan to join', (body) => {
    const big = h('canvas', { class: 'sc-qr-big' }), side = Math.max(160, Math.min(View.w - 72, View.h - 150, 420));
    drawQr(big, inviteUrl(), side);
    add(body, [big, h('div', { class: 'sc-code sc-mono', text: G.net.code || '' }), h('p', { class: 'sc-hint', text: 'Point a phone camera at the square, or type the code on the home screen.' })]);
  }, opener);
}

// ---------------------------------------------------------------- end of match
const AWARDS = {
  mvp: ['MVP', 'top score'], sharpshooter: ['Sharpshooter', 'best accuracy'], headhunter: ['Headhunter', 'most headshots'],
  survivor: ['Survivor', 'fewest downs'], support: ['Support', 'most assists'],
};
const accOf = (b) => (b.shots > 0 ? Math.round(100 * Math.min(b.shots, b.hits || 0) / b.shots) + '%' : '–');

function outcome(r, mine) {
  const mode = MODES[r.mode] || MODES.ffa, w = r.winner || {}, board = r.board || [];
  if (r.mode === 'horde') return { kind: 'horde', title: 'Wave ' + (r.waves || 0) + ' reached' };
  if (w.draw) return { kind: 'draw', title: 'Draw' };
  if (!mine) {
    const who = mode.teams ? (TEAM[w.team] && TEAM[w.team].name) : (board.find((b) => b.id === w.id) || {}).name;
    return { kind: 'over', title: who ? who + ' wins' : 'Match over' };
  }
  const won = mode.teams ? w.team === mine.team : w.id === mine.id;
  return { kind: won ? 'win' : 'lose', title: won ? 'Victory' : 'Defeat' };
}
function reasonLine(r, mine, out) {
  const mode = MODES[r.mode] || MODES.ffa, board = r.board || [], ts = r.teamScore || {}, w = r.winner || {};
  if (r.reason === 'left') return 'The other players left the match.';
  if (r.mode === 'horde') {
    const squad = board.filter((b) => !b.bot), tags = squad.reduce((s, b) => s + (b.k || 0), 0);
    const how = r.reason === 'time' ? 'You held the yard to the final whistle. ' : squad.length > 1 ? 'The whole squad is down. ' : 'You are out of lives. ';
    return how + plural(tags, 'drone') + ' tagged.';
  }
  const unit = r.mode === 'zone' ? 'points' : 'tags';
  if (mode.teams) {
    const score = TEAM[1].name + ' ' + (ts[1] || 0) + ', ' + TEAM[2].name + ' ' + (ts[2] || 0) + '.';
    if (r.reason === 'limit' && TEAM[w.team]) return TEAM[w.team].name + ' reached ' + mode.limit + ' ' + unit + '. ' + score;
    return 'Time is up. ' + score;
  }
  const top = board.find((b) => b.id === w.id) || board[0];
  if (!top) return 'Time is up.';
  const who = mine && top.id === mine.id ? 'You' : top.name;
  if (r.reason === 'limit') return who + ' reached ' + mode.limit + ' tags.';
  return out.kind === 'draw' ? 'Time is up, and the top score is tied.' : 'Time is up. ' + who + ' led with ' + plural(top.k || 0, 'tag') + '.';
}
/** Accepts whatever shape Client stored in result.xp (number or object) and falls back to the XP table. */
function readXp(r, mine, out) {
  const raw = r.xp, first = (...v) => { for (const x of v) if (typeof x === 'number' && isFinite(x)) return x; return null; };
  let parts = [], gain = null, before = null, after = null, unlocks = null;
  if (typeof raw === 'number') gain = raw;
  else if (raw && typeof raw === 'object') {
    gain = first(raw.gain, raw.gained, raw.earned, raw.amount, raw.add, raw.xp, raw.delta);
    before = first(raw.before, raw.from, raw.prev, raw.old); after = first(raw.after, raw.to, raw.now);
    if (typeof raw.total === 'number') { if (gain == null) gain = raw.total; else if (after == null && raw.total >= gain) after = raw.total; }
    const list = raw.parts || raw.items || raw.lines || raw.breakdown || raw.rows;
    if (Array.isArray(list)) parts = list.map((it) => (Array.isArray(it) ? { label: String(it[0]), xp: +it[1] || 0 } : { label: String(it.label || it.name || it.why || it.k || 'Bonus'), xp: first(it.xp, it.amt, it.amount, it.v, it.value, it.gain) || 0 }));
    else if (list && typeof list === 'object') parts = Object.keys(list).map((k) => ({ label: k.charAt(0).toUpperCase() + k.slice(1), xp: +list[k] || 0 }));
    const ul = Array.isArray(raw.unlocks) ? raw.unlocks : raw.unlocked;
    if (Array.isArray(ul)) unlocks = ul.map((u) => SKINS.find((s) => s.id === u || s.id === (u && u.id) || s.name === u)).filter(Boolean);
  }
  if (!parts.length && mine) parts = xpParts(r, mine, out);
  parts = parts.filter((p) => p.xp > 0);
  const sum = parts.reduce((s, p) => s + p.xp, 0);
  if (gain == null) gain = sum;
  else if (gain > sum) parts.push({ label: sum ? 'Bonus' : 'Match', xp: gain - sum });
  else if (gain < sum) parts = [];                     // never show a breakdown that does not add up
  if (after == null) after = before != null ? before + gain : Math.max(gain, (G.profile && G.profile.xp) || 0);
  if (before == null) before = Math.max(0, after - gain);
  const l0 = levelForXp(before), l1 = levelForXp(after);
  if (!unlocks) unlocks = SKINS.filter((s) => s.lvl > l0 && s.lvl <= l1);
  return { gain, before, after, parts, l0, l1, unlocks };
}
function xpParts(r, mine, out) {
  const parts = [{ label: 'Match played', xp: XP.played }];
  if (out.kind === 'win' || (out.kind === 'horde' && r.reason === 'time')) parts.push({ label: out.kind === 'win' ? 'Win' : 'Held to the end', xp: XP.win });
  if (mine.k) parts.push({ label: plural(mine.k, 'tag'), xp: mine.k * XP.tag });
  if (mine.a) parts.push({ label: plural(mine.a, 'assist'), xp: mine.a * XP.assist });
  if (mine.heads) parts.push({ label: plural(mine.heads, 'headshot'), xp: mine.heads * XP.head });
  if (r.mode === 'horde' && r.waves) parts.push({ label: plural(r.waves, 'wave'), xp: r.waves * XP.wave });
  if (r.mode === 'zone' && mine.team && r.teamScore) parts.push({ label: 'Zone points', xp: (r.teamScore[mine.team] || 0) * XP.zone });
  return parts;
}
function boardTable(r, mine) {
  const mode = MODES[r.mode] || MODES.ffa, board = r.board || [], ts = r.teamScore || {};
  const th = (long, short, cls) => h('th', { scope: 'col', class: cls || 'sc-n' }, h('span', { class: 'sc-long', text: long }), h('span', { class: 'sc-short', 'aria-hidden': 'true', text: short }));
  const td = (v, cls) => h('td', { class: 'sc-mono ' + (cls || 'sc-n'), text: String(v) });
  const line = (b, i) => {
    const me = !!mine && b.id === mine.id;
    const tr = h('tr', { class: (me ? 'sc-me' : '') + (b.bot ? ' sc-drone' : '') },
      h('td', { class: 'sc-mono sc-rk', text: String(i + 1) }),
      h('th', { scope: 'row', class: 'sc-who' }, h('b', { text: b.name || 'Player' }), me ? h('em', { text: 'You' }) : b.bot ? h('em', { text: 'Drone' }) : null,
        (b.awards || []).filter((a) => AWARDS[a]).map((a) => h('span', { class: 'sc-award', title: AWARDS[a][1], text: AWARDS[a][0] }))),
      td(b.k || 0), td(b.d || 0), td(b.a || 0), td(b.heads || 0, 'sc-n sc-opt'), td(accOf(b)), td(num(b.score), 'sc-n sc-opt2'));
    if (b.team) tr.style.setProperty('--tc', TEAM[b.team] ? TEAM[b.team].hex : 'transparent');
    return tr;
  };
  const groups = [];
  if (r.mode === 'horde') groups.push({ title: 'Squad', score: null, rows: board.filter((b) => !b.bot) });
  else if (mode.teams) {
    const order = mine && mine.team === 2 ? [2, 1] : [1, 2];
    for (const t of order) groups.push({ team: t, title: TEAM[t].name, score: ts[t] || 0, rows: board.filter((b) => b.team === t) });
  } else groups.push({ title: null, score: null, rows: board });
  const table = h('table', { class: 'sc-board' }, h('thead', {}, h('tr', {}, h('th', { class: 'sc-rk' }), h('th', { scope: 'col', class: 'sc-who', text: 'Player' }),
    th('Tags', 'T'), th('Downs', 'D'), th('Assists', 'A'), th('Heads', 'HS', 'sc-n sc-opt'), th('Accuracy', 'Acc'), th('Score', 'Pts', 'sc-n sc-opt2'))));
  for (const g of groups) {
    const body = h('tbody', { class: g.team ? 'sc-t' + g.team : '' });
    if (g.title) {
      const hd = h('tr', { class: 'sc-board-team' }, h('th', { colspan: '8', scope: 'colgroup' }, h('b', { text: g.title }), g.score != null ? h('span', { class: 'sc-mono', text: num(g.score) }) : null));
      if (g.team) hd.style.setProperty('--tc', TEAM[g.team].hex);
      body.append(hd);
    }
    g.rows.forEach((b, i) => body.append(line(b, i)));
    table.append(body);
  }
  return table;
}
function buildEnd() {
  const r = G.result || { mode: G.set.mode, reason: 'time', winner: {}, board: [], teamScore: {}, waves: 0 };
  const mine = (r.board || []).find((b) => b.id === G.meId) || null, out = outcome(r, mine), E = { r, out, xp: null, t: 0, hold: 0.55, done: false, lvl: 0 };
  const myAwards = mine ? (mine.awards || []).filter((a) => AWARDS[a]) : [];
  const head = h('div', { class: 'sc-end-head sc-' + out.kind },
    h('span', { class: 'sc-label', text: (MODES[r.mode] || MODES.ffa).name + ' · match over' }),
    E.title = h('h1', { id: 'endTitle', class: 'sc-end-title', text: out.title }),
    h('p', { class: 'sc-end-why', text: reasonLine(r, mine, out) }),
    myAwards.length ? h('p', { class: 'sc-end-awards' }, h('span', { text: 'You earned' }), myAwards.map((a) => h('span', { class: 'sc-award', text: AWARDS[a][0] + ' · ' + AWARDS[a][1] }))) : null);

  let xpBox = null;
  if (mine) {
    const x = readXp(r, mine, out);
    E.xp = x; E.lvl = x.l0;
    E.gain = h('b', { class: 'sc-xp-gain', text: '+0' });
    E.fill = h('i'); E.l0 = h('span', { class: 'sc-mono' }); E.l1 = h('span', { class: 'sc-mono' }); E.xpText = h('span', { class: 'sc-mono' });
    E.rank = h('b'); E.up = h('div', { class: 'sc-levelup', role: 'status', hidden: true });
    E.unlocks = h('div', { class: 'sc-unlocks', hidden: true }, x.unlocks.map((s) => {
      const hex = (n) => '#' + n.toString(16).padStart(6, '0'), chip = h('span', { class: 'sc-swatch', 'aria-hidden': 'true' }, h('i'));
      chip.style.background = hex(s.body); chip.firstChild.style.background = hex(s.accent);
      return h('span', { class: 'sc-unlock' }, chip, h('span', {}, h('small', { text: 'New finish' }), h('b', { text: s.name })));
    }));
    xpBox = h('section', { class: 'sc-xp', 'aria-label': 'Experience' },
      h('div', { class: 'sc-xp-top' }, h('span', { class: 'sc-label', text: 'XP earned' }), E.gain),
      h('p', { class: 'sc-xp-parts' }, x.parts.map((p) => h('span', {}, p.label + ' ', h('b', { class: 'sc-mono', text: '+' + num(p.xp) })))),
      E.bar = h('div', { class: 'sc-xp-bar' }, E.l0, h('div', { class: 'sc-xpbar' }, E.fill), E.l1),
      h('div', { class: 'sc-xp-line' }, E.rank, E.xpText), E.fresh = h('div', { class: 'sc-xp-new', hidden: true }, E.up, E.unlocks));
  }
  const canAgain = G.role === 'solo' || G.role === 'host';
  E.again = canAgain ? button('Play again', { id: 'btnAgain', cls: 'sc-primary', tail: 'arrow', on: doAgain }) : null;
  const wait = canAgain ? null : h('p', { class: 'sc-why', role: 'status', text: 'Waiting for the host to start the next match.' });
  const leave = button(G.role === 'host' ? 'Close the lobby' : 'Leave', { id: 'btnLeave', snd: 'ui_back', on: () => Flow.leave() });
  S.end = E; S.parts = {}; S.sig = {};
  const el = h('section', { class: 'sc-screen sc-end', 'aria-label': 'Match results' },
    h('div', { class: 'sc-end-body' }, h('div', { class: 'sc-end-sum' }, head, xpBox), h('div', { class: 'sc-plate sc-end-board' }, boardTable(r, mine))),
    h('footer', { class: 'sc-lb-foot' }, leave, wait, E.again));
  if (E.xp) { paintXp(E.xp.before, 0); if (G.test) { E.hold = 0; stepEnd(99); } }
  return el;
}
async function doAgain() {
  const b = S.end && S.end.again; if (!b) return;
  goFull();
  b.disabled = true; setBusy(b, 'Starting…');
  try { await Flow.again(); } catch (e) { toast(errText(e, 'Could not start another match. Try again.'), 'warn'); }
  setTimeout(() => { if (b.isConnected) { b.disabled = false; setBusy(b, null); } }, 4000);
}
function paintXp(value, gained) {
  const E = S.end, li = levelInfo(value);
  E.gain.textContent = '+' + num(gained);
  E.fill.style.width = (li.frac * 100).toFixed(1) + '%';
  E.l0.textContent = 'LV ' + li.lvl; E.l1.textContent = 'LV ' + (li.lvl + 1);
  E.rank.textContent = li.rank; E.xpText.textContent = num(li.into) + ' / ' + num(li.span) + ' XP';
}
function levelUp(lvl, quiet) {
  const E = S.end;
  clear(E.up).append(h('b', { text: 'Level up' }), h('span', { text: 'Level ' + lvl }));
  E.up.setAttribute('aria-label', 'Level up. You are now level ' + lvl + ', ' + rankForLevel(lvl) + '.');
  E.up.hidden = false; E.fresh.hidden = false; E.up.classList.remove('sc-pop'); void E.up.offsetWidth; E.up.classList.add('sc-pop');
  if (!quiet) sfx('level_up');
}
/** XP count-up: eases from before to after, holds for a beat on every level it crosses. */
function stepEnd(dt) {
  const E = S.end; if (!E || !E.xp || E.done) return;
  const x = E.xp, instant = dt > 50;
  if (E.hold > 0 && !instant) { E.hold -= dt; if (E.hold > 0) return; E.bar.classList.remove('sc-full'); }
  E.t = instant ? 1 : Math.min(1, E.t + dt / 1.5);
  const e = 1 - Math.pow(1 - E.t, 3), v = Math.round(x.before + (x.after - x.before) * e), lvl = levelForXp(v), gained = Math.round(x.gain * e);
  if (lvl > E.lvl) {
    const prev = E.lvl; E.lvl = lvl; levelUp(lvl, instant);
    if (!instant) {                                      // brim the bar of the level just finished and hold a beat
      const span = xpForLevel(prev + 1) - xpForLevel(prev);
      E.gain.textContent = '+' + num(gained); E.fill.style.width = '100%'; E.bar.classList.add('sc-full');
      E.l0.textContent = 'LV ' + prev; E.l1.textContent = 'LV ' + (prev + 1); E.xpText.textContent = num(span) + ' / ' + num(span) + ' XP';
      E.hold = 0.7; return;
    }
  }
  paintXp(v, gained);
  if (E.t >= 1) { E.done = true; paintXp(x.after, x.gain); if (x.unlocks.length) { E.unlocks.hidden = false; E.fresh.hidden = false; } }
}

// ---------------------------------------------------------------- pause
function buildPause() {
  const online = G.role === 'host' || G.role === 'guest';
  const sens = slider({ id: 'pauseSens', label: 'Look sensitivity', min: 0.3, max: 2.5, step: 0.05, fmt: mult, value: G.cfg.sens, oninput: (v) => setCfg(G, 'sens', v) });
  const vol = slider({ id: 'pauseVol', label: 'Master volume', min: 0, max: 1, step: 0.05, fmt: pct, value: G.cfg.vol, oninput: (v) => setCfg(G, 'vol', v), onchange: () => sfx('ui_tap') });
  const resume = button('Resume', { id: 'btnResume', cls: 'sc-primary', tail: 'arrow', on: () => Flow.pause(false) });
  const settings = button('Settings', { id: 'btnPauseSettings', on: () => openSettings(settings) });
  const leave = button('Leave match', { id: 'btnPauseLeave', cls: 'sc-danger', snd: 'ui_back' });
  twoTap(leave, { idle: () => 'Leave match', armed: () => (G.role === 'host' ? 'Tap again: ends it for everyone' : 'Tap again to leave'), go: () => Flow.leave() });
  const el = h('div', { class: 'sc-pause', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'scPauseTitle' },
    h('div', { class: 'sc-plate sc-pause-box' },
      h('div', { class: 'sc-hazard', 'aria-hidden': 'true' }),
      h('h2', { id: 'scPauseTitle', class: 'sc-pause-title', text: online ? 'Menu' : 'Paused' }),
      h('p', { class: 'sc-hint', text: online ? 'The match keeps running while this is open.' : 'The match is on hold.' }),
      resume, h('div', { class: 'sc-pause-quick' }, sens.el, vol.el), h('div', { class: 'sc-row' }, settings, leave)));
  return { el, resume, sync() { sens.set(G.cfg.sens); vol.set(G.cfg.vol); } };
}
function syncPause() {
  const want = !!G.paused && inMatch(G.phase);
  if (want === !!S.pause) return;
  if (!want) { if (S.modal) closeModal(); S.pause.el.remove(); S.pause = null; return; }
  S.pause = buildPause(); pauseHost.append(S.pause.el);
  try { S.pause.resume.focus({ preventScroll: true }); } catch (e) { /* not focusable */ }
}

// ---------------------------------------------------------------- routing
const BUILD = { home: buildHome, lobby: buildLobby, end: buildEnd };
function showScreen(name, force) {
  if (name === S.screen && !force) return;
  if (S.modal) closeModal();
  if (S.el) S.el.remove();
  S.screen = name; S.el = null; S.parts = null; S.end = null; S.sig = {};
  if (!name) return;
  S.el = BUILD[name](); layerEl.append(S.el);
  if (name === 'home') afterHomeShown();
  if (name === 'end') fitText(S.end.title, 18);
  if (name === 'lobby') { changed('who', [G.role, G.meId]); syncLobby(); }
  placeToasts();
}
/** Lobby and results keep their toasts just above the action bar: tell the CSS how tall that bar is. */
function placeToasts() {
  const foot = S.el && S.el.querySelector('.sc-lb-foot');
  toastBox.style.setProperty('--foot', (foot ? foot.offsetHeight : 0) + 'px');
}
/** Connection trouble stays on screen as a toast, except in the lobby, which shows it in two places already. */
function netToast() {
  sticky('net', S.net === 'reconnecting' && G.role === 'guest' && S.screen !== 'lobby' ? 'Reconnecting…' : null, 'warn');
}
function onPhase(e) {
  const to = (e && e.to) || G.phase;
  S.phase = to;
  showScreen(to === 'home' || to === 'lobby' || to === 'end' ? to : null);
  netToast();
  syncPause();
}
function onNet(e) {
  const was = S.net;
  S.net = (e && e.status) || 'idle';
  if (was === 'reconnecting' && S.net === 'open' && G.role === 'guest') toast('Back online.', 'good');
  netToast();
  if (S.screen === 'lobby') syncLobby();
}
function onResize() {
  if (!root) return;
  root.classList.toggle('sc-stack', View.h > View.w || View.w < 560);
  root.classList.toggle('sc-low', View.h < 350);
  root.classList.toggle('sc-wide', View.w >= 1000 && View.h >= 520);
  root.classList.toggle('sc-tight', View.w < 800);       // four blaster cards across get too narrow for label + bar + value on one line
  toastBox.classList.toggle('sc-stack', View.h > View.w || View.w < 560);
  placeToasts();
  refit();
  if (S.screen === 'lobby') { S.sig.code = null; syncLobby(); }
}
/** Text that is sized to its box: after a resize and again when the web fonts arrive. */
function refit() {
  if (S.screen === 'home') paintTitle();
  else if (S.screen === 'end' && S.end) fitText(S.end.title, 18);
  else if (S.screen === 'lobby' && S.parts && S.parts.link && !S.parts.link.hidden) fitText(S.parts.link, 10);
}
function onKey(e) {
  if (e.key === 'Tab') { if (S.modal) trapTab(e, S.modal.box); else if (S.pause) trapTab(e, S.pause.el); return; }
  if (e.key !== 'Escape') return;
  if (S.modal) { e.preventDefault(); e.stopImmediatePropagation(); sfx('ui_back'); closeModal(); return; }
  // Input owns the pause key. It ignores keys typed into form fields (our sliders), and a demo may run without it.
  const t = e.target, inField = !!t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '');
  if (S.pause && !e.repeat && (inField || !(ctx.mods && ctx.mods.Input))) { e.preventDefault(); Flow.pause(false); }
}

export const Screens = {
  init(c) {
    if (root) return;
    ctx = c; G = c.G; bus = c.bus; View = c.View; Store = c.Store; Flow = c.Flow;
    ensureName();
    S.net = (G.net && G.net.status) || 'idle';
    layerEl = h('div', { class: 'sc-layer' }); pauseHost = h('div', { class: 'sc-host' }); modalHost = h('div', { class: 'sc-host' });
    root = h('div', { class: 'sc-root' + (G.test ? ' sc-still' : '') }, layerEl, pauseHost, modalHost);
    c.dom.screens.append(root);
    toastBox = h('div', { class: 'sc-toasts' + (G.test ? ' sc-still' : '') }); c.dom.toasts.append(toastBox);
    bus.on('phase', onPhase);
    bus.on('pause', syncPause);
    bus.on('toast', (e) => { if (e) toast(e.text, e.kind); });
    bus.on('net', onNet);
    const lefty = () => toastBox.classList.toggle('sc-lefty', !!G.cfg.lefty);
    bus.on('cfg', () => { lefty(); if (S.modal && S.modal.sync) S.modal.sync(); if (S.pause) S.pause.sync(); });
    lefty();
    bus.on('resize', onResize);
    window.addEventListener('keydown', onKey, true);
    root.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (b && !b.disabled) sfx(b.dataset.snd || 'ui_tap'); }, true);
    try { if (document.fonts) { document.fonts.ready.then(refit, refit); document.fonts.addEventListener('loadingdone', refit); } } catch (e) { /* no font events */ }
    onResize(); onPhase({ to: G.phase });
  },
  update(dt, now) {
    if (!root) return;
    S.clock = now;
    if (G.phase !== S.phase) onPhase({ to: G.phase });
    if (!!S.pause !== (!!G.paused && inMatch(G.phase))) syncPause();
    if (S.screen === 'lobby') { if (Math.abs(now - S.lobbyAt) > 0.2) { S.lobbyAt = now; syncLobby(); } }
    else if (S.screen === 'end') stepEnd(dt);
    else if (S.screen === 'home') { const xp = (G.profile && G.profile.xp) || 0; if (xp !== S.xpShown) { S.xpShown = xp; paintProfile(); } }
  },
  toast(text, kind) { toast(text, kind); },
};
