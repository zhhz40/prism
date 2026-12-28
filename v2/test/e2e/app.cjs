// The real page as a phone has it: the home-screen app (manifest, icons, service worker, hint) and coming back after a
// call, another app, a lost 3D context, a turned phone. Needs dist/ (node build.cjs).
//   node test/e2e/app.cjs [--only install,worker,hint,move,warm,grow,beats,every,back]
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
    if (process.env.KIND && process.env.KIND !== kind) continue;       // KIND=share, KIND=prompt: a slow machine does them one at a time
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
    if (kind === 'share') {
      await page.reload(); await until(page, () => window.__pt && window.__pt.ready, null, 30000);
      check('share: still there on the next visit, until it is closed for good', await until(page, () => document.querySelector('.app-hint'), null, 12000));
    }
    await page.click(kind === 'prompt' ? '.app-yes' : '.app-no');
    check(kind + ': gone after the tap', (await page.evaluate(() => !document.querySelector('.app-hint'))) && (kind === 'share' || (await page.evaluate(() => window.__asked)) === 1));
    await page.reload(); await until(page, () => window.__pt && window.__pt.ready, null, 30000); await sleep(6800);
    check(kind + ': never again', await page.evaluate(() => !document.querySelector('.app-hint')));
    check(kind + ': no page errors', !errors.length, errors); await page.close();
  }
};

/** An iPhone, from a browser tab to the Home Screen: the icon's address carries the player's progress, once and only into an empty place. navigator.standalone and
 *  the empty context stand in for the icon; that a real iPhone takes the address into the icon is for a real iPhone to show. */
const moving = async (b, site, part) => {
  const CHROME = IPHONE.replace('Version/26.0', 'CriOS/143.0.7499.92'), shape = (over) => ({ name: 'Nova', xp: 60000, cash: 9419, earned: 31000, spent: 21881, own: { 'b:forge': true }, slots: ['forge', 'spark'], perks: { starter: true }, codes: { 'made-up': true }, stats: { matches: 30 }, econ: 9, pid: 'browserpid', cfg: { arSafety: true, lefty: true }, ...over });
  const open = async (o = {}) => {
    const n = await newPage(b, o); if (o.sa) await (await n.ctx.newCDPSession(n.page)).send('Emulation.setSafeAreaInsetsOverride', { insets: o.sa });
    await n.page.addInitScript(([ua, app, p]) => { Object.defineProperty(navigator, 'userAgent', { get: () => ua }); Object.defineProperty(navigator, 'standalone', { get: () => app }); window.__said = []; document.addEventListener('DOMContentLoaded', () => new MutationObserver((l) => { for (const m of l) for (const x of m.addedNodes) window.__said.push(x.textContent); }).observe(document.getElementById('toasts'), { childList: true, subtree: true })); if (p && !localStorage.getItem('prismtag2:profile')) localStorage.setItem('prismtag2:profile', JSON.stringify(p)); }, [o.ua || IPHONE, !!o.app, o.profile || null]);
    await n.page.goto(o.url || site.url); await until(n.page, () => window.__pt && window.__pt.ready, null, 30000); return n;
  };
  const links = (page) => page.evaluate(() => [...document.querySelectorAll('link[rel=manifest]')].map((l) => l.getAttribute('href')));
  const startOf = async (page) => { const l = await links(page); return l.length === 1 && l[0].startsWith('data:') ? JSON.parse(decodeURIComponent(l[0].split(',').slice(1).join(','))).start_url : ''; };
  const have = (page) => page.evaluate(() => { const p = window.__pt.G.profile; return { xp: p.xp, cash: p.cash, own: !!p.own['b:forge'], paid: !!p.perks.starter, code: !!p.codes['made-up'], pid: p.pid, lefty: p.cfg.lefty, saved: JSON.parse(localStorage.getItem('prismtag2:profile')).cash, at: location.href, name: p.name }; });

  if (part === 1) {
    const tab = await open({ profile: shape() }), start = await startOf(tab.page), m = await (await tab.ctx.newCDPSession(tab.page)).send('Page.getAppManifest'), j = JSON.parse(m.data || '{}');
    check('one manifest, written by the game, read by the browser without a complaint', start.startsWith(site.url + '#my=') && !m.errors.length && j.scope === site.url && j.display === 'fullscreen' && j.icons.every((i) => i.src.startsWith(site.url)), [start.slice(0, 80), m.errors]);
    check('the page itself keeps a clean address', tab.page.url() === site.url, tab.page.url());
    check('a line on the first page without a match in this visit', await until(tab.page, () => document.querySelector('.app-hint[data-kind=share]'), null, 9000));

    const app = await open({ app: true, url: start }), a = await have(app.page);
    check('opened from the Home Screen: level, cash, weapons, what was paid for, redeemed codes and settings are there and saved', a.xp === 60000 && a.cash === 9419 && a.own && a.paid && a.code && a.lefty && a.saved === 9419 && a.name === 'Nova', a);
    check('... under an id of its own, the address clean at once', a.pid !== 'browserpid' && a.pid.length > 5 && a.at === site.url, a);
    check('... and the game says so', await until(app.page, () => /Your progress is here: level \d+ and 9,419 cash/.test(window.__said.join('|')), null, 6000), await app.page.evaluate(() => window.__said));
    await sleep(3600); check('... without any line about the Home Screen', await app.page.evaluate(() => !document.querySelector('.app-hint')));
    check('an app from the Home Screen has the file of the site as its manifest', (await links(app.page)).join() === 'manifest.webmanifest', await links(app.page));
    await app.page.evaluate(() => { const { G, ctx } = window.__pt; G.profile.cash = 777; G.profile.xp += 500; ctx.Store.set('profile', G.profile); });
    await app.page.goto('about:blank'); await app.page.goto(start); await until(app.page, () => window.__pt && window.__pt.ready, null, 30000); const a2 = await have(app.page);
    check('every later start has the same address and changes nothing', a2.cash === 777 && a2.xp === 60500 && a2.at === site.url, a2); await app.ctx.close();

    const other = await open({ url: start }), o = await have(other.page);
    check('the same address in a browser tab: nothing is taken, the address is clean', o.xp === 0 && !o.paid && o.at === site.url, o); await other.ctx.close();

    // the address did not make it: by hand
    await tab.page.click('#btnSettings'); check('Settings close the line', await tab.page.evaluate(() => !document.querySelector('.app-hint'))); await tab.page.click('#cfgTab-more'); await tab.page.click('#btnMove');
    const code = await tab.page.inputValue('#mvCode'); check('Settings: a code to copy', /^PT1[\w-]{300,}$/.test(code), code.length);
    const says = (page) => page.evaluate(() => [...document.querySelectorAll('.sc-m-move .sc-p, .sc-m-move .sc-hint')].filter((n) => n.offsetWidth).map((n) => n.textContent)); let words = await says(tab.page);
    check('... and beside it, before anything is copied, that it is for the player alone', words.some((t) => /^Keep this code to yourself/.test(t) && t.length < 70), words); check('... the icon brings everything along, and the page says so', words.some((t) => /Your progress goes along/.test(t)), words);
    const empty = await open({ app: true, url: start.slice(0, -40) });
    check('an address that was cut off: nothing is taken, the address is clean', (await have(empty.page)).xp === 0 && (await have(empty.page)).at === site.url);
    check('... and one line offers the way by hand', await until(empty.page, () => document.querySelector('.app-hint[data-kind=bring]'), null, 9000)); await empty.page.click('.app-yes');
    await empty.page.fill('#mvIn', code.slice(0, 500)); await empty.page.click('#mvUse'); check('a piece of a code is refused in words', /whole code/.test(await empty.page.textContent('#mvSay')) && (await have(empty.page)).xp === 0);
    await empty.page.fill('#mvIn', 'My code: ' + code); await empty.page.click('#mvUse'); await until(empty.page, () => window.__pt && window.__pt.ready && window.__pt.G.profile.xp > 0, null, 30000);
    const e = await have(empty.page); check('the whole code brings everything', e.xp === 60000 && e.cash === 9419 && e.paid && e.lefty && e.saved === 9419, e);
    await empty.page.evaluate(() => { const { G, ctx } = window.__pt; G.profile.xp += 100; ctx.Store.set('profile', G.profile); }); await empty.page.click('#btnSettings'); await empty.page.click('#cfgTab-more'); await empty.page.click('#btnMove');
    check('once there is progress here, there is no field for a code any more', await empty.page.evaluate(() => !document.querySelector('#mvIn') && !!document.querySelector('#mvCode'))); await empty.ctx.close();
    const t = await have(tab.page); check('the browser has lost nothing', t.xp === 60000 && t.cash === 9419 && t.pid === 'browserpid', t); await tab.page.click('.sc-x');

    // a player with more redeemed codes than an address holds: the icon carries nothing, and the page does not say that it does
    const codes = {}; for (let i = 0; i < 700; i++) codes['made-up-serial-' + i] = true;
    const rich = await open({ profile: shape({ codes }) }); check('too much for an address: the icon opens the plain game', (await startOf(rich.page)) === site.url, await startOf(rich.page));
    await rich.page.click('#btnSettings'); await rich.page.click('#cfgTab-more'); await rich.page.click('#btnMove'); words = await says(rich.page);
    check('... the page shows the way with the code and no other', words.some((t) => /Copy this code/.test(t)) && !words.some((t) => /goes along|tap Share|starts from nothing/.test(t)) && await rich.page.evaluate(() => !document.querySelector('#mvHow')), words);
    const all = await rich.page.inputValue('#mvCode'); check('... and the code is whole', all.length > 16000, all.length); await rich.ctx.close();

    // played on in this visit: the browser has read the manifest already, so a fresh page is needed
    await tab.page.evaluate(() => { const { G, ctx, bus } = window.__pt; G.profile.xp += 4000; ctx.Store.set('profile', G.profile); const go = (to) => { const from = G.phase; G.phase = to; bus.emit('phase', { from, to }); }; go('end'); go('home'); });
    check('played on: the line offers to show how', await until(tab.page, () => document.querySelector('.app-hint .app-yes'), null, 9000)); await tab.page.click('.app-hint .app-yes');
    check('... on a fresh page it says what to tap', await until(tab.page, () => { const p = document.querySelector('.app-hint p'); return window.__pt && window.__pt.ready && p && /Add to Home Screen/.test(p.textContent); }, null, 30000));
    const late = await open({ app: true, url: await startOf(tab.page) }); check('... and the icon has the newest state', (await have(late.page)).xp === 64000, await have(late.page)); await late.ctx.close();
    await tab.page.click('.app-no'); await tab.page.reload(); await sleep(6000); check('closed for good', await tab.page.evaluate(() => !document.querySelector('.app-hint'))); await tab.ctx.close();
    check('no page errors', !tab.errors.length, tab.errors); return;
  }
  const day = await open({ profile: shape() }); await until(day.page, () => document.querySelector('.app-hint'), null, 9000); await day.page.click('#dailyClaim');
  check('cash that came in on the first page counts too: the line changes over', await until(day.page, () => document.querySelector('.app-hint .app-yes'), null, 4000)); await day.ctx.close();
  const guest = await open({ profile: shape(), url: site.url + '#ABCD' }); await sleep(4500); check('a player who came with an invitation is left alone, and keeps the invitation', await guest.page.evaluate(() => !document.querySelector('.app-hint') && location.hash === '#ABCD')); await guest.ctx.close();
  const fresh = await open({ url: site.url + '#ABCD' }), clean = await startOf(fresh.page); check('somebody new with an invitation: an icon made here opens the game, not the old invitation, and carries nothing', clean === site.url && fresh.page.url() === site.url + '#ABCD', [clean, fresh.page.url()]); await fresh.ctx.close();
  const gift = await open({ url: site.url + '?code=ABCD-EFGH' }), plain = await startOf(gift.page); check('somebody new with a gift link: an icon made here opens the game, not the gift again', plain === site.url, [plain, gift.page.url()]); await gift.ctx.close();
  for (const [w, h, ua, sa, name] of [[806, 353, CHROME, null, 'Chrome'], [932, 430, IPHONE, { left: 59, right: 59, bottom: 21, top: 0 }, 'app size'], [667, 375, IPHONE, null, 'small'], [568, 320, IPHONE, null, 'tiny'], [430, 740, IPHONE, null, 'upright']]) {
    const n = await open({ w, h, ua, sa, profile: shape() }); await until(n.page, () => document.querySelector('.app-hint'), null, 9000); await sleep(500);
    await n.page.screenshot({ path: path.join(SHOTS, 'hint-' + w + 'x' + h + '.png') });
    const r = await n.page.evaluate(() => { const c = document.querySelector('.app-hint'); if (!c) return null; const a = c.getBoundingClientRect(), hit = (e) => { const q = e.getBoundingClientRect(); return q.width && q.left < a.right - 1 && q.right > a.left + 1 && q.top < a.bottom - 1 && q.bottom > a.top + 1; };
      return { in: a.left >= 0 && a.right <= innerWidth && a.top >= 0 && a.bottom <= innerHeight, over: [...document.querySelectorAll('.sc-home button, .sc-home input, .sc-title, .sc-promise, .st-plate')].filter(hit).map((e) => e.id || e.className), box: [a.left, a.top, a.width, a.height].map(Math.round), low: [...c.querySelectorAll('.app-no')].filter((x) => x.offsetHeight < 44).length, text: c.textContent }; });
    check(name + ' ' + w + 'x' + h + ': inside, over nothing that is read or tapped', r && r.in && !r.over.length && !r.low, r);
    check(name + ': the words for this browser', r && /next to the address/.test(r.text) === (ua === CHROME), r && r.text); await n.ctx.close();
  }
};
G.move = (b, site) => moving(b, site, 1);
/** ... and the line that offers it, for every kind of visitor and on five screens (its own part: a run has 110 s). */
G.line = (b, site) => moving(b, site, 2);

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
  // the quality ladder, told to the parts as the Engine tells it: what a step wears was made ready before the match
  const seen = []; for (const q of [0, 1, 0]) { await page.evaluate((q) => { const c = window.__pt.ctx; c.R.quality = q; c.bus.emit('quality', { level: q }); }, q); await sleep(900); seen.push(await count()); }
  check('nor does a step of the quality ladder, down or up', seen.every((n) => n === n2), [n2, seen]);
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

/** Alone, the bots start where the last match left them (SPEC 6.3.1): kept on this phone, per skill picked and world. */
G.grow = async (b, site) => {
  const { page, errors } = await newPage(b); await page.addInitScript(phone); await page.goto(site.url); await until(page, () => window.__pt && window.__pt.ready, null, 30000);
  const play = async (level) => { await page.evaluate((botLevel) => { window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'sim', botCount: 1, botLevel, mins: 5 }); }, level); await until(page, () => window.__pt.G.phase === 'play', null, 40000); return page.evaluate(() => window.__pt.mods.Host.H.form && window.__pt.mods.Host.H.form.q); };
  const end = async (q) => { await page.evaluate((v) => { const H = window.__pt.mods.Host.H; if (v) H.form.q = v; H.endsAt = H.now; }, q); await until(page, () => window.__pt.G.phase === 'end', null, 20000); return page.evaluate(() => window.__pt.ctx.Store.get('form', null)); };
  const near = (x, y) => Math.abs(x - y) < 0.02;
  check('the first match starts at the skill picked', (await play(2)) === 2); let kept = await end(2.6); check('its end is kept', kept && near(kept.sim2, 0.6), kept);
  const q = await play(2); check('the next one starts most of the way there', near(q, 2.48), q); await end(1.5); check('another skill starts afresh', near(await play(3), 3)); kept = await end(0); check('each skill for itself', near(kept.sim2, -0.5) && 'sim3' in kept, kept);
  await page.evaluate(() => { const S = window.__pt.ctx.Store; S.set('form', 'junk'); }); check('junk is nothing', near(await play(2), 2));
  // a match of his own nobody else is in is the same thing (alone(), SPEC 6.3.1)
  await page.goto(site.url + (site.url.includes('?') ? '&' : '?') + 'local'); await until(page, () => window.__pt && window.__pt.ready, null, 30000);
  const own = async (then) => { await page.evaluate(async () => { const { Flow, Host } = window.__pt.mods; await Flow.host({ mode: 'ffa', world: 'sim', mins: 5, lives: 0 }); Host.addBot(2); }); await sleep(300); await page.evaluate(() => window.__pt.mods.Flow.start()); await until(page, () => window.__pt.G.phase === 'play', null, 40000); return then ? page.evaluate(() => window.__pt.mods.Host.H.form.q) : null; };
  check('a match of his own with bots alone follows him too', near(await own(true), 2)); kept = await end(2.6); check('and is kept in the same place', kept && near(kept.sim2, 0.6), kept); check('no page errors', !errors.length, errors); await page.close();
};

/** The built game on a clock of its own: the animation frames are handed out by the test, so a screen of 120 and a browser that holds the page at 30 are what they are, however slow this machine is. What three.js would draw is counted, not drawn; a look at the clock takes 2 us, or whoever waits for it waits for ever. */
const ownClock = () => {
  const now = performance.now.bind(performance), raf = window.requestAnimationFrame.bind(window); let T = 0, at = 0, own = false, q = [];
  performance.now = () => (own ? (T += 0.002) : now()); window.requestAnimationFrame = (f) => (own ? q.push(f) : raf((t) => { if (own) q.push(f); else f(t); }));
  window.__clock = { take() { T = at = now(); own = true; }, async run(ms, most, each) { for (let i = 0; i < most; i++) { at += ms; T = Math.max(T, at); const l = q; q = []; for (const f of l) f(at); if (each(i)) return i + 1; if (i % 40 === 0) await new Promise((k) => setTimeout(k, 0)); } return -1; } };
};
G.beats = async (b, site) => {
  const { page, errors } = await newPage(b, { touch: false }); await page.addInitScript(phone); await page.addInitScript(ownClock); await page.goto(site.url); await until(page, () => window.__pt && window.__pt.ready, null, 30000); await until(page, () => window.__pt.mods.Engine.stats().warming === 0, null, 60000);
  const r = await page.evaluate(async () => {
    const { G, mods, bus } = window.__pt, { Engine, Flow } = mods, R = Engine.R, r = R.renderer, C = window.__clock, out = {}, B = 1000 / 60; let pics = 0, copies = 0, shots = false, last = 0, twice = 0, missed = 0, before = 0;
    r.render = (scene) => { if (scene === R.scene) pics++; }; r.copyFramebufferToTexture = () => { copies++; }; R.chip = 'high'; C.take();
    // one stretch of beats; every one of them has to be a picture, one and not two. -> what was seen while a trial ran and while none did
    const go = async (ms, secs, stop) => { const o = { beats: 0, trials: 0, long: 0, inTrial: [0, 0], else: [0, 0], ratio: [9, 0], held: false }; let was = false, on = 0;
      await C.run(ms, Math.round(secs * 1000 / ms), () => { const s = Engine.stats(), p = pics - before, c = copies; before = pics; copies = 0; o.beats++; if (G.phase !== 'home' && p !== 1) { if (p) twice++; else missed++; } if (G.self) { const me = mods.Host.H && mods.Host.H.players && mods.Host.H.players.get(G.meId); if (me) me.hp = 100; if (shots && G.now - last > 0.4) { last = G.now; bus.emit('shot', { by: G.meId, mine: true, w: 'pulse', o: [0, 1.4, 0], d: [0, 0, -1], len: 5, pellet: 0, hit: null }); } }
        const k = s.trial ? o.inTrial : o.else; k[0]++; if (c) k[1]++; if (s.trial) { if (!was) { o.trials++; on = 0; o.at = [+(o.beats * ms / 1000).toFixed(1), !!(G.self && G.self.alive)]; } on += ms; o.long = Math.max(o.long, on); o.ratio[0] = Math.min(o.ratio[0], s.pixelRatio); } else o.ratio[1] = Math.max(o.ratio[1], s.pixelRatio); was = s.trial; o.held = s.held; return stop && stop(s, o); }); return o; };
    const match = async () => { Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 0, mins: 9 }); await go(B, 8, () => G.phase === 'countdown'); const c = await go(B, 20, () => G.phase === 'play'); return [G.phase, c.beats]; };
    out.first = await match(); out.free = await go(B, 3); shots = true; await go(B, 2); out.held = await go(2 * B, 12, (s, o) => o.trials && !s.trial && o.beats > 200); out.fight = await go(2 * B, 75);
    shots = false; out.calm = await go(2 * B, 60, (s, o) => o.trials && !s.trial); out.fast = await go(1000 / 120, 4); await go(B, 3); Flow.leave(); await go(B, 2, () => G.phase === 'home'); await go(B, 1);
    shots = true; out.second = await match(); await go(B, 3); out.again = await go(2 * B, 12, (s, o) => o.trials && !s.trial); return { ...out, twice, missed };
  });
  const say = JSON.stringify(r); check('the 3-2-1, a screen of 60, one of 120 and a page held at 30, in a fight and out of it, a match and the next one: every beat is one picture', r.missed === 0 && r.twice === 0 && r.first[0] === 'play' && r.first[1] > 60 && r.fast.beats === 480, say);
  check('held at 30: a trial shorter than a second, with fewer pixels and without the last touch; then it is known, and all pixels are back', r.held.trials === 1 && r.held.long < 1000 && r.held.held && r.held.ratio[0] < 0.7 * r.held.ratio[1] && r.held.inTrial[1] === 0 && r.free.else[1] > 100, r.held);
  check('while he shoots there is no other one, and as soon as he has been left alone for a while there is', r.fight.trials === 0 && r.calm.trials === 1, [r.fight, r.calm]);
  check('the next match is a new one for the ladder: the first question may be asked in the middle of a fight again', r.second[0] === 'play' && r.again.trials === 1, [r.second, r.again]); check('no page errors', !errors.length, errors); await page.close();
};

/** The game never limits the frames (SPEC 14.13): the pictures the graphics chip is given are counted against the animation frames the browser hands out: in the menu
 *  (its pages where a page covers the whole glass, and the scene behind it is not drawn), in the 3-2-1, in play, while the phone is worked hard. */
G.every = async (b, site) => {
  const { page, errors, ctx } = await newPage(b); await page.addInitScript(phone); await page.goto(site.url); await until(page, () => window.__pt && window.__pt.ready, null, 30000);
  /** From now for ms, or until the phase is another one. */
  const count = (ms, while_ = '') => page.evaluate(([time, ph]) => new Promise((ok) => {
    const { G, mods } = window.__pt, R = mods.Engine.R, r = R.renderer, was = r.render, from = window.__pt.frames; let pics = 0, beats = 0; r.render = function (scene, cam) { if (scene === R.scene) pics++; return was.call(this, scene, cam); };
    const end = performance.now() + time, go = () => { if (performance.now() > end || (ph && G.phase !== ph)) { delete r.render; if (r.render !== was) r.render = was; ok([beats, G.still ? window.__pt.frames - from : pics]); return; } beats++; requestAnimationFrame(go); }; requestAnimationFrame(go);
  }), [ms, while_]);
  const all = ([beats, pics]) => beats > 2 && Math.abs(beats - pics) <= 1;
  await until(page, () => window.__pt.mods.Engine.stats().warming === 0, null, 30000); const menu = await count(2500); check('the menu: every frame is drawn', all(menu), menu);
  // the whole 3-2-1; a machine that hands out fewer than eight beats in it has measured nothing: once more
  let count3; for (let go = 0; go < 3; go++) { await page.evaluate(() => { window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 3, botLevel: 1, mins: 5 }); }); await until(page, () => window.__pt.G.phase === 'countdown', null, 20000); count3 = await count(9000, 'countdown'); if (count3[0] >= 8 || go > 1) break; await page.evaluate(() => window.__pt.mods.Flow.leave()); await until(page, () => window.__pt.G.phase === 'home', null, 20000); }
  check('the 3-2-1, from the first beat to the last: every frame is drawn', count3[0] >= 8 && all(count3), count3);
  await until(page, () => window.__pt.G.phase === 'play', null, 40000); const play = await count(5000); check('in play: every frame is drawn', all(play), play);
  const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 3 }); const slow = await count(6000); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 }); check('on a phone that cannot keep up: every frame is drawn', all(slow), slow);
  // with nobody there who throws a shadow the shadow map rests: the same picture as with one far below the floor who does
  await page.goto(site.url + '?q=2'); await until(page, () => window.__pt && window.__pt.ready, null, 30000); await page.evaluate(() => { window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 0, mins: 5 }); }); await until(page, () => window.__pt.G.phase === 'play', null, 40000); await sleep(600);
  const rest = await page.evaluate(() => {
    const E = window.__pt.mods.Engine, R = E.R, T = R.THREE, g = R.renderer.getContext(), w = g.drawingBufferWidth, h = g.drawingBufferHeight, now = window.__pt.G.now;
    const shot = () => { E.render(0, now); const p = new Uint8Array(w * h * 4); g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, p); return p; }; R.scene.traverse((o) => { if (o.isMesh && o.castShadow) o.visible = false; }); shot(); shot();
    const bare = shot(), off = [R.renderer.shadowMap.autoUpdate], far = new T.Mesh(new T.BoxGeometry(1, 1, 1), new T.MeshBasicMaterial()); far.castShadow = true; far.position.set(0, -900, 0); far.updateMatrixWorld(); R.scene.add(far); shot();
    const full = shot(), on = [R.renderer.shadowMap.autoUpdate]; R.scene.remove(far); let most = 0; for (let i = 0; i < full.length; i++) most = Math.max(most, Math.abs(full[i] - bare[i])); return { off, on, most };
  });
  check('nobody throws a shadow: the shadow map rests, the picture is the same', String(rest.off) === 'false' && String(rest.on) === 'true' && rest.most <= 2, rest); check('no page errors', !errors.length, errors); await page.close();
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
