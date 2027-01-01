// Plays the real page like a person would and reports what broke. Used after every integration step.
//   node tools/playtest.cjs [scenario ...] [--no-build] [--secs 25] [--json out.json]
// Scenarios (default: all but mpnet): boot, ffa, team, zone, horde, touch, aim, desktop, sizes, mp, end, shop, heal, onelife, boss, tryout, mpnet
//   shop = the whole money loop on a fresh profile: daily reward, match pay, shop, upgrades, boosts, store, codes, fair play.
//   heal, onelife, boss = the feel round (SPEC 13): health that grows back and the final minute; a one-life round won
//   and lost with the win moment and the podium; a boss wave with its escorts and an upgrade taken by tagging it.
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
      if (p.guard || p.perk) continue;                              // an upgrade target is no drone: the driver never takes one by itself
      const d = dist(p);
      if (d < bd && A.los(G.world, G.self.x, C.EYE, G.self.z, p.rx, 1.0, p.rz)) { best = p; bd = d; }
    }
    return best;
  }
  function aimAt(x, y, z) {
    const dx = x - G.self.x, dy = y - C.EYE, dz = z - G.self.z, h = Math.hypot(dx, dz);
    G.self.yaw = ((Math.atan2(dx, -dz) / DEG) % 360 + 360) % 360; G.self.pitch = Math.atan2(dy, h) / DEG;
    if (window.__phone && G.pose.ok) window.__phone.look(window.__phone.yaw, G.self.pitch, 0);   // the phone is the aim: its tilt is the view's tilt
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
  let duel = false, onGlass = null;
  /** A player who knows a boss wave (pro controls, so the gadgets are on the screen): a turret out in front, the
   *  escorts first (nearest), then the boss's head, and a shield whenever hurt. The strafing (keys,
   *  from the test) keeps it moving. It shoots like a person: at what the picture on the glass shows under the dot (Client.shown),
   *  so it aims with the picture and fires once that picture is there, never at a turn nobody has seen yet. */
  function fight(on) {
    duel = !!on;
    if (!on || onGlass) return;
    onGlass = M.Client.shown;
    M.Client.shown = (now) => {
      if (!duel || G.phase !== 'play' || !G.self.alive || G.paused) return onGlass(now);
      const act = duelStep(); onGlass(now); if (act) act();
    };
  }
  /** One picture of the fight: puts the dot where it belongs and says what to do once the picture is on the glass. */
  function duelStep() {
    const s = G.self; let t = null, bd = 1e9, boss = null;
    for (const p of foes()) {
      if (p.guard || p.perk || !A.los(G.world, s.x, C.EYE, s.z, p.rx, 1.0, p.rz)) continue;
      if (p.boss) { boss = p; continue; }
      const d = dist(p); if (d < bd) { bd = d; t = p; }
    }
    t = t || boss;
    if (s.ammo[s.weapon] <= 0 && !(s.reloadUntil > G.now)) return () => M.Client.reload();
    if (!t) { s.yaw = (s.yaw + 6) % 360; return null; }
    const big = t.boss ? (C.bossOf(t.boss) || { size: 1 }).size : 1;
    aimAt(t.rx, (t.boss ? C.HEAD_Y : 1.0) * big, t.rz);
    if (s.hp < 85 && !(s.shield > 0) && s.energy >= C.GADGETS.shield.cost) return () => M.Client.useGadget('shield');
    if (s.energy >= C.GADGETS.turret.cost + (s.hp < 85 ? C.GADGETS.shield.cost : 0) && !G.ents.turrets.some((u) => u.owner === G.meId)) return () => M.Client.useGadget('turret');
    return () => M.Client.fire();
  }
  const rects = (sel) => [...document.querySelectorAll(sel)].map((el) => {
    const r = el.getBoundingClientRect(), cs = getComputedStyle(el);
    const shown = r.width > 1 && r.height > 1 && cs.visibility !== 'hidden' && cs.display !== 'none' && +cs.opacity > 0.05;
    return { key: el.dataset.act || el.id || el.className, x: r.left, y: r.top, w: r.width, h: r.height, shown };
  });
  /** Touch controls must not overlap each other and must be at least 44 px. */
  function touchLayout() {
    const r = rects('#hud [data-act]').filter((a) => a.shown), bad = [];
    const hit = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 3 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 3;
    for (let i = 0; i < r.length; i++) {
      if ((r[i].w < 43.5 || r[i].h < 43.5)) bad.push('small ' + r[i].key + ' ' + Math.round(r[i].w) + 'x' + Math.round(r[i].h));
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
  // ---- the feel round (SPEC 13): what was said, who came and went, and frame-by-frame recorders
  const says = [], perks = [], waves = [], spawns = [], kills = [];
  bus.on('say', (p) => { says.push({ line: p && p.line, at: G.now, left: G.clock.left }); });
  bus.on('perk', (p) => { perks.push({ ...p, t: G.now, x: G.self.x, z: G.self.z }); });   // x, z: where I stood when it came
  bus.on('wave', (p) => { waves.push({ ...p, t: G.now }); });
  bus.on('spawn', (p) => { spawns.push({ id: p.id, me: !!p.me, t: G.now }); });
  bus.on('kill', (p) => { kills.push({ by: p.by, to: p.to, mine: !!p.mine, me: !!p.me, t: G.now }); });
  const shown = (sel) => { const r = rects(sel); return r.length > 0 && r[0].shown; };
  const text = (sel) => { const e = document.querySelector(sel); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; };
  /** Test-only: keep a drone standing at one spot (the host puts it back there again and again). null = let it go. */
  let away = null;
  function keepAt(id, x, z, yaw = 0) {
    if (away) { clearInterval(away); away = null; }
    if (id == null) return;
    const go = () => M.Host._place(id, x, z, yaw);
    go(); away = setInterval(go, 1200);
  }
  /** One sample a frame of anything, until stop(): rec.start('name', fn), rec.stop('name') -> the samples. */
  const recs = {};
  const rec = {
    start(name, fn) { const r = recs[name] = { on: true, out: [] }; const tick = () => { if (!r.on) return; try { r.out.push(fn()); } catch (e) { r.out.push({ err: String(e) }); } window.requestAnimationFrame(tick); }; tick(); },
    stop(name) { const r = recs[name]; if (!r) return []; r.on = false; return r.out; },
    peek(name) { const r = recs[name]; return r ? r.out : []; },
  };
  /** My health as the host has it and as I see it, with the healing mark of the health plate. */
  const healSample = () => {
    const h = M.Host.H.players.get(G.meId), v = document.getElementById('hudVitals');
    return { t: M.Host.H.now, hp: h ? h.hp : -1, hurtAt: h ? h.hurtAt : -1, self: G.self.hp, healing: G.self.healing, plate: !!v && v.classList.contains('is-heal'), noHeal: G.noHeal, alive: G.self.alive, left: G.clock.left };
  };
  /** From the moment the result arrives, every 40 ms for 3.4 s: the win moment on the HUD and when the results open.
   *  drawn = frames the browser has drawn since the result (the word flies in over the first few). */
  function watchEnd() {
    const w = { t0: -1, frames: [], drawn: 0, seen: -1, done: false };
    const draw = () => { w.drawn++; if (!w.done) window.requestAnimationFrame(draw); };
    const tick = () => {
      const t = (performance.now() - w.t0) / 1000, hud = document.getElementById('hud'), title = document.getElementById('endTitle'), cam = document.getElementById('cam');
      w.frames.push({ t, drawn: w.drawn, ending: hud.classList.contains('ending'), hud: getComputedStyle(hud).display !== 'none', word: text('#hudEndT'), wordShown: shown('#hudEnd'), line: text('#hudEndS'),
        controls: touchLayout().count, results: !!(title && title.getClientRects().length), moment: document.getElementById('stage').dataset.moment === 'end',
        ar: document.body.classList.contains('ar'), cam: !!cam && getComputedStyle(cam).display !== 'none' && cam.videoWidth > 0 && !cam.paused, wait: M.Flow.endWait() });
      // 3.4 s at least; where the machine stalls (a frame can take seconds while a screenshot is made on a busy one)
      // until the results have been seen, 12 s at most: the game's clock is the frame's, so a stalled frame opens them late
      if (w.seen < 0 && w.frames[w.frames.length - 1].results) w.seen = t;
      if (t < 3.4 || (w.seen < 0 ? t < 12 : t < w.seen + 0.3 || (t < 14 && w.frames.filter((q) => q.results).length < 6))) window.setTimeout(tick, 40); else w.done = true;
    };
    bus.on('phase', (e) => { if (e && e.to === 'end' && w.t0 < 0) { w.t0 = performance.now(); window.setTimeout(tick, 40); window.requestAnimationFrame(draw); } });
    window.__t.end = w;
    return true;
  }
  window.__t = { ev, log, mine, foes, visibleFoe, aimAt, autoplay, fight, touchLayout, centre, info, rects, openPair, says, perks, waves, spawns, kills, shown, text, keepAt, rec, healSample, watchEnd, dist };
  return true;
}

/** o.phone: a phone whose motion sensors answer (the fake phone of tools/artest.cjs, no GPS), so the phone is the aim
 *  on the range as on a real one and the play screen has no "Switch on motion aim" offer on it. */
/** Open the game and wait until it is ready. quick: from then on do not ask the driver about every shader. The game asks only in a
 *  test, never for a player, and each question makes the page stand still: with two tabs open on one machine, for many seconds.
 *  Every scenario that does not say quick still looks for shader errors. */
async function start(page, url, quick) {
  await page.goto(url, { waitUntil: 'commit', timeout: 60000 });
  await page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 60000 });
  if (quick) await page.evaluate(() => { window.__pt.mods.Engine.R.renderer.debug.checkShaderErrors = false; });
  await page.evaluate(installHelpers);
}
async function open(browser, url, o = {}) {
  const p = await newPage(browser, o);
  if (o.phone) await p.ctx.addInitScript(fakePhone, { gps: false });
  await start(p.page, url, o.quick);
  return p;
}
const info = (page) => page.evaluate(() => window.__t.info());
/** The results opened when the moment was over: within a second of it, or - where frames stall, and the game's clock
 *  is the frame's - by the second frame drawn after it. f: the samples of watchEnd, open: the first with the results. */
const onTime = (f, open, M) => { const last = f.filter((q) => q.t < M).pop(); return open.t < M + 0.9 || (!!last && open.drawn - last.drawn <= 2); };
const until = (page, fn, arg, ms = 15000) => page.waitForFunction(fn, arg, { timeout: ms }).then(() => true, () => false);
// These scenarios play on the training range (the no-camera fallback); the real-world game is tested by tools/artest.cjs.
/** The results screen is open: it waits END_MOMENT s after the end message while the win moment plays (SPEC 13.6). */
const results = (page, ms = 12000) => until(page, () => { const e = document.getElementById('endTitle'); return window.__pt.G.phase === 'end' && window.__pt.mods.Flow.endWait() === 0 && !!e && e.getClientRects().length > 0; }, null, ms);
const practice = async (page, set) => { await page.evaluate((s) => window.__pt.mods.Flow.practice({ world: 'sim', ...s }), set); return until(page, () => window.__pt.G.phase === 'play', null, 45000); };
/** Join like a person: when nobody answers, press Join again. The local test link gives up after 3 s, and on a busy machine the
 *  host's tab can stand still for longer than that. Each extra press is written in the notes. Any other refusal stops at once. */
const joinMatch = async (page, code, s) => {
  for (let n = 1; ; n++) {
    const err = await page.evaluate(async (c) => { try { await window.__pt.mods.Flow.join(c); return ''; } catch (e) { return String(e.message); } }, code);
    if (!err) return '';
    s.notes.push('join, try ' + n + ': ' + err);
    if (n === 6 || !/no match with that code/i.test(err)) return err;
    await sleep(1500);
  }
};

let running = null;      // the scenario at work: what it had already checked is reported too when it breaks off half way
function scenario(name) {
  const s = running = { name, ok: true, checks: [], shots: [], notes: [] };
  s.check = (what, ok, got) => { s.checks.push({ what, ok: !!ok, got }); if (process.env.PT_SAY) console.log(`  ${process.uptime().toFixed(0)} s ${ok ? 'ok' : 'FAIL'} ${what}`); if (!ok) s.ok = false; return !!ok; };      // PT_SAY=1: said as it goes, for a run that is cut off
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
    // the first pictures are slow on a busy computer (shaders): the clock must run on, not be fast
    await until(p.page, () => window.__pt.frames > 10, null, 15000);
    s.check('frames advance', (await info(p.page)).frames > 10, i.frames);
    s.check('3D renderer is up', !!i.gl, i.gl);
    await s.shot(p.page, 'home');
    // The real button path: Play alone starts at once; the first time "Before you play" comes first where the camera is used.
    await p.page.click('#btnPractice').catch(() => {});
    let inMatch = await until(p.page, () => ['countdown', 'play'].includes(window.__pt.G.phase), null, 1500);
    if (!inMatch) {
      const clicked = await p.page.evaluate(() => {
        const b = [...document.querySelectorAll('#screens button')].filter((x) => x.offsetParent && !x.disabled && /^(start|play|deploy|begin|go)\b/i.test(x.textContent.trim()));
        if (!b.length) return null; b[b.length - 1].click(); return b[b.length - 1].textContent.trim();
      });
      s.notes.push('practice setup start button: ' + clicked);
      // a phone that plays in the real world for the first time is shown "Before you play" first (SPEC 13.12)
      if (await until(p.page, () => !!document.querySelector('#btnSafetyOk') || ['countdown', 'play'].includes(window.__pt.G.phase), null, 8000) && await p.page.$('#btnSafetyOk')) { await s.shot(p.page, 'before-you-play'); s.notes.push('the safety note came first'); await p.page.click('#btnSafetyOk'); }
      // a browser that says no to the camera or the motion sensors is told so and offered the range
      if (await until(p.page, () => !!document.querySelector('#btnRange') || ['countdown', 'play'].includes(window.__pt.G.phase), null, 12000) && await p.page.$('#btnRange')) { await s.shot(p.page, 'refused'); s.notes.push('refused: the range was offered'); await p.page.click('#btnRange'); }
      inMatch = await until(p.page, () => ['countdown', 'play'].includes(window.__pt.G.phase), null, 30000);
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
    // a player who runs and turns the whole time can come through 25 s untouched (drones lead a moving target badly):
    // the fight goes on, standing, until one of them lands a shot
    if (!(await info(p.page)).mine.hurt) await until(p.page, () => window.__t.info().mine.hurt > 0, null, 30000);
    if (!(await info(p.page)).mine.kills) await until(p.page, () => window.__t.info().mine.kills > 0, null, 30000);      // so few frames on a busy machine that the hits have not added up yet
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

  /** Phone: the phone itself is the aim, on the training range too. A drag on the glass never aims, not even before
   *  the phone's motion is live. An iPhone answers the motion question only inside a tap: the play screen offers it. */
  async aim(browser, base) {
    const s = scenario('aim'), part = (k) => !process.env.PT_PART || process.env.PT_PART === k;      // PT_PART=android, iphone or boss: a third of it, for a busy machine
    const wrap = (d) => ((d % 360) + 540) % 360 - 180;
    const openPhone = async (ios, size = { w: 844, h: 390 }) => {
      const p = await newPage(browser, { ...size, touch: true });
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
    let c;
    if (part('android')) {
    const p = await openPhone(false), page = p.page;
    s.check('reaches play', await practice(page, { mode: 'ffa', botCount: 1, botLevel: 1, mins: 3 }), (await info(page)).phase);
    s.check('the phone is the aim on the training range, without a tap', await until(page, () => window.__pt.G.pose.ok && window.__pt.G.world === 'sim', null, 6000), await state(page));
    await phone(page, 0, 0); await sleep(900);
    c = await change(page, () => phone(page, 30, 0));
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
    // the scope is held (SPEC 13.18): a thumb on Scope raises it, lifting the thumb lowers it; a quick tap leaves nothing up
    await page.touchscreen.tap(sb.x, sb.y); await sleep(400);
    s.check('a quick tap on Scope does not leave the scope up', await page.evaluate(() => !window.__pt.G.input.ads && !window.__pt.G.self.adsOn), await page.evaluate(() => [window.__pt.G.input.ads, window.__pt.G.self.adsOn]));
    let scoped = null;
    c = await change(page, async () => { await touch('touchStart', [sb]); await sleep(350); scoped = await page.evaluate(() => ({ ads: window.__pt.G.input.ads, on: document.querySelector('#hud [data-act="ads"]').classList.contains('is-on') })); await phone(page, -15, -9); });
    s.check('a thumb held on Scope raises it', scoped && scoped.ads === true && scoped.on, scoped);
    s.check('scoped in, the phone still turns the view one for one', c && Math.abs(c.turn - 10) < 2, c && c.turn);
    await touch('touchEnd', []); await sleep(300);
    s.check('lifting the thumb lowers the scope', await page.evaluate(() => !window.__pt.G.input.ads && !document.querySelector('#hud [data-act="ads"]').classList.contains('is-on')));
    s.check('no offer to switch motion on while it is on', !(await state(page)).offer);
    // Steps walk (SPEC 6.5): the phone goes up and down in a steady beat, as in the hand of somebody stepping on the spot.
    const march = (on) => page.evaluate((go) => {
      clearInterval(window.__march); let t = performance.now();
      window.__march = setInterval(() => {                    // every reading of the time gone by, with its own time stamp, as a phone sends them
        for (const now = performance.now(); t < now; t += 16) {
          const v = go ? 2.2 * Math.sin(t / 1000 * 2 * Math.PI * 1.8) : 0, e = new DeviceMotionEvent('devicemotion', { acceleration: { x: v, y: 0, z: 0 }, accelerationIncludingGravity: { x: 9.81 + v, y: 0, z: 0 }, interval: 16 });
          Object.defineProperty(e, 'timeStamp', { value: t }); window.dispatchEvent(e);
        }
      }, 16);
    }, on);
    await march(false); await sleep(500);
    s.check('standing still, nobody walks', await page.evaluate(() => window.__pt.G.input.mz === 0));
    const from = (await info(page)).self; await march(true);
    s.check('stepping on the spot walks forward', await until(page, (a) => { const G = window.__pt.G; return G.input.mz === 1 && Math.hypot(G.self.x - a.x, G.self.z - a.z) > 1; }, from, 12000), await page.evaluate(() => [window.__pt.G.input.mz, window.__pt.G.pose.steps, window.__pt.G.self.x, window.__pt.G.self.z]));
    await march(false);
    s.check('standing still again stops the walk', await until(page, () => window.__pt.G.input.mz === 0 && window.__pt.G.self.speed < 0.05, null, 4000));
    await page.evaluate(() => clearInterval(window.__march));
    const lay = await page.evaluate(() => window.__t.touchLayout());
    s.check('touch layout has no overlaps / small targets', !lay.bad.length, lay.bad);
    await s.shot(page, 'range');
    s.clean(p, await info(page));
    await p.ctx.close();
    }

    // ---- an iPhone whose match opens without a tap: one tap on the play screen switches the aim on
    if (part('iphone')) {
    const q = await openPhone(true), qp = q.page;
    s.check('iPhone: reaches play', await practice(qp, { mode: 'ffa', botCount: 1, botLevel: 1, mins: 3 }), (await info(qp)).phase);
    s.check('iPhone: asked outside a tap, the sensors stay off and the play screen offers the tap', await until(qp, () => { const b = document.getElementById('btnAimAsk'); return !!(b && b.offsetParent !== null) && !window.__pt.G.pose.ok; }, null, 9000), await state(qp));
    await phone(qp, 10, 0);
    const y0 = (await state(qp)).yaw;
    await drag2(q, qp, 160);
    const y1 = (await state(qp)).yaw;
    s.check('iPhone: until then a drag does not aim either: the phone is the only aim, and the tap switches it on', Math.abs(wrap(y1 - y0)) < 1, wrap(y1 - y0));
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
    }

    // ---- a phone that cannot sense its own motion at all (the sensors are allowed and stay silent): it has no aim, and
    // the play screen says so in one standing line. Never to somebody who plays with a mouse (SPEC 13.18).
    if (part('iphone')) {
      const n = await newPage(browser, { w: 844, h: 390, touch: true }), np = n.page;
      await n.ctx.addInitScript(fakePhone, { gps: false });
      await n.ctx.addInitScript(() => {
        const quiet = () => { if (!window.__phone) return setTimeout(quiet, 2); window.__phone.on = false; }; quiet();
        const yes = () => Promise.resolve('granted');                      // the browser allows the sensors; there are none to read
        window.DeviceOrientationEvent.requestPermission = yes;
        if (window.DeviceMotionEvent) window.DeviceMotionEvent.requestPermission = yes;
      });
      await np.goto(base + '&seed=5');
      await np.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 25000 });
      await np.evaluate(installHelpers);
      const LINE = 'This device cannot sense its own motion, so it cannot aim. Prism Tag is aimed by moving the phone.';
      const note = () => np.evaluate(() => { const e = document.querySelector('.sc-noaim'); return e && !e.hidden && e.offsetParent !== null ? e.textContent : null; });
      s.check('no motion sensors: reaches play', await practice(np, { mode: 'ffa', botCount: 1, botLevel: 1, mins: 3 }), (await info(np)).phase);
      s.check('no motion sensors: asked, they stay silent, and the play screen says in one line that this device cannot aim', await until(np, () => { const e = document.querySelector('.sc-noaim'); return !!e && !e.hidden && e.offsetParent !== null; }, null, 12000) && (await note()) === LINE, [await note(), await state(np)]);
      const st = await state(np);
      s.check('no motion sensors: no offer to switch on what is not there', st.motion === false && st.ok === false && !st.offer, st);
      const box = await np.evaluate(() => { const e = document.querySelector('.sc-noaim'); if (!e) return null; const b = e.getBoundingClientRect(), cs = getComputedStyle(e);
        const hit = [...document.querySelectorAll('#hud [data-act], #hudVitals, #hudScore, #hudSay, #hudBanner')].filter((x) => { const r = x.getBoundingClientRect(), c2 = getComputedStyle(x); return r.width > 1 && c2.display !== 'none' && c2.visibility !== 'hidden' && +c2.opacity > 0.05 && r.left < b.right && b.left < r.right && r.top < b.bottom && b.top < r.bottom; }).map((x) => x.id || x.dataset.act);
        return { x: b.left, y: b.top, w: b.width, h: b.height, hit, pe: cs.pointerEvents, W: innerWidth, H: innerHeight }; });
      s.check('no motion sensors: the line is whole, centred above the crosshair, clear of the controls, and takes no touch', box && box.x >= 8 && box.x + box.w <= box.W - 8 && Math.abs(box.x + box.w / 2 - box.W / 2) < 2 && box.y + box.h < box.H / 2 - 22 && !box.hit.length && box.pe === 'none', box);
      const layN = await np.evaluate(() => window.__t.touchLayout());
      s.check('no motion sensors: touch layout has no overlaps / small targets', !layN.bad.length, layN.bad);
      await s.shot(np, 'noaim');
      await np.mouse.move(400, 130); await np.mouse.down(); await np.mouse.up(); await sleep(600);      // a mouse button: from now on the device in use is a mouse
      s.check('...and never to a mouse player: the line goes as soon as a mouse is the device in use', await np.evaluate(() => window.__pt.G.input.touch === false) && (await note()) === null, [await np.evaluate(() => window.__pt.G.input.touch), await note()]);
      s.clean(n, await info(np));
      await n.ctx.close();
    }

    // ---- the same offer in a boss wave of Last Stand: the simple screen drops its announcer line under the boss bar,
    // and the plate must not lie on that line (SPEC 13.17: these lines are written, not only heard)
    const K = await import(pathToFileURL(path.join(ROOT, 'src/core/const.js')).href);
    if (part('boss')) for (const size of [{ w: 667, h: 375 }, { w: 640, h: 360 }]) {
      const b = await openPhone(true, size), bp = b.page, tag = size.w + 'x' + size.h;
      await bp.evaluate(() => { const pt = window.__pt; pt.mods.Flow.practice({ world: 'sim', mode: 'horde', mins: 10 });
        const skip = setInterval(() => { if (pt.mods.Host.skipToWave(5)) clearInterval(skip); }, 20);        // the host opens a moment after the call
        setInterval(() => { const h = pt.mods.Host.H.players.get(pt.G.meId); if (h && h.alive) { h.hp = 100; h.lives = 3; } }, 200); });          // test-only: the look at the screen must not end with a tag
      const up = await until(bp, () => document.getElementById('hud').className.split(' ').includes('boss') && (() => { const e = document.getElementById('btnAimAsk'); return !!e && e.offsetParent !== null; })(), null, 40000);
      s.check(`boss wave ${tag}: the boss bar is up on the simple screen and the tap for motion aim is offered`, up && await bp.evaluate(() => document.getElementById('hud').classList.contains('simple')), await bp.evaluate(() => document.getElementById('hud').className));
      for (const line of ['boss_half', 'last_life', 'boss_next']) {
        const r = await bp.evaluate((l) => new Promise((res) => {
          const pt = window.__pt; pt.bus.emit('say', { line: l, text: pt.C.LINES[l] });
          const t0 = performance.now(), look = () => {
            if (+window.getComputedStyle(document.getElementById('hudSay')).opacity <= 0.5 && performance.now() - t0 < 1500) return setTimeout(look, 50);       // the line fades in
            const R = (e) => { const q = e.getBoundingClientRect(); return [Math.round(q.left), Math.round(q.top), Math.round(q.right), Math.round(q.bottom)]; };
            const say = document.getElementById('hudSay'), plate = document.querySelector('.sc-aimask'), a = R(say), parts = [...plate.children].map(R);
            const top = document.elementFromPoint((a[0] + a[2]) / 2, a[3] - 2), cross = document.querySelector('#hud .h-cross'), dot = cross ? cross.getBoundingClientRect() : null;
            res({ text: say.textContent, seen: +window.getComputedStyle(say).opacity > 0.5, say: a, parts, on: top ? top.id || top.className : null,
              hit: parts.some((p) => a[0] < p[2] && p[0] < a[2] && a[1] < p[3] && p[1] < a[3]), plateBottom: Math.max(...parts.map((p) => p[3])), centre: dot ? Math.round(dot.top + dot.height / 2) : -1 });
          };
          window.requestAnimationFrame(() => window.requestAnimationFrame(look));
        }), line);
        s.check(`boss wave ${tag}: the line "${K.LINES[line]}" is written clear of the offer`, r.seen && r.text.length > 5 && !r.hit, r);
        if (line === 'boss_half') { s.check(`boss wave ${tag}: ...and the offer stays above the crosshair`, r.plateBottom < r.centre - 4, [r.plateBottom, r.centre]); await s.shot(bp, 'offer-boss-' + tag); }
        await sleep(2500);
      }
      s.clean(b, await info(bp));
      await b.ctx.close();
    }
    return s;
  },

  /** Phone: thumbs only. Fire button, no joystick, look-drag, ADS, reload, swap, gadget, pause, layout. */
  async touch(browser, base) {
    const s = scenario('touch'), p = await open(browser, base + '&seed=3', { w: 844, h: 390, touch: true });
    s.check('reaches play', await practice(p.page, { mode: 'ffa', botCount: 3, botLevel: 1, mins: 3 }), (await info(p.page)).phase);
    await sleep(900);
    const need = ['hudHp', 'hudAmmo', 'hudClock', 'hudEnergy', 'hudScore', 'hudFeed', 'hudBoard'];
    const missing = await p.page.evaluate((ids) => ids.filter((id) => !document.getElementById(id)), need);
    s.check('HUD ids exist', !missing.length, missing);
    const acts = await p.page.evaluate(() => [...document.querySelectorAll('#hud [data-act]')].map((e) => e.dataset.act));
    const wantActs = ['fire', 'ads', 'reload', 'slot:0', 'slot:1', 'slot:2', 'pause', 'board', 'g:shield', 'g:flash', 'g:nade', 'g:rocket', 'g:turret', 'g:strike'];
    s.check('touch controls exist', wantActs.every((a) => acts.includes(a)), wantActs.filter((a) => !acts.includes(a)));
    const lay = await p.page.evaluate(() => window.__t.touchLayout());
    s.check('touch layout has no overlaps / small targets', !lay.bad.length, lay.bad);
    // The default play screen is the simple one: scope, fire, reload and the grenade of SPEC 13.14 (the three small
    // places switch blasters, pause is a system control).
    const shown = lay.keys.slice().sort();
    s.check('simple play screen: scope, fire, reload, the grenade and the three places only', shown.join() === ['ads', 'fire', 'g:nade', 'pause', 'reload', 'slot:0', 'slot:1', 'slot:2'].join(), shown);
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
        for (let k = 0; k < 10; k++) { if (await ok(was)) return true; await sleep(wait / 2); }   // the answer comes a frame or two later, however long a frame is on a busy machine
        if ((await lives()) === l0) return false;
      }
      return false;
    };
    // No joystick (the owner's rule): a thumb pushed up on the left side draws nothing and walks nowhere.
    {
      await touch('touchStart', [{ x: 150, y: 300 }]);
      for (let k = 1; k <= 6; k++) { await touch('touchMove', [{ x: 150, y: 300 - k * 10 }]); await sleep(30); }
      await sleep(250);
      const inp = await p.page.evaluate(() => ({ mz: window.__pt.G.input.mz, mx: window.__pt.G.input.mx, touch: window.__pt.G.input.touch, drawn: !!document.querySelector('#stick, #stickZone') }));
      s.check('no joystick: a thumb pushed up on the left walks nowhere and draws nothing', inp.touch && inp.mz === 0 && inp.mx === 0 && !inp.drawn, inp);
      await touch('touchEnd', []);
    }
    // A drag on the empty stage does not turn the view: on a phone the phone itself is the aim (SPEC 6.5).
    const y0 = (await info(p.page)).self.yaw, W = 844, H = 390;
    await touch('touchStart', [{ x: W * 0.55, y: H * 0.4 }]);
    for (let k = 1; k <= 8; k++) { await touch('touchMove', [{ x: W * 0.55 + k * 12, y: H * 0.4 }]); await sleep(25); }
    await touch('touchEnd', []); await sleep(150);
    const y1 = (await info(p.page)).self.yaw, dy = ((y1 - y0 + 540) % 360) - 180;
    s.check('a drag on the glass does not turn the view', Math.abs(dy) < 1, dy);
    // Fire (held).
    const fb = await c('#hud [data-act="fire"]'), f0 = await info(p.page);
    await touch('touchStart', [{ x: fb.x, y: fb.y }]); await sleep(900); await touch('touchEnd', []);
    const f1 = await info(p.page);
    s.check('holding Fire shoots', f1.mine.shots - f0.mine.shots >= 3, f1.mine.shots - f0.mine.shots);
    await s.shot(p.page, 'fired');
    // Reload, and a tap on another place switches blasters.
    const rb = await c('#hud [data-act="reload"]'); await p.page.touchscreen.tap(rb.x, rb.y); await sleep(200);
    s.check('Reload button reloads', await p.page.evaluate(() => window.__pt.G.self.reloadUntil > window.__pt.G.now || (window.__t.ev.reload || 0) > 0), (await info(p.page)).ev.reload);
    await sleep(2000);
    const w0 = (await info(p.page)).self.weapon, sb = await c('#hud .h-slot:not(.is-in)');
    await p.page.touchscreen.tap(sb.x, sb.y); await sleep(700);
    s.check('tapping another place switches blasters', (await info(p.page)).self.weapon !== w0, [(await info(p.page)).self.weapon, w0]);
    await s.shot(p.page, 'swapped');
    // Pro controls (a setting): aim, swap and gear buttons come back.
    await p.page.evaluate(() => { window.__pt.G.cfg.controls = 'pro'; }); await sleep(500);
    const layPro = await p.page.evaluate(() => window.__t.touchLayout());
    s.check('pro layout has no overlaps / small targets', !layPro.bad.length, layPro.bad);
    await s.shot(p.page, 'hud-pro');
    // The scope is held (SPEC 13.18): up while the thumb is on the button, down when it lifts.
    const ab = await c('#hud [data-act="ads"]');
    let aimed = false;
    for (let n = 0; n < 3 && !aimed; n++) {
      for (let k = 0; k < 60 && !((await lives()) & 1); k++) await sleep(250);
      const l0 = await lives();
      await touch('touchStart', [ab]);
      for (let k = 0; k < 12 && !aimed; k++) { await sleep(250); aimed = await p.page.evaluate(() => window.__pt.G.self.ads > 0.6); }
      if (aimed) break;
      await touch('touchEnd', []);
      if ((await lives()) === l0) break;
    }
    s.check('ADS button aims while it is held', aimed, await p.page.evaluate(() => window.__pt.G.self.ads));
    await s.shot(p.page, 'ads');
    await touch('touchEnd', []); await sleep(400);
    s.check('ADS button releases when the thumb lifts', await p.page.evaluate(() => window.__pt.G.self.ads < 0.4 && !window.__pt.G.input.ads), await p.page.evaluate(() => window.__pt.G.self.ads));
    // The places + gear.
    const w1 = (await info(p.page)).self.weapon, sb2 = await c('#hud .h-slot:not(.is-in)');
    const inHand = async () => (await info(p.page)).self.weapon;   // read again before every tap: a respawn puts the first blaster back in hand
    s.check('pro: tapping another place switches', await tapUp(sb2, 700, async (was) => (await inHand()) !== was, inHand), [await inHand(), w1]);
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
    await p.page.mouse.move(640, 360);
    await p.page.evaluate(() => { window.__moves = 0; window.addEventListener('pointermove', (e) => { window.__moves += Math.max(1, e.getCoalescedEvents().length); }, true); });
    await p.page.mouse.down(); await sleep(700); await p.page.mouse.up();
    const f1 = await info(p.page);
    s.check('mouse button shoots', f1.mine.shots >= 2, f1.mine.shots);
    await p.page.keyboard.press('r'); await sleep(200);
    s.check('R reloads', ((await info(p.page)).ev.reload || 0) > 0 || await p.page.evaluate(() => window.__pt.G.self.reloadUntil > window.__pt.G.now), (await info(p.page)).ev.reload);
    await sleep(2000);
    // The shot has locked the mouse to the view and nobody moves it: a flood of empty moves costs the page gigabytes (stillLock in browser.cjs).
    s.check('a locked mouse at rest sends no moves', await until(p.page, () => document.pointerLockElement === document.getElementById('gl')) && await p.page.evaluate(() => window.__moves < 50), await p.page.evaluate(() => window.__moves));
    const w0 = (await info(p.page)).self.weapon; await p.page.keyboard.press('q'); await sleep(700);
    s.check('Q swaps', (await info(p.page)).self.weapon !== w0, (await info(p.page)).self.weapon);
    // Gear belongs to the pro controls (SPEC 12.1): with the simple scheme the key does nothing, with pro it works (1 to 3 are the weapons, 4 to 9 the gear).
    const g0 = (await info(p.page)).ev.gadget || 0; await p.page.keyboard.press('4'); await sleep(400);
    s.check('simple controls: the gear key does nothing', ((await info(p.page)).ev.gadget || 0) === g0, (await info(p.page)).ev.gadget);
    await p.page.evaluate(() => { window.__pt.G.cfg.controls = 'pro'; }); await sleep(300);
    await p.page.keyboard.press('4'); await sleep(400);
    s.check('pro controls: 4 uses the shield', ((await info(p.page)).ev.gadget || 0) > g0, (await info(p.page)).self.energy);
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
    s.check('the results open after the win moment', await results(p.page), await p.page.evaluate(() => window.__pt.mods.Flow.endWait()));
    await sleep(400);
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
    const [nth, of] = (process.env.PT_PART || '1/1').split('/').map(Number);      // PT_PART=2/3: the second third of the sizes
    for (const [w, h] of [[640, 360], [667, 375], [844, 390], [932, 430], [1280, 720], [390, 844]].filter((_, i) => i % of === nth - 1)) {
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
    const a = await open(browser, base + q, { w: 844, h: 390, touch: true, quick: true });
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
    if (net) b = await open(browser, base + q, { w: 844, h: 390, touch: true, quick: true });
    else { const page = await a.ctx.newPage(); const errors = [], logs = []; page.on('pageerror', (e) => errors.push(String(e.message || e))); await page.addInitScript(() => { try { window.localStorage.removeItem('prismtag2:profile'); } catch (e) { /* none */ } }); await start(page, base + q, true); b = { page, ctx: null, errors, logs }; }
    await b.page.evaluate(() => { window.__pt.G.profile.name = 'BRAVO'; });
    let jerr = null;
    jerr = (await joinMatch(b.page, code, s)) || jerr;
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
  /** The host is gone in the middle of a match (SPEC 13.11): its page is closed. The guest must not be thrown out
   *  with nothing: the match ends on the guest's phone, with results and pay. */
  async gone(browser, base) {
    const s = scenario('gone'), q = '&local=1', KEY = 'prismtag2:profile';
    const a = await open(browser, base + q, { w: 844, h: 390, touch: true, quick: true });
    await a.page.evaluate(() => { window.__pt.G.profile.name = 'ALPHA'; });
    let code = null, err = null;
    try { code = await a.page.evaluate(() => window.__pt.mods.Flow.host({ mode: 'team', world: 'sim', mins: 5, lives: 0 })); } catch (e) { err = e.message; }
    s.check('host opens a lobby', /^[A-Z]{4}$/.test(code || ''), err || code);
    if (!code) { await a.ctx.close(); return s; }
    const page = await a.ctx.newPage(), errors = [];
    page.on('pageerror', (e) => errors.push(String(e.message || e)));
    await start(page, base + q, true);
    await page.evaluate(() => { window.__pt.G.profile.name = 'BRAVO'; });
    await joinMatch(page, code, s);
    await until(a.page, () => window.__pt.G.lobby.players.length === 2 && window.__pt.G.lobby.canStart, null, 30000);
    await a.page.evaluate(() => window.__pt.mods.Flow.start());
    const play = await until(a.page, () => window.__pt.G.phase === 'play', null, 20000) && await until(page, () => window.__pt.G.phase === 'play', null, 20000);
    s.check('both reach play', play, [(await info(a.page)).phase, (await info(page)).phase]);
    if (!play) { await a.ctx.close(); return s; }
    // The guest plays for a few seconds: a tag on the host (placed face to face by the host's own test hook) and some shots.
    const gid = await page.evaluate(() => window.__pt.G.meId), pair = await a.page.evaluate(() => window.__t.openPair(6));
    if (pair) await a.page.evaluate(([q2, id]) => { const H = window.__pt.mods.Host; H._place(id, q2.x, q2.z, 180); H._place(window.__pt.G.meId, q2.x2, q2.z2, 0); }, [pair, gid]);
    await page.bringToFront(); await sleep(1200);
    await page.evaluate(() => window.__t.autoplay(true, {}));
    await until(page, () => window.__t.mine.kills > 0, null, 25000);
    await page.evaluate(() => window.__t.autoplay(false));
    await sleep(600);
    const before = await page.evaluate((k) => { const G = window.__pt.G, me = G.players.get(G.meId); return { phase: G.phase, k: me ? me.k : -1, cash: G.profile.cash, matches: (G.profile.stats || {}).matches || 0, saved: (JSON.parse(window.localStorage.getItem(k) || '{}')).cash }; }, KEY);
    s.check('the guest has something to lose: a tag in a running match', before.phase === 'play' && before.k >= 1, before);
    // The host is gone: its page is closed in the middle of the match (no Leave, no "End match").
    await a.page.close({ runBeforeUnload: false });
    const t0 = Date.now();
    const ended = await until(page, () => window.__pt.G.phase !== 'play', null, 60000), secs = Math.round((Date.now() - t0) / 1000);
    const after = await page.evaluate((k) => { const G = window.__pt.G, r = G.result; return { phase: G.phase, role: G.role, status: G.net.status, reason: r && r.reason, outcome: r && r.outcome, draw: r && r.winner && r.winner.draw, row: r && (r.board.find((b) => b.id === G.meId) || {}).k,
      parts: r && r.pay ? r.pay.cash.parts.map((x) => x.label) : null, gained: r && r.pay ? r.pay.cash.gained : 0, cash: G.profile.cash, matches: (G.profile.stats || {}).matches || 0, wins: (G.profile.stats || {}).wins || 0, saved: (JSON.parse(window.localStorage.getItem(k) || '{}')).cash, toasts: [...document.querySelectorAll('#toasts .sc-toast')].map((t) => t.textContent) }; }, KEY);
    s.check('host gone: the guest is not thrown out to the home screen, the match ends on this phone (' + secs + ' s)', ended && after.phase === 'end' && after.reason === 'lost', after);
    s.check('...as a match nobody won, with the tags the guest made', after.outcome === 'draw' && after.draw === true && after.row === before.k, after);
    s.check('...paid for what was done, with no win bonus, and saved', after.gained > 0 && after.cash === before.cash + after.gained && after.saved === after.cash && after.matches === before.matches + 1 && after.wins === 0 && !!after.parts && after.parts.includes('Match played') && !after.parts.includes('Win'), after);
    s.check('...and told why', (after.toasts || []).some((t) => /host/i.test(t || '')), after.toasts);
    const open2 = await until(page, () => { const e = document.getElementById('endTitle'); return !!e && e.getClientRects().length > 0; }, null, 12000);
    await sleep(600); await s.shot(page, 'guest-results');
    const scr = await page.evaluate(() => ({ title: (document.getElementById('endTitle') || {}).textContent, why: (document.querySelector('.sc-end-why') || {}).textContent, foot: (document.querySelector('.sc-lb-foot .sc-why') || {}).textContent, again: !!document.getElementById('btnAgain'), leave: !!document.getElementById('btnLeave') }));
    s.check('the results say what happened and that the earnings are kept', open2 && scr.title === 'Match ended' && /host is gone/i.test(scr.why || '') && /keep what you earned/.test(scr.why || ''), scr);
    s.check('...with Leave as the way on, not a wait for a host who is gone', scr.leave && !scr.again && /host is gone/i.test(scr.foot || '') && !/Waiting/.test(scr.foot || ''), scr);
    await page.evaluate(() => { const b = document.getElementById('btnLeave'); if (b) b.click(); }); await sleep(800);
    const home = await page.evaluate(() => ({ phase: window.__pt.G.phase, cash: window.__pt.G.profile.cash }));
    s.check('Leave goes home with the cash kept', home.phase === 'home' && home.cash === after.cash, home);
    s.check('guest has no page or module errors', !errors.length && !(await info(page)).errors.length, [errors, (await info(page)).errors]);
    await a.ctx.close(); return s;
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
    const boot = async (pg, q = '') => { await start(pg, base + '&seed=5' + q, q.includes('local')); await sleep(500); };
    const prof = (pg = page) => pg.evaluate(() => JSON.parse(JSON.stringify(window.__pt.G.profile)));
    const text = (sel, pg = page) => pg.evaluate((q) => { const e = document.querySelector(q); return e ? e.textContent.replace(/\s+/g, ' ').trim() : null; }, sel);
    const has = (sel, pg = page) => pg.evaluate((q) => { const e = document.querySelector(q); return !!e && !e.hidden && e.getClientRects().length > 0; }, sel);
    /** A real tap: the control must be on screen and not covered. Returns false (and the checks that follow fail) when it is not. */
    const tap = async (sel, pg = page) => { try { await pg.click(sel, { timeout: 20000 }); await sleep(300); return true; } catch (e) { s.notes.push('could not tap ' + sel + ': ' + String(e.message).split('\n')[0]); return false; } };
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
    /** A weapon has a page of its own: its family, then its card (SPEC 14.9). */
    const openGun = async (id) => { if (await has('#shopBack')) await tap('#shopBack'); await tap('#shopFams [data-v="' + K.WEAPONS[id].fam + '"]'); return tap('#shopItem-b-' + id); };
    const buyHere = async (id) => { const sel = '#shopItem-' + id.replace(/:/g, '-') + ' .sh-act'; return (await tap(sel)) && (await has('#shopBuy')) && (await tap('#shopBuy')); };
    const endMatch = async (pg = page) => { await pg.evaluate(() => { const H = window.__pt.mods.Host.H; H.endsAt = H.now + 1.5; }); return (await until(pg, () => window.__pt.G.phase === 'end', null, 30000)) && (await results(pg)); };
    const home = async () => { await page.evaluate(() => window.__pt.mods.Flow.leave()); await until(page, () => window.__pt.G.phase === 'home', null, 8000); await sleep(400); };

    // ---- 1. a new player: 300 cash, no store, the daily reward waits
    await boot(page);
    const p0 = await prof();
    s.check('a new player starts with 300 cash', p0.cash === 300 && econ.START_CASH === 300, p0.cash);
    s.check('home shows the wallet', (await text('#walletCash')) === '300', await text('#walletCash'));
    s.check('no real-money store and no code field by default', await page.evaluate(() => { const P = window.__pt.mods.Pay; return !P.enabled && !P.canRedeem && P.products().length === 0; }), null);
    s.check('the daily reward waits: its card is there and ready', await page.evaluate(() => document.getElementById('dailyClaim').getAttribute('aria-disabled') === 'false'), await text('#dailyClaim'));
    await s.shot(page, 'home');
    await tap('#dailyClaim');
    const p1 = await prof();
    s.check('the daily reward pays day 1 once', p1.cash === 300 + econ.DAILY[0], p1.cash);
    await page.click('#dailyClaim', { timeout: 3000, force: true }).catch(() => {}); await sleep(300);
    const p1b = await prof();
    s.check('a second tap pays nothing', p1b.cash === p1.cash && (await text('#walletCash')) === fmt(p1.cash), [p1b.cash, await text('#walletCash')]);
    s.check('the card says that it is his, and what comes tomorrow', await page.evaluate(() => document.getElementById('dailyClaim').getAttribute('aria-disabled') === 'true') && /Yours.*Tomorrow/.test(await text('#dailyClaim')), await text('#dailyClaim'));
    await s.shot(page, 'home-claimed');

    // ---- 2. a practice match pays cash and XP: exactly what G.result.pay says, and the end screen shows it
    s.check('practice starts', await practice(page, { mode: 'ffa', botCount: 3, botLevel: 1, mins: 3 }), (await info(page)).phase);
    s.check('a fresh player carries the two free blasters at Mk I', await page.evaluate(() => { const g = window.__pt.G.self; return g.slots.join() === 'pulse,scatter' && g.marks.pulse === 1 && g.ammo.pulse === window.__pt.C.gunAt('pulse', 1).mag; }), null);
    await page.evaluate(() => window.__t.autoplay(true, { spin: true }));
    await sleep(9000);
    const ended = await endMatch();
    await page.evaluate(() => window.__t.autoplay(false)); await sleep(900);
    const pay = await page.evaluate(() => (window.__pt.G.result ? window.__pt.G.result.pay : null)), p2 = await prof();
    // a round cut short pays its share for playing (SPEC 13.2): secs / FULL_SECS of the full amount
    const share = econ.lengthMul(await page.evaluate(() => ({ secs: window.__pt.G.result ? window.__pt.G.result.secs : undefined })));
    s.check('the match ends with a pay record: the share of the played pay its length earns', ended && !!pay && share > 0 && share < 1
      && pay.cash.gained >= Math.round(econ.CASH.played * share) && pay.xp.gained >= Math.round(K.XP.played * share) && pay.cash.parts.some((x) => x.label === 'Match played' && x.cash === Math.round(econ.CASH.played * share)), { share, pay });
    if (pay) {
      const sum = pay.cash.parts.reduce((a, x) => a + x.cash, 0) + pay.levels.reduce((a, x) => a + x.cash, 0) + pay.tasks.reduce((a, x) => a + x.cash, 0) + pay.bonus;
      s.check('cash rose by exactly what the pay record says', p2.cash - p1.cash === pay.cash.gained && pay.cash.before === p1.cash && pay.cash.after === p2.cash && sum === pay.cash.gained, { before: p1.cash, after: p2.cash, pay: pay.cash, sum });
      s.check('XP rose by exactly what the pay record says', p2.xp - p1.xp === pay.xp.gained && pay.xp.after === p2.xp, { before: p1.xp, after: p2.xp, pay: pay.xp });
      await until(page, () => !!document.querySelector('.sc-end .sc-cash'), null, 8000);          // the results come after the win moment
      const cashBox = await text('.sc-end .sc-paid-cash'), gain = await text('.sc-end .sc-cash .sc-cash-gain');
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
    await openGun('longshot');
    const lockL = await text('#shopBuyGun');
    await poke('#shopBuyGun');
    const noteL = await text('.sh-say'), p3 = await prof();
    s.check('a level-locked weapon says the level beside its price and cannot be bought', /^From level 4/.test(lockL || '') && /level 4/i.test(noteL || '') && !(await has('#shopBuy')) && !p3.own['b:longshot'] && p3.cash === p2.cash, [lockL, noteL]);
    await s.shot(page, 'shop-locked-level');
    await tap('#shopTab-finishes');
    await tap('#shopItem-f-prism'); const lockC = await text('#shopTake');
    await poke('#shopTake');
    const p3b = await prof(), nag = await page.evaluate(() => /more cash|missing|not enough/i.test(document.querySelector('.sc-m-shop').textContent));
    s.check('an item that costs too much keeps its price and cannot be bought; nothing speaks of missing cash (SPEC 14.12)', (lockC || '').includes(fmt(econ.item('f:prism').price)) && !nag && !(await has('#shopBuy')) && !p3b.own['f:prism'] && p3b.cash === p2.cash, [lockC, nag]);
    await s.shot(page, 'shop-locked-cash');

    // ---- 4. cash and XP for the rest of the walk go into the save before boot (economy.grant; XP of level 3)
    await editSave((q) => { econ.grant(q, { cash: 6000 }, Date.now(), 'test'); q.xp = Math.max(q.xp, K.xpForLevel(3)); });
    const p4 = await prof();
    s.check('the save survives a reload: cash, level 3, and the daily reward stays claimed', p4.cash === p2.cash + 6000 && level(p4) === 3 && await page.evaluate(() => { const b = document.getElementById('dailyClaim'); return !b || b.hidden || b.offsetParent === null; }), [p4.cash, level(p4)]);

    // a finish: bought (asks once), then worn, and the hello carries it
    await openShop('finishes');
    await tap('#shopItem-f-frost'); await tap('#shopTake');
    const ask = await text('#shopSheetTitle');
    await s.shot(page, 'shop-confirm');
    await tap('#shopBuy');
    const p5 = await prof();
    s.check('buying a finish asks once and charges its price', /^Buy the Frost finish for 800\?$/.test(ask || '') && p5.own['f:frost'] === true && p5.cash === p4.cash - 800 && p5.skin === 'stock' && (await text('#shopCash')) === fmt(p5.cash), [ask, p5.cash, p5.skin]);
    await tap('#shopTake');
    const p5b = await prof(), hello1 = await page.evaluate(() => window.__pt.mods.Client.hello());
    s.check('the finish is worn and the next hello carries it', p5b.skin === 'frost' && hello1.skin === 'frost' && (await text('#shopTake')) === 'Equipped' && /Equipped/.test(await text('#shopItem-f-frost') || ''), [p5b.skin, hello1.skin]);
    const helloBad = await page.evaluate(() => { const q = JSON.parse(JSON.stringify(window.__pt.G.profile)); return q.own['f:prism'] === true; });
    s.check('the hello only names what the profile owns', !helloBad && hello1.slots.join() === 'pulse,scatter' && hello1.mk.join() === '1,1' && hello1.beam === 'stock', hello1);

    // the Volt: level 2 and 1,200 cash; bought, put in slot 1, and the next match starts with it
    await tap('#shopTab-blasters');
    const boughtVolt = (await openGun('volt')) && (await tap('#shopBuyGun')) && (await has('#shopBuy')) && (await tap('#shopBuy')), p6 = await prof();
    s.check('at level 3 the Volt is bought for 1,200', boughtVolt && p6.own['b:volt'] === true && p6.cash === p5.cash - econ.item('b:volt').price, [boughtVolt, p6.cash]);
    await s.shot(page, 'shop-slot');
    await tap('#shopEquip1');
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
    const stats = () => page.evaluate(() => [...document.querySelectorAll('.sh-fact-2 b')].map((e) => e.textContent.trim()));         // magazine, reload
    await openGun('volt');
    await tap('#shopNums'); const st1 = await stats(), name1 = (await text('#shopGun') || '').trim(); await tap('#shopNums');      // the exact numbers wait behind "All numbers"
    await tap('#shopItem-m-volt-2 .sh-act');
    const askUp = await text('#shopSheetTitle');
    await tap('#shopBuy');
    const p7 = await prof(); await tap('#shopNums'); const st2 = await stats(), name2 = (await text('#shopGun') || '').trim(), g1 = K.gunAt('volt', 1), g2 = K.gunAt('volt', 2);
    s.check('the Mk II upgrade is bought for 2,500', /^Upgrade to Volt Mk II for 2,500\?$/.test(askUp || '') && p7.marks.volt === 2 && p7.cash === p6.cash - K.MARKS[2].price, [askUp, p7.marks, p7.cash]);
    s.check('the page shows the Mk II name and numbers', name1 === 'Volt' && name2 === 'Volt Mk II' && st1[0] === String(g1.mag) && st2[0] === String(g2.mag) && st1[1] === g1.reload + ' s' && st2[1] === g2.reload + ' s' && g2.mag > g1.mag && g2.dmg > g1.dmg, [name1, st1, name2, st2]);
    await s.shot(page, 'shop-upgraded');

    // a boost: bought three times (asks only the first time), switched on, used up once per match that starts
    await tap('#shopTab-boosts');
    const b1 = await buyHere('x:armor'), first = (await prof()).use.join();
    s.check('the first boost bought is on for the next match, without another tap', b1 && first === 'armor', first);
    await tap('#shopItem-x-armor .sh-act'); const askAgain = await has('#shopBuy');
    await tap('#shopItem-x-armor .sh-act');          // the first one of a kind is on for the next match by itself
    const p8 = await prof(), hello2 = await page.evaluate(() => window.__pt.mods.Client.hello());
    s.check('three Armor boosts are bought and one is on for the next match', b1 && !askAgain && p8.boosts.armor === 3 && p8.use.join() === 'armor' && p8.cash === p7.cash - 3 * K.BOOSTS.armor.price && hello2.use.join() === 'armor' && hello2.mk.join() === '2,1', [p8.boosts, p8.use, p8.cash, hello2]);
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

    if (process.env.PT_PART !== 'up') {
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

    }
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
    await joinMatch(guest, lobby, s);
    s.check('the guest joins', await until(page, () => window.__pt.G.lobby.players.length === 2, null, 30000) && await until(guest, () => window.__pt.G.phase === 'lobby' && window.__pt.G.lobby.players.length === 2, null, 15000), null);
    await page.bringToFront(); await sleep(500);
    const row = await guest.evaluate(() => { const r = window.__pt.G.lobby.players.find((q) => q.host); return r ? { skin: r.skin, mk: r.mk, level: r.level } : null; });
    s.check('the guest sees the host’s finish, mark and level in the lobby', !!row && row.skin === 'frost' && row.mk === 2 && row.level === 3, row);
    const gid = await guest.evaluate(() => window.__pt.G.meId), armor0 = (await prof()).boosts.armor;
    /** One duel: both stand 6 m apart, the host fires a few Volt rounds at the guest's body. Returns the damage per hit the host really dealt. */
    // four rounds, so the guest is still standing, at the chest: the belly and the legs count differently
    const duel = async () => {
      const pair = await page.evaluate(() => window.__t.openPair(6));
      await page.evaluate(([q, id]) => { const H = window.__pt.mods.Host; H._place(id, q.x, q.z, 180); H._place(window.__pt.G.meId, q.x2, q.z2, 0); }, [pair, gid]);
      await until(guest, (q) => Math.hypot(window.__pt.G.self.x - q.x, window.__pt.G.self.z - q.z) < 0.6, pair, 15000);
      await sleep(3200);                                            // spawn protection ends
      return page.evaluate(async (id) => {
        const pt = window.__pt, G = pt.G, rec = pt.mods.Host.H.players.get(id), hits = [], on = (e) => { if (e.mine && e.to === id) hits.push(e.zone); };
        if (!rec) return { n: 0, gone: 'the host no longer has the guest', players: [...pt.mods.Host.H.players.keys()], phase: G.phase, net: G.net.status, sh0: -1, zones: '', per: 0 };
        const hp0 = rec.hp, sh0 = rec.shield, off = pt.bus.on('damage', on);
        for (let i = 0; i < 4 && rec.alive; i++) { const v = G.players.get(id); window.__t.aimAt(v.rx, 1.25, v.rz); pt.mods.Client.fire(); await new Promise((r) => setTimeout(r, 260)); }
        await new Promise((r) => setTimeout(r, 500));
        off();
        return { n: hits.length, zones: hits.join(), hp0, sh0, hp: rec.hp, per: hits.length ? (hp0 - rec.hp) / hits.length : 0, weapon: G.self.weapon, alive: rec.alive };
      }, gid);
    };
    const near = (a, b) => Math.abs(a - b) < 1e-6;

    // PT_PART=up leaves out the store, the codes and the first of the two matches (this scenario takes about 110 s on a busy machine)
    if (process.env.PT_PART !== 'up') {
    // Fair play on, through the host's switch
    await tap('#btnMatch'); await tap('#btnMatchMore'); await tap('#lbFair'); await guest.evaluate(() => document.getElementById('btnMatch').click());
    const fairOn = await until(guest, () => window.__pt.G.set.fair === true, null, 8000);
    s.check('the host switches Fair play on and the guest sees it', fairOn && await page.evaluate(() => document.getElementById('lbFair').getAttribute('aria-checked') === 'true') && /On/.test((await text('#lbFairNote', guest)) || ''), await text('#lbFairNote', guest));
    await s.shot(page, 'lobby-fair-host');
    await guest.bringToFront(); await sleep(300); await s.shot(guest, 'lobby-fair-guest'); await page.bringToFront(); await tap('#btnMatchOk');
    await page.evaluate(() => window.__pt.mods.Flow.start());
    s.check('both reach play (fair)', await until(page, () => window.__pt.G.phase === 'play', null, 20000) && await until(guest, () => window.__pt.G.phase === 'play', null, 20000), null);
    await sleep(700);
    const f1 = await page.evaluate(() => { const g = window.__pt.G.self; return { mk: g.marks.volt, ammo: g.ammo.volt, boosts: g.boosts.slice(), shield: g.shield, stock: window.__pt.G.profile.boosts.armor }; });
    const seenF = await guest.evaluate(() => { const v = window.__pt.G.players.get('host'); return v ? { mk: v.mk, skin: v.skin, w: v.w } : null; });
    s.check('fair match: the Volt is Mk I for its owner and for the guest', f1.mk === 1 && f1.ammo === g1.mag && !!seenF && seenF.mk === 1 && seenF.w === 'volt' && seenF.skin === 'frost', [f1, seenF]);
    s.check('fair match: the armed Armor is neither applied nor used up', f1.boosts.length === 0 && f1.shield === 0 && f1.stock === armor0, f1);
    const dF = await duel();
    s.check('fair match: the upgraded Volt deals stock damage', dF.n >= 3 && dF.sh0 === 0 && /^(body,?)+$/.test(dF.zones) && near(dF.per, g1.dmg), dF);
    s.check('the fair match ends for both', await endMatch() && await until(guest, () => window.__pt.G.phase === 'end', null, 15000) && await results(guest), null);
    await sleep(700);
    const gpay = await guest.evaluate(() => (window.__pt.G.result ? window.__pt.G.result.pay : null));
    s.check('a match with a friend pays the Friends bonus', !!gpay && gpay.cash.parts.some((x) => x.label === 'Friends bonus' && x.cash > 0) && (await prof(guest)).cash === 300 + gpay.cash.gained, gpay && gpay.cash);
    await s.shot(guest, 'end-guest');

    // Rematch without Fair play: now the upgrade and the boost count
    await tap('#btnLobby');
    s.check('Lobby on the results takes both back to the lobby', await until(page, () => window.__pt.G.phase === 'lobby', null, 10000) && await until(guest, () => window.__pt.G.phase === 'lobby', null, 10000), null);
    await sleep(600);
    await tap('#btnMatch'); await tap('#btnMatchMore'); await tap('#lbFair'); await guest.evaluate(() => document.getElementById('btnMatch').click());
    s.check('Fair play goes off for both', await until(guest, () => window.__pt.G.set.fair === false, null, 8000) && /Off/.test((await text('#lbFairNote', guest)) || ''), await text('#lbFairNote', guest));
    }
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

  /** Healing (SPEC 13.1), on the range against one Rookie: its shots hurt me, out of fire for RULES.regenDelay my
   *  health grows back at RULES.regenRate and the health plate shows it; in the final minute it no longer does. The
   *  drone is stood in front of me to hurt me and at the far end of the range to leave me alone (test-only placing). */
  async heal(browser, base) {
    const s = scenario('heal'), p = await open(browser, base + '&seed=4', { w: 844, h: 390, touch: true, phone: true }), page = p.page;
    const K = await import(pathToFileURL(path.join(ROOT, 'src/core/const.js')).href), R = K.RULES;
    s.check('reaches play', await practice(page, { mode: 'ffa', lives: 0, botCount: 1, botLevel: 1, mins: 1.6 }), (await info(page)).phase);
    const ME = { x: -29, z: -18 }, NEAR = { x: -23, z: -18 }, FAR = { x: 29, z: 18 };
    const drone = await page.evaluate(() => { const d = [...window.__pt.G.players.values()].find((q) => q.bot); return d ? d.id : null; });
    s.check('one Rookie drone is in the match', !!drone, drone);
    await sleep(R.spawnGuard * 1000 + 300);
    const hurtMe = async (below) => {
      await page.evaluate(([me, near, id]) => { const pt = window.__pt; pt.mods.Host._place(pt.G.meId, me.x, me.z, 90); window.__t.keepAt(id, near.x, near.z, 270); }, [ME, NEAR, drone]);
      const ok = await until(page, (b) => { const h = window.__pt.mods.Host.H.players.get(window.__pt.G.meId); return h.alive && h.hp <= b; }, below, 60000);
      await page.evaluate(([far, id]) => window.__t.keepAt(id, far.x, far.z, 0), [FAR, drone]);
      return ok;
    };
    await page.evaluate(() => window.__t.rec.start('heal', window.__t.healSample));
    s.check('the drone hurts me', await hurtMe(60), (await info(page)).self.hp);
    // ---- out of fire: nothing for regenDelay, then regenRate a second up to full
    const healing = await until(page, () => window.__pt.G.self.healing && document.getElementById('hudVitals').classList.contains('is-heal'), null, 20000);
    await sleep(400);
    const plate = await page.evaluate(() => { const v = document.getElementById('hudVitals'), plus = v.querySelector('.h-heal'), cs = plus ? getComputedStyle(plus) : null; return { cls: v.classList.contains('is-heal'), plus: !!cs && cs.display !== 'none' && cs.visibility !== 'hidden' && +cs.opacity > 0.2, hud: +document.getElementById('hudHp').textContent, hp: window.__pt.G.self.hp }; });
    await s.shot(page, 'healing');
    s.check('the health plate shows the healing (pulse and plus)', healing && plate.cls && plate.plus, plate);
    s.check('the number on the plate is my health', Math.abs(plate.hud - plate.hp) <= R.regenRate * 0.5 + 1, plate);   // drawn once a frame while it grows
    const full = await until(page, () => window.__pt.mods.Host.H.players.get(window.__pt.G.meId).hp >= 100, null, 25000);
    await sleep(2200);
    const a = await page.evaluate(() => window.__t.rec.peek('heal').slice());
    const h0 = Math.max(...a.map((q) => q.hurtAt)), after = a.filter((q) => q.t >= h0 && q.alive), low = after[0] ? after[0].hp : -1;
    const quiet = after.filter((q) => q.t < h0 + R.regenDelay - 0.1), first = after.find((q) => q.hp > low + 1e-6);
    s.check('health is back to full', full && low < 100, { low, last: after.length ? after[after.length - 1].hp : null });
    s.check('nothing grows for RULES.regenDelay s after the last hit', quiet.length >= 8 && quiet.every((q) => Math.abs(q.hp - low) < 1e-6), { n: quiet.length, low, max: Math.max(...quiet.map((q) => q.hp)) });
    s.check('it starts to grow RULES.regenDelay s after the last hit', !!first && first.t - h0 > R.regenDelay - 0.12 && first.t - h0 < R.regenDelay + 0.35, first ? +(first.t - h0).toFixed(2) : null);
    const grow = after.filter((q) => q.t > h0 + R.regenDelay + 0.2 && q.hp < 99), g0 = grow[0], g1 = grow[grow.length - 1];
    const rate = g0 && g1 && g1.t > g0.t ? (g1.hp - g0.hp) / (g1.t - g0.t) : 0;
    s.check('it grows at about RULES.regenRate a second', grow.length >= 5 && g1.t - g0.t > 1.5 && Math.abs(rate - R.regenRate) < 1.2, { rate: +rate.toFixed(2), over: g0 && g1 ? +(g1.t - g0.t).toFixed(2) : 0 });
    const flagged = grow.filter((q) => q.healing).length, plated = grow.filter((q) => q.plate).length, mine = grow.length ? grow[grow.length - 1].self - grow[0].self : 0;
    s.check('G.self.healing and the plate are on all the way up', grow.length > 0 && flagged >= grow.length * 0.9 && plated >= grow.length * 0.85, { frames: grow.length, flagged, plated });
    s.check('my own health follows the host', grow.length > 0 && Math.abs(mine - (g1.hp - g0.hp)) < 4, { mine, host: g0 && g1 ? +(g1.hp - g0.hp).toFixed(1) : null });
    const done = after.filter((q) => q.hp >= 100), tail = done.filter((q) => q.t > done[0].t + 0.6);
    s.check('full health: the healing mark goes off', tail.length >= 2 && tail.every((q) => !q.healing && !q.plate), { n: tail.length, on: tail.filter((q) => q.healing || q.plate).length });
    // ---- the final minute
    s.check('before the final minute nothing says "no healing"', await page.evaluate(() => !window.__pt.G.noHeal && !document.getElementById('hud').classList.contains('noheal') && !window.__t.shown('#hudNoHeal') && window.__pt.G.clock.left > 60), await page.evaluate(() => window.__pt.G.clock.left));
    const last = await until(page, () => window.__pt.G.clock.left <= 59.5, null, 60000);
    await sleep(300);
    const fin = await page.evaluate(() => { const e = document.getElementById('hudNoHeal'), c = document.getElementById('hudClock').getBoundingClientRect(), r = e.getBoundingClientRect(); return { noHeal: window.__pt.G.noHeal, cls: document.getElementById('hud').classList.contains('noheal'), shown: window.__t.shown('#hudNoHeal'), text: e.textContent.trim(), upper: getComputedStyle(e).textTransform, under: Math.round(r.top - c.bottom), dx: Math.round(r.left - c.left), h: Math.round(r.height), says: window.__t.says.map((q) => q.line) }; });
    s.check('the final minute: G.noHeal is true', last && fin.noHeal === true, fin.noHeal);
    s.check('"NO HEALING" stands under the clock and the score, in line with the clock', fin.cls && fin.shown && /^no healing$/i.test(fin.text) && fin.upper === 'none' && fin.under > 4 && fin.under < 34 && Math.abs(fin.dx) < 4, fin);
    s.check('the announcer said final_min and not one_min', fin.says.includes('final_min') && !fin.says.includes('one_min'), fin.says);
    await s.shot(page, 'final-minute');
    await page.evaluate(() => { window.__t.rec.stop('heal'); window.__t.rec.start('late', window.__t.healSample); });
    s.check('the drone hurts me again', await hurtMe(85), (await info(page)).self.hp);
    await sleep((R.regenDelay + 3.5) * 1000);
    const b = await page.evaluate(() => window.__t.rec.stop('late'));
    const h1 = Math.max(...b.map((q) => q.hurtAt)), late = b.filter((q) => q.t >= h1 && q.alive), hpL = late.length ? late[0].hp : -1, span = late.length ? late[late.length - 1].t - h1 : 0;
    s.check('in the final minute health no longer grows', span > R.regenDelay + 2 && hpL < 100 && late.every((q) => Math.abs(q.hp - hpL) < 1e-6 && q.self <= Math.ceil(hpL)), { hp: hpL, secs: +span.toFixed(1), max: Math.max(...late.map((q) => q.hp)) });
    s.check('and nothing says it does', late.every((q) => !q.healing && !q.plate && q.noHeal), { healing: late.filter((q) => q.healing).length, plate: late.filter((q) => q.plate).length });
    await s.shot(page, 'final-minute-hurt');
    const i = await info(page);
    s.check('still no one_min line', !(await page.evaluate(() => window.__t.says.map((q) => q.line))).includes('one_min'), null);
    s.clean(p, i);
    await p.ctx.close(); return s;
  },

  /** One-life rounds (SPEC 13.2, 13.5, 13.6). Run 1, alone against two Rookies: a tagged drone stays out, tagging
   *  both ends the round ("last"), the HUD says VICTORY for END_MOMENT s over the live view and only then the results
   *  open, with "Last one standing" and the podium. Run 2, two players and a drone (a round that goes on after a
   *  tag-out needs someone else who is still in): the friend tags me out, I get "OUT THIS ROUND", stay out, and read
   *  "Tagged out" when the round is over. */
  /** Trying a blaster (SPEC 14.9) and switching (14.3): on the range in a burst rifle nobody owns, the sidearm, the
   *  blade, back, a tag, and home again with the profile as it was. */
  async tryout(browser, base) {
    const s = scenario('tryout'), p = await open(browser, base + '&seed=5', { w: 844, h: 390, touch: true, phone: true }), page = p.page;
    const mine = () => page.evaluate(() => { const q = window.__pt.G.profile; return JSON.stringify([q.xp, q.cash, q.own, q.slots, q.boosts, q.stats, q.tasks, q.log]); });
    const before = await mine();
    s.check('a blaster nobody owns can be tried', await page.evaluate(() => window.__pt.mods.Client.tryOut('trident')) === true && await until(page, () => window.__pt.G.phase === 'play', null, 45000), (await info(page)).phase);
    const st = await page.evaluate(() => { const G = window.__pt.G; return { id: G.tryOut, slots: G.self.slots, w: G.self.weapon, bots: [...G.players.values()].filter((q) => q.bot).map((q) => q.bot), world: G.world }; });
    s.check('it is in my hand on the range, with three Rookies', st.id === 'trident' && st.w === 'trident' && st.slots.join() === 'trident,spark' && st.bots.join() === '1,1,1' && st.world === 'sim', st);
    await sleep(900);
    const burst = await page.evaluate(async () => { const G = window.__pt.G, a = G.self.ammo.trident, n = window.__t.mine.shots; window.__pt.mods.Client.fire(); await new Promise((r) => setTimeout(r, 1500)); return [a - G.self.ammo.trident, window.__t.mine.shots - n]; });
    s.check('one pull is a burst of three', burst.join() === '3,3', burst);
    await s.shot(page, 'trident');
    const arms = [];
    for (const [to, w] of [[1, 'spark'], [2, 'edge'], [undefined, 'spark'], [0, 'trident']]) {
      arms.push(await page.evaluate(async ([to2, w2]) => { const pt = window.__pt, G = pt.G; await new Promise((r) => setTimeout(r, 300)); const ok = pt.mods.Client.swap(to2), at = G.now; while (G.now < G.self.drawUntil) await new Promise((r) => setTimeout(r, 30)); const h = pt.mods.Host.H.players.get(G.meId); return ok && G.self.weapon === w2 && h.w === w2 && Math.abs(G.self.drawDur - pt.C.WEAPONS[w2].draw) < 1e-9 && G.now - at >= G.self.drawDur - 0.01; }, [to, w]));
      if (w !== 'trident') await s.shot(page, w);
    }
    s.check('switching: by place, to the blade, to the last one; each takes its draw time, and the host knows', arms.every(Boolean), arms);
    await page.evaluate(() => window.__t.autoplay(true, { spin: true }));
    s.check('a tag', await until(page, () => window.__t.kills.some((k) => k.mine), null, 60000), (await info(page)).phase);
    await page.evaluate(() => { window.__t.autoplay(false); window.__pt.mods.Flow.leave(); });
    s.check('leaving ends it', await until(page, () => window.__pt.G.phase === 'home' && window.__pt.G.tryOut === null, null, 8000), (await info(page)).phase);
    s.check('nothing was earned, counted or used up', await mine() === before, [before, await mine()]);
    s.clean(p, await info(page)); await p.ctx.close(); return s;
  },
  async onelife(browser, base) {
    const s = scenario('onelife');
    const K = await import(pathToFileURL(path.join(ROOT, 'src/core/const.js')).href), E = await import(pathToFileURL(path.join(ROOT, 'src/core/economy.js')).href), R = K.RULES;
    const M = K.END_MOMENT, part = process.env.PT_PART || '';      // PT_PART=alone or friend: one of the two rounds, for a busy machine
    const says = (q, word) => q.drawn < 1 || (q.ending && q.hud && (q.wordShown || q.drawn < 5) && new RegExp('^' + word + '$', 'i').test(q.word || ''));
    if (part !== 'friend') {
    const p = await open(browser, base + '&seed=6', { w: 844, h: 390, touch: true, phone: true }), page = p.page;
    s.check('reaches play', await practice(page, { mode: 'ffa', lives: 1, botCount: 2, botLevel: 1, mins: 3 }), (await info(page)).phase);
    await page.evaluate(() => window.__t.watchEnd());
    await sleep(700);
    const hud0 = await page.evaluate(() => ({ lives: window.__pt.G.set.lives, one: document.getElementById('hud').classList.contains('one'), inShown: window.__t.shown('#hudIn'), n: window.__t.text('#hudInN'), lab: window.__t.text('#hudIn'), target: window.__t.shown('#hudFfaRival'), mine: window.__pt.G.self.lives }));
    s.check('a one-life round: the score block shows who is still in', hud0.lives === 1 && hud0.one && hud0.inShown && hud0.n === '3' && /^in/i.test(hud0.lab) && !hud0.target, hud0);
    await s.shot(page, 'hud');
    await page.evaluate(() => window.__t.autoplay(true, { spin: true }));
    const one = await until(page, () => window.__t.kills.some((k) => k.mine), null, 60000);
    await page.evaluate(() => window.__t.autoplay(false));
    const st = await page.evaluate(() => { const G = window.__pt.G, k = window.__t.kills.find((q) => q.mine), other = [...G.players.values()].find((q) => q.bot && q.id !== (k && k.to)); return { tagged: k ? k.to : null, other: other ? other.id : null, x: G.self.x, z: G.self.z }; });
    s.check('I tag the first drone', one && !!st.tagged && !!st.other, st);
    // the other drone is stood at the far end of the range while I wait to see that the first one stays out
    await page.evaluate(([id, x, z]) => window.__t.keepAt(id, x, z, 0), [st.other, st.x > 0 ? -30 : 30, st.z > 0 ? -20 : 20]);
    await sleep((R.respawn + 1.6) * 1000);
    const gone = await page.evaluate((id) => { const pt = window.__pt, v = pt.G.players.get(id), h = pt.mods.Host.H.players.get(id), k = window.__t.kills.find((q) => q.to === id); return { view: v ? { alive: v.alive, lives: v.lives } : null, out: h && h.out, back: window.__t.spawns.filter((q) => q.id === id && q.t > k.t).length, inN: window.__t.text('#hudInN'), phase: pt.G.phase, waited: +(pt.G.now - k.t).toFixed(1) }; }, st.tagged);
    s.check('a tagged drone does not come back', gone.view && gone.view.alive === false && gone.out === true && gone.back === 0 && gone.waited > R.respawn + 1 && gone.phase === 'play', gone);
    s.check('the HUD counts two still in', gone.inN === '2', gone.inN);
    await page.evaluate(([id]) => { const pt = window.__pt, g = pt.G.self, y = g.yaw * Math.PI / 180; window.__t.keepAt(null); pt.mods.Host._place(id, Math.max(-30, Math.min(30, g.x + Math.sin(y) * 8)), Math.max(-20, Math.min(20, g.z - Math.cos(y) * 8)), 0); window.__t.autoplay(true, { spin: true }); }, [st.other]);
    const ended = await until(page, () => window.__pt.G.phase === 'end', null, 90000);
    await s.shot(page, 'victory');
    await page.evaluate(() => window.__t.autoplay(false));
    const res = await page.evaluate(() => { const r = window.__pt.G.result; return r ? { reason: r.reason, winner: r.winner, outcome: r.outcome, secs: r.secs, me: window.__pt.G.meId, board: r.board.map((q) => ({ id: q.id, out: q.out, k: q.k, w: q.w })), cash: r.pay && r.pay.cash.parts, xp: r.pay && r.pay.xp.gained, row: r.board.find((q) => q.id === window.__pt.G.meId) } : null; });
    s.check('tagging both drones ends the round with reason "last"', ended && !!res && res.reason === 'last' && res.winner.id === res.me && res.outcome === 'win', res && [res.reason, res.winner, res.outcome]);
    s.check('the board: me still in, both drones out', !!res && res.board.length === 3 && res.board[0].id === res.me && !res.board[0].out && res.board[1].out && res.board[2].out, res && res.board);
    if (res) {
      const share = Math.min(1, res.secs / 90), played = res.cash.find((q) => q.label === 'Match played'), win = res.cash.find((q) => q.label === 'Win');
      s.check('a short round pays its share for playing and winning', res.secs < 90 && played && played.cash === Math.round(E.CASH.played * share) && win && win.cash === Math.round(E.CASH.win * share) && res.xp === E.matchXp({ mode: 'ffa', secs: res.secs }, res.row, 'win'), { secs: res.secs, played, win, xp: res.xp });
    }
    s.check('the results open', await results(page), null);
    await until(page, () => window.__t.end.done, null, 16000);
    const f = await page.evaluate(() => window.__t.end.frames.slice());
    const during = f.filter((q) => q.t > 0.05 && q.t < M - 0.2), open1 = f.find((q) => q.results), afterR = f.filter((q) => q.results);
    // the HUD changes with the first frame drawn after the result, and the word flies in: it is there by the fifth
    s.check('the HUD says VICTORY for the win moment', during.length >= 2 && during.some((q) => q.drawn >= 1) && during.every((q) => says(q, 'victory')), { frames: during.length, bad: during.filter((q) => !says(q, 'victory')).slice(0, 2) });
    const lined = during.filter((q) => q.drawn >= 1);
    s.check('with one line under it: the mode and who played', lined.length > 0 && lined.every((q) => /^Free For All · 1 player · 2 bots$/.test(q.line || '')), lined[0] && lined[0].line);
    s.check('the controls are hidden during the moment', lined.length > 0 && lined.every((q) => q.controls === 0), lined.filter((q) => q.controls).slice(0, 2));
    s.check('the results do not open earlier than END_MOMENT', !!open1 && open1.t > M - 0.1 && onTime(f, open1, M) && during.every((q) => !q.results && q.moment), open1 && [+open1.t.toFixed(2), open1.drawn]);
    s.check('once the results are open the HUD is gone', afterR.length > 2 && afterR.slice(2).every((q) => !q.hud), afterR.slice(2).filter((q) => q.hud).length);
    const end1 = await page.evaluate(() => {
      const t = document.getElementById('endTitle'), pods = document.querySelectorAll('#scPodium .sc-pod').length;
      return { title: t.textContent.trim(), upper: getComputedStyle(t).textTransform, why: window.__t.text('.sc-end-why'), pods, outMarks: document.querySelectorAll('.sc-end .sc-out, .sc-end [data-out="1"]').length };
    });
    s.check('the results say LAST ONE STANDING', /^last one standing$/i.test(end1.title) && end1.upper === 'none', [end1.title, end1.upper, end1.why]);
    s.check('against bots alone there is no podium: the headline and the table say it', end1.pods === 0, end1.pods);
    await s.shot(page, 'results');
    s.clean(p, await info(page));
    await p.ctx.close();
    }
    if (part === 'alone') return s;

    // ---- run 2: two players and a drone; the friend tags me out and the round goes on
    const a = await open(browser, base + '&local=1&seed=6', { w: 844, h: 390, touch: true, phone: true, quick: true });
    await a.page.evaluate(() => { window.__pt.G.profile.name = 'ALPHA'; });
    let code = null;
    try { code = await a.page.evaluate(() => window.__pt.mods.Flow.host({ mode: 'ffa', world: 'sim', mins: 3, lives: 1 })); } catch (e) { s.notes.push('host: ' + e.message); }
    s.check('the friend opens a one-life lobby', /^[A-Z]{4}$/.test(code || ''), code);
    if (!code) { await a.ctx.close(); return s; }
    const me = await a.ctx.newPage(), merr = [];
    me.on('pageerror', (e) => merr.push(String(e.message || e)));
    await me.addInitScript(() => { try { window.localStorage.removeItem('prismtag2:profile'); } catch (e) { /* none */ } });
    await start(me, base + '&local=1', true);
    await me.evaluate(() => { window.__pt.G.profile.name = 'BRAVO'; });
    await joinMatch(me, code, s);
    s.check('I join', await until(a.page, () => window.__pt.G.lobby.players.length === 2, null, 30000) && await until(me, () => window.__pt.G.phase === 'lobby', null, 15000), null);
    const droneId = await a.page.evaluate(() => window.__pt.mods.Flow.addBot(1) || window.__pt.mods.Host.H && [...window.__pt.mods.Host.H.players.values()].filter((q) => q.bot).map((q) => q.id)[0]);
    await sleep(600);
    const lobby = await me.evaluate(async () => { document.getElementById('btnMatch').click(); await new Promise((r) => setTimeout(r, 200)); return { lives: window.__pt.G.set.lives, note: window.__t.text('#lbLivesNote'), n: window.__pt.G.lobby.players.length }; });      // the friend reads the rules one tap deeper
    s.check('the lobby tells me it is a one-life round', lobby.lives === 1 && /one life/i.test(lobby.note || '') && lobby.n === 3, lobby);
    await me.bringToFront(); await sleep(300); await s.shot(me, 'lobby-guest');
    await a.page.evaluate(() => window.__pt.mods.Flow.start());
    s.check('both reach play', await until(a.page, () => window.__pt.G.phase === 'play', null, 20000) && await until(me, () => window.__pt.G.phase === 'play', null, 20000), null);
    await me.evaluate(() => window.__t.watchEnd()); await a.page.evaluate(() => window.__t.watchEnd());
    const myId = await me.evaluate(() => window.__pt.G.meId);
    const bot = await a.page.evaluate(() => { const d = [...window.__pt.mods.Host.H.players.values()].find((q) => q.bot); return d ? d.id : null; });
    await a.page.evaluate((id) => window.__t.keepAt(id, 29, 18, 0), bot);
    await a.page.evaluate((id) => { const H = window.__pt.mods.Host; H._place(id, -29, -18, 90); H._place(window.__pt.G.meId, -23, -18, 270); }, myId);
    await until(me, () => Math.hypot(window.__pt.G.self.x + 29, window.__pt.G.self.z + 18) < 0.6, null, 15000);
    await sleep(R.spawnGuard * 1000 + 600);
    await a.page.bringToFront();
    await a.page.evaluate((id) => { window.__t.duel = setInterval(() => { const pt = window.__pt, G = pt.G, v = G.players.get(id), g = G.self; if (G.phase !== 'play' || !v || !v.alive) return; window.__t.aimAt(v.rx, 1.0, v.rz); if (g.ammo[g.weapon] <= 0 && !(g.reloadUntil > G.now)) pt.mods.Client.reload(); else pt.mods.Client.fire(); }, 60); }, myId);
    const out = await until(me, () => window.__pt.G.self.alive === false, null, 40000);
    await a.page.evaluate(() => clearInterval(window.__t.duel));
    s.check('the friend tags me out', out, (await info(me)).self);
    await me.bringToFront(); await sleep(900);
    const card = await me.evaluate(() => { const g = window.__pt.G, hud = document.getElementById('hud'), c = document.getElementById('hudRespawn'), o = c.querySelector('.h-out'); return { dead: hud.classList.contains('dead'), card: window.__t.shown('#hudRespawn'), head: o.textContent.trim(), headShown: getComputedStyle(o).display !== 'none', upper: getComputedStyle(o).textTransform, by: window.__t.text('#hudRsBy'), how: window.__t.text('#hudRsHow'), n: window.__t.text('#hudRsN'), lab: window.__t.text('#hudRsInLab'), inN: window.__t.text('#hudInN'), bar: getComputedStyle(c.querySelector('.h-bar')).display, respawnAt: g.self.respawnAt, lives: g.self.lives, grey: getComputedStyle(document.getElementById('gl')).filter }; });
    s.check('the card says OUT THIS ROUND', card.card && card.headShown && /^out this round$/i.test(card.head) && card.upper === 'none', card);
    s.check('it keeps who tagged me and with what', card.by === 'ALPHA' && /pulse/i.test(card.how || ''), [card.by, card.how]);
    s.check('it shows the number still in where the countdown was, and no "back in"', card.n === '2' && /^still in$/i.test(card.lab || '') && card.inN === '2' && card.bar === 'none', [card.n, card.lab, card.inN, card.bar]);
    s.check('#hud has "dead" and the view is grey', card.dead && /grayscale/.test(card.grey), [card.dead, card.grey]);
    await s.shot(me, 'out');
    await sleep((R.respawn + 1.6) * 1000);
    const still = await me.evaluate(() => { const g = window.__pt.G; return { alive: g.self.alive, respawnAt: g.self.respawnAt, lives: g.self.lives, spawns: window.__t.spawns.filter((q) => q.me && q.t > (window.__t.kills.find((k) => k.me) || { t: 0 }).t).length, phase: g.phase, docked: document.getElementById('hud').classList.contains('watch'), dead: document.getElementById('hud').classList.contains('dead'), n: window.__t.text('#hudRsN') }; });
    s.check('no respawn happens and the round goes on', still.alive === false && still.respawnAt === 0 && still.lives === 0 && still.spawns === 0 && still.phase === 'play' && still.dead, still);
    s.check('after a moment the card makes room to watch the round', still.docked && still.n === '2', still);
    await s.shot(me, 'out-watching');
    // the friend finishes the round against the drone
    await a.page.bringToFront();
    await a.page.evaluate((id) => { const pt = window.__pt, g = pt.G.self; window.__t.keepAt(null); pt.mods.Host._place(id, g.x + 8, g.z, 270); window.__t.autoplay(true, { spin: true }); }, bot);
    const over = await until(me, () => window.__pt.G.phase === 'end', null, 90000);   // (no picture here: with two tabs drawing, a screenshot outlasts the 1.6 s moment; the frames below say what was on the screen)
    await a.page.evaluate(() => window.__t.autoplay(false));
    const r2 = await me.evaluate(() => { const r = window.__pt.G.result; return r ? { reason: r.reason, outcome: r.outcome, winner: r.winner, row: r.board.find((q) => q.id === window.__pt.G.meId) } : null; });
    s.check('the round ends with reason "last" and I lost it', over && !!r2 && r2.reason === 'last' && r2.outcome === 'lose' && r2.row && r2.row.out === true, r2);
    s.check('my results open', await results(me), null);
    s.check('the friend\'s results open', await results(a.page), null);
    const f2 = await me.evaluate(() => window.__t.end.frames.slice());
    const mom = (fr) => fr.filter((q) => q.t > 0.05 && q.t < M - 0.2);
    const mMe = mom(f2), mA = mom(await a.page.evaluate(() => window.__t.end.frames.slice()));
    s.check('my HUD said DEFEAT for the moment, controls hidden, no results yet', mMe.some((q) => q.drawn >= 1) && mMe.every((q) => says(q, 'defeat') && (q.drawn < 1 || q.controls === 0) && !q.results), { frames: mMe.length, bad: mMe.filter((q) => !(says(q, 'defeat') && (q.drawn < 1 || q.controls === 0) && !q.results)).slice(0, 2) });
    s.check('the friend\'s HUD said VICTORY', mA.some((q) => q.drawn >= 1) && mA.every((q) => says(q, 'victory') && !q.results), { frames: mA.length, bad: mA.filter((q) => !(says(q, 'victory') && !q.results)).slice(0, 2) });
    const t2 = await me.evaluate(() => ({ title: window.__t.text('#endTitle'), why: window.__t.text('.sc-end-why'), pods: [...document.querySelectorAll('#scPodium .sc-pod')].map((e) => { const r = e.getBoundingClientRect(); return { place: e.dataset.place, me: e.classList.contains('sc-me'), who: (e.querySelector('.sc-pod-who') || {}).textContent, gun: (e.querySelector('.sc-pod-w') || {}).textContent, tags: (e.querySelector('.sc-pod-k') || {}).textContent, x: Math.round(r.left + r.width / 2), top: Math.round(r.top), h: Math.round(r.height), on: r.width > 20 && r.bottom <= window.innerHeight + 1 && r.top >= -1 }; }) })), tA = await a.page.evaluate(() => window.__t.text('#endTitle'));
    const p1 = t2.pods.find((q) => q.place === '1'), p2 = t2.pods.find((q) => q.place === '2'), p3 = t2.pods.find((q) => q.place === '3');
    s.check('with a friend in the round the podium shows places 1 to 3, the winner tallest and in the middle', t2.pods.length === 3 && p1 && p2 && p3 && t2.pods.every((q) => q.on) && p1.who === 'ALPHA' && t2.pods.filter((q) => q.me).length === 1 && p1.h > p2.h && p2.h >= p3.h && p1.x > Math.min(p2.x, p3.x) && p1.x < Math.max(p2.x, p3.x), t2.pods);
    s.check('each podium block names the player, the weapon and the tags', t2.pods.every((q) => q.who && q.gun && /tag/.test(q.tags || '')), t2.pods.map((q) => [q.who, q.gun, q.tags]));
    s.check('my results say TAGGED OUT', /^tagged out$/i.test(t2.title || ''), t2);
    s.check('the friend\'s results say LAST ONE STANDING', /^last one standing$/i.test(tA || ''), tA);
    await sleep(300); await s.shot(me, 'results-out');
    s.clean(a, await info(a.page));
    s.check('I have no errors', !merr.length && !(await info(me)).errors.length, [merr, (await info(me)).errors]);
    await a.ctx.close();
    return s;
  },

  /** A boss wave (SPEC 13.3, 13.4) on the range: Last Stand jumps to wave 5 (test hook). The boss comes with its
   *  escorts and calls more as its health drops; when the wave is cleared three upgrades are offered, one is taken by
   *  tagging it, its effect is measured, the next wave follows 3 s later, and the result and the pay count the boss. */
  async boss(browser, base) {
    const s = scenario('boss'), p = await open(browser, base + '&seed=7', { w: 844, h: 390, touch: true, phone: true }), page = p.page;
    const K = await import(pathToFileURL(path.join(ROOT, 'src/core/const.js')).href), E = await import(pathToFileURL(path.join(ROOT, 'src/core/economy.js')).href), B = K.BOSSES[0];
    // Pro controls: the six gadgets are on the screen (the simple screen has none), and this fight is won with them.
    // This machine draws a few frames a second, and an automatic can fire once a frame at most: the fight is fought with a
    // Brute (few, hard shots), so that it is as long here as on a phone.
    await page.evaluate(() => { const G = window.__pt.G; G.cfg.controls = 'pro'; G.profile.own = { ...G.profile.own, 'b:brute': true }; G.profile.slots = ['pulse', 'brute']; window.__pt.mods.Flow.practice({ world: 'sim', mode: 'horde', mins: 10 }); });
    const skip = await page.evaluate(() => window.__pt.mods.Host.skipToWave(5));
    s.check('the test hook takes (?test=1)', skip === true, skip);
    s.check('reaches play', await until(page, () => window.__pt.G.phase === 'play', null, 20000), (await info(page)).phase);
    const up = await until(page, () => { const w = window.__pt.G.ents.wave, v = w && w.boss != null ? window.__pt.G.players.get(w.boss) : null; return !!v && v.alive; }, null, 15000);
    // every 100 ms: the boss's health and every other wave drone seen so far, with the boss health it first showed at
    await page.evaluate(([short, escorts]) => {
      // at the few frames a second of this machine the robot hits little and dodges nothing: it may go down as often as it likes
      setInterval(() => { const h = window.__pt.mods.Host.H.players.get(window.__pt.G.meId); if (h && h.lives < 3 && !h.out) h.lives = 3; }, 200);
      const G = window.__pt.G, W = window.__t.bossWatch = { boss: G.ents.wave.boss, seen: {}, hp: [], bar: [], trace: [], n: 0, t0: G.now, f: 0 };
      const fr = () => { W.f++; window.requestAnimationFrame(fr); }; fr();
      W.t = setInterval(() => {
        const b = G.players.get(W.boss), frac = b ? b.hp / b.hpMax : 0;
        for (const v of G.players.values()) if (v.bot && !v.isMe && !v.boss && !v.perk && !(v.id in W.seen)) W.seen[v.id] = b && b.alive ? frac : -1;
        // PT_PART=short, for a busy machine: the boss loses the health between the points where something is checked at once. It is still shot past two thirds and one third, and down.
        if (short && b && b.alive) { const h = window.__pt.mods.Host.H.players.get(W.boss), n = Object.keys(W.seen).length, to = n < escorts ? 1 : n < escorts + 2 ? 0.7 : n < escorts + 4 ? 0.37 : 0.12; if (h && h.hp > h.hpMax * to) h.hp = h.hpMax * to; }
        if (++W.n % 20 === 0) W.trace.push([Math.round(G.now - W.t0), Math.round(G.self.hp), G.self.lives, +frac.toFixed(2), [...G.players.values()].filter((v) => v.bot && v.alive && !v.boss && !v.perk).length, window.__t.mine.shots, window.__t.mine.hits, Math.round(b ? Math.hypot(b.rx - G.self.x, b.rz - G.self.z) : -1), G.self.energy, W.f].join('/'));
        if (b && b.alive) { const m = /scaleX\(([\d.]+)\)/.exec(document.getElementById('hudBossFill').style.transform || ''); W.bar.push([frac, m ? +m[1] : -1, document.getElementById('hud').classList.contains('boss')]); }
      }, 100);
    }, [process.env.PT_PART === 'short', B.escorts]);
    const w0 = await page.evaluate(() => { const G = window.__pt.G, v = G.players.get(G.ents.wave.boss); return { wave: window.__t.waves[0], says: window.__t.says.map((q) => q.line), boss: v ? { id: v.id, boss: v.boss, hp: v.hp, hpMax: v.hpMax, name: v.name, bot: v.bot } : null, ents: G.ents.wave }; });
    s.check('wave 5 is a boss wave: the event names the boss and its escorts', up && w0.wave && w0.wave.n === 5 && w0.wave.boss === B.id && w0.wave.count === 1 + B.escorts, w0.wave);
    // SPEC 13.17: the boss wave is called by the name of its boss, once, and not as an ordinary wave
    s.check('the announcer calls the boss by its name, not "boss" or "wave"', w0.says.includes('boss_' + B.id) && !w0.says.includes('boss') && !w0.says.includes('wave'), w0.says);
    s.check('the boss is in the snapshot with its health', !!w0.boss && w0.boss.boss === B.id && w0.boss.hpMax === B.hp && w0.boss.hp > B.hp * 0.9 && w0.boss.name === B.name.toUpperCase() && w0.ents.boss === w0.boss.id, w0.boss);
    // The hook skipped four waves, and with them the energy they pay (2 a wave): I hold what I would by now, and
    // raise a shield for the look at the boss.
    await page.evaluate((max) => { const pt = window.__pt, h = pt.mods.Host.H.players.get(pt.G.meId); h.energy = Math.min(max, h.energy + 8); }, K.RULES.energyMax);
    await until(page, (max) => window.__pt.G.self.energy >= max - 1, K.RULES.energyMax, 3000);
    await page.evaluate(() => { const G = window.__pt.G, v = G.players.get(G.ents.wave.boss); window.__pt.mods.Client.useGadget('shield'); window.__t.aimAt(v.rx, 1.6, v.rz); });
    await sleep(600);
    const bar = await page.evaluate(() => { const G = window.__pt.G, v = G.players.get(G.ents.wave.boss), e = document.getElementById('hudBoss'), r = e.getBoundingClientRect(), sc = document.getElementById('hudScore').getBoundingClientRect(), m = /scaleX\(([\d.]+)\)/.exec(document.getElementById('hudBossFill').style.transform || ''); return { shown: window.__t.shown('#hudBoss'), cls: document.getElementById('hud').classList.contains('boss'), name: window.__t.text('#hudBossName'), fill: m ? +m[1] : -1, frac: v ? v.hp / v.hpMax : -1, tip: getComputedStyle(e.querySelector('em')).display !== 'none' && +getComputedStyle(e.querySelector('em')).opacity > 0.3, top: Math.round(r.top), cx: Math.round((r.left + r.width / 2) - window.innerWidth / 2), w: Math.round(r.width), scBottom: Math.round(sc.bottom), onScore: r.left < sc.right && sc.left < r.right && r.top < sc.bottom && sc.top < r.bottom }; });
    // this fight runs on the pro screen: the bar hangs right under the score block (on the simple screen it is the very top line: test/e2e/hud.cjs)
    s.check('#hudBoss shows its name and a health bar at the top centre, right under the score block', bar.shown && bar.cls && bar.name === B.name.toUpperCase() && Math.abs(bar.fill - bar.frac) < 0.03 && bar.top >= bar.scBottom - 1 && bar.top <= bar.scBottom + 16 && Math.abs(bar.cx) < 3 && !bar.onScore, bar);
    s.check('the first boss of a match comes with the hint "Aim for the head"', bar.tip, bar.tip);
    await s.shot(page, 'boss');
    // Left and right in turn: a player who stands still in front of a boss does not last. (Keys: this page has no motion.)
    let thumb = true;
    const strafe = (async () => { for (let k = 0; thumb; k++) { const c = k % 2 ? 'd' : 'a'; await page.keyboard.down(c); await sleep(1100); await page.keyboard.up(c); } })();
    await page.evaluate(() => { window.__pt.mods.Client.swap(1); window.__t.fight(true); });
    let shot2 = false;
    const fell = await (async () => { for (let t = 0; t < 240; t++) { const q = await page.evaluate(() => { const W = window.__t.bossWatch, b = window.__pt.G.players.get(W.boss); return { down: window.__t.kills.some((k) => k.to === W.boss), frac: b ? b.hp / b.hpMax : 0, phase: window.__pt.G.phase }; }); if (q.down) return true; if (q.phase !== 'play') return false; if (!shot2 && q.frac < 0.6) { shot2 = true; await s.shot(page, 'boss-hurt'); } await sleep(500); } return false; })();
    s.check('the boss is brought down', fell, await page.evaluate(() => ({ phase: window.__pt.G.phase, lives: window.__pt.G.self.lives, wave: window.__pt.G.ents.wave, trace: window.__t.bossWatch.trace.join(' ') })));
    const offered = await until(page, () => window.__t.perks.some((q) => q.op === 'offer'), null, 90000);
    thumb = false; await strafe;
    await page.evaluate(() => { window.__t.fight(false); window.__pt.mods.Client.swap(0); clearInterval(window.__t.bossWatch.t); });
    const W = await page.evaluate(() => ({ seen: window.__t.bossWatch.seen, bar: window.__t.bossWatch.bar, kills: window.__t.kills.filter((k) => k.mine).length, says: window.__t.says.map((q) => q.line), bossKill: window.__t.kills.find((k) => k.to === window.__t.bossWatch.boss) }));
    // The host calls at "under two thirds" (under one third) of its own health and tells every phone that health rounded
    // up (host.js damage: Math.ceil). A boss the host has at 399.4 of 600 reads 400 of 600 here, exactly two thirds: an
    // escort first seen at exactly a threshold came from the call, not with the boss. So the threshold itself is "passed".
    const T2 = 2 / 3 + 1e-9, T1 = 1 / 3 + 1e-9;
    const fr = Object.values(W.seen), first = fr.filter((x) => x > T2).length, mid = fr.filter((x) => x >= 0 && x <= T2 && x > T1).length, late = fr.filter((x) => x >= 0 && x <= T1).length + fr.filter((x) => x < 0).length;
    s.check('its escorts arrive with it', first === B.escorts, { first, all: fr.map((x) => +x.toFixed(4)) });
    s.check('more arrive when its health passes 2/3, and again at 1/3', mid + late === 4 && mid >= 2 && fr.length === B.escorts + 4, { mid, late, all: fr.map((x) => +x.toFixed(4)) });
    console.log('      boss health when each escort was first seen: ' + fr.map((x) => +x.toFixed(4)).join(' '));
    // the bar is drawn once a frame: it may show the health of up to half a second ago
    const lag = (q, i) => W.bar.slice(Math.max(0, i - 5), i + 1).some((o) => Math.abs(o[0] - q[1]) < 0.04), off = W.bar.filter((q, i) => !(q[2] && lag(q, i)));
    s.check('the bar follows its health all the way down', W.bar.length > 20 && !off.length && Math.min(...W.bar.map((q) => q[1])) < 0.2, { n: W.bar.length, off: off.slice(0, 3) });
    s.check('bringing it down is my tag, and the announcer says "boss_down"', W.bossKill && W.bossKill.mine && W.says.includes('boss_down'), [W.bossKill, W.says.slice(-6)]);
    if (!offered) { s.check('three upgrades are offered', false, await page.evaluate(() => ({ phase: window.__pt.G.phase, wave: window.__pt.G.ents.wave, lives: window.__pt.G.self.lives, result: window.__pt.G.result && window.__pt.G.result.reason, says: window.__t.says.map((q) => q.line).slice(-8) }))); await s.shot(page, 'no-offer'); s.clean(p, await info(page)); await p.ctx.close(); return s; }
    // ---- three upgrades to pick from
    await sleep(500);
    const offer = await page.evaluate(() => {
      const G = window.__pt.G, o = window.__t.perks.find((q) => q.op === 'offer'), list = (o.ids || []).map((id) => G.players.get(id)).filter(Boolean);
      const mid = list[1] || list[0]; if (mid) window.__t.aimAt(mid.rx, 1.1, mid.rz);
      return { ids: o.ids, targets: list.map((v) => ({ id: v.id, perk: v.perk, name: v.name, hp: v.hp, hpMax: v.hpMax, alive: v.alive, x: v.rx, z: v.rz, d: +Math.hypot(v.rx - o.x, v.rz - o.z).toFixed(2), b: +(Math.atan2(v.rx - o.x, -(v.rz - o.z)) * 180 / Math.PI).toFixed(1) })), wave: G.ents.wave, says: window.__t.says.map((q) => q.line), bossGone: !document.getElementById('hud').classList.contains('boss') };
    });
    await sleep(500);
    const ban = await page.evaluate(() => ({ cls: document.getElementById('hud').classList.contains('picking'), shown: window.__t.shown('#hudPick'), head: window.__t.text('#hudPick b'), sub: window.__t.text('#hudPick .h-sub'), n: window.__t.text('#hudPickN'), pick: window.__pt.G.ents.wave.pick, centre: (() => { const r = document.getElementById('hudPick').getBoundingClientRect(); return r.top < window.innerHeight / 2 && r.bottom > window.innerHeight / 2 && r.left < window.innerWidth / 2 && r.right > window.innerWidth / 2; })() }));
    const kinds = offer.targets.map((q) => q.perk), gaps = offer.targets.slice(1).map((q, i) => +((((q.b - offer.targets[i].b) % 360) + 540) % 360 - 180).toFixed(1));
    s.check('the wave is cleared and three different upgrades are offered', offered && offer.ids.length === 3 && new Set(kinds).size === 3 && kinds.every((k) => K.PERK_IDS.includes(k)) && offer.targets.every((q) => q.alive && q.hpMax === 1 && q.name === K.PERKS[q.perk].name.toUpperCase()), offer.targets);
    // a fan of 6 m with 24 degrees between neighbours: the chords say so wherever I have walked since
    const chord = (i, j) => (offer.targets[i] && offer.targets[j] ? Math.hypot(offer.targets[i].x - offer.targets[j].x, offer.targets[i].z - offer.targets[j].z) : -1), c1 = 12 * Math.sin(12 * Math.PI / 180), c2 = 12 * Math.sin(24 * Math.PI / 180);
    s.check('they stand in a fan of 6 m around me, 24 degrees apart', Math.abs(chord(0, 1) - c1) < 0.12 && Math.abs(chord(1, 2) - c1) < 0.12 && Math.abs(chord(0, 2) - c2) < 0.2 && offer.targets.every((q) => Math.abs(q.d - 6) < 1.5) && gaps.every((g) => Math.abs(Math.abs(g) - 24) < 8), { chords: [chord(0, 1), chord(1, 2), chord(0, 2)].map((v) => +v.toFixed(2)), want: [+c1.toFixed(2), +c2.toFixed(2)], d: offer.targets.map((q) => q.d), gaps });
    s.check('the banner shows: PICK AN UPGRADE, the seconds left, "Tag one to take it"', ban.cls && ban.shown && /^pick an upgrade$/i.test(ban.head || '') && /^tag one to take it/i.test(ban.sub || '') && /^\d+ s$/.test(ban.n || '') && ban.pick > 0 && ban.pick <= K.PICK_S && !ban.centre, ban);
    s.check('the announcer says "perk" and the boss bar is gone', offer.says.includes('perk') && offer.bossGone, offer.says.slice(-4));
    await s.shot(page, 'upgrades');
    const want = ['plating', 'overclock'].find((k) => kinds.includes(k)), tgt = offer.targets.find((q) => q.perk === want);
    s.check('Plating or Overclock is on offer (three of four always hold one of them)', !!tgt, kinds);
    const before = await page.evaluate(() => { const pt = window.__pt, h = pt.mods.Host.H.players.get(pt.G.meId); return { kills: window.__t.kills.length, hits: window.__t.mine.hits, k: h.k, score: h.score, energy: h.energy, energyT: h.energyT, shield: h.shield, armor: h.armor || 0, dmgEv: window.__t.ev.damage || 0 }; });
    const took = tgt ? await page.evaluate(async (id) => {
      const pt = window.__pt, G = pt.G;
      for (let i = 0; i < 60 && !window.__t.perks.some((q) => q.op === 'take'); i++) {
        const v = G.players.get(id); if (!v) break;
        window.__t.aimAt(v.rx, 1.1, v.rz); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));      // a shot goes where the picture on the glass aims (Client.shown), not where the phone has turned since
        const g = G.self; if (g.ammo[g.weapon] <= 0 && !(g.reloadUntil > G.now)) pt.mods.Client.reload(); else if (!v.guard) pt.mods.Client.fire();
        await new Promise((r) => setTimeout(r, 120));
      }
      return window.__t.perks.find((q) => q.op === 'take') || null;
    }, tgt.id) : null;
    s.check('a shot at one takes it (event perk take, mine)', !!took && took.id === want && took.mine === true && Array.isArray(took.at) && took.at.length === 3, took);
    await sleep(600);
    const aft = await page.evaluate(([want2, ids]) => { const pt = window.__pt, G = pt.G, h = pt.mods.Host.H.players.get(G.meId), chip = document.querySelector('#hudPerks .h-perk[data-perk="' + want2 + '"]'), cs = chip ? getComputedStyle(chip) : null, r = chip ? chip.getBoundingClientRect() : null; return { kills: window.__t.kills.length, k: h.k, score: h.score, energy: h.energy, energyT: h.energyT, left: ids.filter((id) => G.players.has(id)).length, perks: G.ents.wave.perks, pick: G.ents.wave.pick, picking: document.getElementById('hud').classList.contains('picking'), chip: !!cs && cs.display !== 'none' && r.width > 10, chipText: chip ? chip.textContent.trim() : null, others: [...document.querySelectorAll('#hudPerks .h-perk')].filter((e) => e.dataset.perk !== want2 && getComputedStyle(e).display !== 'none').length, banner: window.__t.text('#hudBanner'), bannerOn: +getComputedStyle(document.getElementById('hudBanner')).opacity > 0.3 }; }, [want, offer.ids]);
    // Energy also comes with time (+1 every RULES.energyEvery s alive): the host's own timer says whether that fell in
    // between (it starts again from 0 when it pays), so the count is exact whenever the take happens.
    const ticked = aft.energyT < before.energyT ? 1 : 0;
    s.check('taking it is no tag: no kill, no score, no energy for it', aft.kills === before.kills && aft.k === before.k && aft.score === before.score && aft.energy === before.energy + ticked, [before, aft, ticked]);
    s.check('all three targets leave and the pick is over', aft.left === 0 && aft.pick === 0 && !aft.picking, aft);
    s.check('the HUD names what was taken and what it does', !!want && aft.bannerOn && (aft.banner || '').toLowerCase().includes(K.PERKS[want].name.toLowerCase()) && (aft.banner || '').includes(K.PERKS[want].text), aft.banner);
    s.check('its chip appears in #hudPerks', !!want && aft.chip && (aft.chipText || '').toLowerCase().includes(K.PERKS[want].name.toLowerCase()) && aft.others === 0 && aft.perks[want] === 1, [aft.chipText, aft.perks, aft.others]);
    await s.shot(page, 'taken');
    // the armor is there for an instant only: the first bot of the wave may have hit it before a busy machine gets round to looking
    await page.evaluate(() => { const pt = window.__pt, t = window.__t; t.arm = null; const every = setInterval(() => { const h = pt.mods.Host.H.players.get(pt.G.meId); if (h && h.armor > (t.arm ? t.arm.armor : 0)) t.arm = { armor: h.armor, hostShield: h.shield }; if (t.waves.some((q) => q.n === 7)) clearInterval(every); }, 8); });
    const next = await until(page, () => window.__t.waves.some((q) => q.n === 6), null, 10000);
    const gap = await page.evaluate(() => { const w = window.__t.waves.find((q) => q.n === 6), t = window.__t.perks.find((q) => q.op === 'take'); return w && t ? w.t - t.t : -1; });
    s.check('the next wave starts about 3 s later', next && Math.abs(gap - 3) < 0.6, +gap.toFixed(2));
    // ---- the effect is real
    if (want === 'plating') {
      await sleep(500);
      const pl = await page.evaluate(() => { const pt = window.__pt, h = pt.mods.Host.H.players.get(pt.G.meId); return { ...(window.__t.arm || { armor: 0, hostShield: 0 }), now: h.armor, shield: pt.G.self.shield, hud: window.__t.text('#hudShieldN') }; });
      s.check('Plating is real: +30 armor as the next wave starts', before.armor === 0 && pl.armor === K.PERKS.plating.armor && pl.hostShield >= pl.armor && pl.shield >= Math.floor(pl.now) - 5 && pl.shield > 0, [before.armor, before.shield, pl]);
      s.notes.push('plating: ' + JSON.stringify(pl));
    } else if (want === 'overclock') {
      const oc = await page.evaluate(async () => {
        const pt = window.__pt, G = pt.G, H = pt.mods.Host.H, per = [];
        const turret = () => H.ents.turrets.some((t) => t.owner === G.meId);   // (a turret of mine would take health off them too)
        for (let i = 0; i < 80 && per.length < 4; i++) {
          const v = window.__t.visibleFoe(); if (!v || window.__t.dist(v) > 25) { await new Promise((r) => setTimeout(r, 150)); continue; }
          const n0 = window.__t.mine.hits, was = [...H.players.values()].filter((q) => q.bot && q.alive && !q.perk).map((q) => [q, q.hp, q.shield]);
          window.__t.aimAt(v.rx, 1.0, v.rz); await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const g = G.self; if (g.ammo[g.weapon] <= 0 && !(g.reloadUntil > G.now)) { pt.mods.Client.reload(); await new Promise((r) => setTimeout(r, 1900)); continue; }
          pt.mods.Client.fire(); await new Promise((r) => setTimeout(r, 260));
          // the drone my shot found is the one whose health fell: another can stand in the line to the one I aimed at
          const hit = was.filter(([q, hp]) => q.hp < hp - 0.01);
          if (window.__t.mine.hits === n0 + 1 && hit.length === 1 && hit[0][0].alive && hit[0][2] === 0 && hit[0][0].shield === 0 && !turret()) per.push(+(hit[0][1] - hit[0][0].hp).toFixed(3));
        }
        return { per, weapon: G.self.weapon };
      });
      const base1 = K.gunAt('pulse', 1).dmg, body = +(base1 * (1 + K.PERKS.overclock.dmg)).toFixed(3);
      s.check('Overclock is real: my Pulse Rifle does +15% on drones', oc.weapon === 'pulse' && oc.per.length >= 3 && oc.per.every((d) => [1, K.ZONES.belly, K.ZONES.legs, K.WEAPONS.pulse.headMul].some((k) => Math.abs(d - body * k) < 0.01)), { per: oc.per, body, stock: base1 });
    }
    // ---- the result and the pay count the boss
    await page.evaluate(() => { const H = window.__pt.mods.Host.H; H.endsAt = H.now + 1.5; });
    const ended = await until(page, () => window.__pt.G.phase === 'end', null, 30000);
    await sleep(400);
    const mo = await page.evaluate(() => ({ word: window.__t.text('#hudEndT'), line: window.__t.text('#hudEndS'), ending: document.getElementById('hud').classList.contains('ending') }));
    await s.shot(page, 'moment');
    const res = await page.evaluate(() => { const r = window.__pt.G.result; return r ? { reason: r.reason, bosses: r.bosses, waves: r.waves, outcome: r.outcome, secs: r.secs, mode: r.mode, row: r.board.find((q) => q.id === window.__pt.G.meId), cash: r.pay.cash, xp: r.pay.xp, levels: r.pay.levels, tasks: r.pay.tasks, bonus: r.pay.bonus } : null; });
    s.check('the result has bosses = 1', ended && !!res && res.bosses === 1 && res.waves >= 5 && res.mode === 'horde', res && [res.reason, res.bosses, res.waves]);
    s.check('the end moment says the wave and the boss', mo.ending && /^wave \d+$/i.test(mo.word || '') && /1 boss down/i.test(mo.line || ''), mo);
    if (res) {
      const part = res.cash.parts.find((q) => q.label === '1 boss'), sum = res.cash.parts.reduce((t, q) => t + q.cash, 0) + res.levels.reduce((t, q) => t + q.cash, 0) + res.tasks.reduce((t, q) => t + q.cash, 0) + res.bonus;
      const r0 = { mode: 'horde', waves: res.waves, bosses: res.bosses, secs: res.secs }, xp = E.matchXp(r0, res.row, res.outcome), xp0 = E.matchXp({ ...r0, bosses: 0 }, { ...res.row, bosses: 0 }, res.outcome);   // the row carries the player's own bosses (SPEC 13.2)
      s.check('the economy pays CASH.boss for it', !!part && part.cash === E.CASH.boss && E.CASH.boss === 100 && sum === res.cash.gained && res.cash.after - res.cash.before === res.cash.gained, [part, sum, res.cash.gained]);
      s.check('and XP.boss', res.xp.gained === xp && xp - xp0 === K.XP.boss && K.XP.boss === 150, [res.xp.gained, xp, xp0]);
    }
    s.check('the results open', await results(page), null);
    await sleep(300);
    const end = await page.evaluate(() => ({ title: window.__t.text('#endTitle'), bosses: window.__t.text('#endBosses'), xpParts: window.__t.text('.sc-paid-xp .sc-xp-parts'), cashParts: window.__t.text('.sc-paid-cash .sc-xp-parts') }));
    s.check('the results add the boss brought down', /1 boss brought down/.test(end.bosses || '') && /1 boss \+150/.test(end.xpParts || '') && /1 boss \+100/.test(end.cashParts || ''), end);
    await s.shot(page, 'results');
    s.clean(p, await info(page));
    await p.ctx.close(); return s;
  },
};

(async () => {
  if (!flag('no-build')) execFileSync('node', [path.join(ROOT, 'build.cjs')], { stdio: 'inherit' });
  fs.mkdirSync(SHOTS, { recursive: true });
  const srv = await startServer(0), base = srv.url + '/dist/index.html?test=1';
  const all = ['boot', 'ffa', 'team', 'zone', 'horde', 'touch', 'aim', 'desktop', 'sizes', 'mp', 'gone', 'end', 'shop', 'heal', 'onelife', 'boss', 'tryout'];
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
    } catch (e) {
      r = running && running.name === name ? running : { name, checks: [], shots: [], notes: [] };
      r.ok = false; r.checks.push({ what: 'scenario ran to the end', ok: false, got: String(e && e.message || e).split('\n')[0] });
    }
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
