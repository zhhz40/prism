// The right name, from the clothes (SPEC 11.2.1, "The clothes"): whole matches played in numbers (clothmatch.mjs), with the game's own code. What is asked of it: after a roll call names are right however people turn, cross or how wrong the
// phones are; without one it learns by itself and is better than the phones alone; a duel stays as sure as it was; shots at my only friend are never refused, whatever he wears.
import test from 'node:test';
import assert from 'node:assert/strict';
import { Client, Cloth, lookAt, tally, party, spotAt, off, one, gauss, clothes, U, G, R, Where, world, match, dressed, read, hand, plate, onBody } from './clothmatch.mjs';
import { Seen } from '../../src/render/seen.js';
import { Ties } from '../../src/client/ties.js';
import { isBeside } from '../../src/client/dress.js';

const me = (r, comp = gauss(r) * 15) => ({ say: 6, off: off(r, 6), comp }), say = (a) => JSON.stringify(a);
const STANDS = process.env.POINTS === '1';      // the phone asks how they stand as well (clothes.points.test.mjs): every other look at 100 ms does and takes a third longer, and what has to be learnt by looking at people beside the dot comes a little later

test('a Room with three opponents, after a roll call: three names in four are right, and few shots go astray', async () => {
  const [a] = await tally(10, 30, (r) => ({ space: 'room', me: me(r), folk: party(r, 3, { space: 'room' }), call: true }));
  assert.ok(a.right >= 75, say(a)); assert.ok(a.astray <= 12, say(a)); assert.ok(a.wrong <= 15, say(a));
});

test('... and it is better than the phones alone wherever three or more play, also when nobody held a roll call', async () => {
  let was3 = 0, now3 = 0; const share = (a) => a.wrong / (a.right + a.wrong);      // of the names that are said, how many are wrong
  for (const [space, n] of [['room', 2], ['room', 3], ['room', 5], ['yard', 3], ['field', 3]]) {
    const run = async (o) => (await tally(8, 40, (r) => ({ space, me: me(r), folk: party(r, n, { space }), ...o })))[0], was = await run({ on: false }), now = await run({}), call = await run({ call: true }), all = `${space} ${n}: phones alone ${say(was)}, learnt ${say(now)}, roll call ${say(call)}`;
    assert.ok(now.right > was.right - 1 && now.astray < was.astray + 5, all); assert.ok(call.right > was.right && call.right > now.right - 1 && call.astray < was.astray && share(call) < share(was), all); was3 += was.astray; now3 += now.astray;
  }
  assert.ok(now3 < was3, `shots that go astray, all rows: ${was3} -> ${now3}`);
});

test('two friends in the same clothes: with and without a roll call no more shots go astray than by the phones alone, and a third friend is told from them', async () => {
  const sum = { was: 0, now: 0, call: 0 }; let all = '';
  for (const [space, n] of [['room', 2], ['room', 3], ['yard', 2], ['yard', 3]]) for (const [k, o] of [['was', { on: false }], ['now', {}], ['call', { call: true }]]) {
    const [a] = await tally(16, 40, (r) => { const folk = party(r, n, { space }); for (const f of ['wear', 'sun']) Object.defineProperty(folk[1], f, { get: () => folk[0][f], set() {} }); return { space, me: me(r), folk, goal: (t, l) => l[Math.floor(t / 3) % n], phases: [['', 3, 40]], ...o }; });
    sum[k] += a.astray; all += `${space} ${n} ${k} ${say(a)}\n`;
  }
  assert.ok(sum.now < sum.was + 8 && sum.call < sum.was + 2, `${say(sum)}\n${all}`);      // four rows added up: 2 and 0.5 in 100 shots a row
});

const turn = (t) => (t < 4 ? 180 : t < 8 ? 180 + Math.min(1, (t - 4) / 0.7) * 170 : 350 - Math.min(1, (t - 8) / 0.7) * 170), him = (t, l) => l[0];
test('he turns his back: the name stays', async () => {
  for (const space of ['room', 'yard']) { const d = space === 'room' ? 3 : 6, all = await tally(20, 12, (r) => { const b = r() * 360; return { space, me: me(r), call: true, goal: him, phases: [['faces me', 1, 4], ['his back', 4.7, 8], ['faces me', 8.7, 12]], folk: [one('b', { at: spotAt(0, d), face: turn, off: off(r, 6), comp: gauss(r) * 15 }), one('c', { at: spotAt(120 + r() * 120, d + 1), face: (t) => b + 90 * Math.sin(t * 0.9 + b), off: off(r, 6), comp: gauss(r) * 15 })] }; });
    for (const a of all) assert.ok(a.right >= 90 && a.astray <= 8, space + ' ' + say(a)); }
});
test('two cross before me: the name goes with the one it belongs to', async () => {
  for (const space of ['room', 'yard']) { const d = space === 'room' ? 3 : 6, x = (t) => 1.5 - Math.max(0, Math.min(3, t - 3)), all = await tally(80, 9, (r) => ({ space, me: me(r), call: true, goal: him, phases: [['before', 1, 3], ['while', 3, 6], ['after', 6, 9]], folk: [one('b', { at: (t) => [-x(t), -d], face: () => 180, off: off(r, 6), comp: gauss(r) * 15 }), one('c', { at: (t) => [x(t), -d - 0.7], face: () => 180, off: off(r, 6), comp: gauss(r) * 15 })] }));
    for (const a of all) assert.ok(a.right >= 82 && a.astray <= 12, space + ' ' + say(a)); }
});
test('my compass 35 degrees off and every GPS 18 metres wrong: they spoil no name that is sure', async () => {
  const wrong = (r) => { const a = r() * 6.28; return [18 * Math.cos(a), 18 * Math.sin(a)]; };
  for (const space of ['room', 'yard']) { const d = space === 'room' ? 3 : 6, [a] = await tally(20, 6, (r) => ({ space, me: { say: 6, off: wrong(r), comp: r() < 0.5 ? 35 : -35 }, call: true, goal: him, phases: [['', 1, 6]], folk: [one('b', { at: spotAt(0, d), face: () => 150 }), one('c', { at: spotAt(60 + 240 * r(), d), face: (t) => 90 * Math.sin(t * 0.7) }), one('e', { at: spotAt(60 + 240 * r(), d + 2), face: (t) => 100 + 90 * Math.sin(t * 0.7) })].map((p) => ({ ...p, off: wrong(r), comp: gauss(r) * 12 })) }));
    assert.ok(a.right >= 82 && a.astray <= 10, space + ' ' + say(a)); }
});
test('a team game: a shot at my team-mate seldom takes an opponent', async () => {
  const run = async (o) => { let n = 0, hit = 0; await tally(8, 30, (r) => { const folk = party(r, 4, { space: 'room', team: true, mates: 2 }); return { space: 'room', mode: 'team', me: me(r), folk, goal: (t, l) => l[Math.floor(t / 2.5) % 2], ...o }; }).then(([a]) => { n = a.on; hit = a.astray; }); assert.ok(n > 500); return hit; };
  const was = await run({ on: false }), call = await run({ call: true }); assert.ok(call < 45 && call < 0.6 * was, `${was} -> ${call}`);
});

const walks = (ph, d) => ({ at: (t) => [Math.sin(t * 0.3 + ph), -d], face: (t) => (Math.sin(t * 0.9 + ph) > -0.3 ? 180 : 180 + 100 * Math.sin(t)) });
test('a duel is as sure as it was: always the name, always the tag', async () => {
  for (const [space, d] of [['room', 3], ['yard', 6], ['field', 15]]) { const [a] = await tally(6, 30, (r) => ({ space, me: me(r), goal: him, phases: [['', 1, 30]], folk: [one('b', { ...walks(r() * 6, d), off: off(r, 6), comp: gauss(r) * 15 })] })); assert.ok(a.right >= 99.5 && a.hits >= 99.5, space + ' ' + say(a)); }
});
test('a duel: my friend puts on a jacket. His shots are not refused for longer than a moment, and then never again', async () => {
  const [a, b, c] = await tally(20, 32, (r, k) => { const f = one('b', { ...walks(r() * 6, 3), off: off(r, 6), comp: gauss(r) * 15 }), other = clothes(U.makeRng(k + 9)); let own = null; Object.defineProperty(f, 'wear', { get: () => (world.t - f.t0 > 25 ? other : own), set: (v) => { own = v; f.t0 = world.t + 100; } }); return { space: 'room', me: me(r), goal: him, folk: [f], phases: [['the old one', 1, 25], ['the first two seconds', 25, 27], ['from then on', 27, 32]] }; });
  assert.ok(a.hits >= 99, say(a)); assert.ok(b.hits >= 80, say(b)); assert.ok(c.hits >= 95, say(c));
});
test('a duel: somebody else stands there, alone. As long as he has my friend\'s red mark a shot at him counts, for it may be my friend from behind; with the white mark it does not, but whoever goes on shooting at him means it', async () => {
  const [a, b, c] = await tally(12, 26, (r, k) => { const d = 3, at = 60 + 200 * r(), q = { x: Math.sin(at * U.DEG) * d, z: -Math.cos(at * U.DEG) * d, wear: clothes(U.makeRng(k + 90)) }; return { space: 'room', me: me(r), strangers: () => [q], goal: (t, l) => (t > 15 && t < 20 ? l.find((s) => s.id === null) || l[0] : l[0]), folk: [one('b', { ...walks(r() * 6, d), off: off(r, 6), comp: gauss(r) * 15 })], phases: [['my friend', 1, 15], ['the stranger', 17.7, 18.5], ['my friend again', 21, 26]] }; });
  assert.ok(a.hits >= 99, say(a)); assert.ok(b.astray <= 75, say(b)); assert.ok(c.hits >= 97, say(c));
});

/** Matches with the marks as well (render/seen.js). each(t, truth): truth(track) -> who really stands there; people: made-up friends. */
async function marked(N, secs, make, each) {
  for (let k = 0; k < N; k++) {
    const r = U.makeRng(k * 31 + 5), h = hand(r), o = make(r, k); let goal = 0, at = 0, now = null; dressed(o.folk, U.makeRng(k + 400), o.call); read(r); Seen.clear();
    await match({ seed: k + 1, ms: 100, fire: () => true, dot: (t) => { if (t - at > 2.5) { at = t; goal = (goal + 1 + Math.floor(r() * (o.folk.length - 1))) % o.folk.length; } const [x, y] = h(), q = o.goal ? o.goal(t, world.people) : world.people[goal]; now = now === null ? q.true : now + U.angDiff(q.true, now) * 0.14; return [now + x, Math.atan(-0.3 / q.d) / U.DEG + y]; }, ...o,
      each: (e) => { Seen.update(1 / 60, world.t, R); each(e, (q) => world.people.reduce((a, b) => (Math.abs(U.angDiff(b.yaw, q.yaw)) < Math.abs(U.angDiff(a.yaw, q.yaw)) ? b : a)), k); } }, secs);
  }
  Seen.clear();
}
test('one answer to "who is this?": the mark, the plate and whatever hangs where somebody stands never say two names for one person, and no name stands on two', async () => {
  let plates = 0, marks = 0, wrong = 0; const P = { sure: 0, yaw: 0 }, say = [], long = new Map();
  for (const call of [false, true]) for (const space of ['room', 'yard']) await marked(3, 25, (r) => ({ space, call, me: me(r), folk: party(r, 3, { space }) }), ({ t }, who) => {
    const on = Seen.list.filter((m) => m.on && m.o && m.who !== null), T = G.self.target, box = G.pose.box; for (const m of on) { if (call) { marks++; if (m.who !== who(m.o).id) wrong++; } if (on.some((q) => q !== m && q.who === m.who)) say.push(`${t}: ${m.who} on two`); }
    const u = T && !T.vague && box && Seen.list.find((m) => m.on && m.o && m.o.id === box.id && m.asked === m.o.at); if (u && u.who !== null) { plates++; if (u.who !== T.id) say.push(`${t}: plate ${T.id}, mark ${u.who}`); }
    for (const m of on) if (m.asked === m.o.at && !m.o.miss && world.t - m.o.at < 0.15) for (const v of G.players.values()) if (!v.isMe && v.id !== m.who) { Where.place(v, world.t, P); if (P.sure === 2 && Math.abs(U.angDiff(P.yaw, m.o.yaw)) < 0.5 && !(T && T.id === v.id)) { const o = on.find((q) => q.who === v.id); if (!o || Math.abs(U.angDiff(o.o.yaw, m.o.yaw)) > 1) { const l = long.get(v.id), n = l && world.t - l.t < 0.03 ? l.n + 1 : 1; long.set(v.id, { t: world.t, n }); if (n > 3) say.push(`${t}: mark ${m.who}, and for ${n} frames ${v.id} is said to stand there`); } } }
  });
  assert.ok(plates > 2000 && marks > 5000, `${plates} ${marks}`); assert.equal(say.length, 0, `${say.length} times: ${say.slice(0, 6).join('; ')}`); assert.ok(wrong < 0.06 * marks, `after a roll call wrong: ${wrong} of ${marks}`);
});

test('at the roll call the wrong one of two stood under the dot, twice: in the match the names come right by themselves, and right ones never change', async () => {
  for (const space of ['room', 'yard']) for (const wrong of [false, true]) {
    const S = [0, 0, 0, 0, 0, 0], kept = []; let folk = null, cur = null;
    for (let k = 0; k < 10; k++) {
      const r = U.makeRng(k * 31 + 5), h = hand(r), q = U.makeRng(k + 400); folk = party(r, 2, { space }); dressed(folk, q, false); for (const f of folk) f.sun = 0.5; const w = folk.map((f) => lookAt(f.wear, 0, q).map((v) => Math.round(v * 10))); folk.forEach((f, i) => Cloth.named(f.id, [w[wrong ? 1 - i : i]], world.t)); read(r);
      await match({ seed: k + 1, ms: 100, space, me: me(r), folk, dot: (t, l) => { cur = l[Math.floor(t / 3) % 2]; const [x, y] = h(); return [cur.true + x, Math.atan(-0.3 / cur.d) / U.DEG + y]; }, each: ({ t, yaw, pitch, plate }) => { if (onBody(cur, yaw, pitch)) { const b = t < 20 ? 0 : t > 40 ? 3 : -1; if (b >= 0) { S[b]++; if (plate && plate.name) S[b + (plate.id === cur.id ? 1 : 2)]++; } } } }, 80);
      kept.push(folk.every((f, i) => JSON.stringify(Cloth.calls.get(f.id)) === JSON.stringify([w[i]])));
    }
    const say = `${space}, ${wrong ? 'the wrong way round' : 'right'}: names right / wrong in the first 20 s ${Math.round(100 * S[1] / S[0])} / ${Math.round(100 * S[2] / S[0])}, after 40 s ${Math.round(100 * S[4] / S[3])} / ${Math.round(100 * S[5] / S[3])}, ${kept.filter(Boolean).length} of 10 right at the end`;
    assert.ok(wrong ? S[4] > 0.6 * S[3] && S[5] < 0.33 * S[3] && kept.filter(Boolean).length >= 7 : S[4] > 0.8 * S[3] && kept.every(Boolean), say);
  }
});

test('a name on a mark beside the dot only where it is sure: after a roll call, or where the phones alone say the same as the clothes; in a Room without a roll call none at all', async () => {
  const P = { n: 0, right: 0, wrong: 0 }, run = async (space, n, call) => {
    const a = { ...P }; await marked(8, 40, (r) => ({ space, call, me: me(r), folk: party(r, n, { space }) }), ({ plate }, who) => { for (const m of Seen.list) if (m.on && m.o && m.k > 0.3 && !(plate && Math.abs(U.angDiff(plate.yaw, m.o.yaw)) < 3)) { a.n++; if (m.who !== null && m.nk > 0.3) { if (m.who === who(m.o).id) a.right++; else a.wrong++; } } });
    return { n: a.n, right: Math.round(1000 * a.right / a.n) / 10, wrong: Math.round(1000 * a.wrong / a.n) / 10 };
  };
  for (const [space, n, call, least, most] of [['room', 3, false, 0, 0], ['room', 5, false, 0, 0], ['yard', 3, false, 20, STANDS ? 6 : 4], ['field', 3, false, STANDS ? 46 : 50, 4], ['room', 2, false, 0, 0], ['room', 3, true, 70, 6], ['yard', 3, true, 75, 5]]) {
    const a = await run(space, n, call); assert.ok(a.n > 2000 && a.right >= least && a.wrong <= most, `${space} ${n}, ${call ? 'after a roll call' : 'no roll call'}: ${say(a)}`);
  }
});

/** Of 100 looks at somebody from t0 to t1: how many have the mark of an opponent, a white one without a name, a wrong name. pick(truth): about whom it is asked. */
async function sides(N, secs, make, spans, pick) {
  const out = spans.map(() => ({ n: 0, foe: 0, none: 0, wrong: 0 }));
  await marked(N, secs, make, ({ t }, who) => { const i = spans.findIndex((s) => t >= s[0] && t < s[1]); if (i < 0) return; for (const m of Seen.list) if (m.on && m.o && !m.o.miss && world.t - m.o.at < 0.2 && m.asked !== -9) { const q = who(m.o); if (!pick(q, t)) continue; const a = out[i]; a.n++; if (m.side === 1) a.foe++; if (m.side === 0 && m.who === null) a.none++; if (m.who !== null && m.who !== q.id) a.wrong++; } });
  return out.map((a) => ({ n: a.n, foe: Math.round(100 * a.foe / Math.max(1, a.n)), none: Math.round(100 * a.none / Math.max(1, a.n)), wrong: Math.round(100 * a.wrong / Math.max(1, a.n)) }));
}
const passer = (k, at, d, from = 0) => { const wear = clothes(U.makeRng(k + 90)); return (t) => (t < from ? [] : [{ x: Math.sin(at * U.DEG) * d, z: -Math.cos(at * U.DEG) * d, wear }]); };
test('a duel, and somebody else walks in: red at first, for it might be my friend; then a white mark without a name, and no shot at him counts for my friend; my friend stays red all the time', async () => {
  for (const beside of [true, false]) {      // both in one picture, or he alone
    const make = (r, k) => ({ space: 'room', me: me(r), fire: () => beside, strangers: passer(k, beside ? 16 : 150, 3.5, 14), goal: (t, l) => (t > 14 && !beside ? l.find((s) => s.id === null) || l[0] : l[0]), folk: [one('b', { at: spotAt(0, 3), face: (t) => 180 + 40 * Math.sin(t), off: off(r, 6), comp: gauss(r) * 15 })] });
    const him = await sides(12, 20, make, [[14, 14.5], [17, 20]], (q) => q.id === null), b = await sides(12, 20, make, [[1, 20]], (q) => q.id === 'b'), all = `${beside ? 'both' : 'alone'}: ${say(him)}, my friend ${say(b)}`;
    assert.ok(him[1].none >= (beside ? 75 : 55), all); if (beside) assert.ok(him[1].wrong <= 20, all); assert.ok(b[0].foe >= 99 && b[0].wrong === 0, all); if (!beside) assert.ok(him[0].none <= 30, all);
  }
});
test('a friend and somebody else in one picture, and I keep on shooting at the other one: insisting does not make him my friend', async () => {
  const make = (r, k) => ({ space: 'room', me: me(r), strangers: passer(k, 18, 3.5, 12), goal: (t, l) => (t > 14 ? l.find((s) => s.id === null) || l[0] : l[0]), folk: [one('b', { at: spotAt(0, 3), face: (t) => 180 + 40 * Math.sin(t), off: off(r, 6), comp: gauss(r) * 15 })] });
  const him = await sides(12, 22, make, [[17, 22]], (q) => q.id === null); assert.ok(him[0].none >= 75 && him[0].wrong <= 20, say(him));
});
test('three friends with names, and a fourth person in the picture: a white mark and no name on him', async () => {
  const make = (r, k) => ({ space: 'yard', call: true, me: me(r), strangers: passer(k, 22, 6), goal: (t, l) => l[Math.floor(t / 2) % 3], folk: [-20, -6, 8].map((a, i) => one('b' + i, { at: spotAt(a, 6), face: () => 180, off: off(r, 6), comp: gauss(r) * 15 })) });
  const him = await sides(12, 12, make, [[5, 12]], (q) => q.id === null), us = await sides(12, 12, make, [[1, 12]], (q) => q.id !== null), all = `${say(him)}, we ${say(us)}`; assert.ok(him[0].none >= (STANDS ? 55 : 65) && him[0].wrong <= (STANDS ? 11 : 8), all); assert.ok(us[0].foe >= 99, all);      // the others wear nearly what one of us wears: in doubt red
});
test('two friends with names and a fourth person in one picture: a shot at him is none at a friend who stands there in the clothes of the roll call, whatever the phone has learnt since; and every shot at a friend still counts', async () => {
  const make = (r, k) => ({ space: 'yard', call: true, me: me(r), strangers: passer(k, 20, 6), goal: (t, l) => (t < 3 ? l[0] : t < 6 ? l[1] : l.find((q) => q.id === null)), fire: (t) => t % 2 < 0.5, phases: [['friends', 1, 6], ['him', 6.5, 14]],
    folk: [[0, 6], [-9, 4.2]].map(([a, d], i) => one('b' + i, { at: spotAt(a, d), face: () => 180 + a, off: off(r, 6), comp: gauss(r) * 15 })) });
  const [us, him] = await tally(24, 14, make), all = JSON.stringify([us, him]); assert.ok(him.astray <= 15, all); assert.ok(us.hits >= 97, all);
});
test('a friend never loses his red mark: in the first looks, when he comes back with his back to me, and when he looks quite different from there', async () => {
  const back = (w, r) => ({ mid: w.mid.map((v, i) => v + gauss(r) * [1, 0.8, 0.8, 0.5, 0.8, 0.6, 0.5, 0.5, 0.4, 0.5, 0.8][i]), lights: w.lights });      // the same trousers, and another picture on the shirt
  const make = (r, k) => { const f = one('b', { at: (t) => (t % 9 < 6 ? [0, -3] : [3, 0.5]), face: (t) => (t % 18 < 9 ? 180 : 10), off: off(r, 6), comp: gauss(r) * 15 }); let own = null, other = null; Object.defineProperty(f, 'wear', { get: () => (f.t0 !== undefined && (world.t - f.t0) % 18 >= 9 ? other : own), set: (v) => { own = v; other = back(v, U.makeRng(k + 7)); } }); f.t0 = undefined; f.at = ((g) => (t) => { f.t0 = world.t - t; return g(t); })(f.at); return { space: 'room', me: me(r), goal: (t, l) => (t % 9 < 6 ? l[0] : { true: 0, d: 3 }), folk: [f] }; };
  for (const fire of [true, false]) { const a = await sides(16, 36, (r, k) => ({ ...make(r, k), fire: () => fire }), [[0, 9], [9, 36]], (q) => q.id === 'b'); assert.ok(a[0].foe === 100 && a[1].foe >= 98, `${fire}: ${say(a)}`); }
});

/** A duel where my dot stays on my friend and I shoot all the time. o: make(r, k) -> { folk, ...match }, from, to: seconds that count -> for every match { n: shots that met him, no: how many of them count for nobody, run: the longest run of those }. */
async function kept(N, secs, make, from = 1, to = secs) {
  const out = [];
  for (let k = 0; k < N; k++) {
    const r = U.makeRng(k * 19 + 3), h = hand(r), o = make(r, k), shots = [], a = { n: 0, no: 0, run: 0 }; let run = 0, now = null; dressed(o.folk, U.makeRng(k + 400), !!o.call); if (o.wear) o.wear(o.folk); read(U.makeRng(k + 9));
    await match({ seed: k + 1, ms: 100, me: me(r), fire: () => true, dot: (t, l) => { const q = l[0], [x, y] = h(); now = now === null ? q.true : now + U.angDiff(q.true, now) * 0.14; return [now + x, Math.atan(-0.3 / q.d) / U.DEG + y]; }, ...o,
      each: ({ t, spot: [q, ...l], yaw, pitch, fired }) => { if (t < from || t >= to || !onBody(q, yaw, pitch) || l.some((s) => s.d < q.d + 0.1 && Math.abs(U.angDiff(s.yaw, q.yaw)) * U.DEG < 0.5 / s.d)) return; shots.push(...fired); } }, secs);
    for (const s of shots) { a.n++; if (s.who) run = 0; else { a.no++; a.run = Math.max(a.run, ++run); } } out.push(a);
  }
  return out;
}
/** Two people who walk to and fro where the two of us play. */
const walkers = (r, d) => { const l = [0, 1].map(() => { const a = r() * 6.28, w = 0.1 + 0.25 * r(), q = r() * 6, wear = clothes(r); return (t) => ({ x: Math.sin(t * w + a) * d * 1.1, z: -d * (1 + 0.35 * Math.sin(t * w * 0.7 + q)), wear }); }); return (t) => l.map((f) => f(t)); };
const plays = (r, d) => { const ph = r() * 6, at = (t) => [Math.sin(t * 0.3 + ph) * d * 0.5, -d + 0.3 * d * Math.sin(t * 0.23 + ph)]; return one('b', { off: off(r, 6), comp: gauss(r) * 15, at, face: (t) => (Math.sin(t * 0.9 + ph) > -0.3 ? Math.atan2(-at(t)[0], at(t)[1]) / U.DEG : 180 + 100 * Math.sin(t)) }); };
test('a duel, and two others walk about: a shot at my friend counts, also when his clothes or the tie of our phones have been taken for theirs', async () => {
  for (const [space, d] of [['yard', 6], ['room', 3]]) for (const tie of [false, true]) {
    const was = Ties.of, T = { yaw: 0, dist: 0, aside: 2, along: 0.3, dir: null }; let at = 0;
    if (tie) Ties.of = (v, now, dir = null) => { const q = world.people[1]; if (!q || (world.t - at) % 20 < 8) return null; T.yaw = q.yaw; T.dist = q.d; T.dir = dir; return T; };      // now and then it has him where somebody else stands
    try {
      const l = await kept(10, 60, (r) => { at = world.t + 100; return { space, folk: [plays(r, d)], strangers: walkers(r, d) }; }), all = `${space}, ${tie ? 'a tie that is wrong' : 'no tie'}: ${say(l)}`;
      for (const a of l) assert.ok(a.n > 200 && a.no <= 0.05 * a.n && a.run <= 20, all);
    } finally { Ties.of = was; }
  }
});
/** Looks nearly like w, `far` (apart() in outfit.js) from it. */
const nearly = (w, far) => ({ mid: w.mid.map((v, i) => v + (i % 2 ? 1 : -1) * Math.sqrt(far)), lights: w.lights });
test('a duel after a roll call, and somebody walks by who looks a little like my friend: the one under the dot who fits better is not "over there", and no shot at him is refused', async () => {
  const own = Float64Array.from(clothes(U.makeRng(5)).mid), like = (far) => own.map((v, i) => v + (i % 2 ? 1 : -1) * Math.sqrt(far)), was = G.pose.others, players = G.players; delete Cloth.look; Cloth.clear(); Cloth.night = false;
  G.players = new Map([['me', { id: 'me', isMe: true }], ['ben', { id: 'ben', foe: true, alive: true, x: 0, z: -8, ryaw: 180 }]]); Cloth.folk(new Set(['ben'])); Cloth.named('ben', [Array.from(own, (v) => Math.round(v * 10))], 1); G.pose.others = [{ id: 901, at: 3, since: 1, yaw: 0, away: 8, miss: 0 }, { id: 902, at: 3, since: 1, yaw: 20, away: 8, miss: 0 }];
  try {
    for (let t = 1; t < 3; t += 0.5) { Cloth.look(901, like(0.2), true, t); Cloth.look(902, like(0.9), true, t); } const s = Cloth.ids.indexOf('ben'); assert.ok(Cloth.wearer(902, s) && Cloth.off(902, s) > Cloth.off(901, s) + 0.3, `${Cloth.off(901, s)} ${Cloth.off(902, s)}`);
    assert.equal(isBeside('ben', 901), false, 'the one under the dot wears what he wore at the roll call'); assert.equal(isBeside('ben', 902), true, 'somebody beside him who fits worse is not him');
  } finally { G.pose.others = was; G.players = players; Cloth.clear(); }
  for (const [space, d] of [['yard', 8], ['room', 3]]) {
    const l = await kept(12, 30, (r) => { const f = plays(r, d), a = r() * 6.28, far = 0.6 + 0.6 * r(); return { space, call: true, folk: [f], strangers: (t) => [{ x: Math.sin(t * 0.2 + a) * d * 0.7, z: -d * 1.05, wear: nearly(f.wear, far) }] }; });
    const n = l.reduce((a, b) => a + b.n, 0), no = l.reduce((a, b) => a + b.no, 0); assert.ok(n > 1200 && no <= 0.03 * n && l.every((a) => a.no <= 0.2 * a.n), `${space}: ${no} of ${n} refused, ${say(l)}`);      // what is left is one match in which the light on my friend changes so much that the other one looks more like the roll call
  }
});
test('a duel: he comes back into the picture with his back to me, and looks quite different from there: what stands over him is red, and every shot at him counts', async () => {
  for (const [space, d] of [['room', 3], ['yard', 7]]) for (const gun of ['pulse', 'longshot']) {
    const still = [0, 1, 2, 3].map(() => new Array(11).fill(0)), other = (w) => ({ mid: w.mid.map((v, i) => v + (i % 2 ? 1.5 : -1.5)), lights: still });      // about 2.4 from himself, as an open dark jacket over a light shirt was from behind
    const l = await kept(12, 19, (r) => { const f = one('b', { at: (t) => [Math.sin(t * 0.5) * 0.5, -d - (t > 15 ? (t - 15) * 0.4 : 0)], face: (t) => (t < 15 ? 180 + 25 * Math.sin(t) : 20 * Math.sin(t)), off: off(r, 6), comp: gauss(r) * 15, parts: (t) => ({ hidden: t > 12 && t < 15 }) }); let t0 = 1e9;
      return { space, folk: [f], wear: ([p]) => { const own = { ...p.wear, lights: still }, back = other(own); Object.defineProperty(p, 'wear', { get: () => (world.t - t0 > 13 ? back : own) }); }, fire: (t) => gun === 'pulse' || Math.floor(t * 20) % 2 === 0, dot: ((h) => (t, q) => { t0 = world.t - t; if (t < 0.1) { G.self.weapon = gun; G.self.slots = [gun, gun, gun]; } const [x, y] = h(); return [q[0].true + x, Math.atan(-0.3 / q[0].d) / U.DEG + y]; })(hand(r)) }; }, 15.8, 19);
    const n = l.reduce((a, b) => a + b.n, 0), no = l.reduce((a, b) => a + b.no, 0); assert.ok(n > (gun === 'pulse' ? 200 : 12) && no <= 0.02 * n, `${space} ${gun}: ${no} of ${n} refused, ${say(l)}`);
  }
});

test('a friend whom I have just tagged, and who stays where he stands: never the white mark of a stranger on him, with the dot on him or on somebody else, after a roll call and without one', async () => {
  for (const space of ['room', 'yard']) for (const call of [true, false]) for (const goal of ['ben', 'cara']) {
    let n = 0, white = 0, odd = 0, red = 0, cara = 0, all = 0; for (let k = 0; k < 6; k++) {
      const r = U.makeRng(k * 31 + 5), h = hand(r), d = space === 'room' ? 3 : 6, mk = (id, a, x) => one(id, { at: spotAt(a, d), face: (t) => 180 + a + 20 * Math.sin(t + a), off: off(r, 6), comp: gauss(r) * 15, ...x }), folk = [mk('ben', -9, { alive: (t) => t < 8 }), mk('cara', 9)]; dressed(folk, U.makeRng(k + 400), call); read(r); Seen.clear(); let told = false;
      await match({ seed: k + 1, ms: 100, space, me: me(r), folk, fire: (t) => t < 8 || t > 9, dot: (t, l) => { const [x, y] = h(), q = l.find((p) => p.id === (t < 8.6 ? (t > 6 || Math.floor(t / 2) % 2 === 0 ? 'ben' : 'cara') : goal)); return [q.true + x, Math.atan(-0.3 / q.d) / U.DEG + y]; },
        each: ({ t, spot }) => { Seen.update(1 / 60, world.t, R); if (t >= 8 && !told) { told = true; Client.onMessage({ t: 'ev', e: [{ k: 'kill', by: 'me', to: 'ben', src: 'pulse' }] }); } if (t < 9) return;
          for (const q of spot) { const o = G.pose.others.find((e) => !e.miss && Math.abs(U.angDiff(e.yaw, q.yaw)) < 4), m = o && Seen.list.find((e) => e.on && e.o === o && e.k > 0.3); if (!o) continue; if (q.id === 'cara') { all++; if (m && m.side === 0 && !m.who) cara++; continue; } n++; if (o.odd) odd++; if (m && m.side === 0) white++; if (m && m.side === 1) red++; } } }, 14);
    }
    const s = `${space}, ${call ? 'roll call' : 'none'}, dot on ${goal}: ${n} frames, white ${white}, none of us ${odd}, red ${red}; the other one white ${cara} of ${all}`; assert.ok(n > 500, s); assert.ok(odd < 0.01 * n, s); if (call) assert.ok(white < 0.02 * n && red < 0.06 * n, s);      // without a roll call it may be either of the two: a mark without a side for a while, but never "none of us"
  }
});

test('this was played on a phone that knows how people stand, or on one that does not', () => assert.equal(world.stood > 1000, process.env.POINTS === '1', String(world.stood)));
