// Low light (SPEC 13.13): when is the camera picture too dark for the person detector?
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { darkStep, meanLuma, meanColor, Vision, fresh, grainStep } from '../../src/client/vision.js';

const run = (samples, st = { dark: false, run: 0 }) => samples.map((l) => darkStep(st, l).dark);

test('dark after two dim samples in a row, light again with the first bright one', () => {
  assert.deepEqual(run([120, 20, 20, 20, 60, 20]), [false, false, true, true, false, false]);
});

test('one dim sample between bright ones is not "dark" (a hand over the lens for a moment)', () => {
  assert.deepEqual(run([120, 10, 120, 10, 120]), [false, false, false, false, false]);
});

test('between the two limits the answer stays what it was, so it does not flicker', () => {
  assert.deepEqual(run([20, 20, 45, 40, 45, 50]), [false, true, true, true, true, true], 'dark stays dark at 45');
  assert.deepEqual(run([120, 45, 45, 45]), [false, false, false, false], 'light stays light at 45');
  assert.deepEqual(run([20, 45, 20]), [false, false, false], 'a sample in between starts the count again');
});

test('a sample that is not a number teaches nothing', () => {
  const st = { dark: false, run: 0 };
  for (const junk of [NaN, undefined, null, -1]) darkStep(st, junk === null ? NaN : junk);
  assert.deepEqual(st, { dark: false, run: 0 });
  darkStep(st, 10); darkStep(st, NaN); darkStep(st, 10);
  assert.equal(st.dark, true, 'a missing sample does not break a run of dim ones');
});

test('meanLuma: black, white, and green counts more than blue', () => {
  const px = (r, g, b, n = 4) => { const d = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) d.set([r, g, b, 255], i * 4); return d; };
  assert.equal(meanLuma(px(0, 0, 0)), 0);
  assert.ok(Math.abs(meanLuma(px(255, 255, 255)) - 255) < 1e-6);
  assert.ok(meanLuma(px(0, 255, 0)) > 150 && meanLuma(px(0, 0, 255)) < 30);
  assert.ok(Number.isNaN(meanLuma(new Uint8ClampedArray(0))));
});

test('a detector that is not running never says "dark"', () => {
  assert.equal(Vision.dark, false); assert.equal(Vision.luma, null);
  Vision.stop();
  assert.equal(Vision.dark, false); assert.equal(Vision.luma, null);
});

// ---- the room's light (SPEC 13.20): the same 8 x 8 sample, with its mean colour ----
const px = (r, g, b, n = 64) => { const d = new Uint8ClampedArray(n * 4); for (let i = 0; i < n; i++) d.set([r, g, b, 255], i * 4); return d; };

test('meanColor: the mean of each channel, and the same brightness as meanLuma', () => {
  const out = { luma: 0, r: 0, g: 0, b: 0 };
  assert.equal(meanColor(px(200, 100, 50), out), out);
  assert.deepEqual([out.r, out.g, out.b], [200, 100, 50]);
  assert.ok(Math.abs(out.luma - meanLuma(px(200, 100, 50))) < 1e-9);
  const half = new Uint8ClampedArray(8); half.set([255, 255, 255, 255, 0, 0, 0, 255]);
  meanColor(half, out);
  assert.deepEqual([out.r, out.g, out.b].map(Math.round), [128, 128, 128]);
  meanColor(new Uint8ClampedArray(0), out);
  assert.ok(Number.isNaN(out.luma), 'no pixels: no answer');
});

/** A stand-in for the page: one canvas (the module makes it once and keeps it) whose read-back is `page.data()` (8 x 8) with `page.patch` (8 x 8 greys) beside it. */
const page = { data: () => px(0, 0, 0), patch: null, draws: [], reads: [], canvases: 0 };
const wide = (d, patch) => { const o = new Uint8ClampedArray(512); for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) { const i = (y * 8 + x) * 4, k = (y * 16 + x) * 4, v = patch ? patch[y * 8 + x] : 0; o.set(d.subarray(i, i + 4), k); o.set([v, v, v, 255], k + 32); } return o; };
function fakePage(data) {
  const ctx2d = { drawImage(...a) { page.draws.push(a); }, getImageData(...a) { page.reads.push(a); return { data: wide(page.data(), page.patch) }; } };
  page.data = data; page.draws.length = 0; page.reads.length = 0;
  globalThis.document = { hidden: false, createElement() { page.canvases++; return { width: 0, height: 0, getContext: () => ctx2d }; } };
  return page;
}
const video = { readyState: 4, videoWidth: 1280, videoHeight: 720 };

test('Vision.tone: with no detector running, the picture itself is sampled, 8 x 8, about once a second', () => {
  let rgb = [40, 30, 20];
  const log = fakePage(() => px(...rgb));
  try {
    Vision.stop();
    assert.equal(Vision.tone(null, 100), null, 'no camera picture: no light');
    assert.equal(Vision.tone({ readyState: 0, videoWidth: 0 }, 100), null, 'a camera that has no frame yet: no light');
    const a = Vision.tone(video, 100);
    assert.deepEqual([a.r, a.g, a.b, a.n], [40, 30, 20, 1]);
    assert.ok(Math.abs(a.luma - meanLuma(px(40, 30, 20))) < 1e-9);
    assert.deepEqual(log.reads[0], [0, 0, 16, 8], 'the read-back is 16 x 8 px: the sample and a patch beside it');
    assert.deepEqual(log.draws[0].slice(1), [0, 0, 8, 8], 'the whole picture is drawn into the first 8 x 8 px');
    assert.deepEqual(log.draws[1].slice(5), [8, 0, 8, 8], 'and 8 x 8 px of it beside them');
    assert.deepEqual(log.draws[1].slice(3, 5), [8, 8], 'pixel for pixel');
    assert.equal(log.draws.length, 2);
    rgb = [200, 200, 200];
    assert.equal(Vision.tone(video, 100.5).n, 1, 'half a second later: the same sample');
    assert.equal(log.reads.length, 1);
    const b = Vision.tone(video, 101.05);
    assert.deepEqual([b.r, b.n], [200, 2], 'a second later: a new one');
    assert.equal(log.reads.length, 2);
    assert.equal(log.canvases, 1, 'one small canvas, made once');
    assert.deepEqual(Object.keys(b).sort(), ['b', 'g', 'luma', 'n', 'r'], 'four means and a counter are all that is kept');
    assert.equal(b, a, 'the same object every time: nothing is allocated per sample');
    assert.equal(Vision.luma, null, 'the too-dark check stays the detector\'s own (SPEC 13.13)');
    assert.equal(Vision.dark, false);
    Vision.stop();
    assert.equal(Vision.tone(null, 102), null, 'stopping forgets the light');
  } finally { delete globalThis.document; }
});

test('Vision.tone: a hidden page and a picture that cannot be read back teach nothing', () => {
  const log = fakePage(() => { throw new Error('tainted'); });
  try {
    Vision.stop();
    globalThis.document.hidden = true;
    assert.equal(Vision.tone(video, 200), null);
    assert.equal(log.reads.length, 0, 'hidden: not even tried');
    globalThis.document.hidden = false;
    assert.equal(Vision.tone(video, 201), null, 'unreadable: no light, no error');
    assert.equal(Vision.tone(video, 201.2), null);
    assert.equal(log.reads.length, 1, 'and it is not tried again before the next second');
    log.data = () => px(90, 90, 90);
    assert.equal(Vision.tone(video, 202.1).r, 90, 'readable again: light again');
  } finally { Vision.stop(); delete globalThis.document; }
});

test('Vision.sides: out of the same 64 pixels, how bright the picture is from left to right; nothing of a detector cut', () => {
  const d = new Uint8ClampedArray(256).fill(255); for (let i = 0; i < 64; i++) { const v = i % 8 < 2 ? 255 : 40; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; }
  const log = fakePage(() => d);
  try {
    Vision.stop(); assert.equal(Vision.sides(), null, 'no sample yet');
    Vision.tone(video, 300); const c = Vision.sides();
    assert.equal(c.length, 8); assert.ok(c[0] > 0.99 && c[1] > 0.99 && c[4] < 0.03); assert.equal(log.reads.length, 1, 'no second read-back');
    Vision.stop(); assert.equal(Vision.sides(), null);
  } finally { Vision.stop(); delete globalThis.document; }
});

test('Vision.grid: the 64 coarse dots of the last sample of the whole picture, and nothing after stop', () => {
  const d = px(10, 20, 30); d.set([200, 150, 100, 255], 9 * 4);
  fakePage(() => d);
  try {
    Vision.stop(); assert.equal(Vision.grid(), null, 'no sample yet');
    Vision.tone(video, 400); const g = Vision.grid();
    assert.equal(g.length, 256); assert.deepEqual([...g.subarray(0, 4)], [10, 20, 30, 255]); assert.deepEqual([...g.subarray(36, 40)], [200, 150, 100, 255]);
    assert.equal(Vision.grid(), g, 'one array for good');
    Vision.stop(); assert.equal(Vision.grid(), null);
  } finally { Vision.stop(); page.patch = null; delete globalThis.document; }
});

// ---- how the camera draws: noise, sharpness and black of a patch pixel for pixel ----
const rnd = (seed) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
const gauss = (r) => Math.sqrt(-2 * Math.log(r() + 1e-9)) * Math.cos(6.2831853 * r());
test('grainStep: the noise of a flat patch is found, also on a slope; a pattern does not count when flat patches were seen', () => {
  const r = rnd(7), flat = (sigma, slope = 0) => Float32Array.from({ length: 64 }, (_, i) => 120 + slope * (i % 8) + sigma * gauss(r));
  Vision.stop(); let g = null;
  for (let i = 0; i < 8; i++) g = grainStep(flat(6), 40);
  assert.ok(Math.abs(g.noise * 255 - 6) < 1.8, 'sigma 6 of 255: ' + (g.noise * 255).toFixed(2));
  Vision.stop();
  for (let i = 0; i < 8; i++) g = grainStep(flat(2, 9), 40);
  assert.ok(Math.abs(g.noise * 255 - 2) < 0.8, 'a slope is not noise: ' + (g.noise * 255).toFixed(2));
  const checks = Float32Array.from({ length: 64 }, (_, i) => ((i + (i >> 3)) & 1 ? 200 : 60));
  g = grainStep(checks, 40); g = grainStep(checks, 40);
  assert.ok(g.noise * 255 < 3, 'two patterned patches among eight do not raise it: ' + (g.noise * 255).toFixed(2));
  assert.ok(Math.abs(g.black - 40 / 255) < 1e-6, 'the darkest of patch and sample');
  Vision.stop(); assert.equal(Vision.grain(), null, 'stopping forgets it');
});
test('grainStep: a sharp edge reads near 1, one spread over four pixels about a third; a flat patch says nothing', () => {
  const edge = (w) => Float32Array.from({ length: 64 }, (_, i) => 40 + 160 * Math.min(1, Math.max(0, ((i % 8) - 3.5 + w / 2) / w)));
  Vision.stop();
  assert.equal(grainStep(new Float32Array(64).fill(90), 20).sharp, -1, 'no edge: not known');
  assert.ok(grainStep(edge(1), 20).sharp > 0.9);
  Vision.stop();
  const s = grainStep(edge(4), 20).sharp; assert.ok(s > 0.2 && s < 0.4, String(s));
  Vision.stop();
});
test('Vision.tone measures the patch with the sample: one read, 8 x 8 px of the picture pixel for pixel, another spot every time', () => {
  const r = rnd(3); page.patch = Uint8ClampedArray.from({ length: 64 }, () => Math.round(100 + 5 * gauss(r)));
  const log = fakePage(() => px(90, 90, 90));
  try {
    Vision.stop(); Vision.tone(video, 500);
    const g = Vision.grain(); assert.ok(g && g.n === 1 && g.noise > 0.008 && g.noise < 0.035, JSON.stringify(g));
    assert.deepEqual(log.draws[1].slice(3, 5), [8, 8]); assert.equal(log.reads.length, 1);
    Vision.tone(video, 502); assert.notDeepEqual(log.draws[3].slice(1, 3), log.draws[1].slice(1, 3));
  } finally { Vision.stop(); page.patch = null; delete globalThis.document; }
});

test('an old "nobody there" stays good while the next look is on its way, so cover holds on a slow phone', () => {
  assert.equal(fresh(false, 2.4, false), true);
  assert.equal(fresh(false, 2.6, false), false, 'nobody is looking any more: unknown');
  assert.equal(fresh(false, 2.6, true), true, 'a slow look is still a look');
  assert.equal(fresh(false, 8, true), false, 'but not for ever: the camera or the worker has stalled');
  assert.equal(fresh(true, 2.4, true), true);
  assert.equal(fresh(true, 2.6, true), false, 'a sighting that old says nothing about now');
});

/** A phone whose person finder comes over a slow line: `arrive()` is the moment the worker says that it is ready. */
function slowLine() {
  const keep = {}; for (const k of ['document', 'window', 'Worker', 'OffscreenCanvas', 'createImageBitmap']) keep[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  const make = URL.createObjectURL, off = URL.revokeObjectURL, L = { workers: [], asked: 0 }; URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {};
  const set = (k, value) => Object.defineProperty(globalThis, k, { configurable: true, writable: true, value });
  set('document', { hidden: false, createElement: () => ({ getContext: () => ({ setTransform() {}, drawImage() {}, getImageData: () => ({ data: px(90, 90, 90) }) }) }) });
  set('Worker', class { constructor() { L.workers.push(this); } postMessage(m) { if (m.lib) return; L.asked++; } terminate() {} }); set('OffscreenCanvas', class { getContext() { return {}; } }); set('window', { innerWidth: 844, innerHeight: 390 }); set('createImageBitmap', async () => ({ close() {} }));
  L.arrive = async () => { for (const w of L.workers) w.onmessage({ data: { up: 'GPU' } }); await new Promise((r) => setTimeout(r, 5)); };
  L.end = () => { Vision.stop(); URL.createObjectURL = make; URL.revokeObjectURL = off; for (const k in keep) if (keep[k]) Object.defineProperty(globalThis, k, keep[k]); else delete globalThis[k]; };
  return L;
}
test('left while the person finder is still loading: it does not come up blind, and the next match gets it', async () => {
  const L = slowLine(), look = async () => { for (let i = 0; i < 5; i++) { Vision.update(performance.now() / 1000 + 100 + i, 1); await new Promise((r) => setTimeout(r, 2)); } return L.asked; };
  try {
    Vision.start(video); assert.equal(Vision.state, 'loading'); Vision.stop(); assert.equal(Vision.state, 'off', 'whoever asks next may start it');
    const again = Vision.start(video); assert.equal(Vision.state, 'loading'); assert.equal(L.workers.length, 1, 'not loaded twice'); Vision.stop();
    await L.arrive(); assert.equal(Vision.state, 'off', 'loaded, but nobody is looking'); assert.equal(await again, 'off'); assert.equal(await look(), 0);
    assert.equal(await Vision.start(video), 'on'); assert.ok(await look() > 0, 'and now it looks'); assert.equal(L.workers.length, 1, 'kept from before');
  } finally { L.end(); }
});

test('while the finder comes up it says so: the page stands still for moments, and the night picture must not be judged by them (13.13)', async () => {
  const L = slowLine(), was = Vision.passes;
  try {
    Vision.passes = 0; assert.equal(Vision.warming, false, 'not wanted: nothing comes up');
    Vision.start(video); assert.equal(Vision.warming, true); await L.arrive(); assert.equal(Vision.state, 'on'); assert.equal(Vision.warming, true, 'its first looks make its shaders');
    Vision.passes = 3; assert.equal(Vision.warming, false);
    assert.match(readFileSync(new URL('../../src/render/engine.js', import.meta.url), 'utf8'), /o\.ms = [^;]*Vision\.warming[^;]*\? 0 : ms;/, 'the Engine asks');
  } finally { Vision.passes = was; L.end(); }
});

test('coming up ends by itself: where nobody is looked for (Last Stand with friends, friends against bots) the night picture is judged all the same', async () => {
  const L = slowLine(), was = Vision.passes, real = performance.now.bind(performance); let skip = 0; Object.defineProperty(performance, 'now', { configurable: true, writable: true, value: () => real() + skip });
  try {
    Vision.passes = 0; Vision.start(video); await L.arrive(); assert.equal(Vision.state, 'on'); assert.equal(Vision.warming, true);
    skip += 4000; assert.equal(Vision.warming, true, 'somebody may still be looked for'); skip += 2000; assert.equal(Vision.warming, false, 'on for six seconds, and nobody has asked for a look');
    skip += 60000; Vision.update(performance.now() / 1000, 1); assert.equal(Vision.warming, true, 'the match starts a minute later: these are its first looks'); skip += 6000; assert.equal(Vision.warming, false, 'never for longer than some seconds');
  } finally { Vision.passes = was; L.end(); delete performance.now; }
});
test('a line so slow that the finder does not come for a quarter of a minute: the night picture is not waiting for it any longer', async () => {
  const L = slowLine(), was = Vision.passes, real = performance.now.bind(performance); let skip = 0; Object.defineProperty(performance, 'now', { configurable: true, writable: true, value: () => real() + skip });
  try {
    Vision.start(video); assert.equal(Vision.state, 'loading'); skip += 12000; assert.equal(Vision.warming, true); skip += 8000; assert.equal(Vision.state, 'loading'); assert.equal(Vision.warming, false);
    Vision.passes = 0; await L.arrive(); assert.equal(Vision.warming, true, 'it is there: now its first looks make its shaders');
  } finally { Vision.passes = was; L.end(); delete performance.now; }
});
