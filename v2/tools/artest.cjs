// Real-world (camera) mode, tested without a phone: a fake phone feeds the page exact W3C orientation angles, a fake
// GPS and Chromium's fake camera, and the test checks the whole chain — sensors -> aim -> 3D overlay -> hits.
//   node tools/artest.cjs [pose] [solo] [duo] [onelife] [boss] [cover] [rules] [modes] [mixed] [vision] [--no-build] [--scene room|street|person|nobody]
// --scene puts a real photo in the fake camera, so the screenshots show how the game looks over a real place.
// pose: holding angles become the right yaw / pitch / roll, and a point in the world lands on the right screen pixel.
// solo: camera practice against drones — aim the phone at a drone, pull the trigger, the hit counts.
// duo:  two phones 12 m apart in one match — the host aims at the friend and tags them; aiming away does not.
// onelife: two phones and a drone in a one-life round — the friend is tagged out and watches a grey camera picture,
//   the host tags the drone, the round ends ("last"): VICTORY and DEFEAT over the camera, then the results.
// boss: a boss wave in a room (test hook) — the boss and later the three upgrades are drawn inside the camera view
//   at room distances; one upgrade is taken by turning the phone to it and firing.
// cover: real things hide bots (SPEC, the real room), with the true distances of a made-up room in place of the depth
//   network (tools/coverscene.cjs): the floor look, a bot in the open, behind a sofa, behind a wardrobe, the picture
//   against the truth pixel by pixel, turning, scope, dark, the question, the switch, a phone that cannot, the yard.
// rules, modes, mixed: what real things do to shots, grenades and bots; a whole match alone of each mode with them; two phones,
//   one with them and one without (tools/coverrules.cjs). seats: a friend far off says where a bot is in his reach, and they come there.
//   spot: the same in a Room as the lobby opens it (the camera as the tag check, no phone is asked where it is): the host holds both friends at one spot.
// vision (needs the network; not in the default run): the real person detector on a fake camera picture. With a
//   person in the sights the tag counts; with nobody in the picture (the friend is behind something real) it does not.
// PT_OWN=1: every page looks for people by our own finder first, as an iPhone does: then the points of the body are there too (SPEC 11.2.4).
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process'), { pathToFileURL } = require('url');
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
      for (const q of G.players.values()) { if (q.isMe || !q.foe || !q.alive || q.guard || q.perk) continue; const d = Math.hypot(q.rx - G.self.x, q.rz - G.self.z); if (d < bd) { bd = d; best = q; } }   // an upgrade is no drone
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
  // ---- the feel round (SPEC 13)
  const says = [], perks = [], waves = [], kills = [];
  bus.on('say', (p) => { says.push(p && p.line); });
  bus.on('perk', (p) => { perks.push({ ...p, t: G.now }); });
  bus.on('wave', (p) => { waves.push({ ...p, t: G.now }); });
  bus.on('kill', (p) => { kills.push({ by: p.by, to: p.to, mine: !!p.mine, me: !!p.me, t: G.now }); });
  const text = (sel) => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
  const shown = (sel) => { const e = document.querySelector(sel); if (!e) return false; const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05; };
  /** Where a point of the world lands on the stage, and whether that is inside the picture. */
  function at(x, y, z) {
    const R = pt.ctx.R, out = { x: 0, y: 0, behind: false };
    R.toScreen(x, y, z, out);
    return { x: Math.round(out.x), y: Math.round(out.y), behind: !!out.behind, inside: !out.behind && out.x > 0 && out.x < pt.View.w && out.y > 0 && out.y < pt.View.h };
  }
  /** Hold the phone so the camera looks at a point of the world. */
  function lookAt(x, y, z) {
    const dx = x - G.self.x, dz = z - G.self.z, off = wrap(G.pose.yaw - window.__phone.yaw);
    window.__phone.look(Math.atan2(dx, -dz) / DEG - off, Math.atan2(y - C.EYE, Math.hypot(dx, dz)) / DEG, 0);
  }
  /** From the moment the result arrives, frame by frame for 3.4 s: the win moment over the camera, and when the results open. */
  function watchEnd() {
    const w = { t0: -1, frames: [], drawn: 0, seen: -1, done: false };
    const draw = () => { w.drawn++; if (!w.done) window.requestAnimationFrame(draw); };
    const tick = () => {
      const t = (performance.now() - w.t0) / 1000, hud = document.getElementById('hud'), title = document.getElementById('endTitle'), cam = document.getElementById('cam'), cs = getComputedStyle(cam);
      w.frames.push({ t, drawn: w.drawn, ending: hud.classList.contains('ending'), hud: getComputedStyle(hud).display !== 'none', word: text('#hudEndT'), wordShown: shown('#hudEnd'),
        controls: [...document.querySelectorAll('#hud [data-act]')].filter((e) => { const r = e.getBoundingClientRect(), c = getComputedStyle(e); return r.width > 1 && c.visibility !== 'hidden' && c.display !== 'none' && +c.opacity > 0.05; }).length,
        results: !!(title && title.getClientRects().length), ar: document.body.classList.contains('ar'), cam: cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.5 && cam.videoWidth > 0 && !cam.paused, grey: /grayscale/.test(cs.filter) });
      // 3.4 s at least; where the machine stalls (a frame can take seconds while a screenshot is made on a busy one)
      // until the results have been seen, 12 s at most: the game's clock is the frame's, so a stalled frame opens them late
      if (w.seen < 0 && w.frames[w.frames.length - 1].results) w.seen = t;
      if (t < 3.4 || (w.seen < 0 ? t < 12 : t < w.seen + 0.3)) window.setTimeout(tick, 40); else w.done = true;
    };
    bus.on('phase', (e) => { if (e && e.to === 'end' && w.t0 < 0) { w.t0 = performance.now(); window.setTimeout(tick, 40); window.requestAnimationFrame(draw); } });
    window.__a.end = w;
    return true;
  }
  window.__a = { mine, foe, project, hunt, state, wrap, says, perks, waves, kills, text, shown, at, lookAt, watchEnd };
  return true;
}

/** Another build of the game than the one in dist/ for this page: files under dist/ come from that folder. */
const otherBuild = (page, dir) => page.route(/\/dist\//, (r) => { const f = path.join(dir, decodeURIComponent(new URL(r.request().url()).pathname).split('/dist/')[1]); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); });
/** In the page (PT_OWN): our own finder first, before any look is asked for; and the points too, however slow this machine is. */
function ownFinder() { const t = setInterval(() => { const m = window.__pt && window.__pt.mods, V = m && m.Sensors && m.Sensors.vision; if (V) { V.ways = ['own', 'gl']; V.bodyMs = 1e9; clearInterval(t); } }, 10); }
async function phonePage(browser, url, o = {}) {
  const p = await newPage(browser, { w: o.w || 844, h: o.h || 390, touch: true, vision: !!o.vision, scale: SCALE });
  if (process.env.PT_OWN) await p.page.addInitScript(ownFinder);
  await p.page.addInitScript(fakePhone, { abs: o.abs, gps: o.gps, lat: o.lat, lon: o.lon, acc: o.acc, hold: 90 });
  if ((o.w || 844) > (o.h || 390)) {   // a phone in landscape reports screen angle 90
    const cdp = await p.ctx.newCDPSession(p.page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: o.w || 844, height: o.h || 390, deviceScaleFactor: SCALE, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  }
  if (o.dist) await otherBuild(p.page, o.dist);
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
  s.check = (what, ok, got) => { s.checks.push({ what, ok: !!ok, got }); if (process.env.PT_SAY) console.log(`  ${process.uptime().toFixed(0)} s ${ok ? 'ok' : 'FAIL'} ${what}`); if (!ok) s.ok = false; return !!ok; };      // PT_SAY=1: said as it goes, for a run that is cut off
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
      // a page that stood still for a second has the turn a little later: it is given 5 s to be there, and then it has to be
      const there = async (yaw, pitch, from, roll = 0) => { await look(p.page, yaw, pitch, roll); await until(p.page, ([y, t, f, r]) => { const q = window.__pt.G.pose; return (f === null || Math.abs(window.__a.wrap(q.yaw - f - y)) < 3) && Math.abs(q.pitch - t) < 2.5 && Math.abs(Math.abs(q.roll) - r) < 3; }, [yaw, pitch, from, roll], 5000); return st(p.page); };
      const n = await there(0, 0, v.abs ? 0 : null), e = await there(90, 0, n.pose.yaw), sw = await there(200, 0, n.pose.yaw), dn = await there(0, -30, null), up = await there(0, 30, null);
      const ro = await there(0, 0, n.pose.yaw, 20);
      const back = await there(0, 0, n.pose.yaw);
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
      // the scope is held (SPEC 13.18): up while the thumb is on it, down when the thumb lifts
      const thumbs = await p.ctx.newCDPSession(p.page);
      const thumb = (type) => thumbs.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: Math.round(ab.x), y: Math.round(ab.y), id: 7 }] });
      await thumb('touchStart'); await sleep(900);
      const zin = await p.page.evaluate(() => ({ zoom: window.__pt.ctx.R.camZoom, css: document.getElementById('cam').style.transform, ads: window.__pt.G.self.ads }));
      s.check('holding the scope zooms the camera', zin.zoom > 1.05 && /scale/.test(zin.css) && zin.ads > 0.6, zin);
      await s.shot(p.page, 'scoped');
      await thumb('touchEnd'); await sleep(700);
      const zout = await p.page.evaluate(() => ({ zoom: window.__pt.ctx.R.camZoom, css: document.getElementById('cam').style.transform }));
      s.check('lifting the thumb lowers the scope and restores the camera', zout.zoom === 1 && !zout.css, zout);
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
      const idle = await p.page.evaluate(() => { const V = window.__pt.mods.Sensors.vision; return [V.state, V.passes]; });
      s.check('alone with drones nobody is looked for: the finder of people is not even loaded', idle[0] === 'off' && idle[1] === 0, idle);
      // a match under 5 s is not kept (lastmatch.js), and the bots are quick to hit: play on until there is enough of it
      await p.page.evaluate(() => new Promise((done) => { let secs = 0, last = performance.now(); const t0 = last, f = () => { const n = performance.now(); if (n - last < 500 && window.__pt.G.phase === 'play') secs += n - last; last = n; if (secs > 7000 || n - t0 > 30000) done(); else requestAnimationFrame(f); }; requestAnimationFrame(f); }));
      const kept = await p.page.evaluate(async () => { const pt = window.__pt, was = pt.G.profile.last || null; pt.mods.Flow.leave(); for (let i = 0; i < 40 && !pt.G.profile.last; i++) await new Promise((r) => setTimeout(r, 50)); return { was, now: pt.G.profile.last, saved: JSON.parse(localStorage.getItem('prismtag2:profile')).last }; });
      s.check('how the match ran is kept for the phone check when it is over', !kept.was && kept.now && kept.now.secs > 5 && kept.now.end > 0 && kept.now.w > 0 && kept.now.find === 0 && JSON.stringify(kept.now) === JSON.stringify(kept.saved), kept);
    }
    s.check('no errors', !a.errors.length && !p.errors.length, [a.errors, p.errors]);
    await p.ctx.close();
    // The player says no to the camera question (the phone has a camera, and its motion sensors answer): the match
    // runs on the range, and the toast says how to allow the camera instead of sending them to "your phone".
    const d = await phonePage(browser, base + '&seed=9', { abs: true, gps: false });
    await d.page.evaluate(() => {
      navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('Permission denied', 'NotAllowedError'));
      // every toast that is shown is noted: on a slow machine it has gone before the match has started
      window.__said = []; new MutationObserver((all) => { for (const m of all) for (const n of m.addedNodes) { const el = n.nodeType === 1 && (n.matches('.sc-toast') ? n : n.querySelector('.sc-toast')); if (el && el.closest('#toasts')) window.__said.push(el.textContent); } }).observe(document.body, { childList: true, subtree: true });
    });
    await d.page.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 1, mins: 3 }));
    await until(d.page, () => ['countdown', 'play'].includes(window.__pt.G.phase), null, 20000);
    await sleep(300);
    const no = await d.page.evaluate(() => ({ phase: window.__pt.G.phase, world: window.__pt.G.world, toasts: window.__said }));
    s.check('camera refused: the match starts on the training range', ['countdown', 'play'].includes(no.phase) && no.world === 'sim', no);
    s.check('...and the toast says the camera was refused and how to allow it, not "open the game on your phone"', no.toasts.some((t) => /Camera access was refused\. Tap .* and allow Camera/.test(t) && /training range/.test(t)) && !no.toasts.some((t) => /on your phone/.test(t)), no.toasts);
    await s.shot(d.page, 'camera-refused');
    await d.ctx.close(); return s;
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
    await page.addInitScript(() => { try { const own = window.sessionStorage.getItem('own'); if (own) window.localStorage.setItem('prismtag2:profile', own); else window.localStorage.removeItem('prismtag2:profile'); } catch (e) { /* none */ } });      // both pages share one store here: the friend's own profile is kept beside it, as his own phone would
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
    // the lobby knows whose camera is off: the friend's phone has said so before anything was switched on
    const rowOf = (pg, name) => pg.evaluate((n) => { const r = [...document.querySelectorAll('.sc-prow')].find((x) => x.querySelector('b').textContent === n); return r ? r.querySelector('small').textContent : null; }, name);
    const camSaid = await until(a.page, () => window.__pt.G.lobby.players.some((q) => q.name === 'BRAVO' && q.cam === false), null, 8000);
    s.check('before the friend enables anything the host hears that their camera is off', camSaid, (await st(a.page)).lobby.players.map((q) => [q.name, q.cam, q.fix]));
    await s.shot(a.page, 'lobby-before');
    const ra = await a.page.evaluate(() => window.__pt.mods.Flow.prepAR()), rb = await page.evaluate(() => window.__pt.mods.Flow.prepAR());
    s.check('host phone grants camera + motion + location', ra && ra.camera && ra.motion && ra.gps, ra);
    s.check('friend phone grants camera + motion + location', rb && rb.camera && rb.motion && rb.gps, rb);
    const ready = await until(a.page, () => window.__pt.G.lobby.canStart === true, null, 15000);
    s.check('start unlocks once both have a fix', ready, (await st(a.page)).lobby);
    await until(a.page, () => window.__pt.G.lobby.players.every((q) => q.cam === true), null, 8000);
    await until(a.page, () => [...document.querySelectorAll('.sc-prow')].some((r) => r.querySelector('b').textContent === 'BRAVO' && /Ready$/.test(r.querySelector('small').textContent)), null, 5000);      // the page writes the row anew a few frames after the list has come: on a full machine that is longer than a fixed wait
    s.check('with camera and location on, the friend\'s row reads Ready', /Ready$/.test((await rowOf(a.page, 'BRAVO')) || '') && (await st(a.page)).lobby.players.every((q) => q.cam === true), [await rowOf(a.page, 'BRAVO'), (await st(a.page)).lobby.players.map((q) => [q.name, q.cam])]);
    await s.shot(a.page, 'lobby-ready');
    await a.page.evaluate(() => window.__pt.mods.Flow.start());
    const pa = await until(a.page, () => window.__pt.G.phase === 'play', null, 32000), pb = await until(page, () => window.__pt.G.phase === 'play', null, 32000);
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
    // A second match, with respawns (the round above was one life and is over). In the middle of it the friend's
    // browser reloads the page (phones do after an app switch) and they come back by code: straight into play, with
    // nothing switched on. The play screen must offer the one tap.
    await a.page.evaluate(() => window.__pt.mods.Flow.leave());
    const code2 = await a.page.evaluate(() => window.__pt.mods.Flow.host({ mode: 'ffa', world: 'ar', hit: 'gps', mins: 5, lives: 0 }));
    await page.evaluate((c) => window.__pt.mods.Flow.join(c), code2);
    await until(a.page, () => window.__pt.G.lobby.players.length === 2, null, 15000);
    await a.page.evaluate(() => window.__pt.mods.Flow.prepAR()); await page.evaluate(() => window.__pt.mods.Flow.prepAR());
    await until(a.page, () => window.__pt.G.lobby.canStart === true, null, 15000);
    await a.page.evaluate(() => window.__pt.mods.Flow.start());
    const again = await until(a.page, () => window.__pt.G.phase === 'play', null, 32000) && await until(page, () => window.__pt.G.phase === 'play', null, 32000);
    s.check('a second match, with respawns, is running on both phones', again && (await a.page.evaluate(() => window.__pt.G.set.lives)) === 0, [(await st(a.page)).phase, (await st(page)).phase]);
    await sleep(1000);
    await page.evaluate(() => window.sessionStorage.setItem('own', JSON.stringify(window.__pt.G.profile)));
    await page.reload(); await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 }); await page.evaluate(helpers);
    await page.evaluate(() => { window.__pt.G.profile.name = 'BRAVO'; });
    let rerr = null; try { await page.evaluate((c) => window.__pt.mods.Flow.join(c), code2); } catch (e) { rerr = e.message; }
    const back = await until(page, () => window.__pt.G.phase === 'play', null, 32000);
    B = await st(page);
    s.check('the friend is back in the running match, with camera and location still off', !rerr && back && B.world === 'ar' && B.pose.camera === false && !B.pose.fix, [rerr, B.phase, B.world, B.pose.camera, B.pose.fix, await a.page.evaluate(() => [window.__pt.G.phase, window.__pt.G.result && window.__pt.G.result.reason, window.__pt.G.clock.left])]);
    const offer = await until(page, () => { const b = document.getElementById('btnAimAsk'); return !!b && b.offsetParent !== null && /Switch the camera on/.test(b.textContent); }, null, 12000);
    const stood = (await st(a.page)).players.filter((q) => q.id !== 'host' && !q.bot).map((q) => [q.name, q.x, q.z]);
    s.check('...until their phone knows its place again the host has them where they stood, once, not at the centre of the map', stood.filter((q) => q[0].startsWith('BRAVO')).length === 1 && stood.some((q) => q[0] === 'BRAVO' && Math.abs(q[2] + 6) < 2), stood);
    await sleep(300); await s.shot(page, 'friend-back-offer');
    s.check('the play screen offers "Switch the camera on"', offer, await page.evaluate(() => { const b = document.getElementById('btnAimAsk'); return b ? [b.textContent, b.offsetParent !== null] : null; }));
    if (offer) {
      const tapOn = async (sel) => { const c = await page.evaluate((q2) => { const r = document.querySelector(q2).getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel); await page.touchscreen.tap(c.x, c.y); };
      await tapOn('#btnAimAsk'); await sleep(500);
      if (await page.evaluate(() => !!document.getElementById('btnSafetyOk'))) {
        s.notes.push('the note "Before you play" came first on the reloaded phone');
        const top = await page.evaluate(() => { const b = document.getElementById('btnSafetyOk'), r = b.getBoundingClientRect(), t = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return { ok: !!t && b.contains(t), top: t ? t.tagName + '.' + t.className : null, hud: [...document.querySelectorAll('#hud [data-act]')].filter((e) => getComputedStyle(e).visibility !== 'hidden').length }; });
        s.check('the note lies on top of the match: no HUD button covers "Continue"', top.ok && top.hud === 0, top);
        await s.shot(page, 'friend-back-note');
        await tapOn('#btnSafetyOk');
      }
      const on = await until(page, () => { const p = window.__pt.G.pose; return p.camera === true && p.ok === true && !!p.fix; }, null, 20000);
      await sleep(1500);
      B = await st(page); A = await st(a.page);
      const seen = A.players.find((q) => q.name === 'BRAVO');
      s.check('one tap switches camera, motion and location on', on, [B.pose.camera, B.pose.ok, B.pose.fix, B.toasts, await page.evaluate(() => { const b = document.getElementById('btnAimAsk'); return { note: !!document.querySelector('.sc-m-safety'), btn: b ? [b.textContent, b.disabled, b.parentNode.hidden] : null, err: window.__pt.G.pose.err, phase: window.__pt.G.phase, alive: window.__pt.G.self.alive }; })]);
      s.check('...the offer goes away', await page.evaluate(() => { const b = document.getElementById('btnAimAsk'); return !b || b.offsetParent === null; }));
      s.check('...and the host has the friend where they stand again, not at the centre of the map', !!seen && Math.abs(seen.z + 6) < 2 && Math.abs(B.self.z + 6) < 1.5 && A.players.length === 2, [A.players.map((q) => [q.name, q.x, q.z]), [B.self.x, B.self.z]]);
      await s.shot(page, 'friend-back-on');
    }
    B = await st(page);
    s.check('friend has no errors after coming back', !B.errors.length && !berr.length, [B.errors, berr]);
    await a.ctx.close(); return s;
  },
};

/** A looping fake-camera clip made from a public sample photo (downloaded once into .tmp/, never committed). */
const fit = (w, h) => `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}`;
const CLIPS = {
  person: { url: 'https://storage.googleapis.com/mediapipe-assets/pose.jpg', vf: fit(640, 360), t: '2', r: '10' },
  nobody: { url: 'https://storage.googleapis.com/mediapipe-tasks/object_detector/cat_and_dog.jpg', vf: fit(640, 360), t: '2', r: '10' },
  dim: { from: 'nobody', vf: fit(640, 360) + ",format=yuv420p,lutyuv=y='16+(val-16)*0.12':u='128+(val-128)*0.3':v='128+(val-128)*0.3'", t: '2', r: '10' },      // a room with the lights off: mean brightness 16 of 255 (SPEC 13.13)
  dark: { from: 'nobody', vf: fit(640, 360) + ',eq=contrast=0.12:brightness=-0.46', t: '2', r: '10' },      // as good as black: mean 0.4
  dusk: { from: 'person', vf: fit(640, 360) + ",format=yuv420p,lutyuv=y='16+(val-16)*0.28':u='128+(val-128)*0.4':v='128+(val-128)*0.4'", t: '2', r: '10' },      // that person in a dim room: mean brightness about 50
  far: { from: 'person', vf: 'scale=-2:70,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:color=0x8a8f88', t: '1', r: '5' },   // the same person sixty metres away (SPEC 11.2.1)
  room: { url: 'https://commons.wikimedia.org/wiki/Special:FilePath/Living_room.jpg?width=1280', vf: fit(1280, 720), t: '1', r: '5' },
  street: { url: 'https://commons.wikimedia.org/wiki/Special:FilePath/Abbey_Road_Zebra_crossing_2004-01.jpg?width=1280', vf: fit(1280, 720), t: '1', r: '5' },
};
function clipFile(name) {
  if (!CLIPS[name]) throw new Error('unknown scene: ' + name + ' (have: ' + Object.keys(CLIPS).join(', ') + ')');
  const dir = path.join(ROOT, '.tmp', 'clips'), c = CLIPS[name], src = c.from || name, jpg = path.join(dir, src + '.jpg'), y4m = path.join(dir, name + '.y4m');
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(y4m)) {
    if (!fs.existsSync(jpg)) execFileSync('curl', ['-sSL', '--fail', '--max-time', '60', '-A', 'test-asset-fetch/1.0', '-o', jpg, CLIPS[src].url]);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-loop', '1', '-i', jpg, '-t', c.t, '-r', c.r, '-vf', c.vf, '-pix_fmt', 'yuv420p', y4m]);
  }
  return y4m;
}

/** Two phones in one real-world match with camera-confirmed tags; the host's camera shows `clip`. */
async function visionDuel(s, base, clip, hit, metres = 12) {
  const tag = clip + '/' + hit, LAT = 24.86, LON = 67.01, north = metres / 110540;
  const launch = { args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile(clip)] };
  if (process.env.HTTPS_PROXY) launch.proxy = { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' };
  const browser = await chromium.launch(launch);
  try {
    const a = await phonePage(browser, base + '&local=1', { abs: true, gps: true, lat: LAT, lon: LON, acc: 4, vision: true });
    await a.page.evaluate(() => { window.__pt.G.profile.name = 'ALPHA'; window.__pt.mods.Sensors.vision.slowMs = 1e9; });      // no GPU here: never give up as "too slow"
    const code = await a.page.evaluate((h) => window.__pt.mods.Flow.host({ mode: 'ffa', world: 'ar', hit: h, mins: 3 }), hit);
    const page = await a.ctx.newPage(), berr = [];
    page.on('pageerror', (e) => berr.push(String(e.message || e)));
    await page.addInitScript(() => { try { window.localStorage.removeItem('prismtag2:profile'); } catch (e) { /* none */ } });
    if (process.env.PT_OWN) await page.addInitScript(ownFinder);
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
    const play = await until(a.page, () => window.__pt.G.phase === 'play', null, 32000) && await until(page, () => window.__pt.G.phase === 'play', null, 32000);
    s.check(tag + ': both phones reach play', play, [(await st(a.page)).phase, (await st(page)).phase]);
    if (!play) return;
    const playAt = await a.page.evaluate(() => window.__pt.G.now);
    await look(a.page, 0, 0); await look(page, 180, 0);
    // The detector downloads ~8 MB on first use and then looks at the camera a few times a second.
    const want = clip === 'person' || clip === 'far';
    const ready = await until(a.page, () => window.__pt.G.pose.seen === true || window.__pt.G.pose.seen === false || window.__pt.G.pose.blind, null, 90000);
    let A = await st(a.page);
    s.check(tag + ': the person detector is running on the host phone', ready, [A.pose, await a.page.evaluate(() => window.__pt.G.pose.vision)]);
    // as good as black: nobody is ever "seen" in it, and after twenty seconds that says nothing any more: compass and GPS decide (SPEC 13.13)
    const black = clip === 'dark', ghosts = black && await until(a.page, () => window.__pt.G.pose.seen === true, null, 6000);
    const settled = black ? !ghosts && await until(a.page, () => window.__pt.G.pose.blind === true && window.__pt.G.pose.seen === null, null, 40000) : await until(a.page, (w) => window.__pt.G.pose.seen === w, want, 20000);
    A = await st(a.page);
    s.check(tag + (want ? ': the camera sees a person in the sights' : black ? ': the camera sees nobody in the black, and after a while knows that it cannot tell' : ': the camera sees nobody in the sights'), settled, A.pose.seen);
    if (want) {                                            // SPEC 13.10: the friend's plate hangs over the person in the picture
      const held = await until(a.page, () => { const L = window.__pt.mods.Lock; return !!L.id && L.k > 0.9; }, null, 8000);
      const lock = await a.page.evaluate(() => {
        const pt = window.__pt, L = pt.mods.Lock, b = pt.G.pose.box, at = pt.ctx.R.toScreen(L.x, L.y, L.z, {}), f = [...pt.G.players.values()].find((q) => q.name === 'BRAVO');
        return { id: L.id, friend: f && f.id, k: +L.k.toFixed(2), dist: +L.dist.toFixed(1), tgt: pt.G.self.target && pt.G.self.target.dist, pos: f && [f.x, f.z, f.rx, f.rz, f.acc], me: [pt.G.self.x, pt.G.self.z], box: b && { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.w), h: Math.round(b.h), cut: b.cut }, at: { x: Math.round(at.x), y: Math.round(at.y), behind: at.behind }, h: pt.View.h };
      });
      s.check(tag + ': the lock is on the friend', held && lock.id === lock.friend, lock);
      if (process.env.PT_OWN) s.check(tag + ': the points of the body tell how far away they are, by shoulders and hips', await until(a.page, () => window.__pt.mods.Sensors.vision.points === true && window.__pt.G.pose.box && window.__pt.G.pose.box.m > 0, null, 30000), null);
      if (metres > 40) s.check(tag + ': the plate says how far away they really are', Math.abs(lock.dist - metres) < 0.35 * metres, lock.dist);
      const top = lock.box ? Math.max(lock.h * 0.27, lock.box.y - lock.box.h * 0.05) : 0;
      s.check(tag + ': their plate hangs over the person in the picture', !!lock.box && !lock.at.behind && lock.at.x > lock.box.x && lock.at.x < lock.box.x + lock.box.w && Math.abs(lock.at.y - top) < 16, [lock, top]);
    }
    await s.shot(a.page, clip + '-' + hit);
    // the light is read from the looks at the whole view, once a second; it takes two dark ones to call a place dark
    await until(a.page, (d) => { const v = window.__pt.mods.Sensors.vision; return d ? v.dark === true : v.luma !== null; }, clip === 'dark' || clip === 'dim', 20000);
    const lit = await a.page.evaluate(() => ({ dark: window.__pt.G.pose.dark, luma: Math.round(window.__pt.mods.Sensors.vision.luma) }));
    if (black) {                                             // the friend's phone sees daylight: then this black is a hand over one lens, and a wall stays a wall (SPEC 13.13)
      const theirs = () => a.page.evaluate(() => [...window.__pt.G.players.values()].find((p) => p.name === 'BRAVO').dark), was = await theirs();
      await page.evaluate(() => { window.__night = false; Object.defineProperty(window.__pt.G.pose, 'dark', { get: () => window.__night, set() {}, configurable: true }); });      // both pages look at the same black picture
      await until(a.page, () => ![...window.__pt.G.players.values()].some((p) => p.name === 'BRAVO' && p.dark), null, 5000);
      for (let i = 0; i < 6; i++) { await a.page.evaluate(() => window.__pt.mods.Client.fire()); await sleep(170); }
      await sleep(1000); s.check(tag + ': black here and light at the friend\'s: the trigger does nothing', (await st(page)).mine.hurt === 0 && (await st(a.page)).mine.hits === 0, [(await st(page)).mine, (await st(a.page)).mine, was, await theirs()]);
      await page.evaluate(() => { window.__night = true; });
      s.check(tag + ': the friend\'s phone says that it is dark there too', await until(a.page, () => [...window.__pt.G.players.values()].some((p) => p.name === 'BRAVO' && p.dark), null, 5000), null);
    }
    let early = 0;                                           // how often it called the place too dark in the first 19 s of play
    const pulls = async () => { const said = new Set(); for (let i = 0; i < 24 && (await st(page)).mine.deaths === 0; i++) {
      const [line, at] = await a.page.evaluate(() => {
        const g = window.__pt.G.self; if (g.ammo[g.weapon] <= 0) window.__pt.mods.Client.reload(); else window.__pt.mods.Client.fire();
        const e = document.querySelector('#hud .h-prompt'); return [e && e.classList.contains('is-on') ? e.textContent.trim() : '', window.__pt.G.now];
      });
      if (line) said.add(line); if (/too dark/i.test(line) && at - playAt < 19) early++;
      await sleep(170);
    } return said; };
    const said = await pulls();                              // what the prompt line said while the trigger was pulled
    const hint = [...said].some((t) => /no player in your sights/i.test(t)), dim = [...said].some((t) => /too dark to see players/i.test(t));
    if (black) s.check(tag + ': the phone knows the picture is too dark, and nobody says "no player in your sights"', lit.dark === true && lit.luma < 6 && !hint, [lit, [...said]]);
    else if (clip === 'dim') {                              // SPEC 13.10, 13.13: a dark room is named as the reason, once nobody has been found in it for 20 s of play; the finder sees people in the dark too, some metres away
      s.check(tag + ': the phone knows the picture is too dark', lit.dark === true && lit.luma < 38, lit);
      await sleep(20500); const later = await pulls(), has = (re) => [...later].some((t) => re.test(t));
      s.check(tag + ': pulling in the dark says it is too dark, not that nobody is there, but not in the first seconds', !early && has(/too dark to see players/i) && !has(/no player in your sights/i), [early, [...said], [...later]]);
    } else {
      s.check(tag + ': a lit picture is not called dark', lit.dark === false && lit.luma > 52 && !dim, lit);
      if (!want && hit !== 'gps') s.check(tag + ': pulling at nobody says why nothing happens', hint, [...said]);
      else s.check(tag + ': no "nobody in your sights" hint when the pulls count', !hint, [...said]);
    }
    await sleep(250); await s.shot(a.page, clip + '-' + hit + '-fired'); await sleep(250);
    A = await st(a.page); const B = await st(page);
    const counts = want || hit === 'gps' || black;
    if (counts) s.check(tag + ': pulling the trigger on the friend tags them', B.mine.hurt > 0 && A.mine.hits > 0, [A.mine, B.mine]);
    else s.check(tag + ': the friend is behind something real, so the trigger does nothing', B.mine.hurt === 0 && B.self.hp === 100 && A.mine.hits === 0, [A.mine, B.mine, B.self.hp]);
    s.check(tag + ': no errors', !A.errors.length && !a.errors.length && !B.errors.length && !berr.length, [A.errors, a.errors, B.errors, berr]);
  } finally { await browser.close(); }
}
SC.vision = async (browser, base) => {
  const s = scenario('vision');
  const only = process.env.PT_VISION || '';                // e.g. PT_VISION=dim/both runs that one case
  for (const [clip, hit, metres] of [['person', 'both'], ['nobody', 'both'], ['person', 'cam'], ['nobody', 'gps'], ['dim', 'both'], ['dark', 'both'], ['far', 'both', 60]]) {
    if (only && only !== clip + '/' + hit) continue;
    try { await visionDuel(s, base, clip, hit, metres); } catch (e) { s.check(clip + '/' + hit + ': ran to the end', false, String(e && e.message || e).split('\n')[0]); }
  }
  return s;
};

/** Two phones 12 m (o.metres, o.bearing) apart in one real-world lobby (fake GPS; o.host makes the host's page some other way; o.hostDist, o.guestDist: a folder with another build for one of them), both ready to start. Returns { a, page, code, berr }:
 *  a = the host's { ctx, page, errors }, page = the friend's page (same context, so the local transport joins them).
 *  o.gps false: phones that refuse to say where they are. o.prep 'lobby': nobody's phone is made ready behind the page's back: the friend taps the lobby's own button, which asks his phone for what this game needs
 *  and no more, and the host's phone is asked when he taps Start (the scenario does that). */
async function duoLobby(browser, base, set, o = {}) {
  const LAT = 24.86, LON = 67.01, far = o.metres || 12, way = (o.bearing || 0) * Math.PI / 180, north = far * Math.cos(way) / 110540, east = far * Math.sin(way) / (111320 * Math.cos(LAT * Math.PI / 180)), gps = o.gps !== false, place = { abs: true, gps, lat: LAT, lon: LON, acc: 4, vision: !!o.vision, dist: o.hostDist };
  const a = await (o.host || phonePage)(browser, base + '&local=1' + (o.q || ''), place);
  await a.page.evaluate(() => { window.__pt.G.profile.name = 'ALPHA'; }); if (o.first) await o.first(a.page);
  const code = await a.page.evaluate((st) => window.__pt.mods.Flow.host(st), set);
  const page = await a.ctx.newPage(), berr = [];
  page.on('pageerror', (e) => berr.push(String(e.message || e)));
  await page.addInitScript(() => { try { window.localStorage.removeItem('prismtag2:profile'); } catch (e) { /* none */ } });
  if (process.env.PT_OWN) await page.addInitScript(ownFinder);
  await page.addInitScript(fakePhone, { abs: true, gps, lat: LAT + north, lon: LON + east, acc: 4, hold: 90 });
  const cdp = await a.ctx.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: 844, height: 390, deviceScaleFactor: SCALE, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  if (o.guestDist) await otherBuild(page, o.guestDist);
  await page.goto(base + '&local=1'); await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 }); await page.evaluate(helpers);
  await page.evaluate(() => { window.__pt.G.profile.name = 'BRAVO'; }); if (o.before) await o.before(page);
  await page.evaluate((c) => window.__pt.mods.Flow.join(c), code);
  await until(a.page, () => window.__pt.G.lobby.players.length === 2, null, 15000);
  if (o.drone) await a.page.evaluate((lv) => window.__pt.mods.Flow.addBot(lv), o.drone);
  if (o.prep === 'lobby') { await until(page, () => !!document.getElementById('btnPrepAR'), null, 15000); await page.evaluate(() => { window.__pt.G.cfg.arSafety = true; document.getElementById('btnPrepAR').click(); }); await until(page, () => window.__pt.G.pose.camera && window.__pt.G.pose.ok, null, 15000); }
  else { await a.page.evaluate(() => window.__pt.mods.Flow.prepAR()); await page.evaluate(() => window.__pt.mods.Flow.prepAR()); }
  await until(a.page, () => window.__pt.G.lobby.canStart === true, null, 15000);
  return { a, page, code, berr };
}
/** What the 3D layer adds to the picture around some stage points: the share of pixels (0-1) in a square of half-size r
 *  around each point that change when the 3D canvas is hidden. The fake camera shows a still photo, so nothing else moves. */
async function drawnAt(page, boxes) {
  const A = (await page.screenshot()).toString('base64');
  await page.evaluate(() => { document.getElementById('gl').style.visibility = 'hidden'; }); await sleep(150);
  const B = (await page.screenshot()).toString('base64');
  await page.evaluate(() => { document.getElementById('gl').style.visibility = ''; });
  return page.evaluate(async ([a, b, list]) => {
    const load = async (src) => { const im = new Image(); im.src = 'data:image/png;base64,' + src; await im.decode(); const c = document.createElement('canvas'); c.width = im.width; c.height = im.height; const g = c.getContext('2d'); g.drawImage(im, 0, 0); return g; };
    const p = await load(a), q = await load(b), k = p.canvas.width / window.innerWidth;
    return list.map((bx) => {
      const x0 = Math.max(0, Math.round((bx.x - bx.r) * k)), y0 = Math.max(0, Math.round((bx.y - bx.r) * k)), w = Math.min(p.canvas.width - x0, Math.round(2 * bx.r * k)), h = Math.min(p.canvas.height - y0, Math.round(2 * bx.r * k));
      if (w <= 0 || h <= 0) return 0;
      const d1 = p.getImageData(x0, y0, w, h).data, d2 = q.getImageData(x0, y0, w, h).data; let n = 0;
      for (let i = 0; i < d1.length; i += 4) if (Math.abs(d1[i] - d2[i]) + Math.abs(d1[i + 1] - d2[i + 1]) + Math.abs(d1[i + 2] - d2[i + 2]) > 40) n++;
      return +(n / (w * h)).toFixed(3);
    });
  }, [A, B, boxes]);
}

/** A one-life round in the real world (SPEC 13.2, 13.5): two phones and one drone, so the round goes on after the
 *  friend is tagged out. */
SC.onelife = async (browser, base) => {
  const s = scenario('onelife'), K = await import(pathToFileURL(path.join(ROOT, 'src/core/const.js')).href), M = K.END_MOMENT;
  let d = null;
  try { d = await duoLobby(browser, base, { mode: 'ffa', world: 'ar', hit: 'gps' }, { drone: 1 }); } catch (e) { s.check('the lobby opens', false, String(e && e.message || e).split('\n')[0]); return s; }
  const { a, page, berr } = d;
  const set = await page.evaluate(() => ({ lives: window.__pt.G.set.lives, mins: window.__pt.G.set.mins, world: window.__pt.G.set.world, n: window.__pt.G.lobby.players.length, note: (document.getElementById('btnMatch').click(), window.__a.text('#lbLivesNote')) }));
  s.check('a real-world lobby starts as a one-life round of 3 minutes', set.lives === 1 && set.mins === 3 && set.world === 'ar' && set.n === 3 && /one life/i.test(set.note || ''), set);
  await a.page.evaluate(() => window.__pt.mods.Flow.start());
  const pa = await until(a.page, () => window.__pt.G.phase === 'play', null, 32000), pb = await until(page, () => window.__pt.G.phase === 'play', null, 32000);
  s.check('both phones reach play', pa && pb, [(await st(a.page)).phase, (await st(page)).phase]);
  await a.page.evaluate(() => window.__a.watchEnd()); await page.evaluate(() => window.__a.watchEnd());
  await sleep(1200);
  await look(a.page, 0, 0); await look(page, 180, 0);
  const hud = await a.page.evaluate(() => ({ one: document.getElementById('hud').classList.contains('one'), n: window.__a.text('#hudInN'), shown: window.__a.shown('#hudIn') }));
  s.check('the HUD counts three still in', hud.one && hud.shown && hud.n === '3', hud);
  await a.page.bringToFront(); await sleep(300); await s.shot(a.page, 'host-start');
  for (let i = 0; i < 90 && (await st(page)).self.alive; i++) { await a.page.evaluate(() => { const g = window.__pt.G.self; if (g.ammo[g.weapon] <= 0) window.__pt.mods.Client.reload(); else window.__pt.mods.Client.fire(); }); await sleep(170); }
  let A = await st(a.page), B = await st(page);
  s.check('the host tags the friend out', !B.self.alive && B.mine.deaths === 1 && A.mine.kills === 1, [A.mine, B.mine]);
  await page.bringToFront(); await sleep(900);
  const card = await page.evaluate(() => { const c = document.getElementById('hudRespawn'), o = c.querySelector('.h-out'), cam = document.getElementById('cam'), g = window.__pt.G; return { card: window.__a.shown('#hudRespawn'), head: o.textContent.trim(), headShown: getComputedStyle(o).display !== 'none', by: window.__a.text('#hudRsBy'), n: window.__a.text('#hudRsN'), lab: window.__a.text('#hudRsInLab'), dead: document.getElementById('hud').classList.contains('dead'), camFilter: getComputedStyle(cam).filter, camLive: cam.videoWidth > 0 && !cam.paused && getComputedStyle(cam).display !== 'none', ar: document.body.classList.contains('ar'), phase: g.phase, respawnAt: g.self.respawnAt, lives: g.self.lives }; });
  s.check('the friend reads that he is out, who did it and who is still in by name', card.card && card.headShown && card.head === 'You are out' && card.by === 'ALPHA' && /^Still in: .*ALPHA/.test(card.lab || ''), card);
  s.check('over a grey camera picture', card.dead && card.ar && card.camLive && /grayscale\(1\)/.test(card.camFilter), [card.camFilter, card.camLive]);
  await s.shot(page, 'friend-out');
  await sleep((K.RULES.respawn + 1.2) * 1000);
  B = await st(page); A = await st(a.page);
  s.check('the friend stays out and the round goes on', !B.self.alive && B.phase === 'play' && A.phase === 'play' && B.mine.deaths === 1, [B.self, B.phase, A.phase]);
  await s.shot(page, 'friend-watching');
  await a.page.bringToFront();
  await a.page.evaluate(() => window.__a.hunt(true));
  const over = await until(a.page, () => window.__pt.G.phase === 'end', null, 150000);
  await s.shot(a.page, 'host-victory');
  await a.page.evaluate(() => window.__a.hunt(false));
  const ra = await a.page.evaluate(() => { const r = window.__pt.G.result; return r ? { reason: r.reason, outcome: r.outcome, winner: r.winner, me: window.__pt.G.meId, board: r.board.map((q) => [q.name, q.out]) } : null; });
  const rb = await page.evaluate(() => { const r = window.__pt.G.result; return r ? { reason: r.reason, outcome: r.outcome } : null; });
  s.check('the round ends with reason "last" once the host has tagged the drone', over && !!ra && ra.reason === 'last' && ra.winner.id === ra.me && ra.outcome === 'win' && !!rb && rb.reason === 'last' && rb.outcome === 'lose', [ra, rb]);
  const open = (pg) => until(pg, () => { const e = document.getElementById('endTitle'); return window.__pt.mods.Flow.endWait() === 0 && !!e && e.getClientRects().length > 0; }, null, 12000);
  const oa = await open(a.page), ob = await open(page);
  s.check('both reach the results', oa && ob, [oa, ob]);
  await until(a.page, () => window.__a.end.done, null, 16000); await until(page, () => window.__a.end.done, null, 16000);
  const fa = await a.page.evaluate(() => window.__a.end.frames.slice()), fb = await page.evaluate(() => window.__a.end.frames.slice());
  const mom = (f) => f.filter((q) => q.t > 0.1 && q.t < M - 0.25);
  const ma = mom(fa), mb = mom(fb), ok = (q, word) => q.ar && q.cam && !q.results && (q.drawn < 1 || (q.ending && q.hud && (q.wordShown || q.drawn < 5) && new RegExp('^' + word + '$', 'i').test(q.word || '') && q.controls === 0));
  s.check('the host sees VICTORY over the camera picture, controls hidden, before the results', ma.some((q) => q.drawn >= 1) && ma.every((q) => ok(q, 'victory') && !q.grey), { frames: ma.length, bad: ma.filter((q) => !ok(q, 'victory')).slice(0, 2) });
  s.check('the friend sees DEFEAT over the camera picture', mb.some((q) => q.drawn >= 1) && mb.every((q) => ok(q, 'defeat')), { frames: mb.length, bad: mb.filter((q) => !ok(q, 'defeat')).slice(0, 2) });
  const ta = fa.find((q) => q.results), tb = fb.find((q) => q.results);
  // within a second of it, or - where frames stall, and the game's clock is the frame's - by the second frame drawn after it
  const onTime = (f, open) => { const last = f.filter((q) => q.t < M).pop(); return open.t < M + 1 || (!!last && open.drawn - last.drawn <= 2); };
  s.check('the results open END_MOMENT s after the end, on both phones', !!ta && !!tb && ta.t > M - 0.15 && onTime(fa, ta) && tb.t > M - 0.15 && onTime(fb, tb), [ta && +ta.t.toFixed(2), tb && +tb.t.toFixed(2)]);
  const titles = [await a.page.evaluate(() => window.__a.text('#endTitle')), await page.evaluate(() => window.__a.text('#endTitle'))];
  s.check('the host reads LAST ONE STANDING and the friend TAGGED OUT', /^last one standing$/i.test(titles[0] || '') && /^tagged out$/i.test(titles[1] || ''), titles);
  await sleep(300); await s.shot(a.page, 'host-results'); await page.bringToFront(); await sleep(300); await s.shot(page, 'friend-results');
  A = await st(a.page); B = await st(page);
  s.check('host has no errors', !A.errors.length && !a.errors.length, [A.errors, a.errors]);
  s.check('friend has no errors', !B.errors.length && !berr.length, [B.errors, berr]);
  await a.ctx.close(); return s;
};

/** A boss wave in a room (SPEC 13.3, 13.4, 13.7): Last Stand in the real world jumps to wave 5 (test hook). */
SC.boss = async (browser, base) => {
  const s = scenario('boss'), K = await import(pathToFileURL(path.join(ROOT, 'src/core/const.js')).href), SP = K.SPACES.room, BO = K.BOSSES[0];
  const p = await phonePage(browser, base + '&seed=9', { abs: true, gps: false }), page = p.page;
  // Pro controls: the gadgets are on the screen (the simple screen has none), and this fight is won with them.
  // This machine draws a few frames a second, and an automatic can fire once a frame at most: the fight is fought with a
  // Brute (few, hard shots), so that it is as long here as on a phone.
  await page.evaluate(() => { const G = window.__pt.G; G.cfg.controls = 'pro'; G.profile.own = { ...G.profile.own, 'b:brute': true }; G.profile.slots = ['pulse', 'brute']; return window.__pt.mods.Flow.practice({ mode: 'horde', world: 'ar', space: 'room', mins: 10 }); });
  const skip = await page.evaluate(() => window.__pt.mods.Host.skipToWave(5));
  const play = await until(page, () => window.__pt.G.phase === 'play', null, 25000);
  let a = await st(page);
  s.check('Last Stand starts in the real world, in a room', play && skip === true && a.world === 'ar' && await page.evaluate(() => window.__pt.G.set.space === 'room'), [a.phase, a.world, a.toasts]);
  if (!play || a.world !== 'ar') { await p.ctx.close(); return s; }
  const up = await until(page, () => { const w = window.__pt.G.ents.wave, v = w && w.boss != null ? window.__pt.G.players.get(w.boss) : null; return !!v && v.alive && !v.guard; }, null, 20000);
  s.check('the boss arrives', up, await page.evaluate(() => window.__pt.G.ents.wave));
  await sleep(2500);                                                 // it takes up its place
  const sight = async () => {
    await page.evaluate(() => { const G = window.__pt.G, v = G.players.get(G.ents.wave.boss), b = window.__pt.C.bossOf(v.boss); window.__a.lookAt(v.rx, 1.1 * (b ? b.size : 1), v.rz); });
    await sleep(700);
    return page.evaluate(() => { const G = window.__pt.G, v = G.players.get(G.ents.wave.boss), b = window.__pt.C.bossOf(v.boss), sz = b ? b.size : 1; return { d: +Math.hypot(v.rx - G.self.x, v.rz - G.self.z).toFixed(2), chest: window.__a.at(v.rx, 1.1 * sz, v.rz), head: window.__a.at(v.rx, window.__pt.C.HEAD_Y * sz, v.rz), hp: v.hp, hpMax: v.hpMax, name: v.name, bar: window.__a.shown('#hudBoss'), barName: window.__a.text('#hudBossName'), w: window.__pt.View.w, h: window.__pt.View.h }; });
  };
  const b0 = await sight();
  s.check('the boss stands at a room distance', b0.d >= 2 && b0.d <= SP.radius + 0.5, b0.d);
  s.check('turning the phone to it brings it into the camera view', b0.chest.inside && Math.abs(b0.chest.x - b0.w / 2) < 60 && Math.abs(b0.chest.y - b0.h / 2) < 60, b0.chest);
  const drawn = await drawnAt(page, [{ x: b0.chest.x, y: b0.chest.y, r: 70 }]);
  s.check('and it is drawn there, big: the 3D layer fills its place in the picture', drawn[0] > 0.3, drawn);
  s.check('#hudBoss carries its name and health', b0.bar && b0.barName === BO.name.toUpperCase() && b0.hpMax === BO.hp, [b0.barName, b0.hp, b0.hpMax]);
  await s.shot(page, 'boss');
  await page.evaluate(() => {
    const G = window.__pt.G, W = window.__a.trace = { rows: [], f: 0, t0: G.now };
    const fr = () => { W.f++; window.requestAnimationFrame(fr); }; fr();
    W.t = setInterval(() => { const w = G.ents.wave, b = w && w.boss != null ? G.players.get(w.boss) : null; W.rows.push([Math.round(G.now - W.t0), Math.round(G.self.hp), G.self.lives, b ? +(b.hp / b.hpMax).toFixed(2) : 0, [...G.players.values()].filter((v) => v.bot && v.alive && !v.boss && !v.perk).length, window.__a.mine.shots, window.__a.mine.hits, G.self.energy, W.f].join('/')); }, 4000);
  });
  // The hook skipped four waves, and with them the energy they pay (2 a wave): I hold what I would by now. A turret
  // goes down in front of me, and a shield goes up whenever I am hurt.
  await page.evaluate((max) => { const pt = window.__pt, h = pt.mods.Host.H.players.get(pt.G.meId); h.energy = Math.min(max, h.energy + 8); }, K.RULES.energyMax);
  await until(page, (max) => window.__pt.G.self.energy >= max - 1, K.RULES.energyMax, 3000);
  await page.evaluate(() => {
    const pt = window.__pt, G = pt.G, g = pt.C.GADGETS;
    window.__a.kit = setInterval(() => {
      const s = G.self; if (G.phase !== 'play' || !s.alive) return;
      if (s.hp < 85 && !(s.shield > 0) && s.energy >= g.shield.cost) pt.mods.Client.useGadget('shield');
      else if (s.energy >= g.turret.cost + (s.hp < 85 ? g.shield.cost : 0) && !G.ents.turrets.some((u) => u.owner === G.meId)) pt.mods.Client.useGadget('turret');
    }, 300);
  });
  await page.evaluate(() => { window.__pt.mods.Client.swap(1); window.__a.hunt(true); });
  let near = [], fell = false;
  for (let t = 0; t < 600 && !fell; t++) {
    const q = await page.evaluate(() => { const G = window.__pt.G, w = G.ents.wave, v = w && w.boss != null ? G.players.get(w.boss) : null; return { phase: G.phase, down: window.__a.kills.some((k) => k.mine) && !(v && v.alive) && window.__a.says.includes('boss_down'), d: v && v.alive ? Math.hypot(v.rx - G.self.x, v.rz - G.self.z) : -1, hp: v ? v.hp : 0, lives: G.self.lives }; });
    if (q.phase !== 'play') break;
    if (q.d > 0) near.push(q.d);
    if (t === 16) await s.shot(page, 'fight');
    fell = q.down; if (!fell) await sleep(500);
  }
  near = near.slice(4).sort((x, y) => x - y);
  const med = near.length ? near[near.length >> 1] : -1;
  s.check('the boss is brought down by aiming the phone and firing', fell, await page.evaluate(() => ({ phase: window.__pt.G.phase, lives: window.__pt.G.self.lives, wave: window.__pt.G.ents.wave, mine: window.__a.mine, trace: window.__a.trace.rows.join(' ') })));
  s.check('it kept its distance for a room (about ' + (SP.fight * 1.3).toFixed(1) + ' m) and never left the room', near.length > 10 && Math.abs(med - SP.fight * 1.3) < 1.6 && near[near.length - 1] <= SP.radius + 1.5, { median: +med.toFixed(2), min: near.length ? +near[0].toFixed(2) : null, max: near.length ? +near[near.length - 1].toFixed(2) : null });
  const offered = await until(page, () => window.__a.perks.some((q) => q.op === 'offer'), null, 150000);
  await page.evaluate(() => { window.__a.hunt(false); clearInterval(window.__a.kit); clearInterval(window.__a.trace.t); });
  s.check('with the wave cleared, three upgrades are offered', offered, await page.evaluate(() => window.__pt.G.ents.wave));
  if (offered) {
    await sleep(400);
    await page.evaluate(() => { const G = window.__pt.G, o = window.__a.perks.find((q) => q.op === 'offer'), v = G.players.get(o.ids[1]) || G.players.get(o.ids[0]); if (v) window.__a.lookAt(v.rx, 1.1, v.rz); });
    await sleep(900);
    const tg = await page.evaluate(() => { const G = window.__pt.G, o = window.__a.perks.find((q) => q.op === 'offer'); return o.ids.map((id) => G.players.get(id)).filter(Boolean).map((v) => ({ id: v.id, perk: v.perk, d: +Math.hypot(v.rx - G.self.x, v.rz - G.self.z).toFixed(2), at: window.__a.at(v.rx, 1.1, v.rz), card: window.__a.at(v.rx, 1.62, v.rz) })); });
    s.check('they hang at a room distance (near + 1 m)', tg.length === 3 && tg.every((q) => Math.abs(q.d - (SP.near + 1)) < 0.4), tg.map((q) => q.d));
    s.check('all three are inside the camera view at once, cards included', tg.length === 3 && tg.every((q) => q.at.inside && q.card.inside && q.at.x > 40 && q.at.x < a.view.w - 40), tg.map((q) => [q.perk, q.at.x, q.at.y]));
    const dr = await drawnAt(page, tg.map((q) => ({ x: q.at.x, y: q.at.y, r: 26 })));
    s.check('and each one is drawn there', dr.length === 3 && dr.every((v) => v > 0.25), dr);
    const ban = await page.evaluate(() => ({ shown: window.__a.shown('#hudPick'), head: window.__a.text('#hudPick b'), sub: window.__a.text('#hudPick .h-sub') }));
    s.check('the banner says PICK AN UPGRADE', ban.shown && /^pick an upgrade$/i.test(ban.head || ''), ban);
    await s.shot(page, 'upgrades');
    // take the one on the right: turn the phone to it, then pull the trigger
    const pick = tg[2] || tg[0], yaw0 = (await st(page)).self.yaw;
    await page.evaluate((id) => { const v = window.__pt.G.players.get(id); window.__a.lookAt(v.rx, 1.1, v.rz); }, pick.id);
    await sleep(800);
    const aim = await page.evaluate((id) => { const G = window.__pt.G, v = G.players.get(id); return { yaw: G.self.yaw, at: v ? window.__a.at(v.rx, 1.1, v.rz) : null, target: G.self.target, w: window.__pt.View.w, h: window.__pt.View.h }; }, pick.id);
    s.check('turning the phone to one puts it under the sights', aim.at && Math.abs(aim.at.x - aim.w / 2) < 14 && Math.abs(aim.at.y - aim.h / 2) < 14 && Math.abs(wrap(aim.yaw - yaw0)) > 15 && aim.target && aim.target.id === pick.id, aim);
    await s.shot(page, 'upgrade-aimed');
    const k0 = await page.evaluate(() => window.__a.kills.length);
    for (let i = 0; i < 30 && !(await page.evaluate(() => window.__a.perks.some((q) => q.op === 'take'))); i++) { await page.evaluate(() => { const g = window.__pt.G.self; if (g.ammo[g.weapon] <= 0) window.__pt.mods.Client.reload(); else window.__pt.mods.Client.fire(); }); await sleep(200); }
    await sleep(500);
    const took = await page.evaluate((want) => { const G = window.__pt.G, t = window.__a.perks.find((q) => q.op === 'take'), chip = t ? document.querySelector('#hudPerks .h-perk[data-perk="' + t.id + '"]') : null; return { take: t || null, want, chip: !!chip && getComputedStyle(chip).display !== 'none' && chip.getBoundingClientRect().width > 10, perks: G.ents.wave.perks, left: [...G.players.values()].filter((v) => v.perk).length, kills: window.__a.kills.length }; }, pick.perk);
    s.check('firing takes it: perk take, mine, the chip is on the HUD, the others are gone, and it is no tag', !!took.take && took.take.id === pick.perk && took.take.mine === true && took.chip && took.perks[pick.perk] === 1 && took.left === 0 && took.kills === k0, took);
    await s.shot(page, 'taken');
  }
  a = await st(page);
  s.check('no errors', !a.errors.length && !p.errors.length, [a.errors, p.errors]);
  await p.ctx.close(); return s;
};

SC.cover = async (browser, base) => {
  const s = scenario('cover'), { makeEyesIn } = require('./coverscene.cjs'), E = await makeEyesIn(), p = await phonePage(browser, base + '&seed=5', { gps: false }), { page } = p;
  const cov = () => page.evaluate(() => { const R = window.__pt.mods.Room, d = R.debug(); return { state: R.state, ready: R.ready, sure: +R.sure.toFixed(2), why: R.why, ask: !!R.ask, step: d.floor.step, chip: d.cover, looks: window.__cover.looks, toasts: window.__a.state().toasts }; });
  const bot = (x, z) => page.evaluate(([x, z]) => { const pt = window.__pt, H = pt.mods.Host.H, b = [...H.players.values()].find((q) => q.bot), n = (pt.G.pose.yaw - window.__phone.yaw) * Math.PI / 180; b.x = x * Math.cos(n) - z * Math.sin(n); b.z = z * Math.cos(n) + x * Math.sin(n); b.yaw = (Math.atan2(-b.x, b.z) * 180 / Math.PI + 360) % 360; b.hp = 100; b.alive = true; return b.id; }, [x, z]).then(async (id) => { await sleep(900); if (await level()) await looks(1); return id; });
  // this machine stalls now and then and the made-up sensors miss a turn: the made-up room then stands 0.3 to 30 degrees beside the truth it is judged by. It is set
  // straight again, and the looks after that one count (a real camera shows the room where it is, whatever the sensors missed)
  const level = () => page.evaluate(() => { const C = window.__cover, now = window.__pt.G.pose.turn - window.__phone.yaw; if (!C || C.off === undefined || Math.abs(window.__a.wrap(now - C.off)) < 0.05) return false; C.off = now; C.levelled = (C.levelled || 0) + 1; return true; });
  const looks = async (n = 2) => { if (await level()) n += 6; const k = await page.evaluate(() => window.__cover.looks); await until(page, (m) => window.__cover.looks >= m, k + n, 20000); await sleep(250); };
  const seen = (id) => page.evaluate((id) => { const pt = window.__pt, v = pt.G.players.get(id), A = pt.mods.Actors, t = pt.G.self.target, e = document.getElementById('hudTarget'); return { share: +pt.mods.Room.share(v).toFixed(2), plates: A.stats().overlay, target: t && t.id === id, line: !!e && e.classList.contains('is-on') }; }, id);
  // every fact once (SPEC 13.18): a bot in my sights has its health in the thin line under the dot and nothing over its head; out of them its plate hangs there for 2 s after I hurt it
  const hurt = (id) => page.evaluate((id) => { const A = window.__pt.mods.Actors, a = A.figure(id); if (a) a.hurtByMe = A.debug().time; }, id);
  // the phone is turned, 70 degrees a second at most: a jump from one direction to another is what sensors do that slept, and what was seen counts for nothing after it
  const glide = async (pg, yaw, pitch, roll = 0, settle = 700) => { await pg.evaluate(([y, p, r]) => new Promise((done) => { const F = window.__phone, a = [F.yaw, F.pitch, F.roll], t0 = performance.now(), T = Math.max(1, Math.abs(y - a[0]) / 70, Math.abs(p - a[1]) / 70, Math.abs(r - a[2]) / 70) * 1000; const f = () => { const k = Math.min(1, (performance.now() - t0) / T), e = k * k * (3 - 2 * k); F.look(a[0] + (y - a[0]) * e, a[1] + (p - a[1]) * e, a[2] + (r - a[2]) * e); if (k < 1) setTimeout(f, 16); else done(); }; f(); }), [yaw, pitch, roll]); await sleep(settle); };
  const thumb = (type) => page.evaluate((t) => { const e = document.querySelector('#hud [data-act="ads"]'), r = e.getBoundingClientRect(); e.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'touch', isPrimary: false, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 })); }, type);
  const pc = (a, b) => +(100 * a / Math.max(1, b)).toFixed(2), rates = (r) => ({ ...r, cutPc: pc(r.cut, r.open), shownPc: pc(r.shown, r.hid) });
  // PT_PART=figures, edges, back, new or cannot runs that part alone: together they take four minutes. PT_PART=ask: the first half of new
  const only = process.env.PT_PART || '', part = (n) => !only || only === n; let a, id, r, q; first: { if (['new', 'ask', 'cannot'].includes(only)) { await p.ctx.close(); break first; }
  await E.put(page); await page.evaluate(() => { const pt = window.__pt; pt.G.cfg.arSafety = true; pt.mods.Bots.tick = () => {}; pt.mods.Actors.stats || (pt.mods.Actors.stats = pt.mods.Actors.info); });

  // ---- the floor look in the 3-2-1
  await page.evaluate(() => { const C = window.__pt.mods.Room; C.turnOn(); return window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 1, mins: 30, space: 'room' }); });
  // this machine draws a few frames a second: the 3-2-1 waits here until the floor look is through (on a phone it waits 5 s at most, see the last checks)
  await page.evaluate(() => { const t = setInterval(() => { const H = window.__pt.mods.Host.H, R = window.__pt.mods.Room; if (H.phase === 'countdown' && R.state !== 'on') { H.playAt = H.now + 3.4; window.__pt.G.clock.countdown = 3.4; } else if (H.phase === 'play') clearInterval(t); }, 60); });
  s.check('it asks for the floor while the 3-2-1 runs', await until(page, () => window.__pt.mods.Room.ask && window.__pt.G.phase === 'countdown', null, 20000), await cov());
  await glide(page, -30, -32, 0, 500); await page.evaluate(() => { window.__cover.off = window.__pt.G.pose.turn - window.__phone.yaw; window.__sweeps = 0; window.__sures = []; let was = false; const f = () => { requestAnimationFrame(f); const R = window.__pt.mods.Room, c = R.cover; if (c && c.sweeping && !was) window.__sweeps++; was = !!(c && c.sweeping); window.__sures.push([performance.now(), R.sure]); }; f(); });
  const askText = await page.evaluate(() => { const e = document.querySelector('.rc-ask'); return e && e.getClientRects().length ? e.innerText.replace(/\s+/g, ' ').trim() : ''; });
  s.check('one line says what to do', /^Point at the floor and turn slowly/.test(askText), askText); await s.shot(page, 'floor');
  // he turns for as long as the line is there: a page that froze for a second has lost what it saw and begins again
  for (let i = 0; i <= 24 && (i <= 5 || await page.evaluate(() => !!window.__pt.mods.Room.ask)); i++) await glide(page, 5 - 35 * Math.cos(i * 0.6), -31 + 3 * Math.sin(i), 0, 60);
  await until(page, () => window.__pt.mods.Room.state === 'on', null, 15000); let c = await cov();
  s.check('the floor is found and real things count', c.state === 'on' && c.ready, c);
  const f0 = await page.evaluate(() => window.__cover.floors.slice(-1)[0]); s.check('the floor look is sure', f0 && f0.ok && f0.sure > 0.5, f0);
  s.check('the wave of dots ran once', await until(page, () => window.__sweeps === 1 && !window.__pt.mods.Room.cover.sweeping, null, 8000), await page.evaluate(() => window.__sweeps));
  s.check('then the line is gone and the match starts', await until(page, () => window.__pt.G.phase === 'play' && !document.querySelector('.rc-ask:not([hidden])'), null, 15000), await st(page).then((a) => a.phase));

  // ---- figures against the truth
  await page.evaluate(() => { setInterval(() => { window.__pt.mods.Host.H.ents.drops.length = 0; }, 100); });       // a supply drop would be counted as a part of the figure
  await glide(page, 0, -10); await looks(3);
  if (part('figures')) {
  id = await bot(-0.6, -2.2); r = rates(await E.judge(page, id)); q = await seen(id);
  s.check('in the open before the sofa: nothing of it is cut', r.all > 2000 && r.cutPc < 0.5 && r.edgeCut < r.all * 0.01, r); s.check('and all of it counts as seen', q.share === 1, q); await s.shot(page, 'open');
  // while it is my target a watcher counts the frames: the thin line under the dot was there, and nothing hung over its head in any of them
  await page.evaluate((id) => { const pt = window.__pt, w = window.__aimed = { n: 0, line: 0, over: 0 }, e = document.getElementById('hudTarget'); const f = () => { if (w.stop) return; requestAnimationFrame(f); const t = pt.G.self.target; if (!t || t.id !== id) return; w.n++; if (e && e.classList.contains('is-on') && e.classList.contains('is-thin')) w.line++; w.over = Math.max(w.over, pt.mods.Actors.stats().overlay); }; f(); }, id);
  await glide(page, -15.3, -5); a = await until(page, (id) => { const t = window.__pt.G.self.target, w = window.__aimed; return t && t.id === id && w.line > 0 && w.n > 3; }, id, 10000); r = await page.evaluate(() => { const w = window.__aimed; w.stop = true; return { frames: w.n, line: w.line, over: w.over }; });
  s.check('aimed at in the open its health stands under the dot and nothing hangs over its head', a && r.line > 0 && r.over === 0, { ...r, ...(await seen(id)) });
  await glide(page, 0, -10); s.check('out of the sights in the open: hurt by me it has its plate', await until(page, (id) => { const A = window.__pt.mods.Actors, a = A.figure(id), t = window.__pt.G.self.target; if (a) a.hurtByMe = A.debug().time; return !t && A.stats().overlay > 0; }, id, 10000), await seen(id)); const plate = (await seen(id)).plates;
  id = await bot(-0.6, -4.9); r = rates(await E.judge(page, id)); q = await seen(id);
  s.check('behind the sofa: the legs are hidden, head and chest are not', r.hid > 250 && r.shownPc < 3 && r.cutPc < 1 && q.share > 0.4 && q.share < 1, { r, q }); await s.shot(page, 'sofa');
  id = await bot(2.55, -4.05); await glide(page, 32, -8); await looks(3); q = await seen(id); r = rates(await E.judge(page, id));
  s.check('behind the wardrobe: nothing of it is left on the screen', r.hid > 1000 && r.open < r.all * 0.02 && r.shownPc < 1, r); await hurt(id); await sleep(600); a = await seen(id); s.check('no plate even when I have just hurt it, no name in the sights, no share', q.share === 0 && plate > 0 && q.plates === 0 && a.plates === 0 && !q.target && !a.target && !a.line, { q, hurt: a, plate }); await s.shot(page, 'wardrobe');
  await page.evaluate((id) => { const v = window.__pt.G.players.get(id); return [window.__a.wrap(Math.atan2(v.rx - window.__pt.G.self.x, -(v.rz - window.__pt.G.self.z)) * 180 / Math.PI - (window.__pt.G.pose.yaw - window.__phone.yaw)), -5]; }, id).then((a) => glide(page, a[0], a[1])); s.check('aimed straight at it: still no name and no red dot', !(await seen(id)).target, await seen(id));
  await glide(page, 20, -8); await looks(3); id = await bot(1.78, -4.05); r = rates(await E.judge(page, id)); q = await seen(id);
  s.check('half behind the wardrobe: cut along its side', r.hid > r.all * 0.15 && r.open > r.all * 0.15 && r.cutPc < 2 && r.shownPc < 3, { r, q }); await s.shot(page, 'half');

  }
  if (part('edges')) {
  // ---- between two looks: the answer turns with the phone, the memory fills what the picture did not have
  id = await bot(-0.6, -4.9); await glide(page, 0, -10); await looks(3); E.how.silent = true;
  for (const [y, t, ro] of [[12, -6, 0], [-14, -16, 8], [-22, -4, -12]]) { await glide(page, y, t, ro, 350); await page.evaluate(() => { window.__pt.mods.Depth.ms = 5000; }); r = rates(await E.judge(page, id, { edge: 5 })); s.check(`turned to ${y}, ${t}, roll ${ro} without a new look: the edge stays on the sofa`, r.state === 'on' && r.all > 1500 && r.hid > r.all * 0.15 && r.cutPc < 2 && r.shownPc < 4, r); }
  E.how.silent = false; await page.evaluate(() => { window.__pt.mods.Depth.ms = 100; });

  // ---- the scope
  await glide(page, -7, -14); await looks(3); await thumb('pointerdown'); await until(page, () => (window.__pt.ctx.R.camZoom || 1) > 1.2, null, 8000); await sleep(600); const zoom = await page.evaluate(() => window.__pt.ctx.R.camZoom || 1); r = rates(await E.judge(page, id, { edge: 6 }));
  s.check('in the scope the edge is where the picture has it', zoom > 1.2 && r.hid > r.all * 0.1 && r.cutPc < 2 && r.shownPc < 4, { zoom, r }); await s.shot(page, 'scope'); await thumb('pointerup'); await until(page, () => (window.__pt.ctx.R.camZoom || 1) === 1, null, 8000);

  // ---- my own hands and weapon are never cut
  E.how.wall = 0.5; await looks(4); const own = await page.evaluate(require('./coverscene.cjs').twoPictures, { hands: true, bare: true }), un = require('./coverscene.cjs').un, A = un(own.bare), B = un(own.cut); let there = 0, lost = 0; for (let i = 0; i < A.length; i++) if (i % own.w > own.w * 0.5 && Math.floor(i / own.w) > own.h * 0.6 && A[i] > 200) { there++; if (B[i] < 128) lost++; }
  s.check('something right before the phone never cuts the weapon in my hands', there > 3000 && lost < there * 0.01, { there, lost }); E.how.wall = 0;

  }
  if (part('back')) {
  // ---- it goes, and comes back, without a blink
  id = await bot(-0.6, -4.9);
  await page.evaluate(() => { window.__pt.mods.Depth.clear(); }); await glide(page, 0, -25); await looks(4); await glide(page, 0, -10); await until(page, () => window.__pt.mods.Room.state === 'on', null, 15000); c = await cov();
  await page.evaluate(() => { window.__sures.length = 0; }); E.how.light = 4; const dark = await until(page, () => window.__pt.mods.Room.why === 'dark' && window.__pt.mods.Room.sure === 0, null, 15000), fall = await page.evaluate(() => window.__sures.slice()); c = await cov(); let up = 0; for (let i = 1; i < fall.length; i++) if (fall[i][1] > fall[i - 1][1] + 1e-6) up++; const mid = fall.filter((v) => v[1] > 0.02 && v[1] < 0.98).length;
  s.check('too dark: it fades out once, nobody is hidden any more', dark && c.state === 'lost' && !c.chip.on && up === 0 && mid >= 2, { c, up, mid }); r = await E.judge(page, id); s.check('and the bot is whole again', r.all > 1500 && r.cut + r.shown + r.edgeCut + r.edgeShown >= r.hid && r.hid > 0, r);
  E.how.light = 120; s.check('light again: it comes back by itself', await until(page, () => window.__pt.mods.Room.state === 'on', null, 15000), await cov());

  // ---- a wall two steps ahead fills the picture and nothing is known: no metres, only what the floor proves (cutFloor of cut.js)
  const bareNow = () => { const R = window.__pt.mods.Room; return R.ready && !R.mapped && !R.cover.state().memory; };
  // nothing is known: the motion sensors slept and woke up somewhere else, so the page forgets, and the worker with it. Depth.clear() alone would leave the page what it knows, as long as he has not walked
  E.how.wall = 1.6; await page.evaluate(() => { const S = window.__pt.mods.Sensors, real = Object.getOwnPropertyDescriptor(S, 'gaps').get; Object.defineProperty(S, 'gaps', { configurable: true, enumerable: true, get: () => real() + 1 }); }); await glide(page, 0, -6); id = await bot(0.4, -13); await looks(5);
  const bare = await until(page, bareNow, null, 15000); r = rates(await E.judge(page, id)); q = await seen(id); s.check('a wall close by and nothing known: who is far behind it is hidden all the same', bare && r.hid > 40 && r.shownPc < 3 && q.share === 0, { bare, r, q });
  id = await bot(0.2, -1.35); await looks(2); r = rates(await E.judge(page, id)); q = await seen(id); s.check('and who stands before it is whole', await page.evaluate(bareNow) && r.all > 2000 && r.cutPc < 0.5 && q.share === 1, { r, q });
  E.how.wall = 0; await page.evaluate(() => { window.__pt.mods.Depth.clear(); }); await glide(page, 0, -25); await looks(4); await glide(page, 0, -10); id = await bot(-0.6, -4.9); s.check('one look down and everything has its metres again', await until(page, () => window.__pt.mods.Room.mapped, null, 15000), await cov());

  // ---- the browser takes the graphics away for a moment (another app, low memory) and gives them back
  await glide(page, -7, -10); await looks(3); await page.evaluate(() => { const g = window.__pt.ctx.R.renderer.getContext(); window.__lose = g.getExtension('WEBGL_lose_context'); window.__lose.loseContext(); }); await sleep(700); await page.evaluate(() => window.__lose.restoreContext()); await sleep(1500); await looks(4); r = rates(await E.judge(page, id));
  s.check('after the graphics were lost and came back real things hide again', r.state === 'on' && r.hid > r.all * 0.15 && r.cutPc < 2 && r.shownPc < 4, r);

  }
  const drift = await page.evaluate(() => window.__a.wrap(window.__pt.G.pose.turn - window.__phone.yaw - window.__cover.off)); if (Math.abs(drift) >= 1.5) console.log(`   note: this machine was too busy for a while and the made-up sensors slept: the room is turned by ${drift.toFixed(1)} degrees since`);      // says why, should one of the checks here fail; not a fault of the game

  // ---- the switch
  await page.evaluate(() => window.__pt.mods.Room.turnOff()); await sleep(500); c = await cov(); s.check('switched off: nothing is looked at, nothing is drawn', c.state === 'off' && !c.chip.on && (await page.evaluate(() => window.__cover.stops)) === 1, c);
  a = await st(page); s.check('no errors', !a.errors.length && !p.errors.length, [a.errors, p.errors]); await p.ctx.close(); }

  // ---- a phone that is new to it: the question, the download behind the game, the yard
  if (part('new') || only === 'ask') { const e = await phonePage(browser, base + '&seed=6', { gps: false }), g = e.page, card = () => g.evaluate(() => { const c = document.querySelector('.sc-cover-card'); return c && c.getClientRects().length ? c.innerText.replace(/\s+/g, ' ') : ''; }); await (await makeEyesIn()).put(g); await g.evaluate(() => { window.__cover.have = false; window.__pt.G.cfg.arSafety = true; });
    // play alone starts at once; the question comes with the results of the first real match, beside Play again
    const round = async () => { await g.evaluate(() => { return window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 1, mins: 5 }); }); await until(g, () => window.__pt.G.phase === 'play', null, 25000); const asked = await card(); await g.evaluate(() => { const H = window.__pt.mods.Host.H; H.endsAt = H.now + 0.5; }); await until(g, () => { const e = document.getElementById('endTitle'); return !!e && e.getClientRects().length > 0; }, null, 25000); await sleep(400); return asked; };
    const before = await round(); let t = await card(); s.check('before the first match nothing is asked; with its results it asks once, with the size of the download', before === '' && /26\sMB/.test(t) && /Get it/.test(t) && /Not now/.test(t) && (await g.evaluate(() => window.__cover.gets)) === 0, [before, t]); await s.shot(g, 'question');
    await g.click('#btnCoverNo'); await sleep(200); s.check('Not now: nothing is loaded, and it says where the switch is', /Settings/.test(await card()) && (await g.evaluate(() => window.__cover.gets === 0 && window.__pt.mods.Room.state === 'off')), await card());
    await g.evaluate(() => window.__pt.mods.Flow.leave()); await sleep(900); await round(); t = await card(); s.check('it is never asked again', t === '', t); await g.evaluate(() => window.__pt.mods.Flow.leave()); await sleep(900);
    await g.click('#btnSettings'); await sleep(300); await g.click('#cfgTab-place'); await sleep(300); const row = () => g.evaluate(() => { const r = document.getElementById('cfg-cover'); return r ? r.innerText.replace(/\s+/g, ' ') : ''; }); t = await row(); s.check('Settings has the switch with one line', /Real cover/.test(t) && /26 MB/.test(t), t); if (only === 'ask') { await e.ctx.close(); return s; }
    await g.evaluate(() => { window.__cover.slow = 150; const e = document.getElementById('cfg-cover'); (e.matches('button,input') ? e : e.querySelector('button,input') || e).click(); }); await sleep(600); s.check('switched on there: it is brought, once', (await g.evaluate(() => window.__cover.gets)) === 1, await g.evaluate(() => window.__cover.gets)); await until(g, () => window.__pt.mods.Room.have, null, 10000); t = await row(); s.check('and the line says what it does', /hide/.test(t) && !/MB/.test(t), t);
    await g.evaluate(() => { window.__pt.mods.Flow.go ? window.__pt.mods.Flow.go('home') : 0; return window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'sim', botCount: 2, botLevel: 1, mins: 5 }); }); await until(g, () => window.__pt.G.phase === 'play', null, 25000); await sleep(500); const y = await g.evaluate(() => ({ state: window.__pt.mods.Room.state, looks: window.__cover.looks, cover: !!window.__pt.ctx.R.scene.getObjectByName('cover'), world: window.__pt.G.world })); s.check('in the training yard it is off and costs nothing', y.world === 'sim' && y.state === 'off' && y.looks === 0 && !y.cover, y); await g.evaluate(() => window.__pt.mods.Flow.leave()); await sleep(900);
    // nobody has to do the floor look
    await g.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 1, mins: 5 })); const t0 = Date.now(); await until(g, () => window.__pt.G.phase === 'countdown', null, 15000); await glide(g, 0, 10, 0, 100); const went = await until(g, () => window.__pt.G.phase === 'play', null, 32000); s.check('a player who does not look at the floor plays all the same, soon', went && Date.now() - t0 < 16000, (Date.now() - t0) / 1000); s.check('and nobody is hidden from him', (await g.evaluate(() => window.__pt.mods.Room.ready)) === false, await g.evaluate(() => window.__pt.mods.Room.state));
    // held up all the while: nobody has told what a metre is, so the line comes in the match itself, once he has played a few seconds, and goes when he looks down (it could never be seen here: the stand-in left out the look's word for it)
    const line = () => g.evaluate(() => { const e = document.getElementById('hudPrompt'); return window.__pt.G.phase === 'play' && /is-on/.test(e.className) && e.getClientRects().length ? e.innerText.replace(/\s+/g, ' ').trim() : ''; }); await g.evaluate(() => { window.__pt.mods.Bots.tick = () => {}; }); let said = ''; for (let i = 0; i < 60 && !said; i++) { await sleep(400); said = await line(); }
    s.check('held up all through the 3-2-1: the line for the floor comes in the match', /^Point at the floor and turn slowly/.test(said), said || await g.evaluate(() => window.__pt.mods.Room.debug().floor)); await s.shot(g, 'floor-in-play');
    await glide(g, 0, -34); s.check('one look down and the line goes, and real things count', await until(g, () => { return window.__pt.mods.Room.mapped && !window.__pt.mods.Room.ask; }, null, 20000), await g.evaluate(() => ({ state: window.__pt.mods.Room.state, floor: window.__pt.mods.Room.debug().floor })));
    a = await st(g); s.check('no errors on the new phone', !a.errors.length && !e.errors.length, [a.errors, e.errors]); await e.ctx.close(); }
  if (part('cannot')) { const e = await phonePage(browser, base + '&seed=7', { gps: false }), g = e.page; await (await makeEyesIn()).put(g); await g.evaluate(async () => { window.__cover.have = false; window.__cover.can = { route: '', why: 'old' }; const R = window.__pt.mods.Room; await R.learn(); R.can = window.__cover.can; window.__pt.G.cfg.arSafety = true; });      // the first page has asked this browser already
   
    const lines = () => g.evaluate(() => window.__told); await g.evaluate(() => { const T = window.__told = []; new MutationObserver((L) => { for (const m of L) for (const n of m.addedNodes) { const t = (n.innerText || n.textContent || '').trim(); if (/cover/i.test(t)) T.push(t); } }).observe(document.getElementById('toasts'), { childList: true, subtree: true }); });
    let early = null; for (let i = 0; i < 2; i++) { await g.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 1, mins: 5 })); await until(g, () => window.__pt.G.phase === 'play', null, 25000); early = early || await lines(); await sleep(3600); await g.evaluate(() => window.__pt.mods.Flow.leave()); await sleep(900); }
    s.check('the line does not stand over the 3-2-1 and the name of the match', early.length === 0, early); const t = await lines(); s.check('a phone that cannot is told so once, in one short line', t.length === 1 && t[0].length < 80, t); s.check('and was never asked', !(await g.evaluate(() => !!document.querySelector('.sc-cover-card'))), 0); a = await st(g); s.check('no errors on that phone', !a.errors.length && !e.errors.length, [a.errors, e.errors]); await e.ctx.close(); }
  return s;
};

// rules, modes, mixed, friend, ages, seats, spot: real things in the rules (tools/coverrules.cjs)
const withClip = (clip) => { const launch = { args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile(clip)] }; if (process.env.HTTPS_PROXY) launch.proxy = { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' }; return chromium.launch(launch); };
const { rules, modes, mixed, friend, ages, seats, spot } = require('./coverrules.cjs')({ scenario, phonePage, duoLobby, st, until, sleep, withClip }); Object.assign(SC, { rules, modes, mixed, friend, ages, seats, spot });

// tools/show.cjs borrows the fake phone, the two-phone lobby and the scene clips for its pictures.
module.exports = { fakePhone, helpers, clipFile, duoLobby, phonePage, scenario, st, until, withClip, ARGS };
if (require.main === module) (async () => {
  if (!argv.includes('--no-build')) execFileSync('node', [path.join(ROOT, 'build.cjs')], { stdio: 'inherit' });
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = await startServer(0), base = srv.url + '/dist/index.html?test=1';
  const browser = await chromium.launch({ args: SCENE ? [...ARGS, '--use-file-for-fake-video-capture=' + clipFile(SCENE)] : ARGS });
  const out = [];
  for (const name of (wanted.length ? wanted : ['pose', 'solo', 'duo', 'onelife', 'boss', 'cover', 'rules', 'modes', 'mixed'])) {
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
