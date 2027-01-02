// Who is in my sights (SPEC 11.2.1): which cut of the picture to look at for somebody near or far, how much the crosshair
// forgives, and where a person seen a moment ago is in the picture now.
import test from 'node:test';
import assert from 'node:assert/strict';
import { CUTS, reachOf, fits, better, rayOut, rayIn, offOf, expect, company, counts, looksTo, partOf, holds, SLACK, FAINT, MISFIT, matchOf, together } from '../../src/client/sights.js';
import { DEG, dirFrom } from '../../src/core/util.js';

const F = 960 / Math.tan(33 * DEG), WHOLE = 887;               // a 1080p camera, 66 degrees across, on a wide phone
const near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, (m || '') + ' ' + a + ' ~ ' + b);
const pose = (yaw, pitch, roll) => ({ yaw, pitch, roll });

test('cuts: the whole height first, each next one tighter, the last one for people a hundred metres away', () => {
  assert.equal(CUTS[0], 1);
  for (let i = 1; i < CUTS.length; i++) assert.ok(CUTS[i] < CUTS[i - 1]);
  assert.ok(reachOf(CUTS[0] * WHOLE, F) < 40, 'the whole height does not show a person further than that well enough');
  assert.ok(reachOf(CUTS[CUTS.length - 1] * WHOLE, F) > 100);
  assert.ok(reachOf(CUTS[CUTS.length - 1] * WHOLE, F * 4) > 400, 'a lens that magnifies reaches further with the same cut');
});

test('fits: the cuts that suit somebody between two distances; not known = all of them', () => {
  const out = [0, 0], at = (a, b) => { fits(a, b, F, WHOLE, out); return out.slice(); }, last = CUTS.length - 1;
  assert.deepEqual(at(0, 0), [0, last], 'nobody knows where they are: every cut');
  assert.deepEqual(at(0, 6)[0], 0, 'a few metres away: the whole height');
  assert.ok(at(0, 6)[1] < last, '... and the tightest cut would show a sleeve');
  assert.deepEqual(at(80, 120), [last, last], 'a hundred metres away: the tightest one');
  const mid = at(30, 45); assert.ok(mid[0] > 0, 'forty metres away: not the whole height ' + mid); assert.equal(at(5, 20)[1], 0, 'nobody further than twenty metres: the tight cut has nothing to tell');
  // nobody falls between two cuts: whoever a cut is left out for is shown well by the one that is taken
  for (let d = 3; d < 160; d++) { const [a, b] = at(d, d), h = 1.7 * F / d; let fine = false; for (let i = a; i <= b; i++) if (counts(i, { x: 0.45, y: 0.5 - h / WHOLE / CUTS[i] / 2, w: 0.1, h: h / WHOLE / CUTS[i], score: 0.4 }, d, d, d) === 2 && h > 0.08 * WHOLE * CUTS[i]) fine = true; assert.ok(fine, d + ' m'); }
  for (let d = 1; d < 160; d++) { const [a, b] = at(d, d); assert.ok(a >= 0 && a <= b && b <= last, d + ' m: ' + a + '..' + b); }
});

test('better: after a sighting the next look takes the cut that shows this person best', () => {
  const last = CUTS.length - 1, px = (d) => 1.7 * F / d;
  assert.equal(better(0, px(70), WHOLE, false), last, 'small in the whole height: the tightest cut');
  assert.equal(better(last, px(90), WHOLE, false), last);
  assert.equal(better(last, CUTS[last] * WHOLE * 0.9, WHOLE, true), last - 1, 'cut off at the edge: one wider');
  assert.equal(better(0, px(3), WHOLE, false), 0, 'three metres away: the whole height');
  assert.equal(better(0, px(1), WHOLE, true), 0, 'there is nothing wider than the whole height');
});

test('counts: 2 = a person, 1 = only if a second look shows the same, 0 = nobody', () => {
  const b = (x, y, w, h, score) => ({ x, y, w, h, score }), far = CUTS.length - 1, c = (i, box, m = 0, near = 0, far_ = 0) => counts(i, box, m, near, far_);
  assert.equal(c(0, b(0, 0, 1, 1, 0.33)), 2, "somebody at arm's length fills the picture"); assert.equal(c(0, b(0.4, 0.3, 0.1, 0.4, 0.33)), 2); assert.equal(c(0, b(0.4, 0.3, 0.1, 0.4, 0.05)), 0, 'too unsure');
  assert.equal(c(0, b(0.2, 0.1, 0.5, 0.9, 0.16)), 1, 'legs right in front of me: look again'); assert.equal(c(0, b(0.2, 0.1, 0.5, 0.9, 0.13)), 0, 'a dog that fills the picture scores that'); assert.equal(c(0, b(0.4, 0.3, 0.1, 0.4, 0.27)), 1, 'somebody eight metres away is found surely: no need to believe less'); assert.equal(c(0, b(0.4, 0.4, 0.06, 0.15, 0.14)), 0, 'something small in the whole height is no better for being faint');
  assert.equal(c(far, b(0.45, 0.4, 0.06, 0.15, 0.22)), 2, 'small and upright'); assert.equal(c(far, b(0.3, 0.45, 0.2, 0.15, 0.4)), 2, 'both arms out');
  for (const [x, y, name] of [[0, 0.4, 'left'], [0.72, 0.4, 'right'], [0.4, 0.62, 'bottom'], [0.4, 0, 'top']]) assert.equal(c(far, b(x, y, 0.28, 0.38, 0.6)), 0, 'cut off at the ' + name + ': whoever belongs in the tight cut is wholly in it');
  assert.equal(c(far, b(0.4, 0.1, 0.25, 0.8, 0.6)), 0, 'so tall: the wider cut shows them better');
  assert.equal(c(far, b(0.02, 0.1, 0.95, 0.88, 0.6)), 0, 'a wall'); assert.equal(c(far, b(0.3, 0, 0.4, 0.9, 0.6)), 0, 'legs only: for the wider cut'); assert.equal(c(far, b(0.1, 0.5, 0.45, 0.2, 0.6)), 0, 'a roof, a car');
  const tall = b(0.4, 0.2, 0.2, 0.7, 0.3); assert.equal(counts(0, tall, 100, 85, 110, 0), 2); assert.equal(counts(0, tall, 100, 85, 110, 1), 0, 'in the dark noise scores that'); tall.score = 0.33; assert.equal(counts(0, tall, 100, 85, 110, 1), 2);
  // the tight cut: a wall in the dark shows next to nothing there, so it takes only a little more than by day
  for (const dark of [1, 2]) { const t = (score, m = 100, near = 85, far_ = 110, w = 0.1) => counts(far, b(0.45, 0.35, w, 0.25, score), m, near, far_, dark); assert.deepEqual([t(0.17), t(0.14), t(0.12)], [2, 1, 0], 'as large as GPS says'); assert.deepEqual([t(0.21, 100, 0, 0), t(0.14, 100, 0, 0), t(0.12, 100, 0, 0)], [2, 1, 0], 'nothing known'); assert.equal(t(0.3, 25, 50, 70), 0, 'GPS knows better'); assert.equal(t(0.14, 100, 85, 110, 0.2), 0, 'as wide as it is tall'); }
  // GPS knows where they are: a faint one of just that size may be them, one of another size is not
  const faint = b(0.45, 0.4, 0.06, 0.15, 0.07);
  assert.equal(c(far, faint, 100), 0, 'not known'); assert.equal(c(far, faint, 100, 85, 110), 1); assert.equal(c(far, b(0.45, 0.4, 0.06, 0.15, 0.045), 100, 85, 110), 0, 'too faint even there: bushes score that'); assert.equal(c(far, faint, 100, 20, 40), 0); assert.equal(c(far, faint, 30, 85, 110), 0); assert.equal(c(far, b(0.45, 0.4, 0.15, 0.15, 0.07), 100, 85, 110), 0, 'nor one as wide as it is tall');
  assert.equal(c(far, b(0.45, 0.4, 0.06, 0.15, 0.25), 25, 50, 70), 0, 'GPS knows better: it takes more to say otherwise'); assert.equal(c(far, b(0.45, 0.4, 0.06, 0.15, 0.4), 25, 50, 70), 2);
  for (const i of [0, far]) {
    const all = b(0.45, 0.4, 0.06, 0.15, 0.9), part = b(0.45, 0.4, 0.1125, 0.15, 0.9), head = b(0.45, 0.4, 0.16, 0.15, 0.9);
    assert.equal(c(i, all, 33, 0, 20), 0, 'all of somebody, and much further away than any opponent can be: a stranger'); assert.equal(c(i, all, 31, 0, 20), 2); assert.equal(c(i, all, 90), 2, 'nobody knows how far they are');
    assert.equal(c(i, part, 78, 0, 20), 2, 'head and shoulders over a wall look that far'); assert.equal(c(i, part, 82, 0, 20), 0); assert.equal(c(i, head, 125, 0, 20), 2, 'nothing but a head'); assert.equal(c(i, head, 145, 0, 20), 0);
  }
  // a head over a sofa looks far away whatever GPS says: its size says nothing against it
  const head = (score, w = 0.17) => b(0.45, 0.42, w, 0.16, score);
  assert.equal(c(far, head(0.22), 85, 3, 25), 2); assert.equal(c(far, head(0.13), 85, 3, 25), 1); assert.equal(c(far, head(0.08), 85, 3, 25), 0); assert.equal(c(far, head(0.22, 0.09), 60, 3, 25), 0, 'three quarters of somebody: a walker may look like that'); assert.equal(c(far, head(0.22), 20, 60, 80), 0, 'somebody too near to be them');
  assert.ok(c(far, b(0.45, 0.4, 0.06, 0.15, 0.15), 100, 85, 110) === 2 && c(far, b(0.45, 0.4, 0.06, 0.15, 0.15), 100) < 2, 'a clearer one at once, if GPS agrees');
  for (let i = 0; i < CUTS.length; i++) for (let v = 0; v <= 1; v += 0.01) assert.ok(v >= FAINT || c(i, b(0.4, 0.3, 0.3, 0.5, v), 100, 85, 110) === 0, 'FAINT is where the detector itself stops');
});

test('counts: in the dark, in a picture made of several, whatever is wide and as tall as the picture must be surer: a dark wall looks like that', () => {
  const c = (w, h, score) => counts(0, { x: 0.5 - w / 2, y: 0.5 - h / 2, w, h, score }, 2, 0, 0, 2);
  for (const [w, h] of [[0.3, 0.7], [0.3, 0.95], [0.5, 0.95], [0.7, 0.6]]) assert.deepEqual([c(w, h, 0.33), c(w, h, 0.24), c(w, h, 0.2)], [2, 1, 0], w + ' x ' + h);
  for (const [w, h] of [[0.6, 0.9], [0.75, 0.95], [0.97, 0.98]]) assert.deepEqual([c(w, h, 0.42), c(w, h, 0.36), c(w, h, 0.3)], [2, 1, 0], w + ' x ' + h);
});
test('counts: next to black (3), where the lifted picture is a few shades of grey, any shape must be that sure', () => {
  const c = (w, h, score, dark) => counts(0, { x: 0.5 - w / 2, y: 0.5 - h / 2, w, h, score }, 2, 0, 0, dark);
  for (const [w, h] of [[0.3, 0.7], [0.5, 0.5], [0.97, 0.98]]) assert.deepEqual([c(w, h, 0.42, 3), c(w, h, 0.36, 3), c(w, h, 0.3, 3)], [2, 1, 0], w + ' x ' + h);
  assert.equal(counts(1, { x: 0.45, y: 0.35, w: 0.1, h: 0.25, score: 0.17 }, 10, 5, 15, 3), counts(1, { x: 0.45, y: 0.35, w: 0.1, h: 0.25, score: 0.17 }, 10, 5, 15, 2), 'the tight cut as in the dark');
});
test('looksTo: how far away somebody can look who is at most so many metres away', () => {
  near(looksTo(30, 0), 48, 1e-9); near(looksTo(30, partOf(0.4)), 48, 1e-9, 'a whole person'); near(looksTo(30, partOf(0.75)), 120, 1e-9, 'head and shoulders');
  assert.ok(looksTo(20, partOf(1.07)) > 125, 'a head over a sofa, fourteen metres away, looks eighty to a hundred'); assert.equal(looksTo(20, partOf(3)), looksTo(20, partOf(1.1)), 'and no further than that');
  const waist = looksTo(36, partOf(0.6)); assert.ok(waist > 70 && waist < 110, 'from the waist up: in between ' + waist);
  let last = 64; for (let r = 0; r < 1.6; r += 0.01) { const v = looksTo(40, partOf(r)); assert.ok(v >= last && v - last < 5, 'no step'); last = v; }
  assert.ok(looksTo(5, 0) >= 18, 'three metres away with a GPS that is a little more wrong than it says');
});

test('a direction through the picture and back, whatever way the phone is held', () => {
  const d = [0, 0, 0], q = [0, 0, 0];
  rayOut(pose(0, 0, 0), 0, 0, d); near(d[2], -1, 1e-9, 'north'); near(d[0], 0, 1e-9);
  for (const [y, p] of [[30, 10], [200, -25], [350, 40]]) { const e = dirFrom(y, p); rayOut(pose(y, p, 17), 0, 0, d); for (let i = 0; i < 3; i++) near(d[i], e[i], 1e-9, 'the middle of the picture is where the phone points'); }
  rayOut(pose(0, 0, 0), 0.2, 0.1, d); near(d[0], 0.2, 1e-9, 'right is east when looking north'); near(d[1], 0.1, 1e-9, 'up');
  for (const at of [pose(0, 0, 0), pose(123, 12, -8), pose(271, -30, 40)]) {
    rayOut(at, 0.13, -0.07, d); rayIn(at, d, q); near(q[0], 0.13, 1e-9); near(q[1], -0.07, 1e-9); assert.ok(q[2] > 0);
  }
  rayOut(pose(10, 0, 0), 0, 0, d); rayIn(pose(13, 0, 0), d, q); near(q[0], -Math.tan(3 * DEG), 1e-9, 'the phone turned three degrees right: they are left of the crosshair now');
  rayIn(pose(190, 0, 0), d, q); assert.ok(q[2] < 0, 'behind me');
});

test('roll: the same as the camera the game draws with', () => {
  // engine.js: rotation.set(pitch, -yaw, -roll, 'YXZ'); a phone rolled 90 degrees clockwise has the world's up at its left
  const d = [0, 0, 0]; rayOut(pose(0, 0, 90), -0.5, 0, d); near(d[1], 0.5, 1e-9); near(d[0], 0, 1e-9);
});

test('how much the crosshair forgives is the same angle on the glass at every distance and in every cut', () => {
  near(SLACK * 844, 12, 1e-9, '12 px on a phone 844 px wide, about a degree without a scope');
  // offOf(u, v, halfW, halfH): how far (tangent) the crosshair is outside a box centred at u, v; 0 inside
  assert.equal(offOf(0, 0, 0.01, 0.02), 0);
  for (const h of [0.6, 0.06, 0.006]) near(offOf(h * 0.15 + 0.01, 0, h * 0.15, h / 2), 0.01, 1e-12, 'one centimetre at arm\'s length, whoever it is');
  near(offOf(0.03, 0.05, 0.01, 0.02), Math.hypot(0.02, 0.03), 1e-12, 'over a corner');
});

test('expect: how far away is whoever the phone points at, as far as GPS can tell', () => {
  const me = { x: 0, z: 0 }, out = { near: 0, far: 0 }, foe = (id, x, z, o = {}) => ({ id, x, z, acc: 5, foe: true, alive: true, bot: 0, ...o });
  const at = (heading, list, acc = 6) => { expect(me, acc, heading, new Map(list.map((p) => [p.id, p])), out); return [Math.round(out.near), Math.round(out.far)]; };
  assert.deepEqual(at(0, [foe('a', 0, -100)]), [89, 111], 'a hundred metres, give or take both fixes');
  assert.deepEqual(at(0, [foe('a', 0, -4)]), [0, 15], 'near: nought to fifteen metres');
  assert.deepEqual(at(0, [foe('a', 0, -100), foe('b', 60, 0)]), [89, 111], 'the one the phone points at'); assert.deepEqual(at(90, [foe('a', 0, -100), foe('b', 60, 0)]), [49, 71]);
  assert.deepEqual(at(0, [foe('a', 0, -100), foe('b', 5, -40)]), [29, 111], 'two on one line: both');
  assert.deepEqual(at(180, [foe('a', 0, -100), foe('b', 60, 0)]), [49, 111], 'nobody that way: everybody counts');
  assert.deepEqual(at(null, [foe('a', 0, -100), foe('b', 60, 0)]), [49, 111], 'no compass: everybody counts');
  assert.deepEqual(at(0, [foe('a', 0, -100), foe('b', 0, 0, { acc: null })]), [0, 0], 'one nobody can place: not known');
  assert.deepEqual(at(0, [foe('a', 0, -100)], 0), [0, 0], 'I have no position: not known'); assert.deepEqual(at(0, []), [0, 0]);
  assert.deepEqual(at(0, [foe('a', 0, -100), foe('c', 0, -10, { bot: 2 }), foe('d', 0, -10, { alive: false }), foe('e', 0, -10, { foe: false }), foe('f', 0, -10, { rx: 0, rz: -90 })]), [79, 111], 'bots, friends and people who are out do not count; the smoothed place does');
});

test('company: how many real people there are to find, and how far away they stand where no GPS says it', () => {
  const out = {}, of = (...list) => company(new Map(list.map((p, i) => [i, p])), false, out).folk; assert.equal(company(new Map(), true, out), out, 'one object'); assert.equal(out.usual, 9, 'a Room'); assert.equal(company(new Map(), false, out).usual, 0, 'anywhere else, or with GPS: not known');
  assert.equal(of({ isMe: true }, { bot: 0, foe: true }, { bot: 0, foe: false }, { bot: 2, foe: true }, { bot: 0, foe: true, alive: false }, { bot: 0, foe: true, away: true }), 3, 'opponents and team-mates, whoever is out too; not me, no bots, nobody whose phone has gone');
});

test('who was hit a moment ago is them again while the camera stays on them, or when they come back to about the same place; a step beside them stands somebody else', () => {
  assert.ok(holds(true, 0.1, 0) > 0 && holds(true, 9, 5) > 0, 'never lost: however long'); assert.ok(holds(false, 0.3, 0.2) > 0 && holds(false, 2, 1.8) > 0, 'an arm; a slow walk behind a tree');
  for (const [secs, moved] of [[0.3, 1], [0.6, 1.5], [1, 2], [3, 6]]) assert.ok(holds(false, secs, moved) < -1, `${moved} m in ${secs} s`);
  assert.equal(holds(false, 4, 0), 0); assert.equal(holds(false, 60, 9), 0); assert.equal(holds(false, Infinity, 0), 0, 'never hit');
});

test('a tie between two phones says who it is better than GPS and compass do; a wrong tie alone keeps nobody from being himself', () => {
  const me = { x: 0, z: 0, acc: 8 }, tie = (yaw, dist) => ({ yaw, dist, aside: 3, along: 0.8, dir: null }), ask = (o, h = 0, m = 6) => { const out = [0, 0]; matchOf(me, h, o, m, 0, out, 8); return out; };
  const b = { x: 3, z: -5, acc: 8 }, c = { x: 0, z: -6, acc: 8 }; assert.ok(ask(c)[0] > ask(b)[0], 'GPS alone takes c for him'); b.tie = tie(0, 6); c.tie = tie(35, 6); assert.ok(ask(b)[0] > ask(c)[0] + 3, 'the ties say b');
  const wrong = ask({ x: 0, z: -6, acc: 8, tie: tie(180, 20) }); assert.ok(wrong[1] < MISFIT, 'the misfit is the better one of the two'); assert.ok(wrong[0] > ask(c)[0] - 5 && wrong[0] < ask({ x: 0, z: -6, acc: 8 })[0] - 3);
  const blind = { acc: null, tie: { ...tie(20, 6), dir: 20 } }, out = [0, 0]; matchOf(null, null, blind, 6, 0, out); const near = out[0]; blind.tie.dir = 60; matchOf(null, null, blind, 6, 0, out); assert.ok(near > out[0] + 2, 'without a compass and a fix too');
});

test('a tie and the clothes: sure clothes outweigh a wrong tie, a tie outweighs clothes that are half sure, and where both say the same the name is surer than by either', () => {
  const tie = (yaw, dist) => ({ yaw, dist, aside: 3, along: 0.4, dir: 0 }), dye = (a, b) => Float64Array.from({ length: 8 }, (_, i) => (i === 0 ? a : i === 1 ? b : (1 - a - b) / 6)), out = [0, 0];
  for (const [space, floor, me] of [['room', 25, null], ['yard', 8, { x: 0, z: 0, acc: 6 }]]) for (const d of [2, 4, 8]) {
    const one = (top, t) => ({ x: 0, z: -d, acc: me ? 6 : null, yaw: NaN, top, tie: t }), lead = (b, c, w, all) => { if (all) { together(me, 0, d, 0, [], [[b, c]], floor, w); return b.all - c.all; } matchOf(me, 0, b, d, 0, out, floor, w); const l = out[0]; matchOf(me, 0, c, d, 0, out, floor, w); return l - out[0]; };
    for (const all of [false, true]) {
      const say = `${space}, ${d} m, ${all ? 'together' : 'alone'}: `, here = tie(0, d);
      const a = lead(one(0, null), one(1, here), dye(0.99, 0.004), all); assert.ok(a > 0.6, say + 'the clothes of a roll call say b, a wrong tie c: ' + a.toFixed(1));
      const b = lead(one(0, here), one(1, null), dye(0.1, 0.8), all); assert.ok(b > 0.6, say + 'the tie says b, clothes that are half sure c: ' + b.toFixed(1));
      const c = lead(one(0, tie(120, d)), one(1, null), dye(0.99, 0.004), all); assert.ok(c > 0, say + 'the clothes say b, whom a wrong tie has somewhere else: ' + c.toFixed(1));
      const both = lead(one(0, here), one(1, null), dye(0.99, 0.004), all), t = lead(one(0, here), one(1, null), null, all), w = lead(one(0, null), one(1, null), dye(0.99, 0.004), all); assert.ok(both > Math.max(4, w + 2), `${say}both ${both.toFixed(1)}, the tie ${t.toFixed(1)}, the clothes ${w.toFixed(1)}`);
    }
  }
});

test('shoulders and hips where a body has them: a faint find counts when a second look shows it, in the dark at once; GPS, the edges of the tight cut and a picture with nothing in it say no all the same', () => {
  const b = (score, h = 0.1, w = 0.35 * h, y = 0.45) => ({ x: 0.5 - w / 2, y, w, h, score }), c = (i, box, dark = 0, body = true, m = 20, near = 0, far = 0) => counts(i, box, m, near, far, dark, body);
  assert.equal(c(0, b(0.09)), 1); assert.equal(c(0, b(0.06)), 0, 'so faint by day: people in a picture on the wall'); assert.equal(c(0, b(0.06), 0, true, 20, 12, 30), 1, 'GPS says that somebody is there'); assert.equal(c(0, b(0.09), 0, false), 0); assert.equal(c(0, b(0.33)), 2); assert.equal(c(0, b(0.33), 0, false), 2, 'what the finder is sure of needs nobody');
  for (const dark of [1, 2]) { assert.equal(c(0, b(0.06), dark), 2); assert.equal(c(0, b(0.06), dark, false), 0); assert.equal(c(1, b(0.06, 0.3), dark), 1, 'a few dots in the tight cut: twice'); }
  assert.equal(c(0, b(0.06), 3), 1); assert.equal(c(0, b(0.06), 4), 0, 'next to nothing in the picture');
  assert.equal(c(0, b(0.09), 0, true, 80, 5, 20), 0, 'far behind all of us'); assert.equal(c(1, b(0.09, 0.3)), 1); assert.equal(c(1, b(0.09, 0.3, 0.1, 0.69)), 0, 'cut off'); assert.equal(c(1, b(0.09, 0.3), 0, true, 20, 60, 80), 0, 'GPS has all of us somewhere else');
});

test('five of us and two beside them: to weigh every way of giving out the names makes next to nothing new', () => {
  const list = Array.from({ length: 5 }, (_, i) => ({ x: 3 * i - 6, z: -8 - i, acc: 6, yaw: 180, top: i, tie: null, all: 0 })), next = [{ yaw: 12, m: 9, away: 9, part: 0, dye: null }, { yaw: -14, m: 8, away: 8, part: 0, dye: null }], lists = [list], me = { x: 0, z: 0, acc: 6 }, used = () => process.memoryUsage().heapUsed;
  const round = (n) => { const was = used(); for (let i = 0; i < n; i++) together(me, i % 20, 9.5, 0, next, lists, 4); return used() - was; }; let least = Infinity;
  round(3000); for (let i = 0; i < 12; i++) { const d = round(150); if (d >= 0) least = Math.min(least, d); } assert.ok(least / 150 < 1000, (least / 150).toFixed(0) + ' bytes for one question');
});
