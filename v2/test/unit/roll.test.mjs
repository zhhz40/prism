// The sheet of the roll call (SPEC 15.3, src/ui/roll.js) without a browser: a name can be taken back, a line that blinks costs nobody their turn, and it goes by itself only when it is time. The sums are in outfit.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';

/** An element that holds what is asked of it here: its text, its listeners, whether it is hidden. */
const el = (label = '') => ({ textContent: label, hidden: false, style: {}, on: null, classList: { toggle() {}, add() {}, remove() {} }, append() {}, remove() {}, setAttribute() {}, querySelector: () => el() });
globalThis.document = { createElementNS: () => el() }; let clock = 1000; performance.now = () => clock;
const { openRoll, rollMatters, knownLine } = await import('../../src/ui/roll.js'), { G } = await import('../../src/core/state.js'), { View } = await import('../../src/core/view.js'), { Cloth, readCloth, NUMS } = await import('../../src/client/outfit.js');
View.w = 900; View.h = 400;
const P = (id) => ({ id, name: id[0].toUpperCase() + id.slice(1) }), ANN = P('ann'), BEN = P('ben'), CAT = P('cat');
const cloth = (top, legs) => { const px = new Uint8ClampedArray(192); for (let i = 0; i < 48; i++) { const c = i % 8 < 4 ? top : legs; for (let k = 0; k < 3; k++) px[i * 4 + k] = c[k]; px[i * 4 + 3] = 255; } return readCloth(px, true, new Float64Array(NUMS)); };
const RED = cloth([176, 34, 38], [70, 86, 120]), BLUE = cloth([42, 76, 168], [190, 170, 130]), WHITE = cloth([225, 225, 222], [30, 30, 33]);
/** The sheet is open on my phone. T.here: who is in the lobby; T.at(id, clothes): who stands under the dot; T.run(s). The time to read the first name has passed, unless it opens with the finder in the state `vision`. */
function sheet(people, vision = '') {
  Cloth.clear(); Cloth.folk(new Set(people.map((p) => p.id))); const T = { here: people, told: [], done: null, title: el(), hint: el(), buttons: {}, id: 0, wears: null, say: [] }; G.pose = { vision: vision || 'on', box: null }; let m = null, seen = 0;
  openRoll({ h: (tag, o) => (o.role ? T.hint : el()), button: (label, o) => { const b = el(label); b.id = o.id; b.on = o.on; T.buttons[o.id] = b; return b; }, sfx() {}, buzz() {}, closeModal() { const f = m.onclose; m.onclose = null; if (f) f(); }, openModal(a, b, build) { m = { box: { querySelector: (q) => (q === 'h2' ? T.title : el()) } }; build(el(), el(), m); return m; } },
    { people, here: () => T.here, tell: (x) => T.told.push(x.of), done: (skipped, off) => { T.done = { skipped, off }; } });
  T.at = (id, wears) => { T.id = id; T.wears = wears; G.pose.box = id ? { id, body: { x: 400, y: 50, w: 100, h: 300 } } : null; };
  T.run = (s) => { for (let i = 0; i < s * 30 && !T.done; i++) { clock += 1000 / 30; if (T.id && clock - seen > 200) { seen = clock; Cloth.look(T.id, T.wears, true, clock / 1000); } m.tick(); if (T.say[T.say.length - 1] !== T.title.textContent) T.say.push(T.title.textContent); } return T; };
  T.tap = (id) => { const b = T.buttons[id]; assert.ok(!b.hidden && b.style.visibility !== 'hidden', id + ' can be tapped'); b.on(); return T; }; T.shows = (id) => { const b = T.buttons[id]; return !b.hidden && b.style.visibility !== 'hidden'; }; T.close = () => { m.onclose && m.onclose(); }; return vision ? T : T.run(2);
}
/** Who is the one in these clothes, by what the phone knows now? */
const who = (wears) => { for (let i = 0; i < 4; i++) Cloth.look(77, wears, true, clock / 1000 + 50 + i * 0.3); const d = Cloth.of(77); let b = -1; for (let p = 0; p < d.length; p++) if (Cloth.ids[p] && (b < 0 || d[p] > d[b])) b = p; return d[b] > 0.8 ? Cloth.ids[b] : null; };

test('the wrong one stood under the dot: "Back" takes the last name back, he is asked for again, and the other phones have never heard the wrong one', () => {
  const T = sheet([ANN, BEN]); T.run(0.5); assert.equal(T.title.textContent, 'Point at Ann'); assert.ok(!T.shows('btnRollBack') && T.shows('btnRollLater')); T.at(1, BLUE); T.run(2.2); assert.equal(T.title.textContent, 'Point at Ben'); assert.ok(Cloth.knows('ann')); assert.deepEqual(T.told, [], 'not said yet: it can still be taken back');
  T.tap('btnRollBack').run(0.5); assert.equal(T.title.textContent, 'Point at Ann'); assert.ok(!Cloth.knows('ann')); assert.ok(!T.shows('btnRollBack')); T.at(2, RED); T.run(2.7); assert.equal(T.title.textContent, 'Point at Ben'); T.at(1, BLUE); T.run(2); assert.deepEqual(T.told, ['ann'], 'the next ring is full: the one before it stands');
  T.run(5); assert.deepEqual(T.done, { skipped: false, off: false }); assert.deepEqual(T.told, ['ann', 'ben']); assert.equal(who(RED), 'ann'); assert.equal(who(BLUE), 'ben');
});

test('whoever stands under the dot when the sheet opens is not named before the holder could read whose name it is: two seconds, from the moment the finder runs', () => {
  const T = sheet([ANN, BEN], 'loading'); T.at(1, RED); T.run(3); assert.equal(T.title.textContent, 'One moment…'); G.pose.vision = 'on'; T.run(1.9); assert.equal(T.title.textContent, 'Point at Ann'); assert.ok(!Cloth.knows('ann')); assert.equal(T.hint.textContent, 'So that all phones know who is who.', 'the ring is still empty'); { const Q = sheet([ANN, BEN], 'on'); Q.at(1, RED); Q.run(1.9); assert.ok(!Cloth.knows('ann'), 'also where it runs already'); Q.run(1.7); assert.ok(Cloth.knows('ann')); Q.close(); }
  T.run(0.8); assert.equal(T.hint.textContent, 'Hold it there.'); T.run(0.9); assert.ok(Cloth.knows('ann')); T.close();
});

test('the next name is asked for and the phone still points at the one before: the line says whose name he has now, and what to do if that is wrong', () => {
  const T = sheet([ANN, BEN]); T.at(1, RED); T.run(2.4); assert.equal(T.title.textContent, 'Point at Ben'); assert.equal(T.hint.textContent, 'This is Ann now. Wrong? Tap Back.'); assert.ok(T.shows('btnRollBack')); T.at(0); T.run(0.1); assert.equal(T.hint.textContent, 'So that all phones know who is who.'); T.at(2, BLUE); T.run(0.3); assert.equal(T.hint.textContent, 'Hold it there.'); T.close();
  const Q = sheet([ANN, BEN, CAT]); Q.at(1, RED); Q.run(8); assert.ok(!Q.shows('btnRollBack')); assert.equal(Q.hint.textContent, 'This is Ann now. Point at Ben.', 'no word of a button that is not there'); Q.close();
});

test('the same person was called twice, under a new number: the last line asks that, for the phone cannot know it, and there is time to take it back; two who were seen side by side look alike', () => {
  const T = sheet([ANN, BEN]); T.at(1, RED); T.run(2.2); T.at(3, RED); T.run(4.2); assert.equal(T.title.textContent, 'Everyone is known'); assert.equal(T.hint.textContent, 'Ann and Ben look alike. The same person twice? Tap Back.'); T.run(3.5); assert.equal(T.done, null); T.tap('btnRollBack').run(0.3); assert.equal(T.title.textContent, 'Point at Ben'); T.close();
  const Q = sheet([ANN, BEN]); Q.at(1, RED); Q.run(2.2); Q.at(3, RED); G.pose.others = [{ id: 1, miss: 0 }, { id: 3, miss: 0 }]; Q.run(4.2); assert.equal(Q.hint.textContent, 'Ann and Ben look alike. A jacket or a cap helps.'); Q.close(); G.pose.others = null;
});

test('the last name can be taken back too: the sheet waits a moment for that before the match starts', () => {
  const T = sheet([ANN, BEN]); T.at(1, RED); T.run(2.2); T.at(2, WHITE); T.run(1.9); assert.equal(T.title.textContent, 'Everyone is known'); assert.ok(T.shows('btnRollBack') && !T.shows('btnRollLater')); T.run(1); assert.equal(T.done, null, 'time to see that it was the wrong one');
  T.tap('btnRollBack').run(0.3); assert.equal(T.title.textContent, 'Point at Ben'); assert.deepEqual(T.told, ['ann']); T.at(3, BLUE); T.run(6); assert.deepEqual(T.told, ['ann', 'ben']); assert.equal(who(BLUE), 'ben'); assert.notEqual(who(WHITE), 'ben'); assert.ok(T.done);
});

test('Skip, and a match that starts on another phone: the last name stands and is said', () => {
  const T = sheet([ANN, BEN, CAT]); T.at(1, RED); T.run(2.2); T.tap('btnRollSkip'); assert.deepEqual([T.told, T.done], [['ann'], { skipped: true, off: false }]);
  const Q = sheet([ANN, BEN, CAT]); Q.at(1, RED); Q.run(2.2); Q.here = null; Q.run(0.5); assert.deepEqual([Q.told, Q.done], [['ann'], { skipped: false, off: true }]);
});

test('"Not here" comes back while somebody else can be asked for: after a moment in which "Back" stood there', () => {
  const T = sheet([ANN, BEN, CAT]); T.at(1, RED); T.run(2.2); T.at(0); assert.ok(T.shows('btnRollBack') && !T.shows('btnRollLater')); T.run(6); assert.ok(!T.shows('btnRollBack') && T.shows('btnRollLater')); T.tap('btnRollLater').run(0.2); assert.equal(T.title.textContent, 'Point at Cat'); assert.deepEqual(T.told, [], 'still not final'); T.close(); assert.deepEqual(T.told, ['ann']);
});

test('a name taken back for which there was an earlier roll call: that one counts again', () => {
  const T = sheet([ANN, BEN]); Cloth.named('ann', [Array.from(RED, (v) => Math.round(v * 10) + 0)], 1); T.at(1, BLUE); T.run(2.2); assert.equal(who(BLUE), 'ann'); T.tap('btnRollBack'); assert.ok(Cloth.knows('ann')); assert.equal(who(RED), 'ann'); assert.notEqual(who(BLUE), 'ann'); T.close();
});

test('only his head over a wall: nothing is read of it and nothing said, the ring waits and the line says what it needs', () => {
  const T = sheet([ANN, BEN]); G.pose.box = { id: 1, body: { x: 400, y: 50, w: 100, h: 140 } }; T.run(0.8); assert.equal(T.hint.textContent, 'Hold it there.'); T.run(2); assert.equal(T.hint.textContent, 'Show more of Ann.'); T.run(20); assert.ok(!Cloth.knows('ann') && T.title.textContent === 'Point at Ann'); assert.equal(T.told.length, 0);
  T.at(1, RED); T.run(1); assert.ok(Cloth.knows('ann')); T.close();
});

test('two friends, and the line of one is gone for a second: nothing starts by itself, and he is asked for when he is back; only when I am left with one friend for some seconds the match starts', () => {
  const T = sheet([ANN, BEN]); T.run(1); T.here = [ANN]; T.run(1.5); assert.equal(T.done, null, 'his line may only have blinked'); T.here = [ANN, BEN]; T.at(1, RED); T.run(2.4); assert.equal(T.title.textContent, 'Point at Ben'); T.at(2, BLUE); T.run(6); assert.deepEqual([T.told, T.done], [['ann', 'ben'], { skipped: false, off: false }]);
  const Q = sheet([ANN, BEN]); Q.run(1); Q.here = [ANN]; Q.run(8); assert.deepEqual(Q.done, { skipped: false, off: false }, 'one friend is left: nobody has to be told apart');
  const R = sheet([ANN, BEN]); R.run(1); R.here = []; R.run(1.5); assert.equal(R.done, null); R.here = [ANN, BEN]; R.run(8); assert.equal(R.done, null); R.here = []; R.run(8); assert.deepEqual(R.done, { skipped: false, off: true }, 'nobody is left: nothing follows');
});

test('the line of the last one blinks, just when all others are named: the sheet does not say that everyone is known, and waits for him', () => {
  const T = sheet([ANN, BEN, CAT]); T.at(1, RED); T.run(2.2); T.at(2, BLUE); T.run(2); T.here = [ANN, BEN]; T.at(0); T.run(1.2); T.here = [ANN, BEN, CAT]; T.run(1.5); assert.equal(T.done, null); assert.equal(T.title.textContent, 'Point at Cat'); T.at(3, WHITE); T.run(6); assert.deepEqual(T.told, ['ann', 'ben', 'cat']);
});

test('who has to be told apart: three of us or more in the real world who tag each other; not in Last Stand, where all of us are on one side', () => {
  const w = (o, phase, n) => rollMatters({ world: 'ar', mode: 'ffa', ...o }, phase, n); assert.ok(w({}, 'lobby', 3) && w({ mode: 'team' }, 'end', 4)); assert.ok(!w({}, 'lobby', 2) && !w({ world: 'vr' }, 'lobby', 5) && !w({}, 'play', 5)); assert.ok(!w({ mode: 'horde' }, 'lobby', 3) && !w({ mode: 'horde' }, 'end', 6));
});

test('under Start stands how well the phones know us, also when they do not: a roll call comes, or a friend has to hold it', () => {
  const all = { left: 0, asks: 0, host: true, finds: true }; assert.equal(knownLine(all), 'The phones know who is who.'); assert.equal(knownLine({ ...all, left: 2, asks: 2 }), 'A short roll call comes first.');
  assert.equal(knownLine({ ...all, left: 2, asks: 2, finds: false }), 'This phone cannot find people. Let a friend hold the roll call.'); for (const o of [{ asks: 2, host: false }, { asks: 0 }]) assert.equal(knownLine({ ...all, left: 2, ...o }), 'The phones do not know everybody yet.', 'on the phone of a friend, and when I have skipped it');
  const friend = { ...all, left: 2, host: false, who: 'Mia' }; assert.equal(knownLine(friend), 'Mia may point the phone at you first. Stand where it can see you.', 'a friend hears what he is waiting for, and where to stand'); assert.equal(knownLine({ ...friend, left: 0 }), 'The phones know who is who.'); assert.equal(knownLine({ ...friend, who: '' }), 'The phones do not know everybody yet.', 'her phone cannot');
});
