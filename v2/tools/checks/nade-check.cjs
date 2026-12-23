// nade-check.cjs <game dir> <out dir>  -> the grenade on the simple play screen (SPEC 13.14, placed by 13.18).
// The orchestrator's check with one line brought up to date: the left-handed check below.
const path = require('path'), fs = require('fs');
const GAME = path.resolve(process.argv[2]), OUT = path.resolve(process.argv[3]);
const { chromium } = require('/opt/node-tools/node_modules/playwright');
const { startServer } = require(path.join(GAME, 'tools/serve.cjs'));
const { newPage, sleep } = require(path.join(GAME, 'tools/browser.cjs'));
const { fakePhone, clipFile, ARGS } = require(path.join(GAME, 'tools/artest.cjs'));
const checks = []; let bad = 0;
const check = (what, ok, got) => { checks.push({ what, ok: !!ok, got }); if (!ok) { bad++; console.log('   x ' + what + '  ->  ' + JSON.stringify(got).slice(0, 700)); } };
const until = (page, fn, arg, ms = 15000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
/** What the play screen shows: the grenade button, and every pressable control or block that overlaps it. */
const look = (page) => page.evaluate(() => {
  const shown = (e) => { if (!e) return false; const c = getComputedStyle(e), r = e.getBoundingClientRect(); return c.display !== 'none' && c.visibility !== 'hidden' && +c.opacity > 0.05 && r.width > 2 && r.height > 2; };
  const R = (e) => { const r = e.getBoundingClientRect(); return { l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom) }; };
  const b = document.querySelector('[data-act="g:nade"]'), n = shown(b) ? R(b) : null, hit = [];
  const round = (e) => getComputedStyle(e).borderRadius.includes('50%');
  const apart = (a, ea, c, ec) => {                                    // two round buttons: compare the circles, else the boxes
    if (round(ea) && round(ec)) { const ra = (a.r - a.l) / 2, rc = (c.r - c.l) / 2; return Math.hypot((a.l + a.r) / 2 - (c.l + c.r) / 2, (a.t + a.b) / 2 - (c.t + c.b) / 2) >= ra + rc + 2; }
    return a.r <= c.l || c.r <= a.l || a.b <= c.t || c.b <= a.t;
  };
  if (n) for (const e of document.querySelectorAll('#hud [data-act], #hud [data-block], #ptr .p-it, #stickZone')) {
    if (e === b || e.contains(b) || !shown(e)) continue;
    const r = R(e); if (!apart(n, b, r, e)) hit.push((e.dataset.act || e.dataset.block || e.id || e.className) + ' ' + JSON.stringify(r));
  }
  const G = window.__pt.G, others = [...document.querySelectorAll('.h-gad')].filter((e) => e !== b && shown(e)).map((e) => e.dataset.act);
  const pr = document.querySelector('#hud .h-prompt');
  return { nade: n, hit, others, badge: b.querySelector('.h-cost').textContent, state: b.dataset.s, label: b.getAttribute('aria-label'), w: innerWidth, h: innerHeight,
    energy: G.self && G.self.energy, hp: G.self && G.self.hp, cls: document.getElementById('hud').className, min: n ? Math.min(n.r - n.l, n.b - n.t) : 0,
    prompt: pr && pr.classList.contains('is-on') ? pr.textContent.trim() : '' };
});
const tapNade = async (page) => { const r = await page.evaluate(() => { const b = document.querySelector('[data-act="g:nade"]').getBoundingClientRect(); return { x: b.left + b.width / 2, y: b.top + b.height / 2 }; }); await page.touchscreen.tap(r.x, r.y); };
(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const srv = await startServer(0), base = srv.url + '/dist/index.html?test=1';
  let browser = await chromium.launch({ args: ARGS });
  try {
    // ---- training range, three phone sizes, both hands
    for (const [w, h] of [[844, 390], [667, 375], [932, 430]]) {
      const tag = w + 'x' + h, p = await newPage(browser, { w, h, touch: true });
      await p.page.goto(base + '&seed=5'); await p.page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 });
      await p.page.evaluate(() => window.__pt.mods.Flow.practice({ world: 'sim', mode: 'horde', botCount: 3, botLevel: 1, mins: 3 }));
      check(tag + ': reaches play', await until(p.page, () => window.__pt.G.phase === 'play', null, 20000), null);
      await sleep(500);
      let s = await look(p.page);
      check(tag + ': the simple screen shows the grenade and no other gear', /\bsimple\b/.test(s.cls) && !!s.nade && s.others.length === 0, [s.cls, s.nade, s.others]);
      check(tag + ': it is big enough for a thumb and on the screen', s.min >= 44 && s.nade.l >= 0 && s.nade.t >= 0 && s.nade.r <= s.w && s.nade.b <= s.h, [s.min, s.nade]);
      check(tag + ': it covers nothing else', s.hit.length === 0, s.hit);
      check(tag + ': one grenade to start with', s.badge === '1' && s.state === 'ok' && /1 ready/.test(s.label), [s.badge, s.state, s.label, s.energy]);
      if (w === 844) {
        await p.page.screenshot({ path: path.join(OUT, 'nade-sim-' + tag + '.png') });
        const ev = await p.page.evaluate(() => { window.__ev = []; const b = window.__pt.bus; b.on('gadget', (e) => window.__ev.push(['gadget', e.g, !!e.mine])); b.on('boom', (e) => window.__ev.push(['boom', e.kind])); return true; });
        await tapNade(p.page);
        const thrown = await until(p.page, () => window.__ev.some((e) => e[0] === 'gadget' && e[1] === 'nade' && e[2]), null, 4000);
        check('a tap throws it', thrown && ev, await p.page.evaluate(() => window.__ev));
        const boom = await until(p.page, () => window.__ev.some((e) => e[0] === 'boom' && e[1] === 'nade'), null, 6000);
        check('and it goes off', boom, await p.page.evaluate(() => window.__ev));
        await sleep(300); s = await look(p.page);
        check('the count drops to 0 and the button greys out', s.badge === '0' && s.state === 'no' && /0 ready/.test(s.label) && s.energy < 3, [s.badge, s.state, s.label, s.energy]);
        await tapNade(p.page); await sleep(250); s = await look(p.page);
        check('a tap with none ready says so, without the word energy', /no grenade ready yet/i.test(s.prompt) && !/energy/i.test(s.prompt), s.prompt);
        const notes = await p.page.evaluate(() => [...document.querySelectorAll('.sc-toast, #hud .h-chips > *')].filter((n) => n.getClientRects().length && /grenade/i.test(n.textContent)).map((n) => n.textContent.trim()));
        check('and says it once: no second note in the corner', notes.length === 0, notes);
        await p.page.screenshot({ path: path.join(OUT, 'nade-sim-empty.png') });
        // the next one comes with time and tags: energy from the host
        const again = await until(p.page, () => document.querySelector('[data-act="g:nade"] .h-cost').textContent === '1', null, 45000);
        check('after a while (or a few tags) the next one is ready', again, (await look(p.page)).energy);
        // left-handed: mirrored, still clear of everything. Since SPEC 13.18 the grenade stands above Scope, on the
        // scope side (left for a right-handed player), so "the other side" is measured against where it was, not
        // against the left half of the screen as the first version of this check did.
        const righty = (await look(p.page)).nade;
        await p.page.evaluate(() => { window.__pt.G.cfg.lefty = true; }); await sleep(400); s = await look(p.page);
        check('left-handed: mirrored to the other side, covering nothing', /\blefty\b/.test(s.cls) && s.nade && righty && Math.abs(s.nade.l - (s.w - righty.r)) <= 1 && Math.abs(s.nade.r - (s.w - righty.l)) <= 1 && s.nade.t === righty.t
          && (s.nade.l + s.nade.r) / 2 > s.w / 2 !== (righty.l + righty.r) / 2 > s.w / 2 && s.hit.length === 0, [righty, s.nade, s.hit]);
        await p.page.evaluate(() => { window.__pt.G.cfg.lefty = false; });
        // pro controls keep the price tag
        await p.page.evaluate(() => { window.__pt.G.cfg.controls = 'pro'; }); await sleep(400); s = await look(p.page);
        check('pro controls: the button shows its price as before, with the other gear', !/\bsimple\b/.test(s.cls) && s.badge === '3' && s.others.length === 5 && /3 energy/.test(s.label), [s.badge, s.others, s.label]);
        await p.page.evaluate(() => { window.__pt.G.cfg.controls = 'simple'; });
      }
      const errs = await p.page.evaluate(() => window.__pt.errors.slice(0, 4));
      check(tag + ': no errors', !p.errors.length && !errs.length, [p.errors.slice(0, 3), errs]);
      await p.ctx.close();
    }
    await browser.close();
    // ---- the real world: a room, a drone in front, the thrower is inside the blast and is not hurt
    browser = await chromium.launch({ args: [...ARGS, '--use-file-for-fake-video-capture=' + clipFile('room')] });
    const p = await newPage(browser, { w: 844, h: 390, touch: true });
    await p.page.addInitScript(fakePhone, { abs: true, gps: true, lat: 24.86, lon: 67.01, acc: 4 });
    await p.page.goto(base + '&local=1&seed=7'); await p.page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 });
    await p.page.evaluate(() => { window.__pt.G.cfg.arSafety = true; return window.__pt.mods.Flow.practice({ world: 'ar', space: 'room', mode: 'horde', botCount: 3, botLevel: 1, mins: 3 }); });
    check('room: reaches play', await until(p.page, () => window.__pt.G.phase === 'play' && window.__pt.G.world === 'ar', null, 25000), await p.page.evaluate(() => [window.__pt.G.phase, window.__pt.G.world]));
    await until(p.page, () => [...window.__pt.G.players.values()].some((q) => q.foe && q.alive), null, 15000);
    await sleep(600);
    let s = await look(p.page);
    check('room: the grenade is there, covering nothing', !!s.nade && s.hit.length === 0 && s.badge === '1', [s.nade, s.hit, s.badge, s.cls]);
    await p.page.screenshot({ path: path.join(OUT, 'nade-room.png') });
    // hold the phone level, a little beside the nearest drone, and throw: nobody is in the sights
    const aim = await p.page.evaluate(() => {
      const pt = window.__pt, G = pt.G; let best = null, bd = 1e9;
      for (const q of G.players.values()) { if (!q.foe || !q.alive) continue; const d = Math.hypot(q.rx - G.self.x, q.rz - G.self.z); if (d < bd) { bd = d; best = q; } }
      if (!best) return null;
      window.__hurt = []; pt.bus.on('damage', (e) => window.__hurt.push([e.me ? 'me' : e.id || 'other', e.amt, e.src || e.w || '']));
      window.__boom = 0; pt.bus.on('boom', (e) => { if (e.kind === 'nade') window.__boom++; });
      window.__to = null; pt.bus.on('gadget', (e) => { if (e.mine && e.g === 'nade' && e.to) window.__to = [e.to[0], e.to[2]]; });
      const yaw = Math.atan2(best.rx - G.self.x, -(best.rz - G.self.z)) * 180 / Math.PI;
      return { id: best.id, d: +bd.toFixed(1), hp: best.hp, yaw, me: [G.self.x, G.self.z] };
    });
    check('room: a drone is close by', !!aim && aim.d <= 8.5, aim);
    if (aim) {
      let free = false;
      for (const off of [25, -25, 40, -40]) {
        await p.page.evaluate((y) => window.__phone.look(y, 0, 0), aim.yaw + off);
        await sleep(450);
        free = await p.page.evaluate(() => { const s = window.__pt.G.self; return !s.target && Math.abs(s.pitch) < 2; });
        if (free) break;
      }
      check('room: the phone is level and nobody is in the sights', free, await p.page.evaluate(() => { const s = window.__pt.G.self; return [s.yaw, s.pitch, s.target && s.target.id]; }));
      await tapNade(p.page);
      const used = await until(p.page, () => !!window.__to, null, 3000);
      check('room: the throw goes out', used === true, used);
      const far = await p.page.evaluate(() => { const s = window.__pt.G.self, t = window.__to; return t ? Math.hypot(t[0] - s.x, t[1] - s.z) : -1; });
      check('room: a level phone throws no farther than the room (6 m), not to the horizon', far > 5.4 && far < 6.3, far);
      const boom = await until(p.page, () => window.__boom > 0, null, 6000);
      await sleep(400);
      const after = await p.page.evaluate((id) => { const G = window.__pt.G, q = G.players.get(id); return { hp: G.self.hp, foe: q ? [q.alive, q.hp] : null, hurt: window.__hurt.slice(0, 8) }; }, aim.id);
      check('room: it goes off and the drone is hurt or gone', boom && (!after.foe || !after.foe[0] || after.foe[1] < aim.hp), [aim, after]);
      const mine = after.hurt.filter((e) => e[0] === 'me' && /nade/.test(String(e[2])));
      check('room: my own blast does not hurt me, although I stand inside it', mine.length === 0, after);
      await p.page.screenshot({ path: path.join(OUT, 'nade-room-after.png') });
    }
    const errs = await p.page.evaluate(() => window.__pt.errors.slice(0, 4));
    check('room: no errors', !p.errors.length && !errs.length, [p.errors.slice(0, 3), errs]);
    await p.ctx.close();
  } finally { await browser.close(); await srv.close(); }
  console.log((bad ? 'FAIL' : 'PASS') + '  nade  (' + (checks.length - bad) + '/' + checks.length + ' checks)');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.log('FAIL nade crashed: ' + (e && e.stack || e)); process.exit(1); });
