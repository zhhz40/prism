// The person detector against a fake camera (needs the network for the detector files).
//   node test/e2e/vision.cjs
// person:    a person in the middle of the picture        -> seen === true, with a box around them
// nobody:    a picture without people (a cat and a dog)   -> seen === false
// person-cw: the page is locked to portrait and the stage is turned; the camera frame arrives turned too -> still true
// person-far: the same person 60 m away (42 px tall in a 1080p picture), nobody told the finder how far -> seen === true
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { newPage, sleep } = require('../../tools/browser.cjs');
const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const DIR = path.join(ROOT, '.tmp', 'clips');
const SRC = { person: 'https://storage.googleapis.com/mediapipe-assets/pose.jpg', nobody: 'https://storage.googleapis.com/mediapipe-tasks/object_detector/cat_and_dog.jpg' };
function clip(name) {
  const far = name === 'person-far', base = name.replace(/-(cw|far)$/, ''), jpg = path.join(DIR, base + '.jpg'), y4m = path.join(DIR, name + '.y4m');
  fs.mkdirSync(DIR, { recursive: true });
  if (!fs.existsSync(jpg)) execFileSync('curl', ['-sSL', '--fail', '--max-time', '60', '-o', jpg, SRC[base]]);
  if (!fs.existsSync(y4m)) {
    // far: the person is 0.6 of the photo's height, so 70 px of photo = 42 px of person, on a plain wall
    const vf = far ? 'scale=-2:70,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x8a8f88' : 'scale=640:360:force_original_aspect_ratio=increase,crop=640:360' + (/-cw$/.test(name) ? ',transpose=1' : '');
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-loop', '1', '-i', jpg, '-t', '2', '-r', '10', '-vf', vf, '-pix_fmt', 'yuv420p', y4m]);
  }
  return y4m;
}
const CASES = [
  { name: 'person', clip: 'person', w: 844, h: 390, want: true },
  { name: 'nobody', clip: 'nobody', w: 844, h: 390, want: false },
  { name: 'person-turned', clip: 'person-cw', w: 390, h: 844, lock: true, want: true },
  { name: 'person-zoomed', clip: 'person', w: 844, h: 390, zoom: true, want: true },
  { name: 'person-far', clip: 'person-far', w: 844, h: 390, cam: 1080, want: true },
];
(async () => {
  await buildPage('demo/vision.demo.js', path.join(ROOT, '.tmp', 'vision.html'));
  fs.mkdirSync(path.join(ROOT, 'shots'), { recursive: true });
  const srv = await startServer(0); let fail = 0; const out = [];
  for (const c of CASES) {
    const launch = { args: [...ARGS, '--use-file-for-fake-video-capture=' + clip(c.clip)] };
    if (process.env.HTTPS_PROXY) launch.proxy = { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' };
    const browser = await chromium.launch(launch);
    const { page, errors } = await newPage(browser, { w: c.w, h: c.h, touch: true, vision: true });
    const r = { name: c.name, ok: false };
    try {
      await page.goto(srv.url + '/.tmp/vision.html?test=1&slow=5000' + (c.cam ? '&cam=' + c.cam : ''));   // this machine has no real GPU: passes are slow
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 120000 });
      if (c.lock) await page.evaluate(() => window.__step('lock'));
      if (c.zoom) await page.evaluate(() => window.__step('zoom3'));
      const settled = await page.waitForFunction((w) => window.__info().seen === w, c.want, { timeout: 30000 }).then(() => true, () => false);
      await sleep(1200);
      const steady = []; for (let i = 0; i < 12; i++) { steady.push((await page.evaluate(() => window.__info())).seen); await sleep(400); }
      r.info = await page.evaluate(() => window.__info());
      r.steady = steady;
      r.ok = settled && r.info.state === 'on' && steady.every((s) => s === c.want) && !errors.length && (c.want ? !!r.info.box : !r.info.box);
      if (c.want && r.info.box) {   // the box must sit around the crosshair
        const b = r.info.box, cx = r.info.view.w / 2, cy = r.info.view.h / 2;
        r.around = cx > b.x - 0.2 * b.w && cx < b.x + 1.2 * b.w && cy > b.y - 0.2 * b.h && cy < b.y + 1.2 * b.h;
        r.ok = r.ok && r.around;
      }
      r.errors = errors;
      await page.screenshot({ path: path.join(ROOT, 'shots', 'vision-' + c.name + '.png') });
    } catch (e) { r.error = String(e && e.message || e).split('\n')[0]; r.errors = errors; }
    await browser.close();
    if (!r.ok) fail++;
    out.push(r);
    console.log((r.ok ? 'PASS' : 'FAIL') + '  vision:' + c.name + '  ' + JSON.stringify({ want: c.want, steady: r.steady, info: r.info, error: r.error, errors: r.errors }).slice(0, 700));
  }
  await srv.close();
  fs.writeFileSync(path.join(ROOT, '.tmp', 'vision.json'), JSON.stringify(out, null, 1));
  process.exit(fail ? 1 : 0);
})();
