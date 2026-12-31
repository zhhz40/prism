// Prism Tag v2 - how a blaster is moved by the hands (SPEC 14.3, 14.10): drawing it, looking it over, swinging the
// blade. Plain numbers only (no three.js, tested in Node); viewmodel.js adds the result to where the blaster is held.
// A pose here is an offset from that place: [right, up, back (m), pitch, yaw, roll (degrees), turn], turn = the blaster
// itself turned in the hand (degrees round its grip, across the barrel).
import { clamp } from '../core/util.js';

export const CH = 7;
const sat = (t) => clamp(t, 0, 1), smooth = (t) => { t = sat(t); return t * t * (3 - 2 * t); }, seg = (t, a, b) => sat((t - a) / (b - a));

/** Slope at a row between slopes a and b on either side (Fritsch and Carlson): flat at a turning point, so the curve
 *  never goes past the numbers written in the table. */
const slope = (a, b) => (a * b <= 0 ? 0 : (2 * a * b) / (a + b));
/** A smooth curve through rows [t, right, up, back, pitch, yaw, roll, turn?]: at rest at both ends, no corner in between.
 *  go: already moving at the first row (it comes from out of the picture). */
export function keyPose(rows, t, out, go) {
  const n = rows.length;
  let i = 0; while (i < n - 2 && t >= rows[i + 1][0]) i++;
  const a = rows[i], b = rows[i + 1], h = b[0] - a[0], u = sat((t - a[0]) / h), z = i > 0 ? rows[i - 1] : null, c = i < n - 2 ? rows[i + 2] : null;
  const u2 = u * u, u3 = u2 * u, h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = 3 * u2 - 2 * u3, h11 = u3 - u2;
  for (let k = 0; k < CH; k++) {
    const p = a[k + 1] || 0, q = b[k + 1] || 0, s = (q - p) / h;
    const m0 = z ? slope((p - (z[k + 1] || 0)) / (a[0] - z[0]), s) : go ? s : 0, m1 = c ? slope(s, ((c[k + 1] || 0) - q) / (c[0] - b[0])) : 0;
    out[k] = h00 * p + h10 * h * m0 + h01 * q + h11 * h * m1;
  }
  return out;
}

// ---------------------------------------------------------------- drawing a blaster
/** Out of the picture: where the old blaster goes, with a little turn. */
const DOWN = [0.045, -0.225, 0.05, -40, -7, 20, 0];
/** Seconds the old blaster takes to go down in a draw of `dur` seconds. */
export const downTime = (dur) => Math.min(0.15, dur * 0.3);
/** Each style from out of the picture (0) to ready (1). hand: when the support hand is on its way, on the blaster, at
 *  the control it works, done with it, and back. act: the stretch in which that control moves. */
export const DRAW = {
  // sidearms: straight up, level, a hair past and back
  snap: { rows: [[0, 0.020, -0.19, 0.04, -28, 3, 9], [0.40, -0.002, 0.004, -0.006, 3.6, -1.2, -2], [0.66, 0, -0.0016, 0.001, -1, 0.3, 0.6], [0.86, 0, 0, 0, 0, 0, 0], [1, 0, 0, 0, 0, 0, 0]],
    hand: [0.12, 0.55], act: null },
  // rifles, SMGs, snipers: swung up from the lower right, the support hand catches the handguard, then a tap or a pull
  lift: { rows: [[0, 0.17, -0.215, 0.09, -32, 26, -34], [0.17, 0.085, -0.080, 0.05, -10, 15, -20], [0.44, 0.034, -0.020, -0.004, 5, -3, 5], [0.62, 0.068, -0.046, 0.008, 5.5, 3, -9], [0.78, 0.060, -0.042, 0.006, 1.5, 2, -6], [0.92, 0.006, -0.006, 0, -0.5, 0, 0.6], [1, 0, 0, 0, 0, 0, 0]],
    hand: [0.12, 0.44, 0.56, 0.80, 0.95], act: [0.56, 0.80] },
  // shotguns: up with the muzzle high, racked back and forward, levelled
  rack: { rows: [[0, 0.06, -0.225, 0.05, -40, 6, 14], [0.32, 0.030, -0.030, 0, 9, -3, -9], [0.46, 0.050, -0.040, -0.004, 13, -4, -14], [0.60, 0.050, -0.042, 0.018, 9, -3, -12], [0.76, 0.036, -0.026, -0.008, 5, -1, -6], [0.90, 0.004, -0.004, 0, -0.8, 0, 0.8], [1, 0, 0, 0, 0, 0, 0]],
    hand: [0.05, 0.32], act: [0.44, 0.80] },
  // the heavy one: hauled up, drops into the arms, settles, and settles again
  heave: { rows: [[0, 0.10, -0.25, 0.11, -32, 16, 28], [0.17, 0.05, -0.125, 0.06, -16, 9, 16], [0.44, 0.060, 0.008, 0, 6, -2, -5], [0.58, 0.060, -0.034, 0.006, -5, 1.2, 3], [0.72, 0.050, 0.006, -0.002, 2, -0.5, -1.4], [0.86, 0.006, -0.006, 0.001, -1.6, 0.3, 0.8], [1, 0, 0, 0, 0, 0, 0]],
    hand: [0.10, 0.40, 0.52, 0.78, 0.94], act: [0.52, 0.78] },
  // the blade alone (one hand): comes up already turning over in the palm and is caught
  flick: { rows: [[0, 0.03, -0.20, 0.05, -20, -12, -60, -330], [0.36, -0.012, 0.020, -0.012, 10, 7, 24, -120], [0.62, 0.002, -0.006, 0.004, -4, -2, -9, 6], [0.80, 0, 0.001, 0, 0.8, 0, 1.5, -1], [1, 0, 0, 0, 0, 0, 0, 0]],
    hand: null, act: null },
};
/** Reduced motion: the same start, then straight up without swinging past. */
function calmRaise(rows, u, out) { const a = rows[0], k = 1 - smooth(u / 0.62); for (let i = 0; i < CH; i++) out[i] = i === 6 ? 0 : (a[i + 1] || 0) * k * (i > 2 ? 0.6 : 1); return out; }
/** Where the blaster is `u` (0..1) of the way through its own draw. */
export function raisePose(style, u, calm, out) { const D = DRAW[style] || DRAW.lift; return calm ? calmRaise(D.rows, u, out) : keyPose(D.rows, u, out, true); }

// ---------------------------------------------------------------- looking it over
export const INSPECT_T = 2.5;
export const INSPECT = {
  roll: [[0, 0, 0, 0, 0, 0, 0], [0.15, -0.055, 0.030, -0.010, 7, 44, 12], [0.40, -0.060, 0.036, -0.010, 11, 52, 24], [0.58, 0.004, 0.036, 0, 8, -20, -34], [0.80, 0.008, 0.032, 0, 5, -27, -44], [1, 0, 0, 0, 0, 0, 0]],
  tilt: [[0, 0, 0, 0, 0, 0, 0], [0.18, -0.030, 0.004, 0.030, 32, 26, -10], [0.46, -0.032, 0.010, 0.030, 38, 34, -22], [0.68, -0.010, 0.022, 0.010, 12, -14, 28], [0.82, -0.008, 0.018, 0.008, 9, -18, 34], [1, 0, 0, 0, 0, 0, 0]],
  spin: [[0, 0, 0, 0, 0, 0, 0, 0], [0.09, -0.006, 0.014, 0, 5, 4, -3, -20], [0.24, -0.012, 0.022, -0.006, 2, 8, -4, 350], [0.38, -0.014, 0.020, -0.006, 5, 14, 0, 720], [0.54, -0.040, 0.030, -0.010, 7, 48, 10, 720], [0.80, -0.042, 0.034, -0.010, 10, 54, 20, 720], [1, 0, 0, 0, 0, 0, 0, 720]],
};

// ---------------------------------------------------------------- the blade
/** Built-in swings, rows in seconds. quick: across from the right; back: the same on the way back when the next one
 *  follows at once; heavy: drawn back high, comes down `at` seconds after the press. A model's own def.swing wins. */
export const SWING = {
  quick: { at: 0.09, rows: [[0, 0, 0, 0, 0, 0, 0], [0.045, 0.050, 0.050, 0.030, 16, -34, -42], [0.100, -0.095, 0.050, -0.110, -4, 34, 34], [0.150, -0.200, -0.015, -0.080, -14, 62, 64], [0.240, -0.110, -0.050, -0.010, -10, 30, 36], [0.42, 0, 0, 0, 0, 0, 0]] },
  back: { at: 0.09, rows: [[0, 0, 0, 0, 0, 0, 0], [0.050, -0.190, 0.030, -0.030, 6, 58, 70], [0.110, -0.040, 0.050, -0.120, -2, -4, -30], [0.160, 0.055, 0.010, -0.070, -8, -42, -56], [0.250, 0.040, -0.025, -0.010, -6, -18, -24], [0.42, 0, 0, 0, 0, 0, 0]] },
  heavy: { at: 0.22, rows: [[0, 0, 0, 0, 0, 0, 0], [0.110, 0.035, 0.085, 0.080, 44, -14, -26], [0.165, 0.035, 0.105, 0.085, 52, -16, -30], [0.225, -0.085, 0.020, -0.190, -20, 16, 10], [0.300, -0.120, -0.090, -0.150, -46, 24, 18], [0.480, -0.050, -0.070, -0.030, -24, 10, 8], [0.80, 0, 0, 0, 0, 0, 0]] },
};
/** A model's own swing in the form above, or the built-in one. It may give rows straight away or { rows, at }; a row is
 *  [t, right, up, back, pitch, yaw, roll] or { t, p: [3], r: [3] }. */
export function swingOf(def, name) {
  const own = def && def.swing && (def.swing[name] || (name === 'back' ? null : undefined)), src = Array.isArray(own) ? own : own && own.rows;
  if (!Array.isArray(src) || src.length < 3) return name === 'back' && def && def.swing && def.swing.quick ? swingOf(def, 'quick') : SWING[name];
  const rows = [];
  for (const r of src) {
    const row = Array.isArray(r) ? r.slice(0, CH + 1) : r && r.p && r.r ? [r.t, ...r.p, ...r.r] : null;
    if (!row || row.length < 7 || !row.every((v) => typeof v === 'number' && v === v) || (rows.length && row[0] <= rows[rows.length - 1][0])) return SWING[name];
    rows.push(row);
  }
  return { rows, at: typeof own.at === 'number' ? own.at : SWING[name].at };
}

// ---------------------------------------------------------------- the player of these moves
// One move at a time. Whatever breaks into it starts from the pose on screen: what is left over dies away on a
// critically damped follower, so nothing ever jumps, at any frame rate.
const FOLLOW = 17;                                 // 1/s: how fast the left-over of an interrupted move dies away
export function makeMotion() {
  return { kind: '', rows: null, style: '', t: 0, dur: 0, down: 0, calm: false, cut: false, u: 0,
    off: new Float64Array(CH), base: new Float64Array(CH), vel: new Float64Array(CH), rx: new Float64Array(CH), rv: new Float64Array(CH) };
}
function begin(m, kind, dur) { m.kind = kind; m.t = 0; m.u = 0; m.dur = dur; m.cut = true; }
/** Draw a blaster in `style`, `dur` seconds from the press until it is ready. skip: nothing in hand yet, so nothing goes down first. */
export function playDraw(m, style, dur, skip) { m.style = DRAW[style] ? style : 'lift'; begin(m, skip ? 'up' : 'down', dur); m.down = skip ? 0 : downTime(dur); if (skip) { m.cut = false; m.rx.fill(0); m.rv.fill(0); } }
/** First in hand, with nothing to put away. Where the rules let it fire at once (right after a respawn, or let into a running
 *  match) it is held from the first frame and only settles into the hands: a shot shows weapon, hands and flash in place.
 *  Otherwise it is drawn. */
const SETTLE = [0.004, -0.016, 0.012, -4, 1.5, -3, 0];
export function takeUp(m, style, dur, ready) {
  if (!ready) { playDraw(m, style, dur, true); return; }
  resetMotion(m); const k = m.calm ? 0.4 : 1; for (let i = 0; i < CH; i++) m.rx[i] = m.off[i] = SETTLE[i] * k;
}
export function playInspect(m, style) { m.style = INSPECT[style] ? style : 'roll'; m.rows = INSPECT[m.style]; begin(m, 'inspect', INSPECT_T); }
export function playSwing(m, sw) { m.rows = sw.rows; begin(m, 'swing', sw.rows[sw.rows.length - 1][0]); }
/** Let go of the move: back to where the blaster is held. */
export function stopMotion(m) { if (m.kind) begin(m, '', 0); }
export function resetMotion(m) { m.kind = ''; m.cut = false; m.t = m.dur = m.down = m.u = 0; for (const a of [m.off, m.base, m.vel, m.rx, m.rv]) a.fill(0); }
/** Move on by dt seconds. at: where in the draw the game's own clock is (seconds since the press), or -1.
 *  Returns true on the step in which the new blaster takes the old one's place, out of the picture. */
export function stepMotion(m, dt, at) {
  let change = false;
  if (m.kind) m.t = at >= 0 && (m.kind === 'down' || m.kind === 'up') ? Math.max(m.t, at) : m.t + dt;
  if (m.kind === 'down' && m.t >= m.down) { m.kind = 'up'; m.cut = false; m.rx.fill(0); m.rv.fill(0); m.off.fill(0); m.vel.fill(0); change = true; }
  if (m.kind && m.t >= m.dur) { const from = m.kind; m.kind = ''; m.u = 1; if (from === 'inspect') { m.off[6] = 0; m.rx[6] = 0; } }
  const b = m.base;
  if (m.kind === 'down') { m.u = sat(m.t / m.down); const k = m.u * m.u; for (let i = 0; i < CH; i++) b[i] = DOWN[i] * k; }
  else if (m.kind === 'up') { m.u = seg(m.t, m.down, m.dur); raisePose(m.style, m.u, m.calm, b); }
  else if (m.kind === 'inspect') {
    m.u = m.t / m.dur; keyPose(m.rows, m.u, b);
    if (m.calm) { for (let i = 0; i < 6; i++) b[i] *= 0.45; b[6] = 0; }
  } else if (m.kind === 'swing') { m.u = m.t / m.dur; keyPose(m.rows, m.t, b); if (m.calm) for (let i = 0; i < 6; i++) b[i] *= 0.6; }
  else b.fill(0);
  if (m.cut) {
    m.cut = false;
    for (let i = 0; i < CH; i++) { m.rx[i] = m.off[i] - b[i]; m.rv[i] = m.vel[i] * 0.5; }
    m.rx[6] -= Math.round(m.rx[6] / 360) * 360; m.rv[6] = clamp(m.rv[6], -400, 400);         // the short way round
  }
  const e = Math.exp(-FOLLOW * dt);
  for (let i = 0; i < CH; i++) {
    const c = m.rv[i] + FOLLOW * m.rx[i], x = (m.rx[i] + c * dt) * e;
    m.rv[i] = (m.rv[i] - c * FOLLOW * dt) * e; m.rx[i] = Math.abs(x) < 1e-6 ? 0 : x;
    const o = b[i] + m.rx[i]; m.vel[i] = change ? 0 : (o - m.off[i]) / dt; m.off[i] = o;
  }
  return change;
}
/** The new blaster has just taken the old one's place: its own way up from here, standing still for this frame, so that whatever
 *  breaks in on the next one carries no speed over from the change. */
export function takeOver(m, style) { m.style = style; stepMotion(m, 1e-4, -1); m.vel.fill(0); }
/** How far a draw is by the clock of the rules (left: seconds until it is ready, of dur), -1 when they run none. A pause pushes that
 *  clock along frame by frame, so what is left may stand a rounding error above dur. */
export const drawClock = (left, dur) => (left > 0 && dur > 0.05 && left <= dur + 1e-3 ? Math.max(0, dur - left) : -1);
/** The control a draw works (bolt, pump, cell tap): 0..1 through it, or -1. */
export function drawAct(m) { const a = m.kind === 'up' && !m.calm ? DRAW[m.style].act : null; return a && m.u >= a[0] && m.u <= a[1] ? (m.u - a[0]) / (a[1] - a[0]) : -1; }

/** A bolt hauled back by hand and let go (0..1 of its travel at c = 0..1 of the pull), and a pump racked. */
export const boltPull = (c) => (c < 0.62 ? 1 - Math.pow(1 - seg(c, 0.05, 0.6), 3) : Math.pow(1 - seg(c, 0.62, 0.74), 2));
export const pumpRack = (c) => (c < 0.5 ? smooth(seg(c, 0.08, 0.45)) : 1 - smooth(seg(c, 0.55, 0.92)));
