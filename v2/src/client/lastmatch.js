// How the last real-world match ran on this phone, for the phone check (check.js, SPEC 16.8). Counted while it runs, kept in the player's own profile
// when it ends or the page is put away (main.js), shown and packed into the short code there. It goes nowhere else: no friend, no server is told.
//
//   makeLast(keep) -> { frame(t, state, see), hide() }
//        t: s, for every picture that was drawn; state: 'play' | 'wait' (a pause: nothing is counted) | '' (no real-world match);
//        see(): what the parts say, asked once a second: { held, tier, heat (engine.js stats), w, h, film (sensors.js film: pictures of the camera so far),
//        cover, find: [ms a look took, looks so far] }.
//   lastOf(saved) -> the same, every number whole and within reason, or null. What was saved years ago or by another hand does no harm.
const FIRST = 10, END = 10, AWAY = 0.5, LEAST = 5;           // s: the first ones and the last ones that are told apart; a gap that is no picture but a page put away; a match shorter than this says nothing
const NONE = { held: false, tier: 0, heat: 0, w: 0, h: 0, film: 0, cover: [0, 0], find: [0, 0] };
const TOP = { secs: 86400, first: 240, end: 240, held: 2, tier: 9, heat: 9, w: 9999, h: 9999, cam: 240, cover: 60000, find: 60000 };

export function lastOf(o) {
  if (!o || typeof o !== 'object' || !(o.secs > 0)) return null;
  const r = {}; for (const k of Object.keys(TOP)) r[k] = Number.isFinite(o[k]) ? Math.round(Math.max(0, Math.min(TOP[k], o[k]))) : 0;
  return r;
}
export function makeLast(keep) {
  let m = null, last = 0;
  const ask = (see) => { try { return see() || NONE; } catch (e) { return NONE; } };
  const open = (s) => ({ secs: 0, first: 0, firstN: 0, n: 0, part: 0, ring: [], film: s.film, ever: false, now: s, was: s });
  const worked = (a, b) => (b[1] > 0 && b[1] !== a[1] ? b[0] : 0);
  const sum = () => {
    const e = m.ring.reduce((t, x) => [t[0] + x[0], t[1] + x[1], t[2] + x[2]], [0, 0, 0]), s = m.now;
    return lastOf({ secs: m.secs, first: m.firstN / m.first, end: e[0] / e[1], held: s.held ? 2 : m.ever ? 1 : 0, tier: s.tier, heat: s.heat, w: s.w, h: s.h, cam: e[2] / e[1], cover: worked(m.was.cover, s.cover), find: worked(m.was.find, s.find) });
  };
  const tell = () => { if (m && m.secs >= LEAST && m.ring.length) keep(sum()); };
  return {
    frame(t, state, see) {
      const d = t - last; last = state === 'play' ? t : -9;
      if (!state) { if (m) { tell(); m = null; } return; }
      if (!m) { m = open(ask(see)); return; }
      if (state !== 'play' || !(d >= 0) || d > AWAY) { m.n = m.part = 0; m.film = -1; return; }           // the second that was cut in two does not count
      m.secs += d; m.n++; m.part += d; if (m.first < FIRST) { m.first += d; m.firstN++; }
      if (m.part < 1) return;
      const s = m.now = ask(see); if (s.held) m.ever = true;
      m.ring.push([m.n, m.part, m.film >= 0 && s.film >= m.film ? s.film - m.film : 0]); if (m.ring.length > END) m.ring.shift(); m.film = s.film; m.n = m.part = 0;       // a camera that was opened again counts from nought
    },
    hide: tell,
  };
}
