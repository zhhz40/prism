// The room's light (SPEC 13.20) end to end, in headless Chromium: node test/e2e/light.cjs [plain | camera | place]   (on a busy machine one part at a time)
// Uses the Fx integration demo (real Engine, Actors, Viewmodel, Props, Fx). First without a camera: the mapping reaches
// the lamps, the exposure and Fx, and the range stays neutral. Then with a camera clip: the light is read from the
// picture, 16 x 8 px about once a second and nothing else, and follows a change over about a second. Last the light of a
// whole place, learned while the player turns round: how much of its colour the glove and the weapon take.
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
  if (!PART || PART === 'plain') {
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
      check('the yard has its own afternoon light: light 1, exposure 1, a strong warm key and a weak blue sky', range.light.level === 1 && range.light.r === 1 && near(range.exposure, 1) && near(range.hemi, 0.34) && near(range.key, 1.86) && near(range.vHemi, 0.34) && range.vKey > 0 && range.vKey <= 1.861 && range.keyHex === 'e1d7ac',      // the sun of the photographed lot (arena3d.js: PLACE.sunE), not the lamp colour of the drawn yard of before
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
      check('a lamp-lit room: the lamps turn warmer, as the picture is', warm.light.r > 1.1 && warm.light.b < 0.85 && warm.keyRB > range.keyRB * 1.2 && warm.keyRB < range.keyRB * 2.6 && warm.fxLit[0] > warm.fxLit[2], JSON.stringify([warm.light, warm.keyRB, range.keyRB]));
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
      // a blast close by: in the real world the camera's picture stands still, so must what is drawn into it; R.jolt hands the shake to what is in the hands
      const blast = (step) => page.evaluate((s) => {
        const { R, tick, Viewmodel } = window.__demo, gun = () => Viewmodel._dbg.probe().rig.r, pose = () => { const c = R.camera; c.updateMatrixWorld(); return Array.from(c.matrixWorld.elements); }; window.__step(s); tick(1 / 60); const still = pose(), out = { before: R.jolt, moved: 0, jolt: [], calm: 0, gun: 0 }; let was = gun(); const swing = (k) => { const now = gun(); out[k] = Math.max(out[k], ...now.map((v, i) => Math.abs(v - was[i]))); was = now; };
        for (let i = 0; i < 90; i++) { tick(1 / 60); swing('calm'); if (i < 60) out.calm = 0; }
        R.shake(1); for (let i = 0; i < 45; i++) { tick(1 / 60); const now = pose(); out.moved = Math.max(out.moved, ...now.map((v, k) => Math.abs(v - still[k]))); out.jolt.push(+R.jolt.toFixed(3)); swing('gun'); } return out;
      }, step);
      const real = await blast('ar-room-tag'), sim = await blast('room-tag'), faded = (b) => b.before === 0 && b.jolt[0] === 1 && b.jolt.every((v, i) => !i || v <= b.jolt[i - 1]) && b.jolt[44] === 0;
      check('a blast: in the real world the world does not shake, on the range it does; R.jolt tells how strong it is, from 1 to 0 in under a second', real.moved < 1e-6 && sim.moved > 0.01 && faded(real) && faded(sim), JSON.stringify([real, sim.moved]));
      check('a blast: in the real world the weapon takes it, a degree and more in a frame and then quiet', real.calm < 0.2 && real.gun > 0.8 && real.gun < 3.5, JSON.stringify([real.calm, real.gun]));
      const back = await at('room-tag');
      check('back on the range: neutral again at once, colours as they were', back.light.level === 1 && back.light.r === 1 && near(back.exposure, 1) && near(back.key, 1.86) && back.keyHex === range.keyHex && back.hemiHex === range.hemiHex && back.fxLit.join() === '1,1,1', JSON.stringify(back));
      await page.evaluate(() => window.__demo.Engine.pinCamLight());
      errs = errs.concat(errors, logs, await page.evaluate(() => window.__info().errors));
    } catch (err) { check('no camera: ran to the end', false, String(err && err.stack || err).slice(0, 600)); }
    await browser.close();
  }
  // --- 2. a camera picture: read 16 x 8 px about once a second, followed over about a second -----------------------------
  if (!PART || PART === 'camera') {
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
      check('the picture is read 16 x 8 px (the sample, and a patch pixel for pixel beside it), from a canvas as small, about once a second (3.2 s: 3 or 4 reads)', spy1.n >= 3 && spy1.n <= 4 && spy1.reads.every((r) => r === '16x8x16x8'), JSON.stringify(spy1.reads));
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
  // --- 3. the light of a whole place (R.roomLight): the camera shows one colour all round, orange as a lamp or a street at night, or grey ----------
  if (!PART || PART === 'place') {
    const browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile('room')] });
    const { page, errors, logs } = await newPage(browser, { w: 844, h: 390, touch: true });
    try {
      // (a dark spot is left in the middle, as every real picture has one: with none in it the camera's own black would be taken for grey, and everything drawn would be paled to it)
      await page.addInitScript(() => { const proto = CanvasRenderingContext2D.prototype, get = proto.getImageData; proto.getImageData = function (x, y, w, h) { const im = get.call(this, x, y, w, h), a = window.__all; if (a && w === 16 && h === 8) for (let i = 0; i < im.data.length; i += 4) { const c = i >> 2 === 63 || i >> 2 === 64 ? [6, 6, 6] : typeof a === 'function' ? a(((i >> 2) % 8 + 0.5) / 8 - 0.5) : a; im.data[i] = c[0]; im.data[i + 1] = c[1]; im.data[i + 2] = c[2]; } return im; }; });
      await page.goto(`${srv.url}/.tmp/fx.real.html?test=1&q=1&cam=1`);
      await page.waitForFunction(() => window.__ready === true, null, { timeout: 40000 });
      /** Turn once round in a place of this colour, then: the mean colour (linear) of the gloved arms and of the weapon, each found by what changes on the glass when it is taken away. */
      const stand = (rgb) => page.evaluate(async (rgb) => {
        const { G, R, Engine, Viewmodel, tick, draw } = window.__demo, real = Performance.prototype.now, cv = document.createElement('canvas'), x = cv.getContext('2d', { willReadFrequently: true }); window.__all = rgb;
        let T = Math.max(real.call(performance), window.__late || 0) + 1000; performance.now = () => T; window.__step('ar-room-tag'); G.players.forEach((p, id) => { if (id !== 'host') G.players.delete(id); });
        const go = async (n, turn) => { for (let i = 0; i < n; i++) { G.self.yaw = (G.self.yaw + turn) % 360; tick(1 / 25); draw(); T += 40; await new Promise((r) => setTimeout(r, i % 5 ? 0 : 6)); } };
        await go(330, 1.2); for (let i = 0; i < 200 && !Viewmodel._dbg.probe().real; i++) await go(2, 0); await go(60, 0);
        const lit = Engine.roomLight(), level = Engine.camLight.level, meshes = {}; R.viewScene.traverse((o) => { if (o.isMesh && (o.name === 'hand' || o.name === 'solid')) { let on = true; for (let q = o; q; q = q.parent) on = on && q.visible; if (on) meshes[o.name] = o; } });
        cv.width = 422; cv.height = 195; const shot = () => { draw(); x.clearRect(0, 0, 422, 195); x.drawImage(R.renderer.domElement, 0, 0, 422, 195); return x.getImageData(0, 0, 422, 195).data; };
        const lin = (v) => Math.pow(v / 255, 2.2), out = { level, real: Viewmodel._dbg.probe().real, sure: lit.sure, up: lit.up }, all = shot().slice();
        for (const k of ['hand', 'solid']) { const m = meshes[k]; if (!m) { out[k] = null; continue; } m.visible = false; const no = shot(); m.visible = true; const c = [0, 0, 0], tan = [0, 0, 0]; let n = 0, nt = 0; for (let i = 0; i < all.length; i += 4) if (all[i + 3] > 250 && Math.abs(all[i] - no[i]) + Math.abs(all[i + 1] - no[i + 1]) + Math.abs(all[i + 2] - no[i + 2]) + Math.abs(all[i + 3] - no[i + 3]) > 24) { n++; const leather = all[i] > 1.04 * all[i + 1]; nt += leather; for (let j = 0; j < 3; j++) { c[j] += lin(all[i + j]); if (leather) tan[j] += lin(all[i + j]); } } out[k] = { n, nt, c: c.map((v) => v / Math.max(1, n)), tan: tan.map((v) => v / Math.max(1, nt)) }; }
        performance.now = real; window.__late = T; window.__all = null; return out;       // (the clock never goes back: a fast machine is ahead of the real one here)
      }, rgb);
      const at = {}; for (const [name, rgb] of [['lamp', [120, 70, 30]], ['grey', [78, 78, 78]], ['sunset', [205, 122, 55]], ['white', [134, 134, 134]]]) at[name] = await stand(rgb);
      // how much of the light's colour a thing takes: its red against its blue, beside the same thing in grey light, as a share (of the logarithm) of the same in the light itself
      const rb = (c) => Math.log(c[0] / c[2]), took = (a, b, k) => +((rb(at[a][k].c) - rb(at[b][k].c)) / (rb(at[a].up) - rb(at[b].up))).toFixed(3), r = { dim: [took('lamp', 'grey', 'hand'), took('lamp', 'grey', 'solid')], bright: [took('sunset', 'white', 'hand'), took('sunset', 'white', 'solid')], own: { dim: +rb(at.grey.hand.tan).toFixed(3), bright: +rb(at.white.hand.tan).toFixed(3), n: [at.grey.hand.nt, at.white.hand.nt] } };
      check('the light of a place all in one colour is learned by turning round, dim and bright, with the packed weapon and the gloves in hand', Object.values(at).every((o) => o.real && o.sure > 0.5 && o.hand.n > 300 && o.solid.n > 300) && at.lamp.level < 0.76 && at.grey.level < 0.76 && at.sunset.level > 0.95 && at.white.level > 0.95 && at.lamp.up[0] / at.lamp.up[2] > 3, JSON.stringify(at));
      check('a dim room by lamp, a street at night: gloves and weapon take about a third of the colour, or the tan glove looks like a bare hand', r.dim.every((v) => v > 0.12 && v < 0.4), JSON.stringify(r));
      check('...and the tan of the glove itself is greyer in a dim place than in a bright one', r.own.dim < 0.85 * r.own.bright, JSON.stringify(r.own));
      check('...in a bright place they take most of it, as before', r.bright.every((v) => v > 0.42), JSON.stringify(r));
      // a place with one bright side (a window in the east): who stands before it stands against the light
      const glare = await page.evaluate(async () => {
        const { G, R, tick, draw } = window.__demo, real = Performance.prototype.now; let T = real.call(performance) + 3e5; performance.now = () => T; window.__step('ar-room-tag');      // (after the clock of the looks above)
        window.__all = (x) => (Math.abs(((G.self.yaw + 70 * x - 90 + 540) % 360) - 180) < 40 ? [225, 205, 170] : [70, 70, 70]); for (let i = 0; i < 660; i++) { G.self.yaw = (G.self.yaw + 1.2) % 360; tick(1 / 25); draw(); T += 40; await new Promise((r) => setTimeout(r, i % 5 ? 0 : 6)); }
        const L = R.roomLight, out = { west: L.glare(-5, 0, 0), north: L.glare(0, 0, -5), east: L.glare(5, 0, 0), col: L.glareCol.toArray() }; window.__step('room-tag'); tick(1 / 25); out.range = L.glare(5, 0, 0); performance.now = real; window.__all = null; return out;
      });
      check('R.roomLight.glare(x, y, z): towards a bright window near 1 and in its colour, elsewhere 0, on the range always 0', glare.east > 0.7 && glare.west < 0.1 && glare.north < 0.3 && glare.range === 0 && glare.col[0] > 1.05 && glare.col[2] < 0.95, JSON.stringify(glare));
      errs = errs.concat(errors, logs, await page.evaluate(() => window.__info().errors));
    } catch (err) { check('place: ran to the end', false, String(err && err.stack || err).slice(0, 600)); }
    await browser.close();
  }
  await srv.close();
  check('no page errors or console errors', errs.length === 0, JSON.stringify(errs).slice(0, 1200));
  const bad = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - bad}/${results.length} checks passed`);
  process.exit(bad ? 1 : 0);
})();
