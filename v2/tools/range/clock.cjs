// What does the yard cost? Two trees side by side on the page's own clock: a yard match in the one, then in the other, then
// the other way round (A B B A, as far as 100 seconds reach), with the same sweep of the view each time. So a busy machine
// weighs on both alike. The GL here is software: the numbers say "more or less than before", not what a phone shows.
//   node tools/range/clock.cjs <tree before> <tree after> [--q 0|1|2] [--secs 5]      (both trees need dist/index.html)
const path = require('path'), fs = require('fs'), http = require('http'), zlib = require('zlib');
const { launch, newPage, sleep } = require('../browser.cjs');
const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const TREES = [a[0], a[1]].map((p) => path.resolve(p)), Q = +opt('q', 2), SECS = +opt('secs', 5);
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const serve = (dir) => new Promise((ok) => {
  const srv = http.createServer((q, r) => {
    const f = path.join(dir, 'dist', path.normalize(decodeURIComponent(q.url.split('?')[0])).replace(/^\/prism/, '') || 'index.html').replace(/\/$/, '/index.html');
    fs.readFile(f, (e, b) => { if (e) { r.writeHead(404); return r.end(); } const z = zlib.gzipSync(b); r.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'content-encoding': 'gzip', 'content-length': z.length }); r.end(z); });
  });
  srv.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + srv.address().port + '/prism/', close: () => srv.close() }));
});
/** In the page before its scripts: a clock on every frame, and a phone that turns the same way each time. */
function rig(secs) {
  const P = window.__perf = { on: false, dt: [], work: [], calls: [], tris: [], last: 0, t0: 0 };
  const raf = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (fn) => raf((t) => {
    const s = performance.now(), n = window.__pt ? window.__pt.frames : 0; fn(t);
    if (!P.on || !window.__pt || window.__pt.frames === n) return;            // not the game's own frame
    if (P.last) P.dt.push(t - P.last); P.last = t; P.work.push(performance.now() - s);
    const st = window.__pt.mods.Engine.stats(); if (st) { P.calls.push(st.calls); P.tris.push(st.triangles); }
  });
  P.start = () => { P.t0 = performance.now(); P.on = true; };
  P.stop = () => { P.on = false; return { dt: P.dt, work: P.work, calls: P.calls, tris: P.tris }; };
  setInterval(() => {                                        // one slow turn all round, eyes level, with a look down and up
    const t = P.on ? (performance.now() - P.t0) / 1000 / secs : 0, e = new Event('deviceorientation');
    e.alpha = 180 + 360 * t; e.beta = 0; e.gamma = -88 + 6 * Math.sin(t * 12.6); e.absolute = false; window.dispatchEvent(e);
  }, 16);
}
const pct = (l, p) => { const s = l.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : 0; };
const r1 = (v) => Math.round(v * 10) / 10, mean = (l) => (l.length ? l.reduce((s, v) => s + v, 0) / l.length : 0);
(async () => {
  const srv = [await serve(TREES[0]), await serve(TREES[1])], browser = await launch(), out = { q: Q, secs: SECS, trees: TREES, windows: [], errors: [] }, t0 = Date.now(), order = [0, 1, 1, 0];
  for (let n = 0; n < order.length; n++) {
    if (n === 2 && Date.now() - t0 > 50000) { out.errors.push('one pair only: the machine is slow today'); break; }
    const i = order[n], { ctx, page, errors } = await newPage(browser, { w: 844, h: 390, touch: true, scale: 2 }); page.setDefaultTimeout(40000);
    try {
      await page.addInitScript(rig, SECS);
      await page.goto(srv[i].url + '?test=1&seed=16&q=' + Q, { waitUntil: 'commit' });
      await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 40000, polling: 50 });
      await page.evaluate(() => { window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'sim', botCount: 2, botLevel: 1, mins: 5 }); });
      await page.waitForFunction(() => window.__pt.G.phase === 'play' && window.__pt.mods.Arena3D.state === 'ready', null, { timeout: 40000, polling: 50 });
      await sleep(1500); await page.evaluate(() => window.__perf.start()); await sleep(SECS * 1000);
      const w = await page.evaluate(() => { const r = window.__perf.stop(), R = window.__pt.ctx.R; try { r.ratio = R.renderer.getPixelRatio(); r.q = R.quality; r.yard = window.__pt.mods.Arena3D.info(); } catch (e) { r.yard = String(e); } return r; });
      out.windows.push({ tree: i, frames: w.dt.length, meanMs: r1(mean(w.dt)), medianMs: r1(pct(w.dt, 0.5)), p95Ms: r1(pct(w.dt, 0.95)), workMs: r1(pct(w.work, 0.5)), calls: pct(w.calls, 0.5), tris: pct(w.tris, 0.5), ratio: w.ratio, q: w.q, yard: w.yard, atSec: Math.round((Date.now() - t0) / 1000) });
    } catch (e) { out.errors.push('tree ' + i + ': ' + String(e.message || e).split('\n')[0]); }
    out.errors.push(...errors.map((e) => 'tree ' + i + ': ' + e)); await ctx.close().catch(() => {});
  }
  for (const i of [0, 1]) { const w = out.windows.filter((x) => x.tree === i); if (w.length) out[i ? 'after' : 'before'] = { windows: w.length, frames: w.reduce((s, x) => s + x.frames, 0), meanMs: r1(mean(w.map((x) => x.meanMs))), medianMs: r1(mean(w.map((x) => x.medianMs))), workMs: r1(mean(w.map((x) => x.workMs))), calls: w[0].calls, tris: w[0].tris }; }
  if (out.before && out.after) out.change = Math.round((out.after.meanMs / out.before.meanMs - 1) * 1000) / 10 + ' % (mean frame), ' + Math.round((out.after.workMs / out.before.workMs - 1) * 1000) / 10 + ' % (script)';
  console.log(JSON.stringify(out, null, 1));
  await browser.close().catch(() => {}); for (const s of srv) s.close(); process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
