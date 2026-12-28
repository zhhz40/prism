// The four pictures of the modes (Solo practice, Match): the game's own range, soldiers and weapon, posed and photographed.
//   node tools/look/modes.cjs [outDir]          -> <outDir>/mode-<id>.png (then modes.py cuts them and tools/stagepack.cjs packs them, see the last line it prints)
// dist/ must be built. To be run again whenever the range, the soldiers or the hands change their look.
const path = require('path'), fs = require('fs'), GAME = path.join(__dirname, '../..'), OUT = path.resolve(process.argv[2] || path.join(GAME, '.tmp/modes'));
const TAKES = +process.env.TAKES || 1;
const { chromium } = require('playwright'), { startServer } = require('../serve.cjs'), { newPage, sleep } = require('../browser.cjs'), { fakePhone, ARGS } = require('../artest.cjs');
// me: [x, z, yaw, pitch]; bots: [m to my right, m ahead of me, turned away from facing me]; friends: how many of the first bots wear my colour; cut: the corner of the piece that is kept
// Each mode looks another way across the range, so the four are told apart before a word is read.
const SHOTS = {
  horde: { mode: 'ffa', me: [-8, 1.5, 90, -3], bots: [[-1.25, 3.1, -22], [-0.1, 5.1, -4], [-2.9, 5.8, -30], [-0.9, 8.4, -8], [1.2, 9.4, 10]], cut: [150, 200] },
  ffa: { mode: 'ffa', me: [6, 9, 315, -3], bots: [[-0.95, 2.7, -15], [-3.4, 9.6, -70]], cut: [110, 200] },
  team: { mode: 'team', me: [0, 9, 0, -3], bots: [[-1.45, 2.3, 186], [-0.35, 7.4, -2], [1.1, 10.6, 10]], friends: 1, cut: [30, 200] },
  zone: { mode: 'zone', me: [8.5, 2, 270, -8], bots: [[-0.9, 4.4, -20], [-2.6, 9.8, -10]], cut: [130, 210] },
};
/** From "to my right, ahead of me, turned" to the place in the arena. */
const placed = ([x, z, yaw], [r, f, turn]) => { const a = yaw * Math.PI / 180, s = Math.sin(a), c = Math.cos(a); return [x + f * s + r * c, z - f * c + r * s, (yaw + 180 + turn + 720) % 360]; };
(async () => {
  fs.mkdirSync(OUT, { recursive: true }); const srv = await startServer(0), browser = await chromium.launch({ args: ARGS });
  const { page } = await newPage(browser, { w: 640, h: 400, touch: true, scale: 2 }); await page.addInitScript(fakePhone, { gps: false });
  await page.goto(srv.url + '/dist/index.html?test=1&seed=5'); await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 40000 });
  await page.addStyleTag({ content: '#hud, #screens, #toasts { display: none !important; }' });
  for (const id of (process.env.ONLY || Object.keys(SHOTS).join(',')).split(',')) {
    const o = { ...SHOTS[id], bots: SHOTS[id].bots.map((b) => placed(SHOTS[id].me, b)) };
    await page.evaluate(([m, n]) => window.__pt.mods.Flow.practice({ world: 'sim', mode: m, lives: 0, botCount: n, botLevel: 1, mins: 3 }), [o.mode, Math.max(o.bots.length, 3)]);
    await page.waitForFunction(() => window.__pt.G.phase === 'play', null, { timeout: 40000 });
    await page.evaluate((q) => {
      const pt = window.__pt, H = pt.mods.Host, G = pt.G, me = H.H.players.get(G.meId), all = [...H.H.players.values()].filter((b) => b.bot);
      const mates = all.filter((b) => b.team && b.team === me.team), foes = all.filter((b) => !mates.includes(b)), use = [...mates.slice(0, q.friends || 0), ...foes];
      const set = (p, at) => { p.x = at[0]; p.z = at[1]; p.yaw = at[2]; p.pitch = 0; };      // after the first time without the arrival effect
      window.__hide = () => pt.ctx.R.scene.traverse((n) => { if (n.renderOrder === 30 || n.renderOrder === 31) n.layers.disableAll(); });
      H._place(G.meId, q.me[0], q.me[1], q.me[2]); all.forEach((b, i) => { const p = q.bots[use.indexOf(b)] || [60, 60 + i * 3, 0]; H._place(b.id, p[0], p[1], p[2]); });
      const pin = () => { window.__hide(); me.hp = 100; me.guardUntil = 0; all.forEach((b, i) => { b.hp = 100; b.guardUntil = 0; set(b, q.bots[use.indexOf(b)] || [60, 60 + i * 3, 0]); }); G.self.yaw = q.me[2]; G.self.pitch = q.me[3]; };
      clearInterval(window.__pin); window.__pin = setInterval(pin, 30); pin();
    }, o);
    await sleep(3000);
    for (let i = 1; i <= TAKES; i++) { await sleep(700); await page.screenshot({ path: path.join(OUT, `mode-${id}${i > 1 ? '-' + i : ''}.png`) }); }      // the bots move while they fight: the best take is kept under the plain name
    console.log(id);
    await page.evaluate(() => { clearInterval(window.__pin); window.__pt.mods.Flow.leave(); }); await sleep(500);
  }
  await browser.close(); await srv.close();
  fs.writeFileSync(path.join(OUT, 'cut.json'), JSON.stringify(Object.fromEntries(Object.keys(SHOTS).map((k) => [k, SHOTS[k].cut]))));
  console.log('python3 tools/look/modes.py ' + OUT + ' && node tools/stagepack.cjs');
})();
