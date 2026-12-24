// Look check for the drones: screenshots of demo/actors-room.demo.js over a clip of a real place, at 2x.
//   node tools/droneshots.cjs <label> [--scene room|street|dark] [--steps d3,d6,sim_d3,...] [--scale 2] [--time budget,q0_budget]
// Writes shots/look/<label>-<scene>-<step>.png (range steps: <label>-range-<step>.png) and prints draw calls,
// triangles and, for --time steps, frame times. Run it through the slot script like every browser suite.
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const { buildPage, ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { newPage, sleep } = require('./browser.cjs');
const { clipFile, ARGS } = require('./artest.cjs');
const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const LABEL = a[0] && !a[0].startsWith('--') ? a[0] : 'look', SCENE = opt('scene', 'room'), SCALE = +opt('scale', 2);
const ALL = 'd3,d6,d12,side,back,move,alert,hit,hithead,hurt,down,downhead,spawn,three,levels,guns,team,bosses,zones,boss_anvil,boss_mauler,boss_lancer,boss_tempest,boss_colossus';
const STEPS = String(opt('steps', ALL)).split(',').filter(Boolean), TIME = String(opt('time', '')).split(',').filter(Boolean);
if (require.main === module) (async () => {
  const OUT = path.join(ROOT, 'shots', 'look');
  fs.mkdirSync(OUT, { recursive: true });
  await buildPage('demo/actors-room.demo.js', path.join(ROOT, '.tmp', 'actors-room.html'));
  for (const f of ['trooper-pack.js', 'range-pack.js']) if (fs.existsSync(path.join(ROOT, 'assets', f))) fs.copyFileSync(path.join(ROOT, 'assets', f), path.join(ROOT, '.tmp', f));
  const srv = await startServer(0);
  const browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile(SCENE)] });
  const { ctx, page, errors, logs } = await newPage(browser, { w: 844, h: 390, touch: true, scale: SCALE });
  const out = { label: LABEL, scene: SCENE, steps: {}, time: {}, errors, logs };
  try {
    await page.goto(srv.url + '/.tmp/actors-room.html?test=1' + (a.includes('--robots') ? '&robots=1' : ''), { timeout: 90000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
    for (const s of STEPS) {
      await page.evaluate((x) => window.__step(x), s);
      await sleep(350);
      const sim = /(^|_)sim_/.test(s);
      await page.screenshot({ path: path.join(OUT, `${LABEL}-${sim ? 'range' : SCENE}-${s.replace(/sim_/, '')}.png`), timeout: 180000 });
      const i = await page.evaluate(() => window.__info());
      out.steps[s] = { q: i.quality, frame: i.frame, actors: i.actors, tris: i.stats.tris, errors: i.errors.length ? i.errors : undefined };
    }
    for (const s of TIME) {
      await page.evaluate((x) => window.__step(x), s);
      await page.evaluate(() => window.__time(3));                       // warm up
      const runs = [];
      for (let k = 0; k < 3; k++) runs.push(await page.evaluate(() => window.__time(12)));
      const i = await page.evaluate(() => window.__info());
      out.time[s] = { q: i.quality, frame: i.frame, actors: i.actors, runs };
    }
  } catch (e) { errors.push('droneshots: ' + (e && e.message || e)); }
  await ctx.close(); await browser.close(); await srv.close();
  console.log(JSON.stringify(out, null, 1));
  process.exit(errors.length ? 1 : 0);
})();
