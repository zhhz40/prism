// Plays the real page like a person would and reports what broke. Used after every integration step.
//   node tools/playtest.cjs [scenario ...] [--no-build] [--secs 25] [--json out.json]
// Scenarios (default: all but mpnet): boot, ffa, team, zone, horde, touch, desktop, end, sizes, mp, shop, mpnet
//   shop = the whole money loop on a fresh profile: daily reward, match pay, shop, upgrades, boosts, store, codes, fair play.
// Each scenario returns { name, ok, checks: [{ what, ok, got }], shots: [...] }. Exit code 1 when any check fails.
// Screenshots land in shots/pt-<scenario>-<label>.png — look at them with the Read tool.
const path = require('path'), fs = require('fs'), os = require('os'), { execFileSync } = require('child_process'), { pathToFileURL } = require('url');
const { chromium } = require('playwright');
const { ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { newPage, sleep } = require('./browser.cjs');
const { fakePhone } = require('./artest.cjs');
/** One slow drag to the right on the empty middle of the stage. */
async function drag2(p, page, dx) {
  const cdp = await p.ctx.newCDPSession(page);
  const t = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, id) => ({ x: Math.round(q.x), y: Math.round(q.y), id })) });
  await t('touchStart', [{ x: 400, y: 170 }]);
  for (let k = 1; k <= 8; k++) { await t('touchMove', [{ x: 400 + dx * k / 8, y: 170 }]); await sleep(25); }
  await t('touchEnd', []); await sleep(300);
}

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

  /** Phone: the phone itself is the aim, on the training range too. A drag on the glass does not aim while its motion
   *  is live. An iPhone answers the motion question only inside a tap: the play screen offers that tap. */
  async aim(browser, base) {
    const s = scenario('aim');
    const wrap = (d) => ((d % 360) + 540) % 360 - 180;
    const openPhone = async (ios) => {
      const p = await newPage(browser, { w: 844, h: 390, touch: true });
      await p.ctx.addInitScript(fakePhone, { gps: false });
      if (ios) await p.ctx.addInitScript(() => {
        const quiet = () => { if (!window.__phone) return setTimeout(quiet, 2); window.__phone.on = false; }; quiet();
        window.__asked = []; window.__tapAt = -1e9;
        for (const n of ['pointerdown', 'touchstart', 'touchend', 'click']) window.addEventListener(n, (e) => { if (e.isTrusted) window.__tapAt = performance.now(); }, true);
        const ask = () => {
          const ok = performance.now() - window.__tapAt < 1000;           // a real finger, just now (a scripted call is not a tap)
          window.__asked.push(ok);
          if (!ok) return Promise.reject(new Error('NotAllowedError'));
          window.__phone.on = true; return Promise.resolve('granted');
        };
        window.DeviceOrientationEvent.requestPermission = ask;
        if (window.DeviceMotionEvent) window.DeviceMotionEvent.requestPermission = ask;
      });
      await p.page.goto(base + '&seed=5');
      await p.page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 });
      await p.page.evaluate(installHelpers);
      return p;
    };
    const state = (page) => page.evaluate(() => { const G = window.__pt.G, b = document.getElementById('btnAimAsk'); return { yaw: G.self.yaw, pitch: G.self.pitch, kick: G.self.kickPitch, alive: G.self.alive, spawns: window.__t.ev.spawn || 0, ok: G.pose.ok, world: G.world, phase: G.phase, offer: !!(b && b.offsetParent !== null && !b.closest('[hidden]')), motion: window.__pt.mods.Sensors.support().motion }; });
    const phone = (page, yaw, pitch) => page.evaluate(([y, t]) => window.__phone.look(y, t, 0), [yaw, pitch]);
    /** Do something while the player is up, and report how the view changed. Drones can tag the player out in the
     *  middle of it (the view then jumps to the new spawn): such a try does not count and is done again. */
    const change = async (page, act, wait = 900) => {
      for (let n = 0; n < 5; n++) {
        for (let k = 0; k < 80 && !(await state(page)).alive; k++) await sleep(250);
        await sleep(350);
        const a = await state(page); await act(); await sleep(wait); const b = await state(page);
        if (a.alive && b.alive && a.spawns === b.spawns) return { turn: wrap(b.yaw - a.yaw), pitch: b.pitch - b.kick, a, b };
      }
      return null;
    };

    // ---- a phone that needs no question (Android): the match opens and the phone is the aim
    const p = await openPhone(false), page = p.page;
    s.check('reaches play', await practice(page, { mode: 'ffa', botCount: 1, botLevel: 1, mins: 3 }), (await info(page)).phase);
    s.check('the phone is the aim on the training range, without a tap', await until(page, () => window.__pt.G.pose.ok && window.__pt.G.world === 'sim', null, 6000), await state(page));
    await phone(page, 0, 0); await sleep(900);
    let c = await change(page, () => phone(page, 30, 0));
    s.check('turning the phone 30° turns the view 30°', c && Math.abs(c.turn - 30) < 2, c && c.turn);
    c = await change(page, () => phone(page, 30, 14));
    s.check('tilting the phone up 14° tilts the view 14°, and turns nothing', c && Math.abs(c.pitch - 14) < 2 && Math.abs(c.turn) < 1.5, c && [c.pitch, c.turn]);
    c = await change(page, () => phone(page, -25, -9));
    s.check('and back the other way: 55° left, 9° down', c && Math.abs(c.turn + 55) < 2.5 && Math.abs(c.pitch + 9) < 2, c && [c.turn, c.pitch]);
    const cdp = await p.ctx.newCDPSession(page);
    const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((q, id) => ({ x: Math.round(q.x), y: Math.round(q.y), id })) });
    const drag = async (x, y, dx, dy) => { await touch('touchStart', [{ x, y }]); for (let k = 1; k <= 8; k++) { await touch('touchMove', [{ x: x + dx * k / 8, y: y + dy * k / 8 }]); await sleep(25); } await touch('touchEnd', []); };
    c = await change(page, () => drag(844 * 0.5, 390 * 0.45, 160, 60), 500);
    s.check('a drag on the glass does not aim', c && Math.abs(c.turn) < 1 && Math.abs(c.pitch + 9) < 2, c && [c.turn, c.pitch]);
    const fb = await page.evaluate(() => window.__t.centre('#hud [data-act="fire"]')), sb = await page.evaluate(() => window.__t.centre('#hud [data-act="ads"]'));
    const shots0 = (await info(page)).mine.shots;
    c = await change(page, () => drag(fb.x, fb.y, -90, -40), 500);
    s.check('a thumb sliding on Fire fires and does not aim', c && Math.abs(c.turn) < 2.5 && (await info(page)).mine.shots > shots0, c && [c.turn, (await info(page)).mine.shots - shots0]);
    await page.touchscreen.tap(sb.x, sb.y); await sleep(500);
    c = await change(page, () => phone(page, -15, -9));
    s.check('scoped in, the phone still turns the view one for one', c && Math.abs(c.turn - 10) < 2, c && c.turn);
    await page.touchscreen.tap(sb.x, sb.y); await sleep(300);
    s.check('no offer to switch motion on while it is on', !(await state(page)).offer);
    const lay = await page.evaluate(() => window.__t.touchLayout());
    s.check('touch layout has no overlaps / small targets', !lay.bad.length, lay.bad);
    await s.shot(page, 'range');
    s.clean(p, await info(page));
    await p.ctx.close();

    // ---- an iPhone whose match opens without a tap: one tap on the play screen switches the aim on
    const q = await openPhone(true), qp = q.page;
    s.check('iPhone: reaches play', await practice(qp, { mode: 'ffa', botCount: 1, botLevel: 1, mins: 3 }), (await info(qp)).phase);
    s.check('iPhone: asked outside a tap, the sensors stay off and the play screen offers the tap', await until(qp, () => { const b = document.getElementById('btnAimAsk'); return !!(b && b.offsetParent !== null) && !window.__pt.G.pose.ok; }, null, 9000), await state(qp));
    await phone(qp, 10, 0);
    const y0 = (await state(qp)).yaw;
    await drag2(q, qp, 160);
    const y1 = (await state(qp)).yaw;
    s.check('iPhone: until then a drag still aims (nobody is left without an aim)', Math.abs(wrap(y1 - y0)) > 4, wrap(y1 - y0));
    await s.shot(qp, 'offer');
    const lay2 = await qp.evaluate(() => { const el = document.getElementById('btnAimAsk'); if (!el) return { w: 0, h: 0, hit: ['no button'] }; const b = el.getBoundingClientRect(), hit = [...document.querySelectorAll('#hud [data-act]')].filter((e) => { const r = e.getBoundingClientRect(), cs = getComputedStyle(e); return r.width > 1 && cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.05 && !(r.right <= b.left || r.left >= b.right || r.bottom <= b.top || r.top >= b.bottom); }).map((e) => e.dataset.act); return { w: b.width, h: b.height, hit }; });
    s.check('iPhone: the offer is a full-size button clear of the play controls', lay2.h >= 44 && lay2.w >= 120 && !lay2.hit.length, lay2);
    const ab = await qp.evaluate(() => window.__t.centre('#btnAimAsk'));
    if (ab) await qp.touchscreen.tap(ab.x, ab.y);
    s.check('iPhone: one tap and the phone is the aim', await until(qp, () => window.__pt.G.pose.ok, null, 6000), await state(qp));
    await sleep(600);
    s.check('iPhone: the offer is gone', !(await state(qp)).offer);
    s.check('iPhone: the question was asked inside the tap', (await qp.evaluate(() => window.__asked)).some(Boolean), await qp.evaluate(() => window.__asked));
    c = await change(qp, () => phone(qp, 50, 6));
    s.check('iPhone: turning the phone 40° turns the view 40°', c && Math.abs(c.turn - 40) < 2.5 && Math.abs(c.pitch - 6) < 2, c && [c.turn, c.pitch]);
    s.clean(q, await info(qp));
    await q.ctx.close();
    return s;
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
    // Drones can tag the standing player out in the middle of a check. A tap only counts while the player is up:
    // wait for them to be back, tap, and tap again (twice at most) if they were tagged out before it could take effect.
    const lives = () => p.page.evaluate(() => (window.__pt.G.self.alive ? 1 : 0) + 2 * (window.__t.ev.spawn || 0));
    const tapUp = async (pt, wait, ok, before) => {
      for (let n = 0; n < 3; n++) {
        for (let k = 0; k < 60 && !((await lives()) & 1); k++) await sleep(250);
        const l0 = await lives(), was = before ? await before() : null;
        await p.page.touchscreen.tap(pt.x, pt.y); await sleep(wait);
        if (await ok(was)) return true;
        if ((await lives()) === l0) return false;
      }
      return false;
    };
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
    s.check('ADS button aims', await tapUp(ab, 500, () => p.page.evaluate(() => window.__pt.G.self.ads > 0.6)), await p.page.evaluate(() => window.__pt.G.self.ads));
    await s.shot(p.page, 'ads');
    await p.page.touchscreen.tap(ab.x, ab.y); await sleep(400);
    s.check('ADS button releases', await p.page.evaluate(() => window.__pt.G.self.ads < 0.4), await p.page.evaluate(() => window.__pt.G.self.ads));
    // Swap button + gear.
    const w1 = (await info(p.page)).self.weapon, sb2 = await c('#hud .h-swap');
    const inHand = async () => (await info(p.page)).self.weapon;   // read again before every tap: a respawn puts the first blaster back in hand
    s.check('Swap button swaps', await tapUp(sb2, 700, async (was) => (await inHand()) !== was, inHand), [await inHand(), w1]);
    const gb = await c('#hud [data-act="g:shield"]'), g0 = (await info(p.page)).ev.gadget || 0;
    s.check('Shield button works', await tapUp(gb, 500, async () => ((await info(p.page)).ev.gadget || 0) > g0), (await info(p.page)).self.energy);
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
    // Gear belongs to the pro controls (SPEC 12.1): with the simple scheme the key does nothing, with pro it works.
    const g0 = (await info(p.page)).ev.gadget || 0; await p.page.keyboard.press('1'); await sleep(400);
    s.check('simple controls: the gear key does nothing', ((await info(p.page)).ev.gadget || 0) === g0, (await info(p.page)).ev.gadget);
    await p.page.evaluate(() => { window.__pt.G.cfg.controls = 'pro'; }); await sleep(300);
    await p.page.keyboard.press('1'); await sleep(400);
    s.check('pro controls: 1 uses the shield', ((await info(p.page)).ev.gadget || 0) > g0, (await info(p.page)).self.energy);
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
  /** The whole money loop in the real page, on a fresh profile (SPEC 12): 300 cash to start, the daily reward, what a
   *  match pays, the shop (finish, locked items, Volt, Mk II, boost), the sandbox store, a redeem code, fair play.
   *  Cash and XP that the walk needs are put into the SAVE before the page boots, through core/economy.js. */
  async shop(browser, base) {
    const s = scenario('shop'), origin = new URL(base).origin, KEY = 'prismtag2:profile';
    const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
    const econ = await load('src/core/economy.js'), K = await load('src/core/const.js');
    const fmt = (n) => Math.round(n).toLocaleString('en-US');
    const p = await newPage(browser, { w: 844, h: 390, touch: true }), page = p.page;
    const boot = async (pg, q = '') => { await pg.goto(base + '&seed=5' + q); await pg.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 }); await pg.evaluate(installHelpers); await sleep(500); };
    const prof = (pg = page) => pg.evaluate(() => JSON.parse(JSON.stringify(window.__pt.G.profile)));
    const text = (sel, pg = page) => pg.evaluate((q) => { const e = document.querySelector(q); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
    const has = (sel, pg = page) => pg.evaluate((q) => { const e = document.querySelector(q); return !!e && !e.hidden && e.getClientRects().length > 0; }, sel);
    /** A real tap: the control must be on screen and not covered. Returns false (and the checks that follow fail) when it is not. */
    const tap = async (sel, pg = page) => { try { await pg.click(sel, { timeout: 6000 }); await sleep(300); return true; } catch (e) { s.notes.push('could not tap ' + sel + ': ' + String(e.message).split('\n')[0]); return false; } };
    /** A finger on a control that says it is locked (aria-disabled, so page.click would wait for ever): scroll to it,
     *  make sure nothing covers its middle, and touch it there. */
    const poke = async (sel) => {
      const at = await page.evaluate((q) => {
        const e = document.querySelector(q); if (!e) return null;
        e.scrollIntoView({ block: 'center', inline: 'center' });
        const r = e.getBoundingClientRect(), x = r.left + r.width / 2, y = r.top + r.height / 2, top = document.elementFromPoint(x, y);
        return { x, y, open: !!top && (top === e || e.contains(top)) };
      }, sel);
      if (!at || !at.open) { s.notes.push('could not touch ' + sel + ': ' + (at ? 'something covers it' : 'not there')); return false; }
      await page.touchscreen.tap(at.x, at.y); await sleep(350);
      return true;
    };
    const level = (q) => K.levelForXp(q.xp || 0);
    /** Change the save with the game closed (another page of the same site), then boot the game on it. */
    const editSave = async (fn, q) => {
      await page.goto(origin + '/package.json');
      const save = JSON.parse(await page.evaluate((k) => window.localStorage.getItem(k), KEY));
      fn(save);
      await page.evaluate(([k, v]) => window.localStorage.setItem(k, v), [KEY, JSON.stringify(save)]);
      await boot(page, q);
    };
    const openShop = async (tab) => { if (!(await has('#shopTabs'))) await tap('#btnShop'); if (tab) await tap('#shopTab-' + tab); };
    const closeShop = async () => { if (await has('#shopTabs')) await tap('.sc-m-shop .sc-x'); };
    const buyHere = async (id) => { const sel = '#shopItem-' + id.replace(/:/g, '-') + ' .sh-act'; return (await tap(sel)) && (await has('#shopBuy')) && (await tap('#shopBuy')); };
    const endMatch = async (pg = page) => { await pg.evaluate(() => { const H = window.__pt.mods.Host.H; H.endsAt = H.now + 1.5; }); return until(pg, () => window.__pt.G.phase === 'end', null, 30000); };
    const home = async () => { await page.evaluate(() => window.__pt.mods.Flow.leave()); await until(page, () => window.__pt.G.phase === 'home', null, 8000); await sleep(400); };

    // ---- 1. a new player: 300 cash, no store, the daily reward waits
    await boot(page);
    const p0 = await prof();
    s.check('a new player starts with 300 cash', p0.cash === 300 && econ.START_CASH === 300, p0.cash);
    s.check('home shows the wallet', (await text('#walletCash')) === '300', await text('#walletCash'));
    s.check('no real-money store and no code field by default', await page.evaluate(() => { const P = window.__pt.mods.Pay; return !P.enabled && !P.canRedeem && P.products().length === 0; }), null);
    s.check('the daily reward waits: card ready, dot on Shop', await page.evaluate(() => document.getElementById('dailyClaim').getAttribute('aria-disabled') === 'false' && !document.querySelector('#btnShop .sc-dot').hidden), await text('#dailyClaim'));
    await s.shot(page, 'home');
    await tap('#dailyClaim');
    const p1 = await prof();
    s.check('the daily reward pays day 1 once', p1.cash === 300 + econ.DAILY[0], p1.cash);
    await page.click('#dailyClaim', { timeout: 3000, force: true }).catch(() => {}); await sleep(300);
    const p1b = await prof();
    s.check('a second tap pays nothing', p1b.cash === p1.cash && (await text('#walletCash')) === fmt(p1.cash), [p1b.cash, await text('#walletCash')]);
    s.check('the card says it is claimed and the dot is gone', await page.evaluate(() => document.getElementById('dailyClaim').getAttribute('aria-disabled') === 'true' && document.querySelector('#btnShop .sc-dot').hidden) && /claimed/i.test(await text('#dailyClaim')), await text('#dailyClaim'));
    await s.shot(page, 'home-claimed');

    // ---- 2. a practice match pays cash and XP: exactly what G.result.pay says, and the end screen shows it
    s.check('practice starts', await practice(page, { mode: 'ffa', botCount: 3, botLevel: 1, mins: 3 }), (await info(page)).phase);
    s.check('a fresh player carries the two free blasters at Mk I', await page.evaluate(() => { const g = window.__pt.G.self; return g.slots.join() === 'pulse,scatter' && g.marks.pulse === 1 && g.ammo.pulse === window.__pt.C.gunAt('pulse', 1).mag; }), null);
    await page.evaluate(() => window.__t.autoplay(true, { spin: true }));
    await sleep(9000);
    const ended = await endMatch();
    await page.evaluate(() => window.__t.autoplay(false)); await sleep(900);
    const pay = await page.evaluate(() => (window.__pt.G.result ? window.__pt.G.result.pay : null)), p2 = await prof();
    s.check('the match ends with a pay record', ended && !!pay && pay.cash.gained >= econ.CASH.played && pay.xp.gained >= K.XP.played, pay);
    if (pay) {
      const sum = pay.cash.parts.reduce((a, x) => a + x.cash, 0) + pay.levels.reduce((a, x) => a + x.cash, 0) + pay.tasks.reduce((a, x) => a + x.cash, 0) + pay.bonus;
      s.check('cash rose by exactly what the pay record says', p2.cash - p1.cash === pay.cash.gained && pay.cash.before === p1.cash && pay.cash.after === p2.cash && sum === pay.cash.gained, { before: p1.cash, after: p2.cash, pay: pay.cash, sum });
      s.check('XP rose by exactly what the pay record says', p2.xp - p1.xp === pay.xp.gained && pay.xp.after === p2.xp, { before: p1.xp, after: p2.xp, pay: pay.xp });
      const cashBox = await text('.sc-end .sc-cash'), gain = await text('.sc-end .sc-cash .sc-cash-gain');
      s.check('end screen shows the cash earned and the new balance', gain === '+' + fmt(pay.cash.gained) && (await text('#endCash')) === fmt(p2.cash), [gain, await text('#endCash')]);
      s.check('end screen lists where the cash came from', pay.cash.parts.every((x) => (cashBox || '').includes(x.label + ' +' + fmt(x.cash))) && pay.levels.every((l) => (cashBox || '').includes('Level ' + l.level + ' reward +' + fmt(l.cash))), cashBox);
      s.check('end screen shows the XP earned', (await text('.sc-end .sc-xp:not(.sc-cash) .sc-xp-gain')) === '+' + fmt(pay.xp.gained), await text('.sc-end .sc-xp:not(.sc-cash) .sc-xp-gain'));
      s.check('no ad offer while ads are off', !(await has('#btnAdCash')), null);
    }
    await s.shot(page, 'end');
    await tap('#btnLeave');
    s.check('Leave goes home', await until(page, () => window.__pt.G.phase === 'home', null, 8000), (await info(page)).phase);
    await sleep(400);

    // ---- 3. the shop opens from home; what cannot be bought says why
    await tap('#btnShop');
    const tabs = await page.evaluate(() => [...document.querySelectorAll('#shopTabs > *')].map((b) => b.getAttribute('data-v')));
    s.check('the shop opens from the home screen with its five tabs', tabs.join() === 'blasters,finishes,beams,boosts,cash' && (await text('#shopCash')) === fmt(p2.cash), [tabs, await text('#shopCash')]);
    await s.shot(page, 'shop-blasters');
    s.check('test premise: the player is below level 4 after one short match', level(p2) < 4, level(p2));
    const lockL = await text('#shopItem-b-longshot .sh-act');
    await poke('#shopItem-b-longshot .sh-act');
    const noteL = await text('.sh-note'), p3 = await prof();
    s.check('a level-locked blaster says the level and cannot be bought', lockL === 'Level 4' && /opens at level 4/.test(noteL || '') && !(await has('#shopBuy')) && !p3.own['b:longshot'] && p3.cash === p2.cash, [lockL, noteL]);
    await s.shot(page, 'shop-locked-level');
    await tap('#shopTab-finishes');
    const short = econ.item('f:prism').price - p2.cash, lockC = await text('#shopItem-f-prism .sh-act');
    await poke('#shopItem-f-prism .sh-act');
    const noteC = await text('.sh-note'), p3b = await prof();
    s.check('an item that costs too much says how much is missing and cannot be bought', lockC === fmt(short) + ' more cash' && (noteC || '').includes(fmt(short) + ' more cash') && !(await has('#shopBuy')) && !p3b.own['f:prism'] && p3b.cash === p2.cash, [lockC, noteC]);
    await s.shot(page, 'shop-locked-cash');

    // ---- 4. cash and XP for the rest of the walk go into the save before boot (economy.grant; XP of level 3)
    await editSave((q) => { econ.grant(q, { cash: 6000 }, Date.now(), 'test'); q.xp = Math.max(q.xp, K.xpForLevel(3)); });
    const p4 = await prof();
    s.check('the save survives a reload: cash, level 3, and the daily reward stays claimed', p4.cash === p2.cash + 6000 && level(p4) === 3 && await page.evaluate(() => document.getElementById('dailyClaim').getAttribute('aria-disabled') === 'true'), [p4.cash, level(p4)]);

    // a finish: bought (asks once), then worn, and the hello carries it
    await openShop('finishes');
    await tap('#shopItem-f-frost .sh-act');
    const ask = await text('#shopSheetTitle');
    await s.shot(page, 'shop-confirm');
    await tap('#shopBuy');
    const p5 = await prof();
    s.check('buying a finish asks once and charges its price', /^Buy the Frost finish for 800\?$/.test(ask || '') && p5.own['f:frost'] === true && p5.cash === p4.cash - 800 && p5.skin === 'stock' && (await text('#shopCash')) === fmt(p5.cash), [ask, p5.cash, p5.skin]);
    await tap('#shopItem-f-frost .sh-act');
    const p5b = await prof(), hello1 = await page.evaluate(() => window.__pt.mods.Client.hello());
    s.check('the finish is worn and the next hello carries it', p5b.skin === 'frost' && hello1.skin === 'frost' && (await text('#shopItem-f-frost .sh-act')) === 'Equipped', [p5b.skin, hello1.skin]);
    const helloBad = await page.evaluate(() => { const q = JSON.parse(JSON.stringify(window.__pt.G.profile)); return q.own['f:prism'] === true; });
    s.check('the hello only names what the profile owns', !helloBad && hello1.slots.join() === 'pulse,scatter' && hello1.mk.join() === '1,1' && hello1.beam === 'stock', hello1);

    // the Volt: level 2 and 1,200 cash; bought, put in slot 1, and the next match starts with it
    await tap('#shopTab-blasters');
    const boughtVolt = await buyHere('b:volt'), p6 = await prof();
    s.check('at level 3 the Volt is bought for 1,200', boughtVolt && p6.own['b:volt'] === true && p6.cash === p5.cash - econ.item('b:volt').price, [boughtVolt, p6.cash]);
    await tap('#shopItem-b-volt .sh-act');
    await s.shot(page, 'shop-slot');
    await tap('#shopSlot1');
    const p6b = await prof();
    s.check('the Volt goes into slot 1', p6b.slots.join() === 'volt,scatter', p6b.slots);
    await closeShop();
    s.check('practice starts with the Volt', await practice(page, { mode: 'ffa', botCount: 1, botLevel: 1, mins: 3 }), (await info(page)).phase);
    await sleep(600);
    const m1 = await page.evaluate(() => { const pt = window.__pt, g = pt.G.self, me = pt.G.players.get(pt.G.meId), h = pt.mods.Host.H.players.get(pt.G.meId); return { weapon: g.weapon, ammo: g.ammo.volt, mk: g.marks.volt, skin: me && me.skin, hostSkin: h && h.skin, hud: document.getElementById('hudWeapon').textContent, hudMag: document.getElementById('hudMagMax').textContent }; });
    s.check('the match starts with the Volt in hand and its magazine from gunAt', m1.weapon === 'volt' && m1.ammo === K.gunAt('volt', 1).mag && m1.mk === 1 && /volt/i.test(m1.hud) && String(m1.hudMag).includes(String(K.gunAt('volt', 1).mag)), m1);
    s.check('the host and my player view carry the finish', m1.skin === 'frost' && m1.hostSkin === 'frost', m1);
    await home();

    // Mk II: the card shows the new numbers
    await openShop('blasters');
    const stats = () => page.evaluate(() => [...document.querySelectorAll('#shopItem-b-volt .sc-bar-v')].map((e) => e.textContent.trim()));
    const st1 = await stats(), name1 = await text('#shopItem-b-volt .sh-card-n');
    await tap('#shopItem-m-volt-2 .sh-act');
    const askUp = await text('#shopSheetTitle');
    await tap('#shopBuy');
    const p7 = await prof(), st2 = await stats(), name2 = await text('#shopItem-b-volt .sh-card-n'), g1 = K.gunAt('volt', 1), g2 = K.gunAt('volt', 2);
    s.check('the Mk II upgrade is bought for 2,500', /^Upgrade to Volt Mk II for 2,500\?$/.test(askUp || '') && p7.marks.volt === 2 && p7.cash === p6.cash - K.MARKS[2].price, [askUp, p7.marks, p7.cash]);
    s.check('the card shows the Mk II name and numbers', name1 === 'Volt Mk I' && name2 === 'Volt Mk II' && st1[2] === String(g1.mag) && st2[2] === String(g2.mag) && st1[3] === g1.reload + ' s' && st2[3] === g2.reload + ' s' && st1[0] !== st2[0] && g2.mag > g1.mag && g2.dmg > g1.dmg, [name1, st1, name2, st2]);
    await s.shot(page, 'shop-upgraded');

    // a boost: bought three times (asks only the first time), switched on, used up once per match that starts
    await tap('#shopTab-boosts');
    const b1 = await buyHere('x:armor');
    await tap('#shopItem-x-armor .sh-act'); const askAgain = await has('#shopBuy');
    await tap('#shopItem-x-armor .sh-act');
    await tap('#shopUse-armor');
    const p8 = await prof(), hello2 = await page.evaluate(() => window.__pt.mods.Client.hello());
    s.check('three Armor boosts are bought and one is switched on', b1 && !askAgain && p8.boosts.armor === 3 && p8.use.join() === 'armor' && p8.cash === p7.cash - 3 * K.BOOSTS.armor.price && hello2.use.join() === 'armor' && hello2.mk.join() === '2,1', [p8.boosts, p8.use, p8.cash, hello2]);
    await s.shot(page, 'shop-boosts');
    await closeShop();
    s.check('practice starts with the boost', await practice(page, { mode: 'ffa', botCount: 1, botLevel: 1, mins: 3 }), (await info(page)).phase);
    const shielded = await until(page, () => window.__pt.G.self.shield === 30, null, 4000);
    const m2 = await page.evaluate(() => { const pt = window.__pt, g = pt.G.self, h = pt.mods.Host.H.players.get(pt.G.meId); return { boosts: g.boosts.slice(), shield: g.shield, hostShield: h && h.shield, stock: pt.G.profile.boosts.armor, ammo: g.ammo.volt, mk: g.marks.volt, hudMark: document.getElementById('hudMark').textContent }; });
    s.check('the armed boost is used up once when the match starts', m2.stock === 2 && m2.boosts.join() === 'armor', m2);
    s.check('Armor is there: +30 shield at spawn', shielded && m2.hostShield === K.BOOSTS.armor.shield, m2);
    s.check('the match starts with the Mk II magazine', m2.ammo === g2.mag && m2.mk === 2 && /II/.test(m2.hudMark || ''), m2);
    await s.shot(page, 'play-boost');
    await sleep(2500);
    s.check('nothing more is used up while the match runs', (await prof()).boosts.armor === 2, (await prof()).boosts);
    s.check('the boosted match ends', await endMatch(), (await info(page)).phase);
    await sleep(600);
    s.check('the boost is still used up only once at the end screen', (await prof()).boosts.armor === 2, (await prof()).boosts);
    await tap('#btnAgain');
    s.check('Play again starts the next match', await until(page, () => window.__pt.G.phase === 'play', null, 20000), (await info(page)).phase);
    await sleep(500);
    s.check('the next match uses up one more, not two', (await prof()).boosts.armor === 1 && await page.evaluate(() => window.__pt.G.self.boosts.join() === 'armor'), (await prof()).boosts);
    await home();

    // ---- 5. the sandbox store (window.__ptPayTest set before boot) sells a pack and the cash arrives
    await page.addInitScript(() => { window.__ptPayTest = true; });
    await boot(page);
    const p9 = await prof();
    await openShop('cash');
    const packs = await page.evaluate(() => [...document.querySelectorAll('.sh-pack')].map((e) => e.id));
    s.check('with the test flag the store lists its packs', await page.evaluate(() => window.__pt.mods.Pay.provider === 'test') && packs.length === econ.PRODUCTS.length, packs);
    await s.shot(page, 'shop-cash-store');
    await tap('#shopPack-cash1 .sh-act');
    const askPack = await text('#shopSheetTitle');
    await tap('#shopBuy'); await sleep(400);
    const p10 = await prof();
    s.check('the store sells a pack and the cash arrives', /^Buy Stack for \$0\.99\?$/.test(askPack || '') && p10.cash === p9.cash + econ.product('cash1').give.cash && (await text('#shopCash')) === fmt(p10.cash), [askPack, p9.cash, p10.cash, await text('.sh-note')]);

    // ---- 6. a redeem code signed with a fresh key pair: once, and refused the second time
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-codes-'));
    let code = null, pub = null;
    try {
      execFileSync('node', [path.join(ROOT, 'tools/codes.cjs'), 'keys', dir], { stdio: 'pipe' });
      pub = JSON.parse(fs.readFileSync(path.join(dir, 'public.jwk'), 'utf8'));
      code = (/^Code: (\S+)$/m.exec(execFileSync('node', [path.join(ROOT, 'tools/codes.cjs'), 'make', path.join(dir, 'private.jwk'), 'cash2', '1'], { encoding: 'utf8' })) || [])[1] || null;
    } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    s.check('tools/codes.cjs makes a key pair and a code', !!pub && !!code && code.startsWith('PT1.'), code ? code.slice(0, 12) + '…' : null);
    // The owner pastes the public key into PAY.keys before a build; the test does the same on the running page.
    await closeShop();
    await page.evaluate(async (k) => { const pt = window.__pt; pt.C.PAY.keys = [k]; pt.mods.Pay.init(pt.ctx); await pt.mods.Pay.ready; }, pub);
    await openShop('cash');
    s.check('with a public key the code field shows', await has('#shopCode') && await has('#shopRedeem'), null);
    const redeem = async () => { await page.fill('#shopCode', code || ''); await tap('#shopRedeem'); await sleep(500); return text('.sh-note'); };
    const note1 = await redeem(), p11 = await prof();
    s.check('the code redeems once', p11.cash === p10.cash + econ.product('cash2').give.cash && /Case: \+24,000 cash/.test(note1 || ''), [p10.cash, p11.cash, note1]);
    const note2 = await redeem(), p12 = await prof();
    s.check('the same code is refused the second time', p12.cash === p11.cash && /already used/.test(note2 || ''), [p12.cash, note2]);
    await s.shot(page, 'shop-code-used');
    await closeShop();

    // ---- 7. two tabs: Fair play makes the Mk II Volt deal stock damage; without it the upgrade counts
    await boot(page, '&local=1');
    await page.evaluate(() => { window.__pt.G.profile.name = 'ALPHA'; });
    let lobby = null;
    try { lobby = await page.evaluate(() => window.__pt.mods.Flow.host({ mode: 'ffa', world: 'sim', mins: 3 })); } catch (e) { s.notes.push('host: ' + e.message); }
    s.check('host opens a lobby', /^[A-Z]{4}$/.test(lobby || ''), lobby);
    const guest = await p.ctx.newPage(), gerr = [];
    guest.on('pageerror', (e) => gerr.push(String(e.message || e)));
    await guest.addInitScript((k) => { try { window.localStorage.removeItem(k); } catch (e) { /* none */ } }, KEY);   // the guest is somebody else: a new profile
    await boot(guest, '&local=1');
    await guest.evaluate(() => { window.__pt.G.profile.name = 'BRAVO'; });
    try { await guest.evaluate((c) => window.__pt.mods.Flow.join(c), lobby); } catch (e) { s.notes.push('join: ' + e.message); }
    s.check('the guest joins', await until(page, () => window.__pt.G.lobby.players.length === 2, null, 30000) && await until(guest, () => window.__pt.G.phase === 'lobby' && window.__pt.G.lobby.players.length === 2, null, 15000), null);
    await page.bringToFront(); await sleep(500);
    const row = await guest.evaluate(() => { const r = window.__pt.G.lobby.players.find((q) => q.host); return r ? { skin: r.skin, mk: r.mk, level: r.level } : null; });
    s.check('the guest sees the host’s finish, mark and level in the lobby', !!row && row.skin === 'frost' && row.mk === 2 && row.level === 3, row);
    const gid = await guest.evaluate(() => window.__pt.G.meId), armor0 = (await prof()).boosts.armor;
    /** One duel: both stand 6 m apart, the host fires a few Volt rounds at the guest's body. Returns the damage per hit the host really dealt. */
    const duel = async () => {
      const pair = await page.evaluate(() => window.__t.openPair(6));
      await page.evaluate(([q, id]) => { const H = window.__pt.mods.Host; H._place(id, q.x, q.z, 180); H._place(window.__pt.G.meId, q.x2, q.z2, 0); }, [pair, gid]);
      await until(guest, (q) => Math.hypot(window.__pt.G.self.x - q.x, window.__pt.G.self.z - q.z) < 0.6, pair, 15000);
      await sleep(3200);                                            // spawn protection ends
      return page.evaluate(async (id) => {
        const pt = window.__pt, G = pt.G, rec = pt.mods.Host.H.players.get(id), hits = [], on = (e) => { if (e.mine && e.to === id) hits.push(e.zone); };
        const hp0 = rec.hp, sh0 = rec.shield, off = pt.bus.on('damage', on);
        for (let i = 0; i < 6 && rec.alive; i++) { const v = G.players.get(id); window.__t.aimAt(v.rx, 1.0, v.rz); pt.mods.Client.fire(); await new Promise((r) => setTimeout(r, 260)); }
        await new Promise((r) => setTimeout(r, 500));
        off();
        return { n: hits.length, zones: hits.join(), hp0, sh0, hp: rec.hp, per: hits.length ? (hp0 - rec.hp) / hits.length : 0, weapon: G.self.weapon, alive: rec.alive };
      }, gid);
    };
    const near = (a, b) => Math.abs(a - b) < 1e-6;

    // Fair play on, through the host's switch
    await tap('#lbFair');
    const fairOn = await until(guest, () => window.__pt.G.set.fair === true, null, 8000);
    s.check('the host switches Fair play on and the guest sees it', fairOn && await page.evaluate(() => document.getElementById('lbFair').getAttribute('aria-checked') === 'true') && /On/.test((await text('#lbFairNote', guest)) || ''), await text('#lbFairNote', guest));
    await s.shot(page, 'lobby-fair-host');
    await guest.bringToFront(); await sleep(300); await s.shot(guest, 'lobby-fair-guest'); await page.bringToFront();
    await page.evaluate(() => window.__pt.mods.Flow.start());
    s.check('both reach play (fair)', await until(page, () => window.__pt.G.phase === 'play', null, 20000) && await until(guest, () => window.__pt.G.phase === 'play', null, 20000), null);
    await sleep(700);
    const f1 = await page.evaluate(() => { const g = window.__pt.G.self; return { mk: g.marks.volt, ammo: g.ammo.volt, boosts: g.boosts.slice(), shield: g.shield, stock: window.__pt.G.profile.boosts.armor }; });
    const seenF = await guest.evaluate(() => { const v = window.__pt.G.players.get('host'); return v ? { mk: v.mk, skin: v.skin, w: v.w } : null; });
    s.check('fair match: the Volt is Mk I for its owner and for the guest', f1.mk === 1 && f1.ammo === g1.mag && !!seenF && seenF.mk === 1 && seenF.w === 'volt' && seenF.skin === 'frost', [f1, seenF]);
    s.check('fair match: the armed Armor is neither applied nor used up', f1.boosts.length === 0 && f1.shield === 0 && f1.stock === armor0, f1);
    const dF = await duel();
    s.check('fair match: the upgraded Volt deals stock damage', dF.n >= 3 && dF.sh0 === 0 && /^(body,?)+$/.test(dF.zones) && near(dF.per, g1.dmg), dF);
    s.check('the fair match ends for both', await endMatch() && await until(guest, () => window.__pt.G.phase === 'end', null, 15000), null);
    await sleep(700);
    const gpay = await guest.evaluate(() => (window.__pt.G.result ? window.__pt.G.result.pay : null));
    s.check('a match with a friend pays the Friends bonus', !!gpay && gpay.cash.parts.some((x) => x.label === 'Friends bonus' && x.cash > 0) && (await prof(guest)).cash === 300 + gpay.cash.gained, gpay && gpay.cash);
    await s.shot(guest, 'end-guest');

    // Rematch without Fair play: now the upgrade and the boost count
    await tap('#btnAgain');
    s.check('Play again returns both to the lobby', await until(page, () => window.__pt.G.phase === 'lobby', null, 10000) && await until(guest, () => window.__pt.G.phase === 'lobby', null, 10000), null);
    await sleep(600);
    await tap('#lbFair');
    s.check('Fair play goes off for both', await until(guest, () => window.__pt.G.set.fair === false, null, 8000) && /Off/.test((await text('#lbFairNote', guest)) || ''), await text('#lbFairNote', guest));
    await page.evaluate(() => window.__pt.mods.Flow.start());
    s.check('both reach play (upgrades on)', await until(page, () => window.__pt.G.phase === 'play', null, 20000) && await until(guest, () => window.__pt.G.phase === 'play', null, 20000), null);
    await until(page, () => window.__pt.G.self.shield === 30, null, 4000);
    const f2 = await page.evaluate(() => { const g = window.__pt.G.self; return { mk: g.marks.volt, ammo: g.ammo.volt, boosts: g.boosts.slice(), shield: g.shield, stock: window.__pt.G.profile.boosts.armor || 0 }; });
    const seenU = await guest.evaluate(() => { const v = window.__pt.G.players.get('host'); return v ? { mk: v.mk, shield: v.shield } : null; });
    s.check('upgrades on: the Volt is Mk II with its bigger magazine, for its owner and for the guest', f2.mk === 2 && f2.ammo === g2.mag && !!seenU && seenU.mk === 2, [f2, seenU]);
    s.check('upgrades on: Armor is used up once and applied', f2.stock === armor0 - 1 && f2.boosts.join() === 'armor' && f2.shield === 30, f2);
    const dU = await duel();
    s.check('upgrades on: the Mk II Volt deals Mk II damage', dU.n >= 3 && dU.sh0 === 0 && /^(body,?)+$/.test(dU.zones) && near(dU.per, g2.dmg) && g2.dmg > g1.dmg, dU);
    await s.shot(page, 'duel-host');

    s.clean(p, await info(page));
    s.check('guest has no errors', !gerr.length && !(await info(guest)).errors.length, [gerr, (await info(guest)).errors]);
    await p.ctx.close(); return s;
  },
};

(async () => {
  if (!flag('no-build')) execFileSync('node', [path.join(ROOT, 'build.cjs')], { stdio: 'inherit' });
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = await startServer(0), base = srv.url + '/dist/index.html?test=1';
  const all = ['boot', 'ffa', 'team', 'zone', 'horde', 'touch', 'aim', 'desktop', 'sizes', 'mp', 'end', 'shop'];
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
