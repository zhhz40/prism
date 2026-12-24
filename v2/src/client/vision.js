// Person detector for real-world tags: "is somebody in my sights right now?". This is what makes a real wall work as
// cover — if the camera cannot see a person where the phone points, the trigger does nothing.
// Runs on the phone (MediaPipe object detector, ~7 MB, fetched on first use). No picture ever leaves the device.
//
//   Vision.start(video)        begin looking at the camera <video>; resolves to the state ('on' | 'failed')
//   Vision.update(now, zoom)   call every frame (now = seconds, zoom = how much the camera picture is magnified, >= 1)
//   Vision.stop()              stop looking (the loaded model is kept for the next match)
//   Vision.state               'off' | 'loading' | 'on' | 'failed'
//   Vision.why                 '' or why it failed: 'load' (could not fetch or start) | 'slow' (phone too slow) | 'error'
//   Vision.seen                true: a person is in the sights | false: nobody is | null: not known (yet)
//   Vision.box                 the person in the sights as {x, y, w, h, score, cut} in stage px, or null; a new object every
//                              pass. cut: the top or a side of the box lies on the edge of what the pass looked at, so the
//                              head or the middle of the person is not where the box says (SPEC 13.10)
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
// How it looks: only the middle of the picture matters, so each pass feeds the detector a square cut out around the
// crosshair — the full height of the view, then a tight cut for people far away, then (when aiming down sights) a
// tighter one still. Squares keep people in proportion, which the detector needs. When the page is locked to
// portrait and the stage is turned (View.rot), the cut is turned back so people are upright for the detector.
import { View } from '../core/view.js';

const VER = '0.10.14';
const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + VER;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
const N = 320;            // detector input, px (square)
const WIDE = 1;           // cut side as a fraction of the visible height: the whole height
const TIGHT = 0.45;       // ... and a tight cut for distant people
const HOLD = 0.5;         // a sighting stays valid at least this long (seconds): no flicker between passes
const STALE = 2.5;        // no pass for this long = unknown (page hidden, camera stalled)
const MIN_GAP = 0.085;    // never look more often than this (seconds)
const MAX_GAP = 1.0;      // ... and never less often than this
const DUTY = 0.22;        // share of the main thread the detector may take
const DUTY_OFF = 0.5;     // ... and of the worker
const EASE = [1, 1.6, 2.4];   // how much longer the gaps get on a warm phone
const SLOW_OFF = 420;     // a worker's pass may take this long: older than that, a sighting says little
const LOST_MS = 5000;     // a worker that says nothing for this long is gone
const SLOW_MS = 170;      // a phone whose passes cost more than this cannot keep the game smooth: give up
const SCORE = 0.32;
const EDGE = 0.02;        // a box this close to the edge of the cut (share of its side) is cut off there
const LUMA_GAP = 1;       // seconds between two looks at how bright the picture is
const LUMA_N = 8;         // ... on a copy of the cut this many px a side
const DARK = 38;          // mean brightness (0..255) under which the detector cannot be trusted
const LIGHT = 52;         // ... and over which it can again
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
      d = await v.ObjectDetector.createFromOptions(files, { baseOptions: { modelAssetPath: m.model, delegate }, canvas: new OffscreenCanvas(1, 1), runningMode: 'IMAGE', scoreThreshold: m.score, categoryAllowlist: ['person'], maxResults: 4 });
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
let nextAt = 0, passAt = -9, turn = 0, cycle = 0, hitAt = -9, sinceHit = 0, errors = 0, lastScale = WIDE, wideMissAt = -9;
let worker = null, sent = null, sentN = 0, pageZoom = 1;     // sent: the pass the worker is busy with { id, at, scale, list, geo }
let meter = null, meterCtx = null, lumaAt = -9, toneAt = -9;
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

  update(now, zoom) {
    if (V.force !== null) { V.seen = V.force; return; }
    if (V.state !== 'on' || !(detector || worker) || !video) { if (V.seen !== null) { V.seen = null; V.box = null; } return; }
    if (V.seen !== null && !fresh(V.seen, now - passAt, !!sent)) { V.seen = null; V.box = null; sinceHit = 0; }   // no fresh look: unknown
    pageZoom = zoom > 1 ? zoom : 1;
    if (sent && performance.now() - sent.at > LOST_MS) { sent = null; if (++errors > 3) { fail('error'); return; } }
    if (sent || now < nextAt || document.hidden || video.readyState < 2 || !video.videoWidth) return;
    const list = scales(zoom);
    // After a sighting keep looking at the scale that found it (quick confirmation), glancing at the others every third
    // pass. After a miss take the scales in turn, so `false` always means every scale has had its look.
    const sticky = V.seen === true && sinceHit === 0 && list.includes(lastScale) && turn++ % 3 !== 2;
    const scale = sticky ? lastScale : list[cycle++ % list.length], t0 = performance.now();
    let geo = null; V.cutAt = now;
    try { geo = cutOut(scale); } catch (e) { if (++errors > 12) fail('error'); return; }
    if (worker) { post({ id: ++sentN, at: t0, scale, list, geo }); return; }
    let found = null;
    try { found = pick(boxes(detector.detect(canvas)), geo); errors = 0; } catch (e) { if (++errors > 12) fail('error'); return; }
    judge(found, scale, list, performance.now() - t0, now, DUTY, V.slowMs);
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
  judge(pick(m.list, job.geo), job.scale, job.list, m.ms, clockS(), DUTY_OFF, Math.max(V.slowMs, SLOW_OFF));
}
/** What one pass means for `seen`, and when the next one is due. */
function judge(found, scale, list, ms, now, duty, slow) {
  V.ms = ms; V.passes++; passAt = now;
  if (V.passes > 2) { costs.push(ms); if (costs.length > 9) costs.shift(); }          // the first passes compile shaders
  if (costs.length >= 6 && median(costs) > slow) { fail('slow'); return; }
  if (now - lumaAt >= LUMA_GAP) { lumaAt = now; toneAt = now; gauge(canvas, true); }   // not part of the pass's cost
  nextAt = now + Math.min(MAX_GAP, Math.max(MIN_GAP, (ms / 1000) / duty) * (EASE[V.calm] || 1));
  if (found) {
    // Someone cut off by a tight cut is too big for it: the whole-height cut shows all of them, which is what a plate
    // over their head needs. Go back to it, unless it has just failed to find them (a person half behind cover).
    hitAt = now; sinceHit = 0; lastScale = found.cut && scale !== list[0] && now - wideMissAt > 2 ? list[0] : scale; V.seen = true; V.box = found;
  } else {
    if (scale === list[0]) wideMissAt = now;
    if (++sinceHit >= list.length && now - hitAt >= HOLD) { V.seen = false; V.box = null; }
  }
}

function fail(why) { V.state = 'failed'; V.why = why; V.seen = null; V.box = null; unlit(); return 'failed'; }
function reset() { nextAt = 0; passAt = -9; turn = 0; cycle = 0; hitAt = -9; sinceHit = 0; errors = 0; sent = null; wideMissAt = -9; costs.length = 0; V.seen = null; V.box = null; V.passes = 0; unlit(); }
function unlit() { lumaAt = -9; toneAt = -9; light.dark = false; light.run = 0; V.dark = false; V.luma = null; tone.n = 0; tone.luma = NaN; }
/** How bright, and what colour, is the picture? A tiny copy is read back, about once a second: of the cut the detector
 *  has just looked at (`cut`: that is also the too-dark check), or of the camera picture when no detector is looking.
 *  Only the four means and eight column brightnesses are kept; the 64 pixels are overwritten by the next sample and never leave this function. */
function gauge(src, cut) {
  try {
    if (!meter) { meter = document.createElement('canvas'); meter.width = meter.height = LUMA_N; meterCtx = meter.getContext('2d', { alpha: false, willReadFrequently: true }); }
    meterCtx.drawImage(src, 0, 0, LUMA_N, LUMA_N);
    const n = tone.n, px = meterCtx.getImageData(0, 0, LUMA_N, LUMA_N).data, luma = meanColor(px, tone).luma;
    colsOn = !cut; if (colsOn) for (let x = 0; x < 8; x++) { let v = 0; for (let y = 0; y < 6; y++) { const i = (y * 8 + x) * 4; v += Math.pow((0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255, 2.2); } cols[x] = v / 6; }      // not the lowest rows: the floor
    if (luma >= 0) { tone.n = n + 1; if (cut) { V.luma = luma; V.dark = darkStep(light, luma).dark; } }
    else tone.n = 0;
  } catch (e) { tone.n = 0; tone.luma = NaN; /* a picture that cannot be read back: brightness stays unknown */ }
}
function median(a) { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; }

/** The cuts to look at, as fractions of the visible (unzoomed) picture height. */
function scales(zoom) { return zoom >= 1.4 ? [WIDE, TIGHT, Math.max(0.12, TIGHT / zoom)] : [WIDE, TIGHT]; }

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
    baseOptions: { modelAssetPath: MODEL, delegate }, runningMode: 'IMAGE', scoreThreshold: SCORE, categoryAllowlist: ['person'], maxResults: 4,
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

/** Cut a square around the crosshair out of the camera picture into `canvas`. -> its side as it lies on the stage, px. */
function cutOut(scale) {
  const vw = video.videoWidth, vh = video.videoHeight, W = window.innerWidth || 1, H = window.innerHeight || 1;
  const cover = Math.max(W / vw, H / vh);                              // #cam fills the viewport (object-fit: cover)
  const side = Math.min(vw, vh, (scale * View.h) / cover);             // the cut, in camera pixels (before any zoom)
  const sx = (vw - side) / 2, sy = (vh - side) / 2;
  if (View.rot) ctx2d.setTransform(0, -1, 1, 0, 0, N); else ctx2d.setTransform(1, 0, 0, 1, 0, 0);
  ctx2d.drawImage(video, sx, sy, side, side, 0, 0, N, N);
  return side * cover;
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
/** Who of them is in the sights (stage px), or null. geo: the side of the cut on the stage. */
function pick(list, geo) {
  let best = null; V.last.length = 0;
  for (const b of list) {
    V.last.push(b);
    const mx = 0.12 * b.w + 0.03, my = 0.06 * b.h + 0.03;              // a little slack for a shaky hand
    if (0.5 > b.x - mx && 0.5 < b.x + b.w + mx && 0.5 > b.y - my && 0.5 < b.y + b.h + my && b.score > (best ? best.score : 0)) best = b;
  }
  if (!best) return null;
  const px = geo * pageZoom;                                           // the cut as it appears on the stage, px
  const cut = best.y < EDGE || best.x < EDGE || best.x + best.w > 1 - EDGE;
  return { x: View.w / 2 + (best.x - 0.5) * px, y: View.h / 2 + (best.y - 0.5) * px, w: best.w * px, h: best.h * px, score: best.score, cut };
}

export { V as Vision };
