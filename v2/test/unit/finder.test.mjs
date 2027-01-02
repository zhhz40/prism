// The person finder as a player meets it (SPEC 11.2.1): a friend at 1 m and at 100 m, a wall, a turn of the phone.
// The detector is played by a few lines that know what it can and cannot find; the camera, the clock and the worker are
// stand-ins, everything between them is the real vision.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { View } from '../../src/core/view.js';
import { DEG } from '../../src/core/util.js';
import { Vision } from '../../src/client/vision.js';
import { Cloth, readCloth, apart } from '../../src/client/outfit.js';
import { rayIn } from '../../src/client/sights.js';
import { nextOf } from '../../src/client/pose.js';
import { figure } from './bodypoints.mjs';

const W = 844, H = 390, VW = 1920, VH = 1080, TAN = Math.tan(33 * DEG), COVER = Math.max(W / VW, H / VH), GLASS = W / 2 / TAN;
const world = { t: 100, people: [], draws: [], laid: [], looks: 0, ms: 40, aim: null, asked: [], wall: false, late: 0, past: [], cloth: [], look: null, blind: () => false, heavy: 1 / 3 };      // heavy: the points of one person, as a share of a look
let line = null, small = null;                                                 // the page's end of the worker
globalThis.window = { innerWidth: W, innerHeight: H };
globalThis.document = { hidden: false, createElement: () => ({ width: 0, height: 0, getContext: () => ({ setTransform() {}, globalAlpha: 1, fillRect() { world.laid = []; },
  drawImage(...a) { if (a.length === 9 && a[7] === 4 && a[8] === 6) { world.cloth.push({ legs: a[5] > 0, x: a[1], y: a[2], w: a[3], h: a[4], look: world.look }); return; } if (a.length > 5 && a[5] !== 0) return; if (a.length > 5) { const old = world.late > 0 ? world.past.find((h) => h.t >= world.t - world.late - 1e-6) : null; world.draws.push({ side: a[3], pose: { ...world.aim, ...(old ? old.aim : {}) }, people: old ? old.people : world.people.map((p) => ({ ...p })) }); } else if (a.length === 3) world.laid.push({ pic: a[0], x: a[1], y: a[2], a: this.globalAlpha }); else small = a[0]; }, getImageData: (x, y, w) => { const data = new Uint8ClampedArray(256).fill(world.luma); if (world.lamp) data.fill(250, 0, world.lamp * 4); if (small === video && world.sides !== null) for (let i = 0; i < 64; i++) { const k = View.rot ? i >> 3 : i % 8; if (k < 2 || k > 5) data.fill(world.sides, i * 4, i * 4 + 4); } if (w !== 16) return { data }; const wide = new Uint8ClampedArray(512).fill(world.luma); for (let r = 0; r < 8; r++) wide.set(data.subarray(r * 32, r * 32 + 32), r * 64); return { data: wide }; } }) }) };      // the meter reads 16 x 8: the whole picture on the left, a spot of it pixel for pixel on the right
globalThis.OffscreenCanvas = class { getContext() { return {}; } };
globalThis.createImageBitmap = async () => ({ close() {} });
globalThis.Worker = class { constructor() { line = this; } postMessage(m) { if (m.lib) queueMicrotask(() => this.onmessage({ data: { up: 'GPU' } })); else { world.looks++; world.asked.push({ id: m.id, at: world.t, most: m.most || 0, ...world.draws[world.draws.length - 1] }); } } terminate() {} };
performance.now = () => world.t * 1000;
const video = { readyState: 4, videoWidth: VW, videoHeight: VH };

/** What the detector says about a cut: a person between 0.12 and 7 times as tall as the cut (as measured: SPEC 11.2.1), in shares of the cut.
 *  shown, across: only so many metres of them, from the head down (the rest is behind a wall), and the direction is the middle of those;
 *  fat: whoever fills a tight cut comes back about as wide as tall, as half the photos of people at 3 to 6 m did;
 *  arm: so many metres an arm reaches out to the right (numb: the points do not show it);
 *  torn: it tells of more boxes on the same person, fainter ones: their trunk with an arm, and a leg; 'pale': the surer box shows no trunk, the other does;
 *  guess: points that a wall hides are guessed at its edge, as the network does, a little less sure;
 *  tight: how sure it is of them there (0: it shows nobody, as in one photo of four at 3 to 5 m). */
function see(look) {
  const q = [0, 0, 0], half = look.side * COVER / 2 / GLASS * (look.pose.tan / TAN), out = [];
  if (!world.wall) for (const p of world.film ? look.people : world.people) {        // film: where they stood when the picture was taken
    const dy = p.y || 0, d = [Math.sin(p.yaw * DEG), dy / p.d, -Math.cos(p.yaw * DEG)]; rayIn(look.pose, d, q); if (!(q[2] > 0)) continue;
    const hh = (p.shown || 1.7) / 2 / p.d, hw = (p.across || 0.5) / 2 / p.d, size = hh / half; if (size < 0.12 || size > (look.side > 600 ? 7 : 40) || world.blind(look, p)) continue;
    const x0 = Math.max(-half, q[0] - hw), x1 = Math.min(half, q[0] + hw + (p.arm || 0) / p.d), y0 = Math.max(-half, q[1] - hh), y1 = Math.min(half, q[1] + hh);
    if (x1 <= x0 || y1 <= y0) continue;
    const body = world.points ? figure((q[0] / half + 1) / 2, (1 - (q[1] + hh) / half) / 2, (p.tall || 1.7) / p.d / half / 2, p.face, p.plain, p.how) : null;
    if (body && p.arm && !p.numb) for (const [j, k] of [[2, 0.5], [4, 0.95]]) { const i = 3 * (j + (p.face < 0 ? 1 : 0)), end = ((q[0] + hw + p.arm / p.d) / half + 1) / 2, from = body[3 * (p.face < 0 ? 1 : 0)]; body[i] = from + (end - from) * k; body[i + 1] = body[1]; }
    if (body && p.guess) for (let j = 0, end = (1 - y0 / half) / 2; j < 12; j++) if (body[3 * j + 1] > end - 0.01) { body[3 * j + 1] = end - 0.004; body[3 * j + 2] = p.guess; }
    if (body) for (let j = 0; j < 12; j++) if (body[3 * j] < 0 || body[3 * j] > 1 || body[3 * j + 1] < 0 || body[3 * j + 1] > 1) body[3 * j + 2] = Math.min(0.1, body[3 * j + 2]);      // beyond the edge of the look there is nothing to be seen
    if (p.tight !== undefined && look.side < 600 && size > 1) { if (p.tight) out.push({ x: 0.03, y: 0.01, w: 0.93, h: 0.98, score: p.tight }); continue; }
    if (p.fat && look.side < 600 && size > 1) { out.push({ x: 0.03, y: 0.01, w: 0.93, h: 0.98, score: 0.55 }); continue; }
    out.push({ x: (x0 / half + 1) / 2, y: (1 - y1 / half) / 2, w: (x1 - x0) / half / 2, h: (y1 - y0) / half / 2, score: p.score || (size * look.side < 70 ? 0.24 : 0.7), ...(body ? { body } : null) });
    if (p.torn) { const o = out[out.length - 1]; if (p.torn === 'pale' && o.body) { o.body = o.body.slice(); for (const k of [0, 1, 6, 7]) o.body[3 * k + 2] = 0.3; } for (const [x, y, w, h, k] of p.torn === 'pale' ? [[0, 0, 1, 0.9, 0.6]] : [[0.45, 0.08, 0.7, 0.42, 0.45], [0.55, 0.45, 0.45, 0.5, 0.35]]) out.push({ x: o.x + x * o.w, y: o.y + y * o.h, w: w * o.w, h: h * o.h, score: k * o.score, ...(body ? { body } : null) }); }
  }
  return out;
}
/** What a piece of a hedge looks like in a tight cut: a "person" from its top to its bottom. */
const HEDGE = { x: 0.02, y: 0.01, w: 0.95, h: 0.98, score: 0.55 };
let nextOfAll = nextOf;      // whom the worker asks next: tests put their own in
/** What the worker answers: the boxes, and for as many as it was asked for, those nearest to the middle, how they stand; the time it took, each of them a third of a look. */
function answer(a) {
  world.look = a;
  const list = world.hedge && a.side < 600 && (world.hedge === true || world.hedge(a)) ? [...see(a), HEDGE] : see(a);
  let asked = 0; for (let b; asked < a.most && (b = nextOfAll(list)); asked++) b.p = b.body || new Float32Array(36);
  return { id: a.id, list, ms: world.ms * (1 + asked * world.heavy), pose: world.ms * asked * world.heavy };
}
const flush = async () => { for (let i = 0; i < 6; i++) await null; };
/** Play `s` seconds at 60 frames a second; every frame calls on(). */
async function play(s, zoom = 1, on = null) {
  for (const end = world.t + s; world.t < end - 1e-9;) {
    world.t += 1 / 60;
    while (world.asked.length) { const data = answer(world.asked[0]); if (world.t - world.asked[0].at < data.ms / 1000) break; world.asked.shift(); line.onmessage({ data }); }
    if (on) on();
    if (world.late) { world.past.push({ t: world.t, aim: { yaw: world.aim.yaw, pitch: world.aim.pitch }, people: world.people.map((p) => ({ ...p })) }); if (world.past.length > 30) world.past.shift(); }      // late: the camera's picture is so many seconds older than what the phone says about its own turn
    const told = world.late < 0 ? world.past.find((h) => h.t >= world.t + world.late - 1e-6) : null;      // below 0: what the phone says about its turn is the older one
    Vision.update(world.t, zoom, told ? { ...world.aim, ...told.aim } : world.aim); await flush();
    if (on && on(true)) return true;
  }
  return false;
}
async function fresh(o = {}) {
  Vision.stop(); Vision.calm = 0; document.hidden = false; Object.assign(world, { people: [], film: false, luma: 120, lamp: 0, sides: null, draws: [], looks: 0, ms: 40, asked: [], wall: false, hedge: false, late: 0, past: [], cloth: [], blind: () => false, heavy: 1 / 3, points: process.env.POINTS === '1', aim: { yaw: 0, pitch: 0, roll: 0, tan: TAN, near: 0, far: 0, folk: 0 } }, o);      // folk 0: the looks at the crosshair alone; those at the whole picture in between are in crowd.test.mjs
  View.w = W; View.h = H; View.rot = 0; await Vision.start(video); line.onmessage({ data: world.points ? { posed: true } : { unposed: 'not in this test' } });
}
const until = async (want, s, zoom = 1) => { const t = world.t; await play(s, zoom, (after) => after && Vision.seen === want); return Vision.seen === want ? world.t - t : Infinity; };
const DISTANCES = [1, 3, 10, 30, 60, 100];

test('a friend under the crosshair is found within half a second at 1, 3, 10, 30, 60 and 100 m', async () => {
  for (const known of [true, false]) for (const d of DISTANCES) {
    await fresh({ people: [{ yaw: 0, d }] }); if (known) { world.aim.near = Math.max(0, d - 16); world.aim.far = d + 16; }
    const t = await until(true, 2); assert.ok(t <= 0.5, `${d} m, ${known ? 'GPS knows' : 'no GPS'}: ${t.toFixed(2)} s`);
    const hold = []; await play(3, 1, (after) => { if (after) hold.push(Vision.seen); }); assert.ok(hold.every((s) => s === true), d + ' m: and stays found');
  }
});

test('a friend a hundred metres away whom each look half sees is found with the second look, if GPS says somebody is that far', async () => {
  await fresh({ people: [{ yaw: 0, d: 100, score: 0.07 }] }); world.aim.near = 85; world.aim.far = 115; const t = await until(true, 3); assert.ok(t > 0.1 && t < 0.8, t.toFixed(2) + ' s');
  assert.ok(Math.abs(Vision.box.m - 100) < 1, 'and the box says how far'); let lost = 0; await play(3, 1, (after) => { if (after && Vision.seen !== true) lost++; }); assert.equal(lost, 0);
  await fresh({ people: [{ yaw: 0, d: 100, score: 0.07, plain: 0.1 }] }); assert.equal(await until(true, 3), Infinity, 'GPS knows nothing: too little to go by');
  await fresh({ people: [{ yaw: 0, d: 100, score: 0.07 }] }); world.aim.near = 20; world.aim.far = 40; assert.equal(await until(true, 3), Infinity, 'the friend is somewhere else');
});

test('a slow phone finds the faint friend too, one that is hot and looks every other second included', async () => {
  for (const [ms, calm, most] of [[160, 0, 1.2], [250, 1, 3], [400, 2, 6]]) {
    await fresh({ people: [{ yaw: 0, d: 100, score: 0.07 }], ms }); world.aim.near = 85; world.aim.far = 115; Vision.calm = calm;
    const t = await until(true, 9), n = world.looks; Vision.calm = 0; assert.ok(t < most && n <= 4, `${ms} ms, ${calm}: ${t.toFixed(2)} s, ${n} looks`);
  }
});

test('something faint that is elsewhere, or of another size, each time is nobody', async () => {
  for (const change of [(p, n) => { p.yaw = -1 + 0.37 * n; }, (p, n) => { p.d = 60 * 1.7 ** n; }]) {        // a new place or size with every look, then nothing
    await fresh({ people: [{ yaw: 0, d: 100, score: 0.07 }] }); world.aim.near = 20; world.aim.far = 200; let ever = false, n = 0, seen = 0;
    await play(1, 1, (after) => { if (after) { if (Vision.seen === true) ever = true; return; } if (world.looks !== seen) { seen = world.looks; change(world.people[0], ++n); } }); assert.ok(!ever && n > 5);
  }
  // the same place again, but four looks later: only the two looks before count, or enough of them would show anything anywhere
  await fresh({ people: [{ yaw: 0, d: 100, score: 0.07 }] }); world.aim.near = 85; world.aim.far = 115; let sure = false; world.blind = () => world.looks % 4 !== 1;
  await play(5, 1, (after) => { if (after && Vision.seen === true) sure = true; }); assert.ok(!sure && world.looks > 20);
  // twice in the same place, but the two looks lie three seconds apart
  await fresh({ people: [{ yaw: 0, d: 100, score: 0.07 }] }); world.aim.near = 85; world.aim.far = 115; let ever = false; const t0 = world.t; world.blind = () => (world.t - t0) % 3 > 0.12;
  await play(6, 1, (after) => { if (after && Vision.seen === true) ever = true; }); assert.ok(!ever);
});

test('in the dark the pictures of a quarter of a second are laid over each other, each where the phone pointed: what is there stays', async () => {
  for (const [luma, least, turn] of [[30, 4, 0], [14, 8, 0], [14, 8, 4.5]]) {
    await fresh({ people: [{ yaw: 0, d: 3 }], luma }); await until(true, 3); await play(1);
    await play(0.6, 1, (after) => { if (!after) world.aim.yaw += turn / 60; });
    const pics = new Map(); for (const l of world.laid) { const p = pics.get(l.pic) || { a: 0, x: l.x }; p.a += l.a; pics.set(l.pic, p); }
    assert.ok(pics.size >= least && pics.size <= 8, `${luma}: ${pics.size} pictures`);
    const sum = [...pics.values()].reduce((q, p) => q + p.a, 0); assert.ok(sum * luma > 75 && sum * luma < 100, 'as bright as an evening: ' + sum * luma);
    // the phone turned to the right: what an older picture shows belongs further left, a degree is 1 / 57.3 / (2 * 0.3) of the cut; the camera brings a picture every other frame
    const x = [...pics.values()].map((p) => p.x).sort((q, r) => q - r), step = x[1] - x[0], one = turn / 30 * DEG / (2 * TAN * H / W) * 320 * (step > 3 ? 5 : 1);      // five times that in the tight cut
    if (turn) assert.ok(Math.abs(x[x.length - 1]) < 0.01 && x[0] < -(least - 1.5) * one && Math.abs(step - one) < 0.2 * one, x.map((v) => v.toFixed(1)).join(' ')); else assert.ok(x.every((v) => Math.abs(v) < 0.01));
  }
  await fresh({ people: [{ yaw: 0, d: 3 }], luma: 90 }); world.laid = []; await until(true, 3); await play(1); assert.equal(world.laid.length, 0, 'by day a picture is a picture');
});

test('a camera that gives 60 pictures a second in a dim place: each has half the light, so eight are laid over each other instead of four, over the same time', async () => {
  const count = async (gap) => { await fresh({ people: [{ yaw: 0, d: 3 }], luma: 30 }); world.aim.gap = gap; const t = await until(true, 3); await play(1); const n = new Set(world.laid.map((l) => l.pic)).size; return [n, t, world.laid.reduce((q, l) => q + l.a, 0)]; };
  const slow = await count(1 / 30), quick = await count(1 / 60); assert.ok(slow[0] === 4 || slow[0] === 5, slow[0] + ' pictures'); assert.equal(quick[0], 8); assert.ok(Math.abs(quick[1] - slow[1]) < 0.12, 'found as soon: ' + slow[1] + ' ' + quick[1]); assert.ok(Math.abs(quick[2] / slow[2] - 1) < 0.25, 'and as bright: ' + slow[2] + ' ' + quick[2]);
});

test("a friend's lamp shines into the lens: how dark the rest is decides, not the lamp", async () => {
  const bright = (o) => world.laid.reduce((q, l) => q + l.a, 0) * o;
  await fresh({ people: [{ yaw: 0, d: 3 }], luma: 12, lamp: 9 }); await until(true, 3); await play(1);
  assert.ok(Vision.luma > 40, 'the mean says it is half as bright as a room: ' + Vision.luma); assert.equal(new Set(world.laid.map((l) => l.pic)).size, 8, 'eight pictures'); assert.ok(bright(12) > 75 && bright(12) < 122, 'the body beside the lamp is lifted: ' + bright(12));
  await fresh({ people: [{ yaw: 0, d: 3 }], luma: 45, lamp: 25 }); world.laid = []; await until(true, 3); await play(1); assert.equal(world.laid.length, 0, 'a coat before a bright sky is no night');
});
test('black for a long while: nothing can be seen, so "nobody" means nothing; a hand over the lens is no night', async () => {
  await fresh({ luma: 4 }); assert.ok(await until(false, 6) < 6, 'it has only just got black: that may be a hand over the lens'); assert.equal(Vision.blind, false);
  await play(22); assert.equal(Vision.blind, true); assert.equal(Vision.seen, null, 'neither somebody nor nobody');
  world.people = [{ yaw: 0, d: 3, score: 0.6 }]; assert.ok(await until(true, 4) < 4, 'whoever is seen all the same is seen'); world.people = []; await play(4); assert.equal(Vision.seen, null);
  world.luma = 60; await play(3); assert.equal(Vision.blind, false); assert.equal(Vision.seen, false, 'a lamp goes on: it can see again'); world.luma = 4; await play(10); assert.equal(Vision.blind, false, 'covered with a hand for ten seconds'); assert.equal(Vision.seen, false);
  await fresh({ luma: 14 }); await play(26); assert.equal(Vision.blind, false, 'a dark street: there it sees'); assert.equal(Vision.seen, false);
  Vision.stop(); assert.equal(Vision.blind, false);
});
test('a hand over the lens takes as long to open a wall in a dark street as in the sun', async () => {
  for (const luma of [120, 45, 30, 14, 8]) {
    await fresh({ luma }); await play(40); assert.equal(Vision.seen, false, luma + ': nobody is there'); assert.equal(Vision.blind, false); world.luma = 3; const t = world.t;
    await play(18, 1, (after) => { if (after) assert.ok(Vision.seen === false && !Vision.blind, `${luma}: ${(world.t - t).toFixed(1)} s after the hand`); }); await play(6); assert.equal(Vision.blind, true, luma + ': black for 24 s');
    world.luma = luma; await play(2.5); assert.equal(Vision.blind, false, 'the hand is gone');
  }
});
test('next to black a find has to be surer still, and of a picture with nothing left in it no brighter one is made: what is in that are its own steps', async () => {
  const near = async (score, luma) => { await fresh({ people: [{ yaw: 0, d: 2, score, plain: 0.1 }], luma }); return until(true, 4); };      // plain: nobody knows their shoulders
  assert.ok(await near(0.34, 12) < 1); assert.equal(await near(0.3, 4), Infinity, 'a chair in the black'); assert.ok(await near(0.45, 4) < 2, 'somebody in the black');
  assert.equal(await near(0.35, 1), Infinity, 'a shape in a picture with next to nothing in it'); assert.ok(await near(0.45, 1) < 2, 'a face in the light of its phone');
  await fresh({ luma: 1 }); world.laid = []; await play(4); assert.equal(world.laid.length, 0, 'nothing is laid over nothing'); assert.equal(Vision.seen, false); assert.ok(world.looks > 4, 'it goes on looking');
});
test('in the dark a find that would do by day has to be a little surer, and a faint one in every look stays noise', async () => {
  const near = async (d, score, luma) => { await fresh({ people: [{ yaw: 0, d, score, plain: 0.1 }], luma }); world.aim.near = Math.max(0, d - 15); world.aim.far = d + 15; return until(true, 4); };
  assert.ok(await near(2, 0.34, 12) < 1, 'found at once'); assert.ok(await near(2, 0.24, 12) < 1.6, 'found by the second look that shows the same');
  assert.equal(await near(2, 0.2, 12), Infinity, 'noise'); assert.ok(await near(2, 0.16, 60) < 1, 'somebody by lamplight');
  assert.equal(await near(100, 0.1, 12), Infinity, 'far away, dark'); assert.ok(await near(100, 0.1, 60) < 1.2, 'far away, lit');
});

test('a strong scope pointed at somebody right in front of me: a picture full of cloth is not "nobody"', async () => {
  const lensed = (d) => async () => { await fresh({ people: [{ yaw: 0, d }] }); await until(true, 2); await play(0.5); world.aim.tan = TAN / 3.2; };
  await lensed(1.2)(); world.blind = () => true; let lost = 0; await play(1, 1, (after) => { if (after && Vision.seen !== true) lost++; }); assert.equal(lost, 0, 'they were there a moment ago');
  assert.ok(await until(false, 3) < 1.2, 'but not for long');
  await lensed(1.2)(); world.blind = () => true; await play(0.2); world.aim.yaw = 50; assert.ok(await until(false, 2) < 0.5, 'and not when the phone has turned away');
  await lensed(12)(); world.blind = () => true; assert.ok(await until(false, 2) < 0.9, 'somebody the scope can show is gone as soon as ever');
});

test('GPS says far: most looks go to the tightest cut, and it still looks up for somebody near', async () => {
  await fresh(); world.aim.near = 85; world.aim.far = 115; await play(6);
  const tight = world.draws.filter((d) => d.side < 0.3 * 887).length; assert.ok(tight / world.draws.length > 0.6, tight + ' of ' + world.draws.length);
  world.people = [{ yaw: 0, d: 1 }]; assert.ok(await until(true, 3) < 1, 'somebody steps in front of me');
});

test('a wall protects as soon as before: nobody in the picture for half a second and two looks, at any distance', async () => {
  for (const d of DISTANCES) for (const ms of [40, 200]) {
    await fresh({ people: [{ yaw: 0, d }], ms }); await until(true, 4); await play(1); world.wall = true; const t = await until(false, 5), gap = Math.max(0.085, ms / 500) + ms / 1000;
    assert.ok(t <= 0.5 + 2 * gap + 0.05, `${d} m, looks of ${ms} ms: ${t.toFixed(2)} s`);
    let back = false; await play(4, 1, (after) => { if (after && Vision.seen !== false) back = true; }); assert.ok(!back, 'and goes on protecting');
  }
});

test('behind a wall from the start: "nobody" once every cut has had its look', async () => {
  await fresh({ people: [{ yaw: 0, d: 40 }], wall: true }); const t = await until(false, 3); assert.ok(t < 1, t + ' s'); assert.ok(new Set(world.draws.map((d) => Math.round(d.side))).size >= 2);
});

test('the crosshair forgives the same angle on the glass at every distance', async () => {
  for (const d of [3, 10, 30, 60, 100]) for (const [px, want] of [[10, true], [16, false]]) for (const zoom of [1, 4]) {
    await fresh({ people: [{ yaw: Math.atan(0.25 / d + px / GLASS / zoom) / DEG, d }] }); await play(2, zoom);
    assert.equal(Vision.seen, want, `${d} m, ${px} px beside them, zoom ${zoom}`);
  }
});

test('the phone turns while the detector thinks: the box is where they are now, not where they were', async () => {
  await fresh({ people: [{ yaw: 0, d: 60 }], ms: 120 }); await until(true, 2);
  let worst = 0, n = 0, last = Vision.box; const q = [0, 0, 0];
  await play(2.5, 1, (after) => {
    if (!after) { world.aim.yaw = 0.55 * Math.sin((world.t % 1) * 2 * Math.PI); return; }
    if (Vision.box && Vision.box !== last) { last = Vision.box; n++; rayIn(world.aim, [0, 0, -1], q); worst = Math.max(worst, Math.abs(last.x + last.w / 2 - (W / 2 + q[0] * GLASS))); }
  });
  assert.ok(n >= 3 && worst < 0.05, 'off by ' + worst.toFixed(2) + ' px');
});

test('somebody seen beside the crosshair counts the moment the phone comes to them', async () => {
  await fresh({ people: [{ yaw: 6, d: 15 }], ms: 60 }); await play(1.5); assert.equal(Vision.seen, false, 'six degrees beside them');
  world.blind = () => true;                                     // no new look helps: it is the last one that counts
  await play(0.1, 1, (after) => { if (!after) world.aim.yaw = Math.min(6, world.aim.yaw + 1); }); assert.equal(Vision.seen, true); near(Vision.box.x + Vision.box.w / 2, W / 2, 23);
  assert.ok(await until(false, 2) < 0.75, 'but an old sighting does not last');
});
const near = (a, b, e) => assert.ok(Math.abs(a - b) <= e, a + ' ~ ' + b);

test('the crosshair is on a friend, another one stands far behind and a degree beside: it stays the one it is on', async () => {
  for (const [d1, d2, off] of [[15, 80, 1.15], [20, 60, 1.1], [20, 100, 0.95], [25, 100, 1]]) {
    await fresh({ people: [{ yaw: 0, d: d1 }, { yaw: off, d: d2 }] }); world.aim.near = Math.max(0, d1 - 10); world.aim.far = d2 + 10; await until(true, 2); let wrong = 0, n = 0;
    await play(4, 1, (after) => { if (after && Vision.box) { n++; if (Math.abs(Vision.box.m - d1) > 0.2 * d1) wrong++; } }); assert.ok(n > 200 && wrong === 0, `${d1} m and ${d2} m: ${wrong} of ${n} frames on the wrong one`);
  }
  // swung onto them from beside, with nobody in the sights before; aimed at the chest, or at one so near that the detector cannot tell their shape
  for (const ms of [40, 160]) for (const [d1, d2, rest] of [[6, 60, {}], [10, 60, {}], [15, 80, { y: -0.35 }], [4, 45, { fat: true }], [4, 60, { fat: true, y: -0.35 }]]) for (const swing of [15, 0]) {
    const half = (d) => Math.atan(0.25 / d) / DEG;            // the crosshair 0.7 degrees inside the shoulder of the near one, the far one just free of it
    await fresh({ people: [{ yaw: 0.7 - half(d1), d: d1, ...rest }, { yaw: 0.95 + half(d2), d: d2 }], ms }); world.aim.near = 0; world.aim.far = d2 + 10; world.aim.yaw = -swing; await play(1.5);
    if (swing) await play(0.3, 1, (after) => { if (!after) world.aim.yaw = Math.min(0, world.aim.yaw + swing / 18); }); world.aim.yaw = 0; let wrong = 0, n = 0;
    await play(4, 1, (after) => { if (after && Vision.box) { n++; if (Vision.box.m > 0.6 * d2) wrong++; } }); assert.ok(n > 150 && wrong <= (ms > 100 ? 12 : 0), `${d1} m and ${d2} m, swung ${swing} degrees, looks of ${ms} ms: ${wrong} of ${n} frames on the wrong one`);
  }
  // both fit the tight cut, and the detector is surer of the one beside the crosshair
  await fresh({ people: [{ yaw: 0, d: 45, score: 0.4 }, { yaw: 1.05, d: 100, score: 0.6 }] }); world.aim.near = 35; world.aim.far = 110; await until(true, 2);
  await play(3, 1, (after) => { if (after && Vision.box) near(Vision.box.m, 45, 5); });
  // the far one is meant, and nobody stands in front of them
  await fresh({ people: [{ yaw: 3, d: 10 }, { yaw: 0, d: 60 }] }); world.aim.near = 0; world.aim.far = 70; await until(true, 2); let far = 0, all = 0;
  await play(4, 1, (after) => { if (after && Vision.box) { all++; if (Math.abs(Vision.box.m - 60) < 6) far++; } }); assert.ok(far === all && all > 200, far + ' of ' + all);
});

test('the crosshair stays on the near friend when the tight cut shows them faintly or not at all, and the one far behind them clearly', async () => {
  for (const ms of [40, 160]) for (const tight of [0, 0.2]) for (const [d1, d2] of [[3, 45], [4, 60], [6, 60], [8, 80]]) {
    const half = (d) => Math.atan(0.25 / d) / DEG, name = `${d1} m and ${d2} m, looks of ${ms} ms, ${tight} in the tight cut`;
    await fresh({ people: [{ yaw: 0.7 - half(d1), d: d1, tight }], ms }); world.aim.near = 0; world.aim.far = d2 + 10; assert.ok(await until(true, 3) < 2, name);
    world.people.push({ yaw: 0.95 + half(d2), d: d2 }); let wrong = 0, n = 0;
    await play(8, 1, (after) => { if (after && Vision.box) { n++; if (Vision.box.m > 0.6 * d2) wrong++; } }); assert.ok(n > 470 && wrong === 0, `${name}: ${wrong} of ${n} frames on the wrong one`);
  }
});

test('somebody near leaves the sights: the far one under the crosshair is found as soon as ever, at whatever moment', async () => {
  for (const [ms, half, worst] of [[40, 0.5, 0.75], [100, 0.9, 1.45], [160, 1.75, 2.1], [250, 1.05, 1.85]]) for (const tight of [0, 0.2]) { const took = [];
    for (let k = 0; k < 24; k++) {
      const h = (d) => Math.atan(0.25 / d) / DEG; await fresh({ people: [{ yaw: 0.7 - h(4), d: 4, tight }], ms }); world.aim.near = 0; world.aim.far = 72; await until(true, 4);
      world.people.push({ yaw: 0.95 + h(60), d: 60 }); await play(3 + 0.07 * k); world.people.shift(); world.people[0].yaw = 0; const t = world.t; let on = Infinity;
      await play(5, 1, (after) => { if (after && Vision.box && Vision.box.m > 36) { on = world.t - t; return true; } }); took.push(on);
    }
    took.sort((a, b) => a - b); assert.ok(took[12] <= half && took[23] <= worst, `looks of ${ms} ms, ${tight}: half of the time ${took[12].toFixed(2)} s, at worst ${took[23].toFixed(2)} s`);
  }
});

test('a passer-by far behind the near friend, two degrees beside, does not make the phone think it has left the friend', async () => {
  for (const ms of [40, 100, 160, 300]) for (const tight of [0, 0.2]) {
    await fresh({ people: [{ yaw: 0, d: 4, tight }, { yaw: 2.3, d: 60 }], ms }); world.aim.near = 0; world.aim.far = 70; assert.ok(await until(true, 4) < 3); let dead = 0;
    await play(8, 1, (after) => { if (after && Vision.seen !== true) dead++; }); assert.equal(dead, 0, `looks of ${ms} ms, ${tight} in the tight cut: frames in which the trigger does nothing`);
  }
});

test('somebody nearer elsewhere in the picture does not make the far friend under the crosshair blink, and a wall still ends it', async () => {
  // the whole height shows the near one beside, but not the far friend, whom only the tight cut finds
  const blind = (look, p) => look.side > 600 && p.d > 25;
  for (const [ms, calm, wall] of [[40, 0, 0.65], [60, 2, 0.95], [100, 0, 0.75], [100, 2, 1.25], [160, 0, 1.1], [250, 0, 1.6]]) for (const [d, near] of [[30, 6], [60, 6], [45, 10]]) for (let k = 0; k < 6; k++) {
    await fresh({ people: [{ yaw: 0, d }, { yaw: 9, d: near }], ms, blind }); Vision.calm = calm; world.aim.near = d - 12; world.aim.far = d + 12; assert.ok(await until(true, 6) < 6, 'found');
    let off = 0; await play(6 + 0.1 * k, 1, (after) => { if (after && Vision.seen !== true) off++; }); assert.equal(off, 0, `friend at ${d} m, another at ${near} m, looks of ${ms} ms, calm ${calm}: frames without the friend`);
    world.people.shift(); const gone = await until(false, 5); assert.ok(gone <= wall, `behind a wall, looks of ${ms} ms, calm ${calm}: ${gone.toFixed(2)} s`);
  }
});
test('a hedge the tight cut took for somebody a moment ago says nothing about the place I point at now', async () => {
  for (const ms of [40, 160]) for (const [d1, d2] of [[4, 60], [6, 60], [10, 60]]) for (let k = 0; k < 8; k++) {
    const half = (d) => Math.atan(0.25 / d) / DEG;
    await fresh({ people: [{ yaw: 0.7 - half(d1), d: d1, fat: true }, { yaw: 0.95 + half(d2), d: d2 }], ms, hedge: (look) => look.pose.yaw < -12 }); world.aim.near = 0; world.aim.far = d2 + 10; world.aim.yaw = -20;
    assert.ok(await until(false, 4) < 4); await play(0.05 * k); world.aim.yaw = 0; let wrong = 0;
    await play(2, 1, (after) => { if (after && Vision.box && Vision.box.m > 0.6 * d2) wrong++; }); assert.ok(Vision.seen && wrong === 0, `${d1} m and ${d2} m, looks of ${ms} ms, ${k}: ${wrong} frames on the wrong one`);
  }
});

test('somebody has gone behind a hedge and I search along it: they cannot be tagged for ever, on slow and hot phones neither', async () => {
  for (const [ms, calm, most] of [[40, 0, 1.5], [100, 0, 2.5], [160, 0, 3], [250, 0, 4], [100, 2, 4]]) for (const [speed, wide] of [[8, 6], [12, 6], [16, 10]]) for (const d of [4, 15, 30]) for (let k = 0; k < 6; k++) {
    await fresh({ people: [{ yaw: 0, d }], ms }); Vision.calm = calm; world.aim.near = Math.max(0, d - 12); world.aim.far = d + 12; await until(true, 6); await play(1 + 0.13 * k); world.people = []; world.hedge = true; const t = world.t; let gone = Infinity;
    await play(20, 1, (after) => { if (after) { if (Vision.seen === false) { gone = world.t - t; return true; } return false; } const w = (world.t - t) * speed / wide + 1; world.aim.yaw = wide * (Math.abs((w % 4 + 4) % 4 - 2) - 1); });
    assert.ok(gone <= most, `${d} m, looks of ${ms} ms, calm ${calm}, ${speed} degrees a second: ${gone.toFixed(1)} s`);
  }
  // whom the whole-height cut has shown, that cut's own "nobody" ends, asked for or not
  for (const [ms, half, most] of [[100, 0.9, 1.2], [160, 1.25, 1.5], [250, 1.75, 2.2]]) { const took = [];
    for (let k = 0; k < 16; k++) { await fresh({ people: [{ yaw: 0, d: 15 }], ms }); world.aim.far = 30; await until(true, 4); await play(1 + 0.09 * k); world.wall = world.hedge = true; const t = world.t; let gone = Infinity;
      await play(12, 1, (after) => { if (after) { if (Vision.seen === false) { gone = world.t - t; return true; } return false; } world.aim.yaw = 4 * Math.sin((world.t - t) * Math.PI + k); }); took.push(gone); }
    took.sort((a, b) => a - b); assert.ok(took[8] <= half && took[15] <= most, `15 m, looks of ${ms} ms: half of the time ${took[8].toFixed(2)} s, at worst ${took[15].toFixed(2)} s`);
  }
});

test('the scope comes down: a friend who was tall in it and is small without it does not blink out', async () => {
  for (const ms of [40, 100, 160, 250]) for (const d of [30, 40, 60, 80]) for (let k = 0; k < 6; k++) {
    await fresh({ people: [{ yaw: 0, d }], ms, blind: (look) => look.side > 600 && look.pose.tan === TAN }); world.aim.near = d - 10; world.aim.far = d + 10; world.aim.tan = TAN / 4; await until(true, 3); await play(1.5 + 0.07 * k);
    world.aim.tan = TAN; let gone = 0; await play(3, 1, (after) => { if (after && Vision.seen !== true) gone++; }); assert.equal(gone, 0, `${d} m, looks of ${ms} ms, ${k}: frames without them`);
  }
});

test('a walker who is much further away than any opponent can be does not open the wall somebody hides behind', async () => {
  for (const far of [18, 20]) { await fresh({ people: [{ yaw: 0, d: 100, score: 0.6 }] }); world.aim.near = 0; world.aim.far = far; let ever = false; await play(5, 1, (after) => { if (after && Vision.seen === true) ever = true; }); assert.ok(!ever && Vision.seen === false, far + ' m'); }
  // phones that are ten metres wrong, and the lens of a scope
  for (const [far, lens, d] of [[28, 1, 60], [28, 1, 80], [28, 1, 110], [16, 4, 70], [16, 4, 80], [16, 4, 90], [16, 4, 110]]) {
    await fresh({ people: [{ yaw: 0, d, score: 0.4 }] }); world.aim.near = 0; world.aim.far = far; world.aim.tan = TAN / lens; let ever = false;
    await play(5, 1, (after) => { if (after && Vision.seen === true) ever = true; }); assert.ok(!ever && Vision.seen === false, `${d} m, opponents up to ${far} m, lens ${lens}`);
  }
  for (const [d, shown, far, across] of [[17, 0.5, 18], [30, 0.5, 36], [30, 0.85, 36], [14, 0.36, 20, 0.3]]) {
    await fresh({ people: [{ yaw: 0, d, shown, across, score: 0.6 }] }); world.aim.near = Math.max(0, d - 6); world.aim.far = far; assert.ok(await until(true, 3) < 1, `${shown} m of somebody ${d} m away over a wall: they look further away than they are`);
    assert.ok(Vision.box.part || Math.abs(Vision.box.away / d - 1) < 0.15, 'and it is known that this is not all of them, or shoulders and hips say how far away they are');
  }
});

test('a friend whom only the tight cut shows, at twenty to twenty-seven metres, is found and stays found: on a slow phone, and with the crosshair on the head', async () => {
  for (const ms of [40, 160, 250]) for (const d of [21, 24, 25, 27]) for (const y of [0, -0.7]) {
    await fresh({ people: [{ yaw: 0, d, y }], ms, blind: (look) => look.side > 600 }); world.aim.near = d - 10; world.aim.far = d + 10;
    const name = `${d} m, looks of ${ms} ms, crosshair ${y ? 'on the head' : 'on the middle'}`; assert.ok(await until(true, 6) < 6, name); let lost = 0;
    await play(8, 1, (after) => { if (after && Vision.seen !== true) lost++; }); assert.equal(lost, 0, name + ': frames without them');
  }
  // half of somebody at twelve metres: GPS says near, so most looks go to the whole height, which is too coarse for them
  for (const ms of [40, 160, 300]) for (let k = 0; k < 6; k++) {
    await fresh({ people: [{ yaw: 0, d: 12.5, shown: 0.85, across: 0.45 }], ms }); world.aim.near = 2.5; world.aim.far = 22.5; world.aim.yaw = -20; await play(1 + 0.11 * k); world.aim.yaw = 0;
    assert.ok(await until(true, 6) < 6); let gone = 0; await play(10, 1, (after) => { if (after && Vision.seen !== true) gone++; }); assert.equal(gone, 0, `looks of ${ms} ms, ${k}: frames without them`);
  }
});

test('the light is read from the whole view: something dark under the crosshair makes no evening', async () => {
  const side = () => world.draws[world.draws.length - 1].side;
  await fresh({ people: [{ yaw: 0, d: 100, score: 0.4 }] }); world.aim.near = 85; world.aim.far = 115; Object.defineProperty(world, 'luma', { configurable: true, enumerable: true, get: () => (side() < 600 ? 15 : 130), set() {} });
  try {
    await play(1.5); await play(8, 1, (after) => { if (after) { assert.equal(Vision.light(), 130); assert.equal(Vision.dark, false); } });
    world.people[0].score = 0.07; await play(1); assert.equal(await until(true, 3) < 1, true, 'and a faint friend in front of a dark hedge counts by day');
    // at night a lamp brightens the whole view, and the far end of the street is still black
    Object.defineProperty(world, 'luma', { configurable: true, enumerable: true, get: () => (side() < 600 ? 15 : 60), set() {} }); world.people[0].plain = 0.1;
    Vision.stop(); await Vision.start(video); world.asked.length = 0; await play(2.5); let ever = false; await play(5, 1, (after) => { if (after && Vision.seen === true) ever = true; }); assert.ok(!ever, 'noise is nobody there');
  } finally { Object.defineProperty(world, 'luma', { configurable: true, enumerable: true, writable: true, value: 120 }); }
});

test('a slow phone whose friends are far away knows soon that it is too dark, and soon that it no longer is', async () => {
  // eleven looks of twelve go to the tight cut there; the renderer's own sample of the picture says it as well
  await fresh({ people: [{ yaw: 0, d: 100, score: 0.6 }], ms: 300, luma: 15 }); world.aim.near = 85; world.aim.far = 115; const draw = () => Vision.tone(video, world.t);
  await play(6, 1, (after) => { if (!after) draw(); }); assert.equal(Vision.dark, true); assert.equal(Vision.luma, 15);
  world.luma = 130; await play(4, 1, (after) => { if (!after) draw(); }); assert.equal(Vision.dark, false); assert.equal(Vision.luma, 130);
});

test('light and dark: the middle of the picture counts, whoever looks at it, and two samples of one moment are one', async () => {
  const run = (s, on) => play(s, 1, (after) => { if (after) { on && on(); } else Vision.tone(video, world.t); });
  for (const ms of [100, 160, 300]) {
    // a lit path in a dark park: a faint friend at 90 m stays, and nothing flickers
    await fresh({ people: [{ yaw: 0, d: 90, score: 0.24 }], ms, luma: 60, sides: 0 }); world.aim.near = 75; world.aim.far = 105; await run(3); let dark = 0, off = 0; await run(20, () => { if (Vision.dark) dark++; if (Vision.seen !== true) off++; });
    assert.deepEqual([dark, off], [0, 0], `looks of ${ms} ms: frames called dark, frames without the friend`);
    // a lit window beside a black middle, also when the page is upright and the picture lies on its side
    for (const rot of [0, 1]) { await fresh({ people: [{ yaw: 0, d: 90, score: 0.6 }], ms, luma: 20, sides: 200 }); View.rot = rot; world.aim.near = 75; world.aim.far = 105; await run(6); assert.equal(Vision.dark, true, `looks of ${ms} ms: a black middle, turned ${rot}`); }
    // back from another app by day: the camera is black for a third of a second
    for (let k = 0; k < 8; k++) {
      await fresh({ ms }); world.aim.far = 20; await run(4 + 0.1 * k); document.hidden = true; world.asked.length = 0; world.t += 20; document.hidden = false; world.luma = 0; await run(0.3); world.luma = 120; await run(3, () => assert.equal(Vision.dark, false, `looks of ${ms} ms, ${k}: back by day`));
    }
  }
});

test('turning away from them ends it with the next look, not half a second later', async () => {
  for (const d of [3, 100]) {
    await fresh({ people: [{ yaw: 0, d }] }); await until(true, 2); await play(1); world.aim.yaw = 50;
    const t = await until(false, 2); assert.ok(t >= 0.2 && t <= 0.42, d + ' m: ' + t.toFixed(2) + ' s');
  }
  await fresh({ people: [{ yaw: 0, d: 3 }, { yaw: 40, d: 60 }] }); await until(true, 2); await play(1); world.aim.yaw = 40; let lost = 0;
  await play(1, 1, (after) => { if (after && Vision.seen !== true) lost += 1 / 60; }); assert.ok(lost < 0.25, 'from one friend to another: hardly a gap ' + lost.toFixed(2));
});

test('somebody running past close by is not lost between two looks', async () => {
  await fresh({ people: [{ yaw: 0, d: 3 }], ms: 100 }); await until(true, 2); let lost = 0;
  await play(1.5, 1, (after) => { if (!after) { world.people[0].yaw += 70 / 60; world.aim.yaw = world.people[0].yaw; } else if (Vision.seen !== true) lost++; });
  assert.equal(lost, 0);
});

test('a slow phone swung round to somebody right in front of me: the wider look a tight one asks for comes at once', async () => {
  for (const [ms, most] of [[180, 0.85], [250, 1.25], [380, 1.8]]) {
    const took = [];
    for (let k = 0; k < 24; k++) {
      await fresh({ people: [{ yaw: 0, d: 3 + k % 4, fat: true }], ms }); world.aim.near = 0; world.aim.far = 70; world.aim.yaw = 40; await play(2 + 0.13 * k);
      await play(0.3, 1, (after) => { if (!after) world.aim.yaw = Math.max(0, world.aim.yaw - 40 / 18); }); world.aim.yaw = 0; took.push(await until(true, 4));
    }
    took.sort((a, b) => a - b); assert.ok(took[21] <= most, `looks of ${ms} ms: nine times of ten within ${took[21].toFixed(2)} s`);
  }
});

test('a Room without GPS: the looks go to the cut for people who stand near, and still somebody further off is found there', async () => {
  const share = async (usual, ms) => { await fresh({ people: [], ms }); world.aim.usual = usual; await play(2); world.draws.length = 0; await play(12); return world.draws.filter((d) => d.side < 600).length / world.draws.filter((d) => d.side < 1200).length; };
  for (const ms of [67, 167]) { const was = await share(0, ms), now = await share(9, ms); assert.ok(was > 0.45, 'as it was: every other look ' + was); assert.ok(now > 0.1 && now < 0.35, `${ms} ms: ${now.toFixed(2)} of the looks are tight`); }
  for (const [d, most] of [[3, 0.5], [8, 0.5], [14, 1], [24, 1.6]]) { await fresh({ people: [{ yaw: 0, d }] }); world.aim.usual = 9; assert.ok(await until(true, 4) <= most, d + ' m'); let lost = 0; await play(4, 1, (after) => { if (after && Vision.seen !== true) lost++; }); assert.equal(lost, 0, d + ' m: and stays found'); }
  await fresh({ people: [{ yaw: 0, d: 60 }] }); world.aim.usual = 9; world.aim.near = 40; world.aim.far = 80; assert.ok(await until(true, 2) <= 0.5, 'where GPS knows better it is believed');
});

test('the phone is swung to somebody and comes to rest: a look at once, whatever the pause after the last one would have been, and only one', async () => {
  for (const [ms, mid, last] of [[67, 0.15, 0.3], [120, 0.25, 0.35], [167, 0.3, 0.45], [250, 0.45, 0.6]]) {
    const took = []; for (let k = 0; k < 24; k++) {
      await fresh({ people: [{ yaw: 0, d: 3 }], ms }); world.aim.usual = 9; world.aim.yaw = 70; await play(2 + 0.071 * k); let i = 0;
      await play(0.5, 1, (after) => { if (!after) { const q = Math.min(1, ++i / 30); world.aim.yaw = 70 * (1 - q * q * (3 - 2 * q)); } }); took.push(await until(true, 4));
    }
    took.sort((a, b) => a - b); assert.ok(took[12] <= mid && took[21] <= last, `looks of ${ms} ms: ${took[12].toFixed(2)} s, nine times of ten within ${took[21].toFixed(2)} s`);
  }
  // swung to and fro for ever: not one look more than one every 0.6 s
  for (const ms of [100, 250]) { const n = []; for (const rest of [0, 1]) { await fresh({ people: [], ms }); await play(2); const t0 = world.t; world.looks = 0; await play(20, 1, (after) => { if (!after) world.aim.yaw = rest ? 40 * Math.sin((world.t - t0) * 4) : 0; }); n.push(world.looks / 20); } assert.ok(n[1] <= n[0] + 1.7, `${ms} ms: ${n[1]} looks a second, ${n[0]} at rest`); }
});

test('the finder costs what it cost before: no more looks a second than the time a look takes allows', async () => {
  for (const [ms, most] of [[20, 11.8], [40, 11.8], [100, 5.1], [300, 1.8]]) {
    await fresh({ people: [{ yaw: 0, d: 100 }], ms }); world.aim.near = 80; world.aim.far = 120; await play(2); const n = world.looks; await play(10);
    assert.ok((world.looks - n) / 10 <= most, ms + ' ms: ' + (world.looks - n) / 10 + ' looks a second');
  }
  // where looks ask for looks: along a hedge, and a friend whom only the tight cut shows. Before any look asked for another it was 3, 2, 1.3 and 0.8 a second
  for (const [ms, calm, most] of [[100, 0, 3.6], [160, 0, 2.4], [250, 0, 1.75], [250, 2, 1.14]]) for (const sweep of [10, 0]) {
    await fresh({ people: sweep ? [] : [{ yaw: 0, d: 24 }], ms, hedge: !!sweep, blind: (look) => look.side > 600 }); Vision.calm = calm; world.aim.near = 14; world.aim.far = 60; await play(3); const n = world.looks;
    await play(30, 1, (after) => { if (!after) world.aim.yaw = (world.aim.yaw + sweep / 60) % 360; }); assert.ok((world.looks - n) / 30 <= most, `${sweep ? 'a hedge' : '24 m'}, ${ms} ms, calm ${calm}: ${((world.looks - n) / 30).toFixed(2)} looks a second`);
  }
});

test('the points of the body make the looks at the crosshair rarer by less than a fifth, and a warm phone asks for them every other time', async () => {
  const rate = async (o, calm) => { await fresh({ people: [{ yaw: 0, d: 4 }, { yaw: 5, d: 5 }, { yaw: -6, d: 6 }], ...o }); Vision.calm = calm; await play(3); let n = 0, got = []; const old = line.postMessage; line.postMessage = function (m) { n++; got.push(m.most || 0); old.call(this, m); }; await play(15); delete line.postMessage; return [n / 15, got]; };
  for (const [ms, calm, most, rare] of [[40, 0, 2], [67, 0, 2], [100, 0, 1, true], [167, 0, 0], [300, 0, 0], [67, 1, 2, true], [167, 2, 0]]) {
    const [was] = await rate({ ms, points: false }, calm), [is, got] = await rate({ ms, points: true }, calm); assert.ok(is > 0.82 * was, `${ms} ms, calm ${calm}: ${was.toFixed(2)} -> ${is.toFixed(2)} looks a second`);
    assert.equal(Math.max(...got), most, `${ms} ms: for so many`); const none = got.filter((v) => !v).length / got.length; if (rare) assert.ok(none > 0.4 && none < 0.6, 'every other one: ' + none); else assert.equal(none, most ? 0 : 1);
  }
});
test('a friend whom the finder half sees counts when shoulders and hips say so, with the second look, and stays; a thing it half sees never does', async () => {
  const faint = (o) => fresh({ people: [{ yaw: 0, d: 10, score: 0.08, ...o }], points: true }); let t;
  await fresh({ people: [{ yaw: 0, d: 10, score: 0.08 }], points: false }); assert.equal(await until(true, 4), Infinity, 'the finder alone does not believe it');
  for (const ms of [40, 75, 110]) { await faint(); world.ms = ms; const n = world.looks; t = await until(true, 6); assert.ok(world.looks - n <= 4, `${ms} ms: ${t.toFixed(2)} s, ${world.looks - n} looks`); let off = 0; await play(6, 1, (after) => { if (after && Vision.seen !== true) off++; }); assert.equal(off, 0, 'no blinking'); assert.equal(Vision.others.length, 1, 'followed like everybody else'); }
  await faint({ plain: 0.2 }); assert.equal(await until(true, 4), Infinity, 'a curtain has no shoulders');
  await faint({ d: 24 }); world.aim.usual = 9; assert.equal(await until(true, 4), Infinity, 'a player on the television in the room'); await faint({ d: 7 }); world.aim.usual = 9; assert.ok(await until(true, 4) < 1);
  await faint(); assert.equal(await play(4, 1, (after) => { if (!after) world.people[0].yaw = (world.looks % 2) * 5 - 2.5; return after && Vision.seen; }), false, 'once here, once there');
  await faint(); world.ms = 250; const them = world.people; world.people = []; await play(2); world.people = them; assert.equal(await until(true, 4), Infinity, 'a slow phone has no time to ask: as without points');
});
test('... with looks at the whole picture in between, on a warm phone that asks every other time, and with two others nearer to the crosshair', async () => {
  for (const [ms, calm] of [[67, 0], [110, 0], [67, 1], [100, 2], [115, 1]]) {
    await fresh({ people: [{ yaw: 0, d: 10, score: 0.08 }, { yaw: 30, d: 8 }], points: true, ms }); world.aim.folk = 4; Vision.calm = calm; const t = await until(true, 8); assert.ok(t < 1.5 + ms * (calm ? 0.018 : 0.006), `${ms} ms, calm ${calm}: ${t.toFixed(2)} s`);
    let off = 0; await play(8, 1, (after) => { if (after && Vision.seen !== true) off++; }); assert.equal(off, 0, `${ms} ms, calm ${calm}: frames without them`);
  }
  await fresh({ people: [{ yaw: -5, d: 4 }, { yaw: 5, d: 4 }, { yaw: 9, d: 7, score: 0.08 }], points: true }); await play(1); assert.equal(Vision.others.length, 2); world.aim.yaw = 7.5; await play(1); assert.equal(Vision.others.length, 3); world.aim.yaw = 0; let least = 3; await play(0.6, 1, () => { least = Math.min(least, Vision.others.length); }); assert.equal(least, 3);
});
test('in the dark a faint find with shoulders and hips counts at once', async () => {
  await fresh({ people: [], points: true, luma: 30 }); await play(3); world.people = [{ yaw: 0, d: 8, score: 0.1 }]; const n = world.looks; const t = await until(true, 4); assert.ok(world.looks - n <= 2, `${t.toFixed(2)} s, ${world.looks - n} looks`);
  await fresh({ people: [], points: true, luma: 30 }); await play(3); world.people = [{ yaw: 0, d: 8, score: 0.1, plain: 0.1 }]; assert.equal(await until(true, 4), Infinity);
});
test('how far away: right also when a wall hides their legs or the picture cuts them off, in the sights and beside them, and it does not jump when a look comes without points', async () => {
  const off = (d, m) => Math.abs(m / d - 1);
  for (const d of [3, 6, 12, 20]) {      // a wall up to their hips: head, shoulders and hips are seen, so 90 cm of them from their hair down
    const half = (points) => fresh({ people: [{ yaw: 0, d, y: 0.25, shown: 0.9 }, { yaw: 8, d, y: 0.25, shown: 0.9 }], points });
    await half(false); await until(true, 2); await play(1); assert.ok(off(d, Vision.box.away) > 0.3 || d < 4, `${d} m, by the box: ${Vision.box.away.toFixed(1)}`);
    await half(true); assert.ok(await until(true, 2) < 1.5); await play(1); const b = Vision.box;
    assert.ok(off(d, b.away) < 0.12 && off(d, b.m) < 0.12 && b.part === 0 && !b.cut, `${d} m: ${b.away.toFixed(1)}, ${b.m.toFixed(1)}`); assert.ok(off(d, Vision.found.away) < 0.12 && off(d, Vision.found.m) < 0.12 && Vision.found.part === 0);
    for (const o of Vision.others) assert.ok(off(d, o.away) < 0.12 && off(d, o.m) < 0.12 && o.part === 0, `${d} m, beside: ${o.away.toFixed(1)}`);
  }
  for (const d of [1.6, 2, 2.5]) { await fresh({ people: [{ yaw: 0, d, y: -0.6 }], points: true }); await until(true, 2); await play(1); assert.ok(off(d, Vision.box.away) < 0.15, `the picture ends at their knees, ${d} m: ${Vision.box.away.toFixed(2)}`); }
  await fresh({ people: [{ yaw: 0, d: 8, y: 0.25, shown: 0.9 }], points: true }); Vision.calm = 1; await play(2); let was = 0, most = 0; await play(6, 1, (after) => { if (!after || !Vision.box) return; const m = Vision.box.away; if (was) most = Math.max(most, Math.abs(m / was - 1)); was = m; }); assert.ok(most < 0.03, 'every other look asks: ' + most.toFixed(3));
});
test('their own build: whoever was seen whole and then steps behind a wall is as far away as before', async () => {
  const long = [[0.093, 0.18], [0.11, 0.34], [0.115, 0.48], [0.058, 0.52], [0.06, 0.75], [0.06, 0.94]];      // a long back: 0.34 of their height
  await fresh({ people: [{ yaw: 0, d: 8, how: long }], points: true }); await play(4); assert.ok(Math.abs(Vision.box.away / 8 - 1) < 0.08, 'whole: ' + Vision.box.away.toFixed(2)); Object.assign(world.people[0], { y: 0.3, shown: 1 }); await play(1.5); assert.ok(Math.abs(Vision.box.away / 8 - 1) < 0.08, 'behind the wall: ' + Vision.box.away.toFixed(2));
});
test('the middle of them is their chest: an arm that reaches out and comes back does not pull the marks to the side, in the sights and beside them, and nothing jumps when a look comes without points', async () => {
  const run = async (points, calm) => {
    await fresh({ people: [{ yaw: 0, d: 6, arm: 0 }, { yaw: -12, d: 6, arm: 0 }], points }); Vision.calm = calm; await play(2); let n = 0, off = 0, side = 0, jump = 0, was = NaN; const px = View.w / 2 / TAN / 6;      // px: a metre where they stand
    await play(6, 1, (after) => {
      if (!after) { for (const p of world.people) p.arm = Math.floor(n++ / 25) % 2 ? 0.7 : 0; return; }
      const b = Vision.box && Vision.box.body, o = Vision.others.find((t) => Math.abs(t.yaw + 12) < 6); assert.ok(b && o); off = Math.max(off, Math.abs(b.cx - View.w / 2) / px); const at = View.w / 2 - Math.tan(12 * DEG) / TAN * View.w / 2; side = Math.max(side, Math.abs(o.body.cx - at) / px / Math.cos(12 * DEG));
      if (was === was) jump = Math.max(jump, Math.abs(b.cx - was) / px); was = b.cx;
      if (points) assert.ok(Math.abs(b.cy - (View.h / 2 - (1.7 / 2 - 0.285 * 1.7) * px)) < 0.06 * px, 'and as high as their chest: ' + b.cy);
    });
    return [off, side, jump];
  };
  const box = await run(false, 0); assert.ok(box[0] > 0.25, 'by the box alone: ' + box[0].toFixed(2) + ' m to the side');
  for (const calm of [0, 1]) { const p = await run(true, calm); assert.ok(p[0] < 0.1 && p[1] < 0.12 && p[2] < 0.03, `calm ${calm}: ${p.map((v) => v.toFixed(3))} m`); }
});
test('does a shot meet them? By the shape of their body: head, trunk, arms and legs and a hand beside them count; the empty corner of the box does not, and nobody is asked where nobody knows', async () => {
  const d = 5, at = (x, y) => [Math.atan2(x, d) / DEG, Math.atan2(y - 0.85, Math.hypot(x, d)) / DEG], ask = (x, y, t = world.t) => Vision.box.meets(...at(x, y), t);      // x: metres to the right of them, y: above the ground
  const some = async (o, secs = 2) => { await fresh({ people: [{ yaw: 0, d, ...o }], points: true }); await until(true, 2); await play(secs); assert.equal(Vision.seen, true); };
  await some({ arm: 0.9 }); for (const [x, y, part] of [[0, 1.62, 'head'], [0, 1.2, 'torso'], [0.1, 0.5, 'legs'], [-0.1, 0.15, 'legs'], [0.7, 1.4, 'arms']]) { const m = ask(x, y); assert.equal(m.beside, false, `${x}, ${y}`); assert.equal(m.part, part, `${x}, ${y}`); }
  for (const [x, y] of [[0.35, 1.2], [-0.35, 1.2], [0.2, 1.62], [0.25, 0.1], [0, 1.75]]) assert.equal(ask(x, y).beside, false, `a hand beside them: ${x}, ${y}`);
  for (const [x, y] of [[1, 1.45], [0.6, 1.2]]) assert.equal(ask(x, y).beside, false, `the arm that reaches out: ${x}, ${y}`);
  await play(1, 1, (after) => after && world.t - Vision.found.at < 0.1);
  for (const [x, y] of [[1, 0.3], [0.7, 0.5], [1, 0.1], [0.8, 0.1]]) assert.equal(ask(x, y).beside, true, `nobody is there: ${x}, ${y}`);
  assert.equal(ask(0.7, 0.5, world.t + 0.3).beside, false, 'a while after the look they may have gone there'); assert.equal(ask(1.3, 0.3).beside, false, 'outside their box the finder has the last word, as ever');
  await some({ arm: 0.9, numb: true }); for (const [x, y] of [[1, 1.45], [1, 0.3], [0.8, 0.1]]) assert.equal(ask(x, y).beside, false, `something of them reaches out there that the points do not show: ${x}, ${y}`); await some({ arm: 0.9 });
  assert.equal(ask(1, 0.3, world.t + 2), null, 'so long ago: nobody knows'); const old = Vision.box.meets; await some({ arm: 0.9 }); await fresh({ people: [{ yaw: 0, d, arm: 0.9 }], points: false }); await until(true, 2); await play(1); assert.equal(ask(1, 0.3), null, 'no points: the box counts'); assert.equal(typeof old, 'function');
  await fresh({ people: [{ yaw: 0, d, arm: 0.9 }], points: true }); await until(true, 2); let n = 0; await play(4, 1, (after) => { if (after) { n++; world.people[0].yaw += 1.4 / d / DEG / 60; world.aim.yaw = world.people[0].yaw; } else if (n > 60 && Vision.box && Vision.found.at > world.t - 1) { const m = Vision.box.meets(world.people[0].yaw, 0, world.t); assert.ok(!m || !m.beside, 'they walk, and the dot stays on them'); } });
});
/** Somebody who will not stand still: metres to the side after so many more seconds. They stand for a moment, then jump as far as 3 m aside at 2 to 4 m a second; real: nobody starts or stops faster than by 8 m/s a second. */
function dodger(seed, real) {
  let s = seed, x = 0, v = 0, goal = 0, top = 3, wait = 0.5; const r = () => { s = (s * 16807) % 2147483647; return s / 2147483647; };
  return (dt) => {
    if (wait > 0) { wait -= dt; if (wait <= 0) { goal = 3 * r() - 1.5; if (Math.abs(goal - x) < 0.4) goal = x + (r() < 0.5 ? 0.6 : -0.6); top = 2 + 2 * r(); } return x; }
    const left = goal - x, want = Math.sign(left) * (real ? Math.min(top, Math.sqrt(16 * Math.abs(left))) : top); v += real ? Math.max(-8 * dt, Math.min(8 * dt, want - v)) : want - v; x += v * dt;
    if (real ? Math.abs(goal - x) < 0.02 && Math.abs(v) < 0.4 : (goal - x) * left <= 0) { x = goal; v = 0; wait = 0.3 + 0.9 * r(); } return x;
  };
}
test('a friend who dodges, or runs and turns back, and the dot stays on them: no such shot is refused, however long ago the last look was; nor at sixty metres with a phone that sways and a camera that is late', async () => {
  const refused = async (o, secs, every) => { await fresh({ film: true, points: true, ...o }); await until(true, 4); await play(1); let n = 0, no = 0; await play(secs, 1, (after) => { if (!after) { every(); return; } n++; const b = Vision.box; if (Vision.seen === true && b) { const m = b.meets(world.aim.yaw, 0, world.t); if (m && m.beside) no++; } }); assert.ok(n > 1000); return no / n; };
  const on = (d, x) => { const p = world.people[0]; p.yaw = Math.atan(x / d) / DEG; p.d = Math.hypot(d, x); world.aim.yaw = p.yaw; };
  for (const [ms, calm] of [[67, 0], [100, 0], [100, 1], [167, 0], [167, 2]]) for (const d of [4, 9]) for (const [arm, real, most] of [[0, false, 0], [0.9, true, 0], [0.9, false, 0.015]]) {
    const go = dodger(7 + d, real); Vision.calm = calm; const no = await refused({ people: [{ yaw: 0, d, arm }], ms }, 30, () => { Vision.calm = calm; on(d, go(1 / 60)); }); Vision.calm = 0;
    assert.ok(no <= most, `looks of ${ms} ms, calm ${calm}, ${d} m, an arm out by ${arm} m, ${real ? 'as quick as people are' : 'jumps'}: ${(100 * no).toFixed(2)} %`);
  }
  for (const ms of [110, 167]) for (const v of [2, 4]) { let x = 0, w = v; assert.equal(await refused({ people: [{ yaw: 0, d: 5 }], ms }, 20, () => { x += w / 60; if (Math.abs(x) > 2) w = -Math.sign(x) * v; on(5, x); }), 0, `${v} m a second, and back, looks of ${ms} ms`); }
  for (const ms of [67, 167]) { const t0 = world.t; assert.equal(await refused({ people: [{ yaw: 0, d: 60 }], ms, late: 0.1 }, 20, () => { world.aim.yaw = 2 * Math.sin((world.t - t0) * 2 * Math.PI * 0.7); }), 0, `sixty metres away, looks of ${ms} ms`); }
});
test('two friends nearly in line, and the dot is on the farther one, under the arm that the nearer one holds out: that is a shot at somebody, and is not refused', async () => {
  for (const d of [3, 4]) for (const pitch of [0, -3]) {
    const yaw = Math.atan(0.75 / d) / DEG, shot = async (...more) => { await fresh({ people: [{ yaw: 0, d, arm: 0.9 }, ...more], points: true }); await until(true, 2); await play(1); let no = 0; world.aim.yaw = yaw; world.aim.pitch = pitch; await play(2, 1, (after) => { const m = after && Vision.seen === true && Vision.box && Vision.box.meets(yaw, pitch, world.t); if (m && m.beside) no++; }); return no; };
    assert.equal(await shot({ yaw, d: 9 }), 0, `${d} m, ${pitch} degrees`); if (d > 3 && pitch) assert.ok(await shot() > 60, 'nobody behind the nearer one: that corner is empty');
  }
});
test('two friends nearly in line, and the dot is on the farther one, under the arm of the nearer one or beside their legs: he is the one in the sights, for the plate, the mark and the shot, however much surer the finder is of the nearer one', async () => {
  for (const d of [3, 4]) for (const pitch of [0, -3]) for (const ms of [40, 75]) {      // looks up to 80 ms ask both of them (bodies)
    const yaw = Math.atan(0.75 / d) / DEG, what = `${d} m, ${pitch} degrees, looks of ${ms} ms`; await fresh({ people: [{ yaw: 0, d, arm: 0.9, score: 0.85 }, { yaw, d: 9, score: 0.5 }], ms, points: true }); await until(true, 2); await play(1.5); assert.ok(Math.abs(Vision.box.away / d - 1) < 0.25, what + ': the dot is on the nearer one');
    world.aim.yaw = yaw; world.aim.pitch = pitch; await play(0.6); let n = 0, far = 0; await play(3, 1, (after) => { if (!after || Vision.seen !== true) return; n++; if (Math.abs(Vision.box.away / 9 - 1) < 0.25) far++; }); assert.ok(n > 170 && far === n, `${what}: the farther one in ${far} of ${n} frames`);
    world.aim.yaw = 0; world.aim.pitch = 0; await play(1); assert.ok(Math.abs(Vision.box.away / d - 1) < 0.25, what + ': and back');
  }
});
test('... and in the moment before a look has shown that, the sighting says of a shot there: not at them, and somebody else stands there', async () => {
  const d = 4, yaw = Math.atan(0.75 / d) / DEG; for (const more of [true, false]) {
    await fresh({ people: [{ yaw: 0, d, arm: 0.9 }, ...(more ? [{ yaw, d: 9 }] : [])], points: true, ms: 40 }); await until(true, 2); await play(1.5); let n = 0, other = 0, beside = 0;
    await play(2, 1, (after) => { const m = after && Vision.seen === true && world.t - Vision.found.at < 0.12 && Vision.box.meets(yaw, -3, world.t); if (!m) return; n++; if (m.other) other++; if (m.beside) beside++; assert.ok(!(m.other && m.beside)); });
    assert.ok(other + beside > 8 && (more ? !beside : !other), `${more ? 'somebody' : 'nobody'} there: ${other} and ${beside} of ${n}`); const m = Vision.box.meets(0, 0, world.t); assert.ok(!m.other && !m.beside, 'on them');
  }
});
test('the points come in the middle of a match and go again: whoever is followed stays who they are, and is never lost', async () => {
  for (const [d, arm] of [[2.6, 0.8], [1.8, 0], [6, 0.7], [40, 0]]) {
    await fresh({ people: [{ yaw: 0, d, arm, plain: 0.1 }], points: true }); await until(true, 2); await play(1.5); const ids = new Set(); let lost = 0, n = 0, jump = 0, was = NaN, told = 0;
    await play(6, 1, (after) => { if (!after) { world.people[0].plain = Math.floor(n++ / 90) % 2 ? 0.1 : 0.7; return; } if (Vision.seen !== true || !Vision.box) { lost++; return; } ids.add(Vision.box.id); if (Math.abs(Vision.box.away / d - 1) < 0.15) told++; const x = Vision.box.body.cx; if (!Number.isNaN(was)) jump = Math.max(jump, Math.abs(x - was) * d / GLASS); was = x; });
    assert.equal(lost, 0, d + ' m: never lost'); assert.equal(ids.size, 1, d + ' m: one person'); assert.ok(jump < 0.1, `${d} m: the marks glide over: ${jump.toFixed(3)} m in a frame`); assert.ok(told > 300, `${d} m: and how far away they are is right: ${told} of 360 frames`);
  }
});
test('one friend with several boxes, the faint ones pieces of them: one person is followed, by day and in the dark, sure or faint; two who stand side by side are two, and a look asks how both of them stand', async () => {
  for (const luma of [120, 30]) for (const score of [0.7, 0.28]) for (const ms of [40, 150]) {
    await fresh({ people: [{ yaw: 0, d: 5, score, torn: true }], points: true, luma, ms }); await until(true, 4); let most = 0; await play(4, 1, (after) => { if (after) most = Math.max(most, Vision.others.length); }); const what = `light ${luma}, ${score} sure, looks of ${ms} ms`;
    assert.equal(Vision.seen, true, what); assert.equal(most, 1, what); assert.ok(Math.abs(Vision.box.away / 5 - 1) < 0.1, `${what}: ${Vision.box.away.toFixed(2)} m`);
  }
  await fresh({ people: [{ yaw: 0, d: 9, score: 0.17, torn: 'pale' }], points: true, luma: 30 }); await until(true, 2); assert.equal(Vision.seen, true, 'the surer box says nothing by its points and does not count: then the other one stands for them'); await play(1); assert.equal(Vision.others.length, 1);
  await fresh({ people: [{ yaw: 0, d: 5, torn: true, y: 0.3, shown: 0.9 }, { yaw: 9, d: 5, torn: true, y: 0.3, shown: 0.9 }], points: true }); await until(true, 2); await play(1.5); assert.equal(Vision.others.length, 2); for (const o of Vision.others) assert.ok(Math.abs(o.away / 5 - 1) < 0.12, 'behind a low wall, both by their points: ' + o.away.toFixed(2));
});
test('the points take too long on this phone: without them, as before; the finder itself is not blamed for it', async () => {
  await fresh({ people: [{ yaw: 0, d: 4 }], ms: 110, heavy: 3, points: true }); await play(12); assert.equal(Vision.points, false); assert.equal(Vision.state, 'on'); assert.equal(Vision.seen, true); assert.ok(Math.abs(Vision.ms - 110) < 1, 'what a look costs is told without them: ' + Vision.ms);
  await fresh({ people: [{ yaw: 0, d: 4 }], ms: 110, heavy: 2, points: true }); await play(12); assert.equal(Vision.points, true);
});
test('a slow phone: a friend who comes back from behind a wall is there as soon as without points', async () => {
  for (const ms of [130, 167, 300]) { const back = [];
    for (const points of [false, true]) { let sum = 0; for (let k = 0; k < 8; k++) { await fresh({ people: [{ yaw: 0, d: 6 }], ms, points }); await play(3); const all = world.people; world.people = []; await play(2 + k * 0.07); world.people = all; const t = await until(true, 4); assert.ok(t < 4); sum += t; } back.push(sum / 8); }
    assert.ok(back[1] <= back[0] + 0.001, `looks of ${ms} ms: after ${back[0].toFixed(2)} s without points, ${back[1].toFixed(2)} s with them`);
  }
});

test('nothing is written per frame but the one box a look brings', async () => {
  await fresh({ people: [{ yaw: 0, d: 10 }] }); await until(true, 2); const set = new Set(); const n = world.looks;
  await play(2, 1, (after) => { if (after) set.add(Vision.box); }); assert.ok(set.size <= world.looks - n + 1);
});

test('a hedge that fills the tight cut is nobody, and does not hide the friend in front of it', async () => {
  for (const far of [0, 110]) {
    await fresh({ hedge: true }); world.aim.near = far ? 80 : 0; world.aim.far = far; let ever = false; await play(4, 1, (after) => { if (after && Vision.seen) ever = true; });
    assert.ok(!ever && Vision.seen === false, 'nobody there'); world.people = [{ yaw: 0, d: 95 }]; assert.ok(await until(true, 3) < 1);
  }
});

test('the whole body: hair to shoes, also where the picture cuts it off, and it goes with them between two looks', async () => {
  // somebody a metre in front of me: the picture shows a piece of them. The phone is held at the height of the eyes, so their middle is 60 cm lower
  const px = (m, d) => m / d * GLASS;
  for (const [d, pitch] of [[0.8, -25], [1, 0], [1, -30], [2, -10], [6, 0]]) {
    await fresh({ people: [{ yaw: 0, d, y: -0.6 }] }); world.aim.pitch = pitch; assert.ok(await until(true, 2) < 1, d + ' m'); await play(1);
    const b = Vision.box.body, q = [0, 0, 0]; rayIn(world.aim, [0, 0.25 / d, -1], q); const top = H / 2 - q[1] * GLASS; rayIn(world.aim, [0, -1.45 / d, -1], q); const foot = q[2] > 0.1 ? H / 2 - q[1] * GLASS : 9999;
    assert.ok(b.y < top + px(0.2, d) && b.y > top - px(0.6, d), `${d} m, ${pitch}: hair at ${top.toFixed(0)}, said ${b.y.toFixed(0)}`);
    assert.ok(b.y + b.h > Math.min(H, foot) - px(0.2, d), `shoes at ${foot.toFixed(0)}, said ${(b.y + b.h).toFixed(0)}`); assert.ok(b.x < W / 2 && b.x + b.w > W / 2);
    assert.ok(Vision.box.away > d * 0.6 && Vision.box.away < d * 1.7, `${d} m away: ${Vision.box.away.toFixed(2)}`);
  }
  // one object, and smooth: a friend who walks past at 3 m/s and 5 m, looks of a slow phone, which come twice a second. They set off `wait` s after the picture of the first look was taken. How far the mark was behind them when a look first shows that they walk, and so how far it goes in one frame,
  // hangs on that moment: 0.30 to 0.99 m over all of them; with points to 1.14 m, for a look that also asks how they stand has its answer 83 ms later, and in that time they go another 0.25 m
  for (let n = 0; n < 12; n++) { const wait = 0.27 + n * 0.065, most = world.points ? (n ? 1.2 : 0.55) : n ? 1 : 0.5;
    await fresh({ people: [{ yaw: -20, d: 5 }], ms: 250, film: true }); world.aim.yaw = -20; await play(3, 1, (after) => after && world.looks > 0); const t0 = world.t + wait; let worst = 0, jump = 0, was = null, body = null;
    await play(wait + 3.6, 1, (after) => {
      const p = world.people[0]; if (!after) { if (world.t > t0) { p.yaw += 3 / 5 / DEG / 60; world.aim.yaw = p.yaw; } return; }
      if (!Vision.box) return; body = body || Vision.box.body; assert.equal(Vision.box.body, body, 'the same object'); const x = body.x + body.w / 2; if (world.t - t0 > 1.9) worst = Math.max(worst, Math.abs(x - W / 2) / GLASS * 5); if (was !== null) jump = Math.max(jump, Math.abs(x - was) / GLASS * 5); was = x;
    });
    assert.ok(body && worst < 0.45, `off ${wait.toFixed(2)} s after the first picture: never more than an arm beside them: ${worst.toFixed(2)} m`); assert.ok(jump < most, `off ${wait.toFixed(2)} s after the first picture: no jump, although they were two metres further than thought: ${jump.toFixed(2)} m in a frame`);
  }
});

test('the same person keeps their number, another one gets a new one', async () => {
  await fresh({ people: [{ yaw: 0, d: 4 }] }); await until(true, 2); const id = Vision.box.id; assert.ok(id > 0);
  await play(2, 1, (after) => { if (after && Vision.box) assert.equal(Vision.box.id, id); else if (!after) { world.people[0].yaw += 0.2; world.aim.yaw = world.people[0].yaw; } });
  world.people = [{ yaw: world.aim.yaw + 60, d: 4 }]; await play(1); world.aim.yaw += 60; await until(true, 2); assert.notEqual(Vision.box.id, id);
});

test('a swing from one friend to the one beside them is another person; somebody who runs, and the phone after them, stays the same one', async () => {
  for (const ms of [40, 120, 250]) for (const [d, gap] of [[3, 1], [3, 1.5], [6, 1.5], [6, 2.5]]) {
    const by = Math.atan(gap / d) / DEG; let kept = 0;
    for (let k = 0; k < 6; k++) {
      await fresh({ people: [{ yaw: 0, d }, { yaw: by, d: Math.hypot(d, gap) }], ms, film: true }); const t0 = world.t, at = 2 + k * 0.05; let a = 0, b = 0;
      await play(at + 1.5, 1, (after) => { const t = world.t - t0; world.aim.yaw = t < at ? 0 : by * Math.min(1, (t - at) / 0.25); if (after && Vision.seen === true && Vision.box) { if (t < at) a = Vision.box.id; else if (t > at + 0.9) b = Vision.box.id; } });
      assert.ok(a && b, 'both were found'); if (a === b) kept++;
    }
    assert.ok(kept <= 1, `${ms} ms a look, ${d} m away, ${gap} m apart: "the same person" ${kept} times of 6`);
  }
  for (const ms of [40, 120]) for (const v of [2, 4]) {
    await fresh({ people: [{ yaw: 0, d: 5 }], ms, film: true }); const ids = new Set(); const t0 = world.t;
    await play(3, 1, (after) => { const t = world.t - t0; if (after) { if (Vision.seen === true && Vision.box) ids.add(Vision.box.id); return; } const x = v * Math.max(0, t - 1), lag = v * Math.max(0, t - 1.12); world.people[0].yaw = Math.atan(x / 5) / DEG; world.people[0].d = Math.hypot(5, x); world.aim.yaw = Math.atan(lag / 5) / DEG; });
    assert.equal(ids.size, 1, `${ms} ms a look, ${v} m a second: one person, ${ids.size} numbers`);
  }
});

/** Where the body on the glass stands, in degrees of the world. */
const bodyYaw = (body) => world.aim.yaw + Math.atan((body.x + body.w / 2 - W / 2) / GLASS) / DEG;
test('a swing of the phone away from somebody who stands makes them no walker: the camera is a little behind, and what stands on them does not run on', async () => {
  for (const [late, most] of [[0, 5], [0.05, 7], [0.1, 10.5]]) for (const ms of [40, 120, 250]) {
    let worst = 0, runs = 0;
    for (let k = 0; k < 24; k++) for (const secs of [0.25, 0.45]) {
      await fresh({ people: [{ yaw: 0, d: 5 }], ms, film: true, late }); await until(true, 4); const body = Vision.box.body, t0 = world.t, at = 1 + k * 0.03; runs++;
      await play(at + 2, 1, (after) => { const t = world.t - t0; if (!after) world.aim.yaw = t < at ? 0 : 20 * Math.min(1, (t - at) / secs); else if (t > at) worst = Math.max(worst, Math.abs(bodyYaw(body))); });
    }
    assert.ok(runs === 48 && worst < most, `a camera ${late} s behind, looks of ${ms} ms: ${worst.toFixed(1)} degrees beside them`);
  }
  // somebody who does walk past, the phone after them: as well as before
  for (const late of [0, 0.05]) for (const v of [1.4, 3]) {
    let far = 0; for (let k = 0; k < 8; k++) { await fresh({ people: [{ yaw: 0, d: 5 }], film: true, late }); await until(true, 4); const body = Vision.box.body; await play(1 + k * 0.05); const t0 = world.t;
      await play(3, 1, (after) => { const p = world.people[0]; if (!after) { p.yaw += v / 5 / DEG / 60; world.aim.yaw += (p.yaw - world.aim.yaw) * 0.12; } else if (world.t - t0 > 0.6) far = Math.max(far, Math.abs(bodyYaw(body) - p.yaw) * DEG * 5); }); }
    assert.ok(far < 0.3, `${v} m a second, a camera ${late} s behind: ${far.toFixed(2)} m beside them`);
  }
});

test('a swing from one friend to the other: what stands on the first one never goes over to the second, at any pace, nor for a moment', async () => {
  const ease = (t) => t * t * (3 - 2 * t); let runs = 0; const wrong = [];
  for (const late of [0, 0.05, 0.1]) for (const ms of [50, 120, 300]) for (const [d, gap] of [[3, 24], [5, 20], [6, 34]]) for (let k = 0; k < 8; k++) for (const secs of [0.25, 0.5]) {
    await fresh({ people: [{ yaw: 0, d }, { yaw: gap, d }], ms, film: true, late }); await until(true, 4); await play(0.6); const id = Vision.box.id, t0 = world.t, at = 0.5 + k * 0.055; let over = false;
    await play(at + secs + 2.2, 1, (after) => { const t = world.t - t0; if (!after) world.aim.yaw = t < at ? 0 : gap * ease(Math.min(1, (t - at) / secs)); else if (t > at + secs + 0.05 && Vision.box && Vision.box.id === id && bodyYaw(Vision.box.body) > gap * 0.6) over = true; });
    runs++; if (over) wrong.push([late, ms, d, secs].join('/')); assert.ok(Vision.seen === true && Math.abs(bodyYaw(Vision.box.body) - gap) < 8, 'and the second one is found');
  }
  assert.ok(runs === 432 && wrong.length <= 1, wrong.length + ' of ' + runs + ': ' + wrong.slice(0, 12).join(' '));
});

test('a swing from one friend to the other with a slow phone, and a finder that misses whoever the edge of the picture cuts: the second one still gets a number of their own', async () => {
  const ease = (t) => t * t * (3 - 2 * t), cut = (look, p) => { const q = [0, 0, 0]; rayIn(look.pose, [Math.sin(p.yaw * DEG), 0, -Math.cos(p.yaw * DEG)], q); return Math.abs(q[0]) + 0.25 / p.d > look.side * COVER / 2 / GLASS; };
  for (const [misses, most] of [[() => false, 0.01], [cut, 0.02]]) {
    let runs = 0, wrong = 0;
    for (const late of [0.05, 0.1]) for (const ms of [120, 250, 400]) for (const [d, gap] of [[3, 20], [3, 24], [5, 16], [5, 28], [6, 32]]) for (let k = 0; k < 8; k++) for (const secs of [0.25, 0.5]) {
      await fresh({ people: [{ yaw: 0, d }, { yaw: gap, d }], ms, film: true, late, blind: misses }); await until(true, 4); await play(0.6); const id = Vision.box.id, t0 = world.t, at = 0.5 + k * 0.111; let over = false;
      await play(at + secs + 0.9, 1, (after) => { const t = world.t - t0; if (!after) world.aim.yaw = t < at ? 0 : gap * ease(Math.min(1, (t - at) / secs)); else if (t > at + secs + 0.05 && Vision.box && Vision.box.id === id && bodyYaw(Vision.box.body) > gap * 0.6) over = true; });
      runs++; if (over) wrong++;
    }
    assert.ok(runs === 480 && wrong <= most * runs, wrong + ' of ' + runs);
  }
  for (const v of [1.4, 3]) for (let k = 0; k < 12; k++) {        // whoever runs past, the phone after them, stays the same one
    await fresh({ people: [{ yaw: 0, d: 5 }], ms: 120, film: true, late: 0.05, blind: cut }); await until(true, 4); await play(0.6 + k * 0.03); const id = Vision.box.id; let x = 0;
    await play(2, 1, (after) => { const p = world.people[0]; if (!after) { x += v / 60; p.yaw = Math.atan(x / 5) / DEG; p.d = Math.hypot(5, x); world.aim.yaw += (p.yaw - world.aim.yaw) * 0.15; } }); assert.ok(Vision.seen === true && Vision.box.id === id, v + ' m/s');
  }
});

test('a swing of the phone onto somebody who stands: seen in the middle of it, and they do not run off either, whichever comes later, the picture or the direction', async () => {
  for (const late of [-0.035, 0, 0.05, 0.1]) for (const ms of [50, 120, 250]) {
    const off = [];
    for (let k = 0; k < 24; k++) for (const secs of [0.25, 0.45]) {
      await fresh({ people: [{ yaw: 0, d: 5 }, { yaw: 30, d: 5 }], ms, film: true, late }); await until(true, 4); const t0 = world.t, at = 1 + k * 0.03; let worst = 0, on = false;      // on: what stands on people has come to this one
      await play(at + 2.5, 1, (after) => { const t = world.t - t0; if (!after) world.aim.yaw = t < at ? 0 : 30 * Math.min(1, (t - at) / secs); else if (t > at + secs + 0.1 && Vision.box) { const d = Math.abs(bodyYaw(Vision.box.body) - 30); if (d < 4) on = true; if (on) worst = Math.max(worst, d); } });
      off.push(on ? worst : 99);
    }
    off.sort((a, b) => a - b); assert.ok(off.length === 48 && off[43] < 6 && off[47] < 12, `picture ${late} s behind, looks of ${ms} ms: nine in ten ${off[43].toFixed(1)}, the worst ${off[47].toFixed(1)} degrees beside them`);
  }
});

test('somebody beside the crosshair: where their body is now is told every frame, and how many looks have not shown them since', async () => {
  await fresh({ people: [{ yaw: 9, d: 4 }], film: true }); await play(1.5); const f = Vision.found; assert.ok(Vision.seen !== true && f && f.body); assert.equal(f.miss, 0);
  assert.ok(Math.abs(bodyYaw(f.body) - 9) < 1 && f.body.h > 100); const was = f.body.x; world.aim.yaw = 2; await play(1 / 60); assert.ok(f.body.x < was - 10, 'the phone turns, they stay where they are');
  world.people[0].yaw = 12; await play(1); assert.ok(Math.abs(bodyYaw(f.body) - 12) < 1.5, 'and it goes with them'); world.people = []; await play(1); assert.ok(f.miss >= 2 && world.t - f.at > 0.5, f.miss + ' looks without them');
});

test('what a look showed is told with its own time and place, also somebody beside the crosshair', async () => {
  await fresh({ people: [{ yaw: 6, d: 4, y: -0.6 }], ms: 200 }); await play(1.5); const f = Vision.found; assert.ok(f && Vision.seen !== true);
  assert.ok(Math.abs(f.yaw - 6) < 1 && f.hw > 2 && f.hw < 6, `${f.yaw.toFixed(1)} +- ${f.hw.toFixed(1)}`); assert.ok(f.pitch < -4 && f.pitch > -13 && f.hh > 8 && f.hh < 16, `${f.pitch.toFixed(1)} +- ${f.hh.toFixed(1)}`);
  assert.ok(f.away > 3 && f.away < 5.5);
  let young = 9, old = 0; await play(6, 1, (after) => { if (after) { const age = world.t - Vision.found.at; young = Math.min(young, age); old = Math.max(old, age); } }); assert.ok(young >= 0.2 && young < 0.3 && old < 1.6, `when the picture was taken: ${young.toFixed(2)} to ${old.toFixed(2)} s ago`);
  Vision.stop(); assert.equal(Vision.found, null);
});

test('a trigger pulled at nobody makes a slow phone look at once, but not again and again', async () => {
  await fresh({ people: [], ms: 250 }); await until(false, 3); await play(0.4); const gaps = [];
  for (let k = 0; k < 8; k++) {
    await play(0.35 + 0.05 * k); const n = world.looks, busy = world.asked.length > 0; world.aim.shot = world.t; let t = Infinity; await play(0.5, 1, (after) => { if (after && world.looks > n && t === Infinity) t = world.t - world.aim.shot; });
    gaps.push(t - (busy ? 0.25 : 0));
  }
  assert.ok(gaps.filter((t) => t < 0.12).length >= 5, gaps.map((t) => t.toFixed(2)).join(' '));
  const n = world.looks; await play(10, 1, (after) => { if (!after) world.aim.shot = world.t; }); assert.ok((world.looks - n) / 10 <= 3, 'a held trigger: ' + (world.looks - n) / 10 + ' looks a second');
});

test('slow looks: one that clearly shows them gone is enough once half a second has passed, one that shows them faintly is not', async () => {
  for (const ms of [120, 160, 250]) for (const d of [2, 5, 8]) for (const how of ['wall', 'aside']) { let worst = 0;      // a look that also asks how somebody stands takes a third longer: at 250 ms 1.02 s without, 1.12 s with points
    for (let k = 0; k < 8; k++) {
      await fresh({ people: [{ yaw: 0, d }], ms, film: true }); await until(true, 4); await play(1 + 0.11 * k); if (how === 'wall') world.people = []; else world.people = [{ yaw: 12, d }]; worst = Math.max(worst, await until(false, 5));
    }
    assert.ok(worst <= (ms < 250 ? 1.3 : world.points ? 1.13 : 1.1), `${how}, ${d} m, looks of ${ms} ms: ${worst.toFixed(2)} s`);
  }
  for (const [ms, d] of [[40, 3], [40, 8], [120, 3], [250, 3]]) for (let k = 0; k < 8; k++) {      // they stand there all the time, and now and then a look half sees them
    await fresh({ people: [{ yaw: 0, d }], ms, film: true }); await until(true, 4); let n = -1, off = 0;
    await play(8, 1, (after) => { if (after) { if (Vision.seen !== true) off++; } else if (world.looks !== n) { n = world.looks; world.people[0].score = (n + k) % 4 ? 0.7 : 0.15; } }); assert.equal(off, 0, `${d} m, looks of ${ms} ms, ${k}: frames without them`);
  }
});

// ---- too close (SPEC 13.10) ----
test('the box says how wide somebody is in the picture, also where the picture ends before they do, and where a tight cut shows only their shirt', async () => {
  for (const [d, across, lo, hi] of [[0.6, 0.6, 0.42, 1], [0.9, 0.5, 0.5, 0.6], [1, 0.5, 0.45, 0.55], [2.5, 0.6, 0.2, 0.3], [3, 0.5, 0.1, 0.2], [10, 0.5, 0.03, 0.07]]) {
    await fresh({ people: [{ yaw: 0, d, across }] }); await until(true, 2); let least = 9, most = 0; await play(3, 1, (after) => { if (after && Vision.box) { least = Math.min(least, Vision.box.span); most = Math.max(most, Vision.box.span); } });
    assert.ok(least >= lo && most <= hi, `${d} m: ${least.toFixed(2)} to ${most.toFixed(2)}`);
  }
});
test('somebody who steps back from 1 m to 4 m is no longer wide with the next looks', async () => {
  await fresh({ people: [{ yaw: 0, d: 1 }] }); await until(true, 2); await play(1); assert.ok(Vision.box.span > 0.42); world.people[0].d = 4; await play(1); assert.ok(Vision.box && Vision.box.span < 0.2, String(Vision.box && Vision.box.span));
});

// ---- the clothes (SPEC 11.2.1) ----
test('the clothes are read where chest and legs are: of somebody the look shows from side to side, not of one whom its edge cuts through; four looks at once, then two a second', async () => {
  const read = async (s, ...people) => { await fresh({ people }); Cloth.clear(); await play(s); return Object.fromEntries(Vision.others.map((t) => [Math.round(Math.atan2(t.d[0], -t.d[2]) / DEG), (Cloth.find(t.id) || { all: 0 }).all])); };
  for (const [d, y] of [[1.3, -0.35], [2, 0], [5, 0], [12, 0], [30, 0]]) { const r = await read(4, { yaw: 0, d, y }); assert.ok(r[0] >= 4 && r[0] <= 12, `${d} m: ${JSON.stringify(r)}`); }      // y: that close the phone points at his chest, not at his belt
  const belt = await read(4, { yaw: 0, d: 1.3 }); assert.ok(world.points ? belt[0] === 0 : belt[0] >= 4, 'so close that the picture ends under his shoulders: the points say nothing then ' + JSON.stringify(belt));
  const r = await read(4, { yaw: 0, d: 6 }, { yaw: 10, d: 6 }, { yaw: 15, d: 3, across: 0.6 }), edge = Object.keys(r).filter((k) => +k > 11);
  assert.ok(r[0] >= 4 && r[10] >= 4, 'two who stand whole in the picture: ' + JSON.stringify(r)); assert.ok(edge.length === 1 && r[edge[0]] === 0, 'the middle of half a person is an arm, or the wall: ' + JSON.stringify(r)); Cloth.clear();
});
/** What was read of a friend who is painted in metres under his hair: skin, then his top, then his trousers, and the wall he stands behind -> [{ asked: the look asked how he stands, face: so many dots on his face, low: the highest of them, metres, m, legs }]. */
const SKIN = [196, 150, 124], TOP = [42, 76, 168], TROUSERS = [70, 86, 120], WALL = [150, 148, 140];
function painted(p) {
  const out = [], colour = (m) => (m > p.shown ? WALL : m < 0.3 ? SKIN : m < 0.85 ? TOP : TROUSERS);
  for (let i = 0; i < world.cloth.length; i++) { const chest = world.cloth[i]; if (chest.legs) continue; const legs = world.cloth[i + 1] && world.cloth[i + 1].legs ? world.cloth[i + 1] : null, px = new Uint8ClampedArray(192); let face = 0, low = 9;
    for (const [c, k] of [[chest, 0], [legs, 4]]) if (c) for (let y = 0; y < 6; y++) for (let x = 0; x < 4; x++) { const half = c.look.side * COVER / 2 / GLASS, m = p.shown / 2 - (1 - 2 * (c.y + c.h * (y + 0.5) / 6) / 320) * half * p.d; if (!k) { low = Math.min(low, m); if (m < 0.24) face++; } px.set([...colour(m), 255], (y * 8 + k + x) * 4); }
    out.push({ asked: chest.look.most > 0, face, low, legs: !!legs, m: readCloth(px, !!legs, new Float64Array(11)) }); }
  return out;
}
test('behind a wall, whatever it hides: no dot is read of a face, in no look, and what is read is still him; where the points show his shoulders his top is read, without them nothing', async () => {
  const behind = async (shown, d, o = {}) => { const p = { yaw: 0, d, shown, across: shown < 0.24 ? 0.17 : shown < 0.33 ? 0.24 : 0.46, ...o }; await fresh({ people: [p], ms: o.ms || 40 }); Cloth.clear(); Vision.calm = o.calm || 0; world.aim.folk = o.folk || 0; await play(3); Vision.calm = 0; return painted(p); };
  const whole = (await behind(1.7, 4))[3]; assert.ok(whole.legs);
  for (const how of [{}, { guess: 0.4 }, { guess: 0.4, calm: 1 }, { folk: 2 }, { guess: 0.4, folk: 2 }]) for (const d of [2, 5]) for (const shown of [0.24, 0.3, 0.36, 0.42, 0.5, 0.6, 0.7, 0.85, 1, 1.2, 1.45, 1.7]) {
    const r = await behind(shown, d, how), what = `${JSON.stringify(how)}, ${d} m away, seen down to ${shown} m: `; for (const q of r) { assert.equal(q.face, 0, what + 'a face, from ' + q.low.toFixed(2)); assert.ok(apart(q, whole) < 2, what + 'somebody else, ' + apart(q, whole).toFixed(1)); }
    if (shown < 0.4) assert.equal(r.length, 0, what + 'a head has no clothes'); if (world.points && shown >= 0.7) assert.ok(r.filter((q) => q.asked).length >= 3, what + 'his top is there to be seen');
  }
  if (world.points) for (const shown of [0.5, 1, 1.7]) for (const folk of [0, 2]) assert.equal((await behind(shown, 4, { plain: 0.1, folk })).length, 0, 'the points show no shoulders: nothing, and the box is not asked instead');
  Cloth.clear();
});
test('somebody beside the dot whom the edge of the square cuts through: that look sees no shoulders, and says nothing of whether they are there to be seen; the looks at the whole picture go on reading what he wears. Where both shoulders are in it, his chest is read there too', async () => {
  for (const yaw of [12, 13, 14, 15, 16, 17, 18]) for (const ms of [40, 100]) {
    await fresh({ people: [{ yaw: 0, d: 6 }, { yaw, d: 6 }], ms }); Cloth.clear(); world.aim.folk = 3; const ids = new Set(), look = Cloth.look; let n = 0; Cloth.look = function (id, ...a) { const o = Vision.others.find((q) => Math.abs(q.yaw - yaw) < 4); if (o && o.id === id) { n++; ids.add(id); } return look.call(this, id, ...a); }; await play(8); delete Cloth.look; Cloth.clear();
    assert.ok(n >= 7, `${yaw} degrees, looks of ${ms} ms: read ${n} times in 8 s`); if (world.points && yaw === 15) assert.ok(world.cloth.some((c) => !c.legs && c.look.side < 1200 && c.x / 320 > 0.8), `${yaw} degrees: read in the square too`); assert.equal(ids.size, 1, `${yaw} degrees, looks of ${ms} ms: one number`);
  }
});
// ---- a new number for the one in the sights, and what the points have told of the one before ----
test('from one friend to the next: whoever is in the sights under a new number is somebody else for everything that goes by it. No shot at him is judged by the shoulders of the first, his distance is his own, and where the looks at the whole picture had him already, his name does not slide over to him from there', async () => {
  for (const [ms, turn] of [[40, -7], [120, -20], [150, -20], [200, -16], [300, -12]]) for (const folk of [0, 2]) {
    await fresh({ people: [{ yaw: 0, d: 5, arm: 0.5, face: 1 }, { yaw: turn, d: 5.5, face: 1 }], ms }); world.aim.folk = folk; const what = `${ms} ms, ${turn} degrees: `; await play(3); const was = Vision.box.id, asked = () => !!Vision.box && !!Vision.box.meets(0, 0, world.t);
    if (world.points) { await play(2, 1, (after) => after && !asked()); await play(2, 1, (after) => after && asked()); } nextOfAll = () => null; world.aim.yaw = turn;      // just now a look has asked about the first one, and from now on none asks anybody
    let n = 0, told = 0, off = 0; await play(1.5, 1, (after) => { const b = Vision.box; if (!after || Vision.seen !== true || b.id === was) return; n++; if (b.meets(turn, 0, world.t)) told++; off = Math.max(off, Math.abs((b.body.cx - W / 2) / GLASS / DEG), Math.abs((b.body.x + b.body.w / 2 - W / 2) / GLASS / DEG)); }); nextOfAll = nextOf;
    assert.ok(n > 10, what + 'he has a number of his own'); assert.equal(told, 0, what + "somebody else's shoulders"); assert.ok(Math.abs(Vision.box.away - 5.5) < 0.4, what + Vision.box.away); if (folk) assert.ok(off < 1, what + `his name was ${off.toFixed(1)} degrees beside him`);
  }
});
// ---- the plate hangs on the one in the sights, the mark on the one the crowd follows: one person, one place ----
test('one person, one place: where the plate hangs the mark of the same number is too, while friends walk, reach out an arm and step behind a low wall, and the dot goes from one to the next', async () => {
  const sum = { n: 0, apart: 0, two: 0 }; for (const [ms, calm] of [[40, 0], [100, 0], [100, 1], [250, 0]]) for (const seed of [1, 2, 3]) {
    const ps = [0, 1, 2].map((i) => ({ yaw: 9 * (i - 1), d: 4 + 1.5 * ((i + seed) % 3), face: 1 })); await fresh({ people: ps, ms }); world.aim.folk = 3; Vision.calm = calm; const t0 = world.t; await play(1.5);
    await play(14, 1, (after) => {
      const t = world.t - t0; if (!after) { Vision.calm = calm; ps.forEach((p, i) => { const low = Math.sin(t * 0.5 + i * 2 + seed) > 0.5; p.yaw = 9 * (i - 1) + 2.5 * Math.sin(t * (0.5 + 0.2 * i) + seed); p.arm = Math.max(0, 0.9 * Math.sin(t * 0.9 + i)); p.shown = low ? 1 : 1.7; p.y = low ? 0.35 : 0; }); const q = ps[Math.floor((t + seed) / 3) % 3]; world.aim.yaw += (q.yaw - world.aim.yaw) * 0.12; return; }
      const b = Vision.seen === true && Vision.box, o = b && Vision.others.find((e) => e.id === b.id); if (!o || o.miss) return; const at = (x) => Math.atan((x - W / 2) / GLASS) / DEG + world.aim.yaw, whose = (x) => ps.reduce((u, v) => (Math.abs(v.yaw - at(x)) < Math.abs(u.yaw - at(x)) ? v : u));
      sum.n++; if (Math.abs(b.body.cx - o.body.cx) * b.away / GLASS > 0.25) sum.apart++; if (whose(b.body.cx) !== whose(o.body.cx)) sum.two++;
    }); Vision.calm = 0;
  }
  assert.ok(sum.n > 5000 && sum.apart < 0.025 * sum.n && sum.two < 0.012 * sum.n, JSON.stringify(sum));      // what is left: a look at the whole picture has shown the mark where they are now, and the plate comes after at the next look at the crosshair
});

test('whoever walks in my sights while the phone turns after them, in jerks: the mark of the same number walks with the plate, not by the pace the phone turned at', async () => {
  for (const ms of [40, 100, 200]) {
    const p = { yaw: 0, d: 5 }; await fresh({ people: [p], ms }); world.aim.folk = 2; await play(2); let n = 0; const off = [], t0 = world.t; let goal = 0;
    await play(10, 1, (after) => {
      if (!after) { const t = world.t - t0; p.yaw = 20 * Math.sin(t * 0.6); if (Math.floor(t * 2.5) !== goal) goal = Math.floor(t * 2.5); world.aim.yaw += (20 * Math.sin(goal / 2.5 * 0.6) - world.aim.yaw) * 0.25; return; }
      const b = Vision.seen === true && Vision.box, o = b && Vision.others.find((e) => e.id === b.id); if (o && !o.miss) { n++; off.push(Math.abs(b.body.cx - o.body.cx) * b.away / GLASS); }
    }); off.sort((a, b) => a - b); const say = `${ms} ms: ${n} frames, half ${off[n >> 1]?.toFixed(3)}, 95 % ${off[Math.floor(0.95 * n)]?.toFixed(2)} m, most ${off[n - 1]?.toFixed(2)}`; assert.ok(n > 300 && off[n >> 1] < 0.02 && off[Math.floor(0.95 * n)] < 0.08 + ms / 1000, say);
  }
});

test('I spin round, away from the one in my sights: their plate goes off the glass on the side where they are, and never stands in the middle of it', async () => {
  for (const way of [1, -1]) {
    await fresh({ people: [{ yaw: 0, d: 4 }], ms: 150 }); await play(2); assert.equal(Vision.seen, true); let n = 0, away = 0;
    await play(0.4, 1, (after) => { if (!after) { world.aim.yaw += way * 7; return; } if (Vision.seen !== true || Math.abs(world.aim.yaw) < 60) return; n++; const b = Vision.box.body; if (Math.abs(world.aim.yaw) > 92) away++; assert.ok(way > 0 ? b.x + b.w < 0 && b.cx < 0 : b.x > W && b.cx > W, `dot at ${world.aim.yaw} degrees: body at ${b.cx} px`); });
    assert.ok(n > 3 && away > 2, `${n} frames, ${away} with them behind me`);
  }
});
