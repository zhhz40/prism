// How a match looks at night: the built game on a fake phone whose camera shows a dark place, with bots, the weapon, a shot,
// a grenade in the hand and its blast. Writes shots/night/<tag>-<scene>-<step>.png and prints the light and the night picture's state.
//   node tools/nightlook.cjs <tag> [--dir <tree with dist/>] [--scenes lamp,street,garden] [--steps look,fire,nade,boom,line] [--size 844x390] [--q 2] [--calm 1] [--level 2|1|0]
// Scenes are clips .tmp/clips/n-<scene>.y4m, made from real night photographs outside the repo (SPEC 13.13); `room`, `dark` ... are those of artest.cjs.
const path = require('path'), fs = require('fs'), http = require('http');
const { chromium } = require('playwright');
const { newPage, sleep } = require('./browser.cjs');
const { fakePhone, helpers, clipFile, ARGS } = require('./artest.cjs');
const argv = process.argv.slice(2), TAG = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'night', HERE = path.join(__dirname, '..');
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const DIR = path.resolve(opt('dir', HERE)), SCENES = opt('scenes', 'lamp,street,garden').split(','), STEPS = opt('steps', 'look,fire,nade,boom').split(','), [W, H] = opt('size', '844x390').split('x').map(Number), Q = opt('q', '2'), OUT = path.join(HERE, 'shots', 'night');
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
const serve = () => new Promise((ok) => { const srv = http.createServer((q, r) => { const f = path.join(DIR, path.normalize(decodeURIComponent(q.url.split('?')[0]))); fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream' }); r.end(b); }); }); srv.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + srv.address().port, close: () => srv.close() })); });
const own = (s) => { const f = path.join(HERE, '.tmp', 'clips', 'n-' + s + '.y4m'); return fs.existsSync(f) ? f : clipFile(s); };
/** A gate on the frame loop: shut, the last frame stays on the glass; step(ms) lets exactly one through, that much later. */
function gate() {
  const raf = window.requestAnimationFrame.bind(window), q = [], g = window.__gate = { on: false, t: 0, off: 0 };
  window.requestAnimationFrame = (cb) => { if (g.on) { q.push(cb); return 0; } return raf((t) => { if (g.on) q.push(cb); else { g.t = t + g.off; cb(g.t); } }); };
  g.step = (ms) => { g.t += ms; for (const cb of q.splice(0)) cb(g.t); };
  g.open = () => { g.on = false; g.off = Math.max(g.off, g.t + 1 - performance.now()); for (const cb of q.splice(0)) window.requestAnimationFrame(cb); };
}
/** Bots that stand still: one 4.5 m away right of the dot, one 9 m away left of it. */
function stage() {
  const pt = window.__pt, G = pt.G, M = pt.mods, H = M.Host.H; M.Bots.tick = () => {}; M.Engine.pass = () => true;
  setInterval(() => {
    const s = G.self, me = [...H.players.values()].find((p) => !p.bot); me.hp = me.hpMax || 100;
    [...H.players.values()].filter((p) => p.bot && p.alive).forEach((p, i) => { const b = (s.yaw + (i ? -17 : 11)) * Math.PI / 180, d = i ? 9 : 4.5; p.hp = p.hpMax || 100; p.x = me.x + Math.sin(b) * d; p.z = me.z - Math.cos(b) * d; p.yaw = (s.yaw + 165 + 360) % 360; p.pitch = 0; p.hist.length = 0; p.posAt = H.now; });
  }, 200);
}
(async () => {
  fs.mkdirSync(OUT, { recursive: true }); const srv = await serve(), errors = [];
  for (const scene of SCENES) {
    const world = scene === 'yard' ? 'sim' : 'ar', browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + own(scene === 'yard' ? 'room' : scene)] }), p = await newPage(browser, { w: W, h: H, touch: true, scale: 2 }), page = p.page;
    page.on('pageerror', (e) => errors.push(String(e.message || e))); page.setDefaultTimeout(60000);
    await page.addInitScript(gate); if (STEPS.includes('line')) await page.addInitScript(() => { const st = window.setTimeout; window.setTimeout = (f, ms, ...x) => st(f, ms === 3600 || ms === 2400 ? 15000 : ms, ...x); });      // lines stay long enough for a slow machine's picture
     await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 });
    const cdp = await p.ctx.newCDPSession(page); await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
    if (+opt('calm', 0)) await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(srv.url + '/dist/index.html?test=1&seed=16&q=' + Q); await page.waitForFunction(() => window.__pt && window.__pt.ready); await page.evaluate(helpers);
    const shot = (n) => page.screenshot({ path: path.join(OUT, `${TAG}-${scene}-${n}.png`) }), say = async (n) => console.log(scene, n, JSON.stringify(await page.evaluate(() => { const M = window.__pt.mods, E = M.Engine, V = M.Sensors.vision; return { luma: Math.round(V.light()), light: +E.camLight.level.toFixed(2), night: E.night ? E.night() : null, errs: window.__pt.errors }; })));
    await page.evaluate((w) => window.__pt.mods.Flow.practice({ mode: 'ffa', world: w, botCount: 2, botLevel: 0, mins: 9, space: 'room' }), world);
    if (STEPS.includes('line')) { await page.waitForFunction(() => /ground/.test((document.querySelector('.sc-toast') || {}).textContent || ''), null, { timeout: 40000, polling: 50 }).then(() => sleep(300)).catch(() => console.log('no line about the ground')); await shot('ground'); }
    await page.waitForFunction(() => window.__pt.G.phase === 'play'); await page.evaluate((n) => { const E = window.__pt.mods.Engine; if (E.nightLevel) E.nightLevel(n); }, +opt('level', 2)); await page.evaluate(stage); await page.evaluate(() => window.__phone.look(window.__phone.yaw, -4, 0));
    if (STEPS.includes('line')) {                                       // what the player is told when a shot at a friend is refused in the dark (13.10): the pulls are played, a bot stands for the friend
      await page.evaluate(() => { const p = window.__pt, G = p.G; Object.defineProperty(G.pose, 'dark', { get: () => true, set() {} }); G.set.hit = 'cam'; G.pose.seen = false; let n = 0; for (const q of G.players.values()) if (!q.isMe) { q.foe = true; q.bot = 0; n++; } for (let i = 0; i < 3; i++) p.bus.emit('shot', { mine: true, w: 'pistol', hit: null, from: { x: 0, y: 0, z: 0 }, to: { x: 0, y: 0, z: 1 } }); });
      await page.waitForFunction(() => /dark/.test((document.querySelector('#hud .h-prompt.is-on') || {}).textContent || '') && (window.__gate.on = true), null, { timeout: 5000, polling: 30 }).catch(() => console.log('no line about light')); await sleep(300); await shot('lamp-line'); await page.evaluate(() => window.__gate.open()); await say('line');
    }
    await page.waitForFunction(() => window.__pt.mods.Viewmodel._dbg.probe().real, null, { timeout: 40000 }).catch(() => console.log('stand-in weapon')); await sleep(6000);
    if (STEPS.includes('look')) { await shot('look'); await say('look'); }
    if (STEPS.includes('fire')) {
      await page.evaluate(() => { window.__gate.on = true; }); await sleep(300); let ok = false;
      for (let i = 0; i < 12 && !ok; i++) ok = await page.evaluate(() => { window.__gate.step(16.67); return window.__pt.mods.Client.fire(); });
      await page.evaluate(() => window.__gate.step(16.67)); await sleep(200); await shot('fire'); await say('fire');
      await page.evaluate(() => { window.__gate.step(16.67); window.__gate.step(16.67); }); await sleep(200); await shot('fire2'); await page.evaluate(() => window.__gate.open()); await sleep(600);
    }
    if (STEPS.includes('nade') || STEPS.includes('boom')) {
      const touch = (type) => page.evaluate((t) => { const el = document.querySelector('[data-act="g:nade"]'), r = el.getBoundingClientRect(); el.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 12, pointerType: 'touch', isPrimary: true, clientX: r.x + r.width / 2, clientY: r.y + r.height / 2, buttons: 1 })); }, type);
      await page.evaluate(() => { for (const q of window.__pt.mods.Host.H.players.values()) if (!q.bot) q.energy = window.__pt.G.self.energy = 10; window.__boom = 0; window.__pt.bus.on('boom', () => { window.__boom++; window.__gate.on = true; }); });
      await touch('pointerdown'); await sleep(1100); if (STEPS.includes('nade')) await shot('nade'); await touch('pointerup');
      if (STEPS.includes('boom')) { await page.waitForFunction(() => window.__boom > 0, null, { timeout: 9000, polling: 20 }).catch(() => console.log('no blast')); await page.evaluate(() => { window.__gate.step(16.67); window.__gate.step(16.67); }); await sleep(200); await shot('boom'); await say('boom'); await page.evaluate(() => window.__gate.open()); }
    }
    await browser.close();
  }
  srv.close(); console.log('errors', JSON.stringify(errors)); process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
