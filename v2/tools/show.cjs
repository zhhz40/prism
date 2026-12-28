// Phone pictures of the levels, cash and shop round, for a person to look at: 844x390 at device scale 2.
//   node tools/show.cjs [--no-build] [--only home,shop,store,end,lobby,blaster,beam,real,feel]
// feel = the one-life, healing, boss and win-moment round (SPEC 13): the healing plate, the one-life HUD, the out
// card, a boss and the upgrades in a room, the victory moment over the room and the podium results.
// Writes shots/show/*.png and prints the list. Every picture is the real built page; the profiles shown are made
// with core/economy.js and put into the save before the page boots. The real-world picture uses the same fake phone
// and room photo as `tools/artest.cjs --scene room`.
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process'), { pathToFileURL } = require('url');
const { chromium } = require('playwright');
const { ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { newPage, sleep } = require('./browser.cjs');
const { fakePhone, helpers: arHelpers, clipFile, ARGS } = require('./artest.cjs');

const argv = process.argv.slice(2), W = 844, H = 390, SCALE = 2, KEY = 'prismtag2:profile', OUT = path.join(ROOT, 'shots', 'show');
const only = (() => { const i = argv.indexOf('--only'); return i >= 0 ? String(argv[i + 1] || '').split(',') : null; })();
const want = (k) => !only || only.includes(k);
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
const shots = [], errors = [];

/** In-page driver: turn to the nearest drone and pull the trigger (training range), or just hold the trigger. */
function driver() {
  const pt = window.__pt, G = pt.G, C = pt.C, D = Math.PI / 180;
  let t = 0;
  const stop = () => { if (t) { clearInterval(t); t = 0; } };
  window.__show = {
    stop,
    hunt() {
      stop();
      t = setInterval(() => {
        const s = G.self; if (G.phase !== 'play' || !s.alive) return;
        let best = null, bd = 1e9;
        for (const q of G.players.values()) { if (q.isMe || !q.foe || !q.alive || q.guard) continue; const d = Math.hypot(q.rx - s.x, q.rz - s.z); if (d < bd) { bd = d; best = q; } }
        if (s.ammo[s.weapon] <= 0 && !(s.reloadUntil > G.now)) { pt.mods.Client.reload(); return; }
        if (!best) return;
        const dx = best.rx - s.x, dz = best.rz - s.z;
        s.yaw = ((Math.atan2(dx, -dz) / D) % 360 + 360) % 360; s.pitch = Math.atan2(1.0 - C.EYE, Math.hypot(dx, dz)) / D;
        pt.mods.Client.fire();
      }, 60);
    },
    /** For a photo of the win moment (END_MOMENT s long): from the result on it is held 0.7 s in, until release(). */
    holdMoment() {
      let held = false;
      const keep = () => { if (!held) return; G.endAt = G.now - 0.7; window.requestAnimationFrame(keep); };
      pt.bus.on('phase', (e) => { if (e && e.to === 'end' && !held && window.__show.holding !== false) { held = true; window.__show.holding = true; window.requestAnimationFrame(keep); } });
      window.__show.release = () => { held = false; window.__show.holding = false; G.endAt = G.now - C.END_MOMENT; };
    },
    hold() { stop(); t = setInterval(() => { const s = G.self; if (G.phase === 'play' && s.alive) { if (s.ammo[s.weapon] <= 0 && !(s.reloadUntil > G.now)) pt.mods.Client.reload(); else pt.mods.Client.fire(); } }, 50); },
  };
  return true;
}

(async () => {
  if (!argv.includes('--no-build')) execFileSync('node', [path.join(ROOT, 'build.cjs')], { stdio: 'inherit' });
  fs.mkdirSync(OUT, { recursive: true });
  const E = await load('src/core/economy.js'), K = await load('src/core/const.js'), { newProfile } = await load('src/core/store.js');
  const srv = await startServer(0), base = srv.url + '/dist/index.html?test=1';
  const now = Date.now();

  /** A player a few days in: level 5, some things bought, a finish and a beam worn, a boost armed, a daily streak. */
  function player(o = {}) {
    const p = newProfile();
    p.name = 'NOVA'; p.xp = o.xp == null ? K.xpForLevel(5) + 240 : o.xp;
    E.grant(p, { cash: 40000 }, now, 'gift');
    for (const id of ['b:volt', 'm:volt:2', 'm:pulse:2', 'f:frost', 'f:hazard', 'f:tiger', 'f:neon', 't:violet', 't:gold', 'x:armor', 'x:armor', 'x:armor', 'x:xp2']) {
      const r = E.buy(p, id, now); if (!r.ok) throw new Error('show: cannot buy ' + id + ' (' + r.why + ')');
    }
    if (o.gun === 'longshot') { const r = E.buy(p, 'b:longshot', now); if (!r.ok) throw new Error('show: cannot buy the Longshot (' + r.why + ')'); }
    E.equip(p, 'f:' + (o.skin || 'tiger')); E.equip(p, 't:' + (o.beam || 'violet'));
    if (o.gun && o.gun !== p.slots[0]) E.setSlot(p, 0, o.gun);
    for (const id of o.arm || ['armor']) E.arm(p, id, true);
    E.claimDaily(p, now - 2 * 864e5); E.claimDaily(p, now - 864e5);
    if (o.claimed) E.claimDaily(p, now);
    const tasks = E.tasksFor(p, now);
    p.tasks.list[0].have = Math.max(0, tasks[0].need - 1);   // (one short of done; a task that needs 1 is not begun, or a solo match would "finish" a friends task) p.tasks.list[1].have = tasks[1].need; p.tasks.list[1].done = true;
    return p;
  }
  const watch = (p, tag) => { p.page.on('pageerror', (e) => errors.push(tag + ': ' + String(e.message || e))); return p; };
  const boot = async (page, save, q = '') => {
    if (save) { await page.goto(srv.url + '/package.json'); await page.evaluate(([k, v]) => window.localStorage.setItem(k, v), [KEY, JSON.stringify(save)]); }
    await page.goto(base + q);
    await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 30000 });
    await page.evaluate(driver);
    await sleep(900);
  };
  const snap = async (page, name) => { const f = path.join(OUT, name + '.png'); await page.screenshot({ path: f }); shots.push(f); console.log('shot ' + f); };
  const tap = async (page, sel) => { await page.click(sel, { timeout: 8000 }); await sleep(450); };
  /** A finger on a control that says it is locked (aria-disabled: page.click would wait for it for ever). */
  const poke = async (page, sel) => {
    const at = await page.evaluate((q) => { const e = document.querySelector(q); e.scrollIntoView({ block: 'center' }); const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, sel);
    await page.touchscreen.tap(at.x, at.y); await sleep(450);
  };
  /** One group of pictures; a group that breaks is reported and the others still run. */
  const group = async (name, fn) => { if (!want(name)) return; try { await fn(); } catch (e) { errors.push(name + ': ' + String(e && e.message || e).split('\n')[0]); } };
  const until = (page, fn, arg, ms = 30000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
  /** The results screen is open (it waits END_MOMENT s while the win moment plays). */
  const opened = (page) => until(page, () => { const e = document.getElementById('endTitle'); return window.__pt.G.phase === 'end' && window.__pt.mods.Flow.endWait() === 0 && !!e && e.getClientRects().length > 0; }, null, 15000);
  const moduleErrors = async (page, tag) => { for (const e of await page.evaluate(() => window.__pt.errors.slice())) errors.push(tag + ': ' + e); };

  const browser = await chromium.launch({ args: ARGS });
  const phone = async (tag) => watch(await newPage(browser, { w: W, h: H, touch: true, scale: SCALE }), tag);

  await group('home', async () => {
    const p = await phone('home');
    await boot(p.page, null);                                       // a brand new player: 300 cash, the daily reward waits
    await snap(p.page, '01-home-new-player');
    await moduleErrors(p.page, 'home'); await p.ctx.close();
  });

  await group('shop', async () => {
    const p = await phone('shop'), page = p.page;
    await boot(page, player());
    await snap(page, '02-home-wallet-daily');
    await tap(page, '#btnShop');
    for (const [i, tab] of ['blasters', 'finishes', 'beams', 'boosts', 'cash'].entries()) { await tap(page, '#shopTab-' + tab); await snap(page, '0' + (3 + i) + '-shop-' + tab); }
    await tap(page, '#shopTab-finishes');
    await tap(page, '#shopItem-f-carbon'); await tap(page, '#shopTake');
    await snap(page, '08-shop-confirm');
    await tap(page, '#shopCancel');
    await tap(page, '#shopItem-f-gold'); await poke(page, '#shopTake');                  // more than there is: the price stays, the button is dim
    await snap(page, '09-shop-locked');
    await moduleErrors(page, 'shop'); await p.ctx.close();
  });

  // the real-money store as it looks once it is switched on (sandbox flag)
  await group('store', async () => {
    const p = await phone('store'), page = p.page;
    await page.addInitScript(() => { window.__ptPayTest = true; });
    await boot(page, player({ claimed: true }));
    await tap(page, '#btnShop'); await tap(page, '#shopTab-cash');
    await page.evaluate(() => { const b = document.querySelector('.sh-packs'); if (b) b.scrollIntoView({ block: 'start' }); }); await sleep(400);
    await snap(page, '10-shop-cash-store');
    await tap(page, '#shopPack-cash2 .sh-act');
    await snap(page, '11-shop-store-confirm');
    await moduleErrors(page, 'store'); await p.ctx.close();
  });

  await group('end', async () => {
    const p = await phone('end'), page = p.page;
    await boot(page, player({ xp: K.xpForLevel(6) - 250, arm: ['armor', 'xp2'] }));
    await page.evaluate(() => window.__pt.mods.Flow.practice({ world: 'sim', mode: 'ffa', botCount: 4, botLevel: 1, mins: 3 }));
    await until(page, () => window.__pt.G.phase === 'play');
    await page.evaluate(() => window.__show.hunt());
    await until(page, () => { const m = window.__pt.G.players.get(window.__pt.G.meId); return m && m.k >= 3; }, null, 60000);
    await page.evaluate(() => { window.__show.stop(); const Hh = window.__pt.mods.Host.H; Hh.endsAt = Hh.now + 1; });
    await until(page, () => window.__pt.G.phase === 'end');
    await opened(page); await sleep(900);                           // the results open once the win moment has played
    await snap(page, '12-end-rewards');
    const cut = await page.evaluate(() => { const c = document.querySelector('.sc-end .sc-cash-have'), bar = document.getElementById('btnAgain'); return c && bar ? Math.round(c.getBoundingClientRect().bottom - bar.getBoundingClientRect().top) : null; });
    if (cut == null || cut > 0) errors.push('end: the balance line is under the button bar (' + cut + ' px)');
    await moduleErrors(page, 'end'); await p.ctx.close();
  });

  await group('lobby', async () => {
    const p = await phone('lobby'), page = p.page;
    await boot(page, player(), '&local=1');
    await page.evaluate(() => window.__pt.mods.Flow.host({ mode: 'team', world: 'sim', mins: 5 }));
    await until(page, () => window.__pt.G.phase === 'lobby');
    await page.evaluate(() => { window.__pt.mods.Flow.addBot(2); window.__pt.mods.Flow.addBot(2); window.__pt.mods.Flow.addBot(1); });
    await sleep(900);
    await tap(page, '#btnMatch'); await tap(page, '#btnMatchMore');
    await tap(page, '#lbFair'); await sleep(900);
    await snap(page, '14-lobby-fair-play');
    await moduleErrors(page, 'lobby'); await p.ctx.close();
  });

  // first person on the training range: two finishes, two beams
  await group('blaster', async () => {
    const looks = [['15-blaster-tiger-violet-beam', { skin: 'tiger', beam: 'violet', gun: 'pulse', arm: [] }], ['16-blaster-neon-gold-beam', { skin: 'neon', beam: 'gold', gun: 'volt', arm: [] }]];
    for (const [name, o] of looks) {
      const p = await phone(name), page = p.page;
      await boot(page, player(o));
      await page.evaluate(() => window.__pt.mods.Flow.practice({ world: 'sim', mode: 'ffa', botCount: 1, botLevel: 1, mins: 3 }));
      await until(page, () => window.__pt.G.phase === 'play');
      await sleep(1200);
      await page.evaluate(() => { window.__pt.G.self.pitch = 0; window.__show.hold(); });
      await sleep(700);
      await snap(page, name);
      await moduleErrors(page, name); await p.ctx.close();
    }
  });

  // a friend's beam seen from the side: two tabs in one match, the host fires a Longshot with the violet beam across my view
  await group('beam', async () => {
    const a = await phone('beam-host'), host = a.page, me = await a.ctx.newPage();
    me.on('pageerror', (e) => errors.push('beam: ' + String(e.message || e)));
    await boot(host, player({ skin: 'tiger', beam: 'violet', gun: 'longshot', arm: [] }), '&local=1');
    await me.addInitScript(([k, v]) => { try { window.localStorage.setItem(k, v); } catch (e) { /* no storage */ } }, [KEY, JSON.stringify(Object.assign(player({ skin: 'neon', beam: 'gold', gun: 'volt', arm: [] }), { name: 'KITE' }))]);
    const code = await host.evaluate(() => window.__pt.mods.Flow.host({ mode: 'ffa', world: 'sim', mins: 3 }));
    await boot(me, null, '&local=1');
    await me.evaluate((c) => window.__pt.mods.Flow.join(c), code);
    await until(host, () => window.__pt.G.players.size >= 2);
    await host.evaluate(() => window.__pt.mods.Flow.start());
    const both = (await until(host, () => window.__pt.G.phase === 'play')) && (await until(me, () => window.__pt.G.phase === 'play'));
    if (!both) throw new Error('the two-tab match did not start');
    await sleep(3200);                                              // spawn guard over
    const mine = await me.evaluate(() => window.__pt.G.meId);
    await host.evaluate((id) => { const pt = window.__pt, Hh = pt.mods.Host; Hh._place(pt.G.meId, -7, 0, 90); Hh._place(id, -2.5, 7.5, 0); }, mine);
    await sleep(900);
    await host.evaluate(() => { const g = window.__pt.G.self; g.yaw = 90; g.pitch = 0; });
    await me.evaluate(() => { const g = window.__pt.G.self; g.yaw = 0; g.pitch = 0; });
    await me.bringToFront();
    await sleep(700);
    // The beam hangs for about half a second and a picture takes a while on a slow machine: fire, shoot a picture
    // straight away, and keep the try with the most beam-coloured dots in it (counted in the page, on a canvas).
    const violet = (b64) => me.evaluate(async (src) => {
      const im = new Image(); im.src = 'data:image/png;base64,' + src; await im.decode();
      const c = document.createElement('canvas'); c.width = im.width >> 1; c.height = im.height >> 1;
      const g = c.getContext('2d'); g.drawImage(im, 0, 0, c.width, c.height);
      const d = g.getImageData(0, Math.round(c.height * 0.49), c.width, Math.round(c.height * 0.07)).data; let n = 0;   // the strip of wall the beam crosses
      for (let i = 0; i < d.length; i += 4) { const v = d[i + 2] - Math.max(d[i + 1], 60); if (v > 30 && d[i] > d[i + 1]) n += v; }
      return n;
    }, b64);
    let best = null, most = -1;
    for (let i = 0; i < 7; i++) {
      const pic = sleep(Math.max(0, 150 - i * 50)).then(() => me.screenshot());   // the picture is asked for a little before, with or after the shot
      await sleep(Math.max(0, i * 50 - 150));
      await host.evaluate(() => window.__pt.mods.Client.fire());
      const buf = await pic, n = await violet(buf.toString('base64'));
      if (n > most) { most = n; best = buf; }
      await sleep(1500);
      if ((await host.evaluate(() => { const g = window.__pt.G.self; return g.ammo[g.weapon]; })) <= 0) { await host.evaluate(() => window.__pt.mods.Client.reload()); await sleep(3000); }
    }
    if (most < 4000) errors.push('beam: no try caught the beam (score ' + most + ' at best)');
    const file = path.join(OUT, '17-friend-violet-beam.png'); fs.writeFileSync(file, best); shots.push(file); console.log('shot ' + file + ' (beam score ' + most + ')');
    await moduleErrors(host, 'beam-host'); await moduleErrors(me, 'beam'); await a.ctx.close();
  });
  await browser.close();

  // the real world: the room photo is the camera picture
  await group('real', async () => {
    const b2 = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile('room')] });
    const p = watch(await newPage(b2, { w: W, h: H, touch: true, scale: SCALE }), 'real'), page = p.page;
    await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 });
    const cdp = await p.ctx.newCDPSession(page);
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SCALE, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
    await boot(page, player({ skin: 'hazard', beam: 'violet', gun: 'pulse' }), '&seed=9');
    await page.evaluate(arHelpers);
    await page.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 3, botLevel: 1, mins: 3 }));
    const play = await until(page, () => window.__pt.G.phase === 'play' && window.__pt.G.world === 'ar');
    if (!play) errors.push('real: the real-world match did not start');
    else {
      await sleep(600); await snap(page, '18-real-world-start');
      await page.evaluate(() => window.__a.hunt(true));
      const noted = await until(page, () => { const t = document.getElementById('hudConfirm'), b = t && t.querySelector('em'); return !!b && /^\+\d+/.test(b.textContent) && +getComputedStyle(t).opacity > 0.6; }, null, 90000);
      if (!noted) errors.push('real: no cash note showed');
      await snap(page, '19-real-world-cash-note');
    }
    await moduleErrors(page, 'real'); await p.ctx.close(); await b2.close();
  });

  // ---- one life, healing, bosses, upgrades, the win moment and the podium (SPEC 13)
  await group('feel', async () => {
    // the healing plate, on the training range (the drone is stood out of range; my health is set low for the photo)
    {
      const b1 = await chromium.launch({ args: ARGS });
      const p = watch(await newPage(b1, { w: W, h: H, touch: true, scale: SCALE }), 'feel-heal'), page = p.page;
      await page.addInitScript(fakePhone, { gps: false });          // the phone is the aim on the range too: no "switch on motion aim" offer in the photo
      await boot(page, player({ arm: [] }));
      await page.evaluate(() => window.__pt.mods.Flow.practice({ world: 'sim', mode: 'ffa', lives: 0, botCount: 1, botLevel: 1, mins: 3 }));
      await until(page, () => window.__pt.G.phase === 'play');
      await sleep(K.RULES.spawnGuard * 1000 + 400);
      await page.evaluate((delay) => {
        const pt = window.__pt, Hh = pt.mods.Host, me = Hh.H.players.get(pt.G.meId), d = [...Hh.H.players.values()].find((q) => q.bot);
        Hh._place(pt.G.meId, -29, -18, 78); Hh._place(d.id, 29, 18, 0);
        me.hp = 46; me.hurtAt = Hh.H.now - delay + 0.3;
      }, K.RULES.regenDelay);
      const on = await until(page, () => window.__pt.G.self.healing && document.getElementById('hudVitals').classList.contains('is-heal') && window.__pt.G.self.hp > 52, null, 15000);
      if (!on) errors.push('feel: the health plate did not show healing');
      await snap(page, '20-feel-healing-plate');
      await moduleErrors(page, 'feel-heal'); await p.ctx.close(); await b1.close();
    }
    const b2 = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile('room')] });
    /** A phone held in landscape whose sensors answer, in front of the room photo. */
    const wear = async (ctx, page, o = {}) => {
      await page.addInitScript(fakePhone, { abs: true, gps: !!o.gps, lat: o.lat, lon: o.lon, acc: 4, hold: 90 });
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: SCALE, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
    };
    const arPhone = async (tag, save, q, o) => { const p = watch(await newPage(b2, { w: W, h: H, touch: true, scale: SCALE }), tag); await wear(p.ctx, p.page, o); await boot(p.page, save, q); await p.page.evaluate(arHelpers); return p; };
    const lookAt = (page, id, y) => page.evaluate(([i, h]) => { const v = window.__pt.G.players.get(i); if (v) window.__a.lookAt(v.rx, h, v.rz); }, [id, y]);

    // a one-life round in a room against two Rookies: the HUD, the victory moment over the room, the podium
    {
      const p = await arPhone('feel-round', player({ skin: 'hazard', beam: 'violet', gun: 'pulse', arm: [] }), '&seed=9'), page = p.page;
      await page.evaluate(() => { window.__show.holdMoment(); return window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', space: 'room', lives: 1, botCount: 2, botLevel: 1, mins: 3 }); });
      const play = await until(page, () => window.__pt.G.phase === 'play' && window.__pt.G.world === 'ar');
      if (!play) errors.push('feel: the one-life round did not start in the real world');
      else {
        await sleep(1500);
        const first = await page.evaluate(() => { const d = [...window.__pt.G.players.values()].find((q) => q.bot && q.alive); return d ? d.id : null; });
        await lookAt(page, first, 1.1); await sleep(900);
        await snap(page, '21-feel-one-life-hud');
        await page.evaluate(() => window.__a.hunt(true));
        const over = await until(page, () => window.__pt.G.phase === 'end', null, 150000);
        await page.evaluate(() => window.__a.hunt(false));
        const res = over ? await page.evaluate(() => ({ reason: window.__pt.G.result.reason, outcome: window.__pt.G.result.outcome })) : null;
        if (!res || res.reason !== 'last' || res.outcome !== 'win') errors.push('feel: the one-life round did not end in a win by "last" (' + JSON.stringify(res) + ')');
        await sleep(900);                                              // the word has flown in; the moment is held for the photo
        await snap(page, '25-feel-victory-moment-room');
        await page.evaluate(() => window.__show.release());
        if (!(await opened(page))) errors.push('feel: the results did not open after the moment');
        await sleep(900);
        await snap(page, '26-feel-podium-results');
      }
      await moduleErrors(page, 'feel-round'); await p.ctx.close();
    }

    // a boss in a room, then the three upgrades (the drones are left one hit from down so the photo does not wait for the fight)
    {
      const p = await arPhone('feel-boss', player({ skin: 'hazard', beam: 'violet', gun: 'pulse', arm: [] }), '&seed=9'), page = p.page;
      await page.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'horde', world: 'ar', space: 'room', mins: 10 }));
      await page.evaluate(() => window.__pt.mods.Host.skipToWave(5));
      const up = await until(page, () => { const G = window.__pt.G, w = G.phase === 'play' && G.ents.wave, v = w && w.boss != null ? G.players.get(w.boss) : null; return !!v && v.alive && !v.guard; }, null, 40000);
      if (!up) errors.push('feel: no boss arrived');
      else {
        await sleep(2600);                                             // it takes up its place
        // its escorts are stood to its left and right for the photo, so the boss is the one in front of the camera
        const boss = await page.evaluate(() => {
          const pt = window.__pt, G = pt.G, Hh = pt.mods.Host, b = Hh.H.players.get(G.ents.wave.boss), me = Hh.H.players.get(G.meId);
          const to = Math.atan2(b.x - me.x, -(b.z - me.z)); let k = 0;
          for (const q of Hh.H.players.values()) if (q.bot && q.alive && !q.boss) { const a = to + (k++ % 2 ? 1 : -1) * 0.6; Hh._place(q.id, me.x + Math.sin(a) * 4.4, me.z - Math.cos(a) * 4.4, 0); }
          return b.id;
        });
        await sleep(450);
        await lookAt(page, boss, 1.9); await sleep(900);
        await snap(page, '23-feel-boss-room');
        await page.evaluate(() => {
          const Hh = window.__pt.mods.Host.H;
          window.__show.weak = setInterval(() => { for (const q of Hh.players.values()) if (q.bot && q.alive && !q.perk && q.hp > 1) q.hp = 1; }, 100);
          window.__a.hunt(true);
        });
        const offer = await until(page, () => window.__a.perks.some((q) => q.op === 'offer'), null, 90000);
        await page.evaluate(() => { clearInterval(window.__show.weak); window.__a.hunt(false); });
        if (!offer) errors.push('feel: no upgrades were offered');
        else {
          await sleep(500);
          const mid = await page.evaluate(() => { const o = window.__a.perks.find((q) => q.op === 'offer'); return o.ids[1] || o.ids[0]; });
          await lookAt(page, mid, 1.25); await sleep(1100);
          await snap(page, '24-feel-upgrades-room');
        }
      }
      await moduleErrors(page, 'feel-boss'); await p.ctx.close();
    }

    // two phones 12 m apart and a drone, one life each: the friend is tagged out and watches a grey camera picture
    {
      const LAT = 24.86, LON = 67.01, north = 12 / 110540;
      const a = await arPhone('feel-host', player({ skin: 'hazard', beam: 'violet', gun: 'pulse', arm: [] }), '&local=1', { gps: true, lat: LAT, lon: LON });
      const code = await a.page.evaluate(() => window.__pt.mods.Flow.host({ mode: 'ffa', world: 'ar', hit: 'gps' }));
      const page = await a.ctx.newPage();
      page.on('pageerror', (e) => errors.push('feel-friend: ' + String(e.message || e)));
      await page.addInitScript(() => { try { window.localStorage.removeItem('prismtag2:profile'); } catch (e) { /* none */ } });
      await wear(a.ctx, page, { gps: true, lat: LAT + north, lon: LON });
      await page.goto(base + '&local=1'); await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 30000 }); await page.evaluate(arHelpers);
      await page.evaluate((c) => { window.__pt.G.profile.name = 'BRAVO'; return window.__pt.mods.Flow.join(c); }, code);
      await until(a.page, () => window.__pt.G.lobby.players.length === 2, null, 15000);
      await a.page.evaluate(() => window.__pt.mods.Flow.addBot(1));
      await a.page.evaluate(() => window.__pt.mods.Flow.prepAR()); await page.evaluate(() => window.__pt.mods.Flow.prepAR());
      await until(a.page, () => window.__pt.G.lobby.canStart === true, null, 15000);
      await a.page.evaluate(() => window.__pt.mods.Flow.start());
      const play = (await until(a.page, () => window.__pt.G.phase === 'play', null, 25000)) && (await until(page, () => window.__pt.G.phase === 'play', null, 25000));
      if (!play) errors.push('feel: the two phones did not reach play');
      else {
        await sleep(1200);
        await a.page.evaluate(() => window.__phone.look(0, 0, 0)); await page.evaluate(() => window.__phone.look(180, 0, 0)); await sleep(900);
        await a.page.evaluate(() => window.__show.hold());
        const out = await until(page, () => window.__pt.G.self.alive === false, null, 60000);
        await a.page.evaluate(() => window.__show.stop());
        if (!out) errors.push('feel: the friend was not tagged out');
        await page.bringToFront(); await sleep(1100);
        await snap(page, '22-feel-out-card');
      }
      await moduleErrors(a.page, 'feel-host'); await moduleErrors(page, 'feel-friend'); await a.ctx.close();
    }
    await b2.close();
  });

  await srv.close();
  console.log(JSON.stringify({ shots, errors }, null, 1));
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
