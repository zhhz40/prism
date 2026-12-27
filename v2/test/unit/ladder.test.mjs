// When fewer pixels are no cure (SPEC 14.13): the ladder on made-up phones whose frames are late because of the script, by chance, or because of the browser. It may ask, and it may be wrong for some
// seconds; what brought nothing comes back, and it does not go up and down. node --test test/unit/ladder.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeGovernor, ratioOf, ladderFor } from '../../src/render/governor.js';
import { makeOrder } from '../../src/render/order.js';

const AREA = 812 * 375, mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
const random = (s) => () => { s |= 0; s = s + 0x6D2B79F5 | 0; let t = Math.imul(s ^ s >>> 15, 1 | s); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
/** 15 s of menu, 5 s of 3-2-1, 150 s of a match with fights of 3 to 12 s. A browser with a queue of `depth` pictures on a screen of `hz`; chip: ms a frame at the best picture, `fix` of it whatever is drawn; script: ms a frame;
 *  pause: every so many seconds one of 40 ms; by(second of the match): the browser holds the page at 30 just now. pin: it stays on this step. -> what came of the match: pictures a second, sharpness (1 = the best step), how often it turned from softer to sharper or back, steps */
function phone(p, seed) {
  const { hz = 60, depth = 2, chip = 9, fix = 0.35, script = 5, cls = 'high', dpr = 3, by = null, pause = 9, pin } = p, r = random(seed), v = 1000 / hz, L = ladderFor(dpr, cls), start = pin !== undefined ? pin : cls === 'mid' ? 3 : cls === 'low' ? 4 : 0;
  const g = makeGovernor({ qualities: L.map((l) => l[1]), start, frozen: pin !== undefined, tries: 1 }), o = makeOrder(), gaps = [], sharp = [], tiers = [], done = [0, 0];
  let t = 1000, was = 0, drawn = 0, phase = 0, fight = false, until = 0, shot = -99, next = 0, stop = pause * r() + 3, work = 3, turns = 0, dir = 0; g.settle(1, 3);
  while (t < 171000) {
    const now = t / 1000, ph = now < 16 ? 0 : now < 21 ? 1 : 2; if (ph !== phase) { phase = ph; g.settle(now, 2); if (ph === 1) { o.start(); g.begin(); g.lo = L.findIndex((l) => l[1] === L[g.tier][1]); shot = -99; } }
    if (ph === 2) { if (now > until) { fight = !fight; until = now + (fight ? 3 + 9 * r() : 4 + 14 * r()); } if (fight && now > next) { shot = now; next = now + 0.12 + 0.9 * r(); } } g.quiet = ph < 2 || now - shot > 3; g.beat(t);
    let c = script * (ph === 0 ? 0.6 : ph === 1 ? 0.85 : fight ? 1.1 : 1) * (0.9 + 0.25 * r() + (r() < 0.03 ? 0.5 : 0)); if (now > stop) { c += 40 * (0.5 + r()); stop = now + pause * (0.4 + 1.2 * r()); } const at = t + 0.5 * c; o.frame(g, null, at - drawn, at / 1000, work); drawn = at; work = c;
    const x = ratioOf(L, g, AREA, o.picture) / L[0][0], gpu = chip * (fix + (1 - fix) * x * x) * [0.68, 0.84, 1][L[g.tier][1]] * (ph === 0 ? 0.55 : fight ? 1.08 : 1) * (0.95 + 0.1 * r());
    if (ph === 2) { if (was) gaps.push(t - was); was = t; if (!g.trial) { const b = sharp.at(-1); if (b !== undefined && Math.abs(x - b) > 0.02) { const d = Math.sign(x - b); if (dir && d !== dir) turns++; dir = d; } sharp.push(x); } tiers.push([now - 21, g.tier]); }
    done.unshift(Math.max(t + c, done[0]) + gpu); done.length = 3; const free = Math.max(t + c, done[depth - 1]); let to = t + v; if (ph === 2 && by && by(now - 21)) to = t + 2 * v * hz / 60; while (to < free - 0.3) to += v; t = to;
  }
  return { fps: 1000 / mean(gaps), sharp: mean(sharp), turns, tiers, end: g.tier };
}
const many = (p, n = 8) => { const l = Array.from({ length: n }, (_, i) => phone(p, i + 1)); return { fps: mean(l.map((x) => x.fps)), sharp: mean(l.map((x) => x.sharp)), turns: mean(l.map((x) => x.turns)), l }; }, f = (x) => x.toFixed(2);

test('the script fills the frame: every step brings the same pictures, so the sharpness stays; it is asked, not taken away', () => {
  for (const [p, least] of [[{ script: 14 }, 0.8], [{ script: 15 }, 0.7], [{ script: 17 }, 0.75], [{ script: 20 }, 0.9], [{ script: 14, hz: 120 }, 0.8], [{ script: 18, hz: 90 }, 0.9]]) {
    const a = many(p), whole = many({ ...p, pin: 0 }), say = JSON.stringify(p) + `: ${f(a.fps)} pictures a second, ${f(whole.fps)} with every pixel; sharpness ${f(a.sharp)}, turns ${f(a.turns)}`;
    assert.ok(Math.abs(a.fps - whole.fps) < 0.5, 'every step is as good: ' + say); assert.ok(a.sharp > least, say); assert.ok(a.turns < 3, say);
  }
});
test('the chip is too slow: it still finds the step that holds in the first seconds, and stays there', () => {
  for (const [chip, step] of [[24, 3], [30, 4], [45, 6]]) { const a = many({ chip }, 6), say = `${chip} ms: ${f(a.fps)} a second, turns ${f(a.turns)}, ends ${a.l.map((x) => x.end)}`; assert.ok(a.fps > 56, say); assert.ok(a.turns <= 1.5, say); assert.ok(a.l.every((x) => x.end <= step), say); }
});
test('beats that come late at random, whatever is drawn: chance is not taken for a cure', () => {
  for (const late of [0.03, 0.05, 0.06, 0.08, 0.12]) { let soft = 0, all = 0; const ends = [];
    for (let k = 0; k < 12; k++) { let s = 77 + k * 991; const r = () => (s = (s * 16807) % 2147483647) / 2147483647, g = makeGovernor({ start: 0, tries: 1 }), o = makeOrder(); o.start(); g.settle(0, 2); g.begin(); let t = 0; while (t < 300e3) { const d = r() < late ? 33.4 : 16.7; t += d; g.quiet = (t / 1000) % 20 > 8; g.beat(t); o.frame(g, null, d, t / 1000, 4); all += d; if (g.tier) soft += d; } ends.push(g.tier); }
    assert.ok(soft < 0.08 * all, `${100 * late} % late: softer for ${(100 * soft / all).toFixed(0)} % of the time, steps at the end ${ends}`); }
});
test('the browser holds the page for ten seconds in the middle of a match: before and after it is the same picture and the same 60', () => {
  for (const p of [{ chip: 35, cls: 'low', dpr: 2.6 }, { chip: 24 }, { chip: 9 }]) { const a = many({ ...p, by: (s) => s > 25 && s < 35 }), free = many(p), say = JSON.stringify(p) + `: ${f(a.fps)}, never held ${f(free.fps)}; steps at 24 s, 60 s and the end ` + a.l.map((x) => [24, 60, 149].map((s) => x.tiers.find((y) => y[0] >= s)[1]).join('-')).join(' ');
    assert.ok(a.fps > free.fps - 3.4, 'ten seconds at 30 are two and a half in the mean: ' + say); assert.ok(a.l.filter((x) => x.tiers.find((y) => y[0] >= 60)[1] < x.tiers.find((y) => y[0] >= 24)[1]).length <= 1, 'no step that is too sharp is left over from it: ' + say); }
});
test('a chip that does not even reach 30 on sharp steps, in a browser that keeps one picture waiting: that is not the browser, and it does not get its pixels back for it', () => {
  for (const p of [{ chip: 46, script: 13 }, { chip: 46, script: 14.5 }, { chip: 46, script: 16 }]) { const q = { ...p, fix: 0.3, depth: 1 }, a = many(q, 6), best = Math.max(...[3, 4, 5, 6].map((pin) => many({ ...q, pin }, 6).fps)), say = JSON.stringify(q) + `: ${f(a.fps)} a second, the best step ${f(best)}`; assert.ok(a.fps > best - 2, say); }
});
test('phones of every kind: hardly one goes up and down', () => {
  const r = random(4242), pick = (l) => l[Math.floor(r() * l.length)]; let hops = 0, most = 0, n = 0; const who = [];
  for (let i = 0; i < 300; i++) { const p = { hz: pick([60, 60, 90, 120, 144]), depth: pick([1, 2, 2]), chip: 5 + 45 * r() ** 1.5, fix: 0.1 + 0.5 * r(), script: 2 + 17 * r() ** 1.7, cls: pick(['high', 'high', 'mid', 'low']), pause: 4 + 14 * r() }, a = phone(p, i + 1); n++; most = Math.max(most, a.turns); if (a.turns >= 3) { hops++; who.push(a.turns + ' ' + JSON.stringify(p, (k, x) => (typeof x === 'number' ? +x.toFixed(1) : x))); } }
  assert.ok(hops <= 0.07 * n && most < 7, `${hops} of ${n} turned three times or more in a match, the most ${most}: ${who.slice(0, 6)}`);
});
/** A chip that gets slower as it warms up: `more` of its work on top after five minutes. One picture may wait for it, a fifth of the work is there whatever is drawn. -> pictures a second in the last of seven minutes, the step it ends on */
function warming(chip, more, hz, seed) {
  let s = seed, t = 0, was = 0, done = 0; const r = () => (s = (s * 16807) % 2147483647) / 2147483647, g = makeGovernor({ start: 0, tries: 1 }), o = makeOrder(), L = ladderFor(3, 'high'), v = 1000 / hz, wait = [], tail = []; o.start(); g.settle(0, 2); g.begin();
  while (t < 420e3) { t += v; while (wait.length && wait[0] <= t + 0.01) wait.shift(); if (wait.length > 1) continue; g.beat(t); const ms = was ? t - was : v; was = t; if (t > 360e3) tail.push(ms);
    const k = (1 + more * Math.min(1, t / 300e3)) * (0.94 + 0.12 * r()), x = g.trial ? 0.17 : L[g.tier][0] / L[0][0]; o.frame(g, null, ms, t / 1000, 5 * k); done = Math.max(done, t + 5) + chip * k * (0.2 + 0.8 * x * x * (0.89 + 0.055 * L[g.tier][1])); wait.push(done); }
  return { fps: 1000 / mean(tail), tier: g.tier };
}
test('a phone that warms up in a match: what was right for the cool one is asked again, and it ends at 60 with some step left, not two steps too sharp', () => {
  const low = []; for (const hz of [60, 120]) for (const chip of [12, 14, 16, 17, 18, 19, 20, 22]) for (const more of [0.4, 0.6, 0.8, 1]) for (const seed of [7, 11]) { const a = warming(chip, more, hz, seed); if (a.fps < 56) low.push(`${chip} ms +${100 * more} % at ${hz} Hz: ${a.fps.toFixed(1)} on step ${a.tier}`); }
  assert.ok(low.length <= 2, `${low.length} of 128 end below 56: ${low.slice(0, 5).join(', ')}`);
});
