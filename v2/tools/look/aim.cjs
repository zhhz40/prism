// The two photos the crosshair page aims at: one figure in our own yard, seen two ways across it, no weapon in the picture.
//   node tools/look/aim.cjs [outDir]          -> <outDir>/day.png, dusk.png and aim.json (where the chest is, how tall the figure stands), then the line it prints:
//   python3 tools/look/aim.py <outDir>        -> assets/stage/aim.webp (noon as it is; the other one graded down to the light of a street lamp), then node tools/stagepack.cjs
// dist/ must be built. To be run again whenever the range or the soldiers change their look. TAKES=4 takes four of each (the figure moves): keep the best under the plain name.
const path = require('path'), fs = require('fs'), GAME = path.join(__dirname, '../..'), OUT = path.resolve(process.argv[2] || path.join(GAME, '.tmp/aim'));
const TAKES = +process.env.TAKES || 1;
const { chromium } = require('playwright'), { startServer } = require('../serve.cjs'), { newPage, sleep } = require('../browser.cjs'), { fakePhone, ARGS } = require('../artest.cjs');
// me: [x, z, yaw, pitch]; bot: [m to my right, m ahead of me, turned away from facing me]
const SHOTS = { day: { me: [-8, 1.5, 90, 0], bot: [0, 4.3, -14] }, dusk: { me: [8.5, 2, 270, 0], bot: [0, 4.6, 12] } };
const placed = ([x, z, yaw], [r, f, turn]) => { const a = yaw * Math.PI / 180, s = Math.sin(a), c = Math.cos(a); return [x + f * s + r * c, z - f * c + r * s, (yaw + 180 + turn + 720) % 360]; };
(async () => {
  fs.mkdirSync(OUT, { recursive: true }); const srv = await startServer(0), browser = await chromium.launch({ args: ARGS }), at = {};
  const { page } = await newPage(browser, { w: 1280, h: 800, touch: true, scale: 1 }); await page.addInitScript(fakePhone, { gps: false });      // a large stage: the figure is drawn twice as tall as the page shows it
  await page.goto(srv.url + '/dist/index.html?test=1&seed=5'); await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 40000 });
  await page.addStyleTag({ content: '#hud, #screens, #toasts { display: none !important; }' });
  for (const id of Object.keys(SHOTS)) {
    const o = { me: SHOTS[id].me, bot: placed(SHOTS[id].me, SHOTS[id].bot) };
    await page.evaluate(() => window.__pt.mods.Flow.practice({ world: 'sim', mode: 'ffa', lives: 0, botCount: 3, botLevel: 1, mins: 3 }));
    await page.waitForFunction(() => window.__pt.G.phase === 'play', null, { timeout: 40000 });
    await page.evaluate((q) => {
      const pt = window.__pt, H = pt.mods.Host, G = pt.G, R = pt.ctx.R, me = H.H.players.get(G.meId), all = [...H.H.players.values()].filter((b) => b.bot);
      const where = (i) => (i ? [60, 60 + i * 3, 0] : q.bot);                     // one stands for the picture, the others far behind me
      H._place(G.meId, q.me[0], q.me[1], q.me[2]); all.forEach((b, i) => { const p = where(i); H._place(b.id, p[0], p[1], p[2]); });
      const pin = () => {
        R.scene.traverse((n) => { if (n.renderOrder === 30 || n.renderOrder === 31) n.layers.disableAll(); }); R.viewScene.visible = false;      // no plates, no weapon
        me.hp = 100; me.guardUntil = 0; all.forEach((b, i) => { const p = where(i); b.hp = 100; b.guardUntil = 0; b.x = p[0]; b.z = p[1]; b.yaw = p[2]; b.pitch = 0; }); G.self.yaw = q.me[2]; G.self.pitch = q.me[3];
      };
      const Host = pt.mods.Host; if (!window.__step) window.__step = Host.update; Host.update = (now) => { window.__step.call(Host, now); pin(); };      // after every step of the match and before the picture: it stands where it was put
      pin();
    }, o);
    await sleep(3000);
    for (let i = 1; i <= TAKES; i++) { await sleep(700); await page.screenshot({ path: path.join(OUT, `${id}${i > 1 ? '-' + i : ''}.png`) }); }
    // the chest of the figure and its height in the photo (a stage px is a px of the photo)
    at[id] = await page.evaluate((q) => { const R = window.__pt.ctx.R, px = (y) => { const o = R.toScreen(q.bot[0], y, q.bot[1], {}); return [o.x, o.y]; }, c = px(1.28); return [Math.round(c[0]), Math.round(c[1]), Math.round(px(0)[1] - px(1.86)[1])]; }, o);
    console.log(id, at[id].join(' '));
    await page.evaluate(() => { window.__pt.mods.Host.update = window.__step; window.__pt.ctx.R.viewScene.visible = true; window.__pt.mods.Flow.leave(); }); await sleep(500);
  }
  await browser.close(); await srv.close();
  fs.writeFileSync(path.join(OUT, 'aim.json'), JSON.stringify(at));
  console.log('python3 tools/look/aim.py ' + OUT + ' && node tools/stagepack.cjs');
})();
