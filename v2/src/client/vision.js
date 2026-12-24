// Person detector for real-world tags: "is somebody in my sights right now?". This is what makes a real wall work as
// cover — if the camera cannot see a person where the phone points, the trigger does nothing.
// Runs on the phone (MediaPipe object detector, ~7 MB, fetched on first use). No picture ever leaves the device.
//
//   Vision.start(video)        begin looking at the camera <video>; resolves to the state ('on' | 'failed')
//   Vision.update(now, zoom, aim)   call every frame (now = seconds, zoom = how much the page magnifies the camera picture, >= 1)
//                              aim: where the phone points and what it may expect, one object the caller keeps up to date:
//                              {yaw, pitch, roll} degrees, of the camera frame on the screen; tan = tangent of half the
//                              width of the camera picture (with what the lens itself magnifies); near, far = how far away
//                              the people to tag are, metres, as GPS knows it (far 0 = not known). Without it: a phone
//                              held still, 66 degrees wide.
//   Vision.stop()              stop looking (the loaded model is kept for the next match)
//   Vision.state               'off' | 'loading' | 'on' | 'failed'
//   Vision.why                 '' or why it failed: 'load' (could not fetch or start) | 'slow' (phone too slow) | 'error'
//   Vision.seen                true: a person is in the sights | false: nobody is | null: not known (yet)
//   Vision.box                 the person in the sights as {x, y, w, h, score, cut, m} in stage px, where they are now, or null;
//                              a new object every pass. cut: the top or a side of the box lies on the edge of what the pass
//                              looked at, so the head or the middle of the person is not where the box says (SPEC 13.10).
//                              m: how far away a standing person of that size is, metres; 0 = cannot tell (cut off)
//   Vision.dark                true: the picture is too dark for a "nobody" to mean anything (SPEC 13.13)
//   Vision.tone(video)         the room's light for the renderer (SPEC 13.20): {luma, r, g, b} means of the picture, 0..255,
//                              and n, a count of samples; or null. The same 8 x 8 px sample as the too-dark check, about
//                              once a second; works without the detector. Four numbers are kept, no picture.
//
//   Vision.calm                0 | 1 | 2: the phone is getting warm (set by the Engine): look less often
//   Vision.light()             brightness of the picture, 0..255, or -1 while it is not known
//   Vision.cutAt               `now` of the update() that last cut a picture out: other work on the camera picture waits a frame (src/room)
//
// Where it runs: in a worker, so a pass never holds up a frame; the page only cuts out the square. A browser that will not
// have that (an old one, a strict embedding page) runs it on the page, as rarely as its cost asks for.
//
// How it looks (SPEC 11.2.1): each pass feeds the detector a square cut out around the crosshair: the full height of the
// view, or a tight cut for people a hundred metres away (sights.js). After a sighting the next looks take the cut that
// fits that person; without one, those that fit the distance GPS knows, with a glance at the others.
// A person a hundred metres away is a few pixels tall and scores low. Such a faint find counts when two looks one after the
// other show the same in the same place; a bush or a lamp post hardly ever does that (sights.js counts(), again()).
// In the dark noise does: there only a sure find counts.
// Somebody at arm's length, seen through a strong scope, is a picture full of cloth, in which the detector finds nobody:
// for a moment that does not end the sighting (BLIND), unless the phone turns away from them.
// Squares keep people in proportion, which the detector needs. When the page is locked to portrait and the stage is
// turned (View.rot), the cut is turned back so people are upright for the detector.
//
// What a sighting means between two looks: it is kept as a direction in the world. The box is where that person is in
// the picture now, although the detector answers a few frames late; somebody seen beside the crosshair counts the moment
// the phone comes to them; and once the phone has turned away from them, the next look that finds nobody ends it.
import { View } from '../core/view.js';
import { CUTS, FAINT, SLACK, fits, better, counts, looksTo, partOf, rayOut, rayIn, offOf } from './sights.js';

const VER = '0.10.14';
const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + VER;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
const N = 320;            // detector input, px (square)
const HOLD = 0.5;         // a sighting stays valid at least this long (seconds): no flicker between passes
const KEEP = 0.4;         // ... and this long after a look somebody it showed beside the crosshair counts when the crosshair comes to them
const LEFT = 0.25;        // the crosshair has been off them for this long: the next look that finds nobody ends the sighting
const RUN = 6;            // metres per second: how fast they may have moved since the look, before that counts as "off them"
const AGAIN = 2;          // a faint find counts when one of this many looks before it showed the same in the same place (two: every other one may be at the other cut)
const AGAIN_S = 3;        // ... at most this long (seconds) before it
const BLIND = 1.2;        // somebody right in front of me, and a scope that shows nothing but their shirt: "nobody" means nothing for this long
const CLOTH = 2.5;        // ... that is, when they are this many times as tall as the picture
const GLANCE = 4;         // while GPS knows the distance, every so many looks one is at a cut for other distances
const STALE = 2.5;        // no pass for this long = unknown (page hidden, camera stalled)
const MIN_GAP = 0.085;    // never look more often than this (seconds)
const MAX_GAP = 1.0;      // ... and never less often than this
const DUTY = 0.22;        // share of the main thread the detector may take
const DUTY_OFF = 0.5;     // ... and of the worker
const EASE = [1, 1.6, 2.4];   // how much longer the gaps get on a warm phone
const SLOW_OFF = 420;     // a worker's pass may take this long: older than that, a sighting says little
const LOST_MS = 5000;     // a worker that says nothing for this long is gone
const SLOW_MS = 170;      // a phone whose passes cost more than this cannot keep the game smooth: give up
const SCORE = FAINT;      // finds under this never leave the detector; what counts in which cut: sights.js
const EDGE = 0.02;        // a box this close to the edge of the cut (share of its side) is cut off there
const LUMA_GAP = 1;       // seconds between two looks at how bright the picture is
const LUMA_N = 8;         // ... on a copy of the cut this many px a side
const DARK = 38;          // mean brightness (0..255) under which the detector cannot be trusted
const LIGHT = 52;         // ... and over which it can again
const DUSK = 70;          // under this the place itself is dim, and a tight cut that is DARK shows noise; by day it shows a hedge or a dark coat
const TONE_WAIT = 1.5;    // the renderer's light waits this much longer for the detector's own sample before taking one

/** The worker: loads the same library, times one pass on the graphics chip and one on the processor, keeps the quicker. */
const WORKER = `
let det = null, how = '';
const make = async (m) => {
  const v = await import(m.lib + '/vision_bundle.mjs'), files = await v.FilesetResolver.forVisionTasks(m.lib + '/wasm');
  const blank = new OffscreenCanvas(m.n, m.n); blank.getContext('2d').fillRect(0, 0, m.n, m.n);
  const one = async (delegate) => {
    let d = null;
    try {
      d = await v.ObjectDetector.createFromOptions(files, { baseOptions: { modelAssetPath: m.model, delegate }, canvas: new OffscreenCanvas(1, 1), runningMode: 'IMAGE', scoreThreshold: m.score, categoryAllowlist: ['person'], maxResults: 10 });
      d.detect(blank); d.detect(blank); const t = performance.now(); d.detect(blank); return { d, ms: performance.now() - t, delegate };
    } catch (e) { try { if (d) d.close(); } catch (x) { } return null; }
  };
  const gpu = await one('GPU'), cpu = gpu && gpu.ms <= 70 ? null : await one('CPU');
  if (!gpu && !cpu) throw new Error('no detector');
  const best = gpu && (!cpu || gpu.ms <= cpu.ms) ? gpu : cpu, other = best === gpu ? cpu : gpu;
  if (other) try { other.d.close(); } catch (e) { }
  det = best.d; how = best.delegate;
};
self.onmessage = async (e) => {
  const m = e.data;
  if (m.lib) { try { await make(m); self.postMessage({ up: how }); } catch (x) { self.postMessage({ down: String(x && x.message || x) }); } return; }
  const t = performance.now(); let list = null;
  try {
    const r = det.detect(m.pic); list = [];
    for (const d of (r && r.detections) || []) if (d.boundingBox) list.push({ x: d.boundingBox.originX / m.n, y: d.boundingBox.originY / m.n, w: d.boundingBox.width / m.n, h: d.boundingBox.height / m.n, score: d.categories && d.categories[0] ? d.categories[0].score : 0 });
  } catch (x) { list = null; }
  m.pic.close(); self.postMessage({ id: m.id, list, ms: performance.now() - t });
};`;

/** The library is an ES module on a CDN; a computed specifier keeps the bundler from trying to inline it. */
const load = (file) => import(LIB + '/' + file);

let lib = null, detector = null, loading = null, canvas = null, ctx2d = null, video = null;
let nextAt = 0, passAt = -9, turn = 0, cycle = 0, hitAt = -9, sinceHit = 0, errors = 0, looked = 0, leftAt = -1, ask = -1;      // ask: the cut the last look asks for; looked: bits, the cuts that have had their look since the last sighting
let worker = null, sent = null, sentN = 0, pageZoom = 1;     // sent: the pass the worker is busy with { id, at, t, i, geo, aim }
const HERE = { yaw: 0, pitch: 0, roll: 0, tan: Math.tan(33 * Math.PI / 180), near: 0, far: 0 };
let aim = HERE, renew = false;                               // renew: a look has come in between two frames: its box is laid on the picture of the next one
/** The last person a look showed: when, in which cut (i), in which direction of the world, half their width and height (tangents). */
const K = { on: false, at: -9, d: [0, 0, -1], hw: 0, hh: 0, score: 0, cut: false, next: 0, i: 0 };
/** Faint finds of the last looks, waiting for a second one: which look, when, in which direction, half their height (tangent). */
const HINTS = Array.from({ length: 12 }, () => ({ look: 0, at: -9, d: [0, 0, -1], hh: 0 })); let hintN = 0;
let wanted = false, vainAt = -9;                             // wanted: `ask` is for somebody who stands in the tight cut and is too tall for it (A: where); vainAt: when such a look last showed nobody
const A = { d: [0, 0, -1], hw: 0, hh: 0 };
const missAt = CUTS.map(() => -9), FIT = [0, 0], Q = [0, 0, 0], RAY = [0, 0, -1];
let meter = null, meterCtx = null, lumaAt = -9, toneAt = -9, darkAt = -9, closeAt = -9, close = NaN;     // close: brightness of the last tight cut, only for what counts in there
const costs = [], light = { dark: false, run: 0 };
const tone = { luma: NaN, r: 0, g: 0, b: 0, n: 0 };       // the last sample; n = 0: none yet
const cols = new Float32Array(8); let colsOn = false;     // the same sample, left to right: eight brightnesses (0..1, linear), of the whole picture only
const clockS = () => performance.now() / 1000;

/** Is the last answer still good? After STALE seconds without a pass it is not, with one exception: "nobody in the sights"
 *  holds while the next look is on its way (a slow or warm phone), or a tag would go through real cover by GPS alone. */
export function fresh(seen, age, looking) { return age <= STALE || (seen === false && looking && age <= STALE + LOST_MS / 1000); }

/** "Too dark" from one brightness sample to the next (st = { dark, run }): dark after two samples in a row under DARK,
 *  light again with the first one over LIGHT. In between it stays what it was, so it does not flicker. */
export function darkStep(st, luma) {
  if (!(luma >= 0)) return st;                              // no sample: nothing learnt
  if (luma < DARK) { if (++st.run >= 2) st.dark = true; }
  else { st.run = 0; if (luma > LIGHT) st.dark = false; }
  return st;
}
/** Mean brightness (0..255) of RGBA pixel data. */
export function meanLuma(d) {
  let sum = 0; const n = d.length >> 2;
  for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
  return n ? sum / n : NaN;
}

/** Mean colour and brightness (0..255) of RGBA pixel data -> out {luma, r, g, b}; luma is NaN when there are no pixels. */
export function meanColor(d, out) {
  let r = 0, g = 0, b = 0; const n = d.length >> 2;
  for (let i = 0; i < d.length; i += 4) { r += d[i]; g += d[i + 1]; b += d[i + 2]; }
  out.r = n ? r / n : 0; out.g = n ? g / n : 0; out.b = n ? b / n : 0;
  out.luma = n ? 0.2126 * out.r + 0.7152 * out.g + 0.0722 * out.b : NaN;
  return out;
}

const V = {
  state: 'off', why: '', seen: null, box: null,
  dark: false,        // too dark to see people (SPEC 13.13)
  luma: null,         // mean brightness of the last sampled cut, 0..255 (about once a second), or null
  ms: 0,              // cost of the last pass, milliseconds
  passes: 0,          // passes run since start()
  delegate: '',       // 'GPU' | 'CPU'
  where: '',          // 'worker' | 'page'
  cutAt: -9,
  calm: 0,            // 0 | 1 | 2 (the Engine's governor): a warm phone looks less often
  light() { return tone.n > 0 ? tone.luma : -1; },
  slowMs: SLOW_MS,    // tests may raise this on a machine without a real GPU
  force: null,        // tests: true / false overrides `seen`
  last: [],           // tests: detections of the last pass, cut-relative 0..1 {x, y, w, h, score}

  async start(el) {
    video = el || video;
    if (V.state === 'on') return 'on';
    if (V.state === 'failed' && V.why === 'slow') return 'failed';   // this phone cannot afford it: do not try again
    V.state = 'loading'; V.why = '';
    if (loading) return loading;                                     // stopped and wanted again before it was there: the same load answers both
    loading = boot().then(() => { V.state = video ? 'on' : 'off'; reset(); return V.state; }, () => fail('load'));   // nobody wants it any more: 'off', and the next start() finds it loaded
    const out = await loading; loading = null; return out;
  },

  stop() { video = null; V.seen = null; V.box = null; unlit(); if (V.state === 'on' || V.state === 'loading') V.state = 'off'; },

  /** The room's light (SPEC 13.20). While the detector is looking, its own once-a-second sample is the answer; when it
   *  is not (practice against drones never loads it), the picture itself is drawn into the same 8 x 8 px, as rarely.
   *  `now` (seconds) is for tests. Returns the one `tone` object, or null while there is no sample. */
  tone(el, now) {
    const t = now === undefined ? clockS() : now, looking = V.state === 'on' && t - passAt < 2;
    if (t - toneAt >= LUMA_GAP + (looking ? TONE_WAIT : 0) && el && el.readyState >= 2 && el.videoWidth && !(typeof document !== 'undefined' && document.hidden)) { toneAt = t; gauge(el, false); }
    return tone.n > 0 ? tone : null;
  },

  /** Which side is bright? The last sample's eight columns, left to right (linear, 0..1), or null: none, or it was a
   *  detector's cut. The Engine makes the side the room's light comes from out of it. */
  sides() { return tone.n > 0 && colsOn ? cols : null; },

  update(now, zoom, where) {
    if (V.force !== null) { V.seen = V.force; return; }
    if (V.state !== 'on' || !(detector || worker) || !video) { if (V.seen !== null) { V.seen = null; V.box = null; } return; }
    if (V.seen !== null && !fresh(V.seen, now - passAt, !!sent)) { V.seen = null; V.box = null; sinceHit = 0; looked = 0; }   // no fresh look: unknown
    pageZoom = zoom > 1 ? zoom : 1; aim = where || HERE;
    if (renew) { renew = false; if (V.seen === true) V.box = boxNow(); }
    follow(now);
    if (sent && performance.now() - sent.at > LOST_MS) { sent = null; if (++errors > 3) { fail('error'); return; } }
    if (sent || now < nextAt || document.hidden || video.readyState < 2 || !video.videoWidth) return;
    const job = { id: ++sentN, at: performance.now(), t: now, i: 0, geo: 0, yaw: aim.yaw, pitch: aim.pitch, roll: aim.roll, tan: aim.tan };
    V.cutAt = now;
    try { cutOut(job); } catch (e) { if (++errors > 12) fail('error'); return; }
    if (worker) { post(job); return; }
    let list = null;
    try { list = boxes(detector.detect(canvas)); errors = 0; } catch (e) { if (++errors > 12) fail('error'); return; }
    judge(list, job, performance.now() - job.at, now, DUTY, V.slowMs);
  },
};

/** Hand the cut to the worker. The answer comes a few frames later (heard()). */
function post(job) {
  sent = job;
  createImageBitmap(canvas).then((pic) => { if (sent === job && worker) worker.postMessage({ id: job.id, n: N, pic }, [pic]); else pic.close(); }, () => { if (sent === job) sent = null; if (++errors > 12) fail('error'); });
}
function heard(m) {
  const job = sent; if (!job || job.id !== m.id) return;
  sent = null;
  if (V.state !== 'on' || V.force !== null) return;
  if (!m.list) { if (++errors > 12) fail('error'); return; }
  errors = 0;
  judge(m.list, job, m.ms, clockS(), DUTY_OFF, Math.max(V.slowMs, SLOW_OFF));
}
/** What one pass means for `seen`, and when the next one is due. */
function judge(list, job, ms, now, duty, slow) {
  V.ms = ms; V.passes++; passAt = now;
  if (V.passes > 2) { costs.push(ms); if (costs.length > 9) costs.shift(); }          // the first passes compile shaders
  if (costs.length >= 6 && median(costs) > slow) { fail('slow'); return; }
  // How bright is it? Not part of the pass's cost. The light of the place is that of the whole view: a tight cut may show nothing but a dark coat.
  if (job.i === 0) { if (now - lumaAt >= LUMA_GAP) { lumaAt = now; toneAt = now; gauge(canvas, true); } }
  else if (now - closeAt >= LUMA_GAP) { closeAt = now; try { close = meanLuma(sample(canvas)); } catch (e) { close = NaN; } }
  nextAt = now + Math.min(MAX_GAP, Math.max(MIN_GAP, (ms / 1000) / duty) * (EASE[V.calm] || 1));
  // A look that only asks, and the answer that sends us back, are half a look each: the next one follows at once where that costs no frame,
  // but not again and again along a hedge (`lately`: a wider look has shown nobody a moment ago).
  const lately = now - vainAt < 2, soon = worker && !lately ? now + MIN_GAP * (EASE[V.calm] || 1) : nextAt, found = pick(list, job);
  if (found === null) { nextAt = soon; return; }                      // this look says nothing: the wider cut is asked, next
  if (found) { hitAt = now; sinceHit = 0; looked = 0; leftAt = -1; V.seen = true; V.box = boxNow(); renew = !!worker; return; }
  if (job.wanted) { vainAt = now; ask = job.i + 1; nextAt = soon; }                  // the wider one does not show them either: back to the tight one, which decides now, there
  if (V.seen === true && leftAt < 0 && now - hitAt < BLIND && 2 * K.hh > CLOTH * job.geo * 2 * job.tan / View.w) return;      // a picture full of cloth
  missAt[job.i] = now; looked |= 1 << job.i; if (!job.wanted || lately || K.i === job.i) sinceHit++;      // an asked look counts when it is the second one of its kind, or a hedge I search along would hold them for ever, and when it is the cut that showed them
  // Nobody. After a sighting two looks must say so, half a second after it; at once when the phone has turned away from
  // them. Before one, every cut has to have had its look.
  if (V.seen === true ? (sinceHit >= 2 && now - hitAt >= HOLD) || (leftAt >= 0 && job.t >= leftAt && now - leftAt >= LEFT) : looked === (1 << CUTS.length) - 1) { V.seen = false; V.box = null; }
}
/** Which cut is next? After a sighting the one that fits them (two looks of three); else those that fit the distance GPS
 *  knows, and those that have not had their look yet. */
function choose(now, whole, f) {
  const n = CUTS.length;
  if (ask >= 0) { const i = ask; ask = -1; return i; }
  // they were tall in the scope and are small without it, or have walked away: the whole height alone does not make them "nobody"
  if (V.seen === true && leftAt < 0 && K.on && sinceHit === 1 && looked === 1 && 2 * K.hh * f < CUTS[1] * whole) return 1;
  if (V.seen === true && leftAt < 0 && K.on && now - K.at < Math.max(1.5, V.ms / 100) && sinceHit < 2 && turn++ % 3 !== 2) return K.next;      // three looks of a slow phone: they are half idle
  fits(aim.near, aim.far, f, whole, FIT);
  const first = FIT[0], many = FIT[1] - first + 1; cycle++;
  if (V.seen === null) for (let k = 0; k < n; k++) { const i = (first + k) % n; if (!(looked >> i & 1)) return i; }
  if (many === n) return cycle % n;
  if (cycle % GLANCE !== 0) return first + cycle % GLANCE % many;
  return (FIT[1] + 1 + (cycle / GLANCE) % (n - many)) % n;
}
/** Every frame: does the crosshair come to somebody the last look showed, or leave the one it was on? */
function follow(now) {
  if (!K.on) return;
  rayIn(aim, K.d, Q);
  const age = now - K.at, off = Q[2] > 0 ? offOf(Q[0], Q[1], K.hw, K.hh) : 9, slack = slackOf(aim.tan);
  if (V.seen === true) { if (off <= slack * 2 + Math.min(0.6, RUN * age * K.hh / 0.85)) leftAt = -1; else if (leftAt < 0) leftAt = now; }
  else if (off <= slack && age <= KEEP) { V.seen = true; V.box = boxNow(); hitAt = K.at; sinceHit = 0; looked = 0; leftAt = -1; }
}
/** The slack of the crosshair as a tangent in a picture `tan` wide (half), so that it is the same on the glass however much is magnified. */
const slackOf = (tan) => 2 * tan * SLACK / pageZoom;
/** The person in K as a box on the stage, with the phone as it points now. */
function boxNow() {
  rayIn(aim, K.d, Q);
  const g = View.w / 2 / aim.tan * pageZoom, w = 2 * K.hw * g, h = 2 * K.hh * g;
  return { x: View.w / 2 + Q[0] * g - w / 2, y: View.h / 2 - Q[1] * g - h / 2, w, h, score: K.score, cut: K.cut, m: K.cut ? 0 : 0.85 / K.hh, part: partOf(K.hw / K.hh) };
}

function fail(why) { V.state = 'failed'; V.why = why; V.seen = null; V.box = null; unlit(); return 'failed'; }
function reset() { nextAt = 0; passAt = -9; turn = 0; cycle = 0; hitAt = -9; sinceHit = 0; errors = 0; sent = null; looked = 0; leftAt = -1; ask = -1; K.on = false; missAt.fill(-9); wanted = false; vainAt = -9; for (const h of HINTS) h.at = -9; costs.length = 0; V.seen = null; V.box = null; V.passes = 0; unlit(); }
function unlit() { lumaAt = -9; toneAt = -9; darkAt = -9; closeAt = -9; close = NaN; light.dark = false; light.run = 0; V.dark = false; V.luma = null; tone.n = 0; tone.luma = NaN; }
/** A tiny copy of a picture, read back: 64 pixels, overwritten by the next one. */
function sample(src) {
  if (!meter) { meter = document.createElement('canvas'); meter.width = meter.height = LUMA_N; meterCtx = meter.getContext('2d', { alpha: false, willReadFrequently: true }); }
  meterCtx.drawImage(src, 0, 0, LUMA_N, LUMA_N);
  return meterCtx.getImageData(0, 0, LUMA_N, LUMA_N).data;
}
/** How bright, and what colour, is the picture? A tiny copy is read back, about once a second: of the whole view the detector
 *  has just looked at (`cut`), or of the camera picture when no detector is looking or it has long looked at tight cuts only; while
 *  there is one, both say whether it is too dark, by the same middle of the picture and never twice within a second.
 *  Only the four means and eight column brightnesses are kept; the 64 pixels are overwritten by the next sample and never leave this function. */
function gauge(src, cut) {
  try {
    const n = tone.n, px = sample(src), luma = meanColor(px, tone).luma;
    colsOn = !cut; if (colsOn) for (let x = 0; x < 8; x++) { let v = 0; for (let y = 0; y < 6; y++) { const i = (y * 8 + x) * 4; v += Math.pow((0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255, 2.2); } cols[x] = v / 6; }      // not the lowest rows: the floor
    if (luma >= 0) { tone.n = n + 1; const t = clockS(); if (cut || V.state === 'on') if (t - darkAt >= 0.8 * LUMA_GAP) { darkAt = t; V.luma = cut ? luma : middle(px); V.dark = darkStep(light, V.luma).dark; } }
    else tone.n = 0;
  } catch (e) { tone.n = 0; tone.luma = NaN; /* a picture that cannot be read back: brightness stays unknown */ }
}
/** Mean brightness of the middle half of a sample of the whole picture, which is about what the whole-height cut shows. */
function middle(d) {
  let sum = 0;
  for (let i = 0; i < 64; i++) { const k = View.rot ? i >> 3 : i % 8; if (k > 1 && k < 6) sum += 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]; }
  return sum / 32;
}
function median(a) { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; }

/** Bring the worker up; resolves to true when it is ready to look. */
function hire() {
  return new Promise((done) => {
    let w = null;
    const no = () => { try { if (w) w.terminate(); } catch (e) { /* gone */ } if (worker === w) worker = null; done(false); };
    try {
      if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function' || !new OffscreenCanvas(1, 1).getContext('2d')) { done(false); return; }
      const url = URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' }));
      w = new Worker(url); URL.revokeObjectURL(url);
      w.onerror = (e) => { if (worker === w) { worker = null; sent = null; if (V.state === 'on') fail('error'); } no(e); };
      w.onmessage = (e) => { const m = e.data; if (m.up) { worker = w; V.delegate = m.up; V.where = 'worker'; done(true); } else if (m.down) no(); else heard(m); };
      w.postMessage({ lib: LIB, model: MODEL, score: SCORE, n: N });
    } catch (e) { no(); }
  });
}

async function boot() {
  if (!canvas) { canvas = document.createElement('canvas'); canvas.width = canvas.height = N; ctx2d = canvas.getContext('2d', { alpha: false }); }
  if (detector || worker || await hire()) return;
  V.where = 'page';
  if (!lib) lib = await load('vision_bundle.mjs');
  const files = await lib.FilesetResolver.forVisionTasks(LIB + '/wasm');
  const make = (delegate) => lib.ObjectDetector.createFromOptions(files, {
    baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'IMAGE', scoreThreshold: SCORE, categoryAllowlist: ['person'], maxResults: 10,
  });
  /** Warm a detector up and time one pass (ms). Throws when it cannot run at all. */
  const trial = (d) => { d.detect(canvas); d.detect(canvas); const t = performance.now(); d.detect(canvas); return performance.now() - t; };
  let gpu = null, gpuMs = Infinity;
  try { gpu = await make('GPU'); gpuMs = trial(gpu); } catch (e) { try { if (gpu) gpu.close(); } catch (x) { /* gone */ } gpu = null; }
  if (gpu && gpuMs <= 70) { detector = gpu; V.delegate = 'GPU'; return; }
  // No GPU path, or a slow one (some phones emulate it): try the processor path and keep whichever is quicker.
  let cpu = null, cpuMs = Infinity;
  try { cpu = await make('CPU'); cpuMs = trial(cpu); } catch (e) { try { if (cpu) cpu.close(); } catch (x) { /* gone */ } cpu = null; }
  if (!gpu && !cpu) throw new Error('no detector');
  const useGpu = gpu && gpuMs <= cpuMs;
  detector = useGpu ? gpu : cpu; V.delegate = useGpu ? 'GPU' : 'CPU';
  try { const other = useGpu ? cpu : gpu; if (other) other.close(); } catch (e) { /* gone */ }
}

/** Choose a cut and draw that square around the crosshair into `canvas` -> job.i and job.geo, its side as it lies on the stage, px. */
function cutOut(job) {
  const vw = video.videoWidth, vh = video.videoHeight, W = window.innerWidth || 1, H = window.innerHeight || 1;
  const cover = Math.max(W / vw, H / vh);                              // #cam fills the viewport (object-fit: cover)
  const whole = Math.min(vw, vh, View.h / cover);                      // the visible height, in camera pixels (before any zoom)
  job.wanted = wanted; wanted = false;
  job.i = choose(job.t, whole, View.w / 2 / job.tan / cover); job.whole = whole; job.cover = cover;
  const side = CUTS[job.i] * whole, sx = (vw - side) / 2, sy = (vh - side) / 2;
  if (View.rot) ctx2d.setTransform(0, -1, 1, 0, 0, N); else ctx2d.setTransform(1, 0, 0, 1, 0, 0);
  ctx2d.drawImage(video, sx, sy, side, side, 0, 0, N, N);
  job.geo = side * cover;
}
/** The detector's answer as boxes relative to the cut, 0..1. */
function boxes(res) {
  const out = [];
  for (const d of (res && res.detections) || []) {
    const b = d.boundingBox, c = d.categories && d.categories[0];
    if (b) out.push({ x: b.originX / N, y: b.originY / N, w: b.width / N, h: b.height / N, score: c ? c.score : 0 });
  }
  return out;
}
/** Has a look before this one shown the same in the same place? This find is remembered for the next look. */
function again(job, u, v, hh) {
  let yes = false;
  for (const h of HINTS) {
    if (yes || h.look === job.id || h.look < job.id - AGAIN || job.t - h.at > AGAIN_S || h.at > job.t || h.hh > hh * 1.6 || h.hh < hh / 1.6) continue;
    rayIn(job, h.d, Q); yes = Q[2] > 0 && Math.hypot(Q[0] - u, Q[1] - v) < 0.7 * hh;
  }
  const h = HINTS[hintN++ % HINTS.length]; h.look = job.id; h.at = job.t; h.hh = hh; rayOut(job, u, v, h.d);
  return yes;
}
/** Somebody under the crosshair who is too tall for this tight cut (`fills`): the wider one shows them, and whoever stands far behind them,
 *  a degree beside, is not the one I am aiming at. When the wider one has just shown nobody (at 20 to 28 m somebody pale is a little too
 *  small for it), they count in the tight one (`stands`): in the shape of a person, or a hedge would count, and with nothing but their
 *  feet outside it, which is where those are when I aim at the head. That answer is good for the place it was given about (A). */
const fills = (b) => b.h > 0.5 && b.score >= 0.32 && Math.abs(b.x + b.w / 2 - 0.5) <= b.w / 2 && Math.abs(b.y + b.h / 2 - 0.5) <= b.h / 2;
const stands = (b, m) => fills(b) && b.w < 0.75 * b.h && b.x >= EDGE && b.y >= EDGE && b.x + b.w <= 1 - EDGE && !(aim.far > 0 && m > looksTo(aim.far, partOf(b.w / b.h)));
/** Is the crosshair of this look on p { d, hw, hh }? */
const under = (job, p) => { rayIn(job, p.d, Q); return Q[2] > 0 && offOf(Q[0], Q[1], p.hw, p.hh) === 0; };
/** Is one of them in the sights: under the crosshair in the picture that was looked at, or now? null: this cut cannot tell. The person is remembered
 *  in K; whoever the crosshair is on comes before somebody it is only close to; when nobody is, the one nearest to it. */
function pick(list, job) {
  const g = job.geo * 2 * job.tan / View.w;                            // side of the cut, as a tangent
  const dim = (V.luma !== null && V.luma < DARK) || (job.i > 0 && close < DARK && !(V.luma >= DUSK));
  let best = null, sure = false, on = false, low = Infinity; V.last.length = 0; for (const b of list) V.last.push(b);
  const far = (b) => 1.7 / (b.h * g), t = performance.now() / 1000, between = job.i > 0 && t - missAt[job.i - 1] < 2;
  if (job.i > 0 && !(t - vainAt < 2 && under(job, A))) for (const b of list) if (fills(b) && !(between && stands(b, far(b)))) {
    ask = job.i - 1; wanted = true; A.hw = b.w * g / 2; A.hh = b.h * g / 2; rayOut(job, (b.x + b.w / 2 - 0.5) * g, (0.5 - b.y - b.h / 2) * g, A.d); return null;
  }
  // Somebody too tall for this cut is in the sights already, and it may show them faintly or not at all: whoever is much smaller in it and
  // beside the crosshair stands behind them (whoever is under it is not hidden by them: they have gone). That makes this look a miss, so a wall
  // between us ends it as soon as ever.
  const held = job.i > 0 && V.seen === true && leftAt < 0 && K.on && t - K.at < 2 && 2 * K.hh > 0.5 * g && under(job, K) ? K.hh / 1.6 : 0;
  for (const b of list) {
    const sureness = between && stands(b, far(b)) ? 2 : counts(job.i, b, far(b), aim.near, aim.far, dim);
    if (!sureness) { if (job.i > 0 && b.h > 0.5 && b.score >= 0.13) ask = job.i - 1; continue; }      // somebody too near for this cut? The wider one will tell
    const u = (b.x + b.w / 2 - 0.5) * g, v = (0.5 - b.y - b.h / 2) * g, hw = b.w * g / 2, hh = b.h * g / 2;
    if (hh < held && offOf(u, v, hw, hh) > 0) { ask = job.i - 1; continue; }
    if (!again(job, u, v, hh) && sureness < 2) continue;
    let off = offOf(u, v, hw, hh), hit = off <= slackOf(job.tan);
    if (!hit) { rayOut(job, u, v, RAY); rayIn(aim, RAY, Q); const then = Q[2] > 0 ? offOf(Q[0], Q[1], hw, hh) : 9; hit = then <= slackOf(aim.tan); if (hit) off = then; }
    if (hit ? !sure || (on !== (off === 0) ? !on : b.score > best.score) : !sure && off < low) { best = b; sure = hit; on = off === 0; low = off; K.hw = hw; K.hh = hh; rayOut(job, u, v, K.d); }
  }
  if (sure) ask = -1;
  if (!best) return false;
  // Only somebody beside the crosshair: the one I am on may be too small for this cut. The cut that showed them comes next, or they blink.
  if (!sure && V.seen === true && leftAt < 0 && K.i !== job.i) ask = K.i;
  K.on = true; K.i = job.i; K.at = job.t; K.score = best.score; K.cut = best.y < EDGE || best.x < EDGE || best.x + best.w > 1 - EDGE;
  // The next look takes the cut that shows all of them, which is what a plate over their head needs, unless that one has
  // just failed to find them (a person half behind cover).
  const to = better(job.i, best.h * job.geo / job.cover, job.whole, K.cut); K.next = to !== job.i && performance.now() / 1000 - missAt[to] < 2 ? job.i : to;
  return sure;
}

export { V as Vision };
