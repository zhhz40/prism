// The way into a match with REAL FRIENDS on fake phones, photographed step by step: to look at, to count, and to compare two trees.
//   node tools/irlway.cjs --only duo|upright|wrong|first10|six|names|photo [--dir <tree>] [--tag <word>] [--size 844|806|800|932|667|640] [--budget 92]
// --dir     the tree whose dist/ is walked (it must be built; nothing is built here). Default: this tree.
// --tag     the photos go to shots/irlway/<tag>/ of THIS tree.
// duo       two friends from the first page to the next round.   upright   the friend holds the phone upright.
// wrong     what goes wrong, PART=gps,cam,motion,late,sleep.     first10   the finder of people takes FINDER ms to load.
// six       six friends in a yard, SPACE=room for a room.        names     whose name stands over whom: MODE=team|ffa, SPACE, ERR metres, CALL=1 (the host holds the roll call, else Skip), ALIKE=1 (two in nearly the same colour), FACE=no|r<number> (where their phones point).
// photo     the same way with photographed people and the real finder on one clock (tools/irlset.cjs): PT_PANOS=.. PT_PEOPLE=.. PT_FINDER=.. node tools/irlway.cjs <tag> --only photo [--role host|guest] [--tier phone]
//           -> shots/irl/<tag>-way-<role>-NN-<screen>.png at 844 x 390, and which buttons each screen had. My phone has never opened the game and its real buttons are clicked; the friend's phone does its part by the game's own calls.
// The first phone is a real page, the friend is a second real page with a memory of its own; more friends are voices on the line (crowd).
// The camera shows a picture of the direction the phone points to (.tmp/way/bg/<place>-<0..350>.jpg when it is there, a plain wall when not) with
// drawn people in it; the finder is a stand-in that knows the shirts by their colour, so nothing here measures the real finder.
// Two phones talk over ?local (no network here), so the seconds of joining are not those of a real line; seconds on this machine are slow ones.
const path = require('path'), fs = require('fs'), http = require('http');
const { chromium } = require('playwright');
const { fakePhone, helpers, clipFile, ARGS } = require('./artest.cjs');
const argv = process.argv.slice(2), flag = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const HERE = path.join(__dirname, '..'), DIR = path.resolve(flag('dir', HERE)), TAG = flag('tag', ''), BUDGET = +flag('budget', 92), T0 = Date.now();
const OUT = path.join(HERE, 'shots', 'irlway', TAG), VENDOR = path.join(HERE, 'vendor'), KEY = 'prismtag2:profile';
const SIZES = { 932: { w: 932, h: 430, sa: { top: 0, left: 59, right: 59, bottom: 21 } }, 844: { w: 844, h: 390, sa: { top: 0, left: 47, right: 47, bottom: 21 } }, 806: { w: 806, h: 353 }, 800: { w: 800, h: 360, android: true }, 667: { w: 667, h: 375 }, 640: { w: 640, h: 360 } };
const SIZE = String(flag('size', '932')), DEV = SIZES[SIZE], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const AUA = 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36';
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json', '.webp': 'image/webp' };

function serve() {
  return new Promise((ok) => {
    const srv = http.createServer((q, r) => { if (q.url.startsWith('/__bg/')) { const b = path.join(HERE, '.tmp/way/bg', path.basename(q.url)); return fs.readFile(b, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': 'image/jpeg' }); r.end(e ? '' : d); }); } const f = path.normalize(path.join(DIR, 'dist', decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'))); if (!f.startsWith(path.join(DIR, 'dist'))) { r.writeHead(403); return r.end(); } fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(e ? '' : b); }); });
    srv.listen(0, '127.0.0.1', () => ok({ url: 'http://127.0.0.1:' + srv.address().port + '/', close: () => srv.close() }));
  });
}

/** Before the page's own code: what an iPhone has and has not, and which of its own questions come up. o: { cam: 'denied', motion: 'denied'|'none' (no readings come either way), box } */
function iphone(o) {
  const A = window.__asked = [], P = Element.prototype;
  P.requestFullscreen = undefined; P.webkitRequestFullscreen = undefined; for (const k of ['fullscreenEnabled', 'webkitFullscreenEnabled']) Object.defineProperty(document, k, { configurable: true, value: false });
  if (o.box) for (const k of ['getItem', 'setItem', 'removeItem']) { const was = Storage.prototype[k]; Storage.prototype[k] = function (n, ...a) { return was.call(this, o.box + n, ...a); }; }      // two phones, one browser: each has its own memory
  Object.defineProperty(navigator, 'share', { configurable: true, value: async (d) => { A.push('share sheet: ' + d.text + ' ' + d.url); } });
  if (window.DeviceOrientationEvent) window.DeviceOrientationEvent.requestPermission = async () => { A.push('motion'); return o.motion === 'denied' ? 'denied' : 'granted'; };
  if (o.motion) for (const k of ['deviceorientation', 'deviceorientationabsolute', 'devicemotion']) window.addEventListener(k, (e) => e.stopImmediatePropagation(), true);
  delete Navigator.prototype.vibrate;                                  // an iPhone's browser cannot buzz
  const md = navigator.mediaDevices, gum = md.getUserMedia.bind(md);
  md.getUserMedia = async (c) => { if (!A.includes('camera')) A.push('camera'); if (o.cam === 'denied') throw new DOMException('Permission denied', 'NotAllowedError'); return gum(c); };
  const geo = navigator.geolocation, wp = geo.watchPosition.bind(geo); geo.watchPosition = (...a) => { if (!A.includes('location')) A.push('location'); return wp(...a); };
}

/** In the page: what a photo shows, in numbers. */
function reader() {
  const px = (n) => { const d = document.createElement('div'); d.style.cssText = 'position:absolute;width:' + n; document.body.append(d); const v = d.getBoundingClientRect().width; d.remove(); return v; };
  const SA = { l: px('env(safe-area-inset-left,0px)'), r: px('env(safe-area-inset-right,0px)'), b: px('env(safe-area-inset-bottom,0px)') };
  const name = (e) => (e.id ? '#' + e.id : e.dataset && e.dataset.act ? '[' + e.dataset.act + ']' : '.' + String(e.className && e.className.baseVal === undefined ? e.className : '').split(' ')[0]);
  /** The part of an element that can be seen: null when hidden, faded out, scrolled away or behind an open sheet. */
  const seen = (e, box) => {
    let r = box || e.getBoundingClientRect(), b = { l: Math.max(0, r.left), t: Math.max(0, r.top), r: Math.min(innerWidth, r.right), b: Math.min(innerHeight, r.bottom) }, o = 1;
    for (let p = e; p && p !== document.documentElement; p = p.parentElement) {
      const c = getComputedStyle(p); if (c.display === 'none' || c.visibility === 'hidden') return null; o *= +c.opacity;
      if (p !== e && /auto|scroll|hidden|clip/.test(c.overflowX + c.overflowY)) { const q = p.getBoundingClientRect(); b = { l: Math.max(b.l, q.left), t: Math.max(b.t, q.top), r: Math.min(b.r, q.right), b: Math.min(b.b, q.bottom) }; }
    }
    if (o < 0.12 || b.r - b.l < 2 || b.b - b.t < 3) return null;
    const veil = [...document.querySelectorAll('.sh-sheet-veil, .sh-look, .sc-veil, .sc-pause, .sc-chance')].filter((v) => v.getClientRects().length).pop(); if (veil && !veil.contains(e) && !document.getElementById('toasts').contains(e)) return null;
    return { ...b, whole: b.b - b.t > (r.bottom - r.top) * 0.9 && b.r - b.l > (r.right - r.left) * 0.9 };
  };
  window.__read = () => {
    const words = [], small = {}, cut = [], under = [], tw = document.createTreeWalker(document.getElementById('stage'), NodeFilter.SHOW_TEXT), rg = document.createRange(); let least = 99;
    while (tw.nextNode()) {
      const n = tw.currentNode, t = n.textContent.replace(/\s+/g, ' ').trim(), e = n.parentElement; if (!t || !e || e.closest('.sc-sr, .sh-sr, svg, style') || (e.clientWidth === 1 && e.clientHeight === 1)) continue;      // 1 x 1: words for a screen reader only
      rg.selectNodeContents(n); const s = seen(e, rg.getBoundingClientRect()); if (!s) continue;
      const f = parseFloat(getComputedStyle(e).fontSize); words.push(t); if (f < least) least = f; if (f < 12) small[t.slice(0, 40)] = +f.toFixed(1);
      if (e.scrollWidth > e.clientWidth + 1 && e.clientWidth > 0 && getComputedStyle(e).overflowX !== 'visible') cut.push(t.slice(0, 60));
      if (s.l < SA.l - 1 || s.r > innerWidth - SA.r + 1 || s.b > innerHeight - SA.b + 1) under.push(t.slice(0, 40));
    }
    const thin = [], all = [...document.querySelectorAll('#stage button, #stage input, #stage a')].filter((e) => { const s = !e.disabled && getComputedStyle(e).pointerEvents !== 'none' && seen(e); if (!s) return false; const r = e.getBoundingClientRect(); if (r.height < 43.5 || r.width < 43.5) thin.push(name(e) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height)); return true; });
    const more = [...document.querySelectorAll('#stage *')].filter((e) => e.scrollHeight > e.clientHeight + 6 && /auto|scroll/.test(getComputedStyle(e).overflowY) && seen(e)).map((e) => name(e) + ': ' + Math.round(100 * e.clientHeight / e.scrollHeight) + '% of it fits');
    const count = {}; for (const w of words) if (/[a-z]{3}/i.test(w)) count[w.toLowerCase()] = (count[w.toLowerCase()] || 0) + 1;
    const moves = [...new Set(document.getAnimations().filter((a) => a.playState === 'running' && a.effect && a.effect.target && seen(a.effect.target)).map((a) => (a.animationName || a.transitionProperty || '?') + ' on ' + name(a.effect.target)))];
    return { words: words.join(' ').split(/\s+/).filter((w) => /[a-z0-9]/i.test(w)).length, text: words.join(' | ').slice(0, 1500), least: +least.toFixed(1), small, targets: all.length, thin, under, cut, more, twice: Object.keys(count).filter((w) => count[w] > 1), moves, phase: window.__pt ? window.__pt.G.phase : '' };
  };
}

// The camera of a fake phone: a CC0 photo of a place in the direction the phone points, with drawn people in it. window.__scene = { place, people: [{ b (bearing), d (m), c (shirt), tall, crouch }], dim }
function scene(o) {
  const S = window.__scene = { place: o.place, people: o.people, dim: 1, freeze: false };
  const W = 1280, H = 720, F = (W / 2) / Math.tan(33 * Math.PI / 180), c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d');
  const pics = {}, pic = (n) => { if (!pics[n]) { pics[n] = new Image(); pics[n].src = '/__bg/' + n + '.jpg'; } return pics[n]; };
  const wrap = (d) => ((d % 360) + 540) % 360 - 180;
  const man = (p, x, foot, h) => {                                                      // h: px from sole to hair
    const u = h / 100, lum = p.lum || 1, shade = (r, gg, b) => `rgb(${r * lum | 0},${gg * lum | 0},${b * lum | 0})`;
    g.save(); g.translate(x, foot); g.lineCap = 'round'; g.lineJoin = 'round';
    g.fillStyle = 'rgba(0,0,0,.35)'; g.beginPath(); g.ellipse(4 * u, 0, 17 * u, 3 * u, 0, 0, 7); g.fill();
    g.strokeStyle = shade(52, 58, 72); g.lineWidth = 8.5 * u; g.beginPath(); g.moveTo(-4 * u, -48 * u); g.lineTo(-7 * u, -25 * u); g.lineTo(-8 * u, -4 * u); g.moveTo(4 * u, -48 * u); g.lineTo(6 * u, -25 * u); g.lineTo(9 * u, -4 * u); g.stroke();
    g.fillStyle = shade(230, 230, 226); g.beginPath(); g.ellipse(-10 * u, -2 * u, 5.5 * u, 2.4 * u, 0, 0, 7); g.ellipse(11 * u, -2 * u, 5.5 * u, 2.4 * u, 0, 0, 7); g.fill();
    g.fillStyle = `rgb(${p.c.join(',')})`; g.beginPath(); g.moveTo(-9 * u, -82 * u); g.quadraticCurveTo(0, -86 * u, 9 * u, -82 * u); g.lineTo(12 * u, -76 * u); g.lineTo(9 * u, -47 * u); g.lineTo(-9 * u, -47 * u); g.lineTo(-12 * u, -76 * u); g.closePath(); g.fill();
    g.strokeStyle = shade(176, 128, 98); g.lineWidth = 4.6 * u; g.beginPath(); g.moveTo(-11 * u, -76 * u); g.lineTo(-15 * u, -62 * u); g.lineTo(-4 * u, -68 * u); g.moveTo(11 * u, -76 * u); g.lineTo(15 * u, -62 * u); g.lineTo(4 * u, -68 * u); g.stroke();
    g.fillStyle = '#15181c'; g.fillRect(-7 * u, -73 * u, 14 * u, 7 * u);
    g.fillStyle = shade(190, 142, 110); g.fillRect(-2.6 * u, -88 * u, 5.2 * u, 5 * u); g.beginPath(); g.ellipse(0, -92 * u, 5.2 * u, 6.4 * u, 0, 0, 7); g.fill();
    g.fillStyle = shade(44, 32, 26); g.beginPath(); g.ellipse(0, -95 * u, 5.8 * u, 5 * u, 0, Math.PI, 0); g.lineTo(5.4 * u, -92 * u); g.lineTo(-5.4 * u, -92 * u); g.fill(); g.restore();
  };
  const draw = () => {
    const P = window.__phone || { yaw: 0, pitch: 0 }, near = ((Math.round(P.yaw / 10) * 10) % 360 + 360) % 360, im = pic(S.place + '-' + near);
    g.fillStyle = '#777'; g.fillRect(0, 0, W, H); const dy = Math.tan((P.pitch || 0) * Math.PI / 180) * F, dx = Math.tan(wrap(near - P.yaw) * Math.PI / 180) * F;
    if (im.complete && im.naturalWidth) g.drawImage(im, dx - (dx ? 0 : 0), dy, W, H);
    for (const p of [...S.people].sort((a, b) => b.d - a.d)) { const a = wrap(p.b - P.yaw); if (Math.abs(a) > 42) continue; const e = p.eye || 1.5, tall = p.tall || 1.72, z = p.d * Math.cos(a * Math.PI / 180), k = F / Math.max(0.4, z); man(p, W / 2 + Math.tan(a * Math.PI / 180) * F, H / 2 + e * k + dy, tall * k); }
    if (S.dim < 1) { g.globalAlpha = 1 - S.dim; g.fillStyle = '#000'; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
  };
  draw(); setInterval(draw, 66);
  const go = () => {
    const md = navigator.mediaDevices; if (!md) return;
    md.getUserMedia = async () => { draw(); const s = c.captureStream(15), t = s.getVideoTracks()[0]; const gs = t.getSettings.bind(t); t.getSettings = () => ({ ...gs(), width: W, height: H, frameRate: 30, facingMode: 'environment', deviceId: 'rear' }); t.getCapabilities = () => ({ facingMode: ['environment'], width: { max: W }, height: { max: H } }); t.applyConstraints = async () => {}; return s; };
    md.enumerateDevices = async () => [{ kind: 'videoinput', deviceId: 'rear', label: 'Back Camera', groupId: '1' }];
  };
  go();
}
/** Stand-in for the finder of people: it finds a drawn person by the colour of the shirt and says the box of the whole figure. Scores and speed are its own: nothing about the real finder is measured with it. */
const STUB = `
const SH = [[205,38,44],[38,84,200],[236,200,36],[134,46,164],[240,120,24],[40,150,64]];
const cv = new OffscreenCanvas(320, 320), g = cv.getContext('2d', { willReadFrequently: true });
export const FilesetResolver = { forVisionTasks: async (base) => ({ base }) };
export const ObjectDetector = { createFromOptions: async () => ({ detect(f) {
  const w = f.width, h = f.height; cv.width = w; cv.height = h; g.drawImage(f, 0, 0); const d = g.getImageData(0, 0, w, h).data, out = [];
  for (const c of SH) { let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1, n = 0;
    for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) { const i = (y * w + x) * 4; if (Math.abs(d[i] - c[0]) < 26 && Math.abs(d[i + 1] - c[1]) < 26 && Math.abs(d[i + 2] - c[2]) < 26) { n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; } }
    if (n < 10 || y1 - y0 < 4) continue; const u = Math.max((y1 - y0) / 37, (x1 - x0) / 24), cx = (x0 + x1) / 2, X0 = Math.max(0, cx - 16 * u), X1 = Math.min(w, cx + 16 * u), Y0 = Math.max(0, y0 - 16 * u), Y1 = Math.min(h, y1 + 47 * u);
    out.push({ boundingBox: { originX: X0, originY: Y0, width: X1 - X0, height: Y1 - Y0 }, categories: [{ categoryName: 'person', score: 0.86 }] }); }
  return { detections: out };
}, close() {} }) };`;
/** Friends that are only voices on the line: they say hello, that their camera is on, and where they are. Runs in a blank page of the same origin. */
function crowd({ code, prefix, ver, list }) {
  window.__crowd = list.map((q, i) => {
    const id = 'p' + ('zz' + i + 'abcd').slice(0, 6), bc = new BroadcastChannel(prefix + code), say = (m) => bc.postMessage({ from: id, to: 'host', d: typeof m === 'string' ? m : JSON.stringify(m) });
    const st = { id, x: 0, z: 0, on: true, got: null };
    bc.onmessage = (e) => { const m = e.data; if (!m || m.to !== id) return; if (m.d === '#ok') { say({ t: 'hello', pid: 'crowd-' + i + '-xyz', name: q.name, ver, slots: ['pulse', 'scatter'], mk: [1, 1], skin: 'stock', beam: 'stock', use: [], level: 1 }); setInterval(() => { if (st.on) say(st.mode === 'xz' ? { t: 'in', x: st.x, z: st.z, yaw: st.yaw || 0, pitch: 0, w: 0, ads: false, fix: q.fix !== false, acc: 6, seen: null, cam: q.cam } : { t: 'in', lat: q.lat, lon: q.lon, acc: 6, fix: q.fix !== false, cam: q.cam }); }, 200); } else { try { const j = JSON.parse(m.d); if (j.t === 'phase') { st.phase = j.phase; if (j.phase === 'countdown') st.mode = 'xz'; } } catch (x) { } } };
    say('#join'); return Object.assign(st, { bc, say });
  });
}

const bad = [], rep = { size: SIZE, dir: DIR, ways: {} };
/** One phone. o: { upright, box, cam, motion, gps, lat, ctx, save } -> the walker: tap, hold, photo, until ... */
async function phone(way, browser, url, o = {}) {
  const W = o.upright ? DEV.h : DEV.w, H = o.upright ? DEV.w : DEV.h, sa = !DEV.sa ? null : o.upright ? { top: 59, left: 0, right: 0, bottom: 34 } : DEV.sa;
  const ctx = o.ctx || await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent: DEV.android ? AUA : UA, serviceWorkers: 'block', permissions: ['camera', 'geolocation'] });
  if (!o.ctx) {
    const cors = { 'access-control-allow-origin': '*' };
    await ctx.route(/cdnjs\.cloudflare\.com\/.*three(\.min)?\.js/, (r) => r.fulfill({ path: path.join(VENDOR, 'three.min.js'), contentType: 'application/javascript', headers: cors }));
    await ctx.route(/vision_bundle\.mjs/, async (r) => { await sleep(o.finder || 0); r.fulfill({ body: STUB, contentType: 'application/javascript', headers: cors }); }); await ctx.route(/storage\.googleapis\.com|peerjs/, (r) => r.abort());
  }
  const page = await ctx.newPage(), cdp = await ctx.newCDPSession(page), me = { page, ctx, taps: 0, log: rep.ways[way] = rep.ways[way] || [], t0: Date.now(), asked: 0 };
  page.setDefaultTimeout(40000); page.on('pageerror', (e) => bad.push(way + ': ' + (e.message || e)));
  await page.addInitScript(scene, { place: o.place || 'garden', people: o.people || [] });
  if (DEV.android) await page.addInitScript((box) => { if (box) for (const k of ['getItem', 'setItem', 'removeItem']) { const was = Storage.prototype[k]; Storage.prototype[k] = function (n, ...a) { return was.call(this, box + n, ...a); }; } }, o.box || ''); else await page.addInitScript(iphone, { cam: o.cam, motion: o.motion, box: o.box || '' });
  await page.addInitScript(fakePhone, { abs: true, gps: o.gps !== false, lat: o.lat || 24.86, lon: o.lon || 67.01, acc: o.acc || 5, hold: o.upright ? 0 : 90 });
  if (o.save) await page.addInitScript(([k, v]) => { if (!localStorage.getItem(k)) localStorage.setItem(k, v); }, [KEY, JSON.stringify(o.save)]);
  if (o.motion === 'none') await page.addInitScript(() => { window.__phone.on = false; });
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true, screenOrientation: o.upright ? { type: 'portraitPrimary', angle: 0 } : { type: 'landscapePrimary', angle: 90 } });
  if (sa) await cdp.send('Emulation.setSafeAreaInsetsOverride', { insets: sa });
  const at = (sel) => page.evaluate((q) => { const e = [...document.querySelectorAll(q)].find((x) => x.getClientRects().length); if (!e) return null; const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, t = document.elementFromPoint(x, y); return { x, y, free: !!t && (e === t || e.contains(t) || (t.contains(e) && !!t.closest('button, label, a'))), over: t ? t.id || t.className : '' }; }, sel);
  Object.assign(me, {
    /** Open the link and wait until the first page answers. */
    async open(q = '', settle = 700) { await page.goto(url + '?local=1' + q); await page.waitForFunction(() => window.__pt && document.querySelector('.sc-screen')); me.t0 = me.last = Date.now(); await page.waitForFunction(() => window.__pt.ready); await page.evaluate(helpers); await page.evaluate(reader); if (sa) await page.evaluate(glass, !!o.upright); await sleep(settle); },
    async until(fn, arg, ms = 25000) { return page.waitForFunction(fn, arg, { timeout: ms, polling: 60 }).then(() => true, () => { bad.push(way + ': waited in vain for ' + String(fn).slice(0, 110)); return false; }); },
    /** A finger on it, as a player would: scrolled into view first when it is not there, and it says so. */
    async tap(sel, settle = 450) {
      let a = await at(sel); if (!a) { bad.push(way + ': nothing to tap: ' + sel); return false; }
      if (!a.free) { me.log.push({ note: 'had to scroll to ' + sel }); await page.evaluate((q) => [...document.querySelectorAll(q)].find((x) => x.getClientRects().length).scrollIntoView({ block: 'center' }), sel); await sleep(120); a = await at(sel); if (!a.free) me.log.push({ note: sel + ' lies under ' + a.over }); }
      await page.touchscreen.tap(a.x, a.y); me.taps++; me.last = Date.now(); await sleep(settle); return true;
    },
    /** Thumbs: down on some controls, all up again with none. */
    async thumbs(...sels) { if (!sels.length && !me.down) return; const pts = []; for (const s of sels) { const a = await at(s); if (a) pts.push({ x: Math.round(a.x), y: Math.round(a.y), id: 3 + sels.indexOf(s) }); } if (!pts.length && !me.down) return; me.down = pts.length; await cdp.send('Input.dispatchTouchEvent', { type: pts.length ? 'touchStart' : 'touchEnd', touchPoints: pts }); },
    async photo(label, helped) {
      if (o.ctx) await page.bringToFront();
      const n = String(me.log.filter((x) => x.photo).length + 1).padStart(2, '0'), file = `${SIZE}-${way}-${n}-${label}.png`; await page.screenshot({ path: path.join(OUT, file) });
      const r = await page.evaluate(() => ({ ...window.__read(), asked: (window.__asked || []).slice() }));
      me.log.push({ photo: file, taps: me.taps, secs: +((Date.now() - me.t0) / 1000).toFixed(1), helped: helped || undefined, ...r }); return r;
    },
    /** Scrolls a list by whole pages and takes one photo of each, `most` at most. */
    async pages(sel, label, most = 5) { for (let i = 0; i < most; i++) { await me.photo(label + (i ? '-' + (i + 1) : '')); const on = await page.evaluate((q) => { const e = document.querySelector(q); if (!e || e.scrollTop + e.clientHeight > e.scrollHeight - 8) return false; e.scrollTop += e.clientHeight - 30; return true; }, sel); if (!on) break; await sleep(200); } },
    run: (fn, a) => page.evaluate(fn, a),
  });
  return me;
}
/** The island, the home bar and the round corners, drawn over the page so a photo shows what the phone's glass hides. They take no touch. */
function glass(up) {
  const add = (css) => { const d = document.createElement('div'); d.style.cssText = 'position:fixed;z-index:2147483647;pointer-events:none;' + css; document.documentElement.append(d); };
  if (up) { add('top:11px;left:calc(50% - 62px);width:125px;height:37px;border-radius:19px;background:#000'); add('bottom:8px;left:calc(50% - 70px);width:140px;height:5px;border-radius:3px;background:#fff;box-shadow:0 0 2px #000'); }
  else { add('left:11px;top:calc(50% - 62px);width:37px;height:125px;border-radius:19px;background:#000'); add('bottom:7px;left:calc(50% - 115px);width:230px;height:5px;border-radius:3px;background:#fff;box-shadow:0 0 2px #000'); }
  add('inset:0;border-radius:52px;box-shadow:0 0 0 60px #000');
}

// ---- the match, helped along: my health, my magazine, the clock; and the phone that looks at the nearest bot
const mine = (p, o) => p.run((x) => { const pt = window.__pt, h = pt.mods.Host.H.players.get(pt.G.meId); if (!h) return; Object.assign(h, x); if (x.hp) h.hurtAt = pt.mods.Host.H.now; }, o);
/** Holds my health at one number until it is let go (no number), so a photo is of what it is meant to be of. */
const keep = (p, hp) => p.run((v) => { clearInterval(window.__keep); if (v) window.__keep = setInterval(() => { const pt = window.__pt, h = pt.mods.Host.H.players.get(pt.G.meId); if (h && h.alive) { h.hp = v; h.armor = 0; } }, 60); }, hp);
const track = (p, on = true) => p.run((go) => {
  const pt = window.__pt, G = pt.G, a = window.__a; clearInterval(window.__trk); window.__aim = null; if (!go) return; const off = a.wrap(G.pose.yaw - window.__phone.yaw);
  window.__trk = setInterval(() => { let best = null, bd = 1e9; for (const q of G.players.values()) { if (q.isMe || !q.foe || !q.alive) continue; const d = Math.hypot(q.rx - G.self.x, q.rz - G.self.z); if (d < bd) { bd = d; best = q; } } if (!best) return; const dx = best.rx - G.self.x, dz = best.rz - G.self.z, D = 180 / Math.PI; window.__aim = best.id; window.__phone.look(Math.atan2(dx, -dz) * D - off, Math.atan2(1.05 - pt.C.EYE, Math.hypot(dx, dz)) * D, 0); }, 50);
}, on);
const seen = (sel) => [((q) => { const e = document.querySelector(q); if (!e) return false; const c = getComputedStyle(e); return e.getClientRects().length > 0 && c.visibility !== 'hidden' && +c.opacity > 0.6; }), sel];
const phase = (p, ph, ms) => p.until((x) => window.__pt.G.phase === x, ph, ms);
const there = (p, sel) => p.run((q) => { const e = document.querySelector(q); return !!e && e.getClientRects().length > 0; }, sel);
/** The host presses Start. The note and the phone's questions may come before it by themselves, or only after it (the version before): what it takes after Start is written down. */
async function startIt(a, F) {
  const on = () => !!document.getElementById('btnSafetyOk') || (window.__pt.G.pose.camera && window.__pt.G.pose.ok); await a.page.waitForFunction(on, null, { timeout: 1800, polling: 60 }).catch(() => {});
  const note = async () => { if (!await there(a, '#btnSafetyOk')) return; await a.photo('host-note'); await a.tap('#btnSafetyOk', 300); await a.until(() => window.__pt.G.pose.camera && window.__pt.G.pose.ok, null, 4000).catch(() => {}); };
  await note(); await a.photo('host-before-start'); const n = a.taps; await a.tap('#btnStart', 250); await note(); await rolled(a, F); log(a, 'host taps after Start ' + (a.taps - n - 1));
}
/** Three people or more: the roll call comes before the match (src/ui/roll.js). CALL=1 and F ({name: degrees}): the phone points at whoever it asks for, until everybody has been named; else Skip. */
async function rolled(a, F) {
  const asks = () => a.run(() => { const m = document.querySelector('.sc-m-roll h2'); return m ? m.textContent : ''; }); await sleep(300); if (!await asks()) return; await a.photo('host-roll-call');
  if (!process.env.CALL || !F) { await a.tap('#btnRollSkip', 300); return; }
  const t = Date.now(); for (let i = 0, was = ''; i < 120; i++) { const q = await asks(); if (!q) break; const who = q.replace('Point at ', ''); if (q !== was && who in F) { await face(a, F[who]); if (was) await a.photo('host-roll-call-' + who); was = q; } await sleep(250); } log(a, 'roll call s ' + ((Date.now() - t) / 1000).toFixed(1)); if (await asks()) await a.tap('#btnRollSkip', 300);
}
/** Create game as somebody new: the one question about the name, where the page has it (the tree before it has not). */
async function makeGame(a, name) { await a.tap('#btnHost', 250); if (await there(a, '#btnNameOk')) { await a.photo('host-name'); await a.run((v) => { const i = document.querySelector('.sc-m-name #nameInput'); i.value = v; i.dispatchEvent(new Event('input')); }, name); await a.tap('#btnNameOk', 100); } }
/** Join from the invite page: a friend without a name is asked once, and then taps on. */
async function joinIn(g, shot) { await g.tap('#btnJoin', 250); if (await g.run(() => /Type your name/.test((document.getElementById('homeErr') || {}).textContent || ''))) { if (shot) await g.photo('friend-asked-name'); await g.tap('#btnJoin', 250); } }
/** From the first page to the match, by taps alone. mode: a word of the mode cards (over Change), none = Solo practice as it stands. */
async function solo(p, mode, shots) {
  const snap = async (l) => { if (shots) await p.photo(l); };
  if (mode) { await p.tap('#btnPracticeSet'); await snap('solo-sheet'); await p.tap(`.sc-pr-modes [data-v="${mode}"]`, 200); await p.tap('#btnPracticeStart'); } else await p.tap('#btnPractice');
  if (await there(p, '#btnSafetyOk')) { await snap('before-you-play'); await p.tap('#btnSafetyOk'); }
  await snap('starting'); await p.until(() => window.__pt.G.phase === 'countdown' || !!document.getElementById('btnRange')); if (await there(p, '#btnRange')) { await p.photo('refused-what-now'); await p.tap('#btnRange'); } await phase(p, 'countdown'); await sleep(500); await snap('countdown'); await phase(p, 'play'); await sleep(250); await snap('play-first-second');
}

/** A player on level 5 with 5,500 cash, who has not bought anything yet. */
async function rich() {
  const { pathToFileURL } = require('url'), E = await import(pathToFileURL(path.join(DIR, 'src/core/economy.js')).href), K = await import(pathToFileURL(path.join(DIR, 'src/core/const.js')).href), { newProfile } = await import(pathToFileURL(path.join(DIR, 'src/core/store.js')).href);
  const save = newProfile(); save.name = 'Sam'; save.xp = K.xpForLevel(5) + 100; E.grant(save, { cash: 5200 }, Date.now(), 'gift');
  return save;
}

const RED = [205, 38, 44], BLUE = [38, 84, 200], YEL = [236, 200, 36], VIO = [134, 46, 164], ORA = [240, 120, 24];
const PLACE = flag('place', 'garden'), VER = '2.1', PFX = 'prismtag-v2-';
const T = (p) => +((Date.now() - p.t0) / 1000).toFixed(1);
const linkOf = (a) => a.run(() => { const S = window.__asked || [], l = S.filter((x) => x.startsWith('share')).pop(); if (!l) return '#' + window.__pt.G.net.code; const u = new URL(l.slice(l.lastIndexOf('http'))); return (u.search.length > 1 ? '&' + u.search.slice(1) : '') + u.hash; });
const face = (p, yaw, pitch = 0) => p.run(([y, t]) => window.__phone.look(y, t, 0), [yaw, pitch]);
const setPeople = (p, list) => p.run((l) => { window.__scene.people = l; }, list);
const log = (p, note) => { p.log.push({ note }); console.log('   . ' + note); };
const hudWords = (p) => p.run(() => window.__read().text);
const chips = async (p, tag) => log(p, tag + ': ' + JSON.stringify(await p.run(() => { const G = window.__pt.G; return { phase: G.phase, seen: G.pose.seen, vis: G.pose.vision, cam: G.pose.camera, target: G.self.target, hp: Math.round(G.self.hp), alive: G.self.alive, text: window.__read().text.slice(0, 260) }; })));
const TEAMK = 0;
/** The way in with photographed people (--only photo). */
async function photo() {
  const K = require('./irlset.cjs'), { opt, TAG, OUT } = K.args, ROLE = opt('role', 'host'), ROOT = HERE;

  class Way extends K.Match {
    constructor(...a) { super(...a); this.n = 0; this.screens = []; }
    /** What stands on the glass now, after everything has had time to come in. */
    async shot(name, settle = 14) {
      await this.run(settle, 50, { draw: false }); await this.step(1000 / 60, { draw: true }); await sleep(450); const p = this.me, file = path.join(OUT, `${TAG}-way-${ROLE}-${String(++this.n).padStart(2, '0')}-${name}.png`);
      if (this.inside) await p.page.evaluate(() => window.__irl.photo()); const r = await p.cdp.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(r.data, 'base64')); this.report.shots.push(path.relative(ROOT, file));
      this.screens.push([name, await p.page.evaluate(() => [...document.querySelectorAll('button, input, [role=button]')].filter((b) => { const q = b.getBoundingClientRect(), s = getComputedStyle(b); return q.width > 2 && q.height > 2 && s.visibility !== 'hidden' && s.pointerEvents !== 'none' && q.bottom > 0 && q.top < innerHeight; }).map((b) => (b.id ? '#' + b.id + ' ' : '') + (b.textContent || b.value || b.getAttribute('aria-label') || '').trim().replace(/\s+/g, ' ').slice(0, 40)))]);
    }
    /** A tap on a button that is there; false when it is not. */
    async tap(sel, must = true) { for (let i = 0; i < (must ? 80 : 4); i++) { if (await this.me.page.evaluate((s) => { const b = document.querySelector(s), q = b && b.getBoundingClientRect(); if (!b || b.disabled || !(q.width > 0)) return false; b.click(); return true; }, sel)) return true; await this.step(50); } if (must) this.note('no button ' + sel); return false; }
    async up(o) { const p = await K.phone(this.ctx, this.url, { place: this.S.place, people: o.mine ? this.who.filter((q) => q.id !== 'me') : this.who, ...o }); p.t0 = this.t; this.all.push(p); for (let i = 0; i < 900 && !(await p.page.evaluate(() => !!(window.__pt && window.__pt.ready) && window.__room.ready && window.__irl.ready)); i++) await p.page.evaluate(() => window.__clock.run(2, 16, 10)); await p.page.evaluate((t) => { window.__pt.mods.Sensors.vision.slowMs = 1e9; window.__clock.align(t); window.__clock.fresh = true; }, 60000 + this.t); return p; }
  }

  async function way(browser, url, report) {
    const S = K.SCENES.day8, m = new Way('way-' + ROLE, S, report), B = require('./browser.cjs'), first = await B.newPage(browser, { w: 844, h: 390, touch: true, scale: 2, vision: true }); m.ctx = first.ctx; await first.page.close(); m.url = url; m.from = Date.now();
    await m.ctx.addInitScript(() => { try { Object.defineProperty(navigator, 'share', { value: async () => {}, configurable: true }); } catch (e) { /* has one */ } });      // a phone has it
    m.who = [{ id: 'foe', name: 'BRAVO', ...K.dress(S.photo), h: 1.75, keys: [[0, ...K.at(S.at)]] }, { id: 'me', name: 'ALPHA', h: 1.75, keys: [[0, 0, 0]] }]; const see = async () => { m.inside = true; await m.me.page.evaluate(K.camera, {}); };
    const foeReady = async (gps) => { const r = await m.ask(m.foe, (g) => window.__pt.mods.Flow.prepAR({ camera: true, motion: true, gps: g, vision: true }), gps, 50, 1200); if (!r || !r.camera) m.note('the friend is not ready: ' + JSON.stringify(r)); await m.foe.page.evaluate(() => { window.__irl.aim = { id: 'me', up: 1.3 }; }); };
    const named = (p, n) => p.page.evaluate((n) => { window.__pt.G.profile.name = n; window.__pt.G.cfg.arSafety = true; }, n), look = () => m.me.page.evaluate(() => { window.__irl.aim = { id: 'foe', up: 1.2 }; });
    if (ROLE === 'host') {
      m.me = await m.up({ id: 'me', mine: true }); m.host = m.me; await look(); await m.shot('home', 30); await m.tap('#btnHost'); await m.shot('create'); if (await m.tap('#btnNameOk', false)) await m.shot('named'); await m.shot('lobby-alone');
      if (await m.tap('#btnMatch', false)) { await m.shot('match-sheet'); await m.tap('[data-k="lworld"][data-v="yard"], #lbWorld [data-v="yard"], #lbWorld button:nth-of-type(2)', false); await m.shot('match-yard'); await m.tap('#btnMatchOk', false); } if (await m.tap('.sc-qr', false)) { await m.shot('code-large'); await m.me.page.evaluate(() => { const b = document.querySelector('.sc-modal [data-k="close"], .sc-modal .sc-x, .sc-modal button[aria-label="Close"]'); if (b) b.click(); }); } await m.tap('#btnShare', false); await m.shot('link-sent');
      const code = await m.me.page.evaluate(() => window.__pt.G.net.code); m.foe = await m.up({ id: 'foe' }); m.friends = [m.foe]; await named(m.foe, 'BRAVO'); await m.ask(m.foe, (c) => window.__pt.mods.Flow.join(c), code); await m.shot('friend-in', 20); await foeReady(true); await m.shot('friend-ready', 30); await m.tap('#btnStart'); await m.shot('card', 6); if (await m.tap('#btnSafetyMore', false)) await m.shot('card-more', 6);
    } else {
      m.foe = await m.up({ id: 'foe' }); m.friends = [m.foe]; m.host = m.foe; await named(m.foe, 'BRAVO'); const code = await m.ask(m.foe, () => window.__pt.mods.Flow.host({ mode: 'ffa', world: 'ar', space: 'yard', mins: 10 })); await m.run(10, 50);
      m.me = await m.up({ id: 'me', mine: true, query: '&by=BRAVO', hash: '#' + code }); await look(); await m.shot('link-opened', 30);
      await m.me.page.evaluate(() => { const q = document.querySelector('#nameInput'); if (q) { q.value = 'ALPHA'; q.dispatchEvent(new Event('input', { bubbles: true })); q.dispatchEvent(new Event('change', { bubbles: true })); } }); await m.shot('name-typed', 2); await m.tap('#btnJoin'); await m.shot('card', 6);
      if (await m.tap('#btnSafetyMore', false)) { await m.shot('card-more', 6); } await m.tap('#btnSafetyOk'); await m.shot('phone-asks', 1); await m.until(m.me, () => window.__pt.G.phase === 'lobby', null, 'the lobby', 50, 400); await m.shot('lobby', 4); await m.shot('lobby-later', 40);
      if (await m.tap('#btnMatch', false)) { await m.shot('rules', 6); await m.me.page.evaluate(() => { const b = document.querySelector('.sc-modal [data-k="close"], .sc-modal .sc-x, .sc-modal button[aria-label="Close"]'); if (b) b.click(); }); await m.run(6, 50); }
      if (!(await m.me.page.evaluate(() => window.__pt.G.pose.camera))) { await m.tap('#btnPrepAR', false); await m.run(40, 50); await m.tap('#btnSafetyOk', false); await m.run(60, 50); } await m.shot('i-am-ready', 20); await foeReady(true); await m.run(60, 50); await m.shot('waiting-for-the-host', 4); await m.foe.page.evaluate(() => window.__pt.mods.Flow.start());
    }
    if (ROLE === 'host') { await m.tap('#btnSafetyOk', false); await m.shot('phone-asks', 1); }
    await m.until(m.me, () => window.__pt.G.phase !== 'lobby', null, 'the countdown', 50, 400); await see(); await m.shot('countdown', 6); await m.shot('countdown-later', 26); await m.until(m.me, () => window.__pt.G.phase === 'play', null, 'play', 50, 400); await m.shot('go', 2); await m.shot('first-seconds', 30); await m.shot('five-seconds', 60);
    // three rounds that land, the match's time runs out, and the end
    const pid = await m.host.page.evaluate(() => { const HH = window.__pt.mods.Host.H; return [...HH.players.values()].map((p) => [p.name, p.id]); }); m.screens.push(['players', JSON.stringify(pid)]);
    const out = () => m.me.page.evaluate(() => { const G = window.__pt.G; return G.phase !== 'play' || [...G.players.values()].some((p) => p.id !== G.meId && p.alive === false); });
    for (let i = 0; i < 400 && !(await out()); i++) { if (i % 9 === 0) await m.me.page.evaluate(() => { const s = window.__pt.G.self; s.ammo[s.weapon] = 20; window.__pt.mods.Client.fire(); }); await m.step(); } await m.shot('friend-out', 0); await m.shot('friend-out-later', 8);
    await m.host.page.evaluate(() => { const h = window.__pt.mods.Host; if (h.endMatch) h.endMatch(); else h.H.endAt = h.H.now + 0.2; }).catch((e) => m.note('end: ' + e)); await m.until(m.me, () => window.__pt.G.phase !== 'play', null, 'the end', 50, 200); await m.shot('over', 4); await m.shot('results', 60); await m.shot('results-later', 100);
    if (ROLE === 'host') { await m.tap('#btnAgain', false); await m.shot('rematch', 20); } else { await m.foe.page.evaluate(() => window.__pt.mods.Flow.again()); await m.shot('rematch', 20); } await m.shot('rematch-later', 60); report.stats.screens = m.screens; await m.close();
  }
  const report = { shots: [], stats: {}, seconds: {}, notes: [], errors: [] }, { browser, srv } = await K.begin(); try { await way(browser, srv.url, report); } catch (e) { report.notes.push('stopped: ' + String(e && e.stack || e).slice(0, 600)); } await browser.close(); await srv.close(); console.log(JSON.stringify(report, null, 1)); process.exit(report.errors.length || report.notes.length ? 1 : 0);
}

const WAYS = {
  // two friends, everything as it comes, host sideways, friend opens the link upright; then the first tag, the end, the next round
  duo: { secs: 200, async go(b, url) {
    const LAT = 24.86, D = 6, north = D / 110540;
    const a = await phone('duo', b, url, { place: PLACE, people: [{ b: 0, d: D, c: RED }], lat: LAT });
    await a.open('', 300); await a.photo('host-home'); await makeGame(a, 'Mia'); await phase(a, 'lobby'); await sleep(500); await a.photo('host-lobby'); await a.tap(await there(a, '#btnShare') ? '#btnShare' : '#btnCopy'); const link = await linkOf(a); log(a, 'link ' + link + ' host taps ' + a.taps + ' s ' + T(a));
    const g = await phone('duo', b, url, { ctx: a.ctx, box: 'B:', lat: LAT + north, place: PLACE, people: [{ b: 180, d: D, c: BLUE }] });
    await g.open(link, 600); await face(g, 180); await g.photo('friend-link'); await joinIn(g, true); await g.photo('friend-note'); await g.tap('#btnSafetyOk', 100); await phase(g, 'lobby'); await sleep(300); await g.photo('friend-lobby-asks'); await g.until(() => window.__pt.G.pose.camera && window.__pt.G.pose.ok); await sleep(600); await g.photo('friend-ready'); log(g, 'friend taps ' + g.taps + ' s ' + T(g));
    await a.page.bringToFront(); await sleep(500); await a.photo('host-friend-in'); await startIt(a); const t1 = Date.now(); await phase(a, 'countdown'); log(a, 'start to countdown ms ' + (Date.now() - t1)); await sleep(500); await a.photo('host-countdown-0'); await g.photo('friend-countdown'); await a.page.bringToFront(); await a.until(() => window.__pt.G.clock.countdown <= 2.6); await a.photo('host-countdown-1'); await phase(a, 'play'); log(a, 'start to play ms ' + (Date.now() - t1)); await a.photo('host-play-0'); await chips(a, 'host at Go');
    await g.photo('friend-play-0'); await a.page.bringToFront(); await sleep(1500); await a.until(() => window.__pt.G.pose.seen === true, null, 9000); await sleep(300); await a.photo('host-friend-in-sights'); await chips(a, 'host sees'); await sleep(1500);
    await a.thumbs('[data-act="fire"]'); await a.until(() => window.__a.mine.hits > 0, null, 8000); await sleep(150); await a.photo('host-first-hit'); await a.until(() => window.__a.mine.kills > 0, null, 15000); await sleep(120); await a.photo('host-tag'); log(a, 'link to first tag: host s ' + T(a)); await a.thumbs(); await g.photo('friend-out'); await a.page.bringToFront(); await sleep(400); await a.photo('host-after-tag'); await a.until(...seen('#endTitle')); await sleep(2800); await a.photo('host-results'); await chips(a, 'host end'); await g.photo('friend-results'); await chips(g, 'friend end');
    await a.page.bringToFront(); const t2 = Date.now(), n2 = a.taps; await a.tap('#btnAgain', 0); await a.page.waitForFunction(() => window.__pt.G.phase === 'countdown', null, { timeout: 4000 }).catch(() => {}); await g.page.waitForFunction(() => window.__pt.G.phase === 'countdown', null, { timeout: 4000 }).catch(() => {}); log(a, 'next round: taps ' + (a.taps - n2) + ', both in the countdown after ms ' + (Date.now() - t2)); await sleep(700); await a.photo('host-again'); await g.photo('friend-again'); log(a, 'phase host ' + await a.run(() => window.__pt.G.phase) + ' friend ' + await g.run(() => window.__pt.G.phase)); await a.ctx.close();
  } },

  // six friends in the garden: the host picks Yard; two real pages and four voices on the line (hello, camera on, place). SPACE=room keeps what the lobby starts with
  six: { secs: 240, async go(b, url) {
    const LAT = 24.86, LON = 67.01, my = (x, z) => ({ lat: LAT - z / 110540, lon: LON + x / (111320 * Math.cos(LAT * Math.PI / 180)) }), yard = process.env.SPACE !== 'room';
    // x east, z south; the host in the middle looks north
    const F = [{ name: 'Noah', x: -1.6, z: -5, c: RED }, { name: 'Lina', x: 1.7, z: -7, c: YEL }, { name: 'Omar', x: 5, z: -3, c: VIO }, { name: 'Zoe', x: -6, z: 2, c: ORA }], SAM = { x: 0.4, z: -10 };
    const be = (q) => ({ b: Math.atan2(q.x, -q.z) * 180 / Math.PI, d: Math.hypot(q.x, q.z), c: q.c });
    const save = { name: 'Mia' }, a = await phone('six', b, url, { place: PLACE, people: [...F.map(be), be({ ...SAM, c: BLUE })], ...{ lat: LAT, lon: LON }, asked: true });
    await a.open('', 300); await a.run(() => { const i = document.getElementById('nameInput'); i.value = 'Mia'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); });
    await a.tap('#btnHost', 100); await phase(a, 'lobby'); await sleep(400);
    if (yard) { await a.tap('#btnMatch', 300); await a.photo('host-match-sheet'); await a.tap('#lbWorld [data-v="yard"]', 900); await a.photo('host-picked-yard'); await a.tap('#btnMatchOk', 300); }
    await a.tap(await there(a, '#btnShare') ? '#btnShare' : '#btnCopy'); const link = await linkOf(a), code = await a.run(() => window.__pt.G.net.code);
    const g = await phone('six', b, url, { ctx: a.ctx, box: 'B:', ...my(SAM.x, SAM.z), place: PLACE, people: [{ b: 180, d: 10, c: BLUE }, { b: 200, d: 5, c: RED }, { b: 160, d: 3.5, c: YEL }] });
    await g.open(link, 500); await face(g, 180); await g.photo('friend-link-named'); await g.run(() => { const i = document.getElementById('nameInput'); i.value = 'Sam'; i.dispatchEvent(new Event('input')); }); await g.tap('#btnJoin', 250); await g.tap('#btnSafetyOk', 100); await phase(g, 'lobby'); await sleep(900); await g.photo('friend-lobby');
    const v = await a.ctx.newPage(); await v.goto(url + '__bg/none.jpg').catch(() => {}); await v.evaluate(crowd, { code, prefix: PFX, ver: VER, list: F.map((q, i) => ({ name: q.name, ...my(q.x, q.z), cam: i === 3 ? false : true, fix: yard ? i !== 2 : true })) }); await sleep(1500);
    await a.page.bringToFront(); await sleep(700); if (await there(a, '#btnSafetyOk')) await a.tap('#btnSafetyOk', 300); await a.photo('host-six-waiting'); await chips(a, 'host lobby'); if (await there(g, '#btnSafetyOk')) await g.tap('#btnSafetyOk', 300); await g.photo('friend-six-lobby'); await a.page.bringToFront();
    if (yard) { if (await there(a, '#btnPrepAR')) { await a.tap('#btnPrepAR', 300); if (await there(a, '#btnSafetyOk')) await a.tap('#btnSafetyOk', 900); await sleep(900); await a.photo('host-after-location'); } await v.evaluate(() => { window.__crowd[2].say({ t: 'in', lat: 24.86, lon: 67.01, acc: 6, fix: true, cam: true }); }); await v.evaluate(([la, lo]) => setInterval(() => { const c = window.__crowd[2]; if (c.mode !== 'xz') c.say({ t: 'in', lat: la, lon: lo, acc: 6, fix: true, cam: true }); }, 200), [my(5, -3).lat, my(5, -3).lon]); await sleep(1200); await a.photo('host-can-start'); }
    await startIt(a); await phase(a, 'countdown'); const O = await a.run(() => window.__pt.G.origin), ERR = +(process.env.ERR || 0), off = (i) => [Math.sin(i * 2.4 + 1) * ERR, Math.cos(i * 2.4 + 1) * ERR];
    const hz = O ? (O.lat - LAT) * 110540 : 0, hx = O ? (LON - O.lon) * 111320 * Math.cos(LAT * Math.PI / 180) : 0; log(a, 'origin ' + JSON.stringify(O) + ' host at ' + hx.toFixed(1) + ', ' + hz.toFixed(1));
    if (yard) await v.evaluate((L) => window.__crowd.forEach((c, i) => { c.x = L[i].x; c.z = L[i].z; }), F.map((q, i) => ({ x: q.x + hx + off(i)[0], z: q.z + hz + off(i)[1] }))); await sleep(1300); await a.photo('host-countdown'); await phase(a, 'play'); await sleep(2900); await chips(a, 'host at Go + 3 s');
    log(a, 'teams ' + JSON.stringify(await a.run(() => [...window.__pt.G.players.values()].map((q) => q.name + ':' + q.team + (q.foe ? ' foe' : '')))));
    await face(a, 0); await sleep(800); await a.photo('host-dot-on-nobody'); for (const q of F.slice(0, 3)) { const e = be(q); await face(a, e.b); await sleep(1400); await a.photo('host-dot-on-' + q.name); await chips(a, 'dot on ' + q.name); log(a, 'the dot is on ' + q.name + ', the game says ' + await a.run(() => { const G = window.__pt.G, t = G.self.target && G.players.get(G.self.target.id); return t ? t.name + (t.foe ? ' (foe)' : ' (mate)') : 'nobody'; })); }
    const foe = F.find((q) => q.name === (await0(a))) || F[0];
    for (const q of F.slice(0, 3)) { const e = be(q), isFoe = await a.run((n) => [...window.__pt.G.players.values()].some((x) => x.name === n && x.foe), q.name); if (!isFoe) continue; await face(a, e.b); await sleep(900); const k = await a.run(() => window.__a.mine.kills); await a.thumbs('[data-act="fire"]'); await a.until((n) => window.__a.mine.kills > n, k, 9000); await sleep(200); await a.photo('host-tagged-' + q.name); await a.thumbs(); await sleep(1700); await a.photo('host-2s-after-' + q.name); await chips(a, 'after ' + q.name); break; }
    // a voice shoots Sam: he is out while the round goes on
    log(g, 'teams ' + JSON.stringify(await a.run(() => [...window.__pt.G.players.values()].map((q) => q.name + ':' + q.team + (q.alive ? '' : ' out')))));
    await a.run(() => { const H = window.__pt.mods.Host.H; const s = [...H.players.values()].find((p) => p.name === 'Sam'); window.__sam = s.id; }); 
    for (let i = 0; i < 40; i++) { const t = await a.run(() => { const H = window.__pt.mods.Host.H, s = H.players.get(window.__sam), e = [...H.players.values()].find((p) => p.team !== s.team && p.alive && !p.bot && p.name !== 'Mia'); return s.alive && e ? { by: e.id, x: e.x, z: e.z } : null; }); if (!t) break; await v.evaluate((m) => { const c = window.__crowd.find((q) => q.id === m.by); if (c) c.say({ t: 'fire', w: 'pulse', yaw: 0, pitch: 0, hits: [{ id: m.to, zone: 'body', dist: 6 }] }); }, { ...t, to: await a.run(() => window.__sam) }); if (i === 0) await g.page.bringToFront(); await sleep(110); }
    await sleep(500); await g.photo('friend-out'); await chips(g, 'friend out'); await sleep(4000); await g.photo('friend-out-5s'); await g.tap('[data-act="pause"]', 400); await g.photo('friend-out-pause'); await g.tap('#btnResume', 200);
    await a.page.bringToFront(); await face(a, be({ ...SAM }).b); await sleep(1500); await a.photo('host-sees-sam-out'); await a.ctx.close();
  } },

  // the friend holds the phone upright the way the link opens from a chat, up to the first seconds
  upright: { secs: 70, async go(b, url) {
    const a = await phone('upright', b, url, { place: PLACE, people: [{ b: 0, d: 6, c: RED }] }); await a.open('', 200); await a.run(() => { const i = document.getElementById('nameInput'); i.value = 'Mia'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); }); await a.tap('#btnHost', 100); await phase(a, 'lobby'); await a.tap('#btnShare'); const link = await linkOf(a);
    const g = await phone('upright', b, url, { ctx: a.ctx, box: 'B:', upright: true, lat: 24.86 + 6 / 110540, place: PLACE, people: [{ b: 180, d: 6, c: BLUE }] });
    await g.open(link, 600); await g.photo('friend-link'); await joinIn(g); await g.photo('friend-note'); await g.tap('#btnSafetyOk', 100); await phase(g, 'lobby'); await sleep(900); await g.photo('friend-lobby');
    await a.page.bringToFront(); await startIt(a); await phase(g, 'countdown'); await sleep(1200); await g.photo('friend-countdown'); await phase(g, 'play'); await sleep(700); await g.photo('friend-play'); await a.ctx.close();
  } },
  // what goes wrong on the way, one after the other
  wrong: { secs: 200, async go(b, url) {
    const LAT = 24.86, nm = (p, n) => p.run((v) => { const i = document.getElementById('nameInput'); i.value = v; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); }, n);
    const only = (process.env.PART || 'gps,cam,motion,late,sleep').split(',');
    const pair = async (way, go) => { const a = await phone(way, b, url, { place: PLACE, people: [{ b: 0, d: 6, c: RED }] }); await a.open('', 200); await nm(a, 'Mia'); await a.tap('#btnHost', 100); await phase(a, 'lobby'); await a.tap(await there(a, '#btnShare') ? '#btnShare' : '#btnCopy'); return { a, link: await linkOf(a), code: await a.run(() => window.__pt.G.net.code) }; };
    const friend = (a, o) => phone('wrong', b, url, { ctx: a.ctx, box: 'B:', lat: LAT + 6 / 110540, place: PLACE, people: [{ b: 180, d: 6, c: BLUE }], ...o });
    if (only.includes('gps')) {                                          // yard, three people, one of them said no to the location
      const { a, link, code } = await pair('wrong'); if (await there(a, '#btnSafetyOk')) await a.tap('#btnSafetyOk', 900); await a.tap('#btnMatch', 300); await a.tap('#lbWorld [data-v="yard"]', 900); await a.tap('#btnMatchOk', 300);
      const g = await friend(a, { gps: false }); await g.open(link, 400); await nm(g, 'Sam'); await g.tap('#btnJoin', 250); await g.tap('#btnSafetyOk', 100); await phase(g, 'lobby'); await sleep(7500); await g.photo('friend-said-no-to-location');
      const v = await a.ctx.newPage(); await v.goto(url + '__bg/none.jpg').catch(() => {}); await v.evaluate(crowd, { code, prefix: PFX, ver: VER, list: [{ name: 'Noah', lat: LAT, lon: 67.0101, cam: true }] }); await sleep(900); await a.page.bringToFront(); if (await there(a, '#btnPrepAR')) await a.tap('#btnPrepAR', 300); if (await there(a, '#btnSafetyOk')) await a.tap('#btnSafetyOk', 1500); await a.photo('host-waits-for-location'); await sleep(9500); await a.photo('host-10s-later'); log(a, 'host can start: ' + await a.run(() => JSON.stringify([window.__pt.G.lobby.canStart, window.__pt.G.lobby.why]))); await g.photo('friend-while-host-waits');
      await a.tap('#btnMatch', 300); await a.tap('#btnMatchMore', 600); await a.photo('host-looks-for-a-way-on'); await a.ctx.close();
    }
    if (only.includes('cam')) {                                          // the friend said no to the camera, then to the host's question as well
      const { a, link } = await pair('wrong'), g = await friend(a, { }); await g.page.addInitScript(() => { window.__nocam = true; }); await g.open(link, 400); await g.run(() => { navigator.mediaDevices.getUserMedia = async () => { throw new DOMException('Permission denied', 'NotAllowedError'); }; });
      await nm(g, 'Sam'); await g.tap('#btnJoin', 250); await g.tap('#btnSafetyOk', 100); await phase(g, 'lobby'); await sleep(1500); await g.photo('friend-said-no-to-camera'); await a.page.bringToFront(); await sleep(500); await a.photo('host-friend-has-no-camera');
      await startIt(a); await phase(a, 'countdown'); await phase(g, 'play'); await sleep(800); await g.photo('friend-plays-without-camera'); await a.ctx.close();
    }
    if (only.includes('motion')) {
      const { a, link } = await pair('wrong'), g = await friend(a, { motion: 'denied' }); await g.open(link, 400); await nm(g, 'Sam'); await g.tap('#btnJoin', 250); await g.tap('#btnSafetyOk', 100); await phase(g, 'lobby'); await sleep(2500); await g.photo('friend-said-no-to-motion'); await a.page.bringToFront(); await sleep(400); await a.photo('host-friend-has-no-motion'); await a.ctx.close();
    }
    if (only.includes('late')) {                                         // a third friend opens the link while the round runs; the second one reloads the page
      const { a, link } = await pair('wrong'), g = await friend(a); await g.open(link, 400); await nm(g, 'Sam'); await g.tap('#btnJoin', 250); await g.tap('#btnSafetyOk', 100); await phase(g, 'lobby'); await sleep(900); await a.page.bringToFront(); await a.tap('#btnAddBot', 500); await face(a, 90); await startIt(a); await phase(a, 'play'); await keep(a, 100);
      const n = await phone('wrong', b, url, { ctx: a.ctx, box: 'C:', lat: LAT + 3 / 110540, place: PLACE, people: [{ b: 180, d: 6, c: BLUE }] }); await n.open(link, 400); await nm(n, 'Lina'); await n.photo('third-friend-opens-link'); await n.tap('#btnJoin', 250); await n.tap('#btnSafetyOk', 100); await n.until(() => window.__pt.G.phase !== 'home'); await sleep(1800); await n.photo('third-friend-in-the-round'); await chips(n, 'late friend'); await sleep(4000); await n.photo('third-friend-6s'); if (await there(n, '#btnAimAsk')) { await n.tap('#btnAimAsk', 1800); if (await there(n, '#btnSafetyOk')) await n.tap('#btnSafetyOk', 1800); } log(n, 'late friend, before the next round: camera ' + (await n.run(() => window.__pt.G.pose.camera))); await n.photo('third-friend-got-ready'); await sleep(4200); await n.photo('third-friend-watches');
      await g.page.reload(); await g.page.waitForFunction(() => window.__pt && window.__pt.ready); await g.run(reader); await g.run(helpers); await sleep(900); await g.photo('friend-reloaded-page'); const j = await there(g, '#btnJoin'); if (j) { await g.tap('#btnJoin', 250); if (await there(g, '#btnSafetyOk')) await g.tap('#btnSafetyOk', 100); } await g.until(() => window.__pt.G.phase !== 'home'); await sleep(1800); await g.photo('friend-back-in-round'); await chips(g, 'back'); await a.ctx.close();
    }
    if (only.includes('sleep')) {                                        // the host's phone shows the chat while the friend opens the link; later it sleeps in the match
      const { a, link } = await pair('wrong'); await a.run(() => { const B = BroadcastChannel.prototype; window.__post = B.postMessage; B.postMessage = function () {}; }); const g = await friend(a); await g.open(link, 400); await nm(g, 'Sam'); await g.tap('#btnJoin', 250); const t = Date.now(); await g.tap('#btnSafetyOk', 100); await g.photo('friend-joins-host-asleep'); await g.until(() => /not there yet|ended|Waiting/.test(document.querySelector('.sc-inv-title').textContent), null, 20000); log(g, 'said after ms ' + (Date.now() - t)); await sleep(400); await g.photo('friend-host-asleep'); await a.run(() => { BroadcastChannel.prototype.postMessage = window.__post; }); await sleep(4000); await g.photo('friend-host-awake-4s-later'); log(g, 'by itself: ' + await g.run(() => window.__pt.G.phase));
      if (await g.run(() => window.__pt.G.phase === 'home')) await g.tap('#btnJoin', 250); await phase(g, 'lobby'); await sleep(900); await a.page.bringToFront(); await startIt(a); await phase(a, 'play'); await sleep(500); await a.run(() => { BroadcastChannel.prototype.postMessage = function () {}; }); await g.page.bringToFront(); for (const w of [2, 5, 8]) { await sleep(w === 2 ? 2000 : 3000); await g.photo('friend-host-silent-' + w + 's'); } await chips(g, 'host silent'); await sleep(22500); await g.photo('friend-host-silent-31s'); await a.ctx.close();
    }
  } },

  // whose name stands over the person under the dot: five friends, perfect or poor places, with teams or without. MODE=team|ffa, SPACE=room|yard, ERR metres
  names: { secs: 100, async go(b, url) {
    const LAT = 24.86, LON = 67.01, my = (x, z) => ({ lat: LAT - z / 110540, lon: LON + x / (111320 * Math.cos(LAT * Math.PI / 180)) }), yard = process.env.SPACE !== 'room', ffa = process.env.MODE === 'ffa', ERR = +(process.env.ERR || 0);
    const F = [{ name: 'Noah', x: -1.6, z: -5, c: RED }, { name: 'Lina', x: 2.2, z: -7, c: YEL }, { name: 'Omar', x: 6, z: -4, c: VIO }, { name: 'Zoe', x: -6, z: -3, c: process.env.ALIKE ? ORA : [40, 150, 64] }, { name: 'Sam', x: 0, z: 9, c: BLUE }], be = (q) => ({ b: Math.atan2(q.x, -q.z) * 180 / Math.PI, d: Math.hypot(q.x, q.z), c: q.c });
    const a = await phone('names', b, url, { place: PLACE, people: F.map(be), lat: LAT, lon: LON }); await a.open('', 300); await a.run(() => { const i = document.getElementById('nameInput'); i.value = 'Mia'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); }); await a.tap('#btnHost', 100); await phase(a, 'lobby'); await sleep(300);
    if (yard || ffa) { await a.tap('#btnMatch', 300); if (yard) await a.tap('#lbWorld [data-v="yard"]', 700); if (ffa) await a.tap('#lbMode [data-v="ffa"]', 500); await a.photo('match-sheet'); await a.tap('#btnMatchOk', 300); }
    const code = await a.run(() => window.__pt.G.net.code), v = await a.ctx.newPage(); await v.goto(url + '__bg/none.jpg').catch(() => {}); await v.evaluate(crowd, { code, prefix: PFX, ver: VER, list: F.map((q) => ({ name: q.name, ...my(q.x, q.z), cam: true, fix: true })) }); await sleep(1500); await a.page.bringToFront(); if (await there(a, '#btnSafetyOk')) await a.tap('#btnSafetyOk', 300); if (await there(a, '#btnPrepAR')) { await a.tap('#btnPrepAR', 300); if (await there(a, '#btnSafetyOk')) await a.tap('#btnSafetyOk', 1200); } await sleep(600); await a.photo('lobby-six');
    await startIt(a, Object.fromEntries(F.map((q) => [q.name, be(q).b]))); await phase(a, 'countdown'); const O = await a.run(() => window.__pt.G.origin); const hz = O ? (O.lat - LAT) * 110540 : 0, hx = O ? (LON - O.lon) * 111320 * Math.cos(LAT * Math.PI / 180) : 0;
    const TURN = [8, -14, 20, -6, 12]; await v.evaluate((L) => window.__crowd.forEach((c, i) => { c.x = L[i].x; c.z = L[i].z; c.yaw = L[i].yaw; }), F.map((q, i) => ({ x: q.x + hx + Math.sin(i * 2.4 + 1) * ERR, z: q.z + hz + Math.cos(i * 2.4 + 1) * ERR, yaw: Math.atan2(-q.x, q.z) * 180 / Math.PI + (process.env.FACE === 'no' ? 90 : process.env.FACE && process.env.FACE[0] === 'r' ? (Math.abs(Math.sin((i + 1) * 12.9898 + Number(process.env.FACE.slice(1)) * 78.233) * 43758.5453) % 1) * 360 - 180 : TURN[i]) }))); await phase(a, 'play'); await sleep(2800);
    const team = await a.run(() => [...window.__pt.G.players.values()].map((q) => q.name + (q.isMe ? ' me' : q.foe ? ' foe' : ' mate')).join(', ')); log(a, 'who: ' + team); const sum = { foeRight: 0, foeWrong: 0, mateAsFoe: 0, mateRight: 0, none: 0 };
    for (const turn of [[0, 1, 2, 4, 3], [2, 1, 0, 3, 4]]) for (const i of turn) { const q = F[i]; await face(a, be(q).b); await sleep(600); for (let k = 0; k < 6; k++) { await sleep(150); const r = await a.run((n) => { const G = window.__pt.G, t = G.self.target && G.players.get(G.self.target.id), w = [...G.players.values()].find((x) => x.name === n); return { t: t && t.name, foe: !!(w && w.foe) }; }, q.name); if (!r.t) sum[r.foe ? 'none' : 'mateRight']++; else if (r.t === q.name) sum.foeRight++; else sum[r.foe ? 'foeWrong' : 'mateAsFoe']++; } if (turn[0] === 0) await a.photo('dot-on-' + q.name); }
    log(a, 'looks: ' + JSON.stringify(sum) + ' ' + (ffa ? 'ffa' : 'team') + ' ' + (yard ? 'yard' : 'room') + ' err ' + ERR + ' m'); await a.ctx.close();
  } },

  // the first seconds when the finder of people is still coming in (FINDER ms), then: nobody in the sights, a friend at arm's length, a friend who shoots me, the dark
  first10: { secs: 100, async go(b, url) {
    const a = await phone('first10', b, url, { place: PLACE, people: [{ b: 0, d: 5, c: RED }], finder: +(process.env.FINDER || 0) }); await a.open('', 300); await a.run(() => { const i = document.getElementById('nameInput'); i.value = 'Mia'; i.dispatchEvent(new Event('input')); i.dispatchEvent(new Event('change')); }); await a.tap('#btnHost', 100); await phase(a, 'lobby'); await sleep(300);
    const code = await a.run(() => window.__pt.G.net.code), v = await a.ctx.newPage(); await v.goto(url + '__bg/none.jpg').catch(() => {}); await v.evaluate(crowd, { code, prefix: PFX, ver: VER, list: [{ name: 'Sam', lat: 24.86 + 5 / 110540, lon: 67.01, cam: true, fix: true }] }); await sleep(900); await a.page.bringToFront(); await startIt(a);
    await phase(a, 'countdown'); const c0 = Date.now(); await a.photo('countdown'); if (await a.run(() => window.__pt.G.pose.vision !== 'on')) { await a.until(() => window.__pt.G.clock.wait || window.__pt.G.phase === 'play'); await sleep(700); await a.photo('countdown-waits'); } await phase(a, 'play'); log(a, 'countdown s ' + ((Date.now() - c0) / 1000).toFixed(1)); const t0 = Date.now(); await sleep(2700); await chips(a, 'Go + 2.7 s'); await a.photo('go-3s'); if (await a.run(() => window.__pt.G.pose.vision !== 'on')) { log(a, 'rounds ' + await a.run(() => window.__pt.G.self.ammo.pulse)); for (let i = 0; i < 3; i++) { await a.thumbs('[data-act="fire"]'); await sleep(500); await a.photo('fire-' + i); await a.thumbs(); await sleep(500); } log(a, 'rounds after three bursts while the finder loads ' + await a.run(() => window.__pt.G.self.ammo.pulse)); await chips(a, 'finder loading'); await a.until(() => window.__pt.G.pose.vision === 'on', null, 20000); log(a, 'finder on after Go s ' + ((Date.now() - t0) / 1000).toFixed(1)); await sleep(600); await a.photo('finder-on'); }
    await face(a, 120); await sleep(1200); for (let i = 0; i < 4; i++) { await a.thumbs('[data-act="fire"]'); await sleep(200); await a.thumbs(); await sleep(250); } await a.photo('shoots-at-nobody'); await chips(a, 'nobody there'); await sleep(2600);
    await setPeople(a, [{ b: 0, d: 0.9, c: RED }]); await face(a, 0); await sleep(1500); await a.photo('friend-at-arms-length'); await chips(a, 'arm length'); const nr = () => a.run(() => ({ line: (document.getElementById('hudPrompt').classList.contains('is-on') && document.getElementById('hudPrompt').textContent) || '', span: window.__pt.G.pose.box && window.__pt.G.pose.box.span, away: window.__pt.G.pose.box && window.__pt.G.pose.box.away })); log(a, '0.9 m ' + JSON.stringify(await nr())); for (const d of [1.5, 2.5, 3]) { await setPeople(a, [{ b: 0, d, c: RED }]); let on = 0; for (let i = 0; i < 14; i++) { await sleep(500); if (/close/.test((await nr()).line) && i > 6) on++; } log(a, d + ' m: line seen ' + on + ' of 7, ' + JSON.stringify(await nr())); if (d !== 3) await a.photo('friend-at-' + d + 'm'); } await setPeople(a, [{ b: 0, d: 5, c: RED }]); await sleep(900);
    await face(a, 180); await sleep(800); await v.evaluate((me) => { const c = window.__crowd[0]; c.mode = 'xz'; c.x = 0; c.z = -5; c.yaw = 180; c.say({ t: 'fire', w: 'pulse', yaw: 180, pitch: 0, hits: [{ id: me, zone: 'body', dist: 5 }] }); }, await a.run(() => window.__pt.G.meId)); await sleep(140); await a.photo('friend-shoots-me-from-behind'); await chips(a, 'hit from behind'); await sleep(1200); await a.photo('hit-1s-later');
    await a.run(() => { window.__scene.dim = 0.88; }); await face(a, 0); await sleep(2500); await a.photo('dark-friend-in-front'); await chips(a, 'dark'); await a.ctx.close();
  } },
};
const await0 = () => '';

if (require.main === module) (async () => {
  if (!DEV) throw new Error('--size is one of ' + Object.keys(SIZES).join(', ')); if (!fs.existsSync(path.join(DIR, 'dist', 'index.html'))) throw new Error('no dist in ' + DIR + ': run node build.cjs there first');
  if (flag('only', '') === 'photo') { await photo(); return; }
  fs.mkdirSync(OUT, { recursive: true }); const list = String(flag('only', Object.keys(WAYS).join(','))).split(',').filter(Boolean), left = [];
  const srv = await serve(), browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile('room')] });
  for (const way of list) {
    if (!WAYS[way]) { bad.push('no such way: ' + way); continue; } const spent = (Date.now() - T0) / 1000; if (left.length || (spent > 5 && spent + WAYS[way].secs > BUDGET)) { left.push(way); continue; }
    const t = Date.now(), stop = new Promise((r, no) => setTimeout(() => no(new Error('stopped: the run would be longer than ' + BUDGET + ' s')), Math.max(1, BUDGET * 1000 - (Date.now() - T0))).unref());
    try { await Promise.race([WAYS[way].go(browser, srv.url), stop]); } catch (e) { bad.push(way + ': ' + String(e.message || e).split('\n')[0]); }
    for (const c of browser.contexts()) await c.close().catch(() => {});
    const log = rep.ways[way] || []; fs.writeFileSync(path.join(OUT, `way-${SIZE}-${way}.json`), JSON.stringify(log, null, 1)); console.log(`\n${way} (${((Date.now() - t) / 1000).toFixed(0)} s)`);
    for (const s of log) console.log(s.note ? '  ! ' + s.note : `  ${s.photo.padEnd(48)} taps ${s.taps}  ${String(s.secs).padStart(5)} s  words ${String(s.words).padStart(3)}  least ${s.least}px${s.thin.length ? '  thin ' + s.thin.length : ''}${s.under.length ? '  UNDER GLASS ' + s.under.length : ''}${s.cut.length ? '  cut ' + s.cut.length : ''}${s.more.length ? '  ' + s.more.join(', ') : ''}${s.helped ? '  (helped)' : ''}`);
  }
  await browser.close(); srv.close(); for (const x of bad) console.log('x ' + x); if (left.length) console.log(`\nleft for the next run: node tools/irlway.cjs --only ${left.join(',')} --size ${SIZE}${TAG ? ' --tag ' + TAG : ''}${DIR !== HERE ? ' --dir ' + DIR : ''}`);
  console.log(`\nphotos: ${OUT}   ${((Date.now() - T0) / 1000).toFixed(0)} s`); process.exit(bad.length ? 1 : 0);
})();
