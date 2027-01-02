// Prism Tag v2 — every screen that is not the in-match HUD: home, practice setup, lobby, end of match, settings,
// how to play, pause and toasts. The shop (which is also the loadout) lives in shop.js and is opened from here.
// DOM lives in #screens (+ #toasts). Contract: SPEC.md 6.13 and 12.5.
// Only the screen that is showing is attached, so #btnLeave always means "the leave button you can see".
import qrcode from 'qrcode-generator';
import { DEFAULT_CFG, NAME_MAX, cleanName, setCfg, saveProfile, commit } from '../core/store.js';
import { nextTry } from '../net/net.js';
import {
  VERSION, RULES, WEAPONS, GADGETS, GADGET_IDS, MODES, MODE_IDS, MINUTES, BOT_LEVELS, SPACES, SPACE_IDS,
  TEAM, XP, BOSS_EVERY, PERKS, PERK_IDS, oneLife, xpForLevel, levelForXp, rankForLevel, isReadyName, readyName, FIX_WAIT,
} from '../core/const.js';
import { duelEnd, duelFor, rival } from '../core/duel.js';
import { ITEMS, CHANCE_COST, grant, lengthMul, tally, worthOf } from '../core/economy.js';
import { Shop, cashAmount, counter, dailyInfo, claimDailyNow, gunArt } from './shop.js';
import { openCross, putCross } from './cross.js';
import { openCheck } from './check.js';
import { makeCoverCard, makeCoverRow, makeFloorAsk, makeLoadLine } from './realcover.js';
import { runCheck } from '../client/check.js';
import { openMove } from './move.js';
import { knownLine, openRoll, rollMatters, twinsLine } from './roll.js';
import { Cloth } from '../client/outfit.js';
import { installed, again } from '../client/app.js';
import { Move, blank } from '../client/move.js';
import { makeStage, askStill, modePic } from './stage.js';

let ctx = null, G = null, bus = null, View = null, Store = null, Flow = null;
let root = null, layerEl = null, pauseHost = null, modalHost = null, toastBox = null;

const S = {
  phase: null, screen: null, el: null, parts: null, sig: {},
  modal: null, pause: null, chance: null, net: 'idle', introDone: false,
  lobbyAt: 0, inviteOff: '', inviteOver: '', cfgTab: 'controls', hitPicked: false, sent: false, seen: null, fresh: null, startAsked: false, noRoll: new Set(), backTried: false, arFor: '', arAsked: false, arErrors: [], arBusy: false, botSkill: 2,
  end: null, toasts: [], sticky: {}, lost: {}, clock: 0, sup: null, supAt: -9, busyToken: 0, xpShown: -1, dayShown: '', dayAt: 0,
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
  pen: 'M5 19l1-4L16 5l3 3L9 18zM14 7l3 3',
};
const icon = (name) => svg('0 0 24 24', 'sc-ic', [['path', { d: ICONS[name] }]]);

// ---------------------------------------------------------------- small helpers
/** A knock in the hand, where the phone can and Settings allow it (Input.rumble asks both). */
function buzz(ms) { try { const i = ctx.mods && ctx.mods.Input; if (i && typeof i.rumble === 'function') i.rumble(ms); } catch (e) { /* never needed */ } }
/** What a press sounds like: a sound of its own (data-snd), the gold button, a switch or a choice, everything else. */
function pressed(b) {
  const role = b.getAttribute('role'), id = b.dataset.snd || (b.matches('.sc-primary, .sh-gold') ? 'ui_go' : role === 'switch' || role === 'radio' ? 'ui_switch' : 'ui_tap');
  sfx(id); if (id === 'ui_go' || id === 'ui_switch') buzz(id === 'ui_go' ? 14 : 8);
}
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
/** A friend's link ends in #CODE, and when the host has given himself a name that stands in front of it: PLAY_URL?by=Name#CODE
 *  (SPEC 15.2). Behind the "#" the four letters alone: a phone that still shows the page from before the names reads
 *  /^#([A-Za-z]{4})$/ there and nothing else, and with anything more behind the code it opened its plain first page.
 *  The code counts whatever hangs on the link: twelve letters of Hindi are 108 signs, a chat may add a full stop of its
 *  own or write a space as "+". A name behind the code (#CODE-Name) is read too. */
const hashParts = () => /^#([A-Za-z]{4})(?:-(.*)|[^A-Za-z].*)?$/.exec(window.location.hash || '');
function hashCode() { const m = hashParts(); return m ? m[1].toUpperCase() : ''; }
function hashName() {
  const m = hashParts(), q = /[?&]by=([^&#]*)/.exec(window.location.search || ''), raw = q && q[1] ? q[1].replace(/\+/g, ' ') : m && m[2];
  if (!m || !raw) return ''; try { return plainName(decodeURIComponent(raw)); } catch (e) { return ''; }
}
function inviteUrl() {
  const loc = window.location, base = loc.origin && loc.origin !== 'null' ? loc.origin + loc.pathname : String(loc.href).split(/[?#]/)[0], name = plainName(G.profile && G.profile.name), code = G.net.code || '';
  return base + (name && code ? '?by=' + encodeURIComponent(name) : '') + '#' + code;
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
  p.name = readyName(G.test ? 7 : Math.random() * 1e6);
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
/** "Sam lost the line. 20": stands and counts while his place is kept, until he is back or gone (Host says so with the same name). True when this line was one of those. */
function lineToast(e) {
  const key = 'line ' + e.who, n = h('b', { class: 'sc-mono', 'aria-hidden': 'true' }), end = performance.now() + e.left * 1000; clearInterval(S.lost[key]); sticky(key, null); if (!(e.left > 0)) return false;
  sticky(key, e.text, 'warn'); const t = S.sticky[key]; if (!t) return true; t.el.append(n); let was = 0;
  const tick = () => { const left = Math.ceil((end - performance.now()) / 1000); if (left <= 0 || !inMatch(G.phase)) { clearInterval(S.lost[key]); sticky(key, null); } else if (left !== was) n.textContent = was = left; };
  tick(); S.lost[key] = setInterval(tick, 200); return true;
}
/** A toast that stays until it is cleared (connection trouble). text = null clears it. */
function sticky(key, text, kind) {
  const old = S.sticky[key];
  if (old && (!text || old.msg !== text)) { dropToast(old, true); S.sticky[key] = null; }
  if (text && !S.sticky[key]) S.sticky[key] = toast(text, kind, key);
}

// ---------------------------------------------------------------- modal sheets
/** Three drawings of the note before the first match: the camera, the phone as the aim, a clear floor. */
const SIGNS = {
  camera: [['rect', { x: 5, y: 12, width: 38, height: 24, rx: 3 }], ['circle', { cx: 24, cy: 24, r: 6.5 }], ['path', { d: 'M38 17h.1' }]],
  move: [['rect', { x: 12, y: 16, width: 24, height: 15, rx: 2, transform: 'rotate(-14 24 24)' }], ['path', { d: 'M5 27a20 20 0 0 1 5-14M4 18l6-5 2 7M43 21a20 20 0 0 1-5 14M44 30l-6 5-2-7' }]],
  floor: [['circle', { cx: 24, cy: 8, r: 4 }], ['path', { d: 'M24 12v13M17 17l7-2 7 2M24 25l-5 12M24 25l5 12' }], ['path', { d: 'M13 33c-5 1-8 3-8 5 0 4 8 6 19 6s19-2 19-6c0-2-3-4-8-5' }]],
  dot: [['circle', { cx: 24, cy: 8, r: 4.5 }], ['path', { d: 'M24 13v16M14 21l10-4 10 4M24 29l-6 14M24 29l6 14' }], ['circle', { cx: 24, cy: 20, r: 2.5, fill: 'currentColor' }]],
  hold: [['circle', { cx: 24, cy: 19, r: 14 }], ['path', { d: 'M19 44V21a5 5 0 0 1 10 0v23' }]],
  hide: [['rect', { x: 5, y: 20, width: 24, height: 24, rx: 1 }], ['circle', { cx: 36, cy: 11, r: 4.5 }], ['path', { d: 'M36 16v15M36 31l-3 13M36 31l5 13M36 20l-7 4' }]],
  turn: [['rect', { x: 6, y: 5, width: 15, height: 26, rx: 2.5 }], ['rect', { x: 17, y: 27, width: 26, height: 15, rx: 2.5 }], ['path', { d: 'M28 9c7 0 11 4 11 11M35 17l4 4 4-4' }]],
};
const sign = (name) => svg('0 0 48 48', 'sc-sign', SIGNS[name]);
/** Once per phone, before the camera is first asked for in the real world (SPEC 13.12): what the phone asks and why, how
 *  to play safely, and behind More the whole of it. then() runs inside the tap on Continue, so it may ask for permissions. */
function safetyFirst(then, opener, always) {
  if (G.cfg.arSafety && !always) { then(); return null; }
  return openModal('safety', 'Before you play', (body, foot) => {
    const card = (pic, head, text) => h('li', { class: 'sc-ask' }, sign(pic), h('b', { text: head }), h('span', { text }));
    const rest = h('div', { class: 'sc-ask-more', hidden: true }, h('ul', { class: 'sc-list' }, SAFETY.map((t) => h('li', { text: t }))), h('p', { class: 'sc-note', id: 'scPrivacy', text: PRIVACY }));
    add(body, [h('ul', { class: 'sc-asks' }, card('camera', 'Camera', 'Shows what you see. The picture stays on this phone.'), card('move', 'Motion', 'You aim by moving the phone.'),
      card('floor', 'Look up', 'Keep apart. Stay off roads and stairs. Never aim at strangers.')), rest]);
    const ok = button('Continue', { id: 'btnSafetyOk', cls: 'sc-primary', tail: 'arrow', on: () => { setCfg(G, 'arSafety', true); closeModal(); then(); } });
    ok.setAttribute('data-autofocus', '');
    add(foot, [moreButton('btnSafetyMore', rest), h('p', { class: 'sc-hint sc-foot-text', text: 'Next, tap Allow.' }), ok]);
  }, opener);
}
/** A quiet button that opens the rest of a sheet under what is there, and brings it into view. */
function moreButton(id, rest, words = ['More', 'Less']) {
  const b = button(words[0], { id, cls: 'sc-more', on: () => {
    const open = rest.hidden; rest.hidden = !open; b.setAttribute('aria-expanded', open ? 'true' : 'false'); setLabel(b, words[open ? 1 : 0]);
    if (open) { try { rest.scrollIntoView({ block: 'start', behavior: stillNumbers() ? 'auto' : 'smooth' }); } catch (e) { rest.scrollIntoView(); } }
  } });
  b.setAttribute('aria-expanded', 'false');
  return b;
}
const room = () => (ctx && ctx.mods && ctx.mods.Room) || null;
/** The floor look's line, the download's line and the one word to a phone that cannot. The question about real cover itself stands on the results (SPEC 17.4). */
function syncRoom(now) {
  const R = room(); if (!R) return; const fight = G.phase === 'countdown' || G.phase === 'play', ask = R.ask;
  if (!S.rcAsk && (ask || R.load)) { S.rcAsk = makeFloorAsk(h); S.rcLoad = makeLoadLine(h); ctx.dom.toasts.append(S.rcAsk.el, S.rcLoad.el); }
  if (S.rcAsk) { const on = !!ask && G.phase === 'countdown' && !G.clock.walk && !G.paused;      /* in the match it is one of the HUD's lines, the last of them */ S.rcAsk.set(on ? ask.part : null); if (on !== S.rcOn) { S.rcOn = on; ctx.dom.stage.classList.toggle('asking', on); } S.rcLoad.set(R.load && !S.modal && S.screen !== 'lobby' ? R.load : null); }
  if (S.screen === 'lobby' && S.parts && S.parts.floor) { S.parts.floor.set(ask ? ask.part : null); S.parts.load.set(R.load || null); }
  if (now - (S.rcAt || 0) < 0.5 && now >= (S.rcAt || 0)) return; S.rcAt = now;
  if (S.modal && S.modal.cover) S.modal.cover.set();
  if (S.screen === 'home' && !S.rcKnew && canAR()) { S.rcKnew = true; R.learn(true); R.warm(); }      // what this phone can do is known by the time a match starts
  if (S.screen === 'lobby' && G.set.world === 'ar') { R.learn(true); if (G.pose && G.pose.camera) R.warm(); }
  // a phone that cannot: said once, after a match in the real world with a bot in it, never over one
  if (fight) S.rcFought = G.world === 'ar' && [...G.players.values()].some((p) => p.bot); else if (S.rcFought && (S.screen === 'end' || S.screen === 'home')) { const t = R.cannot(); if (t) toast(t, 'info'); }
}
/** A cover over the menu while a match that was just asked for is starting. Returns the function that takes it away. */
function starting() {
  const veil = h('div', { class: 'sc-veil sc-starting', id: 'scStarting', role: 'status' }, h('p', { class: 'sc-starting-t', text: 'Starting…' }));
  modalHost.append(veil);
  return () => veil.remove();
}
/** The camera or the motion sensors said no: why, in the sensors' own words, and the two ways on. Resolves 'range', 'again' or ''. */
function askRange(why) {
  return askRefused(why || 'This device has no camera or motion sensors for the real thing. Open the game on your phone.', { title: why ? '' : 'No camera here', again: !!why, id: 'btnRange', label: 'Play on the range' }).then((v) => (v === 'on' ? 'range' : v));
}
/** What the phone refused, in words, and what can be done about it. Resolves with 'again', 'on' (go on without it), or '' for a closed card. o: { title, again, id, label (the way on; none: only Try again) } */
function askRefused(why, o) {
  return new Promise((done) => {
    let said = '';
    openModal('refused', o.title || (/^(No )?motion/i.test(why) ? 'Motion is off' : /^location/i.test(why) ? 'Location is off' : 'The camera is off'), (body, foot, m) => {
      add(body, why.split('\n').map((t) => h('p', { class: 'sc-p', text: t })));
      m.onclose = () => done(said);
      const go = (v) => () => { said = v; closeModal(); };
      const again = o.again ? button('Try again', { id: 'btnCamAgain', cls: o.label ? '' : 'sc-primary', on: go('again') }) : null, on = o.label ? button(o.label, { id: o.id, cls: 'sc-primary', tail: 'arrow', on: go('on') }) : null;
      (on || again).setAttribute('data-autofocus', '');
      add(foot, [again, on]);
    });
  });
}
const SAFETY = [
  'Look around first. Clear the floor and keep away from stairs, roads, water and roofs.',
  'Stop walking before you look at the screen.',
  'Mind people who are not playing.',
];
const PRIVACY = 'Your camera picture stays on this phone. It shows the game over your surroundings, tells the game who is in your sights and finds real walls and furniture; it is never sent or saved. '
  + 'With friends, your position, which way and how far off you see the others, which bots you can see and a few open spots near you go only to the phones in your match, while it runs. '
  + 'To tell you apart, the phones keep a few numbers about the colours you wear: no picture, no face, only the phones in your match, and gone when the lobby closes.';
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
  veil.addEventListener('click', (e) => { if (e.target !== veil) return; if (m.stay) { m.stay(e); return; } sfx('ui_back'); closeModal(); });
  const m = { name, veil, box, opener: opener || document.activeElement, onclose: null, sync: null, stay: null };      // stay: the sheet opened by itself, maybe under a finger on its way to something else, so a tap beside it does not close it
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
  const list = [...box.querySelectorAll('button, input, summary, a[href]')].filter((n) => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length && !n.closest('[inert]'));
  if (!list.length) return;
  const first = list[0], last = list[list.length - 1], outside = a === box || !box.contains(a);
  if (e.shiftKey && (a === first || outside)) { e.preventDefault(); last.focus(); }
  else if (!e.shiftKey && (a === last || outside)) { e.preventDefault(); first.focus(); }
}

// ---------------------------------------------------------------- home
const plainName = (n) => (isReadyName(n) ? '' : cleanName(n || ''));      // '' for the name the game gave itself
const canAR = () => { const s = support(); return !!(s.secure && s.camera && s.motion); };
function nameField(label, o = {}) {
  const el = h('input', { id: 'nameInput', class: 'sc-in', type: 'text', maxlength: String(NAME_MAX), autocomplete: 'off', autocapitalize: 'words', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'done', placeholder: o.placeholder });
  el.value = o.own ? plainName(G.profile.name) : G.profile.name || '';
  const tidy = () => { saveName(el.value); ensureName(); const now = o.own ? plainName(G.profile.name) : G.profile.name; if (el.value !== now) el.value = now; };
  el.addEventListener('input', () => saveName(el.value)); el.addEventListener('change', tidy); el.addEventListener('blur', tidy);
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter') el.blur(); });
  return { input: el, el: h('label', { class: 'sc-field sc-namef' }, h('span', { class: 'sc-label', text: label }), el, icon('pen')) };
}
/** The choices of a solo match: what was played last, and the first time Last Stand in a room for five minutes (waves
 *  that build up to a boss, a few steps away: nobody has to walk). The real world wherever the phone can run it. */
function soloSet() {
  const saved = Store.get('practice', null) || {}, int = (v, a, b, d) => (Number.isInteger(v) && v >= a && v <= b ? v : d);
  const first = saved.world === 'ar' || saved.world === 'sim' ? saved.world : (typeof Flow.defaultWorld === 'function' ? Flow.defaultWorld() : 'sim');
  return {
    mode: MODE_IDS.includes(saved.mode) ? saved.mode : 'horde', botCount: int(saved.botCount, 1, 7, 3), botLevel: int(saved.botLevel, 1, 3, 2),
    mins: MINUTES.includes(saved.mins) ? saved.mins : 5, world: first === 'ar' && canAR() ? 'ar' : 'sim', space: SPACE_IDS.includes(saved.space) ? saved.space : 'room', lives: saved.lives === 1 ? 1 : 0,
  };
}
const placeOf = (set) => (set.world === 'ar' ? (SPACES[set.space] ? set.space : 'yard') : 'sim');
const soloWords = (set) => MODES[set.mode].name + ' · ' + (placeOf(set) === 'sim' ? 'Range' : SPACES[placeOf(set)].name);

function buildHome() {
  const invite = hashCode() || (S.inviteOff ? '' : Flow.seat()), no3d = !ctx.R, intro = !S.introDone && !G.test;
  const stage = makeStage({ h, G, vm: () => (ctx.mods && ctx.mods.Viewmodel) || null });
  if (intro) setTimeout(() => { S.introDone = true; if (S.el) S.el.classList.remove('sc-intro'); }, 500);
  S.introDone = S.introDone || !intro;
  const err = h('p', { class: 'sc-err', id: 'homeErr', role: 'alert' });
  if (invite && invite !== S.inviteOff && !no3d) return buildInvite(invite, stage, err, intro);

  const solo = soloSet();
  const head = h('div', { class: 'sc-home-head' },
    h('div', { class: 'sc-kicker' }, h('span', { text: 'Real-world tag shooter' })), h('h1', { class: 'sc-title' }, h('span', { class: 'sc-title-t', text: 'Prism Tag' })),
    h('p', { class: 'sc-promise', text: 'Your phone is the weapon.' }), h('p', { class: 'sc-turn' }, sign('turn'), h('span', { text: 'Play it sideways.' })));
  const host = button('Create game', { id: 'btnHost', cls: 'sc-big sc-primary', sub: 'Send a link, play together', tail: 'arrow', on: doHost });
  const practice = button('Solo practice', { id: 'btnPractice', cls: 'sc-big', sub: soloWords(solo), on: () => startSolo(soloSet(), practice) });
  const change = button('Change', { id: 'btnPracticeSet', aria: 'Change solo practice', on: () => openPractice(change) });
  const code = h('input', {
    id: 'joinCode', class: 'sc-in sc-code-in', type: 'text', maxlength: '4', inputmode: 'text', autocomplete: 'off', autocapitalize: 'characters',
    autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', placeholder: 'CODE', 'aria-label': 'Match code, 4 letters',
  });
  const join = button('Join', { id: 'btnJoin', on: doJoin }), joinRow = h('div', { class: 'sc-join' }, code, join), soloRow = h('div', { class: 'sc-solo' }, practice, change);
  const actions = h('div', { class: 'sc-actions' },
    no3d ? h('div', { class: 'sc-notice', role: 'alert' }, h('b', { text: 'This device cannot draw 3D graphics.' }),
      h('span', { text: 'Prism Tag needs WebGL. Try another browser, or turn on hardware acceleration in your browser settings.' })) : null,
    host, soloRow, joinRow);

  const name = nameField('Your name');
  const xpFill = h('i'), rank = h('b'), lvl = h('span', { class: 'sc-mono' }), xpText = h('span', { class: 'sc-mono' });
  // the wallet sits beside the level; its width is fixed, so nothing moves when the cash changes
  const cash = cashAmount(G.profile.cash || 0, { id: 'walletCash' }), wallet = counter(cash.querySelector('.sh-cash-n'), G.profile.cash || 0);
  const daily = h('button', { type: 'button', id: 'dailyClaim', class: 'sc-daily', 'data-snd': 'off', 'data-k': 'daily' }, h('b'), h('small'), h('span', { class: 'sc-daily-c' }));
  daily.addEventListener('click', () => { if (daily.getAttribute('aria-disabled') !== 'true') claimDailyNow(); });
  const side = h('aside', { class: 'sc-home-side', 'aria-label': 'Your profile' }, name.el,
    h('div', { class: 'sc-lv' }, h('div', { class: 'sc-rank' }, rank, lvl), h('div', { class: 'sc-xpbar', 'aria-hidden': 'true' }, xpFill), h('div', { class: 'sc-xpline' }, xpText)),
    h('div', { class: 'sc-wallet' }, cash), dailyInfo().ready ? daily : null);

  const navBtn = (label, id, open) => { const b = button(label, { id, on: () => open(b) }); return b; };
  const nav = h('nav', { class: 'sc-home-nav', 'aria-label': 'More' },
    navBtn('Shop', 'btnShop', (b) => Shop.open(null, b)), navBtn('Settings', 'btnSettings', openSettings), navBtn('How to play', 'btnHowTo', openHowTo));

  const el = h('section', { class: 'sc-screen sc-home' + (intro ? ' sc-intro' : ''), 'aria-label': 'Home' }, stage.el, head, side, actions, err, nav);
  code.value = invite === S.inviteOver ? '' : invite;
  code.addEventListener('input', (e) => {
    const v = cleanCode(code.value), at = cleanCode(code.value.slice(0, code.selectionStart || 0)).length;
    if (!e.isComposing && code.value !== v) { code.value = v; code.setSelectionRange(at, at); }      // writing it anew throws the cursor to the end
    homeError('');
    if (v.length === 4 && document.activeElement === code) join.focus();
  });
  code.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); doJoin(); } });
  code.addEventListener('click', () => { const n = code.value.length; if (n && code.selectionStart === code.selectionEnd) code.setSelectionRange(n, n); });      // a tap goes on behind the last letter
  if (no3d) for (const b of [practice, change, host, join, code]) { b.disabled = true; (b === code || b === join ? joinRow : b === host ? b : soloRow).hidden = true; }   // nothing here can work: the notice stands in

  S.parts = { stage, practice, change, host, join, code, err, name: name.input, xpFill, rank, lvl, xpText, wallet, daily };
  paintProfile(); paintWallet(true);
  return el;
}
/** The link was opened inside another app (a chat's own little browser), and no camera comes through there: the browser it has to go to. '': all is well here. */
function elsewhere() {
  const ua = navigator.userAgent || '', apple = /iPhone|iPad/.test(ua);
  if (!window.isSecureContext || navigator.standalone || !(navigator.maxTouchPoints > 0)) return '';
  return (apple ? !/Safari\//.test(ua) : /; wv\)/.test(ua)) || !(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) ? (apple ? 'Safari' : 'Chrome') : '';
}
/** A friend's link opens here: who asks, my name, Join. When the game is over the same place says so. */
function buildInvite(code, stage, err, intro) {
  const from = hashName(), title = h('h1', { class: 'sc-title sc-inv-title', text: from ? from + ' wants to play' : 'You are invited' });
  const line = h('p', { class: 'sc-promise', text: 'Prism Tag. Your phone is the weapon.' }), turn = h('p', { class: 'sc-turn' }, sign('turn'), h('span', { text: 'Play it sideways.' }));
  const name = nameField('What should friends call you?', { own: true, placeholder: 'Your name' });
  const join = button('Join', { id: 'btnJoin', cls: 'sc-big sc-primary', tail: 'arrow', on: doJoin }), no = button('Not now', { id: 'btnNotNow', snd: 'ui_back', on: () => { S.inviteOff = code; const wait = S.parts.waiting; showScreen('home', true); if (wait) Flow.reset(); } });
  const host = button('Create game', { id: 'btnHost', cls: 'sc-big sc-primary', sub: 'Send a link, play together', tail: 'arrow', on: doHost, });
  name.input.setAttribute('enterkeyhint', 'go'); name.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doJoin(); });
  const ask = h('div', { class: 'sc-inv-ask' }, name.el, join), over = h('div', { class: 'sc-inv-ask', hidden: true }, host);
  S.parts = { stage, invite: code, title, line, join, host, ask, over, err, name: name.input };
  const to = elsewhere();
  if (to) {
    line.textContent = 'Open this link in ' + to + ' to play.';
    const copy = button('Copy link', { id: 'btnElsewhere', cls: 'sc-big sc-primary', on: async () => { let ok = false; try { await navigator.clipboard.writeText(window.location.href); ok = true; } catch (e) { /* not allowed here */ } setLabel(copy, ok ? 'Link copied' : 'Copy link'); homeError(ok ? 'Now open ' + to + ' and paste it there.' : 'Hold the link in your chat and choose ' + to + '.'); } });
    ask.replaceChildren(copy);
  }
  return h('section', { class: 'sc-screen sc-home sc-invited' + (intro ? ' sc-intro' : ''), 'aria-label': 'Invite' }, stage.el,
    h('div', { class: 'sc-home-head' }, title, line, turn), h('div', { class: 'sc-actions' }, ask, over, no), err);
}
/** Nobody answers behind this link yet. That is the normal moment right after a link was sent: his phone still shows the chat, and a phone lets a page sleep then. So this page waits: it knocks again every 3 s (later
 *  every 8 s, ten minutes long, and only while somebody looks at it) and goes in by itself. Only a host who said that the game is over ends this at once. */
function paintWaiting(p) {
  if (S.parts !== p || p.waiting) return;
  p.waiting = true; p.title.textContent = 'Waiting for ' + (hashName() || 'your friend'); p.line.textContent = 'It goes on by itself.';
  p.join.hidden = true; setLabel(S.el.querySelector('#btnNotNow'), 'Home'); homeError(''); fitText(p.title, 24);
}
async function waitForHost(p, why) {
  const here = () => S.screen === 'home' && S.parts === p; let waited = 0;
  for (let every = nextTry(0); every && here(); every = nextTry(waited)) {
    paintWaiting(p); homeError(NO_ANSWER.test(why) ? '' : why);
    if (waited > 60000) p.line.textContent = 'Ask ' + (hashName() || 'your friend') + ' to open the game.';
    const t = performance.now(); await new Promise((r) => setTimeout(r, every));
    while (document.hidden) await new Promise((r) => document.addEventListener('visibilitychange', r, { once: true }));
    if (!here()) return;
    try { await Flow.join(p.invite, { again: true }); S.inviteOff = p.invite; releaseLater(); return; } catch (e) { why = errText(e, ''); }
    if (here() && /host ended/i.test(why)) { inviteOver(true); return; }
    waited += Math.min(performance.now() - t, every + 15000);
  }
  if (here()) inviteOver(false);
}
const NO_ANSWER = /no match with that code|could not connect to that match/i;
/** Nobody answers behind this link: said in the place of the invite. Closed by the friend: that is over, and a game of one's
 *  own is the next step. No answer: his phone may just show another app (the one the link was sent with), so try again. */
function inviteOver(gone) {
  const p = S.parts; if (!p || !p.invite) return;
  if (gone) S.inviteOver = p.invite;
  p.waiting = false; p.join.hidden = false;
  p.title.textContent = gone ? 'This game has ended' : 'Your friend is not there yet'; p.line.textContent = '';
  p.ask.hidden = gone; p.over.hidden = !gone;
  setLabel(S.el.querySelector('#btnNotNow'), 'Home'); if (!gone) setLabel(p.join, 'Try again');
  homeError(gone ? 'Ask your friend for a new link.' : 'Ask your friend to open the game, then try again.');
  fitText(p.title, 24);
  if (gone) { try { p.host.focus({ preventScroll: true }); } catch (e) { /* not focusable */ } }
}
function afterHomeShown() {
  const p = S.parts; p.stage.paint();
  if (!p.invite) return; fitText(p.title, 24);
  if (!S.backTried && Flow.seat() === p.invite) { S.backTried = true; backIn(p); }      // this very page was in that game a moment ago: no question, no card, straight back
}
async function backIn(p) {
  p.join.hidden = true; p.title.textContent = 'Going back in…'; p.line.textContent = ''; fitText(p.title, 24);
  try { await Flow.join(p.invite, { again: true }); S.inviteOff = p.invite; releaseLater(); } catch (e) { if (S.parts === p) { if (/host ended/i.test(errText(e, ''))) inviteOver(true); else waitForHost(p, errText(e, '')); } }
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
/** Home: the cash and the daily reward. The card is there while there is something to take, and keeps its place until the page is opened again. */
function paintWallet(instant) {
  const p = S.parts; if (S.screen !== 'home' || !p || !p.wallet) return;
  const d = dailyInfo(), b = p.daily;
  p.wallet.set(G.profile.cash || 0, !!instant);
  if (d.ready && !b.isConnected && S.el) { const side = S.el.querySelector('.sc-home-side'); if (side) side.append(b); }
  b.setAttribute('aria-disabled', d.ready ? 'false' : 'true');
  b.children[0].textContent = d.ready ? 'Daily reward' : 'Yours';
  b.children[1].textContent = d.ready ? 'Day ' + (d.index + 1) + ' of 7' : 'Tomorrow: +' + num(d.next);
  clear(b.children[2]); if (d.ready) b.children[2].append(cashAmount(d.cash, { plus: true }));
  S.dayShown = new Date().toDateString();
}
function homeError(text) { const p = S.parts; if (S.screen === 'home' && p && p.err) p.err.textContent = !text || /^Cancelled/.test(text) ? '' : text; }
function homeBusy(which) {
  const p = S.parts; S.busyToken++;
  if (S.screen !== 'home' || !p) return;
  const lock = !!which || !ctx.R;
  for (const b of [p.practice, p.change, p.host, p.join]) if (b) { b.disabled = lock; setBusy(b, null); }
  if (which === 'host') setBusy(p.host, 'One moment…');
  if (which === 'join') setBusy(p.join, 'Joining…');
}
/** Why a game with friends did not open, with the way on that always works. */
const lineText = (e, fallback) => { const why = errText(e, fallback); return why + (navigator.onLine === false || /match server/.test(why) ? ' Solo practice works without it.' : ''); };
async function doHost() {
  if (!G.cfg.named && !plainName(G.profile.name)) { openName(S.parts.host, doHost); return; }
  homeError(''); homeBusy('host');
  const saved = Store.get('hostSet', null) || {}, set = {};
  if (MODE_IDS.includes(saved.mode)) set.mode = saved.mode;
  if (MINUTES.includes(saved.mins)) set.mins = saved.mins;
  if (saved.lives === 0 || saved.lives === 1) set.lives = saved.lives;
  if (SPACE_IDS.includes(saved.space)) set.space = saved.space;
  try { await Flow.host(set); } catch (e) { homeBusy(null); homeError(lineText(e, 'Could not open a game. Check your connection and try again.')); return; }
  releaseLater();
}
/** Join, from a link or with a code. The note before the camera comes first (once per phone), so that the lobby can go
 *  straight on to the phone's own questions: a friend who opens the link is in with one tap, and ready with the next. */
function doJoin() {
  const p = S.parts, code = p.invite || cleanCode(p.code.value);
  if (p.join.disabled || p.join.hidden || p.waiting) return;      // it is on its way in already: Enter in the field again would cancel that try and begin anew
  if (code.length !== 4) { homeError('Enter the 4 letters your friend sent you.'); p.code.focus(); return; }
  if (p.invite) {
    saveName(p.name.value);
    if (!G.cfg.named && !plainName(G.profile.name)) { setCfg(G, 'named', true); homeError('Type your name, or tap Join again.'); p.name.focus(); return; }      // once: the next tap goes on with the name he has
  }
  homeError('');
  const go = async () => {
    if (S.screen !== 'home') return;
    if (motionAimHere()) goFull();
    homeBusy('join'); const slow = p.invite ? setTimeout(() => paintWaiting(p), 4000) : 0;
    try { await Flow.join(code); } catch (e) {
      homeBusy(null); const why = lineText(e, 'Could not join. Check the code and try again.');
      if (p.invite) { if (S.parts === p) { if (/host ended/i.test(why)) inviteOver(true); else waitForHost(p, why); } return; }
      homeError(why);
      if (S.screen === 'home') { p.code.focus(); p.code.select(); }
      return;
    } finally { clearTimeout(slow); }
    S.inviteOff = code; releaseLater();
  };
  if (canAR() && motionAimHere()) safetyFirst(go, p.join); else go();
}
/** The lobby normally replaces the home screen within a moment. If it never comes, give the buttons back. */
function releaseLater() { const token = S.busyToken; setTimeout(() => { if (S.busyToken === token) homeBusy(null); }, 6000); }

// ---------------------------------------------------------------- solo practice
/** Straight into a solo match: the note first where the camera has never been asked for, then a cover over the menu while
 *  the phone answers. Where it says no, the reason and the two ways on. */
function startSolo(set, opener) {
  const opts = { mode: set.mode, world: set.world, botCount: set.botCount, botLevel: set.botLevel, mins: set.mins, space: set.space, lives: set.lives };
  Store.set('practice', opts);
  const go = async () => {
    closeModal(); goFull();
    const done = starting(); let next = '';
    try { await Flow.practice({ ...opts, refused: async (why) => { next = await askRange(why); return next === 'range'; } }); }
    catch (e) { toast(errText(e, 'Could not start the match. Try again.'), 'warn'); }
    done();
    if (next === 'again') startSolo(set, opener);
  };
  if (opts.world === 'ar') safetyFirst(go, opener); else go();
}
/** One line of a mode on its card. */
const cardLine = (id, lives) => ({ horde: 'Waves, then a boss.', zone: 'Hold the circle.', team: lives ? 'Last team standing wins.' : 'Ember against Frost.', ffa: lives ? 'Last one standing wins.' : 'Most tags wins.' })[id];
const CARD_ORDER = ['horde', 'ffa', 'team', 'zone'];
/** The four modes as pictures of the game. */
function modeCards(o) {
  const cards = seg({ label: 'Mode', k: o.k, id: o.id, cls: 'sc-modecards', value: o.value, onpick: o.onpick, options: (o.order || CARD_ORDER).map((id) => ({ v: id, label: MODES[id].name, sub: ' ', art: modePic(h, id) })) });
  cards.lives = (one) => { for (const b of cards.el.children) { const t = cardLine(b.getAttribute('data-v'), one), s = b.querySelector('small'); if (s.textContent !== t) s.textContent = t; } };
  return cards;
}
/** One question, "Where do you play?": a real place (the camera is the view; the place sets how close the bots come) or the range. */
const PLACE_SUB = { room: 'Indoors', yard: 'Garden or drive', field: 'Park or pitch', sim: 'No camera' };
const placeSeg = (o) => seg({ label: 'Where do you play?', k: o.k, id: o.id, cls: 'sc-places', value: o.value, onpick: o.onpick, options: [...SPACE_IDS, 'sim'].map((id) => ({ v: id, label: id === 'sim' ? 'Range' : SPACES[id].name, sub: PLACE_SUB[id] })) });

function openPractice(opener) {
  const st = soloSet();
  openModal('practice', 'Solo practice', (body, foot) => {
    const pick = (key) => (v) => { st[key] = v; sync(); };
    const modes = modeCards({ k: 'mode', value: st.mode, onpick: pick('mode') });
    const drones = seg({ label: 'Bots', k: 'drones', cls: 'sc-digits', id: 'scDrones', value: st.botCount, onpick: pick('botCount'), options: [1, 2, 3, 4, 5, 6, 7].map((n) => ({ v: n, label: String(n) })) });
    const skill = seg({ label: 'Bot skill', k: 'skill', id: 'scSkill', value: st.botLevel, onpick: pick('botLevel'), options: [1, 2, 3].map((n) => ({ v: n, label: BOT_LEVELS[n].name })) });
    const mins = seg({ label: 'Match length', k: 'mins', cls: 'sc-digits', id: 'scMins', value: st.mins, onpick: pick('mins'), options: MINUTES.map((n) => ({ v: n, label: n + ' min' })) });
    const world = canAR() ? placeSeg({ k: 'world', id: 'scWorld', value: placeOf(st), onpick: (v) => { if (v === 'sim') st.world = 'sim'; else { st.world = 'ar'; st.space = v; } sync(); } }) : null;
    const lives = seg({ label: 'Lives', k: 'lives', id: 'scLives', value: st.lives, onpick: pick('lives'), options: LIVES });
    const dronesF = field('Bots', drones.el), skillF = field('Bot skill', skill.el), livesF = field('Lives', lives.el), rest = h('div', { class: 'sc-pr-more', hidden: true }, field('Match length', mins.el), livesF, dronesF, skillF);
    const start = button('Start', { id: 'btnPracticeStart', cls: 'sc-primary', tail: 'arrow', on: () => startSolo(st, opener) });
    start.setAttribute('data-autofocus', '');
    function sync() {
      const horde = st.mode === 'horde';
      dronesF.hidden = horde; skillF.hidden = horde; livesF.hidden = !livesMatter(st.mode); modes.lives(livesMatter(st.mode) && st.lives === 1);
    }
    add(body, [h('div', { class: 'sc-pr-modes' }, modes.el), world ? field('Where do you play?', world.el) : null, rest]);
    add(foot, [moreButton('btnPracticeMore', rest), h('span', { class: 'sc-foot-text' }), start]);
    sync();
  }, opener);
}

// ---------------------------------------------------------------- settings
const pct = (v) => Math.round(v * 100) + '%', mult = (v) => v.toFixed(2) + '×';
/** A mouse or a gamepad is here: only then its settings are. A phone in the hand has neither. */
function hasMouse() {
  try { if (window.matchMedia && window.matchMedia('(any-pointer: fine)').matches) return true; } catch (e) { /* old browser */ }
  try { return !!navigator.getGamepads && [...navigator.getGamepads()].some(Boolean); } catch (e) { return false; }
}
const canShake = () => typeof navigator.vibrate === 'function';
const CFG_GROUPS = [
  { id: 'controls', title: 'Controls', items: [
    { k: 'cross', type: 'cross', label: 'Crosshair', hint: 'Style, colour and size.' },
    { k: 'scopeTap', type: 'toggle', label: 'Tap to scope', hint: 'Off: hold to scope. On: tap to scope, tap again to step on or lower it.' },
    { k: 'flick', type: 'toggle', label: 'Flick to reload', hint: 'Snap the phone down to reload.' },
    { k: 'lefty', type: 'toggle', label: 'Left-handed', hint: 'Fire on the left, Scope on the right.' },
    { k: 'aimAssist', type: 'toggle', label: 'Aim assist', hint: 'Bots only, never on people.' },
  ] },
  { id: 'sound', title: 'Sound', items: [
    { k: 'vol', type: 'range', label: 'Volume', min: 0, max: 1, step: 0.05, fmt: pct },
    { k: 'sfx', type: 'range', label: 'Effects', min: 0, max: 1, step: 0.05, fmt: pct },
    { k: 'voice', type: 'range', label: 'Announcer', min: 0, max: 1, step: 0.05, fmt: pct },
    { k: 'music', type: 'range', label: 'Music', min: 0, max: 1, step: 0.05, fmt: pct },
    { k: 'ears', type: 'seg', label: 'You listen with', options: [{ v: 'phone', label: 'Phone' }, { v: 'headphones', label: 'Headphones' }], hint: 'Headphones: you hear what is in front, behind and above.' },
    { k: 'haptics', type: 'toggle', label: 'Vibration', when: canShake },
  ] },
  { id: 'picture', title: 'Picture', items: [
    { k: 'quality', type: 'seg', label: 'Quality', options: [{ v: 'auto', label: 'Auto' }, { v: 'low', label: 'Low' }, { v: 'high', label: 'High' }], hint: 'Auto lowers detail when the picture slows down.' },
    { k: 'radar', type: 'toggle', label: 'Radar', hint: 'A small map of the players around you.' },
  ] },
  { id: 'place', title: 'Real world', items: [
    { k: 'arSpace', type: 'seg', label: 'Play space', options: SPACE_IDS.map((id) => ({ v: id, label: SPACES[id].name })), hint: 'How far away bots and zones appear.' },
    { k: 'cover', type: 'cover', label: 'Real cover' },
    { k: 'arFov', type: 'range', label: 'Camera field of view', min: 45, max: 90, step: 1, fmt: (v) => Math.round(v) + '°', hint: 'Change it when marks slide off real players as you turn.' },
  ] },
  { id: 'more', title: 'More', items: [
    { k: 'controls', type: 'seg', label: 'Buttons', options: [{ v: 'simple', label: 'Simple' }, { v: 'pro', label: 'Pro' }], hint: 'Pro adds five more gadgets, paid for with energy.' },
    { k: 'nade', type: 'toggle', label: 'Grenade button' },
    { k: 'sens', type: 'range', label: 'Look sensitivity', min: 0.3, max: 2.5, step: 0.05, fmt: mult, hint: 'Mouse and gamepad.', when: hasMouse },
    { k: 'adsSens', type: 'range', label: 'Scope sensitivity', min: 0.2, max: 1.2, step: 0.05, fmt: mult, hint: 'Mouse and gamepad, while you scope.', when: hasMouse },
    { k: 'invertY', type: 'toggle', label: 'Invert vertical look', when: hasMouse },
  ] },
];
const CFG_HIDDEN = new Set(['arSafety', 'named']);             // notes the game keeps for itself, not choices
/** Any number or switch added to DEFAULT_CFG later still gets a control, under More. */
function cfgGroups() {
  const known = new Set(CFG_HIDDEN);
  for (const g of CFG_GROUPS) for (const it of g.items) known.add(it.k);
  const extra = Object.keys(DEFAULT_CFG).filter((k) => !known.has(k) && /^(boolean|number)$/.test(typeof DEFAULT_CFG[k])).map((k) => (typeof DEFAULT_CFG[k] === 'boolean'
    ? { k, type: 'toggle', label: k } : { k, type: 'range', label: k, min: 0, max: Math.max(1, DEFAULT_CFG[k] * 2), step: 0.05, fmt: (v) => String(Math.round(v * 100) / 100) }));
  return CFG_GROUPS.map((g) => ({ id: g.id, title: g.title, items: g.items.filter((it) => it.k in DEFAULT_CFG && (!it.when || it.when())).concat(g.id === 'more' ? extra : []) }));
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
  const el = h('button', { type: 'button', class: 'sc-toggle cr-open', id: 'btnCheck' }, h('span', { class: 'sc-toggle-t' }, h('b', { text: 'Phone check' }), h('small', { text: 'Uses the camera for 20 seconds. Loads up to 14 MB the first time. Nothing is sent.' })), icon('arrow'));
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
/** Settings: the groups on the left, one of them open on the right, every choice kept at once. */
function openSettings(opener) {
  openModal('settings', 'Settings', (body, foot, m) => {
    const controls = [], groups = cfgGroups(), tabs = h('div', { class: 'sc-tabs', role: 'tablist', 'aria-label': 'Settings', 'aria-orientation': 'vertical' }), panes = h('div', { class: 'sc-panes' });
    const show = (id, focus) => {
      S.cfgTab = id;
      for (const t of tabs.children) { const on = t.dataset.tab === id; t.setAttribute('aria-selected', on ? 'true' : 'false'); t.tabIndex = on ? 0 : -1; if (on && focus) t.focus({ preventScroll: true }); }
      for (const p of panes.children) p.hidden = p.dataset.tab !== id;
      panes.scrollTop = 0;
    };
    for (const g of groups) {
      const tab = h('button', { type: 'button', class: 'sc-tab', role: 'tab', id: 'cfgTab-' + g.id, 'data-tab': g.id, 'aria-controls': 'cfgPane-' + g.id, text: g.title, onclick: () => show(g.id) });
      const box = h('section', { class: 'sc-group', role: 'tabpanel', id: 'cfgPane-' + g.id, 'data-tab': g.id, 'aria-labelledby': 'cfgTab-' + g.id });
      for (const it of g.items) { const c = cfgControl(it); controls.push(c); box.append(c.el); if (it.k === 'cover') m.cover = c; }
      if (g.id === 'place' && G.phase === 'home') box.append(checkRow());
      if (g.id === 'more') {
        if (G.phase === 'home' && Move.apple()) box.append(moveRow());
        box.append(h('div', { class: 'sc-cfg-end' }, h('span', { class: 'sc-version sc-hint', text: 'Prism Tag v' + VERSION }),
          button('Reset to defaults', { id: 'btnCfgReset', on: () => { for (const k in DEFAULT_CFG) if (JSON.stringify(G.cfg[k]) !== JSON.stringify(DEFAULT_CFG[k])) setCfg(G, k, copyOf(DEFAULT_CFG[k])); m.sync(); } })));
      }
      tabs.append(tab); panes.append(box);
    }
    tabs.addEventListener('keydown', (e) => {
      const d = e.key === 'ArrowDown' || e.key === 'ArrowRight' ? 1 : e.key === 'ArrowUp' || e.key === 'ArrowLeft' ? -1 : 0; if (!d) return;
      e.preventDefault(); const i = groups.findIndex((g) => g.id === S.cfgTab); show(groups[(i + d + groups.length) % groups.length].id, true);
    });
    add(body, [tabs, panes]);
    show(groups.some((g) => g.id === S.cfgTab) ? S.cfgTab : 'controls');
    m.sync = () => { for (const c of controls) c.set(G.cfg[c.k]); };
  }, opener);
}

// ---------------------------------------------------------------- how to play
function gadgetLine(g) {
  switch (g.id) {
    case 'shield': return 'Absorbs ' + g.absorb + ' damage for ' + g.dur + ' seconds.';
    case 'flash': return 'Blinds anyone within ' + g.radius + ' m who can see it.';
    case 'nade': return 'Lands where you aim, up to ' + g.range + ' m.';
    case 'rocket': return 'Flies straight along your aim.';
    case 'turret': return 'Guards a spot for ' + g.life + ' seconds.';
    case 'strike': return 'Mark a spot. After ' + g.warn + ' seconds, ' + g.blasts + ' blasts land.';
    default: return '';
  }
}
/** Four pictures and a line under each: all it takes to play. The rest is folded away under its heading. */
function openHowTo(opener) {
  openModal('howto', 'How to play', (body) => {
    const bullets = (list) => h('ul', { class: 'sc-list' }, list.map((t) => h('li', { text: t })));
    const rows = (list) => h('dl', { class: 'sc-keys' }, list.map(([k, v]) => [h('dt', { text: k }), h('dd', { text: v })]));
    const fold = (title, ...kids) => h('details', { class: 'sc-fold' }, h('summary', {}, h('span', { text: title }), icon('arrow')), h('div', { class: 'sc-fold-b' }, kids));
    const lefty = !!G.cfg.lefty, dot = h('i', { class: 'sc-hw-dot' });
    const step = (pic, over, head, text) => h('li', { class: 'sc-hw' }, h('div', { class: 'sc-hw-p' + (lefty ? ' sc-lefty' : ''), 'aria-hidden': 'true' }, modePic(h, pic), over), h('b', { text: head }), h('span', { text }));
    const ring = (cls, word) => h('i', { class: 'sc-hw-ring ' + cls }, h('b', { text: word }));
    const arrows = (d) => svg('0 0 80 50', 'sc-hw-arrow', [['path', { d }]]);
    add(body, [
      h('ol', { class: 'sc-hws' },
        step('ffa', [dot, arrows('M27 25H11M16 19l-6 6 6 6M53 25h16M64 19l6 6-6 6')], 'Aim', 'Move the phone. Turn all the way round.'),
        step('team', ring('sc-hw-fire', 'Fire'), 'Fire', (lefty ? 'Left' : 'Right') + ' thumb. Hold to keep firing.'),
        step('horde', ring('sc-hw-scope', 'Scope'), 'Scope', G.cfg.scopeTap ? (lefty ? 'Right' : 'Left') + ' thumb. Tap in, tap out.' : (lefty ? 'Right' : 'Left') + ' thumb. Hold to look closer.'),
        step('zone', arrows('M40 8v30M32 30l8 9 8-9'), 'Reload', 'Snap the phone down, or tap Reload.')),
      h('div', { class: 'sc-folds' },
        fold('In the real world', bullets(['Pick an open space, well away from roads.', 'Stop walking before you look at the screen.', 'Daylight is best. At night, play near a lamp.', 'A tag on a person counts when your camera sees them in your sights.'])),
        fold('Cover and health', bullets(['Real walls, sofas and trees are your cover. With Real cover on (Settings), bots hide behind them too.', 'At the start, point the phone at the floor and turn slowly.', 'Out of fire for ' + RULES.regenDelay + ' seconds, your health grows back. Not in the final minute, except in Last Stand.', 'Out of health, you are back after ' + RULES.respawn + ' seconds.', 'No shield when you come back: you can be hit at once, so come back behind cover.'])),
        fold('Modes', rows(MODE_IDS.map((id) => [MODES[id].name, MODES[id].desc])), bullets(['One life: tagged out means out until the round ends. Shots do half damage.', 'On the range, step on the spot to walk the way you look.'])),
        fold('Bosses and upgrades', bullets(['In Last Stand every ' + (NTH[BOSS_EVERY] || BOSS_EVERY + 'th') + ' wave brings a boss. Aim for the head.', 'Beat it and three upgrades appear. Tag one to take it for the whole squad.', 'Playing alone and out of lives? Once a run you can carry on for ' + num(CHANCE_COST) + ' cash.']), rows(PERK_IDS.map((id) => [PERKS[id].name, PERKS[id].text]))),
        fold('Weapons, cash and the shop', bullets(['Tap a weapon under the ammo count to switch. Hold it to look it over.', 'Sniper scopes have two steps: slide your thumb up on Scope for the second.', 'The blade: Fire swings fast, Scope swings hard. In the real world it only hits bots.', 'Every match pays cash. Wins, tags and playing with friends pay more.', 'Try any weapon on the range before you buy it.', 'Come back every day for a free reward and three tasks.'])),
        fold('Grenade and gadgets', bullets(['The grenade lands where you aim. Its number is how many you have ready.', 'Pro buttons (Settings, More) add five gadgets. They cost energy, which grows while you play.']), rows(GADGET_IDS.map((id) => [GADGETS[id].name, gadgetLine(GADGETS[id])]))),
        hasMouse() ? fold('Keyboard and mouse', rows([
          ['Move', 'W A S D or the arrow keys'], ['Look', 'Mouse. Click the view to capture it.'], ['Fire', 'Left mouse button'], ['Aim', 'Hold the right mouse button'],
          ['Scope steps', 'Mouse wheel while you aim'], ['Reload', 'R'], ['Weapon 1, 2, blade', '1, 2, 3'], ['Last one used', 'Q'], ['Inspect', 'F'], ['Grenade', 'G'], ['Gadgets (Pro)', '4 to 9'], ['Scoreboard', 'Hold Tab'], ['Pause', 'Esc or P'],
        ]), h('p', { class: 'sc-hint', text: 'A gamepad works too: sticks to move and look, triggers to aim and fire, Y to switch.' })) : null),
      room() && room().notice ? h('p', { class: 'sc-hint' }, h('a', { id: 'lnkNotice', href: room().notice, target: '_blank', rel: 'noopener noreferrer', text: 'Open-source licences' })) : null,
    ]);
  }, opener);
}

// ---------------------------------------------------------------- lobby
const HITS = [
  { v: 'both', label: 'Camera and location', why: 'Best outdoors.' },
  { v: 'cam', label: 'Camera', why: 'Best indoors, or for two.' },
  { v: 'gps', label: 'Location', why: 'When the camera struggles.' },
];
const FAIR_WHY = ['Upgrades and boosts count.', 'Stock weapons, no boosts.'];
const NET_TEXT = { connecting: 'Connecting…', open: 'Connected', reconnecting: 'Reconnecting…', lost: 'Connection lost', hostbye: 'Host left', closed: 'Offline', idle: '' };
const isHost = () => G.role !== 'guest';
/** What a tag needs: the location only where it decides something (host.js, needFix). In a room it never does, so there no phone is asked for it. */
const needsPlace = (set) => set.hit !== 'cam' || set.mode === 'zone', placeOnly = (set) => set.hit === 'gps' || set.mode === 'zone';      // it helps; nothing goes without it
const people = () => ((G.lobby && G.lobby.players) || []).filter((p) => !p.bot);
const hostName = () => { const p = people().find((q) => q.host); return (p && p.name) || 'your friend'; };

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

/** One screen: how friends get in (the host) or how I get ready (a friend) on the left, who is in on the right, what is
 *  played in one line under them, and one gold button: Send link until somebody is there, then Start. */
function buildLobby() {
  askStill();
  const host = isHost(), P = {};
  P.code = h(host ? 'div' : 'b', { id: 'lobbyCode', class: 'sc-code sc-mono' }); P.net = h('span', { class: 'sc-net', role: 'status' });
  P.arList = h('ul', { class: 'sc-checks' }); P.arErr = h('div', { class: 'sc-ar-errs', role: 'alert' }); P.floor = makeFloorAsk(h);
  P.arBtn = button('I am ready', { id: 'btnPrepAR', k: 'prep', cls: (host ? '' : 'sc-primary ') + 'sc-go', on: () => (G.set.world === 'ar' ? safetyFirst(host ? hostAR : prepAR, P.arBtn) : prepAR()) });
  P.arTips = h('ul', { class: 'sc-tips', hidden: true }, [['dot', 'Put the dot on a friend.'], ['hold', 'Keep Fire pressed.'], ['hide', 'Hide behind real things.']].map(([k, t]) => h('li', {}, sign(k), h('span', { text: t }))));      // the only quiet minute the group has (SPEC 15.9)
  P.arHead = h('h2', { class: 'sc-h', text: 'Your phone' }); P.arLine = h('p', { class: 'sc-hint', role: 'status' });
  P.ar = h('section', { class: 'sc-plate sc-lb-ar', 'aria-label': 'Your phone', hidden: host }, host ? null : P.arHead, P.arLine, P.arErr, P.arList, P.arBtn, P.arTips, P.floor.el);
  let left;
  if (host) {
    P.qrCanvas = h('canvas', { class: 'sc-qr-c' });
    P.qr = h('button', { type: 'button', class: 'sc-qr', 'data-k': 'qr', 'aria-label': 'Show a large square to scan' }, P.qrCanvas);
    P.qr.addEventListener('click', () => openQr(P.qr));
    P.copy = button('Copy link', { icon: 'copy', k: 'copy', id: 'btnCopy', snd: 'off', cls: navigator.share ? '' : 'sc-go', on: copyLink });
    P.share = navigator.share ? button('Send link', { icon: 'share', k: 'share', id: 'btnShare', cls: 'sc-go', on: shareLink }) : null;
    P.link = h('input', { class: 'sc-in sc-link sc-mono', id: 'inviteLink', type: 'text', readonly: true, 'aria-label': 'Invite link', hidden: true });
    P.linkNote = h('p', { class: 'sc-hint', role: 'status' });
    left = h('section', { class: 'sc-plate sc-lb-code', 'aria-label': 'Invite' },
      h('div', { class: 'sc-lb-coderow' }, h('div', { class: 'sc-lb-codecol' }, h('h2', { class: 'sc-h', text: 'Match code' }), P.code, P.net), P.qr),
      h('div', { class: 'sc-lb-send' }, P.share, P.copy), P.link, P.linkNote);
  }
  P.count = h('span', { class: 'sc-mono sc-count' }); P.list = h('div', { class: 'sc-plist' });
  P.roll = button('Roll call', { id: 'btnRoll', k: 'roll', cls: 'sc-lb-roll', on: () => rollAgain(P.roll) });
  const players = h('section', { class: 'sc-plate sc-lb-players', 'aria-label': 'Players' }, h('div', { class: 'sc-lb-head' }, h('h2', { class: 'sc-h', text: 'Players' }), host ? null : h('span', { class: 'sc-lb-in' }, 'Match ', P.code), host ? null : P.net, P.roll, P.count), P.list);
  // what is played, in one line; the host changes it, a friend reads it, one step deeper
  P.pic = h('span', { class: 'sc-lb-pic' }); P.what = h('b'); P.how = h('small');
  P.match = h('button', { type: 'button', class: 'sc-lb-match', id: 'btnMatch', 'data-k': 'match' }, P.pic, h('span', { class: 'sc-lb-mt' }, P.what, P.how), h('span', { class: 'sc-lb-change' }, h('span', { text: host ? 'Change' : 'Rules' }), icon('arrow')));
  P.match.addEventListener('click', () => (isHost() ? openMatch(P.match) : openRules(P.match)));

  P.leave = button('Leave', { id: 'btnLeave', cls: 'sc-danger', k: 'leave', snd: 'ui_back' });
  twoTap(P.leave, { idle: () => 'Leave', armed: () => (isHost() ? 'Tap again to close the game' : 'Tap again to leave'), go: () => Flow.leave() });
  P.why = h('p', { class: 'sc-why', id: 'startWhy', role: 'status' }); P.load = makeLoadLine(h);
  P.start = host ? button('Start match', { id: 'btnStart', k: 'start', tail: 'arrow', on: startMatch }) : null;
  P.full = !host && fullscreenCan() ? button('Full screen', { id: 'btnFull', k: 'full', icon: 'expand', on: goFull }) : null;
  const foot = h('footer', { class: 'sc-lb-foot' }, P.leave, P.load.el, P.why, P.full, P.start);

  if (host && BOT_LEVELS[G.set.botLevel]) S.botSkill = G.set.botLevel;
  S.parts = P; S.sig = {}; S.arErrors = []; S.arAsked = false; S.arBusy = false; S.arAt = 0; S.arLate = false; S.arFor = ''; S.sent = false; S.sentAt = 0; S.seen = null; S.set = null; S.startAsked = false;
  return h('section', { class: 'sc-screen sc-lobby' + (host ? ' sc-as-host' : ' sc-as-guest'), 'aria-label': 'Lobby' },
    h('div', { class: 'sc-lb-body' }, h('div', { class: 'sc-lb-col sc-lb-a' }, left, P.ar), h('div', { class: 'sc-lb-col sc-lb-b' }, players), P.match), foot);
}
/** What this host picked is the start of their next lobby; what they never touched keeps Flow's start values. */
function rememberHostSet(key) { Store.set('hostSet', { ...(Store.get('hostSet', null) || {}), [key]: G.set[key] }); }
/** The host's answer comes back through G.set; the open sheet is painted from it, also when a change was refused. */
const setHost = (key) => (v) => { Flow.setOption(key, v); setTimeout(() => { if (['mode', 'mins', 'lives', 'space'].includes(key)) rememberHostSet(key); if (S.modal && S.modal.name === 'match') S.modal.sync(); }, 700); };
/** Where they play says how a tag is checked: by the camera in a room, by camera and location outdoors, unless the host chose that himself. */
function setPlace(v) {
  if (v === 'sim') { setHost('world')('sim'); return; }
  if (G.set.world !== 'ar') setHost('world')('ar');
  setHost('space')(v);
  if (!S.hitPicked) setHost('hit')(v === 'room' ? 'cam' : 'both');
}
function openMatch(opener) {
  openModal('match', 'Match', (body, foot, m) => {
    const set = G.set, sup = support(), can = !!(sup.secure && sup.camera && sup.motion && sup.gps);
    const modes = modeCards({ k: 'lmode', id: 'lbMode', value: set.mode, onpick: setHost('mode'), order: ['team', 'ffa', 'zone', 'horde'] });
    const world = placeSeg({ k: 'lworld', id: 'lbWorld', value: placeOf(set), onpick: setPlace }), worldNote = hintEl('');
    const lives = seg({ label: 'Lives', k: 'llives', id: 'lbLives', value: set.lives === 1 ? 1 : 0, onpick: setHost('lives'), options: LIVES }), livesF = field('Lives', lives.el);
    const mins = seg({ label: 'Match length', k: 'lmins', id: 'lbMins', cls: 'sc-digits', value: set.mins, onpick: setHost('mins'), options: MINUTES.map((n) => ({ v: n, label: n + ' min' })) });
    const skill = seg({ label: 'Bot skill', k: 'lskill', id: 'lbSkill', value: S.botSkill, onpick: (v) => { S.botSkill = v; Flow.setOption('botLevel', v); }, options: [1, 2, 3].map((n) => ({ v: n, label: BOT_LEVELS[n].name })) }), skillF = field('Bot skill', skill.el);
    const hit = seg({ label: 'Tag check', k: 'lhit', id: 'lbHit', cls: 'sc-hits', value: set.hit, onpick: (v) => { S.hitPicked = true; setHost('hit')(v); }, options: HITS.map((x) => ({ v: x.v, label: x.label, sub: x.why })) }), hitF = field('Tag check', hit.el);
    const fair = toggle({ id: 'lbFair', label: 'Fair play', hint: FAIR_WHY[1], value: !!set.fair, onchange: setHost('fair') });
    const rest = h('div', { class: 'sc-pr-more', hidden: true }, livesF, field('Match length', mins.el), skillF, fair.el, hitF);
    const ok = button('Done', { id: 'btnMatchOk', cls: 'sc-primary', on: () => closeModal() }); ok.setAttribute('data-autofocus', '');
    add(body, [h('div', { class: 'sc-pr-modes' }, modes.el), field('Where do you play?', world.el, worldNote), rest]);
    add(foot, [moreButton('btnMatchMore', rest), h('span', { class: 'sc-foot-text' }), ok]);
    m.sync = () => {
      const now = G.set, ar = now.world === 'ar';
      modes.set(now.mode); modes.lives(livesMatter(now.mode) && now.lives === 1); world.set(placeOf(now)); lives.set(now.lives === 1 ? 1 : 0); mins.set(now.mins); skill.set(S.botSkill); hit.set(now.hit); fair.set(!!now.fair);
      livesF.hidden = !livesMatter(now.mode); skillF.hidden = now.mode === 'horde'; hitF.hidden = !ar;
      if (!can && !ar) for (const id of SPACE_IDS) world.off(id, true);
      worldNote.textContent = !can && !ar ? 'The other places need a phone with camera, motion sensors and location.' : ar ? 'Everyone in the same place.' : 'Everyone on their own range, from anywhere.';
    };
    m.sync();
  }, opener);
}
/** A friend reads what the host chose. */
function openRules(opener) {
  openModal('rules', 'Rules', (body, foot, m) => { m.sync = () => swapKids(body, [setupSummary()]); m.sync(); }, opener);
}

function paintCode() {
  const P = S.parts, code = G.net.code || '';
  P.code.textContent = code || '····';
  P.code.setAttribute('aria-label', code ? 'Match code ' + code.split('').join(' ') : 'Match code');
  if (!isHost()) return;
  const ok = !!code && drawQr(P.qrCanvas, inviteUrl(), View.h < 400 ? 96 : 132);
  P.qr.hidden = !ok; P.copy.disabled = !code; if (P.share) P.share.disabled = !code;
  P.link.hidden = true; P.linkNote.textContent = '';
}
/** Ready, or what is still to come: the camera, and the location only where it decides something. */
function readyWord(p, o) {
  const mine = p.id === G.meId, cam = (mine && G.pose.camera) || p.cam;                                  // true, false, or null: not said
  if (cam !== false && (mine ? G.pose.vision : p.find) === 'loading') return ['Getting ready', 2];        // what finds people in its picture is still coming in
  if (cam && (p.aim === false || (mine && S.arAsked && !S.arBusy)) && !(mine && G.pose.ok)) return ['Cannot aim yet', 1];      // it has a picture and does not feel its own motion
  if (cam !== false && (o.place ? p.fix : cam || p.fix)) return ['Ready', 0];
  if (cam && o.place && !placeOnly(G.set) && G.lobby.canStart) return ['No location', 1];      // the game no longer waits for it
  if (p.host && !(mine && S.startAsked)) return ['Host', 0];                                            // the host's phone is asked on Start: nothing is wrong with it before
  return cam === false && (!mine || S.arAsked) ? ['No camera', 1] : ['Getting ready', 2];
}
function playerRow(p, o) {
  const mine = p.id === G.meId, unnamed = mine && !plainName(p.name), bits = [];
  if (mine) bits.push('You');
  const [word, wait] = o.ar && !p.bot ? readyWord(p, o) : ['', 0];
  if (p.host && word !== 'Host') bits.push('Host');
  if (p.bot) bits.push(typeof p.bot === 'number' && BOT_LEVELS[p.bot] ? 'Bot · ' + BOT_LEVELS[p.bot].name : 'Bot');
  if (word) { if (wait && mine) bits.length = 0; bits.push(word); }      // his own row is the light one: what is wrong needs the room more than "You"
  if (!o.ar && !p.bot && !mine && p.level) bits.push('Level ' + p.level);
  const all = bits.join(', '); if (bits.length > 2) bits.shift();                                     // "You · Host · Ready" is too long for a narrow phone, and the light row with the pen is mine anyway
  const team = p.team === 1 || p.team === 2 ? p.team : 0;
  const row = h('div', { class: 'sc-prow' + (mine ? ' sc-me' : '') + (p.bot ? ' sc-drone' : '') + (wait === 1 ? ' sc-nofix' : '') + (word === 'Ready' ? ' sc-ok' : '') + (S.fresh && S.fresh.has(p.id) ? ' sc-new' : ''), 'data-pid': p.id },
    mine ? h('button', { type: 'button', class: 'sc-prow-t sc-prow-me', 'data-k': 'name', 'aria-label': (unnamed ? 'Set your name' : 'Change your name') + '. ' + (p.name || 'Player') + ', ' + all }, h('b', { text: p.name || 'Player' }), h('small', { text: bits.join(' · ') }), icon('pen'))
      : h('span', { class: 'sc-prow-t' }, h('b', { text: p.name || 'Player' }), h('small', { text: bits.join(' · ') })));
  row.style.setProperty('--tc', o.teams && team ? TEAM[team].hex : 'var(--dim)');
  const act = (k, label, name, on) => { const b = h('button', { type: 'button', class: 'sc-prow-x', 'data-k': k, 'aria-label': label, 'data-snd': k.startsWith('rm') ? 'ui_back' : null }, icon(name)); b.addEventListener('click', on); row.append(b); return b; };
  if (mine) {
    row.firstChild.addEventListener('click', (e) => openName(e.currentTarget));
    if (o.teams) { const to = team === 1 ? 2 : 1; act('p:' + p.id, 'Switch to ' + TEAM[to].name, 'swap', () => Flow.setTeam(to)).classList.add('sc-prow-swap'); }
  } else if (p.bot && o.host) act('rm:' + p.id, 'Remove ' + (p.name || 'bot'), 'close', () => Flow.removeBot(p.id));
  return row;
}
/** My name, from the lobby: the friends see it at once. Or (then) once a phone, before the first game is made: with friends in one room "who is that" has to have an answer. */
function openName(opener, then) {
  openModal('name', 'What should friends call you?', (body, foot) => {
    const f = nameField('Your name', { own: true, placeholder: 'Your name' }), save = () => { saveName(f.input.value); if (!G.cfg.named) setCfg(G, 'named', true); closeModal(); if (then) { then(); return; } try { ctx.mods.Net.send(ctx.mods.Client.hello()); } catch (e) { /* no line right now: it goes along with the next one */ } };
    f.input.setAttribute('data-autofocus', ''); f.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.stopPropagation(); save(); } });
    body.append(f.el, button(then ? 'Continue' : 'Save', { id: 'btnNameOk', cls: 'sc-primary', tail: then ? 'arrow' : null, on: save }));
  }, opener);
}
/** Three people or more in the real world: whoever starts the match points the phone at each of the others once, and all phones know who is who by what they wear (ui/roll.js). Who was skipped is not asked for again; the button in
 *  the lobby, on every phone, holds it at any time, also again when somebody has changed. */
const inLobby = () => G.phase === 'lobby' && rollMatters(G.set, 'lobby', people().length);
const others = () => people().filter((p) => p.id !== G.meId).map((p) => ({ id: p.id, name: p.name || 'Player' }));
const finds = () => G.pose.vision === 'on' || G.pose.vision === 'loading';
/** How well do the phones know us? One short line under Start, when there is nothing of more weight to say. */
const howKnown = () => { if (!inLobby()) return ''; const t = Cloth.twins(), u = unknown(); return t ? twinsLine(t, G.lobby.players || []) : knownLine({ left: u.length, asks: u.filter((p) => !S.noRoll.has(p.id)).length, host: isHost(), finds: !G.pose.camera || finds(), who: mayCall() }); };
/** On the phone of a friend: whoever starts may point his phone at me first. */
const mayCall = () => { const p = people().find((q) => q.host); return p && p.id !== G.meId && p.cam !== false && p.find !== 'failed' ? hostName() : ''; };
const unknown = () => others().filter((p) => !Cloth.knows(p.id));
function holdRoll(list, opener, done) {
  const at = G.phase; openRoll({ h, button, openModal, closeModal, sfx, buzz }, { people: list, opener, here: () => (G.phase === at ? others() : null), tell: (m) => { try { ctx.mods.Client.wore(m); } catch (e) { /* no line right now: it is said again when there is one */ } },
    done: (skipped, off) => { if (skipped && !off) for (const p of unknown()) S.noRoll.add(p.id); if (S.screen === 'lobby' && G.phase === at) { S.sig = {}; syncLobby(); } if (done && !off) done(); } });
}
function rollAgain(opener) { safetyFirst(async () => { if (!G.pose.camera || !G.pose.ok) await prepAR(); if (S.screen !== 'lobby' || S.modal) return; if (!G.pose.camera || !finds()) { toast(G.pose.camera ? 'This phone cannot find people in the picture.' : 'The camera has to be on for that.', 'warn'); return; } const u = unknown(); holdRoll(u.length ? u : others(), opener); }, opener); }
/** Before the match starts, and before the next round (that one does not go through the lobby: somebody may have come in meanwhile): whoever is not known yet. */
function rollFirst(then, opener = S.parts.start) { const u = rollMatters(G.set, G.phase, others().length + 1) && G.pose.camera && G.pose.ok && finds() ? unknown().filter((p) => !S.noRoll.has(p.id)) : []; if (u.length) holdRoll(u, opener, then); else then(); }
function paintPlayers() {
  const P = S.parts, list = (G.lobby && G.lobby.players) || [], teams = hasTeams(G.set.mode) && !(list.length < 3 && people().length === list.length), host = isHost();      // one or two friends and no bot: a duel, no team columns
  const o = { teams, ar: G.set.world === 'ar', host, place: needsPlace(G.set) && (G.set.hit === 'gps' || G.set.mode === 'zone' || people().length > 2) };
  const ids = new Set(list.map((p) => p.id));
  S.fresh = S.seen ? new Set(list.filter((p) => !p.bot && p.id !== G.meId && !S.seen.has(p.id)).map((p) => p.id)) : null;
  if (S.fresh && S.fresh.size) buzz([20, 60, 20]);                      // the bell is the sound engine's own (friend_in, from the list of players)
  const set = new Set(o.ar ? list.filter((p) => !p.bot && p.id !== G.meId && readyWord(p, o)[0] === 'Ready').map((p) => p.id) : []);
  if (S.set && [...set].some((id) => !S.set.has(id) && S.seen && S.seen.has(id))) { sfx('friend_ready'); buzz(25); }
  S.set = set; S.seen = ids;
  P.count.textContent = list.length + ' of ' + RULES.maxPlayers; P.roll.hidden = !inLobby();
  const more = host && G.set.mode !== 'horde' && list.length < RULES.maxPlayers, alone = host && people().length < 2;
  P.list.className = 'sc-plist' + (teams ? ' sc-teams' : '') + (list.length + (alone ? 1 : 0) + (more ? 1 : 0) > 4 ? ' sc-many' : list.length + (alone ? 1 : 0) + (more ? 1 : 0) < 4 ? ' sc-few' : '');
  if (!list.length) { swapKids(P.list, [h('p', { class: 'sc-hint', text: 'One moment…' })]); return; }
  // the open seat: whom we are waiting for, and beside it a bot for those who do not want to wait
  const seat = alone ? h('div', { class: 'sc-prow sc-seat' + (S.sent ? ' sc-wait' : '') }, h('span', { class: 'sc-prow-t' }, h('b', { text: 'Your friend' }), h('small', { text: S.sent ? 'Waiting for your friend…' : 'Send the link' }))) : null;
  P.addBot = null;
  if (more) P.addBot = button('Add bot', { id: 'btnAddBot', k: 'addbot', icon: 'plus', cls: 'sc-lb-bot', on: () => Flow.addBot(S.botSkill) });
  const fit = () => { for (const b of P.list.querySelectorAll('.sc-prow-t b')) fitText(b, 11); };                       // a long name is written smaller before it is cut
  if (!teams) { swapKids(P.list, [list.map((p) => playerRow(p, o)), list.length + (more ? 1 : 0) < RULES.maxPlayers ? seat : null, P.addBot]); fit(); return; }
  const mineT = ((list.find((p) => p.id === G.meId) || {}).team) === 2 ? 2 : 1, size = (t) => list.filter((p) => p.team === t).length, next = size(3 - mineT) <= size(mineT) ? 3 - mineT : mineT;      // the smaller team gets the next one
  const col = (t) => {
    const mine = list.filter((p) => p.team === t), box = h('div', { class: 'sc-tcol sc-t' + t }, h('div', { class: 'sc-tcol-h' }, h('b', { text: TEAM[t].name })), mine.map((p) => playerRow(p, o)), t !== mineT && mine.length < 3 ? seat : null, t === next ? P.addBot : null);
    box.style.setProperty('--tc', TEAM[t].hex);
    return box;
  };
  const loose = list.filter((p) => p.team !== 1 && p.team !== 2);
  swapKids(P.list, [col(1), col(2), loose.length ? h('div', { class: 'sc-tcol sc-t0' }, loose.map((p) => playerRow(p, o))) : null]);
  fit();
}
function setupSummary() {
  const set = G.set, m = MODES[set.mode] || MODES.ffa, ar = set.world === 'ar', hit = HITS.find((x) => x.v === set.hit) || HITS[0], sp = SPACES[set.space] || SPACES.yard;
  const row = (k, v, why, id) => [h('dt', { text: k }), h('dd', { id }, h('b', { text: v }), why ? h('small', { text: why }) : null)];
  const foe = rival((G.lobby && G.lobby.players) || [], G.meId, set.mode);
  return h('dl', { class: 'sc-facts' }, foe ? row('Mode', 'You against ' + foe.name, duelFor(set)) : row('Mode', m.name, modeDesc(set)), livesMatter(set.mode) ? row('Lives', oneLife(set) ? 'One life' : 'Respawn', livesWhy(set), 'lbLivesNote') : null,
    row('Match length', set.mins + ' minutes'), row('Where', ar ? sp.name : 'Range', ar ? sp.hint + '.' : 'Everyone on their own range, from anywhere.', 'lbSpaceNote'),
    ar ? row('Tag check', hit.label, hit.why) : null, row('Fair play', set.fair ? 'On' : 'Off', FAIR_WHY[set.fair ? 1 : 0], 'lbFairNote'));
}
/** The line under the players: what is played. */
function paintMatch() {
  const P = S.parts, set = G.set, m = MODES[set.mode] || MODES.ffa, foe = rival((G.lobby && G.lobby.players) || [], G.meId, set.mode);
  P.what.textContent = foe ? 'You against ' + foe.name : m.name; fitText(P.what, 12);
  P.how.textContent = [livesMatter(set.mode) ? (oneLife(set) ? 'One life' : 'Respawn') : null, set.mins + ' min', set.world === 'ar' ? (SPACES[set.space] || SPACES.yard).name : 'Range', set.fair ? 'Fair play' : null].filter(Boolean).join(' · '); fitText(P.how, 11);
  if (P.pic.dataset.mode !== m.id) { P.pic.dataset.mode = m.id; P.pic.replaceChildren(modePic(h, m.id)); }
  if (S.modal && S.modal.sync && (S.modal.name === 'match' || S.modal.name === 'rules')) S.modal.sync();
}
function arChecks() {
  const p = G.pose || {}, sup = support(), place = needsPlace(G.set);
  const none = ['bad', 'Not on this device'];
  const must = placeOnly(G.set), cam = !sup.camera ? none : p.camera ? ['ok', 'On'] : ['wait', 'Off'];
  const mot = !sup.motion ? none : p.ok ? ['ok', 'On'] : ['wait', 'Off'];
  let loc = none;
  if (sup.gps) {
    const a = p.fix ? Math.round(p.fix.acc != null ? p.fix.acc : p.acc) : null;
    const refused = [p.err].concat(S.arErrors).some((t) => /location access was refused/i.test(t || ''));        // waiting will not help: say so
    loc = a == null ? (!must && (refused || S.arLate) ? ['warn', 'Off'] : refused ? ['bad', 'Refused'] : ['wait', S.arAsked ? 'Searching…' : 'Off'])      // where the camera does without it, a no is no mistake
      : a <= 20 ? ['ok', 'Good'] : ['warn', 'Rough: go into the open'];
  }
  const rows = [['Camera', cam], ['Motion', mot]]; if (place) rows.push(['Location', loc]);
  return { rows, on: cam[0] === 'ok' && mot[0] === 'ok', ready: cam[0] === 'ok' && mot[0] === 'ok' && (!place || loc[0] === 'ok' || loc[0] === 'warn'), rough: place && loc[0] === 'warn', secure: !!sup.secure };
}
/** This phone. A friend sees one gold button until it is ready and then that it is. The host sees it only where the game needs his place before he may start; all else Start asks, and a refusal is said on a card. */
function paintAR() {
  const P = S.parts, host = isHost(), ar = G.set.world === 'ar', aim = !ar && motionAimHere(), c = arChecks(), on = ar ? c.ready : !!(G.pose && G.pose.ok), wants = ar || aim;
  const errs = on ? [] : S.arErrors.filter((t) => placeOnly(G.set) || !/location/i.test(t));
  if (ar && !c.secure) errs.unshift('Open the game over https so the camera can work.');
  const pe = ar && G.pose && G.pose.err; if (pe && !errs.includes(pe) && (placeOnly(G.set) || !/location/i.test(pe))) errs.push(pe);
  const mustPlace = ar && placeOnly(G.set) && !(G.pose && G.pose.fix);
  P.ar.hidden = host && !(wants && !on && mustPlace); P.ar.closest('.sc-lobby').classList.toggle('sc-asking', host && !P.ar.hidden);
  if (P.ar.hidden) return;
  // the phone said no: what is missing stands in the headline, the one step that helps on this phone under it, and the button tries again
  const stuck = !host && wants && !on && S.arAsked && !S.arBusy && errs.length > 0, p = G.pose || {};
  const finds = ar && on && p.vision === 'loading';      // what finds people in its picture is still coming in: the same word as in his row
  P.ar.classList.toggle('is-done', on && !finds); P.ar.classList.toggle('is-stuck', stuck);
  if (!host) P.arHead.textContent = finds ? 'Getting ready' : !wants || on ? 'You are ready' : !stuck ? 'Get ready' : ar && !p.camera ? 'Your camera is off' : !p.ok ? 'Your phone cannot aim yet' : 'Your location is off';
  P.arLine.textContent = !wants || on ? (host ? '' : 'Waiting for ' + hostName() + ' to start.') : host ? 'Your location is needed here.' : ar ? 'Your camera shows your surroundings. The picture never leaves this phone.' : 'You aim by moving your phone.';
  P.arLine.hidden = !!errs.length;
  swapKids(P.arList, (ar ? c.rows : aim ? [['Motion', on ? ['ok', 'On'] : ['wait', 'Off']]] : []).map(([k, [state, text]]) => h('li', { class: 'sc-check sc-' + state }, h('i', { 'aria-hidden': 'true' }), h('b', { text: k }), h('span', { text }))));
  P.arList.hidden = on ? !c.rough : !S.arAsked;
  P.arTips.hidden = host || !on || !ar;
  P.arBtn.hidden = !wants || on; P.arBtn.disabled = S.arBusy; if (P.arStuck !== stuck) { P.arStuck = stuck; delete P.arBtn.dataset.idle; setLabel(P.arBtn, stuck ? 'Try again' : 'I am ready'); } setBusy(P.arBtn, S.arBusy ? 'Asking your phone…' : null);
  P.arBtn.classList.toggle('sc-primary', !host);
  swapKids(P.arErr, host ? [] : errs.map((t) => h('p', { text: stuck ? t.replace(/^[\w ]+ access was refused\. (?=\S)/, '') : t })));
}
/** The host's phone said no: the reasons on a card. */
const askHost = (o) => askRefused(S.arErrors.join('\n') || 'The camera could not be turned on. Check the permissions for this site and try again.', { again: true, ...o });
async function prepAR() {
  if (S.arBusy) return;
  S.arAsked = true; S.arBusy = true; S.arErrors = []; syncLobby();
  let res = null;
  try { res = await (G.set.world === 'ar' ? Flow.prepAR({ camera: true, motion: true, gps: needsPlace(G.set), vision: true }) : Flow.prepAR({ motion: true })); }
  catch (e) { res = { errors: [errText(e, 'The camera could not be turned on. Check the permissions for this site and try again.')] }; }
  S.arBusy = false; S.arAt = performance.now(); S.arErrors = Array.isArray(res && res.errors) ? res.errors.map(String) : [];
  if (S.screen === 'lobby') syncLobby();
}
/** The host's own "I am ready" (his place is needed): the same questions, a refusal on the card. */
async function hostAR() {
  await prepAR();
  if (S.screen === 'lobby' && S.arErrors.length && !arChecks().ready && await askHost({}) === 'again') hostAR();
}
/** A friend who said yes to the note on Join goes straight on: the phone's own questions come one after another. Once for the camera, and once more when the host
 *  moves the game to a place where the location counts. The host is asked the same as soon as his link is on its way or the first friend is in (SPEC 15.9), so that
 *  after Start nothing is asked any more: behind the note where he has not read it, or where the phone answers only inside a tap. */
function autoReady(inTap) {
  const host = isHost(), want = needsPlace(G.set) ? 'place' : 'camera';
  if (G.set.world !== 'ar' || S.arBusy || S.modal || S.arFor === want || S.arFor === 'place' || arChecks().ready) return;
  if (!host) { if (G.cfg.arSafety && S.inviteOff) { S.arFor = want; prepAR(); } return; }
  const tap = !G.pose.ok && Move.apple();                                 // an iPhone answers the motion question only inside a tap
  if (!canAR() || (inTap ? !G.cfg.arSafety : people().length < 2 && !(S.sent && performance.now() - S.sentAt > 1200))) return;
  S.arFor = want; if (inTap) { hostAR(); return; }
  let meant = false;                                                    // a tap meant for Start that the note got
  const b = S.parts.start, m = safetyFirst(() => (meant ? startMatch() : hostAR()), b, tap);
  if (m) m.stay = (e) => { const r = b.getBoundingClientRect(); if (!b.disabled && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) meant = true; };
}
/** Start: what this phone still needs is asked for here, then the match opens. A camera that was refused is said once; the next tap starts without it. */
function startMatch() {
  const go = () => { goFull(); rollFirst(() => Flow.start()); };
  if (G.set.world !== 'ar') { if (motionAimHere() && !(G.pose && G.pose.ok)) Flow.prepAR({ motion: true }); go(); return; }
  if (S.arBusy) return;                                                 // the phone is asking already: a second quick tap changes nothing
  safetyFirst(async () => {
    if (S.arBusy) return;
    if (arChecks().on || S.startAsked) { go(); return; }
    S.startAsked = true; goFull();
    for (let say = 'again'; say === 'again';) {
      setBusy(S.parts.start, 'Asking your phone…');
      await prepAR();
      if (S.screen !== 'lobby' || !S.parts.start) return;
      setBusy(S.parts.start, null);
      if (arChecks().on) { rollFirst(() => Flow.start()); return; }
      say = await askHost({ id: 'btnGoWithout', label: 'Start without it' });
      if (S.screen !== 'lobby') return;
      if (say === 'on') { Flow.start(); return; }
    }
  }, S.parts.start);
}
function paintFoot() {
  const P = S.parts, L = G.lobby || {}, list = L.players || [];
  if (P.start) {
    P.start.disabled = !L.canStart; P.start.classList.toggle('sc-primary', !!L.canStart);
    const gold = !L.canStart || people().length < 2 && !list.some((p) => p.bot);
    for (const b of [P.share, P.copy]) if (b && b.classList.contains('sc-go')) b.classList.toggle('sc-primary', gold);
    const dark = G.set.world === 'ar' && L.canStart ? list.filter((p) => !p.bot && p.cam === false && p.id !== G.meId) : [];      // would play without a picture
    const lame = G.set.world === 'ar' && L.canStart ? list.filter((p) => !p.bot && p.cam !== false && p.aim === false && p.id !== G.meId) : [];
    const astray = G.set.world === 'ar' && L.canStart && needsPlace(G.set) && people().length > 2 ? people().filter((p) => p.fix === false) : [];
    const late = /^Waiting for a location fix from (.+)\.$/.exec(L.why || '');
    P.why.textContent = dark.length ? (dark.length === 1 ? (dark[0].name || 'A player') + ' has no camera on.' : dark.length + ' players have no camera on.') + ' You can still start.'
      : lame.length ? (lame.length === 1 ? (lame[0].name || 'A player') + "'s phone" : lame.length + ' phones') + ' cannot aim yet. You can still start.'
      : astray.length ? 'No location ' + (astray.length > 1 ? 'from ' + astray.length + ' players' : astray[0].id === G.meId ? 'on this phone' : 'from ' + astray[0].name) + '. You can still start.'
      : L.canStart ? howKnown() : late ? 'Waiting for the location of ' + late[1] + '.' : people().length < 2 && list.length < 2 ? (S.sent ? 'Stay on this page. Your friends come in here.' : 'Waiting for a friend, or add a bot.') : (L.why || 'One moment…');
    P.why.classList.toggle('sc-blocked', !L.canStart && !!P.why.textContent);
  } else P.why.textContent = S.net === 'reconnecting' ? 'Reconnecting to ' + hostName() + '…' : howKnown();
  if (P.full) P.full.hidden = fullscreenOn();
  const busy = S.net === 'reconnecting' || S.net === 'connecting';
  P.net.textContent = busy ? NET_TEXT[S.net] : ''; P.net.className = 'sc-net' + (busy ? ' sc-warn' : ''); P.net.hidden = !busy;
}
function syncLobby() {
  if (S.screen !== 'lobby' || !S.parts) return;
  const set = G.set, L = G.lobby || {}, list = L.players || [], ar = set.world === 'ar', p = G.pose || {};
  S.arLate = S.arAsked && !S.arBusy && performance.now() - S.arAt > FIX_WAIT * 1000;      // it has looked long enough for its place
  if (changed('who', [G.role, G.meId])) { showScreen('lobby', true); return; }
  if (changed('code', G.net.code || '')) paintCode();
  if (changed('players', [list, L.canStart, set.mode, set.hit, ar, S.sent, S.arAsked, S.startAsked, S.arBusy, p.camera, p.ok, p.vision, Cloth.said])) paintPlayers();
  if (changed('setup', [set, list.map((q) => [q.id, q.name]), S.botSkill, support()])) paintMatch();
  if (changed('ar', [ar, S.arLate, set.hit, set.mode, people().length, hostName(), p.camera, p.ok, p.vision, p.fix ? Math.round(p.fix.acc != null ? p.fix.acc : p.acc) : null, p.err, S.arAsked, S.arBusy, S.arErrors, support(), motionAimHere()])) paintAR();
  if (changed('foot', [L.canStart, L.why, list.map((q) => [q.id, q.name, q.cam, q.fix, q.aim, q.find]), set.hit, set.mode, S.sent, S.net, fullscreenOn(), ar, p.camera, p.vision, Cloth.said])) paintFoot();
  autoReady();
}
function linkSent() { S.sent = true; S.sentAt = performance.now(); sfx('link_sent'); syncLobby(); }
function showLink(url, note) {
  const P = S.parts; if (S.screen !== 'lobby' || !P || !P.link) return;
  P.link.hidden = false; P.link.value = url; P.linkNote.textContent = note;
  fitText(P.link, 10);
  P.link.focus(); P.link.select();
  try { P.link.setSelectionRange(0, url.length); } catch (e) { /* select() was enough */ }
}
async function copyLink() {
  const url = inviteUrl(), P = S.parts; let ok = false;
  try { if (navigator.clipboard && navigator.clipboard.writeText) { const w = navigator.clipboard.writeText(url); autoReady(true); await w; ok = true; } } catch (e) { ok = false; }
  if (S.parts !== P) return;
  if (!ok) { sfx('ui_tap'); showLink(url, 'Copy this link and send it to your friends.'); return; }
  P.link.hidden = true; P.linkNote.textContent = '';
  setLabel(P.copy, 'Link copied'); clearTimeout(P.copyT); P.copyT = setTimeout(() => setLabel(P.copy, 'Copy link'), 2200);
  linkSent();
}
async function shareLink() {
  const url = inviteUrl();
  try { await navigator.share({ title: 'Prism Tag', text: 'Play Prism Tag with me. Code ' + G.net.code + '.', url }); linkSent(); }
  catch (e) { if (!e || e.name !== 'AbortError') showLink(url, 'Copy this link and send it to your friends.'); }
}
function openQr(opener) {
  openModal('qr', 'Scan to join', (body) => {
    const big = h('canvas', { class: 'sc-qr-big' }), side = Math.max(150, Math.min(View.w - 72, View.h - 176, 420));
    drawQr(big, inviteUrl(), side);
    add(body, [big, h('div', { class: 'sc-code sc-mono', text: G.net.code || '' })]);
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
const fell = (b) => (!b.out ? { kind: 'lose', title: 'Defeat' } : b.d > 0 ? { kind: 'lose', title: 'Tagged out' } : { kind: 'over', title: 'Round over' });      // out without a tag: the line was gone, or the round was running already
function outcome(r, mine) {
  const mode = MODES[r.mode] || MODES.ffa, w = r.winner || {}, board = r.board || [];
  if (r.mode === 'horde') return { kind: 'horde', title: r.waves > 0 ? 'Wave ' + r.waves + ' reached' : 'Run over' };      // no wave cleared: no "Wave 0"
  // ended from the menu, the host was lost in the middle of it, or the host's own phone slept until the others were gone
  if (r.reason === 'quit' || r.reason === 'lost' || (r.reason === 'left' && w.draw)) return { kind: 'draw', title: 'Match ended' };
  if (w.draw && mine && below(r, mine)) return fell(mine);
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
  return fell(mine);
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
/** Free For All among friends: places 1 to 3 of the board as blocks, the winner tallest and in the middle. Against bots alone there is no podium: the headline and the table say it. */
function podium(r, mine) {
  const board = r.board || [];
  if (r.mode !== 'ffa' || board.filter((b) => !b.bot).length < 2) return null;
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
  const E = S.end, plate = E && E.board && E.board.parentNode, body = plate && plate.closest('.sc-end-body');
  if (!body || !plate.isConnected) return;
  plate.classList.remove('sc-pod-swap');
  for (const c of E.board.querySelectorAll('.sc-board-team th')) c.colSpan = root.classList.contains('sc-wide') ? 8 : 4;      // a phone shows four of the columns
  if (E.pod) {
    for (const n of E.pod.querySelectorAll('.sc-pod-who')) fitText(n, 11);
    const cs = window.getComputedStyle(body), room = body.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    plate.classList.toggle('sc-pod-swap', plate.offsetHeight > room + 0.5);
  }
  // my own row is what I look for first: a place far down the list is scrolled to (the column on the left stands still)
  const me = [...plate.querySelectorAll('.sc-me')].filter((n) => n.getClientRects().length).pop(), over = me ? me.getBoundingClientRect().bottom - body.getBoundingClientRect().bottom : 0;
  if (over > 0 && root.classList.contains('sc-squat')) body.scrollTop += Math.ceil(over) + 4;
}
function boardTable(r, mine, pod) {
  const mode = MODES[r.mode] || MODES.ffa, board = r.board || [], ts = r.teamScore || {}, one = oneLifeResult(r);
  const th = (word, cls) => h('th', { scope: 'col', class: cls || 'sc-n', text: word });
  const td = (v, cls) => h('td', { class: 'sc-mono ' + (cls || 'sc-n'), text: String(v) });
  const line = (b, i) => {
    const me = !!mine && b.id === mine.id;
    const tr = h('tr', { class: (me ? 'sc-me' : '') + (b.bot ? ' sc-drone' : '') + (one && b.out ? ' sc-out' : ''), 'data-pod': pod && i < 3 },
      h('td', { class: 'sc-mono sc-rk', text: String(i + 1) }),
      h('th', { scope: 'row', class: 'sc-who' }, h('b', { text: b.name || 'Player' }), me ? h('em', { text: 'You' }) : b.bot ? h('em', { text: 'Bot' }) : null, one && b.out ? h('em', { class: 'sc-out-m', text: 'Out' }) : null,
        (b.bot ? [] : b.awards || []).filter((a) => AWARDS[a]).map((a) => h('span', { class: 'sc-award', title: AWARDS[a][1], text: AWARDS[a][0] }))),
      td(b.k || 0), td(b.d || 0), td(b.a || 0, 'sc-n sc-opt'), td(b.heads || 0, 'sc-n sc-opt'), td(accOf(b), 'sc-n sc-opt'), td(num(b.score), 'sc-n sc-opt'));
    if (b.team) tr.style.setProperty('--tc', TEAM[b.team] ? TEAM[b.team].hex : 'transparent');
    return tr;
  };
  const groups = [];
  if (r.mode === 'horde') groups.push({ title: 'Squad', score: null, rows: board.filter((b) => !b.bot) });
  else if (mode.teams && !rival(board, G.meId, r.mode)) {
    const order = mine && mine.team === 2 ? [2, 1] : [1, 2];
    for (const t of order) groups.push({ team: t, title: TEAM[t].name, score: ts[t] || 0, rows: board.filter((b) => b.team === t) });
  } else groups.push({ title: null, score: null, rows: board });
  const table = h('table', { class: 'sc-board' + (pod && board.length <= 3 ? ' sc-all-pod' : '') }, h('thead', {}, h('tr', {}, h('th', { class: 'sc-rk' }), h('th', { scope: 'col', class: 'sc-who', text: 'Player' }),
    th('Tags'), th('Out'), th('Assists', 'sc-n sc-opt'), th('Headshots', 'sc-n sc-opt'), th('Accuracy', 'sc-n sc-opt'), th('Score', 'sc-n sc-opt'))));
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
/** What I did, in four numbers under the headline. */
function myStats(r, mine) {
  const cell = (v, k) => h('div', { class: 'sc-stat' }, h('b', { class: 'sc-mono', text: String(v) }), h('span', { text: k }));
  return h('div', { class: 'sc-stats', role: 'group', 'aria-label': 'What you did' }, cell(mine.k || 0, mine.k === 1 ? 'Tag' : 'Tags'), cell(mine.heads || 0, mine.heads === 1 ? 'Headshot' : 'Headshots'), cell(accOf(mine), 'Accuracy'), cell(mine.d || 0, 'Out'));
}
/** Real cover, asked once, after the first match in the real world (SPEC 17.4): one line and two buttons, never in the way of Play again. */
function coverCard(r) {
  const R = room(); if (!R || G.world !== 'ar' || !(r.board || []).some((b) => b.bot) && r.mode !== 'horde' || !R.offer()) return null;      // it is for bots: without one in the match nobody is asked
  return makeCoverCard({ h, button, room: R });
}
function buildEnd() {
  const r = G.result || { mode: G.set.mode, reason: 'time', winner: {}, board: [], teamScore: {}, waves: 0 };
  const mine = (r.board || []).find((b) => b.id === G.meId) || null, due = duelEnd(r, G.meId), out = { ...outcome(r, mine), ...(due && { title: due.title }) }, E = { r, out, xp: null, n: 0, t: 0, hold: 0.2, done: false, lvl: 0, tick: 0, still: stillNumbers() };
  const myAwards = mine ? (mine.awards || []).filter((a) => AWARDS[a]) : [];
  const bosses = r.mode === 'horde' && r.bosses > 0 ? h('b', { id: 'endBosses', text: ' ' + plural(Math.round(r.bosses), 'boss', 'bosses') + ' brought down.' }) : null;
  const head = h('div', { class: 'sc-end-head sc-' + out.kind },
    E.title = h('h1', { id: 'endTitle', class: 'sc-end-title', text: out.title }),
    h('p', { class: 'sc-end-why' }, due ? due.line : reasonLine(r, mine, out), bosses, bestLine(r)));
  const awards = myAwards.length ? h('p', { class: 'sc-end-awards' }, myAwards.map((a) => h('span', { class: 'sc-award', text: AWARDS[a][0] + ' · ' + AWARDS[a][1] }))) : null;
  S.end = E; S.parts = {}; S.sig = {};

  let xpBox = null, news = null, paid = null;
  const cashBox = mine ? buildEndCash(E, r) : null;
  if (mine) {
    const x = readXp(r, mine, out);
    E.xp = x; E.lvl = x.l0;
    E.gain = h('b', { class: 'sc-xp-gain', text: '+0' });
    E.fill = h('i'); E.l0 = h('span', { class: 'sc-mono' }); E.l1 = h('span', { class: 'sc-mono' }); E.xpText = h('span', { class: 'sc-mono' });
    E.rank = h('b'); E.up = h('div', { class: 'sc-levelup', role: 'status', hidden: true });
    E.unlocks = h('p', { class: 'sc-unlocks', hidden: true }, 'New in the shop: ', h('b', { text: x.unlocks.join(', ') }));
    xpBox = h('section', { class: 'sc-xp', 'aria-label': 'Experience' }, h('div', { class: 'sc-xp-top' }, E.gain, h('span', { class: 'sc-unit', text: 'XP' })),
      E.bar = h('div', { class: 'sc-xp-bar' }, E.l0, h('div', { class: 'sc-xpbar' }, E.fill), E.l1), h('div', { class: 'sc-xp-line' }, E.rank, E.xpText));
    // a level and what it opened: their line is there from the start, so nothing moves when they come
    news = E.fresh = h('div', { class: 'sc-xp-new' }, E.up, E.unlocks); news.hidden = !(x.l1 > x.l0 || x.unlocks.length);
    const list = (title, node) => h('div', { class: 'sc-paid-c sc-paid-' + title.toLowerCase() }, h('h3', { class: 'sc-label', text: title }), node);
    paid = h('section', { class: 'sc-paid', 'aria-label': 'What it was for' },
      list('XP', h('p', { class: 'sc-xp-parts' }, x.parts.map((p, i) => h('span', { style: '--k:' + i }, h('span', { text: p.label }), ' ', h('b', { class: 'sc-mono', text: '+' + num(p.xp) }))))),
      E.cash ? list('Cash', [E.cash.parts, E.cash.extra]) : null);
    if (!x.parts.length && !(E.cash && (E.cash.parts.firstChild || E.cash.extra.firstChild))) paid = null;      // nothing earned: no empty lists
    if (G.world === 'ar' && (r.board || []).filter((b) => !b.bot).length > 1) paid = null;      // with friends in the real world the two sums are enough (SPEC 15.9)
  }
  const canAgain = G.role === 'solo' || G.role === 'host';
  const friends = G.role === 'host' && (r.board || []).filter((b) => !b.bot).length > 1;
  E.again = canAgain ? button(friends ? 'Next round' : 'Play again', { id: 'btnAgain', cls: 'sc-primary', tail: 'arrow', on: doAgain }) : null;
  const wait = canAgain ? null : h('p', { class: 'sc-why', role: 'status', text: r.reason === 'lost' ? 'The host is gone. Leave to start or join another match.' : hostName() + ' starts the next round.' });
  const leave = button(G.role === 'host' ? 'Close the game' : G.role === 'solo' ? 'Home' : 'Leave', { id: 'btnLeave', snd: 'ui_back', on: () => Flow.leave() });
  const shop = button('Shop', { id: 'btnEndShop', on: () => Shop.open(null, shop) });      // what is bought here counts in the rematch
  const lobby = G.role === 'host' ? button('Lobby', { id: 'btnLobby', on: () => { goFull(); Flow.toLobby(); } }) : null;      // one tap is the next round; to change the match or to wait for somebody this way
  E.pod = podium(r, mine);
  const alone = r.mode === 'horde' && (r.board || []).filter((b) => !b.bot).length < 2;    // a table of one says what stands beside it
  E.board = alone && mine ? null : boardTable(r, mine, !!E.pod);
  const el = h('section', { class: 'sc-screen sc-end' + (E.still ? '' : ' sc-count'), 'aria-label': 'Match results' },
    h('div', { class: 'sc-end-body' },
      h('div', { class: 'sc-end-sum' }, head, mine ? myStats(r, mine) : null, mine ? h('div', { class: 'sc-earn' }, xpBox, cashBox) : null, news, E.cash ? E.cash.ad : null, E.cash ? E.cash.note : null, awards),
      h('div', { class: 'sc-end-side' }, E.pod || E.board ? h('div', { class: 'sc-plate sc-end-board' }, E.pod, E.board) : null, coverCard(r), paid)),
    h('footer', { class: 'sc-lb-foot' }, leave, shop, lobby, wait, E.again));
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
  const part = (p, cls) => h('span', { class: cls || (p.bonus ? 'sc-cash-bonus' : null) }, h('span', { text: p.label }), ' ', h('b', { class: 'sc-mono', text: '+' + num(p.cash) }));
  const gain = h('b', { class: 'sc-xp-gain sc-cash-gain' }), have = cashAmount(G.profile.cash || 0, { id: 'endCash' });
  // the gain counts up from zero with the XP (stepEnd); the counter takes over for what an ad adds later
  gain.style.minWidth = num(gained + (paid ? match : 0)).length + 1 + 'ch';                              // as wide as it will be, so the word beside it does not move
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
  const box = h('section', { class: 'sc-xp sc-cash', 'aria-label': 'Cash' }, h('div', { class: 'sc-xp-top' }, gain, h('span', { class: 'sc-unit', text: 'Cash' })),
    E.cash.row = h('div', { class: 'sc-cash-have' }, h('span', { class: 'sc-label', text: 'You have' }), have));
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
    c.parts.append(h('span', { class: 'sc-cash-bonus' }, h('span', { text: 'Ad bonus' }), h('b', { class: 'sc-mono', text: '+' + num(c.match) })));
    c.gain.set(c.gained + c.match);
    c.note.textContent = 'Doubled. +' + num(c.match) + ' cash added.';
  } else if (!(res && res.ok)) { sfx('ui_deny'); c.note.textContent = 'No reward this time. The ad did not finish.'; }
  if (S.end === E) paintAd();
}
function doAgain() {
  const b = S.end && S.end.again; if (!b) return;
  goFull(); rollFirst(() => nextRound(b), b);
}
async function nextRound(b) {
  b.disabled = true; setBusy(b, 'Starting…');
  try { await Flow.again(); } catch (e) { toast(errText(e, 'Could not start another match. Try again.'), 'warn'); }
  setTimeout(() => { if (b.isConnected) { b.disabled = false; setBusy(b, null); } }, 4000);
}
function paintXp(value) {
  const E = S.end, li = levelInfo(value);
  E.fill.style.width = (li.frac * 100).toFixed(1) + '%';
  E.l0.textContent = 'Level ' + li.lvl; E.l1.textContent = String(li.lvl + 1);
  E.rank.textContent = li.rank; E.xpText.textContent = num(li.into) + ' / ' + num(li.span) + ' XP';
}
function levelUp(lvl, quiet) {
  const E = S.end;
  clear(E.up).append(h('b', { text: 'Level ' + lvl }), h('span', { text: 'reached' }));
  E.up.setAttribute('aria-label', 'Level up. You are now level ' + lvl + ', ' + rankForLevel(lvl) + '.');
  E.up.hidden = false; E.up.classList.remove('sc-pop'); void E.up.offsetWidth; E.up.classList.add('sc-pop');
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
      E.l0.textContent = 'Level ' + prev; E.l1.textContent = String(prev + 1); E.xpText.textContent = num(span) + ' / ' + num(span) + ' XP';
      E.hold = 0.7; return;
    }
  }
  paintXp(v);
  if (E.t >= 1 && E.n >= 1) { E.done = true; paintXp(x.after); if (!instant && x.gain > 0) sfx('ui_done'); if (x.unlocks.length) E.unlocks.hidden = false; }
}

// ---------------------------------------------------------------- pause
const clockText = (s) => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
/** How the match stands, in one line. */
function standing() {
  const me = G.players.get(G.meId), k = (me && me.k) || 0, w = G.ents && G.ents.wave, t = G.teamScore || {}, left = clockText(Math.max(0, Math.ceil((G.clock && G.clock.left) || 0))) + ' left';
  const mine = me && me.team === 2 ? 2 : 1, score = G.set.mode === 'horde' ? 'Wave ' + Math.max(1, (w && w.n) || 1) : hasTeams(G.set.mode) ? (t[mine] || 0) + ' to ' + (t[mine === 1 ? 2 : 1] || 0) : '';
  return [score, plural(k, 'tag'), left].filter(Boolean).join(' · ');
}
function buildPause() {
  const online = G.role === 'host' || G.role === 'guest';
  // turning by mouse or stick is the only turning this number changes: a phone in the hand is its own aim, there it is not offered
  const sens = hasMouse() ? slider({ id: 'pauseSens', label: 'Look sensitivity', min: 0.3, max: 2.5, step: 0.05, fmt: mult, value: G.cfg.sens, oninput: (v) => setCfg(G, 'sens', v) }) : null;
  const vol = slider({ id: 'pauseVol', label: 'Volume', min: 0, max: 1, step: 0.05, fmt: pct, value: G.cfg.vol, oninput: (v) => setCfg(G, 'vol', v), onchange: () => sfx('ui_tap') });
  const resume = button('Resume', { id: 'btnResume', cls: 'sc-primary', tail: 'arrow', on: () => Flow.pause(false) });
  const settings = button('Settings', { id: 'btnPauseSettings', on: () => openSettings(settings) });
  // Whoever runs the match ends it properly: results and pay for everyone (SPEC 13.11). A guest just leaves.
  const tryOut = !!G.tryOut, mine = () => !tryOut && (G.role === 'solo' || G.role === 'host') && G.phase === 'play';
  const idle = () => (tryOut ? 'Back to the shop' : !mine() ? 'Leave match' : G.role === 'solo' ? 'End run' : 'End match');
  const leave = button(idle(), { id: 'btnPauseLeave', cls: 'sc-danger', snd: 'ui_back' });
  if (tryOut) leave.addEventListener('click', () => Flow.leave());      // nothing is lost here: one tap
  else twoTap(leave, { idle, armed: () => (G.role === 'host' ? 'Tap again: ends it for everyone' : mine() ? 'Tap again: you keep your cash' : 'Tap again to leave'),
    go: () => (mine() ? Flow.endMatch() : Flow.leave()) });
  const now = h('p', { class: 'sc-pause-now sc-mono', text: tryOut ? (WEAPONS[G.tryOut] || {}).name || '' : standing() });
  const el = h('div', { class: 'sc-pause', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'scPauseTitle' },
    h('div', { class: 'sc-plate sc-pause-box' },
      h('div', { class: 'sc-pause-l' }, h('h2', { id: 'scPauseTitle', class: 'sc-pause-title', text: online ? 'Menu' : 'Paused' }), now,
        online ? h('p', { class: 'sc-hint', text: 'The match keeps running.' }) : tryOut ? h('p', { class: 'sc-hint', text: 'Trying it out. Nothing here is counted.' }) : null, resume),
      h('div', { class: 'sc-pause-quick' }, sens ? sens.el : null, vol.el, h('div', { class: 'sc-row' }, settings, leave))));
  return { el, resume, sync() { if (sens) sens.set(G.cfg.sens); vol.set(G.cfg.vol); }, tick() { if (tryOut) return; const t = standing(); if (now.textContent !== t) now.textContent = t; } };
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
  if (S.modal) closeModal();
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
/** In the real world with friends, and in from the next round: his phone said hello while this one runs (the HUD's page `late`). */
const lateFriend = () => G.role === 'guest' && G.world === 'ar' && G.phase === 'play' && !!G.self && G.self.alive === false && !!document.querySelector('#hud.late');
function syncAimAsk(now) {
  // 2.2 s: Flow asked the sensors when the match opened, and they get 1.5 s to send a first reading
  // not while I am down: there is nothing to aim, and the respawn / out card stands where the offer would. But a friend who came in while the round runs
  // gets ready now, under his card (SPEC 15.9): he has the time, and the next round finds his camera on
  const late = lateFriend(), base = inMatch(G.phase) && !G.paused && !S.modal && now - S.matchAt > (late ? 0.6 : 2.2) && now > S.aimHold && (late || !(G.self && G.self.alive === false)), p = G.pose || {};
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
    ar = G.world === 'ar' && G.role !== 'solo' && (late || !S.aimOff) && !!sup.secure && ((sup.camera && !p.camera) || (sup.motion && !p.ok));
    want = ar || aim;
  }
  if (none !== S.noAimOn) {
    S.noAimOn = none;
    if (none && !S.noAim) { S.noAim = h('div', { class: 'sc-noaim', role: 'status', hidden: true, text: NO_AIM }); ctx.dom.toasts.append(S.noAim); }
    if (S.noAim) S.noAim.hidden = !none;
  }
  if (!want) { if (S.aimAsk && !S.aimAsk.hidden) S.aimAsk.hidden = true; return; }
  if (!S.aimAsk) {
    const b = button('Switch on motion aim', { id: 'btnAimAsk', cls: 'sc-primary', k: 'aimask', on: () => (S.aimAsk.ar ? safetyFirst(askAim) : askAim()) });
    S.aimAsk = h('div', { class: 'sc-aimask', hidden: true }, b, h('small'));
    ctx.dom.toasts.append(S.aimAsk);
  }
  const b = S.aimAsk.firstChild;
  if (S.aimAsk.ar !== ar || S.aimAsk.late !== late) {
    S.aimAsk.ar = ar; S.aimAsk.late = late; delete b.dataset.idle; S.aimAsk.classList.toggle('is-late', late);
    setLabel(b, late ? 'Get ready' : ar ? 'Switch the camera on' : 'Switch on motion aim');
    S.aimAsk.lastChild.textContent = late ? '' : ar ? 'The camera shows your real place.' : 'Move your phone to aim.';
  }
  b.disabled = S.aimBusy; setBusy(b, S.aimBusy ? 'Asking your phone…' : null);
  S.aimAsk.hidden = false;
}
async function askAim() {
  if (S.aimBusy) return;
  const ar = !!(S.aimAsk && S.aimAsk.ar);
  S.aimBusy = true; sfx('ui_tap');
  let res = null;
  try { res = await Flow.prepAR(ar ? { camera: true, motion: true, gps: needsPlace(G.set), vision: true } : { motion: true }); } catch (e) { res = null; }   // called inside the tap: an iPhone asks right here
  S.aimBusy = false;
  const why = res && Array.isArray(res.errors) && res.errors[0] ? String(res.errors[0]) : '';
  if (ar) {
    S.arAsked = true;
    if (res && res.camera && res.motion) { toast(why || (lateFriend() ? 'You are ready.' : 'The camera is on. Turn your phone to look around.'), why ? 'warn' : 'good'); return; }
    S.aimOff = true;                                                   // asked and refused: do not nag for the rest of this visit
    toast(why || 'The camera could not be turned on. Check the permissions for this site.', 'warn');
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
  if (to === 'countdown' && G.role === 'guest' && G.clock.walk) sfx('ui_go');      // the host has just heard his own tap: his friends hear the start as well
  syncPause(); syncChance();
  if (to === 'home') S.noRoll.clear();
  if (to === 'home' && S.tried) { const gun = S.tried; S.tried = ''; Shop.open('blasters', document.getElementById('btnShop'), gun); }      // tried a blaster out: back to its page (SPEC 14.9)
}
function onNet(e) {
  const was = S.net;
  S.net = (e && e.status) || 'idle';
  if (was === 'reconnecting' && S.net === 'open' && G.role === 'guest') toast('Back online.', 'good');
  netToast();
  if (S.screen === 'lobby') syncLobby();
  if (S.net === 'connecting' && e && e.detail && S.screen === 'home' && S.parts.invite) { paintWaiting(S.parts); homeError(e.detail); }      // why it takes so long, said while it goes on trying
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
    bus.on('toast', (e) => { if (e && !(e.who && lineToast(e))) toast(e.text, e.kind); });
    bus.on('net', onNet);
    const lefty = () => toastBox.classList.toggle('sc-lefty', !!G.cfg.lefty);
    bus.on('cfg', () => { lefty(); if (S.modal && S.modal.sync) S.modal.sync(); if (S.pause) S.pause.sync(); });
    lefty();
    bus.on('resize', onResize);
    bus.on('econ', () => { if (S.screen === 'home') S.parts.stage.paint(); paintWallet(); paintProfile(); paintEndCash(); });
    bus.on('ads', () => paintAd());                                // an ad that finished loading after the end screen opened is offered too
    window.addEventListener('keydown', onKey, true);
    // data-snd="off": the button plays its own sound (bought, claimed, refused)
    root.addEventListener('click', (e) => { const b = e.target.closest && e.target.closest('button'); if (b && !b.disabled && b.dataset.snd !== 'off') pressed(b); }, true);
    try { if (document.fonts) { document.fonts.ready.then(refit, refit); document.fonts.addEventListener('loadingdone', refit); } } catch (e) { /* no font events */ }
    onResize(); onPhase({ to: G.phase });
  },
  update(dt, now) {
    if (!root) return;
    S.clock = now;
    if (G.phase !== S.phase) onPhase({ to: G.phase });
    else if (S.endHold && endWait() <= 0) { S.endHold = false; if (S.tried) Flow.leave(); else showScreen('end'); }
    if (!!S.pause !== (!!G.paused && inMatch(G.phase))) syncPause();
    if (S.pause) S.pause.tick();
    if (!!S.chance !== (!!G.chance && G.phase === 'play')) syncChance();
    if (S.chance) S.chance.step();
    if (S.modal && S.modal.tick) S.modal.tick();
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
