// Phone sensors for real-world play (SPEC 6.6) — port of v1 S, startCamera, startGps, startMotion, startVision.
// Motion sensors -> where the back camera looks (yaw / pitch / roll), rear camera -> #cam, GPS -> where I stand,
// person detector -> "somebody is in my sights". The result is published once a frame in G.pose (SPEC 4.6);
// nothing else in G is written. The detector (MediaPipe) is the only thing fetched, lazily, from v1's addresses.
import { DEG, clamp, wrap360, angDiff, nowS } from '../core/util.js';

const VISION_LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const VISION_MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';

const STEEP_FROM = Math.cos(70 * DEG);    // camera this close to straight up/down: its compass direction fades out ...
const STEEP_TO = Math.cos(80 * DEG);      // ... and from here on the top of the screen gives the direction
const CALM = 14, EAGER = 9;               // pose smoothing: 1/s for a still phone, plus 1/s per degree it is behind
const TOP_EDGE_MIN = 0.3;                 // v1: the top edge needs this much horizontal reach to have a heading
const NORTH_TAU = 0.25, NORTH_TURN = 30;  // iOS compass correction: seconds when steady, stretched while turning (deg/s)
const ABS_HOLD = 1;                       // s without a north-referenced event before the other stream takes over
const HEADING_AGE = 4, HEADING_TURN = 2;  // v1 myHeading: a heading without its compass for 4 s is gone (once the phone turned 2 deg)
const MOTION_WAIT = 1500;                 // ms prep() gives the motion sensors to send their first reading
const PAUSE = 0.25;                       // s without frames: the page slept, do not glide from the old pose
const COARSE = 100;                       // v1: a fix worse than this many metres is not a position
const FIX_AGE = 12;                       // v1 myFix: s a fix stays "where I am"
const ACC_MIN = 3, ACC_GUESS = 30;        // v1: metres
const WALK = 4;                           // m/s a player may be moving: how fast an old position loses its weight
const ODD_SIGMA = 3, ODD_MAX = 2;         // a fix this far out is a glitch, unless the next ones agree with it
const GPS_WAIT = 6000;                    // ms prep() waits for the answer to the location question
const VISION_EVERY = 130;                 // v1: ms between two looks at the camera
const VISION_STALE = 1.5;                 // v1: s after which the last look says nothing
const VISION_FAILS = 15;                  // v1: looks that may throw in a row before the detector is given up
const TURNED_MAX = 512;                   // px, long side of the turned camera frame handed to the detector
const CAM_RETRY = 3;                      // s between attempts to get a lost camera back

const ERR = {
  insecure: 'This page is not on https, so the phone will not share its camera, motion sensors or location.',
  camDenied: 'Camera access was refused. Allow the camera for this site, then try again.',
  camNone: 'No camera was found on this device.',
  camBusy: 'The camera could not be started. Close other apps that use it, then try again.',
  camLost: 'The camera stopped. Close other apps that use it.',
  motionDenied: 'Motion sensor access was refused. Try again, or quit the browser and reopen the link.',
  motionNone: 'No motion sensors were found on this device.',
  gpsDenied: 'Location access was refused. Allow location for this site, then try again.',
  gpsNone: 'This browser cannot share its location.',
  gpsQuiet: 'No location signal yet. Move into the open.',
  gpsCoarse: (m) => 'Location is too coarse (±' + m + ' m). Turn on Precise Location.',
  failed: 'The phone sensors could not be started.',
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
 *  top of the screen points (v1: "phone lying flat: fall back to its top edge"). */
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
 *  to straight up or down to have one. iOS reports its compass for this edge (v1 onOri). */
export function topEdgeHeading(alpha, beta) {
  const cB = Math.cos(beta * DEG), a = alpha * DEG;
  return Math.abs(cB) > TOP_EDGE_MIN ? wrap360(Math.atan2(-cB * Math.sin(a), cB * Math.cos(a)) / DEG) : null;
}

/** Low-pass that keeps a still phone steady and a turning phone immediate: the further the value is behind the
 *  sensor, the faster it follows. turn = true for angles that wrap (degrees). */
export function ease(from, to, dt, turn) {
  const d = turn ? angDiff(to, from) : to - from;
  return from + d * (1 - Math.exp(-dt * (CALM + Math.abs(d) * EAGER)));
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

/* ---------------------------------------------------------------- the module ---------------------------------- */

const noMotion = () => ({
  on: false, live: false, err: '',
  yaw: 0, pitch: 0, roll: 0,                 // published (smoothed)
  toYaw: 0, toPitch: 0, toRoll: 0,           // latest from the sensor
  north: false,                              // toYaw is a compass direction
  relYaw: 0, relAt: -9,                      // latest yaw of the stream with an arbitrary zero
  off: null,                                 // compass yaw minus that relative yaw (v1 S.off), null = not known
  absAt: -9,                                 // last north-referenced event
  refAt: -9, refYaw: 0,                      // last time a compass vouched for `off`, and the relative yaw then
});
const wake = (list) => { for (const done of list.splice(0)) done(); };
const waitFor = (list, ms) => new Promise((done) => { list.push(done); setTimeout(done, ms); });
/** iOS only: compass degrees of the top edge, or null when this event has no (calibrated) compass. */
const iosCompass = (e) => (Number.isFinite(e.webkitCompassHeading) && !(e.webkitCompassAccuracy < 0) ? e.webkitCompassHeading : null);
const hasWindow = () => typeof window !== 'undefined' && typeof navigator !== 'undefined' && typeof document !== 'undefined';

/** opts.now: clock in seconds (tests). The game uses the one instance exported below. */
export function createSensors(opts = {}) {
  const clock = opts.now || nowS;
  const S = { ctx: null, gen: 0, camera: false, motion: false, gps: false, frameAt: -9 };   // camera/motion/gps: prep() asked for it
  const M = noMotion(), motionWait = [];
  const C = { video: null, stream: null, track: null, err: '', opening: null, openGen: -1, retryAt: 0 };
  const P = { watch: null, refused: false, track: null, fix: null, err: '', wait: [] };
  const V = { state: 'off', det: null, timer: 0, run: 0, hit: false, at: -9, fails: 0, canvas: null, pen: null };

  /* ---------- motion: where the camera looks ---------- */

  function onOrient(e) {
    if (!Number.isFinite(e.alpha) || !Number.isFinite(e.beta) || !Number.isFinite(e.gamma)) return;   // no sensor: one empty event
    const now = clock(), pose = cameraPose(e.alpha, e.beta, e.gamma, S.ctx.View ? S.ctx.View.screenAngle() : 0);
    if (e.type === 'deviceorientationabsolute' || e.absolute === true) fromNorth(pose, now);
    else fromStart(pose, e, now);
  }
  /** Android: angles measured from north. They drive the pose; the relative stream is only kept in step with them. */
  function fromNorth(pose, now) {
    if (M.relAt >= 0) M.off = wrap360(pose.yaw - M.relYaw);            // a still phone sends nothing: its last reading is still true
    M.absAt = M.refAt = now; M.refYaw = M.relYaw;
    aimAt(pose.yaw, pose, true);
  }
  /** Angles measured from wherever the phone pointed when its sensor woke up (iOS always; Android next to the
   *  north-referenced events). With a compass correction they are a true heading as well. */
  function fromStart(pose, e, now) {
    const turn = Math.abs(angDiff(pose.yaw, M.relYaw)) / Math.max(0.004, now - M.relAt), compass = iosCompass(e);
    M.relYaw = pose.yaw; M.relAt = now;
    if (compass != null) learnNorth(compass, e, turn, now);
    if (now - M.absAt < ABS_HOLD) return;
    const lost = now - M.refAt > HEADING_AGE && Math.abs(angDiff(pose.yaw, M.refYaw)) > HEADING_TURN;
    aimAt(M.off == null ? pose.yaw : pose.yaw + M.off, pose, M.off != null && !lost);
  }
  /** iOS: the compass tells where the phone's TOP EDGE points, and alpha has an arbitrary zero. The difference of the
   *  two for that edge turns every relative direction into a compass one (v1 S.off). A turning phone outruns its
   *  compass, so the correction is taken mostly while the phone is steady. */
  function learnNorth(compass, e, turn, now) {
    const top = topEdgeHeading(e.alpha, e.beta);
    if (top != null) {
      const off = wrap360(compass - top), dt = clamp(now - M.refAt, 0, 0.2);
      M.off = M.off == null ? off : wrap360(M.off + angDiff(off, M.off) * (1 - Math.exp(-dt / (NORTH_TAU * (1 + turn / NORTH_TURN)))));
    }
    if (M.off != null) { M.refAt = now; M.refYaw = M.relYaw; }
  }
  function aimAt(yaw, pose, north) {
    M.toYaw = wrap360(yaw); M.toPitch = pose.pitch; M.toRoll = pose.roll; M.north = north;
    if (M.live) return;
    M.live = true; M.err = ''; snap(); wake(motionWait);
  }
  function snap() { M.yaw = M.toYaw; M.pitch = M.toPitch; M.roll = M.toRoll; }
  function stepPose(dt, now) {
    if (!M.live) return;
    if (now - S.frameAt > PAUSE) { snap(); return; }
    M.yaw = wrap360(ease(M.yaw, M.toYaw, dt, true)); M.pitch = ease(M.pitch, M.toPitch, dt, false); M.roll = angDiff(ease(M.roll, M.toRoll, dt, true), 0);
  }
  /** Called synchronously inside the tap: iOS only shows its question there. Android and desktop never ask. */
  function askMotion() {
    const D = window.DeviceOrientationEvent;
    if (M.on || !D || typeof D.requestPermission !== 'function') return 'granted';
    try { return D.requestPermission(); } catch (e) { return 'denied'; }
  }
  function listenMotion() {
    if (M.on) return;
    M.on = true;
    window.addEventListener('deviceorientationabsolute', onOrient);
    window.addEventListener('deviceorientation', onOrient);
  }
  function stopMotion() {
    if (M.on) { window.removeEventListener('deviceorientationabsolute', onOrient); window.removeEventListener('deviceorientation', onOrient); }
    Object.assign(M, noMotion()); wake(motionWait);
  }
  async function startMotion(answer, gen) {
    if (!window.DeviceOrientationEvent) { M.err = ERR.motionNone; return; }
    let reply = 'denied';
    try { reply = await answer; } catch (e) { /* asked outside a tap, or refused */ }
    if (gen !== S.gen) return;
    if (reply !== 'granted') { M.err = ERR.motionDenied; return; }
    listenMotion();
    if (!M.live) await waitFor(motionWait, MOTION_WAIT);
    if (!M.live && gen === S.gen) M.err = ERR.motionNone;
  }
  /** Gyro aim in the training yard (SPEC 6.5) reads G.pose as well, so that setting keeps the motion sensors on. */
  const gyroAim = () => !!(S.ctx && S.ctx.G.cfg && S.ctx.G.cfg.gyro);
  function wakeMotion() {
    if (M.on || !(gyroAim() || S.motion) || !window.DeviceOrientationEvent) return;
    Promise.resolve(askMotion()).then((reply) => { if (reply === 'granted' && (gyroAim() || S.motion)) listenMotion(); }, () => {});
  }
  function onCfg(e) {
    if (!e || e.key !== 'gyro' || !hasWindow()) return;
    if (e.value) wakeMotion(); else if (!S.motion) stopMotion();      // inside the tap on the setting: iOS asks right there
  }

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
    if (!video || !media || !media.getUserMedia) { C.err = ERR.camNone; return; }
    try {
      const stream = await rearCamera(media);
      if (gen !== S.gen) { release(stream); return; }                 // stop() came while the phone was still asking
      attach(video, stream);
    } catch (e) { if (gen === S.gen) C.err = camError(e); }
  }
  async function rearCamera(media) {
    try { return await media.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false }); }
    catch (e) {
      if (e && (e.name === 'OverconstrainedError' || e.name === 'NotFoundError')) return media.getUserMedia({ video: true, audio: false });   // v1: any camera beats none
      throw e;
    }
  }
  const camError = (e) => {
    const name = e && e.name;
    return name === 'NotAllowedError' || name === 'SecurityError' ? ERR.camDenied : name === 'NotFoundError' || name === 'OverconstrainedError' ? ERR.camNone : ERR.camBusy;
  };
  function attach(video, stream) {
    dropCamera();
    C.video = video; C.stream = stream; C.track = stream.getVideoTracks()[0] || null; C.err = '';
    if (C.track) C.track.addEventListener('ended', onTrackEnd);
    video.muted = true; video.playsInline = true; video.setAttribute('muted', ''); video.setAttribute('playsinline', '');   // iOS: or it opens full screen
    video.srcObject = stream;
    play(video);
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch (e) { /* iPhone only (v1): keep the game's sound loud while the camera runs */ }
  }
  function play(video) {
    try { const p = video.play(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* it starts with the first frame anyway */ }
  }
  function release(stream) {
    for (const t of stream.getTracks()) { t.removeEventListener('ended', onTrackEnd); t.stop(); }
  }
  function dropCamera() {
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
    else if (C.video && C.video.paused) play(C.video);                 // v1: the picture stays frozen after a visit to another app
  }

  /* ---------- location: where I stand ---------- */

  function onFix(p) {
    const c = p && p.coords;
    if (!c || !Number.isFinite(c.latitude) || !Number.isFinite(c.longitude)) return;
    const a = c.accuracy > 0 ? c.accuracy : ACC_GUESS, t = clock(), acc = Math.max(ACC_MIN, a);
    if (a > COARSE) P.err = ERR.gpsCoarse(Math.round(a));              // v1: a neighbourhood is not a position
    else {
      P.track = trackFix(P.track, c.latitude, c.longitude, acc, t); P.err = '';
      if (P.track.at === t) P.fix = { lat: P.track.lat, lon: P.track.lon, acc, t };
    }
    wake(P.wait);
  }
  function onFixError(e) {
    if (e && e.code === 1) { P.refused = true; P.err = ERR.gpsDenied; unwatch(); }   // a refused watch never answers again: the next prep() asks afresh
    else if (!P.fix || clock() - P.fix.t > FIX_AGE) P.err = ERR.gpsQuiet;
    wake(P.wait);
  }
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
      status.addEventListener('change', () => wake(P.wait), { once: true });
    } catch (e) { /* no Permissions API: the first fix or the refusal ends the wait */ }
    return false;
  }
  async function startGps() {
    const geo = navigator.geolocation;
    if (!geo) { P.err = ERR.gpsNone; return; }
    if (P.watch == null) {
      P.refused = false; P.err = '';
      try {
        const id = geo.watchPosition(onFix, onFixError, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 });   // v1's settings
        if (P.refused) geo.clearWatch(id); else P.watch = id;
      } catch (e) { P.err = ERR.gpsNone; }
    }
    if (P.watch != null && !P.fix && !P.err && !(await locationGranted())) await waitFor(P.wait, GPS_WAIT);
  }

  /* ---------- person detector: is somebody in my sights? (v1 V, startVision, visionTick, personInSights) ---------- */

  /** Tags by camera only exist between people: practice against drones never fetches the detector. */
  function wantVision() {
    const role = S.ctx.G.role;
    if (V.state === 'off' && camLive() && (role === 'host' || role === 'guest')) startVision();
  }
  async function startVision() {
    const run = ++V.run; V.state = 'loading';
    try {
      const lib = await import(VISION_LIB + '/vision_bundle.mjs');
      const files = await lib.FilesetResolver.forVisionTasks(VISION_LIB + '/wasm');
      const det = await makeDetector(lib, files);
      if (run !== V.run) { shut(det); return; }                        // stop() came while the model was loading
      V.det = det; V.state = 'ready'; V.fails = 0; V.at = -9;
      V.timer = setInterval(visionTick, VISION_EVERY);
    } catch (e) { if (run === V.run) V.state = 'failed'; }             // no detector: location decides the tags
  }
  async function makeDetector(lib, files) {
    const make = (delegate) => lib.ObjectDetector.createFromOptions(files, {
      baseOptions: { modelAssetPath: VISION_MODEL, delegate }, runningMode: 'VIDEO', scoreThreshold: 0.35, categoryAllowlist: ['person'], maxResults: 6,
    });
    try { return await make('GPU'); } catch (e) { return make('CPU'); }
  }
  const shut = (det) => { try { if (det && det.close) det.close(); } catch (e) { /* already closed */ } };
  function stopVision() {
    V.run++;
    if (V.timer) clearInterval(V.timer);
    shut(V.det);
    V.det = null; V.timer = 0; V.state = 'off'; V.hit = false; V.at = -9; V.fails = 0;
  }
  /** Somebody I could tag is out there and a match is on. */
  function watching() {
    const G = S.ctx.G;
    if (G.phase !== 'play' && G.phase !== 'countdown') return false;
    for (const q of G.players.values()) if (q.foe && !q.bot && !q.isMe) return true;
    return false;
  }
  function visionTick() {
    const video = C.video;
    if (V.state !== 'ready' || !camLive() || !video || video.readyState < 2 || !video.videoWidth || document.hidden || !watching()) return;
    try {
      const frame = S.ctx.View && S.ctx.View.rot ? upright(video) : video;
      const found = V.det.detectForVideo(frame, performance.now()).detections || [];
      V.hit = inSights(found, frame === video ? video.videoWidth : frame.width, frame === video ? video.videoHeight : frame.height);
      V.at = clock(); V.fails = 0;
    } catch (e) {
      if (++V.fails > VISION_FAILS) { stopVision(); V.state = 'failed'; }   // v1: a detector that keeps throwing hands over to location-only tags
    }
  }
  /** A portrait page with the stage turned on its side (View.rot): the camera frame arrives lying down, and the
   *  detector only knows people who stand. Turn the frame the way the player sees it. */
  function upright(video) {
    const k = Math.min(1, TURNED_MAX / Math.max(video.videoWidth, video.videoHeight));
    const w = Math.round(video.videoHeight * k), h = Math.round(video.videoWidth * k);
    if (!V.canvas) { V.canvas = document.createElement('canvas'); V.pen = V.canvas.getContext('2d', { alpha: false }); }
    if (V.canvas.width !== w || V.canvas.height !== h) { V.canvas.width = w; V.canvas.height = h; }
    V.pen.setTransform(0, -k, k, 0, 0, h);                             // the frame's right edge becomes the top
    V.pen.drawImage(video, 0, 0);
    return V.canvas;
  }
  /** v1 personInSights: is the middle of the picture (the crosshair) on a person? Boxes get a little slack. */
  function inSights(found, w, h) {
    const cx = w / 2, cy = h / 2;
    return found.some((d) => {
      const b = d.boundingBox;
      return !!b && cx > b.originX - b.width * 0.12 && cx < b.originX + b.width * 1.12 && cy > b.originY - b.height * 0.06 && cy < b.originY + b.height * 1.06;
    });
  }

  /* ---------- G.pose ---------- */

  function trouble() {
    if (S.camera && !camLive() && C.err) return C.err;
    if (S.motion && !M.live && M.err) return M.err;
    return S.gps ? P.err : '';
  }
  function publish(now) {
    const p = S.ctx.G.pose, fix = P.fix && now - P.fix.t <= FIX_AGE ? P.fix : null;
    p.ok = M.live;
    if (M.live) { p.yaw = M.yaw; p.pitch = M.pitch; }
    p.roll = M.live ? M.roll : 0;
    p.heading = M.live && M.north ? M.toYaw : null;
    p.fix = fix; p.acc = fix ? fix.acc : 999; p.anchor = !fix;
    p.camera = camLive();
    p.seen = V.state === 'ready' && now - V.at <= VISION_STALE ? V.hit : null;
    p.err = trouble();
  }
  const touchDevice = () => navigator.maxTouchPoints > 0 || 'ontouchstart' in window;   // desktops have the motion event, not the sensor

  /* ---------- public (SPEC 6.6) ---------- */

  function init(ctx) {
    const first = !S.ctx;
    S.ctx = ctx;
    if (!first || !hasWindow()) return;
    document.addEventListener('visibilitychange', onShow);
    if (ctx.bus) ctx.bus.on('cfg', onCfg);
    if (!gyroAim()) return;
    const D = window.DeviceOrientationEvent;
    if (D && typeof D.requestPermission === 'function') window.addEventListener('click', wakeMotion, { capture: true, once: true });   // iOS answers only inside a tap
    else wakeMotion();
  }

  function support() {
    if (!hasWindow()) return { secure: false, camera: false, motion: false, gps: false };
    return {
      secure: window.isSecureContext === true,
      camera: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia),
      motion: M.live || (!!window.DeviceOrientationEvent && touchDevice()),
      gps: !!navigator.geolocation,
    };
  }

  /** Switch on what is asked for. Call it from a tap. Never throws: what failed is told in `errors`. */
  async function prep(want) {
    const ask = { camera: !!(want && want.camera), motion: !!(want && want.motion), gps: !!(want && want.gps) };
    if (!S.ctx || !hasWindow()) return { camera: false, motion: false, gps: false, errors: [ERR.failed] };
    const answer = ask.motion ? askMotion() : 'granted';               // FIRST and synchronously: iOS asks only inside the tap itself
    const gen = S.gen;
    S.camera = S.camera || ask.camera; S.motion = S.motion || ask.motion; S.gps = S.gps || ask.gps;
    try {
      if (window.isSecureContext !== true) refuseAll(ask);
      else {
        if (ask.motion) await startMotion(answer, gen);
        if (ask.camera && gen === S.gen) await startCamera();
        if (ask.gps && gen === S.gen) await startGps();
        if (V.state === 'failed') V.state = 'off';                     // a detector that could not be fetched gets another chance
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
    publish(clock());
    return out;
  }

  /** Leave the real world: camera, location and the detector are released. */
  function stop() {
    S.gen++; S.camera = S.motion = S.gps = false;
    if (!S.ctx || !hasWindow()) return;
    stopVision(); dropCamera(); C.err = ''; stopGps();
    if (!gyroAim()) stopMotion();
    publish(clock());
  }

  function update(dt, now) {
    if (!S.ctx) return;
    stepPose(dt, now); S.frameAt = now;
    wantVision();
    publish(now);
  }

  return { init, support, prep, stop, update };
}

export const Sensors = createSensors();
