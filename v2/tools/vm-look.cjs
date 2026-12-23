// The blaster in hand, as a player sees it: real matches (camera picture of a room, and the range), every blaster,
// frozen at the hip, scoped, on the frame of a shot, at the top of the kick, half-way through being drawn and mid-reload.
//   node tools/vm-look.cjs <tag> [--worlds ar,sim] [--sizes 844x390,640x360] [--guns pulse,edge,...]
//                               [--states hip,scope,shot,kick,switch,reload,fresh] [--skin stock] [--q 2] [--scale 2]
// Writes one sheet per world, size and state (three blasters a row) to shots/look/<tag>-<world>-<WxH>-<state>.png,
// the single frames to shots/look/raw/<tag>/, and prints draw calls, triangles and the viewmodel's CPU time per frame.
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const { ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { newPage, sleep } = require('./browser.cjs');
const { fakePhone, helpers, clipFile, ARGS } = require('./artest.cjs');

const argv = process.argv.slice(2), TAG = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'look';
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const WORLDS = opt('worlds', 'ar,sim').split(','), SIZES = opt('sizes', '844x390,640x360').split(',').map((s) => s.split('x').map(Number));
const GUNS = opt('guns', 'pulse,forge,trident,meridian,volt,wasp,cyclone,spark,hush,buzz,brute,longshot,skylark,cadence,scatter,torrent,monsoon,edge').split(','), STATES = opt('states', 'hip,scope,shot,kick,reload,fresh').split(',');
const SKIN = opt('skin', 'stock'), Q = opt('q', ''), SCALE = +opt('scale', 2), COLS = 3;
const OUT = path.join(ROOT, 'shots', 'look'), RAW = path.join(OUT, 'raw', TAG);

/** In the page: take the viewmodel's clock so a moment can be held still for the screenshot. */
function rig() {
  const pt = window.__pt, V = pt.mods.Viewmodel, orig = V.update.bind(V);
  const vm = { hold: false, now: 0, armed: false, ms: 0, n: 0 };
  pt.bus.on('shot', (e) => { if (e && e.mine && vm.arm) { vm.arm = false; vm.armed = true; } });
  V.update = (dt, now) => {
    const t0 = performance.now();
    if (vm.hold) orig(0.001, vm.now); else { orig(vm.armed ? Math.min(dt, 1 / 60) : dt, now); vm.now = now; if (vm.armed) { vm.armed = false; vm.hold = true; } }
    vm.ms += performance.now() - t0; vm.n++;
  };
  vm.step = (seconds) => { const n = Math.max(1, Math.round(seconds * 120)); for (let i = 0; i < n; i++) { vm.now += 1 / 120; orig(1 / 120, vm.now); } };
  window.__vm = vm;
}

async function session(browser, srv, world, W, H, pair, report) {
  const p = await newPage(browser, { w: W, h: H, touch: true, scale: SCALE }), page = p.page;
  page.on('pageerror', (e) => report.errors.push(String(e.message || e)));
  await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 });
  const cdp = await p.ctx.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SCALE, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await page.goto(srv.url + '/dist/index.html?test=1&seed=16' + (Q !== '' ? '&q=' + Q : ''));
  await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 30000 });
  await page.evaluate(helpers);
  await page.evaluate(rig);
  await page.evaluate(([pair, skin, world]) => {
    const pt = window.__pt, pr = pt.G.profile;
    pr.own = pr.own || {}; for (const w of [...pair, 'volt']) pr.own['b:' + w] = true;
    pr.own['f:' + skin] = true; pr.skin = skin; pr.slots = pair[1] === 'edge' ? [pair[0], 'volt'] : pair.slice();
    return pt.mods.Flow.practice({ mode: 'ffa', world, botCount: 2, botLevel: 1, mins: 5, space: 'room' });
  }, [pair, SKIN, world]);
  await page.waitForFunction((w) => window.__pt.G.phase === 'play' && window.__pt.G.world === w, world, { timeout: 40000 });
  await sleep(world === 'ar' ? 7000 : 2500);
  const face = () => page.evaluate(() => {           // look straight at the nearest drone, so it sits under the centre dot
    const pt = window.__pt, s = pt.G.self; let best = null, d0 = 1e9;
    for (const q of pt.G.players.values()) { if (q.isMe || !q.alive || !q.bot) continue; const d = Math.hypot(q.x - s.x, q.z - s.z); if (d < d0) { d0 = d; best = q; } }
    if (!best) return null;
    const wrap = (d) => ((d % 360) + 540) % 360 - 180, off = wrap(s.yaw - window.__phone.yaw);
    const yaw = Math.atan2(best.x - s.x, -(best.z - s.z)) * 180 / Math.PI;
    window.__phone.look(yaw - off, window.__pt.G.world === 'ar' ? -3 : -2, 0);
    return +d0.toFixed(1);
  });
  for (let gi = 0; gi < pair.length; gi++) {
    const gun = pair[gi];
    if (!GUNS.includes(gun)) continue;
    if (gi === 1) { await page.evaluate((to) => { window.__vm.hold = false; window.__pt.mods.Client.swap(to); }, gun === 'edge' ? 2 : 1); await sleep(1500); }
    await page.evaluate(() => { const pt = window.__pt, s = pt.G.self; s.hp = 100; });
    for (const state of STATES) {
      if (gun === 'edge' && !['hip', 'switch'].includes(state)) continue;
      await page.evaluate(() => { window.__vm.hold = false; });
      await page.keyboard.up('Shift');
      await face(); await sleep(900);
      const live = await page.evaluate(() => ({ w: window.__pt.G.self.weapon, alive: window.__pt.G.self.alive }));
      if (live.w !== gun || live.alive === false) report.notes.push(`${world} ${W}x${H} ${gun} ${state}: weapon ${live.w}, alive ${live.alive}`);
      if (state === 'hip') {
        await page.evaluate(() => { const vm = window.__vm; vm.ms = 0; vm.n = 0; });
        await sleep(1200);
        const st = await page.evaluate(() => { const vm = window.__vm, e = window.__pt.mods.Engine.stats(); return { vmMs: +(vm.ms / Math.max(1, vm.n)).toFixed(3), frames: vm.n, calls: e.calls, tris: e.triangles, quality: e.quality }; });
        report.stats[`${world}-${W}x${H}-${gun}`] = st;
        await page.evaluate(() => { window.__vm.hold = true; });
      } else if (state === 'scope') {
        await page.keyboard.down('Shift');
        await page.waitForFunction(() => window.__pt.G.self.ads >= 1, null, { timeout: 5000 }).catch(() => report.notes.push(`${gun}: scope never reached 1`));
        await sleep(350);
        await page.evaluate(() => { window.__vm.hold = true; });
      } else if (state === 'shot' || state === 'kick') {
        const ok = await page.evaluate(() => { window.__vm.arm = true; return window.__pt.mods.Client.fire(); });
        if (!ok) report.notes.push(`${world} ${gun} ${state}: the shot did not leave`);
        await page.waitForFunction(() => window.__vm.hold, null, { timeout: 4000 }).catch(() => {});
        if (state === 'kick') await page.evaluate(() => window.__vm.step(0.04));
      } else if (state === 'switch') {
        const back = gun === 'edge' ? 2 : gi;
        await page.evaluate((b) => window.__pt.mods.Client.swap(b === 0 ? 1 : 0), back); await sleep(1500);
        await page.evaluate((b) => window.__pt.mods.Client.swap(b), back);
        await page.waitForFunction(() => { const pt = window.__pt, s = pt.G.self; return 1 - (s.drawUntil - pt.G.now) / s.drawDur >= 0.45; }, null, { timeout: 5000 });
        await page.evaluate(() => { window.__vm.hold = true; });
      } else if (state === 'reload' || state === 'fresh') {          // reload: the old cell in the hand; fresh: the new one on its way in
        await page.evaluate(() => { const pt = window.__pt, s = pt.G.self; s.ammo[s.weapon] = Math.max(0, (s.ammo[s.weapon] | 0) - 2); pt.mods.Client.reload(); });
        await page.waitForFunction((f) => { const pt = window.__pt, s = pt.G.self; return s.reloadDur > 0 && 1 - (s.reloadUntil - pt.G.now) / s.reloadDur >= f; }, state === 'fresh' ? 0.6 : 0.17, { timeout: 5000 }).catch(() => report.notes.push(`${gun}: no reload`));
        await page.evaluate(() => { window.__vm.hold = true; });
      }
      await sleep(250);
      await page.screenshot({ path: path.join(RAW, `${world}-${W}x${H}-${gun}-${state}.png`) });
      if (state === 'scope') await page.keyboard.up('Shift');
      if (state === 'reload' || state === 'fresh') { await page.evaluate(() => { window.__vm.hold = false; }); await sleep(2800); }
    }
  }
  await p.ctx.close();
}

async function sheet(browser, srv, world, W, H, state) {
  const list = GUNS.filter((g) => fs.existsSync(path.join(RAW, `${world}-${W}x${H}-${g}-${state}.png`))), k = Math.min(1, 1500 / (W * COLS)), tw = Math.round(W * k), th = Math.round(H * k);
  const p = await newPage(browser, { w: tw * COLS, h: th * Math.ceil(list.length / COLS), touch: false, scale: 1 }), page = p.page;
  const imgs = list.map((g) => `<img src="/shots/look/raw/${TAG}/${world}-${W}x${H}-${g}-${state}.png" style="width:${tw}px;height:${th}px;display:block;float:left">`).join('');
  await page.goto(srv.url + '/tools/serve.cjs').catch(() => {});
  await page.setContent(`<body style="margin:0;background:#000">${imgs}</body>`);
  await page.waitForFunction(() => [...document.images].every((i) => i.complete), null, { timeout: 15000 }).catch(() => {});
  await page.screenshot({ path: path.join(OUT, `${TAG}-${world}-${W}x${H}-${state}.png`) });
  await p.ctx.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true }); fs.mkdirSync(RAW, { recursive: true });
  const srv = await startServer(0), report = { tag: TAG, stats: {}, notes: [], errors: [] };
  const browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile('room')] });
  const pairs = []; for (let i = 0; i < GUNS.length; i += 2) pairs.push(GUNS.slice(i, i + 2).length === 2 ? GUNS.slice(i, i + 2) : [GUNS[i], GUNS[i] === 'pulse' ? 'scatter' : 'pulse']);
  for (const world of WORLDS) for (const [W, H] of SIZES) {
    for (const pair of pairs) await session(browser, srv, world, W, H, pair, report);
    for (const state of STATES) await sheet(browser, srv, world, W, H, state);
  }
  await browser.close(); await srv.close();
  console.log(JSON.stringify(report, null, 1));
})().catch((e) => { console.error(e); process.exit(2); });
