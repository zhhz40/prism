// The finder of people must really find people (SPEC 11.2.3): two ways, a known picture, and another way when one is blind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { KNOWN, knows, people, places, toNumbers, waysOf } from '../../src/client/finder.js';
let Vision; const fresh = async () => { ({ Vision } = await import('../../src/client/vision.js?' + Math.random())); };
import { View } from '../../src/core/view.js';
const ROOT = fileURLToPath(new URL('../..', import.meta.url)); View.w = 844; View.h = 390; View.rot = 0;

test('an iPhone takes the finder that needs no graphics chip first, other phones the quicker one; each has the other behind it', () => {
  assert.deepEqual(waysOf(true), ['own', 'gl']); assert.deepEqual(waysOf(false), ['gl', 'own']);
});
test('the known picture: small, in the page itself; only an answer that shows the person in it is right', () => {
  assert.match(KNOWN.src, /^data:image\/jpeg;base64,/); assert.ok(KNOWN.src.length < 3000);
  const right = { x: KNOWN.x + 0.02, y: KNOWN.y, w: KNOWN.w, h: KNOWN.h - 0.05, score: 0.8 };
  assert.equal(knows([right]), true); assert.equal(knows([]), false, 'blind'); assert.equal(knows(null), false); assert.equal(knows([{ ...right, score: 0.2 }]), false, 'not sure'); assert.equal(knows([{ ...right, x: 0.7 }]), false, 'somewhere else');
});
test('the network answers in places and sizes: one box for each person, the surest first, in shares of the picture', () => {
  const A = places(); assert.equal(A.length, 4 * 19206);
  const sure = new Float32Array(19206), at = new Float32Array(4 * 19206), i = 9 * (40 * 20 + 20), j = 9 * (40 * 5 + 5);      // 320 / 8 = 40 places a row; the middle of the picture, and a place up on the left
  sure[i] = 0.9; sure[i + 1] = 0.6; sure[j] = 0.7; at[4 * i + 2] = Math.log(2); at[4 * i + 1] = 0.5; sure[3] = 0.05; at[4 * (i + 1) + 2] = Math.log(2); at[4 * (i + 1) + 1] = 0.3;
  const list = people(sure, at, 0.1); assert.equal(list.length, 2, 'the two that lie over each other are one person'); assert.ok(Math.abs(list[0].score - 0.9) < 1e-6 && Math.abs(list[1].score - 0.7) < 1e-6);
  const b = list[0]; assert.ok(Math.abs(b.w - 24 / 320) < 1e-6 && Math.abs(b.h - 48 / 320) < 1e-6); assert.ok(Math.abs(b.x + b.w / 2 - (20.5 * 8 + 12) / 320) < 1e-6 && Math.abs(b.y + b.h / 2 - 20.5 * 8 / 320) < 1e-6);
  const many = new Float32Array(19206); for (let k = 0; k < 40; k++) many[9 * (40 * (k >> 2) * 4 + 9 * (k & 3))] = 0.5; assert.ok(people(many, at, 0.1).length <= 10);
});
test('the picture as the network wants it: three layers from -1 to 1', () => { assert.deepEqual([...toNumbers(Uint8ClampedArray.from([0, 255, 0, 255, 255, 0, 255, 255]), 2, new Float32Array(6))], [-1, 1, 1, -1, -1, 1]); });

/* ---------- the whole way through vision.js, with workers that are played ---------- */
const LEGS = { x: KNOWN.x, y: KNOWN.y, w: KNOWN.w, h: KNOWN.h, score: 0.9 }, px = (r, g, b) => { const a = new Uint8ClampedArray(256); for (let i = 0; i < 256; i += 4) { a[i] = r; a[i + 1] = g; a[i + 2] = b; a[i + 3] = 255; } return a; };
/** ways: what each worker says when it comes up: 'up' or 'down'. L.says(worker, known) -> the list it answers with */
function phone(ways, says) {
  const keep = {}; for (const k of ['document', 'window', 'Worker', 'OffscreenCanvas', 'createImageBitmap', 'Image']) keep[k] = Object.getOwnPropertyDescriptor(globalThis, k);
  const make = URL.createObjectURL, off = URL.revokeObjectURL, L = { workers: [], looks: 0, known: 0, drawn: null }; URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {};
  const set = (k, value) => Object.defineProperty(globalThis, k, { configurable: true, writable: true, value });
  set('document', { hidden: false, createElement: () => ({ getContext: () => ({ setTransform() {}, drawImage(what) { L.drawn = what; }, getImageData: () => ({ data: px(190, 190, 190) }) }) }) });
  set('Image', class { set src(v) { this.data = v; queueMicrotask(() => this.onload()); } });
  set('Worker', class {
    constructor() { this.n = L.workers.push(this) - 1; }
    postMessage(m) {
      if (m.lib || m.own) { this.hello = m; const a = ways[this.n] || 'down'; queueMicrotask(() => this.onmessage({ data: a === 'down' ? { down: 'wrong answer' } : { up: 'GPU' } })); return; }
      const known = m.pic.of === 'known'; L.looks++; if (known) L.known++; queueMicrotask(() => { if (!this.gone) this.onmessage({ data: { id: m.id, list: says(this.n, known), ms: 30 } }); });
    }
    terminate() { this.gone = true; }
  });
  set('OffscreenCanvas', class { getContext() { return {}; } }); set('window', { innerWidth: 844, innerHeight: 390 }); set('createImageBitmap', async () => ({ of: L.drawn && L.drawn.data ? 'known' : 'camera', close() {} }));
  L.t = performance.now() / 1000; L.run = async (s, shot = -9) => { for (let i = 0; i < s * 10; i++) { L.t += 0.1; L.clock = L.t; Vision.update(L.t, 1, { yaw: 0, pitch: 0, tan: 0.35, shot, gap: 1 / 60 }); await new Promise((r) => setImmediate(r)); await new Promise((r) => setImmediate(r)); } };
  const real = performance.now.bind(performance); Object.defineProperty(performance, 'now', { configurable: true, writable: true, value: () => (L.clock ? L.clock * 1000 : real()) });
  L.end = () => { Vision.stop(); delete performance.now; URL.createObjectURL = make; URL.revokeObjectURL = off; for (const k in keep) if (keep[k]) Object.defineProperty(globalThis, k, keep[k]); else delete globalThis[k]; };
  return L;
}
const video = { videoWidth: 1280, videoHeight: 720, readyState: 4 };
test('a finder that goes blind in the middle of a match is found out and the other one takes over; until then "nobody" is not believed', async () => {
  await fresh(); let blind = false; const L = phone(['up', 'up'], (n, known) => (n === 0 && blind ? [] : known ? [LEGS] : [{ x: 0.4, y: 0.2, w: 0.2, h: 0.7, score: 0.9 }]));
  Vision.ways = ['gl', 'gl2'];
  try {
    assert.equal(await Vision.start(video), 'on'); assert.ok(L.workers[0].hello.known, 'it got the known picture before it was believed'); assert.equal(L.workers[0].hello.is.sure, KNOWN.sure);
    await L.run(4); assert.equal(Vision.seen, true); assert.equal(L.known, 0, 'who finds people need not prove it');
    blind = true; await L.run(3); assert.equal(Vision.seen, false); await L.run(9);
    assert.ok(L.known >= 2, 'asked about the known picture'); assert.equal(L.workers.length, 2); assert.equal(L.workers[0].gone, true); assert.equal(Vision.state, 'on'); assert.equal(Vision.way, 'gl2'); await L.run(2); assert.equal(Vision.seen, true, 'the other one sees them');
  } finally { Vision.ways = null; L.end(); }
});
test('really nobody there: the finder finds the known person and stays; "nobody" goes on being believed', async () => {
  await fresh(); const L = phone(['up'], (n, known) => (known ? [LEGS] : [])); Vision.ways = ['gl', 'gl2'];
  try { assert.equal(await Vision.start(video), 'on'); await L.run(40); assert.equal(Vision.seen, false); assert.ok(L.known >= 2 && L.known <= 6, 'now and then: ' + L.known); assert.ok(L.known < L.looks / 15); assert.equal(L.workers.filter((w) => w.gone).length, 0); } finally { Vision.ways = null; L.end(); }
});
test('a slow phone, whose looks take a second each, is not asked to prove itself more than once in twenty looks: the looks are for the friend', async () => {
  await fresh(); const L = phone(['up'], (n, known) => (known ? [LEGS] : [])); Vision.ways = ['gl']; Vision.slowMs = 1e9;
  try { await Vision.start(video); await L.run(1); let n = 0; for (let i = 0; i < 40; i++) { Vision.ms = 1000; await L.run(1, L.t); n = L.known; Vision.ms = 1000; } assert.ok(n <= 14, 'asked ' + n); } finally { Vision.ways = null; L.end(); }
});
test('the worker passes its canvas and the page too: without one the page takes a canvas without a graphics chip in some browsers', () => {
  const s = readFileSync(join(ROOT, 'src/client/vision.js'), 'utf8'), page = s.slice(s.indexOf('async function boot()')); assert.match(page, /canvas: document\.createElement\('canvas'\)/); assert.match(page, /if \(pic && !knows\(boxes\(r\)\)\) throw/);
});
test('this phone cannot see people: it says so, and goes on saying it', () => {
  const s = readFileSync(join(ROOT, 'src/hud/hud.js'), 'utf8'); assert.match(s, /pose\.vision === 'failed'\) chip\(n\+\+, sh \? 'People not seen' : 'This phone can\\'t see people', 'warn'\)/);
});
