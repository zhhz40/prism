// Prism Tag v2 — how other people move on my screen (SPEC 6.1.3). Pure: no clock of its own, no game state.
// Every pose comes with the time it was true, on the clock of the match. It is played back a little later than it arrives, by
// as much as this line needs: about as long as the longest usual wait for news, so there is nearly always a next pose to walk
// to. That delay follows the line so slowly that nobody sees it. A gap longer than that is bridged with the last movement,
// which dies away; then the figure stands still until there is news. What was guessed wrong is made good in small steps.
import { NET } from '../core/const.js';
import { clamp, angDiff, wrap360 } from '../core/util.js';

const KEEP = 14, WAITS = 60;            // poses / waits for news that are remembered (about 1 s, 4 s)
const MOST = 0.85;                      // share of the waits the delay covers
const FADE = 0.15;                      // s: how fast a carried-on movement dies away
const MEND = 0.12, MEND_V = 8, MEND_W = 540;    // s: how fast a wrong guess is made good · at most that fast (m/s, degrees/s)
const SHIFT = 0.4;                      // s: the line or a clock has changed for good (a phone slept, a match stood still): go there at once

const least = (list, from = 0) => { let m = Infinity; for (let i = from; i < list.length; i++) if (list[i] < m) m = list[i]; return m; };
const note = (list, v) => { list.push(v); if (list.length > WAITS) list.shift(); };

export class Playback {
  constructor() {
    this.poses = []; this.waits = []; this.news = [];
    this.back = null; this.want = 0; this.since = 0;                   // my clock minus the match time that is drawn: now, wished for; when the first news came
    this.reset();
  }
  /** They stand somewhere else now (a spawn, a jump): no way leads there. What is known of the line stays. */
  reset() { this.poses.length = 0; this.at = null; this.drawn = false; this.x = this.z = this.yaw = this.pitch = 0; this.ex = this.ez = this.ew = this.ep = 0; }
  /** My clock went on without the match (a paused practice match). */
  hold(dt) { if (this.back === null) return; this.back += dt; this.want += dt; this.since += dt; for (const l of [this.waits, this.news]) for (let i = 0; i < l.length; i++) l[i] += dt; }

  /** News: they stood there at time t (match seconds). now: my clock. */
  push(t, x, z, yaw, pitch, now) {
    const b = this.poses, last = b[b.length - 1];
    if (last && t <= last.t) {
      if (x === last.x && z === last.z && yaw === last.yaw && pitch === last.pitch) return;
      t = last.t + 1e-3;                                                // moved by the rules, not by themselves
    }
    this.listen(now - t, last ? now - last.t : null, now);
    b.push({ t, x, z, yaw, pitch });
    if (b.length > KEEP) b.shift();
    this.rebase();
  }
  /** What the line is like. fresh: how old this pose is, wait: how old the one before had become (my clock minus match time,
   *  so the difference of the clocks is in both and cancels out). */
  listen(fresh, wait, now) {
    if (this.back === null) { this.back = fresh + 0.1; this.since = now; }
    if (this.news.length && fresh < least(this.news) - SHIFT) { this.news.length = this.waits.length = 0; this.since = now; }       // my own phone slept: what was learned is by a clock that is no more
    note(this.news, fresh);
    if (wait !== null) note(this.waits, wait);
    if (this.news.length > 5 && least(this.news, this.news.length - 5) - least(this.news) > SHIFT) { this.news.splice(0, this.news.length - 5); this.waits.splice(0, Math.max(0, this.waits.length - 4)); this.since = now; }
    const w = this.waits.slice().sort((p, q) => p - q), best = least(this.news);
    this.want = w.length ? clamp(w[Math.min(w.length - 1, Math.floor(w.length * MOST))], best + NET.delayMin, best + NET.delayMax) : fresh + 0.1;
    if (Math.abs(this.want - this.back) > SHIFT) { this.back = this.want; this.at = now - this.back; }
  }
  /** The way changed under the figure: it goes on from where it is drawn. */
  rebase() {
    if (!this.drawn || this.at === null) return;
    const p = this.pose(this.at);
    this.ex = this.x - p.x; this.ez = this.z - p.z; this.ew = angDiff(this.yaw, p.yaw); this.ep = this.pitch - p.pitch;
  }

  /** Where they are at match time t, as far as the poses tell. */
  pose(t, still = false) {
    const b = this.poses, n = b.length;
    let i = n - 1;
    while (i > 0 && b[i].t > t) i--;
    const a = b[i], c = b[i + 1];
    if (c && a.t <= t) {
      const span = c.t - a.t, f = (t - a.t) / span;
      return { x: a.x + (c.x - a.x) * f, z: a.z + (c.z - a.z) * f, yaw: a.yaw + angDiff(c.yaw, a.yaw) * f, pitch: a.pitch + (c.pitch - a.pitch) * f, pace: Math.hypot(c.x - a.x, c.z - a.z) / span };
    }
    const here = { x: a.x, z: a.z, yaw: a.yaw, pitch: a.pitch, pace: 0 }, lead = Math.min(t - a.t, NET.carry);
    if (still || lead <= 0 || n < 2) return here;
    let p = b[n - 2];                                                   // how they moved over the last twentieth of a second or more
    for (let k = n - 3; k >= 0 && a.t - p.t < 0.05; k--) p = b[k];
    const span = a.t - p.t;
    if (span < 0.02 || span > 0.5) return here;
    const go = FADE * (1 - Math.exp(-lead / FADE)) / span, v = Math.hypot(a.x - p.x, a.z - p.z) / span, cap = v > 9 ? 9 / v : 1;
    here.x += (a.x - p.x) * go * cap; here.z += (a.z - p.z) * go * cap;
    here.yaw += clamp(angDiff(a.yaw, p.yaw) * go, -45, 45); here.pitch = clamp(a.pitch + (a.pitch - p.pitch) * go, -89, 89);
    here.pace = t - a.t < NET.carry ? v * cap * Math.exp(-lead / FADE) : 0;
    return here;
  }

  /** One frame. Writes the drawn pose to v (rx, rz, ryaw, rpitch) and returns how fast they walk (m/s). still: they are down. */
  step(v, now, dt, still = false) {
    if (!this.poses.length) return 0;
    const young = now - this.since < 2;
    this.back += clamp(this.want - this.back, -dt * (young ? 0.15 : 0.03), dt * (young ? 0.25 : 0.1));
    const t = now - this.back;
    this.at = this.at === null ? t : Math.max(this.at, t);
    const p = this.pose(this.at, still), keep = Math.exp(-dt / MEND), far = Math.hypot(this.ex, this.ez), turn = Math.abs(this.ew);
    const k = far > 1e-4 ? Math.max(keep, 1 - MEND_V * dt / far) : 0, kw = turn > 1e-3 ? Math.max(keep, 1 - MEND_W * dt / turn) : 0;
    this.ex *= k; this.ez *= k; this.ew *= kw; this.ep *= keep;
    this.x = v.rx = p.x + this.ex; this.z = v.rz = p.z + this.ez; this.yaw = v.ryaw = wrap360(p.yaw + this.ew); this.pitch = v.rpitch = p.pitch + this.ep;
    this.drawn = true;
    return p.pace;
  }
}
