// Prism Tag - one phone tells the others whom its camera sees, and where (SPEC 13.25): a direction, metres and nothing else, never anything of the picture. This is the form it travels in, `see` in a pose and in
// the row of a snapshot, and the check of it at both ends: what comes from another phone is the word of a stranger.
//   [who, degrees, decimetres, sure, when, born, north]      whole numbers all but the first
// who: the id of the player, or a number: somebody, and this phone cannot say who (0 to 99, the same for as long as it follows them). degrees: 0 to 359 of its own smooth gyro (G.pose.turn: no compass in it). sure: +1 = the name is no guess, +2 = the camera has all of them, so the
// metres are good. when: in a pose how old the look is, in a row the time of the match it was taken at (ms). born: another number each time that gyro has started anew, so the degrees are others. north: its compass less
// its gyro (-180 to 180), left out while it has none.
export const NAMED = 1, WHOLE = 2;
export const TELL = 0.2, KEEP = 0.4;      // seconds: a phone says no more than one look so often; and the host goes on saying it for so long, so that a snapshot that is lost takes nothing with it
export const STILL = 0.5, STOOD = 1.2;    // ... and the same for `still: true`, whoever has not moved their feet for a second
export const AGE = 1000;                  // ms: an older look is not told
const whole = (v, a, b) => Number.isInteger(v) && v >= a && v <= b;
/** -> a list of its own with what is known here, or null: that is no look. late: the most `when` may be. */
export function cleanLook(l, late) {
  if (!Array.isArray(l) || l.length < 6 || !(whole(l[0], 0, 99) || (typeof l[0] === 'string' && l[0].length > 0 && l[0].length <= 64))) return null;
  if (!whole(l[1], 0, 359) || !whole(l[2], 3, 2500) || !whole(l[3], 0, 3) || !whole(l[4], 0, late) || !whole(l[5], 0, 999)) return null;
  const o = [l[0], l[1], l[2], l[3], l[4], l[5]]; if (whole(l[6], -180, 180)) o.push(l[6]); return o;
}
