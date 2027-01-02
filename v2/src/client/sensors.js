// Phone sensors for real-world play (SPEC 6.6 + section 11). Motion sensors -> where the back camera looks
// (yaw / pitch / roll), rear camera -> #cam, GPS -> where I stand, person detector -> "somebody is in my sights".
// The result is published once a frame in G.pose (SPEC 4.6); nothing else in G is written.
//
// What keeps holograms glued to the camera picture:
//  - the smooth sensor (gyro + accelerometer) drives the pose; the compass only corrects its heading, gently,
//    so a nervous magnetometer never shakes the picture;
//  - the camera picture on screen is a few frames old, so the pose that is published is the one the phone had when
//    that picture was taken (pose.lag seconds ago). Without this, everything virtual swims ahead of the video
//    whenever the phone turns.
import { DEG, clamp, wrap360, angDiff, nowS } from '../core/util.js';
import { zoomAt, spaceOf, WEAPONS } from '../core/const.js';
import { Store } from '../core/store.js';
import { Vision } from './vision.js';
import { expect, company } from './sights.js';
import { selfZoom, lensRange, makeLens, thumb, growth, THUMB } from './zoom.js';
import { isApple, pickRear, rearUnsure, cameraSize, crew, refusedText, lightLevel, evFor, bright } from './camera.js';

const STEEP_FROM = Math.cos(70 * DEG);    // camera this close to straight up/down: its compass direction fades out ...
const STEEP_TO = Math.cos(80 * DEG);      // ... and from here on the top of the screen gives the direction
const TOP_EDGE_MIN = 0.3;                 // the top edge needs this much horizontal reach to have a heading
const NORTH_RATE = 0.8, NORTH_EAGER = 0.15;   // compass correction: 1/s when close, plus 1/s per degree it is off
const NORTH_TURN = 26;                    // deg/s: a turning phone outruns its compass, so the correction waits
const NORTH_REST = 0.8;                   // s after a fast turn in which the compass is still catching up
const NORTH_DEAD = 1;                     // degrees the compass may wander without moving the picture
const NORTH_SURE = 0.3;                   // s an error has to last before it is believed to be big
const HEADING_AGE = 4, HEADING_TURN = 2;  // a heading without its compass for 4 s is gone (once the phone turned 2 deg)
const MOTION_WAIT = 1500, MOTION_DOUBT = 700;   // ms prep() gives the sensors to send a first reading (allowed / refused)
const TRAIL = 64;                         // pose samples kept: a good second at 60 Hz
const LAG_GUESS = 0.08, LAG_MIN = 0.03, LAG_MAX = 0.2;   // s between a camera frame being taken and shown
const FRAME = 1 / 60;                     // s until the frame being drawn now is on the glass
const WALK_ON = 0.7, WALK_OFF = 0.4;      // m/s2 of shake: walking is well above, a held phone well below
const COARSE = 100;                       // a fix worse than this many metres is not a position
const FIX_AGE = 12;                       // s a fix stays "where I am"
const ACC_MIN = 3, ACC_GUESS = 30;        // metres
const ACC_WALK = 12, FIND_S = 20, ROUGH_S = 5;      // GPS that is wrong by more metres than this cannot tell how far I walk; s it is given to find itself; s it has to stay as bad as that (restGps)
const WALK = 4;                           // m/s a player may be moving: how fast an old position loses its weight
const ODD_SIGMA = 3, ODD_MAX = 2;         // a fix this far out is a glitch, unless the next ones agree with it
const GPS_WAIT = 6000;                    // ms prep() waits for the answer to the location question ...
const GPS_SETTLE = 600;                   // ... and for an early refusal when the browser says it will not ask
const CALM = 14, EAGER = 9;               // ease(): 1/s for a value at rest, plus 1/s per unit it is behind
const CAM_RETRY = 3;                      // s between attempts to get a lost camera back
const CAM_STUCK = 3.5;                    // s without a new picture (page in front) before the camera is opened again
const SIZE_GAP = 8, LOOK_FIRST = 2, DARK_FOR = 1;     // s between two changes of the camera's picture; from its opening to the first look at the light; it has to be dark this long to count
const DAY_FOR = 30, DIM_FOR = 60;         // s of real light, or of a dim room, after which it is no longer the night with its lamps; twice as long each time it was the night after all
const ASKED = [0, 30, 24];                // pictures a second a camera was once asked for in a dim room and in the dark: what one at another rate has of that light is pose.thin
const FREE_GAP = 60, FREE_HOLD = 2.5, FREE_REST = 3, FREE_TRIES = 3;  // afresh(): s until it may be opened anew again, four times as long each time; s the last picture counts as the camera's; s after a shot in which it waits; how often it is asked for again when the new one is refused
const QUIET = 1.2, RELISTEN = 2, STAYED = 3;          // s without a motion reading before the listeners are put up again, and between two tries
const FLICK_DROP = 26, FLICK_S = 0.14;    // the reload gesture: the view dips this many degrees within this long (far sharper than aiming) ...
const STEP_UP = 0.8, STEP_DOWN = 0.4, STEP_CALM = 0.05;   // m/s2 a step swings up and then down at least; s of smoothing
const STEP_MIN = 0.26, STEP_MAX = 0.95, STEP_N = 3;       // s from one step to the next, and how many make a walk
const FLICK_REST = 0.9, FLICK_N = 24;     // ... at most once in this many seconds; samples kept to look back over

const ERR = {
  insecure: 'This page is not on https, so the phone will not share its camera, motion sensors or location.',
  camNone: 'No camera was found on this device.',
  camBusy: 'The camera could not be started. Close other apps that use it, then try again.',
  camLost: 'The camera stopped. It comes back by itself once no other app uses it.',
  motionNone: 'No motion sensors were found on this device.',
  gpsNone: 'This browser cannot share its location.',
  gpsQuiet: 'No location signal yet. Move into the open.',
  gpsCoarse: (m) => 'Location is too coarse (±' + m + ' m). Turn on Precise Location.',
  failed: 'The phone sensors could not be started.',
  viewer: 'This viewer does not share the camera, motion sensors or location. Open the game in a browser.',
};

/* ---------------------------------------------------------------- maths (test/unit/sensors.test.mjs) ---------- */

/** W3C deviceorientation angles (degrees) -> rotation matrix R = Rz(alpha) Rx(beta) Ry(gamma), row-major.
 *  Its columns are the phone's x (right edge), y (top edge) and z (out of the screen) axes in the earth frame
 *  east, north, up. With a relative alpha, "north" is wherever alpha happens to be zero. */
export function deviceMatrix(alpha, beta, gamma) {
  const a = alpha * DEG, b = beta * DEG, g = gamma * DEG;
  const cA = Math.cos(a), sA = Math.sin(a), cB = Math.cos(b), sB = Math.sin(b), cG = Math.cos(g), sG = Math.sin(g);
  return [
    cA * cG - sA * sB * sG, -cB * sA, cG * sA * sB + cA * sG,
    cG * sA + cA * sB * sG, cA * cB, sA * sG - cA * cG * sB,
    -cB * sG, sB, cB * cG,
  ];
}

/** Camera pose of a phone. alpha/beta/gamma: deviceorientation degrees; screenAngle: View.screenAngle().
 *  -> { yaw: compass degrees the back camera looks at (0 = north, clockwise), pitch: up positive,
 *       roll: how far the phone is turned clockwise about that line of sight, as the player sees it }.
 *  These are the angles the renderer composes (yaw, then pitch, then roll), right in any holding angle.
 *  A camera pointing almost straight up or down has no compass direction: there the yaw glides over to where the
 *  top of the screen points. */
export function cameraPose(alpha, beta, gamma, screenAngle) {
  const m = deviceMatrix(alpha, beta, gamma), t = (screenAngle || 0) * DEG, s = Math.sin(t), c = Math.cos(t);
  const lE = -m[2], lN = -m[5], lU = clamp(-m[8], -1, 1);                               // the back camera looks along the phone's -z
  const uE = s * m[0] + c * m[1], uN = s * m[3] + c * m[4], uU = s * m[6] + c * m[7];   // "up" on the screen as the player sees it
  const flat = Math.hypot(lE, lN), lean = Math.hypot(uE, uN), ahead = lU < 0 ? 1 : -1;  // looking down, screen-up points ahead
  const k = clamp((flat - STEEP_TO) / (STEEP_FROM - STEEP_TO), 0, 1), w = lean < 1e-9 ? 1 : k * k * (3 - 2 * k);
  const fE = (w > 0 ? w * lE / flat : 0) + (w < 1 ? (1 - w) * ahead * uE / lean : 0);
  const fN = (w > 0 ? w * lN / flat : 0) + (w < 1 ? (1 - w) * ahead * uN / lean : 0);
  const y = Math.atan2(fE, fN), sy = Math.sin(y), cy = Math.cos(y);
  // Roll: screen-up against the level "right" (cy, -sy, 0) and the unrolled "up" of a camera at this yaw and pitch.
  const roll = Math.atan2(uE * cy - uN * sy, uU * flat - (uE * sy + uN * cy) * lU);
  return { yaw: wrap360(y / DEG), pitch: Math.asin(lU) / DEG, roll: roll / DEG };
}

/** Compass direction (degrees, in the frame of alpha) of the phone's top edge; null when that edge points too close
 *  to straight up or down to have one. iOS reports its compass for this edge. */
export function topEdgeHeading(alpha, beta) {
  const cB = Math.cos(beta * DEG), a = alpha * DEG;
  return Math.abs(cB) > TOP_EDGE_MIN ? wrap360(Math.atan2(-cB * Math.sin(a), cB * Math.cos(a)) / DEG) : null;
}

/** GPS smoothing: one accuracy-weighted estimate of where the player stands (a Kalman filter with a walking
 *  player as its model). track = { lat, lon, var (m^2), at (s), odd } or null; acc in metres, t in seconds.
 *  Returns the new track. A fix far outside what the track allows is a glitch and leaves the position alone
 *  (odd counts them); a third one in a row is believed. */
export function trackFix(track, lat, lon, acc, t) {
  const fresh = { lat, lon, var: acc * acc, at: t, odd: 0 };
  if (!track || t - track.at > FIX_AGE) return fresh;
  const spread = track.var + Math.max(0, t - track.at) * WALK * WALK, noise = acc * acc;
  const dx = (lon - track.lon) * 111320 * Math.cos(lat * DEG), dz = (lat - track.lat) * 110540;
  if (dx * dx + dz * dz > ODD_SIGMA * ODD_SIGMA * (spread + noise)) return track.odd >= ODD_MAX ? fresh : { ...track, odd: track.odd + 1 };
  const k = spread / (spread + noise);
  return { lat: track.lat + k * (lat - track.lat), lon: track.lon + k * (lon - track.lon), var: (1 - k) * spread, at: t, odd: 0 };
}

/** The last second of camera poses, so the pose of any recent moment can be read back.
 *  push(t, yaw, pitch, roll) takes angles in degrees (yaw and roll may wrap); at(t, out) writes the pose at time t
 *  into out {yaw, pitch, roll} — between two samples it is blended, before the first / after the last it holds —
 *  and returns false while the trail is empty. The yaw it gives is continuous (not wrapped): wrap it yourself. */
export function makeTrail(size = TRAIL) {
  const T = new Float64Array(size), Y = new Float64Array(size), P = new Float64Array(size), R = new Float64Array(size);
  let head = 0, count = 0;
  return {
    get count() { return count; },
    clear() { head = 0; count = 0; },
    push(t, yaw, pitch, roll) {
      const last = (head + size - 1) % size;
      if (count) { yaw = Y[last] + angDiff(yaw, Y[last]); roll = R[last] + angDiff(roll, R[last]); if (t < T[last]) t = T[last]; }
      T[head] = t; Y[head] = yaw; P[head] = pitch; R[head] = roll;
      head = (head + 1) % size; if (count < size) count++;
    },
    at(t, out) {
      if (!count) return false;
      let b = (head + size - 1) % size, a = b;
      for (let n = 1; n < count && T[a] > t; n++) { b = a; a = (a + size - 1) % size; }
      const span = T[b] - T[a], k = T[a] >= t ? 0 : span > 1e-6 ? clamp((t - T[a]) / span, 0, 1) : 1;
      out.yaw = Y[a] + (Y[b] - Y[a]) * k; out.pitch = P[a] + (P[b] - P[a]) * k; out.roll = R[a] + (R[b] - R[a]) * k;
      return true;
    },
  };
}

/** The reload gesture: the phone is snapped towards the ground (and comes back by itself). Aiming never dips this
 *  sharply, so the dip alone tells the two apart. step(pitch in degrees, now in seconds) is true once per snap. */
export function makeFlick(drop = FLICK_DROP, within = FLICK_S, rest = FLICK_REST) {
  const t = new Float64Array(FLICK_N), p = new Float64Array(FLICK_N);
  let n = 0, i = 0, at = -Infinity;
  return {
    clear() { n = 0; at = -Infinity; },
    step(pitch, now) {
      let top = pitch;
      for (let k = 1; k <= n; k++) {
        const j = (i - k + FLICK_N) % FLICK_N;
        if (now - t[j] > within) break;
        if (p[j] > top) top = p[j];
      }
      t[i] = now; p[i] = pitch; i = (i + 1) % FLICK_N; if (n < FLICK_N) n++;
      if (top - pitch < drop || now - at < rest) return false;
      at = now; return true;
    },
  };
}

/** The player's own steps, on the spot or across a room: how you walk on the training range, whose screen has no
 *  joystick. step(m/s2 straight up with gravity taken out, now in seconds) is true while they walk. A step is a real
 *  swing, up and then down, and walking is three of them in a steady beat: a tremble or a buzzing phone beats too fast,
 *  a thumb on Fire only knocks one way, a snap to reload comes once. */
export function makeSteps() {
  let a = 0, b = 0, low = 0, at = -1, up = false, last = -Infinity, beat = 0, n = 0;
  return {
    clear() { a = b = low = 0; at = -1; up = false; last = -Infinity; beat = n = 0; },
    step(v, now) {
      if (!Number.isFinite(v)) return false;
      const mid = Math.max(Math.min(a, b), Math.min(Math.max(a, b), v));          // the middle one of three readings: one wild reading is no step
      a = b; b = v;
      low += (mid - low) * (at < 0 ? 0 : 1 - Math.exp(-Math.min(0.2, now - at) / STEP_CALM)); at = now;
      if (up) { if (low < -STEP_DOWN) up = false; } else if (low > STEP_UP) {
        const gap = now - last; up = true; last = now;
        n = gap < STEP_MIN ? 0 : gap > STEP_MAX || (beat && (gap > beat * 1.7 || gap < beat * 0.6)) ? 1 : n + 1;
        beat = gap >= STEP_MIN && gap <= STEP_MAX ? gap : 0;
      }
      return n >= STEP_N && now - last < STEP_MAX;
    },
  };
}

/* ---------------------------------------------------------------- the module ---------------------------------- */

/** Why something is off and how to switch it on again on this phone. */
const denied = (what) => refusedText(what, isApple(navigator.userAgent || '', navigator.maxTouchPoints || 0), !!navigator.standalone || !!(window.matchMedia && (window.matchMedia('(display-mode: standalone)').matches || window.matchMedia('(display-mode: fullscreen)').matches)) && !document.fullscreenElement);

const noMotion = () => ({
  on: false, live: false, err: '',
  yaw: 0, pitch: 0, roll: 0,                 // published: the pose of the camera picture on screen
  turn: 0,                                   // published: the same yaw with no compass correction in it (arbitrary zero, never nudged)
  relYaw: 0, relAt: -9, rate: 0,             // latest yaw of the smooth stream (arbitrary zero) and how fast it turns (deg/s, signed)
  northYaw: 0, northAt: -9,                  // latest yaw of the compass-referenced stream
  northOnly: false,                          // this phone only sends compass-referenced angles: they drive the pose
  off: null, miss: 0,                        // compass yaw minus smooth yaw (null = not known), and how wrong it has looked lately
  learnAt: -9,                               // last correction of `off`
  refAt: -9, refYaw: 0,                      // last time a compass vouched for `off`, and the smooth yaw then
  spin: 0,                                   // deg/s the phone is turning (smoothed)
  seenAt: -9, triedAt: -9, swirl: 0, shift: 0, gap: false, fresh: false,   // last reading; last time the listeners were put up again; keeps `turn` in one piece over a gap; the compass is believed at once after one
  shake: 0, shakeAt: -9, gravity: 0,         // devicemotion: how hard the phone is being shaken (m/s2)
  stillAt: -9, walkAt: -9, moving: null, steps: false,     // ... and what that says about the player's feet; steps = a steady walk (makeSteps)
});
const wake = (list) => { for (const done of list.splice(0)) done(); };
/** Resolves when wake(list) is called or after ms, whichever comes first. */
const waitFor = (list, ms) => new Promise((done) => {
  const end = () => { clearTimeout(timer); done(); };
  const timer = setTimeout(() => { const i = list.indexOf(end); if (i >= 0) list.splice(i, 1); done(); }, ms);
  list.push(end);
});
/** Follow a value: the further behind, the faster (rate CALM + EAGER * |error|). The exact solution over dt, so the
 *  result does not depend on the frame rate. turn = true for angles that wrap (degrees). */
export function ease(from, to, dt, turn) {
  const d = turn ? angDiff(to, from) : to - from, q = Math.exp(-CALM * dt);
  if (!(Math.abs(d) > 0)) return to;
  return from + d - d * CALM * q / (CALM + EAGER * Math.abs(d) * (1 - q));
}
/** iOS only: compass degrees of the top edge, or null when this event has no (calibrated) compass. */
const iosCompass = (e) => (Number.isFinite(e.webkitCompassHeading) && !(e.webkitCompassAccuracy < 0) ? e.webkitCompassHeading : null);
const hasWindow = () => typeof window !== 'undefined' && typeof navigator !== 'undefined' && typeof document !== 'undefined';
/** False when this page is embedded somewhere that forbids the feature (an app's built-in viewer, for one). */
function allowed(feature) {
  try { const fp = document.featurePolicy || document.permissionsPolicy; return fp && typeof fp.allowsFeature === 'function' ? !!fp.allowsFeature(feature) : true; } catch (e) { return true; }
}

/** opts.now: clock in seconds (tests). The game uses the one instance exported below. */
export function createSensors(opts = {}) {
  const clock = opts.now || nowS;
  const S = { ctx: null, gen: 0, camera: false, motion: false, gps: false, vision: false, mute: false };   // what prep() was asked for; mute: the sensors were allowed and stayed silent (there are none)
  const M = noMotion(), motionWait = [], trail = makeTrail(), T = { yaw: 0, pitch: 0, roll: 0 };
  const C = { video: null, stream: null, track: null, err: '', opening: null, openGen: -1, retryAt: 0, lag: LAG_GUESS, lagKnown: false, watch: 0,
    size: null, sizeAt: 0, light: 0, ev: 0, movedAt: 0, movedTo: -1, moved: false, range: null, fails: 0, had: false, frames: 0, lookAt: 0, looked: false, darkAt: 0, night: false, nights: 0, litAt: 0, brightAt: 0, freeAt: 0, freed: 0, stay: false, again: 0, inMatch: false, holdTo: -1, gap: 1 / 30, filmAt: 0, filmN: 0 };
  const lens = makeLens(); let eye = null, eyeA = new Float32Array(THUMB * THUMB), eyeB = new Float32Array(THUMB * THUMB), eyeHas = false;
  const P = { watch: null, refused: false, track: null, fix: null, err: '', wait: [], since: 0, goodAt: 0, rest: false, last: null };
  let gaps = 0; const flick = makeFlick(), feet = makeSteps(), down = { x: 0, y: 0, z: 0 };

  /* ---------- motion: where the camera looks ---------- */

  function onOrient(e) {
    if (!Number.isFinite(e.alpha) || !Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return;   // no sensor: one empty event
    const now = clock(), pose = cameraPose(e.alpha, e.beta, e.gamma, S.ctx.View ? S.ctx.View.screenAngle() : 0);
    const north = e.type === 'deviceorientationabsolute' || e.absolute === true;
    if (M.live && now - M.seenAt > QUIET) woke();
    M.seenAt = now;
    if (!north) { fromStart(pose, e, now); return; }
    const swing = M.northAt >= 0 ? Math.abs(angDiff(pose.yaw, M.northYaw)) / Math.max(0.004, now - M.northAt) : 0;
    M.northYaw = pose.yaw; M.northAt = now;
    if (M.relAt < 0) { M.northOnly = true; M.off = 0; M.refAt = now; M.refYaw = pose.yaw; follow(pose, now); return; }
    // The smooth stream leads and the compass only corrects it. The two are sampled at different moments: carry the
    // smooth yaw forward to now, and trust the comparison less the faster either of them is turning.
    const smooth = M.relYaw + clamp(M.rate, -720, 720) * Math.min(0.05, now - M.relAt);
    learnNorth(angDiff(pose.yaw, smooth), now, Math.max(M.spin, swing));
  }
  /** The sensors were asleep (another app, a call, a locked screen) and start again, some phones with a new zero. The
   *  range goes on looking where it looked (`turn` has no jump); in the real world the compass is believed at once. */
  function woke() {
    M.gap = true; M.fresh = M.off != null && M.refAt > 0; M.rate = 0; M.spin = 0; M.miss = 0; trail.clear(); flick.clear(); feet.clear();
  }
  /** Angles measured from wherever the phone pointed when its sensor woke up: smooth, no compass in them.
   *  (iOS always; Android next to the north-referenced events.) They drive the pose. */
  function fromStart(pose, e, now) {
    if (M.northOnly) {                                                       // the smooth stream showed up late: carry on from the same heading
      trail.at(now, T); M.off = wrap360(T.yaw - pose.yaw); M.northOnly = false; trail.clear();
    } else if (M.relAt >= 0) {
      M.rate = M.gap ? 0 : angDiff(pose.yaw, M.relYaw) / Math.max(0.004, now - M.relAt);
      M.spin += (Math.min(Math.abs(M.rate), 720) - M.spin) * 0.3;
    }
    M.relYaw = pose.yaw; M.relAt = now;
    const compass = iosCompass(e), top = compass == null ? null : topEdgeHeading(e.alpha, e.beta);
    if (top != null) learnNorth(angDiff(compass, top), now, Math.max(M.spin, Math.abs(M.rate)));   // iOS: the compass tells where the TOP EDGE points
    follow(pose, now);
  }
  /** `target` = what a compass says `off` should be right now. Errors that last close fast, small ones gently, a
   *  single odd reading hardly counts, and a turning phone (which outruns its compass) barely at all. Within the
   *  dead zone the picture is left alone. */
  function learnNorth(target, now, turn) {
    if (M.off == null || M.fresh) { M.off = wrap360(target); M.miss = 0; M.fresh = false; }
    else {
      const err = angDiff(target, M.off), dt = clamp(now - M.learnAt, 0, 0.2);
      M.swirl = Math.max(Math.min(turn, 360), M.swirl * Math.exp(-dt / NORTH_REST));
      M.miss += (err - M.miss) * (1 - Math.exp(-dt / NORTH_SURE));       // how far off it has been for a while
      const far = Math.min(Math.abs(err), Math.abs(M.miss));
      if (Math.abs(err) > NORTH_DEAD) M.off = wrap360(M.off + err * (1 - Math.exp(-dt * (NORTH_RATE + far * NORTH_EAGER) / (1 + (M.swirl / NORTH_TURN) ** 2))));
    }
    M.learnAt = M.refAt = now; M.refYaw = M.relYaw;
  }
  function follow(pose, now) {
    if (M.gap) {
      M.gap = false; if (Math.abs(angDiff(pose.yaw, M.turn - M.shift)) > STAYED || Math.abs(pose.pitch - M.pitch) > STAYED) gaps++;      // a phone on a table says nothing for a while too
      M.shift = wrap360(M.turn - pose.yaw);
    }
    trail.push(now, pose.yaw, pose.pitch, pose.roll);
    if (flick.step(pose.pitch, now) && S.ctx && S.ctx.bus) S.ctx.bus.emit('flick', {});
    if (M.live) return;
    M.live = true; M.err = ''; S.mute = false; wake(motionWait);
  }
  /** The compass still vouches for the heading (or the phone has not turned since it last did). */
  const northKnown = (now) => M.off != null && !(now - M.refAt > HEADING_AGE && Math.abs(angDiff(M.relYaw, M.refYaw)) > HEADING_TURN);
  /** The pose of the camera picture that will be on the glass with the frame being drawn now. */
  function stepPose(now) {
    if (!M.live || !trail.at(now + FRAME - (camLive() ? C.lag + ((S.ctx.R && S.ctx.R.camLate) || 0) : 0), T)) return;   // camLate: at night the lifted picture is a frame later than the video
    M.yaw = wrap360(T.yaw + (M.off || 0)); M.pitch = T.pitch; M.roll = angDiff(T.roll, 0); M.turn = wrap360(T.yaw + M.shift);
  }
  /** iPhones now and then stop sending after a call or a visit to another app: put the listeners up again. */
  function keepMotion(now) {
    if (!M.live || document.hidden || now - M.seenAt < QUIET || now - M.triedAt < RELISTEN) return;
    M.triedAt = now; unlistenMotion(); listenMotion();
  }
  /** How hard the phone is moved straight up, whichever way it is held (NaN = this phone does not say). `down` is
   *  gravity as the phone feels it, followed slowly so that a step does not tip it. */
  function lift(a, g) {
    if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y) || !Number.isFinite(g.z)) return NaN;
    const first = !(down.x || down.y || down.z), k = first ? 1 : 0.03;
    down.x += (g.x - down.x) * k; down.y += (g.y - down.y) * k; down.z += (g.z - down.z) * k;
    const len = Math.hypot(down.x, down.y, down.z);
    if (len < 1) return NaN;
    const own = a && Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z), v = own ? a : g;
    return (v.x * down.x + v.y * down.y + v.z * down.z) / len - (own ? 0 : len);
  }
  /** Is the player walking? Steps shake the phone at 1-3 m/s2; a phone held to aim stays far below. */
  function onShake(e) {
    const now = clock(), a = e.acceleration;
    const own = e.timeStamp / 1000;                                  // when it was felt, not when a busy page got round to it
    M.steps = feet.step(lift(a, e.accelerationIncludingGravity), Math.abs(own - now) < 2 ? own : now);
    let m = 0;
    if (a && Number.isFinite(a.x) && Number.isFinite(a.y) && Number.isFinite(a.z)) m = Math.hypot(a.x, a.y, a.z);   // gravity already taken out
    else {
      const g = e.accelerationIncludingGravity;
      if (!g || !Number.isFinite(g.x) || !Number.isFinite(g.y) || !Number.isFinite(g.z)) return;
      const all = Math.hypot(g.x, g.y, g.z);
      M.gravity = M.gravity ? M.gravity + (all - M.gravity) * 0.02 : all; m = Math.abs(all - M.gravity);
    }
    if (M.shakeAt < 0) { M.stillAt = M.walkAt = now; }
    M.shake += (Math.min(m, 20) - M.shake) * 0.08; M.shakeAt = now;
    if (M.shake > WALK_ON) { M.stillAt = now; if (now - M.walkAt > 0.35) M.moving = true; }
    else if (M.shake < WALK_OFF) { M.walkAt = now; if (now - M.stillAt > 1.1) M.moving = false; }
  }
  /** Called synchronously inside the tap: iOS only shows its question there. Android and desktop never ask. */
  function askMotion() {
    if (M.on) return 'granted';
    const ask = (E) => { try { return E && typeof E.requestPermission === 'function' ? E.requestPermission() : 'granted'; } catch (e) { return 'denied'; } };
    const turn = ask(window.DeviceOrientationEvent), shake = ask(window.DeviceMotionEvent);   // both inside the tap: one question on the phone
    return Promise.all([turn, shake].map((p) => Promise.resolve(p).catch(() => 'denied'))).then((r) => r[0]);
  }
  function listenMotion() {
    if (M.on) return;
    M.on = true;
    window.addEventListener('deviceorientationabsolute', onOrient);
    window.addEventListener('deviceorientation', onOrient);
    window.addEventListener('devicemotion', onShake);
  }
  function unlistenMotion() {
    if (!M.on) return;
    window.removeEventListener('deviceorientationabsolute', onOrient);
    window.removeEventListener('deviceorientation', onOrient);
    window.removeEventListener('devicemotion', onShake);
    M.on = false;
  }
  function stopMotion() { unlistenMotion(); Object.assign(M, noMotion()); trail.clear(); flick.clear(); feet.clear(); down.x = down.y = down.z = 0; wake(motionWait); }
  async function startMotion(answer, gen) {
    if (!window.DeviceOrientationEvent) { M.err = ERR.motionNone; return; }
    if (!allowed('gyroscope') && !allowed('accelerometer')) { M.err = ERR.viewer; return; }
    let reply = 'denied';
    try { reply = await answer; } catch (e) { /* asked outside a tap, or refused */ }
    if (gen !== S.gen) return;
    listenMotion();                                                    // the readings themselves are the proof, whatever the answer was
    if (!M.live) await waitFor(motionWait, reply === 'granted' ? MOTION_WAIT : MOTION_DOUBT);
    if (M.live || gen !== S.gen) return;
    M.err = reply === 'granted' ? ERR.motionNone : denied('motion');
    if (reply === 'granted') S.mute = true;                            // allowed, and not one reading: this device has no motion sensors (a reading that still comes takes it back)
    else unlistenMotion();                                             // the next tap may ask again
  }
  // The phone's motion is the aim in both worlds (SPEC 6.5): Flow asks for it with prep({ motion: true }) in the tap
  // that starts a match, also on the training range, and stop() lets it go again.

  /* ---------- camera: the real world behind the game ---------- */

  const camLive = () => !!C.track && C.track.readyState === 'live';
  function startCamera() {
    if (camLive()) return Promise.resolve();
    if (!C.opening || C.openGen !== S.gen) {
      const gen = C.openGen = S.gen;
      C.opening = openCamera(gen).then(() => { if (C.openGen === gen) C.opening = null; });
    }
    return C.opening;
  }
  async function openCamera(gen) {
    const video = S.ctx.dom && S.ctx.dom.cam, media = navigator.mediaDevices;
    if (!allowed('camera')) { C.err = ERR.viewer; return; }
    if (!video || !media || !media.getUserMedia) { C.err = ERR.camNone; return; }
    try {
      const stream = await rearCamera(media);
      if (gen !== S.gen) { release(stream); return; }                 // stop() came while the phone was still asking
      attach(video, stream);
    } catch (e) {
      if (gen !== S.gen) return;
      if (C.again > 0) { C.again--; C.stay = true; C.night = false; C.retryAt = 0; return; }      // it was given away for the dark and the new one is refused: back at once as it was at the start (keepCamera), and never again in this match
      C.err = camError(e);
      if (e && e.name === 'NotAllowedError') C.had = false;
    }
  }
  const apple = () => isApple(navigator.userAgent || '', navigator.maxTouchPoints || 0);
  const chip = () => (S.ctx.R && S.ctx.R.chip) || 'mid';
  const caps = (track) => { try { return (track && track.getCapabilities && track.getCapabilities()) || {}; } catch (e) { return {}; } };
  const settings = (track) => { try { return (track && track.getSettings && track.getSettings()) || {}; } catch (e) { return {}; } };
  /** Somebody may still come: a lobby is open, or the search for people was asked for. */
  const expects = () => S.vision || S.ctx.G.role === 'host' || S.ctx.G.role === 'guest';
  /** What is asked for: in the dark without a number of pictures (camera.js). C.night: it is the night, a lamp now and then is no day. */
  const sized = () => cameraSize(chip(), Vision.calm, C.night ? 2 : 0);
  const wish = (z) => ({ width: { ideal: z.width }, height: { ideal: z.height }, ...(z.fps ? { frameRate: { ideal: z.fps } } : {}) });
  /** The main camera on the back of the phone. The first question may hand out another one of its lenses: names and
   *  numbers are only known once the camera was allowed, so the right one is opened then, and remembered. */
  async function rearCamera(media) {
    const known = Store.get('cam', ''); C.night = (C.night || C.light > 1) && !C.stay; C.size = sized();
    const want = { facingMode: { ideal: 'environment' }, ...wish(C.size) };
    const sup = media.getSupportedConstraints ? media.getSupportedConstraints() : {};
    if (sup.zoom && !apple() && navigator.maxTouchPoints > 0) want.zoom = true;                  // Chrome: may this page move the lens, in the same question
    let stream;
    try { stream = await media.getUserMedia({ video: known ? { ...want, deviceId: { ideal: known } } : want, audio: false }); }
    catch (e) {
      if (e && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) return media.getUserMedia({ video: true, audio: false });   // any camera beats none
      throw e;
    }
    try {
      const track = stream.getVideoTracks()[0], id = media.enumerateDevices && rearUnsure(track.label, !!caps(track).zoom) ? pickRear(await media.enumerateDevices(), track.label, !!caps(track).zoom) : '';
      if (id && id !== settings(track).deviceId) {
        release(stream); const { facingMode, ...rest } = want;
        try { stream = await media.getUserMedia({ video: { ...rest, deviceId: { exact: id } }, audio: false }); Store.set('cam', id); }
        catch (e) { stream = await media.getUserMedia({ video: want, audio: false }); }           // it will not open: the first one it is
      }
    } catch (e) { if (!stream.getVideoTracks().some((t) => t.readyState === 'live')) throw e; }
    return stream;
  }
  /** Change something about the running camera. Chrome wants lens and focus alone; Safari takes them as part of the whole
   *  request, and what is left out is forgotten, so there the size goes with them. Resolves to true when it was done. */
  async function tune(set) {
    const track = C.track, z = C.size;
    if (!track || !track.applyConstraints || !z) return false;
    const size = wish(z);
    try { await track.applyConstraints(!set ? size : apple() ? { ...size, advanced: set } : { advanced: set }); return track === C.track; } catch (e) { return false; }
  }
  /** Focus, exposure and white balance keep following the picture, and the lens starts at the main camera's own view. */
  function settle(track) {
    const c = caps(track), now = settings(track), set = [];
    for (const k of ['focusMode', 'exposureMode', 'whiteBalanceMode']) if (Array.isArray(c[k]) && c[k].includes('continuous') && now[k] !== 'continuous') set.push({ [k]: 'continuous' });
    C.range = lensRange(c.zoom, now.zoom); lens.reset(); C.fails = 0;
    if (C.range && now.zoom > 0 && Math.abs(now.zoom / C.range.base - 1) > 0.02) set.push({ zoom: C.range.base });
    if (set.length) tune(set);
  }
  const camError = (e) => {
    const name = e && e.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') return denied('camera');
    if (name === 'NotFoundError' || name === 'OverconstrainedError') return ERR.camNone;
    return name === 'NotSupportedError' ? ERR.viewer : ERR.camBusy;     // not supported: an embedded browser that cannot even ask
  };
  function attach(video, stream) {
    dropCamera();
    C.video = video; C.stream = stream; C.track = stream.getVideoTracks()[0] || null; C.err = ''; C.had = true; C.again = 0;
    if (C.track) C.track.addEventListener('ended', onTrackEnd);
    video.muted = true; video.playsInline = true; video.setAttribute('muted', ''); video.setAttribute('playsinline', '');   // iOS: or it opens full screen
    if (C.track && 'muted' in C.track) C.track.addEventListener('unmute', () => { if (C.video) play(C.video); });
    video.srcObject = stream;
    C.movedAt = clock(); C.movedTo = -1; C.moved = false; C.frames = 0; C.sizeAt = clock(); C.looked = false; C.darkAt = 0; C.holdTo = -1; C.ev = 0; C.gap = 1 / 30; C.filmAt = C.filmN = 0;
    if (C.track) settle(C.track);
    play(video);
    watchLag(video);
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* iPhone only: keep the game's sound loud while the camera runs */ }
  }
  function play(video) {
    try { const p = video.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* it starts with the first frame anyway */ }
  }
  /** Where the browser tells when each camera frame was taken, measure how old the picture on screen is. */
  function watchLag(video) {
    const id = ++C.watch;
    if (typeof video.requestVideoFrameCallback !== 'function') return;
    const tick = (at, meta) => {
      if (id !== C.watch || C.video !== video) return;
      C.frames++;
      const film = (meta && meta.mediaTime) || 0, count = (meta && meta.presentedFrames) || 0, g = (film - C.filmAt) / Math.max(1, C.filmN ? count - C.filmN : 1); C.filmAt = film; C.filmN = count; if (g > 0.005 && g < 0.15) C.gap += (g - C.gap) * 0.1;      // s from one of its pictures to the next, those the page was too busy to be told of among them
      const age = meta && meta.captureTime > 0 && meta.expectedDisplayTime > 0 ? (meta.expectedDisplayTime - meta.captureTime) / 1000 : 0;
      if (age > 0.01 && age < 0.5) { const to = clamp(age, LAG_MIN, LAG_MAX); C.lag = C.lagKnown ? C.lag + (to - C.lag) * 0.08 : to; C.lagKnown = true; }
      if (lens.busy) watchLens(video); else eyeHas = false;
      try { video.requestVideoFrameCallback(tick); } catch (e) { /* the element is gone */ }
    };
    try { video.requestVideoFrameCallback(tick); } catch (e) { /* not for this source */ }
  }
  /** The lens is on its way: find the camera picture in which it has moved, so the page hands over in that very frame.
   *  Two tiny grey copies are compared (32 x 32, overwritten every time); nothing of them is kept. */
  function watchLens(video) {
    try {
      if (!eye) { const c = document.createElement('canvas'); c.width = c.height = THUMB; eye = c.getContext('2d', { alpha: false, willReadFrequently: true }); }
      const w = video.videoWidth, h = video.videoHeight, side = Math.min(w, h);
      eye.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, THUMB, THUMB);
      const clear = thumb(eye.getImageData(0, 0, THUMB, THUMB).data, eyeB);
      if (eyeHas && clear > 4) lens.saw(growth(eyeA, eyeB, lens.steps()));
      const t = eyeA; eyeA = eyeB; eyeB = t; eyeHas = clear > 4;
    } catch (e) { eyeHas = false; /* the clock decides */ }
  }
  const lensNow = () => { const z = C.range && settings(C.track).zoom; return z > 0 ? z / C.range.base : 0; };
  /** Ask the lens for its share of the scope. It never gets in the way: what it cannot do the page scales itself. */
  function stepLens(now) {
    const s = S.ctx.G.self, on = camLive() && C.range && s && S.ctx.G.world === 'ar';
    if (!on) return;
    const w = WEAPONS[s.weapon], inPlay = s.alive !== false && (S.ctx.G.phase === 'play' || S.ctx.G.phase === 'countdown'), zoom = inPlay ? selfZoom(s) : 1;
    const goal = !inPlay || !w ? 1 : s.zoomLv ? zoomAt(w, s.zoomLv) : 1;
    const want = lens.step(now, zoom, goal, C.range.max / C.range.base, lensNow);
    if (!want) return;
    const track = C.track;
    eyeHas = false; if (C.video) watchLens(C.video);
    tune([{ zoom: want * C.range.base }]).then((ok) => {
      if (track !== C.track) return;
      if (ok) { lens.accepted(clock(), lensNow()); C.fails = 0; }
      else { lens.refused(); if (++C.fails >= 3) { C.range = null; lens.reset(); } }                // it says it can and it cannot
    });
  }
  /** A hot phone or the dark (camera.js): a smaller picture, or one the phone's own camera takes as it likes. Rarely, never while scoped. */
  function stepSize(now) {
    const G = S.ctx.G, match = G.phase === 'countdown' || G.phase === 'play' || G.phase === 'end'; if (match && !C.inMatch) { C.freed = C.nights = 0; C.freeAt = 0; C.stay = false; } C.inMatch = match;
    if (!camLive() || !C.size || now - C.sizeAt < (C.looked && !C.darkAt ? SIZE_GAP : LOOK_FIRST) || lens.busy || lens.on > 1 || (S.ctx.R && S.ctx.R.camZoom > 1)) return;
    const t = Vision.light(), was = C.light; if (t >= 0) { C.looked = true; C.light = lightLevel(was, t, C.ev, C.gap); }
    if (C.light > 1 && was < 2) { if (!C.darkAt) C.darkAt = now; if (now - C.darkAt < DARK_FOR) C.light = was; } else C.darkAt = 0;      // a hand before the lens is not the night
    if (C.light > 1 || !C.night) C.litAt = C.brightAt = now; else if (C.light) C.brightAt = now;
    const size = C.size.fps, k = Math.pow(2, C.nights - 1);
    if (C.night) C.night = now - C.brightAt <= DAY_FOR * k && now - C.litAt <= DIM_FOR * k; else if (C.light > 1 && !(apple() && (C.stay || !mayFree(now)))) { C.night = true; C.nights++; }
    const n = sized(), ev = evFor(C.light, caps(C.track).exposureCompensation), other = n.width !== C.size.width || n.fps !== size, lit = Math.abs(ev - C.ev) > 0.01;
    if (!other && !lit) return;
    C.sizeAt = now;
    if (other) { C.size = n; if (!n.fps && size && apple()) { afresh(now); return; } tune(null); }
    if (lit) { C.ev = ev; tune([{ exposureCompensation: ev }]); }
  }
  /** Not again and again, not in a fight, and in a match only while the night picture's canvas lies over the video: it keeps the last picture until the new one is here, the video itself may go black. */
  const mayFree = (now) => { const G = S.ctx.G, E = S.ctx.mods && S.ctx.mods.Engine; return now >= C.freeAt && !C.opening && !(G.phase === 'play' && ((G.self && now - G.self.lastShot < FREE_REST) || (E && !E.nightPicture))); };
  /** Safari holds a running camera at the rate it has when the next request names none: it would go on taking 60 pictures a second, each half as bright. Only one that is opened anew is free to choose.
   *  So the camera is, once, at the first sight of the dark, mostly in the 3-2-1. The page allowed it a moment ago, nobody should be asked again; if the phone will not have it, it is opened as at the start (openCamera). */
  function afresh(now) {
    C.freeAt = now + FREE_GAP * Math.pow(4, C.freed++); C.holdTo = now + FREE_HOLD; C.again = FREE_TRIES;
    C.watch++; release(C.stream); C.stream = C.track = null; C.range = null; lens.reset(); eyeHas = false;
    C.retryAt = 0; reviveCamera();
  }
  /** The picture stands still although the page is in front: a call or another app holds the camera, and on some iPhones
   *  nobody ever says that it is free again. Open it afresh. */
  function keepCamera(now) {
    if (now < C.lookAt && now > C.lookAt - 1) return;                  // twice a second is plenty
    C.lookAt = now + 0.5;
    if (!S.camera || document.hidden) { C.movedAt = now; return; }
    if (!camLive()) { if (C.had) reviveCamera(); return; }                // had: it ran before; a refusal is not asked about again
    const v = C.video, q = v && !C.frames && v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : 0, at = !v ? 0 : C.frames || q ? C.frames + q : v.currentTime;   // pictures so far, by whoever counts them
    if (!v || !v.offsetWidth) { C.movedAt = now; return; }
    if (at !== C.movedTo) { C.movedTo = at; C.movedAt = now; C.moved = true; return; }
    if (now - C.movedAt < CAM_STUCK || C.opening) return;
    C.movedAt = now + CAM_STUCK;                                       // give the next one twice as long
    if (C.video.paused) { play(C.video); return; }
    if (C.moved || C.track.muted) { dropCamera(); C.err = ERR.camLost; C.retryAt = 0; reviveCamera(); }
  }
  function release(stream) {
    for (const t of stream.getTracks()) { t.removeEventListener('ended', onTrackEnd); t.stop(); }
  }
  function dropCamera() {
    C.watch++;
    if (C.stream) release(C.stream);
    if (C.video && C.video.srcObject === C.stream) C.video.srcObject = null;
    C.stream = C.track = null; C.range = null; lens.reset(); eyeHas = false;
  }
  /** The phone can take the camera away mid-match (a call, another app). Ask for it back once the page is in front. */
  function onTrackEnd(e) {
    if (e.target !== C.track) return;
    dropCamera(); C.err = ERR.camLost;
    reviveCamera();
  }
  function reviveCamera() {
    if (!S.camera || camLive() || document.hidden || clock() < C.retryAt) return;
    C.retryAt = clock() + CAM_RETRY;
    startCamera();
  }
  function onShow() {
    if (document.hidden || !S.ctx) return;
    if (!camLive()) reviveCamera();
    else {
      if (C.video && C.video.paused) play(C.video);                    // the picture stays frozen after a visit to another app
      const z = C.range && settings(C.track).zoom;                      // another app may have moved the lens meanwhile
      if (z > 0 && !lens.busy && Math.abs(z / C.range.base / lens.on - 1) > 0.02) { lens.reset(); tune([{ zoom: C.range.base }]); }
    }
    C.movedAt = clock();
  }

  /* ---------- location: where I stand ---------- */

  function onFix(p) {
    const c = p && p.coords;
    if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) return;
    const a = c.accuracy > 0 ? c.accuracy : ACC_GUESS, t = clock(), acc = Math.max(ACC_MIN, a);
    if (a > COARSE) P.err = ERR.gpsCoarse(Math.round(a));              // a neighbourhood is not a position
    else {
      P.track = trackFix(P.track, c.latitude, c.longitude, acc, t); P.err = '';
      if (P.track.at === t) { P.fix = { lat: P.track.lat, lon: P.track.lon, acc, t }; P.last = null; }
    }
    wake(P.wait);
  }
  function onFixError(e) {
    if (e && e.code === 1) refuseGps();
    else if (!P.fix || clock() - P.fix.t > FIX_AGE) P.err = ERR.gpsQuiet;
    wake(P.wait);
  }
  /** A refused watch never answers again: it is dropped, and the next prep() asks afresh. */
  function refuseGps() { P.refused = true; P.err = denied('location'); unwatch(); }
  function unwatch() {
    if (P.watch != null) { try { navigator.geolocation.clearWatch(P.watch); } catch (e) { /* already gone */ } }
    P.watch = null;
  }
  function stopGps() { unwatch(); P.track = null; P.fix = null; P.err = ''; P.rest = false; P.last = null; wake(P.wait); }
  /** In a match I host with nobody but bots GPS serves one thing: how far I walk among them. Where it is too rough for that it only pushes me about (and them, as I see it), so it rests:
   *  I stand still, as in solo practice. It is back the moment a friend comes in, and at the end of the match, for the next one is laid out by it. Hold The Zone needs it always.
   *  Where I was last (`last`, rougher now, for I may have walked) stays known until the first new fix: a next match that starts before that one still gets its origin. */
  function restGps(now) {
    const G = S.ctx.G, mine = S.gps && G.phase === 'play' && G.role === 'host' && !(G.set && G.set.mode === 'zone') && crew(G, true) === 'alone';
    if (!mine || (P.fix && P.fix.acc <= ACC_WALK && now - P.fix.t <= FIX_AGE)) P.goodAt = now;
    if (P.rest) { if (!mine) { P.rest = false; if (S.gps) startGps(); } return; }
    if (mine && P.watch != null && now - P.since > FIND_S && now - P.goodAt > ROUGH_S) { const f = P.fix; stopGps(); P.rest = true; P.last = f && { lat: f.lat, lon: f.lon, acc: f.acc + ACC_GUESS }; }
  }
  /** True when the phone will not ask about location (allowed before). Otherwise the answer to its question ends the wait. */
  async function locationGranted() {
    try {
      const status = await navigator.permissions.query({ name: 'geolocation' });
      if (status.state === 'granted') return true;
      status.addEventListener('change', () => { if (status.state === 'denied') refuseGps(); wake(P.wait); }, { once: true });
    } catch (e) { /* no Permissions API: the first fix or the refusal ends the wait */ }
    return false;
  }
  async function startGps() {
    const geo = navigator.geolocation;
    if (!geo) { P.err = ERR.gpsNone; return; }
    if (!allowed('geolocation')) { P.err = ERR.viewer; return; }
    if (P.watch == null) {
      P.refused = false; P.err = ''; P.since = clock();
      try {
        const id = geo.watchPosition(onFix, onFixError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 });
        if (P.refused) geo.clearWatch(id); else P.watch = id;
      } catch (e) { P.err = ERR.gpsNone; }
    }
    if (P.watch != null && !P.fix && !P.err) await waitFor(P.wait, (await locationGranted()) ? GPS_SETTLE : GPS_WAIT);
  }

  /* ---------- person detector: is somebody in my sights? (./vision.js) ---------- */

  /** Tags by camera only exist between people: practice against drones never fetches the detector.
   *  It is fetched as soon as a lobby has the camera on, so it is ready when the match starts. */
  function wantVision() {
    if (Vision.state === 'off' && camLive() && expects()) Vision.start(C.video);
  }
  /** Somebody I could tag is out there and a match is on. */
  function watching() {
    const G = S.ctx.G;
    if (G.calling) return true;                                        // a roll call in the lobby (ui/roll.js)
    if (G.phase !== 'play' && G.phase !== 'countdown') return false;
    for (const q of G.players.values()) if (q.foe && !q.bot && !q.isMe) return true;
    return false;
  }

  /** What the detector is told every frame: where the camera frame on the screen points, how wide it is, and, four times a
   *  second, how far away GPS puts the people I may be pointing at, and how many there are (SPEC 11.2.1). */
  const aim = { yaw: 0, pitch: 0, roll: 0, tan: 0, near: 0, far: 0, usual: 0, folk: 0, at: -9, gap: 1 / 30 };
  function takeAim(now) {
    const G = S.ctx.G, fix = P.fix && now - P.fix.t <= FIX_AGE ? P.fix : null;
    aim.yaw = M.yaw; aim.pitch = M.pitch; aim.roll = M.roll;
    aim.tan = Math.tan(clamp((G.cfg && G.cfg.arFov) || 66, 30, 120) * DEG / 2) / lens.on;
    aim.gap = C.gap; aim.shot = G.self ? G.self.lastShot : -9;                        // a trigger pulled at nobody asks for a look
    if (now - aim.at >= 0.25 || now < aim.at) { aim.at = now; expect(G.self, fix && !G.calling ? fix.acc : 0, M.live && northKnown(now) ? M.yaw : null, G.players, aim); company(G.players, (!fix || G.calling) && spaceOf(G.set).id === 'room', aim); }
    return aim;
  }

  /* ---------- G.pose ---------- */

  function trouble() {
    if (S.camera && !camLive() && C.err) return C.err;
    if (S.motion && !M.live && M.err) return M.err;
    return S.gps ? P.err : '';
  }
  function publish(now, looking) {
    const p = S.ctx.G.pose, fix = P.fix && now - P.fix.t <= FIX_AGE ? P.fix : null, cam = camLive() || clock() < C.holdTo, video = C.video;
    p.ok = M.live; p.gaps = gaps;
    if (M.live) { p.yaw = M.yaw; p.pitch = M.pitch; p.turn = M.turn; }
    p.roll = M.live ? M.roll : 0;
    p.heading = M.live && northKnown(now) ? M.yaw : null;
    p.moving = M.on && now - M.shakeAt < 1.5 ? M.moving : null;
    p.steps = M.on && now - M.shakeAt < 0.5 && M.steps;
    p.fix = fix; p.acc = fix ? fix.acc : 999; p.anchor = !fix; p.last = P.last;
    p.camera = cam; p.lag = cam ? C.lag : 0;
    p.thin = cam && C.light > 0 ? clamp(bright(C.gap * ASKED[C.light]), 0.65, 1) : 1;      // the night picture makes up for it (night.js liftFor)
    p.lens = cam ? lens.on : 1;                                       // how much of the scope the lens does: the Engine scales the page by the rest
    if (cam && video && video.videoWidth > 0 && video.videoHeight > 0) {
      const r = video.videoWidth / video.videoHeight;
      p.camAspect = S.ctx.View && S.ctx.View.rot ? 1 / r : r;          // as the player sees it on the stage
    }
    const seeing = cam && looking && (Vision.state === 'on' || Vision.force !== null);
    p.vision = Vision.state; p.seen = seeing ? Vision.seen : null; p.box = seeing ? Vision.box : null; p.found = seeing ? Vision.found : null; p.others = seeing ? Vision.others : null; p.look = seeing ? Vision.look : null; p.dark = seeing && Vision.dark === true; p.blind = seeing && Vision.blind === true;
    p.err = trouble();
  }
  const touchDevice = () => navigator.maxTouchPoints > 0 || 'ontouchstart' in window;   // desktops have the motion event, not the sensor

  /* ---------- public (SPEC 6.6) ---------- */

  function init(ctx) {
    const first = !S.ctx;
    S.ctx = ctx;
    if (!first || !hasWindow()) return;
    document.addEventListener('visibilitychange', onShow);
    window.addEventListener('pageshow', onShow);
  }

  /** What this device and this page can do, before anything is asked. `embedded`: the page runs inside another
   *  page (an app's viewer); there the camera is usually forbidden and the player is sent to the real link. */
  function support() {
    if (!hasWindow()) return { secure: false, camera: false, motion: false, gps: false, embedded: false };
    let embedded = false;
    try { embedded = window.self !== window.top; } catch (e) { embedded = true; }
    return {
      secure: window.isSecureContext === true,
      camera: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) && allowed('camera'),
      motion: M.live || (!S.mute && !!window.DeviceOrientationEvent && touchDevice() && allowed('gyroscope') && allowed('accelerometer')),
      gps: !!navigator.geolocation && allowed('geolocation'),
      embedded,
    };
  }

  /** Switch on what is asked for: {camera, motion, gps, vision}. Call it from a tap. Never throws: what failed is
   *  told in `errors`. Asking again keeps what is already on. */
  async function prep(want) {
    const ask = { camera: !!(want && want.camera), motion: !!(want && want.motion), gps: !!(want && want.gps), vision: !!(want && want.vision) };
    if (!S.ctx || !hasWindow()) return { camera: false, motion: false, gps: false, errors: [ERR.failed] };
    const answer = ask.motion ? askMotion() : 'granted';               // FIRST and synchronously: iOS asks only inside the tap itself
    const gen = S.gen;
    S.camera = S.camera || ask.camera; S.motion = S.motion || ask.motion; S.gps = S.gps || ask.gps; S.vision = S.vision || ask.vision;
    try {
      if (window.isSecureContext !== true) refuseAll(ask);
      else {
        if (ask.motion) await startMotion(answer, gen);
        if (ask.camera && gen === S.gen) await startCamera();
        if (ask.gps && gen === S.gen) await startGps();
        if (gen === S.gen && camLive() && Vision.state === 'failed' && expects()) Vision.start(C.video);   // another chance
        if (gen === S.gen) wantVision();
      }
    } catch (e) { return report(ask, [ERR.failed]); }
    return report(ask, []);
  }
  function refuseAll(ask) {
    if (ask.camera) C.err = ERR.insecure;
    if (ask.motion && !M.live) M.err = ERR.insecure;
    if (ask.gps) P.err = ERR.insecure;
  }
  function report(ask, errors) {
    const out = { camera: camLive(), motion: M.live, gps: P.watch != null, errors };
    const add = (text) => { if (!errors.includes(text)) errors.push(text); };
    const no = { camera: !!ask.camera && !out.camera && C.err === denied('camera'), motion: !!ask.motion && !out.motion && M.err === denied('motion') };
    if (no.camera || no.motion) out.refused = no;                      // "you said no" and "there is none" are not the same news (the phone check)
    if (ask.camera && !out.camera) add(C.err || ERR.camBusy);
    if (ask.motion && !out.motion) add(M.err || ERR.motionNone);
    if (ask.gps && !out.gps) add(P.err || ERR.gpsNone);
    stepPose(clock()); publish(clock(), false);
    return out;
  }

  /** Leave the real world: camera, location and the detector are released. */
  function stop() {
    S.gen++; S.camera = S.motion = S.gps = S.vision = false;
    if (!S.ctx || !hasWindow()) return;
    Vision.stop(); dropCamera(); C.err = ''; C.had = false; C.again = 0; stopGps();
    stopMotion();
    publish(clock(), false);
  }

  /** Once for every picture. now: its time. */
  function update(dt, now) {
    if (!S.ctx) return;
    const t = clock();
    keepMotion(t); keepCamera(t); stepLens(t); stepSize(t); restGps(t);
    stepPose(now);
    wantVision();
    const looking = watching();
    if (looking) Vision.update(t, Math.max(1, ((S.ctx.R && S.ctx.R.camZoom) || 1) / lens.on), takeAim(t));   // the detector gets the camera's own picture: only what the page magnifies is news to it
    publish(now, looking);
  }

  /** Where the camera looked at time t (seconds of performance.now(), at most about a second ago): for whoever works on a camera picture that is
   *  older than this frame (src/room). Angles as in G.pose, but yaw and turn go on counting past 360, so two of them can be compared. -> false: no pose. */
  function poseAt(t, out) {
    if (!M.live || !trail.at(t, T)) return false;
    out.yaw = T.yaw + (M.off || 0); out.turn = T.yaw + M.shift; out.pitch = T.pitch; out.roll = angDiff(T.roll, 0); return true;
  }
  /** The camera's delay in seconds as the pose uses it. s: measured from the picture itself (src/room/delay.js: from taken to shown); it counts where the
   *  browser does not tell (iPhones). On top of it: the frame until the glass, and half a camera picture that the last one is old by then. */
  function cameraDelay(s) { if (s >= 0 && !C.lagKnown) C.lag = clamp(s + FRAME + C.gap / 2, LAG_MIN, LAG_MAX); return C.lag; }

  /** The camera's picture: its size, and how many of them came so far (0 where the browser does not tell). */
  const film = () => ({ w: (C.video && C.video.videoWidth) || 0, h: (C.video && C.video.videoHeight) || 0, n: C.frames });

  /** gaps: how often the motion sensors were away and came back: the phone may have been turned meanwhile, `turn` does not show it. */
  return { init, support, prep, stop, update, poseAt, cameraDelay, film, get gaps() { return gaps; }, get opening() { return !!C.opening; }, vision: Vision };      // vision: for tests and diagnostics (slowMs, state, why)
}

export const Sensors = createSensors();
