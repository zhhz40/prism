// Several steps of the viewmodel demo on one sheet, for comparing stagings side by side.
//   node tools/vm-try.cjs <name> [--film 8] [--query "q=2&bg=room"] [--cols 2] [--w 844] [--h 390] [--scale 1] [--tile 0.5] <step> <step> ...
// Steps are those of demo/viewmodel-engine.demo.js (hip-pulse, reload-volt, pose=<weapon>=px_py_pz_rx_ry_rz, ...).
// --film-at 0.02,0.05,0.1 does the same at the times (or fractions) given. --film 8 turns every step into a strip of eight frames of the whole move, one strip a row:
//   node tools/vm-try.cjs draw --film 8 --tile 0.28 switch-pulse-scatter switch-pulse-monsoon inspect-pulse swing-heavy reload-pulse topup-pulse
// --clip x,y,w,h (parts of the picture) cuts every tile; a strip shows the lower right unless told otherwise.
// Writes shots/look/try-<name>.png (the sheet) and the single frames to shots/look/raw/try/<name>-<n>.png.
const path = require('path'), fs = require('fs');
const { buildPage, ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { launch, newPage, sleep } = require('./browser.cjs');
(async () => {
  const a = process.argv.slice(2), name = a.shift(), opts = {}, steps = [];
  for (let i = 0; i < a.length; i++) { if (a[i].startsWith('--')) opts[a[i].slice(2)] = a[++i]; else steps.push(a[i]); }
  if (opts['film-at']) { const T = opts['film-at'].split(','); opts.film = T.length; opts.cols = opts.cols || T.length; for (const s of steps.splice(0)) for (const t of T) steps.push(`${s}-${t}`); }      // the same times for every step
  else if (opts.film) { const n = +opts.film; opts.cols = n; for (const s of steps.splice(0)) for (let i = 0; i < n; i++) steps.push(`${s}-${((i + 0.5) / n).toFixed(3)}`); }
  const w = +(opts.w || 844), h = +(opts.h || 390), cols = +(opts.cols || 2), scale = +(opts.scale || 1), tile = +(opts.tile || 0.5);
  const cut = (opts.clip || (opts.film ? '0.36,0.36,0.64,0.64' : '0,0,1,1')).split(',').map(Number), clip = { x: cut[0] * w, y: cut[1] * h, width: cut[2] * w, height: cut[3] * h };
  const raw = path.join(ROOT, 'shots', 'look', 'raw', 'try'), out = path.join(ROOT, 'shots', 'look');
  fs.mkdirSync(raw, { recursive: true }); fs.mkdirSync(out, { recursive: true });
  await buildPage(opts.demo || 'demo/viewmodel-engine.demo.js', path.join(ROOT, '.tmp', 'vm-try.html'));
  const srv = await startServer(0), browser = await launch();
  const { page, errors } = await newPage(browser, { w, h, touch: true, scale });
  await page.goto(`${srv.url}/.tmp/vm-try.html?test=1&${opts.query || 'q=2&bg=room'}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  if (opts['film-at']) await page.evaluate((l) => window.__packs(l), steps.flatMap((s) => [...s.split(/[-_]/), 'edge'].filter((x, i, a) => x !== 'edge' || i < a.length - 1 || /^swing/.test(s))));
  const info = [];
  for (let i = 0; i < steps.length; i++) {
    const r = await page.evaluate((x) => window.__step(x), steps[i]);
    await sleep(opts.film ? 60 : 350);
    await page.screenshot({ path: path.join(raw, `${name}-${i}.png`), clip });
    info.push({ step: steps[i], r: r === undefined ? null : r });
  }
  const tw = Math.round(clip.width * tile), th = Math.round(clip.height * tile), rows = Math.ceil(steps.length / cols);
  const sp = await newPage(browser, { w: tw * cols, h: th * rows, touch: false, scale: Math.max(1, scale) });
  await sp.page.goto(srv.url + '/tools/serve.cjs').catch(() => {});
  await sp.page.setContent('<body style="margin:0;background:#000">' + steps.map((s, i) => `<img src="/shots/look/raw/try/${name}-${i}.png" style="width:${tw}px;height:${th}px;display:block;float:left">`).join('') + '</body>');
  await sp.page.waitForFunction(() => [...document.images].every((im) => im.complete), null, { timeout: 15000 }).catch(() => {});
  await sp.page.screenshot({ path: path.join(out, `try-${name}.png`) });
  await browser.close(); await srv.close();
  console.log(JSON.stringify({ sheet: path.join(out, `try-${name}.png`), info, errors }));
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
