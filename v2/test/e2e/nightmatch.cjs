// The night picture in a real match of the built game (SPEC 13.13): node test/e2e/nightmatch.cjs [chip | leave | judge]   (needs dist/, through the slot script; on a busy machine one part at a time)
// A fake phone whose camera shows a drawn dark street. Tagged out on a phone that has only the filter; the graphics chip taken away
// and given back in the middle of a match; a match left in the middle; one joined while it is running; one that begins while things are
// still being made ready, on a phone where handing the camera's picture over is slow.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const { ROOT } = require('../../build.cjs');
const { newPage, sleep } = require('../../tools/browser.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { fakePhone, helpers, ARGS } = require('../../tools/artest.cjs');
const PART = process.argv[2] || '', results = [], check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? '  — ' + JSON.stringify(detail) : ''}`); };
/** Two seconds of a street without light: a dark blue sky, a brown wall, one lamp, noise. Mean brightness about 25 of 255. */
function clip() {
  const file = path.join(ROOT, '.tmp', 'clips', 't-street.y4m'), W = 640, H = 360, out = [Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420jpeg\n`)]; if (fs.existsSync(file)) return file;
  for (let n = 0; n < 20; n++) {
    const y = Buffer.alloc(W * H), u = Buffer.alloc(W * H / 4), v = Buffer.alloc(W * H / 4);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { const lamp = Math.hypot(i - 480, j - 90) < 12, wall = j > 150 && j < 290; y[j * W + i] = lamp ? 235 : (wall ? 46 + ((i >> 5) + (j >> 5)) % 2 * 12 : 28) + ((i * 7919 + j * 104729 + n * 1299709) % 11) - 5; }
    for (let j = 0; j < H / 2; j++) for (let i = 0; i < W / 2; i++) { const wall = j > 75 && j < 145; u[j * W / 2 + i] = wall ? 112 : 142; v[j * W / 2 + i] = wall ? 146 : 122; }
    out.push(Buffer.from('FRAME\n'), y, u, v);
  }
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, Buffer.concat(out)); return file;
}
/** A match that begins before all the hidden stand-ins (warm.js) are ready, on a phone where each camera picture costs the page 9 ms. Nothing is made ready in play, so what is left stays
 *  left for the whole match, and still the night picture has to notice what it costs and go over to the filter (night.js, upload). The clock is the test's: every frame comes on
 *  the beat and the governor (which is not frozen here: no ?test=1) has nothing to say. What three.js would draw is not drawn, and a new
 *  shader takes 3 ms of that clock. */
async function judge(b, srv) {
  const { page, ctx } = await newPage(b, { w: 844, h: 390, touch: true, scale: 1 }), errors = []; page.setDefaultTimeout(60000); page.on('pageerror', (e) => errors.push(String(e.message || e)));
  await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 });
  await page.addInitScript(() => {
    const now = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window); let T = 0, own = false, q = [];
    performance.now = () => (own ? (T += 0.002) : now()); window.requestAnimationFrame = (f) => (own ? q.push(f) : raf((t) => { if (own) q.push(f); else f(t); }));
    window.__slow = { ms: 0, n: 0 }; const put = WebGL2RenderingContext.prototype.texImage2D; WebGL2RenderingContext.prototype.texImage2D = function (...a) { if (a[a.length - 1] instanceof HTMLVideoElement && this.canvas.id === 'night') { T += window.__slow.ms; window.__slow.n++; } return put.apply(this, a); };
    window.__clock = { take() { T = now(); own = true; }, pass(ms) { T += ms; }, step(ms) { T += ms; const at = T, l = q; q = []; for (const f of l) f(at); } };
  });
  const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await page.goto(srv.url + '/dist/index.html'); await page.waitForFunction(() => window.__pt && window.__pt.ready && window.__pt.mods.Engine.stats().warming === 0);
  const r = await page.evaluate(async () => {
    const p = window.__pt, G = p.G, E = p.mods.Engine, R = E.R, T3 = window.THREE, C = window.__clock, out = {}, rest = (ms) => new Promise((k) => setTimeout(k, ms)), left = () => E.stats().warming;
    p.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 0, mins: 9, space: 'room' }); while (G.phase !== 'countdown') await rest(20);
    const make = R.renderer.compile; R.renderer.render = () => {}; R.renderer.compile = function (...a) { C.pass(3); return make.apply(this, a); }; C.take(); const go = async (secs, stop) => { for (let i = 0; i < secs * 60; i++) { C.step(1000 / 60); if (stop && stop()) return true; await rest(i % 3 ? 0 : 12); } return !stop; };
    // new hidden stand-ins, each with a shader of its own, in the last moment of the 3-2-1: more than there is time for
    await go(20, () => G.clock.countdown > 0 && G.clock.countdown < 0.5); const geo = new T3.BoxGeometry(1, 1, 1);
    for (let i = 0; i < 200; i++) { const m = new T3.Mesh(geo, new T3.MeshStandardMaterial()); m.material.defines = { ...m.material.defines, ['LATE_' + i]: 1 }; m.visible = false; m.userData.spare = 2; R.world.add(m); }
    out.play = await go(6, () => G.phase === 'play'); out.left = left(); const me = p.mods.Host.H.players.get(G.meId), keep = () => { me.hp = 100; return false; };
    await go(5, () => keep() || (E.night().lift > 0.6 && window.__slow.n > 3)); await go(2.5, keep); out.before = E.night(); window.__slow.ms = 9; window.__slow.n = 0;      // the first two seconds of a phase say nothing about anybody
    await go(12, () => keep() || E.night().how === 'filter'); return { ...out, still: left(), pics: window.__slow.n, after: E.night(), tier: E.stats().tier, phase: G.phase, errors: p.errors };
  });
  check('a match that began before everything was ready: the stand-ins left over stay left over', r.play && r.left > 0 && r.still > 0 && r.phase === 'play', { left: r.left, still: r.still });
  check('...and still the night picture notices that handing the camera over is slow, and goes over to the filter', (r.before.how === 'full' || r.before.how === 'half') && r.after.how === 'filter' && r.after.why === 'slow' && r.pics <= 24, r);
  errors.push(...r.errors); check('no errors on that page', !errors.length, errors); await page.close();
}
(async () => {
  const srv = await startServer(0), b = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clip()] }), { page, ctx } = await newPage(b, { w: 844, h: 390, touch: true, scale: 1 }), errors = [];
  const done = async () => { await b.close(); await srv.close(); const bad = results.filter((x) => !x).length; console.log(`${results.length - bad} of ${results.length} ok`); process.exit(bad ? 1 : 0); };
  if (PART === 'judge') { await judge(b, srv); await done(); }
  page.setDefaultTimeout(40000); page.on('pageerror', (e) => errors.push(String(e.message || e)));
  await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 }); const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: 1, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await page.goto(srv.url + '/dist/index.html?test=1&seed=16&q=2'); await page.waitForFunction(() => window.__pt && window.__pt.ready); await page.evaluate(helpers);
  await page.evaluate(() => { window.__said = []; window.__pt.bus.on('toast', (e) => window.__said.push(e.text)); });
  const see = () => page.evaluate(() => { const p = window.__pt, c = document.getElementById('cam'), n = document.getElementById('night'); return { phase: p.G.phase, ...p.mods.Engine.night(), camLate: p.ctx.R.camLate, calm: document.body.classList.contains('night'), canvas: n ? n.className : null, cam: getComputedStyle(c).filter, gl: getComputedStyle(document.getElementById('gl')).filter, lines: window.__said.filter((x) => /see the ground/.test(x)).length }; });
  const practice = () => page.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 0, mins: 9, space: 'room' }));
  const dark = () => page.waitForFunction(() => { const p = window.__pt, n = p.mods.Engine.night(); return p.G.phase === 'play' && n.lift > 1.3 && n.how !== 'off'; });

  await practice(); await dark(); await page.waitForFunction(() => window.__said.some((x) => /see the ground/.test(x))); const on = await see();
  check('a dark street: the night picture is on, the screen is calmer, one line about the ground', on.how !== 'off' && on.calm && on.lines === 1, on);

  if (PART !== 'leave') {
  // the chip is taken away from both pictures, as it happens while another app is open, and comes back to the game
  const back = await page.evaluate(async () => {
    const p = window.__pt, E = p.mods.Engine, wait = (ms) => new Promise((k) => setTimeout(k, ms)), out = {}; E.nightLevel(2); for (let i = 0; i < 200 && !document.getElementById('night'); i++) await wait(20);
    const mine = document.getElementById('night').getContext('webgl2').getExtension('WEBGL_lose_context'), all = p.ctx.R.renderer.getContext().getExtension('WEBGL_lose_context'); mine.loseContext(); await wait(150); out.alone = E.night(); all.loseContext(); await wait(300); out.lost = E.night();
    const seen = new Set(); p.ctx.dom.gl.addEventListener('webglcontextrestored', () => { out.restored = true; }); all.restoreContext(); for (let i = 0; i < 100 && seen.size < 1; i++) { await wait(20); const h = E.night().how; if (out.restored && h !== 'filter') seen.add(h); } out.after = [...seen]; return out;
  });
  check('the graphics chip was taken away and given back: the night picture is tried again in the same match', back.alone.how === 'filter' && back.lost.how === 'filter' && back.restored && back.after.length === 1, back);

  // tagged out where there is only the filter
  await page.evaluate(() => window.__pt.mods.Engine.nightLevel(0)); await dark(); await sleep(600); const up = await see();
  await page.evaluate(() => Object.defineProperty(window.__pt.G.self, 'alive', { get: () => false, set() {}, configurable: true })); await page.waitForFunction(() => document.getElementById('hud').classList.contains('dead')); await sleep(700); const out = await see(); fs.mkdirSync(path.join(ROOT, 'shots', 'night'), { recursive: true }); await page.screenshot({ path: path.join(ROOT, 'shots', 'night', 'out-filter.png') });
  check('tagged out on a phone with only the filter: the whole view loses its colour, the street too', up.how === 'filter' && /^brightness/.test(up.cam) && /grayscale\(1\)/.test(out.cam) && /grayscale\(1\)/.test(out.gl), { up: up.cam, out: out.cam, gl: out.gl });
  await page.evaluate(() => { delete window.__pt.G.self.alive; window.__pt.G.self.alive = true; window.__pt.mods.Engine.nightLevel(1); }); await sleep(1500);
  }
  if (PART !== 'chip') {

  await page.evaluate(() => window.__pt.mods.Flow.leave()); await page.waitForFunction(() => window.__pt.G.phase === 'home'); await sleep(400); const home = await see();
  check('a match left in the middle: nothing of the night picture is left on the home page', home.how === 'off' && home.lift === 0 && !home.canvas && home.camLate === 0 && !home.calm && home.cam === 'none', home);

  // into a match that is already running: the module events a late guest gets are lobby, then play, without a countdown
  await practice(); await dark(); await page.waitForFunction(() => window.__said.filter((x) => /see the ground/.test(x)).length === 2);
  const late = await page.evaluate(async () => { const p = window.__pt, E = p.mods.Engine, go = (to) => { const from = p.G.phase; p.G.phase = to; p.bus.emit('phase', { from, to }); }; E.nightLevel(0); go('lobby'); await new Promise((k) => setTimeout(k, 500)); const before = E.night(); go('play'); await new Promise((k) => { const id = setInterval(() => { if (E.night().how !== 'off') { clearInterval(id); k(); } }, 10); }); return { before, first: E.night().how }; });
  check('a match joined while it is running: the night picture gets a fresh start', late.first === 'full' || late.first === 'half', late);
  const told = await page.waitForFunction(() => window.__said.filter((x) => /see the ground/.test(x)).length === 3, null, { timeout: 12000 }).then(() => true, () => false);
  check('...and the line about the ground comes there too', told, (await see()).lines);
  }
  errors.push(...await page.evaluate(() => window.__pt.errors)); check('no errors on the page', !errors.length, errors);
  if (!PART) { await page.close(); await judge(b, srv); }
  await done();
})().catch((e) => { console.error(e); process.exit(2); });
