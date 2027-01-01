// Who hits me (SPEC 13.18): where the red arc stands on the glass, and how much of the edge glows. Measured on the screen of 844 x 390 as it is photographed (tools/irlset.cjs).
import test from 'node:test';
import assert from 'node:assert/strict';
import { arcAt, edges } from '../../src/hud/arcs.js';

const W = 844, H = 390, RAD = Math.PI / 180;
/** The arc on the glass, turned `rot` degrees to the right of straight ahead: points along its two lines (the picture in hud.js, 66 x 15 px, drawn up to 1.25 times as large). */
function points(rot, o = {}, s = 1.25) {
  const [x, y] = arcAt(rot, o.w || W, o.h || H, o, []), c = Math.cos(rot * RAD), n = Math.sin(rot * RAD), out = [];
  for (let i = -6; i <= 6; i++) for (const up of [0, 1]) { const u = i / 6, px = u * 33 * s, py = (9.4 - (up ? 14.4 : 7) * (1 - u * u)) * s; out.push([(o.w || W) / 2 + x + px * c - py * n, (o.h || H) / 2 + y + px * n + py * c]); }
  return out;
}
const rect = (x0, y0, x1, y1) => (p) => p[0] > x0 && p[0] < x1 && p[1] > y0 && p[1] < y1, disc = (x, y, r) => (p) => Math.hypot(p[0] - x, p[1] - y) < r;
const poly = (...v) => (p) => { let inside = false; for (let i = 0, j = v.length - 1; i < v.length; j = i++) if ((v[i][1] > p[1]) !== (v[j][1] > p[1]) && p[0] < (v[j][0] - v[i][0]) * (p[1] - v[i][1]) / (v[j][1] - v[i][1]) + v[i][0]) inside = !inside; return inside; };
const PLATE = rect(335, 32, 478, 105), GUN = poly([462, 232], [500, 243], [556, 255], [562, 238], [628, 262], [640, 300], [690, 350], [690, 390], [400, 390], [395, 385], [430, 315], [465, 290]);
const BUTTONS = { fire: disc(717, 280, 34), reload: disc(648, 280, 24), scope: disc(126, 280, 34), grenade: disc(126, 214, 24), health: rect(8, 66, 84, 104), score: rect(8, 10, 165, 48) };
const on = (rot, what, o) => points(rot, o).some(what), every = (from, to, f) => { for (let r = from; r <= to; r += 3) f(r); };

test('the arc of whoever shoots at me from the front stands over the plate of a friend three metres away, not on it, and all of it is on the glass', () => {
  every(-180, 180, (r) => { assert.ok(!on(r, PLATE), r + ' degrees'); for (const [x, y] of points(r)) assert.ok(x > -2 && x < W + 2 && y > -2 && y < H + 2, `${r}: ${x.toFixed()} ${y.toFixed()}`); });
  for (const [w, h] of [[800, 360], [667, 375], [932, 430]]) for (const [x, y] of points(0, { w, h }, 1.25 * Math.max(0.9, Math.min(1.3, h / 390)))) assert.ok(y > -2, `${w} x ${h}: ${y}`);
});

test('... and nowhere on what I hold, unless they stand behind me', () => {
  every(-160, 138, (r) => assert.ok(!on(r, GUN), r + ' degrees')); every(-138, 160, (r) => assert.ok(!on(r, (p) => GUN([W - p[0], p[1]]), { lefty: true }), r + ' degrees, left-handed'));
  every(-180, 135, (r) => { for (const k in BUTTONS) assert.ok(!on(r, BUTTONS[k]), `${k} at ${r} degrees`); });
});

test('it stands on the side it came from, and goes round without a jump', () => {
  let was = arcAt(-180, W, H, {}, []).slice();
  every(-177, 180, (r) => { const q = arcAt(r, W, H, {}, []).slice(); assert.ok(Math.hypot(q[0] - was[0], q[1] - was[1]) < 48, `${r}: ${q}`); was = q; const d = Math.abs(((Math.atan2(q[0], -q[1]) / RAD - r) % 360 + 540) % 360 - 180); assert.ok(d < 26, `${r} degrees: it stands at ${d.toFixed()} beside that`); });
  assert.ok(Math.abs(arcAt(0, W, H, {}, [])[0]) < 1e-6); assert.ok(arcAt(90, W, H, {}, [])[0] > 200 && arcAt(-90, W, H, {}, [])[0] < -200);
});

test('through a scope, with a boss whose bar lies along the top, and on the full screen it stays on a circle', () => {
  for (const [o, r] of [[{ scoped: true }, 0.42], [{ low: true }, 0.33]]) every(-180, 180, (a) => { const q = arcAt(a, W, H, o, []); assert.ok(Math.abs(Math.hypot(q[0], q[1]) - r * H) < 0.01); });
});

/** The share of the glass where a hit makes a middling grey (130) redder by 20 of 255, as the photos were measured. CSS: each edge fades from its strength to nothing over `deep` of the height, half of it after a third of the way. */
function red(e) {
  const fade = (px) => { const t = px / (e.deep * H); return t >= 1 ? 0 : 1 - t ** (Math.log(0.5) / Math.log(0.32)); }; let n = 0, all = 0;
  for (let y = 1; y < H; y += 2) for (let x = 1; x < W; x += 2) { all++; let c = [130, 130, 130]; for (const a of [e.top * fade(y), e.right * fade(W - x), e.bottom * fade(H - y), e.left * fade(x)]) c = c.map((v, i) => v + ([178, 36, 30][i] - v) * a); if (c[0] - (c[1] + c[2]) / 2 > 20) n++; }
  return 100 * n / all;
}
test('the edge that glows: the side it came from and no other, from the front as strong as from the side, less than an eighth of the glass', () => {
  const at = (r) => ({ ...edges(r, {}) }); for (const [r, k] of [[0, 'top'], [90, 'right'], [180, 'bottom'], [-90, 'left']]) { const e = at(r); assert.ok(e[k] >= 0.75, k); for (const q of ['top', 'right', 'bottom', 'left']) if (q !== k) assert.ok(e[q] < 0.01, `${k}: ${q} ${e[q]}`); }
  for (let r = -180; r <= 180; r += 5) { const e = at(r); assert.ok(red(e) < 12, `${r}: ${red(e).toFixed(1)} %`); assert.ok(Math.max(e.top, e.right, e.bottom, e.left) >= 0.5, 'never a weak one: ' + r); }
  assert.ok(at(30).top > at(30).right && at(30).right > 0.2);
});
test('nobody knows from where: all four edges, thin and even', () => { const e = edges(null, {}); assert.ok(e.top === e.left && e.top === e.right && e.top === e.bottom && e.top > 0.3 && e.top < 0.6); assert.ok(red(e) < 12, red(e).toFixed(1)); });
