// Build, boot the real page headless, optionally play a practice match. node tools/smoke.cjs [--play] [--w 844 --h 390]
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const { ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { launch, newPage, sleep } = require('./browser.cjs');
(async () => {
  const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
  execFileSync('node', [path.join(ROOT, 'build.cjs')], { stdio: 'inherit' });
  const srv = await startServer(0), browser = await launch();
  const { page, errors, logs } = await newPage(browser, { w: +opt('w', 844), h: +opt('h', 390) });
  const out = { ok: false, errors, logs, moduleErrors: [], phase: null };
  try {
    await page.goto(srv.url + '/dist/index.html?test=1');
    await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 20000 });
    await sleep(800);
    fs.mkdirSync(path.join(ROOT, 'shots'), { recursive: true });
    await page.screenshot({ path: path.join(ROOT, 'shots/smoke-home.png') });
    if (a.includes('--play')) {
      await page.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'sim', botCount: 3, botLevel: 2, mins: 3 }));
      await page.waitForFunction(() => window.__pt.G.phase === 'play', null, { timeout: 15000 });
      await sleep(2500);
      await page.screenshot({ path: path.join(ROOT, 'shots/smoke-play.png') });
      out.players = await page.evaluate(() => window.__pt.G.players.size);
    }
    out.phase = await page.evaluate(() => window.__pt.G.phase);
    out.frames = await page.evaluate(() => window.__pt.frames);
    out.moduleErrors = await page.evaluate(() => window.__pt.errors);
    out.ok = !errors.length && !out.moduleErrors.length && out.frames > 5;
  } catch (e) { errors.push('smoke: ' + e.message); }
  await browser.close(); await srv.close();
  console.log(JSON.stringify(out, null, 1));
  process.exit(out.ok ? 0 : 1);
})();
