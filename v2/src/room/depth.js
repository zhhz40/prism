// Real cover: the page's side of the depth network (Depth Anything V2 Small, run by onnxruntime-web in a worker). room.js talks to this.
//
//   await Depth.can()            { route: 'gpu' | 'cpu' | '', why }: asked of the browser, nothing is loaded
//   await Depth.has()            are the files on this phone?            Depth.size()  { wire, disk } in bytes, .left() those still to come, .key which files (after can())
//   await Depth.get(onProgress)  bring them and try them out; onProgress({ part: 0..1, done, total }) -> { ok, why }. Only after the player said yes.
//   Depth.halt()                 stop that download                       await Depth.forget()  all of it goes, .tidy() only what an older network left behind
//   await Depth.start({ video, poseAt(t, out), onAnswer, onMemory, onState, onLag, turned }) -> true when it is looking
//   Depth.update(now, { moving, calm, cut, rate, hush })   once a frame while a match runs (now = seconds of performance.now()); no call, no look
//   Depth.floor(true)            the floor look begins: the player turns for about 3 s with the phone at the bare floor (looks come fast). -> false: not looking
//   await Depth.floor(false)     and ends -> { ok, sure 0..1, why, looks, tilt: { x, z }, hfov (the camera's real angle, 0 = not found out), lensSure }.
//                                Takes about a second in the worker. With lensSure over 0.5 the worker reckons with that angle from then on, whatever poseAt says
//   Depth.clear()                what was seen is not true any more (the sensors woke up somewhere else): the memory starts anew, and a floor look that was going on is over
//   Depth.again()                the player asks for another try on a phone that was given up as too slow or the like: the verdict goes, the files stay
//   await Depth.warm()           the network comes up now (the files are here), so that start() is quick; it goes again when no match follows
//   Depth.stop()                 the match is over
//   Depth.busy, rest(why), settle(), less(), alone   for render/order.js, which decides who gives way: is a picture being worked on; no more in this match; the frames have changed for another reason; too few pictures come: look less if it is the network's doing; is it plainly the network alone
//   Depth.away(v)               the page goes out of sight (true) or is back: what was cut short then is not counted against the phone
//   Depth.state  'none' | 'absent' (files not here) | 'rest' | 'start' | 'on' | 'off' (not on this phone, or given up for this match), Depth.why, Depth.words()
//
//   poseAt(t, out): fills out with { yaw, pitch, roll (degrees, as Engine.poseAR), hfov (whole camera picture), lens (optional: the zoom of the phone's own lens that is in this hfov), eye (m over the floor), x, z (optional: where the
//   player stands, metres east and south of anywhere, so that the memory can go with him) }
//   at time t (s) and returns true, or false while there is no pose. The yaw must not jump from 360 to 0, and must not wander: Sensors.poseAt gives `turn` for
//   that (its `yaw` follows the compass, over a degree in a minute). The memory's directions are then those of G.pose.turn.
//   onAnswer({ d, cut, rgba, w, h, view, fit, light, against, floor, ms, all, at }): view = the pose when the picture was TAKEN (at), d = 1/metres along the viewing axis with
//   sharp edges (null: no metres this time, hide nobody), cut = from where on somebody is hidden (cut.js), light = how bright the picture is (0..255), against = it contradicts the memory, floor = nothing is known and this look saw too little floor to begin with, rgba = the picture the network saw, its raw answer in the fourth byte.
//   onMemory(m): all that is known by direction. swapMemory(M, m) of see.js makes it the content of M, a new Memory() of memory.js, by changing arrays: no copy, no
//   loop on the page. What stands in m afterwards goes back to the worker when the next one comes, and so do the arrays of an older answer: nothing piles up.
//   onState(state, why): 'on', 'off'. onLag(s): the camera's delay was measured.
//
// The camera picture leaves the page as a VideoFrame: that hands over a reference and costs the page next to nothing, where drawing a 1080p picture small
// costs it tens of milliseconds on a slow processor. Some browsers may give such a frame lying on its side or black, so the first look goes both ways and
// the worker compares; again after the phone was turned round. Where they differ, or there are no frames, the page draws.
//
// What can go wrong never reaches the match: a wrong answer to the known picture, slow passes, a full memory, a dead or silent worker, a page that died
// while the network came up, or in the middle of a match. Each phone keeps one small note about itself ('room' in the store): the verdict, the time of a pass, the camera's delay, and
// how often the page was gone while the network ran (live): a mark that is taken away at the end of every match, whatever the end, and when the page is hidden.
import { askRoute, envHere, WHY, PASS_MAX } from './route.js';
import { makeFiles } from './files.js';
import { makePace, STEPS } from './pace.js';
import { COLS, LAGS, LAG_STEP } from './delay.js';
import { arraysOf } from './see.js';

const TINY = 24, TINY_GAP = 0.06, TINY_MAX = 120, TURN = 15;                // rows of the tiny picture; s between two; at most so many a match; degrees a second worth measuring at
const LAG_SHOWN = 0.08, LAG_TOLD = 0.01, LAG_MAX = 0.25;                    // the camera's delay until it was measured: after the picture was shown; after the moment the browser names
const LOST = 8, AWAY = 1, UP = 90, REST = 45, HEAP = 1000, TRIES = 2, PASSES = 10, DIED = 1.5;   // s: an answer that never comes (or ten passes), a page that stood still, the start; s the worker is kept after a match; MB; starts that killed the page; passes timed; matches in which the page was gone (one that ends well halves the number): from here on it rests

/** What the browser calls itself, as short as a verdict needs it: the next version of it is asked anew. On an iPhone every browser draws and counts with what iOS brings, so a new
 *  iOS counts as well; Safari's own number has the small step in it (27.3 mended what 27.2 got wrong), its iOS number stands still. */
export function agentOf(ua) {
  const b = /(?:CriOS|FxiOS|EdgiOS|EdgA)\/\d+/.exec(ua) || /(?:Chrome|Firefox)\/\d+/.exec(ua) || /Version\/\d+(?:\.\d+)?/.exec(ua), os = /\bOS (\d+(?:_\d+)?)[_\d]* like Mac/.exec(ua);
  return (b ? b[0] : '') + (os ? ' OS ' + os[1] : '');
}

export function makeDepth(o) {
  const { files, store, now, later } = o, table = o.table || {};
  let route = '', asked = null, worker = null, up = false, wait = null, raising = null, gen = 0, user = null, pace = null, tries = 0, learned = false, rising = false, left = false, marked = -1;
  let out = null, ids = 0, last = null, back = null, mem = null, prev = 0, prevYaw = NaN, sweep = false, swept = null, spin = 0, tinyAt = -9, tinyN = 0, shown = 0, taken = 0, film = 0;
  const P = {}, T = {}, ways = new Map();                                    // screen angle and picture size -> true: its frames show what the page would draw, false: they do not
  const D = {
    state: 'none', why: '', ms: 0, heap: 0, looks: 0, lag: undefined, words: () => WHY[D.why] || '',
    get route() { return route; }, get step() { return pace ? pace.step : 0; }, get w() { return pace ? pace.w : 0; }, get h() { return pace ? pace.h : 0; },
    ways,                          // for tests and the phone check
    force: '', slowMs: 0,          // tests: this route without asking the browser; another limit for a pass
    can, has, size: () => files.size(route), left: () => files.left(route), get key() { return files.key(route); }, get, halt: () => files.stop(), tidy: () => files.tidy(route), forget, start, update, floor, stop, clear, again, warm, away,
    /** The network is at work on a picture now. */
    get busy() { return !!out; },
    /** Told by who gives way (render/order.js): give it up for this match; and: something else changed the length of the frames, compare anew. */
    rest: (why) => { if (user) off(why); }, settle: () => { if (pace) pace.settle(); }, less: (most) => !!(pace && user && pace.less(most)), get alone() { return !!pace && pace.alone; },
  };

  /* ---------- the note this phone keeps ---------- */
  const version = () => { const t = table[route]; return t ? route + ' ' + t.net.parts[0][1].slice(0, 8) + ' ' + o.agent : ''; };
  const all = () => store.get('room', null) || {};
  const note = () => { const r = all(); return r.v === version() ? r : { v: version(), lag: r.lag, nogpu: r.nogpu }; };
  const write = (part) => store.set('room', { ...note(), ...part });

  /* ---------- what this phone can do, and the files ---------- */
  async function can() {
    if (!table.gpu) return { route: '', why: 'old' };
    if (D.force) { route = D.force; return { route, why: '' }; }
    if (!asked) asked = (async () => {
      let r = await o.ask(false); route = r.route;
      if (route === 'gpu' && all().nogpu === version()) { r = await o.ask(true); if (r.route !== 'cpu') r = { route: '', why: 'wrong' }; route = r.route; }   // this chip gets it wrong: the processor may do
      return r;
    })();
    const r = await asked; return { route: r.route, why: r.why };
  }
  async function has() { return (await can()).route ? files.has(route) : false; }
  async function get(say) {
    const c = await can(); if (!c.route) return { ok: false, why: c.why };
    const n = note(); if (n.ok === false) return { ok: false, why: n.why };
    const tell = (part, p) => { if (say) say({ part, done: p.done, total: p.total }); }; let seen = { done: 0, total: 1 };
    const r = await files.get(route, (p) => { seen = p; tell(p.done / p.total * 0.9, p); }); if (!r.ok) return r;
    if (o.persist) o.persist();
    if (!(await raise())) return { ok: false, why: D.why };
    tell(1, seen); if (D.state !== 'on') { D.state = 'rest'; D.why = ''; release(); } return { ok: true, why: '' };
  }
  async function forget() { mark(false); gen++; user = null; kill(); await files.forget(); const { lag } = all(); store.set('room', { lag }); D.state = 'absent'; D.why = ''; asked = null; }

  /* ---------- the worker ---------- */
  function kill() { unswept(); if (worker) { worker.onmessage = worker.onerror = null; try { worker.terminate(); } catch (e) { /* gone */ } } worker = null; up = false; out = null; back = null; last = null; mem = null; if (wait) { const w = wait; wait = null; w({ t: 'down', why: 'error' }); } }
  function hire(run) {
    const w = o.spawn(run); worker = w;
    w.onmessage = (e) => { if (worker === w) heard(e.data); };
    w.onerror = (e) => { if (e && e.preventDefault) e.preventDefault(); if (worker !== w) return; if (wait) { const f = wait; wait = null; f({ t: 'down', why: 'error', text: e && e.message }); } else lost(); };
  }
  /** Send one of the slow questions and wait for its answer. */
  const askWorker = (m) => new Promise((ok) => { const f = (a) => { if (wait === f) wait = null; ok(a); }; wait = f; worker.postMessage(m); later(() => { if (wait === f) f({ t: 'down', why: 'error', text: 'silent' }); }, UP * 1000); });
  const fail = (why) => { kill(); D.state = 'off'; D.why = why; return false; };
  /** The network is up and was tried on this phone. -> true, or false with D.why. */
  function raise() { if (worker && up) return Promise.resolve(true); if (!raising) raising = lift().catch(() => fail('error')).then((r) => { raising = null; rising = false; return r; }); return raising; }
  /** The player leaves the page, or comes back: a page that he closes while the network comes up was not closed for want of memory. */
  function away(v) { if (v === left || !(rising || marked >= 0)) return; left = v; if (rising) write({ tries: Math.max(0, (note().tries || 0) + (v ? -1 : 1)) }); if (marked >= 0) write({ live: v ? marked : marked + 1 }); }
  /** A match runs: the mark stands. It ends, in any way the page lives through: gone, and half of what stood there before. */
  function mark(on) { if (on) { marked = note().live || 0; left = false; write({ live: marked + 1 }); } else if (marked >= 0) { const n = marked / 2; marked = -1; write({ live: n < 0.3 ? 0 : n }); } }
  async function lift() {
    let n = note(); if (n.ok === false) return fail(n.why);
    if (marked < 0 && (n.live || 0) >= DIED) { write({ ok: false, why: 'died', live: 0 }); return fail('died'); }
    if ((n.tries || 0) >= TRIES) { write({ ok: false, why: n.died || 'memory' }); return fail(n.died || 'memory'); }          // twice the page was gone, or the start failed, before it was up
    if (!(await files.has(route, true))) { const g = await files.get(route); if (!g.ok) return fail(g.why); }
    write({ tries: (n.tries || 0) + 1, died: 'memory' }); rising = true; left = false;
    for (let mend = 0; ; mend++) {
      let why = '', m = null;
      try { hire(await files.take(route, 'run')); m = await askWorker({ t: 'load', route, table: table[route], base: o.base }); if (m.t !== 'up') why = m.why || 'error'; } catch (e) { why = e && e.why === 'files' ? 'files' : 'error'; }
      if (!why) { up = true; D.heap = m.heap; break; }
      kill(); if (why === 'files' && !mend) { const g = await files.get(route); if (g.ok) continue; why = g.why; }
      write(why === 'files' || why === 'net' ? { tries: 0 } : { died: 'error' }); return fail(why);
    }
    n = note(); if (n.ok === true) { write({ tries: 0 }); D.ms = n.ms; return true; }
    for (const step of [0, STEPS.length - 1]) {                                                                                 // the full picture, else the smaller one
      const m = await askWorker({ t: 'try', w: STEPS[step].w, h: STEPS[step].h, n: PASSES }); if (m.t !== 'tried') { write({ died: 'error' }); return fail('error'); }
      if (!m.ok) { write({ ok: false, why: 'wrong', like: m.like, tries: 0, ...(route === 'gpu' ? { nogpu: version() } : null) }); asked = null; return fail('wrong'); }
      D.heap = m.heap; D.ms = m.ms; if (m.ms <= (D.slowMs || PASS_MAX[route])) { write({ ok: true, why: '', ms: m.ms, like: m.like, step, tries: 0 }); return true; }
    }
    write({ ok: false, why: 'slow', ms: D.ms, tries: 0 }); return fail('slow');
  }
  function again() { const { lag, nogpu } = all(); store.set('room', { lag, ...(nogpu ? { nogpu } : null) });   // a chip that got the known picture wrong gets it wrong again: the processor's turn
    asked = null; if (D.state === 'off') { D.state = 'none'; D.why = ''; } }
  async function warm() { if (D.state === 'on' || D.state === 'start') return true; if (!(await has()) || note().ok === false) return false; const ok = await raise(); if (ok && D.state !== 'on' && D.state !== 'start') { D.state = 'rest'; release(); } return ok; }
  function clear() { if (worker && up) worker.postMessage({ t: 'clear' }); prev = 0; prevYaw = NaN; sweep = false; }      // the worker ends a floor look with it too
  /** The worker is dead or says nothing: once more, then it is over for this match. */
  function lost() {
    kill(); if (!user) return; if (pace) pace.out = false;
    if (++tries > 1) { off('error'); return; }
    const my = gen; raise().then((ok) => { if (my === gen && !ok) off(D.why); });
  }
  function off(why) { const u = user; gen++; user = null; kill(); mark(false); D.state = 'off'; D.why = why; if (u && u.onState) u.onState('off', why); }
  function release() { const my = gen; later(() => { if (my === gen && D.state === 'rest') kill(); }, REST * 1000); }

  /* ---------- a match ---------- */
  async function start(u) {
    stop(); const my = ++gen; user = u; tries = 0; tinyN = 0; learned = false; D.state = 'start'; D.why = '';
    const no = (state, why) => { user = null; D.state = state; D.why = why; if (u.onState) u.onState(state, why); return false; };
    const c = await can(); if (my !== gen) return false; if (!c.route) return no('off', c.why);
    const here = await files.has(route); if (my !== gen) return false; if (!here) return no('absent', '');
    const ok = await raise(); if (my !== gen) return false; if (!ok) return no('off', D.why);
    const n = note(); pace = makePace(route, D.slowMs); if (n.step) { pace.step = n.step; pace.w = STEPS[n.step].w; pace.h = STEPS[n.step].h; } pace.ms = n.ms || 0; if (D.lag === undefined && n.lag !== undefined) D.lag = n.lag;
    worker.postMessage({ t: 'clear' }); prev = 0; prevYaw = NaN; spin = 0; watch(u.video); sweep = false; D.state = 'on'; mark(true); if (u.onState) u.onState('on', ''); return true;
  }
  const NOFLOOR = (why) => ({ ok: false, sure: 0, why, looks: 0, tilt: { x: 0, z: 0 }, hfov: 0, lensSure: 0 });
  function floor(on) {
    const can = D.state === 'on' && up; if (on) { sweep = can; if (can) worker.postMessage({ t: 'floor', on: true, now: now() }); return can; }
    if (!can || !sweep) { sweep = false; return Promise.resolve(NOFLOOR(D.why || 'not looking')); }
    sweep = false; worker.postMessage({ t: 'floor', on: false, now: now() }); return new Promise((ok) => { swept = (f) => { swept = null; ok(f); }; });
  }
  const unswept = () => { sweep = false; if (swept) swept(NOFLOOR('stopped')); };
  function stop() { unswept(); mark(false); gen++; user = null; film++; shown = taken = 0; out = null; if (D.state === 'on' || D.state === 'start') { D.state = 'rest'; release(); } }
  /** When was the picture that is on now shown, and, where the browser says so, taken? */
  function watch(video) {
    const id = ++film; if (typeof video.requestVideoFrameCallback !== 'function') return;
    const tick = (at, meta) => { if (id !== film) return; shown = at / 1000; taken = meta && meta.captureTime > 0 ? meta.captureTime / 1000 : 0; try { video.requestVideoFrameCallback(tick); } catch (e) { /* the element is gone */ } };
    try { video.requestVideoFrameCallback(tick); } catch (e) { /* not for this source */ }
  }
  const base = (t) => (taken && t - taken < 1 ? taken : shown && t - shown < 1 ? shown : t);
  const delay = () => (D.lag !== undefined ? D.lag : taken ? LAG_TOLD : LAG_SHOWN);

  function update(t, s) {
    if (D.state !== 'on' || !user) return;
    if (out && prev && t - prev > AWAY) out.sent += t - prev;                          // the page stood still, a call or a locked phone: the worker had no time either
    const gap = t - prev; pace.frame(gap * 1000, s.rate); prev = t;
    if (!up) return; if (out && t - out.sent > Math.max(LOST, 0.01 * (D.ms || 0))) { lost(); return; }
    const v = user.video; if (!v || v.readyState < 2 || !v.videoWidth || !user.poseAt(t, P)) return;
    const turn = Math.abs(P.yaw - prevYaw) / Math.min(Math.max(gap, 0.004), 0.1); if (turn === turn) spin += (Math.min(turn, 400) - spin) * (1 - Math.exp(-13 * Math.min(gap, 0.1))); prevYaw = P.yaw;       // about degrees a second, at any rate of pictures; only "is it turning"
    P.moving = !!s.moving; P.sweep = sweep; P.calm = s.calm | 0; P.cut = !!s.cut; P.hush = !!s.hush;
    const side = !!(user.turned && user.turned());
    if (pace.due(t, P)) look(t, v, side);
    else if (!learned) tinyLook(t, v, side, s);
    if (pace.off) off(pace.why);
  }
  const wayOf = (v) => v.videoWidth + 'x' + v.videoHeight + '@' + (o.angle ? o.angle() : 0);
  function frameOf(v, key) { if (!o.frame || ways.get(key) === false) return null; try { return o.frame(v); } catch (e) { ways.set(key, false); return null; } }
  function look(t, v, side) {
    const at = base(t) - delay(); if (!user.poseAt(at, T)) return;
    const wide = side ? v.videoHeight / v.videoWidth : v.videoWidth / v.videoHeight, [w, h] = shape(wide, pace.w, pace.h); let g = null;
    pace.sent(t, P); const key = wayOf(v), frame = frameOf(v, key);
    if (!frame || ways.get(key) !== true) { try { g = o.grab(v, side ? h : w, side ? w : h); } catch (e) { if (frame) frame.close(); pace.failed(t); return; } }
    out = { id: ++ids, sent: t, at, view: { hfov: T.hfov, ratio: wide, yaw: T.yaw, pitch: T.pitch, roll: T.roll || 0, eye: T.eye, lens: T.lens, x: T.x, z: T.z } };
    const m = { t: 'look', id: out.id, pic: g ? g.pic : null, frame, key, turn: side, w, h, view: out.view, now: t, back }, move = []; if (frame) move.push(frame); if (g && typeof g.pic === 'object') move.push(g.pic); if (back) { if (back.d) move.push(back.d); if (back.cut) move.push(back.cut); if (back.rgba) move.push(back.rgba); } back = null;
    worker.postMessage(m, move); D.looks++;
  }
  /** While the phone turns and its camera's delay is not known: a tiny picture and where the phone looked in the quarter of a second before. */
  function tinyLook(t, v, side, s) {
    if (spin < TURN || s.cut || out || t - tinyAt < TINY_GAP || tinyN >= TINY_MAX) return;
    const at = base(t), yaws = new Float32Array(LAGS); for (let k = 0; k < LAGS; k++) { if (!user.poseAt(at - k * LAG_STEP, T)) return; yaws[k] = T.yaw; }
    tinyAt = t; tinyN++; const key = wayOf(v); let pic = ways.get(key) === true ? frameOf(v, key) : null;
    if (!pic) { try { pic = o.grab(v, side ? TINY : COLS, side ? COLS : TINY).pic; } catch (e) { tinyN = TINY_MAX; return; } }
    worker.postMessage({ t: 'turn', pic, turn: side, at, yaws }, typeof pic === 'object' ? [pic] : []);
  }
  const buffersOf = (a) => ({ d: a.d && a.d.buffer, cut: a.cut && a.cut.buffer, rgba: a.rgba.buffer });
  function heard(m) {
    if (wait && (m.t === 'up' || m.t === 'down' || m.t === 'tried')) { const f = wait; wait = null; f(m); return; }
    if (m.t === 'look') {
      D.heap = m.heap; const mine = out && out.id === m.id ? out : null; if (!mine || !user) { back = buffersOf(m); return; }
      out = null; D.ms = m.ms; pace.done(now(), m.ms); if (m.heap > HEAP) { off('memory'); return; }
      if (last) back = buffersOf(last);
      last = { d: m.d, cut: m.cut, light: m.light, against: !!m.against, floor: !!m.floor, rgba: m.rgba, w: m.w, h: m.h, view: mine.view, fit: m.fit, ms: m.ms, all: m.all, at: mine.at };
      if (user.onAnswer) user.onAnswer(last);
    } else if (m.t === 'mem') {
      const old = mem; mem = m; if (old) worker.postMessage(old, arraysOf(old));
      if (user && user.onMemory) user.onMemory(m);
    } else if (m.t === 'way') ways.set(m.key, m.ok); else if (m.t === 'floor') { if (swept) swept(m); } else if (m.t === 'bad') { if (out && out.id === m.id) out = null; if (user) { pace.failed(now()); if (pace.off) off(pace.why); } } else if (m.t === 'lag') {
      D.lag = Math.min(LAG_MAX, Math.max(0, m.lag)); learned = true; write({ lag: D.lag }); if (user && user.onLag) user.onLag(D.lag);
    }
  }
  return D;
}
/** w x h for a camera picture of another shape than 16:9: about as many patches of 14 x 14, in that shape. */
export function shape(ratio, w, h) {
  if (Math.abs(ratio - 16 / 9) < 0.06) return [w, h]; const n = (w / 14) * (h / 14), a = Math.max(8, Math.round(Math.sqrt(n * ratio))), b = Math.max(8, Math.round(a / ratio)); return [a * 14, b * 14];
}

/* ---------- the real page ---------- */
let small = null, ctx = null;
/** The whole camera picture, small, as something a worker can be given. The chip draws it; the page reads nothing back. */
function grab(video, w, h) {
  if (!small) { small = new OffscreenCanvas(w, h); ctx = null; } if (small.width !== w || small.height !== h) { small.width = w; small.height = h; ctx = null; }
  if (!ctx) { ctx = small.getContext('2d', { alpha: false }); ctx.imageSmoothingQuality = 'high'; }
  ctx.drawImage(video, 0, 0, w, h); return { pic: small.transferToImageBitmap() };
}
export function depthHere(Store) {
  const table = typeof __ROOM__ === 'undefined' ? null : __ROOM__, page = typeof location !== 'undefined' ? new URL('.', location.href.split(/[?#]/)[0]).href : '', has = (n) => typeof self !== 'undefined' && n in self;
  const D = makeDepth({
    table, base: page, store: Store, now: () => performance.now() / 1000, later: (f, ms) => setTimeout(f, ms), agent: agentOf(typeof navigator !== 'undefined' ? navigator.userAgent : ''),
    files: makeFiles({ table, caches: has('caches') ? self.caches : null, subtle: has('crypto') ? self.crypto.subtle : null, base: page, notice: 'room-notice.txt' }),
    ask: (noChip) => askRoute(noChip ? { ...envHere(), gpu: null } : undefined), grab,
    frame: has('VideoFrame') ? (v) => new VideoFrame(v, { timestamp: 0 }) : null, angle: () => (typeof screen !== 'undefined' && screen.orientation ? screen.orientation.angle : +self.orientation || 0),
    spawn: (run) => { const url = URL.createObjectURL(new Blob([run], { type: 'text/javascript' })), w = new Worker(url); URL.revokeObjectURL(url); return w; },
    persist: () => { try { if (navigator.storage && navigator.storage.persist && !/Firefox/.test(navigator.userAgent)) navigator.storage.persist().catch(() => {}); } catch (e) { /* it may be cleaned up some day: then it is asked for again */ } },
  });
  if (typeof document !== 'undefined' && document.addEventListener) { document.addEventListener('visibilitychange', () => D.away(!!document.hidden)); window.addEventListener('pagehide', () => D.away(true)); window.addEventListener('pageshow', () => D.away(!!document.hidden)); }
  D.notice = table ? page + 'room-notice.txt' : '';      // who made the network and what runs it, and their licences: opened from How to play
  return D;
}
