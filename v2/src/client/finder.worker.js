// The finder of people without a graphics chip (SPEC 11.2.3): one network, one picture after the other, in a worker of its own. build.cjs packs it with the
// runtime of real cover as room-find-run-1.bin. It says and hears what MediaPipe's worker in vision.js does:
//   in   { own: table of its files, base, n, score, known }     bring the network up from the kept files and try it on the known picture
//        { id, n, pic }                                         a cut of the camera picture, n x n
//   out  { up: 'OWN' } | { down: why }  ·  { id, list: [{ x, y, w, h, score }], ms }
// Reading the picture: getImageData below turns the cut into numbers for the network, here in the worker; the next look writes over them. Nothing leaves the phone.
import * as ort from 'room-ort';
import { makeFiles } from '../room/files.js';
import { people, toNumbers, knows } from './finder.js';

let net = null, g = null, input = null, least = 0.1;
async function look(pic, n) {
  g.drawImage(pic, 0, 0, n, n); toNumbers(g.getImageData(0, 0, n, n).data, n * n, input);
  const o = await net.run({ [net.inputNames[0]]: new ort.Tensor('float32', input, [1, 3, n, n]) });
  return people(o[net.outputNames[0]].data, o[net.outputNames[1]].data, least, n);
}
async function up(m) {
  const files = makeFiles({ table: m.own, caches: self.caches, subtle: self.crypto.subtle, base: m.base, cache: m.cache });
  ort.env.logLevel = 'error'; Object.assign(ort.env.wasm, { numThreads: 1, proxy: false, wasmBinary: await files.take('find', 'ort') });
  net = await ort.InferenceSession.create(new Uint8Array(await files.take('find', 'net')), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' });
  ort.env.wasm.wasmBinary = undefined; least = m.score;
  g = new OffscreenCanvas(m.n, m.n).getContext('2d', { alpha: false, willReadFrequently: true }); input = new Float32Array(3 * m.n * m.n);
  if (m.known) { const list = await look(m.known, m.n); m.known.close(); if (!knows(list)) throw new Error('wrong answer'); }
}
let chain = Promise.resolve();
self.onmessage = (e) => {
  const m = e.data;
  chain = chain.then(async () => {
    if (m.own) { try { await up(m); self.postMessage({ up: 'OWN' }); } catch (x) { self.postMessage({ down: String((x && x.message) || x) }); } return; }
    const t = performance.now(); let list = null; try { list = await look(m.pic, m.n); } catch (x) { list = null; }
    m.pic.close(); self.postMessage({ id: m.id, list, ms: performance.now() - t });
  });
};
