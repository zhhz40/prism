// Real built page, real models: node real.cjs <gameDir> <outDir> <w> <h> <what,...> [scale]
// what: home shop fam-sniper gun gun-buy settings solo play play2 hit reload scope low end
const path = require('path'), fs = require('fs'), { pathToFileURL } = require('url');
const [gd, od, w, h, what, sc] = process.argv.slice(2); const GAME = path.resolve(gd), OUT = path.resolve(od), W = +w, H = +h, SCALE = +(sc || 2);
const { chromium } = require('playwright');
const { startServer } = require(path.join(GAME, 'tools/serve.cjs')), { newPage, sleep } = require(path.join(GAME, 'tools/browser.cjs'));
const { fakePhone, ARGS } = require(path.join(GAME, 'tools/artest.cjs'));
const load = (r) => import(pathToFileURL(path.join(GAME, r)).href);
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const E = await load('src/core/economy.js'), K = await load('src/core/const.js'), { newProfile } = await load('src/core/store.js'), now = Date.now();
  const p = newProfile(); p.name = 'NOVA'; p.xp = K.xpForLevel(7) + 240; E.grant(p, { cash: 60000 }, now, 'gift');
  if (process.env.XP) p.xp = 0; for (const id of ['b:forge', 'b:volt', 'm:pulse:2', 'f:frost', 'f:carbon']) { const r = E.buy(p, id, now); if (!r.ok) console.log('cannot buy', id, r.why); }
  p.cash = 8450; E.setSlot(p, 0, process.env.GUN || 'forge'); E.claimDaily(p, now);
  const srv = await startServer(0), browser = await chromium.launch({ args: ARGS });
  const list = what.split(what.includes(';') ? ';' : ',');
  const { page, errors } = await newPage(browser, { w: W, h: H, touch: true, scale: SCALE });
  await page.addInitScript(fakePhone, { gps: false });
  await page.goto(srv.url + '/package.json'); await page.evaluate(([k, v]) => localStorage.setItem(k, v), ['prismtag2:profile', JSON.stringify(p)]);
  await page.goto(srv.url + '/dist/index.html?test=1' + (process.env.Q || ''));
  await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 40000 });
  const snap = async (n) => { const f = path.join(OUT, `${n}-${W}x${H}.png`); await page.screenshot({ path: f }); console.log(f); };
  const tap = async (s) => { await page.click(s, { timeout: 30000 }); await sleep(400); };
  const ev = (f, a) => page.evaluate(f, a);
  const home = async () => { await ev(() => { const F = window.__pt.mods.Flow; if (window.__pt.G.phase !== 'home') (F.leave || F.quit).call(F); }); await sleep(600); };
  await sleep(1500);
  for (const s of list) {
    try {
      if (s === 'home') { await sleep(+process.env.HW || 2500); await snap('home'); }
      else if (s === 'shop') { await tap('#btnShop'); await sleep(3500); await snap('shop'); }
      else if (s.startsWith('fam-')) { await tap(`#shopFams [data-v="${s.slice(4)}"]`); await sleep(3000); await snap('shop-' + s); }
      else if (s.startsWith('tab-')) { await tap('#shopTab-' + s.slice(4)); await sleep(3500); await snap('shop-' + s); }
      else if (s.startsWith('gun-')) { const id = s.slice(4), f = await ev((i) => 0 || i, id); const fam = K.WEAPONS[f].fam; await tap(`#shopFams [data-v="${fam}"]`); await tap(`#shopItem-b-${f}`); await sleep(3500); await snap('gun-' + f); if (await page.$('#shopGunBack')) await tap('#shopGunBack'); else await page.keyboard.press('Escape'); await sleep(300); }
      else if (s === 'look') { await tap('#shopItem-b-forge'); await sleep(800); await tap('#shopLook'); await sleep(3500); await snap('look'); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); }
      else if (s === 'moment') { await ev(() => { const H = window.__pt.mods.Host.H; window.__pt.G.test = false; H.endsAt = H.now + 0.3; }); await page.waitForFunction(() => document.querySelector('#hud.ending'), null, { timeout: 20000, polling: 30 }); await sleep(250); await snap('moment'); }
      else if (s === 'back') { await page.keyboard.press('Escape'); await sleep(400); }
      else if (s === 'play') {
        await ev(() => window.__pt.mods.Flow.practice({ world: 'sim', mode: 'ffa', lives: 0, botCount: 3, botLevel: 0, mins: 3 }));
        await page.waitForFunction(() => window.__pt.G.phase === 'play', null, { timeout: 40000 }); await sleep(3200);
        await ev(() => { const pt = window.__pt, H = pt.mods.Host; const me = H.H.players.get(pt.G.meId); me.guardUntil = 0; const ds = [...H.H.players.values()].filter((q) => q.bot); H._place(pt.G.meId, 0, 9, 0); ds.forEach((d, i) => H._place(d.id, -3 + i * 3.2, -1 - i * 2, 180)); pt.G.self.yaw = 0; pt.G.self.pitch = 0; });
        await sleep(500); await snap('play');
      } else if (s === 'hit') { // kill feed + hit marks + damage from the side
        await ev(() => { const pt = window.__pt, G = pt.G, D = Math.PI / 180; let n = 0; const t = setInterval(() => { const s = G.self; let b = null, bd = 1e9; for (const q of G.players.values()) { if (q.isMe || !q.alive) continue; const d = Math.hypot(q.rx - s.x, q.rz - s.z); if (d < bd) { bd = d; b = q; } } if (b) { s.yaw = ((Math.atan2(b.rx - s.x, -(b.rz - s.z)) / D) % 360 + 360) % 360; s.pitch = Math.atan2(1.55 - 1.6, bd) / D; if (s.ammo[s.weapon] <= 0) pt.mods.Client.reload(); else pt.mods.Client.fire(); } if (++n > 400) clearInterval(t); }, 50); window.__t = t; });
        await page.waitForFunction(() => { const G = window.__pt.G; return G.players.get(G.meId).k >= 2; }, null, { timeout: 60000 }).catch(() => {}); await snap('hit'); await ev(() => clearInterval(window.__t)); }
      else if (s === 'end') { await ev(() => { const H = window.__pt.mods.Host.H; H.endsAt = H.now + 0.5; }); await page.waitForFunction(() => window.__pt.G.phase === 'end', null, { timeout: 20000 }); await sleep(700); await snap('moment'); await page.waitForFunction(() => { const e = document.getElementById('endTitle'); return e && e.getClientRects().length > 0; }, null, { timeout: 15000 }); await sleep(1500); await snap('end'); }
      else if (s === 'solo') { await tap('#btnPracticeSet'); await sleep(500); await snap('solo'); await page.keyboard.press('Escape'); await sleep(300); }
      else if (s === 'settings') { await tap('#btnSettings'); await sleep(500); await snap('settings'); await page.keyboard.press('Escape'); await sleep(300); }
      else if (s === 'leave') { await home(); }
      else if (s.startsWith('js:')) console.log(JSON.stringify(await ev(s.slice(3))));
    } catch (e) { console.log('FAIL ' + s + ' ' + String(e.message).split('\n')[0]); await snap('fail'); }
  }
  console.log('errors', JSON.stringify([...errors, ...(await ev(() => window.__pt.errors.slice()))]));
  await browser.close(); await srv.close();
})();
