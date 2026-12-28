// The photo set: the same pictures of the built game on every run, to judge how real it looks and to compare two builds.
//   node tools/realset.cjs <tag> [--dir <tree with dist>] [--only name,name | --half 1|2] [--tier high|phone] [--hud 1] [--list 1]
// -> shots/set/<tag>-<tier>-<name>.png at 844x390, two dots a pixel. Two of them (cropman, cropgun) are cut out at 100 %.
//
//   bright room   room3 (whole soldier at 3 m), cropman, three (3, 5 and 8 m), room16 (at 1.6 m, against the window),
//                 hip, cropgun, sights, shot (the frame of a shot), hit (that of a hit), long (a sniper weapon at the hip)
//   sofa          behind a real sofa, with the real cover on       yard6, yard15   outside on grass
//   dim, dimsights   a warm room by lamp and fire                  night           a street with lamps, as dark as a phone sees it
//   boss          a boss in a garden                               train6, train20, trainlook   the training yard
//
// Every picture is the same again because nothing in the page knows the real time: clocks, timers and frames are ours and go
// on only when told (clock below), chance is seeded, and what loads at its own pace (weapon files, camera) is waited for while
// the clock stands. The photos of one scene are always walked through in the same order, also those --only leaves out before the
// last one asked for: only the drawing is spared. The camera is a true all-round photograph, cut out as a phone at that angle
// would see it. Before the first photo the phone turns once round, so the game can learn the light of the place as it does in a hand
// (not in sofa: there it only looks at the floor, as in the 3-2-1).
// Tiers: high  = quality 2, full sharpness, a strong chip (that is how a recent iPhone starts)
//        phone = quality 1 at 0.74 of that sharpness: the step of the ladder an ordinary iPhone or Android plays at
// The rooms living and yard are those of tools/realroom.cjs. The other four are CC0 photographs from polyhaven.com, fetched once
// into .tmp/panos (or PT_PANOS). They are for looking only: no part of the game, never committed.
// --half 1 and --half 2 took 85 and 83 s each with other tests beside them (load 11 to 12 on 4 cores); the fuller the machine, the longer.
// Photos of one scene (one line of SCENES) cost one start: ask for them together.
// Two runs give the same dots; only the grain of night can differ, by 2 of 255.
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..'), argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const TAG = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'set', TIER = opt('tier', 'high'), HUD = opt('hud', '0') === '1', DIR = path.resolve(opt('dir', ROOT)), OUT = path.join(ROOT, 'shots', 'set');
const W = 844, H = 390, TIERS = { high: { q: 2, ratio: 2 }, phone: { q: 1, ratio: 1.48 }, low: { q: 0, ratio: 1 } };

// ---- the places
const PANOS = { reading: 'reading_room', fireplace: 'fireplace', street: 'cobblestone_street_night', garden: 'studio_garden' };
/** One folder with every room, in the form tools/realroom.cjs reads: <room>/<point>.jpg, .json, .f32. */
function rooms() {
  const mine = path.join(ROOT, '.tmp', 'realset'), given = process.env.PT_ROOMS || path.join(ROOT, '.tmp', 'rooms');
  const link = (from, to) => { try { fs.unlinkSync(to); } catch (e) { /* new */ } fs.symlinkSync(from, to); };
  const store = [process.env.PT_PANOS, path.join(ROOT, '.tmp', 'panos')].filter(Boolean);
  for (const [room, name] of Object.entries(PANOS)) {
    const dir = path.join(mine, room); fs.mkdirSync(dir, { recursive: true });
    let file = store.map((d) => path.join(d, name + '.jpg')).find((f) => fs.existsSync(f));
    if (!file) {
      const d = store[0]; fs.mkdirSync(d, { recursive: true }); file = path.join(d, name + '.jpg');
      execFileSync('curl', ['-fsSL', '--retry', '3', '-o', file + '.part', `https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Tonemapped%20JPG/${name}.jpg`]); fs.renameSync(file + '.part', file);
    }
    link(fs.realpathSync(file), path.join(dir, 'A.jpg'));
    // nobody asks these for distances: a floor and a round wall five metres off are enough
    const w = 64, h = 32, r = new Float32Array(w * h); for (let j = 0; j < h; j++) { const p = (90 - (j + 0.5) / h * 180) * Math.PI / 180; r.fill(Math.min(5 / Math.cos(p), p < 0 ? 1.62 / -Math.sin(p) : Infinity), j * w, (j + 1) * w); }
    fs.writeFileSync(path.join(dir, 'A.f32'), Buffer.from(r.buffer)); fs.writeFileSync(path.join(dir, 'A.json'), JSON.stringify({ scene: room, point: 'A', x: 0, y: 0, eye: 1.62, low: -90, high: 90, w, h }));
  }
  for (const room of ['living', 'yard']) if (fs.existsSync(path.join(given, room))) link(fs.realpathSync(path.join(given, room)), path.join(mine, room));
  return mine;
}

// ---- the photos. look: yaw and pitch of the phone; men: [yaw, metres, turned from facing me], the others stand far behind; gun, ads, shot; crop: x, y, w, h of a part at 100 %
const SCENES = [
  { id: 'sofa', room: 'living', cover: true, photos: [{ name: 'sofa', look: [-25, -7], men: [[-27, 4.25, 20]] }] },
  { id: 'bright', room: 'reading', photos: [
    { name: 'room3', look: [-123, -12.5], men: [[-132, 3.1, 25]] },
    { name: 'cropman', same: 'room3', crop: [110, 0, 422, 390] },
    { name: 'three', look: [-125, -8], men: [[-133, 3, 25], [-142, 5, -30], [-148.5, 8, 10]] },
    { name: 'room16', look: [28, -5], men: [[22, 1.6, -20]] },
  ] },
  { id: 'yard', room: 'yard', photos: [
    { name: 'yard6', look: [-75, -6], men: [[-82, 6, 25]] },
    { name: 'yard15', look: [-77, -4], men: [[-80, 15, -20]] },
  ] },
  { id: 'night', room: 'street', light: 0.4, grain: 9, fps: 20, wet: 10, photos: [{ name: 'night', look: [-11, -7], men: [[-18, 5, 20]] }] },
  { id: 'arms', room: 'reading', photos: [
    { name: 'hip', look: [30, -6], men: [[24, 4.5, 20]] },
    { name: 'cropgun', same: 'hip', crop: [422, 195, 422, 195] },
    { name: 'sights', look: [27, -5], men: [[27, 4.5, 20]], ads: true },
    { name: 'shot', look: [27, -5], men: [[13, 3.6, 20]], shot: true },
    { name: 'hit', look: [27, -5], men: [[24, 4.5, 20]], shot: true },
    { name: 'long', look: [30, -6], men: [[24, 4.5, 20]], gun: 'longshot' },
  ] },
  { id: 'dim', room: 'fireplace', light: 0.7, grain: 5, fps: 20, wet: 10, photos: [
    { name: 'dim', look: [-33, -13], men: [[-42, 2.7, 20]] },
    { name: 'dimsights', look: [-42, -9], men: [[-42, 2.7, 20]], ads: true },
  ] },
  { id: 'boss', room: 'garden', boss: true, photos: [{ name: 'boss', look: [-23, -2], men: [[-30, 6.5, 10]] }] },
  { id: 'train', world: 'sim', photos: [
    { name: 'train6', look: [6, -6], men: [[0, 6, 25]] },
    { name: 'train20', look: [3, -3], men: [[1, 20, -20]] },
    { name: 'trainlook', look: [-60, 2], men: [] },
  ] },
];
const namesOf = (list) => list.flatMap((s) => s.photos.map((p) => p.name)), NAMES = namesOf(SCENES), HALF = { 1: namesOf(SCENES.slice(0, 4)), 2: namesOf(SCENES.slice(4)) };

/** Before anything of the page runs: time, timers, frames and chance are ours. __clock.step(ms) goes that far on and draws one frame. */
function clock(o) {
  const later = window.setTimeout.bind(window), D0 = Date, base = D0.UTC(2026, 5, 1, 10), timers = new Map(), chan = new MessageChannel(), asks = []; let frames = [], films = [], ids = 0, seed = 1, n = 0, filmAt = 0;
  const C = window.__clock = { t: 1000, bad: [], hold: null, skip: true, dry: false, busy: 0, later };
  const call = (f, a) => { try { f(...a); } catch (e) { C.bad.push(String(e && e.stack || e).slice(0, 300)); } };
  // whoever measures inside one frame how long something takes sees time go by with every look at the clock, not with the speed of this machine
  let looks = 0; performance.now = () => C.t + Math.max(0, ++looks - 3000) * 0.01;
  Object.defineProperty(Event.prototype, 'timeStamp', { get: () => C.t, configurable: true });
  window.Date = class extends D0 { constructor(...a) { if (a.length) super(...a); else super(base + C.t); } static now() { return base + C.t; } };
  C.seed = (s) => { seed = s; }; Math.random = () => { seed = seed * 16807 % 2147483647; return (seed - 1) / 2147483646; };
  const timer = (every) => (f, ms, ...a) => { const w = Math.max(every ? 1 : 0, +ms || 0); timers.set(++ids, { f, a, at: C.t + w, every: every ? w : 0 }); return ids; }, stop = (id) => { timers.delete(id); };
  window.setTimeout = timer(false); window.setInterval = timer(true); window.clearTimeout = window.clearInterval = stop; window.requestIdleCallback = (f) => window.setTimeout(() => f({ didTimeout: false, timeRemaining: () => 10 }), 1);
  window.requestAnimationFrame = (f) => { frames.push([++ids, f]); return ids; }; window.cancelAnimationFrame = (id) => { frames = frames.filter((q) => q[0] !== id); };
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (f) { films.push([++ids, (t) => f(t, { mediaTime: t / 1000, presentedFrames: ++n, expectedDisplayTime: t, presentationTime: t, width: this.videoWidth, height: this.videoHeight })]); return ids; };
  HTMLVideoElement.prototype.cancelVideoFrameCallback = (id) => { films = films.filter((q) => q[0] !== id); };
  // whoever reads the camera's picture gets the one of this very moment, not the one the browser's video has got round to
  // (C.dry: nobody sees this frame, so the camera gives two pictures a second, a fresh one to whoever asks, and the night picture rests)
  const pic = (s) => { const r = window.__room; if (!(s instanceof HTMLVideoElement && s.srcObject && r && r.canvas)) return s; if (C.dry && r.drawnAt !== C.t && r.redraw) { r.drawnAt = C.t; r.redraw(); } return r.canvas; };
  for (const [k, m] of [[CanvasRenderingContext2D, 'drawImage'], [WebGLRenderingContext, 'texImage2D'], [WebGLRenderingContext, 'texSubImage2D'], [WebGL2RenderingContext, 'texImage2D'], [WebGL2RenderingContext, 'texSubImage2D']]) { const real = k.prototype[m]; k.prototype[m] = function (...a) { return real.apply(this, a.map(pic)); }; }
  { const real = window.createImageBitmap; window.createImageBitmap = (s, ...a) => real.call(window, pic(s), ...a); }
  for (const k of [WebGLRenderingContext, WebGL2RenderingContext]) { const real = k.prototype.getParameter; k.prototype.getParameter = function (p) { return p === 37446 ? 'Apple GPU' : p === 37445 ? 'Apple Inc.' : real.call(this, p); }; }
  // asked whether a shader is done, a browser answers only once the page rests: with a clock that stands the game would ask for ever. Without this it takes one after the other
  for (const k of [WebGLRenderingContext, WebGL2RenderingContext]) { const real = k.prototype.getExtension; k.prototype.getExtension = function (n) { return n === 'KHR_parallel_shader_compile' ? null : real.call(this, n); }; }
  { const k = WebGL2RenderingContext.prototype, real = k.drawArrays; k.drawArrays = function (...a) { if (!(C.dry && this.canvas && this.canvas.id === 'night')) real.apply(this, a); }; }
  window.AudioContext = window.webkitAudioContext = window.OfflineAudioContext = window.webkitOfflineAudioContext = undefined;      // no sound in a photo, and it is heavy to make
  /** The renderer, as soon as there is one: its sharpness is fixed, and while C.skip nothing is drawn on the glass. */
  function own() {
    const R = window.__pt && window.__pt.ctx && window.__pt.ctx.R; if (!R || C.R) return; C.R = R; const r = R.renderer, draw = r.render.bind(r), ratio = r.setPixelRatio.bind(r);
    r.render = (s, c) => { if (!C.skip || r.getRenderTarget()) draw(s, c); }; r.setPixelRatio = () => ratio(o.ratio); r.setPixelRatio(); window.dispatchEvent(new Event('resize'));
  }
  C.step = (ms) => {
    looks = 0; own(); if (C.hold) call(C.hold, []); const to = C.t + ms;
    for (let i = 0; i < 20000; i++) { let id = 0, a = null; for (const [k, q] of timers) if (q.at <= to && (!a || q.at < a.at)) { a = q; id = k; } if (!a) break; C.t = Math.max(C.t, a.at); if (a.every) a.at = Math.max(a.at, C.t) + a.every; else timers.delete(id); call(a.f, a.a); }
    C.t = to; const film = !C.dry || C.t - filmAt >= 500, now = film ? films.concat(frames) : frames; frames = []; if (film) { films = []; filmAt = C.t; if (C.dry && window.__room && window.__room.redraw) window.__room.redraw(); } for (const q of now) call(q[1], [C.t]);
  };
  chan.port1.onmessage = () => { const f = asks.shift(); if (f) f(); };
  const rest = (ms) => new Promise((ok) => { if (ms) later(ok, ms); else { asks.push(ok); chan.port2.postMessage(0); } });
  /** n frames of ms each; what was asked of the outside (busy) is answered before the next one. */
  C.run = async (k, ms, real) => { for (let i = 0; i < k; i++) { C.step(ms); await rest(real || 0); while (C.busy > 0) await rest(2); } return C.t; };
  /** From here on every run is alike: the same time, all regular timers in step, the same chance. */
  C.align = (t) => { const d = t - C.t; C.t = t; for (const q of timers.values()) q.at = q.every ? t + q.every : q.at + d; C.seed(20260); };
  /** Turn the phone there at no more than 70 degrees a second. */
  C.glide = async (yaw, pitch, ms = 50) => { const P = window.__phone, a = [P.yaw, P.pitch], k = Math.max(1, Math.ceil(Math.max(Math.abs(yaw - a[0]), Math.abs(pitch - a[1])) / 70 * 1000 / ms)); for (let i = 1; i <= k; i++) { const u = i / k; P.look(a[0] + (yaw - a[0]) * u, a[1] + (pitch - a[1]) * u, 0); await C.run(1, ms); } };
  /** Draw on the glass, the same moment again and again, and give the browser the time to show it (the camera's picture too). */
  C.photo = async () => { const room = window.__room; C.skip = false; for (let i = 0; i < 2; i++) { C.step(0); await rest(0); } C.skip = true; if (room && room.redraw) for (let i = 0; i < 3; i++) { room.redraw(); await rest(70); } await rest(200); return true; };
}
/** After fakeRoom: its camera picture can be drawn once more without the clock going on. */
function redraw() { const real = window.setInterval; window.setInterval = (f, ms) => { if (f.name !== 'draw' || !window.__room) return real(f, ms); window.__room.redraw = f; return real(() => { if (!window.__clock.dry) f(); }, ms); }; }

/** In the page, once the match runs: soldiers stand where the photo needs them and do nothing. men: [yaw of the phone, metres, turned from facing me]. */
function stage() {
  const pt = window.__pt, G = pt.G, M = pt.mods, HH = M.Host.H, D = Math.PI / 180, C = window.__clock; M.Bots.tick = () => {}; window.__men = [];
  C.hold = () => {
    const me = [...HH.players.values()].find((p) => !p.bot); if (!me) return; me.hp = me.hpMax || 100; HH.ents.drops.length = 0;
    const off = G.world === 'ar' ? G.pose.yaw - window.__phone.yaw : G.self.yaw - window.__phone.yaw, boss = G.ents.wave && G.ents.wave.boss;
    [...HH.players.values()].filter((p) => p.bot && p.alive && !p.perk).sort((a, b) => (b.id === boss) - (a.id === boss)).forEach((p, i) => {
      const m = window.__men[i], b = m ? (m[0] + (window.__offFixed !== undefined ? window.__offFixed : off)) * D : (window.__phone.yaw + 180 + 20 * i) * D, d = m ? m[1] : 18; p.hp = p.hpMax || 100;
      p.x = me.x + Math.sin(b) * d; p.z = me.z - Math.cos(b) * d; p.yaw = ((b / D + 180 + (m ? m[2] : 0)) % 360 + 360) % 360; p.pitch = 0; p.hist.length = 0; p.posAt = HH.now;
    });
  };
}

async function scene(browser, url, S, want, report) {
  const { newPage, sleep } = require('./browser.cjs'), { fakePhone, helpers } = require('./artest.cjs'), T = TIERS[TIER], world = S.world || 'ar', t0 = Date.now();
  const p = await newPage(browser, { w: W, h: H, touch: true, scale: 2 }), page = p.page, note = (t) => report.notes.push(`${S.id}: ${t}`); page.setDefaultTimeout(60000);
  const say = (t) => { if (process.env.SAY) console.error(S.id, ((Date.now() - t0) / 1000).toFixed(1), t); };
  const run = (n, ms, real) => page.evaluate(([n, ms, real]) => window.__clock.run(n, ms, real), [n, ms, real || 0]);
  /** Let the page work while the clock (almost) stands, until f is true. */
  const until = async (f, a, what, ms = 0.01, max = 40000) => { const from = Date.now(); while (!(await page.evaluate(f, a))) { if (Date.now() - from > max) { note('waited in vain: ' + what); return false; } await run(2, ms, 15); } return true; };
  await page.addInitScript(clock, { ratio: T.ratio }); await page.addInitScript(redraw);
  if (world === 'ar') { const { putRoom } = require('./realroom.cjs'); p.room = await putRoom(page, { room: S.room, point: 'A', fps: S.fps || 4, size: [1920, 1080], light: S.light, grain: S.grain, abs: true, gps: false }); } else await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 });
  if (DIR !== ROOT) await page.route(/\/dist\//, (r) => { const f = path.join(DIR, 'dist', decodeURIComponent(new URL(r.request().url()).pathname).split('/dist/')[1]); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); });
  const cdp = await p.ctx.newCDPSession(page); await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await page.goto(`${url}/dist/index.html?test=1&seed=16&q=${T.q}`);
  await until(() => !!(window.__pt && window.__pt.ready) && (!window.__room || window.__room.ready || !!window.__room.error), null, 'the game', 16); await page.evaluate(helpers); say('page up');
  if (!HUD) await page.addStyleTag({ content: '#stage > *:not(canvas):not(video), #hud, #screens, #toasts, .rc-ask { visibility: hidden !important; } #hud *, #screens * { visibility: hidden !important; }' });
  let E = null; if (S.cover) { const { makeEyesIn } = require('./coverscene.cjs'), { truth } = require('./realroom.cjs'); E = await makeEyesIn(truth(S.room, 'A').along); await E.put(page); await page.evaluate(() => { const f = window.__coverDo, C = window.__clock; window.__coverDo = (...a) => { C.busy++; const r = f(...a); r.then(() => { C.busy--; }, () => { C.busy--; }); return r; }; window.__pt.G.cfg.arSafety = true; window.__pt.mods.Room.turnOn(); }); }

  // ---- the match
  const guns = ['pulse', ...S.photos.filter((q) => q.gun).map((q) => q.gun)];
  await page.evaluate(([g, set]) => {
    const pt = window.__pt, pr = pt.G.profile; pr.own = pr.own || {}; for (const q of g) pr.own['b:' + q] = true; pr.slots = [g[0], g[1] || 'volt']; pt.mods.Viewmodel._dbg.keep = g;
    window.__going = false; pt.mods.Flow.practice(set).then(() => { window.__going = true; }, (e) => { window.__going = String(e); }); if (set.mode === 'horde') window.__boss = true;
  }, [guns, S.boss ? { mode: 'horde', world, space: 'room', mins: 10 } : { mode: 'ffa', world, botCount: 3, botLevel: 1, mins: 60, space: 'room' }]);
  if (!(await until((w) => window.__pt.G.phase === 'countdown' && window.__pt.G.world === w && (w === 'sim' || (document.querySelector('video') || {}).videoWidth > 0), world, 'the match', 16))) note(JSON.stringify(await page.evaluate(() => [window.__going, window.__pt.G.phase, window.__pt.G.world])));
  await page.evaluate(() => { window.__clock.dry = true; }); say('match');
  if (S.boss) await page.evaluate(() => window.__pt.mods.Host.skipToWave(5));
  if (S.cover) await page.evaluate(() => { const HH = window.__pt.mods.Host.H; window.__clock.hold = () => { if (HH.phase === 'countdown' && window.__pt.mods.Room.state !== 'on') { HH.playAt = HH.now + 3.4; window.__pt.G.clock.countdown = 3.4; } }; window.__pt.mods.Bots.tick = () => {}; });
  const inHand = (g) => { const v = window.__pt.mods.Viewmodel._dbg.probe(); return v.w === g && !!v.real; }, take = (g) => page.evaluate((g) => { const s = window.__pt.G.self; if (s.weapon !== g) { s.slots = [g, s.weapon]; s.ammo[g] = 5; window.__pt.mods.Client.swap(0); } }, g);
  await page.evaluate((c) => { window.__clock.align(60000); if (!c) { const HH = window.__pt.mods.Host.H; HH.playAt = HH.now; } }, !!S.cover);
  if (!S.cover) await until(() => window.__pt.G.phase === 'play', null, 'the start', 50);
  for (const g of [...guns.slice(1), guns[0]]) { if (!S.cover) await take(g); await until(inHand, g, 'the weapon ' + g, S.cover ? 5 : 50); }      // every file is there before the clock counts
  await until(() => window.__pt.mods.Actors.stats().trooper.state !== 'loading', null, 'the soldiers');
  if (world === 'sim') await until(() => { const A = window.__pt.mods.Arena3D, i = A.info ? A.info() : A.stats ? A.stats() : null; return !i || i.state === undefined || i.state === 'ready' || i.state === 'up'; }, null, 'the yard');
  if (S.boss) await until(() => { const w = window.__pt.G.ents.wave, v = w && w.boss != null ? window.__pt.G.players.get(w.boss) : null; return !!v && v.alive && !v.guard; }, null, 'the boss', 50);
  await page.evaluate(() => { window.__clock.align(200000); }); await run(3, 50); say('all there');

  if (S.cover) {                                               // the look at the floor, as a player does it in the 3-2-1
    await page.evaluate(() => window.__clock.glide(-30, -32, 100)); await run(6, 100); await page.evaluate(() => { window.__cover.off = window.__pt.G.pose.turn - window.__phone.yaw; });
    for (let i = 0; i <= 24; i++) { if (i > 5 && await page.evaluate(() => window.__pt.mods.Room.state === 'on')) break; await page.evaluate((i) => window.__clock.glide(5 - 35 * Math.cos(i * 0.6), -31 + 3 * Math.sin(i), 100), i); }
    if (await page.evaluate(() => window.__pt.mods.Room.state) !== 'on') note('the real cover did not come up'); await page.evaluate(() => window.__clock.glide(-25, -7)); for (let i = 0; i < 10 && await page.evaluate(() => window.__pt.G.phase !== 'play'); i++) await run(20, 50);
  }
  await page.evaluate(stage); if (!HUD) await page.evaluate(() => { const A = window.__pt.mods.Actors.debug(); for (const b of [A.over, A.free]) if (b) b.mesh.layers.set(9); });
  const first = S.photos[0].look; if (world === 'ar') { await page.evaluate(async ([y, cover]) => { const C = window.__clock; if (cover) return; await C.glide(y - 360, -4, 100); for (let i = 1; i <= 12; i++) { await C.glide(y - 360 + i * 30, i % 2 ? 8 : -14, 100); await C.run(3, 150); } window.__phone.look(y, -14, 0); await C.run(30, 200); }, [first[0], !!S.cover]); }
  else await page.evaluate(() => { const G = window.__pt.G; window.__offFixed = undefined; window.__pt.mods.Host._place(G.meId, 0, 13, 0); });

  // ---- the photos
  say('light learned');
  for (const q of S.photos) {
    if (!S.photos.slice(S.photos.indexOf(q)).some((k) => want.includes(k.name))) break;
    say(q.name);
    const f = path.join(OUT, `${TAG}-${TIER}-${q.name}.png`), snap = async (clip) => { await page.screenshot({ path: f, animations: 'disabled', ...(clip ? { clip: { x: clip[0], y: clip[1], width: clip[2], height: clip[3] } } : {}) }); report.shots.push(path.relative(ROOT, f)); };
    if (q.same) { if (want.includes(q.name)) { if (!want.includes(q.same)) await page.evaluate(() => window.__clock.photo()); await snap(q.crop); } continue; }
    if (q.gun) await take(q.gun); else await take('pulse');
    await page.evaluate((m) => { window.__men = m; }, q.men); await page.evaluate(([y, pi]) => { window.__phone.look(y, pi, 0); return window.__clock.run(36, 100); }, q.look);
    if (q.ads) { await page.keyboard.down('Shift'); await run(20, 100); }
    if (!(await page.evaluate(inHand, q.gun || 'pulse'))) note(q.name + ': the real weapon is not in hand');
    if (q.shot) { let ok = false; for (let i = 0; i < 12 && !ok; i++) ok = await page.evaluate(() => { const x = window.__pt.mods.Fx._debug; window.__clock.step(1000 / 60); if (x) x.S.shots = 5039; return window.__pt.mods.Client.fire(); }); if (!ok) note(q.name + ': no shot'); await run(1, 1000 / 60); }
    if (want.includes(q.name)) {
      if (!q.shot) { await page.evaluate(() => { window.__clock.dry = false; }); await run(S.wet || 6, 50); }
      await page.evaluate(() => window.__clock.photo()); await snap();
      report.stats[q.name] = await page.evaluate(() => { const e = window.__pt.mods.Engine, s = e.stats(), c = e.camLight, G = window.__pt.G; return { q: s.quality, ratio: s.pixelRatio, chip: s.chip, calls: s.calls, tris: s.triangles, place: e.roomLight ? e.roomLight() : null, light: +c.level.toFixed(2), tint: [c.r, c.g, c.b].map((v) => +v.toFixed(2)), night: e.night(), yaw: +G.self.yaw.toFixed(1), pitch: +G.self.pitch.toFixed(1), key: e.KEYS.ar.map((v) => +v.toFixed(2)) }; });
    }
    // PT_COST=120: what one frame of this photo costs, drawn 120 times with the page's own clock and waited for (one dot is read back, so the chip has to finish)
    if (process.env.PT_COST && want.includes(q.name)) report.stats[q.name].cost = await page.evaluate((N) => { const C = window.__clock, R = window.__pt.ctx.R, gl = R.renderer.getContext(), px = new Uint8Array(4), now = () => Performance.prototype.now.call(performance), out = []; C.skip = false; for (let i = 0; i < N; i++) { const t = now(); C.step(0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); out.push(now() - t); } C.skip = true; out.sort((a, b) => a - b); return { n: N, min: +out[0].toFixed(2), p10: +out[N / 10 | 0].toFixed(2), p25: +out[N >> 2].toFixed(2), med: +out[N >> 1].toFixed(2), p75: +out[N * 3 >> 2].toFixed(2), mean: +(out.reduce((x, y) => x + y, 0) / N).toFixed(2), size: [gl.drawingBufferWidth, gl.drawingBufferHeight] }; }, Math.max(40, +process.env.PT_COST || 0));
    await page.evaluate(() => { window.__clock.dry = true; }); if (q.ads) { await page.keyboard.up('Shift'); await run(10, 100); }
    if (q.shot) await run(20, 100);
  }
  const bad = await page.evaluate(() => [...window.__clock.bad, ...window.__pt.errors, window.__room && window.__room.error].filter(Boolean)); report.errors.push(...p.errors, ...bad.map((b) => S.id + ': ' + b)); await p.ctx.close(); report.seconds[S.id] = Math.round((Date.now() - t0) / 1000);
}

(async () => {
  if (opt('list', '0') === '1') { console.log(NAMES.join(',')); return; }
  const want = opt('only', (HALF[opt('half', '0')] || NAMES).join(',')).split(','), odd = want.filter((n) => !NAMES.includes(n)); if (odd.length || !TIERS[TIER]) throw new Error('unknown: ' + (odd.join(', ') || TIER) + '; names: ' + NAMES.join(','));
  if (!fs.existsSync(path.join(DIR, 'dist', 'index.html'))) throw new Error('no dist in ' + DIR);
  process.env.PT_ROOMS = rooms(); fs.mkdirSync(OUT, { recursive: true });
  const { startServer } = require('./serve.cjs'), { ARGS } = require('./artest.cjs'), srv = await startServer(0), report = { tag: TAG, tier: TIER, shots: [], stats: {}, seconds: {}, notes: [], errors: [] };
  // two scenes at a time, each with a browser of its own: a page waits a lot, and no scene knows how long anything takes
  const todo = SCENES.filter((S) => S.photos.some((q) => want.includes(q.name))), two = async () => {
    const browser = await chromium.launch({ args: ARGS });
    for (let S; (S = todo.shift());) try { await scene(browser, srv.url, S, want, report); } catch (e) { report.notes.push(`${S.id}: stopped: ${String(e && e.message || e).slice(0, 400)}`); }
    await browser.close();
  };
  await Promise.all([two(), two()]); await srv.close(); console.log(JSON.stringify(report, null, 1).replace(/\n\s{3,}/g, ' ')); process.exit(report.errors.length || report.notes.some((n) => /stopped/.test(n)) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
