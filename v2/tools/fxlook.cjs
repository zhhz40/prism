// Effects and light, looked at (SPEC 13.20): the Fx integration demo (real Engine, Actors, Viewmodel, Props, Fx on a
// manual clock) over a camera clip, photographed at device pixel ratio 2.
//   node tools/fxlook.cjs <label> [--scenes room,street,dark,range] [--steps a,b,c] [--q 2] [--scale 2] [--calm 1]
// A scene other than `range` plays its clip (tools/artest.cjs clipFile) into the page's camera, so the Engine reads the
// room's light from it as it does on a phone; steps then run in the real world (ar-<step>). `range` is the training range.
// Output: shots/look/<label>-<scene>-<step>.png and one line of numbers per picture (draw calls, triangles, light).
// Run it through the slot script like every browser suite.
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const { buildPage, ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { newPage, sleep } = require('./browser.cjs');
const { clipFile, ARGS } = require('./artest.cjs');
const a = process.argv.slice(2), opt = (k, d) => { const i = a.indexOf('--' + k); return i >= 0 ? a[i + 1] : d; };
const LABEL = a[0] && !a[0].startsWith('--') ? a[0] : 'look';
const SCENES = String(opt('scenes', 'room,street,dark,range')).split(',').filter(Boolean);
const STEPS = String(opt('steps', 'shot-pulse-hit,shot-scatter-hit,shot-longshot-hit,shot-volt-hit,shot-pulse-miss,shot-pulse-floor,room-tag,room-tag-mid,room-tag-late,room-boom,room-boom-mid,room-boom-late,perktake,bossin,bossin-land')).split(',').filter(Boolean);
const Q = opt('q', '2'), SCALE = +opt('scale', 2), W = +opt('w', 844), H = +opt('h', 390);
const PIN = opt('pin', null);          // --pin <0..255>: light the real scenes as a picture of this mean brightness would be (Engine.pinCamLight)
(async () => {
  const OUT = path.join(ROOT, 'shots', 'look'); fs.mkdirSync(OUT, { recursive: true });
  await buildPage('demo/fx.real.demo.js', path.join(ROOT, '.tmp', 'fx.real.html'));
  for (const d of ['assets', 'assets/guns']) for (const f of fs.readdirSync(path.join(ROOT, d))) if (/^(gun-\w+|\w+-pack)\.js$/.test(f)) fs.copyFileSync(path.join(ROOT, d, f), path.join(ROOT, '.tmp', f));
  const srv = await startServer(0); let bad = 0;
  for (const scene of SCENES) {
    const real = scene !== 'range';
    const browser = await chromium.launch({ args: real ? [...ARGS, '--use-file-for-fake-video-capture=' + clipFile(scene)] : ARGS });
    const { page, errors, logs } = await newPage(browser, { w: W, h: H, touch: true, scale: SCALE });
    try {
      if (+opt('calm', 0)) await page.emulateMedia({ reducedMotion: 'reduce' });       // as for a player whose phone asks for less movement
      await page.goto(`${srv.url}/.tmp/fx.real.html?test=1&q=${Q}${real ? '&cam=1' : ''}`);
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
      await page.waitForFunction(() => { window.__step('fight'); const k = window.__demo.Arena3D && window.__demo.Arena3D.state; return k === 'ready' || k === 'missing'; }, null, { timeout: 60000, polling: 400 }); await sleep(1500);
      for (const s of STEPS) {
        const name = (real ? 'ar-' : '') + s;
        if (real && PIN !== null) await page.evaluate((v) => { window.__demo.Engine.pinCamLight(v); }, +PIN);
        if (real) { await page.evaluate(() => { window.__step('ar-room-tag'); }); await sleep(1300); }     // let the light settle on this picture
        const t0 = Date.now();
        await page.evaluate((x) => window.__step(x), name);
        await sleep(120);
        const file = path.join(OUT, `${LABEL}-${scene}-${s}.png`);
        await page.screenshot({ path: file });
        const info = await page.evaluate((x) => { const i = window.__info(), e = window.__demo.Engine; return { ...i.steps[x], errors: i.errors, light: e.camLight ? { level: +e.camLight.level.toFixed(3), r: +e.camLight.r.toFixed(3), g: +e.camLight.g.toFixed(3), b: +e.camLight.b.toFixed(3) } : null }; }, name);
        if (info.errors && info.errors.length) bad++;
        console.log(`${scene} ${s}: frame ${info.frameCalls} calls / ${info.frameTris} tris, fx ${info.fxCalls} / ${info.fxTris}, instances ${info.fx && info.fx.instances}, q ${info.quality}, light ${JSON.stringify(info.light)}${info.errors && info.errors.length ? '  ERRORS ' + JSON.stringify(info.errors) : ''}  (${Date.now() - t0} ms)`);
      }
    } catch (e) { bad++; console.log('FAIL ' + scene + ': ' + String(e && e.message || e).split('\n')[0]); }
    if (errors.length || logs.length) { bad++; console.log('page errors ' + scene + ': ' + JSON.stringify({ errors, logs }).slice(0, 800)); }
    await browser.close();
  }
  await srv.close();
  process.exit(bad ? 1 : 0);
})();
