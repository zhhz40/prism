// Calm light. The phone's "reduce motion" setting is also for people who are sensitive to flashes: whatever is bright and brief
// asks calmer() and shows only CALM's share of itself. What it tells (the hit marker, the sound, the number, dust and smoke)
// stays. The game has no switch of its own for this.
/** What is left of a flash: its width, its light, and how many sparks fly. */
export const CALM = { size: 0.5, light: 0.25, count: 0.4 };
export const Calm = { force: null };                  // true or false overrides the phone's setting (tests, picture tools)
let setting;
export function calmer() {
  if (Calm.force === true || Calm.force === false) return Calm.force;
  if (setting === undefined) setting = typeof window !== 'undefined' && window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;
  return !!setting && setting.matches;
}
const RISE = 0.25;
/** How much of the view a flash grenade takes, t seconds after it went off for dur seconds. Calm: it comes up in a quarter of a
 *  second (and grey, hud.css), then hides as much as it does for anybody. */
export function whiteOut(t, dur, calm) {
  const left = (dur - t) / Math.max(0.2, dur), k = left <= 0 ? 0 : left > 0.5 ? 1 : Math.pow(left / 0.5, 1.5);
  return calm && t < RISE ? k * Math.max(0, t / RISE) : k;
}
/** What covers the view of somebody who is blinded: from and until (game seconds), and k, how much of it now. */
export const newCover = () => ({ from: 0, until: 0, k: 0 });
/** A flash grenade went off for dur seconds. Calm, the cover comes up from where it is, so a second one never gives any of the
 *  view back, and a longer one that is still running is not cut short. */
export function coverMore(c, now, dur, calm) { c.until = Math.max(c.until, now + dur); c.from = now - (calm ? RISE * c.k : 0); c.k = calm ? c.k : 1; }
/** A frame on. until: when the rules say it ends; a pause pushes that along and the cover waits with it, also when its
 *  first frame is longer than what was left. */
export function coverStep(c, now, until, calm) {
  if (until > now && until > c.until + 1e-6) { c.from = c.k > 0 || now < c.until ? c.from + until - c.until : now; c.until = until; }
  return c.k = now < c.until ? whiteOut(now - c.from, c.until - c.from, calm) : 0;
}
