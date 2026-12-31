// The hole a round leaves in a real wall or floor. The room the camera has seen drifts a little, so a hole that stays half a minute
// slides over the player's own wall: it is small, stays 8 to 10 s and goes softly. In the yard the wall is ours: as ever.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openMeter } from './lightmeter.mjs';

const m = await openMeter(), { P, F, S, TRACER } = m.Fx._debug, k = Math.sqrt(TRACER.pulse.hit), DT = 0.1;
/** One round into a wall (or floor), then the clock until its hole is gone: how wide, how long, and how strongly it is still drawn `left` seconds before its end. */
function hole(ar, floor, real) {
  m.clear(); m.R.isAR = ar; m.G.world = ar ? 'ar' : 'sim'; m.frame();
  m.bus.emit('shot', { by: 'me', w: 'pulse', mine: true, o: [0, 1.6, 0], d: [0, 0, -1], len: 4, hit: { kind: 'world', real, p: [0, floor ? 0 : 1.4, -4], n: floor ? [0, 1, 0] : [0, 0, 1] } });
  const size = P.decal.d[F.S0], drawn = []; assert.equal(P.decal.n, 1);
  while (P.decal.n && drawn.length < 400) { m.frame(DT); const o = S.buf.array; let a = 0; for (let i = 0; i < S.count * 20; i += 20) if (Math.abs(o[i + 8] - size) < 1e-6) a = o[i + 19]; if (P.decal.n) drawn.push(a); }
  m.R.isAR = false; m.G.world = 'sim'; return { size: size / k, life: drawn.length * DT, left: (s) => drawn[Math.max(0, drawn.length - Math.round(s / DT))] / Math.max(...drawn) };
}
const all = (...a) => Array.from({ length: 12 }, () => hole(...a)), within = (v, lo, hi) => assert.ok(Math.min(...v) >= lo && Math.max(...v) <= hi, `${Math.min(...v)} to ${Math.max(...v)}, wanted ${lo} to ${hi}`);

test('a real wall: 9 to 13 cm, 8 to 10 s, fading for the last two or three', () => {
  const list = all(true, false, true); within(list.map((h) => h.size), 0.09, 0.13); within(list.map((h) => h.life), 7.7, 10.2);
  within(list.map((h) => h.left(3.2)), 0.85, 1); within(list.map((h) => h.left(1.4)), 0.2, 0.7); within(list.map((h) => h.left(0.2)), 0, 0.2);
});
test('the floor of a real room, no thing in the camera there: 14 to 20 cm, as short', () => { const list = all(true, true, false); within(list.map((h) => h.size), 0.14, 0.2); within(list.map((h) => h.life), 7.7, 10.2); });
test('the yard keeps its holes', () => { const list = all(false, false, false); within(list.map((h) => h.size), 0.22, 0.32); within(list.map((h) => h.life), 23.7, 28.2); });
test('dust: a held burst into one spot of a wall leaves one cloud that is stirred, not a brown wall of thirty', () => {
  const shoot = (x) => m.bus.emit('shot', { by: 'me', w: 'pulse', mine: true, o: [0, 1.6, 0], d: [0, 0, -1], len: 4, hit: { kind: 'world', real: true, p: [x, 1.4, -4], n: [0, 0, 1] } });
  const puffs = () => { let n = 0; for (let i = 0; i < P.smoke.n; i++) if (P.smoke.d[i * F.STRIDE + F.S1] > 0.3) n++; return n; };
  const start = () => { m.clear(); m.R.isAR = true; m.G.world = 'ar'; for (let i = 0; i < 8; i++) m.frame(0.1); };
  start(); shoot(0); assert.equal(puffs(), 3, 'one round: the jet and the cloud, as ever');
  start(); for (let i = 0; i < 8; i++) { shoot(0.05 * (i % 3)); m.frame(1 / 60); } assert.ok(puffs() <= 10, 'eight rounds in an eighth of a second: ' + puffs());
  start(); shoot(-0.6); shoot(0); shoot(0.6); assert.equal(puffs(), 9, 'three places: three clouds'); m.R.isAR = false; m.G.world = 'sim';
});
test('dust: grey dust in a room of warm wood is a little warm, not orange, and as bright as the room\'s light makes it', () => {
  const lum = (c) => 0.2126 * c.x + 0.7152 * c.y + 0.0722 * c.z, u = S.mat.uniforms; m.R.isAR = true; m.G.world = 'ar'; m.R.camLight = { level: 0.88, r: 1.21, g: 0.97, b: 0.68 }; m.frame();
  const a = u.uAmb.value.clone(), all = u.uLit.value; assert.ok(a.x / a.z > 1.15 && a.x / a.z < 1.4, 'red to blue (1.78 before; the white wall beside it is seen as 1.2 on the screen): ' + a.x / a.z); assert.ok(Math.abs(lum(a) / lum(all) - 0.62) < 1e-6);
  m.R.camLight = null; m.R.isAR = false; m.G.world = 'sim'; m.frame();
});
test('my own tracer gets finer as it flies away, it is no bar of one width across the room; it is still seen', () => {
  m.clear(); m.R.isAR = true; m.G.world = 'ar'; m.frame(); m.bus.emit('shot', { by: 'me', w: 'longshot', mine: true, o: [0, 1.6, 0], d: [0, 0, -1], len: 30, hit: null });
  const seen = []; for (let f = 0; f < 4; f++) { m.frame(1 / 60); const o = S.buf.array; let w = 0; for (let i = 0; i < S.count * 20; i += 20) if (o[i + 6] < -0.99 && o[i + 7] === 1 && o[i + 9] > 0.3) w = Math.max(w, o[i + 3]); if (w) seen.push(w); }
  assert.ok(seen.length >= 3, 'seen for frames: ' + seen); assert.ok(seen.at(-1) < 0.8 * seen[0] && seen.at(-1) >= 0.45 * seen[0], 'dots wide, frame by frame: ' + seen); m.R.isAR = false; m.G.world = 'sim'; m.clear();
});
