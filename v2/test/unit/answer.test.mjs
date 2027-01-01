// What my shot does at a real friend and round them, drawn and heard (SPEC 13.20, 14.16): the first beat, the shield of somebody who is just back.
// node --test test/unit/answer.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { openMeter } from './lightmeter.mjs';
import { Calm } from '../../src/core/calm.js';

const m = await openMeter(), { S, P, F } = m.Fx._debug; m.R.isAR = true; m.G.world = 'ar';
const beat = (o = {}) => m.bus.emit('maybe', { id: 'p2', x: 0, y: 1.3, z: -6, part: 'body', k: 1, ...o });
const all = () => ['smoke', 'glow', 'decal'].flatMap((name) => { const p = P[name], L = []; for (let i = 0; i < p.n; i++) { const o = i * F.STRIDE, d = p.d; L.push({ name, x: d[o + F.PX], y: d[o + F.PY], z: d[o + F.PZ], s0: d[o + F.S0], s1: d[o + F.S1], r: d[o + F.TR], g: d[o + F.TG], b: d[o + F.TBL] }); } return L; });
/** Plays a second of it; fire(i): what happens in frame i. */
const play = (fire) => { m.clear(); m.frame(); const rows = []; for (let i = 0; i < 60; i++) { fire(i); const r = m.frame(); rows.push({ ...r, all: all() }); } return rows; };

test('the first beat on a real person: a small puff of pale dust and three to five short sparks at the dot, gone after 0.15 s; no mark, nothing red, nothing dark', () => {
  for (const z of [-2, -6, -20]) {
    const r = play((i) => i === 0 && beat({ z })), a = r[0].all, dust = a.filter((p) => p.name === 'smoke'), sparks = a.filter((p) => p.name === 'glow'); assert.ok(dust.length === 1 && sparks.length >= 3 && sparks.length <= 5, `${dust.length} puffs, ${sparks.length} sparks`);
    assert.equal(r[11].all.length, 0, 'after 0.18 s nothing of it is left'); assert.ok(r[6].all.length > 0);
    for (const q of r) for (const p of q.all) { assert.notEqual(p.name, 'decal', 'a mark on a person'); assert.ok(p.r > 0.7 && p.g >= p.r * 0.85 && p.b >= p.r * 0.7, `pale: ${p.r.toFixed(2)} ${p.g.toFixed(2)} ${p.b.toFixed(2)}`); assert.ok(Math.hypot(p.x, p.y - 1.3, p.z - z) < 0.5, 'it stays at the dot'); }
    const wide = dust[0].s1; assert.ok(wide >= 0.15 && wide <= 0.5, `${-z} m: ${wide.toFixed(3)} m wide`);      // the cloud fills half of it; the splash on a bot is 0.3 to 0.5 m three times over
  }
});
test('the first beat is far less than what a real hit on a wall or on armour shows', () => {
  const top = (r, k) => Math.max(...r.map((q) => q[k])), one = play((i) => i === 0 && beat()), wall = play((i) => i === 0 && m.bus.emit('shot', { by: 'me', w: 'pulse', o: [0, 1.6, 0], d: [0, 0, -1], len: 6, mine: true, hit: { kind: 'world', p: [0, 1.6, -6], n: [0, 0, 1], real: true } }));
  assert.ok(top(one, 'plain') * 3 < top(wall, 'plain'), `${top(one, 'plain')} of ${top(wall, 'plain')}`);
});
test('held fire at a friend: sparks at most three times a second, and the dust between them does not blink', () => {
  for (const gap of [4, 6, 9]) { let bursts = 0, was = 0; const r = play((i) => i % gap === 0 && beat()); for (const q of r) { const n = q.all.filter((p) => p.name === 'glow').length; if (n > was) bursts++; was = n; } assert.ok(bursts >= 2 && bursts <= 3, `${gap} frames between shots: ${bursts} bursts`); for (const q of r.slice(1, 50)) assert.ok(q.all.some((p) => p.name === 'smoke'), 'dust all the time'); assert.ok(Math.max(...r.map((q) => q.all.filter((p) => p.name === 'smoke').length)) <= 5, 'and never a cloud'); }
});
/** How much of what is behind the dot the dust hides in this frame, and how often a row of such numbers falls by more than `by`. */
const hidden = () => { const o = S.buf.array; let c = 1; for (let i = 0; i < S.count * 20; i += 20) if (Math.hypot(o[i], o[i + 1] - 1.3, o[i + 2] + 6) < 0.5 && o[i + 10] < 0.5) c *= 1 - o[i + 19]; return 1 - c; };
const falls = (row, by) => { let n = 0, lo = 9, hi = 0, up = true; for (const v of row) { if (up) { hi = Math.max(hi, v); if (v < hi - by) { up = false; lo = v; n++; } } else { lo = Math.min(lo, v); if (v > lo + by) { up = true; hi = v; } } } return n; };
test('held fire at a friend with every weapon, fast or slow: what lies on a person never goes on and off more than three times a second', () => {
  for (const calm of [null, true]) for (const gap of [4, 6, 9, 16, 18, 21, 24, 30]) { Calm.force = calm; m.clear(); m.frame(); const row = []; for (let i = 0; i < 240; i++) { if (i % gap === 0) beat(); m.frame(); row.push(hidden()); } Calm.force = null; const late = row.slice(60); assert.ok(falls(late, 0.1) <= 9, `${gap} frames between shots: ${(falls(late, 0.1) / 3).toFixed(1)} a second, ${Math.min(...late).toFixed(2)} to ${Math.max(...late).toFixed(2)}`); assert.ok(Math.max(...late) > 0.2, 'and it is there to be seen'); }
});
test('the first beat with "reduce motion" on: a little dust that stands still, no sparks', () => {
  Calm.force = true; const r = play((i) => i === 0 && beat()); Calm.force = null; const a = r[0].all; assert.deepEqual(a.map((p) => p.name), ['smoke']); assert.equal(a[0].s0, a[0].s1, 'it does not grow'); assert.equal(r[6].all[0].x, a[0].x); assert.equal(r[6].all[0].y, a[0].y); assert.equal(r[11].all.length, 0);
});
const miss = (o = {}) => m.bus.emit('shot', { by: 'me', w: 'pulse', o: [0, 1.6, 0], d: [0, 0, -1], len: 6, mine: true, pellet: 0, hit: { kind: 'world', id: null, zone: null, p: [0, 1.6, -6], n: [0, 0, 1], real: true, soft: false, ...o } });
test('a miss that ends where somebody may stand is not drawn there at all, no hole, no dust, no wisp; the mark that the next look allows is a real one, a little smaller', () => {
  const near = (r) => r.flatMap((q) => q.all.filter((p) => p.z < -4)).length, size = (r) => Math.max(...r.flatMap((q) => q.all.filter((p) => p.name === 'decal').map((p) => p.s1)), 0), mean = (fire) => { let s = 0; for (let i = 0; i < 24; i++) s += size(play(fire)); return s / 24; };
  assert.equal(near(play((i) => i === 0 && miss({ bare: true }))), 0); assert.ok(near(play((i) => i === 0 && miss())) > 5);
  const late = (i) => i === 0 && m.bus.emit('mark', { w: 'pulse', d: [0, 0, -1], p: [0, 1.6, -6], n: [0, 0, 1], soft: false }), r = play(late), holes = r[0].all.filter((p) => p.name === 'decal'); assert.equal(holes.length, 1); assert.ok(Math.hypot(holes[0].x, holes[0].y - 1.6, holes[0].z + 6) < 0.04); assert.ok(near(r) > 5, 'with its dust');
  const a = mean((i) => i === 0 && miss()), b = mean(late); assert.ok(b < a * 0.95 && b > a * 0.6, `${b.toFixed(3)} of ${a.toFixed(3)} m`);
});
const line = (by = 'p9') => { m.G.self.x = 0; m.G.self.z = 0; m.G.players.set(by, { id: by, bot: 0, alive: true, x: 4, z: -9, rx: 4, rz: -9, yaw: 200 }); };
test('a friend\'s round goes past me: one line of light that passes at the spot of the whistle, whatever line GPS gave it; held fire keeps to the tracers of its weapon', () => {
  line(); const T = m.Fx._debug.TRC, now = () => T.slice(0, m.Fx._debug.tracers()), y = 190 * Math.PI / 180, d = [Math.sin(y), 0, -Math.cos(y)], at = (e) => ({ by: 'p9', w: 'pulse', x: -d[2] * e, z: d[0] * e, d, miss: Math.abs(e), far: 9 });
  const shot = () => m.bus.emit('shot', { by: 'p9', w: 'pulse', o: [4, 1.6, -9], d: [0.7, 0, 0.714], len: 60, pellet: 0, mine: false, hit: null });
  for (const e of [1.2, -0.7]) for (let k = 0; k < 4; k++) {
    m.clear(); S.time += 1; const before = now().length; shot(); m.bus.emit('near', at(e)); const a = now().slice(before); assert.equal(a.length, 1, 'one'); const t = a[0], n = at(e);
    const along = (n.x - t.x) * t.dx + (1.5 - t.y) * t.dy + (n.z - t.z) * t.dz, off = Math.hypot(t.x + t.dx * along - n.x, t.y + t.dy * along - 1.5, t.z + t.dz * along - n.z); assert.ok(off < 0.25, `${off.toFixed(2)} m beside the whistle`); assert.ok(along > 4, 'it comes from there');
    m.frame(0.05); assert.ok(t.head > 1 && t.head < along, `a slow frame too shows it before it is past me: ${t.head.toFixed(1)} of ${along.toFixed(1)} m`);
  }
  m.clear(); S.time += 1; let n = 0; for (let i = 0; i < 12; i++) { const was = now().length; shot(); m.bus.emit('near', at(1)); n += now().length - was; S.time += 0.1; } assert.ok(n >= 3 && n <= 6, n + ' of 12 rounds');
});
test('... and it leaves the phone in the hand of a friend who stands two metres away, where his flash is, not a place behind him', () => {
  m.G.self.x = 0; m.G.self.z = 0; const o = [0.1, 1.25, -2], T = m.Fx._debug.TRC; m.clear(); S.time += 1; m.bus.emit('shot', { by: 'p9', w: 'pulse', o, d: [0, 0, 1], len: 60, pellet: 0, mine: false, hit: null, sure: 2 }); m.bus.emit('near', { by: 'p9', w: 'pulse', x: 0.6, z: 0, d: [0, 0, 1], o, miss: 0.6, far: 4 });
  assert.equal(m.Fx._debug.tracers(), 1); assert.ok(Math.hypot(T[0].x - o[0], T[0].y - o[1], T[0].z - o[2]) < 0.45, [T[0].x, T[0].y, T[0].z].join()); m.clear();
});
test('a shot at somebody who is just back in: everybody who has to say so listens (the plate, the BACK IN sign, the sound)', async () => {
  const { readFileSync } = await import('node:fs'), src = (f) => readFileSync(new URL('../../src/' + f, import.meta.url), 'utf8');
  for (const f of ['render/actors.js', 'hud/hud.js']) assert.match(src(f), /bus\.on\('soaked', onSoaked\)/, f); assert.match(src('audio/audio.js'), /\n {2}soaked\(\) \{ emit\(/);
});
