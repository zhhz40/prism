// What colour is your top? (SPEC 11.2.1, "The colour of the tops".) Three friends or more say it once an evening; the looks read it back from the picture, on this phone; it is one more weight in who is who, never the only judge.
// Here with drawn colours and made-up people. How often a real top in a real photograph is read right is measured in the lab, with the photographs, which stay there.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chestOf, readTop, wears, cleanTop, sameTops, Tops } from '../../src/client/tops.js';
import { matchOf, together } from '../../src/client/sights.js';
import { resolveVictim } from '../../src/client/client.js';
import { Crowd } from '../../src/client/crowd.js';
import { Client } from '../../src/client/client.js';
import { Host } from '../../src/host/host.js';
import { G, resetMatch, resetSelf } from '../../src/core/state.js';
import { newProfile, DEFAULT_CFG, Store } from '../../src/core/store.js';
import { bus } from '../../src/core/bus.js';
import { VERSION } from '../../src/core/const.js';
import * as C from '../../src/core/const.js';
import * as Arena from '../../src/core/arena.js';
import * as U from '../../src/core/util.js';

const src = (f) => readFileSync(new URL('../../src/' + f, import.meta.url), 'utf8');
const [BLACK, WHITE, GREY, RED, YELLOW, GREEN, BLUE, PINK] = [0, 1, 2, 3, 4, 5, 6, 7];
const CLOTH = [[30, 30, 33], [225, 225, 222], [98, 100, 104], [176, 34, 38], [226, 184, 44], [44, 116, 62], [42, 76, 168], [224, 112, 168]], ROOM = [[150, 142, 130], [96, 88, 78], [190, 186, 180], [70, 76, 70]];
/** 16 x 8 dots: the chest left, the whole cut right, in a light [r, g, b]. */
function dots(rgb, light = [1, 1, 1]) { const px = new Uint8ClampedArray(512); for (let y = 0; y < 8; y++) for (let x = 0; x < 16; x++) { const c = x < 8 ? rgb : ROOM[(x + y * 3) % 4], o = (y * 16 + x) * 4, n = ((x * 7 + y * 13) % 9) - 4; for (let k = 0; k < 3; k++) px[o + k] = c[k] * light[k] + n; px[o + 3] = 255; } return px; }
const order = (rgb, light) => { const p = readTop(dots(rgb, light), new Float64Array(8)); assert.ok(Math.abs(p.reduce((a, v) => a + v, 0) - 1) < 1e-9); return [...p.keys()].sort((a, b) => p[b] - p[a]); };

test('a plain coloured top is read by day, in the shade and in the yellow light of a lamp: the eight likelihoods add up to one and the right colour comes first', () => {
  for (const [what, light] of [['day', [1, 1, 1]], ['shade', [0.5, 0.54, 0.6]], ['lamp', [0.8, 0.62, 0.42]]]) for (const c of [RED, YELLOW, GREEN, BLUE, BLACK]) assert.equal(order(CLOTH[c], light)[0], c, what + ' ' + Tops.names[c]);
  assert.equal(order(CLOTH[PINK])[0], PINK); assert.deepEqual(order(CLOTH[PINK], [0.8, 0.62, 0.42]).slice(0, 2).sort(), [RED, PINK], 'under a lamp pink and red are nearly the same: one of the first two');
  for (const c of [WHITE, GREY]) assert.ok(order(CLOTH[c]).slice(0, 2).includes(c), 'white and grey differ by light alone: one of the first two');
});

test('where the top is in a box: under the head of somebody who is there from head to foot, further down where only head and shoulders show', () => {
  const o = [0, 0, 0, 0], at = (x, y, w, h) => { chestOf(x, y, w, h, o); return [(o[0] - x) / w, (o[1] - y) / h, (o[1] + o[3] - y) / h, (o[0] + o[2] - x) / w].map((v) => Math.round(v * 100) / 100); };
  assert.deepEqual(at(0.4, 0.1, 0.24, 0.8), [0.3, 0.22, 0.5, 0.7]); const near = at(0.2, 0.3, 0.6, 0.7); assert.ok(near[1] > 0.5 && near[2] > 0.75, 'a piece as wide as it is tall: the head fills the upper half'); assert.ok(at(0.35, 0, 0.3, 0.9)[1] < 0.15, 'the head is cut off: the chest begins at once');
  chestOf(-0.1, 0.8, 0.5, 0.6, o); assert.ok(o[0] >= 0 && o[1] + o[3] <= 1, 'never outside the picture');
});

test('a colour is a weight, never the judge: a right one helps, a wrong one costs little, an unknown one says nothing', () => {
  const dye = new Float64Array(8).fill(0.02); dye[BLUE] = 0.86; assert.ok(wears(dye, BLUE) > 2 && wears(dye, BLUE) < 2.8); assert.ok(wears(dye, RED) < -1 && wears(dye, RED) > -2.8, 'a wrong reading can be made good by where their phone points and where they are');
  const even = new Float64Array(8).fill(1 / 8); for (let c = 0; c < 8; c++) assert.ok(Math.abs(wears(even, c)) < 1e-9); for (const v of [-1, undefined, null, 8, 1.5, NaN]) assert.equal(wears(dye, v), 0); assert.equal(wears(null, 3), 0);
});

const F = (id, o) => ({ id, x: 0, z: 0, acc: null, hp: 100, aims: 0.35, ...o }), cam = (o) => ({ me: null, heading: 0, foes: [], range: 48, cone: 1, mode: 'cam', seen: true, size: 3, part: 0, near: 3, ...o }), red = new Float64Array(8).fill(0.03); red[RED] = 0.79;
test('camera only: nobody points at me, and the one with the red top is the friend who said red', () => {
  const foes = [F('a', { yaw: 20, top: BLACK, hp: 20 }), F('b', { yaw: 20, top: RED }), F('c', { yaw: 20, top: BLUE })], q = cam({ foes, dye: red }); assert.equal(resolveVictim(q).id, 'b'); assert.ok(q.lead > 0.8);
  assert.equal(resolveVictim(cam({ foes, dye: null })).id, 'a', 'not read yet: as if nobody had said a colour');
  assert.equal(resolveVictim(cam({ foes: [F('old', { yaw: 180 }), F('b', { yaw: 20, top: BLACK })], dye: red })).id, 'old', 'somebody with an older page says no colour: the others can be ruled out all the same');
});

test('a team-mate in the sights, known by the colour: the shot is not given to the opponent, not even to the last one', () => {
  const foes = [F('a', { yaw: 20, top: BLACK })], mates = [F('m', { yaw: 20, top: RED, aims: 0.05 })]; assert.equal(resolveVictim(cam({ foes, mates, dye: red })), null);
  assert.equal(resolveVictim(cam({ foes, mates, dye: null })).id, 'a'); assert.equal(resolveVictim(cam({ foes, mates: [F('m', { yaw: 20, aims: 0.05 })], dye: red })).id, 'a', 'their colour is not known: the last opponent gets every shot, as before');
  assert.equal(resolveVictim(cam({ foes: [F('a', { yaw: 20, top: RED })], mates: [F('m', { yaw: 20, top: BLACK, aims: 0.05 })], dye: red })).id, 'a');
});

test('outdoors the colour is one more weight beside GPS and compass, also where two people are named together', () => {
  const me = { x: 0, z: 0, acc: 5 }, a = { x: 2, z: -12, acc: 15, yaw: 90, top: BLACK }, b = { x: -3, z: -10, acc: 15, yaw: 90, top: RED }, out = [0, 0], fit = (o, dye) => matchOf(me, 0, o, 12, 0, out, 8, dye)[0];
  assert.ok(fit(a) > fit(b) - 1 && fit(b, red) > fit(a, red) + 2); const miss = [0, 0]; matchOf(me, 0, b, 12, 0, miss, 8); const was = miss[1]; matchOf(me, 0, b, 12, 0, miss, 8, red); assert.equal(miss[1], was, 'how badly the phones fit stays as it was: a stranger in red is no friend of mine');
  const black = new Float64Array(8).fill(0.03); black[BLACK] = 0.79; together(me, 0, 12, 0, [{ yaw: 6, m: 12, away: 12, part: 0, dyes: 2, dye: black }], [[a, b]], 8, null); assert.ok(b.all > a.all + 1.5, 'the one beside them wears black, so this is the other one');
  together(me, 0, 12, 0, [{ yaw: 6, m: 12, away: 12, part: 0, dyes: 0, dye: black }], [[a, b]], 8, null); assert.ok(Math.abs(b.all - a.all) < 1.5, 'nothing read of them yet');
});

test('the colour goes with the person the looks follow, and begins anew with a new one', () => {
  const look = (t, xs) => { const job = { t, yaw: 0, pitch: 0, roll: 0, lag: [0, 0, 0] }; Crowd.begin(); for (const x of xs) Crowd.add({ x: 0.5 + x / 2, y: 0.2, w: 0.1, h: 0.5, score: 0.8 }, x, 0, 0.05, 0.28); Crowd.end(job, 0.6); };
  Crowd.clear(); look(1, [0, 0.4]); assert.equal(Crowd.list.length, 2); const [a, b] = Crowd.list; assert.equal(a.dyes, 0); a.dyes = 3; a.dye.fill(0); a.dye[RED] = 1; b.dyes = 2; assert.ok(Math.abs(a.lu - 0) < 1e-9 && Math.abs(b.lu - 0.4) < 1e-9, 'where the last look had the middle of their box');
  look(1.2, [0.01, 0.41]); assert.ok(Crowd.list.includes(a) && a.dyes === 3 && a.dye[RED] === 1); look(1.4, [0.2, 0.22]); for (const t of Crowd.list) if (t.fresh) assert.equal(t.dyes, 0, 'they were so close that either could be the other');
  Crowd.clear(); look(5, [0]); assert.equal(Crowd.list[0].dyes, 0); Crowd.clear();
});

test('the number that goes to the others is 0 to 7 or nothing; and the lobby says when two wear the same', () => {
  for (const v of [0, 7, 3]) assert.equal(cleanTop(v), v); for (const v of [-1, 8, 2.5, '3', null, undefined, NaN, {}]) assert.equal(cleanTop(v), -1);
  const P = (...tops) => tops.map((top, i) => ({ id: 'p' + i, top })); assert.equal(sameTops(P(0, 3, 5)), ''); assert.equal(sameTops(P(0, 0, 5)), 'Two of you wear black. A jacket or a cap helps.'); assert.equal(sameTops(P(6, 6, 6, 0, 0)), 'Three of you wear blue. A jacket or a cap helps.');
  assert.equal(sameTops(P(undefined, undefined, 5)), '', 'who has not said it wears nothing the same'); assert.equal(sameTops(P(0, 0)), '', 'two players: there is nobody to mix up'); assert.equal(sameTops([...P(0, 3, 5), { id: 'b', bot: 1, top: 0 }]), '');
});

test('the picture stays where it is: the dots are read in one small canvas that the next reading writes over, only when friends have said a colour, and never in a frame of its own', () => {
  const v = src('client/vision.js'), t = src('client/tops.js'); assert.ok(!/getImageData|drawImage|document/.test(t), 'the sums never see a canvas'); assert.equal((v.match(/getImageData/g) || []).length, 2); assert.equal((v.match(/Tops\.on/g) || []).length, 1); assert.equal((v.match(/createElement\('canvas'\)/g) || []).length, 4, 'no canvas of its own: the fourth is the one MediaPipe draws on where it runs on the page (11.2.3)');
  assert.match(src('client/client.js'), /Tops\.on = /);
});

// ---- the number on the wire: the real host and the real client
const sent = [], query = new URLSearchParams('seed=3'), quiet = { init() { }, create() { }, remove() { }, tick() { }, reset() { } };
function host() { if (Host.active) Host.close(); sent.length = 0; Host.init({ G: { paused: false }, mods: { Net: { role: 'host', id: 'host', toAll: (m) => sent.push(JSON.parse(JSON.stringify(m))), to: (id, m) => sent.push(JSON.parse(JSON.stringify({ ...m, _to: id }))) }, Bots: quiet }, query }); Host.open({ mode: 'ffa', world: 'ar', mins: 5, hit: 'cam', space: 'room', lives: 0 }); }
const hi = (id, o = {}) => Host.onMessage(id, { t: 'hello', pid: 'pid-' + id, name: id, ver: VERSION, slots: ['pulse', 'scatter'], mk: [1, 1], skin: 'stock', beam: 'stock', use: [], level: 1, ...o });
const last = (t) => { for (let i = sent.length; i--;) if (sent[i].t === t) return sent[i]; return null; }, rows = (m) => Object.fromEntries(m.players.map((p) => [p.id, p.top]));

test('the host passes the number on, and only a number from 0 to 7; who has an older page says nothing and gets nothing wrong', () => {
  host(); hi('host', { top: BLUE }); hi('ann', { top: RED }); hi('old'); hi('odd', { top: 'red' }); assert.deepEqual(rows(last('lobby')), { host: BLUE, ann: RED, old: undefined, odd: undefined }); assert.ok(!('top' in last('lobby').players.find((p) => p.id === 'old')));
  hi('ann'); assert.equal(rows(last('lobby')).ann, undefined, 'said no the second time: forgotten'); hi('ann', { top: GREEN }); assert.equal(rows(last('lobby')).ann, GREEN);
  Host.start(); for (let i = 0; i < 200; i++) Host.update(1 / 30); assert.equal(rows(last('snap')).ann, GREEN, 'whoever reloads the page in the middle of a match has it as well'); hi('odd', { top: PINK }); for (let i = 0; i < 5; i++) Host.update(1 / 30); assert.equal(rows(last('snap')).odd, PINK, 'answered a moment late');
  const row = last('snap').players.find((p) => p.id === 'old'); assert.ok(!('top' in row)); Host.close();
});

test('my hello says it when I have said it, for one evening; and the looks read colours only with three of us or more', () => {
  const now = Date.UTC(2026, 5, 15, 18), H6 = 6 * 3600e3; Store.set('top', null); assert.equal(Tops.mine(now), null); Tops.say(BLUE, now); assert.equal(Tops.mine(now + 60e3), BLUE); assert.equal(Tops.mine(now + H6 - 1), BLUE); assert.equal(Tops.mine(now + H6), null, 'another evening, another top'); Tops.say(-1, now); assert.equal(Tops.mine(now), -1, 'Skip: not asked again this evening'); for (const v of ['x', { c: 9, t: now }, { c: 2 }]) { Store.set('top', v); assert.ok([null, -1].includes(Tops.mine(now))); }
  resetMatch(); G.role = 'guest'; G.set = { mode: 'ffa', mins: 5, world: 'ar', botCount: 0, botLevel: 2, hit: 'cam', space: 'room', fair: false, lives: 0 }; G.cfg = { ...DEFAULT_CFG }; G.profile = { ...newProfile(), name: 'Ada' }; resetSelf(); G.now = 1;
  Client.init({ G, bus, C, Arena, U, R: { isAR: true, camera: null }, Flow: { leave() { } }, mods: { Net: { send() { } }, Input: { rumble() { } } }, query, wall: () => now });
  Store.set('top', null); assert.ok(!('top' in Client.hello())); Tops.say(-1); assert.ok(!('top' in Client.hello())); Tops.say(PINK); assert.equal(Client.hello().top, PINK); Store.set('top', null);
  Client.onMessage({ t: 'welcome', id: 'me', ver: VERSION, set: { ...G.set }, phase: 'lobby' }); Client.onMessage({ t: 'phase', phase: 'countdown', n: 1, set: { ...G.set }, countdown: 4, origin: null });
  const snap = (...l) => Client.onMessage({ t: 'snap', at: 1000, left: 200, players: l.map(([id, top, bot]) => ({ id, name: id, team: 0, bot: bot || 0, x: 0, z: 0, yaw: 0, pitch: 0, hp: 100, alive: true, away: false, ...(top === undefined ? {} : { top }) })), ents: { turrets: [], drops: [], zone: null, wave: null }, score: { 1: 0, 2: 0 } });
  snap(['me', BLUE], ['a', RED]); assert.equal(Tops.on, false, 'two of us'); assert.equal(G.players.get('a').top, RED); snap(['me', BLUE], ['a', RED], ['bot1', undefined, 2]); assert.equal(Tops.on, false, 'bots do not count'); snap(['me', BLUE], ['a'], ['b']); assert.equal(Tops.on, false, 'nobody else has said one'); assert.equal(G.players.get('a').top, -1);
  snap(['me'], ['a', RED], ['b', 99]); assert.equal(Tops.on, true); assert.equal(G.players.get('b').top, -1); snap(['me'], ['a', RED]); assert.equal(Tops.on, false);
});

// ---- on the way to the others (SPEC 7) ----
test('the host tells everybody what each has said, and nothing of who has not; it can come later, and be taken back', async () => {
  const { Host } = await import('../../src/host/host.js'), { VERSION } = await import('../../src/core/const.js'), { take, diff, join, give } = await import('../../src/net/lean.js');
  const sent = [], Net = { role: 'host', id: 'host', toAll: (m) => sent.push(JSON.parse(JSON.stringify(m))), to: (id, m) => sent.push(JSON.parse(JSON.stringify(m))) };
  const Bots = { init() {}, create() {}, remove() {}, tick() {}, reset() {} }; Host.init({ G: { paused: false }, mods: { Net, Bots }, query: new URLSearchParams('seed=1') }); Host.open({ mode: 'ffa', world: 'ar', space: 'room', hit: 'cam' }); let t = 500; Host.update(t);
  const hello = (id, o) => Host.onMessage(id, { t: 'hello', pid: 'pid-' + id + '-x', name: id, ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 1, ...o });
  const rows = () => { t += 1.1; Host.update(t); const m = sent.filter((q) => q.t === 'lobby').pop(); return m && m.players.map((p) => ('top' in p ? p.top : '-')).join(' '); };
  hello('host', { top: 0 }); hello('b', {}); hello('c', { top: 9 }); assert.equal(rows(), '0 - -', 'an older page says nothing, and nonsense is nothing');
  hello('b', { top: 6 }); assert.equal(rows(), '0 6 -'); hello('b', {}); assert.equal(rows(), '0 - -'); hello('c', { top: 3 }); rows();
  assert.equal(Host.start(), true); for (let i = 0; i < 90; i++) { t += 0.1; for (const id of ['b', 'c']) Host.onMessage(id, { t: 'in' }); Host.update(t); }
  const snap = sent.filter((q) => q.t === 'snap').pop(); assert.deepEqual(snap.players.map((p) => p.top), [0, undefined, 3]);
  const short = diff(null, take(snap)), back = give(join(null, short)); assert.deepEqual(back.players.map((p) => p.top), [0, undefined, 3], 'the short form carries it');
  assert.ok(JSON.stringify(diff(take(snap), take(snap))).length < 60, 'and says it once: what has not changed costs nothing'); Host.close();
});
