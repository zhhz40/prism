// Our own finder of people (SPEC 11.2.3) in the whole game page, as it ships: dist/, no other site, no graphics chip asked for.
//   node test/e2e/finder.cjs          (needs dist/ and the clips of vision.cjs in .tmp/clips)
// person: seen, with a box where they are   ·   nobody (a cat and a dog): not seen   ·   blind: the worker answers "nobody" to everything from three seconds after its first sight of them on -> found out, and gone
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const { startServer } = require('../../tools/serve.cjs');
const { newPage, sleep } = require('../../tools/browser.cjs');
const ROOT = path.join(__dirname, '../..'), CLIPS = path.join(ROOT, '.tmp', 'clips');
const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
/** In the page: a worker that loses its sight when told so. */
function spoil() {
  const on = Object.getOwnPropertyDescriptor(Worker.prototype, 'onmessage');
  Object.defineProperty(Worker.prototype, 'onmessage', { configurable: true, get() { return on.get.call(this); }, set(f) { on.set.call(this, (e) => f(window.__blind && e.data && e.data.list ? { data: { ...e.data, list: [] } } : e)); } });
}
async function look([secs, blindAt]) {
  const V = window.__pt.mods.Sensors.vision, v = document.createElement('video'), log = []; V.slowMs = 9000; V.ways = ['own'];
  v.muted = true; v.playsInline = true; v.srcObject = await navigator.mediaDevices.getUserMedia({ video: { width: { ideal: 1280 } } }); document.body.append(v); await v.play();
  const state = await V.start(v), t0 = performance.now(); let last = '', sawAt = 0;
  await new Promise((done) => { const f = () => { const t = (performance.now() - t0) / 1000; if (blindAt && V.seen === true && !sawAt) sawAt = t; if (sawAt && t > sawAt + blindAt) window.__blind = true; if (V.state === 'on') V.update(performance.now() / 1000, 1, { yaw: 0, pitch: 0, tan: 0.35, shot: -9, gap: 0.033 }); const k = V.state + ' ' + V.seen; if (k !== last) { last = k; log.push(+t.toFixed(1) + ' ' + k); } if (t > secs || V.state === 'failed') done(); else requestAnimationFrame(f); }; requestAnimationFrame(f); });
  return { state, end: V.state, way: V.way, how: V.delegate, where: V.where, seen: V.seen, ms: Math.round(V.ms), last: V.last.map((d) => ({ x: +d.x.toFixed(2), w: +d.w.toFixed(2), score: +d.score.toFixed(2) })), log };
}
const CASES = {
  person: { clip: 'person', secs: 9, ok: (r) => r.state === 'on' && r.seen === true && r.last[0].score > 0.8 },
  nobody: { clip: 'nobody', secs: 14, ok: (r) => r.state === 'on' && r.end === 'on' && r.seen === false },
  blind: { clip: 'person', secs: 45, blindAt: 3, ok: (r) => r.state === 'on' && r.end === 'failed' && r.seen === null && r.log.some((l) => / on true$/.test(l)) },
};
(async () => {
  const srv = await startServer(0), names = process.argv.slice(2).filter((n) => CASES[n]); let bad = 0;
  await Promise.all((names.length ? names : Object.keys(CASES)).map(async (name) => {
    const c = CASES[name], browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + path.join(CLIPS, c.clip + '.y4m')] }); let r = null, asked = [];
    try {
      const { page, errors } = await newPage(browser, { w: 844, h: 390, touch: true, vision: true }); page.on('request', (q) => { if (/mediapipe|storage\.googleapis/.test(q.url())) asked.push(q.url()); });
      await page.addInitScript(spoil); await page.goto(srv.url + '/dist/index.html?test=1'); await page.waitForFunction(() => window.__pt && window.__pt.mods, null, { timeout: 60000 });
      r = await page.evaluate(look, [c.secs, c.blindAt || 0]); r.ok = c.ok(r) && r.way === 'own' && r.how === 'OWN' && !asked.length && !errors.length; r.errors = errors;
    } catch (e) { r = { ok: false, error: String(e && e.message || e).split('\n')[0] }; }
    await browser.close(); if (!r.ok) bad++; console.log((r.ok ? 'PASS' : 'FAIL') + '  finder:' + name + '  ' + JSON.stringify({ ...r, asked }).slice(0, 700));
  }));
  await srv.close(); process.exit(bad ? 1 : 0);
})();
