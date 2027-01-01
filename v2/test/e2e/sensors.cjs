// E2E for src/client/sensors.js in headless Chromium against demo/sensors.demo.js (the real Sensors, wired like main.js).
//   node test/e2e/sensors.cjs [--only pose,rel,ios,turned,refused,lens,rate,back,insecure,vision,real] [--real]
// The camera is Chromium's fake capture device, the location comes from Playwright's geolocation override, and the
// phone's motion sensors are played by the lab's simulated phone (real DeviceOrientationEvents on window).
// `vision` runs the detector code against a stand-in for the MediaPipe module (nothing is downloaded).
// `real` (only with --real or --only real; needs the network) fetches the real MediaPipe detector and points the fake
// camera at a public sample photo, once the right way up and once the way a rotation-locked phone delivers it.
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage, sleep, VENDOR } = require('../../tools/browser.cjs');
const { chromium } = require('playwright');

const FAKE_CAM = ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'];
const GL = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'];
const LIB = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14';
const MODEL = 'https://storage.googleapis.com/mediapipe-models/object_detector/efficientdet_lite0/float16/1/efficientdet_lite0.tflite';
const TEXT = {
  insecure: 'This page is not on https, so the phone will not share its camera, motion sensors or location.',
  viewer: 'This viewer does not share the camera, motion sensors or location. Open the game in a browser.',
  camDenied: 'Camera access was refused. Tap the icon beside the address, then Permissions, and allow Camera.',
  camNone: 'No camera was found on this device.',
  motionDenied: 'Motion sensor access was refused. Tap the icon beside the address, then Permissions, and allow Motion sensors.',
  motionNone: 'No motion sensors were found on this device.',
  gpsDenied: 'Location access was refused. Tap the icon beside the address, then Permissions, and allow Location.',
  coarse: 'Location is too coarse (±1500 m). Turn on Precise Location.',
};
const POSE_KEYS = ['acc', 'anchor', 'blind', 'box', 'camAspect', 'camera', 'dark', 'err', 'fix', 'found', 'gaps', 'heading', 'lag', 'last', 'lens', 'look', 'moving', 'ok', 'others', 'pitch', 'roll', 'seen', 'steps', 'thin', 'turn', 'vision', 'yaw'];   // SPEC 4.6
const HOME = { latitude: 24.86, longitude: 67.01, accuracy: 6 };
const M_LAT = 1 / 110540;

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const wantReal = args.includes('--real') || (only && only.includes('real'));
const results = [], rigs = [];
let group = '';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const wrap = (d) => ((d % 360) + 540) % 360 - 180;
function check(name, cond, detail) {
  results.push({ group, name, ok: !!cond });
  if (!cond) console.log(`  FAIL [${group}] ${name}${detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''}`);
}

/** Recorded before any page script runs: every camera and location call the page makes, and whether it was made
 *  inside the tap (the synchronous part of the click), with the time. */
function spy() {
  window.__calls = []; window.__inTap = false;
  window.addEventListener('click', () => { window.__inTap = true; setTimeout(() => { window.__inTap = false; }, 0); }, true);
  const note = (what, detail) => window.__calls.push({ what, detail, inTap: window.__inTap, t: performance.now() });
  const md = navigator.mediaDevices;
  if (md && md.getUserMedia) { const real = md.getUserMedia.bind(md); md.getUserMedia = (c) => { note('camera', c); return real(c); }; }
  const geo = navigator.geolocation;
  if (geo) {
    const watch = geo.watchPosition.bind(geo), clear = geo.clearWatch.bind(geo);
    geo.watchPosition = (ok, err, opt) => { const id = watch(ok, err, opt); note('watch', { opt, id }); return id; };
    geo.clearWatch = (id) => { note('clear', id); return clear(id); };
  }
}
/** An iPhone's (and newer Chrome's) question about the motion sensors. window.__motionAnswer decides the reply. */
function motionQuestion() {
  window.__asked = [];
  window.DeviceOrientationEvent.requestPermission = () => {
    window.__asked.push({ inTap: window.__inTap, calls: window.__calls.length, t: performance.now() });
    return new Promise((res, rej) => setTimeout(() => (window.__motionAnswer === 'throw' ? rej(new DOMException('needs a tap', 'NotAllowedError')) : res(window.__motionAnswer || 'granted')), 150));
  };
}

/** One lab page. opts: {w, h, geo, query, init: [fn], vision, browserContext: options for a context of my own}. */
async function open(browser, srv, opts = {}) {
  let made;
  if (opts.browserContext) {
    const ctx = await browser.newContext({ viewport: { width: opts.w || 844, height: opts.h || 390 }, hasTouch: true, isMobile: true, ...opts.browserContext });
    await ctx.route((url) => !/^(127\.0\.0\.1|localhost|insecure\.test)$/.test(url.hostname), (r) => (/three(\.min)?\.js/.test(r.request().url())
      ? r.fulfill({ path: path.join(VENDOR, 'three.min.js'), contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' } }) : r.abort()));
    const page = await ctx.newPage(), errors = [], logs = [];
    page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
    page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
    made = { ctx, page, errors, logs };
  } else made = await newPage(browser, { w: opts.w || 844, h: opts.h || 390, touch: true, geo: opts.geo || null, vision: !!opts.vision });
  const rig = { ...made, requests: [], name: opts.name || 'page' + rigs.length, quiet: !!opts.browserContext || !!opts.expectLogs };
  rigs.push(rig);
  rig.page.on('request', (q) => { const u = q.url(); if (!/^(http:\/\/(127\.0\.0\.1|localhost|insecure\.test)[:/]|data:|blob:|about:)/.test(u)) rig.requests.push(u); });
  await rig.page.addInitScript(spy);
  for (const fn of opts.init || []) await rig.page.addInitScript(fn);
  if (opts.route) await opts.route(rig.ctx);
  await rig.page.goto(opts.url || `${opts.base || srv.url}/.tmp/sensors.html?test=1${opts.query ? '&' + opts.query : ''}`);
  if (!opts.url) await rig.page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  return rig;
}
const info = (page) => page.evaluate(() => window.__info());
const pose = async (page) => (await info(page)).pose;
async function until(page, fn, arg, ms = 6000) {
  try { await page.waitForFunction(fn, arg, { timeout: ms, polling: 40 }); return true; } catch (e) { return false; }
}
/** Tap a lab button and wait for the answer of the prep() it starts. */
async function tap(page, id, ms = 12000) {
  const n = await page.evaluate(() => window.__lab.answered);
  await page.click('#' + id);
  await until(page, (k) => window.__lab.answered > k, n, ms);
  return page.evaluate(() => window.__lab.result);
}
const phone = (page, kind, opts) => page.evaluate(([k, o]) => window.__lab.phone.start(k, o || {}), [kind, opts]);
/** Turn the simulated phone, wait for the published pose to arrive there (base = where yaw 0 reads), return the pose. */
async function look(page, yaw, pitch = 0, roll = 0, base = 0) {
  await page.evaluate(([y, p, r]) => window.__lab.phone.look(y, p, r), [yaw, pitch, roll]);
  await until(page, ([y, p, r]) => {
    const q = window.__lab.G.pose, w = (d) => ((d % 360) + 540) % 360 - 180;
    return q.ok && Math.abs(w(q.yaw - y)) < 0.3 && Math.abs(q.pitch - p) < 0.3 && Math.abs(w(q.roll - r)) < 0.3;
  }, [yaw + base, pitch, roll], 2500);
  return pose(page);
}
const reads = (p, yaw, pitch, roll, tol = 1) => !!p && Math.abs(wrap(p.yaw - yaw)) < tol && Math.abs(p.pitch - pitch) < 1 && Math.abs(wrap(p.roll - roll)) < 1;
/** Is #cam showing moving pictures from a live camera track? */
function camState() {
  const v = document.getElementById('cam'), s = v.srcObject, tracks = s ? s.getTracks() : [];
  const q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality().totalVideoFrames : -1;
  return { has: !!s, video: tracks.filter((t) => t.kind === 'video').map((t) => t.readyState), audio: tracks.filter((t) => t.kind === 'audio').length, w: v.videoWidth, h: v.videoHeight,
    muted: v.muted, inline: v.playsInline, paused: v.paused, frames: q, shown: getComputedStyle(v).display !== 'none' };
}
async function moving(page) {
  const a = await page.evaluate(camState); await sleep(400);
  const b = await page.evaluate(camState);
  return { a, b, ok: b.frames > a.frames && b.w > 0 };
}
const quietPage = (rig) => !rig.errors.length && (rig.quiet || !rig.logs.length);

/* ------------------------------------------------------------------ groups ----------------------------------- */

const G = {};

/** Android in landscape: compass, camera, location; then stop() and start again. */
G.pose = async (srv) => {
  const browser = await launch();
  try {
    const rig = await open(browser, srv, { geo: HOME, name: 'pose' }), { page, ctx } = rig;
    const at0 = await info(page);
    check('support(): secure, camera, motion, gps', same(at0.support, { secure: true, camera: true, motion: true, gps: true, embedded: false }), at0.support);
    check('landscape phone: View.screenAngle() is 90', at0.view.angle === 90 && at0.view.rot === 0, at0.view);
    check('before prep: nothing runs', at0.pose.ok === false && at0.pose.camera === false && at0.pose.anchor === true && at0.pose.fix === null && at0.pose.seen === null && at0.pose.err === '', at0.pose);
    check('before prep: #cam has no stream and nothing was asked', at0.cam.tracks.length === 0 && (await page.evaluate(() => window.__calls.length)) === 0);
    const cost = await page.evaluate(() => { const S = window.__lab.Sensors, t0 = performance.now(); for (let i = 0; i < 20000; i++) S.update(1 / 60, 1 + i / 60); return (performance.now() - t0) / 20000; });
    check('update() is cheap when idle (< 0.01 ms)', cost < 0.01, cost);

    const says = await page.evaluate(async () => { const D = window.DeviceOrientationEvent; if (typeof D.requestPermission !== 'function') return 'no question'; try { return await D.requestPermission(); } catch (e) { return e.name; } });
    console.log(`  note: this browser's own answer to the motion question is "${says}" (the readings below are what counts)`);
    await phone(page, 'abs'); await page.evaluate(() => window.__lab.phone.look(0, 0, 0));
    const r = await tap(page, 'labAll');
    check('prep({camera, motion, gps}) from a tap: all three on, no errors', same(r, { camera: true, motion: true, gps: true, errors: [] }), r);
    const calls = await page.evaluate(() => window.__calls);
    check('the rear camera is asked for: big picture, and the lens in the same question', calls[0] && calls[0].what === 'camera' && same(calls[0].detail, { video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 }, zoom: true }, audio: false }), calls[0]);
    check('then the location watch, with high accuracy', calls.length === 2 && calls[1].what === 'watch' && same(calls[1].detail.opt, { enableHighAccuracy: true, maximumAge: 1000, timeout: 15000 }), calls);
    await until(page, () => !!window.__lab.G.pose.fix, null, 6000);
    const p0 = await look(page, 0, 0, 0);
    check('G.pose has exactly the SPEC 4.6 fields', same(Object.keys(p0).sort(), POSE_KEYS), Object.keys(p0).sort());
    check('pose: ok, camera, heading, no error, detector unknown', p0.ok === true && p0.camera === true && p0.err === '' && p0.seen === null && Math.abs(wrap(p0.heading)) < 1, p0);
    check('pose.fix is the phone position with its accuracy', !!p0.fix && Math.abs(p0.fix.lat - HOME.latitude) < 1e-6 && Math.abs(p0.fix.lon - HOME.longitude) < 1e-6 && p0.fix.acc === 6 && p0.acc === 6 && p0.anchor === false, p0);
    const clock = await page.evaluate(() => performance.now() / 1000);
    check('pose.fix.t is on the performance clock', !!p0.fix && p0.fix.t > 0 && p0.fix.t <= clock && clock - p0.fix.t < 10, [p0.fix && p0.fix.t, clock]);
    const cam = await moving(page);
    check('#cam shows the live camera: one video track, no audio, muted, inline, playing', cam.b.has && same(cam.b.video, ['live']) && cam.b.audio === 0 && cam.b.muted && cam.b.inline && !cam.b.paused && cam.b.shown, cam.b);
    check('#cam picture is 1920x1080 and frames keep coming', cam.ok && cam.b.w === 1920 && cam.b.h === 1080, [cam.a, cam.b]);

    for (const [yaw, pitch, roll, what] of [[0, 0, 0, 'north'], [90, 0, 0, 'east'], [180, 0, 0, 'south'], [270, 0, 0, 'west'], [0, 30, 0, 'up 30'], [0, -30, 0, 'down 30'], [200, 10, 20, 'rolled 20'], [45, -20, -15, 'all at once'], [359, 0, 0, 'just short of north']]) {
      const p = await look(page, yaw, pitch, roll);
      check(`facing ${what}: yaw ${yaw} pitch ${pitch} roll ${roll} within 1 degree`, reads(p, yaw, pitch, roll) && p.yaw >= 0 && p.yaw < 360, p);
      check(`facing ${what}: pose.heading is the compass direction`, p.heading != null && Math.abs(wrap(p.heading - yaw)) < 1, p.heading);
    }
    // The same through angles written down by hand (W3C: landscape with the top edge left, facing h, is alpha 90 - h, beta 0, gamma -90)
    await page.evaluate(() => window.__lab.phone.stop());
    const raw = async (alpha, beta, gamma, n = 6) => {
      for (let i = 0; i < n; i++) {
        await page.evaluate(([a, b, g]) => { for (const t of ['deviceorientation', 'deviceorientationabsolute']) window.dispatchEvent(new DeviceOrientationEvent(t, { alpha: a, beta: b, gamma: g, absolute: t !== 'deviceorientation' })); }, [alpha, beta, gamma]);
      await sleep(60);
      }
      return pose(page);
    };
    await raw(90, 0, -90, 50);                                         // the smooth stream has a new zero now: let the compass find it
    check('hand-written angles: (90, 0, -90) is north, level', reads(await raw(90, 0, -90), 0, 0, 0, 2.5));
    check('hand-written angles: (0, 0, -90) is east', reads(await raw(0, 0, -90), 90, 0, 0, 2.5));
    check('hand-written angles: (270, 180, 60) is north, 30 up', reads(await raw(270, 180, 60), 0, 30, 0, 2.5));
    check('hand-written angles: (90, 0, -60) is north, 30 down', reads(await raw(90, 0, -60), 0, -30, 0, 2.5));
    const before = await raw(90, 0, -90);
    await page.evaluate(() => window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { alpha: null, beta: null, gamma: null, absolute: true })));
    await sleep(200);
    const empty = await pose(page);
    check('an empty reading (no sensor) changes nothing', empty.ok === true && reads(empty, 0, 0, 0, 2.5) && Math.abs(wrap(empty.yaw - before.yaw)) < 0.01, [before, empty]);
    await phone(page, 'abs');

    // location: smoothed, glitches left out, coarse fixes refused
    const move = async (north, accuracy = 6) => { await ctx.setGeolocation({ latitude: HOME.latitude + north * M_LAT, longitude: HOME.longitude, accuracy }); await sleep(450); return pose(page); };
    const northOf = (p) => (p.fix.lat - HOME.latitude) / M_LAT;
    const g1 = await move(10);
    check('a 10 m step arrives smoothed (part of the way)', northOf(g1) > 2 && northOf(g1) < 9.5, northOf(g1));
    let g = g1; for (let i = 0; i < 8; i++) g = await move(10 + (i % 2) * 0.01);
    check('... and settles on the new place', Math.abs(northOf(g) - 10) < 1.5, northOf(g));
    const far1 = await move(500), far2 = await move(500.01);
    check('a 500 m jump is a glitch: twice ignored', Math.abs(northOf(far1) - northOf(g)) < 0.01 && Math.abs(northOf(far2) - northOf(g)) < 0.01, [northOf(g), northOf(far1), northOf(far2)]);
    const far3 = await move(500.02);
    check('... the third time it is believed', Math.abs(northOf(far3) - 500) < 1, northOf(far3));
    const coarse = await move(0, 1500);
    check('a coarse fix (±1500 m) is refused with advice', coarse.err === TEXT.coarse && Math.abs(northOf(coarse) - 500) < 1 && coarse.anchor === false, coarse);
    const fine = await move(500.03, 12);
    check('a good fix clears the advice; accuracy is published', fine.err === '' && fine.acc === 12 && fine.fix.acc === 12, fine);
    const fixedAt = fine.fix.t;
    await until(page, (t) => window.__lab.G.now - t > 12.3, fixedAt, 16000);
    const old = await pose(page);
    check('a fix older than 12 s is no position: fix null, anchor, acc 999', old.fix === null && old.anchor === true && old.acc === 999, old);
    check('the pose and the camera are untouched by that', old.ok === true && old.camera === true, old);
    const back = await move(0, 5);
    check('the next fix is taken as it is (no glide from the stale one)', !!back.fix && Math.abs(northOf(back)) < 0.01 && back.anchor === false && back.acc === 5, back);

    // stop() gives everything back
    await page.evaluate(() => { window.__tracks = document.getElementById('cam').srcObject.getTracks(); });
    await page.click('#labStop'); await sleep(300);
    const s = await info(page), ended = await page.evaluate(() => window.__tracks.map((t) => t.readyState));
    check('stop(): camera tracks ended and #cam emptied', same(ended, ['ended']) && s.cam.tracks.length === 0, [ended, s.cam]);
    check('stop(): G.pose says so', s.pose.ok === false && s.pose.camera === false && s.pose.fix === null && s.pose.anchor === true && s.pose.acc === 999 && s.pose.heading === null && s.pose.err === '' && s.pose.roll === 0, s.pose);
    const after = await page.evaluate(() => window.__calls.slice(2));
    check('stop(): the location watch is cleared', after.length === 1 && after[0].what === 'clear' && after[0].detail === calls[1].detail.id, after);
    await ctx.setGeolocation({ latitude: HOME.latitude + 30 * M_LAT, longitude: HOME.longitude, accuracy: 5 });
    await page.evaluate(() => window.__lab.phone.look(77, 5, 0)); await sleep(500);
    const dead = await pose(page);
    check('stop(): later readings and fixes are not listened to', dead.ok === false && dead.fix === null, dead);
    check('stop() twice is harmless', await page.evaluate(() => { window.__lab.Sensors.stop(); window.__lab.Sensors.stop(); return true; }));

    const r2 = await tap(page, 'labAll');
    check('prep() again after stop(): everything returns', same(r2, { camera: true, motion: true, gps: true, errors: [] }), r2);
    await until(page, () => !!window.__lab.G.pose.fix, null, 6000);
    const again = await look(page, 77, 5, 0), cam2 = await moving(page);
    check('... with a fresh camera track, pose and fix', reads(again, 77, 5, 0) && again.camera && !!again.fix && cam2.ok && same(cam2.b.video, ['live']), [again, cam2.b]);
    const r3 = await tap(page, 'labAll');
    const total = await page.evaluate(() => window.__calls.filter((c) => c.what !== 'clear').length);
    check('prep() while everything runs asks for nothing twice', same(r3, { camera: true, motion: true, gps: true, errors: [] }) && total === 4, [r3, total]);
    check('nothing but the page, its fonts and three.js was requested', rig.requests.every((u) => /fonts\.(googleapis|gstatic)\.com|cdnjs\.cloudflare\.com\/ajax\/libs\/three\.js/.test(u)), rig.requests);
    check('no page errors, no console errors', quietPage(rig), [rig.errors, rig.logs]);
  } finally { await browser.close(); }
};

/** A phone without a compass: aim is relative, heading null — camera practice still works. */
G.rel = async (srv) => {
  const browser = await launch();
  try {
    const rig = await open(browser, srv, { name: 'rel' }), { page } = rig;
    await phone(page, 'rel'); await page.evaluate(() => window.__lab.phone.look(123, 0, 0));
    const r = await tap(page, 'labSolo');
    check('prep({camera, motion}) from a tap', same(r, { camera: true, motion: true, gps: false, errors: [] }), r);
    const calls = await page.evaluate(() => window.__calls.map((c) => c.what));
    check('location was not touched', same(calls, ['camera']), calls);
    const a = await look(page, 123, 0, 0, 0), zero = wrap(a.yaw - 123);
    check('pose.ok with heading null and anchor true', a.ok && a.heading === null && a.anchor === true && a.fix === null && a.camera === true, a);
    const b = await look(page, 213, 25, 0, zero);
    check('turning right 90 adds 90 to the yaw, pitch reads 25', Math.abs(wrap(b.yaw - a.yaw - 90)) < 1 && Math.abs(b.pitch - 25) < 1 && Math.abs(b.roll) < 1 && b.heading === null, [a, b]);
    const c = await look(page, 13, -40, 12, zero);
    check('and on round the circle with pitch and roll', Math.abs(wrap(c.yaw - a.yaw - 250)) < 1 && Math.abs(c.pitch + 40) < 1 && Math.abs(c.roll - 12) < 1, c);
    // a quick turn is followed without overshoot or a trip the long way round
    await look(page, 350, 0, 0, zero);
    const trace = await page.evaluate(([to]) => new Promise((res) => {
      const out = [], G0 = window.__lab.G; window.__lab.phone.look(to, 0, 0);
      const t0 = performance.now(), tick = () => { out.push([performance.now() - t0, G0.pose.yaw]); if (performance.now() - t0 < 400) requestAnimationFrame(tick); else res(out); };
      requestAnimationFrame(tick);
    }), [20]);
    const rel = trace.map(([t, y]) => [t, wrap(y - zero - 350)]), at100 = rel.filter(([t]) => t <= 110).pop(), worst = Math.max(...rel.map(([, d]) => d)), least = Math.min(...rel.map(([, d]) => d));
    check('a 30 degree flick across north: within 2 degrees after 0.1 s, never the long way, no overshoot', !!at100 && Math.abs(at100[1] - 30) < 2 && least > -0.5 && worst < 30.5, { at100, least, worst });
    check('no page errors, no console errors', quietPage(rig), [rig.errors, rig.logs]);
  } finally { await browser.close(); }
};

/** iPhone: the question first and inside the tap, the compass of the top edge anchors north. */
G.ios = async (srv) => {
  const browser = await launch();
  try {
    const rig = await open(browser, srv, { init: [motionQuestion], name: 'ios' }), { page } = rig;
    await phone(page, 'ios'); await page.evaluate(() => window.__lab.phone.look(0, 0, 0));
    const r = await tap(page, 'labSolo');
    const asked = await page.evaluate(() => window.__asked), calls = await page.evaluate(() => window.__calls);
    check('prep with the question granted', same(r, { camera: true, motion: true, gps: false, errors: [] }), r);
    check('the motion question is asked once, synchronously inside the tap', asked.length === 1 && asked[0].inTap === true, asked);
    check('... before anything else, and the camera only after the answer', asked[0].calls === 0 && calls[0].what === 'camera' && calls[0].t - asked[0].t >= 140, [asked, calls.map((c) => [c.what, c.t])]);
    for (const [yaw, pitch, roll] of [[0, 0, 0], [90, 0, 0], [200, -20, 0], [10, 30, 15]]) {
      const p = await look(page, yaw, pitch, roll);
      check(`compass anchors north: yaw ${yaw} pitch ${pitch} roll ${roll}`, reads(p, yaw, pitch, roll) && p.heading != null && Math.abs(wrap(p.heading - yaw)) < 1, p);
    }
    await tap(page, 'labSolo');
    check('not asked again while the readings flow', (await page.evaluate(() => window.__asked.length)) === 1);
    // a compass that follows half a second behind must not drag the aim, neither in a fast turn nor while it catches up
    await look(page, 30, 0, 0); await sleep(1500);
    const swing = await page.evaluate(() => new Promise((res) => {
      const ph = window.__lab.phone, G0 = window.__lab.G, w = (d) => ((d % 360) + 540) % 360 - 180, t0 = performance.now();
      let heard = 30, last = t0, turning = 0, after = 0, behind = 0, was = 30;
      const tick = () => {
        const now = performance.now(), t = (now - t0) / 1000, yaw = 30 + Math.min(t, 1) * 150;
        heard += w(yaw - heard) * (1 - Math.exp(-(now - last) / 500)); last = now;
        ph.compassLag = w(heard - yaw); ph.look(yaw, 0, 0);
        const off = Math.min(Math.abs(w(G0.pose.yaw - yaw)), Math.abs(w(G0.pose.yaw - was))); was = yaw;      // the aim follows the reading of the frame before: on a busy machine one frame alone is worth 8 degrees
        if (t < 1) { turning = Math.max(turning, off); behind = Math.max(behind, Math.abs(ph.compassLag)); } else after = Math.max(after, off);
        if (t < 3.5) requestAnimationFrame(tick); else res({ turning, after, behind });
      };
      requestAnimationFrame(tick);
    }));
    check('turning at 150 deg/s, the compass up to 60+ degrees behind: the aim stays within 8 degrees', swing.behind > 55 && swing.turning < 8, swing);
    check('... and is not pulled back while the compass catches up', swing.after < 8, swing);
    await sleep(2500);
    const calm = await pose(page);
    check('... and reads the true heading once the phone has been steady', Math.abs(wrap(calm.yaw - 180)) < 2.5 && Math.abs(wrap(calm.heading - calm.yaw)) < 0.01, calm);
    check('no page errors, no console errors', quietPage(rig), [rig.errors, rig.logs]);
    await rig.ctx.close();

    const no = await open(browser, srv, { init: [motionQuestion, () => { window.__motionAnswer = 'denied'; }], name: 'ios-denied' });
    const t0 = Date.now(), rn = await tap(no.page, 'labSolo'), took = Date.now() - t0;
    check('question refused: motion off with its own line, the camera still starts', same(rn, { camera: true, motion: false, gps: false, errors: [TEXT.motionDenied], refused: { camera: false, motion: true } }), rn);
    const pn = await pose(no.page);
    check('... G.pose: not ok, camera live, the same words in pose.err', pn.ok === false && pn.camera === true && pn.err === TEXT.motionDenied, pn);
    check('... answered within 3 s', took < 3000, took);
    await no.page.evaluate(() => { window.__motionAnswer = 'granted'; });
    const retry = tap(no.page, 'labSolo');                                   // a phone that said no sends nothing until it says yes
    await sleep(400); await phone(no.page, 'ios');
    const ry = await retry;
    check('the next tap asks again and gets through', same(ry, { camera: true, motion: true, gps: false, errors: [] }) && (await no.page.evaluate(() => window.__asked.length)) === 2 && (await pose(no.page)).err === '', ry);
    check('no page errors, no console errors', quietPage(no), [no.errors, no.logs]);
    await no.ctx.close();

    const blind = await open(browser, srv, { init: [motionQuestion], name: 'ios-no-compass' });
    await phone(blind.page, 'ios', { compass: false }); await blind.page.evaluate(() => window.__lab.phone.look(40, 0, 0));
    await tap(blind.page, 'labSolo');
    const b1 = await pose(blind.page); await blind.page.evaluate(() => window.__lab.phone.look(100, 10, 0)); await sleep(400);
    const b2 = await pose(blind.page);
    check('an uncalibrated compass is not believed: relative yaw, heading null', b1.ok && b1.heading === null && b2.heading === null && Math.abs(wrap(b2.yaw - b1.yaw - 60)) < 1 && Math.abs(b2.pitch - 10) < 1, [b1, b2]);
    await blind.ctx.close();
  } finally { await browser.close(); }
};

/** A page that stays portrait (rotation lock) with the stage turned on its side. */
G.turned = async (srv) => {
  const browser = await launch();
  try {
    const rig = await open(browser, srv, { w: 390, h: 844, name: 'turned' }), { page } = rig;
    const v0 = (await info(page)).view;
    check('portrait page: screen angle 0, stage upright', v0.angle === 0 && v0.rot === 0 && v0.w === 390, v0);
    await page.evaluate(() => window.__lab.lock(true));
    const v1 = (await info(page)).view;
    check('landscape lock turns the stage: View.screenAngle() is 90', v1.rot === 90 && v1.angle === 90 && v1.w === 844 && v1.h === 390, v1);
    await phone(page, 'abs', { hold: 90 }); await page.evaluate(() => window.__lab.phone.look(0, 0, 0));
    const r = await tap(page, 'labSolo');
    check('prep from a tap on the turned stage', same(r, { camera: true, motion: true, gps: false, errors: [] }), r);
    for (const [yaw, pitch, roll] of [[0, 0, 0], [90, 0, 0], [180, 30, 0], [270, -30, 0], [45, 10, 20]]) {
      const p = await look(page, yaw, pitch, roll);
      check(`phone held sideways, page portrait: yaw ${yaw} pitch ${pitch} roll ${roll}`, reads(p, yaw, pitch, roll), p);
    }
    const cam = await moving(page);
    check('#cam is live behind the turned stage', cam.ok && same(cam.b.video, ['live']), cam.b);
    await look(page, 120, 0, 0);
    await page.evaluate(() => window.__lab.lock(false)); await sleep(400);
    const flat = await pose(page);
    check('lock off (page upright again): the same phone now reads as lying on its side', Math.abs(wrap(flat.yaw - 120)) < 1 && Math.abs(flat.pitch) < 1 && Math.abs(wrap(flat.roll + 90)) < 1, flat);
    await page.evaluate(() => { window.__lab.phone.start('abs'); window.__lab.phone.look(120, 0, 0); });
    const up = await look(page, 120, 0, 0);
    check('a phone held upright on the portrait page is level', reads(up, 120, 0, 0), up);
    check('no page errors, no console errors', quietPage(rig), [rig.errors, rig.logs]);
  } finally { await browser.close(); }
};

/** Refusals, each from the browser itself: location, camera, no camera at all, no motion sensors. */
G.refused = async (srv) => {
  let browser = await chromium.launch({ args: FAKE_CAM });
  try {
    const rig = await open(browser, srv, { browserContext: { permissions: ['camera'] }, name: 'no-location' }), { page } = rig;
    await phone(page, 'abs');
    const r = await tap(page, 'labAll');
    check('location refused by the browser: its own line, camera and motion still on', same(r, { camera: true, motion: true, gps: false, errors: [TEXT.gpsDenied] }), r);
    const p = await pose(page), calls = await page.evaluate(() => window.__calls.map((c) => c.what));
    check('... G.pose: anchor, no fix, the same words in pose.err', p.anchor === true && p.fix === null && p.ok && p.camera && p.err === TEXT.gpsDenied, p);
    check('... the refused watch was dropped', same(calls, ['camera', 'watch', 'clear']), calls);
    const again = await tap(page, 'labAll');
    check('... and the next tap asks afresh', same(again.errors, [TEXT.gpsDenied]) && (await page.evaluate(() => window.__calls.filter((c) => c.what === 'watch').length)) === 2, again);
    check('no page errors', !rig.errors.length, rig.errors);

    const still = await open(browser, srv, { browserContext: { permissions: ['camera', 'geolocation'], geolocation: HOME }, name: 'no-motion', init: [() => { delete DeviceOrientationEvent.requestPermission; delete DeviceMotionEvent.requestPermission; }] });
    const t0 = Date.now(), rs = await tap(still.page, 'labAll'), took = Date.now() - t0;
    check('sensors that never answer: "no motion sensors", camera and location on', rs.camera === true && rs.gps === true && rs.motion === false && rs.errors.length === 1 && [TEXT.motionNone, TEXT.motionDenied].includes(rs.errors[0]), rs);
    check('... answered after a short wait (1.5 to 4 s)', took >= 1400 && took < 4000, took);
    const ps = await pose(still.page);
    check('... G.pose: not ok, camera live, a fix, the words in pose.err', ps.ok === false && ps.camera === true && !!ps.fix && ps.err === rs.errors[0], ps);
    await phone(still.page, 'abs'); await sleep(300);
    const woke = await pose(still.page);
    check('... a sensor that wakes up late still counts, and the message goes', woke.ok === true && woke.err === '', woke);
    check('no page errors', !still.errors.length, still.errors);
  } finally { await browser.close(); }

  browser = await chromium.launch({ args: ['--use-fake-device-for-media-stream'] });       // a browser shell that cannot show the camera question
  try {
    const rig = await open(browser, srv, { browserContext: { permissions: ['geolocation'], geolocation: HOME }, name: 'no-camera-question' }), { page } = rig;
    await phone(page, 'abs');
    const why = await page.evaluate(() => navigator.mediaDevices.getUserMedia({ video: true }).then(() => 'ok', (e) => e.name));
    const r = await tap(page, 'labAll');
    check('a shell that cannot ask for the camera (' + why + '): "open the game in a browser", motion and location still on', why === 'NotSupportedError' && same(r, { camera: false, motion: true, gps: true, errors: [TEXT.viewer] }), [why, r]);
    const p = await pose(page), c = await page.evaluate(camState);
    check('... G.pose.camera false, pose.err in the same words, #cam empty', p.camera === false && p.err === TEXT.viewer && p.ok && c.has === false, [p, c]);
    check('no page errors', !rig.errors.length, rig.errors);

    // the user says no: this headless browser cannot do that itself, so the refusal is played (a real DOMException)
    const no = await open(browser, srv, { browserContext: { permissions: ['geolocation'], geolocation: HOME }, name: 'camera-denied',
      init: [() => { navigator.mediaDevices.getUserMedia = (c) => { window.__calls.push({ what: 'camera', detail: c }); return Promise.reject(new DOMException('Permission denied', 'NotAllowedError')); }; }] });
    await phone(no.page, 'abs');
    const rn = await tap(no.page, 'labAll'), pn = await pose(no.page);
    check('camera refused (played NotAllowedError): its own line, asked once, the rest still on', same(rn, { camera: false, motion: true, gps: true, errors: [TEXT.camDenied], refused: { camera: true, motion: false } }) && pn.err === TEXT.camDenied && (await no.page.evaluate(() => window.__calls.filter((x) => x.what === 'camera').length)) === 1, [rn, pn]);
    check('no page errors', !no.errors.length, no.errors);
  } finally { await browser.close(); }

  // inside another site's frame that does not pass the sensors on (an in-app viewer)
  browser = await chromium.launch({ args: FAKE_CAM });
  try {
    fs.writeFileSync(path.join(ROOT, '.tmp', 'sensors-frame.html'), `<!DOCTYPE html><meta charset="utf-8"><title>viewer</title><body style="margin:0"><iframe id="game" src="http://localhost:${srv.port}/.tmp/sensors.html?test=1" style="width:844px;height:390px;border:0"></iframe>`);
    const rig = await open(browser, srv, { url: srv.url + '/.tmp/sensors-frame.html', browserContext: { viewport: { width: 900, height: 450 }, permissions: ['camera', 'geolocation'], geolocation: HOME }, name: 'viewer' });
    const frame = rig.page.frames().find((f) => /localhost/.test(f.url()));
    await frame.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    const browserSays = await frame.evaluate(() => navigator.mediaDevices.getUserMedia({ video: true }).then((st) => { st.getTracks().forEach((x) => x.stop()); return 'ok'; }, (e) => e.name));
    const sup = await frame.evaluate(() => window.__lab.Sensors.support());
    check('in a frame without camera rights the browser refuses the camera (' + browserSays + ')', browserSays === 'NotAllowedError', browserSays);
    check('... and support() already says so: no camera, no motion, no gps', same(sup, { secure: true, camera: false, motion: false, gps: false, embedded: true }), sup);
    const before = await frame.evaluate(() => window.__calls.length);
    await frame.click('#labAll');
    await frame.waitForFunction(() => window.__lab.answered > 0, null, { timeout: 8000 });
    const r = await frame.evaluate(() => window.__lab.result), p = await frame.evaluate(() => window.__info().pose);
    check('... prep(): one line that says where to go, nothing asked', same(r, { camera: false, motion: false, gps: false, errors: [TEXT.viewer] }) && p.err === TEXT.viewer && (await frame.evaluate(() => window.__calls.length)) === before, [r, p]);
    check('no page errors', !rig.errors.length, rig.errors);
  } finally { await browser.close(); }

  browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream'] });           // allowed, but there is no camera
  try {
    const rig = await open(browser, srv, { browserContext: { permissions: ['camera', 'geolocation'], geolocation: HOME }, name: 'no-camera' }), { page } = rig;
    await phone(page, 'abs');
    const r = await tap(page, 'labSolo');
    const calls = await page.evaluate(() => window.__calls.map((c) => [c.what, c.detail.video === true ? 'any' : 'rear']));
    check('no camera in the device: "No camera was found"', same(r, { camera: false, motion: true, gps: false, errors: [TEXT.camNone] }), r);
    check('... after trying the rear camera and then any camera (v1)', same(calls, [['camera', 'rear'], ['camera', 'any']]), calls);
    check('no page errors', !rig.errors.length, rig.errors);
  } finally { await browser.close(); }
};

/** A camera with a lens that moves, drawn on a canvas; window.__fake is its switchboard. Two cameras on the back: the
 *  browser hands out the ultra-wide one first. */
function fakeCamera() {
  const F = window.__fake = { zoom: 1, asked: [], opened: [], fail: false, delay: 120, live: null };
  const list = [['w', 'camera2 2, facing back'], ['m', 'camera2 0, facing back'], ['f', 'camera2 1, facing front']];
  navigator.mediaDevices.enumerateDevices = async () => list.map(([deviceId, label]) => ({ kind: 'videoinput', deviceId, label }));
  navigator.mediaDevices.getUserMedia = async (c) => {
    F.opened.push(c); if (F.refuse) throw new DOMException('in use', 'NotReadableError');
    const d = c.video.deviceId, id = d ? d.exact || d.ideal : 'w', cv = document.createElement('canvas'), g = cv.getContext('2d'); cv.width = 640; cv.height = 360;
    let on = true, n = 0;
    const paint = () => { if (!on) return; if (F.still !== true) { const z = F.zoom; g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#334'; g.fillRect(0, 0, 640, 360); g.setTransform(z, 0, 0, z, 320, 180);
      for (let i = 0; i < 60; i++) { g.fillStyle = `hsl(${i * 67 % 360} 60% ${25 + i * 31 % 60}%)`; g.fillRect((i * 137 % 640) - 320, (i * 89 % 360) - 180, 30 + i * 7 % 50, 20 + i * 11 % 40); } g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = n++ % 2 ? '#fff' : '#eee'; g.fillRect(0, 0, 2, 2); } setTimeout(paint, 33); };
    F.still = false; paint();
    const s = cv.captureStream(30), t = s.getVideoTracks()[0], stop = t.stop.bind(t);
    t.stop = () => { on = false; stop(); };
    Object.defineProperty(t, 'label', { value: list.find((l) => l[0] === id)[1] });
    t.getCapabilities = () => ({ zoom: { min: 0.5, max: 4, step: 0.1 }, focusMode: ['manual', 'continuous'] });
    t.getSettings = () => ({ deviceId: id, zoom: F.zoom, focusMode: 'manual', width: 640, height: 360 });
    t.applyConstraints = (x) => { F.asked.push(x); const z = (x.advanced || []).find((a) => a.zoom); if (F.fail) return Promise.reject(new DOMException('no', 'OperationError'));
      return new Promise((ok) => setTimeout(() => { if (z) setTimeout(() => { F.zoom = z.zoom; }, 60); ok(); }, F.delay)); };
    F.live = { t, id }; return s;
  };
}
const hide = (page, on) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, on);

/** The main camera is found, the lens takes its share of a scope without a jump, and quietly leaves it when it cannot. */
G.lens = async (srv) => {
  const browser = await launch();
  try {
    const rig = await open(browser, srv, { init: [fakeCamera], name: 'lens' }), { page } = rig;
    await phone(page, 'abs'); const r = await tap(page, 'labSolo');
    check('the camera runs', r.camera === true, r);
    const o = await page.evaluate(() => ({ opened: window.__fake.opened.map((c) => c.video.deviceId || null), id: window.__fake.live.id, asked: window.__fake.asked }));
    check('the ultra-wide was handed out: the main camera is opened instead', o.id === 'm' && o.opened.length === 2 && o.opened[1].exact === 'm', o);
    check('focus is set to follow the picture, in a request of its own', o.asked.length === 1 && same(o.asked[0], { advanced: [{ focusMode: 'continuous' }] }), o.asked);
    const scope = (z) => page.evaluate((to) => { const g = window.__lab.G; g.world = 'ar'; g.phase = 'play'; g.self = Object.assign(g.self || {}, { alive: true, weapon: 'longshot', zoomLv: to > 1 ? 1 : 0 }); return new Promise((res) => {
      const from = g.self.zoom || 1, t0 = performance.now(), log = []; let jump = 0;
      const tick = () => { const t = performance.now() - t0; g.self.zoom = from + (to - from) * Math.min(1, t / 150); g.self.adsOn = to > 1;
        const lens = g.pose.lens, whole = Math.max(g.self.zoom, lens) / lens * window.__fake.zoom; if (t > 600) jump = Math.max(jump, Math.abs(whole / Math.max(1, to) - 1)); log.push([Math.round(t), +lens.toFixed(2), +window.__fake.zoom.toFixed(2)]);
        if (t < 1600) requestAnimationFrame(tick); else res({ lens, fake: window.__fake.zoom, jump, log: log.filter((x, i, a) => !i || x[1] !== a[i - 1][1] || x[2] !== a[i - 1][2]) }); };
      tick(); }); }, z);
    const inn = await scope(3);
    check('scope 3x: the lens goes there, and pose.lens says so', Math.abs(inn.lens - 3) < 0.05 && Math.abs(inn.fake - 3) < 0.05, inn);
    const seen = inn.log.find((x) => x[2] > 2.5), told = inn.log.find((x) => x[1] > 2.5);
    check('... handed over within 0.1 s of the picture changing', seen && told && told[0] - seen[0] < 100 && told[0] >= seen[0], inn.log);
    const out = await scope(1);
    check('scope let go: the lens comes back', out.lens === 1 && out.fake === 1, out);
    const weak = await scope(1.3); check('a weak scope does not move the lens', weak.fake === 1 && weak.lens === 1, weak); await scope(1);
    await page.evaluate(() => { window.__fake.fail = true; window.__fake.asked.length = 0; });
    const no = await scope(3), n = await page.evaluate(() => window.__fake.asked.length);
    check('a lens that refuses: pose.lens stays 1, asked three times and never again', no.lens === 1 && n === 3, [no, n]);
    check('no page errors', !rig.errors.length, rig.errors);
  } finally { await browser.close(); }
};

/** How many pictures the camera is asked for: 60, whoever plays, on every phone. In the dark no number at all; an iPhone's camera is opened anew for that, once, and the last picture stays until the new one is there. */
G.rate = async (srv) => {
  const browser = await launch(), IPHONE = () => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1' }); };
  try {
    for (const apple of [true, false]) {
      const rig = await open(browser, srv, { init: apple ? [fakeCamera, IPHONE] : [fakeCamera], name: apple ? 'rate-iphone' : 'rate-other' }), { page } = rig, tag = apple ? 'iPhone' : 'another phone';
      await page.evaluate(() => { const c = window.__lab.ctx; c.R = Object.assign(c.R || {}, { chip: 'high' }); }); await phone(page, 'abs');
      const asks = () => page.evaluate(() => { const F = window.__fake, of = (v) => [v.width.ideal, v.height.ideal, v.frameRate ? v.frameRate.ideal : 0]; return { opened: F.opened.map((c) => of(c.video)), tuned: F.asked.filter((a) => a.width).map(of) }; });
      const light = (l) => page.evaluate((x) => { window.__lab.Sensors.vision.light = () => x; }, l); await light(120);
      const r = await tap(page, 'labSolo'); check(`${tag}: the camera runs`, r.camera === true, r); const first = await asks();
      check(`${tag}: it is asked for 1920 x 1080 at 60`, first.opened.length > 0 && first.opened.every((x) => same(x, [1920, 1080, 60])), first);
      await match(page, { role: 'solo', phase: 'play', others: [{ foe: true, bot: 2 }] }); await sleep(3000); await match(page, { role: 'host', phase: 'play', others: [{ foe: true, bot: 2 }, { foe: true, bot: 0 }] }); await sleep(3000);
      await match(page, { phase: 'countdown', others: [{ foe: true, bot: 2 }] }); await sleep(3500);
      const same60 = await asks(); check(`${tag}: bots, a friend, the next match: nothing is asked anew`, same60.opened.length === first.opened.length && same60.tuned.every((x) => x[2] === 60), same60);
      await page.evaluate(() => { window.__blink = 0; const f = () => { if (!window.__lab.G.pose.camera) window.__blink++; requestAnimationFrame(f); }; f(); }); await light(18);
      check(`${tag}: in the dark no number is named`, await until(page, () => { const F = window.__fake, v = [...F.opened.map((c) => c.video), ...F.asked.filter((a) => a.width)]; return v.some((x) => !x.frameRate); }, null, 8000), await asks()); await sleep(1500);
      const dark = await asks(); check(`${tag}: ${apple ? 'its camera is opened anew for that, once' : 'it is told so while it runs'}`, apple ? dark.opened.length > first.opened.length && dark.opened.at(-1)[2] === 0 : dark.opened.length === first.opened.length && dark.tuned.at(-1)[2] === 0, dark);
      const now = await page.evaluate(() => ({ camera: window.__lab.G.pose.camera, blink: window.__blink, w: document.getElementById('cam').videoWidth, live: window.__lab.Sensors.film().n })); check(`${tag}: the camera runs on, and never is the player without a picture`, now.camera && now.blink === 0 && now.w === 640, now);
      check('no page errors', !rig.errors.length, rig.errors);
    }
  } finally { await browser.close(); }
};

/** A call, another app, a camera that freezes, sensors that go quiet: it comes back by itself. */
G.back = async (srv) => {
  const browser = await launch();
  try {
    const rig = await open(browser, srv, { init: [fakeCamera], name: 'back' }), { page } = rig;
    await phone(page, 'abs'); await tap(page, 'labSolo'); await look(page, 40, 0, 0);
    await page.evaluate(() => { const g = window.__lab.G; g.world = 'ar'; g.phase = 'play'; });
    const live = () => page.evaluate(() => { const v = document.getElementById('cam'), s = v.srcObject; return { ok: !!s && s.getVideoTracks()[0].readyState === 'live' && !v.paused, opened: window.__fake.opened.length, err: window.__lab.G.pose.err }; });
    await sleep(500); const n0 = (await live()).opened;
    await page.evaluate(() => { window.__fake.still = true; });
    const again = await until(page, (n) => window.__fake.opened.length > n && window.__lab.G.pose.camera, n0, 9000);
    check('the picture freezes and nobody says why: the camera is opened again', again && (await live()).ok, await live());
    // another app takes the camera away: refused at first, there again later
    await page.evaluate(() => { const F = window.__fake; F.refuse = true; const t = F.live.t; t.stop(); t.dispatchEvent(new Event('ended')); });
    await sleep(800); const gone = await live();
    check('the camera is taken away: G.pose says so in plain words', gone.ok === false && /camera/i.test(gone.err), gone);
    await page.evaluate(() => { window.__fake.refuse = false; });
    check('... and it comes back by itself, the message goes', await until(page, () => window.__lab.G.pose.camera && window.__lab.G.pose.err === '', null, 7000), await live());
    // the page goes to the back; the sensor starts again with another zero
    const a = await pose(page), n1 = (await live()).opened;
    await hide(page, true); await page.evaluate(() => window.__lab.phone.stop()); await sleep(1700);
    check('in the background nothing is asked for', (await live()).opened === n1);
    await page.evaluate(() => { const real = window.removeEventListener; window.__off = 0; window.removeEventListener = function (t, ...x) { if (t === 'deviceorientation') window.__off++; return real.call(this, t, ...x); }; });
    await hide(page, false); await sleep(300);
    check('back with silent sensors: the listeners are put up again', await until(page, () => window.__off > 0, null, 3000));
    await page.evaluate(() => { window.__lab.phone.start('ios', {}); window.__lab.phone.look(40, 0, 0); }); await sleep(500);
    const b = await pose(page);
    check('another zero after the pause: the aim is where it was at once, and `turn` has no jump', Math.abs(wrap(b.yaw - a.yaw)) < 2 && Math.abs(wrap(b.turn - a.turn)) < 2, [a, b]);
    check('no page errors', !rig.errors.length, rig.errors);
  } finally { await browser.close(); }
};

/** http on a name that is not this machine: no secure context, so nothing may be asked. */
G.insecure = async (srv) => {
  const browser = await chromium.launch({ args: [...FAKE_CAM, '--no-proxy-server', '--host-resolver-rules=MAP insecure.test 127.0.0.1'] });
  try {
    const rig = await open(browser, srv, { base: `http://insecure.test:${srv.port}`, browserContext: { permissions: ['camera', 'geolocation'], geolocation: HOME }, init: [() => { window.__secure = window.isSecureContext; }], name: 'insecure' }), { page } = rig;
    const sup = (await info(page)).support;
    check('the page is not a secure context', (await page.evaluate(() => window.__secure)) === false);
    check('support(): not secure, no camera', sup.secure === false && sup.camera === false, sup);
    const r = await tap(page, 'labAll');
    check('prep(): one clear line about https, nothing on', same(r, { camera: false, motion: false, gps: false, errors: [TEXT.insecure] }), r);
    const p = await pose(page);
    check('... nothing was asked, G.pose carries the line', (await page.evaluate(() => window.__calls.length)) === 0 && p.err === TEXT.insecure && p.ok === false && p.camera === false && p.anchor === true, p);
    check('no page errors', !rig.errors.length, rig.errors);
  } finally { await browser.close(); }
};

/** A stand-in for MediaPipe's vision_bundle.mjs: records what Sensors asks of it and answers what the test says; the known picture (grey behind somebody's legs, 11.2.3) it knows. */
const STUB = `
const S = { boxes: [], throwAll: false, looks: 0 }, line = new BroadcastChannel('det'), where = typeof window === 'undefined' ? 'worker' : 'page';
line.onmessage = (e) => { if (e.data.set) Object.assign(S, e.data.set); };
export const FilesetResolver = { forVisionTasks: async (base) => ({ base }) };
export const ObjectDetector = { createFromOptions: async (files, opt) => {
  line.postMessage({ made: { where, base: files.base, model: opt.baseOptions.modelAssetPath, delegate: opt.baseOptions.delegate, only: opt.categoryAllowlist } });
  return { detect(frame) {
    S.looks++; line.postMessage({ look: { where, w: frame.width, h: frame.height, n: S.looks } });
    if (S.throwAll) throw new Error('detector broke');
    const c = new OffscreenCanvas(1, 1).getContext('2d'); c.drawImage(frame, 4, 4, 1, 1, 0, 0, 1, 1); const [r, g, b] = c.getImageData(0, 0, 1, 1).data;
    if (Math.abs(r - g) < 14 && Math.abs(g - b) < 14 && r > 120 && r < 185) return { detections: [{ boundingBox: { originX: 0.33 * 320, originY: 0.06 * 320, width: 0.39 * 320, height: 0.85 * 320 }, categories: [{ categoryName: 'person', score: 0.8 }] }] };
    return { detections: S.boxes.map((b) => ({ boundingBox: { originX: b[0] * frame.width, originY: b[1] * frame.height, width: b[2] * frame.width, height: b[3] * frame.height }, categories: [{ categoryName: 'person', score: 0.9 }] })) };
  }, close() { line.postMessage({ closed: where }); } };
} };`;
const listen = () => { const d = window.__det = { made: [], looks: [], closed: 0 }; d.line = new BroadcastChannel('det'); d.line.onmessage = (e) => { const m = e.data; if (m.made) d.made.push(m.made); if (m.look) d.looks.push({ ...m.look, t: performance.now() }); if (m.closed) d.closed++; }; };
const stubRoute = (ctx) => ctx.route(/vision_bundle\.mjs/, (r) => r.fulfill({ body: STUB, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' } }));
/** Put the lab into a match: role, phase and who else is there. */
const match = (page, o) => page.evaluate((x) => {
  const G0 = window.__lab.G;
  if ('role' in x) G0.role = x.role;
  if ('phase' in x) G0.phase = x.phase;
  if (x.others) { G0.players.clear(); G0.players.set('me', { id: 'me', isMe: true, foe: false, bot: 0 }); x.others.forEach((q, i) => G0.players.set('p' + i, { id: 'p' + i, isMe: false, ...q })); }
}, o);
const det = (page) => page.evaluate(() => ({ made: window.__det.made, looks: window.__det.looks.length, last: window.__det.looks[window.__det.looks.length - 1] || null }));
const show = (page, set) => page.evaluate((x) => window.__det.line.postMessage({ set: x }), set);
const seenIs = (page, want, ms = 2500) => until(page, (w) => window.__lab.G.pose.seen === w, want, ms);

G.vision = async (srv) => {
  const browser = await launch();
  const people = [{ foe: true, bot: 0 }], LOOKS = (page, ms) => page.evaluate(async (d) => { const n = window.__det.looks.length; await new Promise((r) => setTimeout(r, d)); return window.__det.looks.length - n; }, ms);
  try {
    for (const where of ['worker', 'page']) {
      const rig = await open(browser, srv, { route: stubRoute, name: 'vision-' + where, expectLogs: true, init: [listen, ...(where === 'page' ? [() => { window.Worker = undefined; }] : [])] }), { page } = rig;
      await phone(page, 'abs'); await match(page, { role: 'solo', phase: 'play', others: [{ foe: true, bot: 2 }] }); await tap(page, 'labSolo'); await sleep(500);
      check(where + ': practice against drones never fetches the detector', !rig.requests.some((u) => /mediapipe|vision_bundle/.test(u)));
      await match(page, { role: 'host', phase: 'lobby', others: people });
      await until(page, () => window.__det.made.length > 0, null, 8000); await sleep(400);
      const d0 = await det(page);
      check(where + ': with people it is fetched and has run before the match starts', d0.made.length > 0 && d0.made.every((m) => m.where === where && m.base === LIB + '/wasm' && m.model === MODEL && same(m.only, ['person'])) && d0.looks >= 2, d0);
      const idle = await LOOKS(page, 600); check(where + ': in the lobby it does not look at the camera', idle === 0 && (await pose(page)).seen === null, idle);
      await match(page, { phase: 'play' });
      check(where + ': in play with nobody in the picture: seen false', await seenIs(page, false, 4000), await pose(page));
      await show(page, { boxes: [[0.4, 0.3, 0.2, 0.6]] }); check(where + ': a person over the crosshair: seen true, with a box', await seenIs(page, true, 4000) && !!(await pose(page)).box);
      await show(page, { boxes: [[0.75, 0.3, 0.2, 0.6]] }); check(where + ': a person off to the side: seen false', await seenIs(page, false, 4000));
      const cool = await LOOKS(page, 3000); await page.evaluate(() => { window.__lab.Sensors.vision.calm = 2; }); await sleep(400); const warm = await LOOKS(page, 3000); await page.evaluate(() => { window.__lab.Sensors.vision.calm = 0; });
      check(where + ': a warm phone looks about half as often', cool >= 9 && warm >= 4 && warm < cool * 0.65, [cool, warm]);
      await show(page, { throwAll: true }); check(where + ': a broken detector: seen null, given up', await until(page, () => window.__lab.Sensors.vision.state === 'failed' && window.__lab.G.pose.seen === null, null, 9000));
      check(where + ': the game goes on: pose and camera untouched, no page errors', (await pose(page)).ok && (await pose(page)).camera && !rig.errors.length, rig.errors);
      await rig.ctx.close();
    }
    const off = await open(browser, srv, { name: 'unreachable', expectLogs: true, init: [listen] });
    await phone(off.page, 'abs'); await tap(off.page, 'labSolo'); await match(off.page, { role: 'host', phase: 'play', others: people });
    await until(off.page, () => window.__lab.Sensors.vision.state === 'failed', null, 8000); await sleep(1500);
    const p = await pose(off.page); check('detector unreachable: seen stays null, pose and camera fine, no page errors', p.seen === null && p.ok && p.camera && p.err === '' && !off.errors.length, [p, off.errors]);
    check('... no retry storm', off.requests.filter((u) => /vision_bundle/.test(u)).length <= 2, off.requests);
  } finally { await browser.close(); }
};

/** The real MediaPipe detector on a camera that shows a public sample photo. */
const CLIPS = {
  person: { url: 'https://storage.googleapis.com/mediapipe-assets/pose.jpg', vf: 'scale=640:360:force_original_aspect_ratio=increase,crop=640:360' },
  nobody: { url: 'https://storage.googleapis.com/mediapipe-tasks/object_detector/cat_and_dog.jpg', vf: 'scale=640:360:force_original_aspect_ratio=increase,crop=640:360' },
  // what a rotation-locked phone held sideways delivers: the scene turned a quarter clockwise (world-up at the frame's right)
  'person-side': { url: 'https://storage.googleapis.com/mediapipe-assets/pose.jpg', vf: 'scale=640:360:force_original_aspect_ratio=increase,crop=640:360,transpose=1' },
};
function clip(name) {
  const dir = path.join(ROOT, '.tmp', 'sensors-clips'), c = CLIPS[name], jpg = path.join(dir, path.basename(c.url)), y4m = path.join(dir, name + '.y4m');
  fs.mkdirSync(dir, { recursive: true });
  if (!fs.existsSync(y4m)) {
    if (!fs.existsSync(jpg)) execFileSync('curl', ['-sSL', '--fail', '--max-time', '60', '-A', 'test-asset-fetch/1.0', '-o', jpg, c.url]);
    execFileSync('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-y', '-loop', '1', '-i', jpg, '-t', '2', '-r', '10', '-vf', c.vf, '-pix_fmt', 'yuv420p', y4m]);
  }
  return y4m;
}
G.real = async (srv) => {
  for (const [name, turned, want] of [['person', false, true], ['nobody', false, false], ['person-side', true, true], ['person-side', false, null]]) {
    const launchOpts = { args: [...GL, ...FAKE_CAM, '--autoplay-policy=no-user-gesture-required', '--use-file-for-fake-video-capture=' + clip(name)] };
    if (process.env.HTTPS_PROXY) launchOpts.proxy = { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' };
    const browser = await chromium.launch(launchOpts), tag = `${name}${turned ? ' on a turned stage' : ''}`;
    try {
      const rig = await open(browser, srv, turned ? { w: 390, h: 844, vision: true, name: 'real-' + name, expectLogs: true } : { vision: true, name: 'real-' + name, expectLogs: true }), { page } = rig;
      if (turned) await page.evaluate(() => window.__lab.lock(true));
      await phone(page, 'abs', turned ? { hold: 90 } : {}); await match(page, { role: 'host', phase: 'play', others: [{ foe: true, bot: 0 }] });
      const r = await tap(page, 'labSolo');
      check(`${tag}: camera and motion on`, r && r.camera && r.motion, r);
      const known = await until(page, () => window.__lab.G.pose.seen !== null, null, 120000);
      check(`${tag}: the real detector loads and gives a verdict`, known, await pose(page));
      if (want !== null) check(`${tag}: seen is ${want}`, await seenIs(page, want, 15000), await pose(page));
      else { await sleep(3000); console.log(`  note: ${tag} without turning the frame reads seen = ${(await pose(page)).seen} (why the frame is turned on a turned stage)`); }
      const cam = await page.evaluate(camState);
      check(`${tag}: the game loop keeps running (pose ok, camera live, no page errors)`, (await pose(page)).ok && cam.video[0] === 'live' && !rig.errors.length, [cam, rig.errors]);
      await page.click('#labStop'); await sleep(300);
      check(`${tag}: stop() ends it (seen null, track ended)`, (await pose(page)).seen === null && !(await page.evaluate(camState)).has);
    } finally { await browser.close(); }
  }
};

(async () => {
  await buildPage('demo/sensors.demo.js', path.join(ROOT, '.tmp', 'sensors.html'));
  const srv = await startServer(0);
  const names = Object.keys(G).filter((n) => (only ? only.includes(n) : n !== 'real' || wantReal));
  for (const name of names) {
    group = name; const before = results.length, t0 = Date.now();
    try { await G[name](srv); } catch (e) { check('ran to the end', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
    const mine = results.slice(before);
    console.log(`${name}: ${mine.filter((r) => r.ok).length}/${mine.length} passed (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  }
  await srv.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length} checks, ${failed.length} failed${names.includes('real') ? '' : ' (real detector not run: add --real)'}`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
