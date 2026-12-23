// What the effects cost (SPEC 13.20): the busy picture — six drones at 3 to 10 m all firing, my own shots, a drone
// going down, a grenade every second and a half — run for 150 frames on the Fx integration demo (real Engine, Actors,
// Viewmodel, Props, Fx), on the lowest and the default quality tier, on the range and over a camera clip.
//   node tools/fxbench.cjs [label] [--worlds ar,range] [--q 0,2] [--frames 150] [--scale 1]
// Prints, per case: draw calls and triangles of the whole frame and of Fx alone (peak and mean), Fx instances (peak and
// mean), and the time of Fx.update and of a whole rendered frame (median and 95th percentile, ms; the frame is drawn by
// software GL here, at device scale 1 unless --scale says otherwise, so its time is a measure of fill, not what a phone shows). Writes .tmp/fxbench-<label>.json.
// Run it through the slot script like every browser suite.
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const { buildPage, ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { newPage } = require('./browser.cjs');
const { clipFile, ARGS } = require('./artest.cjs');
const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const LABEL = a[0] && !a[0].startsWith('--') ? a[0] : 'run';
const WORLDS = String(opt('worlds', 'ar,range')).split(','), QS = String(opt('q', '0,2')).split(','), FRAMES = +opt('frames', 150), SCALE = +opt('scale', 1);

/** Runs in the page. */
function bench(arg) {
  const { G, bus, Fx, Engine, R, tick, draw, fire, confirm } = window.__demo, C = window.__demo.C;
  window.__step(arg.ar ? 'ar-busy' : 'busy');
  const gl = R.renderer.getContext(), px = new Uint8Array(4);
  const foes = [...G.players.values()].filter((p) => !p.isMe);
  const fx = R.world.children.filter((o) => /^fx-/.test(o.name));
  const up = [], fr = [], inst = [], calls = [], tris = [], fxCalls = [], fxTris = [];
  const ahead = (d, off) => { const an = (G.self.yaw + off) * Math.PI / 180; return [G.self.x + Math.sin(an) * d, G.self.z - Math.cos(an) * d]; };
  for (let f = 0; f < arg.frames; f++) {
    if (f % 5 === 0) { const p = foes[(f / 5) % foes.length]; if (p.alive) fire(p.id, p.w, G.self.x + 0.5, 1.3, G.self.z + 0.4); }
    if (f % 9 === 0) { const p = foes[(f / 9) % foes.length]; if (p.alive) { const h = fire('host', 'pulse', p.x, 1.25, p.z); if (h.length) confirm(p.id, 11, false, false); } }
    if (f % 90 === 30) { const q = ahead(5.2, 4); bus.emit('boom', { kind: 'nade', p: [q[0], 0.15, q[1]], r: 6.5 }); }
    if (f % 120 === 60) { const p = foes[(f / 120 | 0) % foes.length]; bus.emit('kill', { by: 'host', to: p.id, src: 'pulse', head: false, streak: 1, assists: [], first: false, mine: true, me: false }); bus.emit('spawn', { id: p.id, x: p.x, z: p.z, yaw: p.yaw, me: false }); }
    const t0 = performance.now();
    Fx.update(0, 0);                                             // the demo's tick() runs every module; time Fx alone on a frame of its own
    const t1 = performance.now();
    tick(1 / 60);
    const t2 = performance.now();
    draw(); gl.finish(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const t3 = performance.now();
    const all = Engine.stats(), st = Fx.stats();
    up.push(t1 - t0); fr.push(t3 - t2); inst.push(st.instances + st.digits); calls.push(all.calls); tris.push(all.triangles);
    if (f % 8 === 0) {                                            // what Fx alone adds: draw the same frame without it
      const vis = fx.map((o) => o.visible); fx.forEach((o) => { o.visible = false; }); draw(); const rest = Engine.stats(); fx.forEach((o, i) => { o.visible = vis[i]; });
      fxCalls.push(all.calls - rest.calls); fxTris.push(all.triangles - rest.triangles);
    }
  }
  const sort = (v) => v.slice().sort((x, y) => x - y), pct = (v, p) => sort(v)[Math.min(v.length - 1, Math.floor(v.length * p))], mean = (v) => v.reduce((s, x) => s + x, 0) / v.length, r2 = (x) => Math.round(x * 100) / 100;
  return { quality: Engine.stats().quality, pixelRatio: Engine.stats().pixelRatio, errors: window.__info().errors,
    calls: { peak: Math.max(...calls), mean: r2(mean(calls)) }, triangles: { peak: Math.max(...tris), mean: Math.round(mean(tris)) },
    fxCalls: { peak: Math.max(...fxCalls), mean: r2(mean(fxCalls)) }, fxTriangles: { peak: Math.max(...fxTris), mean: Math.round(mean(fxTris)) },
    instances: { peak: Math.max(...inst), mean: Math.round(mean(inst)) },
    updateMs: { median: r2(pct(up, 0.5)), p95: r2(pct(up, 0.95)) }, frameMs: { median: r2(pct(fr, 0.5)), p95: r2(pct(fr, 0.95)) } };
}

(async () => {
  await buildPage('demo/fx.real.demo.js', path.join(ROOT, '.tmp', 'fx.real.html'));
  const srv = await startServer(0), out = {}; let bad = 0;
  for (const world of WORLDS) for (const q of QS) {
    const ar = world !== 'range';
    const browser = await chromium.launch({ args: ar ? [...ARGS, '--use-file-for-fake-video-capture=' + clipFile('room')] : ARGS });
    const { page, errors } = await newPage(browser, { w: 844, h: 390, touch: true, scale: SCALE });
    try {
      await page.goto(`${srv.url}/.tmp/fx.real.html?test=1&q=${q}${ar ? '&cam=1' : ''}`);
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
      await page.evaluate(bench, { ar, frames: 30 });                           // warm the JIT and the shaders
      const r = await page.evaluate(bench, { ar, frames: FRAMES });
      out[world + ' q' + q] = r;
      if (r.errors.length || errors.length) bad++;
      console.log(`${world} q${q} (quality ${r.quality}, pixel ratio ${r.pixelRatio}): frame ${r.calls.peak} calls peak / ${r.triangles.peak} tris peak (mean ${r.calls.mean} / ${r.triangles.mean}); fx ${r.fxCalls.peak} calls / ${r.fxTriangles.peak} tris peak (mean ${r.fxTriangles.mean}); instances peak ${r.instances.peak} mean ${r.instances.mean}; Fx.update ${r.updateMs.median} ms median, ${r.updateMs.p95} p95; frame ${r.frameMs.median} ms median, ${r.frameMs.p95} p95${r.errors.length || errors.length ? '  ERRORS ' + JSON.stringify([r.errors, errors]).slice(0, 500) : ''}`);
    } catch (e) { bad++; console.log('FAIL ' + world + ' q' + q + ': ' + String(e && e.message || e).split('\n')[0]); }
    await browser.close();
  }
  await srv.close();
  fs.writeFileSync(path.join(ROOT, '.tmp', 'fxbench-' + LABEL + '.json'), JSON.stringify(out, null, 1));
  process.exit(bad ? 1 : 0);
})();
