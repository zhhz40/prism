// Prism Tag v2 — every screen that is not the in-match HUD: home, practice setup, lobby, end of match, settings,
// how to play, pause and toasts. The shop (which is also the loadout) lives in shop.js and is opened from here.
// DOM lives in #screens (+ #toasts). Contract: SPEC.md 6.13 and 12.5.
// Only the screen that is showing is attached, so #btnLeave always means "the leave button you can see".
import qrcode from 'qrcode-generator';
import { DEFAULT_CFG, NAME_MAX, cleanName, setCfg, saveProfile, commit } from '../core/store.js';
import {
  VERSION, RULES, WEAPONS, GADGETS, GADGET_IDS, MODES, MODE_IDS, MINUTES, BOT_LEVELS, SPACES, SPACE_IDS,
  TEAM, XP, BOSS_EVERY, PERKS, PERK_IDS, oneLife, xpForLevel, levelForXp, rankForLevel,
} from '../core/const.js';
import { ITEMS, bandOf, CHANCE_COST, grant, lengthMul, tally, worthOf } from '../core/economy.js';
import { Shop, cashAmount, counter, dailyInfo, claimDailyNow, gunArt } from './shop.js';
import { openCross, putCross } from './cross.js';
import { openCheck } from './check.js';
import { coverFirst, makeCoverRow, makeFloorAsk, makeLoadLine } from './realcover.js';
import { runCheck } from '../client/check.js';
import { openMove } from './move.js';
import { installed, again } from '../client/app.js';
import { Move, blank } from '../client/move.js';
import { makeStage, askStill } from './stage.js';

let ctx = null, G = null, bus = null, View = null, Store = null, Flow = null;
let root = null, layerEl = null, pauseHost = null, modalHost = null, toastBox = null;

const S = {
  phase: null, screen: null, el: null, parts: null, sig: {},
  modal: null, pause: null, chance: null, net: 'idle', introDone: false,
  lobbyAt: 0, arAsked: false, arErrors: [], arBusy: false, botSkill: 2,
  end: null, toasts: [], sticky: {}, clock: 0, sup: null, supAt: -9, busyToken: 0, xpShown: -1, dayShown: '', dayAt: 0,
  matchAt: 0, tried: '', aimAsk: null, aimBusy: false, aimOff: false, aimHold: 0, endHold: false,
};
const adPaid = new WeakSet();          // results whose "double the match cash" was already granted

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
  back: 'M20 12H6M12 6l-6 6 6 6', share: 'M12 15V4M8 8l4-4 4 4M6 12v8h12v-8', expand: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5',
};
const icon = (name) => svg('0 0 24 24', 'sc-ic', [['path', { d: ICONS[name] }]]);

// ---------------------------------------------------------------- small helpers
function sfx(id, o) { try { const a = ctx.mods && ctx.mods.Sound; if (a && typeof a.play === 'function') a.play(id, o); } catch (e) { /* sound is optional */ } }
/** An announcer line of the menus' own (SPEC 13.17). */
function voice(line) { try { const a = ctx.mods && ctx.mods.Sound; if (a && typeof a.say === 'function') a.say(line); } catch (e) { /* sound is optional */ } }
function support() {
  if (S.sup && S.clock - S.supAt < 2) return S.sup;
  let s = null;
  try { s = ctx.mods && ctx.mods.Sensors && ctx.mods.Sensors.support(); } catch (e) { s = null; }
  S.sup = s || { secure: false, camera: false, motion: false, gps: false }; S.supAt = S.clock;
  return S.sup;
}
/** On this phone you aim by moving it (its motion sensors can be read here). */
const motionAimHere = () => { const s = support(); return !!(s.secure && s.motion && ((navigator.maxTouchPoints || 0) > 0 || (G.input && G.input.touch))); };
const num = (n) => Math.round(n || 0).toLocaleString('en-US');
const plural = (n, one, many) => n + ' ' + (n === 1 ? one : (many || one + 's'));
const errText = (e, fallback) => (e && typeof e.message === 'string' && e.message ? e.message : fallback);
const cleanCode = (v) => String(v || '').toUpperCase().replace(/[^A-Z]/g, '').slice(0, 4);
const inMatch = (ph) => ph === 'countdown' || ph === 'play';
const hasTeams = (mode) => !!(MODES[mode] && MODES[mode].teams);
// Lives (SPEC 13.2): a choice in Free For All and Team Battle only. const.js decides what a set means (oneLife).
const LIVES = [{ v: 0, label: 'Respawn' }, { v: 1, label: 'One life' }];
const livesMatter = (mode) => mode === 'ffa' || mode === 'team';
const livesWhy = (set) => (oneLife(set) ? 'Tagged out means out for the round. Shots do ' + (RULES.oneLifeDmg === 0.5 ? 'half' : Math.round(RULES.oneLifeDmg * 100) + '%') + ' damage.'
  : 'Tagged players are back after ' + RULES.respawn + ' seconds.');
/** What a mode is about under these settings: a one-life round is won by staying in, not by tags. */
function modeDesc(set) {
  const m = MODES[set.mode] || MODES.ffa;
  return !oneLife(set) ? m.desc : m.teams ? TEAM[1].name + ' against ' + TEAM[2].name + '. Last team standing wins.' : 'Everyone for themselves. Last one standing wins.';
}
const NTH = ['', 'first', 'second', 'third', 'fourth', 'fifth', 'sixth', 'seventh', 'eighth', 'ninth', 'tenth'];
const stillNumbers = () => !!G.test || !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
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
/** Second tap confirms. o: {idle(), armed(), go(), when()} — labels are functions so they can depend on the role;
 *  while when() says no, a tap does nothing at all. */
function twoTap(b, o) {
  let timer = 0;
  const disarm = () => { clearTimeout(timer); timer = 0; b.classList.remove('sc-armed'); setLabel(b, o.idle()); };
  b.addEventListener('click', () => {
    if (o.when && !o.when()) return;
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
/** Once per phone, before the camera is first asked for in the real world (SPEC 13.12): how to play safely and what
 *  the camera and the position are used for. then() runs inside the tap on "Got it", so it may ask for permissions. */
function safetyFirst(then, opener) {
  if (G.cfg.arSafety) { then(); return; }
  openModal('safety', 'Before you play', (body, foot) => {
    add(body, [
      h('ul', { class: 'sc-list' }, SAFETY.map((t) => h('li', { text: t }))),
      h('p', { class: 'sc-note', id: 'scPrivacy', text: PRIVACY }),
    ]);
    const ok = button('Got it', { id: 'btnSafetyOk', cls: 'sc-primary', tail: 'arrow', on: () => { setCfg(G, 'arSafety', true); closeModal(); then(); } });
    ok.setAttribute('data-autofocus', '');
    foot.append(ok);
  }, opener);
}
const room = () => (ctx && ctx.mods && ctx.mods.Room) || null;
/** The notes before the first match in the real world: how to play safely, then the one question about real cover (SPEC, the real room). then() runs inside a tap. */
function readyFirst(then, opener) { safetyFirst(() => coverFirst({ h, button, openModal, closeModal, room: room() }, then, opener), opener); }
/** The floor look's line, the download's line and the one word to a phone that cannot. */
function syncRoom(now) {
  const R = room(); if (!R) return; const fight = G.phase === 'countdown' || G.phase === 'play', ask = R.ask;
  if (!S.rcAsk && (ask || R.load)) { S.rcAsk = makeFloorAsk(h); S.rcLoad = makeLoadLine(h); ctx.dom.toasts.append(S.rcAsk.el, S.rcLoad.el); }
  if (S.rcAsk) { const on = !!ask && G.phase === 'countdown' && !G.paused;      /* in the match it is one of the HUD's lines, the last of them */ S.rcAsk.set(on ? ask.part : null); if (on !== S.rcOn) { S.rcOn = on; ctx.dom.stage.classList.toggle('asking', on); } S.rcLoad.set(R.load && !S.modal && S.screen !== 'lobby' ? R.load : null); }
  if (S.screen === 'lobby' && S.parts && S.parts.floor) { S.parts.floor.set(ask ? ask.part : null); S.parts.load.set(R.load || null); }
  if (now - (S.rcAt || 0) < 0.5 && now >= (S.rcAt || 0)) return; S.rcAt = now;
  if (S.modal && S.modal.cover) S.modal.cover.set();
  if (S.screen === 'lobby' && G.set.world === 'ar') {
    R.learn(true); if (G.pose && G.pose.camera) R.warm();
    if (!isHost() && !S.modal && R.offer() && arChecks().ready) readyFirst(() => {});      // a guest whose camera is on already has nothing left to tap: he is asked here (a host on Start)
  }
  if (fight && G.world === 'ar') { const t = R.cannot(); if (t) toast(t, 'info'); }
}
/** A cover over the menu while a match that was just asked for is starting. Returns the function that takes it away. */
function starting() {
  const veil = h('div', { class: 'sc-veil sc-starting', id: 'scStarting', role: 'status' }, h('p', { class: 'sc-starting-t', text: 'Starting…' }));
  modalHost.append(veil);
  return () => veil.remove();
}
const SAFETY = [
  'Look around first. Clear the floor and keep away from stairs, roads, water and roofs.',
  'Stop walking before you look at the screen.',
  'Mind people who are not playing.',
];
const PRIVACY = 'Your camera picture stays on this phone. It shows the game over your surroundings, tells the game who is in your sights and finds real walls and furniture; it is never sent or saved. '
  + 'With friends, your position, which bots you can see and a few open spots near you go only to the phones in your match, while it runs.';
/** The stage says when a sheet is open (class "sheet"): a sheet can open over a running match (the note before the
 *  camera is first asked for), and the HUD's buttons must not lie on top of it then (hud.css). */
const markSheet = () => { const st = ctx && ctx.dom && ctx.dom.stage; if (st) st.classList.toggle('sheet', !!S.modal); if (bus) bus.emit('sheet', !!S.modal); };
function openModal(name, title, build, opener) {
  closeModal();
  const body = h('div', { class: 'sc-modal-body' }), foot = h('div', { class: 'sc-modal-foot' });
  const x = button('Close', { cls: 'sc-x', icon: 'close', snd: 'ui_back', on: () => closeModal() });
  const box = h('div', { class: 'sc-modal sc-m-' + name, role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'scModalTitle', tabindex: '-1' },
    h('header', { class: 'sc-modal-head' }, h('h2', { id: 'scModalTitle', text: title }), x), body, foot);
  const veil = h('div', { class: 'sc-veil' }, box);
  veil.addEventListener('click', (e) => { if (e.target === veil) { sfx('ui_back'); closeModal(); } });
  const m = { name, veil, box, opener: opener || document.activeElement, onclose: null, sync: null };
  S.modal = m; markSheet();
  build(body, foot, m);
  if (!foot.firstChild) foot.remove();
  modalHost.append(veil);
  try { (box.querySelector('[data-autofocus]') || box).focus({ preventScroll: true }); } catch (e) { /* not focusable */ }
  return m;
}
function closeModal() {
  const m = S.modal; if (!m) return false;
  S.modal = null; markSheet();
  if (m.onclose) m.onclose();
  m.veil.remove();
  if (m.opener && m.opener.isConnected) { try { m.opener.focus({ preventScroll: true }); } catch (e) { /* gone */ } }
  return true;
}
/** Tab stays inside the open sheet, or inside the pause box when that is on top. */
function trapTab(e, box) {
  const a = document.activeElement;
  const list = [...box.querySelectorAll('button, input')].filter((n) => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length && !n.closest('[inert]'));
  if (!list.length) return;
  const first = list[0], last = list[list.length - 1], outside = a === box || !box.contains(a);
  if (e.shiftKey && (a === first || outside)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (a === last || outside)) { e.preventDefault(); first.focus(); }
}

// ---------------------------------------------------------------- home
function buildHome() {
  const invite = hashCode(), no3d = !ctx.R, intro = !S.introDone && !G.test;
  const title = h('h1', { class: 'sc-title' }, h('span', { class: 'sc-title-t', text: 'Prism Tag' }));
  const stage = makeStage({ h, G, vm: () => (ctx.mods && ctx.mods.Viewmodel) || null, line: (id) => 'q-' + bandOf('b:' + id) });
  const head = h('div', { class: 'sc-home-head' },
    h('div', { class: 'sc-kicker' }, h('span', { text: 'Real-world tag shooter' })), title,
    h('p', { class: 'sc-promise', text: 'Your phone is the weapon. The real world is the arena.' }));

  const practice = button('Solo practice', { id: 'btnPractice', cls: 'sc-big', sub: 'Against bots', on: () => openPractice(practice) });
  const host = button('Create game', { id: 'btnHost', cls: 'sc-big' + (invite ? '' : ' sc-primary'), sub: 'Friends join with a code', tail: 'arrow', on: doHost });
  const code = h('input', {
    id: 'joinCode', class: 'sc-in sc-code-in', type: 'text', maxlength: '4', inputmode: 'text', autocomplete: 'off', autocapitalize: 'characters',
    autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', placeholder: 'CODE', 'aria-label': 'Match code, 4 letters',
  });
  const join = button('Join game', { id: 'btnJoin', cls: invite ? 'sc-primary' : '', on: doJoin });
  const err = h('p', { class: 'sc-err', id: 'homeErr', role: 'alert' }), joinRow = h('div', { class: 'sc-join' }, code, join);
  const actions = h('div', { class: 'sc-actions' },
    no3d ? h('div', { class: 'sc-notice', role: 'alert' }, h('b', { text: 'This device cannot draw 3D graphics.' }),
      h('span', { text: 'Prism Tag needs WebGL. Try another browser, or turn on hardware acceleration in your browser settings.' })) : null,
    invite ? h('p', { class: 'sc-invite', text: 'You have an invite. Join match ' + invite + '.' }) : null,
    host, joinRow, practice, err);

  const name = h('input', {
    id: 'nameInput', class: 'sc-in', type: 'text', maxlength: String(NAME_MAX), autocomplete: 'off', autocapitalize: 'words', autocorrect: 'off',
    spellcheck: 'false', enterkeyhint: 'done',
  });
  name.value = G.profile.name || '';
  const xpFill = h('i'), rank = h('b'), lvl = h('span', { class: 'sc-mono' }), xpText = h('span', { class: 'sc-mono' });
  // the wallet sits beside the level; its width is fixed, so nothing moves when the cash changes
  const cash = cashAmount(G.profile.cash || 0, { id: 'walletCash' }), wallet = counter(cash.querySelector('.sh-cash-n'), G.profile.cash || 0);
  const daily = h('button', { type: 'button', id: 'dailyClaim', class: 'sc-daily', 'data-snd': 'off', 'data-k': 'daily' }, h('b'), h('small'), h('span', { class: 'sc-daily-c' }));
  daily.addEventListener('click', () => { if (daily.getAttribute('aria-disabled') !== 'true') claimDailyNow(); });
  const side = h('aside', { class: 'sc-home-side', 'aria-label': 'Your profile' },
    h('label', { class: 'sc-field' }, h('span', { class: 'sc-label', text: 'Call sign' }), name),
    h('div', { class: 'sc-lv' }, h('div', { class: 'sc-rank' }, rank, lvl), h('div', { class: 'sc-xpbar', 'aria-hidden': 'true' }, xpFill), h('div', { class: 'sc-xpline' }, xpText)),
    h('div', { class: 'sc-wallet' }, cash), daily);

  const nav = h('nav', { class: 'sc-home-nav', 'aria-label': 'More' });
  const navBtn = (label, id, open) => { const b = button(label, { id, on: () => open(b) }); return b; };
  const shopDot = h('i', { class: 'sc-dot', hidden: true }, h('span', { class: 'sc-sr', text: ' (daily reward waiting)' }));
  const shop = navBtn('Shop', 'btnShop', (b) => Shop.open(null, b));
  shop.classList.add('sc-nav-shop'); shop.append(shopDot);
  add(nav, [shop, navBtn('Settings', 'btnSettings', openSettings), navBtn('How to play', 'btnHowTo', openHowTo), h('span', { class: 'sc-version sc-mono', text: 'v' + VERSION })]);

  const el = h('section', { class: 'sc-screen sc-home' + (invite ? ' sc-invited' : '') + (intro ? ' sc-intro' : ''), 'aria-label': 'Home' },
    stage.el, head, side, actions, nav);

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

  S.parts = { stage, practice, host, join, code, err, name, xpFill, rank, lvl, xpText, wallet, daily, shopDot };
  paintProfile(); paintWallet(true);
  if (intro) setTimeout(() => { S.introDone = true; el.classList.remove('sc-intro'); }, 700);
  S.introDone = S.introDone || !intro;
  return el;
}
function afterHomeShown() {
  S.parts.stage.paint();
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
/** Home: the cash, the daily reward card and the dot on Shop. The card keeps its place after the claim. */
function paintWallet(instant) {
  const p = S.parts; if (S.screen !== 'home' || !p || !p.wallet) return;
  const d = dailyInfo(), b = p.daily;
  p.wallet.set(G.profile.cash || 0, !!instant);
  b.setAttribute('aria-disabled', d.ready ? 'false' : 'true');
  b.children[0].textContent = d.ready ? 'Daily reward' : 'Reward claimed';
  b.children[1].textContent = d.ready ? 'Day ' + (d.index + 1) + ' of 7' : 'Tomorrow: +' + num(d.next);
  clear(b.children[2]); if (d.ready) b.children[2].append(cashAmount(d.cash, { plus: true }));
  p.shopDot.hidden = !d.ready;
  S.dayShown = new Date().toDateString();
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
  if (saved.lives === 0 || saved.lives === 1) set.lives = saved.lives;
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

// ---------------------------------------------------------------- practice setup
const modeFacts = (m) => (m.coop ? 'Co-op · ' + plural(m.lives || 3, 'life', 'lives') : (m.teams ? 'Teams' : 'Solo') + ' · first to ' + m.limit);

function openPractice(opener) {
  const sup = support(), canAR = !!(sup.secure && sup.camera && sup.motion), saved = Store.get('practice', null) || {};
  const int = (v, a, b, d) => (Number.isInteger(v) && v >= a && v <= b ? v : d);
  // A new player (nothing saved) starts on Last Stand: waves that build up to a boss show the game at its best.
  const st = {
    mode: MODE_IDS.includes(saved.mode) ? saved.mode : 'horde', botCount: int(saved.botCount, 1, 7, 3), botLevel: int(saved.botLevel, 1, 3, 2),
    mins: MINUTES.includes(saved.mins) ? saved.mins : 5, world: 'sim', space: SPACE_IDS.includes(saved.space) ? saved.space : 'room', lives: saved.lives === 1 ? 1 : 0,
  };
  // the real world is the game: it is preselected wherever the phone can run it, until the player picks the range.
  // A new player starts in a room: drones a few steps away fill the picture and nobody has to walk.
  const first = saved.world === 'ar' || saved.world === 'sim' ? saved.world : (typeof Flow.defaultWorld === 'function' ? Flow.defaultWorld() : 'sim');
  if (first === 'ar' && canAR) st.world = 'ar';
  if (canAR && room()) { room().learn(true); if (st.world === 'ar') room().warm(); }                  // what this phone can do is known by the time Start is tapped
  openModal('practice', 'Solo practice', (body, foot) => {
    const summary = h('p', { class: 'sc-summary' }), err = h('p', { class: 'sc-err', role: 'alert' });
    const dronesHint = hintEl(''), worldHint = hintEl(''), hordeNote = h('p', { class: 'sc-note' }), modeLine = h('p', { class: 'sc-hint sc-pr-modeline' });
    const modes = seg({ label: 'Mode', k: 'mode', cls: 'sc-cards', value: st.mode, onpick: (v) => { st.mode = v; sync(); },
      options: MODE_IDS.map((id) => ({ v: id, label: MODES[id].name, tag: modeFacts(MODES[id]), sub: MODES[id].desc })) });
    const drones = seg({ label: 'Bots', k: 'drones', cls: 'sc-digits', id: 'scDrones', value: st.botCount, onpick: (v) => { st.botCount = v; sync(); },
      options: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ v: n, label: String(n) })) });
    const skill = seg({ label: 'Bot skill', k: 'skill', id: 'scSkill', value: st.botLevel, onpick: (v) => { st.botLevel = v; sync(); },
      options: [1, 2, 3].map((n) => ({ v: n, label: BOT_LEVELS[n].name })) });
    const mins = seg({ label: 'Match length', k: 'mins', cls: 'sc-digits', id: 'scMins', value: st.mins, onpick: (v) => { st.mins = v; sync(); },
      options: MINUTES.map((n) => ({ v: n, label: n + ' min' })) });
    // one question, "Where are you?": a real place (the camera is the view; the place sets how close the drones come) or the training range
    const world = canAR ? seg({ label: 'Where are you?', k: 'world', id: 'scWorld', value: st.world === 'ar' ? st.space : 'sim',
      onpick: (v) => { if (v === 'sim') st.world = 'sim'; else { st.world = 'ar'; st.space = v; } sync(); },
      options: SPACE_IDS.map((id) => ({ v: id, label: SPACES[id].name })).concat([{ v: 'sim', label: 'Range' }]) }) : null;
    const lives = seg({ label: 'Lives', k: 'lives', id: 'scLives', value: st.lives, onpick: (v) => { st.lives = v; sync(); }, options: LIVES });
    const livesHint = hintEl(''), livesF = field('Lives', lives.el, livesHint);
    const dronesF = field('Bots', drones.el, dronesHint), skillF = field('Bot skill', skill.el, hintEl('Where they start. Alone, they get harder or easier as you play.'));
    const start = button('Start practice', { id: 'btnPracticeStart', cls: 'sc-primary', tail: 'arrow', on: go });
    start.setAttribute('data-autofocus', '');

    const top = Math.floor(+(G.profile.stats || {}).bestWave) || 0;
    function sync() {
      const m = MODES[st.mode], horde = st.mode === 'horde';
      dronesF.hidden = horde; skillF.hidden = horde; hordeNote.hidden = !horde; modeLine.textContent = modeDesc(st);
      livesF.hidden = !livesMatter(st.mode); livesHint.textContent = livesWhy(st);
      hordeNote.textContent = 'The waves get harder. Every ' + (NTH[BOSS_EVERY] || BOSS_EVERY + 'th') + ' one brings a boss: beat it, then tag an upgrade to take it.' + (top > 0 ? ' Your best: wave ' + top + '.' : '');
      dronesHint.textContent = m.teams ? 'You play for Ember. Bots fill both teams.' : '';
      const sp = SPACES[st.space];
      worldHint.textContent = st.world === 'ar' ? sp.hint + '. Bots come as close as ' + sp.near + (room() && room().about().on ? ' m, closer in a small room.' : ' m.')      // real walls leave them no more than there is
        : motionAimHere() ? 'A 3D range. Move your phone to aim, step on the spot to walk.' : 'A 3D range you move through with the keys.';
      const who = horde ? 'Waves of bots' : plural(st.botCount, BOT_LEVELS[st.botLevel].name + ' bot');
      summary.textContent = [m.name, oneLife(st) ? 'One life' : null, who, st.mins + ' min', st.world === 'ar' ? 'Real world, ' + sp.name.toLowerCase() : 'Training range'].filter(Boolean).join(' · ');
    }
    async function go() {
      const opts = { mode: st.mode, world: st.world, botCount: st.botCount, botLevel: st.botLevel, mins: st.mins, space: st.space, lives: st.lives };
      Store.set('practice', opts);
      if (opts.world === 'ar' && (!G.cfg.arSafety || (room() && room().offer()))) {              // the first real-world match on this phone: the notes first, then straight in
        // After the last note the sheet is gone and the phone may take seconds over the camera: a cover says the match is
        // on its way and keeps the home screen under it from being tapped meanwhile.
        readyFirst(() => {
          goFull();
          const done = starting();
          Promise.resolve().then(() => Flow.practice(opts)).catch((e) => toast(errText(e, 'Could not start the match. Try again.'), 'warn')).then(done);
        });
        return;
      }
      goFull();
      err.textContent = ''; start.disabled = true; setBusy(start, 'Starting…');
      try { await Flow.practice(opts); } catch (e) { err.textContent = errText(e, 'Could not start the match. Try again.'); }
      start.disabled = false; setBusy(start, null);
    }
    add(body, [
      h('div', { class: 'sc-pr-modes' }, field('Mode', modes.el, modeLine), hordeNote, dronesF),
      h('div', { class: 'sc-pr-opts' }, world ? field('Where are you?', world.el, worldHint) : null, field('Match length', mins.el), skillF, livesF),
    ]);
    add(foot, [h('div', { class: 'sc-foot-text' }, summary, err), start]);
    sync();
  }, opener);
}

// ---------------------------------------------------------------- settings
const pct = (v) => Math.round(v * 100) + '%', mult = (v) => v.toFixed(2) + '×';
const CFG_GROUPS = [
  { title: 'Aiming', items: [
    { k: 'cross', type: 'cross', label: 'Crosshair', hint: 'Style, colour and size. Swap codes with friends.' },
    { k: 'scopeTap', type: 'toggle', label: 'Tap to scope', hint: 'Off: scoped for as long as you hold. On: tap to scope in, tap again to step on or lower it.' },
    { k: 'flick', type: 'toggle', label: 'Flick to reload', hint: 'Snap the phone down to reload.' },
    { k: 'aimAssist', type: 'toggle', label: 'Aim assist', hint: 'Touch only. Never used on real people.' },
  ] },
  { title: 'Controls', note: 'Switch: tap a weapon icon under the ammo count. Inspect: hold the one in your hand.', items: [
    { k: 'controls', type: 'seg', label: 'Controls', options: [{ v: 'simple', label: 'Simple' }, { v: 'pro', label: 'Pro' }], hint: 'Simple: Scope, Fire, Reload and a grenade. Pro adds all the gear buttons.' },
    { k: 'nade', type: 'toggle', label: 'Grenade button', hint: 'Simple controls: a grenade ring above Scope, with how many are ready.' },
    { k: 'radar', type: 'toggle', label: 'Radar', hint: 'A small map of the players around you.' },
    { k: 'lefty', type: 'toggle', label: 'Left-handed layout', hint: 'Mirrors the play screen: Fire under the left thumb, Scope under the right.' },
    { k: 'haptics', type: 'toggle', label: 'Vibration' },
  ] },
  { title: 'Mouse and gamepad', items: [
    { k: 'sens', type: 'range', label: 'Look sensitivity', min: 0.3, max: 2.5, step: 0.05, fmt: mult, hint: 'On a phone you aim by moving the phone itself.' },
    { k: 'adsSens', type: 'range', label: 'Scope sensitivity', min: 0.2, max: 1.2, step: 0.05, fmt: mult, hint: 'While you scope, on top of slowing down with the zoom.' },
    { k: 'invertY', type: 'toggle', label: 'Invert vertical look' },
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
    { k: 'arSpace', type: 'seg', label: 'Play space', options: SPACE_IDS.map((id) => ({ v: id, label: SPACES[id].name })), hint: 'How far away bots and zones appear. Room is a few steps, Field is a park.' },
    { k: 'cover', type: 'cover', label: 'Real cover' },
    { k: 'arFov', type: 'range', label: 'Camera field of view', min: 45, max: 90, step: 1, fmt: (v) => Math.round(v) + '°', hint: 'If markers slide off real players as you turn, change this to match your phone camera.' },
  ] },
];
const CFG_HIDDEN = new Set(['arSafety']);             // notes the game keeps for itself, not choices
/** Any number or switch added to DEFAULT_CFG later still gets a control. */
function cfgGroups() {
  const known = new Set(CFG_HIDDEN), groups = CFG_GROUPS.map((g) => ({ title: g.title, note: g.note, items: g.items.filter((it) => it.k in DEFAULT_CFG) }));
  for (const g of groups) for (const it of g.items) known.add(it.k);
  const extra = Object.keys(DEFAULT_CFG).filter((k) => !known.has(k) && /^(boolean|number)$/.test(typeof DEFAULT_CFG[k])).map((k) => (typeof DEFAULT_CFG[k] === 'boolean'
    ? { k, type: 'toggle', label: k } : { k, type: 'range', label: k, min: 0, max: Math.max(1, DEFAULT_CFG[k] * 2), step: 0.05, fmt: (v) => String(Math.round(v * 100) / 100) }));
  if (extra.length) groups.push({ title: 'More', items: extra });
  return groups;
}
function cfgControl(it) {
  const apply = (v) => setCfg(G, it.k, v), v = G.cfg[it.k];
  if (it.type === 'cross') {
    const pic = h('canvas', { class: 'cr-mini', 'aria-hidden': 'true' }), d = Math.min(2, window.devicePixelRatio || 1); pic.width = 72 * d; pic.height = 44 * d;
    const el = h('button', { type: 'button', class: 'sc-toggle cr-open', id: 'btnCross' }, h('span', { class: 'sc-toggle-t' }, h('b', { text: it.label }), h('small', { text: it.hint })), pic, icon('arrow'));
    const set = (c) => { const g = pic.getContext('2d'); g.clearRect(0, 0, pic.width, pic.height); putCross(g, c, pic.width / 2, pic.height / 2, d, 0); };
    el.addEventListener('click', () => crossPage(true)); set(v);
    return { k: it.k, el, set };
  }
  if (it.type === 'cover') return makeCoverRow({ toggle, room: room(), label: it.label });
  if (it.type === 'toggle') { const c = toggle({ label: it.label, hint: it.hint, value: v, id: 'cfg-' + it.k, onchange: apply }); return { k: it.k, el: c.el, set: c.set }; }
  if (it.type === 'seg') {
    const c = seg({ label: it.label, k: 'cfg-' + it.k, id: 'cfg-' + it.k, options: it.options, value: v, onpick: apply });
    return { k: it.k, el: field(it.label, c.el, it.hint ? hintEl(it.hint) : null), set: c.set };
  }
  const c = slider({ ...it, id: 'cfg-' + it.k, value: typeof v === 'number' ? v : DEFAULT_CFG[it.k], oninput: apply, onchange: /^(vol|sfx)$/.test(it.k) ? () => sfx('ui_tap') : null });
  return { k: it.k, el: c.el, set: c.set };
}
const copyOf = (v) => (v && typeof v === 'object' ? { ...v } : v);
/** The crosshair page (cross.js). It lies in place of Settings; Back opens Settings again. */
function crossPage(fromSettings) {
  const opener = S.modal && S.modal.opener;
  openCross({ h, button, seg, slider, toggle, openModal, sfx }, { get: () => G.cfg.cross, set: (c) => setCfg(G, 'cross', c), scale: () => Math.max(0.6, View.h / 390), still: stillNumbers(),
    back: fromSettings ? () => { openSettings(opener); const b = document.getElementById('btnCross'); if (b) b.focus({ preventScroll: true }); } : null, opener });
}
/** The phone check (check.js), in place of Settings like the crosshair page; only from the home screen, where nothing else uses the camera. */
function checkPage(opener) {
  const mods = ctx.mods || {};
  const run = (say, stop) => (mods.Check || runCheck)({ mods, video: ctx.dom && ctx.dom.cam, win: window, nav: navigator, now: () => performance.now() / 1000, last: G.profile.last, RTC: window.RTCPeerConnection, on: !!(G.pose && G.pose.camera), show: (on) => document.body.classList.toggle('ck-on', on), stop }, say);
  openCheck({ h, button, openModal }, { run, opener, back: () => { openSettings(opener); const b = document.getElementById('btnCheck'); if (b) b.focus({ preventScroll: true }); } });
}
function checkRow() {
  const el = h('button', { type: 'button', class: 'sc-toggle cr-open', id: 'btnCheck' }, h('span', { class: 'sc-toggle-t' }, h('b', { text: 'Phone check' }), h('small', { text: 'Uses the camera for 20 seconds. Loads about 9 MB the first time. Nothing is sent.' })), icon('arrow'));
  el.addEventListener('click', () => { sfx('ui_tap'); const opener = S.modal && S.modal.opener; safetyFirst(() => checkPage(opener), opener); }); return el;
}
/** "Move my progress" (move.js), in place of Settings, on an iPhone or iPad: only there the Home Screen starts from nothing. */
function movePage(opener, fromSettings) {
  openMove({ h, button, openModal }, { installed: installed(), blank: blank(G.profile), stale: Move.stale(), again, opener, back: fromSettings ? () => { openSettings(opener); const b = document.getElementById('btnMove'); if (b) b.focus({ preventScroll: true }); } : null,
    done: () => window.location.reload() });          // everything holds on to the old settings
}
function moveRow() {
  const el = h('button', { type: 'button', class: 'sc-toggle cr-open', id: 'btnMove' }, h('span', { class: 'sc-toggle-t' }, h('b', { text: 'Move my progress' }), h('small', { text: 'To the Home Screen, for full screen, or to a new phone.' })), icon('arrow'));
  el.addEventListener('click', () => { sfx('ui_tap'); movePage(S.modal && S.modal.opener, true); }); return el;
}
function openSettings(opener) {
  openModal('settings', 'Settings', (body, foot, m) => {
    const controls = [];
    for (const g of cfgGroups()) {
      const box = h('section', { class: 'sc-group' }, h('h3', { class: 'sc-h', text: g.title }), g.note ? hintEl(g.note) : null);
      for (const it of g.items) { const c = cfgControl(it); controls.push(c); box.append(c.el); if (it.k === 'cover') m.cover = c; }
      if (g.title === 'Real world' && G.phase === 'home') box.append(checkRow());
      body.append(box);
    }
    if (G.phase === 'home' && Move.apple()) body.append(h('section', { class: 'sc-group' }, h('h3', { class: 'sc-h', text: 'Your progress' }), moveRow()));
    m.sync = () => { for (const c of controls) c.set(G.cfg[c.k]); };
    add(foot, [
      h('p', { class: 'sc-foot-text sc-hint', text: 'Changes apply straight away and are saved on this device.' }),
      button('Reset to defaults', { id: 'btnCfgReset', on: () => { for (const k in DEFAULT_CFG) if (JSON.stringify(G.cfg[k]) !== JSON.stringify(DEFAULT_CFG[k])) setCfg(G, k, copyOf(DEFAULT_CFG[k])); m.sync(); } }),
    ]);
  }, opener);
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
  const nade = G.cfg.nade !== false;
  return h('div', { class: 'sc-diagram' + (G.cfg.lefty ? ' sc-lefty' : ''), role: 'img', 'aria-label': 'Phone held sideways. Move the phone to aim. Scope under the left thumb, Fire under the right thumb, Reload beside Fire' + (nade ? ', the grenade above Scope.' : '.') },
    z('sc-dz-move', 'Scope'), z('sc-dz-look', 'Move to aim'), z('sc-dz-fire', 'Fire'), z('sc-dz-reload', 'Reload'), nade ? z('sc-dz-nade', 'Grenade') : null);
}
function openHowTo(opener) {
  openModal('howto', 'How to play', (body) => {
    const rows = (list) => h('dl', { class: 'sc-keys' }, list.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]));
    const bullets = (list) => h('ul', { class: 'sc-list' }, list.map((t) => h('li', { text: t })));
    const sec = (title, ...kids) => h('section', { class: 'sc-group' }, h('h3', { class: 'sc-h', text: title }), kids);
    // the sections stand in pairs, the first match first: what a phone needs is on the first screen, keys come last
    add(body, [
      sec('The idea', h('p', { class: 'sc-p', text: 'Your phone is the weapon. Turn it until the dot is on someone and fire. A player who runs out of health is down for ' + RULES.respawn + ' seconds.' }), controlsDiagram()),
      sec('Touch controls', bullets([
        'Hold the phone sideways and move it to aim. Your shot goes where the dot is.',
        'Left thumb scopes in for as long as you hold it. Right thumb fires: hold it to keep firing.',
        'Snap the phone down to reload, or tap Reload beside Fire.',
        'Tap a weapon icon under the ammo count to switch. Hold the one in your hand to look it over.',
        'The grenade above Scope lands where you aim. Its number is how many you have ready.',
        'Turn your whole body to look behind you. Arrows at the edges point to bots you cannot see.',
        'On the training range, step on the spot to walk the way you look. There is no joystick.',
        'Want more buttons? Settings, Controls, Pro adds five more gadgets, paid for with energy.',
      ])),
      sec('Playing in the real world', bullets([
        'Pick an open space such as a park or a field, well away from roads.',
        'Watch for traffic, bikes and people who are not playing. Stop walking before you look at the screen.',
        'Daylight and open sky are best for the camera and GPS. At night, play near a lamp.',
        'GPS is only good to a few metres. Spread out, and tags get more reliable.',
      ])),
      sec('Real cover', bullets([
        'Real walls, sofas and trees are your cover. With Real cover switched on in Settings, bots hide behind them too.',
        'At the start, point the phone at the floor and turn slowly. That is how it learns your room.',
        'When it is too dark for the camera to be sure, real things hide nobody.',
        'Out of fire for ' + RULES.regenDelay + ' seconds, your health grows back. Step behind a real wall and you are back in the fight.',
        'In the final minute nobody heals. Last Stand is the exception.',
        'A tag on a person counts when your camera sees them in your sights.',
      ]), room() && room().notice ? h('p', { class: 'sc-hint' }, h('a', { id: 'lnkNotice', href: room().notice, target: '_blank', rel: 'noopener noreferrer', text: 'Open-source licences' })) : null),
      sec('Modes', h('div', { class: 'sc-modes' }, MODE_IDS.map((id) => h('div', { class: 'sc-mode' }, h('b', { text: MODES[id].name }), h('em', { class: 'sc-mono', text: modeFacts(MODES[id]) }), h('span', { text: MODES[id].desc }))))),
      sec('One-life rounds', bullets([
        'The host can give everyone one life. Tagged out means out until the round ends.',
        'Shots do half damage, so cover and patience win.',
        'The last one standing wins. In Team Battle, the last team.',
      ])),
      sec('Bosses and upgrades', bullets([
        'In Last Stand every ' + (NTH[BOSS_EVERY] || BOSS_EVERY + 'th') + ' wave brings a boss. Aim for the head.',
        'Beat it and three upgrades appear. Tag one to take it for the whole squad.',
        'Playing alone and out of lives? Once a run you can carry on for ' + num(CHANCE_COST) + ' cash.',
      ]), rows(PERK_IDS.map((id) => [PERKS[id].name, PERKS[id].text]))),
      sec('Weapons, cash and the shop', bullets([
        'Every match pays cash. Wins, tags and playing with friends pay more.',
        'Spend it in the Shop on weapons, upgrades, finishes, tracers and boosts. Try any weapon on the range before you buy it.',
        'Sniper scopes have two steps: slide your thumb up on Scope for the second one.',
        'Your blade is always in the third place. Fire swings fast, Scope swings hard. In the real world it only hits bots.',
        'Come back every day for a free reward and three tasks.',
      ])),
      sec('Gadgets', h('p', { class: 'sc-hint', text: 'Simple controls carry the grenade; Pro controls carry all six (Settings, Controls). Gadgets cost energy: you start with ' + RULES.energyStart + ' and hold up to ' + RULES.energyMax + '. You gain 1 every ' + RULES.energyEvery + ' seconds alive, ' + RULES.energyPerTag + ' for a tag and ' + RULES.energyPerAssist + ' for an assist.' }),
        h('div', { class: 'sc-gadgets' }, GADGET_IDS.map((id) => h('div', { class: 'sc-gadget' }, h('em', { class: 'sc-cost sc-mono', 'aria-label': GADGETS[id].cost + ' energy', text: String(GADGETS[id].cost) }), h('b', { text: GADGETS[id].name }), h('span', { text: gadgetLine(GADGETS[id]) }))))),
      sec('Keyboard and mouse', rows([
        ['Move', 'W A S D or the arrow keys'], ['Look', 'Mouse. Click the view to capture it.'], ['Fire', 'Left mouse button'], ['Aim', 'Hold the right mouse button'],
        ['Scope steps', 'Mouse wheel while you aim'], ['Reload', 'R'], ['Weapon 1, 2, blade', '1, 2, 3'], ['Last one used', 'Q'], ['Next one', 'Mouse wheel'], ['Inspect', 'F'], ['Grenade', 'G'], ['Gadgets (Pro controls)', '4 to 9'], ['Scoreboard', 'Hold Tab'], ['Pause', 'Esc or P'],
      ]), h('p', { class: 'sc-hint', text: 'A gamepad works too: sticks to move and look, right trigger to fire, left trigger to aim, Y to switch.' })),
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
  sim: 'Everyone moves through the open 3D range: step on the spot to walk, or use the keys on a computer. Play from anywhere.',
  ar: 'Your phone camera is the view and you move on foot. Everyone needs to be in the same place, outdoors.',
};
const FAIR_WHY = ['Upgrades and boosts count.', 'Stock weapons, no boosts.'];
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
  askStill();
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
  P.arBtn = button('Enable camera and location', { id: 'btnPrepAR', k: 'prep', on: () => (G.set.world === 'ar' ? readyFirst(prepAR) : prepAR()) });
  P.arErr = h('div', { class: 'sc-ar-errs', role: 'alert' }); P.floor = makeFloorAsk(h);
  P.ar = h('section', { class: 'sc-plate sc-lb-ar', 'aria-label': 'Real world checks', hidden: true },
    h('div', { class: 'sc-lb-head' }, h('h2', { class: 'sc-h', text: 'Your phone' })), P.arList, P.arBtn, P.floor.el, P.arErr,
    h('div', { class: 'sc-safety' }, h('div', { class: 'sc-hazard', 'aria-hidden': 'true' }), h('b', { text: 'Stay safe out there' }),
      h('p', { text: 'Play in an open space with enough light to see where you walk. Watch for traffic and for people who are not playing. Stop walking before you look at the screen.' })));

  P.leave = button('Leave', { id: 'btnLeave', cls: 'sc-danger', k: 'leave', snd: 'ui_back' });
  twoTap(P.leave, { idle: () => 'Leave', armed: () => (isHost() ? 'Tap again to close the lobby' : 'Tap again to leave'), go: () => Flow.leave() });
  P.why = h('p', { class: 'sc-why', id: 'startWhy', role: 'status' }); P.load = makeLoadLine(h);
  P.start = host ? button('Start match', { id: 'btnStart', cls: 'sc-primary', k: 'start', tail: 'arrow', on: () => { const go = () => { goFull(); Flow.start(); }; if (G.set.world === 'ar') readyFirst(go, P.start); else go(); } }) : null;
  P.full = !host && fullscreenCan() ? button('Full screen', { id: 'btnFull', k: 'full', icon: 'expand', on: goFull }) : null;
  const foot = h('footer', { class: 'sc-lb-foot' }, P.leave, P.load.el, P.why, P.full, P.start);

  S.parts = P; S.sig = {}; S.arErrors = []; S.arAsked = false; S.arBusy = false;
  return h('section', { class: 'sc-screen sc-lobby' + (host ? ' sc-as-host' : ' sc-as-guest'), 'aria-label': 'Lobby' },
    h('div', { class: 'sc-lb-body' },
      h('div', { class: 'sc-lb-col sc-lb-a' }, codeBox, host ? null : P.ar),      // a guest's own phone checks come first
      h('div', { class: 'sc-lb-col sc-lb-b' }, playersBox),
      h('div', { class: 'sc-lb-col sc-lb-c' }, host ? P.ar : null, setupBox)), foot);      // what this phone still needs comes before the rules; once it is ready it steps back (.is-done)
}
/** What this host picked is the start of their next lobby; what they never touched keeps Flow's start values. */
function rememberHostSet(key) { Store.set('hostSet', { ...(Store.get('hostSet', null) || {}), [key]: G.set[key] }); }
function buildHostSetup(P) {
  // The host's answer comes back through G.set; repaint from it shortly after in case a change was refused.
  const set = (key) => (v) => { Flow.setOption(key, v); setTimeout(() => { if (key === 'mode' || key === 'mins' || key === 'lives') rememberHostSet(key); S.sig.setup = null; }, 700); };
  P.mode = seg({ label: 'Mode', k: 'lmode', id: 'lbMode', cls: 'sc-grid2', value: G.set.mode, onpick: set('mode'), options: MODE_IDS.map((id) => ({ v: id, label: MODES[id].name })) });
  P.modeHint = hintEl('');
  P.lives = seg({ label: 'Lives', k: 'llives', id: 'lbLives', value: G.set.lives === 1 ? 1 : 0, onpick: set('lives'), options: LIVES });
  P.livesHint = hintEl('');
  P.livesF = field('Lives', P.lives.el, P.livesHint);
  P.mins = seg({ label: 'Match length', k: 'lmins', id: 'lbMins', cls: 'sc-digits', value: G.set.mins, onpick: set('mins'), options: MINUTES.map((n) => ({ v: n, label: n + ' min' })) });
  P.world = seg({ label: 'World', k: 'lworld', id: 'lbWorld', value: G.set.world, onpick: set('world'), options: [{ v: 'ar', label: 'Real world' }, { v: 'sim', label: 'Training range' }] });
  P.worldHint = hintEl('');
  P.hit = seg({ label: 'How a tag is confirmed', k: 'lhit', id: 'lbHit', cls: 'sc-rows', value: G.set.hit, onpick: set('hit'), options: HITS.map((x) => ({ v: x.v, label: x.label, sub: x.why })) });
  P.hitF = field('Tag check', P.hit.el);
  P.skill = seg({ label: 'Bot skill', k: 'lskill', id: 'lbSkill', value: S.botSkill, onpick: (v) => { S.botSkill = v; Flow.setOption('botLevel', v); }, options: [1, 2, 3].map((n) => ({ v: n, label: BOT_LEVELS[n].name })) });
  P.addBot = button('Add bot', { id: 'btnAddBot', k: 'addbot', icon: 'plus', on: () => Flow.addBot(S.botSkill) });
  P.botHint = hintEl('');
  P.bots = h('div', { class: 'sc-lb-bots' }, h('div', { class: 'sc-botrow' }, P.skill.el, P.addBot), P.botHint);
  P.fair = toggle({ id: 'lbFair', label: 'Fair play', hint: FAIR_WHY[1], value: !!G.set.fair, onchange: set('fair') });
  P.fair.el.setAttribute('data-k', 'fair');
  P.space = seg({ label: 'Play space', k: 'lspace', id: 'lbSpace', value: G.set.space, onpick: set('space'), options: SPACE_IDS.map((id) => ({ v: id, label: SPACES[id].name })) });
  P.spaceHint = hintEl('');
  P.spaceF = field('Play space', P.space.el, P.spaceHint);
  add(P.setup, [field('Mode', P.mode.el, P.modeHint), P.livesF, field('Match length', P.mins.el), field('World', P.world.el, P.worldHint), P.spaceF, P.hitF, P.fair.el]);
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
  if (p.bot) bits.push(typeof p.bot === 'number' && BOT_LEVELS[p.bot] ? 'Bot · ' + BOT_LEVELS[p.bot].name : 'Bot');
  else if (p.level && !(mine && (p.host || o.ar))) bits.push('Level ' + p.level);
  // real world: "Ready" needs the location, and not a camera this phone has told the host is off (p.cam false; null = not said)
  const noCam = o.ar && !p.bot && p.cam === false;
  if (o.ar && !p.bot) bits.push(!p.fix ? 'No location yet' : noCam ? 'No camera' : 'Ready');
  const canSwitch = mine && o.teams, team = p.team === 1 || p.team === 2 ? p.team : 0;
  const row = h(canSwitch ? 'button' : 'div', { class: 'sc-prow' + (mine ? ' sc-me' : '') + (p.bot ? ' sc-drone' : '') + (o.ar && !p.bot && (!p.fix || noCam) ? ' sc-nofix' : ''), 'data-k': 'p:' + p.id, 'data-pid': p.id, type: canSwitch ? 'button' : null },
    h('span', { class: 'sc-prow-t' }, h('b', { text: p.name || 'Player' }), h('small', { text: bits.join(' · ') })));
  row.style.setProperty('--tc', o.teams && team ? TEAM[team].hex : 'var(--dim)');
  if (canSwitch) {
    const to = team === 1 ? 2 : 1;
    row.setAttribute('aria-label', (p.name || 'You') + '. Switch to ' + TEAM[to].name);
    row.append(h('span', { class: 'sc-prow-act' }, icon('swap'), h('span', { text: TEAM[to].name })));
    row.addEventListener('click', () => Flow.setTeam(to));
  } else if (p.bot && o.host) {
    const x = h('button', { type: 'button', class: 'sc-prow-x', 'data-k': 'rm:' + p.id, 'data-snd': 'ui_back', 'aria-label': 'Remove ' + (p.name || 'bot') }, icon('close'));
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
/** The play space only matters where the game places things itself: drones, zones and waves in the real world. */
function spaceMatters() {
  const set = G.set;
  return set.world === 'ar' && (set.mode === 'zone' || set.mode === 'horde' || ((G.lobby && G.lobby.players) || []).some((p) => p.bot));
}
function setupSummary() {
  const set = G.set, m = MODES[set.mode] || MODES.ffa, ar = set.world === 'ar', hit = HITS.find((x) => x.v === set.hit) || HITS[0], sp = SPACES[set.space] || SPACES.yard;
  const row = (k, v, why, id) => [h('dt', { text: k }), h('dd', { id }, h('b', { text: v }), why ? h('small', { text: why }) : null)];
  return h('dl', { class: 'sc-facts' }, row('Mode', m.name, modeDesc(set)), livesMatter(set.mode) ? row('Lives', oneLife(set) ? 'One life' : 'Respawn', livesWhy(set), 'lbLivesNote') : null,
    row('Match length', set.mins + ' minutes'),
    row('World', ar ? 'Real world' : 'Training range', WORLD_WHY[ar ? 'ar' : 'sim']), spaceMatters() ? row('Play space', sp.name, sp.hint, 'lbSpaceNote') : null,
    ar ? row('Tags confirmed by', hit.label, hit.why) : null,
    row('Fair play', set.fair ? 'On' : 'Off', FAIR_WHY[set.fair ? 1 : 0], 'lbFairNote'));
}
function paintSetup() {
  const P = S.parts, set = G.set, m = MODES[set.mode] || MODES.ffa, ar = set.world === 'ar';
  if (!isHost()) { swapKids(P.setup, [setupSummary()]); return; }
  const sup = support(), canAR = !!(sup.secure && sup.camera && sup.motion && sup.gps), n = ((G.lobby && G.lobby.players) || []).length;
  P.mode.set(set.mode); P.mins.set(set.mins); P.world.set(set.world); P.hit.set(set.hit); P.skill.set(S.botSkill); P.fair.set(!!set.fair);
  P.modeHint.textContent = modeDesc(set);
  P.lives.set(set.lives === 1 ? 1 : 0); P.livesF.hidden = !livesMatter(set.mode); P.livesHint.textContent = livesWhy(set);
  P.world.off('ar', !canAR && !ar);
  P.worldHint.textContent = !canAR && !ar ? 'Real world needs a phone with a camera, motion sensors and GPS, opened over https.' : WORLD_WHY[ar ? 'ar' : 'sim'];
  P.hitF.hidden = !ar;
  const sp = SPACES[set.space] || SPACES.yard;
  P.space.set(sp.id); P.spaceF.hidden = !spaceMatters(); P.spaceHint.textContent = sp.hint + '. Bots come as close as ' + sp.near + (room() && room().about().on ? ' m, closer in a small room.' : ' m.');
  const horde = set.mode === 'horde', full = n >= RULES.maxPlayers;
  P.skill.el.hidden = horde; P.addBot.hidden = horde; P.addBot.disabled = full;
  const skill = ((G.lobby && G.lobby.players) || []).filter((p) => !p.bot).length < 2 ? ' Alone, they get harder or easier as you play.' : ' With friends, they keep the skill you pick.';
  P.botHint.textContent = horde ? 'Bots come in waves in this mode.' : (full ? 'The lobby is full.' : m.teams ? 'A new bot joins the smaller team.' : 'Bots play against everyone.') + skill;
}
function arChecks() {
  const p = G.pose || {}, sup = support();
  const none = ['bad', 'Not available on this device'];
  const cam = !sup.camera ? none : p.camera ? ['ok', 'On'] : ['wait', 'Off'];
  const mot = !sup.motion ? none : p.ok ? ['ok', 'On'] : ['wait', 'Off'];
  let loc = none;
  if (sup.gps) {
    const a = p.fix ? Math.round(p.fix.acc != null ? p.fix.acc : p.acc) : null;
    const refused = [p.err].concat(S.arErrors).some((t) => /location access was refused/i.test(t || ''));        // waiting will not help: say so
    loc = a == null ? (refused ? ['bad', 'Refused'] : ['wait', S.arAsked ? 'Looking for satellites…' : 'Off']) : a <= 20 ? ['ok', 'Good to ' + a + ' m'] : ['warn', 'Only good to ' + a + ' m. Move into the open.'];
  }
  return { rows: [['Camera', cam], ['Motion sensors', mot], ['Location', loc]], ready: cam[0] === 'ok' && mot[0] === 'ok' && (loc[0] === 'ok' || loc[0] === 'warn'), rough: loc[0] === 'warn', secure: !!sup.secure };
}
function paintAR() {
  const P = S.parts, ar = G.set.world === 'ar', aim = !ar && motionAimHere();
  P.ar.hidden = !(ar || aim); if (P.ar.hidden) return;
  const safety = P.ar.querySelector('.sc-safety'); if (safety) safety.hidden = aim;
  setLabel(P.arBtn, aim ? 'Switch on motion aim' : 'Enable camera and location');
  P.arBtn.classList.toggle('sc-primary', ar || !isHost());
  if (aim) {                                                           // the training range on a phone: only the motion sensors
    const on = !!(G.pose && G.pose.ok); P.ar.classList.toggle('is-done', on);
    swapKids(P.arList, [h('li', { class: 'sc-check sc-' + (on ? 'ok' : 'wait') }, h('i', { 'aria-hidden': 'true' }), h('b', { text: 'Motion sensors' }), h('span', { text: on ? 'On' : 'Off' }))]);
    P.arBtn.hidden = on; P.arBtn.disabled = S.arBusy; setBusy(P.arBtn, S.arBusy ? 'Asking your phone…' : null);
    const errs = on ? [] : S.arErrors.slice();
    swapKids(P.arErr, errs.length ? errs.map((t) => h('p', { text: t })) : [h('p', { class: on ? 'sc-ready' : 'sc-hint', text: on ? 'You aim by moving your phone.' : 'You aim by moving your phone. Switch the sensors on before the match starts.' })]);
    return;
  }
  const c = arChecks();
  P.ar.classList.toggle('is-done', c.ready);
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
  try { res = await (G.set.world === 'ar' ? Flow.prepAR() : Flow.prepAR({ motion: true })); } catch (e) { res = { errors: [errText(e, 'The camera and location could not be turned on. Check the permissions for this site and try again.')] }; }
  S.arBusy = false; S.arErrors = Array.isArray(res && res.errors) ? res.errors.map(String) : [];
  if (S.screen === 'lobby') syncLobby();
}
function paintFoot() {
  const P = S.parts, L = G.lobby || {}, n = (L.players || []).length;
  if (P.start) {
    P.start.disabled = !L.canStart;
    const dark = G.set.world === 'ar' && L.canStart ? (L.players || []).filter((p) => !p.bot && p.cam === false) : [];      // would play without a picture
    P.why.textContent = dark.length ? (dark.length === 1 ? (dark[0].id === G.meId ? 'Your camera is off.' : (dark[0].name || 'A player') + ' has no camera on.') : dark.length + ' players have no camera on.') + ' You can still start.'
      : L.canStart ? plural(n, 'player') + ' ready. Start when everyone is in.' : (L.why || 'Waiting for players…');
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
  if (changed('setup', [set, list.length, list.filter((q) => q.bot).length, S.botSkill, support()])) paintSetup();
  if (changed('ar', ar ? [p.camera, p.ok, p.fix ? Math.round(p.fix.acc != null ? p.fix.acc : p.acc) : null, p.err, S.arAsked, S.arBusy, S.arErrors, support()] : [motionAimHere(), p.ok, S.arBusy, S.arErrors])) paintAR();
  if (changed('foot', [L.canStart, L.why, list.length, S.net, fullscreenOn(), ar && list.filter((q) => q.cam === false).map((q) => q.id + q.name)])) paintFoot();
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

/** A tied free for all names who shares the top (winner.ids, SPEC 13.2). True for a player who is not one of them:
 *  for that player it is a loss, not a draw. */
const below = (r, mine) => !(MODES[r.mode] || MODES.ffa).teams && Array.isArray((r.winner || {}).ids) && !r.winner.ids.includes(mine.id);
/** "You and Viper", "Viper, Mako and Onyx": the players who share the top of a tied free for all, or '' when the host named none. */
function tiedNames(r, mine) {
  const ids = (r.winner || {}).ids, board = r.board || [];
  const names = (Array.isArray(ids) ? ids : []).map((id) => board.find((b) => b.id === id)).filter(Boolean).map((b) => (mine && b.id === mine.id ? 'You' : b.name));
  if (names.length < 2) return '';
  names.sort((a, b) => (b === 'You') - (a === 'You'));
  return names.slice(0, -1).join(', ') + ' and ' + names[names.length - 1];
}
/** A one-life round (SPEC 13.2): it ended with one side left, or somebody on its board is out for the round. */
const oneLifeResult = (r) => r.mode !== 'horde' && (r.reason === 'last' || (r.board || []).some((b) => b.out === true));
function outcome(r, mine) {
  const mode = MODES[r.mode] || MODES.ffa, w = r.winner || {}, board = r.board || [];
  if (r.mode === 'horde') return { kind: 'horde', title: r.waves > 0 ? 'Wave ' + r.waves + ' reached' : 'Run over' };      // no wave cleared: no "Wave 0"
  // ended from the menu, the host was lost in the middle of it, or the host's own phone slept until the others were gone
  if (r.reason === 'quit' || r.reason === 'lost' || (r.reason === 'left' && w.draw)) return { kind: 'draw', title: 'Match ended' };
  if (w.draw && mine && below(r, mine)) return { kind: 'lose', title: mine.out ? 'Tagged out' : 'Defeat' };
  if (w.draw) return { kind: 'draw', title: 'Draw' };
  if (!mine) {
    const who = mode.teams ? (TEAM[w.team] && TEAM[w.team].name) : (board.find((b) => b.id === w.id) || {}).name;
    return { kind: 'over', title: who ? who + ' wins' : 'Match over' };
  }
  const won = mode.teams ? w.team === mine.team : w.id === mine.id;
  if (!oneLifeResult(r)) return { kind: won ? 'win' : 'lose', title: won ? 'Victory' : 'Defeat' };
  // The headline says what happened: "last one standing" only when one side is all that is left (a round also ends on
  // time, or when no player who is present is still in), "tagged out" only for someone who was.
  const left = board.filter((b) => !b.out), sides = mode.teams ? new Set(left.map((b) => b.team)).size : left.length;
  const alone = board.some((b) => typeof b.out === 'boolean') ? sides === 1 : r.reason === 'last';
  if (won) return { kind: 'win', title: !alone ? 'Victory' : mode.teams ? 'Last team standing' : 'Last one standing' };
  return { kind: 'lose', title: mine.out ? 'Tagged out' : 'Defeat' };
}
/** How a one-life round ended, in one line. A round also ends when no player who is present is still in. */
function lastLine(r, mine, out) {
  const mode = MODES[r.mode] || MODES.ffa, board = r.board || [], w = r.winner || {}, left = board.filter((b) => !b.out), time = r.reason !== 'last';
  if (mode.teams) {
    const n = (t) => left.filter((b) => b.team === t).length, win = TEAM[w.team], t2 = w.team === 1 ? 2 : 1;
    if (!win) return time ? 'Time is up, and the teams are level.' : 'Nobody is left standing.';
    // "tagged out" only when somebody was: a team whose players all went away (no downs on its side) has left
    if (!time && !n(t2)) return board.some((b) => b.team === t2 && b.d > 0) ? win.name + ' tagged out all of ' + TEAM[t2].name + '.' : TEAM[t2].name + ' left the round, so ' + win.name + ' is the last team in.';
    return (time ? 'Time is up. ' : 'Every player is out. ') + win.name + ' had ' + n(w.team) + ' still in, ' + TEAM[t2].name + ' ' + n(t2) + '.';
  }
  const top = board.find((b) => b.id === w.id), tied = tiedNames(r, mine);
  if (!top) return !time ? 'Nobody is left standing.' : tied ? 'Time is up. ' + tied + ' are level at the top of those still in.' : 'Time is up, and nobody is ahead.';
  const me = !!mine && top.id === mine.id;
  if (!time && left.length === 1 && board.length > 1 && !board.some((b) => b.d > 0)) return me ? 'Everyone else left the round.' : 'Everyone else left the round. ' + top.name + ' is the last one in.';
  if (!time && left.length === 1) return me ? 'Everyone else is out.' : top.name + ' is the last one standing.';
  if (!time) return 'Every player is out. ' + top.name + ' wins with ' + plural(top.k || 0, 'tag') + '.';
  return 'Time is up. ' + (me ? 'You' : top.name) + ' led the ' + left.length + ' still in with ' + plural(top.k || 0, 'tag') + '.';
}
function reasonLine(r, mine, out) {
  const mode = MODES[r.mode] || MODES.ffa, board = r.board || [], ts = r.teamScore || {}, w = r.winner || {};
  if (r.reason === 'left') return w.draw ? 'This phone was away for a while and the other players lost the connection. Nobody wins this one.' : 'The other players left the match.';
  if (r.reason === 'quit' && r.mode !== 'horde') return 'Ended early from the menu. You keep what you earned; nobody gets the win bonus.';
  if (r.reason === 'lost' && r.mode !== 'horde') return 'The host is gone, so the match ended here. You keep what you earned; nobody gets the win bonus.';
  if (r.mode === 'horde') {
    const squad = board.filter((b) => !b.bot), tags = squad.reduce((s, b) => s + (b.k || 0), 0);
    if (r.reason === 'quit') return 'Run ended from the menu. ' + plural(tags, 'bot') + ' tagged, and you keep what you earned.';
    if (r.reason === 'lost') return 'The host is gone, so the run ended here. ' + plural(tags, 'bot') + ' tagged, and you keep what you earned.';
    if (r.reason === 'time' && !(r.waves >= 1)) return 'Time is up, and no wave was cleared. ' + plural(tags, 'bot') + ' tagged.';    // sitting the clock out is no win
    const how = r.reason === 'time' ? 'You held out to the final whistle. ' : squad.length > 1 ? 'The whole squad is down. ' : 'You are out of lives. ';
    return how + plural(tags, 'bot') + ' tagged.';
  }
  if (oneLifeResult(r)) return lastLine(r, mine, out);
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
  const tied = w.draw ? tiedNames(r, mine) : '';
  if (tied) return 'Time is up. ' + tied + ' tied at the top with ' + plural(top.k || 0, 'tag') + '.';
  return w.draw ? 'Time is up, and the top score is tied.' : 'Time is up. ' + who + ' led with ' + plural(top.k || 0, 'tag') + '.';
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
    if (Array.isArray(ul) && ul.length) unlocks = ul.map((u) => (typeof u === 'string' ? u : u && typeof u.name === 'string' ? u.name : '')).filter(Boolean);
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
  if (!unlocks) unlocks = ITEMS.filter((it) => it.lvl > l0 && it.lvl <= l1).map((it) => it.name);
  return { gain, before, after, parts, l0, l1, unlocks: shortUnlocks(unlocks) };
}
/** "Pulse Rifle Mk II", "Scatter Mk II", ... become one line: "Mk II upgrades". At most four lines are shown. */
function shortUnlocks(names) {
  const out = [];
  for (const n of names) {
    const m = / (Mk [IV]+)$/.exec(n), label = m && names.filter((x) => x.endsWith(' ' + m[1])).length > 1 ? m[1] + ' upgrades' : n;
    if (!out.includes(label)) out.push(label);
  }
  return out.slice(0, 4);
}
function xpParts(r, mine, out) {
  // A short round pays part of "played" and "win" (SPEC 13.2). Client rounds the two together, so "win" is what is
  // left of that sum: the lines add up to the gain.
  const short = lengthMul(r, mine), played = Math.round(XP.played * short), did = tally(r, mine);   // did: this row's own waves and bosses (a late joiner)
  const parts = [{ label: 'Match played', xp: played }];
  if (out.kind === 'win' || (out.kind === 'horde' && r.reason === 'time' && r.waves >= 1)) parts.push({ label: out.kind === 'win' ? 'Win' : 'Held to the end', xp: Math.round((XP.played + XP.win) * short) - played });
  if (mine.k) parts.push({ label: plural(mine.k, 'tag'), xp: Math.round(mine.k * XP.tag * worthOf(r)) });
  if (mine.a) parts.push({ label: plural(mine.a, 'assist'), xp: mine.a * XP.assist });
  if (mine.heads) parts.push({ label: plural(mine.heads, 'headshot'), xp: mine.heads * XP.head });
  if (did.waves) parts.push({ label: plural(did.waves, 'wave'), xp: did.waves * XP.wave });
  if (did.bosses) parts.push({ label: plural(did.bosses, 'boss', 'bosses'), xp: did.bosses * XP.boss });
  if (r.mode === 'zone' && mine.team && r.teamScore) parts.push({ label: 'Zone points', xp: (r.teamScore[mine.team] || 0) * XP.zone });
  return parts;
}
/** Free For All with two or more players: places 1 to 3 of the board as blocks, the winner tallest and in the middle. */
function podium(r, mine) {
  const board = r.board || [];
  if (r.mode !== 'ffa' || board.length < 2) return null;
  return h('ol', { id: 'scPodium', class: 'sc-podium', 'aria-label': 'Top ' + Math.min(3, board.length) }, board.slice(0, 3).map((b, i) => {
    const w = typeof b.w === 'string' && Object.prototype.hasOwnProperty.call(WEAPONS, b.w) ? WEAPONS[b.w] : null, me = !!mine && b.id === mine.id;
    return h('li', { class: 'sc-pod' + (me ? ' sc-me' : ''), 'data-place': String(i + 1) },
      h('b', { class: 'sc-pod-n', text: String(i + 1) }), w ? h('span', { class: 'sc-pod-gun' }, gunArt(w.id)) : null,
      h('span', { class: 'sc-pod-who', text: b.name || 'Player' }), w ? h('small', { class: 'sc-pod-w', text: w.name }) : null,
      h('span', { class: 'sc-pod-k sc-mono' }, plural(b.k || 0, 'tag'), me ? h('em', { text: 'You' }) : null));
  }));
}
/** Fits the board to its plate. Column heads: the short ones where the long ones are too wide (fallback fonts are
 *  wider). The podium and the whole board when both fit the screen; where they do not, the podium stands in for the
 *  board's top rows, so nothing is pushed off screen. */
function fitBoard() {
  const E = S.end, plate = E && E.board && E.board.parentNode, body = plate && plate.parentNode;
  if (!body || !plate.isConnected) return;
  plate.classList.remove('sc-pod-swap', 'sc-cols-short');
  const ps = window.getComputedStyle(plate);
  if (E.board.offsetWidth > plate.clientWidth - parseFloat(ps.paddingLeft) - parseFloat(ps.paddingRight) + 0.5) plate.classList.add('sc-cols-short');
  if (!E.pod) return;
  const cs = window.getComputedStyle(body), room = body.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
  plate.classList.toggle('sc-pod-swap', plate.offsetHeight > room + 0.5);
}
function boardTable(r, mine, pod) {
  const mode = MODES[r.mode] || MODES.ffa, board = r.board || [], ts = r.teamScore || {}, one = oneLifeResult(r);
  const th = (long, short, cls) => h('th', { scope: 'col', class: cls || 'sc-n' }, h('span', { class: 'sc-long', text: long }), h('span', { class: 'sc-short', 'aria-hidden': 'true', text: short }));
  const td = (v, cls) => h('td', { class: 'sc-mono ' + (cls || 'sc-n'), text: String(v) });
  const line = (b, i) => {
    const me = !!mine && b.id === mine.id;
    const tr = h('tr', { class: (me ? 'sc-me' : '') + (b.bot ? ' sc-drone' : '') + (one && b.out ? ' sc-out' : ''), 'data-pod': pod && i < 3 },
      h('td', { class: 'sc-mono sc-rk', text: String(i + 1) }),
      h('th', { scope: 'row', class: 'sc-who' }, h('b', { text: b.name || 'Player' }), me ? h('em', { text: 'You' }) : b.bot ? h('em', { text: 'Bot' }) : null, one && b.out ? h('em', { class: 'sc-out-m', text: 'Out' }) : null,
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
  const table = h('table', { class: 'sc-board' + (pod && board.length <= 3 ? ' sc-all-pod' : '') }, h('thead', {}, h('tr', {}, h('th', { class: 'sc-rk' }), h('th', { scope: 'col', class: 'sc-who', text: 'Player' }),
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
/** How a Last Stand run stands against my best one (Client's result.best), or nothing to say. */
function bestLine(r) {
  const b = r.mode === 'horde' && r.best; if (!b || !(b.waves > 0)) return null;
  const text = b.fresh ? 'New personal best, up from wave ' + b.before + '.' : !b.before ? 'That is the mark to beat.' : r.waves === b.waves ? 'Level with your best.' : 'Your best is wave ' + b.waves + '.';
  return h('b', { id: 'endBest', class: b.fresh ? 'sc-best' : null, text: ' ' + text });
}
function buildEnd() {
  const r = G.result || { mode: G.set.mode, reason: 'time', winner: {}, board: [], teamScore: {}, waves: 0 };
  const mine = (r.board || []).find((b) => b.id === G.meId) || null, out = outcome(r, mine), E = { r, out, xp: null, n: 0, t: 0, hold: 0.2, done: false, lvl: 0, tick: 0, still: stillNumbers() };
  const myAwards = mine ? (mine.awards || []).filter((a) => AWARDS[a]) : [];
  const bosses = r.mode === 'horde' && r.bosses > 0 ? h('b', { id: 'endBosses', text: ' ' + plural(Math.round(r.bosses), 'boss', 'bosses') + ' brought down.' }) : null;
  const head = h('div', { class: 'sc-end-head sc-' + out.kind },
    h('span', { class: 'sc-label', text: (MODES[r.mode] || MODES.ffa).name + ' · match over' }),
    E.title = h('h1', { id: 'endTitle', class: 'sc-end-title', text: out.title }),
    h('p', { class: 'sc-end-why' }, reasonLine(r, mine, out), bosses, bestLine(r)));
  // the awards line: under the headline on a tall stage, under the cash on a phone held sideways (CSS order), so the cash shows without scrolling
  const awards = myAwards.length ? h('p', { class: 'sc-end-awards' }, h('span', { text: 'You earned' }), myAwards.map((a) => h('span', { class: 'sc-award', text: AWARDS[a][0] + ' · ' + AWARDS[a][1] }))) : null;

  let xpBox = null;
  if (mine) {
    const x = readXp(r, mine, out);
    E.xp = x; E.lvl = x.l0;
    E.gain = h('b', { class: 'sc-xp-gain', text: '+0' });
    E.fill = h('i'); E.l0 = h('span', { class: 'sc-mono' }); E.l1 = h('span', { class: 'sc-mono' }); E.xpText = h('span', { class: 'sc-mono' });
    E.rank = h('b'); E.up = h('div', { class: 'sc-levelup', role: 'status', hidden: true });
    E.unlocks = h('div', { class: 'sc-unlocks', hidden: true }, x.unlocks.map((name) => h('span', { class: 'sc-unlock' }, h('small', { text: 'New in the shop' }), h('b', { text: name }))));
    xpBox = h('section', { class: 'sc-xp', 'aria-label': 'Experience' },
      h('div', { class: 'sc-xp-top' }, h('span', { class: 'sc-label', text: 'XP earned' }), E.gain),
      h('p', { class: 'sc-xp-parts' }, x.parts.map((p, i) => h('span', { style: '--k:' + i }, p.label + ' ', h('b', { class: 'sc-mono', text: '+' + num(p.xp) })))),
      E.bar = h('div', { class: 'sc-xp-bar' }, E.l0, h('div', { class: 'sc-xpbar' }, E.fill), E.l1),
      h('div', { class: 'sc-xp-line' }, E.rank, E.xpText), E.fresh = h('div', { class: 'sc-xp-new', hidden: true }, E.up, E.unlocks));
  }
  const canAgain = G.role === 'solo' || G.role === 'host';
  E.again = canAgain ? button('Play again', { id: 'btnAgain', cls: 'sc-primary', tail: 'arrow', on: doAgain }) : null;
  const wait = canAgain ? null : h('p', { class: 'sc-why', role: 'status', text: r.reason === 'lost' ? 'The host is gone. Leave to start or join another match.' : 'Waiting for the host to start the next match.' });
  const leave = button(G.role === 'host' ? 'Close the lobby' : 'Leave', { id: 'btnLeave', snd: 'ui_back', on: () => Flow.leave() });
  const shop = button('Shop', { id: 'btnEndShop', on: () => Shop.open(null, shop) });      // what is bought here counts in the rematch
  S.end = E; S.parts = {}; S.sig = {};
  const cashBox = mine ? buildEndCash(E, r) : null;
  E.pod = podium(r, mine);
  const el = h('section', { class: 'sc-screen sc-end' + (E.still ? '' : ' sc-count'), 'aria-label': 'Match results' },
    h('div', { class: 'sc-end-body' }, h('div', { class: 'sc-end-sum' }, head, awards, xpBox, cashBox), h('div', { class: 'sc-plate sc-end-board' }, E.pod, E.board = boardTable(r, mine, !!E.pod))),
    h('footer', { class: 'sc-lb-foot' }, leave, shop, wait, E.again));
  if (E.xp) {
    paintXp(E.xp.before);
    if (E.still) stepEnd(99);
    else {
      if (E.cash && !adPaid.has(E.cash.pay)) E.cash.el.textContent = '+0';
      el.addEventListener('pointerdown', () => { if (S.end === E) skipEnd(); });      // a tap anywhere lands the numbers at once
    }
  }
  return el;
}
/** The count-up is skipped: every number stands at its final value, quietly. */
function skipEnd() {
  const E = S.end; if (!E || !E.xp || E.done) return;
  stepEnd(99);
  const c = E.cash;
  if (c) { if (!c.busy) c.el.textContent = '+' + num(c.gain.value); c.have.set(G.profile.cash || 0, true); }
  walletInView(true);
}
/** The wallet has to be in view while it climbs (SPEC 13.15). On a phone on its side the "You have" row stands high in
 *  its plate, but a reason of three lines or the level stamp can still push it under the action bar: from the first
 *  frame of results that count until the count is over (and when it is skipped) the column then scrolls up by just
 *  what is missing. */
function walletInView(landed) {
  const E = S.end, row = E && E.cash && E.cash.row;
  if (!row || E.still || (E.done && !landed) || !root.classList.contains('sc-squat')) return;
  const body = row.closest('.sc-end-body'); if (!body) return;
  const over = row.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom;      // the action bar begins where the body ends
  if (over > -2) body.scrollTop += Math.ceil(over) + 2;
}
/** The cash the match paid (G.result.pay, from economy.applyMatch): where it came from, and the new balance.
 *  Nothing is shown when there is no pay (a spectator, or a client that sent none). */
function buildEndCash(E, r) {
  const pay = r.pay, c = pay && pay.cash;
  if (!c || typeof c !== 'object') return null;
  const val = (v) => (typeof v === 'number' && isFinite(v) && v > 0 ? Math.round(v) : 0);
  const lines = (Array.isArray(c.parts) ? c.parts : []).filter((p) => p && val(p.cash)).map((p) => ({ label: String(p.label || 'Bonus'), cash: val(p.cash), bonus: !!p.bonus }));
  const match = lines.reduce((s, p) => s + p.cash, 0), extra = [];
  for (const l of Array.isArray(pay.levels) ? pay.levels : []) if (l && val(l.cash)) extra.push({ label: 'Level ' + l.level + ' reward', cash: val(l.cash) });
  for (const t of Array.isArray(pay.tasks) ? pay.tasks : []) if (t && val(t.cash)) extra.push({ label: 'Task done: ' + String(t.text || 'Daily task'), cash: val(t.cash) });
  if (val(pay.bonus)) extra.push({ label: 'All tasks done', cash: val(pay.bonus) });
  const gained = val(c.gained) || match + extra.reduce((s, p) => s + p.cash, 0), paid = adPaid.has(pay);
  const part = (p, cls) => h('span', { class: cls || (p.bonus ? 'sc-cash-bonus' : null) }, p.label + ' ', h('b', { class: 'sc-mono', text: '+' + num(p.cash) }));
  const gain = h('b', { class: 'sc-xp-gain sc-cash-gain' }), have = cashAmount(G.profile.cash || 0, { id: 'endCash' });
  // the gain counts up from zero with the XP (stepEnd); the counter takes over for what an ad adds later
  // ... and the wallet climbs with it, from what was there before this match (at once where numbers stand still)
  const now = G.profile.cash || 0, was = E.still ? now : Math.max(0, now - gained - (paid ? match : 0));
  E.cash = { pay, match, gained, el: gain, gain: counter(gain, gained + (paid ? match : 0), (v) => '+' + num(v)), have: counter(have.querySelector('.sh-cash-n'), was) };
  let k = 0;
  const seq = (node) => { node.style.setProperty('--k', String(k++)); return node; };
  E.cash.parts = h('p', { class: 'sc-xp-parts' }, lines.map((p) => seq(part(p))));
  E.cash.extra = h('p', { class: 'sc-xp-parts sc-cash-extra', hidden: !extra.length }, extra.map((p) => seq(part(p, 'sc-cash-bonus'))));
  E.cash.ad = button('Watch an ad: double the match cash', { id: 'btnAdCash', cls: 'sc-ad', k: 'ad', snd: 'off', on: watchAd });
  E.cash.ad.append(cashAmount(match, { plus: true }));
  E.cash.note = h('p', { class: 'sc-hint sc-cash-note', role: 'status' });
  if (paid) E.cash.parts.append(part({ label: 'Ad bonus', cash: match }, 'sc-cash-bonus'));
  const box = h('section', { class: 'sc-xp sc-cash', 'aria-label': 'Cash' },
    h('div', { class: 'sc-xp-top' }, h('span', { class: 'sc-label', text: 'Cash earned' }), gain), E.cash.parts, E.cash.extra,
    E.cash.row = h('div', { class: 'sc-cash-have' }, h('span', { class: 'sc-label', text: 'You have' }), have), E.cash.ad, E.cash.note);
  paintAd();
  return box;
}
function adReady() { try { const a = ctx.mods && ctx.mods.Ads; return !!(a && typeof a.ready === 'function' && typeof a.rewarded === 'function' && a.ready()); } catch (e) { return false; } }
/** One offer per match: shown while an ad can play, gone once the bonus is paid. */
function paintAd() {
  const c = S.end && S.end.cash; if (!c) return;
  c.ad.hidden = !(c.match > 0 && !adPaid.has(c.pay) && (c.busy || adReady()));
  c.ad.disabled = !!c.busy; setBusy(c.ad, c.busy ? 'Ad playing…' : null);
}
function paintEndCash() {
  const c = S.screen === 'end' && S.end && S.end.cash; if (!c) return;
  c.have.set(G.profile.cash || 0);
}
/** The reward is paid only when the ad module says it was earned, and only once for a match. */
async function watchAd() {
  const E = S.end, c = E && E.cash; if (!c || c.busy || adPaid.has(c.pay)) return;
  sfx('ui_tap');
  c.busy = true; c.note.textContent = ''; paintAd();
  let res = null;
  try { res = await ctx.mods.Ads.rewarded(); } catch (e) { res = null; }
  c.busy = false;
  if (res && res.ok && !adPaid.has(c.pay)) {
    adPaid.add(c.pay);
    grant(G.profile, { cash: c.match }, Date.now(), 'ad');
    commit(G, 'ad');
    sfx('ui_cash');
    c.parts.append(h('span', { class: 'sc-cash-bonus' }, 'Ad bonus ', h('b', { class: 'sc-mono', text: '+' + num(c.match) })));
    c.gain.set(c.gained + c.match);
    c.note.textContent = 'Doubled. +' + num(c.match) + ' cash added.';
  } else if (!(res && res.ok)) { sfx('ui_deny'); c.note.textContent = 'No reward this time. The ad did not finish.'; }
  if (S.end === E) paintAd();
}
async function doAgain() {
  const b = S.end && S.end.again; if (!b) return;
  goFull();
  b.disabled = true; setBusy(b, 'Starting…');
  try { await Flow.again(); } catch (e) { toast(errText(e, 'Could not start another match. Try again.'), 'warn'); }
  setTimeout(() => { if (b.isConnected) { b.disabled = false; setBusy(b, null); } }, 4000);
}
function paintXp(value) {
  const E = S.end, li = levelInfo(value);
  E.fill.style.width = (li.frac * 100).toFixed(1) + '%';
  E.l0.textContent = 'LV ' + li.lvl; E.l1.textContent = 'LV ' + (li.lvl + 1);
  E.rank.textContent = li.rank; E.xpText.textContent = num(li.into) + ' / ' + num(li.span) + ' XP';
}
function levelUp(lvl, quiet) {
  const E = S.end;
  clear(E.up).append(h('b', { text: 'Level up' }), h('span', { text: 'Level ' + lvl }));
  E.up.setAttribute('aria-label', 'Level up. You are now level ' + lvl + ', ' + rankForLevel(lvl) + '.');
  E.up.hidden = false; E.fresh.hidden = false; E.up.classList.remove('sc-pop'); void E.up.offsetWidth; E.up.classList.add('sc-pop');
  if (!quiet) { sfx('level_up'); voice('level_up'); }
}
const COUNT_S = 0.8, TICK_S = 0.075;
/** The numbers (XP and cash earned) count up from zero in COUNT_S seconds, with a soft tick that climbs as they run,
 *  and the wallet climbs to its new balance beside them. The XP bar eases from before to after in the same time and
 *  holds for a beat on every level it crosses. dt > 50 = show the final state at once (and without a sound). */
function stepEnd(dt) {
  const E = S.end; if (!E || !E.xp || E.done) return;
  const x = E.xp, c = E.cash, instant = dt > 50;
  if (E.n < 1) {
    if (!instant && E.n === 0 && E.hold > 0) { E.hold -= dt; if (E.hold > 0) { E.gain.textContent = '+0'; return; } E.hold = 0; }
    if (!instant && E.n === 0 && c) c.have.set(G.profile.cash || 0);
    E.n = instant ? 1 : Math.min(1, E.n + dt / COUNT_S);
    const e = 1 - Math.pow(1 - E.n, 3);
    E.gain.textContent = '+' + num(x.gain * e);
    if (c && !instant && !c.busy && !adPaid.has(c.pay)) c.el.textContent = '+' + num(c.gained * e);
    if (!instant && x.gain + (c ? c.gained : 0) > 0 && (E.tick -= dt) <= 0) { E.tick = TICK_S; sfx('ui_cash', { rate: 0.85 + 0.6 * E.n, vol: 0.7 }); }
  }
  if (E.hold > 0 && !instant) { E.hold -= dt; if (E.hold > 0) return; E.bar.classList.remove('sc-full'); }
  E.t = instant ? 1 : Math.min(1, E.t + dt / COUNT_S);
  const v = Math.round(x.before + (x.after - x.before) * (1 - Math.pow(1 - E.t, 3))), lvl = levelForXp(v);
  if (lvl > E.lvl) {
    const prev = E.lvl; E.lvl = lvl; levelUp(lvl, instant);
    if (!instant) {                                      // brim the bar of the level just finished and hold a beat
      const span = xpForLevel(prev + 1) - xpForLevel(prev);
      E.fill.style.width = '100%'; E.bar.classList.add('sc-full');
      E.l0.textContent = 'LV ' + prev; E.l1.textContent = 'LV ' + (prev + 1); E.xpText.textContent = num(span) + ' / ' + num(span) + ' XP';
      E.hold = 0.7; return;
    }
  }
  paintXp(v);
  if (E.t >= 1 && E.n >= 1) { E.done = true; paintXp(x.after); if (x.unlocks.length) { E.unlocks.hidden = false; E.fresh.hidden = false; } }
}

// ---------------------------------------------------------------- pause
function buildPause() {
  const online = G.role === 'host' || G.role === 'guest';
  const sens = slider({ id: 'pauseSens', label: 'Look sensitivity', min: 0.3, max: 2.5, step: 0.05, fmt: mult, value: G.cfg.sens, oninput: (v) => setCfg(G, 'sens', v) });
  const vol = slider({ id: 'pauseVol', label: 'Master volume', min: 0, max: 1, step: 0.05, fmt: pct, value: G.cfg.vol, oninput: (v) => setCfg(G, 'vol', v), onchange: () => sfx('ui_tap') });
  const resume = button('Resume', { id: 'btnResume', cls: 'sc-primary', tail: 'arrow', on: () => Flow.pause(false) });
  const settings = button('Settings', { id: 'btnPauseSettings', on: () => openSettings(settings) });
  // Whoever runs the match ends it properly: results and pay for everyone (SPEC 13.11). A guest just leaves.
  const tryOut = !!G.tryOut, mine = () => !tryOut && (G.role === 'solo' || G.role === 'host') && G.phase === 'play';
  const idle = () => (tryOut ? 'Back to the shop' : !mine() ? 'Leave match' : G.role === 'solo' ? 'End run' : 'End match');
  const leave = button(idle(), { id: 'btnPauseLeave', cls: 'sc-danger', snd: 'ui_back' });
  if (tryOut) leave.addEventListener('click', () => Flow.leave());      // nothing is lost here: one tap
  else twoTap(leave, { idle, armed: () => (G.role === 'host' ? 'Tap again: ends it for everyone' : mine() ? 'Tap again: you keep your Cash' : 'Tap again to leave'),
    go: () => (mine() ? Flow.endMatch() : Flow.leave()) });
  const el = h('div', { class: 'sc-pause', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'scPauseTitle' },
    h('div', { class: 'sc-plate sc-pause-box' },
      h('div', { class: 'sc-hazard', 'aria-hidden': 'true' }),
      h('h2', { id: 'scPauseTitle', class: 'sc-pause-title', text: online ? 'Menu' : 'Paused' }),
      h('p', { class: 'sc-hint', text: online ? 'The match keeps running while this is open.' : tryOut ? 'You are trying out the ' + ((WEAPONS[G.tryOut] || {}).name || 'weapon') + '. Nothing here is counted.' : mine() ? 'The match is on hold. End the run and you keep what you earned.' : 'The match is on hold.' }),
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

// ---------------------------------------------------------------- second chance (SPEC 13.16)
const CHANCE_ARM = 0.6;        // seconds before the card takes a press: a thumb still on its way to Fire buys nothing
/** The card that stands while the host waits for the answer: carry on for cash, for an ad when one is ready, or end
 *  the run. It follows G.chance; its bar follows the host's own seconds (G.ents.wave.chance). */
function buildChance() {
  const c = G.chance, client = ctx.mods.Client, ads = ctx.mods.Ads;
  const have = Math.max(0, Math.floor((G.profile && G.profile.cash) || 0)), short = Math.max(0, c.cost - have);
  const armed = () => S.clock - born >= CHANCE_ARM && !busy;
  const born = S.clock;
  let busy = false;
  const note = h('p', { id: 'scChanceNote', class: 'sc-chance-note', role: 'status' });
  const say = (text) => { note.textContent = text; };
  const lock = (on) => { busy = on; pay.disabled = on || short > 0; ad.disabled = on; end.disabled = on; if (on) calm(); };
  const pay = button('Carry on', { id: 'btnChanceCash', cls: 'sc-primary', snd: 'off', on: () => {
    if (!armed()) return;
    if (client.secondChance('cash')) { sfx('ui_tap'); lock(true); } else { sfx('ui_deny'); say('Not enough cash.'); }
  } });
  pay.append(cashAmount(c.cost, { cls: 'sc-chance-cost' }));
  const ad = button('Watch an ad', { id: 'btnChanceAd', snd: 'off', sub: 'Free', on: () => {
    if (!armed()) return;
    if (client.secondChance('ad')) { sfx('ui_tap'); lock(true); } else { sfx('ui_deny'); ad.hidden = true; say('No ad to show right now.'); }
  } });
  // Ending the run gives the one chance away for good: it takes two taps, as on the pause sheet. The play controls
  // stood here a moment ago, and a thumb that comes down once more must not end the run.
  const end = button('End run', { id: 'btnChanceNo', cls: 'sc-danger', snd: 'off', on: () => { if (armed()) sfx('ui_back'); } });
  const calm = twoTap(end, { idle: () => 'End run', armed: () => 'Tap again to end the run', when: armed, go: () => { if (client.secondChance('no')) lock(true); } });
  ad.hidden = !(ads && typeof ads.ready === 'function' && ads.ready());
  const fill = h('i'), secs = h('b', { class: 'sc-mono' });
  const box = h('div', { class: 'sc-plate sc-chance-box', tabindex: '-1' },
    h('div', { class: 'sc-hazard', 'aria-hidden': 'true' }),
    h('h2', { id: 'scChanceTitle', class: 'sc-chance-title', text: 'Second chance' }),
    // the seconds bar is a picture: whoever cannot see it is told the limit in words, with what the card is (aria-describedby)
    h('p', { id: 'scChanceHint', class: 'sc-hint' }, 'Back in with full health and one life. Once a run.', h('span', { class: 'sc-sr', text: ' ' + Math.round(c.secs) + ' seconds to decide.' })),
    h('div', { class: 'sc-chance-bar', 'aria-hidden': 'true' }, h('span', null, fill), secs),
    // what is missing stands beside what I have, above the button it switches off
    h('div', { class: 'sc-chance-wallet' }, h('p', { class: 'sc-chance-have' }, 'You have ', cashAmount(have)), note),
    pay, ad, end);
  const el = h('div', { class: 'sc-chance', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'scChanceTitle', 'aria-describedby': 'scChanceHint scChanceNote' }, box);
  box.addEventListener('keydown', (e) => { if (e.repeat && e.key === 'Enter') e.preventDefault(); });   // Enter held down would press again and again: the second press confirms "End run"
  lock(false);
  if (short > 0) say('You need ' + num(short) + ' more cash.');
  let shown = -1;
  return { el, box,
    /** Once a frame: the bar and the number follow the host; nothing runs down while an ad plays or the game is paused. */
    step() {
      el.hidden = !!G.paused;
      const w = G.ents && G.ents.wave, left = w ? +w.chance || 0 : 0, wait = !!(G.chance && G.chance.how === 'ad');
      const q = wait ? 60 : Math.round(Math.max(0, Math.min(1, left / c.secs)) * 60), n = wait ? '' : String(Math.ceil(Math.min(left, c.secs)));
      if (q !== shown) { shown = q; fill.style.transform = 'scaleX(' + q / 60 + ')'; }
      if (secs.textContent !== n) secs.textContent = n;
    },
    /** The ad came back without its reward: the offer stands again, for cash only. */
    adOver(ok) { if (ok) return; lock(false); ad.hidden = true; say('No reward this time. The ad did not finish.'); },
  };
}
function syncChance() {
  const want = !!G.chance && G.phase === 'play';
  if (want === !!S.chance) return;
  if (!want) { S.chance.el.remove(); S.chance = null; return; }
  S.chance = buildChance(); pauseHost.prepend(S.chance.el); S.chance.step();
  try { S.chance.box.focus({ preventScroll: true }); } catch (e) { /* not focusable */ }
}
function onChance(e) {
  syncChance();
  if (e && e.op === 'take') S.aimHold = S.clock + 2;                   // back in: the HUD's banner "Second chance" (1.9 s) has the place of the motion-aim offer first
  if (S.chance && e && e.op === 'ad' && !e.on) S.chance.adOver(!!e.ok);
}

// ---------------------------------------------------------------- routing
const BUILD = { home: buildHome, lobby: buildLobby, end: buildEnd };
function showScreen(name, force) {
  if (name === S.screen && !force) return;
  if (S.modal) { if (S.modal.name === 'cover') S.modal.onclose = null; closeModal(); }          // the match starts over the open question: that is no answer
  if (S.screen === 'home' && S.parts && S.parts.stage) S.parts.stage.drop();
  if (S.el) S.el.remove();
  S.screen = name; S.el = null; S.parts = null; S.end = null; S.sig = {};
  if (!name) return;
  S.el = BUILD[name](); layerEl.append(S.el);
  if (name === 'home') afterHomeShown();
  if (name === 'end') { fitText(S.end.title, 18); fitBoard(); }
  if (name === 'lobby') { changed('who', [G.role, G.meId]); syncLobby(); }
  placeToasts();
}
/** Lobby and results keep their toasts just above the action bar: tell the CSS how tall that bar is. */
function placeToasts() {
  const foot = S.el && S.el.querySelector('.sc-lb-foot');
  toastBox.style.setProperty('--foot', (foot ? foot.offsetHeight : 0) + 'px');
  const go = foot && [...foot.querySelectorAll('.sc-btn')].filter((b) => b.offsetWidth).pop();       // the button at the right end stays free; words there may be covered for a moment
  toastBox.style.setProperty('--foot-r', (go && go.offsetLeft > foot.offsetWidth / 2 ? foot.offsetWidth - go.offsetLeft + 12 : 14) + 'px');
}
/** Connection trouble stays on screen as a toast, except in the lobby, which shows it in two places already. */
function netToast() {
  sticky('net', S.net === 'reconnecting' && G.role === 'guest' && S.screen !== 'lobby' ? 'Reconnecting…' : null, 'warn');
}
// ---------------------------------------------------------------- motion aim: one tap on the play screen when the sensors are still off
/** On a phone the phone itself is the aim, and the only one: a finger on the glass never aims (SPEC 6.5). A match can
 *  open without a tap on this phone (a friend started it), and an iPhone only answers the motion question inside a
 *  tap: so the play screen offers that tap, in both worlds, and keeps offering it until the phone's motion is live. */
const NO_AIM = 'This device cannot sense its own motion, so it cannot aim. Prism Tag is aimed by moving the phone.';
function syncAimAsk(now) {
  // 2.2 s: Flow asked the sensors when the match opened, and they get 1.5 s to send a first reading
  // not while I am down: there is nothing to aim, and the respawn / out card stands where the offer would
  const base = inMatch(G.phase) && !G.paused && !S.modal && now - S.matchAt > 2.2 && now > S.aimHold && !(G.self && G.self.alive === false), p = G.pose || {};
  let want = false, ar = false, none = false;
  if (base) {
    S.supAt = -9;                                                      // ask the sensors afresh: a device that turned out to have none is not offered this
    const sup = support(), aim = !p.ok && motionAimHere();             // no motion, no aim: this offer is never withdrawn
    // Asked, and this device cannot sense its own motion at all: it has no aim. Say so to whoever plays by touch
    // (a mouse or a gamepad aims without it), in one standing line where the offer would stand (SPEC 13.18).
    none = !p.ok && sup.motion === false && !!G.input && G.input.touch === true && !G.input.locked;
    // A real-world match with friends that this phone entered without its lobby (joined by code while it ran, came
    // back after a reload or a lost connection): the camera and the position were never asked for. One tap asks
    // for everything; refused once, that question is not put again (S.aimOff).
    ar = G.world === 'ar' && G.role !== 'solo' && !S.aimOff && !!sup.secure && ((sup.camera && !p.camera) || (sup.motion && !p.ok));
    want = ar || aim;
  }
  if (none !== S.noAimOn) {
    S.noAimOn = none;
    if (none && !S.noAim) { S.noAim = h('div', { class: 'sc-noaim', role: 'status', hidden: true, text: NO_AIM }); ctx.dom.toasts.append(S.noAim); }
    if (S.noAim) S.noAim.hidden = !none;
  }
  if (!want) { if (S.aimAsk && !S.aimAsk.hidden) S.aimAsk.hidden = true; return; }
  if (!S.aimAsk) {
    const b = button('Switch on motion aim', { id: 'btnAimAsk', cls: 'sc-primary', k: 'aimask', on: () => (S.aimAsk.ar ? readyFirst(askAim) : askAim()) });
    S.aimAsk = h('div', { class: 'sc-aimask', hidden: true }, b, h('small'));
    ctx.dom.toasts.append(S.aimAsk);
  }
  const b = S.aimAsk.firstChild;
  if (S.aimAsk.ar !== ar || !S.aimAsk.lastChild.textContent) {
    S.aimAsk.ar = ar; delete b.dataset.idle;
    setLabel(b, ar ? 'Enable camera and location' : 'Switch on motion aim');
    S.aimAsk.lastChild.textContent = ar ? 'This phone has not switched them on yet.' : 'Move your phone to aim.';
  }
  b.disabled = S.aimBusy; setBusy(b, S.aimBusy ? 'Asking your phone…' : null);
  S.aimAsk.hidden = false;
}
async function askAim() {
  if (S.aimBusy) return;
  const ar = !!(S.aimAsk && S.aimAsk.ar);
  S.aimBusy = true; sfx('ui_tap');
  let res = null;
  try { res = await (ar ? Flow.prepAR() : Flow.prepAR({ motion: true })); } catch (e) { res = null; }   // called inside the tap: an iPhone asks right here
  S.aimBusy = false;
  const why = res && Array.isArray(res.errors) && res.errors[0] ? String(res.errors[0]) : '';
  if (ar) {
    S.arAsked = true;
    if (res && res.camera && res.motion) { toast(why || 'The camera is on. Turn your phone to look around.', why ? 'warn' : 'good'); return; }
    S.aimOff = true;                                                   // asked and refused: do not nag for the rest of this visit
    toast(why || 'The camera and location could not be turned on. Check the permissions for this site.', 'warn');
    return;
  }
  if (res && res.motion) { toast('Motion aim is on. Move your phone to aim.', 'good'); return; }
  toast(why || 'The motion sensors could not be switched on. Allow motion for this site, then tap again.', 'warn');   // the offer stays: there is no other aim
}

/** Seconds the results still have to wait: the win or lose moment plays over the live view first (Flow times it). */
const endWait = () => (Flow && typeof Flow.endWait === 'function' ? Flow.endWait() : 0);
function onPhase(e) {
  const to = (e && e.to) || G.phase, was = S.phase;
  if (inMatch(to) && !inMatch(was)) S.matchAt = S.clock;
  S.phase = to;
  if (inMatch(to)) S.tried = G.tryOut || (inMatch(was) ? S.tried : '');
  // A match that just ended: the results are opened by update(), never from here, and only while the phase is still
  // 'end'. Leaving or a rematch during the wait drops the hold, so no results open later or cover the next match.
  S.endHold = to === 'end' && inMatch(was);
  showScreen(to === 'home' || to === 'lobby' || (to === 'end' && !S.endHold) ? to : null);
  netToast();
  if (inMatch(to) && !inMatch(was) && (View.rot || View.h > View.w)) toast('Turn your phone sideways to play.', 'info');      // the match is drawn for a phone on its side, whatever way it is held
  syncPause(); syncChance();
  if (to === 'home' && S.tried) { const gun = S.tried; S.tried = ''; Shop.open('blasters', document.getElementById('btnShop'), gun); }      // tried a blaster out: back to its page (SPEC 14.9)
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
  root.classList.toggle('sc-short', View.h < 380 && View.w >= View.h);   // the home side has to give up its label to fit the reward card
  root.classList.toggle('sc-squat', View.h < 480 && View.w >= View.h);   // any phone on its side: results keep the cash line above the fold
  root.classList.toggle('sc-wide', View.w >= 1000 && View.h >= 520);
  root.classList.toggle('sc-tight', View.w < 800);       // four blaster cards across get too narrow for label + bar + value on one line
  toastBox.classList.toggle('sc-stack', View.h > View.w || View.w < 560);
  placeToasts();
  refit();
  if (S.modal && S.modal.resize) S.modal.resize();
  if (S.screen === 'lobby') { S.sig.code = null; syncLobby(); }
}
/** Text that is sized to its box: after a resize and again when the web fonts arrive. */
function refit() {
  if (S.screen === 'end' && S.end) { fitText(S.end.title, 18); fitBoard(); }
  else if (S.screen === 'lobby' && S.parts && S.parts.link && !S.parts.link.hidden) fitText(S.parts.link, 10);
}
function onKey(e) {
  if (e.key === 'Tab') { if (S.modal) trapTab(e, S.modal.box); else if (S.pause) trapTab(e, S.pause.el); else if (S.chance) trapTab(e, S.chance.box); return; }
  if (e.key !== 'Escape') return;
  if (S.modal) { e.preventDefault(); e.stopImmediatePropagation(); sfx('ui_back'); if (!(S.modal.esc && S.modal.esc())) closeModal(); return; }   // a small sheet inside closes first
  // Input owns the pause key. It ignores keys typed into form fields (our sliders), and a demo may run without it.
  const t = e.target, inField = !!t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '');
  if (S.pause && !e.repeat && (inField || !(ctx.mods && ctx.mods.Input))) { e.preventDefault(); Flow.pause(false); }
}

export const Screens = {
  init(c) {
    if (root) return;
    ctx = c; G = c.G; bus = c.bus; View = c.View; Store = c.Store; Flow = c.Flow;
    ensureName();
    Shop.init(c, { h, icon, button, seg, toggle, openModal, swapKids, sfx, num, goFull });
    S.net = (G.net && G.net.status) || 'idle';
    layerEl = h('div', { class: 'sc-layer' }); pauseHost = h('div', { class: 'sc-host' }); modalHost = h('div', { class: 'sc-host' });
    root = h('div', { class: 'sc-root' + (G.test ? ' sc-still' : '') }, layerEl, pauseHost, modalHost);
    c.dom.screens.append(root);
    toastBox = h('div', { class: 'sc-toasts' + (G.test ? ' sc-still' : '') }); c.dom.toasts.append(toastBox);
    bus.on('phase', onPhase);
    bus.on('pause', syncPause);
    bus.on('chance', onChance);
    bus.on('move', () => { if (G.phase === 'home') movePage(null, false); });
    bus.on('toast', (e) => { if (e) toast(e.text, e.kind); });
    bus.on('net', onNet);
    const lefty = () => toastBox.classList.toggle('sc-lefty', !!G.cfg.lefty);
    bus.on('cfg', () => { lefty(); if (S.modal && S.modal.sync) S.modal.sync(); if (S.pause) S.pause.sync(); });
    lefty();
    bus.on('resize', onResize);
    bus.on('econ', () => { if (S.screen === 'home') S.parts.stage.paint(); paintWallet(); paintProfile(); paintEndCash(); });
    bus.on('ads', () => paintAd());                                // an ad that finished loading after the end screen opened is offered too
    window.addEventListener('keydown', onKey, true);
    // data-snd="off": the button plays its own sound (bought, claimed, refused)
    root.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (b && !b.disabled && b.dataset.snd !== 'off') sfx(b.dataset.snd || 'ui_tap'); }, true);
    try { if (document.fonts) { document.fonts.ready.then(refit, refit); document.fonts.addEventListener('loadingdone', refit); } } catch (e) { /* no font events */ }
    onResize(); onPhase({ to: G.phase });
  },
  update(dt, now) {
    if (!root) return;
    S.clock = now;
    if (G.phase !== S.phase) onPhase({ to: G.phase });
    else if (S.endHold && endWait() <= 0) { S.endHold = false; if (S.tried) Flow.leave(); else showScreen('end'); }
    if (!!S.pause !== (!!G.paused && inMatch(G.phase))) syncPause();
    if (!!S.chance !== (!!G.chance && G.phase === 'play')) syncChance();
    if (S.chance) S.chance.step();
    if (S.screen === 'lobby') { if (Math.abs(now - S.lobbyAt) > 0.2) { S.lobbyAt = now; syncLobby(); } }
    else if (S.screen === 'end') { stepEnd(dt); walletInView(false); if (Math.abs(now - S.dayAt) > 0.5) { S.dayAt = now; paintAd(); } }   // an ad can become ready a moment later
    else if (S.screen === 'home') {
      const xp = (G.profile && G.profile.xp) || 0; if (xp !== S.xpShown) { S.xpShown = xp; paintProfile(); }
      if (Math.abs(now - S.dayAt) > 5) { S.dayAt = now; if (new Date().toDateString() !== S.dayShown) paintWallet(); }   // midnight: the daily reward is back
    }
    Shop.update(dt, now);
    syncAimAsk(now); syncRoom(now);
  },
  toast(text, kind) { toast(text, kind); },
};
