// HUD screenshot batches: one build, many sizes and scenes (tools/shot.cjs does one size per run).
//   node test/e2e/hud.shots.cjs [--sizes 844x390,667x375] [--steps play,team] [--scale 1] [--clip x,y,w,h] [--tag zoom] [--wait 450] [--touch 1]
// Writes shots/hud-<step>.png for 844x390 and shots/hud-<w>x<h>-<step>.png for the other sizes (plus -<tag> when given),
// and prints the demo's layout audit for every shot. Exit code 1 when a page error or an overlap was found.
const path = require('path'), fs = require('fs');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage, sleep } = require('../../tools/browser.cjs');

const ALL = 'play,team,zone,horde,lowhp,scope,blind,respawn,countdown,board,ar,lefty,desk';
const FEEL = 'heal,noheal,one,oneteam,outone,outdock,outjoin,boss,bossaim,pick,perktake,perks,endwin,endlose,enddraw,endwave,stress3,stress4';   // --steps feel
(async () => {
  const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
  const sizes = String(opt('sizes', '844x390')).split(',').map((s) => s.split('x').map(Number));
  const steps = String(opt('steps', ALL)).replace(/\bfeel\b/, FEEL).split(',').filter(Boolean), scale = +opt('scale', 1), wait = +opt('wait', 450), tag = opt('tag', '');
  const clip = opt('clip', '') ? String(opt('clip')).split(',').map(Number) : null;
  await buildPage('demo/hud.demo.js', path.join(ROOT, '.tmp', 'hud-shots.html'));
  fs.mkdirSync(path.join(ROOT, 'shots'), { recursive: true });
  const srv = await startServer(0), browser = await launch();
  let bad = 0;
  for (const [w, h] of sizes) {
    const { ctx, page, errors, logs } = await newPage(browser, { w, h, touch: opt('touch', '1') !== '0', scale });
    await page.goto(`${srv.url}/.tmp/hud-shots.html?test=1`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    for (const s of steps) {
      await page.evaluate((x) => window.__step(x), s);
      await sleep(wait);
      const name = 'hud-' + (w === 844 && h === 390 ? '' : w + 'x' + h + '-') + s.replace(/[^a-z0-9+.]/gi, '') + (tag ? '-' + tag : '') + '.png';
      const o = { path: path.join(ROOT, 'shots', name) };
      if (clip) o.clip = { x: clip[0], y: clip[1], width: clip[2], height: clip[3] };
      await page.screenshot(o);
      const info = await page.evaluate(() => window.__info());
      const flags = [info.overlaps.length ? 'OVERLAP ' + info.overlaps.join(' | ') : '', info.small.length ? 'SMALL ' + info.small.join(' | ') : '', info.unsafe.length ? 'UNSAFE ' + info.unsafe.join(',') : '',
        info.outside.length ? 'OUTSIDE ' + info.outside.join(',') : '', info.centre.length ? 'CENTRE ' + info.centre.join(',') : '', info.board && (info.board.covers.length || !info.board.inside) ? 'BOARD ' + JSON.stringify(info.board) : ''].filter(Boolean);
      if (flags.length) bad++;
      console.log(`${w}x${h} ${s} [${info.cls}] ${flags.length ? flags.join(' ; ') : 'ok'} -> shots/${name}`);
    }
    if (errors.length || logs.length) { bad++; console.log('ERRORS', JSON.stringify(errors), JSON.stringify(logs)); }
    await ctx.close();
  }
  await browser.close(); await srv.close();
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
