// Prism Tag v2 - what the hands' work does to the weapon, and how the arms follow it (SPEC 14.10): no part moves alone.
// Plain numbers only (no three.js, tested in Node); viewmodel.js adds a row to where the weapon is held. Rows are those of
// gunmotion.js: [t, right, up, back (m), pitch, yaw, roll (degrees)], from rest to rest.
import { shellsIn, RL as HEARD } from '../audio/takes.js';
import { clamp } from '../core/util.js';

const zero = (t) => [t, 0, 0, 0, 0, 0, 0];

// ---------------------------------------------------------------- loading
/** The weapon through a reload, over its reload stance (t: 0..1 of the reload time). R: the moments (RL, RL_COVER),
 *  charge: what is worked at the end (null: nothing), lean: the stance's own roll, seats: shells going in one by one,
 *  light: a pistol, held up to the eyes for it instead of being dragged down (its magazine is at the lower edge already). */
export function reloadBody(R, charge, lean = -45, seats = null, light = false) {
  const rows = [zero(0)], add = (t, ...p) => rows.push([t, ...p]);
  if (seats) {                                                             // pressed up a little by every shell
    const gap = Math.min(0.145, seats.length > 1 ? seats[1] - seats[0] : 1);
    if (seats.length === 1) { add(0.14, 0, -0.005, 0, -2, 0, -3); add(0.27, 0.003, 0.004, 0.003, 1.5, 1.5, 2); add(0.40, -0.002, -0.003, 0.002, -1, -1, -2); add(0.54, 0.003, 0.003, 0, 1.5, 1, 1); }
    for (const s of seats) { add(s - gap * 0.22, 0, -0.0035, 0.002, -1.2, 0.5, -2.5); add(s + gap * 0.07, 0.002, 0.009, -0.003, 3.2, -0.6, 1.5); add(s + gap * 0.38, -0.001, -0.001, 0.001, -0.5, 0.8, -1); }
  } else {
    if (R.lid) { add(R.lid, 0, -0.005, 0, -2, 0, 1.5); add(R.lidUp, 0, 0.009, 0.004, 3.5, 1, -2.5); add((R.lidUp + R.reach) / 2, 0.001, -0.002, 0, 0, 0, -1); }
    else add(R.reach * 0.7, -0.002, 0.004, 0, 2.5, 0.5, -4);
    if (light) add(R.reach, 0, 0.009, 0, 1, 0, 1); else add(R.reach, 0, -0.003, 0, -1, 0, 1);
    if (light) add(R.pull, 0.002, 0.013, 0.002, 0.5, 1, 4); else add(R.pull, 0.004, -0.016, 0.004, -5.5, 1.5, 6); add(R.pull + 0.045, -0.004, light ? 0.018 : 0.010, -0.002, 4, -1.5, -5);      // dragged down with it, up when it is out
    add((R.away + R.back) / 2, 0.006, -0.008, 0.012, -3.5, 3.5, 4); add(R.ready - 0.01, -0.005, 0.011, 0.004, 6.5, -2.5, -12);  // the eyes go to the well
    add(R.seat - 0.02, 0, -0.008, 0.001, -1.5, 0.5, -5); add(R.seat + 0.018, 0.002, 0.018, -0.003, 6, -1, -1); add(R.seat + 0.06, 0, -0.005, 0.001, -1.8, 0.4, 2);
    if (R.lid) { add(R.shut - 0.02, 0, 0.004, 0, 2.5, 0, -1); add(R.shut + 0.012, 0, -0.012, 0.002, -5, 0, 2); }
  }
  const a = R.toCharge, c = (u) => a + (R.charge - a) * u, level = -lean * 0.62;
  if (charge === 'bolt') { add(R.lid ? c(0.08) : a, -0.006, 0.002, 0.004, 2, -3, level); add(c(0.6), 0.005, -0.004, 0.022, 6, 3, level + 3); add(c(0.8), 0, 0.001, -0.010, 0, -1, level - 3); if (R.charge < 0.92) add(0.93, 0, 0, 0, -0.5, 0, level * 0.3); }
  else if (charge === 'pump') { add(a + 0.004, 0, 0.004, 0, 5, -1, 9); add(c(0.45), 0.002, -0.002, 0.016, 8, 1, 7); add(c(0.92), 0, 0.001, -0.011, 1, 0, 3); add(0.94, 0, 0, 0.002, -0.6, 0, -0.5); }
  else if (charge === 'slap') { add(c(0.55), -0.003, -0.005, 0.001, -1, 0, -6); add(c(1.08), 0.011, 0.006, 0, 2, 3.5, 7); add(c(1.45), -0.002, -0.002, 0, -1, -0.5, -1.5); }
  else if (charge === 'slide') { add(c(0.3), 0, 0.002, 0.004, 3, 0, 4); add(c(0.48), 0, -0.004, -0.013, -4.5, 0, 6); add(c(0.85), 0, 0.001, 0.002, 1.2, 0, 2); }
  else if (!R.lid) add(R.seat + 0.13, 0, 0.001, 0, 0.6, 0, 0.5);
  else add(R.shut + 0.05, 0, 0.002, 0, 0.8, 0, 0);
  rows.push(zero(1)); return rows;
}
/** When each shell is home (0..1 of the reload), at the very moments it is heard (audio/takes.js). */
export function shellSeats(mag, left, dur) {
  const n = shellsIn(mag - left, dur), a = HEARD.reach + 0.05, b = HEARD.seat + 0.04, out = [];
  for (let i = 0; i < n; i++) out.push(n > 1 ? a + (b - a) * i / (n - 1) : b);
  return out;
}
const near = (seats) => Math.min(0.075, seats.length > 1 ? (seats[1] - seats[0]) * 0.56 : 1);
/** Where the shell is: in the hand on its way up, or gone into the weapon. */
export function shellCell(t, seats) { const k = near(seats); for (const s of seats) if (t >= s - k && t < s) return 'new in hand'; return 'seated'; }
/** The support hand's way through it: down for a shell, up, in with the thumb, down for the next. Rows: see viewmodel.js. */
export function shellTrack(seats, charge) {
  const k = near(seats), rows = [[0, 'hold', 0.6, 0.02, '']];
  if (seats.length === 1) rows.push([0.20, 'away', 0.3, 0, ''], [0.52, 'away', 0.25, 0, '']);
  for (const s of seats) rows.push([s - k, 'near', 0.22, 0, ''], [s - k * 0.4, 'cellOut', 0.15, 0, ''], [s, 'cell', 0.45, 0.012, '']);
  if (charge === 'pump') rows.push([HEARD.toCharge, 'pre', 0, 0, ''], [HEARD.charge, 'post', 0.3, 0.006, '']); else rows.push([0.88, 'hold', 0, 0, '']);
  rows.push([1, 'hold', 0, 0, '']); return rows;
}

/** The hold at rest keeps clear of the dot as well: how much further right a weapon of this length is held than its file says (m); 0.8 of it lower. */
export const aside = (muzzle) => (muzzle[2] < -0.26 ? 0.023 : 0);
/** Loading goes on low on the right, so that the dot and somebody in front of it stay in sight: how far the reload stance of a
 *  weapon is moved there (right, down; m), and the elbow of the support arm with it (right, up) (SPEC 13.19). */
export const ASIDE = [0.122, 0.02, 0.34, -0.2];

// ---------------------------------------------------------------- working the action after a shot (seconds since it)
const HOME = 0.24;
/** The support hand of a bolt action: off the handguard, onto the handle, back and forward with it, home. bo: def.bolt. */
export function boltTrack(bo) {
  const shut = bo.delay + bo.rise + bo.slow;
  return [[0, 'hold', 0, 0, ''], [Math.min(0.07, bo.delay * 0.25), 'hold', 0.55, 0.024, ''], [bo.delay - 0.015, 'onBolt', 0, 0, ''], [shut, 'onBolt', 0.5, 0.022, ''], [shut + HOME, 'hold', 0, 0, '']];
}
export function boltBody(bo) {
  const open = bo.delay + bo.rise, shut = open + bo.slow;
  return [zero(0), [bo.delay * 0.45, -0.002, -0.002, 0.002, 1, -1, -5], [bo.delay, -0.004, 0.004, 0.003, 3, -3, -13], [open, 0.005, -0.003, 0.024, 6.5, 3.5, -16], [open + bo.slow * 0.7, -0.001, 0.002, -0.010, 0.5, -1.5, -9], [shut + 0.06, 0, -0.002, 0.002, -1, 0, -4], zero(shut + HOME)];
}
/** A pump racked: seconds since it began to move. Back at 0.11, home at 0.27. */
export const PUMP_BODY = [zero(0), [0.11, 0.002, -0.004, 0.014, 5.5, -1.5, -8], [0.17, 0.001, 0, 0.008, 5, -1, -9], [0.27, -0.001, 0.002, -0.011, -0.5, 0.5, -4], [0.36, 0, -0.001, 0.002, -0.8, 0, 0.6], zero(0.50)];

// ---------------------------------------------------------------- carrying it, and the first time in hand
/** How it is held at a fast walk: lower, muzzle off to the side. */
export const CARRY = [-0.010, -0.026, 0.022, -8, 13, -11];
/** 0..1: how much of that. speed: m/s; fast: seconds it has lasted; idle: seconds since anything was done with the weapon. */
export const carryWant = (speed, fast, idle) => (fast > 0.35 && idle > 0.9 ? clamp((speed - 2.1) / 0.9, 0, 1) : 0);
/** Seconds the first draw of a match takes (during the countdown, where nothing can be fired yet). */
export const firstDraw = (draw) => clamp(draw * 1.9, 0.9, 1.7);

/** Held fire: the shoulder takes it. How it is held once leaned into, and how much of that is wanted: run: shots so far
 *  without letting go, since: seconds since the last. A weapon with 0.25 s or more between shots never gets there. */
export const PRESS = [-0.004, -0.008, 0.019, 1.2, 1.0, -5];
export const pressRun = (run, since, gap) => (gap < 0.25 && since < gap * 1.6 + 0.03 ? run + 1 : 1);
export const pressWant = (run, since, gap) => (since < gap * 1.3 + 0.03 ? clamp((run - 1) / 4, 0, 1) : 0);

// ---------------------------------------------------------------- the support hand sent elsewhere
/** How fast it leaves for its next place (1/s, critically damped), and how fast a shot calls it back onto the weapon. */
export const HAND_GO = 26, HAND_SHOT = 60;
/** The share of the way that is still before it t seconds later. */
export const handLeft = (t, rate) => (t < 0.6 ? (1 + rate * t) * Math.exp(-rate * t) : 0);

// ---------------------------------------------------------------- trigger finger
/** Where the trigger finger wants to be `since` seconds after the last shot: 1 = pulled through, ON_TRIGGER = lying on the
 *  trigger while more shots may follow, 0 = straight beside the guard. The caller goes there at TRIGGER_RATE a second. */
export const ON_TRIGGER = 0.88, TRIGGER_RATE = 55;
export function triggerFinger(since) {
  if (since < 0.09) return 1;
  if (since < 0.22) { const k = (since - 0.09) / 0.13; return 1 - (1 - ON_TRIGGER) * k * k * (3 - 2 * k); }
  if (since < 0.60) return ON_TRIGGER;
  if (since < 0.98) { const k = (since - 0.60) / 0.38; return ON_TRIGGER * (1 - k * k * (3 - 2 * k)); }
  return 0;
}

// ---------------------------------------------------------------- living arms
/** What the elbows do while the weapon is held: they breathe a little after the chest, swing with each step, trail a turn
 *  further than the weapon does, and a kick drives them back, down and apart. Metres in the eye's space into out[0..2].
 *  side: 1 the right arm, -1 the left. kick: metres the arms are pushed back just now (it follows the weapon's own kick
 *  at ARM_KICK a second, so the arms come back after the weapon). k: how much of it all (0 = still).
 *  Only the forearms turn by this: the weapon and its point of aim stay where they are. */
export const ARM_KICK = 10;
export function armLife(out, side, now, bobT, bobAmt, lagX, lagY, kick, k) {
  const kk = Math.max(0, Math.min(kick, 0.06)), sb = Math.sin(bobT - 0.7) * bobAmt, cb = Math.cos(bobT * 2 - 0.9) * bobAmt;
  out[0] = (side * (Math.sin(now * 0.93 + 0.4) * 0.003 + kk * 0.5) - lagX * 0.005 + sb * 0.010) * k;
  out[1] = (Math.sin(now * 1.7 - 0.9) * 0.006 - lagY * 0.004 + cb * 0.009 - 0.004 * bobAmt - kk * 0.35) * k;
  out[2] = (kk * 1.4 + Math.abs(sb) * 0.004) * k;
  return out;
}

// ---------------------------------------------------------------- arms
/** The wrist: the turn (quaternion into out) that brings the forearm from `fore` towards `want` (unit vectors in the
 *  hand's space). A small way is gone whole, a long one ever less, never past `max` degrees; none for one straight behind. */
export function bendArm(fore, want, max, out) {
  const x = fore[1] * want[2] - fore[2] * want[1], y = fore[2] * want[0] - fore[0] * want[2], z = fore[0] * want[1] - fore[1] * want[0], l = Math.hypot(x, y, z);
  const a = Math.atan2(l, fore[0] * want[0] + fore[1] * want[1] + fore[2] * want[2]) * 180 / Math.PI, h = max / 2;
  if (!(l > 1e-6)) { out[0] = out[1] = out[2] = 0; out[3] = 1; return out; }
  const b = (a <= h ? a : h + h * (1 - Math.exp(-(a - h) / h))) * clamp((180 - a) / 60, 0, 1) * Math.PI / 360, s = Math.sin(b) / l;
  out[0] = x * s; out[1] = y * s; out[2] = z * s; out[3] = Math.cos(b); return out;
}
