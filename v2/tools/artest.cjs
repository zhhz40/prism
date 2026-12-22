// Real-world (camera) mode, tested without a phone: a fake phone feeds the page exact W3C orientation angles, a fake
// GPS and Chromium's fake camera, and the test checks the whole chain — sensors -> aim -> 3D overlay -> hits.
//   node tools/artest.cjs [pose] [solo] [duo] [vision] [--no-build] [--scene room|street|person|nobody]
// --scene puts a real photo in the fake camera, so the screenshots show how the game looks over a real place.
// pose: holding angles become the right yaw / pitch / roll, and a point in the world lands on the right screen pixel.
// solo: camera practice against drones — aim the phone at a drone, pull the trigger, the hit counts.
// duo:  two phones 12 m apart in one match — the host aims at the friend and tags them; aiming away does not.
// vision (needs the network; not in the default run): the real person detector on a fake camera picture. With a
//   person in the sights the tag counts; with nobody in the picture (the friend is behind something real) it does not.
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const { ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { newPage, sleep } = require('./browser.cjs');

const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const argv = process.argv.slice(2);
const flag = (n) => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : null; };
const SCENE = flag('--scene');
const SCALE = Number(flag('--scale')) || 1;   // 2 for screenshots a person will look at
const wanted = argv.filter((a, i) => !a.startsWith('--') && argv[i - 1] !== '--scene' && argv[i - 1] !== '--scale');
const SHOTS = path.join(ROOT, 'shots');

/** Runs in the page before the game boots. window.__phone.look(yaw, pitch, roll) = "hold the phone so the camera
 *  looks this way" (compass yaw, pitch up +, roll clockwise + as the player sees it), for a phone held in landscape. */
function fakePhone(cfg) {
  const D = Math.PI / 180;
  const P = { a: 90, b: 0, g: -90, abs: cfg.abs !== false, on: true, gps: cfg.gps !== false, lat: cfg.lat || 24.86, lon: cfg.lon || 67.01, acc: cfg.acc || 4, hold: cfg.hold == null ? 90 : cfg.hold, yaw: 0, pitch: 0, roll: 0 };
  P.look = (yaw, pitch, roll) => {
    P.yaw = yaw; P.pitch = pitch; P.roll = roll || 0;
    const ps = yaw * D, th = pitch * D, ro = (roll || 0) * D, A = P.hold * D;
    const c = [Math.sin(ps) * Math.cos(th), Math.cos(ps) * Math.cos(th), Math.sin(th)];          // camera direction (east, north, up)
    const u = [-Math.sin(ps) * Math.sin(th), -Math.cos(ps) * Math.sin(th), Math.cos(th)];        // "up" for zero roll
    const r = [Math.cos(ps), -Math.sin(ps), 0];                                                 // "right" for zero roll
    const sy = [0, 1, 2].map((i) => u[i] * Math.cos(ro) + r[i] * Math.sin(ro));                  // screen up
    const sx = [0, 1, 2].map((i) => r[i] * Math.cos(ro) - u[i] * Math.sin(ro));                  // screen right
    const xd = [0, 1, 2].map((i) => Math.cos(A) * sx[i] + Math.sin(A) * sy[i]);                  // device x in the world
    const yd = [0, 1, 2].map((i) => -Math.sin(A) * sx[i] + Math.cos(A) * sy[i]);                 // device y in the world
    const zd = c.map((v) => -v);
    const z0 = (v) => (Math.abs(v) < 1e-9 ? 0 : v);
    const R12 = z0(yd[0]), R22 = z0(yd[1]), R31 = z0(xd[2]), R32 = z0(yd[2]), R33 = z0(zd[2]), R21 = z0(xd[1]), R11 = z0(xd[0]);
    let al, be, ga;                                                                              // W3C: R = Rz(alpha) Rx(beta) Ry(gamma)
    const as = (v) => Math.asin(Math.max(-1, Math.min(1, v)));
    if (R33 > 0) { al = Math.atan2(-R12, R22); be = as(R32); ga = Math.atan2(-R31, R33); }
    else if (R33 < 0) { al = Math.atan2(R12, -R22); be = -as(R32); be += be >= 0 ? -Math.PI : Math.PI; ga = Math.atan2(R31, -R33); }
    else if (R31 > 0) { al = Math.atan2(-R12, R22); be = as(R32); ga = -Math.PI / 2; }
    else if (R31 < 0) { al = Math.atan2(R12, -R22); be = -as(R32); be += be >= 0 ? -Math.PI : Math.PI; ga = -Math.PI / 2; }
    else { al = Math.atan2(R21, R11); be = R32 > 0 ? Math.PI / 2 : -Math.PI / 2; ga = 0; }
    P.a = ((al / D) % 360 + 360) % 360; P.b = be / D; P.g = ga / D;
  };
  P.look(0, 0, 0);
  const fire = () => {
    if (!P.on) return;
    const init = { alpha: P.a, beta: P.b, gamma: P.g };
    try { if (P.abs) window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { ...init, absolute: true })); } catch (e) { /* no constructor */ }
    try { window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { ...init, alpha: P.abs ? P.a : (P.a + 37) % 360, absolute: false })); } catch (e) { /* no constructor */ }
  };
  window.setInterval(fire, 33);
  const pos = () => ({ coords: { latitude: P.lat, longitude: P.lon, accuracy: P.acc, altitude: null, altitudeAccuracy: null, heading: null, speed: null }, timestamp: Date.now() });
  const geo = {
    watchPosition(ok, err) { const tick = () => { if (P.gps) ok(pos()); else if (err) err({ code: 1, message: 'denied', PERMISSION_DENIED: 1, POSITION_UNAVAILABLE: 2, TIMEOUT: 3 }); }; window.setTimeout(tick, 60); return window.setInterval(tick, 500); },
    clearWatch(id) { window.clearInterval(id); },
    getCurrentPosition(ok, err) { window.setTimeout(() => { if (P.gps) ok(pos()); else if (err) err({ code: 1, message: 'denied' }); }, 60); },
  };
  try { Object.defineProperty(navigator, 'geolocation', { value: geo, configurable: true }); } catch (e) { /* keep the real one */ }
  window.__phone = P;
}

function helpers() {
  const pt = window.__pt, G = pt.G, bus = pt.bus, C = pt.C, DEG = Math.PI / 180;
  const mine = { shots: 0, hits: 0, kills: 0, hurt: 0, deaths: 0 };
  bus.on('shot', (p) => { if (p && p.mine) mine.shots++; });
  bus.on('hitconfirm', () => { mine.hits++; });
  bus.on('kill', (p) => { if (p && p.mine) mine.kills++; if (p && p.me) mine.deaths++; });
  bus.on('damage', (p) => { if (p && p.me) mine.hurt++; });
  const toasts = []; bus.on('toast', (p) => { toasts.push(p && p.text); });
  const foe = { shots: 0, near: 0 };                                        // drone trigger pulls, and those aimed my way
  bus.on('shot', (p) => {
    if (!p || p.mine || !p.o || !p.d) return;
    foe.shots++;
    const ex = G.self.x - p.o[0], ez = G.self.z - p.o[2], along = ex * p.d[0] + ez * p.d[2];
    if (along > 0 && Math.abs(ex * p.d[2] - ez * p.d[0]) < 2.5) foe.near++;  // the shot passes within 2.5 m of me
  });
  const wrap = (d) => ((d % 360) + 540) % 360 - 180;
  /** Where a world point (bearing/pitch from my eye, metres away) lands on the stage, per the engine. */
  function project(bearing, pitch, dist) {
    const R = pt.ctx.R; if (!R) return null;
    const b = bearing * DEG, p = pitch * DEG, h = Math.cos(p) * dist;
    const out = { x: 0, y: 0, behind: false };
    R.toScreen(G.self.x + Math.sin(b) * h, C.EYE + Math.sin(p) * dist, G.self.z - Math.cos(b) * h, out);
    return { x: out.x, y: out.y, behind: !!out.behind };
  }
  let auto = null, offset = 0;
  /** Point the phone at the nearest drone (leading it a little) and pull the trigger. */
  function hunt(on) {
    if (auto) { clearInterval(auto); auto = null; }
    if (!on) return;
    offset = wrap(G.pose.yaw - window.__phone.yaw);
    auto = setInterval(() => {
      if (G.phase !== 'play' || !G.self.alive) return;
      let best = null, bd = 1e9;
      for (const q of G.players.values()) { if (q.isMe || !q.foe || !q.alive || q.guard) continue; const d = Math.hypot(q.rx - G.self.x, q.rz - G.self.z); if (d < bd) { bd = d; best = q; } }
      if (!best) return;
      const dx = best.rx - G.self.x, dz = best.rz - G.self.z;
      const yaw = Math.atan2(dx, -dz) / DEG, pitch = Math.atan2(1.0 - C.EYE, Math.hypot(dx, dz)) / DEG;
      window.__phone.look(yaw - offset, pitch, 0);
      const s = G.self;
      if (s.ammo[s.weapon] <= 0 && !(s.reloadUntil > G.now)) pt.mods.Client.reload();
      else if (Math.abs(wrap(G.self.yaw - yaw)) < 2.5) pt.mods.Client.fire();
    }, 50);
  }
  const state = () => ({
    phase: G.phase, world: G.world, pose: { ok: G.pose.ok, yaw: +(+G.pose.yaw).toFixed(1), pitch: +(+G.pose.pitch).toFixed(1), roll: +(+(G.pose.roll || 0)).toFixed(1), heading: G.pose.heading, camera: G.pose.camera, anchor: G.pose.anchor, acc: G.pose.acc, fix: !!G.pose.fix, err: G.pose.err, seen: G.pose.seen },
    self: { x: +G.self.x.toFixed(2), z: +G.self.z.toFixed(2), yaw: +G.self.yaw.toFixed(1), pitch: +G.self.pitch.toFixed(1), hp: G.self.hp, alive: G.self.alive, target: G.self.target },
    players: [...G.players.values()].map((q) => ({ id: q.id, name: q.name, bot: q.bot, x: +(+q.rx).toFixed(1), z: +(+q.rz).toFixed(1), hp: q.hp, alive: q.alive, foe: q.foe })),
    lobby: G.lobby, origin: G.origin, mine: { ...mine }, errors: pt.errors.slice(), toasts: toasts.slice(-4),
    view: { w: pt.View.w, h: pt.View.h, rot: pt.View.rot, angle: pt.View.screenAngle(), so: window.screen.orientation ? window.screen.orientation.angle : null },
    cam: (() => { const v = document.getElementById('cam'); return v ? { w: v.videoWidth, h: v.videoHeight, paused: v.paused } : null; })(),
    bodyAr: document.body.classList.contains('ar'), fov: G.cfg.arFov,
  });
  window.__a = { mine, foe, project, hunt, state, wrap };
  return true;
}

async function phonePage(browser, url, o = {}) {
  const p = await newPage(browser, { w: o.w || 844, h: o.h || 390, touch: true, vision: !!o.vision, scale: SCALE });
  await p.page.addInitScript(fakePhone, { abs: o.abs, gps: o.gps, lat: o.lat, lon: o.lon, acc: o.acc, hold: 90 });
  if ((o.w || 844) > (o.h || 390)) {   // a phone in landscape reports screen angle 90
    const cdp = await p.ctx.newCDPSession(p.page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: o.w || 844, height: o.h || 390, deviceScaleFactor: SCALE, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  }
  await p.page.goto(url);
  await p.page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 });
  await p.page.evaluate(helpers);
  return p;
}
const st = (page) => page.evaluate(() => window.__a.state());
const until = (page, fn, arg, ms = 15000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
const wrap = (d) => ((d % 360) + 540) % 360 - 180;
const look = async (page, yaw, pitch, roll = 0, settle = 700) => { await page.evaluate(([y, p, r]) => window.__phone.look(y, p, r), [yaw, pitch, roll]); await sleep(settle); };

function scenario(name) {
  const s = { name, ok: true, checks: [], shots: [], notes: [] };
  s.check = (what, ok, got) => { s.checks.push({ what, ok: !!ok, got }); if (!ok) s.ok = false; return !!ok; };
  s.shot = async (page, label) => { const f = path.join(SHOTS, `ar-${name}-${label}${SCENE ? '@' + SCENE : ''}.png`); await page.screenshot({ path: f }); s.shots.push(f); };
  return s;
}

const SC = {
  async pose(browser, base) {
    const s = scenario('pose');
    for (const v of [{ tag: 'landscape-compass', w: 844, h: 390, abs: true }, { tag: 'landscape-nocompass', w: 844, h: 390, abs: false }, { tag: 'portrait-locked', w: 390, h: 844, abs: true }]) {
      const p = await phonePage(browser, base + '&seed=4', { w: v.w, h: v.h, abs: v.abs, gps: false });
      await p.page.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 2, botLevel: 1, mins: 3 }));
      const play = await until(p.page, () => window.__pt.G.phase === 'play', null, 25000);
      let a = await st(p.page);
      s.check(v.tag + ': camera practice starts in the real world', play && a.world === 'ar', [a.phase, a.world, a.toasts, a.pose.err]);
      if (!play || a.world !== 'ar') { await s.shot(p.page, v.tag + '-failed'); await p.ctx.close(); continue; }
      s.check(v.tag + ': camera is live', a.pose.camera && a.cam && a.cam.w > 0, a.cam);
      s.check(v.tag + ': page shows the camera (body.ar)', a.bodyAr, a.bodyAr);
      s.check(v.tag + ': sensors report a pose', a.pose.ok, a.pose);
      s.check(v.tag + ': sensor screen angle is 90', a.view.angle === 90, a.view);
      s.check(v.tag + ': no GPS means anchor mode', a.pose.anchor === true, a.pose.anchor);
      await look(p.page, 0, 0); const n = await st(p.page);
      await look(p.page, 90, 0); const e = await st(p.page);
      await look(p.page, 200, 0); const sw = await st(p.page);
      await look(p.page, 0, -30); const dn = await st(p.page);
      await look(p.page, 0, 30); const up = await st(p.page);
      await look(p.page, 0, 0, 20); const ro = await st(p.page);
      await look(p.page, 0, 0); const back = await st(p.page);
      if (v.abs) s.check(v.tag + ': facing north reads ~0', Math.abs(wrap(n.pose.yaw)) < 4, n.pose.yaw);
      s.check(v.tag + ': turning right 90 adds 90 to yaw', Math.abs(wrap(e.pose.yaw - n.pose.yaw - 90)) < 4, [n.pose.yaw, e.pose.yaw]);
      s.check(v.tag + ': turning to 200 reads +200', Math.abs(wrap(sw.pose.yaw - n.pose.yaw - 200)) < 4, [n.pose.yaw, sw.pose.yaw]);
      s.check(v.tag + ': level reads pitch ~0', Math.abs(n.pose.pitch) < 3, n.pose.pitch);
      s.check(v.tag + ': tilting down 30 reads -30', Math.abs(dn.pose.pitch + 30) < 4, dn.pose.pitch);
      s.check(v.tag + ': tilting up 30 reads +30', Math.abs(up.pose.pitch - 30) < 4, up.pose.pitch);
      s.check(v.tag + ': pitch does not disturb yaw', Math.abs(wrap(up.pose.yaw - n.pose.yaw)) < 4 && Math.abs(wrap(dn.pose.yaw - n.pose.yaw)) < 4, [n.pose.yaw, dn.pose.yaw, up.pose.yaw]);
      s.check(v.tag + ': rolling 20 reads |roll| ~20', Math.abs(Math.abs(ro.pose.roll) - 20) < 4, ro.pose.roll);
      s.check(v.tag + ': roll does not disturb yaw or pitch', Math.abs(wrap(ro.pose.yaw - n.pose.yaw)) < 4 && Math.abs(ro.pose.pitch) < 4, ro.pose);
      s.check(v.tag + ': aim follows the phone', Math.abs(wrap(back.self.yaw - back.pose.yaw)) < 2 && Math.abs(back.self.pitch - back.pose.pitch) < 2, [back.self, back.pose]);
      // Overlay registration: where should a point 20 m away land on screen?
      const W = n.view.w, H = n.view.h, f = (W / 2) / Math.tan((n.fov / 2) * Math.PI / 180), t10 = Math.tan(10 * Math.PI / 180) * f;
      const proj = (b, pi) => p.page.evaluate(([bb, pp]) => window.__a.project(bb, pp, 20), [b, pi]);
      const base0 = back.pose.yaw;
      const c0 = await proj(base0, 0), r10 = await proj(base0 + 10, 0), u10 = await proj(base0, 10), behind = await proj(base0 + 180, 0);
      const near = (q, x, y, tol = 9) => q && Math.abs(q.x - x) < tol && Math.abs(q.y - y) < tol;
      s.check(v.tag + ': a point dead ahead is at the screen centre', near(c0, W / 2, H / 2), [c0, W / 2, H / 2]);
      s.check(v.tag + ': 10 deg right lands right by f*tan(10)', near(r10, W / 2 + t10, H / 2), [r10, W / 2 + t10, H / 2]);
      s.check(v.tag + ': 10 deg up lands above by f*tan(10)', near(u10, W / 2, H / 2 - t10), [u10, W / 2, H / 2 - t10]);
      s.check(v.tag + ': a point behind me is flagged behind', behind && behind.behind === true, behind);
      await look(p.page, 0, 0, 20);
      const rr = await proj(base0 + 10, 0), cs = Math.cos(20 * Math.PI / 180), sn = Math.sin(20 * Math.PI / 180);
      // Phone rolled clockwise -> the world appears turned anticlockwise: a point on the right moves up.
      s.check(v.tag + ': rolled phone keeps the overlay glued to the world', near(rr, W / 2 + t10 * cs, H / 2 - t10 * sn, 11), [rr, W / 2 + t10 * cs, H / 2 - t10 * sn]);
      await look(p.page, 0, -10);
      const pd = await proj(base0, 0);
      s.check(v.tag + ': tilting down 10 moves the horizon up by f*tan(10)', near(pd, W / 2, H / 2 - t10, 11), [pd, W / 2, H / 2 - t10]);
      await look(p.page, 0, 0);
      await s.shot(p.page, v.tag);
      a = await st(p.page);
      s.check(v.tag + ': no errors', !a.errors.length && !p.errors.length, [a.errors, p.errors]);
      s.notes.push(v.tag + ' ' + JSON.stringify({ view: a.view, pose: a.pose }));
      await p.ctx.close();
    }
    return s;
  },

  async solo(browser, base) {
    const s = scenario('solo'), p = await phonePage(browser, base + '&seed=9', { abs: true, gps: false });
    await p.page.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 3, botLevel: 1, mins: 3 }));
    const play = await until(p.page, () => window.__pt.G.phase === 'play', null, 25000);
    let a = await st(p.page);
    s.check('camera practice starts', play && a.world === 'ar', [a.phase, a.world, a.toasts]);
    if (play && a.world === 'ar') {
      const d = a.players.filter((q) => q.bot).map((q) => Math.hypot(q.x - a.self.x, q.z - a.self.z));
      s.check('drones stand 4-30 m around me', d.length === 3 && d.every((x) => x > 3 && x < 32), d);
      await p.page.evaluate(() => window.__a.hunt(true));
      const hit = await until(p.page, () => window.__a.mine.hits > 0, null, 40000);
      await s.shot(p.page, 'fight');
      // The scope button sits under the left thumb and zooms the camera picture and the 3D view together.
      const ab = await p.page.evaluate(() => { const r = document.querySelector('#hud [data-act="ads"]').getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, left: r.left + r.width / 2 < innerWidth / 2, shown: r.width > 40 }; });
      const fb = await p.page.evaluate(() => { const f = document.querySelector('#hud [data-act="fire"]').getBoundingClientRect(), r = document.querySelector('#hud [data-act="reload"]').getBoundingClientRect(); return { fire: f.left + f.width / 2 > innerWidth / 2, reload: r.left + r.width / 2 > innerWidth / 2 && r.right <= f.left + 4 }; });
      s.check('scope on the left, fire on the right, reload beside fire', ab.shown && ab.left && fb.fire && fb.reload, [ab, fb]);
      await p.page.touchscreen.tap(ab.x, ab.y); await sleep(900);
      const zin = await p.page.evaluate(() => ({ zoom: window.__pt.ctx.R.camZoom, css: document.getElementById('cam').style.transform, ads: window.__pt.G.self.ads }));
      s.check('the scope zooms the camera', zin.zoom > 1.05 && /scale/.test(zin.css) && zin.ads > 0.6, zin);
      await s.shot(p.page, 'scoped');
      await p.page.touchscreen.tap(ab.x, ab.y); await sleep(700);
      const zout = await p.page.evaluate(() => ({ zoom: window.__pt.ctx.R.camZoom, css: document.getElementById('cam').style.transform }));
      s.check('releasing the scope restores the camera', zout.zoom === 1 && !zout.css, zout);
      const tag = await until(p.page, () => window.__a.mine.kills > 0, null, 60000);
      a = await st(p.page);
      s.check('aiming the phone at a drone and firing hits it', hit, a.mine);
      s.check('a drone can be tagged', tag, a.mine);
      // Rookies in the real world land about one shot in twenty, and a drone that keeps getting tagged starts over
      // far away with an unsteady aim. So: they must be shooting my way while I fight, and once I stop shooting
      // (all three alive, closing in, aim settling: about one hit every 6 s) I must get hurt. 60 s leaves no room
      // for luck; the wait ends at the first hit.
      const foe = await p.page.evaluate(() => ({ ...window.__a.foe }));
      s.check('drones shoot at me while I fight', foe.near >= 5, foe);
      await p.page.evaluate(() => window.__a.hunt(false));
      const hurt = await until(p.page, () => window.__a.mine.hurt > 0, null, 60000);
      a = await st(p.page);
      s.check('drones fight back', hurt, a.mine.hurt);
      s.check('I stay at the anchor', Math.hypot(a.self.x, a.self.z) < 0.5, a.self);
      await s.shot(p.page, 'late');
    }
    s.check('no errors', !a.errors.length && !p.errors.length, [a.errors, p.errors]);
    await p.ctx.close(); return s;
  },

  async duo(browser, base) {
    const s = scenario('duo'), LAT = 24.86, LON = 67.01, north = 12 / 110540;
    const a = await phonePage(browser, base + '&local=1', { abs: true, gps: true, lat: LAT, lon: LON, acc: 4 });
    await a.page.evaluate(() => { window.__pt.G.profile.name = 'ALPHA'; });
    let code = null, err = null;
    try { code = await a.page.evaluate(() => window.__pt.mods.Flow.host({ mode: 'ffa', world: 'ar', hit: 'gps', mins: 3 })); } catch (e) { err = e.message; }
    s.check('host opens a real-world lobby', /^[A-Z]{4}$/.test(code || ''), err || code);
    if (!code) { await a.ctx.close(); return s; }
    const page = await a.ctx.newPage(), berr = [];
    page.on('pageerror', (e) => berr.push(String(e.message || e)));
    await page.addInitScript(() => { try { window.localStorage.removeItem('prismtag2:profile'); } catch (e) { /* none */ } });
    await page.addInitScript(fakePhone, { abs: true, gps: true, lat: LAT + north, lon: LON, acc: 4, hold: 90 });
    const cdp = await a.ctx.newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: SCALE, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
    await page.goto(base + '&local=1'); await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 }); await page.evaluate(helpers);
    await page.evaluate(() => { window.__pt.G.profile.name = 'BRAVO'; });
    let jerr = null; try { await page.evaluate((c) => window.__pt.mods.Flow.join(c), code); } catch (e) { jerr = e.message; }
    s.check('friend joins by code', !jerr, jerr);
    s.check('both are in the lobby', await until(a.page, () => window.__pt.G.lobby.players.length === 2, null, 15000), (await st(a.page)).lobby);
    const before = await st(a.page);
    s.check('start is blocked until everyone shares location', before.lobby.canStart === false && !!before.lobby.why, [before.lobby.canStart, before.lobby.why]);
    await s.shot(a.page, 'lobby-before');
    const ra = await a.page.evaluate(() => window.__pt.mods.Flow.prepAR()), rb = await page.evaluate(() => window.__pt.mods.Flow.prepAR());
    s.check('host phone grants camera + motion + location', ra && ra.camera && ra.motion && ra.gps, ra);
    s.check('friend phone grants camera + motion + location', rb && rb.camera && rb.motion && rb.gps, rb);
    const ready = await until(a.page, () => window.__pt.G.lobby.canStart === true, null, 15000);
    s.check('start unlocks once both have a fix', ready, (await st(a.page)).lobby);
    await s.shot(a.page, 'lobby-ready');
    await a.page.evaluate(() => window.__pt.mods.Flow.start());
    const pa = await until(a.page, () => window.__pt.G.phase === 'play', null, 20000), pb = await until(page, () => window.__pt.G.phase === 'play', null, 20000);
    s.check('both phones reach play', pa && pb, [(await st(a.page)).phase, (await st(page)).phase]);
    await sleep(1500);
    let A = await st(a.page), B = await st(page);
    s.check('both are in the real world', A.world === 'ar' && B.world === 'ar', [A.world, B.world]);
    s.check('host stands 6 m south of the origin', Math.abs(A.self.x) < 1 && Math.abs(A.self.z - 6) < 1.2, A.self);
    s.check('friend stands 6 m north of the origin', Math.abs(B.self.x) < 1 && Math.abs(B.self.z + 6) < 1.2, B.self);
    const friend = A.players.find((q) => q.name === 'BRAVO');
    s.check('host sees the friend 12 m to the north', friend && Math.abs(friend.x) < 1.2 && Math.abs(friend.z + 6) < 1.5, friend);
    // Host looks north at the friend; friend looks south at the host.
    await look(a.page, 0, 0); await look(page, 180, 0);
    A = await st(a.page);
    const mark = await a.page.evaluate(() => window.__a.project(0, 0, 12));
    s.check('friend marker sits at the host screen centre', mark && Math.abs(mark.x - A.view.w / 2) < 12, mark);
    await a.page.bringToFront(); await sleep(400); await s.shot(a.page, 'host-aims-at-friend');
    // Aim away first: nothing may be tagged.
    await look(a.page, 90, 0);
    for (let i = 0; i < 6; i++) { await a.page.evaluate(() => window.__pt.mods.Client.fire()); await sleep(180); }
    await sleep(500);
    B = await st(page);
    s.check('firing while aiming away does not hurt the friend', B.mine.hurt === 0 && B.self.hp === 100, [B.mine.hurt, B.self.hp]);
    await look(a.page, 0, 0);
    for (let i = 0; i < 40 && (await st(page)).mine.deaths === 0; i++) { await a.page.evaluate(() => { const g = window.__pt.G.self; if (g.ammo[g.weapon] <= 0) window.__pt.mods.Client.reload(); else window.__pt.mods.Client.fire(); }); await sleep(170); }
    A = await st(a.page); B = await st(page);
    s.check('firing while aiming at the friend hurts them', B.mine.hurt > 0, B.mine);
    s.check('the friend goes down and the host gets the tag', B.mine.deaths > 0 && A.mine.kills > 0, [A.mine, B.mine]);
    await s.shot(a.page, 'host-after'); await page.bringToFront(); await sleep(300); await s.shot(page, 'friend-down');
    s.check('host has no errors', !A.errors.length && !a.errors.length, [A.errors, a.errors]);
    s.check('friend has no errors', !B.errors.length && !berr.length, [B.errors, berr]);
    await a.ctx.close(); return s;
  },
};

/** A looping fake-camera clip made from a public sample photo (downloaded once into .tmp/, never committed). */
const fit = (w, h) => `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
const CLIPS = {
  person: { url: 'https://storage.googleapis.com/mediapipe-assets/pose.jpg', vf: fit(640, 360), t: '2', r: '10' },
  nobody: { url: 'https://storage.googleapis.com/mediapipe-tasks/object_detector/cat_and_dog.jpg', vf: fit(640, 360), t: '2', r: '10' },
  room: { url: 'https://commons.wikimedia.org/wiki/Special:FilePath/Living_room.jpg?width=1280', vf: fit(1280, 720), t: '1', r: '5' },
  street: { url: 'https://commons.wikimedia.org/wiki/Special:FilePath/Abbey_Road_Zebra_crossing_2004-01.jpg?width=1280', vf: fit(1280, 720), t: '1', r: '5' },
};
function clipFile(name) {
  if (!CLIPS[name]) throw new Error('unknown scene: ' + name + ' (have: ' + Object.keys(CLIPS).join(', ') + ')');
  const dir = path.join(ROOT, '.tmp', 'clips'), jpg = path.join(dir, name + '.jpg'), y4m = path.join(dir, name + '.y4m'), c = CLIPS[name];
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(y4m)) {
    if (!fs.existsSync(jpg)) execFileSync('curl', ['-sSL', '--fail', '--max-time', '60', '-A', 'test-asset-fetch/1.0', '-o', jpg, c.url]);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-loop', '1', '-i', jpg, '-t', c.t, '-r', c.r, '-vf', c.vf, '-pix_fmt', 'yuv420p', y4m]);
  }
  return y4m;
}

/** Two phones in one real-world match with camera-confirmed tags; the host's camera shows `clip`. */
async function visionDuel(s, base, clip, hit) {
  const tag = clip + '/' + hit, LAT = 24.86, LON = 67.01, north = 12 / 110540;
  const launch = { args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile(clip)] };
  if (process.env.HTTPS_PROXY) launch.proxy = { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' };
  const browser = await chromium.launch(launch);
  try {
    const a = await phonePage(browser, base + '&local=1', { abs: true, gps: true, lat: LAT, lon: LON, acc: 4, vision: true });
    await a.page.evaluate(() => { window.__pt.G.profile.name = 'ALPHA'; });
    const code = await a.page.evaluate((h) => window.__pt.mods.Flow.host({ mode: 'ffa', world: 'ar', hit: h, mins: 3 }), hit);
    const page = await a.ctx.newPage(), berr = [];
    page.on('pageerror', (e) => berr.push(String(e.message || e)));
    await page.addInitScript(() => { try { window.localStorage.removeItem('prismtag2:profile'); } catch (e) { /* none */ } });
    await page.addInitScript(fakePhone, { abs: true, gps: true, lat: LAT + north, lon: LON, acc: 4, hold: 90 });
    const cdp = await a.ctx.newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: SCALE, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
    await page.goto(base + '&local=1'); await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 }); await page.evaluate(helpers);
    await page.evaluate(() => { window.__pt.G.profile.name = 'BRAVO'; });
    await page.evaluate((c) => window.__pt.mods.Flow.join(c), code);
    await until(a.page, () => window.__pt.G.lobby.players.length === 2, null, 15000);
    await a.page.evaluate(() => window.__pt.mods.Flow.prepAR()); await page.evaluate(() => window.__pt.mods.Flow.prepAR());
    await until(a.page, () => window.__pt.G.lobby.canStart === true, null, 15000);
    await a.page.bringToFront();
    await a.page.evaluate(() => window.__pt.mods.Flow.start());
    const play = await until(a.page, () => window.__pt.G.phase === 'play', null, 20000) && await until(page, () => window.__pt.G.phase === 'play', null, 20000);
    s.check(tag + ': both phones reach play', play, [(await st(a.page)).phase, (await st(page)).phase]);
    if (!play) return;
    await look(a.page, 0, 0); await look(page, 180, 0);
    // The detector downloads ~8 MB on first use and then looks at the camera a few times a second.
    const want = clip === 'person';
    const ready = await until(a.page, () => window.__pt.G.pose.seen === true || window.__pt.G.pose.seen === false, null, 90000);
    let A = await st(a.page);
    s.check(tag + ': the person detector is running on the host phone', ready, [A.pose, await a.page.evaluate(() => window.__pt.G.pose.vision)]);
    const settled = await until(a.page, (w) => window.__pt.G.pose.seen === w, want, 20000);
    A = await st(a.page);
    s.check(tag + (want ? ': the camera sees a person in the sights' : ': the camera sees nobody in the sights'), settled, A.pose.seen);
    await s.shot(a.page, clip + '-' + hit);
    for (let i = 0; i < 24 && (await st(page)).mine.deaths === 0; i++) { await a.page.evaluate(() => { const g = window.__pt.G.self; if (g.ammo[g.weapon] <= 0) window.__pt.mods.Client.reload(); else window.__pt.mods.Client.fire(); }); await sleep(170); }
    await sleep(500);
    A = await st(a.page); const B = await st(page);
    const counts = want || hit === 'gps';
    if (counts) s.check(tag + ': pulling the trigger on the friend tags them', B.mine.hurt > 0 && A.mine.hits > 0, [A.mine, B.mine]);
    else s.check(tag + ': the friend is behind something real, so the trigger does nothing', B.mine.hurt === 0 && B.self.hp === 100 && A.mine.hits === 0, [A.mine, B.mine, B.self.hp]);
    s.check(tag + ': no errors', !A.errors.length && !a.errors.length && !B.errors.length && !berr.length, [A.errors, a.errors, B.errors, berr]);
  } finally { await browser.close(); }
}
SC.vision = async (browser, base) => {
  const s = scenario('vision');
  for (const [clip, hit] of [['person', 'both'], ['nobody', 'both'], ['person', 'cam'], ['nobody', 'gps']]) {
    try { await visionDuel(s, base, clip, hit); } catch (e) { s.check(clip + '/' + hit + ': ran to the end', false, String(e && e.message || e).split('\n')[0]); }
  }
  return s;
};

// tools/show.cjs borrows the fake phone and the scene clips for its pictures.
module.exports = { fakePhone, helpers, clipFile, ARGS };
if (require.main === module) (async () => {
  if (!argv.includes('--no-build')) execFileSync('node', [path.join(ROOT, 'build.cjs')], { stdio: 'inherit' });
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = await startServer(0), base = srv.url + '/dist/index.html?test=1';
  const browser = await chromium.launch({ args: SCENE ? [...ARGS, '--use-file-for-fake-video-capture=' + clipFile(SCENE)] : ARGS });
  const out = [];
  for (const name of (wanted.length ? wanted : ['pose', 'solo', 'duo'])) {
    const t0 = Date.now(); let r;
    try { r = SC[name] ? await SC[name](browser, base) : { name, ok: false, checks: [{ what: 'known scenario', ok: false, got: name }], shots: [], notes: [] }; }
    catch (e) { r = { name, ok: false, checks: [{ what: 'scenario ran to the end', ok: false, got: String(e && e.message || e).split('\n')[0] }], shots: [], notes: [] }; }
    r.secs = Math.round((Date.now() - t0) / 1000); delete r.check; delete r.shot;
    out.push(r);
    const bad = r.checks.filter((c) => !c.ok);
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ar:${r.name}  (${r.checks.length - bad.length}/${r.checks.length} checks, ${r.secs}s)`);
    for (const c of bad) console.log('   x ' + c.what + '  ->  ' + JSON.stringify(c.got).slice(0, 400));
  }
  await browser.close(); await srv.close();
  const file = path.join(ROOT, '.tmp', 'artest.json');
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log('report: ' + file);
  process.exit(out.every((r) => r.ok) ? 0 : 1);
})();
