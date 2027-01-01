// The whole way of a friend's movement and of my shots over good and bad lines (SPEC 6.1): the real Net, Host and Client of
// several phones, a made-up line and clock. The measuring is tools/linetest.mjs; here it has to stay within bounds.
// node --test test/unit/line.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NET } from '../../src/core/const.js';
import { Clock, Line, LINES } from './line.mjs';

const TOOL = fileURLToPath(new URL('../../tools/linetest.mjs', import.meta.url));
const measure = (...args) => new Promise((ok, no) => execFile(process.execPath, [TOOL, '--json', ...args], { maxBuffer: 1 << 24 }, (e, out, err) => (e ? no(new Error(err || e.message)) : ok(JSON.parse(out)))));

test('the made-up line does what it says: delay, loss, order, repeats, bursts and holes', async () => {
  for (const [name, o] of Object.entries(LINES)) {
    const c = new Clock(5), a = new Line(c, o, 3), b = new Line(c, o, 4), sure = [], fast = []; a.back = b; b.back = a;
    for (let i = 0; i < 6000; i++) c.at(5 + i / 15, () => { const t = c.t; a.message(600, () => sure.push(c.t - t), true); b.message(600, () => fast.push(c.t - t), false); });
    await c.run(600);
    assert.equal(sure.length, 6000, name + ': the reliable way brings everything'); assert.ok(Math.abs(1 - fast.length / 6000 - o.loss) < 0.02 + o.loss * 0.3, `${name}: ${1 - fast.length / 6000} lost`);
    const mean = fast.reduce((x, y) => x + y, 0) / fast.length; assert.ok(Math.abs(mean - o.delay) < 0.005, name + ': ' + mean); assert.ok(Math.min(...fast) >= o.delay - o.jitter - 1e-9 && Math.max(...fast) <= o.delay + o.jitter + 1e-9);
  }
  const c = new Clock(0), l = new Line(c, { delay: 0.01, holes: [[2, 4]] }); let n = 0; for (let i = 0; i < 60; i++) c.at(i / 10, () => l.message(100, () => n++, false)); await c.run(10); assert.equal(n, 40);
});

/** What a player may notice at most, per line: how far a friend is drawn from where they are (m, mean), the largest step between two
 *  frames (m; a run of 4 m/s is 0.067), the largest turn between two frames (degrees), how much of the time a friend who walks seems to
 *  stand (share), and how far the place the host judges a shot at is from the one it was aimed at (m, 95 %). */
const BOUNDS = {
  perfect: { err: 0.3, jump: 0.09, yjump: 8, frozen: 0.01, off95: 0.03, late: 0.12 },
  good: { err: 0.4, jump: 0.12, yjump: 9, frozen: 0.01, off95: 0.05, late: 0.18 },
  mobile: { err: 0.7, jump: 0.15, yjump: 10, frozen: 0.02, off95: 0.1, late: 0.34 },
  edge: { err: 1.2, jump: 0.35, yjump: 20, frozen: 0.08, off95: 0.3, late: 0.6 },
  far: { err: 2.2, jump: 0.15, yjump: 10, frozen: 0.2, off95: 0.7, late: 1.1 },          // 0.4 s each way: they are drawn 0.9 s late, a little further back than the host looks; every shot counts all the same
};
test('a friend moves evenly and my shots count what I saw, on every line, as a guest and as the host', async () => {
  const rows = await measure('--secs', '45', '--seeds', '5,8');
  assert.equal(rows.length, 20);
  for (const r of rows) {
    const b = BOUNDS[r.line], who = `${r.view} on ${r.line}, seed ${r.seed}: `;
    assert.ok(r.err < b.err, who + 'off by ' + r.err); assert.ok(r.jump < b.jump, who + 'a jump of ' + r.jump); assert.ok(r.yjump < b.yjump, who + 'a turn of ' + r.yjump); assert.ok(r.frozen < b.frozen, who + 'stands still ' + r.frozen);
    assert.ok(r.lag < b.late, who + 'drawn late by ' + r.lag); assert.ok(r.off95 < b.off95, who + 'judged off by ' + r.off95);
    assert.ok(r.claims > 20 && r.hits >= r.claims * 0.95 - 1, who + `${r.hits} of ${r.claims} shots counted`);
    assert.ok(r.snapMax <= NET.packet, who + 'a snapshot of ' + r.snapMax); assert.ok(r.snap < NET.packet * 0.75, who + 'snapshots of ' + r.snap); assert.equal(r.wires, r.view === 'host' ? 3 : 4, who + 'nobody had to dial again');
  }
});

test('without the second channel (a phone that does not open it): slower and less even, but every shot counts and nobody flies about', async () => {
  const rows = await measure('--secs', '45', '--seeds', '5,8,3,12', '--view', 'guest', '--lines', 'mobile,edge,far', '--nofast', 'both');
  // off95 is the worst three or four shots of 45 s. Over 8 to 12 seeds, before the host's early word and with it, mean (worst): mobile 0.36 (0.84), 0.42 (1.37); edge 3.3 (7.3), 2.9 (5.0); far 3.2 (4.5), 3.7 (5.4)
  // where the line stands for seconds the worst shots of one run are luck (edge, 12 seeds: 1.5 to 7.3 m, three above 5 m), so the place a shot is judged at is taken over the runs, the third of four, and the shots that counted over all of them (a line that is dialled again in the middle of a fight loses some)
  const all = (line, k) => rows.filter((r) => r.line === line).reduce((n, r) => n + r[k], 0), third = (line) => rows.filter((r) => r.line === line).map((r) => r.off95).sort((a, b) => a - b)[2];
  for (const r of rows) {
    const b = { mobile: { err: 1.2, jump: 0.3, off95: 0.6 }, edge: { err: 2.4, jump: 0.6, off95: 5 }, far: { err: 3, jump: 0.4, off95: 4 } }[r.line], who = `on ${r.line}, seed ${r.seed}: `;
    assert.ok(r.err < b.err, who + 'off by ' + r.err); assert.ok(r.jump < b.jump, who + 'a jump of ' + r.jump); assert.ok(third(r.line) < b.off95, who + 'judged off by ' + third(r.line));
    assert.ok(r.claims > 20 && all(r.line, 'hits') >= all(r.line, 'claims') * 0.93 - 1, who + `${all(r.line, 'hits')} of ${all(r.line, 'claims')} shots counted`); assert.ok(r.wires <= 5, who + 'dialled again more than once (one hole of 4 s is the line itself): ' + r.wires);
  }
});
