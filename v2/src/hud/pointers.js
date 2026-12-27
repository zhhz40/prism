// Prism Tag v2 — edge pointers (SPEC 13.9): where the drones are when they are outside the view.
// Drones only: a person is never pointed at (finding people is the game). The DOM is built once inside #ptr,
// a sibling under #hud; update() re-sorts a pool of six at 10 Hz and writes only what changed.
import { HOSTILE, bossOf, PERKS } from '../core/const.js';
import { G } from '../core/state.js';
import { View } from '../core/view.js';
import { inkOf } from './ink.js';

export const SIDE = 3;                    // pointers a side
const SLOTS = [38, 49, 60];               // where they sit, in % of the stage height: under the feed, over the buttons
const EVERY = 0.1;                        // seconds between re-sorts
const EDGE = 0.04;                        // a drone whose middle is this close to the edge (share of the width) is out of view
const KEEP = 0.07;                        // a drone straight behind keeps its side until it is this far (share of the width) across
const AIM_Y = 1.2;                        // metres: the height of a drone's middle

/** Which side a screen point is on: -1 left, 1 right, 0 inside the view. A point behind the camera is mirrored by
 *  the projection; `was` (the side it had) wins while it is close to straight behind. */
export function sideOf(x, behind, w, was) {
  if (!behind) return x < w * EDGE ? -1 : x > w * (1 - EDGE) ? 1 : 0;
  const off = x - w / 2;
  if (was && Math.abs(off) < w * KEEP) return was;
  return off < 0 ? 1 : -1;
}

/** Up to SIDE pointers a side, nearest first. list: [{id, x, behind, d, ...}] (stage px, metres), was: Map id -> side.
 *  Returns out = [left[], right[]] holding the list's own items, each given `.side`. */
export function pick(list, w, was, out) {
  const L = out[0], R = out[1]; L.length = 0; R.length = 0;
  list.sort(byDist);
  for (let i = 0; i < list.length; i++) {
    const it = list[i], side = sideOf(it.x, it.behind, w, was ? was.get(it.id) : 0);
    it.side = side;
    if (side < 0) { if (L.length < SIDE) L.push(it); } else if (side > 0) { if (R.length < SIDE) R.push(it); }
  }
  return out;
}
const byDist = (a, b) => a.d - b.d;

const CHEV = '<svg class="p-ch" viewBox="0 0 10 16" aria-hidden="true"><path class="p-bk" d="M8 1.5 2 8l6 6.5"/><path d="M8 1.5 2 8l6 6.5"/></svg>';
const S = { ctx: null, root: null, items: [[], []], show: false, at: -1, pool: [], n: 0, was: new Map(), picked: [[], []], T: { x: 0, y: 0, behind: false } };

function build() {
  const hud = document.getElementById('hud'); if (!hud || !hud.parentNode) return null;
  const root = document.createElement('div'); root.id = 'ptr'; root.setAttribute('aria-hidden', 'true');
  for (let side = 0; side < 2; side++) for (let i = 0; i < SIDE; i++) {
    const el = document.createElement('div'); el.className = 'p-it'; el.dataset.side = side ? 'r' : 'l'; el.style.top = SLOTS[i] + '%';
    el.innerHTML = CHEV + CHEV + '<b></b>';
    root.appendChild(el);
    S.items[side].push({ el, txt: el.lastChild, on: false, behind: false, label: '', tint: '' });
  }
  hud.parentNode.insertBefore(root, hud);
  return root;
}

/** What a pointer says: the distance, or what the thing is when it is not a plain drone. */
function labelOf(v, d) {
  if (v.boss) { const b = bossOf(v.boss); return (b ? b.name : 'Boss').toUpperCase(); }
  if (v.perk && PERKS[v.perk]) return PERKS[v.perk].name.toUpperCase();
  return Math.max(1, Math.round(d)) + ' m';
}
function tintOf(v) {
  const t = v.boss ? bossOf(v.boss) : v.perk ? PERKS[v.perk] : null;
  return inkOf(t ? t.tint : HOSTILE.int);
}

function paint(slot, it) {
  if (!it) { if (slot.on) { slot.on = false; slot.el.classList.remove('is-on'); } return; }
  const label = labelOf(it.v, it.d), tint = tintOf(it.v);
  if (label !== slot.label) { slot.label = label; slot.txt.textContent = label; }
  if (tint !== slot.tint) { slot.tint = tint; slot.el.style.color = tint; }
  if (it.behind !== slot.behind) { slot.behind = it.behind; slot.el.classList.toggle('is-behind', it.behind); }
  if (!slot.on) { slot.on = true; slot.el.classList.add('is-on'); }
}

function refresh() {
  const R = S.ctx && S.ctx.R, s = G.self; if (!R || !R.toScreen) return;
  let n = 0;
  for (const v of G.players.values()) {
    if (v.isMe || !v.alive || !v.bot || !v.foe || v.away || v.outside) continue;
    const x = v.rx != null ? v.rx : v.x, z = v.rz != null ? v.rz : v.z;
    if (!Number.isFinite(x) || !Number.isFinite(z)) continue;
    R.toScreen(x, AIM_Y, z, S.T);
    const it = S.pool[n] || (S.pool[n] = { id: '', x: 0, behind: false, d: 0, side: 0, v: null });
    it.id = v.id; it.x = S.T.x; it.behind = !!S.T.behind; it.d = Math.hypot(x - s.x, z - s.z); it.v = v; n++;
  }
  const list = S.pool.slice(0, n);
  pick(list, View.w, S.was, S.picked);
  S.was.clear(); for (let i = 0; i < n; i++) if (list[i].side) S.was.set(list[i].id, list[i].side);
  for (let side = 0; side < 2; side++) for (let i = 0; i < SIDE; i++) paint(S.items[side][i], S.picked[side][i]);
  S.n = S.picked[0].length + S.picked[1].length;
}

export const Pointers = {
  init(ctx) { S.ctx = ctx; if (!S.root) S.root = build(); },
  /** Every frame; the sorting itself runs at 10 Hz. Shown in live play only: not tagged out, paused, on the board or scoped in. */
  update(dt, now) {
    const root = S.root; if (!root) return;
    const s = G.self, inp = G.input;
    const show = G.phase === 'play' && !!s && !!s.alive && !G.paused && !(inp && inp.board) && !(s.ads > 0.5);
    if (show !== S.show) { S.show = show; root.classList.toggle('on', show); if (!show) S.at = -1; }
    if (!show || (S.at >= 0 && now - S.at < EVERY && now >= S.at)) return;
    S.at = now; refresh();
  },
  /** For tests: how many pointers are lit, and what each side shows. */
  state() {
    const side = (k) => S.items[k].filter((q) => q.on).map((q) => ({ label: q.label, behind: q.behind, tint: q.tint }));
    return { show: S.show, n: S.n, left: side(0), right: side(1) };
  },
};
