// The finder of people must really find people (SPEC 11.2.3): two ways, a known picture, and another way when one is blind.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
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
  const make = URL.createObjectURL, off = URL.revokeObjectURL, L = { workers: [], looks: 0, known: 0, drawn: null, taught: [], points: null, asked: [] }; URL.createObjectURL = () => 'blob:x'; URL.revokeObjectURL = () => {};
  const set = (k, value) => Object.defineProperty(globalThis, k, { configurable: true, writable: true, value });
  set('document', { hidden: false, createElement: () => ({ getContext: () => ({ setTransform() {}, fillRect() {}, drawImage(what) { L.drawn = what; }, getImageData: () => ({ data: px(190, 190, 190) }) }) }) });
  set('Image', class { set src(v) { this.data = v; queueMicrotask(() => this.onload()); } });
  set('Worker', class {
    constructor() { this.n = L.workers.push(this) - 1; }
    postMessage(m) {
      if (m.pose) { L.taught.push(m); const a = L.points && L.points(this.n, m); if (a) queueMicrotask(() => { if (!this.gone) this.onmessage({ data: a }); }); return; }
      if (m.lib || m.own) { this.hello = m; const a = ways[this.n] || 'down'; queueMicrotask(() => this.onmessage({ data: a === 'down' ? { down: 'wrong answer' } : { up: 'GPU' } })); return; }
      const known = m.pic.of === 'known'; L.looks++; L.asked.push(m); if (known) L.known++; queueMicrotask(() => { if (!this.gone) this.onmessage({ data: { id: m.id, list: says(this.n, known), ms: 30 } }); });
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

/* ---------- the points of the body: a second network for the same worker (SPEC 11.2.4) ---------- */
/** The files of our own finder and of the points beside the game, as build.cjs lays them, and a cache for them. */
function shelf(t, fault = () => false, other = () => false) {
  const web = {}, lay = (route, kind, text) => { const z = gzipSync(Buffer.from(text)); web[`room-${route}-${kind}-1.bin`] = z; return { len: text.length, parts: [[z.length, createHash('sha256').update(z).digest('hex')]] }; }, all = new Map(), asked = [];
  const table = { cpu: { ort: lay('cpu', 'ort', 'runtime') }, find: { run: lay('find', 'run', '/* worker */'), net: lay('find', 'net', 'finder') }, pose: { net: lay('pose', 'net', 'points') } }; table.find.ort = { ...table.cpu.ort, of: 'cpu' };
  const url = (r) => (typeof r === 'string' ? r : r.url), keep = {}, set = (k, value) => { keep[k] = Object.getOwnPropertyDescriptor(globalThis, k); Object.defineProperty(globalThis, k, { configurable: true, writable: true, value }); };
  set('self', globalThis); set('location', { href: 'https://x/prism/index.html' }); set('__ROOM__', t === null ? null : { ...table, ...t });
  set('caches', { has: async (n) => all.has(n), delete: async (n) => all.delete(n), open: async (n) => { if (!all.has(n)) all.set(n, new Map()); const m = all.get(n); return { async add(r) { const f = url(r).split('/').pop().split('?')[0]; asked.push(f); const no = fault(f); if (no === 'space') throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); if (no || !web[f]) throw new TypeError('Failed to fetch'); m.set(url(r), other(f) ? gzipSync(Buffer.from('another network')) : web[f]); }, async match(r) { const b = m.get(url(r)); return b && { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }; }, async delete(r) { return m.delete(url(r)); }, async keys() { return [...m.keys()].map((u) => ({ url: u })); } }; } });
  return { asked, all, end: () => { for (const k in keep) if (keep[k]) Object.defineProperty(globalThis, k, keep[k]); else delete globalThis[k]; } };
}
const soon = async (is, n = 400) => { for (let i = 0; i < n && !is(); i++) await new Promise((r) => setTimeout(r, 5)); assert.ok(is(), 'in time: ' + is); }, THEM = { x: 0.4, y: 0.2, w: 0.2, h: 0.7, score: 0.9 };
test('the points of the body: once our own finder is up their network is brought, the same worker learns it on the known picture; before that each look is as it always was', async () => {
  const S = shelf(); await fresh(); const L = phone(['up'], (n, known) => (known ? [LEGS] : [THEM])); let say = null; L.points = () => null; Vision.ways = ['own'];
  try {
    assert.equal(await Vision.start(video), 'on', 'the finder does not wait for them'); assert.equal(Vision.way, 'own'); assert.equal(Vision.points, false);
    await soon(() => L.taught.length === 1); assert.ok(S.all.has('prismpose-1') && S.all.get('prismpose-1').size === 1, 'in a cache of their own'); assert.equal(S.all.get('prismfind-1').size > 0, true);
    const m = L.taught[0]; assert.equal(m.cache, 'prismpose-1'); assert.equal(m.n, 320); assert.ok(m.pose.pose.net && m.known && m.known.of === 'known'); assert.deepEqual(m.is, { x: KNOWN.x, y: KNOWN.y, w: KNOWN.w, h: KNOWN.h });
    await L.run(1); assert.equal(L.looks, 0, 'the worker is busy with it: no look lies waiting and grows old'); say = L.workers[0]; say.onmessage({ data: { posed: true } }); assert.equal(Vision.points, true);
    await L.run(2); assert.ok(L.looks > 3); assert.ok(L.asked.every((a) => a.most === 2), 'every look asks how the two nearest to the crosshair stand'); assert.equal(Vision.seen, true); assert.equal(L.workers.length, 1, 'one worker, one runtime'); assert.equal(L.taught.length, 1);
  } finally { Vision.ways = null; L.end(); S.end(); }
});
test('the points do not come up: the game is exactly as before, and it does not try again; their files do not come: the same; a phone whose finder is the other one never asks for them', async () => {
  for (const [name, t, ways, points, fault, n] of [['wrong answer on the known picture', {}, ['own'], () => ({ unposed: 'wrong answer' }), undefined, 1], ['no such files in this version', { pose: undefined }, ['own'], null, undefined, 0], ['the line is broken', {}, ['own'], null, (f) => /pose/.test(f), 0], ['the other finder', {}, ['gl'], null, undefined, 0]]) {
    const S = shelf(t, fault); await fresh(); const L = phone(['up', 'up'], (w, known) => (known ? [LEGS] : [THEM])); L.points = points; Vision.ways = ways;
    try {
      assert.equal(await Vision.start(video), 'on', name); if (n) await soon(() => L.taught.length === n); else await new Promise((r) => setTimeout(r, 40));
      await L.run(3); assert.equal(L.taught.length, n, name); assert.equal(Vision.points, false); assert.ok(L.looks > 5, name + ' ' + L.looks); assert.ok(L.asked.every((a) => !a.most), name); assert.equal(Vision.seen, true, name); assert.equal(Vision.state, 'on');
      if (ways[0] === 'gl') assert.equal(S.asked.length, 0, 'nothing of ours is loaded there');
    } finally { Vision.ways = null; L.end(); S.end(); }
  }
});
test('the line broke while their network came: the next match asks again, and gets what is missing', async () => {
  let broken = true; const S = shelf({}, (f) => broken && /pose/.test(f)); await fresh(); const L = phone(['up'], (n, known) => (known ? [LEGS] : [THEM])); L.points = () => ({ posed: true }); Vision.ways = ['own'];
  try { await Vision.start(video); await soon(() => S.asked.filter((f) => /pose/.test(f)).length === 4, 2000); await new Promise((r) => setTimeout(r, 30)); assert.equal(Vision.points, false); Vision.stop(); broken = false; assert.equal(await Vision.start(video), 'on'); await soon(() => Vision.points); } finally { Vision.ways = null; L.end(); S.end(); }
});
test('a phone that has no room for their network, and a page that is older than the game beside it: the files would come to nothing at every match again, so they are not asked for a second time', async () => {
  for (const [name, fault, other, n] of [['no room', (f) => /pose/.test(f) && 'space', undefined, 1], ['another version', undefined, (f) => /pose/.test(f), 4]]) {
    const S = shelf({}, fault, other), pose = () => S.asked.filter((f) => /pose/.test(f)).length; await fresh(); const L = phone(['up'], (k, known) => (known ? [LEGS] : [THEM])); L.points = () => ({ posed: true }); Vision.ways = ['own'];
    try { await Vision.start(video); await soon(() => pose() === n, 2000); await new Promise((r) => setTimeout(r, 30)); for (let i = 0; i < 3; i++) { Vision.stop(); assert.equal(await Vision.start(video), 'on', name); await new Promise((r) => setTimeout(r, 30)); } assert.equal(pose(), n, name + ': asked for ' + pose() + ' times'); assert.equal(Vision.points, false); await L.run(2); assert.equal(Vision.seen, true, 'the finder is as good as ever'); } finally { Vision.ways = null; L.end(); S.end(); }
  }
});
test('the worker dies of the second network: another one comes, without it, and that is not held against our finder', async () => {
  const S = shelf(); await fresh(); const L = phone(['up', 'up', 'up'], (n, known) => (known ? [LEGS] : [THEM])); L.points = () => null; Vision.ways = ['own'];
  try {
    await Vision.start(video); await soon(() => L.taught.length === 1); L.clock = L.t; L.workers[0].onerror({}); await soon(() => L.workers.length === 2 && Vision.way === 'own');
    await L.run(2); assert.equal(L.workers[0].gone, true); assert.equal(Vision.seen, true); assert.equal(L.taught.length, 1, 'not again'); assert.equal(Vision.points, false);
    L.workers[1].onerror({}); await soon(() => L.workers.length === 3); await L.run(1); assert.equal(Vision.state, 'on', 'it has still its second try');
  } finally { Vision.ways = null; L.end(); S.end(); }
});
test('no memory is left for the second network: the runtime is broken from then on and no look has an answer. Another worker of our own comes at once, with the finder alone; only if that one fails too the other finder has its turn', async () => {
  for (const [name, say] of [['while it is loaded', { unposed: "Can't create a session. ERROR_CODE: 6, ERROR_MESSAGE: std::bad_alloc" }], ['while it runs', { posed: true }]]) {
    const S = shelf(); await fresh(); let sick = false, both = false; const L = phone(['up', 'up', 'up'], (n, known) => ((n === 0 && sick) || (n === 1 && both) ? null : known ? [LEGS] : [THEM])); L.points = () => { sick = true; return say; }; Vision.ways = ['own', 'gl'];
    try {
      assert.equal(await Vision.start(video), 'on'); await soon(() => L.taught.length === 1); await L.run(1.2); assert.equal(L.workers[0].gone, true, name + ': it goes');
      await soon(() => L.workers.length === 2 && Vision.way === 'own'); assert.ok(L.workers[1].hello.own, name + ': our own finder again, not the one that needs a graphics chip'); await L.run(2); assert.equal(Vision.seen, true, name); assert.equal(L.taught.length, 1, 'and it is not taught again'); assert.equal(Vision.points, false);
      both = true; await L.run(4); await soon(() => L.workers.length === 3); assert.ok(L.workers[2].hello.lib, 'the finder itself is broken: the other way, as ever'); await L.run(2); assert.equal(Vision.seen, true);
    } finally { Vision.ways = null; L.end(); S.end(); }
  }
});
test('the worker never says whether it has learnt them: after a while the looks go on without', async () => {
  const S = shelf(); await fresh(); const L = phone(['up', 'up'], (n, known) => (known ? [LEGS] : [THEM])); L.points = () => null; Vision.ways = ['own'];
  try { await Vision.start(video); await soon(() => L.taught.length === 1); await L.run(1); assert.equal(L.looks, 0); await L.run(8); assert.ok(L.looks > 5); assert.ok(L.asked.every((a) => !a.most)); assert.equal(Vision.seen, true); } finally { Vision.ways = null; L.end(); S.end(); }
});
test('the worker itself: a second network for it, never a point of a face, and the looks go on when it fails', () => {
  const s = readFileSync(join(ROOT, 'src/client/finder.worker.js'), 'utf8'); assert.match(s, /unposed/); assert.match(s, /new Float32Array\(36\)/, 'twelve points, three numbers each'); assert.match(s, /catch \(x\) \{ for \(const b of list\) b\.p = null; \}/);
  const p = readFileSync(join(ROOT, 'src/client/pose.js'), 'utf8'); assert.ok(!/nose|eye[LR]|ear[LR]/.test(p));
});
