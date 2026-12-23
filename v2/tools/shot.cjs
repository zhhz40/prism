// Render a module demo in headless Chromium and save screenshots you can look at with the Read tool.
//   node tools/shot.cjs demo/<name>.demo.js [--w 844] [--h 390] [--steps a,b,c] [--wait 500] [--touch 0|1] [--query "a=1&b=2"]
// The demo entry is bundled into the normal page shell (#cam, #stage > #gl, #hud, #screens, #toasts + all CSS, THREE global).
// The demo must set window.__ready = true when it can be photographed, and may define window.__step(name) (sync or async)
// to change what is shown, and window.__info() returning a small object to print (e.g. draw calls).
// Output: shots/<name>.png or shots/<name>-<step>.png, and a JSON summary on stdout (errors must be empty).
const path = require('path'), fs = require('fs');
const { buildPage, ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { launch, newPage, sleep } = require('./browser.cjs');
(async () => {
  const a = process.argv.slice(2); if (!a[0]) { console.error('usage: node tools/shot.cjs demo/x.demo.js [--w 844 --h 390 --steps a,b --wait 500]'); process.exit(2); }
  const opt = (k, d) => { const i = a.indexOf('--' + k); return i > 0 ? a[i + 1] : d; };
  const entry = a[0], name = path.basename(entry).replace(/(\.demo)?\.js$/, '');
  const w = +opt('w', 844), h = +opt('h', 390), wait = +opt('wait', 500), steps = String(opt('steps', '')).split(',').filter(Boolean);
  await buildPage(entry, path.join(ROOT, '.tmp', name + '.html'));
  fs.mkdirSync(path.join(ROOT, 'shots'), { recursive: true });
  const srv = await startServer(0), browser = await launch();
  const { page, errors, logs } = await newPage(browser, { w, h, touch: opt('touch', '1') !== '0' });
  const out = { entry, shots: [], errors, logs, info: null };
  try {
    await page.goto(`${srv.url}/.tmp/${name}.html?test=1&${opt('query', '')}`, { timeout: 120000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
    const snap = async (label) => { await sleep(wait); const f = path.join(ROOT, 'shots', name + (label ? '-' + label : '') + '.png'); await page.screenshot({ path: f }); out.shots.push(f); };
    if (!steps.length) await snap('');
    for (const s of steps) { await page.evaluate((x) => (window.__step ? window.__step(x) : null), s); await snap(s); }
    out.info = await page.evaluate(() => (window.__info ? window.__info() : null));
  } catch (e) { errors.push('shot: ' + e.message); }
  await browser.close(); await srv.close();
  console.log(JSON.stringify(out, null, 1));
  process.exit(errors.length ? 1 : 0);
})();
