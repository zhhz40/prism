// How smooth is it on a phone? Plays a real-world practice match with the CPU slowed down and touch emulation, and prints
// what it cost. The GL here is software, so frame times say "better or worse than before", not what a phone shows; the
// script time a frame (work) and the long tasks are the honest part. Run through withslot.sh, one tree at a time.
//   node tools/phones.cjs [--dir <tree with dist/index.html>] [--secs 30] [--only 4x|6x|1x] [--world ar|sim] [--throw] [--shot] [--json] [--clip file.y4m] [--finder] [--page 'test=1&q=2']
//   --clip: what the camera sees (a dark one: the night picture of SPEC 13.13 is on, `night` says how and for how many frames)
//   --finder: the person detector looks through the same camera all the time, as in a match with friends (a page's way: practice has none). `reads` below: every copy of a camera
//     picture, who made it (cut: the detector, small: the 8 x 8 and thumbnail samples, night: the night picture; pics: how many pictures the camera has shown) and the median ms of such a call on the page's own thread
//   --page: what stands behind the ? of the address. test=1&q=2 holds the picture's quality and the night picture at their best, or this software GL ends at the plain filter
//   --throw: a grenade is thrown by hand every four seconds; `throw*` below are the frames with it in the hands
const path = require('path'), fs = require('fs'), http = require('http'), zlib = require('zlib');
const { launch, newPage, sleep } = require('./browser.cjs');
const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const DIR = path.resolve(opt('dir', path.join(__dirname, '..'))), SECS = +opt('secs', 30), WORLD = opt('world', 'ar');
const PHONES = [{ name: '4x', slow: 4, w: 844, h: 390 }, { name: '6x', slow: 6, w: 915, h: 412 }, { name: '1x', slow: 1, w: 844, h: 390 }].filter((p) => (opt('only') || '4x 6x').split(' ').includes(p.name));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const serve = () => new Promise((ok) => {
  const srv = http.createServer((q, r) => {
    const f = path.join(DIR, 'dist', path.normalize(decodeURIComponent(q.url.split('?')[0])).replace(/^\/prism/, '') || 'index.html').replace(/\/$/, '/index.html');
    fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end(); } const z = zlib.gzipSync(b); r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'content-encoding': 'gzip', 'content-length': z.length }); r.end(z); });
  });
  srv.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + srv.address().port + '/prism/', close: () => srv.close() }));
});
/** In the page before its scripts: a clock on every frame, a list of long tasks, and a phone that is being moved. */
function rig() {
  const P = window.__perf = { on: false, dt: [], work: [], last: 0, long: [], calls: [], tris: [], hand: [] };
  const R = P.reads = { cut: 0, cutMs: [], small: 0, night: 0, nightMs: [], pics: 0, looks: 0, lookMs: 0 }, film = (v) => v instanceof HTMLVideoElement;
  const spy = (proto, name, at, n, ms) => { const was = proto && proto[name]; if (was) proto[name] = function (...q) { if (!P.on || !film(q[at(q)])) return was.apply(this, q); const s = performance.now(); try { return was.apply(this, q); } finally { if (n === 'cut' && this.canvas.width < 100) R.small++; else { R[n]++; R[ms].push(performance.now() - s); } } }; };
  if (window.__finder) { spy(CanvasRenderingContext2D.prototype, 'drawImage', () => 0, 'cut', 'cutMs'); spy(window.WebGL2RenderingContext && WebGL2RenderingContext.prototype, 'texImage2D', (q) => q.length - 1, 'night', 'nightMs'); }
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (fn) => raf((t) => {
    const s = performance.now(), n = window.__pt ? window.__pt.frames : 0; fn(t);
    if (!P.on || window.__pt.frames === n) return;          // not the game's own frame, or one it skipped itself
    if (P.last) P.dt.push(t - P.last); P.last = t; P.work.push(performance.now() - s);
    const st = window.__pt.mods.Engine.stats(); if (st) { P.calls.push(st.calls); P.tris.push(st.triangles); P.st = st; }
    const E = window.__pt.mods.Engine, N = E.night && E.night(); if (N) { P.night = P.night || {}; P.night[N.how] = (P.night[N.how] || 0) + 1; P.night.why = N.why; }
    P.hand.push(!!(window.__pt.G.self && window.__pt.G.self.prime && window.__pt.G.self.prime.on));
  });
  try { new PerformanceObserver((l) => { for (const e of l.getEntries()) P.long.push([Math.round(e.startTime), Math.round(e.duration)]); }).observe({ type: 'longtask', buffered: true }); } catch (e) { /* none */ }
  let on = 0; const start = performance.now();
  setInterval(() => {
    const t = (performance.now() - start) / 1000, e = new Event('deviceorientation');
    e.alpha = 180 + 70 * Math.sin(t * 0.5) + 8 * Math.sin(t * 2.3); e.beta = 0; e.gamma = -88 + 4 * Math.sin(t * 1.1); e.absolute = false; window.dispatchEvent(e); on++;
  }, 16);
}
/** The detector starts, and the counting with it: the first looks warm it up and are not counted. */
async function finder(page) {
  await page.evaluate(() => { const V = window.__pt.mods.Sensors.vision, cam = document.getElementById('cam'); V.slowMs = 1e9; for (const q of window.__pt.G.players.values()) if (!q.isMe) { Object.defineProperty(q, 'bot', { get: () => 0, set() {} }); break; }      // it looks only while somebody real is in the match: one bot plays that
    if (V.state === 'off') V.start(cam); const count = () => { const P = window.__perf; if (P.on) P.reads.pics++; cam.requestVideoFrameCallback(count); }; cam.requestVideoFrameCallback(count); });
  await page.waitForFunction(() => { const V = window.__pt.mods.Sensors.vision; if (V.state === 'failed') throw new Error('detector: ' + V.why); return V.state === 'on' && V.passes > 2; }, null, { timeout: 80000, polling: 100 }).catch(async (e) => { console.log('detector:', await page.evaluate(() => { const V = window.__pt.mods.Sensors.vision; return [V.state, V.passes, V.where, V.delegate, V.ms].join(' '); })); throw e; });
  await page.evaluate(() => { const V = window.__pt.mods.Sensors.vision; window.__perf.from = V.passes; });
}
const pct = (l, p) => { const s = l.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const r1 = (v) => Math.round(v * 10) / 10;
(async () => {
  const FINDER = a.includes('--finder'), proxy = FINDER && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' } : undefined;
  const srv = await serve(), browser = opt('clip') ? await require('playwright').chromium.launch({ proxy, args: [...require('./artest.cjs').ARGS, '--use-file-for-fake-video-capture=' + path.resolve(opt('clip'))] }) : await launch(), out = [];
  for (const p of PHONES) {
    const { ctx, page, errors } = await newPage(browser, { w: p.w, h: p.h, touch: true, vision: FINDER });
    const cdp = await ctx.newCDPSession(page); let bytes = 0;
    await cdp.send('Network.enable'); cdp.on('Network.loadingFinished', (e) => { bytes += Math.max(0, e.encodedDataLength); });
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: FINDER ? 1 : p.slow });      // the detector's own start is not what is measured
    if (FINDER) await page.addInitScript(() => { window.__finder = true; }); await page.addInitScript(rig);
    const t0 = Date.now();
    await page.goto(srv.url + (opt('page') ? '?' + opt('page') : ''), { waitUntil: 'commit' });
    await page.waitForFunction(() => window.__pt && window.__pt.frames > 0 && document.querySelector('#screens button'), null, { timeout: 60000, polling: 50 });
    const home = Date.now() - t0;
    await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 60000, polling: 50 });
    const ready = Date.now() - t0, bootTasks = await page.evaluate(() => window.__perf.long.slice());
    await sleep(6000);                                        // a player reads the menu for a moment: time to get ready in
    const idle = await page.evaluate(() => window.__perf.long.length), t1 = Date.now();
    await page.evaluate((world) => { window.__pt.mods.Flow.practice({ mode: 'ffa', world, botCount: 4, botLevel: 1, mins: 5 }); }, WORLD);
    await page.waitForFunction(() => window.__pt.G.phase === 'play', null, { timeout: 60000, polling: 30 });
    const toPlay = Date.now() - t1; if (FINDER) { await finder(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: p.slow }); }
    const lobby = await page.evaluate((n) => { const P = window.__perf; P.goAt = performance.now(); P.on = true; return P.long.slice(n); }, idle);
    const stop = Date.now() + SECS * 1000; let first = null, k = 0;
    while (Date.now() < stop) {                                // hold Fire for a while, aim down sights now and then, swap, reload
      await page.evaluate(([n, throws]) => {
        const b = (act) => document.querySelector('[data-act="' + act + '"]'), send = (el, type) => { if (!el) return; const r = el.getBoundingClientRect(); el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: act0(el), pointerType: 'touch', isPrimary: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, button: 0, buttons: 1 })); };
        const act0 = (el) => (el.dataset.act === 'fire' ? 11 : 12);
        if (n % 4 === 0) send(b('fire'), 'pointerdown'); if (n % 4 === 2) send(b('fire'), 'pointerup');
        if (n % 8 === 4) send(b('ads'), 'pointerdown'); if (n % 8 === 6) send(b('ads'), 'pointerup');
        if (n % 8 === 7) window.__pt.mods.Client.swap();
        if (throws && n % 8 === 0) for (const q of window.__pt.mods.Host.H.players.values()) if (!q.bot) { q.hp = 100; q.energy = window.__pt.G.self.energy = 10; }
        if (throws && n % 8 === 1) { send(b('fire'), 'pointerup'); send(b('g:nade'), 'pointerdown'); } if (throws && n % 8 === 3) send(b('g:nade'), 'pointerup');
      }, [k++, a.includes('--throw')]);
      if (!first && k === 10) first = await page.evaluate(() => window.__perf.dt.slice());
      await sleep(500);
    }
    if (a.includes('--shot')) { fs.mkdirSync(path.join(__dirname, '..', 'shots'), { recursive: true }); await page.screenshot({ path: path.join(__dirname, '..', 'shots', 'phones-' + p.name + '.png') }); }
    const P = await page.evaluate(() => { const q = window.__perf; q.on = false; if (window.__finder) { const V = window.__pt.mods.Sensors.vision; Object.assign(q.reads, { looks: V.passes - q.from, lookMs: Math.round(V.ms), luma: Math.round(V.luma), where: V.where, seen: V.seen }); for (const k of ['cutMs', 'nightMs']) { const l = q.reads[k].sort((x, y) => x - y); q.reads[k] = l.length ? +l[l.length >> 1].toFixed(2) : 0; } } return { ...q, heap: performance.memory ? performance.memory.usedJSHeapSize : 0, errs: window.__pt.errors, phase: window.__pt.G.phase }; });
    const hand = P.work.filter((w, i) => P.hand[i]), hTris = P.tris.filter((w, i) => P.hand[i]), hDt = P.dt.filter((w, i) => P.hand[i + 1]);
    const played = P.long.filter((l) => l[0] >= P.goAt);
    out.push({ phone: p.name, size: p.w + 'x' + p.h, homeMs: home, readyMs: ready, bootLongMs: bootTasks.reduce((s, l) => s + l[1], 0), bootWorstMs: Math.max(0, ...bootTasks.map((l) => l[1])),
      tapToPlayMs: toPlay, lobbyLong: lobby.length, lobbyWorstMs: Math.max(0, ...lobby.map((l) => l[1])),
      frames: P.dt.length, medianMs: r1(pct(P.dt, 0.5)), p95Ms: r1(pct(P.dt, 0.95)), worstMs: r1(Math.max(0, ...P.dt)), first5sWorstMs: r1(Math.max(0, ...(first || [0]))),
      workMedianMs: r1(pct(P.work, 0.5)), workP95Ms: r1(pct(P.work, 0.95)), workWorstMs: r1(Math.max(0, ...P.work)),
      ...(a.includes('--throw') ? { throwFrames: hand.length, throwMedianMs: r1(pct(hDt, 0.5)), throwWorkMs: r1(pct(hand, 0.5)), throwWorkP95: r1(pct(hand, 0.95)), throwWorkWorst: r1(Math.max(0, ...hand)), throwTris: pct(hTris, 0.5) } : {}),
      longTasks: played.length, longTotalMs: played.reduce((s, l) => s + l[1], 0), longWorstMs: Math.max(0, ...played.map((l) => l[1])),
      calls: pct(P.calls, 0.5), callsMax: Math.max(0, ...P.calls), tris: pct(P.tris, 0.5), trisMax: Math.max(0, ...P.tris), end: P.st, night: P.night, ...(FINDER ? { reads: P.reads } : {}), heapMB: r1(P.heap / 1048576), loadedKB: Math.round(bytes / 1024), phase: P.phase, errors: errors.concat(P.errs) });
    await ctx.close();
  }
  await browser.close(); srv.close();
  if (a.includes('--json')) console.log(JSON.stringify(out)); else for (const o of out) { console.log('--- ' + o.phone + ' slower, ' + o.size + '  (' + DIR + ')'); for (const [k, v] of Object.entries(o)) if (k !== 'phone' && k !== 'size') console.log('  ' + k.padEnd(16) + (typeof v === 'object' ? JSON.stringify(v) : v)); }
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
