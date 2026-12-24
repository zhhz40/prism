// What the yard's pack draws (assets/range-pack.js, made by tools/range): nothing may stand in the play area, because nothing
// there is solid (src/core/arena.js). Scenery lies flat on the floor, keeps to the strip along the outer walls nobody can
// walk in (0.38 m), hangs overhead, or is behind the walls.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { ARENA } from '../../src/core/arena.js';
import { MOVE_R } from '../../src/core/const.js';

const text = readFileSync(new URL('../../assets/range-pack.js', import.meta.url), 'utf8');
const pack = JSON.parse(text.slice(text.indexOf('=') + 1, text.lastIndexOf(';'))), bin = Buffer.from(pack.b, 'base64'), K = pack.m.pr / 32767;
const FLAT = 0.03, OVERHEAD = 2.1, STRIP = MOVE_R + 0.01;

/** Every drawn triangle as nine numbers (metres). */
function* triangles() {
  for (const [name, m] of Object.entries(pack.m.mesh)) {
    const wide = m.nv > 65535, at = (i) => (wide ? bin.readUInt32LE(m.i + i * 4) : bin.readUInt16LE(m.i + i * 2));
    for (let i = 0; i < m.ni; i += 3) {
      const t = [name]; for (let k = 0; k < 3; k++) { const v = at(i + k); for (let c = 0; c < 3; c++) t.push(bin.readInt16LE(m.p + v * 6 + c * 2) * K); }
      yield t;
    }
  }
}
test('nothing is drawn in the play area that is not solid: no cover, no boxes, nothing to walk through', () => {
  let n = 0; const seen = [];
  for (const t of triangles()) {
    n++;
    for (let a = 0; a <= 6; a++) for (let b = 0; a + b <= 6; b++) {                       // points all over the triangle, not its corners alone
      const u = a / 6, v = b / 6, w = 1 - u - v, p = [0, 1, 2].map((c) => t[1 + c] * w + t[4 + c] * u + t[7 + c] * v);
      if (p[1] < FLAT || p[1] > OVERHEAD) continue;
      const inside = Math.min(ARENA.maxX - Math.abs(p[0]), ARENA.maxZ - Math.abs(p[2]));
      if (inside > STRIP) { seen.push(`${t[0]} ${p.map((q) => q.toFixed(2))} (${inside.toFixed(2)} m from the wall)`); a = b = 9; }
    }
  }
  assert.ok(n > 10000, n + ' triangles read'); assert.deepEqual(seen.slice(0, 5), [], seen.length + ' triangles stand in the yard');
});
test('no shadow box of the pack stands in the play area either', () => {
  for (const o of pack.m.occ) if (o.length === 6) {
    const inside = o[0] < ARENA.maxX - STRIP && o[3] > ARENA.minX + STRIP && o[2] < ARENA.maxZ - STRIP && o[5] > ARENA.minZ + STRIP;
    assert.ok(!inside || o[1] > OVERHEAD, 'casts a shadow from inside the yard: ' + o);
  }
});
test('the pack keeps to its budget', () => { assert.ok(pack.m.tris <= 34000, pack.m.tris + ' triangles'); assert.ok(text.length < 3.1e6, text.length + ' bytes'); });
