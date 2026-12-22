// Plays the real page like a person would and reports what broke. Used after every integration step.
//   node tools/playtest.cjs [scenario ...] [--no-build] [--secs 25] [--json out.json]
// Scenarios (default: all of the fast ones): boot, ffa, team, zone, horde, touch, desktop, end, sizes, mp, mpnet
// Each scenario returns { name, ok, checks: [{ what, ok, got }], shots: [...] }. Exit code 1 when any check fails.
// Screenshots land in shots/pt-<scenario>-<label>.png — look at them with the Read tool.
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const { ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { newPage, sleep } = require('./browser.cjs');

const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const argv = process.argv.slice(2);
const flag = (k) => argv.includes('--' + k);
const opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const SECS = +opt('secs', 25);
const VALUE_FLAGS = ['--secs', '--json'];
const wanted = argv.filter((a, i) => !a.startsWith('--') && !VALUE_FLAGS.includes(argv[i - 1]));
const SHOTS = path.join(ROOT, 'shots');

/** In-page helpers, installed once per page as window.__t. Everything here uses only SPEC'd state and methods. */
function installHelpers() {
  const pt = window.__pt, G = pt.G, bus = pt.bus, M = pt.mods, A = pt.Arena, C = pt.C;
  const ev = {}, log = [];
  const names = ['phase', 'shot', 'hitconfirm', 'damage', 'kill', 'streak', 'spawn', 'reload', 'swap', 'dry', 'gadget', 'boom', 'blind', 'turret', 'drop', 'zone', 'wave', 'say', 'energy', 'result', 'toast', 'pause', 'net', 'quality'];
  for (const n of names) bus.on(n, (p) => { ev[n] = (ev[n] || 0) + 1; if (log.length < 400 && n !== 'shot') log.push([n, JSON.stringify(p || {}).slice(0, 160)]); });
  const mine = { shots: 0, hits: 0, kills: 0, hurt: 0, deaths: 0 };
  bus.on('shot', (p) => { if (p && p.mine) mine.shots++; });
  bus.on('hitconfirm', () => { mine.hits++; });
  bus.on('kill', (p) => { if (p && p.mine) mine.kills++; if (p && p.me) mine.deaths++; });
  bus.on('damage', (p) => { if (p && p.me) mine.hurt++; });
  const DEG = Math.PI / 180;
  const foes = () => [...G.players.values()].filter((p) => !p.isMe && p.foe && p.alive);
  const dist = (p) => Math.hypot(p.rx - G.self.x, p.rz - G.self.z);
  function visibleFoe() {
    let best = null, bd = 1e9;
    for (const p of foes()) {
      if (p.guard) continue;
      const d = dist(p);
      if (d < bd && A.los(G.world, G.self.x, C.EYE, G.self.z, p.rx, 1.0, p.rz)) { best = p; bd = d; }
    }
    return best;
  }
  function aimAt(x, y, z) {
    const dx = x - G.self.x, dy = y - C.EYE, dz = z - G.self.z, h = Math.hypot(dx, dz);
    G.self.yaw = ((Math.atan2(dx, -dz) / DEG) % 360 + 360) % 360; G.self.pitch = Math.atan2(dy, h) / DEG;
  }
  let auto = null;
  /** Aim-bot driver: looks at the nearest visible foe and pulls the trigger. Movement comes from real key presses. */
  function autoplay(on, o = {}) {
    if (auto) { clearInterval(auto); auto = null; }
    if (!on) return;
    auto = setInterval(() => {
      if (G.phase !== 'play' || !G.self.alive || G.paused) return;
      const s = G.self, t = visibleFoe();
      if (s.ammo[s.weapon] <= 0 && !(s.reloadUntil > G.now)) { M.Client.reload(); return; }
      if (!t) { if (o.spin) s.yaw = (s.yaw + 6) % 360; return; }
      aimAt(t.rx, o.head ? C.HEAD_Y : 1.0, t.rz);
      M.Client.fire();
      if (o.gadgets && s.energy >= 3 && dist(t) > 7 && dist(t) < 22) M.Client.useGadget('nade');
    }, 60);
  }
  const rects = (sel) => [...document.querySelectorAll(sel)].map((el) => {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    const shown = r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05;
    return { key: el.dataset.act || el.id || el.className, x: r.left, y: r.top, w: r.width, h: r.height, shown };
  });
  /** Touch controls must not overlap each other and must be at least 44 px. */
  function touchLayout() {
    const r = rects('#hud [data-act], #stickZone').filter((a) => a.shown), bad = [];
    const hit = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 3 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 3;
    for (let i = 0; i < r.length; i++) {
      if (r[i].key !== 'stickZone' && (r[i].w < 43.5 || r[i].h < 43.5)) bad.push('small ' + r[i].key + ' ' + Math.round(r[i].w) + 'x' + Math.round(r[i].h));
      const vw = window.innerWidth, vh = window.innerHeight;
      if (r[i].x < -1 || r[i].y < -1 || r[i].x + r[i].w > vw + 1 || r[i].y + r[i].h > vh + 1) bad.push('offscreen ' + r[i].key);
      for (let j = i + 1; j < r.length; j++) if (hit(r[i], r[j])) bad.push('overlap ' + r[i].key + ' / ' + r[j].key);
    }
    return { count: r.length, keys: r.map((a) => a.key), bad };
  }
  const centre = (sel) => { const el = document.querySelector(sel); if (!el) return null; const r = el.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2, w: r.width, h: r.height }; };
  function info() {
    const R = pt.ctx.R, ri = R && R.renderer && R.renderer.info;
    const me = G.players.get(G.meId);
    return {
      phase: G.phase, world: G.world, role: G.role, mode: G.set.mode, players: G.players.size, left: Math.round(G.clock.left),
      self: { x: +G.self.x.toFixed(2), z: +G.self.z.toFixed(2), yaw: +G.self.yaw.toFixed(1), hp: G.self.hp, alive: G.self.alive, weapon: G.self.weapon, ammo: G.self.ammo[G.self.weapon], energy: G.self.energy, lives: G.self.lives },
      me: me ? { k: me.k, d: me.d, score: me.score, team: me.team } : null,
      teamScore: G.teamScore, zone: G.ents.zone, wave: G.ents.wave, turrets: G.ents.turrets.length, drops: G.ents.drops.length,
      ev: { ...ev }, mine: { ...mine }, errors: pt.errors.slice(), frames: pt.frames, paused: G.paused,
      gl: ri ? { calls: ri.render.calls, tris: ri.render.triangles, geo: ri.memory.geometries, tex: ri.memory.textures, quality: R.quality } : null,
      result: G.result ? { reason: G.result.reason, winner: G.result.winner, board: (G.result.board || []).length } : null,
    };
  }
  /** Two open spots `gap` metres apart with a clear line between them (for face-to-face tests). */
  function openPair(gap = 6) {
    for (let r = 0; r < 20; r += 2) for (let a = 0; a < 360; a += 30) {
      const x = Math.sin(a * DEG) * r, z = -Math.cos(a * DEG) * r;
      if (!A.blocked(G.world, x, z) && !A.blocked(G.world, x, z + gap) && A.los(G.world, x, C.EYE, z, x, 1.0, z + gap) && A.los(G.world, x, 1.0, z, x, C.EYE, z + gap)) return { x, z, x2: x, z2: z + gap };
    }
    return null;
  }
  window.__t = { ev, log, mine, foes, visibleFoe, aimAt, autoplay, touchLayout, centre, info, rects, openPair };
  return true;
}

async function open(browser, url, o = {}) {
  const p = await newPage(browser, o);
  await p.page.goto(url);
  await p.page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 });
  await p.page.evaluate(installHelpers);
  return p;
}
const info = (page) => page.evaluate(() => window.__t.info());
const until = (page, fn, arg, ms = 15000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
// These scenarios play on the training range (the no-camera fallback); the real-world game is tested by tools/artest.cjs.
const practice = async (page, set) => { await page.evaluate((s) => window.__pt.mods.Flow.practice({ world: 'sim', ...s }), set); return until(page, () => window.__pt.G.phase === 'play', null, 20000); };

function scenario(name) {
  const s = { name, ok: true, checks: [], shots: [], notes: [] };
  s.check = (what, ok, got) => { s.checks.push({ what, ok: !!ok, got }); if (!ok) s.ok = false; return !!ok; };
  s.shot = async (page, label) => { const f = path.join(SHOTS, `pt-${name}-${label}.png`); await page.screenshot({ path: f }); s.shots.push(f); };
  s.clean = (p, i) => { s.check('no page errors', !p.errors.length, p.errors.slice(0, 5)); s.check('no module errors', !i.errors.length, i.errors.slice(0, 5)); };
  return s;
}

const SC = {
  /** Page boots, the home screen has its controls, nothing throws. */
  async boot(browser, base) {
    const s = scenario('boot'), p = await open(browser, base);
    await sleep(1200);
    const ids = await p.page.evaluate(() => ['btnPractice', 'btnHost', 'btnJoin', 'joinCode', 'nameInput'].filter((id) => !document.getElementById(id)));
    s.check('home controls exist', !ids.length, ids);
    const i = await info(p.page);
    s.check('phase is home', i.phase === 'home', i.phase);
    s.check('frames advance', i.frames > 10, i.frames);
    s.check('3D renderer is up', !!i.gl, i.gl);
    await s.shot(p.page, 'home');
    // The real button path: Practice must lead into a match (through a setup screen if there is one).
    await p.page.click('#btnPractice').catch(() => {});
    let inMatch = await until(p.page, () => ['countdown', 'play'].includes(window.__pt.G.phase), null, 1500);
    if (!inMatch) {
      await s.shot(p.page, 'practice-setup');
      const clicked = await p.page.evaluate(() => {
        const b = [...document.querySelectorAll('#screens button')].filter((x) => x.offsetParent && !x.disabled && /^(start|play|deploy|begin|go)\b/i.test(x.textContent.trim()));
        if (!b.length) return null; b[b.length - 1].click(); return b[b.length - 1].textContent.trim();
      });
      s.notes.push('practice setup start button: ' + clicked);
      inMatch = await until(p.page, () => ['countdown', 'play'].includes(window.__pt.G.phase), null, 12000);
    }
    s.check('Practice button starts a match', inMatch, (await info(p.page)).phase);
    s.notes.push('practice from the button started in world: ' + (await info(p.page)).world);
    await sleep(700); await s.shot(p.page, 'countdown');
    s.clean(p, await info(p.page));
    await p.ctx.close(); return s;
  },

  /** One full firefight per mode: shots land, drones react and fight back, mode state exists. */
  async mode(browser, base, mode) {
    const s = scenario(mode), p = await open(browser, base + '&seed=7', { touch: false, w: 1280, h: 720 });
    const set = { mode, botCount: mode === 'horde' ? 0 : 5, botLevel: 2, mins: 3 };
    s.check('reaches play', await practice(p.page, set), (await info(p.page)).phase);
    await sleep(600); await s.shot(p.page, 'start');
    const i0 = await info(p.page);
    s.check('players present', mode === 'horde' ? i0.players >= 1 : i0.players === 6, i0.players);
    if (mode === 'team' || mode === 'zone') s.check('I am on Ember', i0.me && i0.me.team === 1, i0.me);
    await p.page.evaluate(() => window.__t.autoplay(true, { spin: true, gadgets: true }));
    await p.page.keyboard.down('w');
    let mid = null;
    for (let t = 0; t < SECS; t += 2.5) {
      await sleep(2500);
      if (t === 5) { await p.page.keyboard.up('w'); await p.page.keyboard.down('d'); }
      if (t === 10) { await p.page.keyboard.up('d'); await p.page.keyboard.down('s'); }
      if (t === 15) await p.page.keyboard.up('s');
      const i = await info(p.page);
      if (!mid && i.mine.hits > 0) { mid = i; await s.shot(p.page, 'fight'); }
    }
    await p.page.keyboard.up('w').catch(() => {});
    const i = await info(p.page);
    await s.shot(p.page, 'late');
    s.check('I fired', i.mine.shots > 5, i.mine.shots);
    s.check('my shots were confirmed by the host', i.mine.hits > 0, i.mine.hits);
    s.check('I tagged a drone', i.mine.kills > 0 || (i.me && i.me.k > 0), i.mine);
    s.check('drones shot back at me', i.mine.hurt > 0, i.mine.hurt);
    s.check('I moved', Math.hypot(i.self.x - i0.self.x, i.self.z - i0.self.z) > 1 || i.mine.deaths > 0, [i0.self, i.self]);
    s.check('damage events flow', (i.ev.damage || 0) > 0, i.ev.damage);
    s.check('spawn events flow', (i.ev.spawn || 0) > 0, i.ev.spawn);
    s.check('announcer spoke', (i.ev.say || 0) > 0, i.ev.say);
    if (mode === 'zone') s.check('zone exists', !!i.zone && i.zone.r > 0, i.zone);
    if (mode === 'horde') { s.check('wave state exists', !!i.wave && i.wave.n >= 1, i.wave); s.check('I have lives', i.self.lives > 0 || i.mine.deaths > 0, i.self.lives); }
    if (mode === 'team') s.check('team score moves', i.teamScore[1] + i.teamScore[2] > 0, i.teamScore);
    s.check('draw calls within budget (<= 140)', !i.gl || i.gl.calls <= 140, i.gl);
    s.check('triangles within budget (<= 250k)', !i.gl || i.gl.tris <= 250000, i.gl);
    s.notes.push('events ' + JSON.stringify(i.ev)); s.notes.push('gl ' + JSON.stringify(i.gl));
    s.clean(p, i);
    await p.ctx.close(); return s;
  },

  /** Phone: thumbs only. Fire button, stick, look-drag, ADS, reload, swap, gadget, pause, layout. */
  async touch(browser, base) {
    const s = scenario('touch'), p = await open(browser, base + '&seed=3', { w: 844, h: 390, touch: true });
    s.check('reaches play', await practice(p.page, { mode: 'ffa', botCount: 3, botLevel: 1, mins: 3 }), (await info(p.page)).phase);
    await sleep(900);
    const need = ['hudHp', 'hudAmmo', 'hudClock', 'hudEnergy', 'hudScore', 'hudFeed', 'hudBoard', 'stickZone'];
    const missing = await p.page.evaluate((ids) => ids.filter((id) => !document.getElementById(id)), need);
    s.check('HUD ids exist', !missing.length, missing);
    const acts = await p.page.evaluate(() => [...document.querySelectorAll('#hud [data-act]')].map((e) => e.dataset.act));
    const wantActs = ['fire', 'ads', 'reload', 'swap', 'pause', 'board', 'g:shield', 'g:flash', 'g:nade', 'g:rocket', 'g:turret', 'g:strike'];
    s.check('touch controls exist', wantActs.every((a) => acts.includes(a)), wantActs.filter((a) => !acts.includes(a)));
    const lay = await p.page.evaluate(() => window.__t.touchLayout());
    s.check('touch layout has no overlaps / small targets', !lay.bad.length, lay.bad);
    // The default play screen is the simple one: scope, fire and reload (the ammo plate swaps, pause is a system control).
    const shown = lay.keys.filter((k) => k !== 'stickZone').sort();
    s.check('simple play screen: scope, fire and reload only', shown.join() === ['ads', 'fire', 'pause', 'reload', 'swap'].join(), shown);
    await s.shot(p.page, 'hud');
    const cdp = await p.ctx.newCDPSession(p.page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, id) => ({ x: Math.round(q.x), y: Math.round(q.y), id: q.id == null ? id : q.id })) });
    const c = (sel) => p.page.evaluate((q) => window.__t.centre(q), sel);
    // Stick: push up -> walk forward.
    const st = await c('#stickZone'), a0 = await info(p.page);
    if (st) {
      const sx = st.x, sy = st.y + st.h * 0.2;
      await touch('touchStart', [{ x: sx, y: sy }]);
      for (let k = 1; k <= 6; k++) { await touch('touchMove', [{ x: sx, y: sy - k * 10 }]); await sleep(30); }
      await sleep(250);
      const inp = await p.page.evaluate(() => ({ mz: window.__pt.G.input.mz, mx: window.__pt.G.input.mx, touch: window.__pt.G.input.touch }));
      s.check('stick up gives forward input', inp.mz > 0.5, inp);
      await sleep(700); await s.shot(p.page, 'stick');
      await touch('touchEnd', []);
      const a1 = await info(p.page);
      s.check('stick moves the player', Math.hypot(a1.self.x - a0.self.x, a1.self.z - a0.self.z) > 0.8, [a0.self, a1.self]);
      await sleep(200);
      const rest = await p.page.evaluate(() => window.__pt.G.input.mz);
      s.check('stick releases to zero', Math.abs(rest) < 0.05, rest);
    }
    // Look-drag on empty stage: drag right -> yaw increases (turn right).
    const y0 = (await info(p.page)).self.yaw, W = 844, H = 390;
    await touch('touchStart', [{ x: W * 0.55, y: H * 0.4 }]);
    for (let k = 1; k <= 8; k++) { await touch('touchMove', [{ x: W * 0.55 + k * 12, y: H * 0.4 }]); await sleep(25); }
    await touch('touchEnd', []); await sleep(150);
    const y1 = (await info(p.page)).self.yaw, dy = ((y1 - y0 + 540) % 360) - 180;
    s.check('drag right turns right', dy > 5 && dy < 80, dy);
    // Fire (held).
    const fb = await c('#hud [data-act="fire"]'), f0 = await info(p.page);
    await touch('touchStart', [{ x: fb.x, y: fb.y }]); await sleep(900); await touch('touchEnd', []);
    const f1 = await info(p.page);
    s.check('holding Fire shoots', f1.mine.shots - f0.mine.shots >= 3, f1.mine.shots - f0.mine.shots);
    await s.shot(p.page, 'fired');
    // Reload, and the ammo plate swaps blasters.
    const rb = await c('#hud [data-act="reload"]'); await p.page.touchscreen.tap(rb.x, rb.y); await sleep(200);
    s.check('Reload button reloads', await p.page.evaluate(() => window.__pt.G.self.reloadUntil > window.__pt.G.now || (window.__t.ev.reload || 0) > 0), (await info(p.page)).ev.reload);
    await sleep(2000);
    const w0 = (await info(p.page)).self.weapon, sb = await c('#hudAmmo');
    await p.page.touchscreen.tap(sb.x, sb.y); await sleep(700);
    s.check('tapping the ammo plate swaps blasters', (await info(p.page)).self.weapon !== w0, [(await info(p.page)).self.weapon, w0]);
    await s.shot(p.page, 'swapped');
    // Pro controls (a setting): aim, swap and gear buttons come back.
    await p.page.evaluate(() => { window.__pt.G.cfg.controls = 'pro'; }); await sleep(500);
    const layPro = await p.page.evaluate(() => window.__t.touchLayout());
    s.check('pro layout has no overlaps / small targets', !layPro.bad.length, layPro.bad);
    await s.shot(p.page, 'hud-pro');
    // ADS toggles.
    const ab = await c('#hud [data-act="ads"]');
    await p.page.touchscreen.tap(ab.x, ab.y); await sleep(500);
    s.check('ADS button aims', await p.page.evaluate(() => window.__pt.G.self.ads > 0.6), await p.page.evaluate(() => window.__pt.G.self.ads));
    await s.shot(p.page, 'ads');
    await p.page.touchscreen.tap(ab.x, ab.y); await sleep(400);
    s.check('ADS button releases', await p.page.evaluate(() => window.__pt.G.self.ads < 0.4), await p.page.evaluate(() => window.__pt.G.self.ads));
    // Swap button + gear.
    const w1 = (await info(p.page)).self.weapon, sb2 = await c('#hud .h-swap');
    await p.page.touchscreen.tap(sb2.x, sb2.y); await sleep(700);
    s.check('Swap button swaps', (await info(p.page)).self.weapon !== w1, [(await info(p.page)).self.weapon, w1]);
    const gb = await c('#hud [data-act="g:shield"]'), g0 = (await info(p.page)).ev.gadget || 0;
    await p.page.touchscreen.tap(gb.x, gb.y); await sleep(500);
    s.check('Shield button works', ((await info(p.page)).ev.gadget || 0) > g0, (await info(p.page)).self.energy);
    await s.shot(p.page, 'shield');
    // Scoreboard (held) and pause.
    const bb = await c('#hud [data-act="board"]');
    await touch('touchStart', [{ x: bb.x, y: bb.y }]); await sleep(400); await s.shot(p.page, 'board'); await touch('touchEnd', []);
    const pb = await c('#hud [data-act="pause"]'); await p.page.touchscreen.tap(pb.x, pb.y); await sleep(500);
    s.check('Pause button pauses', await p.page.evaluate(() => window.__pt.G.paused === true), await p.page.evaluate(() => window.__pt.G.paused));
    await s.shot(p.page, 'paused');
    await p.page.evaluate(() => window.__pt.mods.Flow.pause(false)); await sleep(300);
    s.clean(p, await info(p.page));
    await p.ctx.close(); return s;
  },

  /** Desktop: keyboard + mouse. */
  async desktop(browser, base) {
    const s = scenario('desktop'), p = await open(browser, base + '&seed=5', { w: 1280, h: 720, touch: false });
    s.check('reaches play', await practice(p.page, { mode: 'ffa', botCount: 3, botLevel: 1, mins: 3 }), (await info(p.page)).phase);
    await sleep(700);
    const a0 = await info(p.page);
    await p.page.keyboard.down('w'); await sleep(900); await p.page.keyboard.up('w');
    const a1 = await info(p.page), yaw = a0.self.yaw * Math.PI / 180;
    const fwd = (a1.self.x - a0.self.x) * Math.sin(yaw) + (a1.self.z - a0.self.z) * -Math.cos(yaw);
    s.check('W walks forward', fwd > 1.2 || Math.hypot(a1.self.x - a0.self.x, a1.self.z - a0.self.z) > 0.6, { fwd, a0: a0.self, a1: a1.self });
    await p.page.mouse.move(640, 360); await p.page.mouse.down(); await sleep(700); await p.page.mouse.up();
    const f1 = await info(p.page);
    s.check('mouse button shoots', f1.mine.shots >= 2, f1.mine.shots);
    await p.page.keyboard.press('r'); await sleep(200);
    s.check('R reloads', ((await info(p.page)).ev.reload || 0) > 0 || await p.page.evaluate(() => window.__pt.G.self.reloadUntil > window.__pt.G.now), (await info(p.page)).ev.reload);
    await sleep(2000);
    const w0 = (await info(p.page)).self.weapon; await p.page.keyboard.press('q'); await sleep(700);
    s.check('Q swaps', (await info(p.page)).self.weapon !== w0, (await info(p.page)).self.weapon);
    const g0 = (await info(p.page)).ev.gadget || 0; await p.page.keyboard.press('1'); await sleep(400);
    s.check('1 uses the shield', ((await info(p.page)).ev.gadget || 0) > g0, (await info(p.page)).self.energy);
    await p.page.keyboard.down('Tab'); await sleep(350); await s.shot(p.page, 'board'); await p.page.keyboard.up('Tab');
    await s.shot(p.page, 'play');
    await p.page.keyboard.press('p'); await sleep(400);
    s.check('P pauses', await p.page.evaluate(() => window.__pt.G.paused === true), await p.page.evaluate(() => window.__pt.G.paused));
    await s.shot(p.page, 'paused');
    s.clean(p, await info(p.page));
    await p.ctx.close(); return s;
  },

  /** A whole match to the end screen, then Play again. Uses the horde mode with no lives to end fast when possible. */
  async end(browser, base) {
    const s = scenario('end'), p = await open(browser, base + '&seed=11', { w: 844, h: 390, touch: true });
    s.check('reaches play', await practice(p.page, { mode: 'ffa', botCount: 4, botLevel: 3, mins: 3 }), (await info(p.page)).phase);
    // Let the clock run out quickly: ask the host to shorten the match (test-only poke at host state).
    await p.page.evaluate(() => { const H = window.__pt.mods.Host.H; if (H) { for (const k of ['endAt', 'endsAt', 'playUntil', 'until', 'tEnd']) if (typeof H[k] === 'number') H[k] = H.now + 6; if (typeof H.left === 'number') H.left = 6; } });
    await p.page.evaluate(() => window.__t.autoplay(true, { spin: true }));
    const ended = await until(p.page, () => window.__pt.G.phase === 'end', null, 200000);
    s.check('match reaches the end screen', ended, (await info(p.page)).left);
    await sleep(1500);
    const i = await info(p.page);
    s.check('result is set', !!i.result && i.result.board > 0, i.result);
    s.check('end title exists', await p.page.evaluate(() => { const e = document.getElementById('endTitle'); return !!e && e.textContent.trim().length > 0; }), null);
    s.check('result event fired', (i.ev.result || 0) > 0, i.ev.result);
    await s.shot(p.page, 'end');
    const xp = await p.page.evaluate(() => window.__pt.G.profile.xp);
    s.check('XP was awarded', xp > 0, xp);
    await p.page.click('#btnAgain').catch(() => {});
    s.check('Play again starts a new match', await until(p.page, () => ['countdown', 'play'].includes(window.__pt.G.phase), null, 15000), (await info(p.page)).phase);
    await sleep(600);
    await p.page.evaluate(() => window.__pt.mods.Flow.leave()); await sleep(600);
    s.check('leaving returns home', (await info(p.page)).phase === 'home', (await info(p.page)).phase);
    await s.shot(p.page, 'home-again');
    s.clean(p, await info(p.page));
    await p.ctx.close(); return s;
  },

  /** Every supported screen size: home + play screenshots, touch layout check, portrait rotation. */
  async sizes(browser, base) {
    const s = scenario('sizes');
    for (const [w, h] of [[640, 360], [667, 375], [844, 390], [932, 430], [1280, 720], [390, 844]]) {
      const p = await open(browser, base + '&seed=2', { w, h, touch: w < 1000 }), tag = w + 'x' + h;
      await sleep(700); await s.shot(p.page, 'home-' + tag);
      s.check('play at ' + tag, await practice(p.page, { mode: 'team', botCount: 5, botLevel: 2, mins: 3 }), (await info(p.page)).phase);
      await sleep(1500);
      if (w < 1000) { const lay = await p.page.evaluate(() => window.__t.touchLayout()); s.check('layout ok at ' + tag, !lay.bad.length && lay.count >= 5, lay.bad.length ? lay.bad : lay.count); }
      if (h > w) s.check('portrait is rotated to landscape', await p.page.evaluate(() => window.__pt.View.rot === 90 && window.__pt.View.w > window.__pt.View.h), await p.page.evaluate(() => [window.__pt.View.rot, window.__pt.View.w, window.__pt.View.h]));
      await s.shot(p.page, 'play-' + tag);
      s.clean(p, await info(p.page));
      await p.ctx.close();
    }
    return s;
  },

  /** Two players in one match. local = BroadcastChannel in one browser context; otherwise the real relay over the network. */
  async mp(browser, base, net) {
    const s = scenario(net ? 'mpnet' : 'mp'), q = net ? '' : '&local=1';
    const a = await open(browser, base + q, { w: 844, h: 390, touch: true });
    await a.page.evaluate(() => { const g = window.__pt.G; g.profile.name = 'ALPHA'; });
    let code = null, err = null;
    try { code = await a.page.evaluate(() => window.__pt.mods.Flow.host({ mode: 'ffa', world: 'sim', mins: 3 })); } catch (e) { err = e.message; }
    s.check('host opens a lobby', /^[A-Z]{4}$/.test(code || ''), err || code);
    if (!code) { s.clean(a, await info(a.page)); await a.ctx.close(); return s; }
    await until(a.page, () => window.__pt.G.phase === 'lobby', null, 8000);
    await sleep(500); await s.shot(a.page, 'lobby-host');
    s.check('lobby shows the code', await a.page.evaluate((c) => { const e = document.getElementById('lobbyCode'); return !!e && e.textContent.replace(/\s/g, '').includes(c); }, code), code);
    // The guest: same context for the local transport (BroadcastChannel), its own context for the real network.
    let b;
    if (net) b = await open(browser, base + q, { w: 844, h: 390, touch: true });
    else { const page = await a.ctx.newPage(); const errors = [], logs = []; page.on('pageerror', (e) => errors.push(String(e.message || e))); await page.addInitScript(() => { try { window.localStorage.removeItem('prismtag2:profile'); } catch (e) { /* none */ } }); await page.goto(base + q); await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 }); await page.evaluate(installHelpers); b = { page, ctx: null, errors, logs }; }
    await b.page.evaluate(() => { window.__pt.G.profile.name = 'BRAVO'; });
    let jerr = null;
    try { await b.page.evaluate((c) => window.__pt.mods.Flow.join(c), code); } catch (e) { jerr = e.message; }
    s.check('guest joins by code', !jerr, jerr);
    const both = await until(a.page, () => window.__pt.G.lobby.players.length === 2, null, 30000);
    s.check('host sees two players in the lobby', both, await a.page.evaluate(() => window.__pt.G.lobby.players.map((x) => x.name)));
    s.check('guest sees two players in the lobby', await until(b.page, () => window.__pt.G.lobby.players.length === 2 && window.__pt.G.phase === 'lobby', null, 15000), await b.page.evaluate(() => [window.__pt.G.phase, window.__pt.G.lobby.players.length]));
    await sleep(500); await s.shot(b.page, 'lobby-guest');
    s.check('host can start', await a.page.evaluate(() => window.__pt.G.lobby.canStart), await a.page.evaluate(() => window.__pt.G.lobby.why));
    await a.page.evaluate(() => window.__pt.mods.Flow.start());
    s.check('host reaches play', await until(a.page, () => window.__pt.G.phase === 'play', null, 20000), (await info(a.page)).phase);
    s.check('guest reaches play', await until(b.page, () => window.__pt.G.phase === 'play', null, 20000), (await info(b.page)).phase);
    await sleep(800);
    // The guest walks; the host must see them move.
    const gid = await b.page.evaluate(() => window.__pt.G.meId);
    const seen0 = await a.page.evaluate((id) => { const q2 = window.__pt.G.players.get(id); return q2 ? [q2.rx, q2.rz] : null; }, gid);
    await b.page.bringToFront(); await b.page.keyboard.down('w'); await sleep(1500); await b.page.keyboard.up('w');
    await sleep(400);
    const seen1 = await a.page.evaluate((id) => { const q2 = window.__pt.G.players.get(id); return q2 ? [q2.rx, q2.rz] : null; }, gid);
    s.check('host sees the guest move', seen0 && seen1 && Math.hypot(seen1[0] - seen0[0], seen1[1] - seen0[1]) > 0.8, [seen0, seen1]);
    // Put them face to face (test-only teleport of both local players), then the host tags the guest.
    const pair = await a.page.evaluate(() => window.__t.openPair(6));
    s.check('found an open lane for the duel', !!pair, pair);
    // The host refuses teleports (a record only moves at walking speed), so it places both players itself.
    const placed = await a.page.evaluate(([q2, id]) => { const H = window.__pt.mods.Host; return [H._place(id, q2.x, q2.z, 180), H._place(window.__pt.G.meId, q2.x2, q2.z2, 0)]; }, [pair, gid]);
    s.check('host places both players for the duel', placed[0] && placed[1], placed);
    await until(b.page, (q2) => Math.hypot(window.__pt.G.self.x - q2.x, window.__pt.G.self.z - q2.z) < 0.6, pair, 15000);
    await sleep(1200);
    const where = await a.page.evaluate((id) => { const q2 = window.__pt.G.players.get(id); return q2 ? [+q2.rx.toFixed(1), +q2.rz.toFixed(1)] : null; }, gid);
    s.check('host sees the guest at the duel spot', where && Math.hypot(where[0] - pair.x, where[1] - pair.z) < 1.5, [where, pair]);
    await a.page.bringToFront();
    await a.page.evaluate(() => window.__t.autoplay(true, {}));
    const tagged = await until(b.page, () => window.__t.mine.deaths > 0, null, 25000);
    await a.page.evaluate(() => window.__t.autoplay(false));
    const ia = await info(a.page), ib = await info(b.page);
    s.check('host shots hurt the guest', ib.mine.hurt > 0, ib.mine);
    s.check('host tags the guest', tagged && ia.mine.kills > 0, [ia.mine, ib.mine]);
    s.check('guest sees the host shooting', (ib.ev.shot || 0) > 0, ib.ev.shot);
    await s.shot(a.page, 'host-after-tag'); await s.shot(b.page, 'guest-down');
    s.check('guest respawns', await until(b.page, () => window.__pt.G.self.alive === true && window.__t.ev.spawn > 0, null, 12000), (await info(b.page)).self);
    // Guest leaves: the host must notice.
    await b.page.evaluate(() => window.__pt.mods.Flow.leave()); await sleep(1200);
    s.check('guest is home after leaving', (await info(b.page)).phase === 'home', (await info(b.page)).phase);
    s.clean(a, await info(a.page));
    s.check('guest has no module errors', !(await info(b.page)).errors.length && !b.errors.length, [(await info(b.page)).errors, b.errors]);
    await a.ctx.close(); if (b.ctx) await b.ctx.close(); return s;
  },
};

(async () => {
  if (!flag('no-build')) execFileSync('node', [path.join(ROOT, 'build.cjs')], { stdio: 'inherit' });
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = await startServer(0), base = srv.url + '/dist/index.html?test=1';
  const all = ['boot', 'ffa', 'team', 'zone', 'horde', 'touch', 'desktop', 'sizes', 'mp', 'end'];
  const list = wanted.length ? wanted : all;
  const needNet = list.includes('mpnet');
  const browser = await chromium.launch({ args: ARGS, proxy: needNet && process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY } : undefined });
  const out = [];
  for (const name of list) {
    const t0 = Date.now(); let r;
    try {
      if (['ffa', 'team', 'zone', 'horde'].includes(name)) r = await SC.mode(browser, base, name);
      else if (name === 'mp') r = await SC.mp(browser, base, false);
      else if (name === 'mpnet') r = await SC.mp(browser, base, true);
      else if (SC[name]) r = await SC[name](browser, base);
      else r = { name, ok: false, checks: [{ what: 'known scenario', ok: false, got: name }], shots: [], notes: [] };
    } catch (e) { r = { name, ok: false, checks: [{ what: 'scenario ran to the end', ok: false, got: String(e && e.message || e).split('\n')[0] }], shots: [], notes: [] }; }
    r.secs = Math.round((Date.now() - t0) / 1000); delete r.check; delete r.shot; delete r.clean;
    out.push(r);
    const bad = r.checks.filter((c) => !c.ok);
    console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  (${r.checks.length - bad.length}/${r.checks.length} checks, ${r.secs}s)`);
    for (const c of bad) console.log('   x ' + c.what + '  ->  ' + JSON.stringify(c.got).slice(0, 400));
  }
  await browser.close(); await srv.close();
  const file = opt('json', path.join(ROOT, '.tmp', 'playtest.json'));
  fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log('report: ' + file);
  process.exit(out.every((r) => r.ok) ? 0 : 1);
})();
