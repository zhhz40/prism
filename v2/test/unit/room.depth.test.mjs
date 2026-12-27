// Real cover: the page's side of the network (src/room/depth.js) with a worker, files, a camera and a store that are not real.
import test from 'node:test';
import assert from 'node:assert/strict';
import { makeDepth, agentOf } from '../../src/room/depth.js';

const VIEW = { hfov: 66, ratio: 16 / 9, yaw: 10, pitch: -8, roll: 0, eye: 1.5 };
/** A whole phone. how: { route, has, down (the worker's answer to load), like, ms (a pass), silent } */
function phone(how = {}) {
  const h = { route: 'gpu', has: true, like: true, ms: 90, ...how }, P = { t: 100, workers: [], stored: { ...(how.stored || {}) }, asked: 0, got: 0, said: [], answers: [], mems: [], grabs: 0, frames: 0, spin: 10, timers: [], h };
  class W {
    constructor() { this.sent = []; this.dead = false; this.waited = 0; this.busy = false; P.workers.push(this); }
    postMessage(m, move) { if (this.dead) return; this.sent.push([m, move]); if (h.silent) return; const say = (d, ms = 0) => { P.timers.push([P.t + ms / 1000, () => { if (!this.dead) this.onmessage({ data: d }); }]); };
      if (m.t === 'load') say(h.down ? { t: 'down', why: h.down, text: 'x' } : { t: 'up', ms: 900, heap: 300 }, 5);
      if (m.t === 'try') say({ t: 'tried', ok: h.like, like: h.like ? 0.99 : 0.2, ms: typeof h.ms === 'function' ? h.ms(m.w) : h.ms, heap: 300 }, 5);
      if (m.t === 'turn' && this.busy) this.waited++; if (m.t === 'look') { this.busy = true; P.timers.push([P.t + (typeof h.ms === 'function' ? h.ms(m.w) : h.ms) / 1000 - 0.001, () => { this.busy = false; }]); if (m.pic && m.frame) say({ t: 'way', key: m.key, ok: !h.other }, 4); }
      if (m.t === 'look') { const ms = typeof h.ms === 'function' ? h.ms(m.w) : h.ms; say(h.bad ? { t: 'bad', id: m.id, text: 'lost' } : { t: 'look', id: m.id, d: new Float32Array(4), ...(h.cut ? { cut: new Float32Array(4), light: 77 } : null), rgba: new Uint8Array(16), w: m.w, h: m.h, fit: { good: true }, ms, all: ms + 10, heap: h.heap || 300 }, ms); if (!h.bad) say({ t: 'mem', W: 2, H: 2, low: -60, high: 40, now: P.t, inv: new Float32Array(4), sure: new Float32Array(4) }, ms + 3); }
      if (m.t === 'floor' && !m.on) say({ t: 'floor', ok: true, sure: 0.8, why: '', looks: 7, tilt: { x: 1, z: 0 }, hfov: 68, lensSure: 0.6 }, 40);
    }
    terminate() { this.dead = true; }
  }
  const files = { async has(r, all) { return h.has && (!all || h.run !== false); }, size: (r) => ({ wire: r ? 22e6 : 0, disk: r ? 22e6 : 0 }), async get(r, say) { P.got++; if (h.net) return { ok: false, why: 'net' }; if (say) { say({ done: 5, total: 10 }); say({ done: 10, total: 10 }); } h.has = true; h.run = true; return { ok: true, why: '' }; }, stop() {}, async forget() { h.has = false; }, async take() { if (h.damaged) { h.damaged--; throw Object.assign(new Error('files'), { why: 'files' }); } return new ArrayBuffer(8); } };
  P.D = makeDepth({
    now: () => P.t, files, ask: async (noChip) => { P.asked++; if (noChip && h.cpu) return { route: 'cpu', why: '', chip: '' }; return typeof h.route === 'function' ? h.route() : { route: h.route, why: h.route ? '' : 'old', chip: 'x' }; }, spawn: () => new W(), grab: () => { P.grabs++; if (h.nograb) throw new Error('no'); return { pic: P.grabs }; }, frame: h.frames ? () => { if (h.frames === 'broken') throw new Error('no frames'); return { close() {}, n: ++P.frames }; } : null, angle: () => P.angle || 0,
    store: { get: (k, d) => (k in P.stored ? JSON.parse(JSON.stringify(P.stored[k])) : d), set: (k, v) => { P.stored[k] = JSON.parse(JSON.stringify(v)); } }, table: { gpu: { net: { parts: [[1, 'aaa']] } }, cpu: { net: { parts: [[1, 'bbb']] } } }, agent: 'Browser 1', later: (f, ms) => { P.timers.push([P.t + ms / 1000, f]); },
  });
  P.video = { readyState: 4, videoWidth: 1280, videoHeight: 720 };
  P.go = () => P.D.start({ video: P.video, poseAt: (t, out) => { Object.assign(out, VIEW, { yaw: P.spin * t }); return true; }, onAnswer: (a) => P.answers.push(a), onMemory: (m) => P.mems.push(m), onState: (s, why) => P.said.push(s + (why ? ':' + why : '')) });
  /** Let time pass, frame by frame. */
  P.run = async (secs, s = {}) => { const end = P.t + secs; while (P.t < end) { P.t += 1 / (h.hz || 60); for (const x of P.timers.slice()) if (x[0] <= P.t) { P.timers.splice(P.timers.indexOf(x), 1); x[1](); } await null; await null; await null; await null; await null; await null; P.D.update(P.t, { moving: false, calm: 0, cut: false, ...s }); } };
  P.settle = async (p) => { let out, done = false; p.then((v) => { out = v; done = true; }); for (let i = 0; i < 2000 && !done; i++) await P.run(0.02); assert.ok(done, 'it came to an end'); return out; };
  return P;
}

test('a phone that cannot: said once, nothing loaded, nothing started', async () => {
  const p = phone({ route: '' }); assert.deepEqual(await p.D.can(), { route: '', why: 'old' }); assert.equal(await p.settle(p.go()), false); await p.run(3); assert.equal(p.workers.length, 0); assert.equal(p.got, 0); assert.equal(p.D.state, 'off'); assert.equal(p.D.why, 'old');
});
test('nothing is loaded before the player agreed: start() without the files only says so', async () => {
  const p = phone({ has: false }); assert.equal(await p.D.has(), false); assert.equal(p.D.size().wire, 22e6); assert.equal(await p.settle(p.go()), false); assert.equal(p.D.state, 'absent'); assert.equal(p.got, 0); assert.equal(p.workers.length, 0);
});
test('get: the files, then the try with the known picture; the verdict is kept and not asked for again', async () => {
  const p = phone({ has: false }), bar = []; const r = await p.settle(p.D.get((x) => bar.push(x.part))); assert.deepEqual(r, { ok: true, why: '' }); assert.ok(bar.length > 1 && bar.every((v, i) => v >= 0 && v <= 1 && (!i || v >= bar[i - 1])) && bar.at(-1) === 1, bar.join());
  assert.equal(p.workers[0].sent.filter(([m]) => m.t === 'try').length, 1); assert.equal(p.stored.room.ok, true); assert.equal(p.stored.room.ms, 90); assert.ok(!('d' in p.stored.room)); assert.equal(p.D.ms, 90);
  assert.equal(await p.settle(p.go()), true); assert.equal(p.workers.length, 1, 'the same worker goes on'); assert.equal(p.workers[0].sent.filter(([m]) => m.t === 'try').length, 1);
  const q = phone({ stored: p.stored }); await q.settle(q.go()); assert.equal(q.workers[0].sent.filter(([m]) => m.t === 'try').length, 0, 'the next visit: no new try');
});
test('looks: the pose is that of the moment the picture was taken; the answer carries it; old buffers go back', async () => {
  const p = phone({ stored: { room: undefined } }); delete p.stored.room; p.D.lag = 0.1; await p.settle(p.go()); await p.run(4); assert.ok(p.answers.length >= 6, String(p.answers.length));
  const [m] = p.workers[0].sent.find(([x]) => x.t === 'look'); assert.ok(Math.abs(m.view.yaw - 10 * (m.now - 0.1)) < 0.2, m.view.yaw + ' at ' + m.now); assert.equal(m.w, 322); assert.equal(m.view.hfov, 66);
  const a = p.answers[2]; assert.ok(a.d && a.rgba && a.w === 322 && a.h === 182 && a.view.ratio === 16 / 9 && a.ms === 90 && a.at > 100); assert.notEqual(p.answers[1].view, p.answers[2].view, 'an answer keeps its own pose');
  const later = p.workers[0].sent.filter(([x]) => x.t === 'look')[4]; assert.ok(later[0].back && later[0].back.d instanceof ArrayBuffer && later[1].includes(later[0].back.d), 'handed over, not copied');
  assert.ok(!later[1].includes(p.answers[3].d.buffer), 'the newest answer stays with the game'); assert.ok(p.mems.length >= 6); const [b, moved] = p.workers[0].sent.find(([x]) => x.t === 'mem'); assert.equal(b.inv, p.mems[0].inv, 'an older memory goes back'); assert.deepEqual(moved, [b.inv.buffer, b.sure.buffer]);
});
test('the floor look: looks come fast while the player turns, then one answer about the whole room; none without a phone that looks', async () => {
  const p = phone(); await p.settle(p.go()); assert.equal(p.D.floor(true), true); await p.run(3); const n = p.answers.length; assert.ok(n >= 9, 'four a second, standing still too: ' + n);
  const f = await p.settle(p.D.floor(false)); assert.deepEqual([f.ok, f.sure, f.looks, f.tilt.x, f.hfov], [true, 0.8, 7, 1, 68]); await p.run(3); assert.ok(p.answers.length - n <= 8, 'and slow again');
  const q = phone({ route: '' }); await q.settle(q.go()); assert.equal(q.D.floor(true), false); assert.deepEqual((await q.settle(q.D.floor(false))).ok, false);
  const d = phone(); await d.settle(d.go()); d.D.floor(true); await d.run(1); const w = d.D.floor(false); d.D.stop(); assert.equal((await d.settle(w)).ok, false, 'the match ended in the middle of it: an answer all the same');
});
test('the cheap way out of the page: a frame of the camera is handed over instead of drawn, once the worker has seen that both show the same', async () => {
  const p = phone({ frames: true }); p.angle = 90; await p.settle(p.go()); const looks = () => p.workers[0].sent.filter(([m]) => m.t === 'look'); await p.run(0.3); let [m, move] = looks()[0]; assert.ok(m.pic && m.frame, 'the first look has both'); assert.ok(move.includes(m.frame)); const drawn = p.grabs;
  await p.run(3); [m, move] = looks().at(-1); assert.ok(m.frame && !m.pic); assert.equal(p.grabs, drawn, 'nothing is drawn on the page any more'); assert.ok(move.includes(m.frame), 'handed over: a frame that stays here would stop the camera');
  p.angle = 270; await p.run(1); assert.ok(looks().slice(-2).some(([x]) => x.pic && x.frame), 'the phone was turned round: looked at again'); 
  const q = phone({ frames: true, other: true }); await q.settle(q.go()); await q.run(3); [m] = q.workers[0].sent.filter(([x]) => x.t === 'look').at(-1); assert.ok(m.pic && !m.frame, 'a browser whose frames lie on their side: drawn as before');
  const r = phone({ frames: 'broken' }); await r.settle(r.go()); await r.run(3); assert.ok(r.answers.length > 3); assert.equal(r.D.state, 'on'); assert.ok(r.workers[0].sent.filter(([x]) => x.t === 'look').every(([x]) => x.pic && !x.frame));
});
test('tiny pictures for the delay are never sent while a look is out: a waiting frame would hold up the camera', async () => {
  const p = phone({ frames: true, ms: 200 }); p.spin = 60; await p.settle(p.go()); await p.run(4); const w = p.workers[0]; assert.ok(w.sent.some(([m]) => m.t === 'turn')); assert.equal(w.waited, 0);
});
test('none in menus: without update() or after stop() nothing is looked at; the worker goes after a while', async () => {
  const p = phone(); await p.settle(p.go()); await p.run(2); p.D.stop(); const n = p.grabs; await p.run(5); assert.equal(p.grabs, n); assert.equal(p.D.state, 'rest'); assert.equal(p.workers[0].dead, false); await p.run(60); assert.equal(p.workers[0].dead, true);
  assert.equal(await p.settle(p.go()), true); assert.equal(p.workers.length, 2);
});
test('a wrong answer to the known picture: off for good on this phone and version, and the processor route is offered instead', async () => {
  const p = phone({ like: false }); assert.equal(await p.settle(p.go()), false); assert.equal(p.D.state, 'off'); assert.equal(p.D.why, 'wrong'); assert.equal(p.workers[0].dead, true); assert.equal(p.stored.room.ok, false);
  const seen = []; const q = phone({ stored: p.stored, route: () => ({ route: 'gpu', why: '' }) }); q.D.askCpu = null; assert.equal(await q.settle(q.go()), false); assert.equal(q.workers.length, 0, 'not tried again'); assert.deepEqual(seen, []);
});
test('the chip gets it wrong: switched on again in the same browser it is not asked again, the processor does it', async () => {
  const p = phone({ like: false }); assert.equal(await p.settle(p.go()), false); assert.equal(p.D.why, 'wrong');
  p.D.again(); p.h.like = true; p.h.cpu = true; assert.deepEqual(await p.D.can(), { route: 'cpu', why: '' }); assert.equal(await p.settle(p.go()), true); assert.equal(p.workers.at(-1).sent.find(([m]) => m.t === 'load')[0].route, 'cpu');
  const q = phone({ like: false, stored: p.stored }); q.h.cpu = true; assert.deepEqual(await q.D.can(), { route: 'cpu', why: '' }, 'and after a reload');
});
test('what a browser calls itself: a new version of it, or of iOS under it, is asked anew', () => {
  const ios = (os, b) => `Mozilla/5.0 (iPhone; CPU iPhone OS ${os} like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ${b} Mobile/15E148 Safari/604.1`;
  assert.equal(agentOf(ios('18_7', 'CriOS/143.0.7499.108')), 'CriOS/143 OS 18_7'); assert.notEqual(agentOf(ios('26_2', 'CriOS/143.0.7499.108')), agentOf(ios('27_3', 'CriOS/143.0.7499.108')));
  assert.equal(agentOf(ios('18_7', 'Version/26.1')), 'Version/26.1 OS 18_7'); assert.notEqual(agentOf(ios('18_7', 'Version/27.2')), agentOf(ios('18_7', 'Version/27.3')), 'the one that mended the chip\'s sums'); assert.equal(agentOf(ios('18_7', 'FxiOS/146.0')), 'FxiOS/146 OS 18_7'); assert.equal(agentOf(ios('18_7', 'EdgiOS/143.0.1 Version/18.0')), 'EdgiOS/143 OS 18_7');
  assert.equal(agentOf('Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36'), 'Chrome/143'); assert.equal(agentOf(''), '');
});
test('a phone whose passes are too slow at the try: the smaller picture, and if that is too slow too, nothing', async () => {
  const p = phone({ ms: (w) => (w === 322 ? 480 : 340) }); assert.equal(await p.settle(p.go()), true); await p.run(3); assert.equal(p.workers[0].sent.find(([m]) => m.t === 'look')[0].w, 280);
  const q = phone({ ms: 900 }); assert.equal(await q.settle(q.go()), false); assert.equal(q.D.why, 'slow'); assert.equal(q.stored.room.ok, false);
});
test('passes that climb during a match: down step by step to off, the match goes on, and it is said once', async () => {
  const p = phone({}); await p.settle(p.go()); await p.run(3); p.h.ms = 520; await p.run(60); assert.equal(p.D.state, 'off'); assert.equal(p.D.why, 'slow'); assert.equal(p.said.filter((s) => s === 'off:slow').length, 1); const n = p.grabs; await p.run(5); assert.equal(p.grabs, n); assert.equal(p.workers[0].dead, true);
});
test('a worker that dies or falls silent: started once more, then off; update() never throws', async () => {
  const p = phone({}); await p.settle(p.go()); await p.run(2); p.workers[0].onerror({ message: 'gone', preventDefault() {} }); await p.run(3); assert.equal(p.workers.length, 2); assert.equal(p.D.state, 'on'); const n = p.answers.length; await p.run(3); assert.ok(p.answers.length > n);
  p.h.silent = true; await p.run(30); assert.equal(p.D.state, 'off'); assert.equal(p.D.why, 'error'); await p.run(2);
});
test('the phone was locked for a while with a look under way: that is no silent worker', async () => {
  const p = phone({}); await p.settle(p.go()); await p.run(2); p.h.ms = 200; for (let i = 0; i < 3; i++) {
    for (let k = 0; k < 600 && p.workers[0].sent.filter(([m]) => m.t === 'look').length === p.answers.length; k++) await p.run(1 / 60); const late = p.timers.splice(0); p.t += 30; p.D.update(p.t, { moving: false, calm: 0, cut: false }); p.timers.push(...late.map(([, f]) => [p.t + 0.2, f])); await p.run(2);
  }
  assert.equal(p.workers.length, 1); assert.equal(p.D.state, 'on'); const n = p.answers.length; await p.run(3); assert.ok(p.answers.length > n);
});
test('looks that fail, a camera without a picture, a picture that cannot be taken: the game goes on', async () => {
  const p = phone({ bad: true }); await p.settle(p.go()); await p.run(20); assert.equal(p.D.state, 'off'); assert.equal(p.D.why, 'error');
  const q = phone({}); q.video.readyState = 0; await q.settle(q.go()); await q.run(3); assert.equal(q.grabs, 0); assert.equal(q.D.state, 'on'); q.video.readyState = 4; q.h.nograb = true; await q.run(30); assert.equal(q.D.state, 'off');
});
test('damaged files are mended once by themselves', async () => {
  const p = phone({ damaged: 1 }); assert.equal(await p.settle(p.go()), true); assert.equal(p.got, 1); const q = phone({ damaged: 9 }); assert.equal(await q.settle(q.go()), false); assert.equal(q.D.why, 'files');
});
test('the small worker of a new version is fetched without asking; without a line the game plays on without it', async () => {
  const p = phone({ run: false }); assert.equal(await p.settle(p.go()), true); assert.equal(p.got, 1); const q = phone({ run: false, net: true }); assert.equal(await q.settle(q.go()), false); assert.equal(q.D.why, 'net'); assert.ok(!q.stored.room || q.stored.room.ok !== false, 'a bad line is no verdict about the phone');
});
test('a page that died twice while the network was coming up does not try a third time', async () => {
  const s = {}; for (let i = 0; i < 2; i++) { const p = phone({ silent: true, stored: s }); p.go(); await p.run(1); Object.assign(s, p.stored); }        // the page is gone before it was up
  const p = phone({ stored: s }); assert.equal(await p.settle(p.go()), false); assert.equal(p.D.why, 'memory'); assert.equal(p.workers.length, 0);
  const ok = phone({}); await ok.settle(ok.go()); assert.equal(ok.stored.room.tries || 0, 0, 'a good start clears the count');
});
test('the player closes the page twice while the network comes up: that says nothing about the phone\'s memory', async () => {
  const s = {}; for (let i = 0; i < 3; i++) { const p = phone({ silent: true, stored: s }); p.go(); await p.run(1); p.D.away(true); Object.assign(s, p.stored); }
  const p = phone({ stored: s }); assert.equal(await p.settle(p.go()), true, p.D.why); const q = phone({ silent: true }); q.go(); await q.run(1); q.D.away(true); q.D.away(true); assert.equal(q.stored.room.tries, 0); q.D.away(false); assert.equal(q.stored.room.tries, 1, 'he came back and it still comes up'); assert.doesNotThrow(() => phone().D.away(true));
});
test('too much memory: off', async () => { const p = phone({}); await p.settle(p.go()); await p.run(2); p.h.heap = 1500; await p.run(4); assert.equal(p.D.state, 'off'); assert.equal(p.D.why, 'memory'); });
test('the delay of the camera is learned while turning, used, kept, and told', async () => {
  const p = phone({}); await p.settle(p.go()); await p.run(1); assert.equal(p.workers[0].sent.some(([m]) => m.t === 'turn'), false, 'turning slowly: nothing is measured');
  const yaw = (t) => 40 * Math.sin(t * 2); p.D.stop(); const told = []; p.D.start({ video: p.video, poseAt: (t, out) => { Object.assign(out, VIEW, { yaw: yaw(t) }); return true; }, onLag: (s) => told.push(s) }); await p.run(4); const tiny = p.workers[0].sent.filter(([m]) => m.t === 'turn'); assert.ok(tiny.length > 20 && tiny.length < 70, String(tiny.length)); const m = tiny[5][0]; assert.equal(m.yaws.length, 26); assert.ok(Math.abs(m.yaws[10] - yaw(m.at - 0.1)) < 1e-3);
  p.workers[0].onmessage({ data: { t: 'lag', lag: 0.123, fit: 0.99, perDeg: 1.4 } }); assert.equal(p.D.lag, 0.123); assert.deepEqual(told, [0.123]); assert.equal(p.stored.room.lag, 0.123); const n = p.workers[0].sent.filter(([x]) => x.t === 'turn').length; await p.run(4); assert.equal(p.workers[0].sent.filter(([x]) => x.t === 'turn').length, n, 'known: no more tiny pictures');
});
test('whether the phone turns is a matter of degrees a second, not of how many pictures there are', async () => {
  for (const hz of [30, 60, 90, 120, 144]) { const n = []; for (const spin of [10, 21]) { const p = phone({ hz }); p.spin = spin; await p.settle(p.go()); await p.run(3); n.push(p.workers[0].sent.filter(([m]) => m.t === 'turn').length); } assert.ok(n[0] === 0 && n[1] > 10, `${hz} pictures a second: at 10 and 21 degrees a second ${n.join(' and ')} tiny pictures`); }
});
test('forget: the files and the worker go; the verdict stays out of the way of a new try', async () => { const p = phone({}); await p.settle(p.go()); await p.settle(p.D.forget()); assert.equal(await p.D.has(), false); assert.equal(p.workers[0].dead, true); assert.equal(p.D.state, 'absent'); });
test('clear: the sensors woke up somewhere else, so what the worker remembers goes; nothing to clear is no error', async () => {
  const p = phone(); p.D.clear(); await p.settle(p.go()); await p.run(1); const n = p.workers[0].sent.filter(([m]) => m.t === 'clear').length; p.D.clear(); assert.equal(p.workers[0].sent.filter(([m]) => m.t === 'clear').length, n + 1); assert.equal(p.D.state, 'on');
});
test('clear in the middle of the floor look (he walked off as the match began): the quick looks of it are over too, or the phone would run warm all match', async () => {
  const p = phone(); await p.settle(p.go()); p.D.floor(true); await p.run(2); p.D.clear(); await p.run(1); const n = p.answers.length; await p.run(6); assert.ok(p.answers.length - n <= 16, 'standing still: ' + (p.answers.length - n) + ' looks in 6 s');
  assert.equal((await p.settle(p.D.floor(false))).ok, false, 'and there is nothing to end any more'); assert.equal(p.D.floor(true), true, 'it can begin again');
});
test('again: a phone given up as too slow gets another try when the player asks, without a new download', async () => {
  const p = phone({ ms: 900 }); assert.equal(await p.settle(p.go()), false); assert.equal(p.D.state, 'off'); assert.equal(await p.settle(p.go()), false); assert.equal(p.workers.length, 1, 'not tried by itself');
  p.h.ms = 90; p.stored.room.lag = 0.12; p.D.again(); assert.equal(p.D.state, 'none'); assert.equal(p.stored.room.lag, 0.12); assert.equal(await p.settle(p.go()), true); assert.equal(p.got, 0); assert.equal(p.stored.room.ok, true);
});
test('warm: the network comes up before the match, start() finds it ready, and it goes again when no match follows', async () => {
  const p = phone(); assert.equal(await p.settle(p.D.warm()), true); assert.equal(p.workers.length, 1); assert.equal(p.D.state, 'rest'); assert.equal(await p.settle(p.go()), true); assert.equal(p.workers.length, 1); assert.equal(await p.settle(p.D.warm()), true); assert.equal(p.D.state, 'on');
  const q = phone(); await q.settle(q.D.warm()); await q.run(60); assert.equal(q.workers[0].dead, true); const r = phone({ has: false }); assert.equal(await r.settle(r.D.warm()), false); assert.equal(r.got + r.workers.length, 0);
});
test('the answer carries what the chip cuts with, how bright it was and whether it fits; its buffers go back too', async () => {
  const p = phone(); p.h.cut = true; await p.settle(p.go()); await p.run(4); const a = p.answers[2]; assert.ok(a.cut instanceof Float32Array); assert.equal(a.light, 77); assert.equal(a.against, false);
  const later = p.workers[0].sent.filter(([x]) => x.t === 'look')[4]; assert.ok(later[0].back.cut instanceof ArrayBuffer && later[1].includes(later[0].back.cut));
});
test('a page that died twice while the network ran in a match: it rests, says why, and the switch is the new try', async () => {
  const die = async (s) => { const p = phone({ stored: s }); assert.equal(await p.settle(p.go()), true, p.D.why); await p.run(5); return p.stored; };      // the page is gone in the middle of a match
  const fine = async (s) => { const p = phone({ stored: s }); assert.equal(await p.settle(p.go()), true, p.D.why); await p.run(5); p.D.stop(); return p.stored; };
  const s = await die(await die({})), p = phone({ stored: s }); assert.equal(await p.settle(p.go()), false); assert.equal(p.D.why, 'died'); assert.equal(p.workers.length, 0); assert.match(p.D.words(), /closed/); assert.deepEqual(p.said, ['off:died']); assert.equal(await p.settle(p.D.warm()), false); assert.equal(p.workers.length, 0);
  p.D.again(); assert.equal(await p.settle(p.go()), true, 'the player asked for it');
  const q = phone({ stored: await fine(await fine(await die({}))) }); assert.equal(await q.settle(q.go()), true); await q.run(2); q.D.stop(); await die(q.stored); const r = phone({ stored: q.stored }); assert.equal(await r.settle(r.go()), true, 'matches that end well count against it');
  const each = await die(await fine(await die({}))), t = phone({ stored: each }); assert.equal(await t.settle(t.go()), false, 'every other match is too often');
});
test('a match that ends in any other way is no death: left, given up, the page hidden, closed or reloaded', async () => {
  const mark = (p) => (p.stored.room && p.stored.room.live) || 0;
  const p = phone(); await p.settle(p.go()); await p.run(1); assert.ok(mark(p) >= 1, 'while it runs the mark stands'); p.D.stop(); assert.equal(mark(p), 0); await p.settle(p.go()); p.D.rest('hot'); assert.equal(mark(p), 0);
  await p.settle(p.go()); await p.run(1); p.D.away(true); assert.equal(mark(p), 0, 'the browser may do with a hidden page what it wants'); p.D.away(true); assert.equal(mark(p), 0); p.D.away(false); assert.equal(mark(p), 1); p.D.stop(); assert.equal(mark(p), 0); p.D.away(true); p.D.away(false); assert.equal(mark(p), 0, 'in a menu there is nothing to mark');
  const w = phone(); await w.settle(w.D.warm()); assert.equal(mark(w), 0, 'coming up behind the lobby is no match'); await w.settle(w.D.forget()); assert.equal(mark(w), 0);
});
