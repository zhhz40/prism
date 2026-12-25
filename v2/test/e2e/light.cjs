// The room's light (SPEC 13.20) end to end, in headless Chromium: node test/e2e/light.cjs [plain | camera]   (on a busy machine one part at a time)
// Uses the Fx integration demo (real Engine, Actors, Viewmodel, Props, Fx). First without a camera: the mapping reaches
// the lamps, the exposure and Fx, and the range stays neutral. Then with a camera clip: the light is read from the
// picture, 8 x 8 px about once a second and nothing else, and follows a change over about a second.
// Run it through the slot script like every browser suite.
const fs = require('fs'), path = require('path');
const { chromium } = require('playwright');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { newPage, sleep } = require('../../tools/browser.cjs');
const { clipFile, ARGS } = require('../../tools/artest.cjs');

const PART = process.argv[2] || '', results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const near = (a, b, tol = 0.004) => Math.abs(a - b) <= tol;

/** In the page: what the Engine lights with right now. */
function lamps() {
  const { R, Engine, Fx } = window.__demo, find = (scene, type) => scene.children.find((o) => o.type === type);
  const hemi = find(R.scene, 'HemisphereLight'), key = find(R.scene, 'DirectionalLight'), vHemi = find(R.viewScene, 'HemisphereLight'), vKey = find(R.viewScene, 'DirectionalLight');
  const u = Fx._debug.S.mat.uniforms.uLit.value, c = Engine.camLight;
  return { light: { level: c.level, r: c.r, g: c.g, b: c.b }, same: R.camLight === Engine.camLight, exposure: R.renderer.toneMappingExposure,
    hemi: hemi.intensity, key: key.intensity, vHemi: vHemi.intensity, vKey: vKey.intensity, keyHex: key.color.getHexString(), hemiHex: hemi.color.getHexString(), keyRB: key.color.r / key.color.b,
    fxLit: [u.x, u.y, u.z].map((v) => +v.toFixed(3)), isAR: R.isAR };
}

/** In the page: what the blaster in hand and a drone do with the light themselves, next to what the Engine did. */
function wired() {     // raw: the test divides by the same values in a neutral room
  const { R, Engine, Actors, Viewmodel } = window.__demo, find = (scene, type) => scene.children.find((o) => o.type === type);
  const vm = Viewmodel._dbg.lit(), rig = Actors.debug().list.map((a) => a.rig).find((r) => r && r.mesh.visible);
  return { level: Engine.camLight.level, expo: R.renderer.toneMappingExposure, lamps: find(R.viewScene, 'DirectionalLight').intensity,
    vm, droneEnv: rig ? rig.mat.envMapIntensity : null };
}

(async () => {
  await buildPage('demo/fx.real.demo.js', path.join(ROOT, '.tmp', 'fx.real.html'));
  for (const d of ['assets', 'assets/guns']) for (const f of fs.readdirSync(path.join(ROOT, d))) if (/^(gun-\w+|\w+-pack)\.js$/.test(f)) fs.copyFileSync(path.join(ROOT, d, f), path.join(ROOT, '.tmp', f));      // the packs lie beside the page
  const srv = await startServer(0);
  let errs = [];
  // --- 1. no camera: the mapping reaches everything the Engine lights ------------------------------------------------
  if (PART !== 'camera') {
    const browser = await chromium.launch({ args: ARGS });
    const { page, errors, logs } = await newPage(browser, { w: 844, h: 390, touch: true });
    try {
      await page.goto(`${srv.url}/.tmp/fx.real.html?test=1&q=2`);
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
      const at = async (step, pin) => page.evaluate(([s, p, fn]) => {
        const { Engine, tick, draw } = window.__demo;
        if (p !== undefined) Engine.pinCamLight(...(p || []));
        window.__step(s); tick(1 / 60); draw();
        return (0, eval)('(' + fn + ')')();
      }, [step, pin, lamps.toString()]);
      const range = await at('room-tag');
      check('the yard has its own afternoon light: light 1, exposure 1, a strong warm key and a weak blue sky', range.light.level === 1 && range.light.r === 1 && near(range.exposure, 1) && near(range.hemi, 0.34) && near(range.key, 1.86) && near(range.vHemi, 0.34) && range.vKey > 0 && range.vKey <= 1.861 && range.keyHex === 'ffd59f',
        JSON.stringify(range));
      check('R.camLight is Engine.camLight (one object, for every module)', range.same);
      const blind = await at('ar-room-tag');
      check('real world without a camera picture: neutral light', blind.isAR && blind.light.level === 1 && near(blind.exposure, 1) && near(blind.key, 1.25), JSON.stringify(blind.light));
      const dark = await at('ar-room-tag', [13]);
      const e = Math.pow(0.35, 0.4), l = 0.35 / e;
      check('a dark room (mean brightness 13): light 0.35, on the first frame', dark.light.level === 0.35, JSON.stringify(dark.light));
      check('...the lamps of both layers and the exposure share it: lit colour = lamps x exposure = 0.35 of neutral', near(dark.exposure, blind.exposure * e) && near(dark.hemi, blind.hemi * l) && near(dark.key, blind.key * l) && near(dark.vHemi, blind.vHemi * l) && near(dark.vKey, blind.vKey * l) && near(dark.key / blind.key * dark.exposure / blind.exposure, 0.35),
        JSON.stringify({ exposure: dark.exposure, hemi: dark.hemi, key: dark.key, vHemi: dark.vHemi, vKey: dark.vKey }));
      check('...what glows by itself keeps two thirds of its brightness (the exposure share alone)', dark.exposure / blind.exposure > 0.6 && dark.exposure / blind.exposure < 0.72, String(dark.exposure / blind.exposure));
      check('...and Fx lights its smoke and debris with it', near(dark.fxLit[0], Math.sqrt(0.35), 0.002) && dark.fxLit[0] === dark.fxLit[2], JSON.stringify(dark.fxLit));
      const sun = await at('ar-room-tag', [240]);
      check('sunlight (mean brightness 240): light 1.6, lamps and exposure up', sun.light.level === 1.6 && sun.exposure > blind.exposure * 1.15 && sun.key > blind.key * 1.25, JSON.stringify([sun.light, sun.exposure, sun.key]));
      const warm = await at('ar-room-tag', [0.2126 * 200 + 0.7152 * 150 + 0.0722 * 90, 200, 150, 90]);
      check('a lamp-lit room: the lamps turn warmer, gently', warm.light.r > 1.03 && warm.light.b < 0.95 && warm.keyRB > range.keyRB * 1.1 && warm.keyRB < range.keyRB * 1.6 && warm.fxLit[0] > warm.fxLit[2], JSON.stringify([warm.light, warm.keyRB, range.keyRB]));
      // the blaster in hand and the drones are lit by the Engine's lamps; what they light themselves must not count the room twice
      const wire = async (pin) => page.evaluate(([p, fn]) => {
        const { Engine, tick, draw } = window.__demo;
        Engine.pinCamLight(...p); window.__step('ar-fight');
        for (let i = 0; i < 150; i++) tick(1 / 60);
        draw();
        return (0, eval)('(' + fn + ')')();
      }, [pin, wired.toString()]);
      await at('room-tag', []); const plain = await wire([]);                 // the yard clears the last room away: neutral light
      for (const [name, pin, level] of [['a dark room', [13], 0.35], ['sunlight', [240], 1.6]]) {
        const w = await wire(pin); w.expo /= plain.expo; w.lamps /= plain.lamps; w.droneEnv = w.droneEnv && w.droneEnv / plain.droneEnv; const lit = w.lamps * w.expo * (w.vm ? w.vm.shader[1] : NaN), refl = (w.vm ? w.vm.env * w.vm.shader[1] : NaN) * w.expo, drone = w.droneEnv * w.expo;
        check(`${name}: the blaster and gloves are lit at the room's level, once (lamps x exposure x its own shader = ${level})`, w.level === level && near(lit, level, 0.02), JSON.stringify({ lit, ...w }));
        check(`${name}: what the blaster mirrors comes out at the room's level too, and its scope glass`, near(refl, level, 0.03) && near(w.vm.glass * w.expo, level, 0.03), JSON.stringify({ refl, glass: w.vm && w.vm.glass * w.expo }));
        check(`${name}: the shot flash on the blaster and gloves is as strong as in a neutral room`, near(w.vm.flash * w.expo * w.vm.shader[1], 1, 0.03), JSON.stringify({ flash: w.vm && w.vm.flash }));
        const calm = level > 1 ? 1 + 0.25 * (level - 1) : level;                 // cloth in a very bright room rises a quarter as much, or it bleaches
        check(`${name}: what a figure takes from its surroundings comes out at ${calm.toFixed(2)} (reflections x exposure)`, w.droneEnv !== null && near(drone, calm, 0.03), JSON.stringify({ drone, env: w.droneEnv }));
      }
      const back = await at('room-tag');
      check('back on the range: neutral again at once, colours as they were', back.light.level === 1 && back.light.r === 1 && near(back.exposure, 1) && near(back.key, 1.86) && back.keyHex === range.keyHex && back.hemiHex === range.hemiHex && back.fxLit.join() === '1,1,1', JSON.stringify(back));
      await page.evaluate(() => window.__demo.Engine.pinCamLight());
      errs = errs.concat(errors, logs, await page.evaluate(() => window.__info().errors));
    } catch (err) { check('no camera: ran to the end', false, String(err && err.stack || err).slice(0, 600)); }
    await browser.close();
  }
  // --- 2. a camera picture: read 8 x 8 px about once a second, followed over about a second -----------------------------
  if (PART !== 'plain') {
    const browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile('room')] });
    const { page, errors, logs } = await newPage(browser, { w: 844, h: 390, touch: true });
    try {
      await page.addInitScript(() => {
        // count every way a picture could be read back, and let the test "switch the room's light off"
        const spy = window.__spy = { reads: [], other: 0, dark: false };
        const proto = CanvasRenderingContext2D.prototype, get = proto.getImageData;
        proto.getImageData = function (x, y, w, h) { const im = get.call(this, x, y, w, h); spy.reads.push([w, h, this.canvas.width, this.canvas.height, performance.now()]); if (spy.dark) im.data.fill(9); return im; };
        for (const [obj, name] of [[HTMLCanvasElement.prototype, 'toDataURL'], [HTMLCanvasElement.prototype, 'toBlob'], [HTMLCanvasElement.prototype, 'captureStream'], [WebGLRenderingContext.prototype, 'readPixels'], [WebGL2RenderingContext.prototype, 'readPixels']]) {
          const was = obj[name]; if (typeof was === 'function') obj[name] = function (...a) { spy.other++; return was.apply(this, a); };
        }
      });
      await page.goto(`${srv.url}/.tmp/fx.real.html?test=1&q=2&cam=1`);
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
      /** Draw frames for `secs` by a clock of the page that goes 40 ms a frame, however long this machine takes for one; returns the light after each. */
      const play = (secs, off = -1) => page.evaluate(async ([s, off]) => {          // off: the lamp goes out after so many seconds (measured from frames already seen)
        const { Engine, tick, draw } = window.__demo, out = []; if (!window.__clock) { window.__clock = performance.now(); performance.now = () => window.__clock; } const t0 = window.__clock;
        while (window.__clock - t0 < s * 1000) { tick(1 / 60); draw(); const at = window.__clock - t0; out.push([+(at / 1000).toFixed(2), +Engine.camLight.level.toFixed(3)]); if (off >= 0 && out.length > 2 && at > off * 1000) window.__spy.dark = true; window.__clock += 40; await new Promise((r) => setTimeout(r, 4)); }
        performance.now = Performance.prototype.now; const gap = performance.now() - window.__clock; performance.now = () => Performance.prototype.now.call(performance) - gap; window.__clock = 0;      // goes on from there
        return out;
      }, [secs, off]);
      await page.evaluate(() => { window.__step('ar-room-tag'); window.__spy.reads.length = 0; window.__spy.other = 0; });
      const lit = await play(3.2), spy1 = await page.evaluate(() => ({ reads: window.__spy.reads.map((r) => r.slice(0, 4).join('x')), n: window.__spy.reads.length, other: window.__spy.other }));
      const level = lit[lit.length - 1][1], first = await page.evaluate(lamps);
      check('a bright room in the camera: the light settles a little above neutral', level > 1.1 && level < 1.4 && first.light.r > first.light.b, JSON.stringify(first.light));
      check('the picture is read 8 x 8 px, from an 8 x 8 px canvas, about once a second (3.2 s: 3 or 4 reads)', spy1.n >= 3 && spy1.n <= 4 && spy1.reads.every((r) => r === '8x8x8x8'), JSON.stringify(spy1.reads));
      check('nothing else reads a picture back: no toDataURL, toBlob, captureStream or readPixels', spy1.other === 0, String(spy1.other));
      const fall = await play(4.5, 0.2);
      const turn = fall.findIndex((f) => f[1] < level - 0.005), after = fall.slice(Math.max(0, turn));
      let maxStep = 0, rises = 0;
      for (let i = 1; i < fall.length; i++) { maxStep = Math.max(maxStep, fall[i - 1][1] - fall[i][1]); if (fall[i][1] > fall[i - 1][1] + 1e-6) rises++; }
      // never faster than the engine's own curve (0.6 s), read at each frame's own time: the machine may draw only a few a second
      const end = fall[fall.length - 1][1], from = turn > 0 ? fall[turn - 1][0] : 0, steps = after.map(([t, is]) => ({ t, is, must: end + (level - end) * Math.exp(-(t - from) / 0.6) }));
      const atT = (t) => { const f = after.find((x) => x[0] - after[0][0] >= t); return f ? f[1] : NaN; };
      check('the room goes dark: the light follows over about a second, without a jump', turn >= 0 && rises === 0 && steps.every((q) => q.is > q.must - 0.1) && atT(1.6) < 0.62 && fall[fall.length - 1][1] < 0.42,
        JSON.stringify({ from: level, startsAfter: turn >= 0 ? fall[turn][0] : null, quarterSecond: atT(0.25), oneSecond: atT(1), end: fall[fall.length - 1][1], maxStep: +maxStep.toFixed(3), frames: fall.length }));
      const range = await page.evaluate(([fn]) => { window.__step('room-tag'); window.__demo.draw(); return (0, eval)('(' + fn + ')')(); }, [lamps.toString()]);
      check('on the range the camera is not looked at: neutral', range.light.level === 1 && near(range.exposure, 1), JSON.stringify(range.light));
      errs = errs.concat(errors, logs, await page.evaluate(() => window.__info().errors));
    } catch (err) { check('camera: ran to the end', false, String(err && err.stack || err).slice(0, 600)); }
    await browser.close();
  }
  await srv.close();
  check('no page errors or console errors', errs.length === 0, JSON.stringify(errs).slice(0, 1200));
  const bad = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - bad}/${results.length} checks passed`);
  process.exit(bad ? 1 : 0);
})();
