// The flash at the player's own weapon, in the real game with the weapon packs loaded: the built page on a fake phone,
// in a bright room, a dark room (camera pictures) and the yard. The frame of the shot and the ones after it, held still.
//   node tools/flashlook.cjs <tag> [--places room,dark,yard] [--guns pulse,volt,scatter,longshot,brute,hush] [--ms 0,16,33,50]
//                            [--ads 0,1] [--size 844x390] [--q 2] [--shots 1] [--tracer 1] [--far 0] [--calm 1] [--respawn 1]
// Writes shots/look/flash/<tag>-<place>-<gun>-<hip|ads>-<shot>-<ms>.png and prints what was drawn. 0 ms is the first
// frame a player sees of a shot. --respawn 1: Fire is held through a respawn, so it is the first frame of the new life too. --tracer 1 makes every shot one that carries a tracer (in play it is every 4th or so).
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const { ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { newPage, sleep } = require('./browser.cjs');
const { fakePhone, helpers, clipFile, ARGS } = require('./artest.cjs');
const argv = process.argv.slice(2), TAG = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'flash';
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const PLACES = opt('places', 'room,dark,yard').split(','), GUNS = opt('guns', 'pulse,volt,scatter,longshot,brute,hush').split(','), MS = opt('ms', '0,16,33,50').split(',').map(Number), ADS = opt('ads', '0,1').split(',').map(Number);
const [W, H] = opt('size', '844x390').split('x').map(Number), Q = opt('q', '2'), SHOTS = +opt('shots', 1), TRACER = opt('tracer', '1') === '1', OUT = path.join(ROOT, 'shots', 'look', 'flash');

/** Before the game boots: a gate on the frame loop. Shut, the last frame stays on the glass; step(ms) lets exactly one
 *  frame through, that much later by the game's clock. So the pictures show real frames of the real loop. */
function gate() {
  const raf = window.requestAnimationFrame.bind(window), q = [], g = window.__gate = { on: false, t: 0, off: 0 };
  window.requestAnimationFrame = (cb) => { if (g.on) { q.push(cb); return 0; } return raf((t) => { if (g.on) q.push(cb); else { g.t = t + g.off; cb(g.t); } }); };
  g.step = (ms) => { g.t += ms; for (const cb of q.splice(0)) cb(g.t); };
  g.open = () => { g.on = false; g.off = Math.max(g.off, g.t + 1 - performance.now()); for (const cb of q.splice(0)) window.requestAnimationFrame(cb); };
}
/** In the page, once the match runs: the bots neither move nor fire; the first stands where the dot is, the rest far off. */
function stage([tracer, far]) {
  const pt = window.__pt, G = pt.G, M = pt.mods, H = M.Host.H; M.Bots.tick = () => {}; M.Engine.pass = () => true;
  setInterval(() => {
    const s = G.self, me = [...H.players.values()].find((p) => !p.bot); me.hp = me.hpMax || 100;
    [...H.players.values()].filter((p) => p.bot && p.alive).forEach((p, i) => { const b = (s.yaw + (i ? 180 : 0)) * Math.PI / 180, d = i ? 30 : far || (G.world === 'ar' ? 5 : 9); p.hp = p.hpMax || 100; p.x = me.x + Math.sin(b) * d; p.z = me.z - Math.cos(b) * d; p.yaw = (s.yaw + 150 + 360) % 360; p.pitch = 0; p.hist.length = 0; p.posAt = H.now; });
  }, 200);
  window.__fire = () => { const D = M.Fx._debug; if (D) D.S.shots = tracer ? 5039 : 0; return M.Client.fire(); };
}
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await startServer(0), notes = [], errors = [];
  for (const place of PLACES) {
    const world = place === 'yard' ? 'sim' : 'ar', browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile(place === 'dark' ? 'dark' : 'room')] });
    const p = await newPage(browser, { w: W, h: H, touch: true, scale: 2 }), page = p.page; page.setDefaultTimeout(180000);
    page.on('pageerror', (e) => errors.push(String(e.message || e)));
    await page.addInitScript(gate); await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 });
    const cdp = await p.ctx.newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
    await page.goto(srv.url + '/dist/index.html?test=1&seed=16&q=' + Q);
    await page.waitForFunction(() => window.__pt && window.__pt.ready); await page.evaluate(helpers);
    await page.evaluate(([w, world]) => { const pt = window.__pt, pr = pt.G.profile; pr.own = pr.own || {}; for (const g of w) pr.own['b:' + g] = true; pr.slots = [w[0], w[1] || 'volt']; return pt.mods.Flow.practice({ mode: 'ffa', world, botCount: 2, botLevel: 0, mins: 9, space: 'room' }); }, [GUNS, world]);
    await page.waitForFunction((w) => window.__pt.G.phase === 'play' && window.__pt.G.world === w, world); await sleep(world === 'ar' ? 7000 : 2500); await page.evaluate(stage, [TRACER, +opt('far', 0)]); if (+opt('calm', 0)) await page.evaluate(() => { window.__pt.mods.Viewmodel._dbg.calm = true; }); await page.evaluate(() => window.__phone.look(window.__phone.yaw, -2, 0));
    for (const gun of GUNS) for (const ads of ADS) for (let shot = 0; shot < SHOTS; shot++) {
      await page.evaluate((g) => { const s = window.__pt.G.self; if (s.weapon !== g) { s.slots = [g, s.weapon]; s.ammo[g] = 9; window.__pt.mods.Client.swap(0); } s.ammo[g] = g === 'pulse' || g === 'volt' ? 27 : 5; }, gun);
      await page.waitForFunction((g) => window.__pt.G.self.weapon === g && window.__pt.mods.Viewmodel._dbg.probe().w === g && window.__pt.mods.Viewmodel._dbg.probe().real, gun, { timeout: 60000 }).catch(() => notes.push(`${place} ${gun}: the real model is not in hand`));
      if (ads) await page.keyboard.down('Shift'); else await page.keyboard.up('Shift');
      await sleep(2600); if (ads) await page.waitForFunction(() => window.__pt.G.self.ads >= 1).catch(() => {});
      let ok = false; await page.evaluate(() => { window.__gate.on = true; }); await sleep(300);
      if (+opt('respawn', 0)) ok = await page.evaluate(() => {
        const pt = window.__pt, H = pt.mods.Host.H, s = pt.G.self, me = [...H.players.values()].find((p) => !p.bot), until = (f) => { for (let i = 0; i < 200 && !f(); i++) window.__gate.step(1000 / 60); };
        me.alive = false; me.hp = 0; me.downAt = H.now; me.respawnAt = H.now + 1; until(() => !s.alive); until(() => s.alive); return s.alive && window.__fire();
      });
      for (let i = 0; i < 12 && !ok; i++) { ok = await page.evaluate(() => { window.__gate.step(16.67); return window.__fire(); }); if (!ok) await sleep(200); }
      if (!ok) notes.push(`${place} ${gun} ${ads}: no shot`);
      let at = -1000 / 60;                               // the frame of the shot is the first one
      for (const ms of MS) {
        await page.evaluate((n) => { for (let i = 0; i < n; i++) window.__gate.step(1000 / 60); }, Math.round((ms - at) / 1000 * 60)); at = ms; await sleep(300);
        await page.screenshot({ path: path.join(OUT, `${TAG}-${place}-${gun}-${ads ? 'ads' : 'hip'}-${shot}-${ms}.png`) });
        const st = await page.evaluate(() => { const pt = window.__pt, i = pt.mods.Viewmodel._dbg.probe(), f = pt.mods.Fx.stats(), e = pt.mods.Engine.stats(); return { w: i.w, real: i.real, flash: i.flash, gas: i.gas, shape: i.star, light: i.light, tracers: f.tracers, smoke: f.smoke, calls: e.calls, tris: e.triangles, quality: e.quality }; });
        notes.push(`${place} ${gun} ${ads ? 'ads' : 'hip'} ${shot} ${ms} ms: ` + JSON.stringify(st));
      }
      await page.evaluate(() => window.__gate.open());
    }
    await browser.close();
  }
  await srv.close(); console.log(notes.join('\n')); console.log('errors', JSON.stringify(errors)); process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
