// The way into a match with friends and back out of it (SPEC 6.2, 13.2, 13.5, 13.16, 15.3): the time to walk apart, phones that are still getting ready,
// a lost line, the next round. Real host, messages in, a clock of its own.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Host } from '../../src/host/host.js';
import { BOSSES, BOT_NAMES, FIX_WAIT, LINE_KEEP, PHONE_HOLD, PHONE_WAIT, RULES, SPACES, TEAM, TICK_HZ, VERSION, WALK_APART, WEAPONS, isReadyName, readyName, startSeconds } from '../../src/core/const.js';
import { cleanProfile } from '../../src/core/store.js';
import { duelEnd, lastTag, rival } from '../../src/core/duel.js';
import { createNet, nextTry } from '../../src/net/net.js';
import { Clock, asPage, makePeers } from './line.mjs';
import { readFileSync } from 'node:fs';

const STEP = 1 / TICK_HZ, H = Host.H, near = (a, b, e, say) => assert.ok(Math.abs(a - b) <= e, (say || '') + ' ' + a + ' is not ' + b);
/** A lobby with friends. who: the friends' ids. T.say(id, fields) is what a phone tells while nobody plays; T.place[id] = [x, z] is where it stands. */
function game({ who = ['ann'], mode = 'team', world = 'ar', space = 'room', lives = 1, hit = 'both', mins = 3, role = 'host', bots = 0 } = {}) {
  if (Host.active) Host.close();
  const T = { t: 100, msgs: [], sent: {}, events: [], on: new Set(['host', ...who]), place: { host: [0, 0], ann: [0, -5], ben: [4, 0], cat: [-4, 0] }, tell: {} };
  const Net = { role, id: 'host', toAll(m) { T.msgs.push(m); if (m.t === 'ev') for (const e of m.e) T.events.push({ ...e, at: H.now }); }, to(id, m) { (T.sent[id] = T.sent[id] || []).push(m); } };
  Host.init({ G: { paused: false }, mods: { Net, Bots: { init() {}, create() {}, remove() {}, update() {} } }, query: new URLSearchParams('seed=1') });
  Host.open({ mode, world, space, mins, lives, hit, botCount: 0, botLevel: 2 });
  T.hello = (id, o = {}) => Host.onMessage(id, { t: 'hello', pid: 'pid-' + (o.pid || id) + '-x', name: o.name || id, ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 1 });
  T.p = (id) => H.players.get(id); T.row = (id) => T.msgs.filter((m) => m.t === 'lobby').pop().players.find((r) => r.id === id);
  T.run = (secs, every) => { for (let i = 0; i < Math.round(secs * TICK_HZ); i++) {
    for (const id of T.on) if (T.p(id)) { const [x, z] = T.place[id] || [0, 0]; Host.onMessage(id, { t: 'in', x, z, yaw: 0, pitch: 0, w: 'pulse', ads: false, acc: 5, fix: true, lat: 52 - z / 110540, lon: 13 + x / 68500, cam: true, ...T.tell[id] }); }
    T.t += STEP; Host.update(T.t); if (every) every(H.now); } return T; };
  T.join = (id, o) => { T.on.add(id); T.hello(id, o); };
  T.lost = (id) => { T.on.delete(id); Host.onPeer(id, 'close'); };
  T.leave = (id) => { T.on.delete(id); Host.onMessage(id, { t: 'bye' }); };
  T.play = () => { assert.ok(Host.start(), 'start: ' + JSON.stringify(H.players.size)); T.run(H.playAt - H.now + 0.1); assert.equal(H.phase, 'play'); for (const p of H.players.values()) p.guardUntil = 0; return T; };
  T.shoot = (by, to, n = 1) => { for (let i = 0; i < n; i++) { Host.onMessage(by, { t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: [{ id: to, zone: 'body', dist: 5 }] }); T.run(0.2); } return T; };
  T.says = () => T.events.filter((e) => e.k === 'toast').map((e) => e.text);
  T.hello('host'); for (const id of who) T.hello(id); for (let i = 0; i < bots; i++) Host.addBot(1); T.run(0.3); return T;
}

// ---- time to walk apart
test('time to walk apart: from Start to "Go" a room takes 10 s, a yard 15 s, a field 20 s, when two or more people are in', () => {
  assert.deepEqual(WALK_APART, { room: 10, yard: 15, field: 20 }); assert.deepEqual(Object.keys(WALK_APART), Object.keys(SPACES), 'every place has its time');
  for (const space of Object.keys(SPACES)) for (const mode of ['team', 'ffa']) {
    const T = game({ space, mode }); assert.ok(Host.start()); assert.equal(H.phase, 'countdown'); near(H.playAt - H.now, WALK_APART[space], 1e-6, space);
    assert.equal(T.msgs.filter((m) => m.t === 'phase').pop().countdown, WALK_APART[space], 'every phone is told'); T.run(WALK_APART[space] - 0.2); assert.equal(H.phase, 'countdown'); T.run(0.3); assert.equal(H.phase, 'play');
  }
});
test('nobody to walk away from: a host alone with bots, practice and the range keep the short 3-2-1', () => {
  for (const o of [{ who: [], bots: 2 }, { world: 'sim' }, { who: [], role: 'solo', mode: 'ffa' }]) { game(o); assert.ok(Host.start(), JSON.stringify(o)); near(H.playAt - H.now, RULES.countdown, 1e-6, JSON.stringify(o)); }
  assert.equal(startSeconds({ world: 'ar', space: 'yard' }, 1), RULES.countdown); assert.equal(startSeconds({ world: 'ar', space: 'yard' }, 2), 15); assert.equal(startSeconds({ world: 'sim', space: 'yard' }, 5), RULES.countdown); assert.equal(startSeconds({ world: 'ar', space: 'moon' }, 2), 15, 'a place nobody knows is a yard, as everywhere');
});
test('the long countdown is a countdown like any other: nobody is hit in it, and the only friend who leaves in it ends the round at "Go"', () => {
  const T = game(); assert.ok(Host.start()); T.run(5); T.shoot('ann', 'host', 3); assert.equal(T.p('host').hp, RULES.hp); T.leave('ann'); T.run(8); assert.equal(H.phase, 'end'); assert.equal(H.result.secs, 0);
});

// ---- phones that are still getting ready
const phases = (T) => T.msgs.filter((m) => m.t === 'phase');
test('the lobby says how far the finder of people on every phone is; an older page says nothing, and that is not "loading"', () => {
  const T = game({ who: ['ann', 'ben'] }); T.tell.ann = { find: 'loading' }; T.tell.host = { find: 'on' }; T.run(0.2);
  assert.equal(T.row('ann').find, 'loading'); assert.equal(T.row('host').find, 'on'); assert.equal(T.row('ben').find, null);
  T.tell.ann = { find: 'on' }; T.run(0.1); assert.equal(T.row('ann').find, 'on', 'at once, not with the next beat'); T.tell.ann = { find: 'nonsense' }; T.run(0.1); assert.equal(T.row('ann').find, 'on');
});
test('a phone that is still loading holds the clock just before the 3-2-1, and everybody is told for whom', () => {
  const T = game({ who: ['ann', 'ben'] }); T.tell.ann = { find: 'loading' }; T.run(0.2); assert.ok(Host.start(), 'Start is never refused for it'); T.run(6); assert.equal(phases(T).length, 1, 'the time to walk apart covers it');
  T.run(3); assert.equal(H.phase, 'countdown'); near(H.playAt - H.now, PHONE_HOLD, 0.15, 'it stands there'); let m = phases(T).pop(); assert.deepEqual(m.wait, ['ann']); near(m.countdown, PHONE_HOLD, 0.15);
  T.tell.ann = { find: 'on' }; T.run(0.2); m = phases(T).pop(); assert.deepEqual(m.wait, [], 'and that it goes on'); T.run(PHONE_HOLD - 0.4); assert.equal(H.phase, 'countdown'); T.run(0.4); assert.equal(H.phase, 'play');
});
test('a phone never holds the others for more than 10 s; one that failed, said no, or says nothing holds nobody; nor does one that is off the line', () => {
  let T = game(); T.tell.ann = { find: 'loading' }; T.run(0.2); Host.start(); T.run(WALK_APART.room + 9.5); assert.equal(H.phase, 'countdown'); T.run(1); assert.equal(H.phase, 'play'); assert.equal(PHONE_WAIT, 10);
  for (const find of ['failed', 'off', undefined]) { T = game(); T.tell.ann = { find }; T.run(0.2); Host.start(); T.run(WALK_APART.room + 0.2); assert.equal(H.phase, 'play', String(find)); assert.equal(phases(T).filter((m) => m.wait).length, 0); }
  T = game({ who: ['ann', 'ben'], mode: 'ffa' }); T.tell.ann = { find: 'loading' }; T.run(0.2); Host.start(); T.run(1); T.lost('ann'); T.run(WALK_APART.room - 0.8); assert.equal(H.phase, 'play');
  T = game({ hit: 'gps' }); T.tell.ann = { find: 'loading' }; T.run(0.2); Host.start(); T.run(WALK_APART.room + 0.2); assert.equal(H.phase, 'play', 'where the places alone decide, no finder is needed');
});
test('a page that says "loading" now and then, whenever the clock is nearly through, holds nobody for longer than that either', () => {
  for (const say of [(left) => left < 0.2, () => Math.floor(H.now * 5) % 2 === 0]) {
    const T = game(); T.tell.ann = { find: 'loading' }; T.run(0.2); assert.ok(Host.start()); const t0 = H.now; let on = 0;
    T.run(60, () => { if (H.phase === 'countdown') T.tell.ann = { find: say(H.playAt - H.now) ? 'loading' : 'on' }; else on = on || H.now; }); assert.ok(on && on - t0 <= WALK_APART.room + PHONE_WAIT + 0.2, 'after ' + (on ? on - t0 : 'more than 60') + ' s');
  }
});
test('the phone of the host himself counts the same, and an older page sees a countdown that stands still above the 3', () => {
  const T = game(); T.tell.host = { find: 'loading' }; T.run(0.2); Host.start(); T.run(9); const L = phases(T).slice(1); assert.ok(L.length >= 3, 'said again and again: an older page counts on by itself'); for (const m of L) { assert.deepEqual(m.wait, ['host']); assert.ok(Math.ceil(m.countdown) === 4, 'four: nobody hears "three" twice'); }
});

// ---- names
test('whoever gives no name gets two short friendly words: short enough for every list, and none of a bot, a boss, a weapon or of the list of names that are not ours', () => {
  const src = readFileSync(new URL('./names.test.mjs', import.meta.url), 'utf8'), bad = JSON.parse(/const NAMES = (\[[^\]]*\])/.exec(src)[1].replace(/'/g, '"')).map((w) => w.toLowerCase());
  const ours = new Set([...BOT_NAMES, ...Object.values(WEAPONS).map((w) => w.name), ...BOSSES.map((b) => b.name), ...Object.values(TEAM).map((t) => t.name)].flatMap((n) => String(n).toLowerCase().split(' ')));
  const all = new Set(); for (let i = 0; i < 400; i++) all.add(readyName(i)); assert.ok(all.size >= 90, all.size + ' names');
  for (const n of all) { assert.match(n, /^[A-Z][a-z]{2,4} [A-Z][a-z]{2,4}$/); assert.ok(isReadyName(n)); for (const w of n.toLowerCase().split(' ')) { assert.ok(!bad.includes(w), n); assert.ok(!ours.has(w), n); } }
  for (const n of ['Mia', 'Mint', 'Otter', 'Mint Mia', '', undefined]) assert.equal(isReadyName(n), false, String(n)); for (const n of ['Player 9747', 'Player47']) assert.ok(isReadyName(n), 'the names of before count as given by the game too');
  for (const i of [-1, 1.5, NaN, 1e12]) assert.ok(isReadyName(readyName(i)), String(i));
});
test('a name of the old kind that is still stored is replaced, one that somebody typed never', () => {
  const load = (name) => cleanProfile({ pid: 'abcdefghij', name }).name; for (const old of ['Player 9747', 'Player 1000', 'Player47']) { assert.ok(isReadyName(load(old)) && !/Player/.test(load(old)), old + ' -> ' + load(old)); assert.equal(load(old), load(old), 'the same one every time'); }
  for (const own of ['Mia', 'Player One', 'Player 7', 'Player 47 x', 'Zed of 9']) assert.equal(load(own), own); assert.equal(load(''), '', 'no name yet: the menu gives one');
});
test('nobody is ever "Player 9747" in a game: a phone without a name, or with an older page, gets a friendly one from the host, two of them never the same', () => {
  const T = game({ who: ['ann', 'ben', 'cat'] }); T.hello('ann', { name: 'Player 9747' }); T.hello('ben', { name: 'Player 1234' }); Host.onMessage('cat', { t: 'hello', pid: 'pid-cat-x', name: '', ver: VERSION, slots: ['pulse', 'scatter'] }); T.run(0.2);
  const names = ['ann', 'ben', 'cat'].map((id) => T.row(id).name); for (const n of names) assert.match(n, /^[A-Z][a-z]+ [A-Z][a-z]+( \d)?$/); assert.equal(new Set(names).size, 3, names.join()); T.hello('ann', { name: 'Player 9747' }); assert.equal(T.row('ann').name, names[0], 'the same again after the line was lost');
});

test('a name of signs that nobody can see counts as none, and no name turns the sentence it stands in round', () => {
  const T = game({ who: ['ann', 'ben'] }); T.hello('ann', { name: '\u200b\u2060\ufeff' }); T.hello('ben', { name: '\u202eBen\u2066' }); T.run(0.2); assert.ok(isReadyName(T.row('ann').name), T.row('ann').name); assert.equal(T.row('ben').name, 'Ben');
});

// ---- waiting for the host
test('the page of an invite knocks every 3 s, after a minute every 8 s, and gives up after ten', () => {
  assert.deepEqual([0, 59999, 60000, 599999, 600000].map(nextTry), [3000, 3000, 8000, 8000, 0]);
});
test('his phone is asleep when I call and wakes up while I still wait: he is called again, and I am in', async () => {
  const clock = new Clock(1), back = clock.install(), peers = makePeers(clock); let asleep = true, calls = 0;
  const unpage = asPage(class extends peers.Peer { connect(to) { const c = super.connect(to); calls++; if (asleep) c.wire.closed = true; return c; } });
  try {
    const host = createNet({ newCode: () => 'ABCD' }), guest = createNet({ clock: () => clock.t }), h = host.host(); await clock.run(2); await h;
    let inAt = 0, failed = ''; guest.join('ABCD').then(() => { inAt = clock.t; }, (e) => { failed = e.message; }); await clock.run(9); assert.deepEqual([inAt, failed], [0, ''], 'nobody answers on a phone that sleeps');
    asleep = false; await clock.run(15); assert.ok(inAt > 9 && inAt <= 14.5, 'in ' + (inAt - 9) + ' s after he is back' + failed); assert.ok(calls >= 3, calls + ' calls');
    const slow = createNet({ clock: () => clock.t }); asleep = true; calls = 0; let why = ''; slow.join('ABCD').catch((e) => { why = e.message; }); await clock.run(40); assert.match(why, /Could not connect to that match/); const n = calls; await clock.run(60); assert.equal(calls, n, 'given up: no more calls'); guest.close(); host.close();
  } finally { unpage(); back(); }
});
test('both phones have answered and still no line comes: that is their two networks, and it is said within 5 s', async () => {
  const clock = new Clock(1), back = clock.install(), peers = makePeers(clock); let walled = true;
  const unpage = asPage(class extends peers.Peer { connect(to) { const c = super.connect(to); if (walled) { c.wire.closed = true; c.peerConnection = { remoteDescription: {} }; } return c; } });
  try {
    const host = createNet({ newCode: () => 'ABCD' }), guest = createNet({ clock: () => clock.t }), said = [], h = host.host(); await clock.run(2); await h; const t0 = clock.t;
    guest.onStatus = (status, detail) => { if (detail) said.push([status, detail, clock.t - t0]); }; let why = ''; guest.join('ABCD').catch((e) => { why = e.message; }); await clock.run(8);
    assert.equal(said.length, 1); assert.equal(said[0][0], 'connecting'); assert.match(said[0][1], /cannot reach each other.*same Wi-Fi/); assert.ok(said[0][2] <= 5.1, said[0][2]); await clock.run(30); assert.match(why, /cannot reach each other/, 'and that is the reason in the end');
  } finally { unpage(); back(); }
});

// ---- a lost line
const DUEL = { who: ['ann'], mode: 'ffa', hit: 'cam' }, THREE = { who: ['ann', 'ben'], mode: 'ffa', hit: 'cam' }, board = () => H.result.board.map((r) => [r.name, r.out]);
test('somebody whose line goes away keeps place, health and score for 20 s, and the round goes on', () => {
  const T = game(DUEL); T.play(); T.shoot('ann', 'host').shoot('host', 'ann'); const hp = T.p('ann').hp, hits = T.p('ann').hits; assert.ok(hp < 100 && hits === 1);
  T.lost('ann'); T.run(0.3); const say = T.events.filter((e) => e.k === 'toast' && e.who === 'ann').pop(); assert.deepEqual([say.text, say.left], ['ann lost the line.', LINE_KEEP]); assert.equal(H.phase, 'play'); assert.equal(H.players.has('ann'), true);
  T.run(0.5); T.join('ann2', { pid: 'ann', name: 'ann' }); T.run(0.1); const p = T.p('ann2'); assert.equal(H.phase, 'play'); assert.deepEqual([p.alive, p.out, p.hits, H.players.size], [true, false, 1, 2]); near(p.hp, hp, 1, 'the health he had'); assert.ok(T.says().includes('ann is back.'));
  T.lost('ann2'); T.run(10); assert.equal(H.phase, 'play'); T.join('ann3', { pid: 'ann', name: 'ann' }); T.run(0.1); assert.deepEqual([T.p('ann3').alive, T.p('ann3').out, H.phase], [true, false, 'play'], '10 s away: he goes on');
  T.lost('ann3'); T.run(19.5); assert.equal(H.phase, 'play'); T.run(1); assert.equal(H.phase, 'end'); assert.deepEqual([H.result.reason, H.result.winner.id], ['last', 'host']); assert.deepEqual(board(), [['host', false], ['ann', true]]); assert.ok(T.says().includes('ann left the match.'));
});
test('the same wire comes back by itself: he goes on, and nobody has to say hello again', () => {
  const T = game(THREE); T.play(); T.lost('ann'); T.run(6); T.on.add('ann'); T.run(0.3); assert.deepEqual([T.p('ann').alive, T.p('ann').lostAt, T.says().pop()], [true, null, 'ann is back.']); T.run(25); assert.equal(H.phase, 'play'); assert.equal(H.players.size, 3);
});
test('... as the real line does it: the phone dials again and says hello with its old id, and everybody reads that he is back, every time and once', () => {
  const T = game(THREE), said = () => T.says().filter((t) => /^ann/.test(t)); T.play();
  for (let i = 1; i <= 3; i++) { T.lost('ann'); T.run(0.3); T.join('ann'); T.run(1); assert.deepEqual(said().slice(-2), ['ann lost the line.', 'ann is back.']); assert.equal(said().length, 2 * i); }
  T.lost('ann'); T.run(0.3); T.shoot('host', 'ann', 12); assert.equal(T.p('ann').out, true); T.join('ann'); T.run(0.3); assert.equal(said().pop(), 'ann is back.', 'tagged while he was away: the number still runs on the other phones, so it is taken back too');
  T.lost('ann'); T.run(0.3); T.join('ann'); T.run(0.3); assert.equal(said().length, 8, 'who was out before his line went: nobody waits for him, nothing is said'); T.hello('ann'); T.run(0.1); assert.equal(said().length, 8);
});
test('25 s away is out of the round: with three the other two play on, and he is back in the next one', () => {
  const T = game(THREE); T.play(); T.lost('ann'); T.run(25); assert.deepEqual([H.phase, H.players.has('ann'), T.p('ben').out], ['play', false, false]); T.join('ann2', { pid: 'ann', name: 'ann' }); T.run(0.1); assert.deepEqual([T.p('ann2').alive, T.p('ann2').out], [false, true]);
});
test('who taps Leave is gone at once, and a duel is over with it', () => {
  const T = game(DUEL); T.play(); T.leave('ann'); T.run(0.3); assert.equal(H.phase, 'end'); assert.equal(H.result.winner.id, 'host'); assert.ok(!T.says().some((t) => /lost the line/.test(t)));
  const L = game(DUEL); L.lost('ann'); assert.equal(H.players.has('ann'), false, 'in the lobby nothing is kept'); L.run(0.1);
});
test('a reload is no way out of a fight: who is away can be tagged like anybody else, and comes back out', () => {
  const T = game(THREE); T.play(); T.lost('ann'); T.run(1); assert.equal(T.msgs.filter((m) => m.t === 'snap').pop().players.find((r) => r.id === 'ann').away, false, 'every page, an older one too, still sees him as somebody to tag');
  T.shoot('host', 'ann', 12); assert.deepEqual([T.p('ann').alive, T.p('ann').out, T.p('host').k, H.phase], [false, true, 1, 'play']); T.join('ann2', { pid: 'ann', name: 'ann' }); T.run(0.2); assert.deepEqual([T.p('ann2').alive, T.p('ann2').out], [false, true]);
});
test('with respawns: 20 s without the only opponent, then the match is over, as ever', () => {
  const T = game({ who: ['ann'], lives: 0, hit: 'cam' }); T.play(); T.lost('ann'); T.run(19); assert.equal(H.phase, 'play'); T.run(1.5); assert.deepEqual([H.phase, H.result.reason], ['end', 'left']);
});

// ---- the next round
test('the next round: one tap of the host and everybody is in the countdown, without the lobby between them', () => {
  const T = game({ who: ['ann', 'ben'] }); T.play(); T.p('ann').k = 2; Host.endNow(); T.run(0.2); assert.equal(H.phase, 'end'); T.msgs.length = 0;
  assert.equal(Host.next(), true); assert.equal(H.phase, 'countdown'); near(H.playAt - H.now, WALK_APART.room, 1e-6, 'with the time to walk apart');
  assert.deepEqual(T.msgs.filter((m) => m.t === 'phase' || m.t === 'lobby').map((m) => m.phase || m.t), ['countdown'], 'no lobby flashes up'); assert.equal(phases(T)[0].n, 2);
  for (const id of ['host', 'ann', 'ben']) { const p = T.p(id); assert.deepEqual([p.k, p.out, p.alive, p.hp, p.lives], [0, false, true, RULES.hp, 1], id); } assert.equal(H.result, null);
  assert.equal(Host.next(), false, 'a second tap does nothing'); T.run(WALK_APART.room + 0.2); assert.equal(H.phase, 'play');
});
test('a next round that cannot start opens the lobby and says what is missing; the lobby is still one tap away', () => {
  let T = game(); T.play(); T.leave('ann'); T.run(1); assert.equal(H.phase, 'end'); T.msgs.length = 0;
  assert.equal(Host.next(), false); assert.equal(H.phase, 'lobby'); assert.deepEqual(T.msgs.map((m) => m.phase || m.t), ['lobby', 'lobby']); assert.match(T.msgs.at(-1).why, /invite a friend/);
  T = game(); T.play(); Host.endNow(); T.run(0.2); assert.equal(Host.rematch(), true); assert.equal(H.phase, 'lobby');
});
test('what a friend buys or puts on while the results stand counts in the next round', () => {
  const T = game(); T.play(); Host.endNow(); T.run(0.2); assert.equal(T.p('ann').slots[0], 'pulse');
  Host.onMessage('ann', { t: 'hello', pid: 'pid-ann-x', name: 'ann', ver: VERSION, slots: ['volt', 'longshot'], mk: [2, 1], skin: 'stock', level: 9 }); Host.next(); assert.deepEqual([T.p('ann').slots, T.p('ann').level, T.p('ann').w], [['volt', 'longshot'], 9, 'volt']);
});
test('a friend who came in the middle of a round is in the next one', () => {
  const T = game({ who: ['ann', 'ben'] }); T.play(); T.join('cat'); T.run(0.2); assert.equal(T.p('cat').out, true); Host.endNow(); T.run(0.2); Host.next(); assert.deepEqual([T.p('cat').out, T.p('cat').alive], [false, true]);
});

// ---- two friends: a duel
test('two friends and nobody else are a duel; a bot, a third friend or a run against waves is none', () => {
  const ME = { id: 'host', name: 'Mia', bot: 0 }, SAM = { id: 'g1', name: 'Sam', bot: 0 }, BOT = { id: 'b1', name: 'Echo', bot: 2 };
  assert.equal(rival([ME, SAM], 'host', 'team'), SAM); assert.equal(rival([ME, SAM], 'g1', 'ffa'), ME); assert.equal(rival([ME, SAM], 'host', 'zone'), SAM);
  for (const [l, mode] of [[[ME], 'team'], [[ME, BOT], 'team'], [[ME, SAM, BOT], 'team'], [[ME, SAM, { ...SAM, id: 'g2' }], 'ffa'], [[ME, SAM], 'horde'], [[], 'team']]) assert.equal(rival(l, 'host', mode), null);
  assert.equal(rival([ME, SAM], 'watcher', 'team'), null);
});
test('the end of a duel names the other one, and no team', () => {
  const board = (a, b) => [{ id: 'host', name: 'Mia', team: 1, k: 0, d: 0, ...a }, { id: 'g1', name: 'Sam', team: 2, k: 0, d: 0, ...b }], r = (o) => ({ mode: 'team', reason: 'last', winner: { team: 1 }, teamScore: { 1: 1, 2: 0 }, board: board({ k: 1 }, { d: 1, out: true }), ...o });
  const say = (o, me) => { const e = duelEnd(r(o), me || 'host'); return e && [e.title, e.line]; };
  assert.deepEqual(say({}), ['You got Sam', '']); assert.deepEqual(say({}, 'g1'), ['Mia got you', '']);
  assert.deepEqual(say({ board: board({}, { d: 1, out: true }) }), ['Sam is out', ''], 'his own grenade'); assert.deepEqual(say({ board: board({}, { d: 1, out: true }) }, 'g1'), ['You are out', '']);
  assert.deepEqual(say({ board: board({}, { out: true }) }), ['Sam left', '']); assert.deepEqual(say({ board: board({}, { out: true }) }, 'g1'), ['Round over', 'Mia was still in.'], 'the line was gone');
  assert.deepEqual(say({ winner: { draw: true }, board: board({ k: 1, d: 1 }, { k: 1, d: 1 }) }), ['You got each other', '']);
  assert.deepEqual(say({ reason: 'limit', teamScore: { 1: 40, 2: 31 } }), ['Victory', 'You 40, Sam 31.']); assert.deepEqual(say({ reason: 'time', teamScore: { 1: 4, 2: 3 } }, 'g1'), ['Defeat', 'Time is up. You 3, Mia 4.']);
  assert.deepEqual(say({ mode: 'ffa', reason: 'time', winner: { draw: true }, board: board({ k: 2 }, { k: 2 }) }), ['Draw', 'Time is up. You 2, Sam 2.']);
  assert.deepEqual(say({ reason: 'left' }), ['Sam left', '']); for (const reason of ['quit', 'lost']) assert.equal(say({ reason }), null); assert.equal(say({ board: [...board({}, {}), { id: 'b1', name: 'Echo', bot: 1 }] }), null);
  for (const reason of ['last', 'limit', 'time', 'left']) for (const me of ['host', 'g1']) assert.doesNotMatch(say({ reason }, me).join(' '), /Ember|Frost|[Tt]eam/);
  assert.deepEqual([lastTag({ id: 'a', name: 'Mia' }, { id: 'b', name: 'Omar' }, 'c'), lastTag({ id: 'a', name: 'Mia' }, { id: 'b', name: 'Omar' }, 'a'), lastTag({ id: 'a', name: 'Mia' }, { id: 'b', name: 'Omar' }, 'b'), lastTag({ id: 'a' }, { id: 'a' }, 'b')], ['Mia got Omar', 'You got Omar', 'Mia got you', '']);
});

// ---- a phone without a location
test('outdoors with three and more a phone without a location holds the start for 10 s at most, and only where the place alone decides for good', () => {
  const T = game({ who: ['ann', 'ben'], space: 'yard', hit: 'both' }), can = () => { const m = T.msgs.filter((q) => q.t === 'lobby').pop(); return [m.canStart, m.why]; };
  const gone = { lat: null, lon: null, fix: false }; T.tell.ann = gone; T.p('ann').fix = null; T.run(2); assert.deepEqual(can(), [false, 'Waiting for a location fix from ann.']);
  T.run(FIX_WAIT - 0.5); assert.deepEqual(can(), [true, ''], 'then the game can start without it'); assert.equal(T.row('ann').fix, false, 'and his row still says so');
  T.tell.cat = gone; T.join('cat'); T.run(0.2); assert.deepEqual(can(), [false, 'Waiting for a location fix from cat.'], 'who has just come gets his own 10 s'); T.run(FIX_WAIT + 1.5); assert.equal(can()[0], true); T.play();
  Host.endNow(); T.run(0.2); assert.equal(Host.next(), true, 'and the next round is not held up by it');
  for (const o of [{ hit: 'gps', mode: 'team' }, { hit: 'both', mode: 'zone' }]) { const U = game({ who: ['ann', 'ben'], space: 'yard', ...o }); U.tell.ann = gone; U.p('ann').fix = null; U.run(FIX_WAIT + 5); assert.equal(U.msgs.filter((q) => q.t === 'lobby').pop().canStart, false, o.hit + ' ' + o.mode + ' needs everybody'); }
});
test('the host moves the game outdoors: everybody has 10 s from then', () => {
  const T = game({ who: ['ann', 'ben'], hit: 'cam' }); T.tell.ann = { lat: null, lon: null, fix: false }; T.p('ann').fix = null; T.run(20); Host.setOption('space', 'yard'); Host.setOption('hit', 'both'); T.run(0.2);
  const can = () => T.msgs.filter((q) => q.t === 'lobby').pop().canStart; assert.equal(can(), false); T.run(FIX_WAIT + 1.5); assert.equal(can(), true);
});

// ---- a phone that cannot aim
test('the host tells everybody whose phone cannot aim; an older page that says nothing counts as unknown', () => {
  const T = game({ who: ['ann', 'ben'] }); T.run(0.2); assert.equal(T.row('ann').aim, null); T.tell.ann = { aim: false }; T.run(0.1); assert.equal(T.row('ann').aim, false, 'at once'); assert.equal(T.msgs.filter((q) => q.t === 'lobby').pop().canStart, true, 'nobody is held up by it');
  T.tell.ann = { aim: true }; T.run(0.1); assert.equal(T.row('ann').aim, true); T.tell.ann = { aim: 'no' }; T.run(0.1); assert.equal(T.row('ann').aim, true);
});
test('while everybody walks apart nothing hangs over a friend and no ring lies at his feet: "Look up" and not "aim here"; with the 3-2-1 they come', async () => {
  const m = await (await import('./lightmeter.mjs')).openMeter(), { Actors } = await import('../../src/render/actors.js'), { Trooper } = await import('../../src/render/trooper.js'), { G, R, bus } = m; Trooper.want = () => {};
  R.isAR = true; G.world = 'ar'; G.role = 'host'; G.set = { ...G.set, mode: 'team', hit: 'both', world: 'ar', space: 'field' }; Actors.init({ G, bus, View: { w: 844, h: 390 }, mods: {} }, R);
  const pose = G.pose; G.pose = { ...pose, ok: true, heading: 0, anchor: false, fix: { lat: 52, lon: 13, acc: 3, t: 0 } };      // a field, and both phones know where they are: in a yard no plate hangs over anybody the camera has not seen yet (13.24)
  const near = { bot: 0, alive: true, hp: 100, shield: 25, fix: true, acc: 3 }; G.players.clear(); G.players.set('me', { ...near, id: 'me', isMe: true, team: 1, x: 0, z: 0 }); G.players.set('a', { ...near, id: 'a', name: 'Ben', team: 1, x: 0, z: -25 }); G.players.set('b', { ...near, id: 'b', name: 'Zoe', team: 2, x: 2, z: -25 }); G.self.target = { id: 'b' };
  let t = 50; const drawn = (phase, walk) => { G.phase = phase; G.clock.walk = walk; for (let i = 0; i < 60; i++) { t += 1 / 60; G.now = t; Actors.update(1 / 60, t); } let n = 0; R.world.traverse((o) => { if (o.visible && o.geometry && o.geometry.instanceCount !== undefined && (o.renderOrder === 31 || o.renderOrder === -6)) n += o.geometry.instanceCount; }); return n; };
  assert.equal(drawn('countdown', true), 0); assert.ok(drawn('countdown', false) > 4, 'the last three seconds'); assert.ok(drawn('play', false) > 4); G.phase = 'home'; G.clock.walk = false; G.players.clear(); G.pose = pose;
});
