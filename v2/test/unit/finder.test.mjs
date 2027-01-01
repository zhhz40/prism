// The person finder as a player meets it (SPEC 11.2.1): a friend at 1 m and at 100 m, a wall, a turn of the phone.
// The detector is played by a few lines that know what it can and cannot find; the camera, the clock and the worker are
// stand-ins, everything between them is the real vision.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import { View } from '../../src/core/view.js';
import { DEG } from '../../src/core/util.js';
import { Vision } from '../../src/client/vision.js';
import { Cloth } from '../../src/client/outfit.js';
import { rayIn } from '../../src/client/sights.js';

const W = 844, H = 390, VW = 1920, VH = 1080, TAN = Math.tan(33 * DEG), COVER = Math.max(W / VW, H / VH), GLASS = W / 2 / TAN;
const world = { t: 100, people: [], draws: [], laid: [], looks: 0, ms: 40, aim: null, asked: [], wall: false, late: 0, past: [], blind: () => false };
let line = null, small = null;                                                 // the page's end of the worker
globalThis.window = { innerWidth: W, innerHeight: H };
globalThis.document = { hidden: false, createElement: () => ({ width: 0, height: 0, getContext: () => ({ setTransform() {}, globalAlpha: 1, fillRect() { world.laid = []; },
  drawImage(...a) { if (a.length > 5 && a[5] !== 0) return; if (a.length > 5) { const old = world.late > 0 ? world.past.find((h) => h.t >= world.t - world.late - 1e-6) : null; world.draws.push({ side: a[3], pose: { ...world.aim, ...(old ? old.aim : {}) }, people: old ? old.people : world.people.map((p) => ({ ...p })) }); } else if (a.length === 3) world.laid.push({ pic: a[0], x: a[1], y: a[2], a: this.globalAlpha }); else small = a[0]; }, getImageData: (x, y, w) => { const data = new Uint8ClampedArray(256).fill(world.luma); if (world.lamp) data.fill(250, 0, world.lamp * 4); if (small === video && world.sides !== null) for (let i = 0; i < 64; i++) { const k = View.rot ? i >> 3 : i % 8; if (k < 2 || k > 5) data.fill(world.sides, i * 4, i * 4 + 4); } if (w !== 16) return { data }; const wide = new Uint8ClampedArray(512).fill(world.luma); for (let r = 0; r < 8; r++) wide.set(data.subarray(r * 32, r * 32 + 32), r * 64); return { data: wide }; } }) }) };      // the meter reads 16 x 8: the whole picture on the left, a spot of it pixel for pixel on the right
globalThis.OffscreenCanvas = class { getContext() { return {}; } };
globalThis.createImageBitmap = async () => ({ close() {} });
globalThis.Worker = class { constructor() { line = this; } postMessage(m) { if (m.lib) queueMicrotask(() => this.onmessage({ data: { up: 'GPU' } })); else { world.looks++; world.asked.push({ id: m.id, at: world.t, ...world.draws[world.draws.length - 1] }); } } terminate() {} };
performance.now = () => world.t * 1000;
const video = { readyState: 4, videoWidth: VW, videoHeight: VH };

/** What the detector says about a cut: a person between 0.12 and 7 times as tall as the cut (as measured: SPEC 11.2.1), in shares of the cut.
 *  shown, across: only so many metres of them, from the head down (the rest is behind a wall), and the direction is the middle of those;
 *  fat: whoever fills a tight cut comes back about as wide as tall, as half the photos of people at 3 to 6 m did;
 *  tight: how sure it is of them there (0: it shows nobody, as in one photo of four at 3 to 5 m). */
function see(look) {
  const q = [0, 0, 0], half = look.side * COVER / 2 / GLASS * (look.pose.tan / TAN), out = [];
  if (!world.wall) for (const p of world.film ? look.people : world.people) {        // film: where they stood when the picture was taken
    const dy = p.y || 0, d = [Math.sin(p.yaw * DEG), dy / p.d, -Math.cos(p.yaw * DEG)]; rayIn(look.pose, d, q); if (!(q[2] > 0)) continue;
    const hh = (p.shown || 1.7) / 2 / p.d, hw = (p.across || 0.5) / 2 / p.d, size = hh / half; if (size < 0.12 || size > (look.side > 600 ? 7 : 40) || world.blind(look, p)) continue;
    const x0 = Math.max(-half, q[0] - hw), x1 = Math.min(half, q[0] + hw), y0 = Math.max(-half, q[1] - hh), y1 = Math.min(half, q[1] + hh);
    if (x1 <= x0 || y1 <= y0) continue;
    if (p.tight !== undefined && look.side < 600 && size > 1) { if (p.tight) out.push({ x: 0.03, y: 0.01, w: 0.93, h: 0.98, score: p.tight }); continue; }
    if (p.fat && look.side < 600 && size > 1) { out.push({ x: 0.03, y: 0.01, w: 0.93, h: 0.98, score: 0.55 }); continue; }
    out.push({ x: (x0 / half + 1) / 2, y: (1 - y1 / half) / 2, w: (x1 - x0) / half / 2, h: (y1 - y0) / half / 2, score: p.score || (size * look.side < 70 ? 0.24 : 0.7) });
  }
  return out;
}
/** What a piece of a hedge looks like in a tight cut: a "person" from its top to its bottom. */
const HEDGE = { x: 0.02, y: 0.01, w: 0.95, h: 0.98, score: 0.55 };
const flush = async () => { for (let i = 0; i < 6; i++) await null; };
/** Play `s` seconds at 60 frames a second; every frame calls on(). */
async function play(s, zoom = 1, on = null) {
  for (const end = world.t + s; world.t < end - 1e-9;) {
    world.t += 1 / 60;
    while (world.asked.length && world.t - world.asked[0].at >= world.ms / 1000) { const a = world.asked.shift(); line.onmessage({ data: { id: a.id, list: world.hedge && a.side < 600 && (world.hedge === true || world.hedge(a)) ? [...see(a), HEDGE] : see(a), ms: world.ms } }); }
    if (on) on();
    if (world.late) { world.past.push({ t: world.t, aim: { yaw: world.aim.yaw, pitch: world.aim.pitch }, people: world.people.map((p) => ({ ...p })) }); if (world.past.length > 30) world.past.shift(); }      // late: the camera's picture is so many seconds older than what the phone says about its own turn
    const told = world.late < 0 ? world.past.find((h) => h.t >= world.t + world.late - 1e-6) : null;      // below 0: what the phone says about its turn is the older one
    Vision.update(world.t, zoom, told ? { ...world.aim, ...told.aim } : world.aim); await flush();
    if (on && on(true)) return true;
  }
  return false;
}
async function fresh(o = {}) {
  Vision.stop(); Vision.calm = 0; document.hidden = false; Object.assign(world, { people: [], film: false, luma: 120, lamp: 0, sides: null, draws: [], looks: 0, ms: 40, asked: [], wall: false, hedge: false, late: 0, past: [], blind: () => false, aim: { yaw: 0, pitch: 0, roll: 0, tan: TAN, near: 0, far: 0, folk: 0 } }, o);      // folk 0: the looks at the crosshair alone; those at the whole picture in between are in crowd.test.mjs
  View.w = W; View.h = H; View.rot = 0; await Vision.start(video);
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
  await fresh({ people: [{ yaw: 0, d: 100, score: 0.07 }] }); assert.equal(await until(true, 3), Infinity, 'GPS knows nothing: too little to go by');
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
  const near = async (score, luma) => { await fresh({ people: [{ yaw: 0, d: 2, score }], luma }); return until(true, 4); };
  assert.ok(await near(0.34, 12) < 1); assert.equal(await near(0.3, 4), Infinity, 'a chair in the black'); assert.ok(await near(0.45, 4) < 2, 'somebody in the black');
  assert.equal(await near(0.35, 1), Infinity, 'a shape in a picture with next to nothing in it'); assert.ok(await near(0.45, 1) < 2, 'a face in the light of its phone');
  await fresh({ luma: 1 }); world.laid = []; await play(4); assert.equal(world.laid.length, 0, 'nothing is laid over nothing'); assert.equal(Vision.seen, false); assert.ok(world.looks > 4, 'it goes on looking');
});
test('in the dark a find that would do by day has to be a little surer, and a faint one in every look stays noise', async () => {
  const near = async (d, score, luma) => { await fresh({ people: [{ yaw: 0, d, score }], luma }); world.aim.near = Math.max(0, d - 15); world.aim.far = d + 15; return until(true, 4); };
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
    assert.ok(Vision.box.part, 'and it is known that this is not all of them');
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
    Object.defineProperty(world, 'luma', { configurable: true, enumerable: true, get: () => (side() < 600 ? 15 : 60), set() {} });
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
  // one object, and smooth: a friend who walks past at 3 m/s and 5 m, looks of a slow phone, which come twice a second
  await fresh({ people: [{ yaw: -20, d: 5 }], ms: 250, film: true }); world.aim.yaw = -20; await until(true, 3); let worst = 0, jump = 0, was = null; const body = Vision.box.body, t0 = world.t;
  await play(3.6, 1, (after) => {
    const p = world.people[0]; if (!after) { p.yaw += 3 / 5 / DEG / 60; world.aim.yaw = p.yaw; return; }
    if (!Vision.box) return; assert.equal(Vision.box.body, body, 'the same object'); const x = body.x + body.w / 2; if (world.t - t0 > 1.9) worst = Math.max(worst, Math.abs(x - W / 2) / GLASS * 5); if (was !== null) jump = Math.max(jump, Math.abs(x - was) / GLASS * 5); was = x;
  });
  assert.ok(worst < 0.45, 'never more than an arm beside them: ' + worst.toFixed(2) + ' m'); assert.ok(jump < 0.5, 'no jump, although they were two metres further than thought: ' + jump.toFixed(2) + ' m in a frame');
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
  assert.ok(world.t - f.at >= 0.2 && world.t - f.at < 1, 'when the picture was taken'); assert.ok(f.away > 3 && f.away < 5.5);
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
  for (const ms of [120, 160, 250]) for (const d of [2, 5, 8]) for (const how of ['wall', 'aside']) { let worst = 0;
    for (let k = 0; k < 8; k++) {
      await fresh({ people: [{ yaw: 0, d }], ms, film: true }); await until(true, 4); await play(1 + 0.11 * k); if (how === 'wall') world.people = []; else world.people = [{ yaw: 12, d }]; worst = Math.max(worst, await until(false, 5));
    }
    assert.ok(worst <= (ms < 250 ? 1.3 : 1.1), `${how}, ${d} m, looks of ${ms} ms: ${worst.toFixed(2)} s`);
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
  for (const d of [0.9, 2, 5, 12, 30]) { const r = await read(4, { yaw: 0, d }); assert.ok(r[0] >= 4 && r[0] <= 12, `${d} m: ${JSON.stringify(r)}`); }
  const r = await read(4, { yaw: 0, d: 6 }, { yaw: 10, d: 6 }, { yaw: 15, d: 3, across: 0.6 }), edge = Object.keys(r).filter((k) => +k > 11);
  assert.ok(r[0] >= 4 && r[10] >= 4, 'two who stand whole in the picture: ' + JSON.stringify(r)); assert.ok(edge.length === 1 && r[edge[0]] === 0, 'the middle of half a person is an arm, or the wall: ' + JSON.stringify(r)); Cloth.clear();
});
