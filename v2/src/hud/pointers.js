// Prism Tag v2 — edge pointers (SPEC 13.9): where the bots are when they are outside the view.
// Bots only: a person is never pointed at (finding people is the game). Two at most: the nearest one, with its metres, and whoever is
// hitting me; an upgrade to pick is always pointed at. An arrow moves once when it comes and then stands still. The DOM is built once
// inside #ptr, a sibling under #hud; update() sorts at 10 Hz and writes only what changed.
import { HOSTILE, bossOf, PERKS } from '../core/const.js';
import { G } from '../core/state.js';
import { View } from '../core/view.js';
import { bus } from '../core/bus.js';
import { Store } from '../core/store.js';
import { calmer } from '../core/calm.js';
import { inkOf } from './ink.js';

export const SIDE = 3;                    // places a side (three upgrades can lie on one)
export const MOST = 2;                    // bots pointed at, both sides together
const SLOTS = [38, 49, 60];               // the pro screen: where they sit, in % of the stage height, under the feed, over the buttons
const EVERY = 0.1;                        // seconds between sorts
const EDGE = 0.04;                        // a bot whose middle is this close to the edge (share of the width) is out of view
const KEEP = 0.07;                        // a bot straight behind keeps its side until it is this far (share of the width) across
const AIM_Y = 1.2;                        // metres: the height of a bot's middle
const NEARER = [1, 0.15];                 // another one takes the arrow over when it is nearer by this many metres and this share
const HIT_FOR = 4;                        // seconds the one who hit me is pointed at
const TURN_FOR = 3;                       // seconds the first arrow of all says what to do

/** Which side a screen point is on: -1 left, 1 right, 0 inside the view. A point behind the camera is mirrored by
 *  the projection; `was` (the side it had) wins while it is close to straight behind. */
export function sideOf(x, behind, w, was) {
  if (!behind) return x < w * EDGE ? -1 : x > w * (1 - EDGE) ? 1 : 0;
  const off = x - w / 2;
  if (was && Math.abs(off) < w * KEEP) return was;
  return off < 0 ? 1 : -1;
}

/** Who gets a pointer. list: [{id, x, behind, d, v}] (stage px, metres, the player), was: Map id -> side,
 *  mem: { near: id the arrow with the metres is on, by: id of who hits me, or null }. Returns out = [left[], right[]] holding the
 *  list's own items, each given `.side` and `.main` (it says how far). */
export function pick(list, w, was, mem, out) {
  out[0].length = out[1].length = 0;
  let near = null, held = null, by = null, boss = null;
  for (let i = 0; i < list.length; i++) {
    const it = list[i]; it.main = false;
    it.side = sideOf(it.x, it.behind, w, was ? was.get(it.id) : 0); if (!it.side) continue;
    if (it.v.perk) { put(out, it); continue; }
    if (!near || it.d < near.d) near = it;
    if (it.id === mem.near) held = it;
    if (it.id === mem.by) by = it;
    if (it.v.boss) boss = it;
  }
  if (held && near !== held && held.d - near.d < Math.max(NEARER[0], held.d * NEARER[1])) near = held;
  mem.near = near ? near.id : null;
  if (!near) return out;
  near.main = true; put(out, near);
  const more = by && by !== near ? by : boss && boss !== near ? boss : null; if (more) put(out, more);
  return out;
}
function put(out, it) { const side = out[it.side < 0 ? 0 : 1]; if (side.length < SIDE) side.push(it); }

const CHEV = '<svg class="p-ch" viewBox="0 0 10 16" aria-hidden="true"><path class="p-bk" d="M8 1.5 2 8l6 6.5"/><path d="M8 1.5 2 8l6 6.5"/></svg>';
const S = { ctx: null, root: null, items: [[], []], show: false, at: -1, pool: [], n: 0, was: new Map(), mem: { near: null, by: null }, hitAt: -9, turnAt: 0, told: false, picked: [[], []], T: { x: 0, y: 0, behind: false } };

function build() {
  const hud = document.getElementById('hud'); if (!hud || !hud.parentNode) return null;
  const root = document.createElement('div'); root.id = 'ptr'; root.setAttribute('aria-hidden', 'true');
  for (let side = 0; side < 2; side++) for (let i = 0; i < SIDE; i++) {
    const el = document.createElement('div'); el.className = 'p-it'; el.dataset.side = side ? 'r' : 'l'; el.style.top = SLOTS[i] + '%';
    el.innerHTML = '<i>' + CHEV + CHEV + '</i><b></b>';
    root.appendChild(el);
    S.items[side].push({ el, ch: el.firstChild, txt: el.lastChild, dir: side ? 1 : -1, id: null, on: false, behind: false, label: '', tint: '' });
  }
  hud.parentNode.insertBefore(root, hud);
  return root;
}

/** What a pointer says: what the thing is, or how far the nearest bot is; whoever hits me has no words. The first arrow this phone ever shows says what it is for. */
function labelOf(it, now) {
  const v = it.v;
  if (v.boss) { const b = bossOf(v.boss); return (b ? b.name : 'Boss').toUpperCase(); }
  if (v.perk && PERKS[v.perk]) return PERKS[v.perk].name.toUpperCase();
  if (!it.main) return '';
  if (!S.told) {
    if (!S.turnAt) S.turnAt = now;
    if (now - S.turnAt < TURN_FOR) return 'Turn';
    S.told = true; Store.set('turned', 1);
  }
  return Math.max(1, Math.round(it.d)) + ' m';
}
function tintOf(v) {
  const t = v.boss ? bossOf(v.boss) : v.perk ? PERKS[v.perk] : null;
  return inkOf(t ? t.tint : HOSTILE.int);
}

const COME = [[0], [5], [0], [5], [0]];      // px towards the edge: twice, once
function paint(slot, it, now) {
  if (!it) { slot.id = null; if (slot.on) { slot.on = false; slot.el.classList.remove('is-on'); } return; }
  const label = labelOf(it, now), tint = tintOf(it.v);
  if (label !== slot.label) { slot.label = label; slot.txt.textContent = label; }
  if (tint !== slot.tint) { slot.tint = tint; slot.el.style.color = tint; }
  if (it.behind !== slot.behind) { slot.behind = it.behind; slot.el.classList.toggle('is-behind', it.behind); }
  if (!slot.on) { slot.on = true; slot.el.classList.add('is-on'); }
  if (it.id !== slot.id) { slot.id = it.id; if (slot.ch.animate && !calmer()) slot.ch.animate(COME.map((k) => ({ transform: 'translateX(' + k[0] * slot.dir + 'px)' })), { duration: 700, easing: 'ease-in-out' }); }
}

function refresh(now) {
  const R = S.ctx && S.ctx.R, s = G.self; if (!R || !R.toScreen) return;
  let n = 0;
  for (const v of G.players.values()) {
    if (v.isMe || !v.alive || !v.bot || !v.foe || v.away || v.outside) continue;
    const x = v.rx != null ? v.rx : v.x, z = v.rz != null ? v.rz : v.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    R.toScreen(x, AIM_Y, z, S.T);
    const it = S.pool[n] || (S.pool[n] = { id: '', x: 0, behind: false, d: 0, side: 0, main: false, v: null });
    it.id = v.id; it.x = S.T.x; it.behind = !!S.T.behind; it.d = Math.hypot(x - s.x, z - s.z); it.v = v; n++;
  }
  const list = S.pool.slice(0, n);
  if (now - S.hitAt > HIT_FOR || now < S.hitAt) S.mem.by = null;
  pick(list, View.w, S.was, S.mem, S.picked);
  S.was.clear(); for (let i = 0; i < n; i++) if (list[i].side) S.was.set(list[i].id, list[i].side);
  for (let side = 0; side < 2; side++) for (let i = 0; i < SIDE; i++) paint(S.items[side][i], S.picked[side][i], now);
  S.n = S.picked[0].length + S.picked[1].length;
}

export const Pointers = {
  init(ctx) {
    S.ctx = ctx; if (S.root) return;
    S.root = build(); S.told = !!Store.get('turned', 0);
    bus.on('damage', (e) => { if (e && e.me && e.by && e.by !== G.meId) { S.mem.by = e.by; S.hitAt = G.now; } });
  },
  /** Every frame; the sorting itself runs at 10 Hz. Shown in live play only: not tagged out, paused, on the board or scoped in. */
  update(dt, now) {
    const root = S.root; if (!root) return;
    const s = G.self, inp = G.input;
    const show = G.phase === 'play' && !!s && !!s.alive && !G.paused && !(inp && inp.board) && !(s.ads > 0.5);
    if (show !== S.show) { S.show = show; root.classList.toggle('on', show); if (!show) S.at = -1; }
    if (!show || (S.at >= 0 && now - S.at < EVERY && now >= S.at)) return;
    S.at = now; refresh(now);
  },
  /** For tests: how many pointers are lit, and what each side shows. */
  state() {
    const side = (k) => S.items[k].filter((q) => q.on).map((q) => ({ label: q.label, behind: q.behind, tint: q.tint }));
    return { show: S.show, n: S.n, left: side(0), right: side(1) };
  },
};
