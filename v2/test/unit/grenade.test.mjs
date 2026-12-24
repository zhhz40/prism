// The hand grenades of props.js: one model for the world and for the hands that hold it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const lib = { exports: {} }; new Function('module', 'exports', readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'))(lib, lib.exports); globalThis.THREE = lib.exports;
const { grenadeParts, geoNade, geoFlash } = await import('../../src/render/props.js');

const box = (g) => { g.computeBoundingBox(); const b = g.boundingBox; return [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z]; };
const tris = (g) => (g.index ? g.index.count : g.attributes.position.count) / 3;

for (const kind of ['nade', 'flash']) {
  test(kind + ': body, lever and pin apart, the size of a real one', () => {
    const p = grenadeParts(kind);
    assert.deepEqual(Object.keys(p).sort(), ['body', 'lever', 'pin']);
    const [w, h, d] = box(p.body);
    assert.ok(Math.max(w, d) > 0.036 && Math.max(w, d) < 0.07, `${w} x ${d} m across`);
    assert.ok(h > 0.09 && h < 0.14, h + ' m tall');
    for (const g of Object.values(p)) { const a = g.attributes.position.array; assert.ok(a.length && a.every(Number.isFinite)); for (const n of ['normal', 'uv', 'color', 'aFx']) assert.ok(g.attributes[n], n); }
    assert.ok(tris(p.body) + tris(p.lever) + tris(p.pin) <= 3000, 'too many triangles for the hands');
  });
  test(kind + ': the lever lies along the body and ends at the fuse, so a palm can close over it', () => {
    const p = grenadeParts(kind), body = box(p.body), lever = (p.lever.computeBoundingBox(), p.lever.boundingBox);
    assert.ok(lever.max.y > p.body.boundingBox.max.y - 0.012, 'it does not reach the fuse');
    assert.ok(lever.min.y < 0.01, 'too short to hold down');
    assert.ok(lever.max.x < body[0] / 2 + 0.014, 'it stands off the body');
  });
  test(kind + ': the one in the world is the same outline with few triangles', () => {
    const far = grenadeParts(kind, 1), near = grenadeParts(kind); assert.ok(tris(far.body) <= 560, tris(far.body) + ' triangles'); assert.ok(tris(far.body) < tris(near.body) / 2);
    const a = box(far.body), b = box(near.body); a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.004, `${a} ${b}`));
    const away = grenadeParts(kind, 2).body, c = box(away); assert.ok(tris(away) <= 160, tris(away) + ' triangles from a few metres on'); c.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < 0.006, `${c} ${b}`));
  });
}
test('the hands find the ring behind the grenade (-x), the lever in front (+x), and each piece by its name', () => {
  for (const geo of [geoNade, geoFlash]) {
    const pin = geo('pin'), lever = geo('lever'); pin.computeBoundingBox(); lever.computeBoundingBox();
    assert.ok(pin.boundingBox.min.x < -0.014 && pin.boundingBox.max.x < 0.012); assert.ok(lever.boundingBox.max.x > 0.02);
    assert.equal(tris(geo()), tris(geo('body')) + tris(pin) + tris(lever));
  }
});
