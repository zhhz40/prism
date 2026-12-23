// The whole play picture as a player sees it (SPEC 13.18 to 13.21 together): real matches of the built game on a fake
// phone, over the camera picture of a room and on the range, at deviceScaleFactor 2.
//   node tools/looks.cjs [--worlds ar,sim] [--sizes 640x360,667x375,844x390,932x430] [--only play,boss,pro,lefty] [--tag merge]
// One screenshot per moment to shots/look/<tag>-<world>-<WxH>-<moment>.png:
//   play  : near (one drone close, at the hip), far, three (three drones at once), scope (thumb held on Scope),
//           fire (the frame of a shot, thumb on Fire), reload, hit (a drone has just hit me)
//   boss  : a boss wave of Last Stand        pro : the pro layout        lefty : the left-handed simple screen
// Drones are put where the picture needs them (host state, test page only) and the frame is held still for the
// screenshot (waits on the held frame poll on a timer: the page's frame loop stands still then). Run it through the
// slot script like every browser tool.
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const { ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { newPage, sleep } = require('./browser.cjs');
const { fakePhone, helpers, clipFile, ARGS } = require('./artest.cjs');

const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const WORLDS = opt('worlds', 'ar,sim').split(','), SIZES = opt('sizes', '640x360,667x375,844x390,932x430').split(',').map((s) => s.split('x').map(Number));
const ONLY = opt('only', 'play,boss,pro,lefty').split(','), TAG = opt('tag', 'merge'), SCENE = opt('scene', 'room'), SCALE = 2;
const MOMENTS = opt('moments', 'near,far,three,scope,fire,reload,hit').split(','), LIGHT = opt('light', '');   // --light <mean brightness 0..255>: pin the room's light
const OUT = path.join(ROOT, 'shots', 'look');

/** Before the game boots: a gate on the frame loop, so one frame can be held on the glass while it is photographed. */
function gate() {
  const raf = window.requestAnimationFrame.bind(window), q = [];
  const fz = window.__fz = { on: false, hit: false, when: null, frames: 0 };
  window.requestAnimationFrame = (cb) => raf((t) => {
    if (fz.on) { q.push(cb); return; }
    cb(t); fz.frames++;
    if (fz.hit || (fz.when && fz.when())) { fz.hit = false; fz.when = null; fz.on = true; }
  });
  fz.go = () => { fz.on = false; fz.hit = false; fz.when = null; for (const cb of q.splice(0)) window.requestAnimationFrame(cb); };
}
/** In the page, once the match runs: put drones where the picture needs them and keep them there. */
function stage() {
  const pt = window.__pt, G = pt.G, M = pt.mods, H = M.Host.H, DEG = Math.PI / 180, tick = M.Bots.tick;
  const L = window.__look = { still: false, spots: null, t: 0, hurt: 0, shots: 0, armShot: false, armHurt: false };
  const bots = () => [...H.players.values()].filter((p) => p.bot && p.alive && !p.perk);
  /** spots: [[bearing off my aim in degrees, metres], ...] for the first drones; the rest go behind me. */
  L.put = (spots) => {
    const s = G.self, me = H.players.get(G.myId) || [...H.players.values()].find((p) => !p.bot);
    bots().forEach((p, i) => {
      const sp = spots[i] || [180 + 25 * (i - spots.length), 30], b = (s.yaw + sp[0]) * DEG;
      p.x = me.x + Math.sin(b) * sp[1]; p.z = me.z - Math.cos(b) * sp[1]; p.yaw = ((s.yaw + sp[0] + 180) % 360 + 360) % 360; p.pitch = 0; p.hist.length = 0; p.posAt = H.now;
    });
  };
  /** Hold the drones on their spots (they neither move nor fire) or let them fight again. */
  L.hold = (spots) => { L.spots = spots; M.Bots.tick = spots ? () => {} : tick; clearInterval(L.t); if (spots) { L.put(spots); L.t = setInterval(() => L.put(spots), 200); } };
  L.heal = () => { const me = [...H.players.values()].find((p) => !p.bot); if (me) { me.hp = me.hpMax || 100; } };
  pt.bus.on('shot', (e) => { if (e && e.mine) { L.shots++; if (L.armShot) { L.armShot = false; window.__fz.hit = true; } } });
  pt.bus.on('damage', (e) => { if (e && e.me && e.amt > 0) { L.hurt++; if (L.armHurt) { L.armHurt = false; const t = performance.now() + 140; window.__fz.when = () => performance.now() >= t; } } });
  L.centre = (sel) => { const e = document.querySelector(sel); if (!e) return null; const r = e.getBoundingClientRect(); return r.width > 2 ? [r.left + r.width / 2, r.top + r.height / 2] : null; };
  return bots().length;
}

async function open(browser, srv, world, W, H, cfg, report) {
  const p = await newPage(browser, { w: W, h: H, touch: true, scale: SCALE }), page = p.page;
  page.on('pageerror', (e) => report.errors.push(String(e.message || e)));
  await page.addInitScript(gate);
  await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 });
  const cdp = await p.ctx.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SCALE, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await page.goto(srv.url + '/dist/index.html?test=1&seed=16');
  await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 40000 });
  await page.evaluate(helpers);
  await page.evaluate((c) => { Object.assign(window.__pt.G.cfg, c); }, cfg || {});
  const touch = async (type, pt) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(pt[0]), y: Math.round(pt[1]), id: 7 }] });
  const snap = async (name) => { await sleep(260); await page.screenshot({ path: path.join(OUT, `${TAG}-${world}-${W}x${H}-${name}.png`) }); report.shots.push(`${TAG}-${world}-${W}x${H}-${name}.png`); };
  const go = () => page.evaluate(() => window.__fz.go());
  const still = (ms = 700) => page.evaluate(() => { window.__fz.when = () => true; }).then(() => sleep(ms));
  const aim = (pitch) => page.evaluate((pi) => { const s = window.__pt.G.self, wrap = (d) => ((d % 360) + 540) % 360 - 180; window.__phone.look(window.__phone.yaw, pi, 0); return wrap(s.yaw); }, pitch);
  return { p, page, touch, snap, go, still, aim };
}
const NEAR = { ar: [[-7, 2.7]], sim: [[-6, 5]] }, FAR = { ar: [[-5, 6.5]], sim: [[-4, 20]] };
const THREE = { ar: [[-17, 3.1], [3, 4.2], [21, 3.4]], sim: [[-13, 6], [2, 9], [15, 7]] };

async function play(browser, srv, world, W, H, report, kind) {
  const cfg = kind === 'pro' ? { controls: 'pro', radar: true } : kind === 'lefty' ? { lefty: true } : {};
  const s = await open(browser, srv, world, W, H, cfg, report), page = s.page, note = (t) => report.notes.push(`${world} ${W}x${H} ${kind}: ${t}`);
  await page.evaluate((world) => window.__pt.mods.Flow.practice({ mode: 'ffa', world, botCount: 3, botLevel: 3, mins: 8, space: 'room' }), world);
  await page.waitForFunction((w) => window.__pt.G.phase === 'play' && window.__pt.G.world === w, world, { timeout: 60000 });
  await sleep(world === 'ar' ? 6000 : 2500);
  const n = await page.evaluate(stage); if (n < 3) note('only ' + n + ' drones');
  if (LIGHT !== '') { await page.evaluate((l) => window.__pt.mods.Engine.pinCamLight(+l), LIGHT); await sleep(1500); }
  await s.aim(world === 'ar' ? -3 : -2);
  const hold = (spots) => page.evaluate((sp) => { window.__look.heal(); window.__look.hold(sp); }, spots);
  if (kind !== 'play') {                                        // one picture of the layout: three drones, at the hip
    await hold(THREE[world]); await sleep(1500); await s.still(); await s.snap(kind); await s.p.ctx.close(); return;
  }
  const M = (m) => MOMENTS.includes(m);
  if (M('near')) { await hold(NEAR[world]); await sleep(1500); await s.still(); await s.snap('near'); await s.go(); }
  if (M('far')) { await hold(FAR[world]); await sleep(1300); await s.still(); await s.snap('far'); await s.go(); }
  await hold(THREE[world]); await sleep(1300);
  if (M('three')) { await s.still(); await s.snap('three'); await s.go(); }
  // scope: the thumb is held on the Scope ring
  const ads = await page.evaluate(() => window.__look.centre('#hud [data-act="ads"]'));
  if (!ads) note('no Scope ring');
  else if (M('scope')) {
    await s.touch('touchStart', ads);
    await page.waitForFunction(() => window.__pt.G.self.ads >= 1, null, { timeout: 8000 }).catch(() => note('the scope never came up'));
    await sleep(500); await s.still(); await s.snap('scope'); await s.go(); await s.touch('touchEnd'); await sleep(600);
  }
  // fire: the thumb is on Fire; the frame of a shot is held
  const fire = await page.evaluate(() => window.__look.centre('#hud [data-act="fire"]'));
  if (!fire) note('no Fire ring');
  else if (M('fire')) {
    await page.evaluate(() => { window.__look.armShot = true; });
    await s.touch('touchStart', fire);
    await page.waitForFunction(() => window.__fz.on, null, { polling: 100, timeout: 8000 }).catch(() => note('no shot left the blaster'));
    await s.snap('fire'); await s.go(); await s.touch('touchEnd'); await sleep(500);
  }
  // reload: a few rounds are fired for real (the host counts them), then the reload is held a third of the way in
  if (fire && M('reload')) {
    await s.touch('touchStart', fire);
    await page.waitForFunction(() => { const q = window.__pt.G.self, g = window.__pt.C.WEAPONS[q.weapon]; return q.ammo[q.weapon] <= g.mag - 3; }, null, { timeout: 12000 }).catch(() => note('three rounds did not leave'));
    await s.touch('touchEnd'); await sleep(350);
    const rl = await page.evaluate(() => { const pt = window.__pt, g = pt.G, q = g.self, ok = pt.mods.Client.reload();
      window.__fz.when = () => q.reloadDur > 0 && 1 - (q.reloadUntil - g.now) / q.reloadDur >= 0.3; return ok; });
    await page.waitForFunction(() => window.__fz.on, null, { polling: 100, timeout: 8000 }).catch(() => note('no reload (' + rl + ')'));
    await s.snap('reload'); await s.go(); await sleep(2600);
  }
  // hit: the drones fight again, close; the frame just after one hits me is held. If none does in 12 s the host's own
  // message for a hit is given to the client by hand (same path, same picture), and the report says so.
  if (M('hit')) {
    await page.evaluate((sp) => { const L = window.__look; L.heal(); L.hold(null); L.put(sp); L.armHurt = true; }, [[-12, 2.4], [4, 2.8], [18, 2.6]]);
    const got = await page.waitForFunction(() => window.__fz.on, null, { polling: 100, timeout: 12000 }).then(() => true, () => false);
    if (!got) {
      note('no drone hit me in 12 s: the hit was given by hand');
      await page.evaluate(() => { const pt = window.__pt, G = pt.G, H = pt.mods.Host.H, me = [...H.players.values()].find((p) => !p.bot), bot = [...H.players.values()].find((p) => p.bot && p.alive);
        me.hp = 58; pt.mods.Client.onMessage({ t: 'dmg', to: G.meId, by: bot.id, amt: 42, src: 'pulse', zone: 'body', hp: 58, absorbed: 0 }); });
      await page.waitForFunction(() => window.__fz.on, null, { polling: 100, timeout: 5000 }).catch(() => note('the hit by hand did not show'));
    }
    await s.snap('hit');
  }
  await s.p.ctx.close();
}

async function boss(browser, srv, world, W, H, report) {
  const s = await open(browser, srv, world, W, H, {}, report), page = s.page, note = (t) => report.notes.push(`${world} ${W}x${H} boss: ${t}`);
  await page.evaluate((world) => window.__pt.mods.Flow.practice({ mode: 'horde', world, space: 'room', mins: 10 }), world);
  const skip = await page.evaluate(() => window.__pt.mods.Host.skipToWave(5)); if (!skip) note('skipToWave refused');
  await page.waitForFunction(() => window.__pt.G.phase === 'play', null, { timeout: 60000 });
  const up = await page.waitForFunction(() => { const w = window.__pt.G.ents.wave, v = w && w.boss != null ? window.__pt.G.players.get(w.boss) : null; return !!v && v.alive && !v.guard; }, null, { timeout: 40000 }).then(() => true, () => false);
  if (!up) note('the boss did not arrive');
  await sleep(1800);
  await page.evaluate(() => { const pt = window.__pt, G = pt.G, v = G.players.get(G.ents.wave.boss), b = pt.C.bossOf(v.boss); if (v) window.__a.lookAt(v.rx, 0.8 * (b ? b.size : 1), v.rz); });
  await sleep(900); await s.still(); await s.snap('boss');
  await s.p.ctx.close();
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await startServer(0), report = { tag: TAG, shots: [], notes: [], errors: [] };
  const browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile(SCENE)] });
  for (const world of WORLDS) for (const [W, H] of SIZES) {
    for (const kind of ONLY) {
      try { if (kind === 'boss') await boss(browser, srv, world, W, H, report); else await play(browser, srv, world, W, H, report, kind); }
      catch (e) { report.notes.push(`${world} ${W}x${H} ${kind}: stopped: ${String(e && e.message || e).slice(0, 300)}`); }
    }
  }
  await browser.close(); await srv.close();
  console.log(JSON.stringify(report, null, 1));
})().catch((e) => { console.error(e); process.exit(2); });
