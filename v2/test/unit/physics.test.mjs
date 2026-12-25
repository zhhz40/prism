// Small thrown things (src/render/physics.js): they fall, bounce, lose speed and never end up inside the yard's stone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makePhysics, planThrow, throwAt, sampleThrow, PLAN_N } from '../../src/render/physics.js';
import { fakeRoom, SOFA, WALLS } from './fakeroom.mjs';
import { ARENA as LIVE, makeArena } from '../../src/core/arena.js';

/** The live yard is empty; the stones these tests throw at stand in a yard of their own. */
const turned = (b) => [b, { ...b, x: -b.x, z: -b.z }];
const { ARENA, collide, blocked } = makeArena([{ kind: 'post', x: 0, z: 0, r: 1.75, h: 0.58 }, ...turned({ kind: 'wall', x: -9.5, z: 3, w: 0.5, d: 3, h: 1.2 }), ...turned({ kind: 'wall', x: -10.6, z: 11.2, w: 5.2, d: 0.5, h: 1.2 }),
  ...turned({ kind: 'pillar', x: -11.5, z: -9.7, r: 0.25, h: 2.62 }), ...turned({ kind: 'beam', x: -11.5, z: -9.7, w: 8, d: 0.2, h: 2.86, y: 2.62 })]);

const G = 9.81, inside = (x, y, z, r = 0) => ARENA.boxes.find((b) => y > (b.y || 0) - r && y < b.h + r && (b.r ? Math.hypot(x - b.x, z - b.z) < b.r + r : Math.abs(x - b.x) < b.w / 2 + r && Math.abs(z - b.z) < b.d / 2 + r));
const ball = (x, y, z, vx, vy, vz) => new Float64Array([x, y, z, vx, vy, vz]);
const run = (ph, b, s, r = 0.01, e = 0.4, mu = 0.4) => { for (let i = 0; i < s * 60; i++) ph.step(b, 1 / 60, r, e, mu); return b; };

test('a dropped case bounces lower each time and comes to rest on the floor', () => {
  const ph = makePhysics([], null), b = ball(0, 1.4, 0, 0.8, 0, 0), tops = []; let up = false;
  for (let i = 0; i < 240; i++) { ph.step(b, 1 / 60, 0.01, 0.4, 0.4); if (up && b[4] <= 0) tops.push(b[1]); up = b[4] > 0; }
  assert.ok(tops.length >= 2, 'it bounces more than once');
  for (let i = 1; i < tops.length; i++) assert.ok(tops[i] < tops[i - 1]);
  assert.ok(tops[0] < 0.4 && tops[0] > 0.1, 'first bounce ' + tops[0]);
  assert.ok(Math.abs(b[1] - 0.01) < 0.002); assert.equal(Math.hypot(b[3], b[4], b[5]), 0);
});
test('it slides on a little and friction stops it', () => {
  const ph = makePhysics([], null), a = run(ph, ball(0, 0.01, 0, 3, 0, 0), 4, 0.01, 0.4, 0.3), b = run(ph, ball(0, 0.01, 0, 3, 0, 0), 4, 0.01, 0.4, 0.6);
  assert.ok(a[0] > b[0] && b[0] > 0.3); assert.ok(Math.abs(a[0] - 9 / (2 * 0.3 * G)) < 0.15, 'v2/2ug, got ' + a[0]);
});
test('in the live yard only the floor and the four outer walls are in its way: it bounces off all four and off nothing else', () => {
  const ph = makePhysics(LIVE.boxes, LIVE);
  for (const [vx, vz] of [[9, 0], [-9, 0], [0, 9], [0, -9]]) {
    const side = vx ? LIVE.maxX : LIVE.maxZ, k = vx ? 0 : 2, sg = Math.sign(vx + vz), b = ball(vx ? sg * (side - 1) : 3, 1.2, vz ? sg * (side - 1) : 3, vx, 1, vz); let most = 0, back = false;
    for (let i = 0; i < 180; i++) { ph.step(b, 1 / 60, 0.045, 0.4, 0.4); most = Math.max(most, b[k] * sg); if (b[3 + k] * sg < -0.5) back = true; }
    assert.ok(most <= side - 0.044 && back, 'comes back off the wall');
  }
  for (const [x, z] of [[0, 0], [-9.5, 3], [-11.5, -9.7], [5.6, -14.6]]) { const b = run(ph, ball(x - 2, 0.3, z, 12, 0, 0), 0.25, 0.03); assert.ok(b[0] > x + 0.3 && b[3] > 0, 'flies on over ' + x + ', ' + z); }
});
test('walls, round stone and the edge of the yard throw it back', () => {
  const ph = makePhysics(ARENA.boxes, ARENA), wall = ARENA.boxes.find((b) => b.kind === 'wall' && b.w === 0.5 && b.d === 3);
  let b = run(ph, ball(wall.x + 2, 0.8, wall.z, -9, 0, 0), 0.4, 0.03); assert.ok(b[0] > wall.x + 0.25, 'off a low wall');
  b = run(ph, ball(3, 0.4, 0, -9, 0, 0), 0.3, 0.03); assert.ok(b[0] > 1.77, 'off the round stone'); assert.ok(b[3] >= 0);
  b = run(ph, ball(ARENA.maxX - 0.5, 1, 5, 9, 0, 0), 0.4, 0.03); assert.ok(b[0] < ARENA.maxX && b[3] <= 0);
  b = run(ph, ball(ARENA.maxX - 0.5, 2, 5, 3, 0, 0), 3, 0.03); assert.ok(b[0] <= ARENA.maxX - 0.029);
});
test('it lies on top of a low wall when it lands there', () => {
  const ph = makePhysics(ARENA.boxes, ARENA), w = ARENA.boxes.find((b) => b.kind === 'wall' && b.w === 5.2), b = run(ph, ball(w.x, 1.6, w.z, 0, 0, 0), 3, 0.03);
  assert.ok(Math.abs(b[1] - w.h - 0.03) < 0.01, 'height ' + b[1]);
});
test('a stone thrown about the yard is never seen inside anything', () => {
  const ph = makePhysics(ARENA.boxes, ARENA); let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 400; n++) {
    let x, z; do { x = -30 + 60 * rnd(); z = -20 + 40 * rnd(); } while (inside(x, 1.3, z, 0.1));
    const b = ball(x, 1.3, z, (rnd() - 0.5) * 20, (rnd() - 0.2) * 8, (rnd() - 0.5) * 20);
    for (let i = 0; i < 150; i++) { ph.step(b, 1 / 60, 0.03, 0.4, 0.4); assert.ok(b[1] > 0.02 && !inside(b[0], b[1], b[2], 0.005), 'n ' + n + ' ' + Array.from(b)); }
  }
});

const throwIt = (ph, from, to, dur = 0.8, fuse = 1.1) => { const p = new Float32Array(PLAN_N * 3); planThrow(p, ph, from[0], from[1], from[2], to[0], to[1], dur, fuse, 0.045); return p; };
test('a thrown grenade leaves the hand, bounces, rolls and lies where the host sets it off', () => {
  const ph = makePhysics([], null), o = [0, 0, 0];
  for (const [d, dur, fuse] of [[3, 0.8, 1.1], [12, 0.8, 1.1], [26, 0.8, 1.1], [22, 0.7, 0.35]]) {
    const p = throwIt(ph, [0, 1.4, 0], [d, 0], dur, fuse), T = dur + fuse;
    sampleThrow(p, 0, T, o); assert.ok(Math.hypot(o[0], o[1] - 1.4, o[2]) < 0.01, 'starts in the hand');
    sampleThrow(p, T, T, o); assert.ok(Math.hypot(o[0] - d, o[2]) < 0.02 && o[1] < (fuse > 1 ? 0.1 : 0.3), 'ends at the spot ' + o);
    let top = 0, hops = 0, was = 0, wasUp = false, far = 0;
    for (let i = 0; i <= 200; i++) { sampleThrow(p, T * i / 200, T, o); top = Math.max(top, o[1]); const up = o[1] > was + 1e-4; if (up && !wasUp && i > 5) hops++; wasUp = up; was = o[1]; assert.ok(o[1] > 0.03); assert.ok(o[0] >= far - 0.02, 'never runs back'); far = Math.max(far, o[0]); }
    assert.ok(top < 4, 'no lob over the roofs: ' + top); assert.ok(hops >= 1, 'it bounces');
  }
});
test('its way never goes through stone, and it still ends at the spot', () => {
  const ph = makePhysics(ARENA.boxes, ARENA), o = [0, 0, 0]; let s = 11, bad = 0, n = 0; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  while (n < 300) {
    const fx = -30 + 60 * rnd(), fz = -20 + 40 * rnd(), a = rnd() * 6.283, d = 3 + rnd() * 22, c = collide('sim', fx + Math.sin(a) * d, fz + Math.cos(a) * d, 0.3);
    if (blocked('sim', fx, fz, 0.42)) continue; n++;
    const p = throwIt(ph, [fx, 1.4, fz], [c.x, c.z]); let hit = false;
    for (let i = 0; i <= 120; i++) { sampleThrow(p, 1.9 * i / 120, 1.9, o); if (inside(o[0], o[1], o[2], -0.02)) hit = true; }
    if (hit) bad++;
    assert.ok(Math.hypot(o[0] - c.x, o[2] - c.z) < 0.03);
  }
  assert.ok(bad <= 15, bad + ' of 300 pass through something');
});

// ---------- real things (src/room): what a ball meets that no box describes ----------
const SELF = { x: 0, z: 0 }, room = (...boxes) => fakeRoom(boxes, () => SELF);
const flown = (R, aim, flat, dur = 0.8, fuse = 1.1) => { const out = new Float32Array(PLAN_N * 3), rest = [0, 0, 0], ph = makePhysics([], null, () => R); throwAt(out, ph, 0.15, 1.42, -0.3, aim[0], aim[1], aim[2], dur, fuse, 0.033, rest, flat); return { out, rest, y: (i) => out[i * 3 + 1], z: (i) => out[i * 3 + 2] }; };
test('a real room: a grenade against the wall comes back off it and lies on the floor before it', () => {
  const R = room(...WALLS), f = flown(R, [0.4, 1.5, -7]); let far = 0; for (let i = 0; i < PLAN_N; i++) far = Math.min(far, f.z(i)); assert.ok(far < -6.8 && far > -7.01, 'it reaches the wall: ' + far); assert.ok(f.rest[2] > -6.9 && f.rest[2] < -4, 'and comes to rest before it: ' + f.rest); assert.ok(f.rest[1] < 0.05);
  assert.ok(Math.abs(f.out[(PLAN_N - 1) * 3] - f.rest[0]) < 1e-4 && Math.abs(f.z(PLAN_N - 1) - f.rest[2]) < 1e-4, 'the picture ends where the place is');
});
test('a real room: over the sofa it falls behind it, onto the sofa it stays up there, against its front it lies before it', () => {
  const R = room(SOFA, ...WALLS), over = flown(R, [-0.4, 0, -5.2]); assert.ok(over.rest[2] < -3.7 && over.rest[1] < 0.06, 'behind: ' + over.rest); for (let i = 0; i < PLAN_N; i++) { const z = over.z(i); if (z < -2.75 && z > -3.55) assert.ok(over.y(i) > 0.84, `never through it: ${over.y(i)} at ${z}`); }
  const on = flown(R, [-0.4, 0.85, -3.2], true); assert.ok(Math.abs(on.rest[1] - 0.85) < 0.06 && on.rest[2] < -2.7 && on.rest[2] > -3.6, 'on it: ' + on.rest);
  const before = flown(R, [-0.4, 0.4, -2.7]); assert.ok(before.rest[2] > -2.7 && before.rest[1] < 0.06, 'before it: ' + before.rest);
});
test('a real room: nothing known there is open floor, and the yard asks nobody', () => {
  const a = new Float32Array(PLAN_N * 3), b = new Float32Array(PLAN_N * 3); let asked = 0; const R = room(); planThrow(a, makePhysics([], null), 0, 1.4, 0, 1, -8, 0.8, 1.1, 0.033); planThrow(b, makePhysics([], null, () => null), 0, 1.4, 0, 1, -8, 0.8, 1.1, 0.033); assert.deepEqual(a, b);
  planThrow(b, makePhysics([], null, () => { asked++; return R; }), 0, 1.4, 0, 1, -8, 0.8, 1.1, 0.033); assert.ok(asked > 0); for (let i = 0; i < a.length; i++) assert.ok(Math.abs(a[i] - b[i]) < 1e-4);
});
