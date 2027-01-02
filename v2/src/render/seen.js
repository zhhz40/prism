// Prism Tag - everybody the camera sees has a mark (SPEC 13.10): a thin one round the body, from the first look on, so that I see at a glance whom the phone has found. It moves with the body in
// every frame (the finder does that: crowd.js), says the name where the game is sure of it (client/named.js), and goes when nobody stands there any more. It is told here where it stands, how
// strong it is and who it is; actors.js draws it. Whoever is out has a sign of their own, and whoever the lock holds has a plate: on them there is none.
import { G } from '../core/state.js';
import { View } from '../core/view.js';
import { clamp, DEG } from '../core/util.js';
import { calmer } from '../core/calm.js';
import { signOf } from '../client/named.js';
import { saidOf } from '../client/dress.js';
import { Who } from '../client/stands.js';
import { Lock, figureOf, worldDir } from './lock.js';

const LAST = 0.8, FADE = 0.3;            // seconds: so long a mark outlives the look that should have shown them and did not; the last of them it fades
const FIRST = 0.7, IN = 20, HIDE = 24;   // how strong it is after one look, before a second one has shown them too; easing per second: coming, making way
const CLOSE_IN = 0.3, FROM = 0.4, FROM_MOST = 46;      // the first time it closes in on them: seconds, from so much outside the body (a share of it, and px at most)
const AGAIN = 3;                         // ... not when somebody stood marked about there so many seconds ago
const BACK = 1.6, OLD = 1.2;             // whoever I turn away from keeps theirs so long, they may walk on; and a look that misses somebody who was last seen so long ago takes the mark away at once
const STEP = 0.7, WALK = 1.5;            // metres, metres a second: whoever is found again so near to a mark that is going has it on
const YOUNG = 0.6;                       // seconds the looks have been following somebody: until then one that does not show them again says that it was nobody, or the friend who runs there
const GLIDE = 14;                        // easing per second: from where the old mark stood to where the new look has them
const AIR = 0.03, AIR_MIN = 4, AIR_MOST = 7, LEAST_W = 10, LEAST_H = 16;      // room between body and mark: a share of the body, px; half of the smallest one, px
const HIGH = 0.215, OVER = 12;           // the name stands so many px over the mark, and never higher on the glass than this share of it (the score): there it goes beside the corner
const UP = 0.185, EDGE = 8;              // whoever is taller than the picture has the mark as far as the glass goes: its top at this share of it, its foot so many px from the edge

const mark = () => ({ on: false, o: null, born: 0, no: 0, at: -9, n: 0, t0: -9, good: -9, k: 0, from: 0, x: 0, y: 0, z: 0, w: 0, h: 0, nx: 0, ny: 0, nz: 0, beside: 0, nk: 0, who: null, lost: false, side: 0, like: null, gone: false, asked: -9, sum: 0,
  dir: [0, 0, -1], away: 0, px: 0, py: 0, bw: 0, bh: 0, ox: 0, oy: 0, ow: 0, oh: 0, off: -9 });
const MARKS = Array.from({ length: 6 }, mark), F4 = [0, 0, 0, 0], DIR = [0, 0, -1], P2 = [0, 0], SAID = { who: null, like: null, side: 0, gone: false };

/** A direction of the arena -> stage px, through the camera as it is now; false: behind me. */
function onStage(cam, d, out) {
  const M = cam.matrixWorld.elements, P = cam.projectionMatrix.elements, a = M[0] * d[0] + M[1] * d[1] + M[2] * d[2], b = M[4] * d[0] + M[5] * d[1] + M[6] * d[2], c = -(M[8] * d[0] + M[9] * d[1] + M[10] * d[2]);
  if (!(c > 0.05)) return false; out[0] = (a * P[0] / c * 0.5 + 0.5) * View.w; out[1] = (0.5 - b * P[5] / c * 0.5) * View.h; return true;
}
/** How many metres is this direction beside the place where the mark stands? */
const offBy = (m, d, away) => Math.hypot(m.dir[0] - d[0], m.dir[2] - d[2]) * Math.min(away, m.away || away);
const yawDir = (o) => { DIR[0] = Math.sin(o.yaw * DEG); DIR[1] = 0; DIR[2] = -Math.cos(o.yaw * DEG); return DIR; };

/** Somebody is followed who has no mark yet: theirs is the one that is going where they stand, or a new one. */
function give(o, now) {
  const d = yawDir(o); let m = null, near = Infinity, lately = false, old = null;
  for (const q of MARKS) {
    if (q.on && q.o === null) { const off = offBy(q, d, o.away); if (off < STEP + WALK * (now - q.good) && off < near) { near = off; m = q; } }
    if (!q.on) { if (now - q.off < AGAIN && offBy(q, d, o.away) < STEP + WALK * (now - q.off)) lately = true; if (!old || q.off < old.off) old = q; }
  }
  if (m) { m.o = o; m.born = o.born; m.ow = m.bw; m.oh = m.bh; m.ox = m.px; m.oy = m.py; m.from = 1; return; }      // from: 1 = glide on from ox, oy, ow, oh (put right below)
  m = old || MARKS.reduce((a, b) => (b.k < a.k ? b : a)); m.on = true; m.o = o; m.born = o.born; m.no = o.id; m.n = 0; m.at = -9; m.t0 = lately ? -9 : now; m.good = now; m.k = m.nk = 0; m.who = m.like = null; m.lost = false; m.side = 0; m.gone = false; m.asked = -9; m.from = 0; m.ox = m.oy = m.ow = m.oh = 0;
}
/** Where they are on the glass now, and how large. */
function stand(m, o, cam, now, dt) {
  figureOf(o, F4);
  if (m.from) { m.ox -= F4[0]; m.oy -= F4[1]; m.ow -= F4[2]; m.oh -= F4[3]; m.from = 0; }
  const e = Math.exp(-GLIDE * dt); m.ox *= e; m.oy *= e; m.ow *= e; m.oh *= e;
  m.px = F4[0] + m.ox; m.py = F4[1] + m.oy; m.bw = F4[2] + m.ow; m.bh = F4[3] + m.oh; m.away = o.away; worldDir(cam, m.px, m.py, m.dir);
  if (o.at !== m.at) { m.at = o.at; m.n++; }
  // whom I have turned away from no look could have shown: the mark is there when I come back, until a look that should show them does not
  const off = m.px + m.bw / 2 < 0 || m.px - m.bw / 2 > View.w; if (fresh(o) || (!(o.miss > 0) && off && now - o.at < BACK)) m.good = now; else if (o.miss > 0 && now - o.at > OLD) m.good = Math.min(m.good, now - LAST + FADE * m.k);
}
/** The mark of the person whom the lock's own plate hangs over: the nearest one there; null: none. By place, not by name or number: for a moment it hangs on where the last one stood. */
function underPlate(M) {
  if (Lock.id === null || !(Lock.k > 0)) return null;
  const B = Lock.body, x = B.x - M[12], z = B.z - M[14], d = Math.hypot(x, z) || 1; let m = null, near = STEP; DIR[0] = x / d; DIR[2] = z / d;
  for (const q of MARKS) if (q.on) { const off = offBy(q, DIR, q.away); if (off < near) { near = off; m = q; } }
  return m;
}
/** Has a look shown them lately, and none missed them? */
const fresh = (o) => o !== null && !o.late && !(o.miss > 0);
/** May a mark stand on them now? Not on somebody who is out, or most likely is; not under the lock's own plate, as far as it is there; not at arm's length. */
function allowed(m, held) {
  const o = m.o, no = Lock.state().no; if (m.gone) return 0;
  if (o && o.who !== null && o.who !== undefined) { const p = G.players.get(o.who); if (p && p.alive === false) return 0; }
  if (o && no > 0 && o.id === no && (Lock.near || Lock.maybe !== null)) return 0;
  if (m !== held && m.who !== null && m.who === Lock.id && Lock.k > 0.3 && !fresh(o)) return 0;      // they stand over there by now, under the plate
  if (m !== held && m.who === null && o && o.miss > 0 && Lock.id !== null && Lock.k > 0.3 && (m.lost || o.at - o.since < YOUNG)) return 0;      // a step behind a friend who runs, whom one look took for somebody new, or whose name has gone over to the plate: there nobody was seen again
  return m === held ? 1 - Lock.k : 1;
}
/** What may stand on it (client/named.js). */
function tell(m) { signOf(m.o, SAID); m.gone = SAID.gone; m.side = SAID.side; m.like = SAID.like; m.lost = SAID.who === null && (m.lost || m.who !== null); m.who = SAID.who; m.no = m.o.id; }      // lost: it had a name, and has none since
/** Who is it? One question a frame at most, the new ones first. Who has whose name is settled there, for all of them: whoever has lost it to somebody else says it no longer, and what is left of a mark where nobody has been seen since goes with the name. */
function ask(sum) {
  let m = null; for (const q of MARKS) if (q.on && q.o && (q.asked !== q.at || q.sum !== sum || q.no !== q.o.id) && (!m || (q.asked === -9 && m.asked !== -9) || (q.asked === m.asked && q.at < m.at))) m = q;
  if (m) { tell(m); m.asked = m.at; m.sum = sum; }
  for (const q of MARKS) if (q !== m && q.on && q.who !== null) {
    const r = saidOf(q.no); if (q.o && r && r.who === q.who && r.id === q.o.id) continue; if (q.o && r && r.who !== null && r.id === q.o.id && r.at === q.o.at) { tell(q); continue; }      // the plate has asked meanwhile
    let other = !!r && r.who === null; for (const w of MARKS) if (w !== q && w.on && w.who === q.who) other = true; if (other) { q.who = null; q.lost = true; if (!fresh(q.o)) q.good = -9; }
  }
}

export const Seen = {
  /** The marks, always the same six: on, k (how strong, 0..1), x, y, z (the arena point in the middle of the body), w, h (how large the mark is, stage px), who (a player's id) or null, side (1 an opponent, -1 a
   *  team-mate, 0 not known), like (a player of that side, for the colour), nk (how strong the name is), nx, ny, nz (where its middle stands), beside (0: over the mark; 1 or -1: right or left of the head, and nx is the edge of the mark there). */
  list: MARKS,
  clear() { for (const m of MARKS) { m.on = false; m.o = null; m.k = m.nk = 0; m.off = -9; m.who = null; m.asked = -9; } },

  /** Every frame, after the lock and before anybody draws. */
  update(dt, now, R) {
    const cam = R && R.camera, list = cam && R.isAR && (G.phase === 'play' || G.phase === 'countdown') && G.self && G.pose ? G.pose.others : null;
    if (!list) { for (const m of MARKS) if (m.on) { m.on = false; m.o = null; m.k = m.nk = 0; m.off = now; } return; }
    for (const m of MARKS) if (m.on && m.o && !(m.o.on && m.o.born === m.born && list.includes(m.o))) m.o = null;
    for (const o of list) { let has = false; for (const m of MARKS) if (m.on && m.o === o) has = true; if (!has) give(o, now); }
    ask(Who.roll());
    const M = cam.matrixWorld.elements, calm = calmer(), named = G.phase === 'play', held = underPlate(M);
    for (const m of MARKS) {
      if (!m.on) continue;
      const o = m.o; if (o) stand(m, o, cam, now, dt); else if (onStage(cam, m.dir, P2)) { m.px = P2[0]; m.py = P2[1]; } else m.px = 1e5;
      const gone = now - m.good; if (gone >= LAST) { if (!o) { m.on = false; m.off = now; m.k = m.nk = 0; continue; } m.k = 0; }
      // round the body, as far as the glass goes; the first time it closes in on them from outside
      const t = clamp((now - m.t0) / CLOSE_IN, 0, 1), open = calm ? 0 : (1 - t) ** 3, air = clamp(m.bh * AIR, AIR_MIN, AIR_MOST), hw = Math.max(m.bw / 2 + air, LEAST_W), hh = Math.max(m.bh / 2 + air, LEAST_H), H = View.h;
      m.w = 2 * (hw + Math.min(FROM_MOST, hw * FROM) * open); const half = hh + Math.min(FROM_MOST, hh * FROM) * open, top = Math.max(m.py - half, H * UP), foot = Math.min(m.py + half, H - EDGE), here = Math.min(m.py + hh, H) - Math.max(m.py - hh, 0) > LEAST_H;
      m.h = Math.max(2 * LEAST_H, foot - top); worldDir(cam, m.px, (top + foot) / 2, DIR); m.x = M[12] + DIR[0] * m.away; m.y = M[13] + DIR[1] * m.away; m.z = M[14] + DIR[2] * m.away;
      const may = m.asked === -9 || !here || G.self.alive === false ? 0 : allowed(m, held), want = may * (m.n > 1 && !(o && o.late) ? 1 : FIRST), left = clamp((LAST - gone) / FADE, 0, 1);
      m.k = Math.min(left, m.k + (want - m.k) * (1 - Math.exp(-(want < m.k ? HIDE : IN) * dt)));
      // the name: over the mark, or at its corner where the glass ends or the score stands
      const over = top - OVER, high = H * HIGH; m.beside = over >= high ? 0 : m.px < View.w / 2 ? 1 : -1; worldDir(cam, m.px + m.beside * (m.w / 2 + 2), Math.max(over, high), DIR); m.nx = M[12] + DIR[0] * m.away; m.ny = M[13] + DIR[1] * m.away; m.nz = M[14] + DIR[2] * m.away;
      m.nk += ((named && m.who !== null && (m === held || m.who !== Lock.id || !(Lock.k > 0)) ? 1 : 0) - m.nk) * (1 - Math.exp(-IN * dt)); if (m.who === null) m.nk = 0;
    }
  },
  /** The mark on this player, when the game is sure that it is them. */
  of(id) { for (const m of MARKS) if (m.on && m.who === id) return m; return null; },
};
