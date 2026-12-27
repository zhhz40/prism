// The phone check (src/client/check.js): names of phones and browsers, the short code, and a whole run with a phone that is not real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { whatPhone, chipName, checkCode, checkFrom, rowsOf, heldLine, runCheck, EMPTY } from '../../src/client/check.js';

const IOS26 = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.1 Mobile/15E148 Safari/604.1';
const PIXEL = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
test('which phone and browser: an iPhone tells it by the version of its browser, Android by the hints', () => {
  const a = whatPhone(IOS26, null, 5); assert.deepEqual([a.os, a.osv, a.model, a.browser, a.bv], ['iOS', 26, 'iPhone', 'Safari', 26]);
  const b = whatPhone(PIXEL, { model: 'Pixel 8', platformVersion: '16.0.0', fullVersionList: [{ brand: 'Not A(Brand', version: '8.0.0.0' }, { brand: 'Google Chrome', version: '143.0.7499.40' }] }, 5); assert.deepEqual([b.os, b.osv, b.model, b.browser, b.bv], ['Android', 16, 'Pixel 8', 'Chrome', 143]);
  const c = whatPhone(PIXEL, null, 5); assert.deepEqual([c.os, c.model, c.browser], ['Android', '', 'Chrome']); assert.equal(c.osv, 0, 'every Chrome says "Android 10; K" there: not believed');
  const t = (ua, n = 5) => { const x = whatPhone(ua, null, n); return [x.os, x.osv, x.browser, x.bv]; };
  assert.deepEqual(t('Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/29.0 Chrome/136.0.0.0 Mobile Safari/537.36'), ['Android', 14, 'Samsung', 29]);
  assert.deepEqual(t('Mozilla/5.0 (Android 15; Mobile; rv:153.0) Gecko/153.0 Firefox/153.0'), ['Android', 15, 'Firefox', 153]);
  assert.deepEqual(t('Mozilla/5.0 (iPhone; CPU iPhone OS 26_1_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.7499.38 Mobile/15E148 Safari/604.1'), ['iOS', 26, 'Chrome', 143]);
  assert.deepEqual(t('Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 400.0'), ['iOS', 18, 'In an app', 0]);
  assert.deepEqual(t('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.0 Safari/605.1.15', 5), ['iOS', 27, 'Safari', 27], 'an iPad says it is a Mac');
  assert.equal(whatPhone('', null, 0).os, 'Other');
});
test('the chip in short', () => {
  assert.equal(chipName('ANGLE (Qualcomm, Adreno (TM) 740, OpenGL ES 3.2)'), 'Adreno 740'); assert.equal(chipName('Mali-G715-Immortalis MC11'), 'Mali-G715'); assert.equal(chipName('Apple GPU'), 'Apple GPU');
  assert.equal(chipName('ANGLE (Samsung Xclipse 940) on Vulkan 1.3'), 'Xclipse 940'); assert.equal(chipName('PowerVR B-Series BXM-8-256'), 'PowerVR'); assert.equal(chipName(''), ''); assert.ok(chipName('ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)').length < 24);
});
const FULL = { ...EMPTY, os: 'Android', osv: 16, model: 'Pixel 8', browser: 'Chrome', bv: 143, chip: 'Adreno 740', fps: 58, slow: 24, cam: { w: 1280, h: 720, fps: 30, delay: 96 }, turn: 60, north: true, step: 60, find: { state: 'on', ms: 40, where: 'worker', gpu: true },
  cover: { route: 'gpu', why: '', here: true, ms: 120, state: 'on', step: 0 }, line: 2, sound: 2, mem: 8, cores: 8 };
const checkCodeBefore = checkCode(FULL);
test('the code: all of it in 24 letters that can be read aloud, and back; a slip is noticed', () => {
  const code = checkCode(FULL); assert.match(code, /^PC-([2-9A-HJ-NP-Z]{4}-){5}[2-9A-HJ-NP-Z]{4}$/); const r = checkFrom(' ' + code.toLowerCase().replace(/-/g, ' ')); assert.ok(r);
  assert.deepEqual([r.os, r.osv, r.browser, r.bv, r.chip, r.cam.w, r.cam.h, r.cam.fps, r.north, r.find.where, r.find.gpu, r.find.state, r.cover.route, r.cover.here, r.cover.state, r.line, r.sound, r.mem, r.cores], ['Android', 16, 'Chrome', 143, 'Adreno 740', 1280, 720, 30, true, 'worker', true, 'on', 'gpu', true, 'on', 2, 2, 8, 8]);
  for (const [a, b, e] of [[r.fps, 58, 1], [r.slow, 24, 2], [r.cam.delay, 96, 4], [r.turn, 60, 2], [r.step, 60, 2], [r.find.ms, 40, 4], [r.cover.ms, 120, 4]]) assert.ok(Math.abs(a - b) <= e, a + ' for ' + b);
  assert.equal(checkFrom(code.slice(0, 10) + (code[10] === 'A' ? 'B' : 'A') + code.slice(11)), null); assert.equal(checkFrom('hello'), null); assert.equal(checkFrom(''), null);
  let same = 0; for (let i = 3; i < code.length; i++) if (code[i] !== '-') for (const c of '27KZ') { const x = code.slice(0, i) + c + code.slice(i + 1); if (x !== code && checkFrom(x)) same++; } assert.ok(same <= 2, 'slips not noticed: ' + same);
  for (const o of [EMPTY, { ...FULL, fps: 9999, slow: -4, bv: 4000, osv: NaN, mem: 0.5, cores: 200, cam: { w: 3024, h: 4032, fps: 240, delay: 9000 }, cover: { route: '', why: 'hot', here: false, ms: 1e9, state: 'off', step: 2 } }]) assert.ok(checkFrom(checkCode(o)), 'wild numbers fit too');
  assert.equal(checkFrom(checkCode({ ...FULL, cover: { route: '', why: 'memory', here: false, ms: 0, state: 'off', step: 0 } })).cover.why, 'memory');
});
test('what the player reads: twelve rows in plain words, each with a mark, none longer than fits', () => {
  const rows = rowsOf(FULL, true), v = (k) => rows.find((r) => r.k === k); assert.equal(rows.length, 12);
  assert.equal(v('phone').value, 'Pixel 8, Android 16'); assert.equal(v('browser').value, 'Chrome 143'); assert.equal(v('camera').value, '1280 x 720, 30 a second'); assert.equal(v('cover').value, 'Works'); assert.deepEqual([v('find').value, v('turn').value, v('step').value, v('fps').label, v('fps').value], ['Quick', 'Works', 'Works', 'Screen', '58 a second'], 'words; the numbers are in the code'); assert.match(v('line').value, /network not tested/, 'both ends are on this phone: it never says that friends can be reached'); assert.ok(rows.every((r) => r.mark === 'ok'));
  const none = rowsOf(EMPTY, true); assert.ok(none.every((r) => r.value && !/undefined|NaN|null|0 a second/.test(r.value)), JSON.stringify(none)); assert.equal(none.find((r) => r.k === 'camera').mark, 'bad'); assert.ok(rowsOf(EMPTY, false).every((r) => r.value)); assert.equal(rowsOf({ ...FULL, find: { ...FULL.find, state: 'failed', why: 'load' } }, true).find((r) => r.k === 'find').value, 'Did not load');
  for (const why of ['old', 'slow', 'memory', 'net', 'space', 'files', 'error', 'hot', 'wrong']) { const r = rowsOf({ ...FULL, cover: { route: '', why, here: false, ms: 0, state: 'off', step: 0 } }, true).find((x) => x.k === 'cover'); assert.ok(r.value.length > 5 && r.value.length < 32, why + ': ' + r.value); }
  const scan = rowsOf({ ...FULL, cover: { route: 'gpu', why: '', here: false, ms: 0, state: 'absent', step: 0, wire: 22e6 } }, true).find((x) => x.k === 'cover');
  assert.equal(scan.value, 'Can do it, not downloaded yet'); assert.equal(scan.label, 'Real cover', 'the name it has in Settings and on its card');
});
test('the game on the home screen of an iPhone is in the right place, and its version is not guessed', () => {
  const ua = (v) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${v} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148`, of = (v, home) => { const x = whatPhone(ua(v), null, 5, home); return [x.os, x.osv, x.browser, x.bv]; };
  assert.deepEqual(of('17_5', true), ['iOS', 17, 'Safari', 0]); assert.deepEqual(of('18_6', true), ['iOS', 0, 'Safari', 0], '18 is what every later system says too'); assert.deepEqual(of('17_5', false), ['iOS', 17, 'In an app', 0]);
  const row = (home) => rowsOf({ ...FULL, ...whatPhone(ua('18_6'), null, 5, home) }, true).find((x) => x.k === 'browser'); assert.deepEqual([row(true).value, row(true).mark], ['Home screen', 'ok']); assert.equal(row(false).mark, 'bad');
  assert.equal(rowsOf({ ...FULL, ...whatPhone(ua('18_6'), null, 5, true) }, true)[0].value, 'iPhone');
});
test('a browser without big whole numbers still opens the game: the check only has no code there', async () => {
  assert.doesNotMatch(readFileSync(new URL('../../src/client/check.js', import.meta.url), 'utf8'), /\b\d+n\b/, 'written as 251n the build makes it a call while the page loads');
  const keep = globalThis.BigInt; globalThis.BigInt = undefined;
  try { const m = await import('../../src/client/check.js?old'); assert.equal(m.checkCode(FULL), ''); assert.equal(m.checkFrom(checkCodeBefore), null); } finally { globalThis.BigInt = keep; }
});

/** A page that is not there: frames come from a clock of ours, sensors from the test. */
function world(o = {}) {
  const L = {}, W = { t: 1000, log: [], L }; let next = [];
  W.win = { addEventListener: (k, f) => { (L[k] = L[k] || new Set()).add(f); }, removeEventListener: (k, f) => { if (L[k]) L[k].delete(f); }, requestAnimationFrame: (f) => { next.push(f); return next.length; }, innerWidth: 844 };
  W.nav = { userAgent: PIXEL, maxTouchPoints: 5, hardwareConcurrency: 8, deviceMemory: 8, userAgentData: { getHighEntropyValues: async () => ({ model: 'Pixel 8', platformVersion: '16.0.0', fullVersionList: [{ brand: 'Google Chrome', version: '143.0.1' }] }) } };
  const vf = []; W.video = { videoWidth: 1280, videoHeight: 720, readyState: 4, requestVideoFrameCallback: (f) => { vf.push(f); }, cancelVideoFrameCallback() {} };
  const Vision = { state: 'off', ms: 0, delegate: 'GPU', where: 'worker', calm: 0, cutAt: -9, passes: 0, update(n) { W.looks = (W.looks || 0) + 1; this.cutAt = n; if (W.looks > 30) { this.state = 'on'; this.ms = 42; this.passes++; } } };
  W.mods = { Sensors: { vision: Vision, async prep(w) { W.log.push('prep'); W.want = w; return { camera: !o.nocam, motion: true, errors: [] }; }, stop() { W.log.push('stop'); }, poseAt: (t, x) => { x.yaw = 0; x.pitch = 0; x.roll = 0; return true; }, cameraDelay: () => 0.09 },
    Sound: { lab: { state: () => ({ unlocked: true, state: 'running' }) } }, Engine: { chip: () => 'Adreno (TM) 740', stats: () => ({ hz: 60 }) },
    Depth: { state: 'absent', why: '', ms: 0, async can() { return o.old ? { route: '', why: 'old' } : { route: 'gpu', why: '' }; }, async has() { return !!o.files; }, size: () => ({ wire: 22e6 }), async start() { W.log.push('look'); this.state = 'on'; return true; }, update() { this.ms = 130; }, stop() { if (this.state === 'on') W.log.push('unlook'); this.state = 'rest'; }, step: 0 } };
  W.rtc = o.nortc ? undefined : class { constructor(c) { W.log.push('rtc ' + (c && c.iceServers ? c.iceServers.length : 0)); this.iceGatheringState = 'complete'; } createDataChannel(n, x) { const ch = { readyState: 'connecting', x }; setTimeout(() => { ch.readyState = 'open'; if (ch.onopen) ch.onopen(); }, 5); return ch; } async createOffer() { return {}; } async createAnswer() { return {}; } async setLocalDescription() {} async setRemoteDescription() {} async addIceCandidate() {} close() { W.log.push('hung up'); } };
  W.env = { mods: W.mods, video: W.video, win: W.win, nav: W.nav, now: () => W.t / 1000, RTC: W.rtc, secs: 20, on: !!o.on, frames: null };
  W.play = async (p) => { let out = null, bad = null; p.then((r) => { out = r; }, (e) => { bad = e; }); for (let i = 0; i < 6000 && !out; i++) { W.t += W.beat ? W.beat(i) : 1000 / 60; if (W.jump && i === W.jump.at) W.t += W.jump.ms; if (!W.quiet) for (const f of L.deviceorientation || []) f({ alpha: 1, beta: 2, gamma: 3, ...W.heading }); if (!W.quiet) for (const f of L.devicemotion || []) f({ acceleration: { x: 0, y: 0, z: 0 } }); if (i % 60 === 0 && !W.quiet && !W.heading) for (const f of L.deviceorientationabsolute || []) f({ alpha: 1, beta: 2, gamma: 3, absolute: true }); if (i % 2) for (const f of vf.splice(0)) f(W.t, { captureTime: W.t - 60 }); const n = next; next = []; for (const f of n) f(W.t); if (i % 8 === 0) await new Promise((r) => setTimeout(r, 1)); else await null; if (bad) throw bad; } return out; };
  return W;
}
test('a run: about 20 seconds, everything measured, then all of it is put away', async () => {
  const w = world({ files: true }), seen = [], t0 = w.t, r = await w.play(runCheck(w.env, (x, part) => seen.push(part))); assert.ok(r, 'it ends'); assert.ok(w.t - t0 > 18000 && w.t - t0 < 24000, String(w.t - t0));
  assert.deepEqual([r.os, r.osv, r.model, r.browser, r.bv, r.chip, r.cam.w, r.cam.h, r.north, r.line, r.sound, r.mem, r.cores], ['Android', 16, 'Pixel 8', 'Chrome', 143, 'Adreno 740', 1280, 720, true, 2, 2, 8, 8]);
  for (const [k, a, b, e] of [['frames', r.fps, 60, 2], ['camera', r.cam.fps, 30, 2], ['turn', r.turn, 60, 3], ['step', r.step, 60, 3], ['delay', r.cam.delay, 90, 5]]) assert.ok(Math.abs(a - b) <= e, k + ' ' + a);
  assert.deepEqual([r.find.state, r.find.ms, r.cover.route, r.cover.here, r.cover.ms, r.cover.state], ['on', 42, 'gpu', true, 130, 'on']); assert.deepEqual(w.want, { camera: true, motion: true, vision: true });
  assert.ok(w.log.includes('unlook') && w.log.includes('stop') && w.log.filter((x) => x === 'hung up').length === 2, w.log.join()); assert.ok(w.log.includes('rtc 0'), 'no server is asked: the two ends of the line are both on this phone');
  assert.ok(Object.values(w.L).every((s) => s.size === 0), 'no listener is left'); assert.ok(seen.length > 10 && seen.every((v, i) => !i || v >= seen[i - 1]) && seen.at(-1) === 1);
});
test('a phone without anything: the run still ends, and a camera that was on before stays on', async () => {
  const w = world({ nocam: true, old: true, nortc: true, on: true }); w.video.videoWidth = 0; w.mods.Engine = null; w.mods.Sound = null; const r = await w.play(runCheck(w.env, () => {})); assert.ok(r); assert.equal(r.cam.w, 0); assert.equal(r.line, 0); assert.equal(r.cover.route, ''); assert.equal(r.cover.why, 'old'); assert.ok(!w.log.includes('stop')); assert.ok(!w.log.includes('look')); assert.ok(checkFrom(checkCode(r)));
});
test('closed in the middle: it stops at once and puts everything away', async () => {
  const w = world({ files: true }), stop = { now: false }, p = runCheck({ ...w.env, stop }, () => {}); setTimeout(() => { stop.now = true; }, 60); assert.equal(await w.play(p.then((r) => r || 'gone')), 'gone'); assert.ok(w.log.includes('stop')); assert.ok(Object.values(w.L).every((s) => s.size === 0));
});
test('closed while the camera is still opening: everything is let go at that moment, and nothing of whoever comes next is switched off', async () => {
  const w = world(), stop = { now: false }; let open; const S = w.mods.Sensors; S.prep = () => { w.log.push('prep'); return new Promise((r) => { open = r; }); };
  const p = runCheck({ ...w.env, stop }, () => {}); await null; stop.now = true; stop.end(); assert.deepEqual(w.log.filter((x) => x === 'prep' || x === 'stop'), ['prep', 'stop']);
  w.log.push('the next one opens it'); open({ camera: true }); assert.equal(await p, null); assert.equal(w.log.at(-1), 'the next one opens it'); assert.ok(Object.values(w.L).every((s) => s.size === 0));
});
test('refused is not the same as missing: the rows say so, the page can say what to tap, and the code keeps it', async () => {
  const w = world({ nocam: true }); w.video.videoWidth = 0; const say = 'Motion access was refused. Allow it.'; w.mods.Sensors.prep = async () => ({ camera: false, motion: false, refused: { camera: true, motion: true }, errors: ['Camera access was refused.', say] }); w.quiet = true; w.mods.Sensors.vision.update = () => {};
  const r = await w.play(runCheck(w.env, () => {})), v = (x) => Object.fromEntries(rowsOf(x, true).map((y) => [y.k, y.value])); for (const x of [r, checkFrom(checkCode(r))]) assert.deepEqual([v(x).camera, v(x).turn, v(x).step, v(x).north, v(x).find], ['Not allowed', 'Not allowed', 'Not allowed', 'Not allowed', 'Needs the camera']);
  assert.equal(r.help, 'Camera access was refused.'); assert.equal((await (async () => { const o = world(); return o.play(runCheck(o.env, () => {})); })()).help, '');
});
test('a phone that lies on the table: its turning sensor says nothing new, and that is no fault', () => {
  const v = (r, k) => rowsOf({ ...FULL, ...r }, true).find((x) => x.k === k); assert.deepEqual([v({ turn: 0 }, 'turn').value, v({ turn: 0 }, 'turn').mark], ['Turn the phone to test it', 'meh']); assert.equal(v({ turn: 0, step: 0 }, 'turn').value, 'No sensor');
});
test('an iPhone without a heading has no compass, as in the game', async () => {
  const run = async (e) => { const w = world(); w.heading = e; return (await w.play(runCheck(w.env, () => {}))).north; };
  assert.equal(await run({ webkitCompassHeading: 0, webkitCompassAccuracy: -1 }), false); assert.equal(await run({ webkitCompassHeading: null }), false); assert.equal(await run({ webkitCompassHeading: 0, webkitCompassAccuracy: 15 }), true);
});
test('put away in the middle and taken up again: the time away is not counted, so the numbers stay right', async () => {
  const w = world(); w.jump = { at: 400, ms: 60000 }; const t0 = w.t, r = await w.play(runCheck(w.env, () => {})); assert.ok(w.t - t0 > 78000 && w.t - t0 < 84000, 'it goes on to its 20 seconds: ' + (w.t - t0));
  for (const [k, a, b] of [['screen', r.fps, 60], ['camera', r.cam.fps, 30], ['turn', r.turn, 60], ['step', r.step, 60]]) assert.ok(Math.abs(a - b) <= 3, k + ' ' + a);
});
test('an even 30 on the home screen is the browser\'s doing and is said; a phone that is only slow is not told so; the last match comes out of the profile', async () => {
  const go = async (beat, last) => { const w = world(); w.beat = beat; w.env.last = last; return w.play(runCheck(w.env, () => {})); };
  const even = await go((i) => 33.3 + (i % 3) * 0.4); assert.equal(even.held, true); assert.equal(even.last, null); assert.match(heldLine(even), /battery saving off/);
  assert.equal((await go(() => 1000 / 60)).held, false); assert.equal((await go((i) => [16.7, 50, 33.3, 33.4, 16.7, 50][i % 6])).held, false); assert.equal((await go(() => 40)).held, false);
  const r = await go(null, { secs: 90, first: 60, end: 30, held: 2, tier: 0, heat: 0, w: 1920, h: 1080, cam: 30, cover: 0, find: 0 }); assert.equal(r.last.end, 30); assert.equal(rowsOf(r, true).length, 13); assert.match(heldLine(r), /held the game at 30/);
  assert.equal((await go(null, 'rubbish')).last, null);
});
test('the code of a phone held upright keeps the size of its camera, and why the finder of people failed', () => {
  const back = (o) => checkFrom(checkCode({ ...FULL, ...o })), up = back({ cam: { w: 1080, h: 1920, fps: 30, delay: 96 } }); assert.deepEqual([up.cam.w, up.cam.h], [1080, 1920]); const wide = back({}); assert.deepEqual([wide.cam.w, wide.cam.h], [1280, 720]);
  for (const why of ['load', 'slow', 'error']) assert.equal(back({ find: { ...FULL.find, state: 'failed', why } }).find.why, why);
});
test('the camera picture is really shown while it is measured (an iPhone may stop a hidden one), and not after', async () => {
  const w = world(); const log = []; w.env.show = (on) => log.push(on); await w.play(runCheck(w.env, () => {})); assert.deepEqual(log, [true, false]);
});
