// The armoury in the built game, end to end (SPEC 14): what the shop shows is what is tried, carried, switched, aimed,
// heard and drawn. Real touches on a phone-sized screen over a camera picture of a room.
//   node test/e2e/armoury.cjs [--only shop,cross,switch,scope,blade] [--shots]     (build first; --shots writes shots/final/)
const path = require('path'), fs = require('fs');
const { chromium } = require('playwright');
const { ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { newPage, sleep } = require('../../tools/browser.cjs');
const { fakePhone, helpers, clipFile, ARGS } = require('../../tools/artest.cjs');

const argv = process.argv.slice(2), only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1].split(',') : null, SHOTS = argv.includes('--shots');
const want = (p) => !only || only.includes(p), OUT = path.join(ROOT, 'shots', 'final'), W = 844, H = 390;
let bad = 0, n = 0;
const check = (name, ok, got) => { n++; if (!ok) bad++; console.log((ok ? '  ok  ' : '  FAIL') + ' ' + name + (ok && got === undefined ? '' : '  ' + JSON.stringify(got === undefined ? null : got))); };

async function open(browser, srv, profile) {
  const p = await newPage(browser, { w: W, h: H, touch: true, scale: SHOTS ? 2 : 1 }), page = p.page;
  await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 });
  const cdp = await p.ctx.newCDPSession(page);
  await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SHOTS ? 2 : 1, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await page.goto(srv.url + '/dist/index.html?test=1&seed=16');
  await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 30000 });
  await page.evaluate(helpers);
  await page.evaluate((o) => {
    const pt = window.__pt, pr = pt.G.profile, log = window.__log = [];
    for (const e of ['swap', 'swing', 'shot', 'reload', 'inspect', 'tryout']) pt.bus.on(e, (d) => { if (!d || d.mine !== false && (d.mine || e === 'tryout' || e === 'inspect')) log.push({ e, w: d && d.w, id: d && d.id, on: d && d.on, heavy: d && d.heavy, draw: d && d.draw }); });
    pr.own = pr.own || {}; for (const w of o.own || []) pr.own['b:' + w] = true;
    if (o.slots) pr.slots = o.slots; if (o.cash != null) pr.cash = o.cash;
  }, profile || {});
  const ev = (fn, a) => page.evaluate(fn, a);
  const g = { ...p, page, ev,
    until: (fn, a, ms = 8000) => page.waitForFunction(fn, a, { timeout: ms }).then(() => true, () => false),
    tap: async (sel) => { const b = await page.locator(sel).first().boundingBox(); if (!b) return false; await page.touchscreen.tap(b.x + b.width / 2, b.y + b.height / 2); return true; },
    at: async (sel) => { const b = await page.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; },
    touch: (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y], i) => ({ x, y, id: i + 1 })) }),
    log: () => ev(() => window.__log.splice(0)),
    heard: () => ev(() => { const by = { ...window.__pt.mods.Sound.lab.state().stats.by }, was = window.__by || {}; window.__by = by; return Object.keys(by).filter((k) => by[k] > (was[k] || 0)); }),
    self: () => ev(() => { const s = window.__pt.G.self; return { w: s.weapon, lv: s.zoomLv, zoom: +s.zoom.toFixed(2), ads: +s.ads.toFixed(2), alive: s.alive, ammo: s.ammo[s.weapon] }; }),
    shot: async (name) => { if (SHOTS) await page.screenshot({ path: path.join(OUT, name + '.png') }); } };
  return g;
}
const play = async (g, set) => {
  await g.page.touchscreen.tap(W / 2, 6);                          // a player has touched the menu: from then on the recordings load
  await g.ev((set) => window.__pt.mods.Flow.practice(set), { mode: 'ffa', world: 'ar', botCount: 1, botLevel: 1, mins: 5, space: 'room', ...set });
  await g.until(() => window.__pt.G.phase === 'play', null, 40000); await sleep(1500);
  await g.ev(() => { const pt = window.__pt, h = pt.mods.Host.H, me = h.players.get(pt.G.meId); Object.defineProperty(me, 'hp', { get: () => 100, set() {}, configurable: true }); });   // nothing here is about being tagged, and a page that stands still for a second must not let a bot win
};

const parts = {
  async shop(browser, srv) {
    const g = await open(browser, srv, { cash: 999999 });
    await g.tap('#btnShop'); await g.until(() => !!document.querySelector('.sh-gcard')); await g.until(() => document.querySelectorAll('.sh-gcard .is-real canvas').length >= 1, null, 20000); await sleep(1200);
    const fams = await g.ev(() => [...document.querySelectorAll('#shopFams [data-v]')].map((b) => b.dataset.v)), seen = {};
    for (const f of fams) {
      await g.ev((f) => document.querySelector(`#shopFams [data-v="${f}"]`).click(), f);
      await g.until(() => { const c = document.querySelectorAll('.sh-gcard'); return c.length && document.querySelectorAll('.sh-gcard .is-real canvas').length === c.length; }, null, 20000); await sleep(150);
      Object.assign(seen, await g.ev(() => Object.fromEntries([...document.querySelectorAll('.sh-gcard')].map((c) => { const cv = c.querySelector('.is-real canvas'); let ink = 0; if (cv) { const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; for (let i = 3; i < d.length; i += 16) if (d[i] > 40) ink++; ink /= d.length / 16; } return [c.id.replace('shopItem-b-', ''), +ink.toFixed(3)]; }))));
      await g.shot('shop-armoury-' + f);
    }
    const all = await g.ev(() => window.__pt.C.WEAPON_IDS);
    check('the shop shows every blaster and the blade with a picture of its 3D model', all.every((w) => seen[w] > 0.02), seen);
    await g.ev(() => document.querySelector('#shopFams [data-v="sniper"]').click()); await g.tap('#shopItem-b-skylark'); await g.until(() => !!document.querySelector('#shopGun .is-real canvas'), null, 15000); await sleep(600); await g.shot('shop-blaster-page');
    await g.log(); await g.tap('#shopTry');
    check('Try it opens the range with that blaster, not owned, and the blade beside it', await g.until(() => window.__pt.G.phase === 'play', null, 30000) && await g.ev(() => { const G = window.__pt.G; return G.tryOut === 'skylark' && G.self.weapon === 'skylark' && G.self.blade === 'edge' && !G.profile.own['b:skylark']; }), await g.self());
    await sleep(900); await g.shot('try-out-skylark');
    const pics = await g.ev(() => new Promise((r) => { let done = false; window.__pt.mods.Viewmodel.picture('wasp', 'stock', () => { done = true; r('drawn in play'); }); setTimeout(() => done || r('waits'), 1500); }));
    check('no picture is drawn while a match is played', pics === 'waits', pics);
    const cash = await g.ev(() => window.__pt.G.profile.cash);
    await g.ev(() => window.__pt.mods.Flow.leave());
    check('leaving comes back to the page of that blaster, nothing earned', await g.until(() => !!document.getElementById('shopGun') && /Skylark/.test(document.getElementById('shopGun').textContent)) && await g.ev((c) => window.__pt.G.tryOut === null && window.__pt.G.profile.cash === c, cash));
    const lg = (await g.log()).filter((x) => x.e === 'tryout'); check('tryout is told on and off', lg.length === 2 && lg[0].on === true && lg[1].on === false && lg[1].id === 'skylark', lg);
    await g.ev(() => document.querySelector('.sc-m-shop .sc-x').click()); await sleep(100);
    await g.ev(() => { window.__pt.mods.Client.tryOut('edge'); }); await g.until(() => window.__pt.G.phase === 'play', null, 30000); await sleep(500);
    check('the blade can be tried too', (await g.self()).w === 'edge', await g.self());
    await g.ev(() => window.__pt.mods.Flow.leave()); await g.until(() => !!document.getElementById('shopGun'));
    check('and its page has no Fire rate or clip of a blaster and no errors', (await g.ev(() => /Edge/.test(document.getElementById('shopGun').textContent))) && !g.errors.length, g.errors); await sleep(1200); await g.shot('shop-blade-page');
    await g.ctx.close();
  },

  async cross(browser, srv) {
    const g = await open(browser, srv, {});
    const dot = await g.ev(() => JSON.stringify(window.__pt.G.cfg.cross));
    await g.tap('#btnSettings'); await g.until(() => !!document.getElementById('btnCross')); await g.ev(() => { document.getElementById('btnCross').scrollIntoView(); document.getElementById('btnCross').click(); }); await g.until(() => !!document.getElementById('crView')); await sleep(500);
    /* the painted crosshair: its pixels against the bare scene, cut to the marks */
    const read = () => g.ev(() => { const c = document.getElementById('crView'), k = c.width / c.clientWidth, x = Math.round(c.width * 0.75), y = Math.round(c.height * 0.52), r = Math.round(20 * k), d = c.getContext('2d').getImageData(x - r, y - r, 2 * r, 2 * r).data; let x0 = 1e9, x1 = -1; for (let i = 0; i < d.length; i += 4) { const px = (i / 4) % (2 * r); if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); } } return +((x1 - x0 + 1) / k).toFixed(1); });
    const hud = () => g.ev(() => { const c = document.querySelector('.h-cross canvas') || document.querySelector('#hudCross canvas'), k = c.width / c.getBoundingClientRect().width, d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let x0 = 1e9, x1 = -1; for (let i = 0; i < d.length; i += 4) { const px = (i / 4) % c.width; if (d[i] > 200 && d[i + 1] > 200 && d[i + 2] > 200 && d[i + 3] > 200) { x0 = Math.min(x0, px); x1 = Math.max(x1, px); } } return +((x1 - x0 + 1) / k).toFixed(1); });
    const dotPage = await read(); await g.shot('crosshair-page-dot');
    await g.ev(() => document.getElementById('crPreset2').click()); await g.ev(() => { const m = document.getElementById('cr-move'); if (m && window.__pt.G.cfg.cross.move) m.click(); }); await sleep(300);
    const openPage = await read(); await g.shot('crosshair-page-open-cross');
    const code = await g.ev(() => document.getElementById('crCode').value || document.getElementById('crCode').placeholder);
    await g.ev(() => { document.querySelectorAll('.sc-x').forEach((b) => b.click()); }); await play(g);
    const openHud = await hud(); await g.shot('crosshair-open-cross-in-play');
    check('the crosshair made in Settings is the one in play, the same size', Math.abs(openHud - openPage) <= 1 && openPage > 12, { page: openPage, play: openHud, code });
    await g.ev((d) => { window.__pt.G.cfg.cross = JSON.parse(d) || window.__pt.G.cfg.cross; }, dot); await sleep(300);
    const dotHud = await hud(); check('and so is the white dot a new player has', Math.abs(dotHud - dotPage) <= 1 && dotPage >= 3 && dotPage <= 8, { page: dotPage, play: dotHud, cfg: dot });
    check('no page errors', !g.errors.length, g.errors); await g.ctx.close();
  },

  async switch(browser, srv) {
    for (const layout of ['simple', 'pro']) {
      const g = await open(browser, srv, { own: ['pulse', 'hush', 'monsoon'], slots: ['pulse', 'hush'] }), t = layout + ': ';
      await g.ev((l) => { window.__pt.G.cfg.controls = l; window.__pt.bus.emit('cfg', { key: 'controls' }); }, layout); await play(g);
      check(t + 'the recordings of what the hands do are there soon', await g.until((ids) => { const E = window.__pt.mods.Sound.lab.engine(); return !!E && ids.every((id) => E.bank[id] && E.bank[id][0].rec); }, ['cloth', 'grip', 'slide_fwd', 'mag_out', 'mag_in', 'draw_blade'], 30000)); await g.log(); await g.heard();
      const icons = await g.ev(() => [0, 1, 2].map((i) => { const b = document.querySelector(`[data-act="slot:${i}"]`), u = b.querySelector('use'), r = b.getBoundingClientRect(); return { u: u && (u.getAttribute('href') || u.getAttribute('xlink:href')), w: Math.round(r.width), h: Math.round(r.height), r: Math.round(innerWidth - r.right) }; }));
      check(t + 'three places with the picture of what is carried, big enough for a thumb, off the edge', icons.map((i) => i.u).join() === '#hi-pulse,#hi-hush,#hi-edge' && icons.every((i) => i.w >= 34 && i.h >= 34 && i.r >= 8 && i.r + i.w / 2 >= 30), icons);      // since 27 December the simple places reach out to the edge under wide pictures: what counts is where the thumb aims, the middle
      const names = {};
      for (const [i, w, snd] of [[1, 'hush', 'slide_fwd'], [2, 'edge', 'draw_blade'], [0, 'pulse', 'grip']]) {
        await g.tap(`[data-act="slot:${i}"]`); const up = await g.until((w) => window.__pt.G.self.weapon === w, w, 3000);
        await g.until(() => { const s = window.__pt.G.self; return window.__pt.G.now >= s.drawUntil - s.drawDur * 0.5; }, null, 3000); if (layout === 'simple') await g.shot('switch-to-' + w);
        await sleep(700); const lg = (await g.log()).filter((x) => x.e === 'swap'), h = await g.heard();
        const vm = await g.ev(() => { const p = window.__pt.mods.Viewmodel._dbg.probe(); return p && p.w; }); names[w] = h;
        check(t + `a tap on place ${i + 1} takes ${w}: once, drawn on the model, heard`, up && lg.length === 1 && lg[0].w === w && vm === w && h.includes(snd), { up, lg, vm, h });
      }
      const [x, y] = await g.at('[data-act="slot:0"]'); await g.touch('touchStart', [[x, y]]); await g.until(() => (window.__pt.mods.Sound.lab.state().stats.by.grip || 0) > ((window.__by || {}).grip || 0), null, 12000); await sleep(500); const ins = await g.ev(() => { const p = window.__pt.mods.Viewmodel._dbg.probe(); return p && (p.inspect || p.move || null); }); if (layout === 'simple') await g.shot('inspect-pulse'); await g.touch('touchEnd', []); await sleep(200);
      const h = await g.heard(); check(t + 'holding the one in hand looks at it, with its sound, and does not switch', h.includes('grip') && ins && ins.kind === 'inspect' && (await g.self()).w === 'pulse', { h, ins });
      await g.tap('[data-act="fire"]'); await sleep(500); let hh = await g.heard(); check(t + 'Fire fires it with its own report', hh.includes('shot_pulse'), hh);
      await g.tap('[data-act="reload"]'); await sleep(400); hh = await g.heard(); check(t + 'Reload reloads', hh.includes('mag_out') && await g.ev(() => window.__pt.G.self.reloadUntil > window.__pt.G.now), hh);
      await g.tap('[data-act="slot:1"]'); await sleep(700); check(t + 'a switch stops the reload', await g.ev(() => !(window.__pt.G.self.reloadUntil > window.__pt.G.now)) && (await g.self()).w === 'hush');
      await g.heard(); await g.tap('[data-act="fire"]'); await sleep(400); hh = await g.heard(); check(t + 'the quiet one has its quiet report', hh.includes('shot_hush'), hh);
      check(t + 'no page errors', !g.errors.length, g.errors); await g.ctx.close();
    }
  },

  async scope(browser, srv) {
    for (const [a, b] of [['longshot', 'skylark'], ['cadence', 'meridian']]) {
      const g = await open(browser, srv, { own: [a, b], slots: [a, b] }); await play(g);
      for (const w of [a, b]) {
        await g.tap(`[data-act="slot:${w === a ? 0 : 1}"]`); await g.until((w) => window.__pt.G.self.weapon === w && window.__pt.G.now > window.__pt.G.self.drawUntil, w, 4000); await sleep(300); await g.heard();
        const zs = await g.ev((w) => { const C = window.__pt.C, d = C.WEAPONS[w]; return [C.zoomAt(d, 1), C.zoomAt(d, 2), !!d.zooms]; }, w), [x, y] = await g.at('[data-act="ads"]');
        await g.touch('touchStart', [[x, y]]); await g.until(() => window.__pt.G.self.ads >= 1, null, 4000); await sleep(700);
        let s = await g.self(), h = await g.heard(); const label = await g.ev(() => { const e = document.querySelector('.h-scope'); return e ? e.textContent.trim() : ''; });
        check(`${w}: holding Scope raises its picture at ${zs[0]}x, with its sound`, s.lv === 1 && Math.abs(s.zoom - zs[0]) < 0.05 && h.includes('scope_in') && label.includes(zs[0].toFixed(1) + 'x'), { s, h, label }); await g.shot('scope-' + w + '-step-1');
        await g.touch('touchMove', [[x, y - 20]]); await g.touch('touchMove', [[x, y - 40]]); await sleep(700); s = await g.self(); h = await g.heard();
        if (zs[2]) { check(`${w}: the thumb slid up steps to ${zs[1]}x`, s.lv === 2 && Math.abs(s.zoom - zs[1]) < 0.05 && h.includes('scope_step'), { s, h }); await g.shot('scope-' + w + '-step-2'); } else check(`${w}: one step only`, s.lv === 1 && !h.includes('scope_step'), { s, h });
        const f = await g.at('[data-act="fire"]'), bolt = w === 'longshot' || w === 'skylark'; let down, back;
        // The software graphics of a crowded test machine can stand still for a second when something is drawn for the first time, and a step of the hands more than half a second late is left out on purpose: then one more shot.
        for (let shot = 0, hung = 999; shot < 3 && hung > 400 && (bolt || !shot); shot++) {
        if (shot) {                                                   // both thumbs off (a finger left out of a move stays down here), and the scope up again at the same step
          await g.touch('touchEnd', []); await g.until(() => window.__pt.G.self.ads <= 0, null, 4000); await g.touch('touchStart', [[x, y]]); await g.until(() => window.__pt.G.self.ads >= 1, null, 4000);
          await g.touch('touchMove', [[x, y - 20]]); await g.touch('touchMove', [[x, y - 40]]); await sleep(700);
        }
        await g.heard(); await g.ev(() => { window.__hang = 0; const id = window.__hid = (window.__hid || 0) + 1; let l = performance.now(); const k = () => { if (id !== window.__hid) return; const n = performance.now(); window.__hang = Math.max(window.__hang, n - l); l = n; window.requestAnimationFrame(k); }; window.requestAnimationFrame(k); });
        await g.touch('touchStart', [[x, y - 40], f]); await sleep(60); await g.touch('touchMove', [[x, y - 40]]);
        down = await g.until(() => window.__pt.G.self.ads < 0.5, null, 1200); back = await g.until(() => window.__pt.G.self.ads >= 1, null, 6000); await sleep(700); s = await g.self(); h = await g.heard(); hung = await g.ev(() => window.__hang);
        }
        check(`${w}: a shot ${bolt ? 'drops the picture for the bolt and raises it again at the same step' : 'keeps the picture up'}`, down === bolt && back && s.lv === (zs[2] ? 2 : 1) && h.includes('shot_' + w) && h.includes('bolt') === bolt, { down, back, s, h });
        await g.touch('touchEnd', []); await g.until(() => window.__pt.G.self.ads === 0, null, 3000); await sleep(200); s = await g.self(); h = await g.heard(); check(`${w}: letting go lowers it`, s.ads === 0 && s.zoom === 1 && s.lv === 0, { s, h });
        const cam = await g.ev(() => { const R = window.__pt.ctx.R; return [R.camZoom, window.__pt.G.pose.lens]; }); check(`${w}: the picture of the room is back to 1x`, Math.abs(cam[0] - 1) < 0.01 && (!cam[1] || cam[1] === 1), cam);
      }
      check('no page errors', !g.errors.length, g.errors); await g.ctx.close();
    }
  },

  async blade(browser, srv) {
    const g = await open(browser, srv, {}); await play(g); await g.tap('[data-act="slot:2"]'); await g.until(() => window.__pt.G.self.weapon === 'edge'); await sleep(1000); await g.log(); await g.heard();
    const txt = await g.ev(() => { const seen = (e) => { if (!e) return ''; const c = getComputedStyle(e); return c.visibility === 'hidden' || c.display === 'none' || +c.opacity < 0.05 ? '' : e.textContent.trim(); }; return { fire: seen(document.querySelector('[data-act="fire"]')), ads: seen(document.querySelector('[data-act="ads"]')), mag: seen(document.getElementById('hudMag')), max: seen(document.getElementById('hudMagMax')) }; });
    check('blade: the buttons say Swing and Heavy, no 0/0', /swing/i.test(txt.fire) && /heavy/i.test(txt.ads) && !txt.mag && !txt.max, txt); await g.shot('blade-in-hand');
    await g.tap('[data-act="fire"]'); await sleep(90); await g.shot('blade-quick'); await sleep(700); let lg = (await g.log()).filter((x) => x.e === 'swing'), h = await g.heard(); check('blade: Fire is one quick swing', lg.length === 1 && !lg[0].heavy && h.includes('blade_quick'), { lg, h });
    await g.tap('[data-act="ads"]'); await sleep(230); await g.shot('blade-heavy'); await sleep(1200); lg = (await g.log()).filter((x) => x.e === 'swing'); h = await g.heard(); check('blade: Scope is one heavy swing, nothing is aimed', lg.length === 1 && lg[0].heavy === true && h.includes('blade_heavy') && (await g.self()).zoom === 1, { lg, h });
    await g.ev(() => window.__pt.mods.Flow.leave()); await g.until(() => window.__pt.G.phase === 'home'); await g.tap('#btnShop'); check('the shop opens after a match ended with the blade in hand', await g.until(() => !!document.querySelector('.sh-gcard')) && !g.errors.length, g.errors); await g.ctx.close();
  },
};

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await startServer(0), browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile('room')] });
  for (const k of Object.keys(parts)) if (want(k)) { console.log('== ' + k); try { await parts[k](browser, srv); } catch (e) { check(k + ' ran to its end', false, String(e && e.message || e).slice(0, 300)); } }
  await browser.close(); await srv.close();
  console.log(`${n} checks, ${bad} failed`); process.exit(bad ? 1 : 0);
})();
