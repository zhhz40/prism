// Dev helper for the Fx demo: node test/e2e/fx.eval.cjs <step> "<js expression evaluated in the page>" [--w 844 --h 390]
const path = require('path');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage } = require('../../tools/browser.cjs');
(async () => {
  const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
  await buildPage('demo/fx.demo.js', path.join(ROOT, '.tmp', 'fx.html'));
  const srv = await startServer(0), browser = await launch();
  const { page, errors, logs } = await newPage(browser, { w: +opt('w', 844), h: +opt('h', 390) });
  try {
    await page.goto(`${srv.url}/.tmp/fx.html?test=1`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    await page.evaluate((s) => window.__step(s), a[0]);
    const out = await page.evaluate(a[1] || 'window.__info()');
    console.log(JSON.stringify(out, null, 1));
  } catch (e) { errors.push(String(e.message)); }
  if (errors.length || logs.length) console.log(JSON.stringify({ errors, logs }, null, 1));
  await browser.close(); await srv.close();
})();
