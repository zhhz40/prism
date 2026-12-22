// Prism Tag v2 — the shop (SPEC 12.5): Blasters (buy, upgrade, pick the two slots: the old loadout), Finishes, Beams,
// Boosts and Cash (daily reward, today's tasks, real-money packs, redeem codes). One sheet, opened from the home screen.
// The profile is only read and changed through core/economy.js; every change is followed by commit(G, why), and the
// sheet repaints on the bus event 'econ'. Screens hands its DOM kit to init(), so the two files do not import in a circle.
import { commit } from '../core/store.js';
import { WEAPONS, WEAPON_IDS, SKINS, BEAMS, BOOSTS, MARKS, gunAt, levelForXp } from '../core/const.js';
import {
  item, itemsOf, owns, equipped, markOf, stock, canBuy, buy, equip, setSlot, arm, tasksFor, dailyState, claimDaily,
  DAILY, CASH, MAX_ARMED, MAX_STOCK,
} from '../core/economy.js';

let ctx = null, G = null, K = null;
const S = { tab: 'blasters', m: null, body: null, note: null, noteT: 0, sheet: null, tabs: null, wallet: null, dot: null, counters: new Set(), asked: {}, econ: 0, busy: false, uid: 0, code: '' };

const TABS = [['blasters', 'Blasters'], ['finishes', 'Finishes'], ['beams', 'Beams'], ['boosts', 'Boosts'], ['cash', 'Cash']];
const NS = 'http://www.w3.org/2000/svg';
const hex = (n) => '#' + ((n >>> 0) & 0xffffff).toString(16).padStart(6, '0');
const mod = (name) => (ctx && ctx.mods && ctx.mods[name]) || null;
const prof = () => G.profile;
const h = (...a) => K.h(...a);
const num = (n) => K.num(n);
const n1 = (v) => String(Math.round(v * 10) / 10);
const domId = (id) => 'shopItem-' + String(id).replace(/:/g, '-');
function sv(tag, attrs, kids) {
  const n = document.createElementNS(NS, tag);
  for (const k in attrs || {}) if (attrs[k] != null) n.setAttribute(k, attrs[k]);
  for (const kid of kids || []) n.append(kid);
  return n;
}

// ---------------------------------------------------------------- cash: the icon, an amount, a number that counts up
export function cashIcon() {
  return sv('svg', { viewBox: '0 0 24 24', class: 'sh-coin', 'aria-hidden': 'true', focusable: 'false' }, [
    sv('path', { d: 'M12 2.6l8.1 4.7v9.4L12 21.4l-8.1-4.7V7.3z' }), sv('path', { d: 'M12 8l3.5 2v4L12 16l-3.5-2v-4z', class: 'sh-coin-in' })]);
}
/** "[coin] 1,200". o: { plus, cls, id, label (what a screen reader says after the number) }. */
export function cashAmount(n, o = {}) {
  const el = h('span', { class: 'sh-cash' + (o.cls ? ' ' + o.cls : '') }, cashIcon(), h('span', { class: 'sh-cash-n sc-mono', id: o.id, text: (o.plus ? '+' : '') + num(n) }));
  if (o.label !== false) el.append(h('span', { class: 'sh-sr', text: ' ' + (o.label || 'cash') }));
  return el;
}
/** A number that counts to each new value (at once in test mode). Counters of removed elements drop themselves. */
export function counter(el, value, fmt) {
  const f = fmt || num, c = { el, shown: value, from: value, to: value, t: 1, f };
  el.textContent = f(value);
  S.counters.add(c);
  return {
    get value() { return c.to; },
    set(v, instant) {
      if (v === c.to && !(instant && c.t < 1)) return;      // the same value again does nothing, unless a running count is to land now
      c.from = c.shown; c.to = v; c.t = instant || !G || G.test ? 1 : 0;
      if (c.t >= 1) { c.shown = v; el.textContent = f(v); }
      S.counters.add(c);
    },
  };
}
function stepCounters(dt) {
  for (const c of S.counters) {
    if (c.t >= 1) { if (!c.el.isConnected) S.counters.delete(c); continue; }
    c.t = Math.min(1, c.t + dt / 0.7);
    const e = 1 - Math.pow(1 - c.t, 3);
    c.shown = c.t >= 1 ? c.to : Math.round(c.from + (c.to - c.from) * e);
    c.el.textContent = c.f(c.shown);
  }
}
/** The daily reward as the screens show it: { ready, index, cash, next (what tomorrow pays) }. */
export function dailyInfo(now) {
  const d = dailyState(prof(), now == null ? Date.now() : now);
  return { ...d, next: DAILY[(d.index + 1) % DAILY.length] };
}
/** One tap: claim today's reward, save, and let the wallets count up. Returns what claimDaily returned. */
export function claimDailyNow() {
  const r = claimDaily(prof(), Date.now());
  if (!r.ok) { K.sfx('ui_deny'); return r; }
  K.sfx('ui_claim');
  commit(G, 'daily');
  if (G.test) K.sfx('ui_cash'); else setTimeout(() => K.sfx('ui_cash'), 240);
  return r;
}

// ---------------------------------------------------------------- blaster drawings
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
const STYLE_WORD = { plain: 'Solid', stripes: 'Stripes', camo: 'Camo', weave: 'Weave', metal: 'Polished', glow: 'Glow lines', flow: 'Flowing', holo: 'Holo' };
const mixHex = (a, b, t) => { const c = (s) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t); return hex((c(16) << 16) | (c(8) << 8) | c(0)); };
/** The paint of a finish as an SVG paint server (pattern or gradient), or null for one solid colour. */
function finishPaint(s, pid) {
  const body = hex(s.body), acc = hex(s.accent), altN = s.alt != null ? s.alt : s.accent, alt = hex(altN);
  const rect = (x, y, w, ht, fill) => sv('rect', { x, y, width: w, height: ht, fill });
  const stop = (o, c, a) => sv('stop', { offset: o, 'stop-color': c, 'stop-opacity': a });
  const user = { id: pid, patternUnits: 'userSpaceOnUse' }, lin = (x2, y2, more) => ({ id: pid, gradientUnits: 'userSpaceOnUse', x1: 0, y1: 0, x2, y2, ...more });
  switch (s.style) {
    case 'stripes': return sv('pattern', { ...user, width: 11, height: 11, patternTransform: 'rotate(-38)' }, [rect(0, 0, 11, 11, body), rect(0, 0, 4.6, 11, alt)]);
    case 'camo': { const mid = mixHex(s.body, altN, 0.5), lite = mixHex(s.body, s.accent, 0.3);
      return sv('pattern', { ...user, width: 18, height: 12 }, [rect(0, 0, 18, 12, body), rect(1, 1, 5, 3, alt), rect(4, 4, 4, 3, alt), rect(9, 0, 5, 4, mid), rect(12, 6, 5, 3, alt), rect(2, 8, 5, 3, mid), rect(8, 8, 3, 3, lite), rect(15, 2, 3, 3, lite)]); }
    case 'weave': return sv('pattern', { ...user, width: 4, height: 4 }, [rect(0, 0, 4, 4, body), rect(0, 0, 2, 2, alt), rect(2, 2, 2, 2, alt)]);
    case 'metal': return sv('linearGradient', lin(14, 42), [stop(0, acc), stop(0.24, body), stop(0.44, mixHex(s.body, s.accent, 0.85)), stop(0.56, body), stop(0.82, mixHex(s.body, 0x000000, 0.45)), stop(1, body)]);
    case 'flow': return sv('linearGradient', lin(34, 13, { spreadMethod: 'reflect' }), [stop(0, body), stop(0.42, body), stop(0.7, acc), stop(0.9, alt), stop(1, '#fff3c4')]);
    case 'holo': return sv('linearGradient', lin(124, 26), [stop(0, '#6ff0ff'), stop(0.2, '#b58bff'), stop(0.4, '#ff8ad8'), stop(0.6, '#ffe58a'), stop(0.8, '#8affc1'), stop(1, '#6ff0ff')]);
    default: return null;
  }
}
/** A blaster silhouette. skinId paints it with that finish (body, accent, pattern); without one it is plain stencil ink. */
export function gunArt(id, skinId, cls) {
  const paths = GUN_ART[id] || GUN_ART.pulse, w = WEAPONS[id] || WEAPONS.pulse, s = skinId ? SKINS.find((x) => x.id === skinId) || null : null;
  const pid = 'shf' + (++S.uid), def = s ? finishPaint(s, pid) : null;
  const art = sv('svg', { viewBox: '0 0 124 42', class: 'sc-gun' + (s ? ' sh-painted sh-st-' + s.style : '') + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', focusable: 'false', preserveAspectRatio: cls ? 'xMidYMid meet' : 'xMinYMid meet' });
  if (def) art.append(sv('defs', {}, [def]));
  const fill = s ? (def ? 'url(#' + pid + ')' : hex(s.body)) : null, strip = s ? hex(s.accent) : hex(w.tint), glow = !!s && s.style === 'glow';
  paths.forEach((d, i) => {
    if (i === paths.length - 1) art.append(sv('path', { d, fill: strip, class: 'sc-gun-glow', style: glow ? 'filter:drop-shadow(0 0 1.6px ' + strip + ')' : null }));
    else art.append(sv('path', { d, 'fill-rule': 'evenodd', fill, class: s ? 'sh-skin' : null, stroke: glow ? strip : null, style: glow ? 'filter:drop-shadow(0 0 1.2px ' + strip + ')' : null }));
  });
  return art;
}
function beamArt(b, gunTint) {
  const cycle = b.tint === 'cycle', c = hex(typeof b.tint === 'number' ? b.tint : gunTint);
  const el = h('span', { class: 'sh-beam' + (cycle ? ' sh-beam-cycle' : ''), 'aria-hidden': 'true' }, h('i'), h('i'));
  el.style.setProperty('--c', c);
  return el;
}
const BOOST_ICON = {
  armor: 'M12 3l7 2.6v5.6c0 4.3-2.9 7.6-7 9.3-4.1-1.700-7-5-7-9.300V5.600z',
  hands: 'M5 9a7.5 7.500 0 0 1 13.400-2.500M19 3v4h-4M19 15a7.500 7.500 0 0 1-13.400 2.500M5 21v-4h4',
  xp2: 'M4 8l4 8M8 8l-4 8M12 10.500a2.500 2.500 0 1 1 4.500 1.500L12 16h5',
};
const boostIcon = (id) => sv('svg', { viewBox: '0 0 24 24', class: 'sc-ic sh-bicon', 'aria-hidden': 'true', focusable: 'false' }, [sv('path', { d: BOOST_ICON[id] || BOOST_ICON.armor })]);

const GUN_MAX = (() => {
  const m = { dmg: 1, rate: 1, mag: 1, reload: 99 };
  for (const id of WEAPON_IDS) for (let mk = 1; mk < MARKS.length; mk++) {
    const w = gunAt(id, mk);
    m.dmg = Math.max(m.dmg, w.dmg * w.pellets); m.rate = Math.max(m.rate, 1 / w.gap); m.mag = Math.max(m.mag, w.mag); m.reload = Math.min(m.reload, w.reload);
  }
  return m;
})();
function gunStats(w) {
  const curve = (v, max) => Math.max(0.06, Math.min(1, Math.pow(v / max, 0.62)));
  return [
    { k: 'Damage', v: curve(w.dmg * w.pellets, GUN_MAX.dmg), t: w.pellets > 1 ? n1(w.dmg) + ' × ' + w.pellets : n1(w.dmg) },
    { k: 'Rate', v: curve(1 / w.gap, GUN_MAX.rate), t: Math.round(60 / w.gap) + ' / min' },
    { k: 'Magazine', v: curve(w.mag, GUN_MAX.mag), t: String(w.mag) },
    { k: 'Reload', v: curve(GUN_MAX.reload / w.reload, 1), t: w.reload + ' s' },
  ];
}
const gunName = (id, mk) => (WEAPONS[id] ? WEAPONS[id].name : 'Blaster') + ' ' + MARKS[mk === 2 || mk === 3 ? mk : 1].name;
const theName = (name) => (/^the /i.test(name) ? name : 'the ' + name);

// ---------------------------------------------------------------- words
function label(it) {
  if (it.kind === 'finish') return theName(it.name) + ' finish';
  if (it.kind === 'beam') return theName(it.name) + ' beam';
  return it.name;
}
/** Exactly what is missing, short enough for a button: "Level 4", "240 more cash", "Buy the Volt first". */
function lockText(c) {
  if (c.why === 'level') return 'Level ' + c.lvl;
  if (c.why === 'cash') return num(c.short) + ' more cash';
  if (c.why === 'need') { const need = item(c.need); return need && need.kind === 'mark' ? 'Get ' + MARKS[need.mk].name + ' first' : 'Buy ' + theName(need ? need.name : 'blaster') + ' first'; }
  if (c.why === 'full') return 'Full (' + MAX_STOCK + ')';
  if (c.why === 'owned') return 'Owned';
  return 'Not for sale';
}
/** The same, as a sentence for the note line. */
function lockWhy(c, it) {
  const what = it.kind === 'mark' ? it.name : label(it), cap = what.charAt(0).toUpperCase() + what.slice(1);
  if (c.why === 'level') return cap + ' opens at level ' + c.lvl + '. You are level ' + levelForXp((prof().xp) || 0) + '.';
  if (c.why === 'cash') return 'You need ' + num(c.short) + ' more cash for ' + what + '.';
  if (c.why === 'need') return lockText(c) + '.';
  if (c.why === 'full') return 'You cannot hold more than ' + MAX_STOCK + ' of one boost.';
  if (c.why === 'owned') return 'You already own ' + what + '.';
  return 'That is not for sale.';
}

// ---------------------------------------------------------------- note line and small sheets (inside the shop sheet)
function note(text, kind) {
  const n = S.note; if (!n) return;
  n.textContent = text || ''; n.className = 'sh-note sh-note-' + (kind || 'info') + (text ? ' sh-on' : '');
  clearTimeout(S.noteT);
  if (text) S.noteT = setTimeout(() => { if (S.note === n) n.classList.remove('sh-on'); }, 4200);
}
function deny(btn, text) {
  K.sfx('ui_deny'); note(text, 'warn');
  if (btn && btn.classList) { btn.classList.remove('sh-shake'); void btn.offsetWidth; btn.classList.add('sh-shake'); }
}
function closeSheet() {
  const s = S.sheet; if (!s) return false;
  S.sheet = null; s.veil.remove();
  for (const n of s.frozen) n.removeAttribute('inert');
  const back = s.key && S.body ? [...S.body.querySelectorAll('[data-k]')].find((n) => n.getAttribute('data-k') === s.key) : null;
  try { (back || (S.m && S.m.box)).focus({ preventScroll: true }); } catch (e) { /* gone */ }
  return true;
}
/** o: { title, lines: [text], confirm: { label, id, on }, choices: [{ label, sub, id, on }], opener }. One question, one answer. */
function sheet(o) {
  closeSheet();
  if (!S.m) return;
  const box = S.m.box, title = h('h3', { id: 'shopSheetTitle', text: o.title });
  const cancel = K.button('Cancel', { id: 'shopCancel', snd: 'ui_back', on: () => closeSheet() });
  const picks = (o.choices || []).map((c) => { const b = K.button(c.label, { id: c.id, cls: 'sc-big sh-pick', sub: c.sub, snd: 'off', on: c.on }); return b; });
  // A confirm with href is a plain link styled as the button: the browser opens it itself, so no pop-up blocker and no
  // embedding page can stop it (script-opened windows are blocked in many viewers).
  const ok = !o.confirm ? null : o.confirm.href
    ? h('a', { id: o.confirm.id, class: 'sc-btn sc-primary sh-link', href: o.confirm.href, target: '_blank', rel: 'noopener noreferrer', 'data-snd': 'off' }, h('span', { class: 'sc-btn-l', text: o.confirm.label }), K.icon('arrow'))
    : K.button(o.confirm.label, { id: o.confirm.id, cls: 'sc-primary', snd: 'off', on: o.confirm.on });
  if (ok && o.confirm.href && o.confirm.on) ok.addEventListener('click', o.confirm.on);
  (ok || picks[0] || cancel).setAttribute('data-autofocus', '');
  const panel = h('div', { class: 'sh-sheet', role: 'alertdialog', 'aria-modal': 'true', 'aria-labelledby': 'shopSheetTitle' },
    title, (o.lines || []).map((t) => (t && t.nodeType ? t : h('p', { class: 'sh-sheet-p', text: t }))), picks.length ? h('div', { class: 'sh-picks' }, picks) : null,
    h('div', { class: 'sh-sheet-row' }, cancel, ok));
  const veil = h('div', { class: 'sh-sheet-veil' }, panel);
  veil.addEventListener('click', (e) => { if (e.target === veil) { K.sfx('ui_back'); closeSheet(); } });
  const frozen = [...box.children];
  for (const n of frozen) n.setAttribute('inert', '');
  box.append(veil);
  S.sheet = { veil, frozen, key: o.opener && o.opener.getAttribute ? o.opener.getAttribute('data-k') : null };
  try { panel.querySelector('[data-autofocus]').focus({ preventScroll: true }); } catch (e) { /* not focusable */ }
}

// ---------------------------------------------------------------- buying and wearing
function doBuy(it, btn) {
  const r = buy(prof(), it.id, Date.now());
  if (!r.ok) { deny(btn, lockWhy(r, it)); return; }
  if (it.kind === 'boost') S.asked[it.id] = true;
  K.sfx('ui_buy');
  commit(G, 'buy');
  const got = it.kind === 'mark' ? gunName(it.ref, it.mk) + ' is ready.' : it.kind === 'boost' ? it.name + ' bought. You have ' + stock(prof(), it.ref) + '.' : it.name + ' is yours.';
  note(got + ' ' + num(r.cash) + ' cash left.', 'good');
}
/** Buying asks once ("Buy Volt for 1,200?"). A boost only asks the first time: after that one tap buys one more. */
function askBuy(it, btn) {
  const p = prof(), c = canBuy(p, it.id);
  if (!c.ok) { deny(btn, lockWhy(c, it)); return; }
  if (it.kind === 'boost' && S.asked[it.id]) { doBuy(it, btn); return; }
  K.sfx('ui_tap');
  const up = it.kind === 'mark';
  sheet({
    title: (up ? 'Upgrade to ' + it.name : 'Buy ' + label(it)) + ' for ' + num(it.price) + '?',
    lines: [h('p', { class: 'sh-sheet-p' }, 'You have ', cashAmount(p.cash), '. After this: ', cashAmount(p.cash - it.price), '.')],
    confirm: { label: up ? 'Upgrade' : 'Buy', id: 'shopBuy', on: () => { closeSheet(); doBuy(it, btn); } }, opener: btn,
  });
}
function wear(it) {
  const r = equip(prof(), it.id);
  if (!r.ok) { deny(null, 'Buy it first.'); return; }
  K.sfx('ui_tap'); commit(G, 'equip');
  note(it.name + (it.kind === 'beam' ? ' beam' : ' finish') + ' equipped.', 'good');
}
function carry(id, i) {
  const p = prof(), r = setSlot(p, i, id);
  if (!r.ok) { deny(null, 'Buy it first.'); return; }
  K.sfx('ui_tap'); commit(G, 'slot');
  note(r.swapped ? 'The two blasters swapped slots.' : WEAPONS[id].name + ' is in slot ' + (i + 1) + '.', 'good');
}
function askSlot(id, btn) {
  const p = prof();
  K.sfx('ui_tap');
  sheet({
    title: 'Which slot for ' + theName(WEAPONS[id].name) + '?',
    choices: [0, 1].map((i) => ({ label: 'Slot ' + (i + 1), sub: (i ? 'Swap to' : 'In hand') + ' · replaces ' + WEAPONS[p.slots[i]].name, id: 'shopSlot' + (i + 1), on: () => { closeSheet(); carry(id, i); } })),
    opener: btn,
  });
}

// ---------------------------------------------------------------- card parts
/** The one button of a card. o: { k, on, lock (reason: the item cannot be bought yet), done (already in use) }. */
function act(text, o) {
  const b = h('button', { type: 'button', class: 'sc-btn sh-act' + (o.lock ? ' sh-locked' : '') + (o.done ? ' sh-done' : ''), 'data-k': o.k, 'data-snd': 'off', 'aria-disabled': o.lock || o.done ? 'true' : null },
    o.lock ? K.icon('lock') : o.done ? K.icon('check') : null, h('span', { class: 'sc-btn-l', text }));
  b.addEventListener('click', () => { if (o.done) return; o.on(b); });
  return b;
}
const stateRow = (left, right) => h('div', { class: 'sh-state' }, h('span', { text: left || '' }), right && right.nodeType ? right : h('b', { text: right || '' }));
/** Buy button, or the lock with what is missing. */
function buyAct(it, k, word) {
  const c = canBuy(prof(), it.id);
  return c.ok ? act(word || 'Buy', { k, on: (b) => askBuy(it, b) }) : act(lockText(c), { k, lock: true, on: (b) => deny(b, lockWhy(c, it)) });
}
/** A finish or a beam: the picture, the name, the price or Owned / Equipped, one button. The whole tile is the tap target. */
function tile(it, art, sub) {
  const p = prof(), worn = equipped(p, it.id), mine = owns(p, it.id), k = it.id;
  const b = worn ? act('Equipped', { k, done: true }) : mine ? act('Equip', { k, on: () => wear(it) }) : buyAct(it, k);
  return h('div', { class: 'sh-card sh-tile' + (worn ? ' sh-worn' : '') + (mine ? ' sh-mine' : ''), id: domId(it.id) },
    h('div', { class: 'sh-art' }, art), h('b', { class: 'sh-card-n', text: it.name }),
    stateRow(sub, worn || mine ? (worn ? 'Equipped' : 'Owned') : cashAmount(it.price)), b);
}

// ---------------------------------------------------------------- tabs
function gunColumn(id) {
  const p = prof(), it = item('b:' + id), mk = markOf(p, id), w = gunAt(id, mk), mine = owns(p, it.id), at = mine ? p.slots.indexOf(id) : -1;
  let state, btn;
  if (!mine) { state = stateRow('Price', cashAmount(it.price)); btn = buyAct(it, it.id); }
  else if (at >= 0) { state = stateRow(at ? 'Swap to' : 'In hand', 'Slot ' + (at + 1)); btn = act('Swap slots', { k: it.id, on: () => carry(id, 1 - at) }); }
  else { state = stateRow('Not carried', 'Owned'); btn = act('Equip', { k: it.id, on: (b) => askSlot(id, b) }); }
  const main = h('div', { class: 'sh-card sh-gcard' + (at >= 0 ? ' sh-worn' : '') + (mine ? ' sh-mine' : ''), id: domId(it.id) },
    h('div', { class: 'sh-gtop' }, h('span', { class: 'sc-label', text: w.cls + ' · ' + w.range + ' m' }), at >= 0 ? h('em', { class: 'sh-slot sc-mono', text: 'Slot ' + (at + 1) }) : null),
    gunArt(id, mine ? p.skin : null), h('b', { class: 'sh-card-n' }, w.name + ' ', h('em', { text: MARKS[mk].name })),
    h('span', { class: 'sc-bars' }, gunStats(w).map((s) => {
      const fill = h('i'); fill.style.width = (s.v * 100).toFixed(0) + '%';
      return h('span', { class: 'sc-bar' }, h('span', { class: 'sc-bar-k', text: s.k }), h('span', { class: 'sc-bar-t' }, fill), h('span', { class: 'sc-bar-v sc-mono', text: s.t }));
    })), state, btn);

  const next = mk + 1 < MARKS.length ? mk + 1 : 0;
  let strip;
  if (!next) strip = h('div', { class: 'sh-up sh-up-max', id: domId('m:' + id + ':' + mk) }, h('b', { class: 'sh-up-t', text: MARKS[mk].name }), h('span', { class: 'sh-up-s', text: 'Fully upgraded' }));
  else {
    const up = item('m:' + id + ':' + next), b = gunAt(id, next), row = (k, a, z) => h('span', { class: 'sh-up-r' }, h('span', { text: k }), h('span', { class: 'sc-mono', text: a + ' → ' + z }));
    strip = h('div', { class: 'sh-up', id: domId(up.id) },
      h('div', { class: 'sh-state' }, h('b', { class: 'sh-up-t', text: MARKS[next].name + ' upgrade' }), cashAmount(up.price)),
      h('span', { class: 'sh-up-rows' }, row('Damage', n1(w.dmg), n1(b.dmg)), row('Magazine', w.mag, b.mag), row('Reload', w.reload + ' s', b.reload + ' s')),
      buyAct(up, up.id, 'Upgrade'));
  }
  return h('div', { class: 'sh-gun' }, main, strip);
}
const tabBlasters = () => [h('div', { class: 'sh-guns' }, WEAPON_IDS.map(gunColumn))];
function tabFinishes() {
  const gun = prof().slots[0];
  return [h('div', { class: 'sh-tiles' }, itemsOf('finish').map((it) => { const s = SKINS.find((x) => x.id === it.ref); return tile(it, gunArt(gun, it.ref, 'sh-gunart'), STYLE_WORD[s.style] || ''); }))];
}
function tabBeams() {
  const tint = (WEAPONS[prof().slots[0]] || WEAPONS.pulse).tint;
  return [h('div', { class: 'sh-tiles' }, itemsOf('beam').map((it) => { const b = BEAMS.find((x) => x.id === it.ref); return tile(it, beamArt(b, tint), b.tint === 'cycle' ? 'Every colour' : b.tint == null ? 'Blaster colour' : 'Shot colour'); }))];
}
function boostCard(it) {
  const p = prof(), b = BOOSTS[it.ref], n = stock(p, it.ref), on = equipped(p, it.id);
  const sw = K.toggle({ id: 'shopUse-' + it.ref, label: 'Use next match', value: on, onchange: (v) => {
    const r = arm(prof(), it.ref, v);
    if (!r.ok) { sw.set(!v); deny(sw.el, r.why === 'max' ? 'Two boosts at most. Switch one off first.' : 'Buy one first.'); return; }
    K.sfx('ui_tap'); commit(G, 'arm');
  } });
  sw.el.setAttribute('data-k', 'use:' + it.ref); sw.el.setAttribute('data-snd', 'off'); sw.el.classList.add('sh-use');
  return h('div', { class: 'sh-card sh-boost' + (on ? ' sh-worn' : ''), id: domId(it.id) },
    h('div', { class: 'sh-boost-h' }, boostIcon(it.ref), h('b', { class: 'sh-card-n', text: it.name })), h('p', { class: 'sh-card-p', text: b.text }),
    stateRow(n ? 'You have ' + n : 'None yet', cashAmount(it.price)), buyAct(it, it.id), sw.el);
}
const tabBoosts = () => [h('p', { class: 'sc-hint sh-lead', text: 'A boost is used up when a match starts. Switch on up to ' + (MAX_ARMED === 2 ? 'two' : MAX_ARMED) + '.' }), h('div', { class: 'sh-boosts' }, itemsOf('boost').map(boostCard))];

/** Today's tasks. Rolling the list over on a new day changes the profile, so it is saved (after this paint). */
function todayTasks(now) {
  const p = prof(), was = p.tasks && p.tasks.day, list = tasksFor(p, now);
  if (p.tasks.day !== was) Promise.resolve().then(() => commit(G, 'tasks'));
  return list;
}
function giveText(pr) {
  if (pr.text) return pr.text;
  const g = pr.give || {}, out = [];
  if (g.cash) out.push(num(g.cash) + ' cash');
  for (const id of g.items || []) { const it = item(id); if (it) out.push(it.name + (it.kind === 'finish' ? ' finish' : it.kind === 'beam' ? ' beam' : '')); }
  for (const id of Object.keys(g.boosts || {})) if (BOOSTS[id]) out.push(g.boosts[id] + ' × ' + BOOSTS[id].name);
  return out.join(' + ');
}
const priceText = (pr) => (typeof pr.price === 'string' && pr.price ? pr.price : '$' + (+pr.usd || 0).toFixed(2));
const PAY_WHY = {
  off: 'The store is closed right now.', owned: 'You already own this.', used: 'That code was already used on this device.',
  bad: 'That code is not valid. Check it and try again.', invalid: 'That code is not valid. Check it and try again.', empty: 'Enter your code first.',
  pending: 'Checkout is open in a new tab. When you have your code, enter it here.', link: 'Checkout is open in a new tab. When you have your code, enter it here.',
  opened: 'Checkout is open in a new tab. When you have your code, enter it here.', blocked: 'The checkout page was blocked. Allow pop-ups for this site and try again.',
  expired: 'That code has expired.', full: 'You already hold as many as you can. Use some first.',
};
/** Runs a store call (buy or redeem). The module that delivers also saves; if it did not, the shop does. */
async function payCall(kind, fn) {
  if (S.busy) return;
  S.busy = true;
  const seen = S.econ; let r = null;
  try { r = await fn(); } catch (e) { r = { ok: false, why: 'error' }; }
  S.busy = false;
  if (r && r.ok) {
    if (S.econ === seen) commit(G, 'store');
    if (kind === 'code') S.code = '';
    K.sfx('ui_cash');
    const pr = r.product || {}, got = r.got || {};
    note((pr.name ? pr.name + ': ' : '') + (got.cash ? '+' + num(got.cash) + ' cash. ' : '') + 'You have ' + num(prof().cash) + '.', 'good');
  } else {
    const why = r && r.why, soft = why === 'pending' || why === 'link' || why === 'opened';
    if (why === 'cancel' || why === 'cancelled') note('');
    else if (soft) note(PAY_WHY[why], 'info');
    else deny(null, (r && typeof r.text === 'string' && r.text) || PAY_WHY[why] || (kind === 'code' ? 'That code did not work. Check it and try again.' : 'That did not go through. Try again.'));
  }
  if (S.m) paintTab();
}
function askPack(pr, btn) {
  const Pay = mod('Pay'); if (!Pay) return;
  K.sfx('ui_tap');
  const link = Pay.provider === 'links' && typeof pr.url === 'string' && pr.url && typeof Pay.opened === 'function' ? pr.url : '';
  sheet({
    title: 'Buy ' + pr.name + ' for ' + priceText(pr) + '?',
    lines: ['You get: ' + giveText(pr) + (/[.!?]$/.test(giveText(pr)) ? '' : '.'),
      Pay.provider === 'links' ? 'You pay on the checkout page. It gives you a ' + (Pay.canKeys ? 'licence key' : 'code') + ' to enter here.' : 'This is real money.'],
    confirm: link
      ? { label: 'Checkout', id: 'shopBuy', href: link, on: () => { closeSheet(); payCall('pack', async () => Pay.opened(pr.id)); } }
      : { label: 'Buy', id: 'shopBuy', on: () => { closeSheet(); payCall('pack', () => Pay.buy(pr.id)); } },
    opener: btn,
  });
}
function tabCash() {
  const now = Date.now(), d = dailyInfo(now), tasks = todayTasks(now), p = prof(), Pay = mod('Pay'), out = [];
  const claim = act(d.ready ? 'Claim' : 'Claimed today', { k: 'daily', done: !d.ready, on: () => claimDailyNow() });
  claim.id = 'shopDaily';
  if (d.ready) { claim.classList.add('sh-claim'); claim.append(cashAmount(d.cash, { plus: true })); }
  const days = DAILY.map((cash, i) => {
    const st = d.ready ? (i < d.index ? 'done' : i === d.index ? 'now' : '') : (i <= d.index ? 'done' : '');
    return h('span', { class: 'sh-day' + (st ? ' sh-day-' + st : '') }, h('small', { text: 'Day ' + (i + 1) }), h('b', { class: 'sc-mono', text: '+' + num(cash) }), st === 'done' ? K.icon('check') : null);
  });
  const daily = h('section', { class: 'sh-sec sh-daily', 'aria-label': 'Daily reward' }, h('h3', { class: 'sc-h', text: 'Daily reward' }),
    h('div', { class: 'sh-days' }, days), claim,
    h('p', { class: 'sc-hint', text: d.ready ? 'Come back every day. Day 7 pays the most.' : 'Come back tomorrow for +' + num(d.next) + '.' }));
  const left = tasks.filter((t) => !t.done).length;
  const taskBox = h('section', { class: 'sh-sec sh-tasks', 'aria-label': 'Tasks for today' }, h('h3', { class: 'sc-h', text: 'Today’s tasks' }),
    tasks.map((t) => {
      const fill = h('i'); fill.style.width = (100 * t.have / Math.max(1, t.need)).toFixed(0) + '%';
      return h('div', { class: 'sh-task' + (t.done ? ' sh-task-done' : ''), id: 'shopTask-' + t.id },
        h('b', { text: t.text }), t.done ? h('span', { class: 'sh-task-ok' }, K.icon('check'), 'Paid') : cashAmount(t.cash, { plus: true }),
        h('span', { class: 'sc-bar-t' }, fill), h('span', { class: 'sc-mono sh-task-n', text: t.have + ' / ' + t.need }));
    }),
    h('p', { class: 'sc-hint', text: p.tasks && p.tasks.bonus ? 'All three done. Bonus paid: +' + num(CASH.tasksBonus) + '.' : (left ? 'Finish all three for +' : 'All three done: +') + num(CASH.tasksBonus) + (left ? ' more.' : '.') }));
  out.push(h('div', { class: 'sh-earn' }, daily, taskBox));

  if (Pay && Pay.enabled) {
    let list = [];
    try { list = Pay.products() || []; } catch (e) { list = []; }
    if (list.length) out.push(h('section', { class: 'sh-sec', 'aria-label': 'Buy cash' }, h('h3', { class: 'sc-h', text: 'Get more cash' }),
      h('div', { class: 'sh-packs' }, list.map((pr) => {
        const b = pr.owned ? act('Owned', { k: 'pack:' + pr.id, done: true }) : act(priceText(pr), { k: 'pack:' + pr.id, on: (btn) => askPack(pr, btn) });
        const tag = pr.tag || (pr.bonus > 0 ? '+' + Math.round(pr.bonus) + '% more' : '');
        return h('div', { class: 'sh-card sh-pack' + (pr.owned ? ' sh-mine' : ''), id: 'shopPack-' + pr.id },
          h('div', { class: 'sh-gtop' }, h('b', { class: 'sh-card-n', text: pr.name }), tag ? h('em', { class: 'sh-slot sc-mono', text: tag }) : null),
          h('p', { class: 'sh-card-p', text: giveText(pr) }),
          pr.tag && pr.bonus > 0 ? h('span', { class: 'sh-state' }, h('span', { text: '+' + Math.round(pr.bonus) + '% more cash' })) : null, b);
      })),
      h('p', { class: 'sc-hint', text: 'Everything that changes a fight can also be earned by playing.' })));
  }
  if (Pay && Pay.canRedeem) {
    if (!S.code && typeof Pay.linkCode === 'string') S.code = Pay.linkCode;      // a code that came with the game link waits in the field: one tap redeems it
    const input = h('input', { id: 'shopCode', class: 'sc-in sh-code', type: 'text', autocomplete: 'off', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', enterkeyhint: 'go', placeholder: Pay.canKeys ? (Pay.canCodes ? 'Your key or code' : 'Your licence key') : 'Your code', 'aria-label': Pay.canKeys ? 'Licence key or code' : 'Redeem code', 'data-k': 'code' });
    input.value = S.code;
    const go = () => { const code = input.value.trim(); if (!code) { deny(input, Pay.canKeys ? 'Enter your key first.' : PAY_WHY.empty); input.focus(); return; } K.sfx('ui_tap'); payCall('code', () => Pay.redeem(code)); };
    input.addEventListener('input', () => { S.code = input.value; });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); go(); } });
    const b = K.button('Redeem', { id: 'shopRedeem', k: 'redeem', snd: 'off', on: go });
    out.push(h('section', { class: 'sh-sec', 'aria-label': 'Redeem a code' }, h('h3', { class: 'sc-h', text: Pay.canKeys ? (Pay.canCodes ? 'Have a key or a code?' : 'Have a licence key?') : 'Have a code?' }), h('div', { class: 'sh-redeem' }, input, b)));
  }
  return out;
}
const TAB = { blasters: tabBlasters, finishes: tabFinishes, beams: tabBeams, boosts: tabBoosts, cash: tabCash };

function paintTab() {
  if (!S.m || !S.body) return;
  S.body.className = 'sc-modal-body sh-body sh-t-' + S.tab;
  K.swapKids(S.body, TAB[S.tab]());
  if (S.dot) S.dot.hidden = !dailyInfo().ready;
  if (S.wallet) S.wallet.set(prof().cash || 0);
}
function onEcon() {
  S.econ++;
  if (S.m) paintTab();
}

export const Shop = {
  /** kit = the DOM helpers of screens.js: { h, icon, button, seg, toggle, openModal, swapKids, sfx, num }. */
  init(c, kit) {
    if (ctx) return;
    ctx = c; G = c.G; K = kit || null;
    c.bus.on('econ', onEcon);
  },
  /** Open the shop on a tab: 'blasters' | 'finishes' | 'beams' | 'boosts' | 'cash' (left out = the last one shown). */
  open(tab, opener) {
    if (!K || !G || !G.profile) return null;
    if (Object.prototype.hasOwnProperty.call(TAB, tab)) S.tab = tab;
    return K.openModal('shop', 'Shop', (body, foot, m) => {
      S.m = m; S.body = body; S.sheet = null;
      const head = m.box.querySelector('.sc-modal-head'), x = head.lastChild;
      S.tabs = K.seg({ label: 'Shop sections', k: 'shoptab', id: 'shopTabs', cls: 'sh-tabs', value: S.tab, options: TABS.map(([v, text]) => ({ v, label: text })),
        onpick: (v) => { S.tab = v; body.scrollTop = 0; note(''); paintTab(); } });
      for (const b of S.tabs.el.children) b.id = 'shopTab-' + b.getAttribute('data-v');
      S.dot = h('i', { class: 'sc-dot', hidden: true }, h('span', { class: 'sh-sr', text: ' (daily reward waiting)' })); S.tabs.el.lastChild.append(S.dot);
      const cash = cashAmount(prof().cash || 0, { cls: 'sh-wallet', id: 'shopCash' });
      S.wallet = counter(cash.querySelector('.sh-cash-n'), prof().cash || 0);
      head.insertBefore(S.tabs.el, x); head.insertBefore(cash, x);
      S.note = h('p', { class: 'sh-note', role: 'status' }); m.box.append(S.note);
      m.esc = () => closeSheet();
      m.onclose = () => { clearTimeout(S.noteT); S.m = null; S.body = null; S.note = null; S.sheet = null; S.tabs = null; S.wallet = null; S.dot = null; };
      paintTab();
    }, opener);
  },
  update(dt) { stepCounters(dt); },
};
