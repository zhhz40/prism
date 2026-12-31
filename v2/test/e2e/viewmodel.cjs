// E2E for src/render/viewmodel.js (SPEC 13.19): the blaster held in two gloved hands.
//   node test/e2e/viewmodel.cjs [--only stage,held,scope,fire,reload,switch,clear,moves,arms,picture,light,sight,cost,game,throw]
// Part one drives demo/viewmodel-engine.demo.js (the real Engine and Viewmodel on a manual clock, fake G state and bus
// events) and measures what is drawn: where the blaster and both hands sit, how it trails a turn, where the sight
// lands, what a shot and a reload do, how it takes the room's light, and what it costs.
// Part two plays the built game (dist/index.html, run `node build.cjs` first) and starts a reload the three ways a
// player can: the button, a flick of the phone, and an empty magazine. Exit code 1 when a check fails.
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { newPage, sleep } = require('../../tools/browser.cjs');
const { fakePhone } = require('../../tools/artest.cjs');

const argv = process.argv.slice(2), only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',') : null;
const want = (part) => !only || only.includes(part);
const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond });
  console.log(`${cond ? '  ok  ' : '  FAIL'} ${name}${detail !== undefined ? '  ' + JSON.stringify(detail) : ''}`);
}
const argGuns = argv.includes('--guns') ? argv[argv.indexOf('--guns') + 1].split(',') : null;
const GUNS = argGuns || ['pulse', 'forge', 'trident', 'meridian', 'volt', 'wasp', 'cyclone', 'spark', 'hush', 'buzz', 'brute', 'longshot', 'skylark', 'cadence', 'scatter', 'torrent', 'monsoon'];   // all but the blade
const SMALL = ['spark', 'hush', 'buzz', 'brute'], CUPPED = ['spark', 'hush', 'buzz', 'brute'], COVER = ['monsoon'], QUIET = ['wasp', 'hush'];      // short sidearms; the support hand round the other one; a top cover to open first; no flash and a third of the light
const SIZES = [[844, 390], [640, 360]];
const GL = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--js-flags=--expose-gc', '--enable-precise-memory-info', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];

async function demoPart(browser, srv) {
  await buildPage('demo/realgun.demo.js', path.join(ROOT, '.tmp', 'viewmodel-e2e.html'));                      // with the packs beside it, as in the game
  for (const f of fs.readdirSync(path.join(ROOT, 'assets/guns'))) fs.copyFileSync(path.join(ROOT, 'assets/guns', f), path.join(ROOT, '.tmp', f));
  const { page, errors } = await newPage(browser, { w: 844, h: 390 });
  const run = (fn, arg) => page.evaluate(fn, arg);
  await page.goto(`${srv.url}/.tmp/viewmodel-e2e.html?test=1&q=2&guns=${[...GUNS, 'edge'].join(',')}`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });

  // ---- 1. staging at the hip
  if (want('stage')) for (const [W, H] of SIZES) {
    await page.setViewportSize({ width: W, height: H }); await sleep(250);
    for (const w of GUNS) {
      const r = await run((w) => {
        const d = window.__demo, out = {};
        for (const world of ['sim', 'ar']) { d.reset(w, 'open', world); d.clock = 100; d.run(0.5); d.draw(); out[world] = { st: d.stage(), pr: d.probe() }; } out.real = d.Viewmodel._dbg.info(w).real;
        return out;
      }, w);
      const tag = `stage ${w} ${W}x${H}: `, { st, pr } = r.ar, inPic = (p, m = 1) => Math.abs(p[0]) < m && Math.abs(p[1]) < m && p[2] > 0.05, off = (p) => Math.abs(p[0]) > 1 || p[1] < -1 || p[2] < 0.05;
      const least = SMALL.includes(w) ? 0.12 : 0.22;
      check(tag + 'the blaster takes about a third of the width (a sidearm less), from the bottom-centre to the right', st.gun[1] - st.gun[0] >= (r.real ? Math.min(least, 0.18) : least) && st.gun[1] - st.gun[0] <= (r.real ? 0.5 : W / H > 2 ? 0.42 : 0.47) && st.gun[0] >= 0.5 && st.gun[0] <= 0.62 && st.gun[1] >= (SMALL.includes(w) ? 0.64 : 0.76), { blaster: st.gun });
      check(tag + 'with its hands and forearms it stays in the lower right: nothing left of the bottom-centre', st.x0 >= 0.34 && st.x1 - st.x0 <= 0.62, { x0: st.x0, x1: st.x1 });
      check(tag + 'nothing over the centre dot, nothing in the upper half', st.clear >= (r.real ? 0.07 : 0.10) && st.top >= (r.real ? 0.51 : 0.52) && st.centre === 0, { clear: st.clear, top: st.top, centre: st.centre });
      check(tag + 'the support hand is clearly in the picture, with its wrist and forearm', st.handL >= (CUPPED.includes(w) || r.real ? 0.009 : 0.012) && inPic(pr.handL.back) && (r.real || inPic(pr.handL.wrist)) && (r.real || CUPPED.includes(w) || inPic(pr.handL.arm)), { px: st.handL, back: pr.handL.back, wrist: pr.handL.wrist, arm: pr.handL.arm });
      check(tag + 'the trigger hand is in the picture, or under its lower edge as a hand of true size is', r.real ? st.handR > 0 || pr.handR.back[1] < -1.2 : st.handR >= 0.005 && inPic(pr.handR.back, 1.02), { px: st.handR, back: pr.handR.back });
      check(tag + 'no arm ends in mid-air: both forearms leave by the edge of the picture', off(pr.handL.end) && off(pr.handR.end), { L: pr.handL.end, R: pr.handR.end });
      check(tag + 'the muzzle is below and right of the centre dot', pr.muzzle[0] > 0.02 && pr.muzzle[0] < 0.36 && pr.muzzle[1] < (r.real ? -0.12 : -0.14) && pr.muzzle[1] > -0.6, pr.muzzle);
      const same = ['p', 'r'].every((k) => r.sim.pr.rig[k].every((v, i) => Math.abs(v - r.ar.pr.rig[k][i]) < 1e-6));
      check(tag + 'held the same on the range and in the real world', same && Math.abs(r.sim.st.area - r.ar.st.area) < 0.004, { sim: r.sim.pr.rig, ar: r.ar.pr.rig });
    }
  }
  await page.setViewportSize({ width: 844, height: 390 }); await sleep(250);

  // ---- 2. held feel
  if (want('held')) {
    const held = await run(() => {
      const d = window.__demo, G = d.G, out = {};
      const turn = (world, calm, rate, pitchRate) => {
        d.Viewmodel._dbg.calm = calm; d.reset('pulse', 'open', world); d.clock = 100; d.run(0.5);
        const rest = d.probe(), o = { lag: 0, lagPitch: 0, during: [], after: [], over: 0 };
        for (let i = 0; i < 36; i++) { G.self.yaw = (G.self.yaw + rate / 60 + 360) % 360; G.self.pitch += (pitchRate || 0) / 60; d.tick(1 / 60); o.during.push(d.probe().lag.yaw); }
        const top = d.probe();
        o.lag = top.lag.yaw; o.lagPitch = top.lag.pitch; o.rigYaw = +(top.rig.r[1] - rest.rig.r[1]).toFixed(2); o.rigPitch = +(top.rig.r[0] - rest.rig.r[0]).toFixed(2); o.muzzle = +((top.muzzle[0] - rest.muzzle[0]) * 422).toFixed(1);
        let at = -1;
        for (let i = 0; i < 60; i++) { d.tick(1 / 60); const dy = d.probe().lag.yaw; if (Math.sign(dy) === -Math.sign(o.lag) && Math.abs(dy) > o.over) o.over = Math.abs(dy); if (at < 0 && Math.abs(dy) < 0.3) at = i / 60; }
        o.settle = at; d.Viewmodel._dbg.calm = null;
        return o;
      };
      out.sim = turn('sim', false, 180); out.ar = turn('ar', false, 180); out.left = turn('ar', false, -180); out.up = turn('ar', false, 0, 150);
      out.whip = turn('ar', false, 900); out.calm = turn('ar', true, 180);
      // idle breath: slow and small; the aim is never touched
      const breath = (calm) => {
        d.Viewmodel._dbg.calm = calm; d.reset('pulse', 'open', 'ar'); d.clock = 100; d.run(0.5);
        let x0 = 9, x1 = -9, y0 = 9, y1 = -9, flips = 0, last = 0, prev = null;
        for (let i = 0; i < 480; i++) { d.tick(1 / 60); const m = d.probe().muzzle; x0 = Math.min(x0, m[0]); x1 = Math.max(x1, m[0]); y0 = Math.min(y0, m[1]); y1 = Math.max(y1, m[1]); if (prev !== null) { const s = Math.sign(m[1] - prev); if (s && s !== last) { if (last) flips++; last = s; } } prev = m[1]; }
        d.Viewmodel._dbg.calm = null;
        return { px: +(Math.hypot((x1 - x0) * 422, (y1 - y0) * 195)).toFixed(2), flips };
      };
      out.breath = breath(false); out.breathCalm = breath(true);
      d.reset('volt', 'open', 'ar'); d.run(0.3);
      const before = JSON.stringify(G.self), pose = JSON.stringify(G.pose || null);
      for (let i = 0; i < 90; i++) { if (i % 6 === 0) d.bus.emit('shot', { by: 'host', w: 'volt', o: [0, 1.6, 0], d: [0, 0, -1], len: 30, pellet: 0, mine: true, hit: null }); d.Viewmodel.update(1 / 60, d.clock + i / 60); }
      out.aimUntouched = before === JSON.stringify(G.self) && pose === JSON.stringify(G.pose || null);
      return out;
    });
    check('held: a quick turn makes the blaster trail by a degree or more, a few at most', Math.abs(held.ar.lag) >= 1 && Math.abs(held.ar.lag) <= 3.6, held.ar.lag);
    check('held: it trails: turning right leaves the muzzle behind on the left, and the same the other way and up and down', held.ar.lag > 0 && held.ar.muzzle < -3 && held.left.lag < 0 && held.left.muzzle > 3 && Math.abs(held.ar.lag + held.left.lag) < 0.05 && held.up.lagPitch >= 0.8 && held.up.lagPitch <= 3 && held.up.rigPitch < -0.4,
      { right: held.ar.lag, rightPx: held.ar.muzzle, left: held.left.lag, leftPx: held.left.muzzle, up: held.up.lagPitch, upRig: held.up.rigPitch });
    check('held: the drawn blaster turns by that lag', Math.abs(held.ar.rigYaw - held.ar.lag) < 0.5, { rig: held.ar.rigYaw, lag: held.ar.lag });
    check('held: the lag builds smoothly (no jump on the first frame)', Math.abs(held.ar.during[0]) < 0.35 * Math.abs(held.ar.lag) && held.ar.during.every((v, i, a) => i === 0 || Math.abs(v) >= Math.abs(a[i - 1]) - 0.02), held.ar.during.slice(0, 6));
    check('held: it settles in well under a second and swings past by a hair at most', held.ar.settle >= 0 && held.ar.settle <= 0.5 && held.ar.over < 0.12, { settle: held.ar.settle, over: held.ar.over });
    check('held: a whip of the phone is capped at a few degrees', Math.abs(held.whip.lag) <= 4.7 && Math.abs(held.whip.lag) >= Math.abs(held.ar.lag), held.whip.lag);
    check('held: identical on the range and in the real world', Math.abs(held.sim.lag - held.ar.lag) < 0.01 && Math.abs(held.sim.settle - held.ar.settle) < 0.02, { sim: held.sim.lag, ar: held.ar.lag });
    check('held: calmer with reduced motion', Math.abs(held.calm.lag) <= 0.4 * Math.abs(held.ar.lag) && held.breathCalm.px <= 0.6 * held.breath.px, { lag: held.calm.lag, breath: held.breathCalm.px });
    check('held: a slow idle breath (it moves, a few pixels, a few turns in 8 s)', held.breath.px >= 0.8 && held.breath.px <= 9 && held.breath.flips >= 2 && held.breath.flips <= 14, held.breath);
    check('held: the viewmodel never touches the aim (G.self and G.pose unchanged by its update)', held.aimUntouched);
  }

  // ---- 3. scope
  if (want('scope')) for (const w of GUNS) {
    const r = await run((w) => {
      const d = window.__demo, G = d.G, out = {};
      d.reset(w, 'open', 'ar'); d.clock = 100; d.run(0.4);
      out.hip = d.probe().sight;
      G.self.adsOn = true; G.self.ads = 0.5; d.tick(1 / 60); out.half = d.probe().sight;
      G.self.ads = 1; d.tick(1 / 60); out.first = d.probe(); d.draw();
      d.run(0.4); d.draw(); out.up = d.probe(); out.st = d.stage();
      let worst = 0;                                              // still on the dot while the phone turns and the player walks
      for (let i = 0; i < 40; i++) { G.self.yaw = (G.self.yaw + 2) % 360; G.self.pitch += 0.5; G.self.speed = 3; G.self.vx = 3; d.tick(1 / 60); const s = d.probe().sight; worst = Math.max(worst, Math.hypot(s[0] * 422, s[1] * 195)); }
      out.worst = +worst.toFixed(2); G.self.speed = 0; G.self.vx = 0;
      return out;
    }, w);
    const px = (s) => +Math.hypot(s[0] * 422, s[1] * 195).toFixed(2), tag = `scope ${w}: `;
    if (r.up.visible) {
      check(tag + 'the sight is on the centre of the screen (within half a pixel)', px(r.up.sight) <= 0.5, { px: px(r.up.sight), sight: r.up.sight });
      check(tag + 'it gets there with the blaster\'s own aim time: no extra delay of its own', px(r.first.sight) <= 0.5 && px(r.half) < px(r.hip) && px(r.half) > 2, { first: px(r.first.sight), half: px(r.half), hip: px(r.hip) });
      check(tag + 'it stays on the dot while turning and walking', r.worst <= 1, r.worst);
      check(tag + 'the target stays visible: see-through at the dot, little of the blaster and no hand over it', r.st.centre < 110 && r.st.zone <= 0.22 && r.up.handL.back[1] < -0.3, { centre: r.st.centre, zone: r.st.zone, hand: r.up.handL.back });
    } else {
      check(tag + 'a scoped blaster gives the picture to the scope', r.up.fade < 0.05 && r.st.area === 0, { fade: r.up.fade, area: r.st.area });
      check(tag + 'its sight line runs to the centre on the way up', px(r.half) < px(r.hip), { half: px(r.half), hip: px(r.hip) });
    }
  }

  // ---- 4. firing
  if (want('fire')) for (const w of GUNS) {
    const r = await run((w) => {
      const d = window.__demo, out = { rise: [], back: [] };
      d.reset(w, 'open', 'ar'); d.clock = 100; d.run(0.6); d.draw();
      const body = d.owned('body'), L = d.owned('handL'), Rh = d.owned('handR'), rest = d.probe();
      out.b0 = [d.brightness(body), d.brightness(L), d.brightness(Rh)];
      d.shoot(w); d.tick(1 / 60); d.draw();
      const p1 = d.probe(); out.flash = p1.flash; out.size1 = p1.gas && p1.gas.size; out.light1 = p1.light; out.glow1 = p1.glow; out.heat1 = p1.heat; out.up = 0;
      out.b1 = [d.brightness(body), d.brightness(L), d.brightness(Rh)];
      { let l = null; d.R.viewScene.traverse((o) => { if (o.isPointLight && o.parent && o.intensity > 0) l = o; }); const was = l.intensity; l.intensity = 0; d.draw(); out.bx = [d.brightness(body), d.brightness(L), d.brightness(Rh)]; l.intensity = was; d.draw(); }      // the same frame without the light of the shot
      let moved = 0, lit = 1, glowMax = p1.glow;
      for (let i = 1; i < 90; i++) {
        d.tick(1 / 60); const p = d.probe();
        out.rise.push(p.kick.rise); out.back.push(p.kick.back); out.up = Math.max(out.up, (p.muzzle[1] - rest.muzzle[1]) * 195);
        moved = Math.max(moved, Math.abs(p.bolt), Math.abs(p.pump), ...p.open.map((a) => a / 1000)); if (p.light > 0.02) lit = i + 1; glowMax = Math.max(glowMax, p.glow);
      }
      out.moved = moved; out.litFrames = lit; out.glow0 = rest.glow; out.end = d.probe();
      out.restBolt = Math.abs(out.end.bolt) + Math.abs(out.end.pump);
      // a slow phone (20 frames a second): the flash still shows and still lights the blaster on its one frame
      d.reset(w, 'open', 'ar'); d.run(0.6); d.shoot(w); d.tick(0.05); d.draw(); const slow = d.probe(); out.slow = { flash: slow.flash, light: slow.light };
      out.shapes = []; out.gaps = []; out.aheads = []; out.sizes = []; for (let i = 0; i < 8; i++) { d.reset(w, 'open', 'ar'); d.run(0.2); d.shoot(w); d.tick(1 / 60); const p = d.probe(); if (p.flash) { out.shapes.push(p.star); out.gaps.push(p.gas.gap); out.aheads.push(p.gas.ahead); out.sizes.push(p.gas.size); d.tick(1 / 60); const p2 = d.probe(); if (p2.gas) out.aheads.push(p2.gas.ahead); } }
      const calmWas = d.Viewmodel._dbg.calm; d.Viewmodel._dbg.calm = true; d.reset(w, 'open', 'ar'); d.run(0.6); d.shoot(w); d.tick(1 / 60); d.draw(); const cm = d.probe(); out.calm = { gas: cm.gas, light: cm.light }; d.Viewmodel._dbg.calm = calmWas;
      // Fire held through a respawn: the shot on the first frame, before or after it is drawn, and a little later. And straight after a turret is put down, while that hand is still away
      out.hand = [];
      const at = (p) => [p.muzzle[0], p.muzzle[1], p.sight[0], p.sight[1], p.handL ? p.handL.back[0] : 0, p.handL ? p.handL.back[1] : 0], gap = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
      for (const fps of [20, 30, 60]) for (const [how, t] of [['respawn', 0], ['respawn', 1 / fps], ['respawn', 0.2], ['turret', 0.12]]) {
        d.reset(w, 'open', 'ar'); d.run(0.6); const rest = d.probe(), far = (p) => (p.bolt2 ? p.late : p.away);          // that hand works a bolt after the shot: there it counts how far it still is from where it should be
        if (how === 'respawn') d.bus.emit('spawn', { id: 'host', x: d.G.self.x, z: d.G.self.z, yaw: d.G.self.yaw, me: true }); else d.bus.emit('gadget', { by: 'host', g: 'turret', mine: true });
        for (let i = 0; i < Math.round(t * fps); i++) d.tick(1 / fps);
        const from = t ? d.probe().away : 0; d.shoot(w); d.tick(1 / fps); let p = d.probe(), last = p, off = 0, jump = 0;
        const o = { how, fps, t: +t.toFixed(3), from, shot: p.away, flash: p.flash, seen: p.visible && Math.abs(p.muzzle[0]) < 0.9 && Math.abs(p.muzzle[1]) < 0.9 && (!p.handL || p.handL.back[1] > rest.handL.back[1] - 0.18), where: [p.muzzle[0], p.muzzle[1], p.handL ? p.handL.back[1] - rest.handL.back[1] : 0].map((v) => +v.toFixed(3)) };
        for (let i = 0; i < fps * 0.5; i++) {
          if (far(p) > 0.04) off = (i + 1) / fps;
          d.tick(1 / fps); p = d.probe(); if (how === 'respawn') jump = Math.max(jump, gap(at(p), at(last)) * fps); last = p;
        }
        o.ms = Math.round(off * 1000); o.jump = +jump.toFixed(1); out.hand.push(o);
      }
      // the thread of smoke after a shot: from the hip there is one, with the sight up nothing rises before the target
      { const was = d.Fx.wisp; let n = 0; d.Fx.wisp = () => { n++; }; const smoke = (ads) => { d.reset(w, 'open', 'ar'); d.G.self.adsOn = !!ads; d.G.self.ads = ads; d.run(0.6); n = 0; d.shoot(w); d.run(1.5); return n; }; out.smoke = [smoke(0), smoke(1)]; d.G.self.adsOn = false; d.G.self.ads = 0; d.Fx.wisp = was; }
      out.feel = { ...d.Viewmodel._dbg.feel(w) }; out.quiet = d.Viewmodel._dbg.info(w).style.muzzle === 'quiet';
      return out;
    }, w);
    const tag = `fire ${w}: `, peak = Math.max(...r.rise), peakAt = r.rise.indexOf(peak) / 60, back = Math.max(...r.back), last = r.rise.slice(-6).map(Math.abs);
    check(tag + 'the flash shows and throws light on the first frame', r.quiet ? !r.flash && r.light1 > 0 && r.light1 < 0.3 * r.feel.light : r.flash && r.light1 >= 0.8 * r.feel.light, { flash: r.flash, light: r.light1 });
    // the trigger hand sits behind the weapon, in its shade; a quiet muzzle lights next to nothing
    if (!r.quiet) check(tag + 'it lights the weapon and the glove in front', r.b1[0] > r.bx[0] * 1.25 && r.b1[1] > r.bx[1] * 1.08, { before: r.b0.map(Math.round), shot: r.b1.map(Math.round), dark: r.bx.map(Math.round) });
    check(tag + 'for a frame or two, then it is gone', r.litFrames >= 2 && r.litFrames <= 7, r.litFrames);
    check(tag + 'at 20 frames a second the flash still shows and lights', r.quiet ? !r.slow.flash && r.slow.light > 0 : r.slow.flash && r.slow.light >= 0.8 * r.feel.light, r.slow);
    // in place: a hand that is away stands 0.66 to 1.05 of the half picture lower or higher; the first shot's own blow moves it by up to 0.16
    const born = r.hand.filter((h) => h.how === 'respawn'), away = r.hand.filter((h) => h.how === 'turret');
    check(tag + 'fired from the first moment after a respawn: weapon and support hand are in the picture and in place, the flash with them, and nothing jumps', born.every((h) => h.seen && h.shot < 0.01 && h.ms === 0 && h.jump < 26 && h.flash === !r.quiet), born.filter((h) => !(h.seen && h.shot < 0.01 && h.ms === 0 && h.jump < 26 && h.flash === !r.quiet)).concat(born[0]));
    check(tag + 'fired while the support hand puts a turret down: it is back on the weapon within a tenth of a second', away.some((h) => h.from > 0.1) && away.every((h) => h.ms <= 100), away);
    if (!r.quiet) {
      check(tag + 'fired from the hip the gas stays at the muzzle, never on the stock side of it, clear of the dot and of the middle of somebody at nine metres', Math.min(...r.gaps) > 0.01 && Math.min(...r.aheads) >= 0, { gap: Math.min(...r.gaps), ahead: Math.min(...r.aheads), size: [Math.min(...r.sizes), Math.max(...r.sizes)] });
      check(tag + 'for somebody who asked for less movement: a small core and a weak light', r.calm.gas && r.calm.gas.size <= 0.6 * r.size1 && r.calm.light > 0 && r.calm.light <= 0.5 * r.light1, { ...r.calm, size: r.size1, full: r.light1 });
    }
    check(tag + (r.quiet ? 'silenced: no flash at all' : 'another cloud of gas every shot'), r.quiet ? r.shapes.length === 0 : r.shapes.length === 8 && r.shapes.every((c, i) => !i || c !== r.shapes[i - 1]) && new Set(r.shapes).size >= 3, r.shapes);
    check(tag + 'a thread of smoke after a shot from the hip, none before the target with the sight up', r.smoke[0] > 0 && r.smoke[1] === 0, r.smoke);
    check(tag + 'a kick: it climbs and is pushed back at once, and you can see it', peak >= 0.7 * r.feel.rise && peak >= 1 && peakAt <= 0.13 && back >= 0.6 * r.feel.back && r.up >= 3, { peak, peakAt, back, muzzleUpPx: +r.up.toFixed(1) });
    check(tag + 'and recovers onto the aim', Math.max(...last) < 0.12 && Math.abs(r.back[r.back.length - 1]) < 0.0015, { last: last[5], back: r.back[r.back.length - 1] });
    check(tag + 'something on the blaster cycles (a moving part) and pulses (its lights)', r.moved >= 0.008 && r.restBolt < 0.001 && r.glow1 >= 1.2 * r.glow0 && r.heat1 > 0.02, { moved: r.moved, rest: r.restBolt, glow: [r.glow0, r.glow1], heat: r.heat1 });
  }

  // ---- 5. reload
  if (want('reload')) for (const w of GUNS) for (const mk of [1, 3]) {
    const at = COVER.includes(w) ? { reach: 0.27, pull: 0.34, ready: 0.62, seat: 0.69 } : { reach: 0.11, pull: 0.20, ready: 0.58, seat: 0.66 };      // RL and RL_COVER
    const r = await run(([w, mk, at]) => {
      const d = window.__demo, G = d.G, dur = d.C.gunAt(w, mk).reload, out = { dur, t: [] };
      d.reset(w, 'open', 'ar'); d.clock = 100; d.run(0.5);
      const rest = d.probe(); G.self.ammo[w] = 0;
      d.startReload(w, dur);
      const n = Math.round(dur * 120), inPic = (p) => Math.abs(p[0]) < 0.98 && Math.abs(p[1]) < 0.98 && p[2] > 0.05;
      let outAt = -1, inAt = -1, handAway = 0, seenOld = 0, seenNew = 0, handSeen = 0, cellMax = 0, nearCentre = 9, was = true, shellSeen = 0, shellOut = 0; const ins = [], stumps = [];
      for (let i = 1; i <= n + 12; i++) {
        d.tick(1 / 120); const p = d.probe(), f = i / n;
        if (outAt < 0 && !p.cell.seated) outAt = f;
        if (outAt >= 0 && inAt < 0 && p.cell.seated) inAt = f;
        for (const k of ['handL', 'handR']) if (p[k].shown && Math.abs(p[k].end[0]) < 1 && p[k].end[1] > -1 && p[k].end[2] > 0.02) stumps.push([k, +f.toFixed(2), ...p[k].end]);
        if (!was && p.cell.seated) ins.push(+f.toFixed(3)); was = p.cell.seated; if (!was) { shellOut++; if (p.cell.visible && inPic(p.cell.at) && inPic(p.handL.palm)) shellSeen++; }
        const away = Math.hypot(p.handL.palm[0] - rest.handL.palm[0], p.handL.palm[1] - rest.handL.palm[1]); handAway = Math.max(handAway, away);
        if (f > at.reach && f < at.pull && p.cell.visible && inPic(p.cell.at) && inPic(p.handL.palm)) seenOld++;
        if (f > at.ready && f < at.seat && p.cell.visible && inPic(p.cell.at) && inPic(p.handL.palm)) seenNew++;
        if (f > at.reach && f < at.pull && inPic(p.handL.back)) handSeen++;
        if (!p.cell.seated && p.cell.visible) cellMax = Math.max(cellMax, Math.hypot(p.cell.p[0], p.cell.p[1], p.cell.p[2]));
        if (f < 1) nearCentre = Math.min(nearCentre, Math.hypot(p.muzzle[0] * 2.16, p.muzzle[1]));
        if (i === n) out.atEnd = { on: p.reload.on, seated: p.cell.seated };
      }
      const end = d.probe(); out.ins = ins; out.stumps = stumps.length; out.stump = stumps[stumps.length >> 1] || null; out.shellSeen = shellSeen / (shellOut || 1); out.shells = !!d.Viewmodel._dbg.info(w).real && w === 'scatter';
      out.outAt = +outAt.toFixed(3); out.inAt = +inAt.toFixed(3); out.handAway = +handAway.toFixed(3); out.seenOld = seenOld / ((at.pull - at.reach) * n); out.seenNew = seenNew / ((at.seat - at.ready) * n); out.handSeen = handSeen / ((at.pull - at.reach) * n);
      out.cellMax = +cellMax.toFixed(3); out.nearCentre = +nearCentre.toFixed(3);
      out.back = +Math.hypot(end.handL.palm[0] - rest.handL.palm[0], end.handL.palm[1] - rest.handL.palm[1]).toFixed(4); out.done = !end.reload.on && end.cell.seated;
      out.rigBack = Math.hypot(...end.rig.p.map((v, i) => v - rest.rig.p[i])); out.real = d.Viewmodel._dbg.info(w).real;
      return out;
    }, [w, mk, at]);
    const tag = `reload ${w} Mk ${mk} (${r.dur.toFixed(2)} s): `;
    if (r.shells) {                                                         // a tube: nothing is taken out, shells go in one by one, when they are heard (audio/takes.js: 0.16 .. 0.70)
      check(tag + 'shells go in one by one, in step with their sound', r.ins.length >= 3 && Math.abs(r.ins[0] - 0.16) < 0.02 && Math.abs(r.ins[r.ins.length - 1] - 0.70) < 0.02 && r.ins.every((t, i) => !i || Math.abs(t - r.ins[i - 1] - 0.54 / (r.ins.length - 1)) < 0.02), r.ins);
      check(tag + 'the support hand does it in the picture: every shell seen in it on the way up', r.handAway > 0.12 && r.shellSeen > 0.9, { hand: r.handAway, seen: r.shellSeen });
    } else {
    check(tag + 'the cell comes out and a fresh one is seated, in step with the reload time', Math.abs(r.outAt - at.reach) < 0.03 && Math.abs(r.inAt - at.seat) < 0.02, { out: r.outAt, in: r.inAt });
    check(tag + 'the support hand does it in the picture: seen taking the old cell and bringing the new one', r.handAway > 0.12 && r.handSeen > (r.real ? 0.25 : 0.9) && r.seenOld > (r.real ? 0.35 : 0.9) && r.seenNew > (r.real ? 0.35 : 0.9) && r.cellMax > 0.05, { hand: r.handAway, handSeen: r.handSeen, old: r.seenOld, fresh: r.seenNew, travel: r.cellMax });
    }
    if (r.real) check(tag + 'no sleeve ends in mid-air at any moment of it', r.stumps === 0, { frames: r.stumps, one: r.stump });
    check(tag + 'it ends with the reload: hand back on the blaster, blaster back at the hip', r.done && r.back < 0.02 && r.rigBack < 0.004, { done: r.done, hand: r.back, rig: r.rigBack });
    check(tag + 'the blaster stays clear of the centre dot while it is worked', r.nearCentre > (r.real ? 0.06 : 0.12), r.nearCentre);
  }
  if (want('reload')) {
    const odd = await run(() => {
      const d = window.__demo, G = d.G, out = {};
      d.reset('pulse', 'open', 'ar'); d.run(0.4); G.self.ammo.pulse = 0; d.startReload('pulse'); d.run(0.5); out.mid = d.probe().cell.seated;
      G.self.weapon = 'scatter'; G.self.reloadUntil = 0; G.self.reloadDur = 0; d.bus.emit('swap', { by: 'host', w: 'scatter', mine: true }); d.run(0.6);
      const p = d.probe(); out.swapped = p.w === 'scatter' && p.cell.seated && !p.reload.on;
      G.self.weapon = 'pulse'; d.bus.emit('swap', { by: 'host', w: 'pulse', mine: true }); d.run(0.6); out.backSeated = d.probe().cell.seated;
      return out;
    });
    check('reload: swapping away in the middle puts everything back in place', !odd.mid && odd.swapped && odd.backSeated, odd);
  }

  // ---- 5b. switching (SPEC 14.3): old one down, new one up in its own style, ready exactly at drawUntil, never a jump
  if (want('switch')) {
    const r = await run(() => {
      const d = window.__demo, G = d.G, out = { runs: [], cuts: [] }, V = d.C.WEAPONS;
      const at = (p) => [p.muzzle[0], p.muzzle[1], p.sight[0], p.sight[1]], gap = (a, b) => Math.max(...a.map((v, i) => Math.abs(v - b[i])));
      const gone = (p) => !p.visible || p.muzzle[1] < -0.92;                       // out of the bottom of the picture (the exchange itself)
      for (const [a, b] of [['scatter', 'pulse'], ['pulse', 'scatter'], ['pulse', 'monsoon'], ['monsoon', 'spark'], ['spark', 'edge'], ['edge', 'longshot'], ['volt', 'pulse']]) for (const fps of [20, 60, 120]) {
        d.reset(a, 'open', 'ar'); d.clock = 100; d.run(0.6);
        d.reset(b, 'open', 'ar'); d.clock = 100; d.run(0.6); const rest = at(d.probe());
        d.reset(a, 'open', 'ar'); d.clock = 100; d.run(0.6);
        const draw = V[b].draw, o = { a, b, fps, style: '', jump: 0, ready: 0, early: 0, sawOld: false, sawNew: false }; d.swapTo(b);
        let last = d.probe();
        for (let t = 0, n = 0; n < Math.round(draw * fps); n++) {
          d.tick(1 / fps); t += 1 / fps; const p = d.probe();
          if (p.w === a) o.sawOld = true; else { o.sawNew = true; o.style = p.move.style || o.style; }
          if (p.w === last.w) { if (!(gone(p) && gone(last))) o.jump = Math.max(o.jump, gap(at(p), at(last)) * fps); }        // screen halves a second
          if (t < draw * 0.6 && p.w === b && gap(at(p), rest) < 0.004 && !p.move.kind) o.early++;
          last = p;
        }
        d.tick(0.001); const end = d.probe(); o.ready = +gap(at(end), rest).toFixed(4); o.end = end.w === b && end.cell !== undefined && !end.move.kind;
        d.tick(0.1); o.after = +gap(at(d.probe()), rest).toFixed(4);
        out.runs.push(o);
      }
      // cut into: by another switch, a reload, a shot, a tag
      for (const [what, f] of [['switch', () => d.swapTo('volt')], ['switch back', () => d.swapTo('pulse')], ['reload', () => d.startReload('scatter')], ['shot', () => d.shoot('scatter')], ['tagged', () => { G.self.alive = false; G.self.hp = 0; }]]) for (const when of [0.05, 0.12, 0.2, 0.35, 0.5]) {
        d.reset('pulse', 'open', 'ar'); d.clock = 100; d.run(0.6); d.swapTo('scatter');
        let last = d.probe(), jump = 0, done = false;
        for (let i = 0; i < 180; i++) { if (!done && i / 120 >= when) { f(); done = true; } d.tick(1 / 120); const p = d.probe(); if (p.w === last.w && p.visible && last.visible && !(gone(p) && gone(last))) jump = Math.max(jump, gap(at(p), at(last)) * 120); last = p; }
        out.cuts.push({ what, when, jump: +jump.toFixed(1), w: last.w, seated: last.cell ? last.cell.seated : true });
      }
      return out;
    });
    for (const o of r.runs) check(`switch ${o.a} to ${o.b} at ${o.fps} fps (${o.style}): the old one is seen going, the new one is in place on time and stays`, o.sawNew && o.end && o.ready < 0.03 && o.after < 0.03 && o.early === 0 && (o.sawOld || o.fps === 20) && o.jump < (o.style === 'flick' ? 34 : 26), o);
    check('switch: five ways up, not one slide for all', new Set(r.runs.map((o) => o.style)).size === 5, [...new Set(r.runs.map((o) => o.style))]);
    for (const c of r.cuts) check(`switch: cut into by a ${c.what} after ${c.when} s: no jump`, c.jump < 26 && (c.what !== 'switch' || c.w === 'volt'), c);
  }

  // ---- 5b. the fight stays in sight while the hands are busy: how near the dot weapon and hands come, and how much of a man
  //          of 1.8 m four metres away, his middle under the dot, is still seen (the middle strip of the weapon layer alone)
  if (want('clear')) for (const [W, H] of [[844, 390], [667, 375]]) {
    await page.setViewportSize({ width: W, height: H }); await sleep(250);
    for (const w of GUNS) for (const what of ['reload', 'topup', 'switch', 'throw']) {
      const r = await run(([w, what]) => {
        const d = window.__demo, G = d.G, R = d.R, T = R.THREE, W = d.View.w, H = d.View.h, rd = R.renderer, X0 = Math.floor(W / 2) - 72, N = 144, rt = new T.WebGLRenderTarget(W, H), px = new Uint8Array(N * H * 4), col = new T.Color();
        rt.scissor.set(X0, 0, N, H); rt.scissorTest = true;
        const k = H / 2 / Math.tan(18 * Math.PI / 180) / 4, man = (x, y) => { const a = Math.abs(x) / k, h = 0.95 - y / k; return h > 0 && h < 1.8 && a < (h > 1.55 ? 0.13 * Math.sqrt(Math.max(0, 1 - ((h - 1.67) / 0.14) ** 2)) : h > 0.95 ? 0.26 : 0.21); };
        const look = () => {
          const off = []; R.viewScene.traverse((n) => { if ((n.name === 'flash' || n.name === 'aim') && n.visible) { n.visible = false; off.push(n); } });
          const al = rd.getClearAlpha(); rd.getClearColor(col); rd.setRenderTarget(rt); rd.setClearColor(0, 0); rd.clear(true, true, false); rd.render(R.viewScene, R.viewCam); rd.readRenderTargetPixels(rt, X0, 0, N, H, px); rd.setRenderTarget(null); rd.setClearColor(col, al); for (const n of off) n.visible = true;
          let near = 72, all = 0, hid = 0; for (let y = 0; y < H; y++) for (let i = 0; i < N; i++) { const x = X0 + i + 0.5 - W / 2, v = y + 0.5 - H / 2, on = px[((H - 1 - y) * N + i) * 4 + 3] > 60, m = man(x, v); if (m) all++; if (on) { near = Math.min(near, Math.hypot(x, v)); if (m) hid++; } }
          return [near, 100 - 100 * hid / all];
        };
        d.reset(w, 'open', 'ar'); d.run(0.4); const rest = look(), out = { rest, near: 99, free: 100 }; let dur = 1.9, each = null;
        if (what === 'reload' || what === 'topup') { G.self.ammo[w] = what === 'reload' ? 0 : Math.max(1, Math.floor(d.C.gunAt(w, 1).mag * 0.4)); dur = d.startReload(w); }
        else if (what === 'switch') { d.reset(w === 'pulse' ? 'scatter' : 'pulse', 'open', 'ar'); d.swapTo(w); dur = d.C.WEAPONS[w].draw; } else each = d.throwing('nade', w);
        for (let i = 1, n = Math.round((dur + 0.2) * 60); i <= n; i++) { if (each) each(); d.tick(1 / 60); if (i % 2) continue; const [a, b] = look(); if (a < out.near) { out.near = a; out.nearAt = +(i / 60 / dur).toFixed(2); } if (b < out.free) { out.free = b; out.freeAt = +(i / 60 / dur).toFixed(2); } }
        rt.dispose(); return out;
      }, [w, what]);
      check(`clear ${what} ${w} ${W}x${H}: nothing within 46 px of the dot, 85 % of a man under it still seen, at rest too`, Math.min(r.near, r.rest[0]) >= 46 && Math.min(r.free, r.rest[1]) >= 85, { near: [+r.near.toFixed(1), r.nearAt], free: [+r.free.toFixed(1), r.freeAt], rest: r.rest.map((v) => +v.toFixed(1)) });
    }
  }
  await page.setViewportSize({ width: 844, height: 390 }); await sleep(250);

  // ---- 5c. inspect, the blade, a reload with shots left, a top cover, spent cells
  if (want('moves')) {
    const r = await run(() => {
      const d = window.__demo, G = d.G, out = { look: {}, cut: {}, swing: {} };
      const go = (w) => { d.reset(w, 'open', 'ar'); d.clock = 100; d.run(0.6); return d.probe(); };
      for (const w of ['pulse', 'scatter', 'edge']) {
        const rest = go(w); d.bus.emit('inspect', { mine: true }); let far = 0, on = 0;
        for (let i = 0; i < 200; i++) { d.tick(1 / 60); const p = d.probe(); if (p.move.kind === 'inspect') { on = i / 60; out.look[w] = { style: p.move.style }; } far = Math.max(far, Math.hypot(p.muzzle[0] - rest.muzzle[0], p.muzzle[1] - rest.muzzle[1])); }
        const end = d.probe(); out.look[w] = { ...out.look[w], secs: +on.toFixed(2), far: +far.toFixed(2), back: Math.abs(end.muzzle[1] - rest.muzzle[1]) < 0.05 };                    // the breath alone moves it a little
      }
      for (const [what, f] of [['fire', () => d.shoot('pulse')], ['aim', () => { G.self.adsOn = true; G.self.ads = 0.3; }], ['reload', () => d.startReload('pulse')], ['switch', () => d.swapTo('scatter')]]) {
        go('pulse'); d.bus.emit('inspect', { mine: true }); d.run(0.8); const was = d.probe().move.kind; f(); d.run(0.05); out.cut[what] = was === 'inspect' && d.probe().move.kind !== 'inspect';
      }
      const free = () => d.Viewmodel.handsFree(); go('pulse'); out.free = [free()]; G.phase = 'countdown'; d.bus.emit('phase', { to: 'countdown', from: 'lobby' }); d.run(0.1); out.free.push(free()); d.run(2.2); out.free.push(free()); G.phase = 'play'; d.startReload('pulse'); d.run(0.1); out.free.push(free());
      const rest = go('edge'); out.oneHand = rest.handL === null;
      for (const heavy of [false, true]) {
        go('edge'); d.clock = heavy ? 300 : 200; d.tick(1 / 60); let trail = 0, x0 = 9, x1 = -9, t0 = -1; const W = d.C.WEAPONS.edge, lands = heavy ? W.heavy.wind : 0;
        if (heavy) G.input.ads = true; else d.bus.emit('swing', { by: 'host', heavy, hit: null, mine: true });
        for (let i = 0; i < 80; i++) { d.tick(1 / 60); if (heavy && i === Math.round(lands * 60)) d.bus.emit('swing', { by: 'host', heavy, hit: null, mine: true }); const p = d.probe(); if (p.trail) { trail++; if (t0 < 0) t0 = i / 60; } x0 = Math.min(x0, p.muzzle[0]); x1 = Math.max(x1, p.muzzle[0]); }
        G.input.ads = false; out.swing[heavy ? 'heavy' : 'quick'] = { trail, wide: +(x1 - x0).toFixed(2), t0: +t0.toFixed(2), swings: d.probe().swings, home: Math.abs(d.probe().muzzle[0] - rest.muzzle[0]) < 0.02 };
      }
      const reload = (w, left) => { go(w); G.self.ammo[w] = left; const dur = d.startReload(w); let bolt = 0, open = 0, hand = 0; const r0 = d.probe(); for (let i = 0; i < dur * 60 + 6; i++) { d.tick(1 / 60); const p = d.probe(), f = i / 60 / dur; if (f > 0.7) { bolt = Math.max(bolt, Math.abs(p.bolt)); } open = Math.max(open, ...p.open, 0); if (f > 0.9 && f < 0.93) hand = Math.hypot(p.handL.palm[0] - r0.handL.palm[0], p.handL.palm[1] - r0.handL.palm[1]); } const e = d.probe(); return { bolt: +bolt.toFixed(3), open: Math.round(open), seated: e.cell.seated, on: e.reload.on }; };
      out.empty = reload('pulse', 0); out.part = reload('pulse', 9); out.cover = reload('monsoon', 0);
      return out;
    });
    check('inspect: two and a half seconds, three ways, and back to rest', Object.values(r.look).every((o) => o.secs > 2.2 && o.secs < 2.8 && o.far > 0.15 && o.back) && new Set(Object.values(r.look).map((o) => o.style)).size === 3, r.look);
    check('inspect: firing, aiming, reloading and switching all end it', Object.values(r.cut).every(Boolean), r.cut);
    check('hands free to look it over: at rest; not in the long draw of a countdown, not in a reload', String(r.free) === 'true,false,true,false', r.free);
    check('blade: one hand, a quick swing at once and a heavy one that lands when the rules say, each with a trail', r.oneHand && r.swing.quick.trail >= 3 && r.swing.heavy.trail >= 3 && r.swing.quick.wide > 0.3 && r.swing.heavy.wide > 0.3 && r.swing.quick.t0 < 0.15 && r.swing.heavy.t0 >= 0.08 && r.swing.heavy.t0 <= 0.24 && r.swing.quick.home && r.swing.heavy.home, r.swing);
    check('reload: an empty blaster is charged at the end, one with shots left is not', r.empty.bolt > 0.02 && r.part.bolt < 0.002 && r.empty.seated && r.part.seated && !r.empty.on && !r.part.on, { empty: r.empty, part: r.part });
    check('reload: the top cover opens and is shut again', r.cover.open > 40 && r.cover.seated && !r.cover.on, r.cover);
  }

  // ---- 5c2. arms and hands of the modelled weapons: no sleeve shows its end, and a bolt action is worked by the hand
  if (want('arms')) for (const w of GUNS) {
    const r = await run((w) => {
      const d = window.__demo, G = d.G, out = { real: false, look: [], shot: [], draw: [], on: 0, off: 9 }, V = d.Viewmodel._dbg;
      const go = () => { d.reset(w, 'open', 'ar'); d.clock = 100; d.run(0.6); }; go(); out.real = V.info(w).real; if (!out.real) return out;
      const see = (into, secs, f) => { for (let i = 0; i < secs * 60; i++) { d.tick(1 / 60); const p = d.probe(); for (const k of ['handL', 'handR']) if (p[k].shown && Math.abs(p[k].end[0]) < 1 && p[k].end[1] > -1 && p[k].end[2] > 0.02) into.push([k, +(i / 60).toFixed(2), ...p[k].end]); if (f) f(p, (i + 1) / 60); } };
      const rest = d.probe().handL.palm;
      d.shoot(w); let back = 0, far = 0, end = 9;
      see(out.shot, d.C.WEAPONS[w].gap, (p, t) => { const m = Math.hypot(p.handL.palm[0] - rest[0], p.handL.palm[1] - rest[1]); far = Math.max(far, m); back = Math.max(back, p.bolt); end = m; }); out.hand = { far, back, end };
      go(); d.bus.emit('inspect', { mine: true }); see(out.look, 2.6);
      d.reset(w === 'pulse' ? 'scatter' : 'pulse', 'open', 'ar'); d.clock = 100; d.run(0.6); d.swapTo(w); see(out.draw, 1);
      return out;
    }, w);
    if (!r.real) continue;
    for (const k of ['shot', 'look', 'draw']) check(`arms ${w}: no sleeve ends in mid-air (${k})`, r[k].length === 0, { frames: r[k].length, one: r[k][r[k].length >> 1] });
    if (w === 'longshot' || w === 'skylark') check(`arms ${w}: the support hand leaves the handguard for the bolt and is back before the next shot`, r.hand.far > 0.15 && r.hand.back > 0.05 && r.hand.end < 0.05, r.hand);
  }

  // ---- 5d. pictures for the menus and shapes for the tools (SPEC 14.8)
  if (want('picture')) {
    const r = await run(() => {
      const d = window.__demo, G = d.G, V = d.Viewmodel, out = { side: {}, pic: {}, calls: 0 };
      const read = (cv) => { const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height; const g = c.getContext('2d'); g.drawImage(cv, 0, 0); const px = g.getImageData(0, 0, c.width, c.height).data; let n = 0, sum = 0, col = 0, x0 = 1e9, x1 = -1; for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 128) { n++; sum += px[i] + px[i + 1] + px[i + 2]; col = Math.max(col, Math.max(px[i], px[i + 1], px[i + 2])); const x = (i / 4) % c.width; x0 = Math.min(x0, x); x1 = Math.max(x1, x); } return { w: c.width, h: c.height, fill: +(n / (c.width * c.height)).toFixed(3), mean: Math.round(sum / 3 / Math.max(1, n)), top: col, wide: +((x1 - x0) / c.width).toFixed(2), corner: px[3] }; };
      for (const w of ['pulse', 'scatter', 'longshot', 'volt']) out.side[w] = read(V.side(w, 400, 170));
      d.reset('pulse', 'open', 'ar'); d.run(0.3); let inPlay = 0; V.picture('volt', 'gold', () => { inPlay++; }, { w: 300, h: 130 }); d.run(0.5); out.inPlay = inPlay;
      G.phase = 'home'; const got = {}; for (const w of ['pulse', 'scatter']) for (const sk of ['stock', 'gold']) V.picture(w, sk, (cv) => { got[w + ' ' + sk] = cv; }, { w: 300, h: 130 });
      const t = []; for (let i = 0; i < 60; i++) { const before = Object.keys(got).length, a = performance.now(); d.tick(1 / 60); t.push(Object.keys(got).length - before); }
      out.perFrame = Math.max(...t); for (const k of Object.keys(got)) out.pic[k] = got[k] ? read(got[k]) : null; out.late = inPlay;
      let again = null; V.picture('pulse', 'gold', (cv) => { again = cv; }, { w: 300, h: 130 }); out.cached = again === got['pulse gold'];
      V.picture('nothing', 'gold', (cv) => { out.unknown = cv; });
      d.reset('pulse', 'open', 'ar'); d.run(0.3); out.back = d.probe().visible;
      return out;
    });
    check('picture: the side shapes are solid black on nothing, and fill the canvas', Object.values(r.side).every((o) => o.corner === 0 && o.top === 0 && o.fill > 0.12 && o.fill < 0.6 && o.wide > 0.5 && o.w === 400), r.side);
    check('picture: in the menus each finish gives its own picture, one a frame at most, remembered', Object.values(r.pic).length === 4 && Object.values(r.pic).every((o) => o && o.fill > 0.1 && o.top > 60 && o.corner === 0) && Math.abs(r.pic['pulse gold'].mean - r.pic['pulse stock'].mean) > 10 && r.perFrame === 1 && r.cached, r);
    check('picture: none is made while a match is played, an unknown blaster gives null', r.inPlay === 0 && r.late === 1 && r.unknown === null && r.back, { inPlay: r.inPlay, late: r.late, unknown: r.unknown, back: r.back });
  }

  // ---- 6. the room's light: the engine lights the blaster with it (lamps and exposure, SPEC 13.20); the viewmodel
  //         adds only its own share (what the blaster mirrors), so the room counts once
  if (want('light')) {
    const r = await run(() => {
      const d = window.__demo, E = d.Engine, real = E.camLight, out = {};
      // pin: the mean brightness (and colour) of a camera picture, given to the engine; cam: a value put in the engine's place
      const lit = (world, pin, cam) => {
        E.camLight = real; E.pinCamLight(...(pin || []));
        if (cam === null) delete E.camLight; else if (cam !== undefined) E.camLight = cam;
        d.reset('pulse', 'open', world); d.draw(); d.run(1.2); d.draw();
        const b = d.brightness(d.owned('body')), h = d.brightness(d.owned('handL')), v = d.Viewmodel._dbg.lit();
        return { body: +b.toFixed(1), hand: +h.toFixed(1), room: d.Viewmodel._dbg.room(), shader: v.shader, env: +v.env.toFixed(3), expo: +(d.R.renderer.toneMappingExposure / 1.05).toFixed(3) };
      };
      out.none = lit('ar'); out.neutral = lit('ar', null, { level: 1, r: 1, g: 1, b: 1 });
      out.dark = lit('ar', [13]); out.sun = lit('ar', [240]);
      out.warm = lit('ar', [0.2126 * 200 + 0.7152 * 150 + 0.0722 * 90, 200, 150, 90]);
      out.range = lit('sim', [13]); out.rangeNone = lit('sim');
      out.junk = lit('ar', null, { level: NaN }); out.gone = lit('ar', null, null);
      E.camLight = real; E.pinCamLight();
      return out;
    });
    check('light: with no camera light the blaster is lit as before (neutral)', r.none.room.every((v) => v === 1) && Math.abs(r.neutral.body - r.none.body) < 1.5 && Math.abs(r.gone.body - r.none.body) < 1.5, { none: r.none, neutral: r.neutral.body, gone: r.gone.body });
    check('light: a dark room dims the blaster and the gloves, sunlight lifts them', r.dark.body < 0.8 * r.none.body && r.dark.hand < 0.9 * r.none.hand && r.sun.body > 1.1 * r.none.body && r.dark.body > 0.25 * r.none.body, { dark: r.dark, none: r.none, sun: r.sun });
    check('light: the room counts once: the shader adds nothing to the engine\'s lamps, and what the blaster mirrors times the exposure is the room\'s level', r.dark.shader.every((v) => v === 1) && r.sun.shader.every((v) => v === 1) && Math.abs(r.dark.env * r.dark.expo - 0.35) < 0.02 && Math.abs(r.sun.env * r.sun.expo - 1.6) < 0.1, { dark: [r.dark.shader, r.dark.env, r.dark.expo], sun: [r.sun.shader, r.sun.env, r.sun.expo] });
    check('light: the value is read from ctx.mods.Engine.camLight and eased, with its tint', Math.abs(r.dark.room[1] - 0.35) < 0.03 && Math.abs(r.sun.room[1] - 1.6) < 0.05 && r.warm.room[0] > r.warm.room[1] && r.warm.room[1] > r.warm.room[2], { dark: r.dark.room, sun: r.sun.room, warm: r.warm.room });
    check('light: the training range keeps its own light, and a broken value is ignored', r.range.room.every((v) => v === 1) && Math.abs(r.range.body - r.rangeNone.body) < 1.5 && r.junk.room.every((v) => v === 1), { range: r.range, junk: r.junk.room });
  }

  // ---- 6b. what the eye sees through a sight with a lit mark: a white wall, white cloud and a dark corner, with the
  //         black a camera has in a bright room (film.js)
  if (want('sight')) for (const w of ['pulse', 'trident']) {
    const r = await run((w) => {
      const d = window.__demo, G = d.G, E = d.Engine, R = d.R, gl = R.renderer.getContext(), src = gl.canvas, out = {};
      const cv = document.createElement('canvas'), N = 60, dpr = src.width / 844; cv.width = cv.height = N * 2; const g = cv.getContext('2d', { willReadFrequently: true });
      const lab = (c) => { const l = c.map((v) => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }), x = [[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]].map((k, i) => { const t = (k[0] * l[0] + k[1] * l[1] + k[2] * l[2]) / [0.95047, 1, 1.08883][i]; return t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116; }); return [116 * x[1] - 16, 500 * (x[0] - x[1]), 200 * (x[1] - x[2])]; };
      const off = (a, b) => +Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]).toFixed(1);
      for (const [name, light, wall] of [['dark', 30, [62, 54, 44]], ['cloud', 235, [250, 250, 250]], ['wall', 170, [205, 202, 196]]]) {
        E.pinCamLight(light); d.reset(w, 'open', 'ar'); d.run(1.5); G.self.adsOn = true; d.run(0.6, (t) => { G.self.ads = Math.min(1, t / 0.2); }); d.draw();
        for (const p of R.renderer.info.programs) { const at = gl.getUniformLocation(p.program, 'ptCam'); if (at) { R.renderer.state.useProgram(p.program); gl.uniform4f(at, 0, 0, 1, name === 'dark' ? 0.012 : 0.045); } }
        d.draw(); g.fillStyle = `rgb(${wall})`; g.fillRect(0, 0, N * 2, N * 2); g.drawImage(src, src.width / 2 - N * dpr, src.height / 2 - N * dpr, N * 2 * dpr, N * 2 * dpr, 0, 0, N * 2, N * 2);
        const px = g.getImageData(0, 0, N * 2, N * 2).data, ring = (a, b, ok) => { const s = [0, 0, 0]; let n = 0; for (let y = 0; y < N * 2; y++) for (let x = 0; x < N * 2; x++) { const X = x + 0.5 - N, Y = y + 0.5 - N, q = Math.hypot(X, Y); if (q >= a && q < b && (!ok || ok(X, Y))) { const i = (y * N * 2 + x) * 4; s[0] += px[i]; s[1] += px[i + 1]; s[2] += px[i + 2]; n++; } } return s.map((v) => v / Math.max(1, n)); };
        const glass = lab(ring(8, 11)), heart = lab(ring(0, 1.5)), by = []; for (let q = 0.5; q < 8; q += 0.5) by.push(+lab(ring(q, q + 0.7))[0].toFixed(1));
        const o = out[name] = { wall: +lab(wall)[0].toFixed(1), glass: +glass[0].toFixed(1), tint: off([0, glass[1], glass[2]], [0, lab(wall)[1], lab(wall)[2]]), heart: off(heart, glass), by, rim: Math.min(...by) };
        if (w === 'trident') { const diag = (x, y) => Math.abs(Math.abs(x) - Math.abs(y)) < 0.4 * Math.max(Math.abs(x), Math.abs(y)); let best = 0; for (let q = 12; q < 24; q += 0.5) best = Math.max(best, off(lab(ring(q, q + 0.6, diag)), glass)); o.ring = best; }
      }
      E.pinCamLight(); d.reset('pulse', 'open', 'ar'); return out;
    }, w);
    const bright = [r.wall, r.cloud], all = [...bright, r.dark];
    check(`sight ${w}: what is seen through the glass is a shade darker than without it, never lighter, and keeps its colour`, all.every((o) => o.glass < o.wall - 1 && o.glass > 0.8 * o.wall && o.tint < 4.5), r);
    // the round dot is white (the player's rule: a white dot with a dark shadow), so on white it is the dark rim that shows it, not a colour of its heart
    check(`sight ${w}: the lit mark stands out from a white wall and white cloud`, w === 'pulse' ? all.every((o) => o.by[0] >= 97 && o.by[0] - o.rim >= 80) && bright.every((o) => o.glass - o.rim >= 55) && r.dark.heart >= 65 : Math.min(r.wall.heart, r.wall.ring) >= 45 && Math.min(r.cloud.heart, r.cloud.ring) >= 40 && Math.min(r.dark.heart, r.dark.ring) >= 75, r);
    check(`sight ${w}: a thin dark rim lies round the heart of the mark, as round the dot at the hip`, bright.every((o) => o.rim < o.glass - 25 && o.by[o.by.length - 1] > o.glass - 4) && all.every((o) => o.by[1] > o.rim + 20), r);
  }

  // ---- 7. cost, quality tiers, skins, a long soak
  if (want('cost')) {
    const r = await run(() => {
      const d = window.__demo, G = d.G, R = d.R, out = { guns: {}, skins: {} };
      const view = () => { const i = R.renderer.info; i.reset(); R.renderer.clearDepth(); R.renderer.render(R.viewScene, R.viewCam); return { calls: i.render.calls, tris: i.render.triangles }; };
      for (const w of d.C.WEAPON_IDS) {
        const o = out.guns[w] = {};
        for (const q of [2, 1, 0]) { R.quality = q; d.bus.emit('quality', { level: q }); d.bus.emit('phase', { from: 'home', to: 'countdown' }); G.phase = 'home'; d.tick(1 / 60); d.bus.emit('phase', { from: 'home', to: 'countdown' }); d.reset(w, 'open', 'ar'); d.run(0.3); d.draw(); o['q' + q] = view(); }
        R.quality = 2; d.bus.emit('quality', { level: 2 }); G.phase = 'home'; d.tick(1 / 60); d.bus.emit('phase', { from: 'home', to: 'countdown' });
        d.reset(w, 'open', 'ar'); d.run(0.3); d.shoot(w); d.tick(1 / 60); d.draw(); o.fire = view();
        o.build = d.Viewmodel._dbg.info(w).buildMs; o.real = d.Viewmodel._dbg.info(w).real;
      }
      for (const id of ['stock', 'arctic', 'carbon', 'gold', 'neon', 'prism']) { G.profile.skin = id; d.reset('pulse', 'open', 'ar'); d.run(0.4); d.draw(); out.skins[id] = +d.brightness(d.owned('body')).toFixed(1); }
      G.profile.skin = 'stock';
      // soak: a long match of turns, shots, reloads and swaps; time per update and what it leaves behind
      d.reset('pulse', 'open', 'ar'); d.run(0.5);
      if (window.gc) window.gc();
      const heap0 = performance.memory ? performance.memory.usedJSHeapSize : 0, t0 = performance.now(), ids = ['pulse', 'scatter', 'longshot', 'volt'];   // about what a match has in hand; the rest are freed in the menus
      let bad = 0, seed = 7; const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
      const rig = R.viewScene.getObjectByName('vm-rig');
      for (let f = 0; f < 6000; f++) {
        const s = G.self, w = s.weapon, k = rnd();
        s.yaw = (s.yaw + Math.sin(f * 0.02) * 3 + 360) % 360; s.pitch = Math.sin(f * 0.011) * 20; s.ads = Math.max(0, Math.min(1, s.ads + (Math.sin(f * 0.005) > 0.4 ? 0.1 : -0.1)));
        if (s.reloadUntil && d.clock >= s.reloadUntil) { s.reloadUntil = 0; s.ammo[w] = d.C.WEAPONS[w].mag; }
        if (k < 0.08 && !s.reloadUntil) d.shoot(w);
        if (k > 0.99 && !s.reloadUntil) d.startReload(w);
        if (k > 0.5 && k < 0.503) { const to = ids[(rnd() * ids.length) | 0]; if (to !== w) { s.weapon = to; s.reloadUntil = 0; s.ammo[to] = d.C.WEAPONS[to].mag; d.bus.emit('swap', { by: 'host', w: to, mine: true }); } }
        d.tick(1 / 60);
        const e = rig.matrix.elements; for (let i = 0; i < 16; i++) if (!(e[i] === e[i]) || Math.abs(e[i]) > 50) { bad++; break; }
      }
      out.msPerUpdate = +((performance.now() - t0) / 6000).toFixed(4);
      if (window.gc) window.gc();
      out.heapMB = performance.memory ? +((performance.memory.usedJSHeapSize - heap0) / 1048576).toFixed(2) : null; out.bad = bad; out.errors = d.errors.slice();
      return out;
    });
    for (const w of GUNS) {
      const g = r.guns[w];
      check(`cost ${w}: the whole first-person layer is at most 7 draw calls and 14k triangles, firing included`, g.q2.calls <= 7 && g.fire.calls <= 7 && g.q2.tris <= 14000, g);
      if (g.real) check(`cost ${w}: a packed weapon and its hands are light enough for the lowest quality (14k triangles)`, g.q0.tris <= 14000, { q0: g.q0 });
      else check(`cost ${w}: the lowest quality has a plainer model (10k triangles at most)`, g.q0.tris <= 10000 && g.q0.tris < 0.9 * g.q2.tris, { q0: g.q0, q2: g.q2 });
    }
    check('cost: shop finishes still change the blaster', r.skins.arctic > 1.6 * r.skins.stock && new Set(Object.values(r.skins)).size >= 5, r.skins);
    check('cost: a 6000-frame match leaves no broken pose and no errors', r.bad === 0 && r.errors.length === 0, { bad: r.bad, errors: r.errors });
    check('cost: the update is cheap and does not pile up memory', r.msPerUpdate < 1.5 && (r.heapMB === null || r.heapMB < 3), { ms: r.msPerUpdate, heapMB: r.heapMB });
  }
  check('demo: no page errors', errors.length === 0, errors);
  await page.context().close();
}

/** The built game: a reload started by the button, by a flick of the phone, and by an empty magazine. */
async function gamePart(browser, srv) {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) { check('game: dist/index.html is built', false); return; }
  const p = await newPage(browser, { w: 844, h: 390, touch: true }), page = p.page;
  await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 });
  await page.goto(srv.url + '/dist/index.html?test=1&seed=16');
  await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 30000 });
  await page.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'sim', botCount: 1, botLevel: 1, mins: 5 }));
  await page.waitForFunction(() => window.__pt.G.phase === 'play', null, { timeout: 40000 });
  await sleep(1200);
  // the shaders of the first seconds are the business of app.cjs (warm): here the picture must run, or a whole reload falls between two frames
  await page.evaluate(() => new Promise((res) => { let last = performance.now(), good = 0; const end = last + 25000, f = (t) => { good = t - last < 200 ? good + 1 : 0; last = t; if (good > 12 || t > end) res(); else window.requestAnimationFrame(f); }; window.requestAnimationFrame(f); }));
  const watch = (how) => page.evaluate((how) => new Promise((resolve) => {
    const pt = window.__pt, G = pt.G, s = G.self, V = pt.mods.Viewmodel, out = { how, started: false, dur: 0, worst: 0, outAt: -1, inAt: -1, hand: 0 };
    const mag = pt.C.gunAt(s.weapon, 1).mag;
    s.hp = 100;
    const pr0 = V._dbg.probe(); let rest = pr0 ? pr0.handL.palm : null;
    if (how === 'button') { s.ammo[s.weapon] = mag - 3; out.started = pt.mods.Client.reload(); }
    else if (how === 'flick') { s.ammo[s.weapon] = mag - 3; pt.bus.emit('flick', {}); }
    else { s.ammo[s.weapon] = 1; pt.mods.Client.fire(); }
    const t0 = performance.now();
    const tick = () => {
      const pr = V._dbg.probe(), now = G.now;
      if (pr && s.reloadUntil > now && s.reloadDur > 0) {
        out.started = true; out.dur = s.reloadDur;
        const f = 1 - (s.reloadUntil - now) / s.reloadDur;
        if (pr.reload.on) out.worst = Math.max(out.worst, Math.abs(pr.reload.t - f));
        if (out.outAt < 0 && !pr.cell.seated) out.outAt = f;
        if (out.outAt >= 0 && out.inAt < 0 && pr.cell.seated) out.inAt = f;
        if (rest) out.hand = Math.max(out.hand, Math.hypot(pr.handL.palm[0] - rest[0], pr.handL.palm[1] - rest[1]));
      }
      const over = out.started && out.dur > 0 && !(s.reloadUntil > now);
      if (over || performance.now() - t0 > 9000) { out.ammo = s.ammo[s.weapon]; out.mag = mag; out.seated = pr && pr.cell.seated; out.on = pr && pr.reload.on; resolve(out); } else window.requestAnimationFrame(tick);
    };
    window.requestAnimationFrame(tick);
  }), how);
  for (const how of ['button', 'flick', 'empty']) {
    const r = await watch(how);
    await sleep(500);
    const end = await page.evaluate(() => { const pr = window.__pt.mods.Viewmodel._dbg.probe(); return pr ? { seated: pr.cell.seated, on: pr.reload.on } : null; });
    check(`game: a reload started by ${how === 'empty' ? 'an empty magazine' : how === 'flick' ? 'a flick of the phone' : 'the button'} plays the swap in step with it`,
      r.started && r.dur > 0.5 && r.worst < 0.08 && r.outAt >= 0 && r.outAt < 0.3 && r.inAt > 0.55 && r.inAt < 0.8 && r.hand > 0.1 && end && end.seated && !end.on, { ...r, end });
  }
  // the play screen and the blaster together (SPEC 13.18 with 13.19): the lock plate under the centre dot must not lie
  // on the blaster's muzzle, which points at the dot from the firing hand's side
  const plate = (lefty) => page.evaluate(async (lefty) => {
    const pt = window.__pt, G = pt.G, s = G.self, H = pt.mods.Host.H, wait = (ms) => new Promise((r) => setTimeout(r, ms));
    G.cfg.lefty = lefty; pt.mods.Bots.tick = () => {};
    const me = [...H.players.values()].find((q) => !q.bot), bot = [...H.players.values()].find((q) => q.bot);
    me.hp = 100; bot.hp = bot.hpMax || 100;
    const wrap = (d) => ((d % 360) + 540) % 360 - 180, el = document.getElementById('hudTarget');
    for (let i = 0; i < 40 && !(el.classList.contains('is-on') && i > 6); i++) {
      const b = s.yaw * Math.PI / 180; bot.hp = i % 2 ? 100 : 80; bot.x = me.x + Math.sin(b) * 8;      // for a bot it is a thin line that stands a second after a change of its health
      bot.z = me.z - Math.cos(b) * 8; bot.hist.length = 0; bot.posAt = H.now;
      window.__phone.look(window.__phone.yaw, -1.5, 0);
      await wait(150);
    }
    const pr = pt.mods.Viewmodel._dbg.probe(), r = el.getBoundingClientRect(), W = window.innerWidth, Ht = window.innerHeight;
    const ink = [...el.children].map((c) => c.getBoundingClientRect()).filter((c) => c.width > 0);
    return { on: el.classList.contains('is-on'), lefty: document.getElementById('hud').classList.contains('lefty'), w: W, h: Ht, text: el.textContent,
      plate: [Math.min(...ink.map((c) => c.left)), r.top, Math.max(...ink.map((c) => c.right)), r.bottom].map(Math.round),
      muzzle: pr ? [Math.round((pr.muzzle[0] + 1) / 2 * W), Math.round((1 - pr.muzzle[1]) / 2 * Ht)] : null, ads: s.ads };
  }, lefty);
  for (const [W, H] of [[844, 390], [640, 360]]) {
    await page.setViewportSize({ width: W, height: H }); await sleep(900);
    for (const lefty of [false, true]) {
      const r = await plate(lefty);
      // clear: the plate's lettering ends before the muzzle on the blaster's side (8 px of air), or stands wholly above it
      const clear = r.muzzle && (r.plate[3] <= r.muzzle[1] - 14 || (lefty ? r.plate[0] >= r.muzzle[0] + 8 : r.plate[2] <= r.muzzle[0] - 8));
      const near = r.muzzle && r.plate[1] >= r.h / 2 + 10 && r.plate[1] <= r.h / 2 + 40 && (lefty ? r.plate[0] <= r.w / 2 + 2 : r.plate[2] >= r.w / 2 - 2);
      check(`game ${W}x${H}${lefty ? ' left-handed' : ''}: the lock plate hangs under the centre dot, clear of the blaster's muzzle`, r.on && r.lefty === lefty && r.ads === 0 && clear && near, r);
    }
  }
  check('game: no page errors', p.errors.length === 0, p.errors);
  await p.ctx.close();
}

/** The page's frames and its clock, stepped by the test once taken (V.take, V.step, V.give): what happens between two frames
 *  can be looked at however slow the machine is. */
function ownClock() {
  const real = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window), V = window.__vt = { on: false, now: 0, off: 0, q: [], n: 0 };
  performance.now = () => (V.on ? V.now : real() + V.off);
  window.requestAnimationFrame = (f) => { if (V.on) { V.q.push(f); return ++V.n; } return raf(() => { if (V.on) V.q.push(f); else f(performance.now()); }); };
  V.take = () => { V.now = performance.now(); V.on = true; };
  V.give = () => { V.off = V.now - real(); V.on = false; const q = V.q; V.q = []; for (const f of q) window.requestAnimationFrame(f); };
  V.step = (ms) => { V.now += ms; const q = V.q; V.q = []; for (const f of q) f(V.now); };
}

/** The built game again: a grenade thrown with the button under a thumb, held, tapped and thought better of. */
async function throwPart(browser, srv) {
  if (!fs.existsSync(path.join(ROOT, 'dist', 'index.html'))) { check('throw: dist/index.html is built', false); return; }
  const p = await newPage(browser, { w: 844, h: 390, touch: true }), page = p.page, dir = path.join(ROOT, 'shots', 'throw'); fs.mkdirSync(dir, { recursive: true });
  await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 }); await page.addInitScript(ownClock);
  await page.goto(srv.url + '/dist/index.html?test=1&seed=16');
  await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 30000 });
  await page.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'sim', botCount: 1, botLevel: 1, mins: 5 }));
  await page.waitForFunction(() => window.__pt.G.phase === 'play', null, { timeout: 40000 });
  await page.waitForFunction(() => { const pr = window.__pt.mods.Viewmodel._dbg.probe(); return pr && pr.hands.made.includes('nade+'); }, null, { timeout: 40000 }).catch(() => {});
  await sleep(800);
  const cdp = await p.ctx.newCDPSession(page), spot = await page.evaluate(() => { const r = document.querySelector('[data-act="g:nade"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; });
  const down = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: spot.x, y: spot.y, id: 1 }] }), up = () => cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const now = () => page.evaluate(() => { const pt = window.__pt, s = pt.G.self, pr = pt.mods.Viewmodel._dbg.probe(); return { t: pt.G.now, on: s.prime.on, out: s.prime.out, energy: s.energy, w: s.weapon, stow: pr.stow, visible: pr.visible, hands: pr.hands, kind: pr.move.kind, ammo: s.ammo[s.weapon], alive: s.alive }; });
  const ready = () => page.evaluate(() => { const pt = window.__pt, G = pt.G; pt.mods.Bots.tick = () => {}; const me = [...pt.mods.Host.H.players.values()].find((q) => !q.bot); me.hp = 100; me.energy = G.self.energy = 9; window.__seen = []; window.__ops = [];
    if (!window.__heard) { window.__heard = true; pt.bus.on('gadget', (e) => { if (!e.mine) return; const c = pt.mods.Engine.R ? pt.mods.Engine.R.camera : pt.ctx && pt.ctx.R && pt.ctx.R.camera; let at = null; if (c && e.from) { const v = new window.THREE.Vector3().fromArray(e.from).applyMatrix4(c.matrixWorldInverse); const z = -v.z; v.applyMatrix4(c.projectionMatrix); at = [v.x, v.y, z]; } window.__seen.push({ g: e.g, at, t: G.now, out: G.self.prime.out }); }); pt.bus.on('prime', (e) => window.__ops.push([e.op, +G.now.toFixed(3)])); } });
  const said = () => page.evaluate(() => ({ seen: window.__seen, ops: window.__ops })), until = (f, ms = 9000) => page.waitForFunction(f, null, { timeout: ms }).catch(() => {});
  const over = async () => { await until(() => !window.__pt.G.self.prime.on); await until(() => { const s = window.__pt.G.self; return !(s.drawUntil > window.__pt.G.now); }); await sleep(250); return now(); };
  // held under the thumb
  await ready(); await down(); await until(() => window.__pt.G.self.prime.on && window.__pt.G.self.prime.t > 1.1);
  const held = await now(); await page.screenshot({ path: path.join(dir, 'held.png') });
  await page.evaluate(() => window.__pt.mods.Client.fire()); await sleep(200); const tried = await now();
  await sleep(700); const later = await now();
  check('throw: while the button is down the grenade is in the hands, its ring off, and the weapon out of the picture', held.on && held.hands.on && held.hands.real && held.hands.ring && held.hands.body && held.hands.go === -1 && held.stow === 1 && !held.visible, held);
  check('throw: it is held for as long as the thumb stays; Fire does nothing and nothing is spent', later.on && !later.out && later.hands.on && later.energy >= held.energy && tried.ammo === held.ammo, { held: held.energy, later: later.energy, ammo: [held.ammo, tried.ammo] });
  await up(); await until(() => window.__seen.length > 0); const thrown = await now(); await page.screenshot({ path: path.join(dir, 'thrown.png') });
  const s1 = await said(), e1 = await over();
  check('throw: let go, it leaves the hand in the upper half of the picture near the middle, at arm\'s length, once', s1.seen.length === 1 && s1.seen[0].g === 'nade' && s1.seen[0].at && Math.abs(s1.seen[0].at[0]) < 0.4 && s1.seen[0].at[1] > 0 && s1.seen[0].at[1] < 0.5 && s1.seen[0].at[2] > 0.3 && s1.seen[0].at[2] < 0.6, s1.seen);
  check('throw: never two grenades: the hand is empty when the real one flies', !thrown.hands.body, thrown.hands);
  check('throw: start, pin, lever, throw, over, in that order', s1.ops.map((o) => o[0]).join() === 'start,pin,lever,throw' || (await said()).ops.map((o) => o[0]).join() === 'start,pin,lever,throw,over', (await said()).ops);
  check('throw: then the weapon is up again, the hands are gone and the energy is spent', e1.visible && e1.stow === 0 && !e1.hands.on && e1.energy < held.energy && e1.w === held.w, e1);
  // a short tap runs through all of it
  await sleep(500); await ready(); await down(); await sleep(60); await up(); await until(() => window.__ops.some((o) => o[0] === 'over'), 9000);
  const s2 = await said(), T = Object.fromEntries(s2.ops);
  check('throw: a short tap runs through every step without waiting', s2.seen.length === 1 && s2.ops.length === 5 && T.pin - T.start < 0.75 && T.throw - T.start < 1.2 && T.over - T.throw < 0.6, s2.ops); await over();
  // from the hand into the world, frame by frame on a clock of our own: one grenade, on one path, however late the host answers
  for (const late of [0, 0.6]) {
    await sleep(2600); await ready();      // the one before has gone off
    const f = await page.evaluate(async ({ late, x, y }) => {
      const pt = window.__pt, G = pt.G, M = pt.mods, T = window.THREE, R = M.Engine.R, V = window.__vt, m = new T.Matrix4(), v = new T.Vector3(), rows = [], h0 = M.Net.onHost, wait = [];
      M.Net.onHost = (id, msg) => { if (msg.t === 'use') wait.push([G.now + late, id, msg]); else h0(id, msg); };
      const el = document.querySelector('[data-act="g:nade"]'), touch = (type) => el.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true }));
      const grenades = () => { const out = []; R.world.traverse((o) => { if (!/^props-nade/.test(o.name) || !o.visible) return; for (let i = 0; i < o.count; i++) { m.fromArray(o.instanceMatrix.array, i * 16); const k = Math.hypot(m.elements[0], m.elements[1], m.elements[2]); if (k > 1e-3) out.push([...v.setFromMatrixPosition(m).toArray(), k * 1.55, m.elements[4] / k, m.elements[5] / k, m.elements[6] / k]); } }); return out; };
      let boom = 0; const off = pt.bus.on('boom', () => { boom = boom || G.now; }), pv = R.viewCam.projectionMatrix.elements;
      V.take(); while (!V.q.length) await new Promise((r) => setTimeout(r, 4));      // the frame still out with the browser comes when a busy machine gets to it: steps before that would move nothing
      touch('pointerdown'); touch('pointerup');
      for (let i = 0; i < 260 && !boom; i++) {
        while (wait.length && G.now >= wait[0][0]) { const e = wait.shift(); h0(e[1], e[2]); }
        V.step(1000 / 60); const h = M.Viewmodel._dbg.probe().hands, pc = R.camera.projectionMatrix.elements, r = h.rig, row = { t: +h.t.toFixed(3), n: h.on && h.body ? 1 : 0, world: 0, p: null, s: 0 };
        if (row.n) { row.p = [r[0] * pv[0] / -r[2], r[1] * pv[5] / -r[2]]; row.s = pv[5] / -r[2]; row.up = v.set(0, 1, 0).applyEuler(new T.Euler(r[3] * Math.PI / 180, r[4] * Math.PI / 180, r[5] * Math.PI / 180, 'YXZ')).toArray(); }
        const w = grenades(); row.world = w.length; if (w.length) { row.up = v.fromArray(w[0], 4).transformDirection(R.camera.matrixWorldInverse).toArray(); row.at = w[0].slice(0, 3); v.fromArray(w[0]).applyMatrix4(R.camera.matrixWorldInverse); const z = -v.z; v.applyMatrix4(R.camera.projectionMatrix); row.p = [v.x, v.y]; row.s = pc[5] * w[0][3] / z; }
        if (h.on || w.length) rows.push(row); if (i % 20 === 19) await new Promise((r2) => setTimeout(r2, 0));
      }
      V.give(); if (off) off(); M.Net.onHost = h0; return { rows, seen: window.__seen, boom, away: (window.__ops.find((o) => o[0] === 'throw') || [])[1] };
    }, { late, ...spot });
    const from = f.rows.findIndex((q) => q.world), air = f.rows.slice(from), tag = `throw, the answer ${late} s late: `, step = (i) => { const a = f.rows[i - 1], b = f.rows[i]; return a && b ? { px: Math.hypot((b.p[0] - a.p[0]) * 422, (b.p[1] - a.p[1]) * 195), size: b.s / a.s, tilt: Math.acos(Math.max(-1, Math.min(1, a.up[0] * b.up[0] + a.up[1] * b.up[1] + a.up[2] * b.up[2]))) * 57.3 } : { px: 999, size: 0, tilt: 180 }; }, swing = step(from - 1), go = step(from);
    const flown = Math.max(...air.slice(1).map((q, i) => (q.at ? Math.hypot(q.at[0] - air[i].at[0], q.at[1] - air[i].at[1], q.at[2] - air[i].at[2]) : 9)));
    check(tag + 'one grenade in every frame, in the hand and then in the air, until the blast', from > 30 && f.boom > 0 && f.rows.slice(from - 20).every((q) => q.n + q.world === 1) && f.seen.length === 1, { from, boom: f.boom, seen: f.seen.length, bad: f.rows.slice(Math.max(0, from - 20)).filter((q) => q.n + q.world !== 1).slice(0, 4) });
    check(tag + 'it goes on from where the hand had it, as fast as the arm swung it, no larger and not much smaller', go.px < swing.px * 1.5 && go.size < 1.1 && go.size > 0.4, { swing, go });
    check(tag + 'tilted as the hand had it: it does not stand up straight as it leaves', go.tilt < Math.max(20, swing.tilt * 1.5), { swing: swing.tilt, go: go.tilt });
    check(tag + 'on one path, without a jump when the answer comes', flown < 0.75, flown);
    check(tag + 'the blast follows the throw by flight and fuse, and what the line took', f.boom - f.away > 1.85 + late && f.boom - f.away < 2.1 + late, f.boom - f.away);
    await over();
  }
  // thought better of it: the weapon button puts it away
  await sleep(500); await ready(); await down(); await until(() => window.__pt.G.self.prime.on && window.__pt.G.self.prime.t > 0.8); const b = await now(); await page.evaluate(() => window.__pt.mods.Client.swap()); await sleep(80); await up(); const c = await over(), s3 = await said();
  check('throw: a weapon switch puts it away: the other weapon comes up, nothing is thrown or spent', s3.seen.length === 0 && c.w !== b.w && c.visible && c.stow === 0 && !c.hands.on && c.energy >= b.energy && s3.ops.map((o) => o[0]).join() === 'start,pin,cancel', { ops: s3.ops, c });
  // tagged out with it in the hand: nothing is left over
  await ready(); await down(); await until(() => window.__pt.G.self.prime.on && window.__pt.G.self.prime.t > 0.8);
  await page.evaluate(() => { const pt = window.__pt, H = pt.mods.Host, me = [...H.H.players.values()].find((q) => !q.bot); pt.bus.emit('phase', { from: 'play', to: 'countdown' }); void me; }); await sleep(150); await up(); const d = await over();
  check('throw: a new round starts with the weapon, whatever was in the hands', d.visible && d.stow === 0, d);
  check('throw: no page errors', p.errors.length === 0, p.errors);
  await p.ctx.close();
}

(async () => {
  const srv = await startServer(0);
  const browser = await chromium.launch({ args: GL });
  try {
    if (!only || only.some((x) => x !== 'game' && x !== 'throw')) await demoPart(browser, srv);
    if (want('game')) await gamePart(browser, srv);
    if (want('throw')) await throwPart(browser, srv);
  } catch (err) { check('suite ran to the end', false, String(err && err.stack || err).slice(0, 600)); }
  await browser.close(); await srv.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} checks passed`);
  if (bad.length) { console.log('FAILED:\n' + bad.map((b) => '  - ' + b.name).join('\n')); process.exit(1); }
})();
