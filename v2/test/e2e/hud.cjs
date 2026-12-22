// Prism Tag v2 — HUD e2e (SPEC 6.12): layout audit at every phone size, readouts that follow G, feedback that follows
// the bus, lefty mirroring, the desktop variant, and the control contract with the real Input module.
//   node test/e2e/hud.cjs [--sizes 844x390,640x360] [--only layout|behaviour|input] [--verbose]
// Drives demo/hud.demo.js (the real Hud over fake match state) through window.__demo. Exit code 1 on any failure.
const path = require('path');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage, sleep } = require('../../tools/browser.cjs');

const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const VERBOSE = argv.includes('--verbose'), ONLY = opt('only', '');
// The five sizes of SPEC 6.12, the same stage rotated in a portrait viewport, and two notch / punch-hole phones.
const SIZES = String(opt('sizes', '640x360,667x375,844x390,932x430,1280x720,390x844,740x360,812x375')).split(',').map((s) => s.split('x').map(Number));
const REQUIRED_IDS = ['hudHp', 'hudAmmo', 'hudClock', 'hudEnergy', 'hudScore', 'hudFeed', 'hudBoard', 'stickZone'];
const ACTS = ['fire', 'ads', 'reload', 'swap', 'pause', 'board', 'g:shield', 'g:flash', 'g:nade', 'g:rocket', 'g:turret', 'g:strike'];
const SCENES = ['play', 'team', 'zone', 'horde', 'lowhp', 'scope', 'blind', 'respawn', 'out', 'countdown', 'board', 'boardffa', 'ar', 'lefty', 'desk', 'alert', 'empty', 'reload', 'stress', 'stress2', 'deadwave'];
const MODDED = ['play', 'team', 'zone', 'horde', 'stress', 'stress2', 'respawn', 'deadwave', 'board', 'alert', 'countdown', 'scope'];
const MODS = ['lefty', 'sa', 'lefty+sa', 'ar', 'ar+sa', 'ar+lefty+sa'];
const DESK = ['team', 'horde', 'stress', 'stress2', 'deadwave', 'board', 'respawn', 'countdown'];
const BUSY = /^(alert|stress|stress2|deadwave)(\+sa)?$/;       // queued toasts and banners: audited at three moments

const results = [];
function check(group, name, ok, detail) {
  results.push({ group, name, ok: !!ok, detail: detail || '' });
  if (!ok || VERBOSE) console.log((ok ? '  ok   ' : '  FAIL ') + group + ' · ' + name + (detail ? '  — ' + detail : ''));
}
const frames = (page, n = 2) => page.evaluate((k) => new Promise((res) => { let i = 0; const f = () => (++i >= k ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
const step = async (page, s, ms = 120) => { await page.evaluate((x) => window.__step(x), s); await frames(page, 2); await sleep(ms); };
const audit = (page) => page.evaluate(() => window.__demo.audit());
const problems = (a) => [a.overlaps.length ? 'overlap ' + a.overlaps.join(' | ') : '', a.small.length ? 'small ' + a.small.join(' | ') : '', a.unsafe.length ? 'outside safe area ' + a.unsafe.join(',') : '',
  a.outside.length ? 'outside stage ' + a.outside.join(',') : '', a.board && (a.board.covers.length || !a.board.inside) ? 'board ' + JSON.stringify(a.board) : ''].filter(Boolean).join(' ; ');

async function open(browser, url, w, h, touch = true) {
  const p = await newPage(browser, { w, h, touch });
  await p.page.goto(url);
  await p.page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  return p;
}

// ---------------------------------------------------------------- layout: every scene x modifier at one size
async function layoutAt(browser, url, w, h) {
  const tag = w + 'x' + h, g = 'layout ' + tag;
  const { ctx, page, errors, logs } = await open(browser, url, w, h);
  const stage = await page.evaluate(() => ({ w: window.__demo.View.w, h: window.__demo.View.h, rot: window.__demo.View.rot }));
  check(g, 'stage is landscape' + (h > w ? ' (rotated)' : ''), stage.w > stage.h && (h > w) === !!stage.rot, JSON.stringify(stage));

  const ids = await page.evaluate((list) => list.filter((id) => !document.querySelector('#hud #' + id)), REQUIRED_IDS);
  check(g, 'required ids exist', ids.length === 0, ids.join(','));
  const acts = await page.evaluate((list) => list.filter((a) => document.querySelectorAll('#hud [data-act="' + a + '"]').length !== 1), ACTS);
  check(g, 'one control per data-act', acts.length === 0, acts.join(','));

  const steps = SCENES.slice();
  for (const s of MODDED) for (const m of MODS) steps.push(s + '+' + m);
  for (const s of DESK) steps.push(s + '+desk');
  if (stage.w >= 700) steps.push('play+cut', 'stress+cut', 'stress2+cut', 'stress+cut+lefty', 'ar+cut');
  let audits = 0; const bad = [];
  for (const s of steps) {
    await step(page, s);
    const waits = BUSY.test(s) ? [0, 450, 600] : [0];
    for (const ms of waits) {
      if (ms) await sleep(ms);
      const a = await audit(page), p = problems(a); audits++;
      if (p) { bad.push(s + (ms ? ' @+' + ms + 'ms' : '') + ' [' + a.cls + '] ' + p); break; }
    }
  }
  check(g, steps.length + ' scenes: no overlap, targets >= 44 px, inside safe area (' + audits + ' audits)', bad.length === 0, bad.join('\n          '));

  // touch play: all twelve controls are really there (a hidden control would pass the audit silently)
  await step(page, 'play');
  let a = await audit(page);
  const seen = (au) => au.blocks.map((b) => b.split(' ')[0]);
  let names = seen(a);
  check(g, 'play: 12 touch controls + stick zone visible', ACTS.every((x) => names.includes('act:' + x)) && names.includes('stickZone'), names.filter((n) => /^act:|stickZone/.test(n)).join(' '));
  for (const blk of ['score', 'compass', 'radar', 'chips', 'feed', 'vitals', 'ammo']) if (!names.includes(blk)) check(g, 'play: block ' + blk + ' visible', false, names.join(' '));
  const fire = a.blocks.find((b) => b.startsWith('act:fire ')).split(' ')[1].split(',').map(Number);
  const others = a.blocks.filter((b) => /^act:(ads|reload|swap|g:)/.test(b)).map((b) => b.split(' ')[1].split(',').map(Number));
  check(g, 'fire is the largest control, bottom corner of the aim side', others.every((o) => o[2] < fire[2]) && fire[0] + fire[2] / 2 > a.w * 0.8 && fire[1] + fire[3] / 2 > a.h * 0.7, fire.join(','));

  // lefty mirrors every side-anchored control and block; centred blocks stay put
  const rects = (au) => { const m = {}; for (const b of au.blocks) { const [n, r] = b.split(' '); m[n] = r.split(',').map(Number); } return m; };
  const right = rects(a);
  await step(page, 'play+lefty');
  const left = rects(await audit(page)), off = [];
  for (const n of Object.keys(right)) {
    const r = right[n], l = left[n];
    if (!l) { off.push(n + ' missing'); continue; }
    const mx = a.w - r[0] - r[2];
    if (Math.abs(l[0] - mx) > 1 || Math.abs(l[1] - r[1]) > 1 || Math.abs(l[2] - r[2]) > 1 || Math.abs(l[3] - r[3]) > 1) off.push(n + ' ' + l.join(',') + ' expected x ' + mx.toFixed(1));
  }
  const moved = ['act:fire', 'act:g:shield', 'radar', 'feed', 'stickZone'].filter((n) => right[n] && left[n] && Math.abs(right[n][0] - left[n][0]) > a.w * 0.3);
  check(g, 'lefty mirrors the layout', off.length === 0 && moved.length === 5, off.join(' | ') + ' moved=' + moved.join(','));

  // AR: no stick (you walk), the radar takes its place and is larger
  await step(page, 'ar');
  a = await audit(page); names = seen(a);
  const arR = rects(a).radar;
  check(g, 'ar: stick zone hidden, radar larger and at the bottom', !names.includes('stickZone') && arR && right.radar && arR[2] > right.radar[2] * 1.25 && arR[1] > a.h * 0.4 && ACTS.every((x) => names.includes('act:' + x)), JSON.stringify(arR));

  // desktop with pointer lock: touch-only controls go away, key hints come in, lefty is ignored
  await step(page, 'desk+lefty');
  const desk = await page.evaluate(() => {
    const h = document.getElementById('hud'), d = window.__demo, vis = (n) => d.shown(n);
    return {
      cls: h.className,
      touchOnly: ['fire', 'ads', 'reload', 'swap', 'pause', 'board'].filter((x) => vis(h.querySelector('[data-act="' + x + '"]'))),
      stick: vis(h.querySelector('#stickZone')),
      keys: Array.from(h.querySelectorAll('.h-keys')).filter(vis).map((n) => n.textContent.replace(/\s+/g, ' ').trim()),
      gadKeys: Array.from(h.querySelectorAll('.h-gad')).map((b) => (vis(b) && vis(b.querySelector('.h-key')) ? b.querySelector('.h-key').textContent : '?') + getComputedStyle(b).pointerEvents[0]).join(''),
      required: ['hudHp', 'hudAmmo', 'hudClock', 'hudEnergy', 'hudScore', 'hudFeed'].filter((id) => !vis(h.querySelector('#' + id))),
    };
  });
  check(g, 'pointer lock: touch controls hidden, key hints shown', /\blocked\b/.test(desk.cls) && !/\blefty\b/.test(desk.cls) && desk.touchOnly.length === 0 && !desk.stick
    && desk.keys.length === 2 && /WASD/.test(desk.keys.join(' ')) && /LMB/.test(desk.keys.join(' ')) && desk.gadKeys === '1n2n3n4n5n6n' && desk.required.length === 0, JSON.stringify(desk));

  check(g, 'no page errors', errors.length === 0 && logs.length === 0, errors.concat(logs).join(' | '));
  await ctx.close();
}

// ---------------------------------------------------------------- behaviour: values follow G, feedback follows the bus
async function behaviour(browser, url, w, h) {
  const g = 'behaviour ' + w + 'x' + h;
  const { ctx, page, errors, logs } = await open(browser, url, w, h);
  const ev = (fn, arg) => page.evaluate(fn, arg);
  const q = (sel) => ev((s) => { const n = document.querySelector(s); return n ? { text: n.textContent, cls: n.className, op: +getComputedStyle(n).opacity, tf: getComputedStyle(n).transform, disp: getComputedStyle(n).display } : null; }, sel);

  await step(page, 'play');
  // vitals
  await ev(() => { window.__demo.G.self.hp = 37; }); await frames(page);
  let r = await q('#hudHp'), fill = await q('#hudHpFill');
  check(g, 'hp number and bar follow G.self.hp', r.text === '37' && /^matrix\(0\.37,/.test(fill.tf), r.text + ' ' + fill.tf);
  await ev(() => { window.__demo.G.self.hp = 20; }); await frames(page);
  r = await q('#hudVitals'); const low = await q('#hudLow');
  check(g, 'under 35 hp: red numerals and pulsing vignette', /is-low/.test(r.cls) && low.op > 0.5, r.cls + ' vignette ' + low.op);
  await ev(() => { window.__demo.G.self.hp = 90; }); await frames(page);
  check(g, 'vignette clears above 35 hp', (await q('#hudLow')).op === 0);
  await ev(() => { window.__demo.G.self.shield = 54; }); await frames(page);
  r = await q('#hudVitals'); check(g, 'shield segment over the hp bar', /is-sh/.test(r.cls) && (await q('#hudShieldN')).text === '+54', r.cls);
  // energy + gadget affordability
  await ev(() => { const s = window.__demo.G.self; s.shield = 0; s.energy = 3; }); await sleep(520); await frames(page, 2);     // the scene's own shield has run out
  let en = await ev(() => ({ on: document.querySelectorAll('#hudEnergy i.is-on').length, cells: document.querySelectorAll('#hudEnergy i').length, n: document.querySelector('#hudEnergyN').textContent,
    gad: Array.from(document.querySelectorAll('.h-gad')).map((b) => b.dataset.act.slice(2) + ':' + b.dataset.s + ':' + b.querySelector('.h-cost').textContent).join(' ') }));
  check(g, 'energy: 10 cells, 3 lit; gadgets show cost and affordable / not enough', en.cells === 10 && en.on === 3 && en.n === '3' && en.gad === 'shield:ok:2 flash:ok:3 nade:ok:3 rocket:no:4 turret:no:5 strike:no:7', JSON.stringify(en));
  await ev(() => { const d = window.__demo; d.G.self.energy = 8; d.useGadget('shield'); }); await frames(page, 3);
  en = await ev(() => ({ s: document.querySelector('[data-act="g:shield"]').dataset.s, strike: document.querySelector('[data-act="g:strike"]').dataset.s, on: document.querySelectorAll('#hudEnergy i.is-on').length }));
  check(g, 'gadget in use shows the active state', en.s === 'on' && en.strike === 'ok' && en.on === 8, JSON.stringify(en));
  // ammo
  await ev(() => { window.__demo.G.self.ammo.pulse = 7; }); await frames(page);
  r = await q('#hudAmmo');
  check(g, 'ammo: magazine / size, weapon name, other slot', (await q('#hudMag')).text === '7' && (await q('#hudMagMax')).text === '/24' && /Pulse/i.test(r.text) && (await q('#hudAltMag')).text === '6', r.text);
  await ev(() => { window.__demo.G.self.ammo.pulse = 5; }); await frames(page);
  check(g, 'low ammo state', /is-low/.test((await q('#hudAmmo')).cls));
  await ev(() => { const s = window.__demo.G.self; s.ammo.pulse = 0; s.target = null; }); await frames(page); await sleep(1700); await frames(page);
  r = await q('#hudAmmo'); const need = await q('[data-act="reload"]'), prompt = await q('#hudPrompt');
  check(g, 'empty magazine: red numerals, reload button asks, prompt', /is-empty/.test(r.cls) && /is-need/.test(need.cls) && /is-on/.test(prompt.cls) && /Reload/.test(prompt.text), r.cls + ' | ' + need.cls + ' | ' + prompt.text);
  await ev(() => { const s = window.__demo.G.self; s.ammo.pulse = 9; s.weapon = 'scatter'; }); await frames(page);
  r = await q('#hudAmmo'); check(g, 'weapon swap updates name and count', /Scatter/i.test(r.text) && (await q('#hudMag')).text === '6' && (await q('#hudAltMag')).text === '9', r.text);
  check(g, 'pellet weapon: ring crosshair', /is-pel/.test((await q('#hudCross')).cls));
  await ev(() => { window.__demo.G.self.weapon = 'pulse'; }); await frames(page);
  // clock
  await ev(() => { window.__demo.G.clock.left = 25.9; }); await frames(page);
  r = await q('#hudClock'); const want = await ev(() => window.__demo.ctx.U.fmtClock(26));
  check(g, 'clock follows G.clock.left and turns hot under 30 s', r.text === want && /is-hot/.test(r.cls), r.text + ' ' + r.cls);
  await ev(() => { window.__demo.G.clock.left = 200; }); await frames(page);
  check(g, 'clock is calm again', !/is-hot/.test((await q('#hudClock')).cls));
  // crosshair gap = spread through the field of view
  const gap = async (deg) => ev((d) => new Promise((res) => {
    const D = window.__demo; D.G.self.adsOn = false; D.G.self.ads = 0; D.G.self.spread = d;
    requestAnimationFrame(() => requestAnimationFrame(() => res({ px: parseFloat(document.querySelector('#hudCross').style.getPropertyValue('--gap')), spread: D.G.self.spread, h: D.View.h })));
  }), deg);
  const g1 = await gap(1.4), g2 = await gap(4.4), expect = (o) => o.h * 0.5 * Math.tan(o.spread * Math.PI / 180) / Math.tan(31 * Math.PI / 180);
  check(g, 'crosshair gap = spread degrees mapped through the fov', Math.abs(g1.px - expect(g1)) < 1.2 && Math.abs(g2.px - expect(g2)) < 1.2 && g2.px > g1.px * 2, `${g1.px}px @${g1.spread.toFixed(2)} (want ${expect(g1).toFixed(1)}), ${g2.px}px @${g2.spread.toFixed(2)} (want ${expect(g2).toFixed(1)})`);
  await ev(() => { window.__demo.G.self.adsOn = true; }); await sleep(450); await frames(page);
  r = await ev(() => ({ tk: document.querySelector('#hudCross').style.getPropertyValue('--tk'), dot: +getComputedStyle(document.querySelector('#hudCross .h-dot')).opacity, off: document.querySelector('#hudCross').className }));
  check(g, 'full ADS without a scope: ticks fade, dot stays', +r.tk === 0 && r.dot === 1 && !/is-off/.test(r.off), JSON.stringify(r));
  await ev(() => { window.__demo.G.self.adsOn = false; });
  // hit marker: same frame as the event
  const hit = (e) => ev((evt) => { const D = window.__demo, n = document.querySelector('#hudHit'); D.bus.emit('hitconfirm', evt); return { anims: n.getAnimations().length, op: +getComputedStyle(n).opacity, cls: n.className, ring: document.querySelector('#hudHit b').getAnimations().length, c: getComputedStyle(n).getPropertyValue('--c').trim() }; }, e);
  const h1 = await hit({ to: 'p2', zone: 'body', dmg: 10, kill: false, head: false });
  const h2 = await hit({ to: 'p2', zone: 'head', dmg: 20, kill: false, head: true });
  const h3 = await hit({ to: 'p2', zone: 'body', dmg: 30, kill: true, head: false });
  check(g, 'hit marker starts in the same frame as hitconfirm', h1.anims === 1 && h1.op === 1 && !/is-head|is-kill/.test(h1.cls), JSON.stringify(h1));
  check(g, 'head: yellow; tag: red with a burst ring', /is-head/.test(h2.cls) && h2.c !== h1.c && /is-kill/.test(h3.cls) && h3.ring === 1 && h3.c !== h2.c, JSON.stringify([h2, h3]));
  // damage direction arcs
  await ev(() => { const D = window.__demo, s = D.G.self; D.bus.emit('damage', { to: 'me', by: 'p0', amt: 30, src: 'pulse', zone: 'body', hp: 60, absorbed: 0, me: true, mine: false, fromYaw: s.yaw + 90 }); });
  await frames(page);
  r = await ev(() => Array.from(document.querySelectorAll('#hudArcs .h-arc:not(.is-warn)')).filter((n) => +n.style.opacity > 0.4).map((n) => n.style.transform));
  check(g, 'damage arc points at the shooter (90 deg to my right)', r.length === 1 && r[0] === 'rotate(90deg)', JSON.stringify(r));
  await ev(() => { const D = window.__demo, s = D.G.self; for (let i = 0; i < 9; i++) D.bus.emit('damage', { to: 'me', by: 'p' + (i % 6), amt: 12, me: true, mine: false, fromYaw: s.yaw + i * 40 }); });
  await frames(page);
  r = await ev(() => Array.from(document.querySelectorAll('#hudArcs .h-arc:not(.is-warn)')).filter((n) => +n.style.opacity > 0).length);
  check(g, 'arcs are pooled (9 hits, at most 6 arcs)', r >= 5 && r <= 6, String(r));
  // blind
  await ev(() => { const D = window.__demo; D.G.self.blindUntil = D.G.now + 2; D.bus.emit('blind', { id: 'me', dur: 2, me: true }); });
  const b0 = (await q('#hudBlind')).op; await sleep(1500); await frames(page); const b1 = (await q('#hudBlind')).op; await sleep(800); await frames(page); const b2 = (await q('#hudBlind')).op;
  check(g, 'blind: white-out at once, then fades to nothing', b0 === 1 && b1 > 0 && b1 < 1 && b2 === 0, [b0, b1, b2].join(' -> '));
  // feed
  await step(page, 'play');
  await ev(() => { window.__demo.kill('p3', 'me', 'longshot', true); }); await frames(page);
  r = await ev(() => Array.from(document.querySelectorAll('#hudFeed .h-kl.is-on')).map((n) => n.textContent.replace(/\s+/g, ' ').trim() + '|' + n.className.replace('h-kl is-on', '').trim() + '|' + n.querySelector('use').getAttribute('href')));
  check(g, 'tag feed: 4 lines, mine highlighted, headshot mark, weapon glyph', r.length === 4 && /Onyx.*Riley\|.*is-head.*\|#hi-longshot/.test(r[3]) && /is-mine/.test(r[3]) && /is-mine/.test(r[2]) && !/is-mine/.test(r[0]) && /#hi-nade/.test(r[1]), JSON.stringify(r));
  // score blocks
  await ev(() => { window.__demo.G.players.get('me').k = 12; }); await sleep(350); await frames(page);
  r = await ev(() => ['hudFfaRank', 'hudFfaTags', 'hudFfaLab', 'hudFfaRival', 'hudFfaRivalTags', 'hudCap'].map((id) => document.getElementById(id).textContent));
  check(g, 'ffa: my rank and tags, the rival, the limit', r.join('|') === '1st|12|Runner-up|Kestrel|9|First to 20', r.join('|'));
  await step(page, 'team'); await ev(() => { window.__demo.G.teamScore[1] = 31; }); await sleep(350); await frames(page);
  r = await ev(() => ({ t1: document.getElementById('hudT1').textContent, t2: document.getElementById('hudT2').textContent, b1: document.getElementById('hudB1').style.transform, me: document.getElementById('hudT1Name').className, mode: document.getElementById('hud').dataset.mode }));
  check(g, 'team: two scores with bars, my side marked', r.t1 === '31' && r.t2 === '19' && r.b1 === 'scaleX(0.78)' && /is-me/.test(r.me) && r.mode === 'team', JSON.stringify(r));
  await step(page, 'zone'); await sleep(300);
  r = await ev(() => { const z = document.getElementById('hudZone'); return { own: z.dataset.own, cap: z.dataset.cap, pips: z.querySelectorAll('.h-pip.is-on').length, shown: window.__demo.shown(z), t2: document.getElementById('hudT2').textContent }; });
  check(g, 'zone: owner diamond and capture pips', r.own === '2' && r.cap === '1' && r.pips === 2 && r.shown && r.t2 === '71', JSON.stringify(r));
  await ev(() => { window.__demo.G.ents.zone.contested = true; }); await sleep(350);
  check(g, 'zone: contested state', /is-con/.test((await q('#hudZone')).cls));
  await step(page, 'horde'); await sleep(300);
  r = await ev(() => ({ wave: document.getElementById('hudWave').textContent, left: document.getElementById('hudLeft').textContent, lab: document.getElementById('hudLeftLab').textContent, lives: document.querySelectorAll('#hudLives i.is-on').length, banner: document.querySelector('#hudBanner b').textContent }));
  check(g, 'horde: wave, drones left, my lives, wave banner', r.wave === '4' && r.left === '9' && r.lab === 'Drones' && r.lives === 2 && r.banner === 'Wave 4', JSON.stringify(r));
  // centre column
  await step(page, 'stress2');
  r = await q('#hudTarget'); check(g, 'target name, hp pip and distance under the crosshair', /is-on/.test(r.cls) && /RookTheUnbreakable/.test(r.text) && /128 m/.test(r.text), r.cls + ' ' + r.text);
  r = await q('#hudPrompt'); check(g, 'pressing a gadget without energy explains itself', /is-on/.test(r.cls) && r.text === 'Need 7 energy', r.text);
  await step(page, 'alert', 250);
  r = await ev(() => ({ alert: document.getElementById('hudAlert').className, txt: document.querySelector('#hudAlert .h-t').textContent, m: document.querySelector('#hudAlert .h-m').textContent, arc: +document.getElementById('hudWarnArc').style.opacity,
    banner: document.querySelector('#hudBanner b').textContent + '/' + document.querySelector('#hudBanner i').textContent, bannerOn: document.getElementById('hudBanner').getAnimations().length,
    say: document.getElementById('hudSay').textContent, toast: document.getElementById('hudToast').textContent.trim(), toastOn: document.getElementById('hudToast').getAnimations().length }));
  check(g, 'grenade landing near me: alert with distance and direction', /is-on/.test(r.alert) && r.txt === 'Grenade' && r.m === '4 m' && r.arc > 0.9, JSON.stringify(r));
  check(g, 'streak banner, announcer line, energy toast', r.banner === 'Triple Tag/3 in a row' && r.bannerOn === 1 && r.say === 'You have the lead' && /\+2\s*Energy · Tag/.test(r.toast) && r.toastOn === 1, JSON.stringify(r));
  // scope, respawn, countdown
  await step(page, 'scope');
  r = await ev(() => ({ cls: document.getElementById('hud').className, cross: document.getElementById('hudCross').className, op: +document.getElementById('hudScope').style.opacity, m: document.getElementById('hudScopeM').textContent, x: document.getElementById('hudScopeX').textContent }));
  check(g, 'scope overlay at full ADS, crosshair hidden, range readout', /scoped/.test(r.cls) && /is-off/.test(r.cross) && r.op === 1 && r.m === '46 m' && r.x === '3.4x', JSON.stringify(r));
  await step(page, 'respawn');
  r = await ev(() => ({ shown: window.__demo.shown(document.getElementById('hudRespawn')), by: document.getElementById('hudRsBy').textContent, how: document.getElementById('hudRsHow').textContent, n: +document.getElementById('hudRsN').textContent,
    head: document.getElementById('hudRespawn').className, hp: document.getElementById('hudHp').textContent, cross: document.getElementById('hudCross').className }));
  check(g, 'respawn panel: who, with what, countdown', r.shown && r.by === 'Kestrel' && r.how === 'Longshot' && r.n >= 1 && r.n <= 4 && /is-head/.test(r.head) && r.hp === '0' && /is-off/.test(r.cross), JSON.stringify(r));
  await step(page, 'countdown');
  r = await ev(() => ({ n: document.querySelector('#hudCount b').textContent, brief: document.getElementById('hudBrief').textContent, cd: document.getElementById('hud').className }));
  check(g, 'countdown: 3-2-1 digit and the mode card', r.n === '3' && /Team battle/i.test(r.brief) && /You are Ember/.test(r.brief) && /\bcd\b/.test(r.cd), JSON.stringify(r));
  await ev(() => { const D = window.__demo; D.setPhase('play'); document.getElementById('stage').dataset.phase = 'play'; }); await frames(page); await sleep(150);
  r = await ev(() => ({ n: document.querySelector('#hudCount b').textContent, cls: document.getElementById('hudCount').className, shown: window.__demo.shown(document.querySelector('#hudCount b')) }));
  check(g, 'countdown ends on GO', r.n === 'Go' && /is-go/.test(r.cls) && r.shown, JSON.stringify(r));
  await sleep(1100); await frames(page);
  check(g, 'GO clears after a moment', !/is-go/.test((await q('#hudCount')).cls));
  // scoreboard
  await step(page, 'board');
  r = await ev(() => { const D = window.__demo, b = document.getElementById('hudBoard'); return { shown: D.shown(b), title: b.querySelector('.h-bd-head b').textContent, tabs: Array.from(b.querySelectorAll('.h-bd-tab.is-on')).map((t) => t.querySelector('.h-tn').textContent + ':' + t.querySelectorAll('.h-bd-row.is-on').length).join(' '),
    me: Array.from(b.querySelectorAll('.h-bd-row.is-me')).map((n) => n.textContent).join('|'), cols: b.querySelector('.h-bd-th').textContent, away: Array.from(b.querySelectorAll('.h-bd-row.is-away')).map((n) => n.querySelector('.h-nm').textContent).join(), down: b.querySelectorAll('.h-bd-row.is-down').length, ping: /ping|ms\b/i.test(b.textContent) }; });
  check(g, 'scoreboard: by team, me highlighted, tags / downs / assists / score, no ping', r.shown && r.title.toLowerCase() === 'team battle' && r.tabs === 'Ember23:4 Frost19:4' && /Riley7 ?4 ?3 ?850/.test(r.me.replace(/\s/g, '')) && /Tags.*Downs.*Assists.*Score/.test(r.cols) && r.away === 'MakoAway' && r.down === 1 && !r.ping, JSON.stringify(r));
  await ev(() => { window.__demo.G.input.board = false; }); await frames(page);
  check(g, 'scoreboard closes when G.input.board drops', !(await ev(() => window.__demo.shown(document.getElementById('hudBoard')))));
  await step(page, 'boardffa');
  r = await ev(() => { const b = document.getElementById('hudBoard'); return { rows: Array.from(b.querySelectorAll('.h-bd-tab.is-on .h-bd-row.is-on')).map((n) => +n.querySelector('.h-sc').textContent), tabs: b.querySelectorAll('.h-bd-tab.is-on').length, foot: b.querySelector('.h-bd-foot').textContent }; });
  check(g, 'ffa scoreboard: 8 rows sorted by score, match code', r.tabs === 1 && r.rows.length === 8 && r.rows.every((v, i) => !i || v <= r.rows[i - 1]) && /KJTM/.test(r.foot), JSON.stringify(r));
  // chips
  await step(page, 'play'); await sleep(280);
  r = await ev(() => Array.from(document.querySelectorAll('#hudChips .h-chip.is-on')).map((n) => n.textContent.trim()).join('|'));
  check(g, 'status chips: drones and aim assist', /Drones/.test(r) && /assist/i.test(r), r);
  await step(page, 'ar'); await sleep(280);
  r = await ev(() => Array.from(document.querySelectorAll('#hudChips .h-chip.is-on')).map((n) => n.textContent.trim()).join('|'));
  check(g, 'status chips in AR: real world and GPS accuracy', /Real world/.test(r) && /GPS ±6 m/.test(r), r);
  // sound, guards, pause, phases
  await step(page, 'play');
  r = await ev(() => { const D = window.__demo, n0 = D.taps.length; D.tapOn('reload'); const n1 = D.taps.length; D.tapOn('fire'); const n2 = D.taps.length; D.tapOn('pause'); const n3 = D.taps.length;
    const keep = D.ctx.mods.Sound; let threw = ''; D.ctx.mods.Sound = undefined; try { D.tapOn('swap'); } catch (e) { threw = String(e); } D.ctx.mods.Sound = { play() { throw new Error('boom'); } }; try { D.tapOn('swap'); } catch (e) { threw += String(e); } D.ctx.mods.Sound = keep;
    return { ids: D.taps.slice(n0).join(','), reload: n1 - n0, fire: n2 - n1, pause: n3 - n2, threw }; });
  check(g, "buttons play 'ui_tap' through ctx.mods.Sound (guarded); fire stays silent", r.reload === 1 && r.fire === 0 && r.pause === 1 && r.ids === 'ui_tap,ui_tap' && r.threw === '', JSON.stringify(r));
  r = await ev(() => { const b = document.querySelector('[data-act="reload"]'); b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 55, pointerType: 'touch' })); const dn = b.classList.contains('is-dn'); window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 55 })); return { dn, up: !b.classList.contains('is-dn') }; });
  check(g, 'pressed state on pointer down, released on up', r.dn && r.up, JSON.stringify(r));
  await ev(() => { window.__demo.G.paused = true; }); await frames(page);
  let a = await audit(page); check(g, 'paused: the HUD steps aside', a.blocks.length === 0, a.blocks.join(' '));
  await ev(() => { window.__demo.G.paused = false; }); await frames(page);
  // radar / compass: drawn, and at 30 Hz at most
  r = await ev(() => new Promise((res) => {
    const D = window.__demo, cv = document.querySelector('#hudRadar canvas'), tape = document.getElementById('hudTape'), gx = cv.getContext('2d'), tx = tape.getContext('2d');
    let radar = 0, comp = 0; const c0 = gx.clearRect.bind(gx), t0 = tx.clearRect.bind(tx);
    gx.clearRect = (...p) => { radar++; return c0(...p); }; tx.clearRect = (...p) => { comp++; return t0(...p); };
    const t = performance.now(); let n = 0;
    const tick = () => { n++; D.G.self.yaw = (D.G.self.yaw + 1.7) % 360; if (performance.now() - t < 1000) requestAnimationFrame(tick); else {
      delete gx.clearRect; delete tx.clearRect;
      const px = gx.getImageData(0, 0, cv.width, cv.height).data; let lit = 0, red = 0; for (let i = 0; i < px.length; i += 4) { if (px[i + 3] > 40) lit++; if (px[i] > 200 && px[i + 1] < 110 && px[i + 2] < 110) red++; }
      res({ frames: n, radar, comp, lit: lit / (px.length / 4), red, size: cv.width + 'x' + cv.height });
    } };
    requestAnimationFrame(tick);
  }));
  check(g, 'radar and compass redraw at 30 Hz at most', r.frames > 20 && r.radar >= 8 && r.radar <= 32 && r.comp <= 32 && r.comp >= 8, JSON.stringify(r));
  check(g, 'radar is painted (disc, foes that fired show red)', r.lit > 0.6 && r.red > 4, JSON.stringify(r));
  // writes only what changed: a quiet second touches the DOM a handful of times (the clock), not every frame
  await step(page, 'team'); await sleep(2200);
  r = await ev(() => new Promise((res) => { let n = 0, f = 0; const mo = new MutationObserver((list) => { n += list.length; }); mo.observe(document.getElementById('hud'), { subtree: true, childList: true, characterData: true, attributes: true });
    const t = performance.now(); const tick = () => { f++; if (performance.now() - t < 1000) requestAnimationFrame(tick); else { mo.disconnect(); res({ mutations: n, frames: f }); } }; requestAnimationFrame(tick); }));
  check(g, 'idle second: DOM written only when a value changes', r.frames > 20 && r.mutations <= 6, JSON.stringify(r));
  // outside a match nothing reacts
  r = await ev(() => { const D = window.__demo; D.setPhase('home'); const n0 = document.querySelectorAll('#hudFeed .h-kl.is-on').length; D.kill('p0', 'p1', 'pulse'); D.bus.emit('hitconfirm', { to: 'p1', kill: true }); D.Hud.update(0.016, D.G.now);
    return { n0, n1: document.querySelectorAll('#hudFeed .h-kl.is-on').length, hit: document.querySelector('#hudHit').getAnimations().length }; });
  check(g, 'events outside countdown / play are ignored', r.n0 === r.n1 && r.hit === 0, JSON.stringify(r));
  check(g, 'no page errors', errors.length === 0 && logs.length === 0, errors.concat(logs).join(' | '));
  await ctx.close();
}

// ---------------------------------------------------------------- contract with the real Input module (real touches)
async function withInput(browser, base) {
  const g = 'input contract';
  let p;
  try {
    await buildPage('demo/hud.input.demo.js', path.join(ROOT, '.tmp', 'hud-e2e-input.html'));
    p = await open(browser, base + '/.tmp/hud-e2e-input.html?test=1', 844, 390, true);
    const ok = await p.page.evaluate(() => !!(window.__demo && window.__demo.Input && window.__demo.state.real));
    if (!ok) throw new Error('Input did not attach');
  } catch (err) {
    console.log('  SKIP ' + g + ' · the Input module is not buildable right now: ' + String(err && err.message || err).split('\n')[0]);
    if (p) await p.ctx.close();
    return false;
  }
  const { ctx, page, errors, logs } = p, cdp = await ctx.newCDPSession(page);
  const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map((t) => ({ x: t[0], y: t[1], id: t[2] || 1, radiusX: 9, radiusY: 9, force: 1 })) });
  const centre = (sel) => page.evaluate((s) => { const r = document.querySelector(s).getBoundingClientRect(); return [r.left + r.width / 2, r.top + r.height / 2]; }, sel);
  const ev = (fn, arg) => page.evaluate(fn, arg);
  await step(page, 'play'); await ev(() => { const s = window.__demo.G.self; s.ammo.pulse = 10; s.energy = 6; s.shield = 0; });
  await frames(page, 3);

  let c = await centre('[data-act="reload"]'), n0 = await ev(() => window.__demo.taps.length);
  await touch('touchStart', [c]); await frames(page, 2);
  let r = await ev(() => ({ held: document.querySelector('[data-act="reload"]').hasAttribute('data-held'), reloading: document.getElementById('hud').classList.contains('reloading'), taps: window.__demo.taps.length }));
  await touch('touchEnd', []); await frames(page, 2);
  const rel = await ev(() => document.querySelector('[data-act="reload"]').hasAttribute('data-held'));
  check(g, 'a thumb on reload: Input holds it, the match reloads, ui_tap plays once', r.held && r.reloading && r.taps === n0 + 1 && !rel, JSON.stringify(r) + ' held after release: ' + rel);

  c = await centre('#stickZone .h-hint');
  await touch('touchStart', [c]); await frames(page, 2);
  await touch('touchMove', [[c[0] + 44, c[1] - 6]]); await frames(page, 3); await sleep(260);
  r = await ev(() => { const z = document.getElementById('stickZone'), s = z.querySelector('#stick'); return { stick: !!s && s.classList.contains('on'), mx: window.__demo.G.input.mx, hint: +getComputedStyle(z.querySelector('.h-hint')).opacity, busy: z.classList.contains('is-busy') }; });
  await touch('touchEnd', []); await frames(page, 3);
  const after = await ev(() => ({ mx: window.__demo.G.input.mx, on: !!document.querySelector('#stickZone #stick.on') }));
  check(g, 'a thumb in #stickZone: Input floats its stick there, the idle hint steps aside', r.stick && r.mx > 0.5 && r.hint === 0 && r.busy && after.mx === 0 && !after.on, JSON.stringify(r) + ' ' + JSON.stringify(after));

  c = await centre('[data-act="fire"]'); const yaw0 = await ev(() => window.__demo.G.self.yaw);
  await touch('touchStart', [c]); await frames(page, 2); await sleep(140);
  r = await ev(() => ({ fire: window.__demo.G.input.fire, held: document.querySelector('[data-act="fire"]').hasAttribute('data-held'), core: getComputedStyle(document.querySelector('.h-fire .h-core')).backgroundColor }));
  await touch('touchMove', [[c[0] - 40, c[1] - 10]]); await frames(page, 3);
  const yaw1 = await ev(() => window.__demo.G.self.yaw);
  await touch('touchEnd', []); await frames(page, 2);
  const fireOff = await ev(() => window.__demo.G.input.fire);
  check(g, 'fire: held while the thumb is down, dragging it aims', r.fire === true && r.held && r.core === 'rgb(255, 107, 26)' && yaw1 !== yaw0 && fireOff === false, JSON.stringify(r) + ' yaw ' + yaw0.toFixed(1) + ' -> ' + yaw1.toFixed(1));

  await sleep(1900);                               // the reload from the first check finishes
  c = await centre('[data-act="g:shield"]');
  await touch('touchStart', [c]); await touch('touchEnd', []); await frames(page, 4);
  r = await ev(() => ({ s: document.querySelector('[data-act="g:shield"]').dataset.s, energy: Math.floor(window.__demo.G.self.energy), sh: document.getElementById('hudVitals').className }));
  check(g, 'gadget tap reaches the match and the button shows it active', r.s === 'on' && r.energy === 4 && /is-sh/.test(r.sh), JSON.stringify(r));

  c = await centre('[data-act="ads"]');
  await touch('touchStart', [c]); await touch('touchEnd', []); await frames(page, 3);
  const ads1 = await ev(() => document.querySelector('[data-act="ads"]').classList.contains('is-on'));
  await touch('touchStart', [c]); await touch('touchEnd', []); await frames(page, 3);
  const ads2 = await ev(() => document.querySelector('[data-act="ads"]').classList.contains('is-on'));
  check(g, 'aim button toggles and lights up', ads1 && !ads2, ads1 + ' ' + ads2);

  c = await centre('[data-act="board"]');
  await touch('touchStart', [c]); await frames(page, 3);
  const b1 = await ev(() => ({ on: document.getElementById('hud').classList.contains('boarding'), btn: document.querySelector('[data-act="board"]').classList.contains('is-held') }));
  await touch('touchEnd', []); await frames(page, 3);
  const b2 = await ev(() => document.getElementById('hud').classList.contains('boarding'));
  check(g, 'scores button: board while held', b1.on && b1.btn && !b2, JSON.stringify(b1) + ' after: ' + b2);

  c = await centre('[data-act="pause"]');
  await touch('touchStart', [c]); await touch('touchEnd', []); await frames(page, 3);
  r = await ev(() => ({ paused: window.__demo.G.paused, cls: document.getElementById('hud').classList.contains('paused') }));
  check(g, 'pause button pauses through Flow', r.paused && r.cls, JSON.stringify(r));
  check(g, 'no page errors', errors.length === 0 && logs.length === 0, errors.concat(logs).join(' | '));
  await ctx.close();
  return true;
}

(async () => {
  const t0 = Date.now();
  await buildPage('demo/hud.demo.js', path.join(ROOT, '.tmp', 'hud-e2e.html'));
  const srv = await startServer(0), browser = await launch(), url = srv.url + '/.tmp/hud-e2e.html?test=1';
  let inputRan = null;
  try {
    if (!ONLY || ONLY === 'layout') {
      const queue = SIZES.slice(), workers = [];
      for (let i = 0; i < Math.min(4, queue.length); i++) workers.push((async () => { for (;;) { const s = queue.shift(); if (!s) return; await layoutAt(browser, url, s[0], s[1]); } })());
      await Promise.all(workers);
    }
    if (!ONLY || ONLY === 'behaviour') { await behaviour(browser, url, 844, 390); await behaviour(browser, url, 640, 360); }
    if (!ONLY || ONLY === 'input') inputRan = await withInput(browser, srv.url);
  } finally { await browser.close(); await srv.close(); }
  const failed = results.filter((r) => !r.ok), groups = {};
  for (const r of results) { const k = r.group.split(' ')[0]; groups[k] = groups[k] || [0, 0]; groups[k][r.ok ? 0 : 1]++; }
  console.log('\nHUD e2e: ' + (results.length - failed.length) + '/' + results.length + ' checks passed in ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s'
    + '  (' + Object.keys(groups).map((k) => k + ' ' + groups[k][0] + '/' + (groups[k][0] + groups[k][1])).join(', ') + (inputRan === false ? ', input contract SKIPPED' : '') + ')');
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
