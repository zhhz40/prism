// Two phones that see each other share one map (SPEC 13.25): the sums of src/client/pair.js, with no game round them.
// node --test test/unit/pair.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { makePair } from '../../src/client/pair.js';

const D = Math.PI / 180, near = (a, b, e, m) => assert.ok(Math.abs(a - b) <= e, `${m || ''} ${a} is not ${b}`), ang = (a, b) => Math.abs(((a - b + 540) % 360 + 360) % 360 - 180);
const head = (x, z) => Math.atan2(x, -z) / D;
function rng(seed) { let r = seed; const one = () => (r = (r * 16807) % 2147483647) / 2147483647; return { one, gauss: () => Math.sqrt(-2 * Math.log(one() + 1e-12)) * Math.cos(2 * Math.PI * one()) }; }

test('one look from each side gives the turn between the two gyros', () => {
  const p = makePair(); p.look(30, 5); assert.equal(p.where().turn, null); assert.equal(p.seen(30 + 180 - 77, 5), true); near(ang(p.where().turn, 77), 0, 0.01); assert.ok(p.where().turnOff < 3.5);
});
test('his steps, told in his degrees, land in my map', () => {
  const p = makePair(), turn = 77; p.look(30, 5); p.seen(210 - turn, 5); let x = 5 * Math.sin(30 * D), z = -5 * Math.cos(30 * D);
  for (let i = 0; i < 30; i++) { const h = 100; p.his(0.1 * Math.sin((h - turn) * D), -0.1 * Math.cos((h - turn) * D), 0.01); x += 0.1 * Math.sin(h * D); z -= 0.1 * Math.cos(h * D); }
  near(p.where().x, x, 0.02); near(p.where().z, z, 0.02);
});
test('he walks behind my back and sees me: I know where he is without seeing him', () => {
  const p = makePair(), turn = -140; p.look(0, 6); p.seen(180 - turn, 6); p.tick(8, 0.8); const x = 4, z = 3; p.seen(head(-x, -z) - turn, Math.hypot(x, z));
  assert.ok(Math.hypot(p.where().x - x, p.where().z - z) < 1.2, JSON.stringify(p.where()));
});
test('as long as the turn is not known his steps only make the place less sure', () => { const p = makePair(); p.look(0, 5); const a = { ...p.where() }; p.his(2, 0); near(p.where().x, a.x, 1e-9); assert.ok(p.where().off > a.off + 0.5); });
test('somebody else in the picture is not believed, unless three looks say so', () => {
  const p = makePair(); for (let i = 0; i < 5; i++) { p.tick(0.2); p.look(10, 6); }
  assert.equal(p.look(80, 3), false); assert.equal(p.look(80, 3), false); near(p.where().yaw, 10, 1); assert.equal(p.look(80, 3), true); near(p.where().yaw, 80, 1);
});
test('misfit tells two friends apart once the turn is known', () => { const p = makePair(), turn = 50; for (let i = 0; i < 3; i++) { p.look(30, 6); p.seen(210 - turn, 6); } assert.ok(p.misfit(210 - turn, 6, true) < 1); assert.ok(p.misfit(210 - turn + 14, 6, true) > 9); assert.ok(p.misfit(30, 6) < 1); assert.ok(p.misfit(44, 6) > 9); });

test('the turn is known and I have never had him in my picture, or not for a long time: being seen by him places him', () => {
  const p = makePair(), turn = 20; p.look(0, 6); p.seen(180 - turn, 6); p.tick(60, 2, 8);
  assert.ok(p.where().aside > 30, 'lost'); assert.equal(p.seen(head(-5, 0) - turn, 5), true); near(ang(p.where().yaw, 90), 0, 3); near(p.where().dist, 5, 0.8); assert.ok(p.where().aside < 8);
});
test('being seen by him a hundred times says where he is, and nothing new about the turn: that is known no better than by the looks from both sides', () => {
  const p = makePair(), turn = 20; p.look(0, 6); p.seen(180 - turn, 6); const was = p.where().turnOff; p.tick(60, 2, 8); const then = p.where().turnOff; for (let i = 0; i < 100; i++) p.seen(head(-5, 0) - turn, 5);
  assert.ok(p.where().turnOff > then - 0.3, p.where().turnOff + ' after, ' + then + ' before, ' + was + ' at the start'); assert.ok(p.where().aside >= p.where().turnOff - 0.5, 'and he is no surer than that');
});
test('a turn that is wrong is thrown out by three looks that do not fit, and the next looks find the right one', () => {
  const p = makePair(); p.look(0, 5); p.seen(180 - 70, 5); near(p.where().turn, 70, 0.1);                      // it was somebody else who saw me there: the real turn is 10
  let n = 0; for (; n < 9 && p.where().turn !== null && ang(p.where().turn, 70) < 5; n++) { p.tick(0.2, 0.3); p.look(0, 5); p.seen(180 - 10, 5); } assert.ok(n <= 3, n + ' looks');
  for (let i = 0; i < 2; i++) { p.tick(0.2, 0.3); p.look(0, 5); p.seen(180 - 10, 5); } near(ang(p.where().turn, 10), 0, 1);
});
test('he has gone elsewhere and sees me from there: three looks and I believe the place, not that the turn is wrong', () => {
  const p = makePair(), turn = 20; p.look(0, 5); p.seen(180 - turn, 5); p.tick(6, 0.1); let n = 0; while (n < 9 && ang(p.where().yaw, 90) > 10) { p.tick(0.2, 0.1); p.seen(head(-5, 0) - turn, 5); n++; }
  assert.ok(n <= 3, n + ' looks'); near(ang(p.where().turn, turn), 0, 3);
});
test('a look that is half a second old is laid on the place he had then', () => {
  const p = makePair(), turn = 33; p.look(0, 4); const then = { x: p.where().x, z: p.where().z }; p.tick(0.5, 1); p.look(20, 4.2); const w = p.where();
  p.seen(180 - turn, 4, 1.5, 0.14, then.x - w.x, then.z - w.z); near(ang(p.where().turn, turn), 0, 0.5); near(ang(p.where().yaw, 20), 0, 2, 'and he stays where he is now');
});
test('his gyro has started again: the turn goes, the place stays', () => { const p = makePair(); p.look(10, 5); p.seen(120, 5); p.loose(); assert.equal(p.where().turn, null); near(p.where().yaw, 10, 0.5); p.seen(10, 5); near(ang(p.where().turn, 180), 0, 0.5); });
test('the turn between the two phones after one mutual look: within 3 degrees in the middle, with the errors a finder makes', () => {
  const r = rng(11), one = [], sec = []; let good = 0;
  for (let n = 0; n < 400; n++) { const p = makePair(), turn = r.one() * 360, m = 3 + r.one() * 7, a = r.gauss() * 0.7, b = r.gauss() * 0.7, f = 1 + 0.08 * r.gauss(), g = 1 + 0.08 * r.gauss();
    for (let i = 0; i < 5; i++) { p.tick(0.2, 0.3); p.look(40 + a + r.gauss() * 1.3, m * f * (1 + 0.08 * r.gauss())); p.seen(220 - turn + b + r.gauss() * 1.3, m * g * (1 + 0.08 * r.gauss())); const e = ang(p.where().turn, turn); if (!i) one.push(e); if (i === 4) { sec.push(e); if (e < p.where().turnOff) good++; } } }
  const mid = (l) => l.sort((x, y) => x - y)[l.length >> 1]; assert.ok(mid(one) < 2, 'one look ' + mid(one)); assert.ok(mid(sec) < 1.2, 'a second ' + mid(sec)); assert.ok(one[360] < 4.5, 'the worst tenth ' + one[360]); assert.ok(good > 400 * 0.6, 'and it says so itself: ' + good);
});
test('the errors stay a proper matrix over ten minutes of everything at once', () => {
  const p = makePair(), r = rng(7), rnd = () => r.one() - 0.5; p.look(0, 5); p.seen(180, 5);
  for (let i = 0; i < 6000; i++) { p.tick(0.1); p.mine(rnd() * 0.2, rnd() * 0.2); p.his(rnd() * 0.2, rnd() * 0.2); if (i % 9 === 0) { const w = p.where(); p.look(w.yaw + rnd() * 4, w.dist * (1 + rnd() * 0.2)); } if (i % 11 === 0) { const w = p.where(); p.seen(w.yaw + 180 - (w.turn || 0) + rnd() * 4, w.dist * (1 + rnd() * 0.2)); }
    const w = p.where(); assert.ok(Number.isFinite(w.off) && w.off >= 0 && w.off < 9 && Number.isFinite(w.aside) && w.turnOff >= 0, JSON.stringify(w)); }
});
