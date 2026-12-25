// The real page as a phone has it: the home-screen app (manifest, icons, service worker, hint) and coming back after a
// call, another app, a lost 3D context, a turned phone. Needs dist/ (node build.cjs).
//   node test/e2e/app.cjs [--only install,worker,hint,warm,back]
const http = require('http'), fs = require('fs'), path = require('path');
const { launch, newPage, sleep } = require('../../tools/browser.cjs');
const { ROOT } = require('../../tools/serve.cjs');
const DIST = path.join(ROOT, 'dist'), SHOTS = path.join(ROOT, 'shots');
const args = process.argv.slice(2), only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let failed = 0, total = 0, group = '';
function check(name, ok, detail) { total++; if (!ok) { failed++; console.log(`  FAIL [${group}] ${name}${detail !== undefined ? '  -> ' + JSON.stringify(detail).slice(0, 600) : ''}`); } }
async function until(page, fn, arg, ms = 8000) { try { await page.waitForFunction(fn, arg, { timeout: ms, polling: 50 }); return true; } catch (e) { return false; } }

/** dist/ under /prism/, as on the real host. site.over: name -> changed bytes; site.slow: ms before the page answers; site.down: no network. */
function serve() {
  const site = { over: {}, slow: 0, down: false, got: [] };
  const srv = http.createServer(async (q, r) => {
    const u = new URL(q.url, 'http://x'), name = u.pathname.replace(/^\/prism\//, '') || 'index.html';
    site.got.push(name); if (site.down) { q.socket.destroy(); return; }
    if (site.slow && name === 'index.html') await sleep(site.slow);
    const data = site.over[name] || (/^[\w.-]+$/.test(name) && fs.existsSync(path.join(DIST, name)) ? fs.readFileSync(path.join(DIST, name)) : null);
    if (!data || !u.pathname.startsWith('/prism/')) { r.writeHead(404); r.end(); return; }
    r.writeHead(200, { 'content-type': TYPE[path.extname(name)] || 'application/octet-stream', 'cache-control': 'max-age=600' }); r.end(data);   // GitHub Pages lets browsers keep pages for ten minutes
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(Object.assign(site, { url: 'http://127.0.0.1:' + srv.address().port + '/prism/', close: () => new Promise((d) => { srv.closeAllConnections(); srv.close(d); }) }))));
}
const phone = () => { setInterval(() => { if (window.__quiet) return; const e = new Event('deviceorientation'); e.alpha = 180; e.beta = 0; e.gamma = -88; e.absolute = false; window.dispatchEvent(e); }, 16); };
const hide = (page, on) => page.evaluate((h) => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => h }); Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') }); document.dispatchEvent(new Event('visibilitychange')); }, on);
const G = {};

G.install = async (b, site) => {
  const { ctx, page, errors } = await newPage(b); await page.goto(site.url); await until(page, () => window.__pt && window.__pt.ready, null, 30000);
  const cdp = await ctx.newCDPSession(page), m = await cdp.send('Page.getAppManifest'), why = await cdp.send('Page.getInstallabilityErrors');
  const j = JSON.parse(m.data || '{}');
  check('the browser reads the manifest without a complaint and could install the game', !m.errors.length && !why.installabilityErrors.filter((e) => e.errorId !== 'in-incognito').length, [m.errors, why]);
  check('full screen, landscape, relative paths', j.display === 'fullscreen' && j.orientation === 'landscape' && j.start_url === './' && j.scope === './' && j.icons.every((i) => !/^(\/|http)/.test(i.src)), j);
  const size = await page.evaluate(async (l) => Promise.all(l.map(async (s) => { const i = new Image(); i.src = s; await i.decode(); return [s, i.naturalWidth, i.naturalHeight]; })), [...j.icons.map((i) => i.src), document0]);
  check('every icon is there in its size', size.every(([s, w, h]) => w === h && (s === document0 ? w === 180 : s.includes(String(w)))), size);
  const head = await page.evaluate(() => [...document.querySelectorAll('link[rel=apple-touch-icon],link[rel=manifest],meta[name^=apple-mobile]')].map((e) => e.outerHTML));
  check('iPhone: icon, title and status bar are named', head.length === 5 && head.some((h) => /black-translucent/.test(h)), head);
  check('no page errors', !errors.length, errors);
};
const document0 = 'apple-touch-icon.png';

G.worker = async (b, site) => {
  const first = await newPage(b), { ctx, page, errors } = first;
  await page.goto(site.url + '?test=1'); await until(page, () => window.__pt && window.__pt.ready, null, 30000); await sleep(3800);
  check('?test=1: no worker', (await page.evaluate(() => navigator.serviceWorker.getRegistrations().then((r) => r.length))) === 0);
  await page.goto(site.url); check('the worker comes up after the page has settled', await until(page, () => navigator.serviceWorker.controller, null, 20000));
  const kept = () => page.evaluate(async () => { const out = {}; for (const n of await caches.keys()) out[n] = (await (await caches.open(n)).keys()).map((r) => r.url); return out; });
  const k = await kept(), own = Object.keys(k).find((n) => n !== 'prism-libs-1' && n !== 'prism-packs');
  check('kept: the game\'s own files, and libraries by name, nothing else', k[own].length === 6 + fs.readdirSync(DIST).filter((f) => /^(audio|sfx|stage|trooper|pics)-pack\.js$/.test(f)).length && k[own].every((u) => u.startsWith(site.url)) && (k['prism-libs-1'] || []).every((u) => /^https:\/\/(cdnjs\.cloudflare|fonts\.g|cdn\.jsdelivr|storage\.googleapis)/.test(u)), k);
  const packs = (k['prism-packs'] || []).map((u) => /gun-(\w+)\.js\?sum=/.exec(u)).map((m) => m && m[1]).sort();
  check('kept: the weapons a new player carries and the grenade, not all of them', ['hands', 'pulse', 'nade'].every((x) => packs.includes(x)) && packs.length <= 5 && packs.every(Boolean), packs);
  // the yard: never fetched ahead, kept from its first use on, by its content
  check('the menus do not ask for the yard, and the worker did not fetch it ahead', !site.got.includes('range-pack.js') && !(k['prism-packs'] || []).some((u) => /range-pack/.test(u)), site.got.filter((n) => /range/.test(n)));
  const yard = () => page.evaluate(() => fetch('range-pack.js').then((r) => r.arrayBuffer()).then((x) => x.byteLength, () => 0));
  const y1 = await yard(); await sleep(400); const y2 = await yard(), n1 = site.got.filter((n) => n.split('?')[0] === 'range-pack.js').length;
  check('the yard is kept after its first use and not fetched again', y1 > 1e6 && y2 === y1 && n1 === 1, [y1, y2, n1]);
  // real cover (src/room): never part of the installed app, and the player's download is not thrown away by a new version
  check('the worker did not fetch the network of real cover', !site.got.some((n) => /^room-/.test(n)), site.got.filter((n) => /^room-/.test(n)));
  await page.evaluate(async () => { const c = await caches.open('prismroom-1'); await c.put('room-gpu-net-1.bin?v=abc', new Response('model')); await c.put('room-notice.txt', new Response('licences')); });
  // a new version is on the site although the browser may keep the old page for ten minutes
  site.over['index.html'] = Buffer.from(fs.readFileSync(path.join(DIST, 'index.html'), 'utf8').replace('<title>Prism Tag</title>', '<title>Prism Tag 2</title>'));
  await page.goto(site.url); check('a new version arrives on the very next visit', (await page.title()) === 'Prism Tag 2', await page.title());
  const asked = site.got.length;
  site.over['sw.js'] = Buffer.from(fs.readFileSync(path.join(DIST, 'sw.js'), 'utf8').replace(own.slice(6), 'nextversion1'));
  await page.goto(site.url);
  check('a new worker takes over and clears the old copy away', await until(page, async () => { const n = await caches.keys(); return n.includes('prism-nextversion1') && n.filter((x) => x !== 'prism-libs-1' && x !== 'prism-packs' && x !== 'prismroom-1').length === 1; }, null, 20000), await kept());
const after = (await kept())['prism-packs'].map((u) => /gun-(\w+)\.js\?sum=/.exec(u)).filter(Boolean).map((m) => m[1]).sort(), again = site.got.slice(asked).filter((n) => /gun-/.test(n));
  check('a new version keeps the weapons and does not fetch them again', String(after) === String(packs) && !again.length, { after, again });
  check('... and keeps the network of real cover', (await page.evaluate(async () => { const r = await (await caches.open('prismroom-1')).match('room-gpu-net-1.bin?v=abc'); return r ? r.text() : ''; })) === 'model');
  site.slow = 9000; let t0 = Date.now(); await page.goto(site.url, { waitUntil: 'commit' }); const slow = Date.now() - t0;
  check('a crawling network: the stored copy after 3 s', slow > 2500 && slow < 6500, slow); site.slow = 0;
  site.down = true; t0 = Date.now(); await page.goto(site.url); const up = await until(page, () => window.__pt && window.__pt.frames > 0 && document.querySelector('#screens button'), null, 20000);
  check('no network at all: the game still opens', up && (await page.title()) === 'Prism Tag 2', Date.now() - t0);
  check('... and the yard with it', (await yard()) === y1);
  check('... and the page with the licences of what real cover brought', (await page.evaluate(() => fetch('room-notice.txt').then((r) => r.text(), () => ''))) === 'licences');
  const c = await page.evaluate(() => fetch('someone.json').then(() => 'answered', () => 'left alone')); check('anything else is not answered for', c === 'left alone', c);
  site.down = false; site.over = {};
  check('no page errors', !errors.length, errors);
};

G.hint = async (b, site) => {
  for (const kind of ['share', 'prompt']) {
    const { page, errors } = await newPage(b);
    if (kind === 'share') await page.addInitScript((ua) => { Object.defineProperty(navigator, 'userAgent', { get: () => ua }); }, IPHONE);
    await page.goto(site.url); await until(page, () => window.__pt && window.__pt.ready, null, 30000);
    if (kind === 'prompt') await page.evaluate(() => { const e = new Event('beforeinstallprompt'); e.prompt = () => { window.__asked = (window.__asked || 0) + 1; }; window.dispatchEvent(e); });
    const none = await page.evaluate(() => !document.querySelector('.app-hint')); check(kind + ': nothing before a match was played', none);
    const inPlay = await page.evaluate(async () => { const { G, bus } = window.__pt, go = (to) => { const from = G.phase; G.phase = to; bus.emit('phase', { from, to }); }; const out = []; go('play'); const real = G.now; G.now = real; await new Promise((r) => setTimeout(r, 300)); out.push(!!document.querySelector('.app-hint')); Object.defineProperty(G, 'now', { configurable: true, get: () => real + 60, set() { } }); go('end'); await new Promise((r) => setTimeout(r, 1500)); out.push(!!document.querySelector('.app-hint')); go('home'); return out; });
    check(kind + ': never in play or over the results', !inPlay[0] && !inPlay[1], inPlay);
    check(kind + ': one line back on the first page', await until(page, () => document.querySelector('.app-hint'), null, 12000)); await sleep(400);
    await page.screenshot({ path: path.join(SHOTS, 'hint-' + kind + '.png') });
    const box = await page.evaluate(() => { const r = document.querySelector('.app-hint').getBoundingClientRect(); return { inside: r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight, small: [...document.querySelectorAll('.app-hint button')].filter((x) => x.offsetHeight < 44).length, text: document.querySelector('.app-hint p').textContent }; });
    check(kind + ': fits, its buttons are easy to hit', box.inside && !box.small, box);
    await page.click(kind === 'prompt' ? '.app-yes' : '.app-no');
    check(kind + ': gone after the tap', (await page.evaluate(() => !document.querySelector('.app-hint'))) && (kind === 'share' || (await page.evaluate(() => window.__asked)) === 1));
    await page.reload(); await until(page, () => window.__pt && window.__pt.ready, null, 30000); await sleep(6800);
    check(kind + ': never again', await page.evaluate(() => !document.querySelector('.app-hint')));
    check(kind + ': no page errors', !errors.length, errors); await page.close();
  }
};

/** Shaders and pictures are on the chip before the match: a tap on play builds next to nothing, play itself nothing. */
G.warm = async (b, site) => {
  const { page, errors } = await newPage(b); await page.addInitScript(phone);
  await page.goto(site.url); await until(page, () => window.__pt && window.__pt.ready, null, 30000);
  const count = () => page.evaluate(() => window.__pt.mods.Engine.stats().programs);
  check('the lobby gets everything ready by itself', await until(page, () => { const w = window, s = w.__pt.mods.Engine.stats(); w.__still = s.warming === 0 ? (w.__still || 0) + 1 : 0; return w.__still > 50; }, null, 60000));
  const n0 = await count();
  await page.evaluate(() => { window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 3, botLevel: 1, mins: 5 }); });
  await until(page, () => window.__pt.G.phase === 'play', null, 40000); await sleep(300); const n1 = await count();
  check('a match brings at most eight new shaders, all built during the countdown (its opponents are loaded with the first match)', n0 > 20 && n1 - n0 <= 8, [n0, n1]);
  await page.mouse.move(717, 281); await page.mouse.down(); await sleep(1500); await page.mouse.up(); await sleep(500);
  const n2 = await count(); check('the first shots build none', n2 === n1, [n1, n2]);
  check('no page errors', !errors.length, errors);
};

/** The phone takes the 3D view away (another app, a call) and gives it back: the weapon is lit as before, in both worlds. */
G.regained = async (b, site) => {
  for (const world of ['ar', 'sim']) {
    const { page, errors } = await newPage(b); await page.addInitScript(phone);
    await page.goto(site.url); await until(page, () => window.__pt && window.__pt.ready, null, 30000);
    await page.evaluate((world) => { window.__pt.mods.Flow.practice({ mode: 'ffa', world, botCount: 1, botLevel: 0, mins: 5 }); }, world);
    // the light of the weapon alone, on a black ground
    const gun = () => page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => {
      const { ctx, mods, G } = window.__pt, R = ctx.R, r = R.renderer, was = r.getClearAlpha(), hue = r.getClearColor(new window.THREE.Color()); R.world.visible = false; r.setClearColor(0x000000, 0); mods.Engine.render(0.016, G.now);
      const g = r.getContext(), w = g.drawingBufferWidth, h = g.drawingBufferHeight, px = new Uint8Array(w * h * 4); g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px); R.world.visible = true; r.setClearColor(hue, was);
      let n = 0, sum = 0; for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 200) { n++; sum += px[i] + px[i + 1] + px[i + 2]; } ok({ part: +(n / w / h).toFixed(3), light: +(sum / 3 / Math.max(1, n)).toFixed(1) }); })));
    const still = () => until(page, () => { const w = window, p = w.__pt.G.phase === 'play' && w.__pt.mods.Viewmodel._dbg.probe(); w.__calm = p && p.real ? (w.__calm || 0) + 1 : 0; return w.__calm > 5; }, null, 90000);
    const near = (p, q) => p.part > 0.02 && q.part > 0.8 * p.part && Math.abs(q.light / p.light - 1) < 0.12;
    check(world + ': the weapon is in the hands', await still()); let a = await gun(); for (let i = 0; i < 20; i++) { await sleep(700); const q = await gun(), same = near(a, q) && Math.abs(q.light / a.light - 1) < 0.02; a = q; if (same) break; }
    await page.evaluate(() => { window.__lose = window.__pt.ctx.R.renderer.getContext().getExtension('WEBGL_lose_context'); window.__lose.loseContext(); }); await sleep(600);
    await page.evaluate(() => { window.__calm = 0; window.__lose.restoreContext(); }); await sleep(1500);
    check(world + ': ... and again once the 3D view is back', await still()); let z = await gun(); for (let i = 0; i < 20 && !near(a, z); i++) { await sleep(700); z = await gun(); }      // its pictures are unpacked once more
    check(world + ': it is as bright as before', near(a, z), [a, z]);
    check(world + ': no page errors', !errors.length, errors); await page.close();
  }
  // in the menu: a picture of a weapon asked for while the view is away, or while the weapon's own pictures are unpacked again, waits
  const { page, errors } = await newPage(b);
  await page.addInitScript(() => { const make = window.createImageBitmap.bind(window); window.createImageBitmap = async (...a) => { if (window.__slow) await new Promise((r) => setTimeout(r, 900)); return make(...a); }; });
  await page.goto(site.url); await until(page, () => window.__pt && window.__pt.ready, null, 30000);
  const pic = (skin) => page.evaluate((skin) => new Promise((ok) => { setTimeout(() => ok('no answer'), 40000); window.__pt.mods.Viewmodel.picture('scatter', skin, (cv) => { let n = 0; if (cv) { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; for (let i = 3; i < d.length; i += 4) if (d[i] > 200) n++; } ok(n); }, { w: 320, h: 140 }); }), skin);
  const whole = await pic('stock'); await page.evaluate(() => { window.__slow = true; window.__lose = window.__pt.ctx.R.renderer.getContext().getExtension('WEBGL_lose_context'); window.__lose.loseContext(); }); await sleep(300);
  const skins = await page.evaluate(() => window.__pt.C.SKINS.map((s) => s.id).filter((s) => s !== 'stock').slice(0, 2)), away = pic(skins[0]); await sleep(500); await page.evaluate(() => window.__lose.restoreContext()); await sleep(200); const early = await pic(skins[1]), late = await away;
  check('menu: weapon pictures asked for while the 3D view is away, or just back, are whole', whole > 2000 && [late, early].every((n) => Math.abs(n / whole - 1) < 0.1), [whole, late, early]);
  check('menu: no page errors', !errors.length, errors); await page.close();
};

G.back = async (b, site) => {
  const { page, errors } = await newPage(b); await page.addInitScript(phone);
  await page.addInitScript(() => { window.__locks = []; Object.defineProperty(navigator, 'wakeLock', { configurable: true, value: { request: async () => { if (document.hidden) throw new DOMException('hidden', 'NotAllowedError'); const l = new EventTarget(); l.release = async () => { l.gone = true; l.dispatchEvent(new Event('release')); }; window.__locks.push(l); return l; } } }); });
  await page.goto(site.url); await until(page, () => window.__pt && window.__pt.ready, null, 30000);
  await page.evaluate(() => { window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 2, botLevel: 1, mins: 5 }); });
  check('a practice match starts', await until(page, () => window.__pt.G.phase === 'play', null, 40000)); await sleep(1000);
  const st = () => page.evaluate(() => { const { G, mods } = window.__pt; return { phase: G.phase, paused: !!G.paused, cam: G.pose.camera, aim: G.pose.ok, frames: window.__pt.frames, locks: window.__locks.filter((l) => !l.gone).length, calls: mods.Engine.stats().calls, view: [window.__pt.View.w, window.__pt.View.h], err: window.__pt.errors.length }; });
  const a = await st(); check('camera, aim and wake lock are on', a.cam && a.aim && a.locks === 1, a);
  await hide(page, true); await page.evaluate(() => { window.__locks.forEach((l) => l.release()); window.__quiet = true; });
  const waits = await until(page, () => window.__pt.G.paused, null, 4000); await sleep(1500);
  check('a call: a match alone waits', waits, await st());
  await hide(page, false); await page.evaluate(() => { window.__quiet = false; }); await sleep(900);
  const c = await st(); check('back: still in the match, paused, camera and aim on, the screen kept awake again', c.phase === 'play' && c.paused && c.cam && c.aim && c.locks === 1, c);
  await page.evaluate(() => window.__pt.mods.Flow.pause(false)); await sleep(500); const f0 = (await st()).frames; await sleep(700);
  check('... and play goes on with a tap', !(await st()).paused && (await st()).frames > f0);
  // the phone takes the 3D view away
  await page.evaluate(() => { const gl = document.getElementById('gl'), g = gl.getContext('webgl2') || gl.getContext('webgl'); window.__lose = g.getExtension('WEBGL_lose_context'); window.__lose.loseContext(); }); await sleep(600);
  const lost = await st(); check('3D context lost: the game runs on', lost.phase === 'play' && lost.frames > f0 && !lost.err, lost);
  await page.evaluate(() => window.__lose.restoreContext()); await sleep(2500);
  const r = await st(); check('... and draws again once it is back', r.calls > 3 && !r.err, r);
  await until(page, () => window.__pt.mods.Engine.stats().warming === 0, null, 30000);       // nothing is drawn while the shaders are built again
  const lit = await page.evaluate(() => new Promise((ok) => requestAnimationFrame(() => { window.__pt.mods.Engine.render(0.016, window.__pt.G.now); const gl = document.getElementById('gl'), g = gl.getContext('webgl2') || gl.getContext('webgl'), w = gl.width, h = gl.height, px = new Uint8Array(w * h * 4); g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px); let n = 0; for (let i = 3; i < px.length; i += 4) if (px[i] > 200) n++; ok(n / (w * h)); })));
  check('... the blaster is in the picture', lit > 0.03, lit);
  await page.screenshot({ path: path.join(SHOTS, 'back-restored.png') });
  // the phone is turned and turned back; the screen is split
  await page.setViewportSize({ width: 390, height: 844 }); await page.evaluate(() => window.dispatchEvent(new Event('orientationchange'))); await sleep(1300);
  const p = await st(); check('held upright: the stage stays landscape', p.view[0] === 844 && p.view[1] === 390, p);
  await page.setViewportSize({ width: 600, height: 390 }); await sleep(1300);
  const h = await st(); check('split screen: the stage follows', h.view[0] === 600 && h.view[1] === 390, h);
  await page.setViewportSize({ width: 844, height: 390 }); await sleep(1300);
  check('and back', (await st()).view[0] === 844 && !errors.length && !(await st()).err, [await st(), errors]);
};

(async () => {
  fs.mkdirSync(SHOTS, { recursive: true }); const b = await launch();
  for (const name of Object.keys(G)) {
    if (only && !only.includes(name)) continue;
    group = name; const was = [total, failed], site = await serve(), t0 = Date.now();
    try { await G[name](b, site); } catch (e) { check('ran to the end', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
    for (const c of b.contexts()) await c.close(); await site.close();
    console.log(`${name}: ${total - was[0] - (failed - was[1])}/${total - was[0]} passed (${((Date.now() - t0) / 1000).toFixed(1)} s)`);
  }
  await b.close(); console.log(`${total} checks, ${failed} failed`); process.exit(failed ? 1 : 0);
})();
