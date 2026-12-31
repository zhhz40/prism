// The light of the place (SPEC 13.20, src/render/roomlight.js): coarse looks of the camera, laid into a sphere of directions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { RL, makeLightMap, makeLight, lightLook, lightSolve, lightView, lightCells, lightAtlas, atlasValue, ATLAS, makeLightEnv, clearLightMap, glareAt, glareStep, sunDir, keyWant, makeKeyHold } from '../../src/render/roomlight.js';
import { castDark } from '../../src/render/floor.js';

const D = Math.PI / 180, TAN_X = Math.tan(33 * D), TAN_Y = TAN_X / 1.78;
/** A camera's world matrix (three.js order) that looks to compass `yaw`, `pitch` up. */
function pose(yaw, pitch) {
  const cy = Math.cos(yaw * D), sy = Math.sin(yaw * D), cp = Math.cos(pitch * D), sp = Math.sin(pitch * D), f = [sy * cp, sp, -cy * cp], r = [cy, 0, sy];
  const u = [r[2] * f[1] - r[1] * f[2], r[0] * f[2] - r[2] * f[0], r[1] * f[0] - r[0] * f[1]].map((v) => -v), e = new Float32Array(16);
  e.set([r[0], r[1], r[2], 0, u[0], u[1], u[2], 0, -f[0], -f[1], -f[2], 0, 0, 0, 0, 1]); return e;
}
/** What a phone camera shows of `world(az, el) -> linear [r, g, b]`: 8 x 8 dots, its own brightness set so the picture averages mid-grey (or `expo`). */
function shot(world, e, expo) {
  const lin = [], px = new Uint8ClampedArray(256); let mean = 0;
  for (let j = 0; j < 8; j++) for (let i = 0; i < 8; i++) {
    const a = ((i + 0.5) / 4 - 1) * TAN_X, b = (1 - (j + 0.5) / 4) * TAN_Y; let x = e[0] * a + e[4] * b - e[8], y = e[1] * a + e[5] * b - e[9], z = e[2] * a + e[6] * b - e[10]; const l = Math.hypot(x, y, z);
    const c = world(Math.atan2(x / l, -z / l) / D, Math.asin(y / l) / D); lin.push(c); mean += (0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]) / 64;
  }
  const k = expo || 0.18 / mean;
  lin.forEach((c, i) => { for (let q = 0; q < 3; q++) px[i * 4 + q] = Math.round(255 * Math.pow(Math.min(1, c[q] * k), 1 / 2.2)); px[i * 4 + 3] = 255; });
  return px;
}
const round = (world, pitches = [8, -14], step = 30, expo) => { const M = makeLightMap(); for (const p of pitches) for (let y = 0; y < 360; y += step) { const e = pose(y, p); lightLook(M, shot(world, e, expo), e, TAN_X, TAN_Y, false); } return M; };
const grey = (v) => [v, v, v], near = (a, b) => Math.abs(((a - b + 540) % 360) - 180);
/** A room: walls, a darker floor, and a window 40 times as bright at compass `az`. */
const room = (az, wall = [0.2, 0.2, 0.2]) => (a, el) => (near(a, az) < 12 && el > -5 && el < 25 ? grey(8) : el < -15 ? wall.map((v) => v * 0.5) : wall);

test('a window: after a look round the key comes from there, it carries more of the light than usual, and its shadow is soft', () => {
  for (const az of [0, 90, 200, 310]) {
    const o = lightSolve(round(room(az)), makeLight()), got = Math.atan2(o.dir[0], -o.dir[2]) / D;
    assert.ok(near(got, az) < 14, az + ' -> ' + got.toFixed(1)); assert.ok(o.dir[1] > 0 && o.dir[1] < 0.5, 'at window height: ' + o.dir[1]);
    assert.ok(Math.abs(Math.hypot(...o.dir) - 1) < 1e-6, 'a unit direction');
    assert.ok(o.sure > 0.9 && o.aim > 0.8, 'sure of it: ' + o.sure + ' ' + o.aim);
    assert.ok(o.share > 0.3 && o.keyK > 1.2 && o.fillK < 0.95 && o.fillK >= 0.3, 'key ' + o.keyK + ', fill ' + o.fillK + ': a lit and a dark side, never black');
    assert.ok(o.soft > 0.08 && o.sky === 0, 'a window is wide: a soft shadow (' + o.soft + '), and it is not the open sky');
  }
});
test('an even room has no side the light comes from: a weak key, the fill carries it; one single look says nothing at all', () => {
  const o = lightSolve(round(() => grey(0.2)), makeLight());
  assert.ok(o.aim < 0.05 && o.keyK < 0.8 && o.fillK > 1.05, JSON.stringify([o.aim, o.keyK, o.fillK]));
  const all = lightSolve(round(() => grey(0.2), [60, 25, -5, -35, -65]), makeLight());
  assert.ok(all.known > 0.75 && all.keyK <= 0.5 && all.keyK >= 0.4 && all.fillK > 1.15, 'seen all round, up and down: sure of it, and still a little key for the shape ' + JSON.stringify([all.known, all.keyK, all.fillK]));
  assert.ok(o.axis[1] > 0.97, 'and the fill comes from straight above: ' + o.axis);
  const M = makeLightMap(), e = pose(0, 0); lightLook(M, shot(room(0), e), e, TAN_X, TAN_Y, false);
  const one = lightSolve(M, makeLight()); assert.equal(one.sure, 0, 'one look in thirty-odd is not the place'); assert.ok(one.known < 0.1);
  assert.equal(lightSolve(makeLightMap(), makeLight()).sure, 0); assert.deepEqual(lightSolve(makeLightMap(), makeLight()).dir, makeLight().dir, 'nothing seen: the usual light');
  lightLook(M, null, e, TAN_X, TAN_Y, false); lightLook(M, new Uint8ClampedArray(8), e, TAN_X, TAN_Y, false); lightLook(M, shot(room(0), e), null, TAN_X, TAN_Y, false); assert.equal(M.n, 1, 'junk is left out');
});
test('a place seen only in part, with no window in sight: the window may be behind me, the usual key stays', () => {
  const M = makeLightMap(); for (const y of [-30, 0, 30]) { const e = pose(y, -8); lightLook(M, shot(() => grey(0.2), e), e, TAN_X, TAN_Y, false); }
  const o = lightSolve(M, makeLight()); assert.ok(o.known > 0.1 && o.known < 0.35, 'a quarter seen: ' + o.known);
  assert.ok(Math.abs(o.share - 0.25) < 0.02 && Math.abs(o.keyK - 1) < 0.08 && Math.abs(o.fillK - 1) < 0.05, JSON.stringify([o.share, o.keyK, o.fillK]));
});
test('the fill leans to the side the window is on, so what faces away from it is darker; a bright floor sends more from below, within limits', () => {
  for (const az of [0, 120, 250]) {
    const o = lightSolve(round(room(az)), makeLight()), got = Math.atan2(o.axis[0], -o.axis[2]) / D, lean = Math.acos(o.axis[1]) / D;
    assert.ok(near(got, az) < 20 && lean > 12 && lean <= 56, az + ': leans to ' + got.toFixed(0) + ' by ' + lean.toFixed(0));
    assert.ok(Math.abs(Math.hypot(...o.axis) - 1) < 1e-6);
  }
  const dark = lightSolve(round((a, el) => (el < -5 ? grey(0.03) : grey(0.3)), [8, -14, -50]), makeLight()), lit = lightSolve(round((a, el) => (el < -5 ? grey(0.6) : grey(0.2)), [8, -14, -50]), makeLight());
  assert.ok(dark.groundK < 0.85 && dark.groundK >= 0.55 && lit.groundK > 1.1 && lit.groundK <= 1.3, 'a dark floor ' + dark.groundK + ', a bright one ' + lit.groundK);
  assert.ok(dark.skyK > 1 && dark.skyK <= 1.15 && lit.skyK < 1 && lit.skyK >= 0.85, dark.skyK + ' ' + lit.skyK);
  const none = lightSolve(makeLightMap(), makeLight()); assert.deepEqual([none.axis, none.skyK, none.groundK], [[0, 1, 0], 1, 1]);
});
test('the camera sets its own brightness for every look: the sphere still holds the window many times brighter than the wall', () => {
  const M = round(room(90)), cell = (az, el) => { const c = Math.floor((az / 360 + 0.5) * RL.W) % RL.W, r = Math.floor((el / 180 + 0.5) * RL.H); return 0.7152 * M.hdr[(r * RL.W + c) * 3 + 1] + 0.2874 * M.hdr[(r * RL.W + c) * 3]; };
  assert.ok(cell(90, 10) > 6 * cell(-90, 10), 'window ' + cell(90, 10).toFixed(3) + ' against the wall opposite ' + cell(-90, 10).toFixed(3));
  assert.ok(Math.abs(cell(0, 10) / cell(-90, 10) - 1) < 0.5, 'a wall beside the window is as bright as the one opposite, though the camera showed it darker');
});
test('a yellow room lit by a white window: the fill is yellow, from below too, and the key keeps the window\'s colour', () => {
  const o = lightSolve(round(room(40, [0.3, 0.22, 0.06])), makeLight());
  assert.ok(o.fill[0] > 1.1 && o.fill[2] < 0.6, 'fill ' + o.fill); assert.ok(o.down[0] > 1.1 && o.down[2] < 0.6 && o.up[2] < 0.75, 'floor ' + o.down + ', ceiling ' + o.up);
  assert.ok(o.key[2] > o.fill[2] + 0.2, 'key ' + o.key);
  for (const c of [o.key, o.up, o.down, o.fill]) assert.ok(Math.abs(0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2] - 1) < 0.08, 'a colour, not a brightness: ' + c);
  const dark = lightSolve(round(room(40, [0.3, 0.22, 0.06]), [8, -14], 30, 0.004), makeLight());
  assert.ok(Math.abs(dark.fill[0] - 1) < 0.12 && Math.abs(dark.fill[2] - 1) < 0.25, 'a picture nearly black has only colour noise: ' + dark.fill);
});
test('outside by day, the sun out: a hard shadow, the key carries most of the light; under a grey sky it does not', () => {
  const sunny = (a, el) => (Math.hypot(near(a, 140), el - 28) < 9 ? grey(60) : el > 3 ? [0.25, 0.4, 0.75] : [0.2, 0.19, 0.17]);
  const o = lightSolve(round(sunny, [22, 0, -18]), makeLight());
  assert.ok(o.sky > 0.9, 'open sky: ' + o.sky); assert.ok(o.soft < 0.05, 'hard: ' + o.soft); assert.ok(o.share > 0.45 && o.keyK > 1.7, 'share ' + o.share);
  assert.ok(near(Math.atan2(o.dir[0], -o.dir[2]) / D, 140) < 14 && o.dir[1] > 0.3);
  assert.ok(o.up[2] > o.up[0] + 0.15, 'the fill from above is blue: ' + o.up);
  // the sun itself is seldom in the picture (nobody holds a phone that high): a blue sky is enough to know it is out
  const blue = (a, el) => (el > 3 ? [0.25, 0.4, 0.75].map((v) => v * (1 + 0.5 * Math.cos((a - 200) * D))) : [0.2, 0.19, 0.17]), M2 = makeLightMap();
  for (const y of [160, 190, 220, 250]) for (const pi of [12, -10]) { const e = pose(y, pi); lightLook(M2, shot(blue, e), e, TAN_X, TAN_Y, false); }
  const b = lightSolve(M2, makeLight());
  assert.ok(b.clear > 0.8 && b.sure > 0.7, 'clear ' + b.clear + ', sure ' + b.sure); assert.ok(b.share > 0.45 && b.soft < 0.07 && b.dir[1] > 0.5, JSON.stringify([b.share, b.soft, b.dir]));
  assert.ok(near(Math.atan2(b.dir[0], -b.dir[2]) / D, 200) < 40, 'from the brighter side of the sky');
  // that side is a guess while only a part of the sky was seen: then the sun stands high (a short shadow that points the wrong way shows less than a long one)
  const low = (a, el) => (el > 3 ? [0.25, 0.4, 0.75].map((v) => v * (1 + 0.8 * Math.cos((a - 200) * D) * Math.max(0, 1 - el / 50))) : [0.2, 0.19, 0.17]), M3 = makeLightMap(), M4 = makeLightMap();
  for (const y of [160, 190, 220, 250]) for (const pi of [12, -10]) { const e = pose(y, pi); lightLook(M3, shot(low, e), e, TAN_X, TAN_Y, false); }
  const part = lightSolve(M3, makeLight()); assert.ok(part.clear > 0.8 && part.known < 0.45 && part.dir[1] >= 0.78, 'a part of the sky: ' + JSON.stringify([part.clear, part.known, part.dir]));
  for (let k = 0; k < 3; k++) for (const pi of [60, 28, 0, -28, -60]) for (let y = 0; y < 360; y += 30) { const e = pose(y, pi); lightLook(M4, shot(low, e), e, TAN_X, TAN_Y, false); }
  const all = lightSolve(M4, makeLight());
  assert.ok(all.known > 0.8 && all.dir[1] < 0.72 && all.dir[1] >= 0.6 && near(Math.atan2(all.dir[0], -all.dir[2]) / D, 200) < 30, 'after a look all round the sun may stand lower: ' + JSON.stringify([all.known, all.dir]));
  const grey1 = lightSolve(round((a, el) => (el > 3 ? grey(0.9 + 0.25 * Math.sin(el * D)) : grey(0.18)), [22, 0, -18]), makeLight());
  assert.ok(grey1.keyK < 0.8 && grey1.share < 0.2, 'no sun, no strong key: ' + grey1.keyK);
  assert.ok(castDark(o.share, o.dir[1]) > castDark(0.25, 0.7) && castDark(grey1.share, 0.7) < 0.2, 'and so the shadow on the floor is dark in the sun, faint under the grey sky');
});
test('lightView: the camera looks at the window and shows the room dark, so what stands in the room is darker; elsewhere it is not', () => {
  const M = round(room(90));
  assert.ok(lightView(M, pose(90, 5), TAN_X, TAN_Y) < 0.75); assert.ok(Math.abs(lightView(M, pose(270, 0), TAN_X, TAN_Y) - 1) < 0.25);
  assert.equal(lightView(makeLightMap(), pose(0, 0), TAN_X, TAN_Y), 1, 'nothing known: nothing changed');
});
test('the cells of the reflection map: mean 1, white counted in but capped, unseen cells unknown; the atlas keeps them, sharp to dull', () => {
  const M = round(room(90)), cells = new Float32Array(RL.W * RL.H * 4), rest = [0, 0, 0]; lightCells(M, cells, rest);
  let hi = 0, seen = 0, blind = 0; for (let i = 0; i < RL.W * RL.H; i++) { hi = Math.max(hi, cells[i * 4 + 1]); if (cells[i * 4 + 3] > 0.5) seen++; else if (cells[i * 4 + 3] === 0) blind++; }
  assert.ok(hi > 4 && hi <= 10.5, 'the window: ' + hi); assert.ok(seen > 100 && blind > 100, seen + ' seen, ' + blind + ' not (straight up and down)');
  assert.ok(rest[1] > 0.2 && rest[1] <= 1, 'what was not seen is taken as the mean of what the camera showed: ' + rest);
  const bytes = lightAtlas(cells, new Uint8Array(ATLAS.w * ATLAS.h * 4)), at = (level, c, r) => { const o = ((level ? 16 + 8 * (level - 1) + r : r) * ATLAS.w + c) * 4; return [atlasValue(bytes[o + 1]), bytes[o + 3] / 255]; };
  const win = Math.floor((90 / 360 + 0.5) * 32), opp = Math.floor((-90 / 360 + 0.5) * 32);
  assert.ok(Math.abs(at(0, win, 8)[0] / cells[(8 * 32 + win) * 4 + 1] - 1) < 0.03, 'sharp: as it is'); assert.ok(at(0, win, 8)[0] > 5 * at(0, opp, 8)[0]);
  const a = at(5, win >> 1, 4)[0], b = at(5, opp >> 1, 4)[0]; assert.ok(a > b * 1.15 && a < b * 4, 'dull: the window side is still the brighter one, softly: ' + a.toFixed(2) + ' / ' + b.toFixed(2));
  assert.ok(at(0, 0, 0)[1] === 0 && at(5, 0, 0)[1] > 0.02 && at(5, 0, 0)[1] < 0.6, 'straight down nothing was seen: the fixed room picture shows there');
  const flat = new Float32Array(RL.W * RL.H * 4).fill(1), fb = lightAtlas(flat, new Uint8Array(ATLAS.w * ATLAS.h * 4));
  for (let l = 1; l <= 5; l++) for (const r of [0, 4, 7]) assert.ok(Math.abs(atlasValue(fb[((16 + 8 * (l - 1) + r) * ATLAS.w + 3) * 4]) - 1) < 0.03, 'blurring an even place changes nothing');
});
test('old looks count less with every new one, and a new look at the same spot takes over half of it', () => {
  const M = round(room(90)), i = 8 * 32 + 16, w = M.w[i], was = M.hdr[i * 3 + 1];
  for (let k = 0; k < 40; k++) { const e = pose(180, 0); lightLook(M, shot(room(90), e), e, TAN_X, TAN_Y, false); }
  assert.ok(M.w[i] < w * 0.8 && M.w[i] > 0.3, w + ' -> ' + M.w[i]);
  const e = pose(0, 0); lightLook(M, shot((a, el) => (near(a, 5) < 9 && Math.abs(el - 5) < 9 ? grey(0.6) : room(90)(a, el)), e), e, TAN_X, TAN_Y, false);      // a lamp went on in a corner of the view
  assert.ok(M.hdr[i * 3 + 1] > was * 1.5 && M.hdr[i * 3 + 1] < was * 2.6, 'three times as bright now: half way there');
});

test('the 3D view was taken away and came back: the reflection map is another texture (who holds the old one can tell that it is gone) and is painted whole again', () => {
  // three.js as far as the map needs it, and a renderer that only counts
  const V = class { set(...a) { this.v = a; return this; } }, O = class { constructor(...a) { this.args = a; } add() {} };
  let made = 0, gone = 0; const drawn = [];
  const T = { NearestFilter: 1, UnsignedByteType: 2, RGBEFormat: 3, RGBEEncoding: 4, RGBAFormat: 5, CubeUVReflectionMapping: 306, Vector2: class { constructor(x, y) { this.x = x; this.y = y; } }, Vector3: V, Vector4: V,
    DataTexture: O, ShaderMaterial: class { constructor(o) { Object.assign(this, o); } }, Scene: O, OrthographicCamera: O, Mesh: O, PlaneGeometry: O,
    WebGLRenderTarget: class { constructor() { this.id = ++made; this.texture = {}; this.viewport = new V(); this.scissor = new V(); } dispose() { gone++; } } };
  let target = null; const renderer = { autoClear: true, getRenderTarget: () => target, setRenderTarget(t) { target = t; }, render() { drawn.push(target.id); } };
  const env = makeLightEnv(T, renderer, 0.5), first = env.texture;
  assert.equal(first.mapping, 306); env.setPrior({}); const whole = drawn.length; assert.ok(whole >= 12 && drawn.every((id) => id === 1), 'painted whole at the start: ' + whole); assert.equal(env.texture, first, 'the same texture while nothing is lost');
  env.renew(); assert.notEqual(env.texture, first); assert.equal(env.texture.mapping, 306); assert.equal(gone, 1, 'the old one is given back');
  env.setPrior({}); assert.equal(drawn.length, 2 * whole); assert.ok(drawn.slice(whole).every((id) => id === 2), 'all of it into the new one'); assert.equal(target, null, 'and the renderer draws to the screen again');
});

test('glare: how much brighter than the place it is behind somebody, and in what colour; it comes and goes over about a second', () => {
  const world = (a, el) => (near(a, 90) < 45 ? [1.2, 1.0, 0.7] : grey(0.15)), M = round(world, [20, 0, -20]), col = [1, 1, 1], at = (az, el = 0) => glareAt(M, Math.sin(az * D) * Math.cos(el * D), Math.sin(el * D), -Math.cos(az * D) * Math.cos(el * D), col);
  lightSolve(M, makeLight()); assert.equal(at(90), 0, 'not in one frame');
  for (let t = 0; t < 1; t += 1 / 60) glareStep(M, 1 / 60); const half = at(90); assert.ok(half > 0.4 && half < 0.8, 'after a second: ' + half);
  for (let t = 0; t < 5; t += 1 / 60) glareStep(M, 1 / 60);
  assert.ok(at(90) > 0.7 && at(80, 10) > 0.7, `towards the bright quarter: ${at(90).toFixed(2)}`); assert.ok(col[0] > 1.05 && col[2] < 0.95, 'its colour: ' + col); assert.ok(Math.abs(0.2126 * col[0] + 0.7152 * col[1] + 0.0722 * col[2] - 1) < 0.05, 'a colour, not a brightness');
  for (const az of [180, 230, 270, 0]) assert.ok(at(az) < 0.1, `away from it, ${az}: ${at(az).toFixed(2)}`);
  assert.equal(glareAt(M, 0, 0, 0, col), 0); assert.ok(Math.abs(glareAt(M, 5, 0, 0, col) - at(90)) < 1e-6, 'any length will do'); clearLightMap(M); assert.equal(at(90), 0, 'a new place');
  const even = round(() => grey(0.2)); lightSolve(even, makeLight()); for (let i = 0; i < 300; i++) glareStep(even, 1 / 60); for (let az = 0; az < 360; az += 15) assert.ok(glareAt(even, Math.sin(az * D), 0, -Math.cos(az * D), col) < 0.05, 'an even room has none');
});
test('sunDir: where the sun stands, against the almanac', () => {
  // the worked example of NREL's solar position algorithm (Reda and Andreas, TP-560-34302), and two sums of the Astronomical Almanac's formula
  for (const [lat, lon, when, az, el] of [[39.742476, -105.1786, '2003-10-17T19:30:30Z', 194.34, 39.87], [-33.87, 151.21, '2026-01-15T05:30:00Z', 271.99, 43.17], [52, 13.4, '2026-06-21T05:00:00Z', 73.56, 17.06]]) {
    const d = sunDir(lat, lon, Date.parse(when)), a = az * D, e = el * D, dot = d[0] * Math.sin(a) * Math.cos(e) + d[1] * Math.sin(e) - d[2] * Math.cos(a) * Math.cos(e);
    assert.ok(Math.acos(Math.min(1, dot)) / D < 1, `${when}: ${near(Math.atan2(d[0], -d[2]) / D, az).toFixed(2)} and ${(Math.asin(d[1]) / D - el).toFixed(2)} degrees out`); assert.ok(Math.abs(Math.hypot(...d) - 1) < 1e-9);
  }
  assert.ok(sunDir(51.5, 0, Date.parse('2026-12-25T23:00:00Z'))[1] < 0, 'at night it is below the ground');
});
test('the key outdoors: the sun where it stands, if the player has given his position and the compass vouches; else a guess that is held', () => {
  const noon = Date.parse('2026-12-25T12:00:00Z'), day = () => Object.assign(makeLight(), { sky: 1, clear: 1, dir: [0.6, 0.8, 0], aim: 0.7, sure: 0.9, known: 0.3 }), fix = { lat: 51.5, lon: 0, acc: 20 }, bearing = (d) => Math.atan2(d[0], -d[2]) / D;
  for (const pose of [{ fix, heading: 40 }, { fix: null, last: fix, heading: 0 }]) { const H = makeKeyHold(), to = day(), d = keyWant(H, to, pose, noon, 1 / 60); assert.ok(near(bearing(d), 180) < 1 && Math.asin(d[1]) / D < 16 && to.aim === 1, JSON.stringify(d)); }
  // what it needs and does not have: no position, no north, no sun in the sky, clouds, indoors
  for (const [pose, o] of [[{ fix: null, last: null, heading: 40 }, {}], [{ fix, heading: null }, {}], [null, {}], [{ fix, heading: 40 }, { clear: 0.2 }], [{ fix, heading: 40 }, { sky: 0, clear: 0 }]]) { const to = Object.assign(day(), o); assert.deepEqual(Array.from(keyWant(makeKeyHold(), to, pose, noon, 1 / 60)), [0.6, 0.8, 0]); assert.equal(to.aim, 0.7); }
  assert.deepEqual(Array.from(keyWant(makeKeyHold(), day(), { fix, heading: 40 }, noon + 11 * 36e5, 1 / 60)), [0.6, 0.8, 0], 'the sun is down: the bright evening sky');
  // the compass falls silent for a while: the sun stays where it was
  const H = makeKeyHold(); keyWant(H, day(), { fix, heading: 40 }, noon, 1 / 60); assert.ok(near(bearing(keyWant(H, day(), { fix, heading: null }, noon + 1e4, 1 / 60)), 180) < 1);
  // once it is known it stays: behind a house or a wall of leaves the sphere sees less blue, and the shadows must not swing to a guess and back; only a good while under a roof ends it
  const S = makeKeyHold(), step = (o, sec, pose = { fix, heading: 40 }, at = noon) => { let d; for (let t = 0; t < sec; t += 0.1) { const to = Object.assign(day(), o); d = keyWant(S, to, pose, at, 0.1); assert.equal(to.aim, d === to.dir ? 0.7 : 1); } return Array.from(d); };
  const sun = step({}, 1); assert.deepEqual(step({ clear: 0.3 }, 60), sun, 'less blue in sight'); assert.deepEqual(step({ sky: 0.2, clear: 0 }, 10), sun, 'ten seconds close to a wall'); assert.deepEqual(step({ clear: 0.1 }, 1), sun);
  assert.deepEqual(step({ sky: 0, clear: 0 }, 30), [0.6, 0.8, 0], 'indoors'); assert.deepEqual(step({ clear: 0.2 }, 5), [0.6, 0.8, 0], 'and out again under clouds: from the picture');
  // at night it is worked out once in half a minute too, not in every frame
  const N = makeKeyHold(); for (let i = 0; i < 600; i++) keyWant(N, day(), { fix, heading: 40 }, noon + 11 * 36e5 + i * 16, 1 / 60); assert.ok(N.at === noon + 11 * 36e5, 'worked out once: ' + N.at);
  // a guess is held: another one a little beside it changes nothing, one far off only after five seconds
  const G = makeKeyHold(), from = (az) => Object.assign(day(), { dir: [Math.sin(az * D) * 0.6, 0.8, -Math.cos(az * D) * 0.6] }), run = (az, sec) => { let d; for (let t = 0; t < sec; t += 0.1) d = keyWant(G, from(az), null, noon, 0.1); return bearing(d); };
  keyWant(G, Object.assign(from(300), { known: 0.08 }), null, noon, 0.1);      // the first look: no guess yet
  assert.ok(near(run(90, 1), 90) < 1); assert.ok(near(run(140, 20), 90) < 1, '50 degrees beside it'); assert.ok(near(run(200, 3), 90) < 1, 'far off, three seconds'); run(100, 1); assert.ok(near(run(200, 4), 90) < 1, 'and four more, with a break'); assert.ok(near(run(200, 2), 200) < 1, 'six in a row');
  assert.ok(near(bearing(keyWant(G, Object.assign(from(230), { known: 0.42 }), null, noon, 0.1)), 230) < 1, 'more of the place was seen since: a better guess, taken at once (the lamp itself turns slowly)'); assert.ok(near(run(200, 20), 230) < 1);
});
test('the side the sun is on is read from the sky alone: a sunlit wall opposite it does not count', () => {
  // the sun behind me at 200 degrees, its wall before me: white plaster in full sun, brighter than the sky above it
  const place = (a, el) => (el > 30 || (el > 3 && near(a, 20) > 40) ? [0.25, 0.4, 0.75].map((v) => v * (1 + 0.6 * Math.cos((a - 200) * D))) : el > -4 && near(a, 20) < 40 ? [1.5, 1.45, 1.3] : [0.2, 0.19, 0.17]), M = round(place, [12, -10]);
  const o = lightSolve(M, makeLight()), got = Math.atan2(o.dir[0], -o.dir[2]) / D; assert.ok(o.clear > 0.6, 'clear ' + o.clear); assert.ok(near(got, 200) < 45, `the sun at 200, found at ${((got + 360) % 360).toFixed(0)}`);
});
