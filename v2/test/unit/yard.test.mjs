// What the yard draws (src/render/arena3d.js and its pictures in assets/range-pack.js, made by tools/range): nothing may
// stand in the play area, because nothing there is solid (src/core/arena.js). The ground lies flat; the fence keeps to the
// strip along the outer walls nobody can walk in (0.38 m); the far things and the sky are behind the walls or overhead.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ARENA } from '../../src/core/arena.js';
import { MOVE_R } from '../../src/core/const.js';
import { yardShapes, PLACE } from '../../src/render/arena3d.js';

const text = readFileSync(new URL('../../assets/range-pack.js', import.meta.url), 'utf8');
const pack = JSON.parse(text.slice(text.indexOf('=') + 1, text.lastIndexOf(';')));
const FLAT = 0.03, OVERHEAD = 2.1, STRIP = MOVE_R + 0.01;

/** Width and height of a WebP picture, from its first bytes. */
function size(b64) {
  const b = Buffer.from(b64.slice(0, 64), 'base64'), kind = b.toString('latin1', 12, 16);
  if (kind === 'VP8X') return [1 + b.readUIntLE(24, 3), 1 + b.readUIntLE(27, 3)];
  if (kind === 'VP8 ') return [b.readUInt16LE(26) & 0x3fff, b.readUInt16LE(28) & 0x3fff];
  const v = b.readUInt32LE(21); return [1 + (v & 0x3fff), 1 + ((v >> 14) & 0x3fff)];
}
test('nothing is drawn in the play area that is not solid: no cover, no boxes, nothing to walk through', () => {
  let n = 0; const seen = [], shapes = yardShapes(Object.assign({}, PLACE, pack.m));
  for (const [name, s] of Object.entries(shapes)) {
    for (let i = 0; i < s.idx.length; i += 3) {
      n++;
      const t = [0, 1, 2].map((k) => [0, 1, 2].map((c) => s.pos[s.idx[i + k] * 3 + c]));
      for (let a = 0; a <= 6; a++) for (let b = 0; a + b <= 6; b++) {                     // points all over the triangle, not its corners alone
        const u = a / 6, v = b / 6, w = 1 - u - v, p = [0, 1, 2].map((c) => t[0][c] * w + t[1][c] * u + t[2][c] * v);
        if (p[1] < FLAT || p[1] > OVERHEAD) continue;
        const inside = Math.min(ARENA.maxX - Math.abs(p[0]), ARENA.maxZ - Math.abs(p[2]));
        if (inside > STRIP) { seen.push(`${name} ${p.map((q) => q.toFixed(2))} (${inside.toFixed(2)} m from the wall)`); a = b = 9; }
      }
    }
  }
  assert.ok(n > 500, n + ' triangles read'); assert.deepEqual(seen.slice(0, 5), [], seen.length + ' triangles stand in the yard');
});
test('the ground is whole and flat under the yard and far beyond, and the far wall is behind every outer wall', () => {
  const { ground, dome } = yardShapes(Object.assign({}, PLACE, pack.m));
  for (let i = 1; i < ground.pos.length; i += 3) assert.equal(ground.pos[i], 0);
  for (let i = 3; i < ground.pos.length; i += 3) assert.ok(Math.abs(ground.pos[i]) > ARENA.maxX + 8 || Math.abs(ground.pos[i + 2]) > ARENA.maxZ + 8, 'the ground ends at ' + ground.pos.slice(i, i + 3));
  for (let i = 0; i < dome.pos.length; i += 3) assert.ok(Math.abs(dome.pos[i]) > ARENA.maxX + 8 || Math.abs(dome.pos[i + 2]) > ARENA.maxZ + 8 || dome.pos[i + 1] > 50, 'far wall at ' + dome.pos.slice(i, i + 3));
});
test('every pole of the fence stands on the edge of the yard, outside the net', () => {
  const { poles } = yardShapes();
  assert.ok(poles.at.length >= 20);
  for (const [x, z] of poles.at) { const out = Math.max(Math.abs(x) - ARENA.maxX, Math.abs(z) - ARENA.maxZ); assert.ok(out > 0 && out < 0.2, `pole at ${x}, ${z}`); }
});
test('the pack holds the four pictures of the place, none bigger than allowed, and keeps to its budget', () => {
  assert.equal(pack.v, 2);
  assert.deepEqual(Object.keys(pack.i).sort(), ['macro', 'micro', 'pano', 'tile']);
  assert.deepEqual(size(pack.i.pano), [4096, 2048]);                                       // the one picture that may be this big
  for (const n of ['macro', 'tile', 'micro']) { const [w, h] = size(pack.i[n]); assert.ok(w <= 2048 && h <= 2048 && w === h, `${n} ${w} x ${h}`); }
  assert.ok(text.length < 2.25e6, text.length + ' bytes');
  assert.match(pack.m.src, /polyhaven\.com.*CC0/);                                         // where the photograph is from, and that it is free
});
test('the asphalt is grain all over, not lines: nowhere smeared, nowhere without grain, and no crack twice within 6 m', () => {
  const g = pack.m.grain; assert.ok(g, 'tools/range/pack.py measures the pictures it packs');      // streak: 0 = grain, 1 = lines, the worst of 16 x 16 windows of 0.8 m
  assert.ok(g.streak <= 0.3, 'tile, most streaky window ' + g.streak); assert.ok(g.fine <= 0.3, 'micro, most streaky window ' + g.fine);
  assert.ok(g.grain[0] >= 7 && g.grain[1] <= 3 * g.grain[0], 'weakest and strongest grain ' + g.grain);
  assert.ok(g.twice < 0.85, 'two pieces of crack within 6 m are alike to ' + g.twice);              // 0.9 and more: the same crack again; two straight cracks with moss come to 0.77
});
test('the light the code knows before the pack is there is the light of the pack', () => {
  for (const k of ['h', 'c', 'kerb', 'psi', 'es', 'e0', 'e1', 'gut', 'half', 'tile', 'micro', 'verge', 'far', 'sun', 'sunE', 'skyE', 'shade', 'ground']) assert.deepEqual(PLACE[k], pack.m[k], k);
  assert.ok(Math.abs(Math.hypot(...PLACE.sun) - 1) < 1e-3 && PLACE.sun[1] > 0.5);
});
