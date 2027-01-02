// The finder's worker itself (SPEC 11.2.3, 11.2.4), as build.cjs packs it, with the networks and the runtime that ship. Only what a browser has and node has not is played: the canvas, and the cache the files lie in.
import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';
import { gunzipSync } from 'node:zlib';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, basename } from 'node:path';
import { KNOWN, knows } from '../../src/client/finder.js';
import { isSomebody } from '../../src/client/pose.js';
import { jpeg } from './jpeg.mjs';

const { buildRoom } = createRequire(import.meta.url)('../../build.cjs'), N = 320, BASE = 'http://phone/';
/** As much of a canvas as the worker uses: fillRect over all of it, drawImage with the corners in between (bilinear), getImageData of all of it. */
class Ctx {
  constructor(canvas) { this.canvas = canvas; this.data = new Uint8ClampedArray(canvas.width * canvas.height * 4); }
  fillRect() { for (let i = 0; i < this.data.length; i++) this.data[i] = i % 4 === 3 ? 255 : 0; }
  getImageData(x, y, w, h) { assert.deepEqual([x, y, w, h], [0, 0, this.canvas.width, this.canvas.height]); return { data: this.data }; }
  drawImage(from, ...a) {
    const S = from.getContext ? from.getContext().data : from.data, sw = from.width, sh = from.height, [sx, sy, w, h, dx, dy, dw, dh] = a.length === 8 ? a : [0, 0, sw, sh, ...a], W = this.canvas.width, H = this.canvas.height;
    for (let y = Math.max(0, Math.round(dy)); y < Math.min(H, Math.round(dy + dh)); y++) for (let x = Math.max(0, Math.round(dx)); x < Math.min(W, Math.round(dx + dw)); x++) {
      const u = Math.min(sw - 1, Math.max(0, sx + (x + 0.5 - dx) / dw * w - 0.5)), v = Math.min(sh - 1, Math.max(0, sy + (y + 0.5 - dy) / dh * h - 0.5)), i = u | 0, j = v | 0, k = Math.min(sw - 1, i + 1), l = Math.min(sh - 1, j + 1), f = u - i, g = v - j;
      for (let c = 0; c < 4; c++) this.data[4 * (y * W + x) + c] = (S[4 * (j * sw + i) + c] * (1 - f) + S[4 * (j * sw + k) + c] * f) * (1 - g) + (S[4 * (l * sw + i) + c] * (1 - f) + S[4 * (l * sw + k) + c] * f) * g;
    }
  }
}
class Canvas { constructor(w, h) { this.width = w; this.height = h; } getContext() { return this.ctx || (this.ctx = new Ctx(this)); } }
/** A worker of its own memory, out of the files in dir -> say(message): its answer. */
function worker(dir, table) {
  const heard = [], self = { location: { href: BASE }, crypto: webcrypto, postMessage: (m) => heard.shift()(structuredClone(m)) };
  const kept = { match: async (u) => { const f = join(dir, basename(String(u.url || u).split('?')[0])); return existsSync(f) ? new Response(readFileSync(f)) : undefined; }, keys: async () => [], put: async () => {}, delete: async () => true }; self.caches = { open: async () => kept, match: kept.match };
  const box = { self, OffscreenCanvas: Canvas, performance, console, WebAssembly, URL, Response, Request, DecompressionStream, Blob, TextDecoder, TextEncoder, setTimeout, clearTimeout, queueMicrotask, caches: self.caches, crypto: webcrypto, navigator: { userAgent: 'x', hardwareConcurrency: 1 }, location: self.location, atob, btoa, fetch: async () => { throw new Error('the files are here: nothing is asked of any site'); } };
  box.globalThis = box; vm.createContext(box); vm.runInContext(gunzipSync(Buffer.concat(table.find.run.parts.map((p, i) => readFileSync(join(dir, `room-find-run-${i + 1}.bin`))))).toString(), box);
  return (m) => new Promise((ok) => { heard.push(ok); self.onmessage({ data: m }); });
}
const PIC = jpeg(Buffer.from(KNOWN.src.split(',')[1], 'base64')), known = () => ({ ...PIC, close() {} }), is = { x: KNOWN.x, y: KNOWN.y, w: KNOWN.w, h: KNOWN.h };

test('the packed worker finds the person in the known picture, learns the points and gives 36 numbers for each of those it was asked about; when their network does not come up, or there is no memory for it, it says so, and every look has an answer', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'room-')), grow = WebAssembly.Memory.prototype.grow;
  try {
    const table = await buildRoom(dir), own = { own: table, base: BASE, cache: 'a', n: N, score: 0.05 }, points = { pose: table, base: BASE, cache: 'b', n: N, is }, look = (say, most) => say({ id: 7, n: N, pic: known(), most });
    const say = worker(dir, table); assert.deepEqual(await say({ ...own, known: known() }), { up: 'OWN' });
    let r = await look(say, 2); assert.equal(r.id, 7); assert.ok(knows(r.list)); assert.ok(r.list.every((b) => !b.p), 'before it has learnt them a look is as it always was'); assert.equal(r.pose, 0);
    const broken = { ...table, pose: { net: { ...table.pose.net, parts: table.pose.net.parts.slice(1) } } }; assert.ok((await say({ ...points, pose: broken, known: known() })).unposed, 'a file that is not whole'); r = await look(say, 2); assert.ok(knows(r.list), 'the finder goes on'); assert.ok(r.list.every((b) => !b.p));
    assert.deepEqual(await say({ ...points, known: known() }), { posed: true }, 'the knees and ankles in the known picture are where they are');
    for (const most of [0, 1, 2]) {
      r = await look(say, most); assert.ok(knows(r.list)); const asked = r.list.filter((b) => b.p); assert.equal(asked.length, Math.min(most, r.list.length)); assert.equal(r.pose > 0, most > 0);
      for (const b of asked) { assert.equal(b.p.length, 36, 'twelve points, none of a face'); for (let i = 0; i < 36; i += 3) assert.ok(b.p[i] > -0.5 && b.p[i] < 1.5 && b.p[i + 1] > -0.5 && b.p[i + 1] < 1.5 && b.p[i + 2] >= 0 && b.p[i + 2] < 1.5); assert.equal(typeof isSomebody(b.p, b), 'boolean'); }
      for (const b of r.list) assert.deepEqual(Object.keys(b).filter((k) => !['x', 'y', 'w', 'h', 'score', 'p'].includes(k)), [], 'and nothing else comes out');
    }
    // No memory for a second network (an old phone): what vision.js goes by when it takes another worker without the points (giveUp)
    const poor = worker(dir, table); assert.deepEqual(await poor({ ...own, known: known() }), { up: 'OWN' }); WebAssembly.Memory.prototype.grow = () => { throw new RangeError('no memory left'); };
    assert.ok(knows((await look(poor, 0)).list), 'the finder alone needs no more'); assert.ok((await poor({ ...points, known: known() })).unposed); for (let i = 0; i < 2; i++) { r = await look(poor, 2); assert.equal(r.id, 7, 'an answer all the same'); assert.ok(r.list === null || knows(r.list), 'no list, never a wrong one'); }
  } finally { WebAssembly.Memory.prototype.grow = grow; rmSync(dir, { recursive: true, force: true }); }
});
