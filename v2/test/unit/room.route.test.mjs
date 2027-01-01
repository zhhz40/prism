// Real cover: which way the network runs on this phone, decided before anything is downloaded (src/room/route.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { routeOf, askRoute, WHY, simdHere, predict } from '../../src/room/route.js';

const good = { secure: true, worker: true, caches: true, crypto: true, canvas: true, gunzip: true, simd: true, jspi: true, gpu: true, soft: false, f16: true, memory: 8, cores: 8, guess: 300 };
const r = (over) => routeOf({ ...good, ...over });

test('a phone with WebGPU, half floats and JSPI takes the graphics route', () => {
  assert.deepEqual(r({}), { route: 'gpu', why: '' });
  assert.equal(r({ memory: 0 }).route, 'gpu', 'an iPhone does not say how much memory it has');
});
test('without one of the three it falls to the processor, never to the asyncify build', () => {
  for (const k of ['gpu', 'f16', 'jspi']) assert.deepEqual(r({ [k]: false }), { route: 'cpu', why: '' }, k);
  assert.equal(r({ soft: true }).route, 'cpu', 'graphics made by the processor are no graphics');
});
test('the processor route needs SIMD, four cores and a phone that is quick enough by a short try', () => {
  assert.deepEqual(r({ gpu: false, simd: false }), { route: '', why: 'old' });
  assert.deepEqual(r({ gpu: false, cores: 2 }), { route: '', why: 'slow' });
  assert.deepEqual(r({ gpu: false, guess: 1400 }), { route: '', why: 'slow' });
  assert.equal(r({ gpu: false, guess: 0 }).route, 'cpu', 'no guess is no reason to say no: the timed try on the phone decides');
});
test('nothing at all: an old browser, a page without https, too little memory', () => {
  for (const k of ['secure', 'worker', 'caches', 'crypto', 'canvas', 'gunzip']) assert.deepEqual(r({ [k]: false }), { route: '', why: 'old' }, k);
  assert.deepEqual(r({ memory: 2 }), { route: '', why: 'memory' });
  assert.equal(r({ memory: 4 }).route, 'gpu');
});
test('every reason has one short line in plain words', () => {
  for (const k of ['old', 'slow', 'memory', 'net', 'space', 'files', 'error', 'hot', 'wrong']) assert.ok(WHY[k] && WHY[k].length < 90 && !/[A-Z]{3,}|drone/.test(WHY[k]), k + ': ' + WHY[k]);
});
test('asking the browser: a graphics chip that never answers does not hold the menu up', async () => {
  const env = { secure: true, worker: true, caches: true, crypto: true, canvas: true, gunzip: true, jspi: true, memory: 8, cores: 8, guess: () => 300 };
  const chip = (over) => ({ requestAdapter: async () => ({ features: new Set(['shader-f16']), info: { vendor: 'arm' }, ...over }) });
  assert.equal((await askRoute({ ...env, gpu: chip() })).route, 'gpu');
  assert.equal((await askRoute({ ...env, gpu: chip({ features: new Set() }) })).route, 'cpu');
  assert.equal((await askRoute({ ...env, gpu: chip({ info: { isFallbackAdapter: true } }) })).route, 'cpu');
  assert.equal((await askRoute({ ...env, gpu: { requestAdapter: async () => null } })).route, 'cpu');
  assert.equal((await askRoute({ ...env, gpu: { requestAdapter: () => Promise.reject(new Error('x')) } })).route, 'cpu');
  assert.equal((await askRoute({ ...env, gpu: null })).route, 'cpu');
  const t = Date.now(), a = await askRoute({ ...env, wait: 40, gpu: { requestAdapter: () => new Promise(() => {}) } });
  assert.equal(a.route, 'cpu'); assert.ok(Date.now() - t < 1000);
});
test('too slow in a busy moment is no verdict: it is tried again, and the best try counts', async () => {
  const env = { secure: true, worker: true, caches: true, crypto: true, canvas: true, gunzip: true, jspi: true, memory: 8, cores: 8, gpu: null, again: [1, 1, 1] };
  const from = (...ms) => { let n = 0; const f = () => ms[Math.min(n++, ms.length - 1)]; f.asked = () => n; return f; };
  let g = from(2600, 1500, 420); const a = await askRoute({ ...env, guess: g }); assert.equal(a.route, 'cpu'); assert.equal(a.guess, 420); assert.equal(g.asked(), 3);
  g = from(300); assert.equal((await askRoute({ ...env, guess: g })).route, 'cpu'); assert.equal(g.asked(), 1, 'a quick phone is asked once');
  g = from(1400, 1300, 1350, 1500); const b = await askRoute({ ...env, guess: g }); assert.deepEqual([b.route, b.why, b.guess], ['', 'slow', 1300]); assert.equal(g.asked(), 4, 'a slow phone stays slow');
  g = from(1400); assert.equal((await askRoute({ ...env, cores: 2, guess: g })).why, 'slow'); assert.ok(g.asked() <= 1, 'two cores stay two cores');
});
test('the short try really runs here and gives a sensible time', () => {
  assert.equal(simdHere(), true);
  const ms = predict(); assert.ok(ms > 40 && ms < 20000, String(ms));
});
