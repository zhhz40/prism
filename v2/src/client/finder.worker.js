// The finder of people without a graphics chip (SPEC 11.2.3): one network, one picture after the other, in a worker of its own. build.cjs packs it with the
// runtime of real cover as room-find-run-1.bin. It says and hears what MediaPipe's worker in vision.js does:
//   in   { own: table of its files, base, n, score, known }     bring the network up from the kept files and try it on the known picture
//        { id, n, pic, most, boxes }                            a cut of the camera picture, n x n
//   out  { up: 'OWN' } | { down: why }  ·  { id, list: [{ x, y, w, h, score, p }], ms, pose }
// And a second network that says how a person stands (pose.js):
//   in   { pose: table, base, cache, known }                    bring it up too; until then, and without it, everything is as before
//   out  { posed: true } | { unposed: why }
// most: of so many people, those nearest to the middle of the cut, where the crosshair is, the points are asked for (p: 36 numbers; 0 or left out: of nobody). boxes: the people are known already
// (a phone whose finder is MediaPipe's): only the points are asked for. pose in the answer: what that took, ms.
// Reading the picture: getImageData below turns the cut, and a person in it, into numbers for the networks, here in the worker; the next look writes over them. Nothing leaves the phone. No point of a face is ever given out.
import * as ort from 'room-ort';
import { makeFiles } from '../room/files.js';
import { people, toNumbers, knows } from './finder.js';
import { PW, PH, cutFor, nextOf, pointsOf, stands } from './pose.js';

let net = null, g = null, input = null, least = 0.1, body = null, pg = null, small = null;
const C = [0, 0, 0, 0];
function show(pic, n) { if (!g || g.canvas.width !== n) g = new OffscreenCanvas(n, n).getContext('2d', { alpha: false, willReadFrequently: true }); g.drawImage(pic, 0, 0, n, n); }
const read = (from, w, h, to) => toNumbers(from.getImageData(0, 0, w, h).data, w * h, to);
async function look(n) {
  read(g, n, n, input);
  const o = await net.run({ [net.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, n, n]) });
  return people(o[net.outputNames[0]].data, o[net.outputNames[1]].data, least, n);
}
/** How they stand, those nearest to the crosshair first. */
async function stand(list, n, most) {
  for (let b; most-- > 0 && (b = nextOf(list));) {
    cutFor(b, C); pg.fillRect(0, 0, PW, PH); const x = Math.max(0, C[0]), y = Math.max(0, C[1]), x1 = Math.min(1, C[0] + C[2]), y1 = Math.min(1, C[1] + C[3]), sx = PW / C[2], sy = PH / C[3];
    pg.drawImage(g.canvas, x * n, y * n, (x1 - x) * n, (y1 - y) * n, (x - C[0]) * sx, (y - C[1]) * sy, (x1 - x) * sx, (y1 - y) * sy); read(pg, PW, PH, small);
    const o = await body.run({ [body.inputNames[0]]: new ort.Tensor('float32', small, [1, 3, PH, PW]) }); b.p = pointsOf(o[body.outputNames[0]].data, o[body.outputNames[1]].data, C, new Float32Array(36));
  }
}
const open = (files, route) => files.take(route, 'net').then((b) => ort.InferenceSession.create(new Uint8Array(b), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }));
const filesOf = (table, m) => makeFiles({ table, caches: self.caches, subtle: self.crypto.subtle, base: m.base, cache: m.cache });
async function up(m) {
  const files = filesOf(m.own, m);
  ort.env.logLevel = 'error'; Object.assign(ort.env.wasm, { numThreads: 1, proxy: false, wasmBinary: await files.take('find', 'ort') });
  net = await open(files, 'find'); ort.env.wasm.wasmBinary = undefined; least = m.score; input = new Float32Array(3 * m.n * m.n);
  if (m.known) { show(m.known, m.n); m.known.close(); if (!knows(await look(m.n))) throw new Error('wrong answer'); }
}
/** The second network: it has to find the legs in the known picture too, or it is not believed. */
async function pose(m) {
  const s = await open(filesOf(m.pose, m), 'pose'); pg = new OffscreenCanvas(PW, PH).getContext('2d', { alpha: false, willReadFrequently: true }); small = new Float32Array(3 * PW * PH); body = s;
  try { if (m.known) { const b = { ...m.is }; show(m.known, m.n); m.known.close(); await stand([b], m.n, 1); if (!stands(b.p)) throw new Error('wrong answer'); } } catch (e) { body = null; try { await s.release(); } catch (x) { /* its memory stays */ } throw e; }
}
let chain = Promise.resolve();
self.onmessage = (e) => {
  const m = e.data;
  chain = chain.then(async () => {
    if (m.own) { try { await up(m); self.postMessage({ up: 'OWN' }); } catch (x) { self.postMessage({ down: String((x && x.message) || x) }); } return; }
    if (m.pose) { try { await pose(m); self.postMessage({ posed: true }); } catch (x) { self.postMessage({ unposed: String((x && x.message) || x) }); } return; }
    const t = performance.now(); let list = null, took = 0; try { show(m.pic, m.n); list = m.boxes || await look(m.n); } catch (x) { list = null; }
    if (list && body && m.most > 0) { const s = performance.now(); try { await stand(list, m.n, m.most); } catch (x) { for (const b of list) b.p = null; } took = performance.now() - s; }
    m.pic.close(); self.postMessage({ id: m.id, list, ms: performance.now() - t, pose: took });
  });
};
