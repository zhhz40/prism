// Can the match screen be read in the sun (SPEC 13.18, "Letters in the sun")? Every text, number, icon and button label of
// the simple screen is laid over made-up bright pictures - a grey-white sky, sand, a washed-out floor, a busy brick wall -
// and a dark room, and the contrast of the letters against what is really around them is measured in the picture.
// Takes about 7 min; --sizes and --steps split it. What a step leaves out it says at the end, with the reason: nothing goes unmeasured in silence.
//   node test/e2e/sun.cjs [--sizes 806x353,932x430] [--grounds sky,sand,floor,brick,dark] [--steps sun,sunlow+lefty] [--noplates] [--noresults] [--list] [--pics dir --tag before]
// How it is measured, at two picture points per CSS px: the page is stopped and photographed three times - as it is, and with
// every letter and icon black and white in turn. Where the last two differ stands a letter (its "core"); the ring round it,
// out to 1.25 CSS px (the width of a small letter's own stroke), is what the eye sees it against: ground, plate and dark edge together. The contrast is the one of WCAG 2
// (1.4.3, 1.4.11), taken on stretches 10 px wide, and the worst stretch counts: over bricks some letters lie on the joints.
// 4.5 : 1 for small text, 3 : 1 for large numbers (24 px, or 18.66 px and bold), icons, rings and bars. While the scope is up the
// score, the kill line and the small radar step back: 3 : 1 is enough for them then, but none of it may stand in the glass.
const path = require('path'), fs = require('fs');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage, sleep } = require('../../tools/browser.cjs');

const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const SIZES = opt('sizes', '806x353,932x430').split(',').map((s) => s.split('x').map(Number));
const GROUNDS = opt('grounds', 'sky,sand,floor,brick,dark').split(',');
const STEPS = opt('steps', 'sun,sunlow,sunempty,sunreload,sunreload0,sunalert,sunnews,sunsaid,sunteam,sunhorde,sunscope,sunaim,countdown+ar,walk+ar,heal+ar,noheal+ar,boost+ar,respawn+ar,one+ar,oneteam+ar,floor+ar,floorcd+ar,load,enddraw+ar,duelcount+ar,duel+ar,outfriends+ar,latefriend+ar,latewatch+ar,outloud+ar,endduel+ar,endduellose+ar').split(',');
const LIST = argv.includes('--list'), PLATES = !argv.includes('--noplates'), RESULTS = !argv.includes('--noresults'), PICS = opt('pics', ''), TAG = opt('tag', 'now'), SCALE = 2;
let failed = 0, total = 0;

/** In the page: a made-up picture instead of the demo's own ground. Values are the ones measured outdoors: sky 176-200, sand about 190, a floor in the sun about 250. */
function ground(kind) {
  const d = 2, W = window.innerWidth * d, H = window.innerHeight * d, cv = document.createElement('canvas'); cv.width = W; cv.height = H;
  const g = cv.getContext('2d'); let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const grain = (n, a) => { const im = g.getImageData(0, 0, W, H), p = im.data; for (let i = 0; i < p.length; i += 4) { const v = (rnd() - 0.5) * n + (((i >> 2) % W >> 3) + (((i >> 2) / W | 0) >> 3) & 1 ? a : 0); p[i] += v; p[i + 1] += v; p[i + 2] += v; } g.putImageData(im, 0, 0); };
  if (kind === 'sky') { const l = g.createLinearGradient(0, 0, 0, H); l.addColorStop(0, '#b0b2b4'); l.addColorStop(1, '#c6c8ca'); g.fillStyle = l; g.fillRect(0, 0, W, H); for (let i = 0; i < 26; i++) { const x = rnd() * W, y = rnd() * H, r = (0.1 + 0.2 * rnd()) * W, c = g.createRadialGradient(x, y, 0, x, y, r); c.addColorStop(0, 'rgba(205,206,208,.35)'); c.addColorStop(1, 'rgba(205,206,208,0)'); g.fillStyle = c; g.fillRect(0, 0, W, H); } grain(4, 0); }
  else if (kind === 'sand') { g.fillStyle = '#c8bda6'; g.fillRect(0, 0, W, H); grain(26, 5); }
  else if (kind === 'floor') { g.fillStyle = '#fbfaf6'; g.fillRect(0, 0, W, H); g.fillStyle = '#eceae4'; for (let x = 0; x < W; x += 170) g.fillRect(x, 0, 4, H); for (let y = 0; y < H; y += 120) g.fillRect(0, y, W, 4); grain(4, 0); }
  else if (kind === 'brick') { g.fillStyle = '#d2cbc0'; g.fillRect(0, 0, W, H); for (let y = 0, r = 0; y < H; y += 22, r++) for (let x = r % 2 ? -30 : 0; x < W; x += 62) { const k = rnd() * 46 - 23; g.fillStyle = 'rgb(' + [168 + k, 92 + k * 0.7, 70 + k * 0.6].map(Math.round) + ')'; g.fillRect(x, y, 57, 17); } grain(18, 0); }
  else { const l = g.createRadialGradient(W * 0.7, H * 0.2, 0, W * 0.7, H * 0.2, W * 0.7); l.addColorStop(0, '#3a332a'); l.addColorStop(1, '#0d0e10'); g.fillStyle = l; g.fillRect(0, 0, W, H); grain(6, 0); }
  const bg = document.getElementById('dmBg'); if (!document.getElementById('sunCss')) { const st = document.createElement('style'); st.id = 'sunCss'; st.textContent = '#dmBg>*{display:none!important}'; document.head.appendChild(st); }
  bg.style.background = 'url(' + cv.toDataURL() + ') 0 0/100% 100%';
}
/** In the page: stop everything, so that three photographs show the same moment. */
function halt() {
  window.requestAnimationFrame = () => 0;
  for (const a of document.getAnimations()) { try { a.pause(); } catch (e) { /* done */ } }
  if (!window.__sun) {
    const st = document.createElement('style'); st.textContent = `
      html.ink #hud *, html.ink #ptr *, html.ink #toasts * { transition: none !important; color: var(--force) !important; text-shadow: none !important; filter: none !important; -webkit-text-stroke-width: 0 !important; }
      html.ink #hud .h-bk { display: none !important; }
      html.ink #hud .h-rl-fg, html.ink #hud .h-rg .h-pg, html.ink .rc-ring .on, html.ink #hud.ring0 .h-rl-bg { stroke: var(--force) !important; }
      html.ink #hud { --ln: var(--force) !important; }
      html.ink #hud .h-ads.is-on, html.ink #hud .h-gad, html.ink #hud .h-reload { --ln: var(--force) !important; }
      html.ink #hud .h-fill, html.ink #hud .h-tks i.is-on, html.ink #hud .h-target .h-bar i, html.ink #hud .h-boss .h-bar i, html.ink #hud .h-shb i, html.ink #hud .h-lives i.is-on::before, html.ink .rc-load i { background: var(--force) !important; }
      html.ink #hud .h-fill::after { display: none !important; }`;
    document.head.appendChild(st);
    // letters on a canvas (the radar's rim) have no colour of their own in the page: this pen takes the forced one and notes where it wrote
    const pen = CanvasRenderingContext2D.prototype, was = pen.fillText; window.__sun = { spots: [] };
    pen.fillText = function (t, x, y, w) { if (this.canvas.parentNode && this.canvas.parentNode.id === 'hudRadar') { window.__sun.spots.push([t, x, y]); if (window.__force) this.fillStyle = window.__force; } return w === undefined ? was.call(this, t, x, y) : was.call(this, t, x, y, w); };
  }
}
function ink(force) {
  const d = window.__demo, h = document.documentElement; window.__force = force; window.__sun.spots.length = 0;
  h.classList.toggle('ink', !!force); h.style.setProperty('--force', force || '#000');
  d.G.now += 0.04; d.Hud.update(0, d.G.now);
}
/** In the page: every element with letters of its own, every icon, ring and bar -> {name, x, y, w, h, need, why}. why: the reason it is not measured now, '' for all the rest. */
function things() {
  const d = window.__demo, out = [], hud = document.getElementById('hud').classList, up = hud.contains('aiming'), idle = ['dead', 'cd', 'boarding'].some((c) => hud.contains(c)),
    why = (n) => (up && n.closest('.h-btn:not(.h-ads), .h-slots, .h-sys') ? 'a button the thumb knows: it steps back while the scope is up' : idle && n.closest('.h-btn, .h-slots') ? 'a button that does nothing while I am out or waiting' : ''),
    back = (n) => up && !!n.closest('.h-side, .h-feed, .h-radar, .h-chips'), opacity = (n) => { let o = 1; for (; n && n.id !== 'stage'; n = n.parentElement) { const c = getComputedStyle(n); if (c.display === 'none' || c.visibility === 'hidden') return 0; o *= +c.opacity; } return o; };
  const path = (n) => { const id = n.id || (n.getAttribute('class') || n.tagName.toLowerCase()).split(' ')[0]; for (let p = n.parentElement; p && p.id !== 'hud' && p.id !== 'ptr' && p.id !== 'toasts'; p = p.parentElement) if (p.id || p.dataset.act) return (p.id || p.dataset.act) + ' ' + id; return id; };
  const add = (n, name, r, need, o, skip) => { if (r.width < 1.5 || r.height < 1.5 || r.right < 0 || r.bottom < 0 || r.left > innerWidth || r.top > innerHeight) return; out.push({ name, x: r.left, y: r.top, w: r.width, h: r.height, need: back(n) ? 3 : need, o: +o.toFixed(2), skip, why: why(n) }); };
  for (const n of document.querySelectorAll('#hud *, #ptr *, #toasts *')) {
    if (n.matches('.h-rl')) { const o = opacity(n), r = n.getBoundingClientRect(), x = r.left + r.width / 2, half = (name, a, b) => add(n, name, { left: a, top: r.top - 2, right: b, bottom: r.bottom + 2, width: b - a, height: r.height + 4 }, 3, o);      // half way: what is done on the right, what is left to do on the left
      if (o >= 0.05) { if (hud.contains('ring0')) half('reload ring, still to do', r.left - 2, x - 6); else half('reload ring, done', x + 6, r.right + 2); } continue; }
    if (n.closest('.h-fx') && !n.closest('.h-scope-rd')) continue;                 // flashes and edges of light: they say nothing in letters
    if (n.closest('svg') && n.tagName !== 'svg') continue;
    const o = opacity(n); if (o < 0.05) continue;
    const cs = getComputedStyle(n), own = [...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim());
    if (own) { const rg = document.createRange(); rg.selectNodeContents(n); const px = parseFloat(cs.fontSize), big = px >= 24 || (px >= 18.6 && +cs.fontWeight >= 680), r = rg.getBoundingClientRect(), q = n.getBoundingClientRect(); add(n, path(n) + ' "' + n.textContent.trim().slice(0, 14) + '"', { left: Math.max(r.left, q.left), top: r.top, right: Math.min(r.right, q.right), bottom: r.bottom, width: Math.min(r.right, q.right) - Math.max(r.left, q.left), height: r.height }, big ? 3 : 4.5, o); }
    else if (n.tagName === 'svg' && !n.classList.contains('h-rg') && !n.closest('.h-sprite') && !n.closest('.h-arc')) add(n, path(n) + ' icon', n.getBoundingClientRect(), 3, o);
    else if (n.matches('.h-btn, .h-sbtn')) { const c = n.querySelector('.h-cost'), q = c && c.getBoundingClientRect(); add(n, n.dataset.act + ' ring', n.getBoundingClientRect(), 3, o, q ? [q.left - 3, q.top - 3, q.right + 3, q.bottom + 3] : null); }      // the count stands on its ring
    else if (n.matches('.h-hpw, .h-tks, .h-target .h-bar, .h-boss .h-bar, .h-lives, .rc-load b')) add(n, path(n) + ' bar', n.getBoundingClientRect(), 3, o);
  }
  const cv = document.querySelector('#hudRadar canvas'), b = cv.getBoundingClientRect(), k = b.width / cv.width; if (b.width && opacity(cv) > 0.05) for (const [t, x, y] of window.__sun.spots) add(cv, 'radar "' + t + '"', { left: b.left + x * k - 6, top: b.top + y * k - 6, right: b.left + x * k + 6, bottom: b.top + y * k + 6, width: 12, height: 12 }, 4.5, opacity(cv));
  return out;
}
/** In the page: what else of the screen reaches into the round picture of a scope (its own read-outs, the plate of who is in the sights and one word belong there; the bar of a boss lies over the upper rim: it is the one in the sights). */
function inGlass() {
  const g = document.getElementById('hudScope'), r = parseFloat(getComputedStyle(g).getPropertyValue('--r')), x = innerWidth / 2, y = innerHeight / 2, out = [];
  for (const n of document.querySelectorAll('#hud .h-mid, #hud .h-side, #hud .h-pick, #hud .h-noheal, #hud .h-kl, #hud .h-radar, #hud .h-chip, #hud .h-vitals, #hud .h-ammo, #hud .h-btn, #hud .h-slot, #hud .h-sbtn, #ptr .p-it')) {
    const b = n.getBoundingClientRect(); if (!window.__demo.shown(n) || !b.width) continue;
    const dx = Math.max(b.left - x, 0, x - b.right), dy = Math.max(b.top - y, 0, y - b.bottom); if (Math.hypot(dx, dy) < r - 0.5) out.push(n.id || n.className);
  }
  return out;
}
/** In a page of its own: the three pictures -> the worst contrast of each thing. */
async function measure({ shots, list, scale }) {
  const read = async (b64) => { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); const im = await createImageBitmap(new Blob([u], { type: 'image/png' })); const c = new OffscreenCanvas(im.width, im.height), g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(im, 0, 0); return g.getImageData(0, 0, im.width, im.height); };
  const real = shots.real ? await read(shots.real) : window.__real, W = real.width, H = real.height; window.__real = real;
  if (shots.black) { const k = (await read(shots.black)).data, w = (await read(shots.white)).data, c = window.__cov = new Float32Array(W * H); for (let i = 0, j = 0; i < c.length; i++, j += 4) c[i] = (Math.abs(w[j] - k[j]) + Math.abs(w[j + 1] - k[j + 1]) + Math.abs(w[j + 2] - k[j + 2])) / 765; }
  const cov = window.__cov, lin = window.__lin || (window.__lin = Float32Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }));
  const lum = (i) => 0.2126 * lin[real.data[i * 4]] + 0.7152 * lin[real.data[i * 4 + 1]] + 0.0722 * lin[real.data[i * 4 + 2]];
  const reach = 1.25 * scale, far = Math.floor(reach), out = [];
  for (const t of list) {
    const x0 = Math.max(0, Math.floor(t.x * scale)), y0 = Math.max(0, Math.floor(t.y * scale)), x1 = Math.min(W, Math.ceil((t.x + t.w) * scale)), y1 = Math.min(H, Math.ceil((t.y + t.h) * scale));
    let top = 0; for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) top = Math.max(top, cov[y * W + x]);
    if (top < 0.2) { out.push({ ...t, c: null }); continue; }
    const step = Math.max(8, Math.round((t.h > t.w * 2 ? 1e4 : 10) * scale)), tall = t.h > t.w * 2 ? Math.round(10 * scale) : 1e4; let worst = 1e9, all = [0, 0, 0, 0];
    for (let cy = y0; cy < y1; cy += tall) for (let cx = x0; cx < x1; cx += step) {
      const ex = Math.min(x1, cx + step), ey = Math.min(y1, cy + tall); let n = 0, a = 0, m = 0, b = 0;
      for (let y = Math.max(0, cy - far); y < Math.min(H, ey + far); y++) for (let x = Math.max(0, cx - far); x < Math.min(W, ex + far); x++) {
        if (t.skip && x >= t.skip[0] * scale && x < t.skip[2] * scale && y >= t.skip[1] * scale && y < t.skip[3] * scale) continue;
        const i = y * W + x, c = cov[i], inside = x >= cx && x < ex && y >= cy && y < ey;
        if (c >= 0.86 * top) { if (inside) { a += lum(i); n++; } continue; }
        if (c > 0.03) continue;
        let near = false; for (let dy = -far; dy <= far && !near; dy++) for (let dx = -far; dx <= far; dx++) { if (dx * dx + dy * dy > reach * reach) continue; const X = x + dx, Y = y + dy; if (X >= cx && X < ex && Y >= cy && Y < ey && cov[Y * W + X] > 0.3 * top) { near = true; break; } }
        if (near) { b += lum(i); m++; }
      }
      all[0] += a; all[1] += n; all[2] += b; all[3] += m;
      if (n < 6 || m < 12) continue;
      const p = a / n, q = b / m, r = (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05); worst = Math.min(worst, r);
    }
    const p = all[0] / Math.max(1, all[1]), q = all[2] / Math.max(1, all[3]), mean = (Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05);
    out.push({ ...t, c: +(worst > 1e8 ? mean : worst).toFixed(2), mean: +mean.toFixed(2) });
  }
  return out;
}

/** The name over a bot's head and a friend's plate are drawn by the renderer: the real module over the same pictures, 3 to 35 m away. "Black" is the plate with its letters taken out of the atlas. */
async function plates(srv, browser, lab, judge) {
  await buildPage('demo/actors.demo.js', path.join(ROOT, '.tmp', 'sunplate.html'));
  const { ctx, page, errors } = await newPage(browser, { w: 806, h: 353, scale: SCALE });
  await page.goto(srv.url + '/.tmp/sunplate.html?test=1&pr=2', { timeout: 90000 }); await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
  const list = await page.evaluate(async () => {
    const d = window.__demo, { G, R } = d; await document.fonts.ready;
    window.requestAnimationFrame = () => 0; document.body.insertAdjacentHTML('afterbegin', '<div id="dmBg" style="position:fixed;inset:0"></div>');
    d.reset('team', 1); d.setWorld(true); document.body.style.background = 'none'; d.eye(0, 1.5, 0, 0, 0);
    const all = [['Rook', 2, 3, -0.6], ['Onyx', 2, 6, 0.9], ['Riley', 2, 14, 4.2], ['Brick', 2, 35, -9], ['Mara', 1, 10, -5]].map(([name, team, dist, x]) => d.add({ name, team, bot: 2, x, z: -dist, yaw: 180 }));
    const f = d.add({ name: 'Priya', team: 1, bot: 0, x: 7.4, z: -12, yaw: 180, acc: 4 });
    d.sim(0.6); for (const p of all) d.bus.emit('damage', { to: p.id, by: 'me', amt: 20, zone: 'body', mine: true, absorbed: 0 }); d.sim(0.45);
    const S = d.Actors.debug(), v = new R.THREE.Vector3();
    window.__ink = (on) => { const c = S.atlas.c2, im = c.getImageData(0, 0, 1024, 448); if (!window.__atlas) window.__atlas = new Uint8ClampedArray(im.data); im.data.set(window.__atlas); if (!on) for (let i = 0; i < im.data.length; i += 4) im.data[i] = 0; c.putImageData(im, 0, 0); S.atlas.tex.needsUpdate = true; d.render(); };
    return [...all, f].map((p) => { const a = S.byId.get(p.id), real = !p.bot; v.set(real ? a.mx : a.pt[6], real ? a.my : 2, real ? a.mz : a.pt[8]).project(R.camera); return { name: `plate ${p.name} ${Math.hypot(p.x, p.z).toFixed(0)} m`, x: (v.x * 0.5 + 0.5) * innerWidth - 80, y: (0.5 - v.y * 0.5) * innerHeight - 70, w: 160, h: 72, need: 4.5, o: 1 }; });
  });
  await drawn(page, lab, list, 'plates', judge);
  if (errors.length) { failed++; console.log('  FAIL page errors', errors); }
  await ctx.close();
}
/** The same for the numbers that jump off whoever I hit: on the Pro screen (the simple screen has none, SPEC 13.18). */
async function numbers(srv, browser, lab, judge) {
  await buildPage('demo/fx.demo.js', path.join(ROOT, '.tmp', 'sunfx.html'));
  const { ctx, page, errors } = await newPage(browser, { w: 806, h: 353, scale: SCALE });
  await page.goto(srv.url + '/.tmp/sunfx.html?test=1&pr=2', { timeout: 90000 }); await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
  const list = await page.evaluate(() => {
    const { R, bus, reset, place, addPlayer, tick, render } = window.__fx, hits = [[6, 11, false, false], [14, 118, true, false], [26, 70, false, false], [40, 140, true, true]];
    window.requestAnimationFrame = () => 0; document.body.insertAdjacentHTML('afterbegin', '<div id="dmBg" style="position:fixed;inset:0"></div>');
    reset({ ar: true }); window.__fx.G.cfg.controls = 'pro'; place(-30, 0, 90, 0); document.body.style.background = 'none'; document.getElementById('stage').style.background = 'transparent';
    for (const n of document.querySelectorAll('#stage canvas, #stage img, #stage div')) if (n.id !== 'gl') n.style.display = 'none';
    const ps = hits.map(([d, dmg, head, kill], i) => { const p = addPlayer('n' + i, -30 + d, (i - 1.5) * (0.5 + d * 0.16), 270, 0); bus.emit('hitconfirm', { to: p.id, zone: head ? 'head' : 'body', dmg, kill, head }); return p; });
    tick(0.2);
    const m = R.world.children.find((o) => o.name === 'fx-numbers'), tex = m.material.uniforms.uMap.value, c = tex.image.getContext('2d'), was = c.getImageData(0, 0, tex.image.width, tex.image.height).data, v = new R.THREE.Vector3();
    window.__ink = (on) => { const im = c.getImageData(0, 0, tex.image.width, tex.image.height); im.data.set(was); if (!on) for (let i = 0; i < im.data.length; i += 4) im.data[i] = 0; c.putImageData(im, 0, 0); tex.needsUpdate = true; render(); };
    return ps.map((p, i) => { v.set(p.x, 1.9, p.z).project(R.camera); return { name: `hit number ${hits[i][1]} ${hits[i][0]} m`, x: (v.x * 0.5 + 0.5) * innerWidth - 20, y: (0.5 - v.y * 0.5) * innerHeight - 90, w: i ? 110 : 160, h: 110, need: 4.5, o: 1 }; });
  });
  await drawn(page, lab, list, 'numbers', judge);
  if (errors.length) { failed++; console.log('  FAIL page errors', errors); }
  await ctx.close();
}
/** The results lie on the dimmed picture: their heading, the line under it and the awards have no plate. */
async function results(srv, browser, lab, judge, leave) {
  await buildPage('demo/screens.demo.js', path.join(ROOT, '.tmp', 'sunend.html'));
  for (const [w, h] of [...SIZES, [430, 740]]) for (const step of ['end-win', 'end-draw', 'end-lose']) {
    const { ctx, page, errors } = await newPage(browser, { w, h, scale: SCALE });
    await page.goto(srv.url + '/.tmp/sunend.html?test=1'); await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    await page.evaluate((s) => window.__step(s), step); await sleep(700);
    const list = await page.evaluate(() => {
      window.requestAnimationFrame = () => 0; for (const a of document.getAnimations()) { try { a.finish(); } catch (e) { a.pause(); } }
      const st = document.createElement('style'); st.textContent = `#stage { background: none !important; } #stage > :not(#screens, #dmBg) { display: none !important; } #dmBg { position: absolute; inset: 0; display: block !important; } html.ink .sc-end-head *, html.ink .sc-end-awards * { transition: none !important; color: var(--force) !important; text-shadow: none !important; }`; document.head.append(st);
      document.getElementById('stage').insertAdjacentHTML('afterbegin', '<div id="dmBg"></div>');
      window.__ink = (c) => { document.documentElement.classList.toggle('ink', !!c); document.documentElement.style.setProperty('--force', c || '#000'); };
      const out = []; for (const n of document.querySelectorAll('.sc-end-head *, .sc-end-awards *')) { if (![...n.childNodes].some((c) => c.nodeType === 3 && c.textContent.trim()) || !n.offsetWidth) continue; const rg = document.createRange(); rg.selectNodeContents(n); const r = rg.getBoundingClientRect(), cs = getComputedStyle(n), px = parseFloat(cs.fontSize); out.push({ name: (n.id || n.className || n.tagName).split(' ')[0] + ' "' + n.textContent.trim().slice(0, 14) + '"', x: r.left, y: r.top, w: r.width, h: Math.min(r.bottom, innerHeight - 60) - r.top, need: px >= 24 || (px >= 18.6 && +cs.fontWeight >= 680) ? 3 : 4.5, o: 1 }); }
      return out.filter((t) => t.h > 4);
    });
    const shot = async (c) => { await page.evaluate((x) => window.__ink(x), c); return (await page.screenshot({ animations: 'allow' })).toString('base64'); };
    await page.evaluate(ground, GROUNDS[0]); const black = await shot('#000'), white = await shot('#fff');
    for (const [i, g] of GROUNDS.entries()) {
      await page.evaluate(ground, g); const real = await shot(null); if (PICS) fs.writeFileSync(path.join(PICS, `${TAG}-${w}x${h}-${step}-${g}.png`), Buffer.from(real, 'base64'));
      for (const t of await lab.evaluate(measure, { shots: i ? { real } : { real, black, white }, list, scale: SCALE })) { if (t.c === null) { if (!i) leave('nothing bright found in it', step, t); } else judge(`${w}x${h} ${step} ${t.name}`, t, g); }
    }
    if (errors.length) { failed++; console.log('  FAIL page errors', errors); }
    await ctx.close();
  }
}
async function drawn(page, lab, list, name, judge) {
  const shot = async (on) => { await page.evaluate((x) => window.__ink(x), on); return (await page.screenshot({ animations: 'allow' })).toString('base64'); };
  await page.evaluate(ground, 'dark'); const black = await shot(false), white = await shot(true);
  for (const [i, g] of GROUNDS.entries()) {
    await page.evaluate(ground, g); const real = await shot(true);
    if (PICS) fs.writeFileSync(path.join(PICS, `${TAG}-806x353-${name}-${g}.png`), Buffer.from(real, 'base64'));
    for (const t of await lab.evaluate(measure, { shots: i ? { real } : { real, black, white }, list, scale: SCALE })) if (t.c === null) { failed++; console.log('  FAIL no letters found: ' + t.name); } else judge(t.name, t, g);
  }
}

(async () => {
  await buildPage('demo/hud.demo.js', path.join(ROOT, '.tmp', 'sun.html'));
  if (PICS) fs.mkdirSync(PICS, { recursive: true });
  const srv = await startServer(0), browser = await launch(), lab = await (await browser.newContext()).newPage(); await lab.goto(srv.url + '/SPEC.md').catch(() => {});
  const worst = new Map(), judge = (key, t, g) => { total++; const was = worst.get(key); if (!was || t.c / t.need < was.c / was.need) worst.set(key, { ...t, g }); if (t.c < t.need) failed++; };
  const left = new Map(), leave = (why, step, t) => { if (!left.has(why)) left.set(why, new Map()); const m = left.get(why), k = t.name.replace(/ ".*"$/, ''); if (!m.has(k)) m.set(k, new Set()); m.get(k).add(step); };
  if (PLATES) { await plates(srv, browser, lab, judge); await numbers(srv, browser, lab, judge); }
  if (RESULTS) await results(srv, browser, lab, judge, leave);
  for (const [w, h] of SIZES) for (const step of STEPS) {
    if (!step) continue;
    const { ctx, page, errors } = await newPage(browser, { w, h, scale: SCALE });
    await page.goto(srv.url + '/.tmp/sun.html?test=1'); await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    // the glass of a 14 Pro Max: in a browser tab the page starts right of the camera cut-out by itself; from the home screen it has all of it and the safe areas
    await page.evaluate((s) => window.__step(s), step + (w === 932 ? '+sa' : '')); await sleep(420);
    if (step.startsWith('outloud')) await page.waitForFunction(() => { const n = document.getElementById('hudSay'); return n.classList.contains('is-loud') && +getComputedStyle(n).opacity > 0.99; }, null, { timeout: 6000 }).catch(() => { failed++; console.log('  FAIL the loud line never came'); });
    if (step === 'sunnews') await page.waitForFunction(() => +getComputedStyle(document.getElementById('hudBanner')).opacity > 0.99, null, { timeout: 6000 }).catch(() => {});      // a run of tags is said when the word OUT has gone
    await page.evaluate((on) => document.getElementById('hud').classList.toggle('ring0', on), step.startsWith('sunreload0'));
    await page.evaluate(halt); await page.evaluate(ink, null);
    const shot = async () => (await page.screenshot({ animations: 'allow' })).toString('base64');
    await page.evaluate(ground, GROUNDS[0]); await page.evaluate(ink, '#000'); const black = await shot(); await page.evaluate(ink, '#fff'); const white = await shot(); await page.evaluate(ink, null);
    const all = await page.evaluate(things), list = all.filter((t) => !t.why); for (const t of all) if (t.why) leave(t.why, step, t);
    if (await page.evaluate(() => document.getElementById('hud').classList.contains('scoped'))) for (const n of await page.evaluate(inGlass)) { failed++; total++; console.log(`  FAIL ${w}x${h} ${step} stands in the glass of the scope: ${n}`); }
    for (const [i, g] of GROUNDS.entries()) {
      await page.evaluate(ground, g); await page.evaluate(ink, null); await sleep(30); const real = await shot();
      if (PICS) fs.writeFileSync(path.join(PICS, `${TAG}-${w}x${h}-${step}-${g}.png`), Buffer.from(real, 'base64'));
      for (const t of await lab.evaluate(measure, { shots: i ? { real } : { real, black, white }, list, scale: SCALE })) {
        if (t.c === null) { if (!i) leave('nothing bright found in it', step, t); } else judge(`${w}x${h} ${step} ${t.name}`, t, g);
      }
    }
    if (errors.length) { failed++; console.log('  FAIL page errors', errors); }
    await ctx.close();
  }
  const rows = [...worst].sort((a, b) => a[1].c / a[1].need - b[1].c / b[1].need);
  for (const [k, t] of rows) if (LIST || t.c < t.need) console.log(`  ${t.c < t.need ? 'FAIL' : 'ok  '} ${k}  ${t.c.toFixed(2)} : 1 on ${t.g} (needs ${t.need}${t.o < 1 ? ', shown at ' + t.o : ''})`);
  console.log('\nleft out:\n  flashes, edges of light, the lines of a scope and the crosshair: they say nothing in letters (the dot has its own check, test/unit/crosshair.test.mjs)');
  for (const [why, m] of left) console.log(`  ${why}: ${[...m].map(([k, s]) => k + ' (' + [...s].join(', ') + ')').join('; ')}`);
  await browser.close(); await srv.close();
  console.log(`\nletters in the sun: ${total - failed} of ${total} readable; ${rows.filter((r) => r[1].c < r[1].need).length} of ${rows.length} things too faint somewhere`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
