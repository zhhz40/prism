// How the last real-world match ran on this phone (src/client/lastmatch.js), and what the phone check makes of it (src/client/check.js).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { makeLast, lastOf } from '../../src/client/lastmatch.js';
import { checkCode, checkFrom, rowsOf, heldLine, EMPTY } from '../../src/client/check.js';

const near = (a, b, e, why) => assert.ok(Math.abs(a - b) <= e, (why || '') + ' ' + a + ' for ' + b);
/** A match of our own making. beat(t): ms to the next picture at second t; see(t): what the parts say then. */
function match(L, beat, secs, see = {}, from = 100, state = 'play') {
  let t = from, film = 0; const at = (k, s) => (typeof see[k] === 'function' ? see[k](s) : see[k]);
  while (t < from + secs) { const s = t - from; film = s * (at('rate', s) || 30); L.frame(t, state, () => ({ held: !!at('held', s), tier: at('tier', s) || 0, heat: at('heat', s) || 0, w: 1920, h: 1080, film, cover: at('cover', s) || [0, 0], find: at('find', s) || [0, 0] })); t += beat(s) / 1000; }
  return t;
}
test('sixty at first, held at thirty by the browser later: both numbers, that it was held, and the rest as it was at the end', () => {
  const kept = [], L = makeLast((r) => kept.push(r)), t = match(L, (s) => (s < 12 ? 1000 / 60 : 1000 / 30), 80, { held: (s) => s > 13, tier: 1, heat: (s) => (s > 60 ? 2 : 0), cover: (s) => [180, Math.floor(s / 2)] }); assert.equal(kept.length, 0, 'nothing is written while it runs');
  L.frame(t, '', () => null); assert.equal(kept.length, 1); const r = kept[0]; near(r.first, 60, 1); near(r.end, 30, 1); near(r.secs, 80, 1.5); near(r.cam, 30, 1); assert.deepEqual([r.held, r.tier, r.heat, r.w, r.h, r.cover, r.find], [2, 1, 2, 1920, 1080, 180, 0]);
  L.frame(t + 1, '', () => null); assert.equal(kept.length, 1, 'once');
});
test('held for a while only, and never', () => {
  for (const [held, want] of [[(s) => s > 20 && s < 40, 1], [() => false, 0]]) { let r = null; const L = makeLast((x) => { r = x; }); L.frame(match(L, () => 16.7, 70, { held }), '', () => null); assert.equal(r.held, want); }
});
test('time away and a pause are no slow pictures, a match of a moment is not kept, and a network that did not look says nothing', () => {
  let r = null; const L = makeLast((x) => { r = x; }), see = { find: [90, 7], cover: [250, 0] }; let t = match(L, () => 1000 / 60, 20, see); t = match(L, () => 1000 / 60, 8, see, t + 40); t = match(L, () => 400, 30, see, t, 'wait'); t = match(L, () => 1000 / 60, 5, see, t);
  L.frame(t, '', () => null); near(r.first, 60, 1); near(r.end, 60, 1); near(r.secs, 33, 1); assert.deepEqual([r.find, r.cover], [0, 0], 'the looks of an earlier match are not this one\'s');
  r = null; L.frame(match(L, () => 16, 3, {}, t + 1), '', () => null); assert.equal(r, null);
});
test('put away in the middle for good: what there was is kept, and the match goes on counting if he comes back', () => {
  const kept = [], L = makeLast((x) => kept.push(x)); let t = match(L, () => 16.7, 30); L.hide(); assert.equal(kept.length, 1); near(kept[0].secs, 30, 1.5); t = match(L, () => 33.4, 30, {}, t + 5); L.frame(t, '', () => null); assert.equal(kept.length, 2); near(kept[1].secs, 60, 2); near(kept[1].end, 30, 1); L.hide(); assert.equal(kept.length, 2);
});
test('a part that throws or knows nothing does no harm; what was saved is not believed blindly', () => {
  let r = null; const L = makeLast((x) => { r = x; }); let t = 5; for (; t < 20; t += 0.02) L.frame(t, 'play', () => { throw new Error('no'); }); L.frame(t, '', () => null); near(r.first, 50, 1); assert.equal(r.w, 0);
  for (const x of [null, undefined, 7, 'a', [], {}, { secs: 'x' }, { secs: NaN }]) assert.equal(lastOf(x), null);
  const w = lastOf({ secs: 90, first: '<b>', end: 1e99, held: 9, tier: -4, w: 1920, h: 1080, junk: 'x' }); assert.deepEqual([w.first, w.held, w.tier, w.w, w.h, 'junk' in w], [0, 2, 0, 1920, 1080, false]); assert.ok(w.end < 1000);
});

const FULL = { ...EMPTY, os: 'iOS', osv: 26, model: 'iPhone', browser: 'Safari', bv: 26, chip: 'Apple GPU', fps: 60, slow: 20, cam: { w: 1920, h: 1080, fps: 30, delay: 96 }, turn: 60, north: true, step: 60, find: { state: 'on', why: '', ms: 40, where: 'worker', gpu: true }, line: 2, sound: 2, cores: 4 };
const LAST = { secs: 130, first: 60, end: 30, held: 2, tier: 1, heat: 2, w: 1920, h: 1080, cam: 30, cover: 176, find: 0 };
test('the code carries it in eight letters more; a phone without a match has the same 24 as before, and an old code is read as ever', () => {
  const old = checkCode(FULL); assert.match(old, /^PC(-[2-9A-HJ-NP-Z]{4}){6}$/); assert.equal(checkFrom(old).last, null); assert.equal(checkFrom(old).held, false);
  // written down before there was anything about matches in it
  assert.deepEqual([checkFrom(OLD).browser, checkFrom(OLD).bv, checkFrom(OLD).chip, checkFrom(OLD).fps, checkFrom(OLD).cam.w, checkFrom(OLD).mem], ['Chrome', 143, 'Adreno 740', 58, 1280, 8]); assert.equal(checkFrom(OLD).last, null);
  const code = checkCode({ ...FULL, last: LAST }); assert.match(code, /^PC(-[2-9A-HJ-NP-Z]{4}){8}$/); const r = checkFrom(code.toLowerCase()); assert.ok(r); assert.deepEqual([r.os, r.bv, r.chip, r.cam.w, r.find.ms, r.cores], ['iOS', 26, 'Apple GPU', 1920, 40, 4]);
  const l = r.last; assert.deepEqual([l.first, l.end, l.held, l.tier, l.heat, l.w, l.h, l.cam, l.cover, l.find], [60, 30, 2, 1, 2, 1920, 1080, 30, 176, 0]); near(l.secs, 130, 16);
  assert.equal(checkFrom(checkCode({ ...FULL, held: true })).held, true); assert.equal(checkFrom(checkCode({ ...FULL, held: true })).last, null);
  let same = 0; for (let i = 3; i < code.length; i++) if (code[i] !== '-') for (const c of '27KZ') { const x = code.slice(0, i) + c + code.slice(i + 1); if (x !== code && checkFrom(x)) same++; } assert.ok(same <= 2, 'slips not noticed: ' + same);
  assert.equal(checkFrom(code.slice(0, -5)), null, 'a part of it is no code'); assert.ok(checkFrom(checkCode({ ...FULL, held: true, last: { secs: 9e9, first: 1e6, end: -4, held: 7, tier: 40, heat: 40, w: 9, h: 9, cam: 999, cover: 1e9, find: 1e9 } })), 'wild numbers fit too');
});
const OLD = 'PC-5G7T-66XW-AEV6-ALYC-TX8C-96YP';
test('the page: one more row in plain words only after a match, and one plain line when the browser held the game back', () => {
  assert.equal(rowsOf(FULL, true).length, 12); assert.equal(heldLine(FULL), '');
  const row = (l) => { const a = rowsOf({ ...FULL, last: { ...LAST, ...l } }, true); assert.equal(a.length, 13); return a[12]; };
  assert.deepEqual([row({}).label, row({}).value, row({}).mark], ['Last match', '60 a second at first, 30 at the end', 'meh']); assert.deepEqual([row({ end: 58, held: 0 }).value, row({ end: 58, held: 0 }).mark], ['58 a second', 'ok']); assert.equal(row({ end: 20, held: 0 }).mark, 'bad'); assert.equal(row({ first: 30 }).value, '30 a second');
  const say = heldLine({ ...FULL, last: LAST }); assert.match(say, /^Your browser held the game at 30 pictures a second\. .*Low Power Mode off.*cool down\.$/); assert.equal(heldLine({ ...FULL, held: true }), say); assert.equal(heldLine({ ...FULL, last: { ...LAST, held: 0 } }), '');
  assert.doesNotMatch(heldLine({ ...FULL, os: 'Android', last: LAST }), /Low Power Mode/, 'that is the iPhone\'s name for it'); assert.match(heldLine({ ...FULL, os: 'Android', last: LAST }), /cool down\.$/);
});
test('it stays on the phone: written into the profile, sent nowhere', () => {
  const s = readFileSync(new URL('../../src/client/lastmatch.js', import.meta.url), 'utf8'), main = readFileSync(new URL('../../src/main.js', import.meta.url), 'utf8'); assert.doesNotMatch(s, /fetch\(|Net\b|send|localStorage/); assert.match(main, /G\.profile\.last = /);
  for (const f of ['net/net.js', 'client/client.js', 'host/host.js']) assert.doesNotMatch(readFileSync(new URL('../../src/' + f, import.meta.url), 'utf8'), /profile\.last/, f);
});
