// Prism Tag v2 — the shop (SPEC 12.5, 14.12): Blasters (large pictures by family, a page for each blaster: compare, try,
// buy, take it, upgrade), Finishes and Beams (one large picture of what is chosen, all of them beside it, the quiet ones
// first), Boosts and Cash (daily reward, today's tasks, real-money packs, redeem codes). What cannot be bought yet shows
// its price and its level; nothing here ever says what is missing. One sheet, opened from the home screen and from the results.
// The profile is only read and changed through core/economy.js; every change is followed by commit(G, why), and the
// sheet repaints on the bus event 'econ'. Screens hands its DOM kit to init(), so the two files do not import in a circle.
import { commit } from '../core/store.js';
import { WEAPONS, WEAPON_IDS, BLADE, FAMS, SKINS, BEAMS, BOOSTS, MARKS, gunAt, levelForXp } from '../core/const.js';
import {
  item, itemsOf, owns, equipped, markOf, stock, canBuy, buy, equip, setSlot, arm, tasksFor, dailyState, claimDaily,
  DAILY, CASH, MAX_ARMED, MAX_STOCK,
} from '../core/economy.js';
import { GUN_ICON } from '../hud/gunicons.js';
import { facts, compare, downsTable, traits } from './gunfacts.js';
import { makePics } from './gunpic.js';

let ctx = null, G = null, K = null;
const S = { tab: 'blasters', m: null, body: null, note: null, noteT: 0, sheet: null, tabs: null, wallet: null, dot: null, counters: new Set(), asked: {}, econ: 0, busy: false, uid: 0, code: '',
  fam: '', page: '', nums: false, pick: {}, at: 0, pics: null, pressed: null };      // page: the blaster whose page is open; nums: its numbers instead of the bars; pick: the finish and the beam looked at; at: how far the list was scrolled; pressed: the last control used

const TABS = [['blasters', 'Weapons'], ['finishes', 'Finishes'], ['beams', 'Tracers'], ['boosts', 'Boosts'], ['cash', 'Cash']];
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
// Flat drawings for small places and for phones without 3D: the silhouette traced from the model (GUN_ICON). Everywhere
// else the shop shows a picture of the real model (gunpic.js).
const STYLE_WORD = { plain: 'Solid', stripes: 'Stripes', camo: 'Camo', weave: 'Weave', metal: 'Polished', glow: 'Glow lines', flow: 'Flowing', holo: 'Holo', fade: 'Fade', patina: 'Heat-tempered', contour: 'Map lines', circuit: 'Circuit', marble: 'Marble' };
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
    case 'fade': return sv('linearGradient', { id: pid, gradientUnits: 'objectBoundingBox', x1: 0, y1: 0, x2: 1, y2: 0.2 }, [stop(0.1, body), stop(0.9, alt)]);
    case 'patina': return sv('linearGradient', lin(60, 18, { spreadMethod: 'repeat' }), [stop(0, body), stop(0.3, '#6a4a86'), stop(0.5, alt), stop(0.68, acc), stop(0.84, mixHex(s.body, 0x7fb0d8, 0.6)), stop(1, body)]);
    case 'contour': return sv('pattern', { ...user, width: 22, height: 14 }, [rect(0, 0, 22, 14, body), ...['M0 4c5-4 9 3 14 0s6-2 8 0', 'M0 9c6-3 8 2 13 0s6-3 9 0', 'M4 14c2-3 7-3 9 0'].map((d) => sv('path', { d, fill: 'none', stroke: alt, 'stroke-width': 0.9 }))]);
    case 'circuit': return sv('pattern', { ...user, width: 20, height: 14 }, [rect(0, 0, 20, 14, body), sv('path', { d: 'M0 3h7l3 3h10M4 14v-4h6l2 2M15 0v3', fill: 'none', stroke: alt, 'stroke-width': 1 }), sv('circle', { cx: 10, cy: 6, r: 1.3, fill: acc }), sv('circle', { cx: 4, cy: 10, r: 1.1, fill: acc })]);
    case 'marble': return sv('pattern', { ...user, width: 34, height: 22 }, [rect(0, 0, 34, 22, body), sv('path', { d: 'M0 6c8 3 11-5 19-1s8 6 15 2M6 22c1-6 8-6 10-11', fill: 'none', stroke: alt, 'stroke-width': 0.9 }), sv('path', { d: 'M22 22c1-7 6-5 12-9', fill: 'none', stroke: acc, 'stroke-width': 0.7 })]);
    default: return null;
  }
}
/** A blaster silhouette. skinId paints it with that finish (body, accent, pattern); without one it is plain stencil ink. */
export function gunArt(id, skinId, cls) {
  const w = WEAPONS[id] || WEAPONS.pulse, ic = GUN_ICON[w.id], s = skinId ? SKINS.find((x) => x.id === skinId) || null : null;
  const pid = 'shf' + (++S.uid), def = s ? finishPaint(s, pid) : null;
  const art = sv('svg', { viewBox: '0 0 ' + ic.w + ' ' + ic.h, 'data-gun': w.id, class: 'sc-gun' + (s ? ' sh-painted sh-st-' + s.style : '') + (cls ? ' ' + cls : ''), 'aria-hidden': 'true', focusable: 'false', preserveAspectRatio: cls ? 'xMidYMid meet' : 'xMinYMid meet' });
  if (def) art.append(sv('defs', {}, [def]));
  const fill = s ? (def ? 'url(#' + pid + ')' : hex(s.body)) : null, glow = !!s && s.style === 'glow';
  art.append(sv('path', { d: ic.d, 'fill-rule': 'evenodd', fill, class: s ? 'sh-skin' : null, stroke: glow ? hex(s.accent) : null }));
  return art;
}
/** The flat drawing gunpic.js puts in a place: plain while the real picture is on its way, painted when none will come. */
const flatArt = (id, skin, plain) => gunArt(id, plain ? null : skin, 'sh-gunart');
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

const gunName = (id, mk) => (WEAPONS[id] ? WEAPONS[id].name : 'Weapon') + ' ' + MARKS[mk === 2 || mk === 3 ? mk : 1].name;
const theName = (name) => (/^the /i.test(name) ? name : 'the ' + name);

// ---------------------------------------------------------------- words
function label(it) {
  if (it.kind === 'finish') return theName(it.name) + ' finish';
  if (it.kind === 'beam') return theName(it.name) + ' tracer';
  return it.name;
}
/** What the button of a thing that cannot be bought now says: "From level 4", "Buy" beside its price, "Get Mk II first". */
function lockText(c) {
  if (c.why === 'level') return 'From level ' + c.lvl;
  if (c.why === 'cash') return 'Buy';
  if (c.why === 'need') { const need = item(c.need); return need && need.kind === 'mark' ? 'Get ' + MARKS[need.mk].name + ' first' : 'Buy ' + theName(need ? need.name : 'weapon') + ' first'; }
  if (c.why === 'full') return 'Full (' + MAX_STOCK + ')';
  if (c.why === 'owned') return 'Owned';
  return 'Not for sale';
}
/** The same, as a sentence for a screen reader (the button itself shakes). */
function lockWhy(c, it) {
  const what = it.kind === 'mark' ? it.name : label(it), cap = what.charAt(0).toUpperCase() + what.slice(1);
  if (c.why === 'level') return cap + ' opens at level ' + c.lvl + '. You are level ' + levelForXp((prof().xp) || 0) + '.';
  if (c.why === 'cash') return cap + ' costs ' + num(it.price) + ' cash.';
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
  // it must not lie on what was just used (the code field and its button, a buy button low on the sheet): then it goes to the top
  n.classList.remove('sh-top');
  if (text && dodge(n)) n.classList.add('sh-top');
  if (text) S.noteT = setTimeout(() => { if (S.note === n) n.classList.remove('sh-on'); }, 4200);
}
/** For a screen reader only: what the buttons and pictures show anyway. */
function say(text) { if (S.say) S.say.textContent = text || ''; }
function dodge(n) {
  const r = n.getBoundingClientRect(), used = S.pressed && S.pressed.isConnected ? S.pressed : null, key = S.pressed && S.pressed.getAttribute('data-k');
  const same = !used && key && S.body ? [...S.body.querySelectorAll('[data-k]')].find((b) => b.getAttribute('data-k') === key) : null;      // painted anew since the tap
  return (S.tab === 'blasters' && !!S.page) || [used || same, S.body && S.body.querySelector('.sh-redeem')].some((el) => { if (!el || el === S.body) return false; const q = el.getBoundingClientRect(); return q.width > 0 && q.bottom > r.top - 6 && q.top < r.bottom + 2 && q.right > r.left && q.left < r.right; });
}
/** No: the control shakes once, with its sound. seen: the reason is also shown (only where the control cannot say it itself). */
function deny(btn, text, seen) {
  K.sfx('ui_deny'); if (seen) note(text, 'warn'); else say(text);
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

/** Look closer: the blaster over the whole sheet, on the same stage as at home. One tap anywhere, or back, closes it. */
function look(id, skin, mk, opener) {
  closeSheet();
  if (!S.m) return;
  const box = S.m.box, veil = h('button', { type: 'button', class: 'sh-look', id: 'shopLookBig', 'data-snd': 'ui_back', 'aria-label': 'Back' },
    S.pics.el(id, skin, { mk, cls: 'sh-look-pic', view: 'stage' }), h('span', { class: 'sh-look-t' }, h('b', { text: gunName(id, mk) }), h('span', { text: WEAPONS[id].cls + ' · ' + WEAPONS[id].code })));
  veil.addEventListener('click', closeSheet);
  const frozen = [...box.children];
  for (const n of frozen) n.setAttribute('inert', '');
  box.append(veil); S.pics.watch(veil);
  S.sheet = { veil, frozen, key: opener.getAttribute('data-k') };
  try { veil.focus({ preventScroll: true }); } catch (e) { /* not focusable */ }
}

// ---------------------------------------------------------------- buying and wearing
function doBuy(it, btn) {
  const r = buy(prof(), it.id, Date.now());
  if (!r.ok) { deny(btn, lockWhy(r, it)); return; }
  // The first one of a kind (or the first after the last was used up) is on for the next match, a rematch included:
  // whoever buys one between two matches wants it in the next. A boost kept off on purpose while in stock stays off.
  let on = false;
  if (it.kind === 'boost') { S.asked[it.id] = true; on = stock(prof(), it.ref) === 1 && !equipped(prof(), it.id) && arm(prof(), it.ref, true).ok; }
  K.sfx('ui_buy');
  S.fresh = it.id;                                                       // a light runs over its picture (css .sh-new), once
  commit(G, 'buy'); setTimeout(() => { S.fresh = ''; }, 0);
  const got = it.kind === 'mark' ? gunName(it.ref, it.mk) + ' is ready.' : it.kind === 'boost' ? it.name + ' bought. ' + (on ? 'It is on for your next match.' : 'You have ' + stock(prof(), it.ref) + '.') : it.name + ' is yours.';
  say(got + ' ' + num(r.cash) + ' cash left.');
  if (it.kind === 'blaster') focusOn('eq:0'); else if (it.kind === 'finish' || it.kind === 'beam') focusOn('take');
}
/** Buying asks once ("Buy Volt for 1,200?"). A boost only asks the first time: after that one tap buys one more. */
function askBuy(it, btn) {
  const p = prof(), c = canBuy(p, it.id);
  if (!c.ok) { deny(btn, lockWhy(c, it)); return; }
  if (it.kind === 'boost' && S.asked[it.id]) { doBuy(it, btn); return; }
  K.sfx('ui_go');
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
  K.sfx('ui_go'); commit(G, 'equip');
  say(it.name + (it.kind === 'beam' ? ' tracer' : ' finish') + ' equipped.');
}
function carry(id, i) {
  const p = prof(), r = setSlot(p, i, id);
  if (!r.ok) { deny(null, 'Buy it first.'); return; }
  K.sfx('ui_go'); commit(G, 'slot');
  say(WEAPONS[id].name + (i ? ' is your second weapon.' : ' is in your hand.'));
}
// ---------------------------------------------------------------- card parts
/** The one button of a card. o: { k, on, sub (a small second line), gold (the next step of this page), lock (it cannot be bought
 *  yet: 'cash' is only dimmed, everything else also gets the lock), done (already in use) }. */
function act(text, o) {
  const b = h('button', { type: 'button', class: 'sc-btn sh-act' + (o.lock ? ' sh-locked' : '') + (o.lock === 'cash' ? ' sh-dear' : '') + (o.done ? ' sh-done' : '') + (o.gold ? ' sh-gold' : ''), 'data-k': o.k, 'data-snd': 'off', 'aria-disabled': o.lock || o.done ? 'true' : null },
    o.lock && o.lock !== 'cash' ? K.icon('lock') : o.done ? K.icon('check') : null, h('span', { class: 'sc-btn-l' }, text, o.sub ? h('small', { text: o.sub }) : null));
  b.addEventListener('click', () => { if (o.done) return; o.on(b); });
  return b;
}
const stateRow = (left, right) => h('div', { class: 'sh-state' }, h('span', { text: left || '' }), right && right.nodeType ? right : h('b', { text: right || '' }));
/** Buy button, or the same button out of reach. */
function buyAct(it, k, word, gold) {
  const c = canBuy(prof(), it.id);
  return c.ok ? act(word || 'Buy', { k, gold, on: (b) => askBuy(it, b) }) : act(c.why === 'cash' && word ? word : lockText(c), { k, lock: c.why, on: (b) => deny(b, lockWhy(c, it)) });
}

// ---------------------------------------------------------------- tabs
/** Where a blaster is carried, in a word: the hand, the second place, or nowhere ('' ). */
const placeWord = (id) => (id === BLADE ? 'Always carried' : ['In hand', 'Second'][prof().slots.indexOf(id)] || '');
/** What it costs and from which level, always both (SPEC 14.12). */
const priceTag = (it) => [cashAmount(it.price), levelForXp(prof().xp || 0) < it.lvl ? h('span', { class: 'sh-lvl' }, K.icon('lock'), 'From level ' + it.lvl) : null];
/** One blaster: a large picture, its name, and the price with its level, or that it is yours and where it is carried. Tap = its page. */
function gunCard(id) {
  const p = prof(), it = item('b:' + id), w = WEAPONS[id], mk = markOf(p, id), mine = owns(p, it.id), at = placeWord(id);
  const b = h('button', { type: 'button', class: 'sh-card sh-gcard' + (mine && at ? ' sh-worn' : '') + (mine ? ' sh-mine' : ''), id: domId(it.id), 'data-k': it.id, 'data-snd': 'off' },
    S.pics.el(id, mine ? p.skin : 'stock', { mk, cls: 'sh-card-pic' }), h('span', { class: 'sh-gcard-t' }, h('b', { class: 'sh-card-n' }, w.name + ' ', mk > 1 ? h('em', { text: MARKS[mk].name }) : null),
      h('span', { class: 'sh-state' }, mine ? [h('span', { text: 'Yours' }), at ? h('em', { class: 'sh-slot', text: at }) : null] : priceTag(it))));
  b.addEventListener('click', () => { K.sfx('ui_tap'); openPage(id); });
  return b;
}
function tabBlasters() {
  if (S.page && WEAPONS[S.page]) return gunPage(S.page);
  if (!FAMS.some((f) => f[0] === S.fam)) S.fam = WEAPONS[prof().slots[0]].fam;
  const fam = K.seg({ label: 'Kinds of weapon', k: 'fam', id: 'shopFams', cls: 'sh-fams', value: S.fam, options: FAMS.map(([v, label]) => ({ v, label })), onpick: (v) => { S.fam = v; S.body.scrollTop = 0; paintTab(); } });
  const list = WEAPON_IDS.filter((id) => WEAPONS[id].fam === S.fam).map((id) => item('b:' + id)).sort((a, b) => a.price - b.price || a.lvl - b.lvl);
  return [fam.el, h('div', { class: 'sh-guns', 'data-n': list.length }, list.map((it) => gunCard(it.ref)))];
}
function openPage(id) { S.at = S.body ? S.body.scrollTop : 0; S.page = id; S.nums = false; S.fam = WEAPONS[id].fam; note(''); paintTab(); S.body.scrollTop = 0; focusOn('back'); }
function closePage() {
  const id = S.page; if (!id) return false;
  S.page = ''; note(''); paintTab(); S.body.scrollTop = S.at; focusOn('b:' + id);
  return true;
}
function focusOn(key) { const n = [...S.body.querySelectorAll('[data-k]')].find((b) => b.getAttribute('data-k') === key); try { n.focus({ preventScroll: true }); } catch (e) { /* not there */ } }
const mark = (d) => sv('svg', { viewBox: '0 0 10 10', class: 'sh-cmp sh-cmp-' + (d > 0 ? 'up' : 'down'), 'aria-hidden': 'true', focusable: 'false' }, [sv('path', { d: d > 0 ? 'M5 1.500l4 7H1z' : 'M5 8.500l4-7H1z' })]);
/** The four things that tell blasters apart, in plain words; the exact numbers wait behind "All numbers". */
const BARS = { Damage: 'Power', 'Rate of fire': 'Speed', Range: 'Range', Control: 'Steady' };
/** Everything about one blaster on one screen: a large picture and the next step on the left, how it compares on the right. */
function gunPage(id) {
  const p = prof(), it = item('b:' + id), mk = markOf(p, id), w = gunAt(id, mk), mine = owns(p, it.id), blade = id === BLADE, at = mine && !blade ? p.slots.indexOf(id) : -1;
  const hand = p.slots[0], ref = hand !== id ? gunAt(hand, markOf(p, hand)) : null, cmp = ref ? compare(w, ref) : [], skin = mine ? p.skin : 'stock';
  const back = h('button', { type: 'button', class: 'sc-btn sh-back', id: 'shopBack', 'data-k': 'back', 'data-snd': 'off', 'aria-label': 'Back to all weapons' }, K.icon('back'));
  back.addEventListener('click', () => { K.sfx('ui_back'); closePage(); });
  const buttons = [];
  if (blade) buttons.push(act('Always carried', { k: 'have', done: true }));
  else if (!mine) { const b = buyAct(it, it.id, '', true); b.id = 'shopBuyGun'; b.append(cashAmount(it.price)); buttons.push(b); }
  else for (const i of [0, 1]) {
    const go = (x) => { S.pressed = x; carry(id, i); }, b = at === i ? act(i ? 'Second weapon' : 'In your hand', { k: 'eq:' + i, done: true })
      : act(i ? 'As second weapon' : 'Take it', { k: 'eq:' + i, gold: !i, sub: at >= 0 ? 'Swap the two' : 'Instead of ' + WEAPONS[p.slots[i]].name, on: go });
    b.id = 'shopEquip' + (i + 1); buttons.push(b);
  }
  const client = mod('Client');
  const go = G.phase === 'home' && client ? K.button('Try it', { id: 'shopTry', k: 'try', cls: 'sh-try', snd: 'off', on: (e) => tryOut(id, e.currentTarget) }) : null;
  const pic = h('button', { type: 'button', class: 'sh-pg-look' + (S.fresh === it.id || S.fresh === 'm:' + id + ':' + mk ? ' sh-new' : ''), id: 'shopLook', 'data-k': 'look', 'aria-label': 'Look at the ' + gunName(id, mk) + ' up close' },
    S.pics.el(id, skin, { mk, cls: 'sh-pg-pic', view: 'stage' }));
  pic.addEventListener('click', () => look(id, skin, mk, pic));
  const left = h('div', { class: 'sh-pg-l' },
    h('div', { class: 'sh-pg-h' }, back, h('div', {}, h('h3', { class: 'sh-card-n', id: 'shopGun' }, w.name + ' ', mk > 1 ? h('em', { text: MARKS[mk].name }) : null), h('span', { class: 'sc-label', text: w.cls })), mine ? h('span', { class: 'sh-yours' }, K.icon('check'), 'Yours') : null),
    h('div', { class: 'sh-pg-stage' }, pic, go), h('div', { class: 'sh-pg-act' }, buttons));

  const t = downsTable(w), next = !blade && mk + 1 < MARKS.length ? mk + 1 : 0, all = facts(w);
  const more = h('button', { type: 'button', class: 'sc-btn sh-nums', id: 'shopNums', 'data-k': 'nums', 'aria-pressed': S.nums ? 'true' : 'false' }, h('span', { class: 'sc-btn-l', text: S.nums ? 'Bars' : 'All numbers' }));
  more.addEventListener('click', () => { S.nums = !S.nums; paintTab(); });
  const bar = (f, word) => {
    const c = cmp.find((x) => x.k === f.k), see = !!c && c.d && (S.nums || Math.abs(Math.round(c.v * 100) - Math.round(f.v * 100)) >= 3), fill = h('i'), line = h('span', { class: 'sc-bar-t' }, fill); fill.style.width = (f.v * 100).toFixed(0) + '%';
    if (c) { const m = h('u'); m.style.left = (c.v * 100).toFixed(0) + '%'; line.append(m); }
    return h('div', { class: 'sh-fact' + (S.nums ? ' sh-fact-n' : ''), 'data-f': f.k }, h('span', { text: word }), line, S.nums ? h('b', { class: 'sc-mono', text: f.t }) : null,
      h('span', { class: 'sh-fact-c' }, see ? [mark(c.d), h('span', { class: 'sh-sr', text: c.d > 0 ? ' better' : ' worse' })] : null));
  };
  const right = h('div', { class: 'sh-pg-r' + (S.nums ? ' sh-has-n' : '') },
    h('div', { class: 'sh-pg-top' }, h('p', { class: 'sh-pg-cap', id: 'shopCmp' }, ref ? [h('u', { 'aria-hidden': 'true' }), h('span', { text: 'Your ' + (ref.mk > 1 ? gunName(hand, ref.mk) : WEAPONS[hand].name) })] : h('span', { text: 'In your hand now' })), more),
    h('div', { class: 'sh-facts' }, S.nums ? all.map((f) => bar(f, f.k)) : all.filter((f) => BARS[f.k]).map((f) => bar(f, BARS[f.k])),
      S.nums && !blade ? h('div', { class: 'sh-fact sh-fact-2' }, h('span', { text: 'Magazine' }), h('b', { class: 'sc-mono', text: String(w.mag) }), h('span', { text: 'Reload' }), h('b', { class: 'sc-mono', text: w.reload + ' s' })) : null),
    S.nums ? h('table', { class: 'sh-downs', id: 'shopDowns' }, h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: blade ? 'Swings to down' : 'Shots to down' }), t.cols.map((c) => h('th', { scope: 'col', text: c })))),
      h('tbody', {}, t.rows.map((r) => h('tr', {}, h('th', { scope: 'row', text: r.k }), r.v.map((n) => h('td', { class: 'sc-mono', 'aria-label': n ? null : 'out of range', text: n ? String(n) : '–' }))))))
      : h('p', { class: 'sh-card-p', text: traits(w).join(' · ') }));
  if (next && mine && !S.nums) {
    const up = item('m:' + id + ':' + next), b = gunAt(id, next), row = (k, a, z) => h('span', {}, k + ' ', h('b', { class: 'sc-mono', text: a + '→' + z }));
    right.append(h('div', { class: 'sh-up', id: domId(up.id) }, h('div', { class: 'sh-up-h' }, h('b', { class: 'sh-up-t', text: MARKS[next].name + ' upgrade' }), cashAmount(up.price)),
      h('p', { class: 'sh-up-rows' }, row('Damage', n1(w.dmg), n1(b.dmg)), row('Magazine', w.mag, b.mag), row('Reload', w.reload, b.reload)), buyAct(up, up.id, 'Upgrade')));
  } else if (!next && !blade && !S.nums) right.append(h('div', { class: 'sh-up sh-up-max', id: domId('m:' + id + ':' + mk) }, h('b', { class: 'sh-up-t', text: MARKS[mk].name }), h('span', { class: 'sh-up-s', text: 'Fully upgraded' })));
  return [h('div', { class: 'sh-page', role: 'group', 'aria-labelledby': 'shopGun' }, left, right)];
}
/** The range with this blaster, owned or not (SPEC 14.9). Called inside the tap: an iPhone asks for its motion sensors there. */
async function tryOut(id, btn) {
  if (S.busy) return;
  K.sfx('ui_tap'); K.goFull();
  S.busy = true; if (btn) btn.disabled = true;
  let ok = false;
  try { ok = (await mod('Client').tryOut(id)) !== false; } catch (e) { ok = false; }
  S.busy = false; if (btn) btn.disabled = false;
  if (!ok) deny(btn, 'The range did not open. Try again.', true);
}
/** The finishes that look like something somebody would paint on a real weapon; they come first, the bright ones after them. */
const QUIET = new Set(['stock', 'range', 'frost', 'arctic', 'carbon', 'digital', 'contour', 'temper']);
/** Finishes and beams: what is looked at, large, with its one button on the left; all of them on the right. Tap one to look at it. */
function shelf(kind, groups, big, small, sub) {
  const p = prof(), all = itemsOf(kind), cur = all.find((x) => x.id === S.pick[kind]) || all.find((x) => equipped(p, x.id)) || all[0], worn = equipped(p, cur.id), mine = owns(p, cur.id);
  const take = worn ? act('Equipped', { k: 'take', done: true }) : mine ? act('Equip', { k: 'take', gold: true, on: () => wear(cur) }) : buyAct(cur, 'take', '', true);
  take.id = 'shopTake'; if (!mine) take.append(cashAmount(cur.price));
  const cell = (it) => {
    const on = equipped(p, it.id), own = owns(p, it.id), b = h('button', { type: 'button', class: 'sh-card sh-tile' + (on ? ' sh-worn' : '') + (own ? ' sh-mine' : '') + (it === cur ? ' sh-pick-on' : ''), id: domId(it.id), 'data-k': it.id, 'data-snd': 'off', 'aria-pressed': it === cur ? 'true' : 'false' },
      h('span', { class: 'sh-art' }, small(it)), h('b', { class: 'sh-card-n', text: it.name }), h('span', { class: 'sh-state' }, on ? h('em', { class: 'sh-slot', text: 'Equipped' }) : own ? h('span', { text: 'Yours' }) : cashAmount(it.price)));
    b.addEventListener('click', () => { K.sfx('ui_tap'); S.pick[kind] = it.id; paintTab(); });
    return b;
  };
  return [h('div', { class: 'sh-shelf' },
    h('div', { class: 'sh-shelf-l' }, h('div', { class: 'sh-shelf-pic' + (S.fresh === cur.id ? ' sh-new' : '') }, big(cur)),
      h('div', { class: 'sh-shelf-t' }, h('b', { class: 'sh-card-n', id: 'shopPicked', text: cur.name }), h('span', { text: sub(cur) })), take),
    h('div', { class: 'sh-shelf-r' }, groups(all).map(([name, list]) => [name ? h('h3', { class: 'sc-label', text: name }) : null, h('div', { class: 'sh-tiles' }, list.map(cell))])))];
}
function tabFinishes() {
  const gun = prof().slots[0], mk = markOf(prof(), gun), quiet = (it) => QUIET.has(it.ref);
  return shelf('finish', (all) => [['Natural', all.filter(quiet)], ['Bright', all.filter((it) => !quiet(it))]], (it) => S.pics.el(gun, it.ref, { mk, cls: 'sh-pg-pic', view: 'stage' }),
    (it) => S.pics.el(gun, it.ref, { mk, cls: 'sh-art-pic' }), (it) => STYLE_WORD[SKINS.find((x) => x.id === it.ref).style] || '');
}
function tabBeams() {
  const tint = (WEAPONS[prof().slots[0]] || WEAPONS.pulse).tint, of = (it) => BEAMS.find((x) => x.id === it.ref), art = (it) => beamArt(of(it), tint);
  return shelf('beam', (all) => [['', all]], art, art, (it) => (of(it).tint === 'cycle' ? 'Every colour' : of(it).tint == null ? 'Weapon colour' : 'Shot colour'));
}
function boostCard(it) {
  const p = prof(), b = BOOSTS[it.ref], n = stock(p, it.ref), on = equipped(p, it.id);
  const sw = K.toggle({ id: 'shopUse-' + it.ref, label: 'Use next match', value: on, onchange: (v) => {
    const r = arm(prof(), it.ref, v);
    if (!r.ok) { sw.set(!v); deny(sw.el, r.why === 'max' ? 'Two boosts at most. Switch one off first.' : 'Buy one first.', true); return; }
    K.sfx('ui_switch'); commit(G, 'arm');
  } });
  sw.el.setAttribute('data-k', 'use:' + it.ref); sw.el.setAttribute('data-snd', 'off'); sw.el.classList.add('sh-use'); sw.el.hidden = !n && !on;      // nothing to switch on before one is there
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
  for (const id of g.items || []) { const it = item(id); if (it) out.push(it.name + (it.kind === 'finish' ? ' finish' : it.kind === 'beam' ? ' tracer' : '')); }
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
    else deny(null, (r && typeof r.text === 'string' && r.text) || PAY_WHY[why] || (kind === 'code' ? 'That code did not work. Check it and try again.' : 'That did not go through. Try again.'), true);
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
    const go = () => { const code = input.value.trim(); if (!code) { deny(input, Pay.canKeys ? 'Enter your key first.' : PAY_WHY.empty, true); input.focus(); return; } K.sfx('ui_tap'); payCall('code', () => Pay.redeem(code)); };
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
  S.body.classList.toggle('sh-on-page', S.tab === 'blasters' && !!S.page);
  K.swapKids(S.body, TAB[S.tab]());
  S.pics.watch(S.body);
  if (S.dot) S.dot.hidden = !dailyInfo().ready;
  if (S.wallet) S.wallet.set(prof().cash || 0);
}
function onEcon() {
  S.econ++;
  if (S.m) paintTab();
}

export const Shop = {
  /** kit = the DOM helpers of screens.js: { h, icon, button, seg, toggle, openModal, swapKids, sfx, num, goFull }. */
  init(c, kit) {
    if (ctx) return;
    ctx = c; G = c.G; K = kit || null;
    S.pics = makePics({ vm: () => mod('Viewmodel'), art: flatArt, h });
    c.bus.on('econ', onEcon);
  },
  /** Open the shop on a tab: 'blasters' | 'finishes' | 'beams' | 'boosts' | 'cash' (left out = the last one shown).
   *  gun: straight to the page of this blaster (back from trying it). */
  open(tab, opener, gun) {
    if (!K || !G || !G.profile) return null;
    if (Object.prototype.hasOwnProperty.call(TAB, tab)) S.tab = tab;
    S.at = 0; S.nums = false; S.pick = {}; S.page = Object.prototype.hasOwnProperty.call(WEAPONS, gun) ? gun : ''; S.fam = WEAPONS[S.page || prof().slots[0]].fam;
    return K.openModal('shop', 'Shop', (body, foot, m) => {
      S.m = m; S.body = body; S.sheet = null;
      const head = m.box.querySelector('.sc-modal-head'), x = head.lastChild;
      S.tabs = K.seg({ label: 'Shop sections', k: 'shoptab', id: 'shopTabs', cls: 'sh-tabs', value: S.tab, options: TABS.map(([v, text]) => ({ v, label: text })),
        onpick: (v) => { S.tab = v; S.page = ''; S.pick = {}; body.scrollTop = 0; note(''); paintTab(); } });
      for (const b of S.tabs.el.children) b.id = 'shopTab-' + b.getAttribute('data-v');
      S.dot = h('i', { class: 'sc-dot', hidden: true }, h('span', { class: 'sh-sr', text: ' (daily reward waiting)' })); S.tabs.el.lastChild.append(S.dot);
      const cash = cashAmount(prof().cash || 0, { cls: 'sh-wallet', id: 'shopCash' });
      S.wallet = counter(cash.querySelector('.sh-cash-n'), prof().cash || 0);
      head.insertBefore(S.tabs.el, x); head.insertBefore(cash, x);
      S.note = h('p', { class: 'sh-note', role: 'status' }); S.say = h('p', { class: 'sh-sr sh-say', role: 'status' }); m.box.append(S.note, S.say);
      body.addEventListener('click', (e) => { S.pressed = (e.target.closest && e.target.closest('button, input')) || null; }, true);
      m.esc = () => closeSheet() || closePage();
      m.onclose = () => { S.pics.drop(); clearTimeout(S.noteT); S.page = ''; S.pressed = null; S.m = null; S.body = null; S.note = null; S.say = null; S.sheet = null; S.tabs = null; S.wallet = null; S.dot = null; };
      paintTab();
    }, opener);
  },
  update(dt) { stepCounters(dt); },
};
