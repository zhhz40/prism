// Person detector for real-world tags: "is somebody in my sights right now?". This is what makes a real wall work as
// cover — if the camera cannot see a person where the phone points, the trigger does nothing.
// Runs on the phone (MediaPipe object detector, ~7 MB, fetched on first use). No picture ever leaves the device.
//
//   Vision.start(video)        begin looking at the camera <video>; resolves to the state ('on' | 'failed')
//   Vision.update(now, zoom, aim)   call every frame (now = seconds, zoom = how much the page magnifies the camera picture, >= 1)
//                              aim: where the phone points and what it may expect, one object the caller keeps up to date:
//                              {yaw, pitch, roll} degrees, of the camera frame on the screen; tan = tangent of half the
//                              width of the camera picture (with what the lens itself magnifies); near, far = how far away
//                              the people to tag are, metres, as GPS knows it (far 0 = not known); usual = as far as people stand where nobody knows it, in a Room (0 or left out: anywhere); shot = `now` of the last pull of the trigger: with
//                              nobody in the sights it is worth a look at once; folk = how many real people play besides me (left out: not known). Without it: a phone held still, 66 degrees wide.
//   Vision.stop()              stop looking (the loaded model is kept for the next match)
//   Vision.state               'off' | 'loading' | 'on' | 'failed'
//   Vision.why                 '' or why it failed: 'load' (could not fetch or start) | 'slow' (phone too slow) | 'error'
//   Vision.seen                true: a person is in the sights | false: nobody is | null: not known (yet)
//   Vision.box                 the person in the sights as {x, y, w, h, score, cut, m} in stage px, where they are now, or null;
//                              a new object every pass. cut: the top or a side of the box lies on the edge of what the pass
//                              looked at, so the head or the middle of the person is not where the box says (SPEC 13.10).
//                              m: how far away a standing person of that size is, metres; 0 = cannot tell (cut off). And:
//                              body {x, y, w, h}: where the WHOLE body is on the stage at this moment, hair to shoes, also where the edge of the
//                              picture cuts it off (then it reaches beyond the glass). One object, moved every frame: it goes with the phone and with
//                              the person, and glides to where the next look shows them. By day it never reaches behind a wall that hides a part of them.
//                              away: how far away they are, metres, always a number: a good guess where m is 0. id: the same number as long as it is
//                              the same person without a break. span: how wide the looks saw them, metres per metre away (a tangent); cut off at the side: at least so wide
//   Vision.found               the last person a look showed, in the sights or beside them, or null: {yaw, pitch: the middle of the body as a direction, degrees;
//                              hw, hh: half its width and height, degrees; at: when the picture was taken (`now`); m, part, away, id}. One object. With it a
//                              shot can be judged by the picture of its own moment, which comes back a little later (Client, SPEC 11.2.1)
//   Vision.others              everybody the looks show, whoever is in the sights too (by box.id): crowd.js, one list, the same objects for as long as they are followed.
//                              Between the looks at the crosshair there are some at the whole picture (wide): half of its width is beside the square those take
//   Vision.look                the last look at the crosshair that said something, or null: {at: when its picture was taken (`now`), yaw, pitch, half: half a side of its square, degrees}
//   Vision.dark                true: the picture is too dark for a "nobody" to mean anything (SPEC 13.13)
//   Vision.blind               true: it has been so black for so long that nobody can be seen at all: `seen` is then true or null, never false
//   Vision.tone(video)         the room's light for the renderer (SPEC 13.20): {luma, r, g, b} means of the picture, 0..255,
//                              and n, a count of samples; or null. The same 8 x 8 px sample as the too-dark check, about
//                              once a second; works without the detector. Four numbers are kept, no picture.
//   Vision.grid()              the same sample as it is: 64 coarse dots of the whole picture (RGBA, top row first), or null. The Engine lays them
//                              into its sphere of where the light comes from (render/roomlight.js). Overwritten by the next sample.
//   Vision.grain()             how the camera draws, for what is drawn over its picture to look the same: {noise: deviation of one pixel, 0..1;
//                              sharp: the steepest step of an edge as a share of its height (1 = from one pixel to the next), black: the darkest
//                              the picture gets, 0..1; n}. -1: not known. From 8 x 8 px of the picture, pixel for pixel, read beside the sample
//
//   Vision.calm                0 | 1 | 2: the phone is getting warm (set by the Engine): look less often
//   Vision.light()             brightness of the picture, 0..255, or -1 while it is not known
//   Vision.points              true: the looks also say how the people stand, by twelve points of the body (SPEC 11.2.4)
//   Vision.cutAt               `now` of the update() that last cut a picture out: other work on the camera picture waits a frame (src/room)
//
// Where it runs: in a worker, so a pass never holds up a frame; the page only cuts out the square. There are two of them (finder.js): our own, which needs
// no graphics chip and comes from the game's own address, first on an iPhone, and MediaPipe's, first elsewhere. Whichever it is has to find the person in
// a known picture before it is believed, and again while a match runs and nobody is found (prove()); one that cannot goes, and the other comes (giveUp()).
// Our own one learns a second network once it is up, the points of the body (pose.js, learn()); without it everything goes by the boxes alone.
// A browser that has neither (an old one, a strict embedding page) runs it on the page, as rarely as its cost asks for.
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
import { DEG, angDiff } from '../core/util.js';
import { CUTS, FAINT, SLACK, fits, better, counts, looksTo, partOf, spanNext, rayOut, rayIn, offOf } from './sights.js';
import { BRIEF, CHEST_UP, Crowd, bodyOf, chestAt, going, hairOf, newId } from './crowd.js';
import { Cloth, partsOf, readCloth } from './outfit.js';
import { KNOWN, knows, waysOf } from './finder.js';
import { isApple } from './camera.js';
import { bodyOf as stanceOf, clothOf, isPiece, isSeen, isSomebody, metres, partAt, sticksOut } from './pose.js';
import { makeFiles } from '../room/files.js';

const VER = '0.10.14';
const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@' + VER;
const MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
const N = 320;            // detector input, px (square)
const HOLD = 0.5;         // a sighting stays valid at least this long (seconds): no flicker between passes
const KEEP = 0.4;         // ... and this long after a look somebody it showed beside the crosshair counts when the crosshair comes to them
const CLEAR = 0.5, NOTHING = 0.1;      // how sure a look was of them, and is of anything in their place now, when one empty look is enough (gone)
const LEFT = 0.25;        // the crosshair has been off them for this long: the next look that finds nobody ends the sighting
const RUN = 6;            // metres per second: how fast they may have moved since the look, before that counts as "off them"
const AGAIN = 2;          // a faint find counts when one of this many looks before it showed the same in the same place (two: every other one may be at the other cut)
const HALF = 1;           // seconds: such a second look comes at once, but not more often than this
const AGAIN_S = 3;        // ... at most this long (seconds) before it
const BLIND = 1.2;        // somebody right in front of me, and a scope that shows nothing but their shirt: "nobody" means nothing for this long
const CLOTH = 2.5;        // ... that is, when they are this many times as tall as the picture
const GLANCE = 4;         // while GPS knows the distance, every so many looks one is at a cut for other distances
const STALE = 2.5;        // no pass for this long = unknown (page hidden, camera stalled)
const HURRY = 0.6;        // a trigger pulled at nobody asks for a look at once, but not again for this long (seconds)
const SWUNG = 12, REST = 40;       // degrees from where the last look was, and degrees a second: the phone has been swung round and comes to rest, which asks for a look at once too
const MIN_GAP = 0.085;    // never look more often than this (seconds)
const MAX_GAP = 1.0;      // ... and never less often than this
const DUTY = 0.22;        // share of the main thread the detector may take
const DUTY_OFF = 0.5;     // ... and of the worker
const DUTY_MARK = 1, SLOW_PASS = 150;      // ... while somebody carries a mark, on a phone whose looks take this long (ms) and that is not warm: or the mark would stand for more than a second where nobody is
const EASE = [1, 1.6, 2.4];   // how much longer the gaps get on a warm phone
const WALK_ON = 1.1;      // somebody who walks goes on walking for this long (seconds) without a look: a slow phone's next one is no later
const GLIDE = 14;         // how fast the body on the glass comes to where a new look shows it, a second
const SLOW_OFF = 420;     // a worker's pass may take this long: older than that, a sighting says little
const BODIES = 2, CLOSE_LOOKS = 6;      // of so many people a look asks how they stand, those nearest to the crosshair (pose.js): one each is a third of the look itself; so many looks say whether this phone has the time for it
const LOST_MS = 5000, CHOKED = 3;     // a worker that says nothing for this long is gone; more looks than this in a row without an answer and one that was given two networks has no memory left (giveUp)
const BEHIND = 0.12, AHEAD = 0.06;      // seconds: a camera's picture is up to this much older than what the phone says about its own turn at the same moment, or so much newer (sensors that speak 30 times a second)
const LOAD_MS = 15000, FIRST_MS = 5000;     // V.warming: at most this long while it loads, and once it is there or asked for its first look
const SLOW_MS = 170;      // a phone whose passes cost more than this cannot keep the game smooth: give up
const SCORE = FAINT;      // finds under this never leave the detector; what counts in which cut: sights.js
const DASH = 4;           // metres per second: faster than this past me is believed when a second look shows it too
const WALK_MIN = 0.5;     // metres per second: slower than this nobody walks, the box only breathes
const EDGE = 0.02;        // a box this close to the edge of the cut (share of its side) is cut off there
const WIDE_GAP = 0.25;    // seconds from one look at the whole picture to the next, at the least: for somebody beside the square who is out and carries a mark
const WIDE_ALL = 0.5, WIDE_SLOW = 1, WIDE_SPARE = 1.8, WIDE_MS = 120, EACH_MS = 80;      // ... for everybody else; on a warm phone, and on one whose looks take longer than WIDE_MS once it has somebody; and while all who play stand in the square (one of them may be a stranger)
const POST = 0.01;        // ... and what it takes beside its own time to go to the worker and back
const LUMA_GAP = 1;       // seconds between two looks at how bright the picture is
const LUMA_N = 8;         // ... on a copy of the cut this many px a side
const DARK = 38;          // mean brightness (0..255) under which the detector cannot be trusted
const LIGHT = 52;         // ... and over which it can again
const BLACK = 6, BLACK_FOR = 20;   // under this even eight pictures laid over each other show one near person in three; seconds of nothing else before that is believed: a hand over the lens is no night, in a dark street neither
const VOID = 2;           // under this there is nothing left to lift: a brighter picture shows only the steps of the camera's own numbers, and they look like people
const DUSK = 70;          // under this the place itself is dim, and a tight cut that is DARK shows noise; by day it shows a hedge or a dark coat
const TONE_WAIT = 1.5;    // the renderer's light waits this much longer for the detector's own sample before taking one

/** The worker: loads the same library, times one pass on the graphics chip and one on the processor, keeps the quicker. */
const WORKER = `
let det = null, how = '';
const make = async (m) => {
  const v = await import(m.lib + '/vision_bundle.mjs'), files = await v.FilesetResolver.forVisionTasks(m.lib + '/wasm');
  const blank = m.known || new OffscreenCanvas(m.n, m.n); if (!m.known) blank.getContext('2d').fillRect(0, 0, m.n, m.n);
  const k = m.is, knows = (r) => !m.known || r.detections.some((d) => { const b = d.boundingBox, x = b.originX / m.n, y = b.originY / m.n, w = b.width / m.n, h = b.height / m.n,
    c = Math.max(0, Math.min(x + w, k.x + k.w) - Math.max(x, k.x)) * Math.max(0, Math.min(y + h, k.y + k.h) - Math.max(y, k.y)); return d.categories[0].score >= k.sure && c / (w * h + k.w * k.h - c) > 0.5; });
  const one = async (delegate) => {
    let d = null;
    try {
      d = await v.ObjectDetector.createFromOptions(files, { baseOptions: { modelAssetPath: m.model, delegate }, canvas: new OffscreenCanvas(1, 1), runningMode: 'IMAGE', scoreThreshold: m.score, categoryAllowlist: ['person'], maxResults: 10 });
      d.detect(blank); d.detect(blank); const t = performance.now(); if (!knows(d.detect(blank))) throw new Error('wrong answer'); return { d, ms: performance.now() - t, delegate };
    } catch (e) { try { if (d) d.close(); } catch (x) { } return null; }
  };
  const gpu = await one('GPU'), cpu = gpu && gpu.ms <= 70 ? null : await one('CPU');
  if (!gpu && !cpu) throw new Error('no detector');
  const best = gpu && (!cpu || gpu.ms <= cpu.ms) ? gpu : cpu, other = best === gpu ? cpu : gpu;
  if (other) try { other.d.close(); } catch (e) { }
  if (m.known) m.known.close(); det = best.d; how = best.delegate;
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
let nextAt = 0, hurryAt = -9, passAt = -9, turn = 0, cycle = 0, hitAt = -9, sinceHit = 0, errors = 0, looked = 0, leftAt = -1, ask = -1;      // ask: the cut the last look asks for; looked: bits, the cuts that have had their look since the last sighting
let worker = null, sent = null, sentN = 0, pageZoom = 1;     // sent: the pass the worker is busy with { id, at, t, i, geo, aim }
const HERE = { yaw: 0, pitch: 0, roll: 0, tan: Math.tan(33 * Math.PI / 180), near: 0, far: 0 };
let aim = HERE, renew = false;                               // renew: a look has come in between two frames: its box is laid on the picture of the next one
/** The last person a look showed: when, in which cut (i), in which direction of the world, half their width and height (tangents). */
const K = { on: false, at: -9, d: [0, 0, -1], c: [0, 0, -1], hw: 0, hh: 0, score: 0, cut: false, share: 0.3, shown: 0, size: 0, toldAt: -9, told: false, next: 0, i: 0, tan: 0, up: 0, down: 0, side: 0, away: 0, wide: 0, over: 0, known: false, span: 0, v: 0, w: 0, id: 0, track: 0, sure: false, body: false, leap: false, lag: [0, 0, 0, 0, 0] };      // up, down, side: from the middle of the box to the ends of the whole body (tangents); away: metres; v: how fast they walk round me, radians a second (w: by the last two looks alone); sure: they were in the sights; body: shoulders and hips said that it is somebody; leap: whoever that look showed was somewhere else than expected; lag: spun() at that look
/** The body as it is drawn: what a new look changes (o) goes in a glide. */
const S = { id: -1, at: -9, d: [0, 0, -1], o: [0, 0, 0], c: [0, 0, -1], q: [0, 0, 0], up: 0, down: 0, side: 0 }, BODY = { x: 0, y: 0, w: 0, h: 0, cx: 0, cy: 0 }, FOUND = { yaw: 0, pitch: 0, hw: 0, hh: 0, at: -9, m: 0, part: 0, away: 0, id: 0, miss: 0, body: BODY, meets }, NOW = [0, 0, -1], MID = [0, 0, -1];
let wideAt = -9, wideMs = 0, swung = false, lookYaw = NaN, restAt = -9, warmAt = 0, first = true;                                  // V.warming: when it began to load, was there, was first asked for a look (ms); first: nobody has asked yet
let calmer = false, tracks = 0, frameAt = 0, clock = 0;      // calmer: K has the place of the look before the last one
const YAWS = new Float64Array(64), YAW_AT = new Float64Array(64).fill(-9); let yawN = 0;      // the directions of the last frames, and when
/** Faint finds of the last looks, waiting for a second one: which look, when, in which direction, half their height (tangent). */
const COUNTED = [];      // the boxes of this look that count so far, the surest first (pick)
const HINTS = Array.from({ length: 12 }, () => ({ look: 0, at: -9, d: [0, 0, -1], hh: 0, body: false })); let hintN = 0, nth = 0;      // nth: the looks at the crosshair are counted; those at the whole picture come in between and are none of them. body: that look saw their shoulders and hips
let half = false, halfAt = -9;                               // half: this look showed somebody faint who has shoulders and hips, and the next one tells whether they count; halfAt: when one came for that
let wanted = false, vainAt = -9;                             // wanted: `ask` is for somebody who stands in the tight cut and is too tall for it (A: where); vainAt: when such a look last showed nobody
const A = { d: [0, 0, -1], hw: 0, hh: 0 };
const missAt = CUTS.map(() => -9), FIT = [0, 0], Q = [0, 0, 0], RAY = [0, 0, -1], NEW = [0, 0, -1];
let meter = null, meterCtx = null, lumaAt = -9, toneAt = -9, darkAt = -9, litAt = 0, closeAt = -9, close = NaN;     // close: brightness of the last tight cut, only for what counts in there
const costs = [], stiff = [], light = { dark: false, run: 0 }, GREY = new Uint8Array(64);
let shade = Infinity;                                        // V.luma without the lamps in it (unlamped): how the pictures are taken goes by it; Infinity: not known
const tone = { luma: NaN, r: 0, g: 0, b: 0, n: 0 };       // the last sample; n = 0: none yet
const cols = new Float32Array(8); let colsOn = false;     // the same sample, left to right: eight brightnesses (0..1, linear), of the whole picture only
const GRID = new Uint8ClampedArray(256), TIGHT = new Uint8ClampedArray(256), PATCH = new Float32Array(64), DIFF = new Float32Array(96);   // the sample itself, and a patch of the picture pixel for pixel (brightness only)
const GRAIN = { noise: -1, sharp: -1, black: -1, n: 0 }, KEPT = 8, NOISES = new Float32Array(KEPT), EDGES = new Float32Array(KEPT), DARKS = new Float32Array(KEPT), SORT = new Float32Array(KEPT);
const LOOK = { at: -9, yaw: 0, pitch: 0, half: 0 };
const SPOTS = [[0.5, 0.5], [0.3, 0.42], [0.7, 0.58], [0.42, 0.7], [0.58, 0.3], [0.2, 0.6], [0.8, 0.4]];   // where the patch is taken, as shares of the picture: another place every second
let grainN = 0, noiseN = 0, edgeN = 0;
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
  state: 'off', why: '', seen: null, box: null, found: null, others: Crowd.list, look: null,
  dark: false,        // too dark to see people (SPEC 13.13)
  blind: false,       // ... and so black for so long that nobody can be seen at all
  luma: null,         // mean brightness of the last sampled cut, 0..255 (about once a second), or null
  ms: 0,              // cost of the last pass, milliseconds, without the points of the body
  poseMs: 0,          // ... and what those took
  passes: 0,          // passes run since start()
  delegate: '',       // 'GPU' | 'CPU' | 'OWN' (the processor too, without any graphics chip)
  where: '',          // 'worker' | 'page'
  way: '',            // 'own' | 'gl' | 'page' (finder.js)
  ways: null,         // tests: the ways to try, instead of those of this phone
  cutAt: -9,
  calm: 0,            // 0 | 1 | 2 (the Engine's governor): a warm phone looks less often
  get points() { return stance === 'on'; },
  light() { return tone.n > 0 ? tone.luma : -1; },
  grid() { return tone.n > 0 && colsOn ? GRID : null; },
  grain() { return GRAIN.n > 0 ? GRAIN : null; },
  /** It is being loaded, or its first looks still make its shaders: frames are lost meanwhile, and that is nobody else's fault. Never for long: the line may be
   *  slow, and where nobody of the other side is a person no look is ever asked for. */
  get warming() { const t = performance.now() - warmAt; return V.state === 'loading' ? t < LOAD_MS : V.state === 'on' && V.passes < 3 && t < FIRST_MS; },
  slowMs: SLOW_MS,    // tests may raise this on a machine without a real GPU
  bodyMs: WIDE_MS,    // ... and this: looks that take longer ask nobody how they stand
  force: null,        // tests: true / false overrides `seen`
  last: [],           // tests: detections of the last pass, cut-relative 0..1 {x, y, w, h, score}

  async start(el) {
    video = el || video;
    if (V.state === 'on') return 'on';
    if (V.state === 'failed') { if (V.why === 'slow') return 'failed'; falls.clear(); }   // this phone cannot afford it: do not try again. Otherwise every way gets another chance
    V.state = 'loading'; V.why = '';
    warmAt = performance.now();
    if (loading) return loading;                                     // stopped and wanted again before it was there: the same load answers both
    loading = boot().then(() => { V.state = video ? 'on' : 'off'; reset(); if (worker && stance === 'late') standing(worker); return V.state; }, () => fail('load'));   // nobody wants it any more: 'off', and the next start() finds it loaded
    const out = await loading; loading = null; return out;
  },

  stop() { video = null; Crowd.clear(); V.seen = null; V.box = null; V.found = null; unlit(); if (V.state === 'on' || V.state === 'loading') V.state = 'off'; },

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
    if (V.state !== 'on' || !(detector || worker) || !video) { if (V.seen !== null) { V.seen = null; V.box = null; V.found = null; } return; }
    if (V.seen !== null && !fresh(V.seen, now - passAt, !!sent)) { V.seen = null; V.box = null; V.found = null; sinceHit = 0; looked = 0; }   // no fresh look: unknown
    pageZoom = zoom > 1 ? zoom : 1; aim = where || HERE; clock = now; YAWS[yawN & 63] = aim.yaw; YAW_AT[yawN++ & 63] = now;
    if (renew) { renew = false; if (V.seen === true) V.box = boxNow(); }
    follow(now); if (K.on) bodyNow(now, now - frameAt); Crowd.move(now, now - frameAt, aim, pageZoom, V.seen === true && K.on ? K : null, S); frameAt = now;
    if (stance === 'here' && !sent) learn();
    if (sent && performance.now() - sent.at > LOST_MS) { sent = null; if (++errors > 3) { giveUp('error', true); return; } }
    if (now < nextAt && worker && V.seen !== true && aim.shot > passAt && aim.shot > hurryAt && now - passAt >= MIN_GAP) { hurryAt = aim.shot + HURRY; nextAt = now; }
    swung = Math.abs(angDiff(aim.yaw, lookYaw)) > SWUNG; if (swung && !sent && now < nextAt && worker && V.seen !== true && now - restAt >= HURRY && Math.abs(spun(now, now - 0.06)) < REST * 0.06) { restAt = nextAt = now; }
    if (document.hidden || video.readyState < 2 || !video.videoWidth) return;
    const film = Math.min(FRAME, Math.max(FRAME / 2, aim.gap || FRAME)), dim = shade < DIM && V.luma >= VOID ? (shade < NIGHT || film < 0.75 * FRAME ? RING.length : RING.length / 2) : 0;
    if (dim && now >= nextAt - dim * film) try { gather(now, film); } catch (e) { if (++errors > 12) giveUp('error'); return; }
    if (worker && !sent && now < nextAt && wide(now, dim)) return;
    if (sent || now < nextAt || (dim && plan && laid(now) < dim && now - plan.t < dim * 1.3 * film)) return;
    if (worker && V.seen !== true && now - provedAt > Math.max(aim.shot > provedAt ? DOUBT : PROVE, PROOF_SHARE * V.ms / 1000) && prove(now)) return;
    const job = plan || { t: now, i: 0, geo: 0, tan: aim.tan, lag: [0, 0, 0, 0, 0] }; job.id = ++sentN; job.nth = ++nth; job.at = performance.now(); if (first) { first = false; warmAt = job.at; }
    V.cutAt = now;
    try { if (plan) { plan = null; layOver(job); } else { point(job); cutOut(job); draw(ctx2d, job); raw = canvas; } } catch (e) { if (++errors > 12) giveUp('error'); return; }
    lookYaw = job.yaw; if (worker) { post(job); return; }
    let list = null;
    try { list = boxes(detector.detect(canvas)); errors = 0; } catch (e) { if (++errors > 12) giveUp('error'); return; }
    judge(list, job, performance.now() - job.at, now, DUTY, V.slowMs);
  },
};

/** How long from one look at the whole picture to the next? */
function wideGap(now, side) {
  if (Crowd.asks(now, side) === 1) return WIDE_GAP * (EASE[V.calm] || 1);
  return aim.folk === 0 ? Infinity : aim.folk > 0 && Crowd.inside(side) >= aim.folk ? WIDE_SPARE : V.calm > 0 || (V.ms > WIDE_MS && Crowd.list.length > 0) ? WIDE_SLOW : WIDE_ALL;
}
/** The looks at the crosshair see the square in the middle. In the pause between two of them, when it is long enough, there is one at the whole width of the picture: the next one at the crosshair does not wait for it. */
function wide(now, dim) {
  if (dim || swung || V.calm > 1 || V.passes < 2 || nextAt - now < Math.max(V.ms, wideMs) / 1000 + POST || now - wideAt < wideGap(now, View.h / 2 * pageZoom)) return false;
  const vw = video.videoWidth, vh = video.videoHeight, cover = Math.max((window.innerWidth || 1) / vw, (window.innerHeight || 1) / vh), side = View.w / cover, w = Math.min(vw, side), h = Math.min(vh, side), job = { t: now, i: 0, geo: View.w, tan: aim.tan, lag: [0, 0, 0, 0, 0], wide: true, bar: (1 - (View.rot ? w : h) / side) / 2 };
  job.id = ++sentN; job.at = performance.now(); wideAt = now; V.cutAt = now; point(job);
  try { ctx2d.setTransform(1, 0, 0, 1, 0, 0); ctx2d.fillRect(0, 0, N, N); if (View.rot) ctx2d.setTransform(0, -1, 1, 0, 0, N); ctx2d.drawImage(video, (vw - w) / 2, (vh - h) / 2, w, h, (1 - w / side) / 2 * N, (1 - h / side) / 2 * N, w / side * N, h / side * N); } catch (e) { return false; }
  post(job); return true;
}
/** ... and what it shows: nobody comes into the sights by it, and nobody leaves them. */
function around(list, job) {
  const g = 2 * job.tan; ahead(job, job.t); Crowd.begin();
  for (const b of list) if (counts(0, b, 1.7 / (b.h * g), aim.near, aim.far, 0)) Crowd.add(b, (b.x + b.w / 2 - 0.5) * g, (0.5 - b.y - b.h / 2) * g, b.w * g / 2, b.h * g / 2, job.bar);
  Crowd.end(job, g / 2, g / 2 * (1 - 2 * job.bar)); if (V.seen === true && K.on) Crowd.paced(K.id, K.v); tops(job, g);
}

const PARTS = new Float64Array(8), LOOKS_LIKE = new Float64Array(11);
/** What do those this look shows wear (outfit.js)? Only with friends about. Eight by six dots are read back, half of them their chest and half their legs; they are painted over at once, and eleven numbers are all that is kept.
 *  Four looks at somebody, then two a second: their light changes as they walk. g: the side of the cut (tangent). Where? A look that asked how they stand goes by their shoulders and hips and by nothing else, and while it shows none (t.bare; where the edge of the look cuts them off nobody knows) no look at the box reads anything either:
 *  a head over a wall looks like all of somebody further away. A look that asked others, or nobody, goes by the box, and by how tall they are as soon as that has been told. */
function tops(job, g) {
  Cloth.night = V.dark;
  for (const t of Crowd.list) {
    if (t.at !== job.t) continue; const b = t.b, asked = !!b.p, cut = (b.x < EDGE) !== (b.x + b.w > 1 - EDGE); if (asked) { clothOf(b.p, b.o, b, PARTS); if (!cut || PARTS[3]) t.bare = !PARTS[3]; } if (t.bare || !Cloth.due(t.id, job.t)) continue;
    const w = 2 * t.hw / g, h = 2 * t.hh / g, x = 0.5 + t.lu / g - w / 2, up = (!asked && t.told ? hairOf(t, job) : t.up) / g, tall = t.told ? metres(t.away, g) : 0, c = asked ? PARTS : partsOf(x, 0.5 - t.lv / g - h / 2, w, h, up, tall ? tall - up : t.down / g, !tall && t.part > 0, PARTS);
    if (!(c[2] * N >= 3 && c[3] * N >= 4) || (cut && !(asked && isSeen(b.p, 0, b) && isSeen(b.p, 1, b)))) continue;      // too small to have a colour; or the edge of the look cuts through them: the middle of what is left is an arm, or the wall beside it, but between two shoulders is their chest
    const legs = c[7] * N >= 4;
    try { for (let i = 0; i < (legs ? 8 : 4); i += 4) meterCtx.drawImage(canvas, c[i] * N, c[i + 1] * N, c[i + 2] * N, c[i + 3] * N, i, 0, 4, 6); readCloth(meterCtx.getImageData(0, 0, 8, 6).data, legs, LOOKS_LIKE); } catch (e) { return; }
    Cloth.look(t.id, LOOKS_LIKE, legs, job.t); LOOKS_LIKE.fill(0); meterCtx.fillRect(0, 0, 8, 6);
  }
}

/** Of how many people does this look ask how they stand? The answer waits for it, a third of a look for each. Two of them cost a quick phone nothing that a player sees; from EACH_MS on it is one, every other look, as on a warm phone; and where a look
 *  takes longer than WIDE_MS (bodyMs) nobody: a friend who comes back into the picture would be there a tenth of a second later, and shots at them would be lost. The looks at the whole picture are for who is there, and the known picture has nobody to tag. */
function bodies(job) { if (stance !== 'on' || job.wide || job.known || V.ms > V.bodyMs || ((V.calm > 0 || V.ms > EACH_MS) && (resting = !resting))) return 0; return V.ms > EACH_MS ? 1 : BODIES; }
/** Hand the cut to the worker. The answer comes a few frames later (heard()). */
function post(job) {
  sent = job;
  const most = bodies(job); createImageBitmap(canvas).then((pic) => { if (sent === job && worker) worker.postMessage(most ? { id: job.id, n: N, pic, most } : { id: job.id, n: N, pic }, [pic]); else pic.close(); }, () => { if (sent === job) sent = null; if (++errors > 12) giveUp('error'); });
}
function heard(m) {
  const job = sent; if (!job || job.id !== m.id) return;
  sent = null;
  if (V.state !== 'on' || V.force !== null) return;
  if (job.known) { proved(knows(m.list), clockS()); return; }
  if (!m.list) { if (++errors > (worker.taught ? CHOKED : 12)) giveUp('error'); return; }
  errors = 0; if (m.list.some((b) => b.score >= 0.5)) proved(true, clockS());
  if (job.wide) { wideMs = m.ms; around(m.list, job); return; }
  const slow = Math.max(V.slowMs, SLOW_OFF), extra = m.pose || 0;
  if (extra > 0) { V.poseMs = extra; stiff.push(m.ms); if (stiff.length > 9) stiff.shift(); if (stiff.length >= CLOSE_LOOKS && median(stiff) > slow) stance = 'no'; }      // both together are too much for this phone: then the finder alone, as before
  judge(m.list, job, m.ms - extra, clockS(), DUTY_OFF, slow, extra);
}
/** What one pass means for `seen`, and when the next one is due. extra: what the points of the body took on top of it (ms); half of that comes out of the pause, all of it where looks are rare already: so two people make them rarer by a tenth, and one on a slow phone not at all. */
function judge(list, job, ms, now, duty, slow, extra = 0) {
  V.ms = ms; V.passes++; passAt = now;
  if (V.passes > 2) { costs.push(ms); if (costs.length > 9) costs.shift(); }          // the first passes compile shaders
  if (costs.length >= 6 && median(costs) > slow) { giveUp('slow'); return; }
  // How bright is it? Not part of the pass's cost. The light of the place is that of the whole view: a tight cut may show nothing but a dark coat.
  if (job.i === 0) { if (now - lumaAt >= LUMA_GAP) { lumaAt = now; toneAt = now; gauge(raw, true); } }
  else if (now - closeAt >= LUMA_GAP) { closeAt = now; try { const px = sample(raw, false, TIGHT); close = unlamped(px, meanLuma(px)); } catch (e) { close = NaN; } }
  nextAt = now + Math.min(MAX_GAP, Math.max(MIN_GAP, (ms / 1000) / duty) * (EASE[V.calm] || 1)) - extra / (ms > WIDE_MS ? 1000 : 2000);
  // A look that only asks, and the answer that sends us back, are half a look each: the next one follows at once where that costs no frame,
  // but not again and again along a hedge (`lately`: a wider look has shown nobody a moment ago).
  const lately = now - vainAt < 2, soon = worker && !lately ? now + MIN_GAP * (EASE[V.calm] || 1) : nextAt, found = pick(list, job);
  if (worker && ms > SLOW_PASS && V.calm === 0 && Crowd.asks(now, View.h / 2 * pageZoom) === 2) nextAt = Math.min(nextAt, now + ms / 1000 / DUTY_MARK);
  if (found === null) { nextAt = soon; return; }                      // this look says nothing: the wider cut is asked, next
  if (half && !found && worker) { halfAt = now; nextAt = Math.min(nextAt, now + MIN_GAP * (EASE[V.calm] || 1)); }      // somebody faint, whom a second look has to show: the same cut, and at once
  LOOK.at = job.t; LOOK.yaw = job.yaw; LOOK.pitch = job.pitch; LOOK.half = Math.atan(job.geo * job.tan / View.w) / DEG; V.look = LOOK;
  if (found) { provedAt = now; flunks = 0; hitAt = now - extra / 1000; sinceHit = 0; looked = 0; leftAt = -1; V.seen = true; V.box = boxNow(); renew = !!worker; return; }      // hitAt: when the finder had them; how they stand came a little later
  if (job.wanted) { vainAt = now; ask = job.i + 1; nextAt = soon; }                  // the wider one does not show them either: back to the tight one, which decides now, there
  if (V.seen === true && leftAt < 0 && now - hitAt < BLIND && 2 * K.hh > CLOTH * job.geo * 2 * job.tan / View.w) return;      // a picture full of cloth
  missAt[job.i] = now; looked |= 1 << job.i; if (!job.wanted || lately || K.i === job.i) sinceHit++;      // an asked look counts when it is the second one of its kind, or a hedge I search along would hold them for ever, and when it is the cut that showed them
  // Nobody. After a sighting two looks must say so, half a second after it, or one that is certain (gone); at once when the phone has
  // turned away from them. Before one, every cut has to have had its look.
  if (K.on && K.at !== job.t) { rayIn(job, K.d, Q); if (Q[2] > 0 && Math.abs(Q[0]) < job.geo * job.tan / View.w) FOUND.miss++; }      // this look had their place in it, and they are not there
  if (V.seen === true ? (sinceHit >= 2 && now - hitAt >= HOLD) || K.at === job.t || (leftAt < 0 && gone(list, job, now)) || (leftAt >= 0 && job.t >= leftAt && now - leftAt >= LEFT) : looked === (1 << CUTS.length) - 1 || (sinceHit >= 2 && shade < NIGHT)) { V.seen = V.blind ? null : false; V.box = null; }
}
/** One look that shows it is enough: half a second has passed and nothing at all is left in the place where this very cut showed them clearly. (Or, in judge, it
 *  shows them beside the crosshair, or somebody else there and nobody where they were: what stands on whoever I was on must not go over to that one.) A slow phone looks every 0.8 s: the second look is a long time for who has stepped behind a wall.
 *  A look that shows nobody needs no points of a body and is there that much sooner (0.03). */
function gone(list, job, now) {
  if (now - hitAt < HOLD - (stance === 'on' ? 0.03 : 0) || K.i !== job.i || K.tan !== job.tan || K.score < CLEAR) return false;
  rayIn(job, kNow(job.t, NOW), Q); const g = job.geo * 2 * job.tan / View.w; if (!(Q[2] > 0) || Math.abs(Q[0]) >= g / 2) return false;
  for (const b of list) if (b.score >= NOTHING && Math.abs((b.x + b.w / 2 - 0.5) * g - Q[0]) < K.side + b.w * g / 2) return false;
  return true;
}
/** Which cut is next? After a sighting the one that fits them (two looks of three); else those that fit the distance GPS
 *  knows, and those that have not had their look yet. */
function choose(now, whole, f) {
  const n = CUTS.length;
  if (ask >= 0) { const i = ask; ask = -1; return i; }
  // they were tall in the scope and are small without it, or have walked away: the whole height alone does not make them "nobody"
  if (V.seen === true && leftAt < 0 && K.on && sinceHit === 1 && looked === 1 && 2 * K.hh * f < CUTS[1] * whole) return 1;
  if (V.seen === true && leftAt < 0 && K.on && now - K.at < Math.max(1.5, V.ms / 100) && sinceHit < 2 && turn++ % 3 !== 2) return K.next;      // three looks of a slow phone: they are half idle
  fits(aim.near, aim.far || aim.usual || 0, f, whole, FIT);
  const first = FIT[0], many = FIT[1] - first + 1; cycle++;
  if (swung && V.seen !== true) { cycle = 2; return first; }      // after a swing: the widest of those, and the next look goes to the other one
  if (shade < NIGHT) return cycle % GLANCE ? 0 : n - 1;      // that dark, nobody far away is to be seen
  if (V.seen === null) for (let k = 0; k < n; k++) { const i = (first + k) % n; if (!(looked >> i & 1)) return i; }
  if (many === n) return cycle % n;
  if (cycle % GLANCE !== 0) return first + cycle % GLANCE % many;
  return (FIT[1] + 1 + (cycle / GLANCE) % (n - many)) % n;
}
/** Where the person in K is at `now`: they go on walking between two looks. -> out, a direction of the world. */
const kNow = (now, out, on = WALK_ON) => going(K, K.d, now, out, on);
/** How far (tangent) the crosshair is outside the whole body of the person in K; Q = where their middle is in the picture. */
function offBody(now) {
  rayIn(aim, kNow(now, NOW), Q); if (!(Q[2] > 0)) return 9;
  const h = (K.up + K.down) / 2; return offOf(Q[0], Q[1] + (K.up - K.down) / 2, K.side, h);
}
/** Every frame: does the crosshair come to somebody the last look showed, or leave the one it was on? */
function follow(now) {
  if (!K.on) return;
  const age = now - K.at, off = offBody(now), slack = slackOf(aim.tan);
  if (V.seen === true) { if (off <= slack * 2 + Math.min(0.6, RUN * age * K.hh / 0.85)) leftAt = -1; else if (leftAt < 0) leftAt = now; }
  else if (off <= slack && age <= KEEP) { V.seen = true; V.box = boxNow(); hitAt = K.at; sinceHit = 0; looked = 0; leftAt = -1; }
}
/** How the person in K stood when a look last asked: the points, the box they belong to, where that look was taken, the side of its cut (tangent); all: the points show everything that is in the box. */
const FORM = { at: -9, track: -1, p: null, b: null, o: null, g: 1, loose: 0, all: false, pose: { yaw: 0, pitch: 0, roll: 0 } }, MEETS = { part: '', off: 0, beside: false, other: false };
const LIMBS = [2, 3, 4, 5, 8, 9, 10, 11], STAYS = [0, WALK_ON];
const ROOM = 0.6, LOOSE = 0.2, UNTOLD = 0.25, STIR = 0.5, LEAP = 3, FORM_FOR = 0.7, TORSO_M = 0.51;      // lengths of a torso round a body that count as the body: 30 cm; so much more when an arm or a leg is not seen; a box that reaches further than this beyond the points holds something they do not show; metres a second they may have moved besides walking, and metres for each second squared: somebody who stood and jumps aside; seconds after which nobody knows any more; metres
/** Does a shot in this direction (degrees) at the moment t meet the body of the person in this sighting (`this`: V.box, V.found), or the empty corner of their box -> { part: 'head' | 'torso' | 'arms' | 'legs', off: how far beside it, in lengths of their torso,
 *  beside: it meets nobody, for certain; other: nothing of them is there, but somebody else stands in that place, and the next look will have them in the sights }; null: nobody knows, and the box counts. What is refused here has to be empty beyond doubt: by 30 cm, and by as much more as they may have moved since, as the shot is wide (`more`, metres) and as an arm that nobody has seen may reach; and it lies in
 *  their box, where that look had them and where they are if they walk on: outside it the finder has the last word. Where the points do not fill the box nothing is refused at all: a leg that they have not found is a leg; nor where somebody else stands there. */
function meets(yaw, pitch, t, more = 0) {
  const age = Math.abs(t - FORM.at); if (!K.on || !this || K.id !== this.id || FORM.track !== K.track || age > FORM_FOR || V.state !== 'on') return null;
  const c = Math.cos(pitch * DEG); RAY[0] = Math.sin(yaw * DEG) * c; RAY[1] = Math.sin(pitch * DEG); RAY[2] = -Math.cos(yaw * DEG) * c; rayIn(FORM.pose, RAY, Q); if (!(Q[2] > 0)) return null;
  const x = Q[0], y = Q[1], o = FORM.o, g = FORM.g, b = FORM.b, room = ROOM + FORM.loose + ((STIR + Math.max(Math.abs(K.v), Math.abs(K.w)) * K.away) * age + LEAP * age * age + more) / TORSO_M; let empty = FORM.all;
  for (const on of STAYS) {      // from their chest, where it was and as it goes on walking, to the place of the shot
    rayIn(FORM.pose, going(K, K.c, t, NOW, on), Q); if (!(Q[2] > 0)) return null;
    const u = CHEST_UP * o.sx + (1 - CHEST_UP) * o.hx + (x - Q[0]) / g, v = CHEST_UP * o.sy + (1 - CHEST_UP) * o.hy - (y - Q[1]) / g; partAt(FORM.p, o, b, u, v, MEETS); MEETS.off /= o.torso;
    empty = empty && MEETS.off > room && u > b.x && u < b.x + b.w && v > b.y && v < b.y + b.h;
  }
  MEETS.other = empty && Crowd.there(RAY, t, K.id); MEETS.beside = empty && !MEETS.other; return MEETS;
}
/** The whole body on the stage, every frame: the same object moves. */
function bodyNow(now, dt) {
  const on = Crowd.marked(K.id, now) ? BRIEF : WALK_ON; kNow(now, NOW, on); going(K, K.c, now, MID, on); const same = S.id === K.track, e = same ? 1 - Math.exp(-GLIDE * Math.max(0, dt)) : 1, look = same && S.at !== K.at; S.id = K.track; S.at = K.at;
  for (let i = 0; i < 3; i++) { S.o[i] = same ? (look ? S.d[i] - NOW[i] : S.o[i]) * (1 - e) : 0; S.d[i] = NOW[i] + S.o[i]; S.q[i] = same ? (look ? S.c[i] - MID[i] : S.q[i]) * (1 - e) : 0; S.c[i] = MID[i] + S.q[i]; }
  S.up += (K.up - S.up) * e; S.down += (K.down - S.down) * e; S.side += (K.side - S.side) * e;
  rayIn(aim, S.d, Q); const g = View.w / 2 / aim.tan * pageZoom, back = angDiff(Math.atan2(S.d[0], -S.d[2]) / DEG, aim.yaw) < 0 ? -1e5 : 1e5;      // behind me: on no place of the glass, and on the side where they are
  BODY.w = 2 * S.side * g; BODY.h = (S.up + S.down) * g; BODY.x = View.w / 2 + Q[0] * g - BODY.w / 2 + (Q[2] > 0 ? 0 : back); BODY.y = View.h / 2 - (Q[1] + S.up) * g; rayIn(aim, S.c, Q); BODY.cx = View.w / 2 + Q[0] * g + (Q[2] > 0 ? 0 : back); BODY.cy = View.h / 2 - Q[1] * g;
}
/** The slack of the crosshair as a tangent in a picture `tan` wide (half), so that it is the same on the glass however much is magnified. */
const slackOf = (tan) => 2 * tan * SLACK / pageZoom;
/** The person in K as a box on the stage, with the phone as it points now. */
function boxNow() {
  if (S.id !== K.track) bodyNow(clock, 0);
  rayIn(aim, kNow(clock, NOW), Q);
  const g = View.w / 2 / aim.tan * pageZoom, w = 2 * K.hw * g, h = 2 * K.hh * g;
  return { x: View.w / 2 + Q[0] * g - w / 2, y: View.h / 2 - Q[1] * g - h / 2, w, h, score: K.score, cut: K.cut && !K.told, m: K.told ? K.away : K.cut ? 0 : 0.85 / K.hh, part: K.told ? 0 : partOf(K.hw / K.hh), away: K.away, span: K.span, id: K.id, yaw: Math.atan2(K.d[0], -K.d[2]) / DEG, body: BODY, meets };
}

function fail(why) { V.state = 'failed'; Crowd.clear(); V.why = why; V.seen = null; V.box = null; V.found = null; unlit(); return 'failed'; }
function reset() { yawN = 0; wideAt = -9; wideMs = 0; swung = false; lookYaw = NaN; restAt = -9; Crowd.clear(); YAW_AT.fill(-9); warmAt = performance.now(); first = true; plan = null; for (const r of RING) r.t = -9; nextAt = 0; hurryAt = -9; passAt = -9; turn = 0; cycle = 0; hitAt = -9; sinceHit = 0; errors = 0; sent = null; looked = 0; leftAt = -1; ask = -1; K.on = false; S.id = -1; missAt.fill(-9); wanted = false; vainAt = halfAt = -9; for (const h of HINTS) h.at = -9; costs.length = stiff.length = 0; V.seen = null; V.box = null; V.found = null; V.passes = 0; unlit(); }
function unlit() { lumaAt = -9; toneAt = -9; darkAt = -9; closeAt = -9; close = NaN; light.dark = false; light.run = 0; litAt = clockS(); shade = Infinity; V.dark = V.blind = false; V.luma = null; tone.n = 0; tone.luma = NaN; colsOn = false; GRAIN.n = grainN = noiseN = edgeN = 0; GRAIN.noise = GRAIN.sharp = GRAIN.black = -1; }
/** A tiny copy of a picture, read back: 64 pixels (-> `to`), overwritten by the next one. With `patch` 64 more beside them in the same read:
 *  a spot of the picture pixel for pixel (-> PATCH, brightness only). Returns PATCH when a patch was read, else `to`. */
function sample(src, patch, to = GRID) {
  if (!meter) { meter = document.createElement('canvas'); meter.width = 2 * LUMA_N; meter.height = LUMA_N; meterCtx = meter.getContext('2d', { alpha: false, willReadFrequently: true }); }
  meterCtx.drawImage(src, 0, 0, LUMA_N, LUMA_N);
  const w = src.videoWidth, h = src.videoHeight, side = LUMA_N, at = SPOTS[grainN % SPOTS.length]; patch = !!patch && w > 2 * side && h > 2 * side;
  if (patch) meterCtx.drawImage(src, Math.round((w - side) * at[0]), Math.round((h - side) * at[1]), side, side, LUMA_N, 0, LUMA_N, LUMA_N);
  const d = meterCtx.getImageData(0, 0, 2 * LUMA_N, LUMA_N).data;
  for (let y = 0; y < LUMA_N; y++) for (let x = 0; x < LUMA_N; x++) {
    const i = (y * 2 * LUMA_N + x) * 4, o = (y * LUMA_N + x) * 4, q = i + LUMA_N * 4; to[o] = d[i]; to[o + 1] = d[i + 1]; to[o + 2] = d[i + 2]; to[o + 3] = 255;
    if (patch) PATCH[y * LUMA_N + x] = 0.2126 * d[q] + 0.7152 * d[q + 1] + 0.0722 * d[q + 2];
  }
  return patch ? PATCH : to;
}
const quart = (ring, n, k) => { const m = Math.min(n, KEPT); for (let i = 0; i < m; i++) SORT[i] = ring[i]; const a = SORT.subarray(0, m); a.sort(); return a[Math.min(m - 1, Math.max(0, Math.round(k * (m - 1))))]; };
/** How the camera draws, from one patch p (64 brightnesses 0..255, pixel for pixel) and the darkest of the coarse dots -> GRAIN.
 *  Noise: the middle one of the second differences, which a slope does not move; a patch with a pattern says too much, so of the
 *  last eight patches a low one counts. Sharpness: where an edge runs through, its steepest step over its whole height; a high one counts. */
export function grainStep(p, floor) {
  let n = 0, lo = 255, hi = 0, steep = 0, mean = 0;
  for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
    const i = y * 8 + x, v = p[i]; mean += v / 64; if (v < lo) lo = v; if (v > hi) hi = v;
    if (x > 0 && x < 7) DIFF[n++] = Math.abs(p[i - 1] - 2 * v + p[i + 1]); if (y > 0 && y < 7) DIFF[n++] = Math.abs(p[i - 8] - 2 * v + p[i + 8]);
    if (x < 7) steep = Math.max(steep, Math.abs(p[i + 1] - v)); if (y < 7) steep = Math.max(steep, Math.abs(p[i + 8] - v));
  }
  DIFF.sort(); const sigma = DIFF[48] / 0.6745 / 2.449;
  if (mean > 5 && mean < 246) NOISES[noiseN++ % KEPT] = sigma / 255;       // black and burnt-out spots have no noise left to measure
  if (hi - lo > Math.max(28, 9 * sigma)) EDGES[edgeN++ % KEPT] = steep / (hi - lo);
  DARKS[grainN++ % KEPT] = Math.min(lo, floor >= 0 ? floor : 255) / 255;
  GRAIN.noise = noiseN ? quart(NOISES, noiseN, 0.3) : -1; GRAIN.sharp = edgeN ? quart(EDGES, edgeN, 0.75) : -1; GRAIN.black = quart(DARKS, grainN, 0); GRAIN.n = grainN;
  return GRAIN;
}
/** How bright, and what colour, is the picture? A tiny copy is read back, about once a second: of the whole view the detector
 *  has just looked at (`cut`), or of the camera picture when no detector is looking or it has long looked at tight cuts only; while
 *  there is one, both say whether it is too dark, by the same middle of the picture and never twice within a second.
 *  Only the four means, eight column brightnesses, the 64 coarse dots and three numbers on how the camera draws (grainStep) are kept, all overwritten
 *  by the next sample; nothing of them leaves the page. */
function gauge(src, cut) {
  try {
    const n = tone.n, patch = sample(src, !cut) === PATCH, px = GRID, luma = meanColor(px, tone).luma;
    if (patch) { let lo = 255; for (let i = 0; i < 256; i += 4) lo = Math.min(lo, 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]); grainStep(PATCH, lo); }
    colsOn = !cut; if (colsOn) for (let x = 0; x < 8; x++) { let v = 0; for (let y = 0; y < 6; y++) { const i = (y * 8 + x) * 4; v += Math.pow((0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2]) / 255, 2.2); } cols[x] = v / 6; }      // not the lowest rows: the floor
    if (luma >= 0) { tone.n = n + 1; const t = clockS(); if (cut || V.state === 'on') if (t - darkAt >= 0.8 * LUMA_GAP) { darkAt = t; V.luma = cut ? luma : middle(px); shade = cut ? unlamped(px, luma) : V.luma; V.dark = darkStep(light, V.luma).dark; if (!(V.luma < BLACK)) litAt = t; V.blind = V.luma < BLACK && t - litAt > BLACK_FOR; } }
    else tone.n = 0;
  } catch (e) { tone.n = 0; tone.luma = NaN; /* a picture that cannot be read back: brightness stays unknown */ }
}
/** How bright a dark picture is without the lamp that shines into it (a friend's phone, a street lamp): `mean`, or the median of the sample when a few
 *  bright pixels make the mean. Else the lamp would say that it is bright enough, and whoever holds it stays black. */
function unlamped(px, mean) {
  if (!(mean < DUSK)) return mean;
  for (let i = 0; i < 64; i++) GREY[i] = 0.2126 * px[i * 4] + 0.7152 * px[i * 4 + 1] + 0.0722 * px[i * 4 + 2];
  GREY.sort(); return mean > 1.5 * GREY[32] ? GREY[32] : mean;
}
/** Mean brightness of the middle half of a sample of the whole picture, which is about what the whole-height cut shows. */
function middle(d) {
  let sum = 0;
  for (let i = 0; i < 64; i++) { const k = View.rot ? i >> 3 : i % 8; if (k > 1 && k < 6) sum += 0.2126 * d[i * 4] + 0.7152 * d[i * 4 + 1] + 0.0722 * d[i * 4 + 2]; }
  return sum / 32;
}
function median(a) { const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; }

const PROVE = 8, DOUBT = 3, PROOF_SHARE = 20, FLUNKS = 2, UP_MS = 60000;      // s without anybody before the finder has to show that it works, and when a shot was fired at somebody it does not see; never more than one look in twenty; wrong answers in a row that end it; ms a worker may take to come up, its files included where it brings them itself
const OWN = typeof __ROOM__ === 'undefined' ? null : __ROOM__, FILES = 'prismfind-1', BODY_FILES = 'prismpose-1', falls = new Map();      // the table of the files (build.cjs); their cache; how often a way was given up
let provedAt = -9, flunks = 0, still = null, files = null, changing = false;      // still: the known picture, there or on its way; changing: another way is coming up in the middle of a match
let bodyFiles = null, resting = false, stance = '';      // the points of the body: '' nobody has asked | 'files' on their way | 'here' | 'up' the worker learns them | 'on' | 'late': the line was broken, the next match asks again | 'no': not in this visit. resting: the last look of a warm phone asked nobody
const left = () => (V.ways || waysOf(typeof navigator !== 'undefined' && isApple(navigator.userAgent || '', navigator.maxTouchPoints || 0))).filter((w) => !(falls.get(w) > 1));

/** The known picture, through the same canvas and the same hands as every look -> what a worker can be given, or null where there are no pictures. */
async function known() {
  if (typeof Image !== 'function') return null;
  if (!still) still = new Promise((ok) => { const im = new Image(); im.onload = () => ok(im); im.onerror = () => ok(null); im.src = KNOWN.src; });
  const im = await still; if (!im) return null; ctx2d.setTransform(1, 0, 0, 1, 0, 0); ctx2d.globalAlpha = 1; ctx2d.globalCompositeOperation = 'source-over'; ctx2d.drawImage(im, 0, 0, N, N); still.im = im;
  try { return await createImageBitmap(canvas); } catch (e) { return null; }
}
/** Nobody was found for a while: is that so, or is the finder broken? A graphics chip that has lost its memory says "nobody" for ever. -> true: this look is for that. */
function prove(now) {
  if (!still || !still.im) { provedAt = now; return false; }
  const job = { id: ++sentN, at: performance.now(), t: now, known: true };      // the pictures of a night look (`plan`) go on being gathered meanwhile
  try { ctx2d.setTransform(1, 0, 0, 1, 0, 0); ctx2d.globalAlpha = 1; ctx2d.globalCompositeOperation = 'source-over'; ctx2d.drawImage(still.im, 0, 0, N, N); } catch (e) { provedAt = now; return false; }
  post(job); return true;
}
function proved(yes, now) { if (yes) { provedAt = now; flunks = 0; } else if (++flunks >= FLUNKS) { flunks = 0; giveUp('error'); } }
/** The finder we have is broken or too slow. Until the next one is there nobody knows who is in the sights (`seen` null: GPS decides, as without a finder); only when none is left, or the
 *  other one does not come up either, this phone has none. lost: the worker is gone, which says nothing against its way: that gets a second try. */
function giveUp(why, lost) {
  if (changing) return 'on';
  const choked = !!worker && worker.taught === true && (lost || why === 'error'); stance = choked ? 'no' : stance === 'no' ? 'no' : '';      // a worker that is gone, or broken, and was given two networks, maybe more than this phone has memory for: the next one has the finder alone, and that was no fault of the finder
  if (!choked) falls.set(V.way, lost ? (falls.get(V.way) || 0) + 1 : 9); if (worker) { try { worker.terminate(); } catch (e) { /* gone */ } } worker = null; sent = null; detector = null;
  errors = 0; costs.length = 0; V.seen = null; V.box = null; V.found = null; Crowd.clear();
  if (!left().length) return fail(why);
  changing = true; const over = (ok) => { changing = false; if (V.state === 'on' && !ok) fail(why); else if (ok) { provedAt = clockS(); nextAt = 0; } };
  workers().then(over, () => over(false)); return 'on';
}

/** The files of our own finder, brought to this phone if they are not there yet -> the text of its worker, or null. */
async function ownRun() {
  const has = (n) => typeof self !== 'undefined' && n in self; if (!OWN || !OWN.find || !has('caches') || !has('crypto') || !self.crypto.subtle || !has('DecompressionStream')) return null;
  if (!files) files = makeFiles({ table: OWN, caches: self.caches, subtle: self.crypto.subtle, base: home(), cache: FILES, notice: 'room-notice.txt' });
  const r = await files.get('find'); return r.ok ? files.take('find', 'run') : null;
}
const home = () => new URL('.', location.href.split(/[?#]/)[0]).href;
/** Bring the worker of this way up; resolves to true when it has found the person in the known picture and is ready to look. */
function hire(way) {
  return new Promise((done) => {
    let w = null, late = 0;
    const no = () => { clearTimeout(late); try { if (w) w.terminate(); } catch (e) { /* gone */ } if (worker === w) worker = null; done(false); };
    const go = (run, first) => {
      const url = URL.createObjectURL(new Blob([run], { type: 'text/javascript' }));
      w = new Worker(url); URL.revokeObjectURL(url); late = setTimeout(no, UP_MS);
      w.onerror = (e) => { if (worker === w) { sent = null; if (V.state === 'on') giveUp('error', true); else worker = null; return; } no(e); };
      w.onmessage = (e) => { const m = e.data; if (m.up) { clearTimeout(late); worker = w; V.delegate = m.up; V.where = 'worker'; V.way = way; provedAt = clockS(); flunks = 0; done(true); if (way === 'own') standing(w); } else if (m.down) no(); else if (worker !== w) return; else if (m.posed || m.unposed) learnt(!!m.posed); else heard(m); };
      known().then((pic) => w.postMessage({ ...first, score: SCORE, n: N, known: pic, is: { x: KNOWN.x, y: KNOWN.y, w: KNOWN.w, h: KNOWN.h, sure: KNOWN.sure } }, pic ? [pic] : [])).catch(no);
    };
    try {
      if (typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' || typeof createImageBitmap !== 'function' || !new OffscreenCanvas(1, 1).getContext('2d')) { done(false); return; }
      if (way === 'own') ownRun().then((run) => { if (run) go(run, { own: { find: OWN.find }, base: home(), cache: FILES }); else no(); }).catch(no); else go(WORKER, { lib: LIB, model: MODEL });
    } catch (e) { no(); }
  });
}
/** How people stand (pose.js, SPEC 11.2.4) is a second network for the same worker. Its files come once the finder is up, which never waits for them, into a cache of their own. They do not come: everything goes by the boxes alone, as on a phone with the other finder. */
function standing(w) {
  if (!OWN.pose || (stance !== '' && stance !== 'late')) return;
  if (!bodyFiles) bodyFiles = makeFiles({ table: OWN, caches: self.caches, subtle: self.crypto.subtle, base: home(), cache: BODY_FILES });
  stance = 'files'; bodyFiles.get('pose').then((r) => { if (worker !== w || stance !== 'files') return; stance = r.ok ? 'here' : r.why === 'net' || r.why === 'stopped' ? 'late' : 'no'; if (r.ok && !sent) learn(); });      // no: a phone without room for them, or another version beside the game; the next match would load it all again for nothing
}
/** The files are here and the worker has nothing to do: it learns the second network and shows on the known picture that it can. That takes about half a second, in which no look lies waiting and grows old;
 *  a worker that does not answer is treated like one that does not answer a look, and a late yes counts. */
function learn() {
  const w = worker, job = { at: performance.now() }; if (!w) return; stance = 'up'; sent = job; w.taught = true;
  known().then((pic) => { if (worker === w) w.postMessage({ pose: OWN, base: home(), cache: BODY_FILES, n: N, known: pic, is: { x: KNOWN.x, y: KNOWN.y, w: KNOWN.w, h: KNOWN.h } }, pic ? [pic] : []); }).catch(() => learnt(false));
}
function learnt(yes) { stance = yes ? 'on' : 'no'; stiff.length = 0; if (sent && sent.id === undefined) sent = null; }
/** One of the two workers, the better one for this phone first -> true: there is one. */
async function workers() { for (const way of left()) { if (await hire(way)) return true; falls.set(way, 9); } return false; }

async function boot() {
  if (!canvas) { canvas = document.createElement('canvas'); canvas.width = canvas.height = N; ctx2d = canvas.getContext('2d', { alpha: false }); ctx2d.imageSmoothingQuality = 'medium'; }
  if (detector || worker || await workers()) return;
  V.where = 'page'; V.way = 'page';
  if (!lib) lib = await load('vision_bundle.mjs');
  const fileset = await lib.FilesetResolver.forVisionTasks(LIB + '/wasm');
  const make = (delegate) => lib.ObjectDetector.createFromOptions(fileset, {
    baseOptions: { modelAssetPath: MODEL, delegate }, canvas: document.createElement('canvas'), runningMode: 'IMAGE', scoreThreshold: SCORE, categoryAllowlist: ['person'], maxResults: 10,      // a canvas of the page: left to itself it takes an OffscreenCanvas, which has no WebGL in some browsers; that is why the worker has just failed there
  });
  const pic = await known(); if (pic) pic.close();                     // it lies in `canvas` now
  /** Warm a detector up and time one pass (ms). Throws when it cannot run at all, or does not find the person in the known picture. */
  const trial = (d) => { d.detect(canvas); d.detect(canvas); const t = performance.now(), r = d.detect(canvas); if (pic && !knows(boxes(r))) throw new Error('wrong answer'); return performance.now() - t; };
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
  job.side = CUTS[job.i] * whole; job.geo = job.side * cover;
}
/** The direction the phone points in belongs to the picture that is cut out now. */
function point(job) { job.yaw = aim.yaw; job.pitch = aim.pitch; job.roll = aim.roll; job.tan = aim.tan; for (let i = 0; i < 3; i++) job.lag[i] = spun(clock, clock - (i + 1) * BEHIND / 3); }
/** Two speeds in the same direction, and neither much more than the other. */
const alike = (a, b) => a * b > 0 && Math.abs(a) < 1.6 * Math.abs(b) && Math.abs(b) < 1.6 * Math.abs(a);
const ahead = (o, t) => { o.lag[3] = spun(t, t + AHEAD / 2); o.lag[4] = spun(t, t + AHEAD); };
/** By how much the phone turned (degrees) from the moment `t` to the moment `now`: at most the last 64 frames are known. */
function spun(now, t) { return angDiff(yawAt(now), yawAt(t)); }
function yawAt(t) {
  if (!yawN) return aim.yaw;
  let i = yawN - 1; while (i > 0 && i > yawN - 64 && YAW_AT[i & 63] > t) i--;
  const j = Math.min(yawN - 1, i + 1), a = YAW_AT[i & 63], b = YAW_AT[j & 63], k = b > a ? Math.max(0, Math.min(1, (t - a) / (b - a))) : 0;
  return YAWS[i & 63] + angDiff(YAWS[j & 63], YAWS[i & 63]) * k;
}
function draw(ctx, job) {
  const side = job.side, sx = (video.videoWidth - side) / 2, sy = (video.videoHeight - side) / 2;
  if (View.rot) ctx.setTransform(0, -1, 1, 0, 0, N); else ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(video, sx, sy, side, side, 0, 0, N, N);
}
/* In the dark (SPEC 13.13) one picture is mostly noise, and a brighter one is only brighter noise. So the last few pictures are laid over each other, each
 * moved by what the phone has turned since, and by what the person walks who is in the sights: what is there stays, the noise is another one each time. Laid
 * over each other they add up, which is also what makes them bright. The page's canvas does it: nothing is read back, nothing is kept. */
const DIM = 50, NIGHT = 22, FRAME = 1 / 30, BRIGHT = 85;       // under DIM (mean brightness) four are laid over each other, under NIGHT eight; a camera that gives 60 a second has half the light in each, so there it is eight as well (aim.gap: s between two of them); BRIGHT: how bright the detector's picture is then
const RING = Array.from({ length: 8 }, () => ({ pic: null, ctx: null, t: -9, i: -1, yaw: 0, pitch: 0, roll: 0, tan: 1, side: 0, lag: [0, 0, 0, 0, 0] }));
let plan = null, raw = null, ringN = 0, filmAt = -1;         // plan: the look the pictures are gathered for; raw: a picture as it came, for how bright it is; filmAt: the camera's own time of the last one
/** The picture the camera has now, if it is a new one, into the ring. */
function gather(now, gap) {
  const film = video.currentTime, last = RING[(ringN + RING.length - 1) % RING.length];
  if (film > 0 ? film === filmAt : now - last.t < 0.8 * gap) return;
  filmAt = film; if (!plan) { plan = { t: now, i: 0, geo: 0, tan: aim.tan, lag: [0, 0, 0, 0, 0] }; cutOut(plan); }
  const r = RING[ringN++ % RING.length];
  if (!r.pic) { r.pic = document.createElement('canvas'); r.pic.width = r.pic.height = N; r.ctx = r.pic.getContext('2d', { alpha: false }); r.ctx.imageSmoothingQuality = 'medium'; }
  r.t = now; r.i = plan.i; r.side = plan.side; point(r); draw(r.ctx, r); V.cutAt = now;
}
/** Does this picture belong to the look? It is of the same cut, as large, and not old. */
const fitsIn = (r, now, job) => r.i === job.i && r.side === job.side && now - r.t < (shade < NIGHT ? 12 : 6) * FRAME;
function laid(now) { let n = 0; for (const r of RING) if (fitsIn(r, now, plan)) n++; return n; }
/** The ring's pictures for this look into one, the newest as it is and the others moved onto it. */
function layOver(job) {
  const top = RING[(ringN + RING.length - 1) % RING.length], g = job.geo * 2 * top.tan / View.w, walks = V.seen === true && K.on && K.v !== 0;
  job.t = top.t; job.yaw = top.yaw; job.pitch = top.pitch; job.roll = top.roll; job.tan = top.tan; for (let i = 0; i < 3; i++) job.lag[i] = top.lag[i]; raw = top.pic;
  // a phone that turns steadily while nobody is found may keep pace with somebody who walks: every other look is for them, whom the crosshair is on in every picture
  let old = null, n = 0; for (const r of RING) if (fitsIn(r, top.t, job) && (!old || r.t < old.t)) old = r;
  const turn = old && old !== top ? Math.hypot(angDiff(top.yaw, old.yaw), top.pitch - old.pitch) / (top.t - old.t) : 0, pace = !walks && turn > 5 && turn < 70 && job.id % 2 === 0;
  // where the light does for one picture and the phone turns, one picture it is: whoever walks would be smeared
  const all = shade < NIGHT || walks || turn < 4, use = (r) => (all ? fitsIn(r, top.t, job) : r === top);
  for (const r of RING) if (use(r)) n++;
  job.laid = n;
  const light = job.i > 0 && close >= 0 ? close : shade, gain = n < 2 ? 1 : Math.max(1, Math.min(10, BRIGHT / Math.max(1, light))) / n;
  ctx2d.setTransform(1, 0, 0, 1, 0, 0); ctx2d.globalCompositeOperation = 'source-over'; ctx2d.globalAlpha = 1; ctx2d.fillStyle = '#000'; ctx2d.fillRect(0, 0, N, N); ctx2d.globalCompositeOperation = 'lighter';
  for (const r of RING) if (use(r)) {
    let x = 0, y = 0; if (!pace) { rayIn(job, rayOut(r, 0, 0, RAY), Q); x = Q[0]; y = Q[1]; }
    if (walks) { rayIn(job, kNow(job.t, NOW), Q); x += Q[0]; y += Q[1]; rayIn(job, kNow(r.t, NOW), Q); x -= Q[0]; y -= Q[1]; }
    for (let a = gain; a > 0.02; a--) { ctx2d.globalAlpha = Math.min(1, a); ctx2d.drawImage(r.pic, x / g * N, -y / g * N); }
  }
  ctx2d.globalCompositeOperation = 'source-over'; ctx2d.globalAlpha = 1;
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
/** Did the look of this hint show the same in the same place as this one? */
function alikeIn(h, job, u, v, hh) {
  if (h.look === job.nth || h.look < job.nth - AGAIN || job.t - h.at > AGAIN_S || h.at > job.t || h.hh > hh * 1.6 || h.hh < hh / 1.6) return false;
  rayIn(job, h.d, Q); return Q[2] > 0 && Math.hypot(Q[0] - u, Q[1] - v) < 0.7 * hh;
}
/** Has a look before this one shown the same in the same place? This find is remembered for the next look. */
function again(job, u, v, hh, body) {
  let yes = false; for (const h of HINTS) if (alikeIn(h, job, u, v, hh)) { yes = true; break; }
  const h = HINTS[hintN++ % HINTS.length]; h.look = job.nth; h.at = job.t; h.hh = hh; h.body = body; rayOut(job, u, v, h.d);
  return yes;
}
/** Do shoulders and hips say that this is somebody? A look that did not ask for them, or asked for two who stand nearer, believes the one before it. */
function bodied(b, job, u, v, hh, dim) {
  if (b.p) return isSomebody(b.p, b, dim > 0); if (stance !== 'on') return false;
  for (const h of HINTS) if (h.body && alikeIn(h, job, u, v, hh)) return true;
  if (!K.on || !K.body || job.t - K.at > AGAIN_S || K.hh > hh * 1.6 || K.hh < hh / 1.6) return false;      // whoever is in my sights may walk, and a warm phone asks only every other time
  rayIn(job, kNow(job.t, NOW), Q); return Q[2] > 0 && Math.hypot(Q[0] - u, Q[1] - v) < 0.7 * hh;
}
/** Somebody under the crosshair who is too tall for this tight cut (`fills`): the wider one shows them, and whoever stands far behind them,
 *  a degree beside, is not the one I am aiming at. When the wider one has just shown nobody (at 20 to 28 m somebody pale is a little too
 *  small for it), they count in the tight one (`stands`): in the shape of a person, or a hedge would count, and with nothing but their
 *  feet outside it, which is where those are when I aim at the head. That answer is good for the place it was given about (A). */
const fills = (b) => b.h > 0.5 && b.score >= 0.32 && Math.abs(b.x + b.w / 2 - 0.5) <= b.w / 2 && Math.abs(b.y + b.h / 2 - 0.5) <= b.h / 2;
const stands = (b, m) => fills(b) && b.w < 0.75 * b.h && b.x >= EDGE && b.y >= EDGE && b.x + b.w <= 1 - EDGE && !(aim.far > 0 && m > looksTo(aim.far, partOf(b.w / b.h)));
/** Is the crosshair of this look on p { d, hw, hh }? */
const under = (job, p) => { rayIn(job, p.d, Q); return Q[2] > 0 && offOf(Q[0], Q[1], p.hw, p.hh) === 0; };
/** The place Q where whoever K is about should be in this look (side g), now that b was found at u: 0 = somebody else is nearer to it than b, who is another
 *  person then (a swing from one friend to the one beside them); 1 = it is not in this cut, nobody knows; 1.5 = only half of them would be in it; 2 = it is, and empty: they are b. */
function place(b, u, g, job) {
  if (!(Q[2] > 0)) return 0;
  let blur = 0; for (const e of job.lag) blur = Math.max(blur, Math.abs(e) * DEG);      // in a swing the picture is a little beside its direction: so far off they may be shown
  const mine = Math.abs(u - Q[0]);
  for (const o of V.last) {
    if (o === b || o.h < b.h / 2) continue;
    const v = (o.x + o.w / 2 - 0.5) * g, hw = o.w * g / 2, off = Math.abs(v - Q[0]), more = (Q[0] < v ? o.x < EDGE : o.x + o.w > 1 - EDGE) ? K.side : 0;      // more: the edge cuts them off, they go on behind it
    if (off < hw + more + blur && off < mine - hw / 2) return 0;
  }
  const off = Math.abs(Q[0]); return off + K.side < g / 2 ? 2 : off < g / 2 ? 1.5 : 1;
}
/** The look `job` (side of its cut: g, a tangent) has shown the person b, whose middle is at (u, v): K is about them now. The box ends where the picture
 *  ends, the person does not (bodyOf). */
function keep(b, u, v, g, job, sure, other) {
  const hw = b.w * g / 2, hh = b.h * g / 2, dt = job.t - K.at; rayOut(job, u, v, NEW);
  if (!calmer) ahead(K, K.at); ahead(job, job.t);      // known only now
  rayIn(job, kNow(job.t, NOW), Q); const one = hh / 0.85, old = place(b, u, g, job), most = (sure && K.sure && V.seen === true ? RUN : RUN / 3) * one * Math.max(0, dt);      // one: a metre where they stand; in the sights both times: I have followed them
  const same = K.on && dt < 2 && old > 0 && Math.abs(Q[0] - u) < K.side + hw + most && Math.abs(Q[1] + (K.up - K.down) / 2 - v) < (K.up + K.down) / 2 + hh && hh < 3 * (K.up + K.down) / 2;
  const l = b.x < EDGE, r = b.x + b.w > 1 - EDGE, t = b.y < EDGE, f = b.y + b.h > 1 - EDGE, part = partOf(b.w / b.h);
  // Their old place is not in this picture any more: the phone has turned by more than anybody walks in that time. They may have run, so it follows them; it may as well be
  // the friend beside them, so whoever got the tag does not simply keep it (client.js whoIs).
  // A slow phone looks once a second: more than a metre or so is not walked by somebody whom the crosshair then stands on. Half of them in the picture (1.5): nobody was found there,
  // which says little, the finder misses many whom the edge cuts; then it takes a run to be somebody else.
  const far = Math.max(K.side, hw) + one * (old === 1 ? Math.min(dt, 0.6) : Math.min(3.5 * dt, 1.05));
  let turned = old < 2 && Math.abs(Q[0] - u) > far; if (turned && K.v) { rayIn(job, K.d, Q); turned = Math.abs(Q[0] - u) > far; }      // or they stopped
  if (!same && !sure && V.seen === true && under(job, K)) return false;      // somebody else beside the one I am on, who has not come out in this look: that is a miss, and K stays with them
  const had = K.told; bodyOf(K, hw, hh, v, l, r, t, f, part, job, same && !turned, b.o || null, b); chestAt(K, job, u, v, hw, hh, u, b.o || null, b, WALK_ON, MID); const torso = had && K.told, by = torso ? MID : NEW, from = torso ? K.c : K.d;      // how fast they walk: by their chest where it is known, for an arm that reaches out moves the middle of the box too
  calmer = false;
  if (!same || (turned && other)) K.track = ++tracks; if (!same || turned) { K.id = newId(); FORM.at = -9; }      // maybe somebody else: nothing that was told of the one before is theirs; and when the crowd has been following this one under another number (other) the body, and the name over it, does not glide over from there
  if (!same) { K.v = K.w = 0; K.leap = false; }
  else if (dt > 0.03 && !(l || r) && !K.cut) {      // only sideways, only somebody who really walks: a box that breathes is no walk
    // A picture is a little older than the direction the phone says it points in, nobody knows how much: while the phone turns, and just after it, somebody who
    // stands seems to have walked by what it turned in that time, more or less of it than at the look before (lo to hi). As long as that explains it they stand.
    const w = angDiff(Math.atan2(by[0], -by[2]) / DEG, Math.atan2(from[0], -from[2]) / DEG) * DEG / dt; let lo = 0, hi = 0;
    for (let i = 0; i < 5; i++) { const e = angDiff(job.lag[i], K.lag[i]) * DEG / dt; if (e < lo) lo = e; if (e > hi) hi = e; }
    // And what lies between two people is no walk either: the phone has turned from one place to the other (`turned`), so either the phone is still turning after
    // them just as fast, or it takes a second look that shows them going on like that.
    const like = alike(w, K.w), after = alike(w, job.lag[2] * DEG / BEHIND) && alike(w, spun(clock, clock - 0.1) * DEG / 0.1), v = w * K.w > 0 && (like || !K.leap) ? w + (K.w - w) * Math.max(0, 0.5 - dt) : w;
    const walks = (v > 1.5 * hi || v < 1.5 * lo) && (like ? Math.abs(w) < RUN * one || !turned : Math.abs(w) < DASH * one && (!turned || after)); K.leap = !walks && (turned || Math.abs(w) >= DASH * one); K.w = walks || K.leap ? w : 0;
    if (!walks && K.v === 0 && w >= lo && w <= hi && Math.abs(job.lag[2]) + Math.abs(job.lag[4]) > Math.abs(K.lag[2]) + Math.abs(K.lag[4])) { NEW[0] = K.d[0]; NEW[2] = K.d[2]; for (let i = 0; i < 5; i++) job.lag[i] = K.lag[i]; calmer = true; }      // where the calmer look had them
    K.v = !walks || Math.abs(v) < WALK_MIN * one ? 0 : Math.max(-RUN * one, Math.min(RUN * one, v));
  }
  K.span = spanNext(same ? K.span : 0, hw, hh, l || r);
  if (!calmer) for (let i = 0; i < 3; i++) K.c[i] = MID[i];
  if (b.o) { FORM.at = job.t; FORM.track = K.track; FORM.p = b.p; FORM.b = b; FORM.o = b.o; FORM.g = g; FORM.pose.yaw = job.yaw; FORM.pose.pitch = job.pitch; FORM.pose.roll = job.roll; FORM.loose = looseOf(b); FORM.all = sticksOut(b.p, b.o, b) < UNTOLD; }
  K.on = true; K.at = job.t; for (let i = 0; i < 5; i++) K.lag[i] = job.lag[i]; K.hw = hw; K.hh = hh; K.d[0] = NEW[0]; K.d[1] = NEW[1]; K.d[2] = NEW[2];
  rayOut(job, u, v + (K.up - K.down) / 2, NOW); FOUND.yaw = Math.atan2(NOW[0], -NOW[2]) / DEG; FOUND.pitch = Math.atan2(NOW[1], Math.hypot(NOW[0], NOW[2])) / DEG;
  FOUND.hw = Math.atan(K.side) / DEG; FOUND.hh = Math.atan((K.up + K.down) / 2) / DEG; FOUND.at = job.t; FOUND.away = K.away; FOUND.part = K.told ? 0 : part; FOUND.m = K.told ? K.away : l || r || t ? 0 : 0.85 / hh; FOUND.id = K.id; FOUND.miss = 0; V.found = FOUND; return true;
}
/** Is the place x, y of the picture a hand's width and more beside everything that the points of this box show, and do they show all that is in it? */
const HAND = 0.3, AT = {};
function isEmpty(b, x, y) { return !!b.o && partAt(b.p, b.o, b, x, y, AT).off > (HAND + looseOf(b)) * b.o.torso && sticksOut(b.p, b.o, b) < UNTOLD; }
const looseOf = (b) => { for (const j of LIMBS) if (!isSeen(b.p, j, b)) return LOOSE; return 0; };
/** Is one of them in the sights: under the crosshair in the picture that was looked at, or now? null: this cut cannot tell. The person is remembered
 *  in K; whoever the crosshair is on comes before somebody it is only close to, and before somebody in whose box there is nothing at that place (isEmpty: two nearly in line, and the dot is on the farther one, under the arm of the nearer one); when nobody is, the one nearest to it. */
function pick(list, job) {
  const g = job.geo * 2 * job.tan / View.w;                            // side of the cut, as a tangent
  const dim = shade < DARK || (job.i > 0 && close < DARK && !(V.luma >= DUSK)) ? (job.laid >= 3 ? (V.luma < BLACK ? 3 : 2) : V.luma < VOID ? 4 : 1) : 0;
  half = false; let best = null, sure = false, on = 0, bodyOn = false, low = Infinity, bu = 0, bv = 0, bi = -1; V.last.length = 0; for (const b of list) { V.last.push(b); b.o = b.p ? stanceOf(b.p, b) : null; }
  const far = (b) => (b.o ? Math.min(1.7 / (b.h * g), metres(b.o.tall, g)) : 1.7 / (b.h * g)), t = performance.now() / 1000, between = job.i > 0 && t - missAt[job.i - 1] < 2;
  if (job.i > 0 && !(t - vainAt < 2 && under(job, A))) for (const b of list) if (fills(b) && !(between && stands(b, far(b)))) {
    ask = job.i - 1; wanted = true; A.hw = b.w * g / 2; A.hh = b.h * g / 2; rayOut(job, (b.x + b.w / 2 - 0.5) * g, (0.5 - b.y - b.h / 2) * g, A.d); return null;
  }
  // Somebody too tall for this cut is in the sights already, and it may show them faintly or not at all: whoever is much smaller in it and
  // beside the crosshair stands behind them (whoever is under it is not hidden by them: they have gone). That makes this look a miss, so a wall
  // between us ends it as soon as ever.
  const held = job.i > 0 && V.seen === true && leftAt < 0 && K.on && t - K.at < 2 && 2 * K.hh > 0.5 * g && under(job, K) ? K.hh / 1.6 : 0;
  Crowd.begin(); ahead(job, job.t); COUNTED.length = 0;
  for (const b of list) {
    const u = (b.x + b.w / 2 - 0.5) * g, v = (0.5 - b.y - b.h / 2) * g, hw = b.w * g / 2, hh = b.h * g / 2, body = bodied(b, job, u, v, hh, dim) && !isPiece(b, COUNTED) && !(aim.usual > 0 && !(aim.far > 0) && far(b) > looksTo(aim.usual, partOf(b.w / b.h)));      // a second box on somebody who has a surer one that counts is believed by the finder alone; in a Room somebody faint and far away is on a screen or in a picture
    const sureness = between && stands(b, far(b)) ? 2 : counts(job.i, b, far(b), aim.near, aim.far, dim, body);
    if (!sureness) { if (job.i > 0 && b.h > 0.5 && b.score >= 0.13) ask = job.i - 1; continue; }      // somebody too near for this cut? The wider one will tell
    if (hh < held && offOf(u, v, hw, hh) > 0) { ask = job.i - 1; continue; }
    const twice = again(job, u, v, hh, body && !!b.p), i = Crowd.add(b, u, v, hw, hh, 0, body && (twice || sureness > 1)); if (!twice && sureness < 2) { if (body && !half && t - halfAt > HALF) { half = true; ask = job.i; } continue; }
    COUNTED.push(b); let off = offOf(u, v, hw, hh), hit = off <= slackOf(job.tan), x = u, y = v;
    if (!hit) { rayOut(job, u, v, RAY); rayIn(aim, RAY, Q); const then = Q[2] > 0 ? offOf(Q[0], Q[1], hw, hh) : 9; hit = then <= slackOf(aim.tan); if (hit) { off = then; x = Q[0]; y = Q[1]; } }
    const at = !hit || off > 0 ? 0 : isEmpty(b, b.x + b.w / 2 - x / g, b.y + b.h / 2 + y / g) || isPiece(b, COUNTED) ? 1 : 2;      // the dot is beside their box; in it, but for all the points say not on them; on them, or nobody knows better
    if (hit ? !sure || (at !== on ? at > on : b.score > best.score) : !sure && off < low) { best = b; sure = hit; on = at; low = off; bu = u; bv = v; bi = i; bodyOn = body; }
  }
  Crowd.end(job, g / 2); tops(job, g);
  if (sure) ask = -1;
  if (!best) return false;
  // Only somebody beside the crosshair: the one I am on may be too small for this cut. The cut that showed them comes next, or they blink.
  if (!sure && V.seen === true && leftAt < 0 && K.i !== job.i) ask = K.i;
  const other = Crowd.another(bi, K.id), was = K.track; if (!keep(best, bu, bv, g, job, sure, other)) return false; if (other && K.track !== was) { K.v = K.w = Crowd.pace(bi); K.leap = false; }      // from one to the next is no walk: how they walk the crowd knows
  const no = Crowd.mine(bi, K.id); if (no !== K.id && !best.o) FORM.at = -9; K.id = FOUND.id = no; if (!other) Crowd.paced(no, K.v);      // the same number here and there, and the same pace
  K.sure = sure; K.body = bodyOn;
  K.i = job.i; K.tan = job.tan; K.score = best.score; K.cut = best.y < EDGE || best.x < EDGE || best.x + best.w > 1 - EDGE;
  // The next look takes the cut that shows all of them, which is what a plate over their head needs, unless that one has
  // just failed to find them (a person half behind cover).
  const to = better(job.i, best.h * job.geo / job.cover, job.whole, K.cut); K.next = to !== job.i && performance.now() / 1000 - missAt[to] < 2 ? job.i : to;
  return sure;
}

export { V as Vision };
