// Where a friend is when he acts (src/client/whereis.js): what the camera has of him, which way his phone pointed when he hit me, GPS, or "not known" (SPEC 13.24). Pure, no browser.
import test from 'node:test';
import assert from 'node:assert/strict';
import { EYE } from '../../src/core/const.js';
import { G } from '../../src/core/state.js';
import { View } from '../../src/core/view.js';
import { DEG, angDiff } from '../../src/core/util.js';
import { Where, turned, SEEN, TOLD } from '../../src/client/whereis.js';
import { metres } from '../../src/client/sights.js';

const GONE = -99;
/** me at the origin with this fix (null: none); the phone knows north unless `north` is false. folk: everybody else. */
function rig({ me = { acc: 5 }, folk = [], space = 'yard', north = true } = {}) {
  G.world = 'ar'; G.phase = 'play'; G.meId = 'me'; G.now = 100; G.set = { ...G.set, world: 'ar', mode: 'ffa', space, hit: 'both' };
  G.self = { x: 0, z: 0, yaw: 0, pitch: 0, alive: true, target: null };
  G.pose = { ok: true, yaw: 0, pitch: 0, roll: 0, heading: north ? 0 : null, fix: me ? { lat: 52, lon: 13, acc: me.acc } : null, acc: me ? me.acc : 999, anchor: !me, camera: true, vision: 'on', seen: false, box: null, found: null, others: [] };
  G.players.clear(); for (const v of [{ id: 'me', isMe: true }, ...folk]) G.players.set(v.id, { bot: 0, alive: true, away: false, adrift: false, x: 0, z: 0, rx: v.x || 0, rz: v.z || 0, ryaw: 0, acc: null, _tagId: -1, _tagAt: GONE, _tagYaw: 0, ...v });
  Where.clear();
}
const at = (id) => G.players.get(id), ask = (id, shot = null) => Where.of(at(id), G.now, shot);
/** Somebody the looks follow: direction, metres, number. */
const track = (id, yaw, away, o = {}) => ({ id, yaw, pitch: -3, away, m: away, part: 0, at: G.now, miss: 0, late: false, who: null, ...o });
const off = (a, b) => Math.abs(angDiff(a, b));

test('the way his phone points, turned round, counts near by; GPS has its say far away', () => {
  const err = 10 * Math.SQRT2 / 1.51;
  assert.ok(off(turned(90, -3, 0, err), 90) < 12, 'at 3 m GPS with 10 m error says the opposite: it is hardly heard');
  assert.ok(off(turned(90, 0, 0, err), 90) < 0.01, 'both at one spot by GPS');
  const far = turned(20, 0, -40, 5 * Math.SQRT2 / 1.51); assert.ok(far > 1 && far < 12, 'at 40 m with a good fix it lies between the two: ' + far);
  for (const said of [0, 90, 180, 270]) assert.ok(off(turned(said, 0.1, -0.1, 30), said) < 1, 'all four sides in a room');
});

test('whoever stands under my dot is where the camera has him, not where GPS has him, and for a second after that', () => {
  rig({ folk: [{ id: 'b', x: 9, z: -8, acc: 10 }] });
  G.self.target = { id: 'b' }; G.pose.seen = true; G.pose.box = { x: 380, y: 60, w: 80, h: 250, yaw: 12, away: 6, m: 6, part: 0, id: 4 };
  Where.see(G.now); let p = ask('b');
  assert.equal(p.sure, SEEN); assert.ok(off(p.yaw, 12) < 0.01 && Math.abs(p.dist - 6) < 0.01, JSON.stringify(p));
  G.self.target = null; G.pose.seen = false; G.pose.box = null; G.now += 0.8; Where.see(G.now);
  assert.equal(ask('b').sure, SEEN, 'I look away: he is still there');
  G.now += 0.4; p = ask('b'); assert.equal(p.sure, TOLD, 'after that he is about there, not where GPS has him, 14 m out at 12 m'); assert.ok(off(p.yaw, 12) < 6, JSON.stringify(p));
  G.now += 60; p = ask('b'); assert.equal(p.sure, 0, 'a minute later nobody knows'); assert.equal(p.yaw, null);
});

test('his number goes on telling where he is when my dot has left him', () => {
  rig({ folk: [{ id: 'b' , _tagId: 4, _tagAt: 98 }, { id: 'c' }], me: null, space: 'room' });
  G.pose.others = [track(4, -30, 3), track(5, 25, 4)]; Where.see(G.now);
  const p = ask('b'); assert.equal(p.sure, SEEN); assert.ok(off(p.yaw, -30) < 0.01);
  assert.equal(ask('c').sure, 0, 'the other one may be anybody');
});

test('one friend in the match and one person in the picture: it is him; of two nobody can say, until he hits me', () => {
  rig({ me: null, folk: [{ id: 'b' }], space: 'room' }); G.pose.others = [track(7, 40, 3)];
  assert.equal(ask('b').sure, SEEN); assert.ok(off(ask('b').yaw, 40) < 0.01);
  rig({ me: null, folk: [{ id: 'b' }, { id: 'c' }], space: 'room' }); G.pose.others = [track(7, -35, 3), track(8, 30, 3)];
  assert.equal(ask('b').sure, 0);
  const p = ask('b', 180 + 30 - 12); assert.equal(p.sure, SEEN, 'his phone pointed the other way round, by 12 degrees'); assert.ok(off(p.yaw, 30) < 0.01);
  const q = ask('c', 180 + 140); assert.equal(q.sure, TOLD, 'nobody in the picture stands there'); assert.ok(off(q.yaw, 140) < 1);
});

test('a camera that has lost him, or has not looked for a while, does not count', () => {
  rig({ me: null, folk: [{ id: 'b' }], space: 'room' });
  for (const o of [{ miss: 1 }, { late: true }, { at: G.now - 1.2 }]) { G.pose.others = [track(7, 40, 3, o)]; assert.equal(ask('b').sure, 0, JSON.stringify(o)); }
  G.pose.others = []; G.pose.found = { yaw: 40, pitch: 0, hw: 4, hh: 16, at: G.now - 0.5, away: 3, m: 3, part: 0, id: 7, miss: 0 }; assert.equal(ask('b').sure, SEEN);
});

test('he hits me from behind: the way is known on all four sides in a room without a fix; he is not in the picture', () => {
  rig({ me: null, folk: [{ id: 'b' }], space: 'room' });
  for (const yaw of [180, 270, 0, 90]) { const p = ask('b', yaw); assert.equal(p.sure, TOLD); assert.ok(off(p.yaw, yaw + 180) < 1, yaw + ' -> ' + p.yaw); assert.ok(p.dist > 2 && p.dist < 8); }
  G.now += 1; assert.ok(off(ask('b').yaw, 270) < 1, 'and for a moment after it: his magazine is heard there too');
  G.now += 3; assert.equal(ask('b').sure, 0);
});

test('the picture shows my friend in front, but the shot came from behind: it was somebody else I see', () => {
  rig({ me: null, folk: [{ id: 'b' }], space: 'room' }); G.pose.others = [track(7, 0, 3)];
  const p = ask('b', 0); assert.equal(p.sure, TOLD); assert.ok(off(p.yaw, 180) < 1);
});

test('a heading that nobody vouches for says nothing, mine or his', () => {
  rig({ me: null, folk: [{ id: 'b' }], space: 'room', north: false }); assert.equal(ask('b', 180).sure, 0); assert.equal(ask('b', 180).yaw, null);
  rig({ me: null, folk: [{ id: 'b', adrift: true }], space: 'room' }); assert.equal(ask('b', 180).sure, 0);
  rig({ me: null, folk: [{ id: 'b', adrift: true }], space: 'room' }); G.pose.others = [track(7, 40, 3)]; assert.equal(ask('b', 180).sure, SEEN, 'the camera needs no north');
});

test('GPS alone counts where its error is small against the distance', () => {
  rig({ folk: [{ id: 'b', x: 40, z: 0, acc: 5 }], space: 'field' }); let p = ask('b'); assert.equal(p.sure, TOLD); assert.ok(off(p.yaw, 90) < 0.01 && Math.abs(p.dist - 40) < 0.1);
  rig({ folk: [{ id: 'b', x: 8, z: 0, acc: 5 }], space: 'field' }); p = ask('b'); assert.equal(p.sure, 0); assert.equal(p.yaw, null); assert.ok(p.dist > 2, 'how far is still a guess for the ear');
  rig({ folk: [{ id: 'b', x: 40, z: 0, acc: null }], space: 'field' }); assert.equal(ask('b').sure, 0, 'nobody knows where he is');
});

test('his flame is at the hands: seven tenths up, a quarter of his width to the side, inside his outline and under the face', () => {
  rig({ me: null, folk: [{ id: 'b' }], space: 'room' }); View.w = 844; View.h = 390;
  // a whole body on the glass, 3 m away: 1.7 m tall, 0.6 m wide; 400 px a unit of tangent
  const g = 400, h = 1.7 / 3 * g, w = 0.6 / 3 * g; G.pose.others = [track(7, 0, 3, { body: { x: 300, y: 120, w, h } })];
  Where.see(G.now, { projectionMatrix: { elements: [g / (View.w / 2)] } });
  const p = ask('b'), q = Where.hand(p, [0, 0, 0]), yaw = Math.atan2(q[0], -q[2]), x = View.w / 2 + Math.tan(yaw) * g, y = View.h / 2 - (q[1] - EYE) / (Math.hypot(q[0], q[2]) * Math.cos(yaw)) * g;
  assert.ok(x > 300 + w * 0.1 && x < 300 + w * 0.4, 'x ' + x + ' of ' + 300 + ' to ' + (300 + w)); assert.ok(y > 120 + h * 0.2 && y < 120 + h * 0.36, 'y ' + y + ' of 120 to ' + (120 + h));
  const f = Where.feet(p, [0, 0, 0]); assert.equal(f[1], 0); assert.ok(Math.abs(Math.hypot(f[0], f[2]) - 2.5) < 0.05, 'half a metre before him');
});

test('only real people in the real world are asked for', () => {
  rig({ folk: [{ id: 'b' }, { id: 'd', bot: 2 }] });
  assert.equal(Where.real(at('b')), true); assert.equal(Where.real(at('d')), false); assert.equal(Where.real(at('me')), false); assert.equal(Where.real(undefined), false);
  G.world = 'sim'; assert.equal(Where.real(at('b')), false); G.world = 'ar';
});

// ---- where he stands between two looks (Where.place): what was seen last corrects what the two phones say
const stand = (id) => Where.place(at(id), G.now), rel = (p) => Math.hypot(p.x - G.self.x, p.z - G.self.z);
/** He is under my dot, `away` metres off in the direction `yaw`. */
const seen = (id, yaw, away) => { G.self.target = { id }; G.pose.seen = true; G.pose.box = { x: 380, y: 60, w: 80, h: 250, yaw, away, m: away, part: 0, id: 4 }; Where.see(G.now); G.self.target = null; G.pose.seen = false; G.pose.box = null; };
const walk = (secs, f) => { for (let i = 0; i < secs * 10; i++) { G.now += 0.1; if (f) f(0.1); Where.see(G.now); } };

test('both phones are 17 m wrong and he stands 8 m off: after one look he is where the look had him, not where GPS has him', () => {
  rig({ me: { acc: 17 }, folk: [{ id: 'b', x: 14, z: 9, acc: 17 }] }); assert.equal(stand('b').sure, 0, 'never seen: nobody knows');
  seen('b', -20, 8); walk(3); const p = stand('b'); assert.equal(p.sure, TOLD); assert.ok(off(p.yaw, -20) < 6 && Math.abs(rel(p) - 8) < 1, JSON.stringify(p));
  assert.equal(ask('b').sure, TOLD); assert.ok(off(ask('b').yaw, -20) < 6, 'his shots, his gun and his magazine too');
  walk(60); assert.equal(stand('b').sure, 0, 'a minute later he may be anywhere');
});

test('phones that are exact: he walks after the look, and his GPS MOVEMENT counts, not its error', () => {
  rig({ me: { acc: 4 }, space: 'field', folk: [{ id: 'b', x: 5, z: -20, acc: 4 }] }); seen('b', 0, 20);            // GPS has him 5 m too far to the right
  walk(8, (dt) => { at('b').rx += 1.5 * dt; }); const p = stand('b'); assert.ok(p.sure > 0);      // 12 m to the right
  assert.ok(Math.abs(p.x - 12) < 2.5 && Math.abs(p.z + 20) < 2.5, 'about 12 m to the right: ' + JSON.stringify(p));
});

test('in a room nobody is placed by GPS, however exact the phone says it is; what was seen holds for a moment', () => {
  rig({ space: 'room', me: { acc: 5 }, folk: [{ id: 'b', x: 3, z: -3, acc: 5 }] }); assert.equal(stand('b').sure, 0);
  seen('b', 30, 5); walk(0.5); assert.equal(stand('b').sure, SEEN); walk(0.8); assert.equal(stand('b').sure, TOLD); walk(6); assert.equal(stand('b').sure, 0);
  seen('b', 30, 3); walk(1.3); assert.equal(stand('b').sure, 0, 'near by a step is a wide angle: as far as people really walk in a room (recorded walks), his side is not known any more');
  seen('b', 30, 3); at('b').still = true; G.pose.moving = false; walk(6); assert.equal(stand('b').sure, TOLD, 'unless both phones say that they stand still');
});

test('far away and exact: GPS alone says where he is; without any compass it says nothing, but a look still does', () => {
  rig({ space: 'field', folk: [{ id: 'b', x: 0, z: -40, acc: 5 }] }); let p = stand('b'); assert.equal(p.sure, TOLD); assert.ok(Math.abs(p.z + 40) < 0.1 && p.off < 7);
  rig({ space: 'field', north: false, folk: [{ id: 'b', x: 0, z: -40, acc: 5 }] }); assert.equal(stand('b').sure, 0);
  seen('b', 90, 10); walk(2); p = stand('b'); assert.equal(p.sure, TOLD); assert.ok(off(p.yaw, 90) < 1, 'GPS has no say in which way');
  rig({ me: null, folk: [{ id: 'b' }] }); seen('b', 90, 10); walk(2); assert.ok(off(stand('b').yaw, 90) < 1, 'no fix at all');
});

test('a name that is only a guess is not remembered longer than a look', () => {
  rig({ me: { acc: 15 }, folk: [{ id: 'b', x: 2, z: -6, acc: 15 }, { id: 'c', x: -2, z: -6, acc: 15 }] }); seen('b', 0, 6); walk(3); assert.equal(stand('b').sure, TOLD);
  rig({ me: { acc: 15 }, folk: [{ id: 'b', x: 2, z: -6, acc: 15 }, { id: 'c', x: -2, z: -6, acc: 15 }] }); G.self.target = { id: 'b', vague: true }; G.pose.seen = true; G.pose.box = { x: 380, y: 60, w: 80, h: 250, yaw: 0, away: 6, m: 6, part: 0, id: 4 }; Where.see(G.now);
  G.self.target = null; G.pose.seen = false; G.pose.box = null; walk(3); assert.equal(stand('b').sure, 0);
});

test('how far away: whom the camera shows whole is not pushed to where GPS has him', () => {
  assert.ok(Math.abs(metres(6, 30, 8, 0) - 7.8) < 1e-9, 'GPS says 22 m at least, he looks 6: GPS is wrong'); assert.ok(metres(20, 4, 6, 0) > 15, 'and the other way round');
  assert.equal(metres(20, 4, 6, 2), 10, 'only his head is to be seen: that looks far away wherever it is'); assert.equal(metres(9, 8, 5, 0), 9); assert.equal(metres(9, NaN, 0, 0), 9);
});

test('phones that say 5 m and had him 20 m beside where he was seen: a while later their word counts for that much less', () => {
  rig({ me: { acc: 5 }, space: 'field', folk: [{ id: 'b', x: 20, z: -20, acc: 5 }] }); seen('b', 0, 20); walk(3); assert.equal(stand('b').sure, TOLD); walk(60); assert.equal(stand('b').sure, 0, JSON.stringify(stand('b')));
  rig({ me: { acc: 5 }, space: 'field', folk: [{ id: 'b', x: 1, z: -20, acc: 5 }] }); seen('b', 0, 20); walk(63); assert.equal(stand('b').sure, TOLD, 'the same phones, and they had him right');
});

test('never seen, and GPS has him 50 m away in a yard: that is the error of two phones, and no plate hangs there', () => {
  rig({ me: { acc: 17 }, folk: [{ id: 'b', x: 30, z: -40, acc: 17 }] }); assert.equal(stand('b').sure, 0); assert.ok(stand('b').off > 15);
});
