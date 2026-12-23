// The androids' pack: small enough, whole, and read back by the game's own inflate exactly as it was written.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Trooper, LOOKS } from '../../src/render/trooper.js';

const text = fs.readFileSync(new URL('../../assets/trooper-pack.js', import.meta.url), 'utf8');
const D = JSON.parse(text.slice('window.PT_TROOPER='.length, text.lastIndexOf(';')));

test('androids: the pack is under 700 KB, two WebP pictures, three levels inside the triangle budget', () => {
  assert.ok(text.length < 700e3, String(text.length));
  assert.match(D.a, /^data:image\/webp;base64,/); assert.match(D.b, /^data:image\/webp;base64,/);
  assert.deepEqual(D.lods.map((l, i) => l.plain / 3 <= [7200, 3200, 1300][i]), [true, true, true]);
  assert.equal(D.bones.length, 24); assert.ok(LOOKS.length >= 3);
});
test('androids: the small inflate reads what zlib wrote (this pack, stored and fixed blocks)', () => {
  const geo = Buffer.from(D.geo, 'base64'), want = zlib.inflateRawSync(geo);
  assert.equal(want.length, D.raw);
  assert.ok(Buffer.from(Trooper._inflate(geo, D.raw)).equals(want));
  const some = want.subarray(0, 70000);
  for (const opt of [{ level: 0 }, { strategy: zlib.constants.Z_FIXED }]) assert.ok(Buffer.from(Trooper._inflate(zlib.deflateRawSync(some, opt), some.length)).equals(some));
});
