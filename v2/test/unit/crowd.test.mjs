// Everybody a look shows (SPEC 11.2.1, 13.20): who stands beside the crosshair is followed too, by a number that never goes over to somebody else.
// The detector is played as in finder.test.mjs; the camera, the clock and the worker are stand-ins, vision.js and crowd.js are the real ones.
import test from 'node:test';
import assert from 'node:assert/strict';
import { View } from '../../src/core/view.js';
import { DEG } from '../../src/core/util.js';
import { Vision } from '../../src/client/vision.js';
import { partOf, rayIn } from '../../src/client/sights.js';
import { G } from '../../src/core/state.js';
import { Crowd, bodyOf } from '../../src/client/crowd.js';
import { Who } from '../../src/client/stands.js';
import { bodyOf as stance } from '../../src/client/pose.js';
import { figure } from './bodypoints.mjs';

const W = 844, H = 390, VW = 1920, VH = 1080, TAN = Math.tan(33 * DEG), COVER = Math.max(W / VW, H / VH), GLASS = W / 2 / TAN;
const world = { t: 100, people: [], draws: [], asked: [], ms: 40, aim: null, looks: 0, wide: 0, blind: () => false };
let line = null;
globalThis.window = { innerWidth: W, innerHeight: H };
const ctx = { setTransform() {}, fillRect() {}, globalAlpha: 1, drawImage(...a) { if (a.length > 5) world.draws.push({ side: a[3], high: a[4], pose: { ...world.aim }, people: world.people.map((p) => ({ ...p })) }); }, getImageData: () => ({ data: new Uint8ClampedArray(512).fill(world.luma || 120) }) };
globalThis.document = { hidden: false, createElement: () => ({ width: 0, height: 0, getContext: () => ctx }) };
globalThis.OffscreenCanvas = class { getContext() { return {}; } };
globalThis.createImageBitmap = async () => ({ close() {} });
globalThis.Worker = class { constructor() { line = this; } postMessage(m) { if (m.lib) queueMicrotask(() => this.onmessage({ data: { up: 'GPU' } })); else { const d = world.draws[world.draws.length - 1]; world.looks++; if (d.side > d.high) world.wide++; world.asked.push({ id: m.id, at: world.t, ...d }); } } terminate() {} };
performance.now = () => world.t * 1000;
const video = { readyState: 4, videoWidth: VW, videoHeight: VH };

/** The people in a cut, whoever is at least an eighth of its side tall, as shares of the cut; whoever stands behind somebody nearer (`hides`) is not there. */
function see(look) {
  const half = look.side * COVER / 2 / GLASS, high = look.high * COVER / 2 / GLASS, q = [0, 0, 0], out = [];
  for (const p of look.people) {
    rayIn(look.pose, [Math.sin(p.yaw * DEG), (p.y || 0) / p.d, -Math.cos(p.yaw * DEG)], q); if (!(q[2] > 0)) continue;
    const hh = 0.85 / p.d, hw = (p.w || 0.5) / 2 / p.d; if (hh / half < 0.12 || hh / half > 7 || world.blind(look, p)) continue;
    if (look.people.some((o) => o.d < p.d - 0.2 && Math.abs(o.yaw - p.yaw) * DEG < 0.3 / o.d)) continue;
    const x0 = Math.max(-half, q[0] - hw), x1 = Math.min(half, q[0] + hw), y0 = Math.max(-high, q[1] - hh), y1 = Math.min(high, q[1] + hh); if (x1 - x0 < hw * 0.4 || y1 <= y0) continue;
    out.push({ x: (x0 / half + 1) / 2, y: (1 - y1 / half) / 2, w: (x1 - x0) / half / 2, h: (y1 - y0) / half / 2, score: p.score || 0.7 });
  }
  return out;
}
const flush = async () => { for (let i = 0; i < 6; i++) await null; };
async function play(s, on = null) {
  for (const end = world.t + s; world.t < end - 1e-9;) {
    world.t += 1 / (world.fps || 60);
    while (world.asked.length && world.t - world.asked[0].at >= world.ms / 1000) { const a = world.asked.shift(); line.onmessage({ data: { id: a.id, list: see(a), ms: world.ms } }); }
    if (on) on(false); if (world.plain) world.aim.folk = 0; Vision.update(world.t, 1, world.aim); await flush(); if (on) on(true);
  }
}
async function fresh(o = {}) {
  Vision.stop(); Vision.calm = 0; Object.assign(world, { people: [], draws: [], asked: [], ms: 40, looks: 0, wide: 0, fps: 60, plain: false, luma: 120, blind: () => false, aim: { yaw: 0, pitch: 0, roll: 0, tan: TAN, near: 0, far: 0 } }, o);
  View.w = W; View.h = H; View.rot = 0; await Vision.start(video);
}
const yawOf = (b) => world.aim.yaw + Math.atan((b.x + b.w / 2 - W / 2) / GLASS) / DEG;
/** Whoever is followed at that place of the world (degrees), or null. */
const at = (yaw, most = 2.5) => { let best = null, low = most; for (const o of Vision.others) { const d = Math.abs(yawOf(o.body) - yaw); if (d < low) { low = d; best = o; } } return best; };

test('two friends in the picture: both are followed, each with a number of their own, and both go with the phone', async () => {
  for (const ms of [40, 120, 250]) {
    await fresh({ people: [{ yaw: 0, d: 5, y: -0.6 }, { yaw: 11, d: 4, y: -0.6 }], ms }); await play(2.5); assert.equal(Vision.others.length, 2, ms + ' ms');
    const a = at(0), b = at(11); assert.ok(a && b && a !== b); assert.equal(a.id, Vision.box.id, 'the one in my sights is one of them'); assert.notEqual(b.id, a.id); const [ia, ib, list] = [a.id, b.id, Vision.others];
    let worst = 0; const t0 = world.t; await play(3, (after) => { if (!after) world.aim.yaw = 4 * Math.sin((world.t - t0) * 2); else for (const [o, y] of [[a, 0], [b, 11]]) worst = Math.max(worst, Math.abs(yawOf(o.body) - y)); });
    assert.ok(worst < 1.5, `${ms} ms: never ${worst.toFixed(2)} degrees beside them`); assert.deepEqual([a.id, b.id, Vision.others === list], [ia, ib, true]);
    assert.ok(Math.abs(b.away - 4) < 0.6 && b.body.h > 100 && Math.abs(b.yaw - 11) < 1, 'and how far away they are is told');
  }
});

test('from one friend to the other and back: the looks go on following both, and whoever comes under the dot gets a new number, for shots are not to go by an old name', async () => {
  for (const ms of [40, 120, 250]) for (const secs of [0.3, 0.6]) for (const mark of [true, false]) {
    await fresh({ people: [{ yaw: 0, d: 5 }, { yaw: 12, d: 5 }], ms }); await play(2.5); const o = at(0), a = o.id; assert.equal(a, Vision.box.id);
    const to = async (from, yaw, wait) => { const t0 = world.t; await play(secs + wait, (after) => { if (mark) o.keep = world.t; if (!after) world.aim.yaw = from + (yaw - from) * Math.min(1, (world.t - t0) / secs); }); };
    await to(0, 12, 1.6); assert.equal(Vision.seen, true); assert.ok(Vision.box.id !== a, `${ms} ms, ${secs} s: the second one`); assert.equal(at(12).id, Vision.box.id); assert.ok(at(0) === o && o.id === a, 'the first one is still followed');
    await to(12, 0, 1.6); assert.notEqual(Vision.box.id, a, `${ms} ms, ${secs} s: and back`); assert.ok(at(0) === o, 'the same track all the time, so a mark stays on them'); assert.equal(o.id, Vision.box.id); assert.ok(![a, o.id].includes(at(12).id));
  }
});

test('one walks past the other: whoever could be the one or the other has a new number after that', async () => {
  for (const ms of [40, 120, 250]) for (const behind of [0.4, 2]) for (const v of [1.2, 2.5]) for (let k = 0; k < 6; k++) {
    await fresh({ people: [{ yaw: 0, d: 5 }, { yaw: 13, d: 5 + behind }], ms, aim: { yaw: 5, pitch: 0, roll: 0, tan: TAN, near: 0, far: 0 } }); await play(2 + k * 0.05); const a = at(0).id, b = at(13).id; let yaw = 13;
    await play(3.6, (after) => { if (!after && yaw > -7) { yaw -= v / (5 + behind) / DEG / 60; world.people[1].yaw = yaw; } });
    const one = at(0), two = at(yaw); assert.ok(one && one.id !== b, `${ms} ms, ${behind} m behind, ${v} m/s: the one who stands does not have the number of the walker`); assert.ok(!two || two.id !== a, `${ms} ms, ${behind} m behind, ${v} m/s: nor the other way round`);
  }
});

/** Somebody who is out (b) walks past somebody who plays (c), behind or in front of them, and my dot goes with them, a little late and not quite steady. -> times at which the number under the dot changed;
 *  frames in which the dot was on b, and in how many of them OUT stood there; on: the others are followed too, off: only whoever is in my sights, as it was before there were marks beside the dot. */
async function walkPast(on, { ms, past, v, k }) {
  const mine = Crowd.mine, list = Vision.others; let seed = 31 * k + ms; const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  G.players = new Map(['b', 'c'].map((id) => [id, { id, name: id, bot: 0, alive: true, x: null, z: null, acc: null }])); G.set = { mode: 'ffa', space: 'room' }; G.pose = { heading: null, ok: true, fix: null, anchor: true, others: on ? list : [] }; Who.clear(); if (!on) Crowd.mine = (i, id) => id;
  try {
    Vision.stop(); world.t = 4096;                                // both times the very same clock
    await fresh({ people: [{ yaw: 0, d: 5, y: -0.6 }, { yaw: 14 + k % 5, d: 5 - past, y: -0.6 }], ms }); await play(1.5 + k * 0.013); const b = G.players.get('b'), r = { new: [], on: 0, out: 0, wrong: 0 }, t0 = world.t; let yaw = 0, off = 0, id = Vision.box.id, box = null, gone = null;
    Who.remember('c', { id: 0 }, 14 + k % 5, 5 - past, world.t - 1, 0); Who.remember('b', Vision.box, Vision.box.yaw, Vision.box.away, world.t, 0); b.alive = false; b.diedAt = world.t;
    await play(5, (after) => {
      const t = world.t - t0; G.now = world.t;
      if (!after) { if (t > 0.3 && yaw < 30) yaw += v / 5 / DEG / 60; world.people[0].yaw = yaw; off += (rnd() - 0.5) * 0.5 - off * 0.05; world.aim.yaw += (yaw + off - world.aim.yaw) * 0.12; return; }
      const s = Vision.seen === true ? Vision.box : null; if (s && s.id !== id) { id = s.id; r.new.push(Math.round(t * 60)); }
      if (s && s !== box) { box = s; gone = Who.ask(s, s.yaw, s.away, world.t) > 1 ? Who.out : null; } if (on) for (const o of list) if (!s || o.id !== s.id) { if (o.asked !== o.at) { o.asked = o.at; o.who = Who.beside(o); } }
      if (Math.abs(world.aim.yaw - yaw) < 1.6 && t > 0.3) { r.on++; if (s && gone === 'b') r.out++; }
    }); return r;
  } finally { Crowd.mine = mine; }
}
test('a friend who is out walks past one who plays, and I go on aiming at them: the number under the dot changes when it changed before anybody was followed beside it, and OUT stays on them as long', async () => {
  const sum = [0, 0, 0]; for (const ms of [40, 120, 250]) for (const past of [-0.5, 0.5, 1]) for (const v of [1, 1.6]) for (let k = 0; k < 15; k++) {
    const o = { ms, past, v, k }, was = await walkPast(false, o), is = await walkPast(true, o), say = `${ms} ms, ${past > 0 ? past + ' m behind' : -past + ' m in front of'} them, ${v} m/s, ${k}`;
    assert.equal(is.on, was.on); assert.deepEqual(is.new, was.new, say); sum[0] += was.on; sum[1] += was.out; sum[2] += is.out;
  }
  assert.ok(sum[1] > sum[0] * 0.4, `before: ${(100 * sum[1] / sum[0]).toFixed(1)} %`); assert.ok(sum[2] >= sum[1] * 0.995, `OUT on them for ${(100 * sum[2] / sum[0]).toFixed(1)} % of the time, ${(100 * sum[1] / sum[0]).toFixed(1)} % before`);
});

test('a track that begins is told apart from the one that used the same object before, and a new number is no new track', async () => {
  await fresh({ people: [{ yaw: 0, d: 5 }, { yaw: 12, d: 5 }], ms: 120 }); await play(2); const o = at(12), born = o.born; assert.ok(born > 0 && born !== at(0).born); const to = async (yaw) => { for (let i = 0; i < 20; i++) { world.aim.yaw += (yaw - world.aim.yaw) * 0.3; await play(1 / 20); } };
  const id = o.id; await to(12); await play(1); assert.notEqual(o.id, id, 'under the dot: a new number'); assert.equal(o.born, born, 'the same track'); world.people.length = 0; await play(3); assert.equal(Vision.others.length, 0);
  world.people.push({ yaw: 9, d: 4 }); await play(1.5); assert.equal(Vision.others.length, 1); assert.ok(Vision.others[0].born > born, 'somebody else, or the same one again: another one');
});

test('whoever is gone is not followed for long, and nobody is followed who was never clearly there', async () => {
  for (const [ms, most] of [[40, 0.8], [120, 1.1], [250, 2]]) {
    await fresh({ people: [{ yaw: 0, d: 5 }, { yaw: 11, d: 4 }], ms }); await play(2.5); world.people.pop(); const t0 = world.t; let last = 0; await play(3, (after) => { if (after && at(11)) last = world.t - t0; });
    assert.ok(last < most, `${ms} ms: ${last.toFixed(2)} s`); assert.ok(at(0) && at(0).miss === 0);
  }
  await fresh({ people: [{ yaw: 0, d: 5 }, { yaw: 11, d: 4, score: 0.2 }] }); await play(2); assert.equal(at(11), null, 'too faint to begin with'); Vision.stop(); assert.equal(Vision.others.length, 0);
});

test('a look at the whole picture, for somebody who is marked and stands beside the square of the looks: they are followed there, and nobody waits longer for a look at the crosshair', async () => {
  for (const [ms, late] of [[40, 0.45], [120, 0.75], [250, 1.2]]) {
    const run = async (mark) => {
      await fresh({ people: [{ yaw: 0, d: 4, y: -0.6 }, { yaw: 12, d: 4, y: -0.6 }], ms }); await play(2.5); const o = at(12), r = { old: 0, off: 0, gap: 0, wide: 0, same: true }; world.people[0].d = 30; world.people[0].yaw = -24;
      world.wide = 0; let was = world.looks - world.wide, last = world.t, t0 = world.t; await play(6, (after) => {
        if (!after) { world.aim.yaw = -12 * Math.min(1, (world.t - t0) / 0.5); world.people[1].yaw = 12 + 5 * Math.min(1, Math.max(0, world.t - t0 - 2) / 3); if (mark) o.keep = world.t; return; }
        if (mark) { const b = at(world.people[1].yaw, 6); r.same = r.same && b === o; if (b) { r.old = Math.max(r.old, world.t - b.at); r.off = Math.max(r.off, Math.abs(yawOf(b.body) - world.people[1].yaw)); } }
        const n = world.looks - world.wide; if (n !== was) { r.gap = Math.max(r.gap, world.t - last); last = world.t; was = n; }
      }); r.wide = world.wide; return r;
    };
    const plain = await run(false), marked = await run(true); assert.ok(marked.wide > plain.wide, `${ms} ms: whoever carries a mark is looked for more often: ${marked.wide} > ${plain.wide}`);
    assert.ok(marked.same, `${ms} ms: still followed, the same track`); assert.ok(marked.old < late, `${ms} ms: seen ${marked.old.toFixed(2)} s ago at most`); assert.ok(marked.off < 3, `${ms} ms: ${marked.off.toFixed(1)} degrees beside them at most`);
    assert.ok(marked.gap <= plain.gap + 0.035, `${ms} ms: the crosshair waits ${marked.gap.toFixed(3)} s for a look, ${plain.gap.toFixed(3)} without`); assert.ok(marked.wide / 6 <= Math.min(5, 1 / (3 * ms / 1000) + 0.2), `${ms} ms: ${(marked.wide / 6).toFixed(1)} such looks a second`);
  }
});

test('no look at the whole picture where it is no use: on a hot phone and in the dark', async () => {
  const run = async (calm, luma) => { await fresh({ people: [{ yaw: 0, d: 4, y: -0.6 }, { yaw: 24, d: 4, y: -0.6 }], luma }); await play(3); Vision.calm = calm; world.wide = 0; await play(4); return world.wide; };
  assert.equal(await run(2, 120), 0, 'a hot phone'); assert.equal(await run(0, 30), 0, 'in the dark'); assert.ok(await run(0, 120) > 0);
});

/** How long until somebody who comes up at a moment of no meaning is followed: the middle one and the worst of 24. */
async function soon(ms, o = {}, person = { yaw: 24, d: 4, y: -0.6 }) {
  const took = []; for (let k = 0; k < 24; k++) { await fresh({ ms, people: (o.people || []).slice(), fps: o.fps }); if (o.folk) world.aim.folk = o.folk; Vision.calm = o.calm || 0; await play(1.6 + 0.071 * k); world.people.push(person); const t0 = world.t; let t = 9; await play(3, (after) => { if (after && t === 9 && at(person.yaw, 4)) t = world.t - t0; }); took.push(t); }
  took.sort((a, b) => a - b); return [took[12], took[23]];
}
test('the whole picture is searched for everybody, also for whoever is still in: a friend 24 degrees beside the dot is followed in a moment', async () => {
  for (const [ms, mid, last] of [[15, 0.4, 0.65], [30, 0.4, 0.65], [40, 0.4, 0.65], [50, 0.45, 0.7], [67, 0.45, 0.75], [100, 0.5, 0.8], [167, 0.7, 1.05], [250, 0.85, 1.3]]) for (const fps of [60, 30]) {
    const [m, w] = await soon(ms, { fps }); assert.ok(m <= mid && w <= last, `${ms} ms a look, ${fps} frames: followed after ${m.toFixed(2)} s, ${w.toFixed(2)} at worst`);
  }
});

test('... and it never makes the crosshair wait: as many looks there as without, and no longer between two of them', async () => {
  for (const ms of [20, 40, 67, 100, 167, 250]) for (const people of [[], [{ yaw: 0, d: 4, y: -0.6 }]]) for (const fps of [60, 30]) {
    const run = async (calm) => { await fresh({ ms, people: people.slice(), fps, plain: calm }); let gap = 0, n = 0, was = 0, last = world.t; await play(2); was = world.looks - world.wide; last = world.t; await play(8, (after) => { const k = world.looks - world.wide; if (after && k !== was) { gap = Math.max(gap, world.t - last); last = world.t; was = k; n++; } }); return { gap, n, wide: world.wide }; };
    const bare = await run(true), now = await run(false), say = `${ms} ms, ${people.length ? 'somebody' : 'nobody'} there, ${fps} frames: `; assert.equal(bare.wide, 0); assert.ok(now.wide > 2, say + now.wide + ' looks at the whole picture');
    assert.ok(now.gap <= bare.gap + 1e-6 && now.n >= bare.n, `${say}the crosshair waits ${now.gap.toFixed(3)} s, ${bare.gap.toFixed(3)} without; ${now.n} looks, ${bare.n} without`);
  }
});

test('how often: twice a second, once on a slow phone that has somebody and on a warm one, and hardly when all who play stand in the square', async () => {
  const rate = async (ms, people, o = {}) => { await fresh({ ms, people, ...o }); Vision.calm = o.calm || 0; if (o.folk) world.aim.folk = o.folk; await play(2); world.wide = 0; await play(12); return world.wide / 12; }, one = [{ yaw: 0, d: 4, y: -0.6 }], two = [...one, { yaw: 9, d: 4, y: -0.6 }], off = [...one, { yaw: 22, d: 4, y: -0.6 }];
  let r = await rate(67, one); assert.ok(r > 1.3 && r <= 2, 'as a rule ' + r); r = await rate(167, one); assert.ok(r > 0.6 && r <= 1, 'slow ' + r); r = await rate(167, []); assert.ok(r > 1.1 && r <= 2, 'slow, nobody found yet ' + r); r = await rate(67, one, { calm: 1 }); assert.ok(r > 0.6 && r <= 1, 'warm ' + r);
  for (const [people, folk] of [[one, 1], [two, 2]]) { r = await rate(67, people, { folk }); assert.ok(r > 0.3 && r < 0.75, 'all are there ' + r); }
  for (const [people, folk] of [[one, 2], [off, 2]]) { r = await rate(67, people, { folk }); assert.ok(r > 1.3, 'somebody is missing, or stands where only such a look shows them ' + r); }
});

test('late: no look has confirmed their place for about half a second, or for longer than the looks of a slow phone take; whoever stands there and is seen is never late', async () => {
  for (const ms of [40, 120, 250, 300, 400]) {
    await fresh({ people: [{ yaw: 0, d: 5 }, { yaw: 11, d: 4 }], ms }); await play(4); let late = 0; const o = at(11), few = world.looks; await play(6, (after) => { if (!after) o.keep = world.t; else if (o.late || at(0).late) late++; }); assert.equal(late, 0, ms + ' ms: they stand there and are seen'); assert.ok((world.looks - few) / 6 * ms / 1000 < 0.7, `${ms} ms: the finder is busy ${((world.looks - few) / 6 * ms / 10).toFixed(0)} % of the time`);
    world.people.pop(); const t0 = world.t; let from = 0; await play(3, (after) => { if (after && !from && (o.late || !o.on)) from = world.t - t0; }); assert.ok(from > 0.2 && from < [0.7, 0.75, 1.25, 1.35, 1.8][[40, 120, 250, 300, 400].indexOf(ms)], `${ms} ms: gone, and that is known after ${from.toFixed(2)} s`);
  }
  // somebody who turns the phone away from them: out of the picture, nobody looks there
  await fresh({ people: [{ yaw: 0, d: 5 }, { yaw: 11, d: 4 }] }); await play(2); const o = at(11); world.aim.yaw = -40; await play(0.8); assert.ok(o.late || !o.on);
});

test('whoever carries a mark and walks: between two looks it goes on with them for half a second, then it waits for the next look; anybody else goes on for longer', async () => {
  for (const mark of [true, false]) for (const i of [0, 1]) {                                                      // in my sights, and beside them
    await fresh({ people: [{ yaw: 0, d: 5 }, { yaw: i ? 5.5 : 14, d: 5 }], ms: 40 }); const v = 7 / 60, p = world.people[i], keep = (o) => { if (mark && o) o.keep = world.t; }; await play(1.5);
    await play(1, (after) => { if (!after) { p.yaw += v * (i ? 1 : -1); keep(at(p.yaw, 4)); } }); const o = at(p.yaw, 4), body = i ? o.body : Vision.found.body, from = yawOf(body); let way = 0;
    world.ms = 1e5; await play(1, (after) => { if (after) way = Math.max(way, Math.abs(yawOf(body) - from)); else keep(o); });      // the next look does not come back
    assert.ok(mark ? way < 4.5 : way > 6, `${mark ? 'marked' : 'not marked'}, ${i ? 'beside' : 'in my sights'}: ${way.toFixed(1)} degrees on in a second`);
  }
});

// ---- somebody near, their feet below the picture (they are 1.70 m, the phone is held at 1.45): how far away, and how large
const NEARBY = { y: -0.6 }, whoIs = (i) => (i ? at(world.people[1].yaw, 8) : Vision.found);
/** How wrong: metres in the distance, metres (where they stand) in the middle of the body. */
function wrong(o, p) { const q = [0, 0, 0]; rayIn(world.aim, [Math.sin(p.yaw * DEG), p.y / p.d, -Math.cos(p.yaw * DEG)], q); const mid = H / 2 - q[1] / q[2] * GLASS; return [Math.abs(o.away - p.d), Math.abs(o.body.y + o.body.h / 2 - mid) / GLASS * p.d]; }

test('a friend nearer than three and a half metres, feet below the picture, in stride or not: the distance is right within a metre and the body drawn where theirs is', async () => {
  for (const w of [0.45, 0.6, 0.8]) for (const d of [1.5, 2, 2.5, 3, 3.4]) for (const pitch of [0, -4, -8]) {
    await fresh({ people: [{ yaw: 0, d, w, ...NEARBY }, { yaw: d < 2.4 ? 26 : 12, d: 3.2, w, ...NEARBY }] }); world.aim.pitch = pitch; await play(1.5);
    for (const i of d < 2.4 ? [0] : [0, 1]) { const o = whoIs(i), p = world.people[i]; assert.ok(o, `${d} m, ${w} m wide, ${pitch}: ${i}`); const [far, off] = wrong(o, p), say = `${i ? 'beside' : 'in my sights'}, ${p.d} m, ${w} m wide, phone ${pitch}: said ${o.away.toFixed(2)} m, the middle of the body ${off.toFixed(2)} m off`; assert.ok(far < 0.95, say); assert.ok(off < 0.32, say); }
  }
});

test('a child, or a phone that has the horizon up to six degrees wrong: whoever stands there is never taken for somebody at half the distance', () => {
  const P = 0.3, E = 0.98 * P, k = { away: 0, at: -9 };                               // half of the picture's height, tangent
  for (const tall of [1.1, 1.25, 1.4, 1.6, 1.85]) for (const off of [-6, -3, 0, 3, 6]) for (const d of [1.2, 1.6, 2, 2.5, 3, 4]) for (const chest of [0.55, 0.7, 0.85]) {
    for (let i = 0; i < 5; i++) {                                    // five looks, the hand not quite steady
      const pitch = Math.atan((tall * chest - 1.47) / d) / DEG + (i % 2 ? 1.5 : -1.5), tp = Math.tan(pitch * DEG), top = Math.min(P, (tall - 1.47) / d - tp), foot = Math.max(-P, -1.47 / d - tp), hw = Math.min(P, 0.24 / d), hh = (top - foot) / 2;
      bodyOf(k, hw, hh, (top + foot) / 2, false, false, top > E, foot < -E, partOf(hw / hh), { pitch: pitch + off, t: i * 0.25 }, i > 0); k.at = i * 0.25;
      assert.ok(k.away > 0.65 * d && k.away < 1.75 * d, `${tall} m tall, ${d} m away, aimed at ${chest} of them, the horizon ${off} degrees off: ${k.away.toFixed(2)} m, look ${i}`);
    }
  }
});

test('... and whoever was to be seen from head to foot before keeps their own size when they come near', async () => {
  for (const w of [0.45, 0.8]) for (const y of [-0.6, -0.75]) {              // the phone held 15 cm higher too
    await fresh({ people: [{ yaw: 0, d: 6, w, y }] }); await play(2); const p = world.people[0]; assert.ok(Math.abs(Vision.found.away - 6) < 0.7); let far = 0, off = 0;
    await play(3, (after) => { if (!after) p.d = Math.max(2.2, p.d - 1.4 / 60); else { const [a, b] = wrong(Vision.found, p); far = Math.max(far, a / p.d); off = b; } }); await play(0.6); const [a, b] = wrong(Vision.found, p);
    assert.ok(a < 0.45, `${w} m wide: ${Vision.found.away.toFixed(2)} m for ${p.d.toFixed(2)}`); assert.ok(b < 0.15, `the middle of the body ${b.toFixed(2)} m off`); assert.ok(far < 0.45, 'on the way too: ' + far.toFixed(2));
  }
});

test('somebody walks past in front of a friend who carries a mark: the mark does not go off with them', async () => {
  // while they are in line the finder shows only the nearer one; after that the friend is seen again where they stood, and nobody can say from the looks who went on
  for (const ms of [40, 120, 250]) for (const dir of [1, -1]) {
    await fresh({ people: [{ yaw: 0, d: 5, y: -0.6 }, { yaw: 10, d: 4.6, y: -0.6 }], ms }); world.aim.yaw = 0; await play(2);
    const f = at(10), id = f.id; world.people.push({ yaw: 10 - 14 * dir, d: 4, y: -0.6 }); world.people[0].yaw = -40; let off = 0;
    await play(4, (after) => { if (!after) { world.people[2].yaw += dir * 18 / 60; return; } for (const o of Vision.others) if (o.id === id) { o.keep = world.t; if (Math.abs(yawOf(o.body) - 10) > 5) off++; } });
    assert.ok(off / 60 < Math.max(0.35, ms / 1000 * 3.2), `${ms} ms, ${dir}: the number of the friend was ${(off / 60).toFixed(2)} s with whoever walked past`);
  }
});

test('... and a friend who carries a mark and walks off keeps it, also when somebody else stands there a while later', async () => {
  for (const ms of [40, 120, 250]) {
    await fresh({ people: [{ yaw: -9, d: 5, y: -0.6 }, { yaw: 8, d: 4.6, y: -0.6 }], ms }); await play(2); const id = at(8).id;
    await play(1.2, (after) => { if (!after) world.people[1].yaw += 9 / 60; else for (const o of Vision.others) if (o.id === id) o.keep = world.t; }); assert.equal(at(world.people[1].yaw, 5).id, id, ms + ' ms');
    await play(1.4, (after) => { if (after) for (const o of Vision.others) if (o.id === id) o.keep = world.t; }); world.people.push({ yaw: 8, d: 4.6, y: -0.6 }); await play(1.2); assert.equal(at(world.people[1].yaw, 5).id, id, ms + ' ms, two seconds after');
  }
});
test('somebody who bends towards me has a short back in the picture, and is not far away for that; who crouches is no further away than when they stand', () => {
  const at = (h, torso, whole = false) => { const k = {}, b = { x: 0.4, y: 0.3, w: 0.15, h }, o = { sx: 0.47, sy: 0.35, hx: 0.47, hy: 0.35 + torso, torso, whole, tall: torso / 0.3, share: torso / h }; bodyOf(k, b.w / 2, h / 2, 0.5 - b.y - h / 2, false, false, false, false, partOf(b.w / h), { pitch: 0, t: 0 }, false, o, b); return k.away; };
  const real = 1.7 / 0.5; assert.ok(Math.abs(at(0.3, 0.15) / real - 1) < 0.01, 'crouching, 0.3 of the look instead of 0.5'); assert.ok(at(0.4, 0.05) < 1.3 * 1.7 / 0.4, 'bent over'); assert.ok(Math.abs(at(0.5, 0.15, true) / real - 1) < 0.01);
});

// ---- a new number, and what the points of the body have told (SPEC 11.2.4) ----
/** One look, straight ahead, a square of half side 0.6: people { x: metres to the right, d: metres away, arm: how far one reaches out to the right, part: so much of them the box shows, from the hair down, asked, torso: shoulders to hips as a share of their height }. */
function one(t, ...people) {
  Crowd.begin(); for (const p of people) {
    const h = 1.7 / p.d / 1.2, x = 0.5 + (p.x - 0.23) / p.d / 1.2, w = (0.46 + (p.arm || 0)) / p.d / 1.2, b = { x, y: 0.5 - h / 2, w, h: h * (p.part || 1), score: 0.8, p: null, o: null };
    if (p.asked) { b.p = figure(0.5 + p.x / p.d / 1.2, b.y, h); for (const j of [6, 7]) b.p[3 * j + 1] = b.y + (0.18 + (p.torso || 0.3)) * h; b.o = stance(b.p, b); }
    Crowd.add(b, (b.x + b.w / 2 - 0.5) * 1.2, 0, b.w * 0.6, b.h * 0.6);
  }
  Crowd.end({ t, yaw: 0, pitch: 0, roll: 0, tan: 0.6, lag: [0, 0, 0, 0, 0] }, 0.6); return Crowd.list;
}
const chestOf = (t) => Math.atan2(t.c[0], -t.c[2]) / DEG, middleOf = (t) => Math.atan(t.lu) / DEG;
test('whoever could be the one or the other has a new number, and it takes nothing with it that the points have told of one of them: not their build, not their chest, not their distance', () => {
  Crowd.clear(); let t = 50; for (let i = 0; i < 12; i++) one(t += 0.2, { x: 0, d: 4, arm: 0.5, asked: true, torso: 0.25 }); const a = Crowd.list[0], id = a.id; assert.ok(a.told && a.share < 0.26 && Math.abs(chestOf(a)) < 0.1 && middleOf(a) > 3);
  one(t += 0.2, { x: 0, d: 4, arm: 0.5 }); assert.ok(a.id === id && a.told && Math.abs(chestOf(a)) < 0.1, 'the same one in a look that asks nobody: their chest is still where it was');
  one(t += 0.2, { x: -0.1, d: 4, arm: 0.5 }, { x: 0.25, d: 4, arm: 0.5 }); assert.notEqual(a.id, id, 'two of them so near: nobody knows which'); assert.equal(a.told, false); assert.equal(a.share, 0.3); assert.ok(Math.abs(chestOf(a) - middleOf(a)) < 0.01, 'the middle of the box again: ' + chestOf(a));
  one(t += 0.2, { x: a.lu > 0.06 ? 0.25 : -0.1, d: 4, arm: 0.5, asked: true }); assert.ok(a.told && a.share > 0.29 && Math.abs(chestOf(a) - middleOf(a)) > 2, 'until a look asks again');
});
test('somebody walks past in front, and the track goes off with them: the one who comes out behind them keeps the number, and the other one the build of nobody', () => {
  Crowd.clear(); let t = 50; for (let i = 0; i < 12; i++) one(t += 0.2, { x: 0, d: 5, asked: true, torso: 0.25 }); const a = Crowd.list[0], id = a.id; assert.ok(a.share < 0.26);
  for (const x of [0.15, 0.5, 0.9]) one(t += 0.2, { x, d: 4.6 }); one(t += 0.2, { x: 1.3, d: 4.6 }, { x: 0, d: 5 }); const back = Crowd.list.find((q) => q !== a); assert.ok(back && back.id === id && a.id !== id, 'the number stays where they stood');
  assert.equal(a.share, 0.3, 'whoever walked past has a build of their own'); assert.equal(a.shown, 0, 'and nothing was told of them yet');
});
test('one look shows the upper half of a friend and the next one all of them: shoulders and hips say that it is the same one, and no second track stays beside them', () => {
  for (const parts of [[0.55, 1], [1, 0.55]]) {
    Crowd.clear(); let t = 50; for (let i = 0; i < 4; i++) one(t += 0.2, { x: 0, d: 7.4, asked: true, part: parts[0] }); const a = Crowd.list[0], id = a.id; assert.ok(a.told && Math.abs(a.away - 7.4) < 0.8, String(a.away));
    one(t += 0.2, { x: 0.1, d: 8.2, asked: true, part: parts[1] }); assert.equal(Crowd.list.length, 1, `${parts}: one friend, one track`); assert.equal(Crowd.list[0].id, id, 'and the same number');
  }
  // somebody twice as far away, in the same direction, is somebody else, whatever the box shows of them; and so is a smaller box of which nothing is known
  Crowd.clear(); let t = 50; for (let i = 0; i < 4; i++) one(t += 0.2, { x: 0, d: 4, asked: true }); one(t += 0.2, { x: 0.1, d: 8, asked: true }); assert.equal(Crowd.list.length, 2);
  Crowd.clear(); for (let i = 0; i < 4; i++) one(t += 0.2, { x: 0, d: 4, asked: true }); one(t += 0.2, { x: 0.1, d: 4, part: 0.55 }); assert.equal(Crowd.list.length, 2);
});
