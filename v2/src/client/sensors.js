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
import { Vision } from './vision.js';

const STEEP_FROM = Math.cos(70 * DEG);    // camera this close to straight up/down: its compass direction fades out ...
const STEEP_TO = Math.cos(80 * DEG);      // ... and from here on the top of the screen gives the direction
const TOP_EDGE_MIN = 0.3;                 // the top edge needs this much horizontal reach to have a heading
const NORTH_RATE = 0.8, NORTH_EAGER = 0.15;   // compass correction: 1/s when close, plus 1/s per degree it is off
const NORTH_TURN = 30;                    // deg/s: a turning phone outruns its compass, so the correction waits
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
const WALK = 4;                           // m/s a player may be moving: how fast an old position loses its weight
const ODD_SIGMA = 3, ODD_MAX = 2;         // a fix this far out is a glitch, unless the next ones agree with it
const GPS_WAIT = 6000;                    // ms prep() waits for the answer to the location question ...
const GPS_SETTLE = 600;                   // ... and for an early refusal when the browser says it will not ask
const CALM = 14, EAGER = 9;               // ease(): 1/s for a value at rest, plus 1/s per unit it is behind
const CAM_RETRY = 3;                      // s between attempts to get a lost camera back
const FLICK_DROP = 26, FLICK_S = 0.14;    // the reload gesture: the view dips this many degrees within this long (far sharper than aiming) ...
const FLICK_REST = 0.9, FLICK_N = 24;     // ... at most once in this many seconds; samples kept to look back over

const ERR = {
  insecure: 'This page is not on https, so the phone will not share its camera, motion sensors or location.',
  camDenied: 'Camera access was refused. Allow the camera for this site, then try again.',
  camNone: 'No camera was found on this device.',
  camBusy: 'The camera could not be started. Close other apps that use it, then try again.',
  camLost: 'The camera stopped. Close other apps that use it.',
  motionDenied: 'Motion sensor access was refused. On iPhone: Settings > Safari > Motion & Orientation Access, then reload.',
  motionNone: 'No motion sensors were found on this device.',
  gpsDenied: 'Location access was refused. Allow location for this site, then try again.',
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

/* ---------------------------------------------------------------- the module ---------------------------------- */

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
  turn: 0,                                   // deg/s the phone is turning (smoothed)
  shake: 0, shakeAt: -9, gravity: 0,         // devicemotion: how hard the phone is being shaken (m/s2)
  stillAt: -9, walkAt: -9, moving: null,     // ... and what that says about the player's feet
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
  const C = { video: null, stream: null, track: null, err: '', opening: null, openGen: -1, retryAt: 0, lag: LAG_GUESS, lagKnown: false, watch: 0 };
  const P = { watch: null, refused: false, track: null, fix: null, err: '', wait: [] };
  const flick = makeFlick();

  /* ---------- motion: where the camera looks ---------- */

  function onOrient(e) {
    if (!Number.isFinite(e.alpha) || !Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return;   // no sensor: one empty event
    const now = clock(), pose = cameraPose(e.alpha, e.beta, e.gamma, S.ctx.View ? S.ctx.View.screenAngle() : 0);
    const north = e.type === 'deviceorientationabsolute' || e.absolute === true;
    if (!north) { fromStart(pose, e, now); return; }
    const swing = M.northAt >= 0 ? Math.abs(angDiff(pose.yaw, M.northYaw)) / Math.max(0.004, now - M.northAt) : 0;
    M.northYaw = pose.yaw; M.northAt = now;
    if (M.relAt < 0) { M.northOnly = true; M.off = 0; M.refAt = now; M.refYaw = pose.yaw; follow(pose, now); return; }
    // The smooth stream leads and the compass only corrects it. The two are sampled at different moments: carry the
    // smooth yaw forward to now, and trust the comparison less the faster either of them is turning.
    const smooth = M.relYaw + clamp(M.rate, -720, 720) * Math.min(0.05, now - M.relAt);
    learnNorth(angDiff(pose.yaw, smooth), now, Math.max(M.turn, swing));
  }
  /** Angles measured from wherever the phone pointed when its sensor woke up: smooth, no compass in them.
   *  (iOS always; Android next to the north-referenced events.) They drive the pose. */
  function fromStart(pose, e, now) {
    if (M.northOnly) {                                                       // the smooth stream showed up late: carry on from the same heading
      trail.at(now, T); M.off = wrap360(T.yaw - pose.yaw); M.northOnly = false; trail.clear();
    } else if (M.relAt >= 0) {
      M.rate = angDiff(pose.yaw, M.relYaw) / Math.max(0.004, now - M.relAt);
      M.turn += (Math.min(Math.abs(M.rate), 720) - M.turn) * 0.3;
    }
    M.relYaw = pose.yaw; M.relAt = now;
    const compass = iosCompass(e), top = compass == null ? null : topEdgeHeading(e.alpha, e.beta);
    if (top != null) learnNorth(angDiff(compass, top), now, Math.max(M.turn, Math.abs(M.rate)));   // iOS: the compass tells where the TOP EDGE points
    follow(pose, now);
  }
  /** `target` = what a compass says `off` should be right now. Errors that last close fast, small ones gently, a
   *  single odd reading hardly counts, and a turning phone (which outruns its compass) barely at all. Within the
   *  dead zone the picture is left alone. */
  function learnNorth(target, now, turn) {
    if (M.off == null) { M.off = wrap360(target); M.miss = 0; }
    else {
      const err = angDiff(target, M.off), dt = clamp(now - M.learnAt, 0, 0.2);
      M.miss += (err - M.miss) * (1 - Math.exp(-dt / NORTH_SURE));       // how far off it has been for a while
      const far = Math.min(Math.abs(err), Math.abs(M.miss));
      if (Math.abs(err) > NORTH_DEAD) M.off = wrap360(M.off + err * (1 - Math.exp(-dt * (NORTH_RATE + far * NORTH_EAGER) / (1 + turn / NORTH_TURN))));
    }
    M.learnAt = M.refAt = now; M.refYaw = M.relYaw;
  }
  function follow(pose, now) {
    trail.push(now, pose.yaw, pose.pitch, pose.roll);
    if (flick.step(pose.pitch, now) && S.ctx && S.ctx.bus) S.ctx.bus.emit('flick', {});
    if (M.live) return;
    M.live = true; M.err = ''; S.mute = false; wake(motionWait);
  }
  /** The compass still vouches for the heading (or the phone has not turned since it last did). */
  const northKnown = (now) => M.off != null && !(now - M.refAt > HEADING_AGE && Math.abs(angDiff(M.relYaw, M.refYaw)) > HEADING_TURN);
  /** The pose of the camera picture that will be on the glass with the frame being drawn now. */
  function stepPose(now) {
    if (!M.live || !trail.at(now + FRAME - (camLive() ? C.lag : 0), T)) return;
    M.yaw = wrap360(T.yaw + (M.off || 0)); M.pitch = T.pitch; M.roll = angDiff(T.roll, 0); M.turn = wrap360(T.yaw);
  }
  /** Is the player walking? Steps shake the phone at 1-3 m/s2; a phone held to aim stays far below. */
  function onShake(e) {
    const now = clock(), a = e.acceleration;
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
  function stopMotion() { unlistenMotion(); Object.assign(M, noMotion()); trail.clear(); flick.clear(); wake(motionWait); }
  async function startMotion(answer, gen) {
    if (!window.DeviceOrientationEvent) { M.err = ERR.motionNone; return; }
    let reply = 'denied';
    try { reply = await answer; } catch (e) { /* asked outside a tap, or refused */ }
    if (gen !== S.gen) return;
    listenMotion();                                                    // the readings themselves are the proof, whatever the answer was
    if (!M.live) await waitFor(motionWait, reply === 'granted' ? MOTION_WAIT : MOTION_DOUBT);
    if (M.live || gen !== S.gen) return;
    M.err = reply === 'granted' ? ERR.motionNone : ERR.motionDenied;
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
    } catch (e) { if (gen === S.gen) C.err = camError(e); }
  }
  async function rearCamera(media) {
    try { return await media.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } }, audio: false }); }
    catch (e) {
      if (e && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) return media.getUserMedia({ video: true, audio: false });   // any camera beats none
      throw e;
    }
  }
  const camError = (e) => {
    const name = e && e.name;
    if (name === 'NotAllowedError' || name === 'SecurityError') return ERR.camDenied;
    if (name === 'NotFoundError' || name === 'OverconstrainedError') return ERR.camNone;
    return name === 'NotSupportedError' ? ERR.viewer : ERR.camBusy;     // not supported: an embedded browser that cannot even ask
  };
  function attach(video, stream) {
    dropCamera();
    C.video = video; C.stream = stream; C.track = stream.getVideoTracks()[0] || null; C.err = '';
    if (C.track) C.track.addEventListener('ended', onTrackEnd);
    video.muted = true; video.playsInline = true; video.setAttribute('muted', ''); video.setAttribute('playsinline', '');   // iOS: or it opens full screen
    video.srcObject = stream;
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
      const age = meta && meta.captureTime > 0 && meta.expectedDisplayTime > 0 ? (meta.expectedDisplayTime - meta.captureTime) / 1000 : 0;
      if (age > 0.01 && age < 0.5) { const to = clamp(age, LAG_MIN, LAG_MAX); C.lag = C.lagKnown ? C.lag + (to - C.lag) * 0.08 : to; C.lagKnown = true; }
      try { video.requestVideoFrameCallback(tick); } catch (e) { /* the element is gone */ }
    };
    try { video.requestVideoFrameCallback(tick); } catch (e) { /* not for this source */ }
  }
  function release(stream) {
    for (const t of stream.getTracks()) { t.removeEventListener('ended', onTrackEnd); t.stop(); }
  }
  function dropCamera() {
    C.watch++;
    if (C.stream) release(C.stream);
    if (C.video && C.video.srcObject === C.stream) C.video.srcObject = null;
    C.stream = C.track = null;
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
    else if (C.video && C.video.paused) play(C.video);                 // the picture stays frozen after a visit to another app
  }

  /* ---------- location: where I stand ---------- */

  function onFix(p) {
    const c = p && p.coords;
    if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) return;
    const a = c.accuracy > 0 ? c.accuracy : ACC_GUESS, t = clock(), acc = Math.max(ACC_MIN, a);
    if (a > COARSE) P.err = ERR.gpsCoarse(Math.round(a));              // a neighbourhood is not a position
    else {
      P.track = trackFix(P.track, c.latitude, c.longitude, acc, t); P.err = '';
      if (P.track.at === t) P.fix = { lat: P.track.lat, lon: P.track.lon, acc, t };
    }
    wake(P.wait);
  }
  function onFixError(e) {
    if (e && e.code === 1) refuseGps();
    else if (!P.fix || clock() - P.fix.t > FIX_AGE) P.err = ERR.gpsQuiet;
    wake(P.wait);
  }
  /** A refused watch never answers again: it is dropped, and the next prep() asks afresh. */
  function refuseGps() { P.refused = true; P.err = ERR.gpsDenied; unwatch(); }
  function unwatch() {
    if (P.watch != null) { try { navigator.geolocation.clearWatch(P.watch); } catch (e) { /* already gone */ } }
    P.watch = null;
  }
  function stopGps() { unwatch(); P.track = null; P.fix = null; P.err = ''; wake(P.wait); }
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
      P.refused = false; P.err = '';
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
    const role = S.ctx.G.role;
    if (Vision.state === 'off' && camLive() && (S.vision || role === 'host' || role === 'guest')) Vision.start(C.video);
  }
  /** Somebody I could tag is out there and a match is on. */
  function watching() {
    const G = S.ctx.G;
    if (G.phase !== 'play' && G.phase !== 'countdown') return false;
    for (const q of G.players.values()) if (q.foe && !q.bot && !q.isMe) return true;
    return false;
  }

  /* ---------- G.pose ---------- */

  function trouble() {
    if (S.camera && !camLive() && C.err) return C.err;
    if (S.motion && !M.live && M.err) return M.err;
    return S.gps ? P.err : '';
  }
  function publish(now, looking) {
    const p = S.ctx.G.pose, fix = P.fix && now - P.fix.t <= FIX_AGE ? P.fix : null, cam = camLive(), video = C.video;
    p.ok = M.live;
    if (M.live) { p.yaw = M.yaw; p.pitch = M.pitch; p.turn = M.turn; }
    p.roll = M.live ? M.roll : 0;
    p.heading = M.live && northKnown(now) ? M.yaw : null;
    p.moving = M.on && now - M.shakeAt < 1.5 ? M.moving : null;
    p.fix = fix; p.acc = fix ? fix.acc : 999; p.anchor = !fix;
    p.camera = cam; p.lag = cam ? C.lag : 0;
    if (cam && video && video.videoWidth > 0 && video.videoHeight > 0) {
      const r = video.videoWidth / video.videoHeight;
      p.camAspect = S.ctx.View && S.ctx.View.rot ? 1 / r : r;          // as the player sees it on the stage
    }
    const seeing = cam && looking && (Vision.state === 'on' || Vision.force !== null);
    p.vision = Vision.state; p.seen = seeing ? Vision.seen : null; p.box = seeing ? Vision.box : null; p.dark = seeing && Vision.dark === true;
    p.err = trouble();
  }
  const touchDevice = () => navigator.maxTouchPoints > 0 || 'ontouchstart' in window;   // desktops have the motion event, not the sensor

  /* ---------- public (SPEC 6.6) ---------- */

  function init(ctx) {
    const first = !S.ctx;
    S.ctx = ctx;
    if (!first || !hasWindow()) return;
    document.addEventListener('visibilitychange', onShow);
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
        if (gen === S.gen && camLive() && Vision.state === 'failed' && (S.vision || S.ctx.G.role === 'host' || S.ctx.G.role === 'guest')) Vision.start(C.video);   // another chance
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
    Vision.stop(); dropCamera(); C.err = ''; stopGps();
    stopMotion();
    publish(clock(), false);
  }

  function update(dt, now) {
    if (!S.ctx) return;
    stepPose(now);
    wantVision();
    const looking = watching();
    if (looking) Vision.update(clock(), (S.ctx.R && S.ctx.R.camZoom) || 1);
    publish(now, looking);
  }

  return { init, support, prep, stop, update, vision: Vision };      // vision: for tests and diagnostics (slowMs, state, why)
}

export const Sensors = createSensors();
