// THE RULE THAT STANDS ABOVE THE OTHERS (SPEC 14.13): the game never limits the frames. Every animation frame the browser hands out is drawn, on every phone and in every moment,
// and the camera is asked for as many pictures as the phone gives. Whoever breaks it breaks this file.
//   node --test test/unit/freeframes.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict'; import { throwsShadow, makeShadowRest } from '../../src/render/floor.js';
import fs from 'node:fs';
import { makeGovernor, ratioOf, ladderFor, LADDER, FREE } from '../../src/render/governor.js';
import { makeOrder } from '../../src/render/order.js';
import { makeSteps } from '../../src/render/night.js';
import { makePace } from '../../src/room/pace.js'; import { Playback } from '../../src/client/playback.js';
import { cameraSize } from '../../src/client/camera.js';

const ROOT = new URL('../../', import.meta.url), read = (f) => fs.readFileSync(new URL(f, ROOT), 'utf8'), bare = (t) => t.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');
const files = (dir) => fs.readdirSync(new URL(dir, ROOT), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(dir + e.name + '/') : /\.js$/.test(e.name) ? [dir + e.name] : []));
const HZ = [60, 90, 120, 144];

/** The game as main.js runs it, on beats somebody else hands out: who may say anything about a frame is asked, and what each of them says is looked at. gap(i, t): ms to the next beat, load(i): ms of script. */
function play(gap, secs, { tier = 0, heat = 0, cover = false, night = false, quiet = () => true, load = () => 4 } = {}) {
  const gov = makeGovernor({ start: tier, tries: 1 }), order = makeOrder(), pace = cover ? makePace('gpu') : null, steps = night ? makeSteps(2) : null, room = cover ? { calm: 0, off: false, get works() { return !this.off; }, get busy() { return !this.off && pace.out; }, give() { this.off = true; }, settle() { pace.settle(); } } : null;
  let beats = 0, drawn = 0, back = -1, t = 0; order.start(); gov.settle(0, 2); gov.heat = heat;
  while (t < secs * 1000) {
    const ms = gap(beats, t / 1000); t += ms; const now = t / 1000; beats++;
    gov.quiet = quiet(now); const said = gov.beat(t); if (said === false) continue;                        // what a page that leaves frames out would go by
    assert.equal(said, undefined, 'nobody is asked whether a frame is drawn'); drawn++;
    if (back >= 0 && now >= back) { pace.done(now, 120); back = -1; }
    order.frame(gov, room, ms, now, load(beats)); if (steps) steps.frame(order.own ? ms : 0, now, gov.aim, false, order.canvas);
    if (cover && !room.off) { pace.frame(ms, room.rate); const s = { yaw: 0, pitch: -10, moving: true, calm: room.calm, cut: false, hush: room.hush }; if (pace.due(now, s)) { pace.sent(now, s); back = now + 0.12; } if (pace.off) room.give(); }
    assert.ok(gov.tier >= 0 && gov.tier < LADDER.length && gov.aim >= 30);
  }
  return { beats, drawn, gov };
}
const random = (seed) => () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };

test('no animation frame is ever left out: random beats, every step of the ladder, every heat, with and without real cover and the night picture, every screen', () => {
  let runs = 0; for (const hz of HZ) for (let tier = 0; tier < LADDER.length; tier++) for (const heat of [0, 1, 2, 3, 5]) for (const cover of [false, true]) {
    const rnd = random(1 + runs * 7919), v = 1000 / hz, mood = [1, 1.2, 2.2, 4][runs % 4], r = play(() => v * Math.max(1, Math.round(1 + (rnd() ** 2) * mood * 1.5)), 12, { tier, heat, cover, night: runs % 3 === 0, quiet: () => rnd() < 0.7, load: () => 2 + rnd() * 14 }); runs++;
    assert.equal(r.drawn, r.beats, [hz, tier, heat, cover].join());
  }
  assert.ok(runs > 250);
});
test('nor on a page the browser holds at 30, however unevenly its beats come, from the first second or later; nor when it lets go', () => {
  const rnd = random(5), line = Array.from({ length: 1500 }, () => [[1, 3], [2, 2], [1, 1, 4], [1, 2, 3]][Math.floor(rnd() * 4)]).flat(), B = 1000 / 60; for (const [how, gap] of [['evenly', () => 2 * B], ['in turn', (i) => (i % 2 ? 3 : 1) * B], ['ragged', (i) => line[i % line.length] * B]]) for (const cover of [false, true]) for (const from of [0, 20]) {
    const r = play((i, t) => (t < from || t > 70 ? B : gap(i)), 90, { cover, night: true }); assert.equal(r.drawn, r.beats, how); assert.equal(r.gov.held, false, 'over'); const h = play((i, t) => (t < from ? B : gap(i)), 60, { cover }); assert.deepEqual([h.drawn, h.gov.held, h.gov.tier], [h.beats, true, 0], how + ' ' + cover + ' ' + from);
  }
});
test('the page draws in every frame: nothing stands between the browser\'s call and the picture', () => {
  const main = bare(read('src/main.js')), a = main.indexOf('function frame(t)'), b = main.indexOf('window.requestAnimationFrame(frame);', main.indexOf('Hud.update(dt, now)')); assert.ok(a > 0 && b > a);
  const body = main.slice(a, b); assert.ok(/^function frame\(t\) \{\s*window\.requestAnimationFrame\(frame\);\s*if \(ctx\.R\) Engine\.beat\(t\);/.test(body), body.slice(0, 200)); assert.ok(!/\breturn\b/.test(body), 'a way out of the frame'); assert.ok(/Engine\.render\(dt, now\)/.test(body) && !/frames\s*%|%\s*2/.test(body));
  const engine = bare(read('src/render/engine.js')), r = engine.slice(engine.indexOf('render(dt, now) {'), engine.indexOf('flightAt(t)')), outs = r.match(/\n\s*if \([^\n]*return;/g) || []; assert.deepEqual(outs.map((l) => l.trim().replace(/\s+/g, ' ')), ["if (!R || S.lost || R.renderer.getContext().isContextLost()) return;", 'if (!warmUp(t)) return;', 'if (S.ctx.G.still) { R.renderer.info.reset(); return;'], 'no chip, nothing made ready yet, or a menu over the whole screen: no other reason not to draw');
});
test('nowhere in the game is a rate chosen: no timer stands in for the browser, no picture waits for its turn', () => {
  for (const f of files('src/')) { const t = bare(read(f)); assert.ok(!/\b(?:halve|slower|capped|unsure)\b|\.pass\(t\)|gov\.(?:rate|top|hz)\b/.test(t), f + ': ' + (t.match(/.{30}(?:\b(?:halve|slower|capped|unsure)\b|\.pass\(t\)|gov\.(?:rate|top|hz)\b).{30}/) || [''])[0]); if (!/^src\/(host|net)\//.test(f)) assert.ok(!/(?:radarAt|tick\s*%\s*2|frames?\s*%\s*\d|tick \+ a\.odd)/.test(t.replace('!P.jobs.length || (S.frame % 3) !== 1', '')), f + ' draws something every other frame');      /* the host's own fifteen ticks a second are no pictures, and the still pictures of the weapons for the menu are made one by one beside it */
    assert.ok(!/setAnimationLoop|maxFPS|\bfpsCap\b/i.test(t), f); }
});
test('the camera is never asked for fewer than 60: by day, in a dim room, on a hot phone; in the dark no number is named', () => {
  for (const chip of ['high', 'mid', 'low', '', undefined]) for (const heat of [0, 1, 2, 3]) for (const light of [0, 1, 2]) { const z = cameraSize(chip, heat, light); assert.ok(light > 1 ? z.fps === 0 : z.fps >= 60, [chip, heat, light, z.fps].join()); }
  for (const f of files('src/')) for (const m of bare(read(f)).matchAll(/frameRate\s*:\s*([^,)]*)/g)) assert.equal(m[1].trim(), '{ ideal: z.fps } } : {}', f + ': ' + m[0]);
});
test('no trial in the first two seconds of a match, none that lasts a second, and in a fight none but the first', () => {
  for (const hz of HZ) { const g = makeGovernor({ start: 0, tries: 1 }); let t = 0, first = 0, on = 0, long = 0, n = 0, was = false; g.settle(0, 2); g.begin(); g.quiet = false; for (let i = 0; t < 120e3; i++) { t += 2000 / 60; g.beat(t); g.sample(2000 / 60, t / 1000, 5); if (g.trial && !was) { n++; on = t; first = first || t; } if (!g.trial && was) long = Math.max(long, t - on); was = g.trial; } assert.ok(first > 2000 && long < 1000 && n === 1, [first, long, n].join()); }
});
test('the picture of a trial has fewer pixels than any step of the ladder on any phone, or its answer would be wrong for that step; and at once after it all are back', () => {
  for (const dpr of [1, 2, 2.6, 3, 4]) for (const cls of ['high', 'mid', 'low']) for (const area of [812 * 375, 1366 * 1024, 2560 * 1440]) for (const cooler of [0, 1, 2]) {
    const l = ladderFor(dpr, cls), at = (gov) => ratioOf(l, { hi: l.length - 1, ...gov }, area, cooler), last = at({ tier: l.length - 1 });
    for (let tier = 0; tier < l.length; tier++) { const now = at({ tier }); for (const small of [-1, -2]) { const tiny = at({ tier, trial: true, small }); assert.ok(tiny < 0.95 * last && tiny <= Math.max(0.351, 0.61 * now) && tiny >= 0.3, [dpr, cls, area, cooler, tier, small, tiny, last].join()); } assert.ok(at({ tier, trial: true, small: FREE }) <= now); assert.ok(area * now * now < 3.41e6); }
  }
});
test('a frame costs less where nobody would see it: with nobody there who throws a shadow the map is emptied once, then left alone', () => {
  const mesh = (o = {}) => ({ isMesh: true, visible: true, castShadow: false, children: [], ...o }), bot = mesh({ castShadow: true, visible: false }), props = mesh({ castShadow: true, isInstancedMesh: true, count: 0 }), far = { visible: false, children: [mesh({ castShadow: true })] };
  const scene = { visible: true, children: [mesh(), { visible: true, children: [bot, props] }, far] }, renderer = { shadowMap: { autoUpdate: true } }, rest = makeShadowRest(renderer), step = (on = true, real = true) => [rest.frame(scene, on, real), renderer.shadowMap.autoUpdate];
  assert.equal(throwsShadow(scene), false); assert.deepEqual(step(), [true, true], 'emptied first'); for (let i = 0; i < 5; i++) assert.deepEqual(step(), [true, false], 'then left alone');
  bot.visible = true; assert.deepEqual(step(), [false, true], 'in the same frame somebody comes in, it is drawn again'); bot.visible = false; assert.deepEqual([step(), step()], [[true, true], [true, false]]); props.count = 1; assert.deepEqual(step(), [false, true]); props.count = 0; step(); assert.deepEqual(step(), [true, false]);
  rest.wake(true); assert.equal(renderer.shadowMap.autoUpdate, true, 'something was made ready with the same lamp'); assert.deepEqual([step(), step()], [[true, true], [true, false]]); renderer.shadowMap = { autoUpdate: true }; rest.wake(true); step(); assert.deepEqual(step(), [true, false], 'the graphics chip came back empty');
  assert.deepEqual(step(true, false), [false, true], 'the range has its shade in the map'); assert.deepEqual(step(false, true), [false, false], 'shadows off');
});
test('the host says fifteen times a second where everybody stands: between two of those they move on in every frame, on every screen', () => {
  for (const hz of [30, 60, 90, 120, 144]) {
    const p = new Playback(), v = {}, steps = []; let next = 0, was = null;
    for (let i = 0; i < 6 * hz; i++) { const t = i / hz; while (next <= t + 1e-9) { p.push(next, 3 * next, 0, 40 * next, 0, t); p.newest = next; next += 1 / 15; } p.step(v, t, 1 / hz, false); if (t > 3) { if (was !== null) steps.push(v.rx - was); was = v.rx; } }
    assert.ok(Math.min(...steps) > 2.4 / hz && Math.max(...steps) < 3.6 / hz, `${hz}: ${Math.min(...steps) * hz} to ${Math.max(...steps) * hz} m/s`);
  }
});
