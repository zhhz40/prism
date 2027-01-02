// Prism Tag - the roll call (SPEC 15.3, 11.2.1): with three people or more one of them points the phone at each of the others once, name after name. A ring round the person fills in about a second and a half, and what they wear has
// that name on all phones of the match. The wrong one stood there: the last name can be taken back. Skip, and the phones find out by themselves while you play.
import { G } from '../core/state.js';
import { View } from '../core/view.js';
import { clamp } from '../core/util.js';
import { Cloth } from '../client/outfit.js';

const FILL = 1.3, LONG = 3.5, REST = 0.7, LOOKS = 3;      // seconds the ring takes, and where somebody called a moment ago looks the same (then it may be him again); seconds between two names; looks that have to have read the clothes
const READ = 2;                                          // seconds to read the first name before the ring fills: whoever stands there when Start is tapped is not named unasked
const HEAD = 66, EDGE = 8, FOOT = 150, SIDE = 12;        // px: the name stands over the picture there; what stays free under the ring; ... held upright, where the sentence has a line of its own over the buttons; and on either side of it
const WAIT = 20;                                         // seconds the finder may take to load
const ALONE = 5;                                         // seconds that hardly anybody must be left before the sheet goes by itself: a line that is only gone for a moment comes back sooner
const STOP = 0.85, WAITS = 0.6;                          // so far the ring goes before his clothes have been read; seconds there until it is said why
const BACK = 5, STAYS = 2.5, ASKS = 5;                    // seconds: so long the right-hand button says Back after a name, while somebody else could be asked for instead (else until the next name); so long the sheet stays after the last one; and so long when it asks whether that was the same person twice
/** Who is asked for, and how far the ring is. people: [{id, name}]. Numbers in, numbers out. */
export class RollCall {
  constructor(people) { this.left = people.slice(); this.named = []; this.met = null; this.used = new Map(); this.beside = new Set(); this.id = 0; this.k = 0; this.wait = 0; this.last = null; this.full = 0; this.not = { id: 0, of: null }; this.final = []; }
  get who() { return this.left[0] || null; }
  /** One frame. id: the number of the person under the dot (G.pose.box), 0: nobody. -> { of, w } when the ring is full, else null. The other phones hear it when it is `final`: the next ring is full, or the sheet is closed. */
  step(id, dt, now) {
    if (!this.who || now < this.wait) return null; if (this.used.has(id)) id = 0;                     // the phone still points at the one who has just been named
    if (!(id > 0)) { this.k = Math.max(0, this.k - 2 * dt); this.full = 0; return null; } if (id !== this.id) { this.id = id; this.k = this.full = 0; this.beside.clear(); }
    if (G.pose.others) for (const o of G.pose.others) if (o.miss === 0 && this.used.has(o.id)) this.beside.add(this.used.get(o.id));
    const r = Cloth.find(id), sure = !!r && r.n >= LOOKS; this.full = sure || this.k < STOP ? 0 : this.full + dt; this.k = Math.min(sure ? 1 : STOP, this.k + dt / (r && (Cloth.alike(id, this.named) || (id === this.not.id && this.who.id === this.not.of)) ? LONG : FILL)); if (this.k < 1) return null;
    const of = this.who.id, was = Cloth.calls.get(of), w = Cloth.call(id, of, now); if (!w) return null; this.settle(); this.last = { of, w, was, id, at: now, who: this.left.shift(), beside: new Set(this.beside) }; this.used.set(id, of); this.named.push(of); this.id = 0; this.k = 0; this.wait = now + REST; return { of, w };
  }
  /** The ring waits: his clothes cannot be read. Only his head is to be seen over something, or a wall cuts him off (outfit.js partsOf). */
  get hidden() { return this.full > WAITS; }
  /** The last name stands. */
  settle() { const l = this.last; if (l) this.final.push({ of: l.of, w: l.w }); this.last = null; }
  /** It was somebody else who stood there: the last name is taken back, and asked for again. The same person gets it only when the phone stays on him for longer. */
  back(now) { const l = this.last; if (!l) return; Cloth.uncall(l.of, l.was); this.last = null; this.used.delete(l.id); this.named.splice(this.named.indexOf(l.of), 1); this.left.unshift(l.who); this.not.id = l.id; this.not.of = l.of; this.id = 0; this.k = 0; this.wait = now + REST; }
  /** ids: two who look the same to the phones. Was the last name one of them, and nobody has seen them side by side? Then it may have been one person, whom the finder had lost and found again. */
  twice(ids) { const l = this.last; return !!l && ids.includes(l.of) && !l.beside.has(ids[0] === l.of ? ids[1] : ids[0]); }
  /** Is there time to take it back? Not when somebody else could be asked for now instead, and some seconds have gone by. */
  canBack(now) { return !!this.last && (this.left.length < 2 || now - this.last.at < BACK); }
  /** Who is here now: whoever has left is not asked for, whoever has come since the last time is, also back again: a line may be gone for a second. */
  keep(here) {
    const who = this.who; for (let i = this.left.length - 1; i >= 0; i--) if (!here.some((p) => p.id === this.left[i].id)) this.left.splice(i, 1);
    for (const p of here) if (this.met && !this.met.has(p.id) && !Cloth.knows(p.id) && !this.left.some((q) => q.id === p.id)) this.left.push(p); this.met = new Set(here.map((p) => p.id)); if (this.who !== who) { this.id = 0; this.k = 0; }
  }
  /** Not here just now: the others first. */
  later() { if (this.left.length > 1) this.left.push(this.left.shift()); this.id = 0; this.k = 0; }
}

const SVG = 'http://www.w3.org/2000/svg', shape = (name, o) => { const e = document.createElementNS(SVG, name); for (const k in o) e.setAttribute(k, o[k]); return e; };
/** ui: {h, button, openModal, closeModal, sfx, buzz}; o: {people, here () -> [{id, name}] everybody it could ask for now, or null: the lobby or the results are gone; opener, tell ({of, w}): for the other phones, done (skipped, off): afterwards; off: the call is off, nothing follows}. */
export function openRoll(ui, o) {
  const { h, button, openModal, closeModal, sfx, buzz } = ui, R = new RollCall(o.people), from = performance.now() / 1000; let last = from, over = 0, alone = 0, left = false, said = '', asked = from;
  const full = shape('circle', { cx: 50, cy: 50, r: 47, pathLength: 100, class: 'sc-roll-full' }), ring = shape('svg', { viewBox: '0 0 100 100', class: 'sc-roll-ring', 'aria-hidden': 'true' }); ring.append(shape('circle', { cx: 50, cy: 50, r: 47 }), full);
  const at = { x: View.w / 2, y: View.h / 2, d: 110 }, hint = h('p', { class: 'sc-roll-say', role: 'status' }); let title = null, next = null, back = null;
  const say = (head, line) => { if (said === head + line) return; said = head + line; title.textContent = head; hint.textContent = line; };
  const tell = (all) => { if (all) R.settle(); while (R.final.length) o.tell(R.final.shift()); };
  const end = (skipped, off = !o.here()) => { if (left) return; left = true; tell(true); closeModal(); if (o.done) o.done(skipped, off); };
  G.calling = true; R.keep(o.here() || []);
  const m = openModal('roll', 'Who is who?', (body, foot, m) => {
    m.box.querySelector('.sc-x').remove(); title = m.box.querySelector('h2'); body.append(ring, h('i', { class: 'sc-roll-dot', 'aria-hidden': 'true' }));
    next = button('Not here', { id: 'btnRollLater', on: () => R.later() }); back = button('Back', { id: 'btnRollBack', snd: 'ui_back', on: () => { R.back(performance.now() / 1000); over = 0; } });
    foot.append(button('Skip', { id: 'btnRollSkip', snd: 'ui_back', on: () => end(true) }), h('div', { class: 'sc-roll-mid' }, hint), next, back);
  }, o.opener);
  m.stay = () => {};                                       // a thumb on the glass beside the buttons is no Skip
  m.onclose = () => { G.calling = false; if (!left) { left = true; tell(true); if (o.done) o.done(true, !o.here()); } };
  m.tick = () => {
    const now = performance.now() / 1000, dt = Math.min(0.1, now - last), pose = G.pose, box = pose.box && pose.box.body && pose.box.id > 0 ? pose.box : null; last = now;
    back.hidden = !R.canBack(now); next.hidden = !back.hidden; next.style.visibility = R.left.length < 2 ? 'hidden' : ''; 
    if (now - asked > 0.25) { asked = now; const l = o.here(); if (!l) { end(false, true); return; } alone = l.length > 1 ? 0 : alone || now; if (alone && now - alone > ALONE) { end(false, !l.length); return; } R.keep(l); if (R.who) over = 0; }      // the match has started, or the game is closed: that is all. All have left: nothing follows. One friend is left: nobody has to be told apart
    if (over) { if (now > over) end(false); return; }
    if (pose.vision !== 'on') { say('One moment…', 'The camera is getting ready.'); if (pose.vision === 'failed' || now - from > WAIT) end(true); return; }
    R.wait = R.wait || now + READ; const out = R.step(box ? box.id : 0, dt, now); if (out) { sfx('friend_ready'); buzz(25); tell(false); }
    const b = box && box.body, foot = View.h > View.w ? FOOT : EDGE, d = b ? clamp(1.12 * Math.max(b.h * 0.6, b.w), 90, Math.min(View.w - 2 * SIDE, View.h - HEAD - foot)) : 110, e = 1 - Math.exp(-14 * dt), rest = now < R.wait && !!R.last; if (!rest) { at.x += ((b ? clamp(b.x + b.w / 2, SIDE + d / 2, View.w - SIDE - d / 2) : View.w / 2) - at.x) * e; at.y += ((b ? clamp(b.y + b.h * 0.42, HEAD + d / 2, View.h - foot - d / 2) : View.h / 2) - at.y) * e; at.d += (d - at.d) * e; }
    ring.style.transform = `translate(${at.x.toFixed(1)}px, ${at.y.toFixed(1)}px) scale(${(at.d / 100).toFixed(3)})`; ring.classList.toggle('is-done', rest); full.style.strokeDashoffset = String(100 - 100 * (rest ? 1 : R.k));
    if (!R.who && alone) say('One moment…', ''); else if (!R.who) { const t = Cloth.twins(), q = !!t && R.twice(t); say('Everyone is known', t ? twinsLine(t, o.people, q) : ''); over = now + (q ? ASKS : STAYS); } else if (!rest) say('Point at ' + R.who.name, box && R.used.has(box.id) ? calledLine(R, box.id, o.people, back.hidden) : R.hidden ? 'Show more of ' + R.who.name + '.' : R.k > 0.02 ? 'Hold it there.' : pose.dark ? 'It is dark: go near, or find some light.' : 'So that all phones know who is who.');
  };
  m.tick();
}
/** Have the phones to tell us apart? Three of us or more in the real world who tag each other, in the lobby or between two rounds; in Last Stand all of us are on one side. people: how many of us. */
export const rollMatters = (set, phase, people) => set.world === 'ar' && set.mode !== 'horde' && (phase === 'lobby' || phase === 'end') && people > 2;
/** How well do the phones know us? left: how many nobody has called yet; asks: how many of them Start asks for; host: it is my phone that starts; finds: it finds people (or has not been asked for its camera yet); who: on the phone of a friend, the name of whoever starts and may hold the roll call, '' where his phone cannot. */
export const knownLine = ({ left, asks, host, finds, who = '' }) => (!left ? 'The phones know who is who.' : host && !finds ? 'This phone cannot find people. Let a friend hold the roll call.' : host && asks ? 'A short roll call comes first.' : !host && who ? who + ' may point the phone at you first. Stand where it can see you.' : 'The phones do not know everybody yet.');
/** Two who look the same to the phones. ids: [id, id]; people: whoever has those ids, with their names; twice: it may have been the same person, and the last name can still be taken back. */
export function twinsLine(ids, people, twice = false) { const a = nameIn(people, ids[0]), b = nameIn(people, ids[1]); return a && b ? a + ' and ' + b + ' look alike. ' + (twice ? 'The same person twice? Tap Back.' : 'A jacket or a cap helps.') : ''; }
const nameIn = (people, id) => { const p = people.find((q) => q.id === id); return p && p.name; };
/** The phone still points at somebody who has a name already: whose, and what to do. */
function calledLine(R, id, people, late) { const of = R.used.get(id), n = nameIn(people, of); return !n ? '' : 'This is ' + n + ' now. ' + (!late && R.last && R.last.of === of ? 'Wrong? Tap Back.' : 'Point at ' + R.who.name + '.'); }
