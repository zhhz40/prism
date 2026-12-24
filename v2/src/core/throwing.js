// The throw by hand, as a clock and nothing else: what is thrown, where in the throw we are, and which moments have just
// passed. The Client runs one (G.self.prime) and acts on the moments; render/nadehand.js draws the same clock. Plain numbers.
//   press: the blaster goes down -> the hand brings the grenade up and the ring is pulled -> it is held while the button is
//   -> let go: the arm goes back and over, the grenade leaves the hand -> the empty hand sinks -> the blaster comes up.

/** Seconds. down, pin and ready count from the press; wind, lever and away from the moment the arm starts; after from away. */
export const THROW = { down: 0.20, pin: 0.52, ready: 0.65, wind: 0.13, lever: 0.21, away: 0.25, after: 0.35 };
/** The gear a hand throws. Everything else is placed, called or fired, with a short move of the hand on the blaster. */
export const BY_HAND = { nade: true, flash: true };
/** What stepPrime reports: the blaster is out of sight, the ring is off, the arm sets off, the lever springs, the grenade is
 *  away, it is over. */
export const M_DOWN = 1, M_PIN = 2, M_LEVER = 4, M_AWAY = 8, M_OVER = 16, M_ARM = 32;

/** on: running. g: the gear in the hand. at: G.now at the press. t: seconds since. go: t at which the arm starts (-1 = the
 *  button is still down). out: it has left the hand. */
export const newPrime = () => ({ on: false, g: null, at: 0, t: 0, go: -1, out: false, last: 0 });

export function beginPrime(p, g, now) { p.on = true; p.g = g; p.at = now; p.t = 0; p.go = -1; p.out = false; p.last = 0; return p; }
/** The button is up: the arm starts as soon as the ring is off. */
export function letGo(p) { if (p.on && p.go < 0) p.go = Math.max(p.t, THROW.ready); }
export function endPrime(p) { p.on = false; p.g = null; p.go = -1; p.out = false; }

/** On to `now`; held: the button is still down. Returns the moments passed since the last call, each once. */
export function stepPrime(p, now, held) {
  if (!p.on) return 0;
  p.t = Math.max(p.t, now - p.at);
  if (!held) letGo(p);
  let m = 0;
  if (p.t >= THROW.down) m |= M_DOWN;
  if (p.t >= THROW.pin) m |= M_PIN;
  if (p.go >= 0) {
    const a = p.t - p.go;
    if (a >= 0) m |= M_ARM;
    if (a >= THROW.lever) m |= M_LEVER;
    if (a >= THROW.away) { m |= M_AWAY; p.out = true; }
    if (a >= THROW.away + THROW.after) m |= M_OVER;
  }
  const fresh = m & ~p.last;
  p.last = m;
  if (m & M_OVER) endPrime(p);
  return fresh;
}

/** 'off' | 'down' | 'ring' | 'hold' | 'arm' | 'after' */
export function stageOf(p) {
  if (!p.on) return 'off';
  if (p.out) return 'after';
  if (p.go >= 0 && p.t >= p.go) return 'arm';
  return p.t < THROW.down ? 'down' : p.t < THROW.ready ? 'ring' : 'hold';
}
