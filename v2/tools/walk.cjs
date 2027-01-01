// A new player's way through the game on a fake iPhone, photographed step by step: to look at, and to compare two trees.
//   node tools/walk.cjs [--dir <tree>] [--tag <word>] [--only first,friends,sheets,match,end,shop,buy,words,trouble,still] [--size 932|844|667|640] [--budget 92]
// --dir     the tree whose dist/ is walked (it must be built; nothing is built here). Default: this tree.
// --tag     the photos go to shots/walk/<tag>/ of THIS tree (without it: shots/walk/).
// --budget  seconds. A way that does not fit any more is not begun; the line to go on with is printed. So no run is longer than about 100 s.
// The page is the one a player gets (no ?test): real taps and holds, toasts, count-ups, an iPhone's name, questions and island. Bots are real.
// Only what would take minutes is helped along, inside the running match (health, magazine, clock); every such step says so in the report ("helped").
// Two phones talk over ?local (no network here), so the seconds of joining are not those of a real line; seconds on this machine are slow ones.
// Next to every photo the report (walk-<size>-<way>.json) keeps what can be counted: words, the smallest letters, targets under 44 px, what lies
// under the island or the home bar, cut-off words, what is said twice, what moves, what scrolls away.
const path = require('path'), fs = require('fs'), http = require('http');
const { chromium } = require('playwright');
const { fakePhone, helpers, clipFile, ARGS } = require('./artest.cjs');
const argv = process.argv.slice(2), flag = (n, d) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : d; };
const HERE = path.join(__dirname, '..'), DIR = path.resolve(flag('dir', HERE)), TAG = flag('tag', ''), BUDGET = +flag('budget', 92), T0 = Date.now();
const OUT = path.join(HERE, 'shots', 'walk', TAG), VENDOR = path.join(HERE, 'vendor'), KEY = 'prismtag2:profile';
const SIZES = { 932: { w: 932, h: 430, sa: { top: 0, left: 59, right: 59, bottom: 21 } }, 844: { w: 844, h: 390, sa: { top: 0, left: 47, right: 47, bottom: 21 } }, 667: { w: 667, h: 375 }, 640: { w: 640, h: 360 } };
const SIZE = String(flag('size', '932')), DEV = SIZES[SIZE], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.json': 'application/json', '.webp': 'image/webp' };

function serve() {
  return new Promise((ok) => {
    const srv = http.createServer((q, r) => { const f = path.normalize(path.join(DIR, 'dist', decodeURIComponent(q.url.split('?')[0]).replace(/^\/$/, '/index.html'))); if (!f.startsWith(path.join(DIR, 'dist'))) { r.writeHead(403); return r.end(); } fs.readFile(f, (e, b) => { r.writeHead(e ? 404 : 200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' }); r.end(e ? '' : b); }); });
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

const bad = [], rep = { size: SIZE, dir: DIR, ways: {} };
/** One phone. o: { upright, box, cam, motion, gps, lat, ctx, save } -> the walker: tap, hold, photo, until ... */
async function phone(way, browser, url, o = {}) {
  const W = o.upright ? DEV.h : DEV.w, H = o.upright ? DEV.w : DEV.h, sa = !DEV.sa ? null : o.upright ? { top: 59, left: 0, right: 0, bottom: 34 } : DEV.sa;
  const ctx = o.ctx || await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, userAgent: UA, serviceWorkers: 'block', permissions: ['camera', 'geolocation'] });
  if (!o.ctx) {
    const cors = { 'access-control-allow-origin': '*' };
    await ctx.route(/cdnjs\.cloudflare\.com\/.*three(\.min)?\.js/, (r) => r.fulfill({ path: path.join(VENDOR, 'three.min.js'), contentType: 'application/javascript', headers: cors }));
    await ctx.route(/mediapipe|storage\.googleapis\.com|peerjs|room-find-/, (r) => r.abort());
  }
  const page = await ctx.newPage(), cdp = await ctx.newCDPSession(page), me = { page, ctx, taps: 0, log: rep.ways[way] = rep.ways[way] || [], t0: Date.now(), asked: 0 };
  page.setDefaultTimeout(20000); page.on('pageerror', (e) => bad.push(way + ': ' + (e.message || e)));
  await page.addInitScript(iphone, { cam: o.cam, motion: o.motion, box: o.box || '' });
  await page.addInitScript(fakePhone, { abs: true, gps: o.gps !== false, lat: o.lat || 24.86, lon: 67.01, acc: 5, hold: o.upright ? 0 : 90 });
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
    async thumbs(...sels) { const pts = []; for (const s of sels) { const a = await at(s); if (a) pts.push({ x: Math.round(a.x), y: Math.round(a.y), id: 3 + sels.indexOf(s) }); } await cdp.send('Input.dispatchTouchEvent', { type: pts.length ? 'touchStart' : 'touchEnd', touchPoints: pts }); },
    async photo(label, helped) {
      if (o.ctx) await page.bringToFront();
      const n = String(me.log.filter((x) => x.photo).length + 1).padStart(2, '0'), file = `${SIZE}-${way}-${n}-${label}.png`; await page.screenshot({ path: path.join(OUT, file) });
      const r = await page.evaluate(() => ({ ...window.__read(), asked: window.__asked.slice() }));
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

const WAYS = {
  // (1) the link for the first time, held upright as it opens from a chat, then sideways -> solo -> the first shot
  first: { secs: 38, async go(b, url) {
    const u = await phone('first', b, url, { upright: true }); await u.open('', 400); await u.photo('link-opened-upright'); await sleep(2600); await u.photo('link-upright-3s'); await u.ctx.close();
    const p = await phone('first', b, url); await p.open('', 100); await p.photo('home-at-once'); await sleep(3000); await p.photo('home-3s');
    await solo(p, '', true); await sleep(1500); await p.photo('play-2s'); await track(p); await sleep(700); await p.thumbs('[data-act="fire"]'); await sleep(110); await p.photo('first-shot'); await p.thumbs(); await sleep(400); await p.photo('after-first-shot'); await p.ctx.close();
  } },
  // (2) create a game -> send the link -> a friend opens it -> both ready -> play
  friends: { secs: 50, async go(b, url) {
    const a = await phone('friends', b, url); await a.open('', 300); await a.tap('#btnHost', 100); await a.photo('host-opening'); await phase(a, 'lobby'); await sleep(500); await a.photo('host-lobby');
    await a.tap('#btnShare'); await a.photo('host-after-share');
    // the link as it was sent: the host's name in front of the "#" (if he has one) and the code behind it
    const link = await a.run(() => { const l = window.__asked.filter((x) => x.startsWith('share')).pop(), u = new URL(l.slice(l.lastIndexOf('http'))); return (u.search.length > 1 ? '&' + u.search.slice(1) : '') + u.hash; }), north = 9 / 110540, g = await phone('friends', b, url, { ctx: a.ctx, box: 'B:', lat: 24.86 + north });
    await g.open(link, 900); await g.photo('friend-opens-link'); await g.tap('#btnJoin', 250); if (await there(g, '#btnSafetyOk')) { await g.photo('friend-before-you-play'); await g.tap('#btnSafetyOk', 100); } await phase(g, 'lobby'); await sleep(500); await g.photo('friend-lobby');
    if (await there(g, '#btnPrepAR')) await g.tap('#btnPrepAR');
    await g.until(() => window.__pt.G.pose.camera && window.__pt.G.pose.ok); await sleep(900); await g.photo('friend-ready'); await a.page.bringToFront(); await sleep(600); await a.photo('host-friend-is-in');
    await a.tap('#btnStart', 300); if (await there(a, '#btnSafetyOk')) { await a.photo('host-before-you-play'); await a.tap('#btnSafetyOk', 60); } await phase(a, 'countdown'); await a.photo('host-countdown'); await phase(a, 'play'); await sleep(900); await a.photo('host-play'); await g.photo('friend-play'); await a.ctx.close();
  } },
  // ... the sheets on the way: what a solo match and a match with friends can be
  sheets: { secs: 30, async go(b, url) {
    const p = await phone('sheets', b, url); await p.open('', 300); await p.tap('#btnPracticeSet'); await p.photo('solo'); await p.tap('#btnPracticeMore'); await p.photo('solo-more'); await p.tap('.sc-pr-modes [data-v="ffa"]'); await p.photo('solo-ffa'); await p.tap('.sc-modal .sc-x');
    await p.tap('#btnHost', 100); await phase(p, 'lobby'); await sleep(400); await p.tap('#btnMatch'); await p.photo('match'); await p.tap('#btnMatchMore'); await p.photo('match-more'); await p.tap('#btnMatchOk'); await p.tap('#btnAddBot'); await p.tap('#btnAddBot'); await p.photo('lobby-with-bots'); await p.tap('.sc-qr'); await p.photo('square'); await p.ctx.close();
  } },
  // (3) a match: hit, low, empty, reload, scope, grenade, a tag, down, back in
  match: { secs: 62, async go(b, url) {
    const p = await phone('match', b, url), H = 'helped'; await p.open('', 200); await solo(p, 'ffa'); await track(p); await sleep(900);
    await p.photo('bot-in-the-sights'); await p.thumbs('[data-act="fire"]'); await sleep(500); await p.photo('firing'); await p.thumbs();
    await p.until(() => window.__a.mine.hurt > 0, null, 9000) && await p.photo('being-hit'); for (let i = 0; i < 3; i++) { await keep(p, 100); await p.until(() => window.__pt.G.self.alive, null, 9000); if (i) await sleep(1900); await keep(p, 16); await sleep(450); if (await p.run(() => window.__pt.G.self.alive)) break; }      // a hit can be one too many: once more
    await p.photo('low-health', H); await keep(p, 100); await p.until(() => window.__pt.G.self.alive, null, 9000);
    await p.run(() => { const s = window.__pt.G.self; s.ammo[s.weapon] = 3; }); await sleep(150); await p.photo('low-ammo', H); await p.thumbs('[data-act="fire"]'); await p.until(() => { const s = window.__pt.G.self; return s.ammo[s.weapon] <= 0 || s.reloadUntil > window.__pt.G.now; }, null, 6000); await p.photo('magazine-empty', H); await p.thumbs(); await sleep(450); await p.photo('reloading');
    await p.until(() => { const G = window.__pt.G; return !(G.self.reloadUntil > G.now); }, null, 6000); await p.thumbs('[data-act="ads"]'); await sleep(800); await p.photo('scope'); await p.thumbs(); await sleep(400);
    await p.tap('[data-act^="g:"]', 350); await p.photo('grenade-in-hand'); await sleep(900); await p.photo('grenade-out');
    await p.run(() => { const H2 = window.__pt.mods.Host.H; for (const q of H2.players.values()) if (q.bot && q.alive) q.hp = 1; }); await p.thumbs('[data-act="fire"]'); await p.until(() => window.__a.mine.kills > 0, null, 12000); await sleep(120); await p.photo('a-tag', H); await p.thumbs(); await sleep(900); await p.photo('a-tag-1s-later'); await keep(p);
    await p.tap('[data-act="pause"]'); await p.photo('pause'); await p.tap('#btnResume', 300);
    await mine(p, { hp: 1, armor: 0 }); await p.run(() => { window.__one = setInterval(() => { const h = window.__pt.mods.Host.H.players.get(window.__pt.G.meId); if (h && h.alive) { h.hp = Math.min(h.hp, 1); h.armor = 0; } }, 100); }); await track(p, false); await p.until(() => window.__pt.G.self.alive === false, null, 25000); await p.run(() => clearInterval(window.__one)); await sleep(500); await p.photo('going-down', H); await sleep(1500); await p.photo('down-waiting'); await p.until(() => window.__pt.G.self.alive, null, 9000); await sleep(300); await p.photo('back-in'); await p.ctx.close();
  } },
  // ... the end, the results, play again (a short match: the clock is set forward)
  end: { secs: 45, async go(b, url) {
    const p = await phone('end', b, url); await p.open('', 200); await solo(p, 'ffa'); await track(p); await p.run(() => { window.__weak = setInterval(() => { const pt = window.__pt, H = pt.mods.Host.H; for (const q of H.players.values()) if (q.bot && q.alive) q.hp = Math.min(q.hp, 1); const me = H.players.get(pt.G.meId); if (me) { me.hp = 100; pt.G.self.ammo[pt.G.self.weapon] = 20; } }, 100); });
    await p.thumbs('[data-act="fire"]'); await p.until(() => window.__a.mine.kills >= 3, null, 20000); await p.thumbs(); await p.run(() => { const H = window.__pt.mods.Host.H; H.endsAt = H.now + 8; }); await sleep(2500); await p.photo('last-seconds', 'helped'); await phase(p, 'end', 20000); await sleep(700); await p.photo('the-end');
    await p.until(...seen('#endTitle')); await sleep(250); await p.photo('results-at-once'); await sleep(2600); await p.pages('.sc-end-body', 'results', 4); await p.run(() => clearInterval(window.__weak)); await p.tap('#btnAgain', 200); await p.photo('again'); await phase(p, 'play', 20000); await p.photo('again-play');
    await p.tap('[data-act="pause"]'); await p.tap('#btnPauseLeave'); await p.photo('end-run-asks'); await p.tap('#btnPauseLeave'); await p.until(...seen('#endTitle')); await p.tap('#btnLeave', 1600); await p.photo('home-after-a-match'); await p.ctx.close();
  } },
  // (4) the shop: with the 300 of a new player, then with money: try, buy, equip
  shop: { secs: 58, async go(b, url) {
    const p = await phone('shop', b, url); await p.open('', 200); await p.tap('#btnShop', 1300); await p.photo('new-player'); await p.tap('.sh-gcard:not(.sh-mine)', 900); await p.photo('a-weapon-too-dear'); await p.tap('#shopBuyGun', 60); await p.ctx.close();
    const save = await rich();
    const q = await phone('shop', b, url, { save }); await q.open('', 200); await q.photo('home-with-cash'); await q.tap('#btnShop', 1300); await q.pages('.sc-m-shop .sc-modal-body', 'weapons', 3);
    for (const t of ['finishes', 'beams', 'boosts', 'cash']) { await q.tap('#shopTab-' + t, 900); await q.photo(t); }
    await q.tap('#shopTab-finishes', 500); await q.tap('#shopItem-f-carbon', 1500); await q.photo('looking-at-a-finish'); await q.tap('#shopTab-blasters', 500); await q.tap('.sh-gcard:not(.sh-mine)', 1300); await q.photo('a-weapon'); await q.tap('#shopNums', 200); await q.photo('all-numbers'); await q.tap('#shopNums', 200); await q.ctx.close();
  } },
  // ... a weapon tried, bought and taken
  buy: { secs: 45, async go(b, url) {
    const q = await phone('buy', b, url, { save: await rich() }); await q.open('', 200); await q.tap('#btnShop', 900); await q.tap('.sh-gcard:not(.sh-mine)', 700);
    await q.tap('#shopTry', 200); await phase(q, 'play', 25000); await sleep(1400); await q.photo('trying-it'); await q.tap('[data-act="pause"]'); await q.photo('trying-pause'); await q.tap('#btnPauseLeave', 1100); await q.photo('back-from-trying');
    await q.tap('#shopBuyGun', 400); await q.photo('buy-asks'); await q.tap('#shopBuy', 700); await q.photo('bought'); await q.tap('#shopEquip1', 600); await q.photo('equipped'); await q.ctx.close();
  } },
  // (5) settings, the crosshair page, how to play
  words: { secs: 30, async go(b, url) {
    const p = await phone('words', b, url); await p.open('', 200); await p.tap('#btnSettings', 600); for (const t of ['controls', 'sound', 'picture', 'place', 'more']) { await p.tap('#cfgTab-' + t, 250); await p.pages('.sc-panes', 'settings-' + t, 2); } await p.tap('#cfgTab-controls'); await p.tap('#btnCross', 600); await p.photo('crosshair'); await p.tap('.sc-modal .sc-x'); if (await p.run(() => !!document.querySelector('.sc-modal .sc-x'))) await p.tap('.sc-modal .sc-x');
    await p.tap('#btnHowTo', 600); await p.pages('.sc-m-howto .sc-modal-body', 'how-to-play', 3); await p.run(() => { document.querySelector('.sc-m-howto .sc-modal-body').scrollTop = 0; }); await p.tap('.sc-fold:nth-child(4) summary'); await p.photo('how-to-bosses'); await p.ctx.close();
  } },
  // ... a wrong code, the camera refused; then a phone that lies still for the game: the motion refused, no sensors at all
  trouble: { secs: 40, async go(b, url) {
    const p = await phone('trouble', b, url, { cam: 'denied' }); await p.open('#ZZZZ', 200); await p.tap('#btnJoin', 400); await p.tap('#btnSafetyOk', 250); await p.photo('joining-nobody'); await p.until(() => !!document.getElementById('homeErr').textContent, null, 9000); await sleep(200); await p.photo('nobody-there'); await p.tap('#btnNotNow'); await p.photo('home-again'); await p.tap('#btnPractice', 900); await p.photo('camera-is-off'); await p.tap('#btnRange');
    await phase(p, 'countdown'); await sleep(700); await p.photo('camera-refused-countdown'); await phase(p, 'play'); await sleep(1500); await p.photo('camera-refused-play'); await p.ctx.close();
  } },
  still: { secs: 50, async go(b, url) {
    const m = await phone('still', b, url, { motion: 'denied' }); await m.open('', 200); await solo(m, ''); await sleep(4200); await m.photo('motion-refused'); if (await m.run(() => !!document.querySelector('.sc-aimask:not([hidden]) button'))) { await m.tap('.sc-aimask button', 900); await m.photo('motion-asked-again'); } await m.ctx.close();
    const n = await phone('still', b, url, { motion: 'none' }); await n.open('', 200); await solo(n, ''); await sleep(3400); await n.photo('no-sensors'); await n.ctx.close();
  } },
};

if (require.main === module) (async () => {
  if (!DEV) throw new Error('--size is one of ' + Object.keys(SIZES).join(', ')); if (!fs.existsSync(path.join(DIR, 'dist', 'index.html'))) throw new Error('no dist in ' + DIR + ': run node build.cjs there first');
  fs.mkdirSync(OUT, { recursive: true }); const list = String(flag('only', Object.keys(WAYS).join(','))).split(',').filter(Boolean), left = [];
  const srv = await serve(), browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile('room')] });
  for (const way of list) {
    if (!WAYS[way]) { bad.push('no such way: ' + way); continue; } const spent = (Date.now() - T0) / 1000; if (left.length || (spent > 5 && spent + WAYS[way].secs > BUDGET)) { left.push(way); continue; }
    const t = Date.now(), stop = new Promise((r, no) => setTimeout(() => no(new Error('stopped: the run would be longer than ' + BUDGET + ' s')), Math.max(1, BUDGET * 1000 - (Date.now() - T0))).unref());
    try { await Promise.race([WAYS[way].go(browser, srv.url), stop]); } catch (e) { bad.push(way + ': ' + String(e.message || e).split('\n')[0]); }
    for (const c of browser.contexts()) await c.close().catch(() => {});
    const log = rep.ways[way] || []; fs.writeFileSync(path.join(OUT, `walk-${SIZE}-${way}.json`), JSON.stringify(log, null, 1)); console.log(`\n${way} (${((Date.now() - t) / 1000).toFixed(0)} s)`);
    for (const s of log) console.log(s.note ? '  ! ' + s.note : `  ${s.photo.padEnd(48)} taps ${s.taps}  ${String(s.secs).padStart(5)} s  words ${String(s.words).padStart(3)}  least ${s.least}px${s.thin.length ? '  thin ' + s.thin.length : ''}${s.under.length ? '  UNDER GLASS ' + s.under.length : ''}${s.cut.length ? '  cut ' + s.cut.length : ''}${s.more.length ? '  ' + s.more.join(', ') : ''}${s.helped ? '  (helped)' : ''}`);
  }
  await browser.close(); srv.close(); for (const x of bad) console.log('x ' + x); if (left.length) console.log(`\nleft for the next run: node tools/walk.cjs --only ${left.join(',')} --size ${SIZE}${TAG ? ' --tag ' + TAG : ''}${DIR !== HERE ? ' --dir ' + DIR : ''}`);
  console.log(`\nphotos: ${OUT}   ${((Date.now() - T0) / 1000).toFixed(0)} s`); process.exit(bad.length ? 1 : 0);
})();
