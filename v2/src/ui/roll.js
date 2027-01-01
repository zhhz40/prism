// Prism Tag - the roll call (SPEC 15.3, 11.2.1): with three people or more one of them points the phone at each of the others once, name after name. A ring round the person fills in about a second and a half, and what they wear has
// that name on all phones of the match. Skip, and the phones find out by themselves while you play.
import { G } from '../core/state.js';
import { View } from '../core/view.js';
import { clamp } from '../core/util.js';
import { Cloth } from '../client/outfit.js';

const FILL = 1.3, LONG = 3.5, REST = 0.7, LOOKS = 3;      // seconds the ring takes, and where somebody called a moment ago looks the same (then it may be him again); seconds between two names; looks that have to have read the clothes
const HEAD = 66;                                         // px: the name stands over the picture there
const WAIT = 20;                                         // seconds the finder may take to load
/** Who is asked for, and how far the ring is. people: [{id, name}]. Numbers in, numbers out. */
export class RollCall {
  constructor(people) { this.left = people.slice(); this.named = []; this.met = null; this.used = new Set(); this.id = 0; this.k = 0; this.wait = 0; }
  get who() { return this.left[0] || null; }
  /** One frame. id: the number of the person under the dot (G.pose.box), 0: nobody. -> { of, w } for the other phones when the ring is full, else null. */
  step(id, dt, now) {
    if (!this.who || now < this.wait) return null; if (this.used.has(id)) id = 0;                     // the phone still points at the one who has just been named
    if (!(id > 0)) { this.k = Math.max(0, this.k - 2 * dt); return null; } if (id !== this.id) { this.id = id; this.k = 0; }
    const r = Cloth.find(id), sure = !!r && r.n >= LOOKS; this.k = Math.min(sure ? 1 : 0.85, this.k + dt / (r && Cloth.alike(id, this.named) ? LONG : FILL)); if (this.k < 1) return null;
    const of = this.who.id, w = Cloth.call(id, of, now); if (!w) return null; this.used.add(id); this.named.push(of); this.left.shift(); this.id = 0; this.k = 0; this.wait = now + REST; return { of, w };
  }
  /** Who is here now: whoever has left is not asked for, whoever has come since the last time is. */
  keep(here) {
    const who = this.who; for (let i = this.left.length - 1; i >= 0; i--) if (!here.some((p) => p.id === this.left[i].id)) this.left.splice(i, 1);
    for (const p of here) if (this.met && !this.met.has(p.id) && !Cloth.knows(p.id) && !this.left.some((q) => q.id === p.id)) this.left.push(p); this.met = new Set([...(this.met || []), ...here.map((p) => p.id)]); if (this.who !== who) { this.id = 0; this.k = 0; }
  }
  /** Not here just now: the others first. */
  later() { if (this.left.length > 1) this.left.push(this.left.shift()); this.id = 0; this.k = 0; }
}

const SVG = 'http://www.w3.org/2000/svg', shape = (name, o) => { const e = document.createElementNS(SVG, name); for (const k in o) e.setAttribute(k, o[k]); return e; };
/** ui: {h, button, openModal, closeModal, sfx, buzz}; o: {people, here () -> [{id, name}] everybody it could ask for now, or null: the lobby or the results are gone; opener, tell ({of, w}): for the other phones, done (skipped, off): afterwards; off: the call is off, nothing follows}. */
export function openRoll(ui, o) {
  const { h, button, openModal, closeModal, sfx, buzz } = ui, R = new RollCall(o.people), from = performance.now() / 1000; let last = from, over = 0, left = false, said = '', asked = from;
  const full = shape('circle', { cx: 50, cy: 50, r: 47, pathLength: 100, class: 'sc-roll-full' }), ring = shape('svg', { viewBox: '0 0 100 100', class: 'sc-roll-ring', 'aria-hidden': 'true' }); ring.append(shape('circle', { cx: 50, cy: 50, r: 47 }), full);
  const at = { x: View.w / 2, y: View.h / 2, d: 110 }, hint = h('p', { class: 'sc-roll-say', role: 'status' }); let title = null, next = null;
  const say = (head, line) => { if (said === head + line) return; said = head + line; title.textContent = head; hint.textContent = line; };
  const end = (skipped, off = !o.here()) => { if (left) return; left = true; closeModal(); if (o.done) o.done(skipped, off); };
  G.calling = true; R.keep(o.here() || []);
  const m = openModal('roll', 'Who is who?', (body, foot, m) => {
    m.box.querySelector('.sc-x').remove(); title = m.box.querySelector('h2'); body.append(ring, h('i', { class: 'sc-roll-dot', 'aria-hidden': 'true' }));
    next = button('Not here', { id: 'btnRollLater', on: () => R.later() }); foot.append(button('Skip', { id: 'btnRollSkip', snd: 'ui_back', on: () => end(true) }), h('div', { class: 'sc-roll-mid' }, hint), next);
  }, o.opener);
  m.stay = () => {};                                       // a thumb on the glass beside the buttons is no Skip
  m.onclose = () => { G.calling = false; if (!left) { left = true; if (o.done) o.done(true, !o.here()); } };
  m.tick = () => {
    const now = performance.now() / 1000, dt = Math.min(0.1, now - last), pose = G.pose, box = pose.box && pose.box.body && pose.box.id > 0 ? pose.box : null; last = now;
    if (over) { if (now > over) end(false); return; }
    if (now - asked > 0.25) { asked = now; const l = o.here(); if (!l || l.length < 2) { end(false, !l || !l.length); return; } R.keep(l); }      // the match has started, the game is closed, all have left: that is all. One friend is left: nobody has to be told apart
    if (pose.vision !== 'on') { say('One moment…', 'The camera is getting ready.'); if (pose.vision === 'failed' || now - from > WAIT) end(true); return; }
    const out = R.step(box ? box.id : 0, dt, now); if (out) { sfx('friend_ready'); buzz(25); o.tell(out); }
    const b = box && box.body, d = b ? clamp(1.12 * Math.max(b.h * 0.6, b.w), 90, View.h - HEAD - 8) : 110, e = 1 - Math.exp(-14 * dt), rest = now < R.wait; if (!rest) { at.x += ((b ? b.x + b.w / 2 : View.w / 2) - at.x) * e; at.y += ((b ? clamp(b.y + b.h * 0.42, HEAD + d / 2, View.h - 8 - d / 2) : View.h / 2) - at.y) * e; at.d += (d - at.d) * e; }
    ring.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) scale(${(at.d / 100).toFixed(3)})`; ring.classList.toggle('is-done', rest); full.style.strokeDashoffset = String(100 - 100 * (rest ? 1 : R.k));
    next.style.visibility = R.left.length < 2 ? 'hidden' : '';
    if (!R.who) { const t = Cloth.twins(); say('Everyone is known', t ? twinsLine(t, o.people) : ''); over = now + (t ? 2.5 : 0.9); } else if (!rest) say('Point at ' + R.who.name, R.k > 0.02 ? 'Hold it there.' : pose.dark ? 'It is dark: go near, or find some light.' : 'So that all phones know who is who.');
  };
  m.tick();
}
/** Two who look the same to the phones. ids: [id, id]; people: whoever has those ids, with their names. */
export function twinsLine(ids, people) { const n = (id) => { const p = people.find((q) => q.id === id); return p && p.name; }, a = n(ids[0]), b = n(ids[1]); return a && b ? a + ' and ' + b + ' look alike. A jacket or a cap helps.' : ''; }
