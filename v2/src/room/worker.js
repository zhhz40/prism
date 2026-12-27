// Real cover: the worker. It alone runs the network, so a pass never holds up a frame of the game.
// build.cjs makes two of it, room-gpu-run and room-cpu-run: the same code with another build of the runtime behind 'room-ort'. It is started
// from the phone's own copy (files.js) and gives the runtime its files as bytes: nothing is loaded from anywhere here.
//
//   in   { t: 'load', route, table, base }         bring the network up from the kept files
//        { t: 'try', w, h, n }                     the known picture (known.js): is the answer right, how long do n passes take
//        { t: 'look', id, frame, pic, key, turn, w, h, view, now, back }   one camera picture: the camera's own frame, or drawn small by the page, or both: then they
//                                                  are compared; back: buffers of an earlier answer
//        { t: 'turn', pic, turn, at, yaws }        a tiny one while the phone turns: how old are the camera's pictures (delay.js)
//        { t: 'floor', on, now }                   the floor look begins, and ends (see.js)
//        { t: 'mem', .. }  the arrays of a memory come back  ·  { t: 'clear' }  a new room: forget what was seen
//   out  { t: 'way', key, ok }: do frames show what the page draws? · { t: 'up', ms, heap } · { t: 'down', why, text } · { t: 'tried', ok, like, ms, heap } · { t: 'look', id, d, cut, rgba, w, h, fit, light, against, floor, ms, all, heap }
//        { t: 'floor', ok, sure, why, looks, tilt, hfov, lensSure } · { t: 'mem', .. } all that is known by direction, for swapMemory() of see.js · { t: 'bad', id, text } · { t: 'lag', lag, fit, perDeg }
//
// Reading the camera picture: getImageData below is the one place in the game where a picture of the room is turned into numbers for the
// network. It stays in this worker, is overwritten by the next look, and no picture and no distance leaves the phone or is stored.
import * as ort from 'room-ort';
import { makeFiles } from './files.js';
import { makeEyes, toInput, sameWay, arraysOf } from './see.js';
import { makeDelay, columns, COLS } from './delay.js';
import { picture, judge } from './known.js';

const eyes = makeEyes(), delay = makeDelay(), prof = new Float32Array(COLS), TINY = 24;
let net = null, input = null, cv = null, small = null, tiny = null, memBuf = null, heap = null, sweeping = false;
const say = (m, move) => self.postMessage(m, move || []), nowMs = () => performance.now();

// The runtime makes one memory for itself: keep an eye on how big it gets.
const Mem = WebAssembly.Memory; WebAssembly.Memory = function Memory(d) { heap = new Mem(d); return heap; }; WebAssembly.Memory.prototype = Mem.prototype;
const heapMB = () => { try { return heap ? Math.round(heap.buffer.byteLength / 1048576) : 0; } catch (e) { return 0; } };

async function load(m) {
  const files = makeFiles({ table: { [m.route]: m.table }, caches: self.caches, subtle: self.crypto.subtle, base: m.base }), t0 = nowMs();
  ort.env.logLevel = 'error'; Object.assign(ort.env.wasm, { numThreads: 1, proxy: false, wasmBinary: await files.take(m.route, 'ort') });
  const model = new Uint8Array(await files.take(m.route, 'net'));
  net = await ort.InferenceSession.create(model, { executionProviders: [m.route === 'gpu' ? 'webgpu' : 'wasm'], graphOptimizationLevel: 'all' });
  ort.env.wasm.wasmBinary = undefined;
  say({ t: 'up', ms: Math.round(nowMs() - t0), heap: heapMB() });
}
/** One pass over the RGBA picture px. -> the network's answer, w x h numbers, larger = nearer */
async function pass(px, w, h) {
  const n = w * h; if (!input || input.length !== 3 * n) input = new Float32Array(3 * n);
  toInput(px, n, input);
  const out = await net.run({ [net.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, h, w]) }), a = out[net.outputNames[0]];
  return a.data;
}
/** The picture, w x h, upright (turn: the page is locked upright and the camera picture lies on its side), as bytes. */
function read(g, pic, turn, w, h) {
  if (turn) g.setTransform(0, -1, 1, 0, 0, h); else g.setTransform(1, 0, 0, 1, 0, 0);
  if (turn) g.drawImage(pic, 0, 0, h, w); else g.drawImage(pic, 0, 0, w, h);
  return g.getImageData(0, 0, w, h).data;
}
const sheet = (w, h, cpu) => { const g = new OffscreenCanvas(w, h).getContext('2d', { alpha: false, willReadFrequently: cpu }); g.imageSmoothingQuality = 'high'; return g; };
// Making a big frame small: on the processor or on the chip, whatever is quicker here. Each is tried three times, then the quicker one stays.
const kinds = [{ g: null, n: 0, ms: 0 }, { g: null, n: 0, ms: 0 }]; let kind = 0, trial = 0;
function shrink(frame, turn, w, h) {
  if (trial < 6) kind = trial++ & 1; else if (trial === 6) { trial++; kind = kinds[1].ms < kinds[0].ms ? 1 : 0; kinds[1 - kind].g = null; }
  const k = kinds[kind]; if (!k.g || k.g.canvas.width !== w || k.g.canvas.height !== h) k.g = sheet(w, h, kind === 0);
  const t = nowMs(), px = read(k.g, frame, turn, w, h), ms = nowMs() - t; k.ms = k.n++ ? Math.min(k.ms, ms) : ms; return px;
}
const S = 64, R = 36;
/** Does the camera's own frame show what the page drew? A browser that cannot even draw it: no. */
function asDrawn(m) {
  if (!small) small = sheet(S, R, true); const a = read(small, m.pic, m.turn, S, R); let b; try { b = read(small, m.frame, m.turn, S, R); } catch (e) { return false; }
  return sameWay(a, b, S * R);
}
async function look(m) {
  const t0 = nowMs(), { w, h } = m; let px;
  try {
    if (m.frame && m.pic) { const ok = asDrawn(m); if (ok !== undefined) say({ t: 'way', key: m.key, ok }); }
    if (m.pic) { if (!cv || cv.canvas.width !== w || cv.canvas.height !== h) cv = sheet(w, h, true); px = read(cv, m.pic, m.turn, w, h); }
    else try { px = shrink(m.frame, m.turn, w, h); } catch (e) { say({ t: 'way', key: m.key, ok: false }); throw e; }                                  // from the next look on the page draws
  } finally { if (m.frame) m.frame.close(); if (m.pic) m.pic.close(); }                        // at once: a camera has only a few frames to give
  const t1 = nowMs(), d = await pass(px, w, h), ms = nowMs() - t1, a = eyes.look(d, px, w, h, m.view, m.now, m.back);
  const move = [a.rgba.buffer]; for (const b of [a.d, a.cut]) if (b) move.push(b.buffer);
  say({ t: 'look', id: m.id, d: a.d, cut: a.cut, rgba: a.rgba, w, h, fit: a.fit, light: a.light, against: a.against, floor: a.floor, ms: Math.round(ms), all: Math.round(nowMs() - t0), heap: heapMB() }, move);
  if (a.fit && !sweeping) remember();
}
function remember() { const b = eyes.memory(memBuf); memBuf = null; say({ t: 'mem', ...b }, arraysOf(b)); }
function floor(m) { sweeping = m.on; const f = eyes.floor(m.on, m.now); if (f) { say({ t: 'floor', ...f }); if (f.ok || f.known) remember(); } }
async function tryOut(m) {
  const px = picture(m.w, m.h), ms = []; let like = 0;
  const first = await pass(px, m.w, m.h); const j = judge(first, m.w, m.h); like = j.like;                // the first pass also gets the chip ready: it is not timed
  if (j.ok) for (let i = 0; i < m.n; i++) { const t = nowMs(); await pass(px, m.w, m.h); ms.push(nowMs() - t); }
  ms.sort((a, b) => a - b); say({ t: 'tried', ok: j.ok, like, ms: Math.round(ms[ms.length >> 1] || 0), heap: heapMB() });
}
function turned(m) {
  let px; try { if (!tiny) tiny = sheet(COLS, TINY, true); px = read(tiny, m.pic, m.turn, COLS, TINY); } finally { m.pic.close(); }
  delay.feed(columns(px, COLS, TINY, prof), m.at, m.yaws);
  const r = delay.pairs % 8 === 0 ? delay.result() : null; if (r && r.sure) { delay.clear(); say({ t: 'lag', lag: r.lag, fit: r.fit, perDeg: r.perDeg }); }
}

let chain = Promise.resolve();
self.onmessage = (e) => {
  const m = e.data;
  if (m.t === 'mem') { memBuf = m; return; }
  if (m.t === 'turn') { try { turned(m); } catch (x) { /* only a measurement */ } return; }
  chain = chain.then(async () => {
    try {
      if (m.t === 'load') await load(m); else if (m.t === 'look') await look(m); else if (m.t === 'try') await tryOut(m); else if (m.t === 'floor') floor(m); else if (m.t === 'clear') { sweeping = false; eyes.clear(); delay.clear(); }
    } catch (x) {
      const text = String((x && x.message) || x).slice(0, 200);
      if (m.t === 'look') say({ t: 'bad', id: m.id, text }); else say({ t: 'down', why: (x && x.why) || 'error', text });
    }
  });
};
