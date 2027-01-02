// Prism Tag v2 — HUD e2e (SPEC 6.12, 12.1, 13.5): layout audit at every phone size, readouts that follow G, feedback that
// follows the bus, lefty mirroring, the desktop variant, and the control contract with the real Input module.
// The simple screen (12.1) is the default and what every check looks at unless it switches cfg.controls to "pro"
// (the "+pro" step modifier, or pro() below): the pro layout keeps its own checks.
//   node test/e2e/hud.cjs [--sizes 844x390,640x360] [--only layout|behaviour|tagged|once|input] [--verbose]
// The layout of one size takes about 110 s on a busy machine: PT_PART=a is the first half of its scenes, PT_PART=b the other half and all the rest. Both together are the whole.
// Drives demo/hud.demo.js (the real Hud over fake match state) through window.__demo. Exit code 1 on any failure.
const path = require('path');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage, sleep } = require('../../tools/browser.cjs');

const argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const VERBOSE = argv.includes('--verbose'), ONLY = opt('only', '');
// The five sizes of SPEC 6.12, the same stage rotated in a portrait viewport, and two notch / punch-hole phones.
const SIZES = String(opt('sizes', '640x360,667x375,844x390,932x430,1280x720,390x844,740x360,812x375,806x353')).split(',').map((s) => s.split('x').map(Number));
const PLAY = [[844, 390], [640, 360]].filter(([w, h]) => !opt('sizes', '') || SIZES.some((q) => q[0] === w && q[1] === h));      // behaviour and tagged: at these two, or the ones of them that --sizes names
const REQUIRED_IDS = ['hudHp', 'hudAmmo', 'hudClock', 'hudEnergy', 'hudScore', 'hudFeed', 'hudBoard', 'hudNoHeal', 'hudIn', 'hudBoss', 'hudPick', 'hudPerks', 'hudEnd'];
const RED = /^rgb\(2\d\d, (\d\d|1[0-3]\d), (\d\d|1[0-3]\d)\)$/;      // the red of letters is lifted towards white until it can be read in the sun (hud/ink.js)
const ACTS = ['fire', 'ads', 'reload', 'slot:0', 'slot:1', 'slot:2', 'pause', 'board', 'g:shield', 'g:flash', 'g:nade', 'g:rocket', 'g:turret', 'g:strike'];
const SIMPLE_ACTS = ['fire', 'ads', 'reload', 'slot:0', 'slot:1', 'slot:2', 'pause', 'g:nade'];     // Scope, Fire, Reload, the three places (14.4), pause and the grenade
const ARMS = ['longshot', 'skylark', 'skylark2', 'cadence', 'cadence2', 'sight', 'auto100', 'burst', 'cross-open', 'hitkill'];      // armoury round (SPEC 14)
const FEEL = ['heal', 'noheal', 'one', 'oneteam', 'outone', 'outdock', 'outteam', 'outjoin', 'walk', 'boss', 'bossaim', 'pick', 'perktake', 'perks', 'stress3', 'stress4', 'endwin', 'endlose', 'enddraw', 'endteam', 'endwave'];   // 13.5
const SCENES = ['play', 'team', 'zone', 'horde', 'lowhp', 'scope', 'blind', 'respawn', 'out', 'countdown', 'board', 'boardffa', 'ar', 'lefty', 'desk', 'alert', 'empty', 'reload', 'stress', 'stress2', 'deadwave', 'tagged', 'outmark', 'floor'].concat(FEEL, ARMS);
const MODDED = ['floor', 'tagged', 'outmark', 'play', 'team', 'zone', 'horde', 'stress', 'stress2', 'respawn', 'deadwave', 'board', 'alert', 'countdown', 'scope', 'noheal', 'one', 'oneteam', 'outone', 'outdock', 'boss', 'pick', 'perks', 'stress3', 'stress4', 'endwin', 'endwave', 'places', 'blade', 'longshot2', 'meridian'];
const MODS = ['lefty', 'sa', 'lefty+sa', 'ar', 'ar+sa', 'ar+lefty+sa', 'radar+sa', 'ar+radar+lefty'];      // radar: the simple screen with cfg.radar on (13.18)
const PRO_MODS = ['pro', 'pro+lefty+sa', 'pro+ar+sa'];             // the pro layout: every modded scene again with cfg.controls "pro"
const DESK = ['tagged', 'team', 'horde', 'stress', 'stress2', 'deadwave', 'board', 'respawn', 'countdown', 'outone', 'boss', 'pick', 'stress3', 'stress4', 'endwin'];
const BUSY = /^(alert|stress|stress2|stress3|stress4|deadwave)(\+sa|\+pro)?$/;       // queued toasts and banners: audited at three moments

const results = [];
function check(group, name, ok, detail) {
  results.push({ group, name, ok: !!ok, detail: detail || '' });
  if (!ok || VERBOSE) console.log((ok ? '  ok   ' : '  FAIL ') + group + ' · ' + name + (detail ? '  — ' + detail : ''));
}
const frames = (page, n = 2) => page.evaluate((k) => new Promise((res) => { let i = 0; const f = () => (++i >= k ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
// the last frame makes the page's animation clock current again: a busy machine must not leave a finished fade half-way
const step = async (page, s, ms = 120) => { await page.evaluate((x) => window.__step(x), s); await frames(page, 2); await sleep(ms); await frames(page, 1); };
const pro = async (page, on) => { await page.evaluate((v) => { window.__demo.G.cfg.controls = v ? 'pro' : 'simple'; window.__demo.G.cfg.radar = !!v; }, on); await frames(page, 3); };
// how many shown, pressable elements each action has right now
const controls = (page) => page.evaluate((list) => { const d = window.__demo, o = {}; for (const a of list) o[a] = Array.from(document.querySelectorAll('#hud [data-act="' + a + '"]')).filter((n) => d.shown(n) && getComputedStyle(n).pointerEvents !== 'none').length; return o; }, ACTS);
const audit = (page) => page.evaluate(() => window.__demo.audit());
const problems = (a) => [a.overlaps.length ? 'overlap ' + a.overlaps.join(' | ') : '', a.small.length ? 'small ' + a.small.join(' | ') : '', a.unsafe.length ? 'outside safe area ' + a.unsafe.join(',') : '',
  a.outside.length ? 'outside stage ' + a.outside.join(',') : '', a.centre.length ? 'covers the centre of the view ' + a.centre.join(',') : '',
  a.board && (a.board.covers.length || !a.board.inside) ? 'board ' + JSON.stringify(a.board) : ''].filter(Boolean).join(' ; ');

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
  for (const s of MODDED) for (const m of PRO_MODS) steps.push(s + '+' + m);
  for (const s of DESK) steps.push(s + '+desk');
  steps.push('stress+desk+pro', 'stress3+desk+pro', 'board+desk+pro');
  if (stage.w >= 700) steps.push('play+cut', 'stress+cut', 'stress2+cut', 'stress+cut+lefty', 'ar+cut', 'stress3+cut', 'stress4+cut+lefty', 'stress+cut+pro', 'stress3+cut+pro');
  const whole = steps.length, half = Math.ceil(whole / 2), PART = process.env.PT_PART || ''; if (PART === 'a') steps.length = half; else if (PART === 'b') steps.splice(0, half);
  let audits = 0; const bad = [];
  for (const s of steps) {
    await step(page, s);
    const waits = BUSY.test(s) ? [0, 450, 600] : /^end/.test(s) ? [0, 450] : [0];      // the end word scales in: audited once it stands
    for (const ms of waits) {
      if (ms) await sleep(ms);
      const a = await audit(page), p = problems(a); audits++;
      if (p) { bad.push(s + (ms ? ' @+' + ms + 'ms' : '') + ' [' + a.cls + '] ' + p); break; }
    }
  }
  check(g, steps.length + (PART ? ' of ' + whole : '') + ' scenes: no overlap, targets >= 44 px, inside safe area, centre of the view clear (' + audits + ' audits)', bad.length === 0, bad.join('\n          '));

  if (PART === 'a') { check(g, 'no page errors', errors.length === 0 && logs.length === 0, errors.concat(logs).join(' | ')); await ctx.close(); return; }
  const seen = (au) => au.blocks.map((b) => b.split(' ')[0]);
  const rects = (au) => { const m = {}; for (const b of au.blocks) { const [n, r] = b.split(' '); if (!m[n]) m[n] = r.split(',').map(Number); } return m; };
  const vis = (sel) => page.evaluate((s) => window.__demo.shown(document.querySelector(s)), sel);
  // lefty mirrors every side-anchored control and block; centred blocks stay put
  const mirrored = (au, right, left) => {
    const off = [];
    for (const n of Object.keys(right)) {
      const r = right[n], l = left[n];
      if (!l) { off.push(n + ' missing'); continue; }
      const mx = au.w - r[0] - r[2];
      if (Math.abs(l[0] - mx) > 1 || Math.abs(l[1] - r[1]) > 1 || Math.abs(l[2] - r[2]) > 1 || Math.abs(l[3] - r[3]) > 1) off.push(n + ' ' + l.join(',') + ' expected x ' + mx.toFixed(1));
    }
    return off;
  };
  const sides = (au, right, left, list) => list.filter((n) => right[n] && left[n] && Math.abs(right[n][0] - left[n][0]) > au.w * 0.3);
  const fireRules = (au) => {
    const fire = au.blocks.find((b) => b.startsWith('act:fire ')).split(' ')[1].split(',').map(Number);
    const others = au.blocks.filter((b) => /^act:(ads|reload|g:)/.test(b)).map((b) => b.split(' ')[1].split(',').map(Number));
    return { ok: others.length >= 2 && others.every((o) => o[2] < fire[2]) && fire[0] + fire[2] / 2 > au.w * 0.8 && fire[1] + fire[3] / 2 > au.h * 0.7, fire };
  };

  // ---- the simple screen (the default): a hidden control would pass the audit silently, so count what can be pressed
  await step(page, 'play', 340);                    // past the slide-in of the cash note: the mirror check below compares it too
  let a = await audit(page), names = seen(a), c = await controls(page);
  check(g, 'play: the simple screen is the default', /\bsimple\b/.test(a.cls), a.cls);
  check(g, 'play: Scope, Fire, Reload, grenade, the three places, pause can be pressed; no pro control shows', SIMPLE_ACTS.every((x) => c[x] === 1) && ACTS.every((x) => SIMPLE_ACTS.includes(x) || c[x] === 0)
    && await vis('#hudAmmo'), JSON.stringify(c));
  for (const blk of ['score', 'feed', 'vitals']) if (!names.includes(blk)) check(g, 'play: block ' + blk + ' visible', false, names.join(' '));
  const quiet = ['compass', 'radar'].filter((b) => names.includes(b)).concat((await vis('#hudEnergy')) ? ['energy'] : []);
  check(g, 'play: no compass, radar or energy row on the simple screen', quiet.length === 0, quiet.join(','));
  let fr;
  // the range has the very screen of the real world: the same rings in the same places, and no joystick
  const R = rects(a), cx = (r) => r[0] + r[2] / 2, cy = (r) => r[1] + r[3] / 2, D = Math.max(56, a.h * 0.17), DR = Math.max(44, D * 0.7);
  check(g, 'range: no joystick', await page.evaluate(() => !document.querySelector('#stickZone, #stick')));
  await step(page, 'play+lefty', 340);
  let left = rects(await audit(page)), off = mirrored(a, R, left), moved = sides(a, R, left, ['act:fire', 'act:ads', 'act:reload', 'act:g:nade', 'act:pause', 'ammo', 'act:slot:2', 'vitals', 'feed']);
  check(g, 'left-handed mirrors the whole screen', off.length === 0 && moved.length === 9, off.join(' | ') + ' moved=' + moved.join(','));

  // AR (the camera is the view, no stick: you walk): the places of SPEC 13.18
  await step(page, 'ar', 340);
  a = await audit(page); names = seen(a); c = await controls(page);
  check(g, 'ar: the controls stay', SIMPLE_ACTS.every((x) => c[x] === 1) && ACTS.every((x) => SIMPLE_ACTS.includes(x) || c[x] === 0), JSON.stringify(c));
  {
    const A = rects(a), ads = A['act:ads'], fire = A['act:fire'], rel = A['act:reload'], nade = A['act:g:nade'], pause = A['act:pause'], ammo = A.ammo, vit = A.vitals;
    const clock = await page.evaluate(() => { const r = window.__demo.rectOf(document.querySelector('#hudClock')); return [r.x, r.y, r.w, r.h]; });
    const nearX = (v, t) => Math.abs(v - t) < a.w * 0.015, nearY = (v, t) => Math.abs(v - t) < a.h * 0.015;
    check(g, 'Scope and Fire: rings of about 17% of the stage height (never under 56 px)', Math.abs(ads[2] - D) < 1 && Math.abs(ads[3] - D) < 1 && Math.abs(fire[2] - D) < 1 && Math.abs(fire[3] - D) < 1, JSON.stringify({ ads, fire, D }));
    check(g, 'Scope lower left, Fire lower right: centres about 15% of the width in from their side and 72% of the height down',
      nearX(cx(ads), a.w * 0.15) && nearX(cx(fire), a.w * 0.85) && nearY(cy(ads), a.h * 0.72) && nearY(cy(fire), a.h * 0.72), JSON.stringify({ ads: [cx(ads) / a.w, cy(ads) / a.h], fire: [cx(fire) / a.w, cy(fire) / a.h] }));
    check(g, 'Reload: a smaller ring (about 70% of Fire, never under 44 px) beside Fire on its inner side, at the same height',
      Math.abs(rel[2] - DR) < 1 && Math.abs(rel[3] - DR) < 1 && rel[2] >= 43.95 && rel[0] + rel[2] <= fire[0] && fire[0] - rel[0] - rel[2] < fire[2] / 2 && Math.abs(cy(rel) - cy(fire)) < 2, JSON.stringify({ rel, fire, DR }));
    check(g, 'grenade: a smaller ring directly above Scope',
      Math.abs(nade[2] - DR) < 1 && nade[2] >= 43.95 && Math.abs(cx(nade) - cx(ads)) < 1.5 && nade[1] + nade[3] <= ads[1] && ads[1] - nade[1] - nade[3] < 20, JSON.stringify({ nade, ads }));
    check(g, 'pause: a small ring in the top left corner, the clock right beside it',
      pause[0] < a.w * 0.06 && pause[1] < a.h * 0.06 && pause[2] >= 43.95 && pause[2] < D && clock[0] >= pause[0] + pause[2] && clock[0] - pause[0] - pause[2] < 16 && clock[1] >= pause[1] && clock[1] + clock[3] <= pause[1] + pause[3], JSON.stringify({ pause, clock }));
    // until 27 December: two standing bars down to the middle of the picture. In the sun and at arm's length neither was read; now a large number over a short lying bar, the same on both sides
    check(g, 'health: a number and a short bar on the left edge, right under pause, gone before the grenade ring',
      vit[0] < a.w * 0.05 && vit[1] >= pause[1] + pause[3] && vit[1] + vit[3] <= a.h * 0.32 && vit[2] < a.w * 0.12 && vit[1] + vit[3] <= nade[1], JSON.stringify({ vit, pause, nade }));
    check(g, 'ammo: the same picture on the right edge, at the same height',
      ammo[0] + ammo[2] > a.w * 0.95 && Math.abs(ammo[1] - vit[1]) < 1 && Math.abs(ammo[2] - vit[2]) < 1 && Math.abs(ammo[3] - vit[3]) < 4, JSON.stringify({ ammo, vit }));
    // until 27 December: three small pictures in a row, the one in hand among them. The weapon in hand is the one I look at: its place lies unseen on its number (holding it still shows it off)
    const pl = [0, 1, 2].map((i) => A['act:slot:' + i]), [inn, next, third] = pl;
    check(g, 'the place in hand lies on its number', inn && inn[0] <= ammo[0] + 1 && inn[0] + inn[2] >= ammo[0] + ammo[2] - 1 && inn[1] <= ammo[1] && inn[1] + inn[3] >= ammo[1] + ammo[3] - 1, JSON.stringify({ inn, ammo }));
    check(g, 'the next weapon stands over Fire at the edge, much larger than the third place beside it, both clear of the rings', next && third && next[2] >= third[2] * 1.7 && next[0] + next[2] > a.w * 0.95 && third[0] + third[2] <= next[0] + 0.6
      && pl.every((r) => r[2] >= 43.95 && r[3] >= 43.95) && [next, third].every((r) => r[1] >= ammo[1] + ammo[3] && r[1] + r[3] <= Math.min(fire[1], rel[1]) + 0.6), JSON.stringify({ pl, ammo, fire, rel }));
    // a hot thumb lands a little above Fire or in the gap to Reload: that is Fire, never another weapon and never nothing
    const hot = await page.evaluate(([f, r]) => {
      const V = window.__demo.View, d = document.querySelector('[data-act="fire"]').getBoundingClientRect(), say = (x, y) => { const q = V.rot ? [d.left + d.width / 2 - (y - f[1] - f[3] / 2), d.top + d.height / 2 + (x - f[0] - f[2] / 2)] : [x + d.left - f[0], y + d.top - f[1]], n = document.elementFromPoint(q[0], q[1]), b = n && n.closest('[data-act]'); return b ? b.dataset.act : ''; };
      const mid = f[0] + f[2] / 2, y = f[1] + f[3] / 2, gap = f[0] - r[0] - r[2], out = [];
      for (const up of [3, 6, 10, 15]) for (const side of [-12, 0, 12]) out.push(['over ' + up + ' ' + side, say(mid + side, f[1] - up)]);
      for (let x = 2; x < gap - 1; x += 2) out.push(['left ' + x, say(f[0] - x, y)]);
      return out.filter((q) => q[1] !== 'fire').map((q) => q.join(': '));
    }, [fire, rel]);
    check(g, 'a thumb up to 15 px above Fire, or between Fire and Reload, fires', hot.length === 0, hot.join(' | '));
    const low = a.blocks.filter((b) => { const r = b.split(' ')[1].split(',').map(Number); return r[0] < a.w * 0.68 && r[0] + r[2] > a.w * 0.32 && r[1] + r[3] > a.h * 0.78; });
    check(g, 'the bottom centre (the lowest fifth and more, between the thumbs) is free for the blaster and the hands', low.length === 0, low.join(' | '));
    const plates = await page.evaluate(() => Array.from(document.querySelectorAll('#hud .h-btn, #hud .h-sbtn, #hudVitals, #hudAmmo, #hudScore, #hudFeed, #hudChips')).filter((n) => window.__demo.shown(n))
      .filter((n) => { const m = /rgba?\(([^)]+)\)/.exec(getComputedStyle(n).backgroundColor), v = m ? m[1].split(',').map(Number) : [0, 0, 0, 0]; return (v.length < 4 ? 1 : v[3]) > (n.matches('.h-btn, .h-sbtn') ? 0.3 : 0.05); }).map((n) => n.id || n.dataset.act || n.className));
    check(g, 'nothing opaque on the picture: a ring carries no more than a light smoke, a read-out no plate', plates.length === 0, plates.join(','));
  }
  await step(page, 'ar+sa', 340);
  {
    const s2 = await audit(page), A = rects(s2), ads = A['act:ads'], fire = A['act:fire'], sa = await page.evaluate(() => window.__demo.state.sa);
    check(g, 'with safe-area insets the rings stay inside them, at the same height', s2.unsafe.length === 0 && Math.abs(cy(ads) - s2.h * 0.72) < s2.h * 0.015 && Math.abs(cy(fire) - s2.h * 0.72) < s2.h * 0.015
      && cx(ads) >= s2.w * 0.15 - 1 && cx(fire) <= s2.w * 0.85 + 1 && cx(ads) < s2.w * 0.24 && cx(fire) > s2.w * 0.76, JSON.stringify({ ads, fire, unsafe: s2.unsafe, sa }));
  }
  await step(page, 'ar+radar', 340);
  {
    const s3 = await audit(page), A = rects(s3), rd = A.radar, ammo = A.ammo;
    check(g, 'radar on the simple screen (a setting): small, in the top corner on the fire side, the ammo read-out under it', !!rd && rd[0] + rd[2] > s3.w * 0.95 && rd[1] < s3.h * 0.06 && rd[2] <= Math.max(61, s3.h * 0.175) && ammo[1] >= rd[1] + rd[3] && ammo[1] + ammo[3] <= s3.h * 0.45, JSON.stringify({ rd, ammo }));
  }

  // desktop with pointer lock: touch-only controls go away, key hints come in, lefty is ignored
  const deskState = () => page.evaluate(() => {
    const h = document.getElementById('hud'), d = window.__demo, vis = (n) => d.shown(n);
    return {
      cls: h.className,
      touchOnly: Array.from(h.querySelectorAll('.h-btn, .h-sys [data-act], #hudAmmo')).filter((n) => vis(n) && getComputedStyle(n).pointerEvents !== 'none' && !n.classList.contains('h-gad')).map((n) => n.dataset.act),
      keys: Array.from(h.querySelectorAll('.h-keys')).filter(vis).map((n) => n.textContent.replace(/\s+/g, ' ').trim()),
      gadKeys: Array.from(h.querySelectorAll('.h-gad')).map((b) => (vis(b) && vis(b.querySelector('.h-key')) ? b.querySelector('.h-key').textContent : '?') + getComputedStyle(b).pointerEvents[0]).join(''),
      required: ['hudHp', 'hudAmmo', 'hudClock', 'hudEnergy', 'hudScore', 'hudFeed'].filter((id) => !vis(h.querySelector('#' + id))),
    };
  });
  await step(page, 'desk+lefty');
  await page.evaluate(() => { window.__demo.G.now += 3; }); await frames(page, 2);          // the tag of this scene has been read: its line stands where the hints are
  let desk = await deskState();
  check(g, 'pointer lock: touch controls hidden, key hints shown, the grenade with its key G', /\blocked\b/.test(desk.cls) && !/\blefty\b/.test(desk.cls) && desk.touchOnly.length === 0
    && desk.keys.length === 2 && /WASD/.test(desk.keys.join(' ')) && /LMB/.test(desk.keys.join(' ')) && desk.gadKeys === '?n?nGn?n?n?n' && desk.required.join() === 'hudEnergy', JSON.stringify(desk));

  // ---- the pro layout (cfg.controls "pro"): all twelve controls, compass, radar, chips, the energy row
  await step(page, 'play+pro', 340);
  a = await audit(page); names = seen(a); c = await controls(page);
  check(g, 'pro: every touch control visible', !/\bsimple\b/.test(a.cls) && ACTS.every((x) => c[x] === 1), JSON.stringify(c));
  const gone = ['score', 'compass', 'radar', 'chips', 'feed', 'vitals'].filter((b) => !names.includes(b)).concat((await vis('#hudAmmo')) ? [] : ['ammo'], (await vis('#hudEnergy')) ? [] : ['energy']);
  check(g, 'pro: score, compass, radar, chips, feed, vitals, ammo and energy visible', gone.length === 0, gone.join(','));
  fr = fireRules(a);
  check(g, 'pro: fire is the largest control, bottom corner of the aim side', fr.ok, fr.fire.join(','));
  const right = rects(a);
  await step(page, 'play+pro+lefty', 340);
  left = rects(await audit(page)); off = mirrored(a, right, left); moved = sides(a, right, left, ['act:fire', 'act:g:shield', 'radar', 'feed']);
  check(g, 'pro: lefty mirrors the layout', off.length === 0 && moved.length === 4, off.join(' | ') + ' moved=' + moved.join(','));
  // AR: no stick (you walk), the radar takes its place and is larger
  await step(page, 'ar+pro');
  a = await audit(page); names = seen(a); c = await controls(page);
  const arR = rects(a).radar;
  check(g, 'pro in ar: radar larger and at the bottom', arR && right.radar && arR[2] > right.radar[2] * 1.25 && arR[1] > a.h * 0.4 && ACTS.every((x) => c[x] === 1), JSON.stringify(arR));
  await step(page, 'desk+pro+lefty');
  await page.evaluate(() => { window.__demo.G.now += 3; }); await frames(page, 2);
  desk = await deskState();
  check(g, 'pro with pointer lock: touch controls hidden, key hints and gear keys shown', /\blocked\b/.test(desk.cls) && !/\blefty\b/.test(desk.cls) && desk.touchOnly.length === 0
    && desk.keys.length === 2 && /WASD/.test(desk.keys.join(' ')) && /LMB/.test(desk.keys.join(' ')) && desk.gadKeys === '4n5n6n7n8n9n' && desk.required.length === 0, JSON.stringify(desk));

  // ---- feel round (13.5): where the new blocks sit
  const box = (sel) => page.evaluate((s) => { const d = window.__demo, n = document.querySelector(s); return n && d.shown(n) ? d.rectOf(n) : null; }, sel);
  const apart = (p, q) => !p || !q || p.x + p.w <= q.x + 0.6 || q.x + q.w <= p.x + 0.6 || p.y + p.h <= q.y + 0.6 || q.y + q.h <= p.y + 0.6;
  // the news stands beside the clock and leaves the middle, where the name of the one I aim at hangs, free (a bot 3 m away has it at the very top)
  {
    const wrong = [];
    for (const [scene, talk] of [['play', 0], ['team', 1], ['horde', 0], ['zone', 1], ['boss', 1], ['play+lefty', 0], ['play+sa', 1]]) {
      await step(page, scene);
      const put = await page.evaluate((k) => { const d = window.__demo; d.state.tickers.length = 0; const text = k ? "You're the last one left" : 'Assist'; const n = document.getElementById(k ? 'hudSay' : 'hudBanner'); for (const q of ['hudSay', 'hudBanner', 'hudToast']) document.getElementById(q).getAnimations().forEach((x) => x.cancel());
        if (k) n.textContent = text; else { n.querySelector('b').textContent = text; n.querySelector('i').textContent = 'Maximilian +16'; } n.style.opacity = '1'; const r = d.rectOf(n), cut = n.scrollWidth > n.clientWidth + 1; n.style.opacity = ''; return { x: r.x, y: r.y, w: r.w, h: r.h, W: d.View.w, cut }; }, talk);
      const sb = await box('#hudScore'), vt = await box('#hudVitals'), off = scene.includes('lefty') ? put.x - put.W / 2 : put.W / 2 - put.x - put.w;
      if (off < 24 || put.cut || !apart(put, vt) || !apart(put, await box('#hudClock')) || !apart(put, await box('#hudBoss')) || !apart(put, scene === 'boss' ? sb : null)) wrong.push(scene + ' ' + JSON.stringify({ put, sb, vt }));
    }
    check(g, 'the news stands beside the clock, whole, and clear of the middle, where the name of the one I aim at hangs', wrong.length === 0, wrong.join(' | '));
  }
  await step(page, 'boss');
  let b = await box('#hudBoss'), sc = await box('#hudScore');
  const say = await box('#hudSay');
  check(g, 'boss bar: at the very top centre, clear of the score block, the announcer\'s line under it', b && sc && Math.abs(b.x + b.w / 2 - a.w / 2) < 2 && b.y < a.h * 0.06 && b.y + b.h < a.h * 0.2 && apart(b, sc) && (!say || say.y >= b.y + b.h - 0.6), JSON.stringify({ b, sc, say }));
  await step(page, 'boss+pro');
  b = await box('#hudBoss'); sc = await box('#hudScore');
  check(g, 'pro: boss bar under the score block, in the compass slot', b && sc && Math.abs(b.x + b.w / 2 - a.w / 2) < 2 && b.y >= sc.y + sc.h - 1 && b.y + b.h < a.h * 0.28 && !(await vis('.h-compass')), JSON.stringify({ b, sc }));
  await step(page, 'pick');
  b = await box('#hudPick');
  check(g, 'pick banner: centred on the top line, above the name of the upgrade straight ahead', b && Math.abs(b.x + b.w / 2 - a.w / 2) < 2 && b.y < a.h * 0.06 && b.y + b.h < a.h * 0.19 && !(await vis('#hudBanner')), JSON.stringify({ b, h: a.h }));
  await page.evaluate(() => window.__demo.bus.emit('say', { line: 'wave_clear', text: 'Wave cleared.' })); await sleep(200); sc = await box('#hudSay');
  check(g, 'while one picks, what the announcer says is only heard: his line would lie over that name', !sc, JSON.stringify({ b, sc })); sc = await page.evaluate(() => { const d = window.__demo, t = document.getElementById('hudToast'); return t ? d.rectOf(t) : null; });
  check(g, 'and a note comes in beside the pick banner, not on it', b && sc && apart(b, sc), JSON.stringify({ b, sc }));
  await step(page, 'perks');
  b = await box('#hudPerks'); const adsBox = await box('[data-act="ads"]'), pause = await box('[data-act="pause"]');
  const ammoBox = await box('#hudAmmo'), chipsBox = await box('#hudChips');
  check(g, 'upgrade notes: four in the notes corner (top right), clear of the controls and of the ammo read-out', b && (await page.evaluate(() => document.querySelectorAll('#hudPerks .h-perk.is-on').length)) === 4 && b.x > a.w / 2 && b.x + b.w > a.w * 0.9 && b.y + b.h < a.h * 0.2
    && chipsBox && chipsBox.x + chipsBox.w > a.w * 0.9 && chipsBox.y < a.h * 0.06 && apart(b, adsBox) && apart(b, pause) && apart(b, ammoBox) && apart(b, await box('#hudScore')), JSON.stringify({ b, chipsBox, ammoBox }));
  await step(page, 'ar');
  await page.evaluate(() => { window.__demo.G.pose.camera = false; }); await sleep(450); await frames(page, 2);
  const chip = await box('#hudChips .h-chip.is-on');
  check(g, 'status notes (camera check off, too dark) stand in the top right corner', chip && chip.x + chip.w > a.w * 0.9 && chip.x > a.w / 2 && chip.y < a.h * 0.12, JSON.stringify(chip));
  await step(page, 'noheal');
  b = await box('#hudNoHeal'); const clock = await box('#hudClock');
  const scoreBox = await box('#hudScore');
  check(g, 'no healing: a line under the clock and the score, in the pause corner', b && clock && scoreBox && b.y >= scoreBox.y + scoreBox.h - 2 && b.y >= clock.y + clock.h && Math.abs(b.x - clock.x) < 3 && b.y + b.h < a.h * 0.2, JSON.stringify({ b, clock, scoreBox }));
  await step(page, 'noheal+pro');
  b = await box('#hudNoHeal'); const clockPro = await box('#hudClock');
  check(g, 'pro: no-healing tag hangs under the clock', b && clockPro && b.y >= clockPro.y + clockPro.h - 2 && Math.abs(b.x + b.w / 2 - (clockPro.x + clockPro.w / 2)) < 3 && b.y + b.h < a.h * 0.2, JSON.stringify({ b, clockPro }));
  // YOU ARE OUT: its box is no wider than what it shows, and while it comes in it is never larger than where it settles: it would lie over what stands beside it
  for (const s of ['respawn', 'respawn+lefty']) {
    await step(page, s, 260); const wide = await page.evaluate(() => { const d = window.__demo, n = document.getElementById('hudRespawn'), b = d.rectOf(n), l = d.rectOf(document.querySelector('#hud [data-act="reload"]')), mid = b.x + b.w / 2, half = b.w / 2;
      const q = [...n.querySelectorAll('*')].filter((k) => d.shown(k) && (k.classList.contains('h-bar') || !k.children.length)).map((k) => d.rectOf(k));
      return { box: Math.round(b.w), shows: Math.round(Math.max(...q.map((r) => r.x + r.w)) - Math.min(...q.map((r) => r.x))), gap: Math.round(l.x > mid ? l.x - mid - half : mid - half - l.x - l.w) }; });
    check(g, `${s}: the box is as wide as what it shows, and clear of Reload`, wide.box <= wide.shows + 2 && wide.gap > 0, JSON.stringify(wide));
    await step(page, 'play'); const come = await page.evaluate(async (x) => { const d = window.__demo, n = document.getElementById('hudRespawn'); window.__step(x); let a = null; for (let i = 0; i < 20 && !a; i++) { await new Promise((q) => requestAnimationFrame(q)); a = n.getAnimations()[0]; } if (!a) return null; a.pause(); const at = [0, 30, 60, 100, 140, 179].map((t) => { a.currentTime = t; const b = d.rectOf(n); return [b.w, b.h]; }); a.cancel(); const e = d.rectOf(n); return { end: [e.w, e.h], most: Math.max(...at.map((r) => Math.max(r[0] / e.w, r[1] / e.h))) }; }, s);
    check(g, `${s}: the card is never larger while it comes in than where it settles`, come && come.end[0] > 60 && come.most <= 1.001, JSON.stringify(come));
  }
  await step(page, 'outone');
  b = await box('#hudRespawn');
  const card = b;
  await step(page, 'outdock');
  b = await box('#hudRespawn');
  check(g, 'out card: centred, then docks in the top third so the round can be watched', card && b && Math.abs(card.y + card.h / 2 - a.h / 2) < a.h * 0.12 && b.y + b.h < a.h / 2 - 30 && b.h < card.h * 0.6 && Math.abs(b.x + b.w / 2 - a.w / 2) < 2, JSON.stringify({ card, dock: b }));
  await step(page, 'endwin+ar+lefty+sa', 500);
  b = await box('#hudEnd'); a = await audit(page); const top = await page.evaluate(() => getComputedStyle(document.getElementById('hudScore')).visibility);
  check(g, 'end moment with friends in the real world: at the top, off the friend, in the place of the score', b && Math.abs(b.x + b.w / 2 - a.w / 2) < 2 && b.y >= 0 && b.y + b.h < a.h * 0.34 && top === 'hidden', JSON.stringify({ b, top }));
  await step(page, 'endwin+lefty+sa', 500);
  b = await box('#hudEnd'); c = await controls(page); a = await audit(page);
  const pressable = ACTS.filter((x) => c[x] > 0);
  check(g, 'end moment: the word across the middle, every control gone', b && Math.abs(b.x + b.w / 2 - a.w / 2) < 2 && Math.abs(b.y + b.h / 2 - a.h / 2) < a.h * 0.12 && b.x >= 0 && b.x + b.w <= a.w && pressable.length === 0, JSON.stringify({ b, pressable }));

  check(g, 'no page errors', errors.length === 0 && logs.length === 0, errors.concat(logs).join(' | '));
  await ctx.close();
}

// ---------------------------------------------------------------- who is out (SPEC 13.20): I got them, they are out, I am out, back in
async function tagged(browser, url, w, h) {
  const g = 'tagged ' + w + 'x' + h; let r;
  const { ctx, page, errors, logs } = await open(browser, url, w, h);
  const ev = (fn, arg) => page.evaluate(fn, arg), cls = () => ev(() => document.getElementById('hud').className);
  const q = (sel) => ev((s) => { const n = document.querySelector(s); return { text: n.textContent, cls: n.className, op: +getComputedStyle(n).opacity }; }, sel);
  const buzz = () => ev(() => { const D = window.__demo, l = []; D.buzz = l; D.ctx.mods.Input = { rumble: (q) => { l.push(q); return true; } }; });
  const buzzes = () => ev(() => window.__demo.buzz.splice(0));
  const conf = () => ev(() => { const d = window.__demo, n = document.getElementById('hudConfirm'), t = d.rectOf(n); return { op: +getComputedStyle(n).opacity, text: Array.from(n.children).filter(d.shown).map((c) => c.textContent).join(' ').trim(), top: t.y - d.View.h / 2, bottom: t.y + t.h - d.View.h / 2, wide: t.w, mid: t.x + t.w / 2 - d.View.w / 2, px: parseFloat(getComputedStyle(n.querySelector('b')).fontSize), on: n.getAnimations().length }; });
  await buzz(); await step(page, 'play', 1700); await ev(() => { const d = window.__demo; d.state.tickers.length = 0; d.G.self.target = null; for (const p of d.G.players.values()) p.bot = 0; document.querySelectorAll('#hudFeed .h-kl.is-on').forEach((n) => n.classList.remove('is-on')); }); await buzzes();
  await ev(() => { const d = window.__demo, p = d.G.players.get('me'); p.k = 3; d.Hud.update(0.01, d.G.now); d.kill('me', 'p1', 'pulse', false, { first: true }); d.say('first'); p.k = 4; }); await frames(page, 2); await sleep(180);
  r = await conf(); r.say = await ev(() => document.getElementById('hudSay').getAnimations().length); r.feed = await ev(() => document.querySelectorAll('#hudFeed .h-kl.is-on').length); r.jump = await ev(() => [document.getElementById('hudFfaTags').textContent, document.getElementById('hudFfaTags').getAnimations().length].join()); r.buzz = await buzzes();
  // until 27 December a tag was told five times (mark, plate, line in the feed, streak, announcer's line): now it is told once, short, close under the dot
  check(g, 'I tagged somebody: their name, OUT and what it pays under the dot, and no other line says it', r.op === 1 && r.text === 'Viper OUT +15' && r.top >= 22 && r.bottom < 80 && Math.abs(r.mid) < 2 && r.px >= 17 && r.wide < 190 && r.say === 0 && r.feed === 0, JSON.stringify(r));
  check(g, 'my count jumps in the same frame, and the phone buzzes longer than for a hit', r.jump === '4,1' && r.buzz.length === 1 && Array.isArray(r.buzz[0]) && r.buzz[0].reduce((x, y) => x + y, 0) >= 200, JSON.stringify(r));
  await sleep(500); await ev(() => window.__demo.kill('me', 'p3', 'pulse')); await frames(page, 2); await sleep(180);
  r = await conf(); check(g, 'two tags in one breath: both names, one line, and what both paid', r.text === 'Viper + Onyx OUT +30' && r.op === 1, JSON.stringify(r));
  await ev(() => { const d = window.__demo, s = d.G.self; d.bus.emit('gadget', { by: 'p4', g: 'nade', from: [10, 1.4, -4], to: [s.x + 1, 0, s.z - 2], dur: 0.8, mine: false }); }); await frames(page, 3); await sleep(160);
  r = await conf(); r.al = await ev(() => { const d = window.__demo, q = d.rectOf(document.getElementById('hudAlert')); return [d.shown(document.getElementById('hudAlert')), q.y + q.h - d.View.h / 2]; });
  check(g, 'a grenade near me goes first: the tag line makes room and stays', r.al[0] && r.top >= r.al[1] && r.op === 1, JSON.stringify(r));
  await sleep(1300); r = await conf(); check(g, 'the tag line is gone after a moment', r.op === 0 && r.on === 0, JSON.stringify(r));
  // a bot has no name to read: OUT and the cash, no more; the line in the feed is for what I did not see
  await step(page, 'horde'); await ev(() => { const d = window.__demo; d.state.tickers.length = 0; for (const p of d.G.players.values()) if (!p.isMe) p.bot = 2; document.querySelectorAll('#hudFeed .h-kl.is-on').forEach((n) => n.classList.remove('is-on')); }); await sleep(900);
  await ev(() => { const d = window.__demo, b = [...d.G.players.values()].filter((p) => p.bot && !p.isMe); d.kill('me', b[0].id, 'pulse', true); d.kill('me', b[1].id, 'pulse'); }); await frames(page, 2); await sleep(120); r = await conf(); r.feed = await ev(() => document.querySelectorAll('#hudFeed .h-kl.is-on').length);
  check(g, 'alone against bots: OUT x2 and the cash, no name, no line in the feed', /^OUT x2 *\+\d+$/.test(r.text) && r.feed === 0, JSON.stringify(r));

  const mark = () => ev(() => { const d = window.__demo, on = Array.from(document.querySelectorAll('#hudOuts .h-om.is-on')); return { n: on.length, all: on.map((n) => { const q = d.rectOf(n.firstChild); return { name: n.querySelector('.h-om-n').textContent, word: n.querySelector('b').textContent, sec: n.querySelector('i').textContent, x: q.x + q.w / 2, bottom: q.y + q.h, top: q.y, px: parseFloat(getComputedStyle(n.querySelector('b')).fontSize) }; }), W: d.View.w, H: d.View.h }; });
  await buzz(); await step(page, 'outmark', 260);
  r = await mark(); let mk = r.all[0] || {};
  check(g, 'a friend tagged by somebody else: OUT and the seconds over them, with their name', r.n === 1 && mk.name === 'Rook' && mk.word === 'OUT' && mk.sec === '4' && Math.abs(mk.x - r.W * 0.42) < 2 && Math.abs(mk.bottom - r.H * 0.42) < 3 && mk.px >= 24, JSON.stringify(r));
  // held in at the edge of the picture: its arrow points out to them, not down at the ground beside them
  const arrow = () => ev(() => { const d = window.__demo, n = document.querySelector('#hudOuts .h-om.is-on'); if (!n) return null; const v = n.querySelector('svg'), m = new DOMMatrix(getComputedStyle(v).transform), q = d.rectOf(v), t = d.rectOf(n.firstChild); return { deg: Math.round(Math.atan2(m.b, m.a) * 180 / Math.PI), x: q.x + q.w / 2, left: t.x + 100 - d.rectOf(n.querySelector('.h-om-b')).w / 2, right: t.x + 100 + d.rectOf(n.querySelector('.h-om-b')).w / 2, W: d.View.w }; });
  const side = []; for (const share of [0.02, 0.5, 0.98]) { await ev((k) => { const d = window.__demo; d.Lock.x = d.View.w * k; d.Lock.y = d.View.h * 0.45; }, share); await frames(page, 2); side.push(await arrow()); }
  check(g, 'a friend at the edge of the picture, their mark held in: its arrow points out to them, and down at whoever stands under it', side.every(Boolean) && side.map((q) => q.deg).join() === '90,0,-90' && side[0].x < side[0].left + 14 && side[2].x > side[2].right - 14 && Math.abs(side[1].x - side[1].W / 2) < 2, JSON.stringify(side));
  await ev(() => { const d = window.__demo; d.Lock.x = d.View.w / 2; d.Lock.y = d.View.h / 2 + 6; }); await frames(page, 2);
  r = await mark(); mk = r.all[0] || {}; check(g, 'the mark follows them and never covers the dot', r.n === 1 && Math.abs(mk.x - r.W / 2) < 2 && mk.bottom <= r.H / 2 - 16, JSON.stringify(r));
  // the pause menu, a sheet over the match (Settings) or the second-chance card: the mark steps aside with the rest of the screen, and is there again after it
  const lies = () => ev(() => { const n = document.querySelector('#hudOuts .h-om.is-on'); return !!n && [n, ...n.querySelectorAll('*')].some((k) => getComputedStyle(k).visibility === 'visible'); }), over = { before: await lies() };
  for (const [name, put] of [['the pause menu', (on) => { window.__demo.G.paused = on; }], ['a sheet', (on) => { document.getElementById('hud').parentElement.classList.toggle('sheet', on); }], ['the second chance', (on) => { window.__demo.G.chance = on ? { secs: 8, cost: 150, how: null, adUsed: false } : null; }]]) {
    await ev(put, true); await frames(page, 3); const on = await lies(); await ev(put, false); await frames(page, 3); over[name] = [on, await lies()];
  }
  check(g, 'a menu over the match while somebody is out: OUT does not lie on it, and is there again after it', over.before === true && Object.values(over).slice(1).every((v) => v[0] === false && v[1] === true), JSON.stringify(over));
  await ev(() => { window.__demo.G.now += 2; }); await frames(page, 2); r = await mark(); check(g, 'the seconds run down', r.n === 1 && r.all[0].sec === '2', JSON.stringify(r));
  await ev(() => { const d = window.__demo; d.taps.length = 0; for (let i = 0; i < 9; i++) d.bus.emit('shot', { by: 'me', mine: true, w: 'pulse', hit: null }); }); await frames(page, 2);
  r = { p: await q('#hudPrompt'), t: await ev(() => window.__demo.taps.join()), px: await ev(() => parseFloat(getComputedStyle(document.getElementById('hudPrompt')).fontSize)) };
  check(g, 'shots at somebody who is out say so at once, with one soft sound for the burst', /is-on/.test(r.p.cls) && r.p.text === 'Rook is out' && r.px >= 18 && r.t === 'ui_deny', JSON.stringify(r));
  // nobody stands there any more: the mark goes where it is and does not slide away to wherever GPS has them
  await step(page, 'outmark', 260); r = await ev(async () => { const d = window.__demo, p = d.G.players.get('p4'), n = document.querySelector('#hudOuts .h-om.is-on'), was = n.style.transform, seen = []; p.acc = 3; p.x = p.rx = 700; p.z = p.rz = -60; d.Lock.out = null; d.Lock.going = true;
    for (let i = 0; i < 24; i++) { d.Lock.k *= 0.8; await new Promise((q) => requestAnimationFrame(q)); seen.push([n.style.transform === was, +getComputedStyle(n).opacity]); } d.Lock.id = null; d.Lock.k = 0; d.Lock.going = false; return { stays: seen.every((q) => q[0]), on: n.classList.contains('is-on'), last: seen[seen.length - 1][1], seen: seen.map((q) => q[1].toFixed(1)).join(' ') }; });
  check(g, 'nobody stands there any more: the mark fades where it is, it does not slide away', r.stays && !r.on && r.last < 0.05, JSON.stringify(r));
  await step(page, 'outmark', 260); await ev(() => { window.__demo.G.now += 2; }); await frames(page, 2);
  await ev(() => { const d = window.__demo, p = d.G.players.get('p4'); p.alive = true; p.hp = 100; p.spawnedAt = d.G.now; d.Lock.out = null; d.bus.emit('spawn', { id: 'p4', x: 0, z: 0, yaw: 0, me: false }); }); await frames(page, 2);
  r = await mark(); check(g, 'back in: the mark says so for a moment', r.n === 1 && r.all[0].word === 'BACK IN' && r.all[0].sec === '', JSON.stringify(r));
  r = await ev(() => [window.__demo.Hud.marked('p4'), window.__demo.Hud.marked('p5')]); check(g, 'their plate knows that the mark stands there', r[0] === true && r[1] === false, JSON.stringify(r));
  await sleep(1600); await frames(page, 2); r = await mark(); check(g, '... and goes', r.n === 0, JSON.stringify(r));
  // as long as nobody can hurt them: BACK IN and a small shield, which jumps when a shot of mine arrives and does not count; gone with the first shot of theirs
  await step(page, 'outmark', 260); const shield = () => ev(() => { const n = document.querySelector('#hudOuts .h-om.is-on .h-om-g'), b = n && n.getBoundingClientRect(); return { on: !!n && getComputedStyle(n).display !== 'none' && b.width >= 12, w: b ? Math.round(b.width) : 0, runs: n ? n.getAnimations().length : 0 }; });
  await ev(() => { const d = window.__demo, p = d.G.players.get('p4'); p.alive = true; p.hp = 100; p.guard = true; d.Lock.out = null; }); await sleep(1600); await frames(page, 2); r = [await mark(), await shield()];
  check(g, 'just back in and guarded: BACK IN stays as long as that, with a small shield', r[0].n === 1 && r[0].all[0].word === 'BACK IN' && r[1].on, JSON.stringify(r));
  await ev(() => window.__demo.bus.emit('soaked', { id: 'p4' })); r = await shield(); check(g, 'a shot that does not count: the shield jumps', r.runs === 1, JSON.stringify(r));
  await ev(() => { window.__demo.G.players.get('p4').guard = false; }); await sleep(900); await frames(page, 2); r = await mark(); check(g, 'they have fired: the mark is gone', r.n === 0, JSON.stringify(r));
  // two are out at once: the lock has one of them, the other one keeps the mark beside the dot (Lock.marks), and it goes, or says BACK IN, by itself
  await step(page, 'outmark', 260); await ev(() => { const d = window.__demo, p = d.G.players.get('p5'); Object.assign(p, { alive: false, hp: 0, diedAt: d.G.now - 1, acc: null }); Object.assign(d.Lock.marks[0], { id: 'p5', k: 1, x: d.View.w * 0.7, y: d.View.h * 0.45, z: -4, dist: 4, going: false }); }); await sleep(300); await frames(page, 2);
  r = await mark(); const two = r.all.slice().sort((a, b) => a.x - b.x); check(g, 'two friends out at once: a sign over each', r.n === 2 && two[0].name === 'Rook' && Math.abs(two[0].x - r.W * 0.42) < 2 && two[1].word === 'OUT' && Math.abs(two[1].x - r.W * 0.7) < 2 && +two[1].sec < +two[0].sec, JSON.stringify(r));
  await ev(() => { const p = window.__demo.G.players.get('p5'); p.alive = true; p.hp = 100; }); await sleep(300); await frames(page, 2); r = await mark(); check(g, 'the one beside the dot is back in, the other one is not', r.n === 2 && r.all.some((q) => q.word === 'BACK IN' && q.x > r.W * 0.6) && r.all.some((q) => q.word === 'OUT' && q.x < r.W * 0.5), JSON.stringify(r));
  await ev(() => { const d = window.__demo; d.G.players.get('p5').alive = false; d.G.players.get('p5').diedAt = d.G.now; }); await sleep(300); await ev(() => { window.__demo.Lock.marks[0].going = true; }); await sleep(300); await frames(page, 2); r = await mark(); check(g, '... and nobody stands there any more: only that one goes', r.n === 1 && r.all[0].name === 'Rook', JSON.stringify(r));
  await ev(() => { const d = window.__demo, p = d.G.players.get('p5'); p.alive = true; p.hp = 100; Object.assign(d.Lock.marks[0], { id: null, k: 0, going: false }); });
  // I aim at somebody who plays, their red name over them (render/actors.js: 138 x 51 px, times markScale); whoever is out stands beside them, half behind it: the sign keeps off the name
  const red = (o) => ev((o) => { const d = window.__demo, V = d.View, G = d.G, L = d.Lock; G.self.target = { id: 'p2', dist: 20, zone: 'body' }; Object.assign(L, { id: 'p2', out: null, maybe: null, k: 1, x: V.w / 2, y: V.h * o.y, z: -4, dist: 20, going: false }); Object.assign(G.players.get('p2'), { alive: true, acc: null, bot: 0 });
    Object.assign(L.marks[0], { id: 'p4', k: 1, x: V.w / 2 + o.dx, y: V.h * o.y, z: -4, dist: 20.2, going: false }); }, o).then(() => sleep(300)).then(() => frames(page, 2)).then(mark);
  const free = []; for (const o of [{ dx: 38, y: 0.44 }, { dx: -38, y: 0.44 }, { dx: 4, y: 0.44 }, { dx: 38, y: 0.27 }, { dx: -38, y: 0.27 }, { dx: 185, y: 0.44 }]) { await step(page, 'outmark', 30); const q = await red(o), m = q.all[0]; free.push({ ...o, n: q.n, off: m && Math.round(m.x - q.W / 2), up: m && Math.round(q.H * o.y - m.bottom), top: m && Math.round(m.top) }); }
  check(g, 'whoever is out stands beside the one I aim at: their sign does not lie on the red name, it goes above it, or past its end where there is no room above', free.every((q) => q.n === 1 && q.top >= 0 && (q.up >= 58 || Math.abs(q.off) >= 115)) && free.slice(0, 3).every((q) => q.up >= 58 && q.up < 80 && Math.abs(q.off - q.dx) < 3) && Math.abs(free[5].up) < 3, JSON.stringify(free));
  // ... and wherever they stand in the picture, the sign keeps off the buttons and the rack
  const btn = []; for (const lefty of ['', '+lefty']) { await step(page, 'outmark' + lefty, 30); btn.push(...await ev(async () => { const d = window.__demo, V = d.View, L = d.Lock, out = []; const keep = [...document.querySelectorAll('#hud [data-act], #hudRack')].filter((n) => d.shown(n)).map((n) => [n.dataset.act || n.id, d.rectOf(n)]);
    for (const x of [0.02, 0.2, 0.27, 0.33, 0.38, 0.62, 0.67, 0.73, 0.8, 0.98]) for (const y of [0.3, 0.45, 0.6, 0.75, 0.9]) { L.x = V.w * x; L.y = V.h * y; for (let i = 0; i < 2; i++) await new Promise((q) => requestAnimationFrame(q)); const n = document.querySelector('#hudOuts .h-om.is-on'); if (!n) { out.push([x, y, 'no sign']); continue; }
      const b = d.rectOf(n.querySelector('.h-om-b')); for (const [k, r] of keep) if (b.x < r.x + r.w && b.x + b.w > r.x && b.y < r.y + r.h && b.y + b.h > r.y) out.push([x, y, k]); } return out; })); }
  check(g, 'wherever whoever is out stands in the picture: the sign lies on no button', btn.length === 0, JSON.stringify(btn.slice(0, 12)));
  await ev(() => { const d = window.__demo; d.G.self.target = null; Object.assign(d.Lock.marks[0], { id: null, k: 0, going: false }); });
  // the name under the dot: somebody who is still in, while whoever stands there is out, or may be
  await step(page, 'outmark', 60); await ev(() => { window.__demo.G.now += 2; });
  const readout = (o) => ev((o) => { const d = window.__demo; d.state.tickers.length = 0; d.G.self.target = { id: 'p2', dist: 9, zone: 'body' }; d.Lock.id = d.Lock.out = o.out; d.Lock.maybe = o.maybe; d.Lock.k = o.out ? 1 : 0; }, o).then(() => frames(page, 2)).then(() => ev(() => document.getElementById('hudTarget').classList.contains('is-on')));
  r = { out: await readout({ out: 'p4', maybe: null }), clear: await readout({ out: null, maybe: null }), maybe: await readout({ out: null, maybe: 'p4' }) };
  check(g, 'nobody else\'s name stands under the dot while the person there is out, or may be', r.clear === true && r.out === false && r.maybe === false, JSON.stringify(r));
  await ev(() => { window.__demo.G.now += 2; }); await sleep(350); await frames(page, 2); await ev(() => { window.__demo.G.now += 0.4; }); await frames(page, 2); await sleep(160);
  r = await mark(); r.say = await ev(() => { const d = window.__demo, n = document.getElementById('hudSay'), q = d.rectOf(n); const c = getComputedStyle(n), k = document.querySelector('#hud .h-clock'); return { on: n.getAnimations().length, text: n.textContent, bottom: q.y + q.h, h: d.View.h, mid: Math.abs(q.x + q.w / 2 - d.View.w / 2), px: parseFloat(c.fontSize), clock: parseFloat(getComputedStyle(k).fontSize), col: c.color, bg: c.backgroundColor, ms: n.getAnimations()[0] ? n.getAnimations()[0].effect.getTiming().duration : 0 }; });
  check(g, 'nobody knows who stands there: no OUT on them; the news line, away from them, says who is out', r.n === 0 && r.say.on === 1 && r.say.text === 'Rook is out' && r.say.bottom < r.say.h * 0.42, JSON.stringify(r));
  check(g, '...white with a dark edge, in the middle, as large as the clock, for 2.5 s', r.say.px === r.say.clock && r.say.mid < 2 && r.say.col === 'rgb(255, 255, 255)' && r.say.bg === 'rgba(0, 0, 0, 0)' && r.say.ms === 2500, JSON.stringify(r.say));
  await ev(() => { const n = document.getElementById('hudSay'); n.getAnimations().forEach((a) => a.cancel()); window.__demo.G.now += 2; }); await frames(page, 3); r = await ev(() => document.getElementById('hudSay').getAnimations().length);
  check(g, '... once, not all the time', r === 0, String(r));
  await step(page, 'outmarkone', 60); r = await mark(); check(g, 'one life: OUT without seconds', r.n === 1 && r.all[0].word === 'OUT' && r.all[0].sec === '', JSON.stringify(r));
  // not in the camera's hold: only where GPS points at them alone
  await step(page, 'outmark', 30);
  await ev(() => { const d = window.__demo, G = d.G; d.Lock.id = d.Lock.out = null; d.Lock.k = 0; G.self.x = G.self.z = 0; for (const p of G.players.values()) if (!p.isMe) { p.acc = 3; p.x = p.rx = 60; p.z = p.rz = 60; } const p = G.players.get('p4'); p.x = p.rx = 0; p.z = p.rz = -40; }); await sleep(350); await frames(page, 2);
  r = await mark(); const alone = r.n;
  await ev(() => { const p = window.__demo.G.players.get('p5'); p.x = p.rx = 3; p.z = p.rz = -44; }); await sleep(350); await frames(page, 2);
  r = await mark(); check(g, 'without the camera: a mark by GPS only when nobody who is still in stands that way', alone === 1 && r.n === 0, JSON.stringify([alone, r]));

  // two of them, both out, nearly in one line
  await ev(() => { const d = window.__demo, G = d.G; for (const id of ['p4', 'p5']) { const p = G.players.get(id); p.alive = false; p.hp = 0; p.diedAt = G.now; } const p = G.players.get('p5'); p.x = p.rx = 45; p.z = p.rz = -44; d.ctx.R.toScreen = (x, y, z, o) => { o.x = d.View.w * 0.4 + x; o.y = d.View.h * 0.5; o.behind = false; return o; }; }); await sleep(350); await frames(page, 2);
  r = await mark(); { const [a, b] = r.all, near = r.all.find((m) => m.name === 'Rook'), far = r.all.find((m) => m.name !== 'Rook'); check(g, 'two who are out, nearly in one line: their marks do not lie on each other, the nearer one stands where it belongs', r.n === 2 && (a.bottom <= b.top + 1 || b.bottom <= a.top + 1) && far.bottom <= near.top + 1 && Math.abs(near.bottom - r.H * 0.5) < 22, JSON.stringify(r)); }

  // me
  const me = (o) => ev((o) => { const d = window.__demo, G = d.G, s = G.self, p = G.players.get('me'); if (o.out) { s.alive = false; s.hp = 0; s.respawnAt = G.now + 4; s.killedBy = 'Kestrel'; p.alive = false; d.kill('p0', 'me', 'longshot', true); } else { s.alive = true; s.hp = 100; s.respawnAt = 0; p.alive = true; d.bus.emit('spawn', { id: 'me', x: 0, z: 0, yaw: 0, me: true }); } }, o);
  // until 27 December "Back in" stood in the middle, over the first bot: now the colour, the light at the edges, the knock and the number of my health say it
  const back = () => ev(() => { const d = window.__demo, mid = ['hudConfirm', 'hudBanner', 'hudSay', 'hudToast'].filter((id) => document.getElementById(id).getAnimations().length); return { on: document.getElementById('hudHp').getAnimations().length, light: document.querySelector('.h-in-l').getAnimations().length, mid: mid.join(), box: !!document.getElementById('hudBack') }; });
  await buzz(); await step(page, 'play'); await ev(() => { window.__demo.state.tickers.length = 0; }); await buzzes(); await me({ out: false }); await frames(page, 2);
  r = { ...(await back()), buzz: await buzzes() }; check(g, 'set down at the start: nothing to come back from', r.on === 0 && r.buzz.length === 0, JSON.stringify(r));
  await me({ out: true });
  r = await ev(() => ({ wink: document.getElementById('hudWink').getAnimations().length })); await frames(page, 2); r.buzz = await buzzes(); r.off = await ev(() => getComputedStyle(document.querySelector('.h-off')).display); r.cam = await ev(() => getComputedStyle(document.getElementById('cam')).filter);
  await sleep(400); r.gap = await ev(() => { const d = window.__demo, b = d.rectOf(document.querySelector('.h-respawn .h-bar')), l = d.rectOf(document.querySelector('[data-act="reload"]')); return { bar: b.w, gap: l.x - b.x - b.w }; });
  check(g, 'the bar of the seconds I wait keeps clear of the reload ring', r.gap.bar > 150 && r.gap.gap >= 12, JSON.stringify(r.gap));
  check(g, 'I am out: one light, tape round the screen, the picture grey and dark, three long buzzes', r.wink === 1 && r.off === 'block' && /grayscale\(1\) brightness\(0\.6/.test(r.cam) && r.buzz.length === 1 && r.buzz[0].length === 5 && r.buzz[0].reduce((x, y) => x + y, 0) > 1000, JSON.stringify(r));
  await me({ out: false }); await frames(page, 2);
  r = { ...(await back()), buzz: await buzzes(), dead: /\bdead\b/.test(await cls()) }; check(g, 'back in: my health lands, light at the edges, a buzz of its own, the picture is itself again, and nothing in the middle', r.on === 1 && r.light === 1 && r.mid === '' && !r.box && !r.dead && r.buzz.length === 1 && r.buzz[0].length === 3, JSON.stringify(r));
  await me({ out: true }); await frames(page, 2); await ev(() => { const s = window.__demo.G.self; s.alive = true; s.hp = 100; window.__demo.G.players.get('me').alive = true; }); await frames(page, 2); r = await back(); r.buzz = (await buzzes()).length;
  await me({ out: false }); await frames(page, 2); r.again = (await buzzes()).length; check(g, 'the event got lost: the players\' list says "back in", and once', r.on === 1 && r.buzz === 2 && r.again === 0, JSON.stringify(r));
  await me({ out: true }); await sleep(400); await ev(() => window.__demo.bus.emit('chance', { op: 'take', how: 'cash' })); await me({ out: false }); await frames(page, 2);
  r = await back(); check(g, 'a second chance has words of its own', r.on === 0 && (await q('#hudBanner')).text.startsWith('Second chance'), JSON.stringify(r));
  await ev(() => { const d = window.__demo; d.kill('me', 'p2', 'pulse'); }); await me({ out: true }); await frames(page, 2);
  r = await q('#hudRsToo'); check(g, 'we tagged each other: my tag is not lost', r.text === 'You also got Mako', JSON.stringify(r));
  // 2 s later: past the second chance above
  await ev(() => { window.__demo.G.now += 2; }); await frames(page, 2); await ev(() => window.__demo.kill('me', 'p1', 'nade')); await me({ out: false }); await frames(page, 2); r = { back: (await back()).on, tag: (await conf()).on };
  check(g, 'the out screen has named whom I got: not said again when I am back', r.back === 1 && r.tag === 0, JSON.stringify(r));
  await page.emulateMedia({ reducedMotion: 'reduce' }); await step(page, 'play'); await ev(() => { window.__demo.state.tickers.length = 0; }); await me({ out: true });
  r = await ev(() => document.getElementById('hudWink').getAnimations().length); check(g, 'reduce motion: no light over the picture', r === 0, String(r));
  await page.emulateMedia({ reducedMotion: null });
  // hits in a burst
  await step(page, 'play');
  r = await ev(() => new Promise((res) => { const D = window.__demo, n = document.getElementById('hudHurt'), was = n.animate.bind(n), at = []; let i = 0; D.state.tickers.length = 0; n.animate = (...a) => { at.push(Math.round(performance.now())); return was(...a); };
    const t = setInterval(() => { D.bus.emit('damage', { to: 'me', by: 'p0', amt: 9, src: 'pulse', zone: 'body', hp: 80, absorbed: 0, me: true, mine: false, fromYaw: D.G.self.yaw + 90 }); if (++i >= 16) { clearInterval(t); delete n.animate; res({ n: at.length, e: ['--hr', '--hl', '--ht', '--hb'].map((k) => +n.style.getPropertyValue(k)) }); } }, 60); }));
  check(g, 'hits in a burst: the edge on that side glows, at most three times a second', r.n >= 1 && r.n <= 3 && r.e[0] >= 0.75 && r.e.slice(1).every((v) => v < 0.02), JSON.stringify(r));
  r = await ev(() => { const D = window.__demo, n = document.getElementById('hudHurt'), out = []; for (const [yaw, lost] of [[0, false], [null, true]]) { D.G.now += 2; D.G.self.lastDamageYaw = null; D.bus.emit('damage', { to: 'me', by: 'p0', amt: 20, src: 'pulse', zone: 'body', hp: 60, absorbed: 0, me: true, mine: false, fromYaw: lost ? null : D.G.self.yaw }); out.push(['--hr', '--hl', '--ht', '--hb'].map((k) => +n.style.getPropertyValue(k))); } out.push((getComputedStyle(n).backgroundImage.match(/linear-gradient/g) || []).length); return out; });
  check(g, 'a hit from the front is as strong as one from the side; from nobody knows where: all four edges, even', r[0][2] >= 0.75 && r[0][0] + r[0][1] + r[0][3] < 0.02 && r[1].every((v) => v === r[1][0] && v > 0.3) && r[2] === 4, JSON.stringify(r));
  // at night (body.night): every state keeps its own colour, what is white steps back to a calm grey, and nothing that fills the view is white
  const tints = () => ev(() => {
    const sel = { ink: '.h-prompt', reload: '.h-prompt', energy: '.h-prompt', late: '.h-prompt', word: '.h-confirm i', cash: '.h-confirm em', name: '.h-confirm b', out: '.h-om-b b', secs: '.h-om-b i', wink: '.h-wink', edge: '.h-in-l', tape: '.h-off', hurt: '.h-hurt' }, r = {}, hud = document.getElementById('hud'), p = hud.querySelector('.h-prompt'), k0 = p.dataset.k;
    for (const k in sel) { const n = hud.querySelector(sel[k]); if (n === p) p.dataset.k = k; const c = getComputedStyle(n); r[k] = [c.color, c.backgroundColor, c.backgroundImage + c.borderImageSource]; } p.dataset.k = k0 || ''; return r;
  });
  const byDay = await tints(); await ev(() => document.body.classList.add('night')); await sleep(400); const dusk = await tints(); await ev(() => document.body.classList.remove('night'));
  const lum = (c) => { const m = String(c).match(/[\d.]+/g).map(Number); return (0.2126 * m[0] + 0.7152 * m[1] + 0.0722 * m[2]) / 255 * (m[3] === undefined ? 1 : m[3]); }, whites = (t) => (t.match(/rgba?\([^)]*\)/g) || []).map(lum);
  check(g, 'at night: reload red, "no grenade" and what a tag paid amber, the edge I was hit from red, as by day', ['reload', 'energy', 'cash'].every((k) => dusk[k][0] === byDay[k][0]) && dusk.hurt[2] === byDay.hurt[2] && dusk.reload[0] !== dusk.ink[0], JSON.stringify([byDay.reload, dusk.reload, byDay.energy, dusk.energy]));
  check(g, 'at night: OUT, the names and the seconds are a calm white, still 10:1 on black', ['ink', 'late', 'name', 'secs'].every((k) => lum(dusk[k][0]) < 0.9 && lum(dusk[k][0]) > 0.75) && ['word', 'out'].every((k) => lum(dusk[k][1]) < 0.9 && lum(dusk[k][1]) > 0.75 && lum(dusk[k][0]) < 0.1), JSON.stringify([dusk.late, dusk.word, dusk.name, dusk.out, dusk.secs]));
  const veil = (night) => ev((v) => { const h = document.getElementById('hud'), c = h.className; document.body.classList.toggle('night', v); h.classList.add('dead'); const t = getComputedStyle(h.querySelector('.h-dim')).backgroundImage; h.className = c; document.body.classList.remove('night'); return (t.match(/rgba?\([^)]*\)/g) || []).map((x) => +(x.match(/[\d.]+/g)[3] || 1)); }, night);
  const veils = [await veil(false), await veil(true)];
  check(g, 'out at night: the street is grey, and I still see where I walk (the veil that is right for a sunny street would make it black)', veils[0][0] >= 0.45 && veils[1][0] <= 0.15 && veils[1][1] <= 0.8 && veils[1][1] > veils[1][0] + 0.3, JSON.stringify(veils));
  check(g, 'at night: the light when I go out and when I am back, and the tape, do not blind', lum(dusk.wink[1]) < 0.62 && Math.max(...whites(dusk.edge[2])) < 0.62 && Math.max(...whites(dusk.tape[2])) < 0.8 && lum(byDay.wink[1]) > 0.95, JSON.stringify([dusk.wink, dusk.edge, dusk.tape]));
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
  check(g, 'health: the number and the bar follow G.self.hp', r.text === '37' && /^matrix\(0\.37, 0, 0, 1,/.test(fill.tf), r.text + ' ' + fill.tf);
  {
    // 13.18: a large number over a short lying bar (until 27 December a small one over a slim standing bar: not read in the sun); white while healthy, then amber, orange, red by the share of full health
    const look = async (hp) => { await ev((v) => { window.__demo.G.self.hp = v; }, hp); await frames(page); return ev(() => { const d = window.__demo, v = document.getElementById('hudVitals'), n = d.rectOf(document.getElementById('hudHp')), b = d.rectOf(document.querySelector('#hudVitals .h-hpb'));
      return { lv: v.dataset.lv, num: getComputedStyle(document.getElementById('hudHp')).color, bar: getComputedStyle(document.getElementById('hudHpFill')).backgroundColor, n, b }; }); };
    const steps = []; for (const hp of [100, 60, 59, 35, 34, 18, 17, 1]) steps.push(await look(hp));
    const lv = steps.map((x) => x.lv).join(''), cols = [steps[0], steps[2], steps[4], steps[6]].map((x) => x.num);
    check(g, 'health colour by share of full health: white from 60%, amber from 35%, orange from 18%, red under it; number and bar agree', lv === '00112233' && cols[0] === 'rgb(255, 255, 255)' && cols[1] === 'rgb(255, 200, 60)' && cols[2] === 'rgb(255, 139, 43)'
      && new Set(cols).size === 4 && steps.every((x) => x.num === x.bar), lv + ' ' + cols.join(' | '));
    const x0 = steps[0];
    check(g, 'health: a large number over a short lying bar', x0.b.y >= x0.n.y + x0.n.h - 1 && x0.b.w > x0.b.h * 8 && x0.b.w < 110 && x0.b.h >= 4 && x0.n.h >= 24 && Math.abs(x0.b.x - x0.n.x) < 3, JSON.stringify({ n: x0.n, b: x0.b }));
    await ev(() => { window.__demo.G.self.hp = 37; }); await frames(page);
  }
  await ev(() => { window.__demo.G.self.hp = 20; }); await frames(page);
  r = await q('#hudVitals'); const low = await q('#hudLow');
  check(g, 'under 35 hp: red numerals and pulsing vignette', /is-low/.test(r.cls) && low.op > 0.5, r.cls + ' vignette ' + low.op);
  await ev(() => { window.__demo.G.self.hp = 90; }); await frames(page);
  check(g, 'vignette clears above 35 hp', (await q('#hudLow')).op === 0);
  await ev(() => { window.__demo.G.self.shield = 54; }); await frames(page);
  r = await q('#hudVitals');
  const arm = await ev(() => { const d = window.__demo; return { a: d.rectOf(document.querySelector('#hudVitals .h-shb')), b: d.rectOf(document.querySelector('#hudVitals .h-hpb')), shown: d.shown(document.querySelector('#hudVitals .h-shb')), tf: getComputedStyle(document.getElementById('hudShield')).transform }; });
  check(g, 'armor: a thinner second bar under the health bar, with its amount', /is-sh/.test(r.cls) && (await q('#hudShieldN')).text === '+54' && arm.shown && arm.a.h < arm.b.h && Math.abs(arm.a.w - arm.b.w) < 2 && arm.a.y >= arm.b.y + arm.b.h && arm.a.y - arm.b.y - arm.b.h < 8
    && /^matrix\(0\.[0-9]+, 0, 0, 1,/.test(arm.tf), r.cls + ' ' + JSON.stringify(arm));
  // energy + gadget affordability: the pro layout's row and gear buttons
  await pro(page, true);
  await ev(() => { const s = window.__demo.G.self; s.shield = 0; s.energy = 3; }); await sleep(520); await frames(page, 2);     // the scene's own shield has run out
  fill = await q('#hudHpFill');
  check(g, 'pro: the health bar lies and follows G.self.hp', /^matrix\(0\.9, 0, 0, 1,/.test(fill.tf), fill.tf);
  let en = await ev(() => ({ on: document.querySelectorAll('#hudEnergy i.is-on').length, cells: document.querySelectorAll('#hudEnergy i').length, n: document.querySelector('#hudEnergyN').textContent,
    gad: Array.from(document.querySelectorAll('.h-gad')).map((b) => b.dataset.act.slice(2) + ':' + b.dataset.s + ':' + b.querySelector('.h-cost').textContent).join(' ') }));
  check(g, 'energy: 10 cells, 3 lit; gadgets show cost and affordable / not enough', en.cells === 10 && en.on === 3 && en.n === '3' && en.gad === 'shield:ok:2 flash:ok:3 nade:ok:3 rocket:no:4 turret:no:5 strike:no:7', JSON.stringify(en));
  await ev(() => { const d = window.__demo; d.G.self.energy = 8; d.useGadget('shield'); }); await frames(page, 3);
  en = await ev(() => ({ s: document.querySelector('[data-act="g:shield"]').dataset.s, strike: document.querySelector('[data-act="g:strike"]').dataset.s, on: document.querySelectorAll('#hudEnergy i.is-on').length }));
  check(g, 'gadget in use shows the active state', en.s === 'on' && en.strike === 'ok' && en.on === 8, JSON.stringify(en));
  await pro(page, false);
  check(g, 'back on the simple screen the energy row and the pro gear buttons are gone', await ev(() => { const d = window.__demo; return !d.shown(document.getElementById('hudEnergy')) && !Array.from(document.querySelectorAll('.h-gad:not(.h-g-nade)')).some(d.shown); }));
  // 13.14: the grenade counts what is ready instead of showing a price
  const nade = () => ev(() => { const b = document.querySelector('[data-act="g:nade"]'); return { shown: window.__demo.shown(b), n: b.querySelector('.h-cost').textContent, s: b.dataset.s, label: b.getAttribute('aria-label') }; });
  await ev(() => { window.__demo.G.self.energy = 7; }); await frames(page);
  let nd = await nade();
  check(g, 'simple screen: the grenade button shows how many are ready (7 energy = 2)', nd.shown && nd.n === '2' && nd.s === 'ok' && /2 ready/.test(nd.label), JSON.stringify(nd));
  await ev(() => { window.__demo.G.self.energy = 2; }); await frames(page);
  nd = await nade();
  check(g, 'with none ready it is grey and says 0', nd.shown && nd.n === '0' && nd.s === 'no' && /0 ready/.test(nd.label), JSON.stringify(nd));
  await ev(() => { window.__demo.G.cfg.nade = false; }); await frames(page);
  check(g, 'the setting hides it', (await nade()).shown === false);
  await ev(() => { window.__demo.G.cfg.nade = true; window.__demo.G.self.energy = 8; }); await frames(page);
  check(g, 'and brings it back', (await nade()).shown === true);
  // ammo; the switcher as "picture:in hand:number"
  const places = () => ev(() => Array.from(document.querySelectorAll('#hudSlots .h-slot')).filter((n) => window.__demo.shown(n)).map((n) => n.querySelector('use').getAttribute('href').replace('#hi-', '') + ':' + (n.classList.contains('is-in') ? 'in' : '') + ':' + n.querySelector('span').textContent));
  await ev(() => { window.__demo.G.self.ammo.pulse = 12; }); await frames(page);
  r = await q('#hudAmmo');
  check(g, 'ammo: current / magazine, the shots of the other blaster small by its picture', (await q('#hudMag')).text === '12' && (await q('#hudMagMax')).text === '/30' && (await places()).join() === 'pulse:in:,scatter::6,edge::', r.text + ' ' + (await places()).join());
  // 13.18: ten parts under the number (until 27 December one hair-thin tick per round, and "/30" beside the number: neither can be counted at a glance); the weapon's name is not on screen all the time
  const gauge = () => ev(() => { const d = window.__demo, t = Array.from(document.querySelectorAll('#hudTicks i')), on = t.filter((n) => n.classList.contains('is-on'));
    return { cap: d.shown(document.getElementById('hudMagMax')), n: t.filter((n) => !n.classList.contains('is-off')).length, lit: on.length, col: on.length ? getComputedStyle(on[0]).backgroundColor : '', g: d.rectOf(document.getElementById('hudTicks')), m: d.rectOf(document.querySelector('#hudAmmo .h-mag')),
      slots: d.rectOf(document.getElementById('hudSlots')), big: parseFloat(getComputedStyle(document.getElementById('hudMag')).fontSize), name: d.shown(document.getElementById('hudWeapon')) || d.shown(document.querySelector('#hudAmmo .h-gun')), low: document.getElementById('hudAmmo').classList.contains('is-low') }; });
  let tk = await gauge();
  check(g, 'ammo gauge: ten parts, 12 of 30 = 4 lit in white, lying under the large number; no "/30", no weapon name on screen', tk.n === 10 && tk.big >= 32 && !tk.cap && tk.lit === 4 && tk.col === 'rgb(255, 255, 255)' && tk.g.y >= tk.m.y + tk.m.h - 1 && tk.g.w > tk.g.h * 8 && !tk.name && !tk.low, JSON.stringify(tk));
  await ev(() => { const s = window.__demo.G.self; s.slots = ['volt', 'scatter']; s.weapon = 'volt'; s.ammo.volt = 32; }); await frames(page);
  const big = [await gauge()];
  for (const n of [16, 17, 1]) { await ev((v) => { window.__demo.G.self.ammo.volt = v; }, n); await frames(page); big.push(await gauge()); }
  check(g, 'ammo gauge: a magazine of 32 shares ten parts (32 = all lit, 16 = half, 17 = 6, the last round still shows one)', big.map((x) => x.n + ':' + x.lit).join(' ') === '10:10 10:5 10:6 10:1', big.map((x) => x.n + ':' + x.lit).join(' '));
  await ev(() => { const s = window.__demo.G.self; s.slots = ['pulse', 'scatter']; s.weapon = 'pulse'; s.ammo.pulse = 5; s.target = null; }); await frames(page, 3); await sleep(1700); await frames(page);
  tk = await gauge(); let pr = await ev(() => { const n = document.getElementById('hudPrompt'), d = window.__demo, r = d.rectOf(n); return { on: n.classList.contains('is-on'), k: n.dataset.k, text: n.textContent.trim(), col: getComputedStyle(n).color, r, w: d.View.w, h: d.View.h, bg: getComputedStyle(n).backgroundColor }; });
  // until 27 December LOW AMMO stood under the dot for as long as it was true: on top of the bot I shoot at. Number, bar and the Reload ring say it now; the words come once a match, for a moment
  const askNow = await ev(() => { const b = document.querySelector('[data-act="reload"]'); return { cls: b.className, col: getComputedStyle(b).color }; });
  check(g, 'low ammo: number, bar and the Reload ring turn amber, and no words stay under the dot', tk.low && tk.lit === 2 && tk.col === 'rgb(255, 200, 60)' && /is-low/.test(askNow.cls) && askNow.col === tk.col && !pr.on, JSON.stringify({ tk: [tk.low, tk.lit, tk.col], askNow, pr }));
  const words = await ev(() => new Promise((res) => { const D = window.__demo, s = D.G.self, n = document.getElementById('hudPrompt'), seen = []; let t = 0; const f = () => { if (++t === 4) s.ammo.pulse = 20; if (t === 8) s.ammo.pulse = 5; seen.push(n.classList.contains('is-on') ? n.textContent : ''); if (t < 14) requestAnimationFrame(f); else res(seen.filter(Boolean).length); }; f(); }));
  check(g, '... and not a second time in the same match', words === 0, String(words));
  await ev(() => { const s = window.__demo.G.self; s.ammo.pulse = 0; s.target = null; }); await frames(page); await sleep(1700); await frames(page);
  r = await q('#hudAmmo'); const need = await q('[data-act="reload"]'), prompt = await q('#hudPrompt');
  check(g, 'empty magazine: red numerals, reload button asks, prompt', /is-empty/.test(r.cls) && /is-need/.test(need.cls) && /is-on/.test(prompt.cls) && /Reload/.test(prompt.text), r.cls + ' | ' + need.cls + ' | ' + prompt.text);
  pr = await ev(() => { const n = document.getElementById('hudPrompt'), b = document.querySelector('[data-act="reload"]'), d = window.__demo, rr = d.rectOf(n);
    return { k: n.dataset.k, col: getComputedStyle(n).color, num: getComputedStyle(document.getElementById('hudMag')).color, ring: getComputedStyle(b).boxShadow, glyph: getComputedStyle(b).color, y: rr.y, cx: rr.x + rr.w / 2, w: d.View.w, h: d.View.h }; });
  check(g, 'empty magazine, no reload running: the Reload ring turns red, the number is red and RELOAD stands in red under the centre dot', pr.k === 'reload' && pr.col === pr.num && pr.col === pr.glyph && RED.test(pr.col) && pr.ring.indexOf(pr.col) === 0
    && Math.abs(pr.cx - pr.w / 2) < 2 && pr.y > pr.h / 2 + 22 && pr.y < pr.h * 0.72, JSON.stringify(pr));
  await ev(() => { const s = window.__demo.G.self; s.ammo.pulse = 9; s.weapon = 'scatter'; }); await frames(page);
  r = await q('#hudAmmo'); check(g, 'weapon swap updates the count and the places', (await q('#hudMag')).text === '6' && (await places()).join() === 'pulse::9,scatter:in:,edge::', r.text + ' ' + (await places()).join());
  {
    // 14.4: name and family stand by the switcher for about a second when the blaster in hand changes, not all the time
    const name = () => ev(() => { const n = document.getElementById('hudName'), d = window.__demo, a = n.getAnimations()[0]; return { b: n.querySelector('b').textContent, f: n.querySelector('span').textContent, ms: a ? a.effect.getTiming().duration : 0, r: d.rectOf(n), w: d.View.w, h: d.View.h, op: +getComputedStyle(n).opacity, plate: d.shown(document.getElementById('hudWeapon')) }; });
    const nm = await name();
    check(g, 'the blaster changes: its name and family show by the switcher for about a second', nm.b === 'Scatter' && nm.f === 'Shotgun' && nm.ms >= 900 && nm.ms <= 1400 && nm.r.x > nm.w * 0.6 && nm.r.y + nm.r.h <= nm.h * 0.56, JSON.stringify(nm));
    await sleep(1400); await frames(page);
    const gone = await name();
    check(g, '...and leaves again: the name is not on screen all the time', gone.op < 0.05 && !gone.plate, JSON.stringify(gone));
  }
  await ev(() => { window.__demo.G.self.weapon = 'pulse'; }); await frames(page);
  // clock
  await ev(() => { window.__demo.G.clock.left = 25.9; }); await frames(page);
  r = await q('#hudClock'); const want = await ev(() => window.__demo.ctx.U.fmtClock(26));
  check(g, 'clock follows G.clock.left and turns hot under 30 s', r.text === want && /is-hot/.test(r.cls), r.text + ' ' + r.cls);
  await ev(() => { window.__demo.G.clock.left = 200; }); await frames(page);
  check(g, 'clock is calm again', !/is-hot/.test((await q('#hudClock')).cls));
  // crosshair (14.7): drawn on a canvas on the exact middle; the default is the white dot with a dark edge and a soft shadow
  const cross = () => ev(() => {
    const cv = document.getElementById('hudMarks'), d = window.__demo, r = d.rectOf(cv), px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, at = (x, y) => Array.from(px.slice((y * cv.width + x) * 4, (y * cv.width + x) * 4 + 4));
    let x0 = 1e9, x1 = -1, y0 = 1e9, y1 = -1; for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) { const p = at(x, y); if (p[3] > 200 && p[0] + p[1] + p[2] > 380) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); } }
    const m = cv.width >> 1; return { dx: r.x + r.w / 2 - d.View.w / 2, dy: r.y + r.h / 2 - d.View.h / 2, w: x1 - x0 + 1, h: y1 - y0 + 1, sym: x0 === cv.width - 1 - x1 && y0 === cv.height - 1 - y1, mid: at(m, m), edge: at(m, Math.max(0, y0 - 1)), far: at(m, Math.max(0, y0 - 5)), whole: r.w === cv.width, vis: getComputedStyle(cv).visibility, op: +getComputedStyle(cv).opacity, cls: document.getElementById('hudCross').className, stage: d.View.h };
  });
  const setCross = async (c) => { await ev((v) => { const D = window.__demo; D.G.cfg.cross = v; D.bus.emit('cfg', { key: 'cross', value: v }); }, c); await frames(page); };
  await ev(() => { const s = window.__demo.G.self; s.adsOn = false; s.ads = 0; s.target = null; }); await frames(page);
  let cr = await cross();
  check(g, 'crosshair: the white dot of 7 px (at 390 px height) with its dark edge and shadow, exactly in the middle', Math.abs(cr.dx) < 0.01 && Math.abs(cr.dy) < 0.01 && cr.sym && Math.abs(cr.w - 7 * Math.max(0.92, cr.stage / 390)) <= 1.2 && cr.w === cr.h && cr.mid.join() === '255,255,255,255'
    && cr.edge[0] < 90 && cr.edge[3] > 100 && cr.far[3] > 20 && cr.far[3] < cr.edge[3] && cr.op === 1, JSON.stringify(cr));
  const D0 = { style: 'cross', color: 1, size: 6, gap: 4, thick: 2, outline: true, alpha: 7, move: false };
  await setCross(D0); cr = await cross();
  const calm = cr.w;
  check(g, 'crosshair: the player\'s own style, colour and strength are drawn at once', cr.sym && calm > 14 && calm < 26 && cr.mid[3] < 200 && cr.op === 0.7 && Math.abs(cr.dx) < 0.01, JSON.stringify(cr));
  const wide = async (deg) => { await ev((d) => { window.__demo.G.self.spread = d; }, deg); await frames(page); return cross(); };
  cr = await wide(4); const still = cr.w;
  await setCross({ ...D0, move: true }); const c1 = await wide(2.2), c2 = await wide(4);
  check(g, 'crosshair: opens with the spread only when the player wants it to, and stays in the middle', still === calm && c2.w > c1.w && c1.w >= calm && c2.sym && Math.abs(c2.dy) < 0.01, [calm, still, c1.w, c2.w].join());
  await setCross(undefined);
  await ev(() => { window.__demo.G.self.adsOn = true; }); await sleep(450); await frames(page);
  cr = await cross();
  check(g, 'aiming over a lit sight: the blaster\'s own mark stands there, the crosshair makes room', /is-bare/.test(cr.cls) && cr.vis === 'hidden' && !/is-off/.test(cr.cls), JSON.stringify([cr.cls, cr.vis]));
  await ev(() => { window.__demo.G.self.weapon = 'forge'; }); await frames(page); await sleep(150);
  cr = await cross();
  check(g, 'aiming over iron sights: the crosshair stays', cr.vis === 'visible' && !/is-off|is-bare/.test(cr.cls), JSON.stringify([cr.cls, cr.vis]));
  await ev(() => { const s = window.__demo.G.self; s.weapon = 'pulse'; s.adsOn = false; }); await sleep(300); await frames(page);
  // hit marker: same frame as the event
  const hit = (e) => ev((evt) => { const D = window.__demo, n = document.querySelector('#hudHit'); D.bus.emit('hitconfirm', evt); return { anims: n.getAnimations().length, op: +getComputedStyle(n).opacity, cls: n.className, ring: document.querySelector('#hudHit b').getAnimations().length, len: document.querySelector('#hudHit i').offsetHeight, thick: document.querySelector('#hudHit i').offsetWidth, c: getComputedStyle(n).getPropertyValue('--c').trim() }; }, e);
  const h1 = await hit({ to: 'p2', zone: 'body', dmg: 10, kill: false, head: false });
  const h2 = await hit({ to: 'p2', zone: 'head', dmg: 20, kill: false, head: true });
  const h3 = await hit({ to: 'p2', zone: 'body', dmg: 30, kill: true, head: false });
  check(g, 'hit marker starts in the same frame as hitconfirm', h1.anims === 1 && h1.op === 1 && !/is-head|is-kill/.test(h1.cls), JSON.stringify(h1));
  check(g, 'head: yellow; tag: longer, heavier, with a ring - another shape, not only another colour', /is-head/.test(h2.cls) && h2.c !== h1.c && /is-kill/.test(h3.cls) && h3.ring === 1 && h3.c !== h2.c && h3.len >= h1.len * 1.8 && h3.thick >= h1.thick * 2, JSON.stringify([h2, h3]));
  // the real world: three pulls at nobody say why. Right after the camera has shown somebody it is not "nobody"; when that one is out it says so; a hit that is confirmed a moment later takes the words
  // back. "Too dark" only when it is true: nobody has been found in the dark for a while, or the picture is black (pose.blind). While friends are found in the dark, a pull at nobody is just that.
  const pulls = (o = {}) => ev(async ({ ago = null, dark = false, blind = false, late = false, out = false, ground = false }) => {
    const D = window.__demo, G = D.G, was = [G.world, G.set.hit, G.pose], foes = [...G.players.values()].map((p) => [p, p.bot, p.foe, p.alive, p.diedAt, p.away]), tick = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const p2 = G.players.get('p2'), found = ago === null ? null : { at: G.now - ago, yaw: 0, pitch: 0, hw: 4, hh: 20, m: 5, part: 0, away: 5, id: 3 };
    G.world = 'ar'; G.set.hit = 'both'; G.pose = { ...G.pose, seen: blind ? null : false, dark, blind, found }; for (const p of G.players.values()) if (!p.isMe && p.id !== G.meId) { p.bot = 0; p.foe = true; }
    if (out) for (const p of G.players.values()) { if (p !== p2 && !p.isMe && p.id !== G.meId) p.away = true; } if (out) { p2.alive = false; p2.diedAt = G.now - 2; const o = [...G.players.values()].find((p) => p !== p2 && !p.isMe && p.id !== G.meId); o.bot = 0; o.away = false; o.alive = true; o.x = o.rx = G.self.x + 60; o.z = o.rz = G.self.z; p2.x = p2.rx = G.self.x; p2.z = p2.rz = G.self.z - 5; p2.acc = o.acc = 4; G.pose.fix = { acc: 4 }; G.pose.anchor = false; G.pose.heading = 0; G.pose.ok = true; }
    if (ground) D.bus.emit('toast', { text: 'It is dark here.', kind: 'info', ground: true });
    await tick(); for (let i = 0; i < 3; i++) D.bus.emit('shot', { mine: true, by: 'me', pellet: 0, hit: null }); if (late) { await tick(); D.bus.emit('hitconfirm', { to: 'p2', zone: 'body', dmg: 10, kill: false, head: false }); } await tick();
    const n = document.querySelector('#hud .h-prompt'), said = n.classList.contains('is-on') ? n.textContent.trim() : ''; [G.world, G.set.hit, G.pose] = was; for (const [p, b, f, a, d, w] of foes) { p.bot = b; p.foe = f; p.alive = a; p.diedAt = d; p.away = w; } G.now += 40; await tick(); return said;
  }, o);
  const NOBODY = 'No player in your sights', KEEP = 'Keep the dot on them', DARK = 'Too dark to see players. Play near a lamp.';
  const start = async () => { await step(page, 'countdown'); await step(page, 'play'); await ev(() => { const d = window.__demo; d.state.tickers.length = 0; d.G.now += 4; }); await frames(page, 2); };
  await start(); const early = await pulls({ dark: true }); await start(); const black = await pulls({ dark: true, blind: true });
  check(g, 'the first seconds of a dark match: "nobody", not "too dark", unless the picture is black', early === NOBODY && black === DARK, JSON.stringify([early, black]));
  const said = [await pulls(), await pulls({ ago: 9 }), await pulls({ ago: 1 }), await pulls({ ago: 1, dark: true }), await pulls({ late: true })], dim = [await pulls({ dark: true }), await pulls({ ago: 9, dark: true }), await pulls({ dark: true, blind: true }), await pulls({ ago: 30, dark: true })];
  check(g, 'three pulls at nobody say why nothing happens, and what to do when somebody was there a moment ago', JSON.stringify(said) === JSON.stringify([NOBODY, NOBODY, KEEP, KEEP, '']), JSON.stringify(said));
  check(g, 'too dark is said when nobody can be found, not while friends are being found in the dark', JSON.stringify(dim) === JSON.stringify([DARK, NOBODY, DARK, DARK]), JSON.stringify(dim));
  const gone = await pulls({ ago: 1, out: true }), wait = await pulls({ dark: true, ground: true });
  check(g, 'beside the dot stands somebody who is out: it says so, not "keep the dot on them"', / is out$/.test(gone), gone);
  // somebody who is none of us (dress.js) is no player: nobody is told to keep the dot on them, the ring round the dot is that of an empty sight, and shooting at them says why nothing happens
  const none = async (odd) => { await ev((odd) => { const d = window.__demo, at = d.G.now; d.G.pose.others = [{ id: 3, at, yaw: 0, away: 5, m: 5, part: 0, miss: 0 }]; d.nameOf(d.G.pose.others[0]).odd = odd; }, odd); const ring = await ev(async () => { const d = window.__demo, { G } = d, was = [G.world, G.pose, G.self.target], box = { at: G.now, yaw: 0, pitch: 0, hw: 4, hh: 20, m: 5, part: 0, away: 5, id: 3, x0: 0.4, x1: 0.6, y0: 0.2, y1: 0.8 }; G.world = 'ar'; G.self.target = null; G.pose = { ...G.pose, seen: true, box, found: box, blind: false, dark: false }; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); const on = !!document.querySelector('#hud .is-seen'); [G.world, G.pose, G.self.target] = was; return on; }); return [await pulls({ ago: 1 }), ring]; };
  const some = [await none(false), await none(true)]; check(g, 'somebody who is none of us is no player for the words and the ring under the dot', JSON.stringify(some) === JSON.stringify([[KEEP, true], [NOBODY, false]]), JSON.stringify(some)); await ev(() => { const d = window.__demo; d.nameOf({ id: 3, at: -5, yaw: 0, away: 5, m: 5, part: 0, miss: 0 }).odd = false; d.G.pose.others = []; });
  const by = await ev(() => { const d = window.__demo, { G, bus, Lock, View } = d, p2 = G.players.get('p2'), el = document.getElementById('hudPrompt'), was = [G.world, G.set.hit, G.pose], say = (x, wait = 40, pulls = 4) => { G.now += wait; G.world = 'ar'; G.set.hit = 'both'; const body = { x, y: 100, w: 70, h: 200 }; G.pose = { ...G.pose, seen: true, box: { x, y: 110, w: 60, h: 180, m: 5, part: 0, away: 5, id: 7, yaw: 0, body } }; p2.alive = false; p2.hp = 0; p2.diedAt = G.now - 3; Lock.id = Lock.out = 'p2'; Lock.k = 1; for (let i = 0; i < pulls; i++) { G.now += 0.3; bus.emit('shot', { by: G.meId, mine: true, pellet: 0, w: 'pulse', hit: null }); } G.now += 0.05; d.Hud.update(0.016, G.now); return el.classList.contains('is-on') ? el.textContent.trim() : ''; };
    const r = [say(View.w / 2 - 35), say(20), say(View.w / 2 - 35), say(20, 0.1, 1)]; Lock.id = Lock.out = null; Lock.k = 0; G.now += 5; p2.alive = true; p2.hp = 100; [G.world, G.set.hit, G.pose] = was; return r; });
  check(g, 'the camera still has somebody who is out, and I have swung past them: nobody under the dot is called out', / is out$/.test(by[0]) && by[1] === '' && by[2] === by[0] && by[3] === '', JSON.stringify(by));
  // somebody at arm's length (Lock.near, SPEC 13.10): one line, before every other one; the trigger is free and the name beside the dot makes room
  const close = await ev(() => { const d = window.__demo, { G, Lock, View } = d, s = G.self, el = document.getElementById('hudPrompt'), n = s.ammo[s.weapon], was = [G.world, s.target], see = (on) => { Lock.near = on; G.now += 0.02; d.Hud.update(0.016, G.now); return el.classList.contains('is-on') ? el.textContent.trim() : ''; }; G.now += 30; G.world = 'ar'; s.ammo[s.weapon] = 0; s.target = { id: 'p2', dist: 1, zone: 'body' };
    const r = { empty: see(false), near: see(true), name: document.getElementById('hudTarget').classList.contains('is-on'), fire: getComputedStyle(document.querySelector('[data-act="fire"]')).pointerEvents }, b = d.rectOf(el); r.mid = Math.abs(b.x + b.w / 2 - View.w / 2) < 3; r.y = [b.y / View.h, (b.y + b.h) / View.h]; s.ammo[s.weapon] = n; r.after = see(false); [G.world, s.target] = was; return r; });
  check(g, "somebody at arm's length: one line under the dot, before Reload, no name beside it, the trigger free; then it is gone", /Reload$/.test(close.empty) && close.near === 'Too close. Step back.' && !close.name && close.fire !== 'none' && close.mid && close.y[0] > 0.52 && close.y[1] < 0.8 && close.after === '', JSON.stringify(close));
  const next = await pulls({ ago: 1, out: true, late: true }); check(g, '... and a hit on somebody else a moment later takes that back', next === '', next);
  check(g, 'the line about the ground goes first: no second line about the dark beside it', wait === '', wait);
  // the real room asks for a look at the floor: the same place under the dot, and every other line first. What the player can read is told to the room (Room.read)
  await step(page, 'floor'); await frames(page, 2);
  const floor = (o = {}) => ev(async (w) => {
    const D = window.__demo, { G, bus, ctx } = D, s = G.self, R = ctx.mods.Room, n = document.getElementById('hudPrompt'), tick = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const was = { target: s.target, ammo: s.ammo[s.weapon], ask: R.ask, alive: s.alive, paused: G.paused }; G.world = 'ar'; G.now += 12; await tick(); let first = false; for (let i = 0; i < 80 && !(first = n.classList.contains('is-on') && n.dataset.k === 'floor'); i++) { await new Promise((q) => setTimeout(q, 50)); await tick(); }      // the line is there first, or a word of the last question would hide it and nothing would be asked
    if (w.target) s.target = w.target; if (w.ammo !== undefined) s.ammo[s.weapon] = w.ammo; if (w.no) R.ask = null; if (w.dead) { s.alive = false; s.respawnAt = G.now + 3; } if (w.pause) G.paused = true; const hit = G.set.hit; if (w.gps) G.set.hit = 'gps'; if (w.shot) bus.emit('shot', { mine: true, by: 'me', pellet: 0, hit: w.bot ? { kind: 'player', id: 'p2', zone: 'body', p: [0, 1, -5], n: [0, 0, 1] } : null }); G.set.hit = hit; if (w.say) bus.emit('say', { line: 'lead_taken', text: 'You took the lead' });
    if (w.hurt) bus.emit('damage', { to: 'me', by: 'p0', amt: 12, src: 'pulse', zone: 'body', hp: 80, absorbed: 0, me: true, mine: false, fromYaw: 90 }); if (w.note) bus.emit('toast', { text: 'It is dark here.', kind: 'info', ground: true });
    await tick(); const on = n.classList.contains('is-on'), r = D.rectOf(n), ring = n.querySelector('.rc-ring'), out = { first, text: on ? n.textContent.trim() : '', read: R.on, k: n.dataset.k, ring: !!ring && ring.getClientRects().length > 0, x: Math.round(r.x + r.w / 2), y: Math.round(r.y), W: D.View.w, H: D.View.h };
    s.target = was.target; s.ammo[s.weapon] = was.ammo; R.ask = was.ask; G.paused = was.paused; if (w.dead) { s.alive = true; bus.emit('spawn', { me: true, id: G.meId }); } G.now += 4; await tick(); return out;
  }, o);
  const FLOOR = 'Point at the floor and turn slowly'; let fl = await floor(); check(g, 'the room asks for a look at the floor: one line with a ring under the dot, and the room hears that it is read', fl.text === FLOOR && fl.read === true && fl.ring && Math.abs(fl.x - fl.W / 2) < 3 && fl.y > fl.H / 2 + 22 && fl.y < fl.H * 0.72, JSON.stringify(fl));
  const other = { target: { target: { id: 'p2', dist: 9, zone: 'body' } }, empty: { ammo: 0 }, low: { ammo: 2 }, out: { dead: 1 }, paused: { pause: 1 }, shooting: { shot: 1 }, 'shooting without the camera check': { shot: 1, gps: 1 }, 'shooting at a bot': { shot: 1, bot: 1 }, hurt: { hurt: 1 }, said: { say: 1 }, note: { note: 1 }, nobody: { no: 1 } }, bad = []; for (const k in other) { const q = await floor(other[k]); if (!q.first || q.text === FLOOR || q.read === true) bad.push(k + ' ' + JSON.stringify(q)); }
  check(g, 'whatever decides the fight goes first: somebody in the sights, the magazine, shooting, being hit, a word of the match, a note, being out, a pause', bad.length === 0, bad.join(' | ')); await sleep(2600);
  const fight = await ev(async () => {      // somebody who fights: a shot or a hit every two seconds, somebody in the sights in between. Then a quiet moment
    const D = window.__demo, { G, bus, ctx } = D, s = G.self, R = ctx.mods.Room, n = document.getElementById('hudPrompt'), was = [s.target, R.ask], tick = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))), on = () => n.classList.contains('is-on') && n.dataset.k === 'floor';
    G.world = 'ar'; R.ask = { part: 0.2 }; s.target = null; G.now += 12; let seen = 0, runs = 0, last = false; const go = async (secs, f) => { for (let t = 0; t < secs; t += 0.2) { if (f) f(t); G.now += 0.2; await tick(); const o = on(); if (o) seen += 0.2; if (o && !last) runs++; last = o; } };
    bus.emit('shot', { mine: true, by: 'me', pellet: 0, hit: null }); await go(16, (t) => { const k = Math.round(t / 0.2) % 30; s.target = k > 10 && k < 13 ? { id: 'p2', dist: 9, zone: 'body' } : null; if (k === 0) bus.emit('shot', { mine: true, by: 'me', pellet: 0, hit: null }); if (k === 21) bus.emit('damage', { to: 'me', by: 'p0', amt: 1, src: 'pulse', zone: 'body', hp: 80, absorbed: 0, me: true, mine: false, fromYaw: 90 }); });
    const fought = { seen: +seen.toFixed(1), runs }; seen = runs = 0; s.target = null; await go(6); const calm = { seen: +seen.toFixed(1), runs }; [s.target, R.ask] = was; return { fought, calm };
  });
  check(g, 'the floor line does not flicker for somebody who fights, and comes when it is quiet and stays', fight.fought.seen === 0 && fight.calm.runs === 1 && fight.calm.seen >= 2, JSON.stringify(fight));
  fl = await floor(); check(g, '... and when it is quiet again the line is back', fl.text === FLOOR && fl.read === true, JSON.stringify(fl)); await step(page, 'play');
  // damage direction arcs
  await ev(() => { const D = window.__demo, s = D.G.self; D.bus.emit('damage', { to: 'me', by: 'p0', amt: 30, src: 'pulse', zone: 'body', hp: 60, absorbed: 0, me: true, mine: false, fromYaw: s.yaw + 90 }); });
  await frames(page);
  r = await ev(() => Array.from(document.querySelectorAll('#hudArcs .h-arc:not(.is-warn)')).filter((n) => +n.style.opacity > 0.4).map((n) => n.style.transform));
  const turn = (t) => +((t.match(/rotate\((-?\d+)deg\)/) || [])[1]);
  check(g, 'damage arc points at the shooter (90 deg to my right)', r.length === 1 && turn(r[0]) === 90, JSON.stringify(r));
  const spot = (off) => ev(async (off) => { const D = window.__demo, s = D.G.self; D.state.tickers.length = 0; D.G.now += 3; await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); D.bus.emit('damage', { to: 'me', by: 'p0', amt: 30, src: 'pulse', zone: 'body', hp: 60, absorbed: 0, me: true, mine: false, fromYaw: s.yaw + off }); await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); const n = [...document.querySelectorAll('#hudArcs .h-arc:not(.is-warn)')].find((a) => +a.style.opacity > 0), b = n.querySelector('path').getBoundingClientRect(), h = document.getElementById('hud').getBoundingClientRect(), f = document.querySelector('#hud [data-act="fire"]'), q = f && f.getBoundingClientRect(); return { x: (b.left + b.width / 2 - h.left) / h.width, y: (b.top + b.height / 2 - h.top) / h.height, in: b.left >= h.left - 2 && b.right <= h.right + 2 && b.top >= h.top - 2 && b.bottom <= h.bottom + 2, op: +n.style.opacity, fire: !!q && b.right > q.left && b.left < q.right && b.bottom > q.top && b.top < q.bottom }; }, off);
  const round = [await spot(0), await spot(-90), await spot(90), await spot(120), await spot(-135)];
  check(g, 'the arcs stand along the rim of the glass: the one from the front at the very top and as strong as one from the side, none on Fire', round.every((q) => q.in && !q.fire && q.op === round[1].op && q.op >= 0.9) && round[0].y < 0.07 && Math.abs(round[0].x - 0.5) < 0.01 && round[1].x < 0.3 && round[2].x > 0.9 && round[3].x > 0.9 && round[4].x < 0.35 && round[4].y > 0.75, JSON.stringify(round));
  await ev(() => { const D = window.__demo, s = D.G.self; D.G.now += 3; D.bus.emit('damage', { to: 'me', by: 'p0', amt: 30, src: 'pulse', zone: 'body', hp: 60, absorbed: 0, me: true, mine: false, fromYaw: s.yaw + 90 }); }); await frames(page);
  await ev(() => { const D = window.__demo, s = D.G.self; for (let i = 0; i < 9; i++) D.bus.emit('damage', { to: 'me', by: 'p' + (i % 6), amt: 12, me: true, mine: false, fromYaw: s.yaw + i * 40 }); });
  await frames(page);
  r = await ev(() => Array.from(document.querySelectorAll('#hudArcs .h-arc:not(.is-warn)')).filter((n) => +n.style.opacity > 0).length);
  check(g, 'hits from everywhere at once: two arcs at most, the newest', r === 2, String(r));       // until 27 December six: a ring of red that points nowhere
  await step(page, 'play'); await ev(() => { const D = window.__demo, s = D.G.self; D.state.tickers.length = 0; for (let i = 0; i < 5; i++) D.bus.emit('damage', { to: 'me', by: 'p1', amt: 12, me: true, mine: false, fromYaw: s.yaw + 80 + i * 9 }); }); await frames(page);
  r = await ev(() => Array.from(document.querySelectorAll('#hudArcs .h-arc:not(.is-warn)')).filter((n) => +n.style.opacity > 0).map((n) => n.style.transform));
  check(g, 'one shooter, five hits: one arc, and it follows them', r.length === 1 && turn(r[0]) === 116, r.join());
  // blind
  await ev(() => { const D = window.__demo; D.G.self.blindUntil = D.G.now + 2; D.bus.emit('blind', { id: 'me', dur: 2, me: true }); });
  const b0 = (await q('#hudBlind')).op; await sleep(1500); await frames(page); const b1 = (await q('#hudBlind')).op; await sleep(800); await frames(page); const b2 = (await q('#hudBlind')).op;
  check(g, 'blind: white-out at once, then fades to nothing', b0 === 1 && b1 > 0 && b1 < 1 && b2 === 0, [b0, b1, b2].join(' -> '));
  await page.emulateMedia({ reducedMotion: 'reduce' });         // people who are sensitive to flashes: it hides as much, but comes up slowly and grey
  await ev(() => { const D = window.__demo; D.G.self.blindUntil = D.G.now + 2; D.bus.emit('blind', { id: 'me', dur: 2, me: true }); });
  const soft0 = (await q('#hudBlind')).op; await sleep(500); await frames(page); const soft1 = (await q('#hudBlind')).op, grey = await ev(() => window.getComputedStyle(document.getElementById('hudBlind')).backgroundColor);
  check(g, 'blind with reduced motion: grey, and not at once', soft0 === 0 && soft1 === 1 && grey === 'rgb(90, 94, 91)', [soft0, soft1, grey].join(' -> '));
  r = await ev(() => new Promise((res) => { const D = window.__demo, el = document.getElementById('hudBlind'), s = D.G.self; s.blindUntil = Math.max(s.blindUntil, D.G.now + 1.4); D.bus.emit('blind', { id: 'me', dur: 1.4, me: true }); let least = +el.style.opacity, n = 0; const f = () => { least = Math.min(least, +el.style.opacity); if (++n < 20 && D.G.now < s.blindUntil - 0.9) requestAnimationFrame(f); else res({ least, n }); }; requestAnimationFrame(f); }));
  check(g, 'blinded again while still blind: nothing of the view comes back in between', r.least === 1 && r.n > 2, JSON.stringify(r));
  // the phone's setting may change while the page is open: the hit marker follows it at once
  const moves = () => ev(() => { window.__demo.bus.emit('hitconfirm', { to: 'p1', dmg: 20 }); return document.getElementById('hud').getAnimations({ subtree: true }).some((a) => a.effect.getKeyframes().some((k) => k.transform && k.transform !== 'none')); });
  const calmHit = await moves(), after = []; await sleep(700); await page.emulateMedia({ reducedMotion: 'no-preference' }); after.push(await moves()); await sleep(700); await page.emulateMedia({ reducedMotion: 'reduce' }); after.push(await moves());
  check(g, 'the hit marker moves, or not, as the phone asks for now', !calmHit && after[0] && !after[1], [calmHit, ...after].join());
  await page.emulateMedia({ reducedMotion: null }); await sleep(1700); await frames(page);
  // feed
  await step(page, 'play');
  await ev(() => { window.__demo.kill('p3', 'me', 'longshot', true); }); await frames(page);
  r = await ev(() => Array.from(document.querySelectorAll('#hudFeed .h-kl.is-on')).map((n) => n.textContent.replace(/\s+/g, ' ').trim() + '|' + n.className.replace('h-kl is-on', '').trim() + '|' + n.querySelector('use').getAttribute('href')));
  // until 27 December three lines, my own tags and "x caught me" among them: those stand at the dot and on the out screen. A line is for what happens among the others
  check(g, 'tag feed: neither my own tag nor who caught me is in it', r.length >= 1 && r.length <= 2 && !r.some((x) => /You|Riley/.test(x)) && /#hi-nade$/.test(r[r.length - 1]), JSON.stringify(r));
  await ev(() => { const D = window.__demo; D.G.role = 'solo'; D.kill('p0', 'p1', 'longshot'); }); await frames(page);
  r = await ev(() => Array.from(document.querySelectorAll('#hudFeed .h-kl.is-on use')).map((n) => n.getAttribute('href')).join()); check(g, 'tag feed: alone against bots nothing is written in it', !/longshot/.test(r), r);
  await ev(() => { const D = window.__demo; D.G.role = 'host'; for (const p of D.G.players.values()) p.bot = 0; for (let i = 0; i < 4; i++) D.kill('p' + i, 'p' + (i + 1), 'pulse'); }); await frames(page);
  r = await ev(() => document.querySelectorAll('#hudFeed .h-kl.is-on').length); check(g, 'tag feed: two lines at most', r === 2, String(r));
  await pro(page, true); await ev(() => { const D = window.__demo; for (let i = 0; i < 4; i++) D.kill('p' + i, 'p' + (i + 1), 'pulse'); }); await frames(page, 2);
  r = await ev(() => Array.from(document.querySelectorAll('#hudFeed .h-kl.is-on')).length);
  check(g, 'pro: the tag feed keeps 4 lines (3 on the lowest stage, where the places stand under it)', r === (h >= 380 ? 4 : 3), String(r));
  await pro(page, false);
  // a default call sign is 11 characters ("Player 4821"): the feed shows it whole
  await ev(() => { const D = window.__demo; D.G.players.get('me').name = 'Player 4821'; D.G.players.get('p2').name = 'Player 4822'; D.G.players.get('p3').name = 'Player 0000'; D.kill('p2', 'p3', 'pulse', false); }); await frames(page);
  r = await ev(() => { const n = Array.from(document.querySelectorAll('#hudFeed .h-kl.is-on')).pop(); return Array.from(n.querySelectorAll('.h-nm')).map((x) => x.textContent + ':' + (x.scrollWidth > x.clientWidth + 1 ? 'cut' : 'whole')); });
  check(g, 'tag feed: an 11-character name is not cut short', r.length === 2 && r.every((x) => /^Player \d{4}:whole$/.test(x)), JSON.stringify(r));
  await ev(() => { const D = window.__demo; D.G.players.get('me').name = 'Riley'; D.G.players.get('p2').name = 'Mako'; D.G.players.get('p3').name = 'Onyx'; });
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
  check(g, 'horde: wave, drones left, my lives, wave banner', r.wave === '4' && r.left === '9' && r.lab === 'Bots' && r.lives === 2 && r.banner === 'Wave 4', JSON.stringify(r));
  r = []; for (const w of [null, { n: 0, left: 0, next: 2.4 }, { n: 1, left: 4, next: 0 }]) { await ev((v) => { const G = window.__demo.G, was = G.ents.wave; G.ents.wave = v && { ...was, ...v }; }, w); await sleep(250); r.push(await ev(() => ['hudWave', 'hudLeftLab', 'hudLeft'].map((k) => document.getElementById(k).textContent).join(' '))); }
  check(g, 'horde: it is wave 1 from the 3-2-1 on, and says when it comes', JSON.stringify(r) === JSON.stringify(['1 Next 3 s', '1 Next 3 s', '1 Bots 4']), JSON.stringify(r));
  // centre column
  await step(page, 'stress2');
  r = await q('#hudTarget'); check(g, 'target name, hp pip and distance under the crosshair', /is-on/.test(r.cls) && /RookTheUnbreakable/.test(r.text) && /128 m/.test(r.text), r.cls + ' ' + r.text);
  await step(page, 'stress2+pro');
  r = await q('#hudPrompt'); check(g, 'pro: pressing a gadget without energy explains itself', /is-on/.test(r.cls) && r.text === 'Need 7 energy', r.text);
  await step(page, 'alert', 250);
  r = await ev(() => ({ alert: document.getElementById('hudAlert').className, txt: document.querySelector('#hudAlert .h-t').textContent, m: document.querySelector('#hudAlert .h-m').textContent, arc: +document.getElementById('hudWarnArc').style.opacity,
    banner: document.querySelector('#hudBanner b').textContent + '/' + document.querySelector('#hudBanner i').textContent, bannerOn: document.getElementById('hudBanner').getAnimations().length,
    say: document.getElementById('hudSay').textContent, toast: document.getElementById('hudToast').textContent.trim(), toastOn: document.getElementById('hudToast').getAnimations().length }));
  check(g, 'grenade landing near me: alert with distance and direction', /is-on/.test(r.alert) && r.txt === 'Grenade' && r.m === '4 m' && r.arc > 0.9, JSON.stringify(r));
  r.cash = await ev(() => document.querySelector('#hudConfirm em').textContent);
  // a run of tags is said after the tag itself, never beside it (until 27 December both at once, one over the dot and one under it)
  r.after = await page.waitForFunction(() => { const on = (id) => document.getElementById(id).getAnimations().length, b = document.getElementById('hudBanner'); return on('hudBanner') && b.querySelector('b').textContent === 'Triple Tag' ? [b.querySelector('i').textContent, +(+getComputedStyle(document.getElementById('hudConfirm')).opacity > 0.1), on('hudToast')].join('/') : 0; }, null, { timeout: 5000 }).then((v) => v.jsonValue(), () => 'never');
  check(g, 'a run of tags: said when the tag has been read; the cash of a tag stands in its own line', r.after === '3 in a row/0/0' && /^\+(15|20)$/.test(r.cash), JSON.stringify(r));
  await ev(() => { const d = window.__demo; d.state.tickers.length = 0; document.getElementById('hudBanner').getAnimations().forEach((a) => a.cancel()); d.bus.emit('streak', { n: 2, label: 'Double Tag' }); }); await sleep(1700); await frames(page, 2);
  r.two = await ev(() => document.querySelector('#hudBanner b').textContent); check(g, 'two in a row is no news yet: the tag line has just said x2', r.two === 'Triple Tag', r.two);
  await step(page, 'alert', 250);
  const waited = await page.waitForFunction(() => { const n = document.getElementById('hudSay'); return n.textContent === 'You have the lead' && n.getAnimations().length === 1 && !document.getElementById('hudBanner').getAnimations().length; }, null, { timeout: 6000 }).then(() => true, () => false);
  check(g, 'one line of news at a time: the announcer waits until the banner has been read', waited, await ev(() => document.getElementById('hudSay').textContent));
  // SPEC 13.14: in the real world, between two people who are not both placed, a grenade counts only when it is thrown
  // at my own spot (within 1 m): only that one raises the alert. Each case starts from a clean scene.
  const arNade = async (o) => {
    await step(page, 'ar');
    return ev(async (c) => {
      const d = window.__demo, G = d.G, s = G.self, mine = G.players.get(G.meId);
      const by = [...G.players.values()].find((p) => p.id !== G.meId && !p.isMe && (p.foe != null ? p.foe : p.team !== mine.team));
      const was = /is-on/.test(document.getElementById('hudAlert').className);
      by.bot = c.drone ? 2 : 0; by.acc = c.theirFix ? 5 : null;
      if (!c.myFix) { G.pose.fix = null; G.pose.anchor = true; }
      d.bus.emit('gadget', { by: by.id, g: c.g || 'nade', from: [s.x + 6, 1.4, s.z], to: [s.x + c.at, 0, s.z], dur: 0.8, mine: false });
      await new Promise((res) => window.requestAnimationFrame(() => window.requestAnimationFrame(res)));
      return (was ? 'stale ' : '') + (/is-on/.test(document.getElementById('hudAlert').className) ? 'alert' : 'none');
    }, o);
  };
  r = [await arNade({ myFix: false, theirFix: false, at: 4 }), await arNade({ myFix: true, theirFix: false, at: 4 }), await arNade({ myFix: false, theirFix: true, at: 4 }), await arNade({ myFix: false, theirFix: false, at: 4, g: 'strike' })];
  check(g, 'real world, two people not both placed: a grenade or airstrike 4 m from my spot cannot hurt me and raises no alert', r.join() === 'none,none,none,none', r.join());
  r = [await arNade({ myFix: false, theirFix: false, at: 0.6 }), await arNade({ myFix: true, theirFix: true, at: 4 }), await arNade({ myFix: false, theirFix: false, drone: true, at: 4 })];
  check(g, '...one thrown at my own spot does, and so does any grenade between two placed people or from a drone', r.join() === 'alert,alert,alert', r.join());
  await step(page, 'alert+pro', 250);
  let seenToasts = '';
  for (let i = 0; i < 16 && !/\+2\s*Energy · Tag/.test(seenToasts); i++) { seenToasts += ' | ' + await ev(() => (document.getElementById('hudToast').getAnimations().length ? document.getElementById('hudToast').textContent.trim() : '')); await sleep(250); }
  check(g, 'pro: energy toast', /\+2\s*Energy · Tag/.test(seenToasts), seenToasts);
  // scope, respawn, countdown
  await step(page, 'scope');
  r = await ev(() => ({ cls: document.getElementById('hud').className, cross: document.getElementById('hudCross').className, op: +document.getElementById('hudScope').style.opacity, m: document.getElementById('hudScopeM').textContent, x: document.getElementById('hudScopeX').textContent }));
  check(g, 'scope overlay at full ADS, crosshair hidden, range readout', /scoped/.test(r.cls) && /is-off/.test(r.cross) && r.op === 1 && r.m === '46 m' && r.x === '3.2x', JSON.stringify(r));
  {
    // an open scope steps aside for the pause menu, a sheet over the match and the second-chance card, as the rest of the screen does
    const lies = () => ev(() => getComputedStyle(document.getElementById('hudScope')).visibility === 'visible' && +getComputedStyle(document.getElementById('hudScope')).opacity > 0), over = { before: await lies() };
    for (const [name, put] of [['the pause menu', (on) => { window.__demo.G.paused = on; }], ['a sheet', (on) => { document.getElementById('hud').parentElement.classList.toggle('sheet', on); }], ['the second chance', (on) => { window.__demo.G.chance = on ? { secs: 8, cost: 150, how: null, adUsed: false } : null; }]]) {
      await ev(put, true); await frames(page, 3); const on = await lies(); await ev(put, false); await frames(page, 3); over[name] = [on, await lies()];
    }
    check(g, 'a menu over the match while I look through a scope: the scope does not lie on it, and is there again after it', over.before === true && Object.values(over).slice(1).every((v) => v[0] === false && v[1] === true), JSON.stringify(over));
  }
  {
    // 14.6: a picture of its own for each scope, drawn once and then only moved; the second step; the bolt drops it
    const look = () => ev(() => { const h = document.getElementById('hud'), d = window.__demo, L = document.getElementById('hudLines'), T = document.getElementById('hudTube'), sum = (cv) => { const p = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data; let a = 0; for (let i = 3; i < p.length; i += 4) if (p[i]) a = (a * 31 + p[i] + p[i - 1] * 3 + i) % 1000003; return a; };
      const r = d.rectOf(L), st = document.querySelector('.h-steps'), mid = T.getContext('2d').getImageData(T.width >> 1, T.height >> 1, 1, 1).data, edge = T.getContext('2d').getImageData(2, 2, 1, 1).data;
      return { on: h.classList.contains('scoped'), sum: sum(L), x: document.getElementById('hudScopeX').textContent, steps: d.shown(st), two: st.classList.contains('is-2'), dx: r.x + r.w / 2 - d.View.w / 2, dy: r.y + r.h / 2 - d.View.h / 2, glass: r.h / d.View.h, clear: mid[3], dark: edge[3], tube: T.style.transform }; });
    const got = {};
    for (const sc of ['longshot', 'longshot2', 'skylark', 'cadence', 'cadence2', 'meridian']) { await step(page, sc); got[sc] = await look(); }
    const L = Object.values(got);
    check(g, 'scopes: four pictures of their own, clear in the middle, dark around, on the exact middle', new Set([got.longshot.sum, got.skylark.sum, got.cadence.sum, got.meridian.sum]).size === 4 && L.every((o) => o.on && Math.abs(o.dx) < 0.01 && Math.abs(o.dy) < 0.01 && o.clear === 0 && o.dark === 255 && o.glass > 0.8 && o.glass < 1), JSON.stringify(got));
    check(g, 'scopes: the magnification comes from the picture now, two dots tell the step where there are two', got.longshot.x === '3.2x' && got.longshot2.x === '7.0x' && got.cadence2.x === '6.0x' && got.meridian.x === '2.4x' && !got.longshot.two && got.longshot2.two && got.longshot.steps && !got.meridian.steps, JSON.stringify(L.map((o) => [o.x, o.steps, o.two])));
    await step(page, 'longshot');
    const sway = await ev(() => new Promise((res) => { const D = window.__demo, T = document.getElementById('hudTube'), get = T.getContext.bind(T); let draws = 0, i = 0, far = 0; T.getContext = (...a) => { draws++; return get(...a); };
      const f = () => { D.G.self.yaw = (D.G.self.yaw + 0.8) % 360; const m = /translate\((-?\d+)px/.exec(T.style.transform); if (m) far = Math.max(far, Math.abs(+m[1])); if (++i < 25) requestAnimationFrame(f); else { delete T.getContext; res({ draws, far, lines: document.getElementById('hudLines').style.transform, h: D.View.h }); } }; f(); }));
    await sleep(900); const rest = await ev(() => document.getElementById('hudTube').style.transform);
    check(g, 'scopes: the tube trails a turning hand a little and settles; the lines never move and nothing is drawn again', sway.draws === 0 && sway.far >= 2 && sway.far <= sway.h * 0.03 && sway.lines === '' && rest === 'translate(0px, 0px)', JSON.stringify(sway) + ' ' + rest);
    await ev(() => { const s = window.__demo.G.self; s.adsOn = false; }); await sleep(350); await frames(page);
    check(g, 'scopes: lowered (or dropped for the bolt) the crosshair is back', !(await look()).on && !/is-off/.test((await q('#hudCross')).cls));
    // the blade (14.4): the rings say what they do, nothing to count or to reload
    await step(page, 'blade'); await sleep(200);
    const bl = await ev(() => { const o = (s) => +getComputedStyle(document.querySelector(s)).opacity, v = (s) => getComputedStyle(document.querySelector(s)).visibility; return { fire: document.querySelector('.h-fire .h-wd').textContent, ads: document.querySelector('.h-ads .h-wd').textContent, reload: o('.h-reload'), mag: v('.h-mag'), ticks: v('.h-tks'), prompt: document.getElementById('hudPrompt').classList.contains('is-on'), need: document.querySelector('.h-reload').classList.contains('is-need'), in: document.querySelector('[data-act="slot:2"]').classList.contains('is-in') }; });
    check(g, 'blade in hand: Fire says Swing, Scope says Heavy, no ammo number, Reload steps back, no "Reload" prompt', bl.fire === 'Swing' && bl.ads === 'Heavy' && bl.reload < 0.4 && bl.mag === 'hidden' && bl.ticks === 'hidden' && !bl.prompt && !bl.need && bl.in, JSON.stringify(bl));
    const mode = async (sc) => { await step(page, sc); return ev(() => { const m = document.querySelector('#hudAmmo .h-md'); return window.__demo.shown(m) ? m.querySelector('use').getAttribute('href') : ''; }); };
    const md = [await mode('auto100'), await mode('burst'), await mode('longshot'), await mode('auto100+pro')];
    check(g, 'the simple screen counts, the pro screen says automatic or burst too', md.join() === ',,,#hi-auto', md.join());
    await step(page, 'burst');
    check(g, 'low at a fifth of the magazine; an empty other blaster shows a red 0', /is-low/.test((await q('#hudAmmo')).cls) && await ev(() => { const n = document.querySelector('[data-act="slot:1"]'); return n.classList.contains('is-dry') && n.querySelector('span').textContent === '0'; }));
    await step(page, 'scope');
  }
  await sleep(400); await frames(page);
  r = await ev(() => { const o = (s) => +(+getComputedStyle(document.querySelector(s)).opacity).toFixed(2); return { aiming: document.getElementById('hud').classList.contains('aiming'), clock: o('#hud .h-top') * o('#hud .h-mid'), news: Array.from(document.querySelectorAll('#hud .h-side')).map((n) => +getComputedStyle(n).opacity), radar: o('#hudRadar'), sys: o('#hud .h-sys'), vit: o('#hudVitals'), feed: o('#hudFeed'), chips: o('#hudChips'),
    fire: o('[data-act="fire"]'), reload: o('[data-act="reload"]'), nade: o('[data-act="g:nade"]'), ammo: o('#hudAmmo'), scope: o('[data-act="ads"]'), dash: o('#hudDash') }; });
  check(g, 'scope up: health, the clock, the ammo read-out and the Scope ring stay; score, kill lines, chips and radar step back to three quarters, the buttons to about 30%', r.aiming && ['vit', 'clock', 'ammo', 'dash', 'scope'].every((k) => r[k] === 1) && [...r.news, r.feed, r.chips, r.radar].every((v) => Math.abs(v - 0.75) <= 0.05) && ['sys', 'fire', 'reload', 'nade'].every((k) => Math.abs(r[k] - 0.3) <= 0.05), JSON.stringify(r));
  await step(page, 'respawn');
  r = await ev(() => ({ shown: window.__demo.shown(document.getElementById('hudRespawn')), by: document.getElementById('hudRsBy').textContent, how: document.getElementById('hudRsHow').textContent, n: +document.getElementById('hudRsN').textContent,
    head: document.getElementById('hudRespawn').className, hp: document.getElementById('hudHp').textContent, cross: document.getElementById('hudCross').className,
    lab: document.getElementById('hudRsInLab').textContent, out: window.__demo.shown(document.querySelector('#hudRespawn .h-out')), title: document.getElementById('hudRsOut').textContent, words: ['hudRsLab', 'hudRsBy', 'hudRsHow'].map((id) => parseFloat(getComputedStyle(document.getElementById(id)).fontSize)), big: parseFloat(getComputedStyle(document.getElementById('hudRsOut')).fontSize), digit: parseFloat(getComputedStyle(document.getElementById('hudRsN')).fontSize), bar: window.__demo.shown(document.querySelector('#hudRespawn .h-bar')) }));
  check(g, 'out: the words, who, with what, countdown', r.shown && r.by === 'Kestrel' && r.how === 'Longshot' && r.n >= 1 && r.n <= 4 && /is-head/.test(r.head) && r.hp === '0' && /is-off/.test(r.cross)
    && r.lab === 'Back in' && r.out && r.title === 'You are out' && r.big >= 38 && r.digit >= 60 && r.words.every((n) => n >= 16) && r.bar && !/is-one|is-dock/.test(r.head), JSON.stringify(r));
  // with friends in the real world: first the time to walk apart
  await step(page, 'walk+ar');
  r = await ev(() => { const D = window.__demo, E = (id) => document.getElementById(id), px = (e) => parseFloat(getComputedStyle(e).fontSize), B = E('hudBrief'), all = [...document.querySelectorAll('#hud button, #hud b, #hud span, #hud em')].filter((e) => D.shown(e) && (e.textContent.trim() || e.dataset.act) && !B.contains(e)).map((e) => e.dataset.act || e.textContent.trim()); return { text: [...B.children].map((e) => e.textContent), px: [...B.children].map(px), plate: getComputedStyle(B).backgroundColor, all, low: D.rectOf(B).y + D.rectOf(B).h, H: D.View.h }; });
  check(g, 'time to walk apart: one large line with the seconds, one small one, and nothing else but the pause button on a clear picture', r.text.join('|') === 'Walk apart|Look up. Three big steps or more.|8' && r.px[0] >= 34 && r.px[2] >= 34 && r.px[1] >= 16 && /, 0\)$/.test(r.plate) && r.all.every((a) => a === 'pause') && r.low < r.H * 0.3, JSON.stringify(r));
  await ev(() => { const G = window.__demo.G; G.set.space = 'yard'; G.clock.countdown = 13.5; }); await frames(page, 3); r = await ev(() => document.getElementById('hudBrief').textContent); check(g, 'out of doors: spread out', /Look up\. Spread out\./.test(r) && /14/.test(r), r);
  // the clock stands for a phone that is still loading: the small line says for whose
  for (const [who, want] of [[(G) => [[...G.players.values()].find((p) => p.name === 'Kestrel').id], "Getting Kestrel's phone ready"], [(G) => [G.meId], 'Getting your phone ready'], [() => ['a', 'b'], 'Getting 2 phones ready']]) { await ev((f) => { const G = window.__demo.G; G.clock.countdown = 3.9; G.clock.wait = (0, eval)(f)(G); }, who.toString()); await frames(page, 3); r = await ev(() => document.getElementById('hudBrief').textContent); check(g, 'the clock stands: ' + want, r.includes(want), r); }
  await ev(() => { window.__demo.G.clock.wait = null; }); await frames(page, 3); r = await ev(() => document.getElementById('hudBrief').textContent); check(g, '... and goes on', /Spread out/.test(r), r);
  await step(page, 'play+ar'); await ev(() => { const D = window.__demo; D.G.pose.vision = 'loading'; D.bus.emit('notyet', {}); }); await frames(page, 4); const learn = () => ev(() => { const e = document.querySelector('.h-prompt'); return e.classList.contains('is-on') ? e.textContent.trim() : ''; }); r = await learn(); check(g, 'a pull while the finder of people loads: one line says why nothing happens', r === 'One moment, your phone learns to see people.', r); await ev(() => { window.__demo.G.pose.vision = 'on'; }); await frames(page, 4); r = await learn(); check(g, '... gone the moment it is there', r === '', r);
  await step(page, 'countdown');
  r = await ev(() => ({ n: document.querySelector('#hudCount b').textContent, brief: document.getElementById('hudBrief').textContent, solid: +(getComputedStyle(document.getElementById('hudBrief')).backgroundColor.split(',')[3] || '1)').slice(0, -1), cd: document.getElementById('hud').className }));
  check(g, 'countdown: the mode card is nearly solid: no name plate of a friend standing there reads through it', r.solid >= 0.88, JSON.stringify(r));
  check(g, 'countdown: 3-2-1 digit and the mode card', r.n === '3' && /Team battle/i.test(r.brief) && /You are Ember/.test(r.brief) && /\bcd\b/.test(r.cd), JSON.stringify(r));
  for (const [s, id, want] of [['duelcount', 'hudBrief', /^You against Pink FrogOne life each\.$/], ['duel', 'hudScore', /You1.*1Pink Frog/]]) { await step(page, s); await frames(page, 3); const got = await ev((i) => [document.getElementById(i), ...document.querySelectorAll('#hudT1Name, #hudT2Name')].map((e) => e.textContent.replace(/\s+/g, ' ')), id); check(g, s + ': two friends read each other\'s name and no team', !/Ember|Frost|Them|[Tt]eam/.test(got.join()) && (s === 'duelcount' ? want.test(got[0]) : got[1] === 'You' && got[2] === 'Pink Frog'), JSON.stringify(got)); }
  await step(page, 'countdown');
  // the line of the floor look (src/ui/realcover.js) stands in the 3-2-1 too: not on the number, not on a word of the HUD; and nobody's name before "Go"
  r = await ev(async () => {
    const D = window.__demo, { G } = D, T = document.getElementById('toasts'), n = document.createElement('div'), on = (a, b) => Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 0 && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 0, box = (e) => { const g = document.createRange(); g.selectNodeContents(e); const q = g.getBoundingClientRect(); return { x: q.x, y: q.y, w: q.width, h: q.height }; };
    n.className = 'rc-ask'; n.innerHTML = '<span class="rc-ring"></span><span>Point at the floor and turn slowly</span>'; T.append(n); const foe = [...G.players.values()].find((p) => p.bot), was = G.self.target; G.self.target = { id: foe.id, dist: 3, zone: 'body' }; await new Promise((q) => setTimeout(q, 350));
    const line = D.rectOf(n), num = box(document.querySelector('#hudCount b')), plate = document.querySelector('.h-target').classList.contains('is-on'), hit = []; for (const e of document.querySelectorAll('#hud b, #hud span, #hud em, #hud button')) if (D.shown(e) && !e.closest('#hudCount') && e.textContent.trim() && on(line, D.rectOf(e))) hit.push(e.className + ' ' + e.textContent.trim());
    n.remove(); G.self.target = was; return { line: [line.y, line.y + line.h].map(Math.round), num: [num.y, num.y + num.h].map(Math.round), on: on(line, num), plate, hit, H: D.View.h };
  });
  check(g, 'the floor line in the 3-2-1 is under the number and on nothing else', !r.on && r.line[0] >= r.num[1] && r.line[1] < r.H * 0.86 && r.hit.length === 0, JSON.stringify(r)); check(g, 'no name of anybody in the sights before "Go"', r.plate === false, JSON.stringify(r));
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
  const chips = () => ev(() => Array.from(document.querySelectorAll('#hudChips .h-chip.is-on')).map((n) => n.textContent.trim()).join('|'));
  await step(page, 'play'); await sleep(280);
  r = await chips();
  check(g, 'status chips: the simple screen keeps quiet when all is well', r === '', r);
  await ev(() => { window.__demo.G.net.status = 'reconnecting'; }); await sleep(320);
  r = await chips(); check(g, 'status chips: a lost link is said once, by the line beside the health (screens.js)', r === '', r);
  await step(page, 'play+pro'); await sleep(280);
  r = await chips();
  check(g, 'pro: status chips: drones and aim assist', /Bots/.test(r) && /assist/i.test(r), r);
  await step(page, 'ar'); await sleep(280);
  r = await chips();
  check(g, 'status chips in AR: quiet while the fix is good', r === '', r);
  await ev(() => { const G = window.__demo.G; G.phase = 'countdown'; G.pose.vision = 'failed'; }); await sleep(320);
  const told = [await chips()]; await ev(() => { window.__demo.G.phase = 'play'; }); await sleep(320); told.push(await chips()); await ev(() => { window.__demo.G.now += 7; }); await sleep(320); told.push(await chips());
  check(g, 'status chips in AR: the camera does not look for players: said in the 3-2-1 and for as long as the match lasts', told.every((t) => /^This phone can.t see people$/.test(t)), JSON.stringify(told));
  await ev(() => { window.__demo.G.pose.vision = ''; });
  await ev(() => { window.__demo.G.pose.acc = 20; }); await sleep(320);
  r = await chips(); check(g, 'status chips in AR: a poor GPS fix shows', /GPS ±20 m/.test(r), r);
  await ev(() => { window.__demo.G.players.forEach((p) => { if (!p.isMe) p.bot = p.bot || 2; }); }); await sleep(320);
  r = await chips(); check(g, 'status chips in AR: hosted, but only bots are here: where GPS puts me is nobody\'s business', r === '', r);
  await ev(() => { window.__demo.G.pose.fix = null; }); await sleep(320);
  r = await chips(); check(g, 'status chips in AR: only bots: nor is a missing fix', r === '', r);
  await step(page, 'ar+pro'); await sleep(280);
  r = await chips();
  check(g, 'pro: status chips in AR: real world and GPS accuracy', /Real world/.test(r) && /GPS ±6 m/.test(r), r);
  // sound, guards, pause, phases
  await step(page, 'play');
  r = await ev(() => { const D = window.__demo, n0 = D.taps.length; D.tapOn('reload'); const n1 = D.taps.length; D.tapOn('fire'); const n2 = D.taps.length; D.tapOn('pause'); const n3 = D.taps.length;
    const keep = D.ctx.mods.Sound; let threw = ''; D.ctx.mods.Sound = undefined; try { D.tapOn('slot:1'); } catch (e) { threw = String(e); } D.ctx.mods.Sound = { play() { throw new Error('boom'); } }; try { D.tapOn('slot:1'); } catch (e) { threw += String(e); } D.ctx.mods.Sound = keep;
    return { ids: D.taps.slice(n0).join(','), reload: n1 - n0, fire: n2 - n1, pause: n3 - n2, threw }; });
  check(g, "buttons play 'ui_tap' through ctx.mods.Sound (guarded); fire stays silent", r.reload === 1 && r.fire === 0 && r.pause === 1 && r.ids === 'ui_tap,ui_tap' && r.threw === '', JSON.stringify(r));
  r = await ev(() => { const b = document.querySelector('[data-act="reload"]'); b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 55, pointerType: 'touch' })); const dn = b.classList.contains('is-dn'); window.dispatchEvent(new PointerEvent('pointerup', { pointerId: 55 })); return { dn, up: !b.classList.contains('is-dn') }; });
  check(g, 'pressed state on pointer down, released on up', r.dn && r.up, JSON.stringify(r));
  await ev(() => { window.__demo.G.paused = true; }); await frames(page);
  let a = await audit(page); check(g, 'paused: the HUD steps aside', a.blocks.length === 0, a.blocks.join(' '));
  await ev(() => { window.__demo.G.paused = false; }); await frames(page);
  // radar / compass (pro): drawn, in every frame: they turn with the view, however slowly (SPEC 14.13)
  await step(page, 'play+pro');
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
  check(g, 'pro: radar and compass are drawn in every frame', r.frames > 20 && r.radar >= r.frames - 2 && r.comp >= r.frames - 2, JSON.stringify(r));
  // a clock of its own: what may not be drawn at 60 or 144 a second would not show on a machine that only gives 20
  const each = await ev(() => {
    const D = window.__demo, l = [document.querySelector('#hudRadar canvas'), document.getElementById('hudTape')].map((c) => c.getContext('2d')), n = [0, 0], out = {}; l.forEach((x, i) => { const was = x.clearRect.bind(x); x.clearRect = (...p) => { n[i]++; return was(...p); }; });
    for (const hz of [60, 120, 144]) { n[0] = n[1] = 0; for (let i = 0; i < 48; i++) { D.G.now += 1 / hz; D.G.self.yaw = (D.G.self.yaw + 0.05) % 360; D.Hud.update(1 / hz, D.G.now); } out[hz] = n.slice(); } l.forEach((x) => { delete x.clearRect; }); return out;
  });
  check(g, 'pro: and at 60, 120 and 144 a second in each one too', [60, 120, 144].every((hz) => String(each[hz]) === '48,48'), JSON.stringify(each));
  check(g, 'pro: radar is painted (disc, foes that fired show red)', r.lit > 0.6 && r.red > 4, JSON.stringify(r));
  // the real world: two who fire, 45 m north and 90 m east - the radar makes room for both, in proportion (SPEC 11.2.1)
  await step(page, 'play+pro+ar');
  r = await ev(() => new Promise((res) => {
    const D = window.__demo, G = D.G, cv = document.querySelector('#hudRadar canvas'), at = [[0, -45], [90, 0]]; G.self.x = 0; G.self.z = 0; G.self.yaw = 0; let k = 0;
    G.players.forEach((p) => { if (p.isMe) return; const q = p.foe && k < 2 ? at[k++] : null; if (!q) { p.alive = false; return; } p.x = p.rx = q[0]; p.z = p.rz = q[1]; p.acc = 3; p.keep = 1; });
    const t = performance.now(), tick = () => { G.self.yaw = 0; G.players.forEach((p) => { if (p.keep) p.lastShot = G.now; }); if (performance.now() - t < 1500) { requestAnimationFrame(tick); return; }
      const c = cv.width / 2, px = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height).data, n = [0, 0], e = [0, 0];
      for (let y = 0; y < cv.height; y++) for (let x = 0; x < cv.width; x++) { const i = (y * cv.width + x) * 4; if (px[i] > 200 && px[i + 1] < 110 && px[i + 2] < 110) { const dx = (x - c) / c, dy = (c - y) / c;            // a turret stands near the middle
        if (Math.abs(dx) < 0.12 && dy > 0.1) { n[0]++; n[1] += dy; } else if (Math.abs(dy) < 0.12 && dx > 0.3) { e[0]++; e[1] += dx; } } }
      res({ north: n[1] / n[0], east: e[1] / e[0] }); };
    requestAnimationFrame(tick);
  }));
  check(g, 'radar in the real world: somebody 90 m away is on it, twice as far out as somebody 45 m away', r.east > 0.7 && r.east < 0.95 && Math.abs(r.north / r.east - 0.5) < 0.08, JSON.stringify(r));
  await page.screenshot({ path: path.join(ROOT, 'shots', 'hud-radar-far.png') });
  // it makes room in the same time whatever the screen: a tenth of a second after somebody showed 90 m away
  r = await ev(() => {
    const D = window.__demo, G = D.G, cv = document.querySelector('#hudRadar canvas'), x = cv.getContext('2d'), out = {}, go = (secs, hz, far) => { for (let i = 0; i < Math.round(secs * hz); i++) { G.now += 1 / hz; G.players.forEach((p) => { if (p.keep) { p.lastShot = G.now; p.x = p.rx = p === last ? (far ? 90 : 12) : 0; p.z = p.rz = p === last ? 0 : -12; } }); D.Hud.update(1 / hz, G.now); } };
    let last = null; G.players.forEach((p) => { if (p.keep) last = p; }); const c = cv.width / 2;
    for (const hz of [30, 60, 120]) { go(60, 30, false); go(0.1, hz, true); const px = x.getImageData(0, 0, cv.width, cv.height).data; let n = 0, s = 0; for (let y = 0; y < cv.height; y++) for (let q = 0; q < cv.width; q++) { const i = (y * cv.width + q) * 4; if (px[i] > 200 && px[i + 1] < 110 && px[i + 2] < 110) { const dx = (q - c) / c, dy = (c - y) / c; if (Math.abs(dx) < 0.12 && dy > 0.05) { n++; s += dy; } } } out[hz] = n ? +(s / n).toFixed(3) : 0; }
    return out;
  });
  check(g, 'radar in the real world: at 30, 60 and 120 pictures a second it makes room in the same time', r[60] > 0.1 && Math.abs(r[30] / r[60] - 1) < 0.17 && Math.abs(r[120] / r[60] - 1) < 0.17, JSON.stringify(r));
  // ---------------- feel round (SPEC 13.5)
  const D = (fn, arg) => ev(fn, arg), cls = () => ev(() => document.getElementById('hud').className);
  const has = (c, name) => new RegExp('\\b' + name + '\\b').test(c);
  // healing on the health plate
  await step(page, 'play');
  await D(() => { const s = window.__demo.G.self; s.hp = 60; s.healing = true; }); await frames(page, 2); await sleep(160); await frames(page);
  r = await D(() => { const v = document.getElementById('hudVitals'), plus = v.querySelector('.h-heal'); return { cls: v.className, plus: +getComputedStyle(plus).opacity, plusW: plus.getBoundingClientRect().width, glow: getComputedStyle(v, '::after').animationName, fill: getComputedStyle(v.querySelector('.h-fill'), '::after').animationName }; });
  check(g, 'healing: the health bar breathes green and shows a plus', /is-heal/.test(r.cls) && r.plus === 1 && r.plusW > 4 && r.glow === 'h-mend' && r.fill === 'h-mend', JSON.stringify(r));
  await D(() => { window.__demo.G.self.healing = false; }); await frames(page, 2);
  r = await D(() => { const v = document.getElementById('hudVitals'); return { cls: v.className, plus: +getComputedStyle(v.querySelector('.h-heal')).opacity, glow: getComputedStyle(v, '::after').content }; });
  check(g, 'healing stops: the bar is plain again', !/is-heal/.test(r.cls) && r.plus === 0 && r.glow === 'none', JSON.stringify(r));
  await D(() => { const s = window.__demo.G.self; s.healing = true; s.alive = false; s.hp = 0; }); await frames(page, 2);
  check(g, 'no healing mark while down', !/is-heal/.test((await q('#hudVitals')).cls));
  // the final minute against people
  await step(page, 'play');
  await D(() => { window.__demo.G.noHeal = true; }); await frames(page, 2);
  r = await D(() => { const n = document.getElementById('hudNoHeal'); return { cls: document.getElementById('hud').className, shown: window.__demo.shown(n), text: n.textContent }; });
  check(g, 'G.noHeal: NO HEALING tag on the clock', has(r.cls, 'noheal') && r.shown && r.text === 'No healing', JSON.stringify(r));
  await D(() => { window.__demo.G.noHeal = false; }); await frames(page, 2);
  check(g, 'the tag goes when healing is back', !has(await cls(), 'noheal') && !(await D(() => window.__demo.shown(document.getElementById('hudNoHeal')))));

  // one-life rounds: who is still in
  const inState = () => D(() => { const d = window.__demo, id = (x) => document.getElementById(x); return { cls: id('hud').className, inShown: d.shown(id('hudIn')), lab: id('hudIn').querySelector('.h-lab').textContent, n: id('hudInN').textContent,
    rival: d.shown(id('hudFfaRival')), cap: id('hudCap').textContent, alive: Array.from(d.G.players.values()).filter((p) => !p.wave && p.alive).length }; });
  r = await inState();
  check(g, 'respawn rounds: the tag target stays, no IN count', !has(r.cls, 'one') && !r.inShown && r.rival, JSON.stringify(r));
  await step(page, 'one'); await sleep(300);
  r = await inState();
  check(g, 'one life: IN + how many are still in, instead of the tag target', has(r.cls, 'one') && r.inShown && r.lab === 'In' && r.n === '5' && r.alive === 5 && !r.rival && r.cap === 'One life', JSON.stringify(r));
  await D(() => { const p = window.__demo.G.players.get('p2'); p.alive = false; p.lives = 0; }); await sleep(350); await frames(page);
  r = await inState(); check(g, 'one life: the count drops when a player is tagged out', r.n === '4', JSON.stringify(r));
  await step(page, 'oneteam'); await sleep(300);
  r = await D(() => { const d = window.__demo, id = (x) => document.getElementById(x), o = { cls: id('hud').className, bars: d.shown(id('hudB1')) || d.shown(id('hudB2')), cap: id('hudCap').textContent };
    for (const t of [1, 2]) { const all = Array.from(d.G.players.values()).filter((p) => !p.wave && p.team === t); o['t' + t] = { text: id('hudT' + t).textContent, pips: id('hudIn' + t).querySelectorAll('i.is-on').length, lit: id('hudIn' + t).querySelectorAll('i.is-on.is-in').length,
      shown: d.shown(id('hudIn' + t)), size: all.length, alive: all.filter((p) => p.alive).length }; }
    return o; });
  const sideOk = (t) => t.shown && +t.text === t.alive && t.pips === t.size && t.lit === t.alive && t.size === 4;
  check(g, 'one life, teams: each side shows its players still in (number and pips)', has(r.cls, 'one') && sideOk(r.t1) && sideOk(r.t2) && r.t1.alive !== r.t2.alive && !r.bars && r.cap === 'One life', JSON.stringify(r));
  // tagged out in a one-life round
  const card = () => D(() => { const d = window.__demo, id = (x) => document.getElementById(x), c = id('hudRespawn'); return { cls: id('hud').className, card: c.className, shown: d.shown(c), out: d.shown(c.querySelector('.h-out')) ? c.querySelector('.h-out').textContent : '',
    who: d.shown(c.querySelector('.h-who')), lab: id('hudRsLab').textContent, by: id('hudRsBy').textContent, how: d.shown(id('hudRsHow')) ? id('hudRsHow').textContent : '', inLab: id('hudRsInLab').textContent, n: id('hudRsN').textContent,
    bar: d.shown(c.querySelector('.h-bar')), text: c.textContent, dim: +getComputedStyle(document.querySelector('#hud .h-dim')).opacity }; });
  await step(page, 'outone'); await sleep(450); await frames(page);
  r = await card();
  check(g, 'out card: OUT THIS ROUND, who tagged me and with what, n still in, no countdown', has(r.cls, 'dead') && !has(r.cls, 'watch') && r.shown && /is-one/.test(r.card) && r.out === 'Out this round' && r.who && r.lab === 'Caught by' && r.by === 'Kestrel'
    && r.how === 'Longshot' && /is-head/.test(r.card) && r.inLab === 'still in' && r.n === '4' && !r.bar && !/back in/i.test(r.text) && r.dim === 1, JSON.stringify(r));
  await D(() => { const p = window.__demo.G.players.get('p3'); p.alive = false; p.lives = 0; }); await sleep(350); await frames(page);
  r = await card(); check(g, 'out card: the count follows the round', r.n === '3', r.n);
  await D(() => { window.__demo.G.now += 4; }); await frames(page, 3); await sleep(450); await frames(page);
  r = await card();
  check(g, 'out card docks after a moment: the round can be watched', has(r.cls, 'dead') && has(r.cls, 'watch') && /is-dock/.test(r.card) && r.shown && r.out === 'Out this round' && !r.who && r.how === '' && r.n === '3' && r.dim < 0.3, JSON.stringify(r));
  await step(page, 'outjoin'); await sleep(200);
  r = await card();
  check(g, 'joined mid-round: the card says when I get in', r.shown && r.out === 'Out this round' && !r.who && r.how === 'You join the next round' && r.inLab === 'still in' && r.n === '6' && !has(r.cls, 'watch') && !/is-dock/.test(r.card), JSON.stringify(r));

  // friends in the real world: what to do now, and who is still in by name (SPEC 15.9)
  await step(page, 'outfriends'); await sleep(400); await frames(page); r = await card();
  check(g, 'out with friends: step aside and watch, and the names of those still in', r.shown && r.out === 'You are out' && r.lab === 'Caught by' && r.how === 'Step aside and watch' && /^Still in: \S+, \S+/.test(r.inLab) && r.n === '' && !r.bar, JSON.stringify(r));
  await step(page, 'latefriend'); await sleep(400); await frames(page); r = await card();
  const quiet = () => D(() => { const d = window.__demo, on = (q) => [...document.querySelectorAll(q)].some((n) => d.shown(n) && getComputedStyle(n).visibility !== 'hidden'); return { btn: on('#hud .h-btn'), slots: on('#hud .h-slots'), dash: on('#hud .h-vitals') || on('#hud .h-ammo'), score: on('#hud .h-side'), tape: on('#hud .h-off'), chips: document.querySelectorAll('#hudChips .h-chip.is-on').length, page: getComputedStyle(document.querySelector('#hud .h-dim')).backgroundColor }; });
  let q0 = await quiet();
  check(g, 'late friend: a page that says he is in the next round, how long this one lasts and who plays', r.shown && r.out === 'You are in the next round' && !r.who && r.how === '1:12 left' && /^Still in: Mia, /.test(r.inLab) && r.n === '', JSON.stringify(r));
  check(g, '...no weapon, no buttons, no score, no tape, no black picture, no "Camera is off"', has(r.cls, 'blank') && !q0.score && !q0.btn && !q0.slots && !q0.dash && !q0.tape && q0.chips === 0 && q0.page === 'rgb(20, 23, 26)', JSON.stringify(q0));
  await D(() => { window.__demo.G.now += 6; }); await frames(page, 3); await sleep(450); r = await card(); check(g, '...and it stays as long as his camera is off', !/is-dock/.test(r.card) && r.out === 'You are in the next round', JSON.stringify(r));
  await step(page, 'latewatch'); await sleep(500); await frames(page); r = await card(); check(g, 'camera on: after a moment he can watch', has(r.cls, 'watch') && !has(r.cls, 'blank') && /is-dock/.test(r.card) && r.out === 'You are in the next round' && /^Still in: /.test(r.inLab), JSON.stringify(r));

  // the boss
  const boss = () => D(() => { const d = window.__demo, id = (x) => document.getElementById(x), b = id('hudBoss'), p = d.G.players.get('b1'), m = /scaleX\(([\d.]+)\)/.exec(id('hudBossFill').style.transform); return { cls: id('hud').className, shown: d.shown(b), name: id('hudBossName').textContent,
    fill: m ? +m[1] : -1, want: p ? p.hp / p.hpMax : -1, tip: /is-tip/.test(b.className), hint: d.shown(b.querySelector('em')) ? b.querySelector('em').textContent : '', tint: b.style.getPropertyValue('--tint'), op: +getComputedStyle(b).opacity }; });
  r = await boss(); check(g, 'no boss: no bar', !has(r.cls, 'boss') && !r.shown, JSON.stringify(r));
  await step(page, 'boss'); await sleep(200);
  r = await boss();
  check(g, 'boss bar: name and hp / hpMax', has(r.cls, 'boss') && r.shown && /^anvil$/i.test(r.name) && Math.abs(r.fill - r.want) < 0.02 && r.fill > 0.2 && r.fill < 0.7 && /^#[0-9a-f]{6}$/.test(r.tint), JSON.stringify(r));
  check(g, 'boss bar: first-time hint', r.tip && r.hint === 'Aim for the head', JSON.stringify(r));
  r = await D(() => ({ b: document.querySelector('#hudBanner b').textContent, i: document.querySelector('#hudBanner i').textContent }));
  check(g, 'boss wave banner names the boss', r.b === 'Anvil' && r.i === 'Boss wave 5', JSON.stringify(r));
  await D(() => { const p = window.__demo.G.players.get('b1'); window.__demo.state.tickers.length = 0; p.hp = p.hpMax * 0.1; }); await frames(page, 3);
  r = await boss(); check(g, 'boss bar follows the hits', Math.abs(r.fill - 0.1) < 0.011, JSON.stringify(r));
  await D(() => { window.__demo.G.now += 7; }); await frames(page, 3);
  r = await boss(); check(g, 'the hint leaves after a few seconds, the bar stays', r.shown && !r.tip && r.hint === '', JSON.stringify(r));
  await D(() => { window.__demo.G.players.get('b1').alive = false; }); await frames(page, 3);
  r = await boss(); check(g, 'boss down: the bar goes', !has(r.cls, 'boss') && !r.shown, JSON.stringify(r));
  await D(() => { const d = window.__demo, p = d.G.players.get('b1'), b = d.C.bossOf('mauler'); Object.assign(p, { alive: true, boss: 'mauler', name: b.name.toUpperCase(), hp: p.hpMax }); }); await frames(page, 3);
  r = await boss(); check(g, 'the next boss: bar without the hint', r.shown && /^mauler$/i.test(r.name) && !r.tip && r.fill === 1, JSON.stringify(r));
  await step(page, 'bossaim'); await sleep(500); await frames(page);
  r = await D(() => ({ cls: document.getElementById('hud').className, boss: +getComputedStyle(document.getElementById('hudBoss')).opacity, news: +getComputedStyle(document.querySelector('#hud .h-side')).opacity, vit: +getComputedStyle(document.getElementById('hudVitals')).opacity }));
  check(g, 'scoped in: the boss bar and health stay, the score steps back', has(r.cls, 'aiming') && r.boss === 1 && r.vit === 1 && Math.abs(r.news - 0.75) <= 0.05, JSON.stringify(r));

  // upgrades
  const pick = () => D(() => { const d = window.__demo, id = (x) => document.getElementById(x), p = id('hudPick'), m = /scaleX\(([\d.]+)\)/.exec(id('hudPickBar').style.transform); return { cls: id('hud').className, shown: d.shown(p), text: p.textContent, n: id('hudPickN').textContent,
    bar: m ? +m[1] : -1, left: d.G.ents.wave.pick, of: d.C.PICK_S, banner: d.shown(id('hudBanner')), op: +getComputedStyle(p).opacity }; });
  await step(page, 'horde'); r = await pick();
  check(g, 'no pick: no banner', !has(r.cls, 'picking') && !r.shown, JSON.stringify(r));
  await step(page, 'pick'); await sleep(150);
  await D(() => { window.__demo.state.tickers.length = 0; window.__demo.G.ents.wave.pick = 8.4; }); await frames(page, 2);
  r = await pick();
  check(g, 'pick banner: PICK AN UPGRADE, seconds left, how to take one', has(r.cls, 'picking') && r.shown && /^Pick an upgrade/.test(r.text) && /Tag one to take it/.test(r.text) && r.n === '9 s' && Math.abs(r.bar - r.left / r.of) < 0.02 && !r.banner, JSON.stringify(r));
  const perkPlate = () => D(() => { const t = document.getElementById('hudTarget'), P = window.__demo.C.PERKS.overclock; return { cls: t.className, text: t.textContent, want: P.name + '|' + P.text }; });
  for (let i = 0; i < 14; i++) { r = await perkPlate(); if (/is-on/.test(r.cls)) break; await sleep(250); }      // the tag line of the boss kill owns that slot first
  check(g, 'aiming at an upgrade: its name and what it does', /is-on/.test(r.cls) && /is-perk/.test(r.cls) && r.text.toLowerCase().includes(r.want.split('|')[0].toLowerCase()) && r.text.includes(r.want.split('|')[1]), JSON.stringify(r));
  await D(() => { window.__demo.G.ents.wave.pick = 2.2; }); await frames(page, 2);
  r = await pick(); check(g, 'pick banner counts down', r.n === '3 s' && r.bar < 0.26 && r.bar > 0.1, JSON.stringify(r));
  await D(() => { const s = window.__demo.G.self; s.ads = 1; s.adsOn = true; window.__demo.G.input.ads = true; }); await sleep(450); await frames(page);
  r = await pick(); check(g, 'scoped in: the pick banner steps back like the rest', has(r.cls, 'aiming') && r.op < 0.5 && r.op > 0.2, JSON.stringify(r));
  await D(() => { const d = window.__demo, s = d.G.self; s.ads = 0; s.adsOn = false; d.G.input.ads = false; d.G.ents.wave.pick = 0; d.G.ents.wave.perks.plating = 1; d.bus.emit('perk', { op: 'take', id: 'plating', by: 'me', at: [0, 1, 0] }); }); await frames(page, 3); await sleep(250); await frames(page);
  r = await D(() => { const d = window.__demo, id = (x) => document.getElementById(x), P = d.C.PERKS.plating; return { cls: id('hud').className, pick: d.shown(id('hudPick')), banner: d.shown(id('hudBanner')), b: document.querySelector('#hudBanner b').textContent, i: document.querySelector('#hudBanner i').textContent,
    on: id('hudBanner').getAnimations().length, want: P.name + '/' + P.text }; });
  check(g, 'an upgrade is taken: the pick banner goes, its name and what it does are shown', !has(r.cls, 'picking') && !r.pick && r.banner && r.on === 1 && r.b + '/' + r.i === r.want, JSON.stringify(r));
  await D(() => { window.__demo.bus.emit('perk', { op: 'take', id: '__proto__', by: 'me' }); window.__demo.bus.emit('perk', { op: 'take', id: 'nope', by: 'p0' }); }); await frames(page, 2);
  r = await D(() => document.querySelector('#hudBanner b').textContent); check(g, 'an unknown upgrade id is ignored', r === 'Plating', r);
  await D(() => { window.__demo.bus.emit('perk', { op: 'gone' }); }); await frames(page, 2);
  r = await q('#hudSay'); check(g, 'nobody took one: the line says so', r.text === 'No upgrade taken', r.text);
  await D(() => { const d = window.__demo; for (const l of ['nade_near', 'out']) d.bus.emit('say', { line: l, text: d.C.LINES[l] }); }); await frames(page, 2);
  r = await q('#hudSay'); check(g, 'a grenade warning and "out" are spoken only: the alert and the card already say them', r.text === 'No upgrade taken', r.text);
  // SPEC 13.17: what the screen already shows (banner, arc, feed, button, bar) is not written out a second time
  await D(() => { const d = window.__demo; for (const l of ['nade_out', 'flash_out', 'behind', 'side_l', 'side_r', 'low_hp_solo', 'mate_down', 'foe_down', 'overcharge', 'boss_anvil', 'boss_colossus', 'perk_medic', 'perk_siphon', 'clutch', 'flawless']) d.bus.emit('say', { line: l, text: d.C.LINES[l] }); }); await frames(page, 2);
  r = await q('#hudSay'); check(g, 'calls the screen already shows are spoken only', r.text === 'No upgrade taken', r.text);
  for (const [l, want] of [['boss_half', 'Boss at half health'], ['boss_next', 'Boss wave next'], ['duel', 'One left. Finish it']]) {
    await D((line) => { const d = window.__demo; d.bus.emit('say', { line, text: d.C.LINES[line] }); }, l); await frames(page, 2);
    r = await q('#hudSay'); check(g, 'news the screen does not show is written too: ' + l, r.text === want, r.text);
  }
  await D(() => { const d = window.__demo; d.bus.emit('say', { line: 'last_alive', text: d.C.LINES.last_alive }); }); await frames(page, 2);
  r = await q('#hudSay'); check(g, 'the last one of a side reads it as well as hears it', r.text === "You're the last one left", r.text);
  const perks = () => D(() => { const d = window.__demo; return { shown: d.shown(document.getElementById('hudPerks')), on: Array.from(document.querySelectorAll('#hudPerks .h-perk.is-on')).map((n) => n.dataset.perk + ':' + n.querySelector('span').textContent + ':' + n.querySelector('b').textContent).join(' '),
    vis: Array.from(document.querySelectorAll('#hudPerks .h-perk')).filter(d.shown).length }; });
  await sleep(320); r = await perks();
  check(g, 'upgrade chips: medic from before the boss, plating just taken', r.shown && r.on === 'medic:Medic:1 plating:Plating:1' && r.vis === 2, JSON.stringify(r));
  await step(page, 'perks'); await sleep(320);
  r = await perks(); check(g, 'upgrade chips: one per upgrade with its stack count', r.on === 'medic:Medic:4 overclock:Overclock:3 plating:Plating:2 siphon:Siphon:3' && r.vis === 4, JSON.stringify(r));
  await D(() => { const k = window.__demo.G.ents.wave.perks; k.medic = 0; k.overclock = 5; }); await sleep(350);
  r = await perks(); check(g, 'upgrade chips follow G.ents.wave.perks', r.on === 'overclock:Overclock:5 plating:Plating:2 siphon:Siphon:3' && r.vis === 3, JSON.stringify(r));
  await step(page, 'team'); await sleep(320);
  r = await perks(); check(g, 'no upgrades outside Last Stand: no chips', r.on === '' && r.vis === 0, JSON.stringify(r));

  // the end moment
  await D(() => { window.__demo.state.holdEnd = false; });
  const end = () => D((acts) => { const d = window.__demo, id = (x) => document.getElementById(x), e = id('hudEnd'); return { cls: id('hud').className, hud: getComputedStyle(id('hud')).display, phase: d.G.phase, shown: d.shown(e), word: id('hudEndT').textContent, line: id('hudEndS').textContent, end: e.className,
    controls: acts.filter((a) => Array.from(document.querySelectorAll('#hud [data-act="' + a + '"]')).some(d.shown)), dash: d.shown(id('hudVitals')) || d.shown(id('hudAmmo')),
    cross: d.shown(id('hudCross')), score: d.shown(id('hudScore')), moment: d.C.END_MOMENT }; }, ACTS);
  await step(page, 'endwin', 450);
  r = await end();
  check(g, 'end moment: the HUD stays on screen in phase end, controls hidden', r.phase === 'end' && has(r.cls, 'ending') && r.hud === 'block' && r.shown && r.controls.length === 0 && !r.dash && !r.cross && r.score, JSON.stringify(r));
  check(g, 'end moment: VICTORY and one line (mode and players)', r.word === 'Victory' && /is-win/.test(r.end) && /^free for all · 3 players · 5 bots$/i.test(r.line), JSON.stringify(r));
  check(g, 'END_MOMENT is 1.6 s', r.moment === 1.6, String(r.moment));
  await sleep(1500); await frames(page, 2);
  r = await end();
  check(g, 'after END_MOMENT the HUD hides as before', r.phase === 'end' && !has(r.cls, 'ending') && r.hud === 'none', JSON.stringify(r));
  await step(page, 'endlose', 300); r = await end();
  check(g, 'end moment: DEFEAT', has(r.cls, 'ending') && r.word === 'Defeat' && /is-lose/.test(r.end) && !/is-win/.test(r.end), JSON.stringify(r));
  await step(page, 'enddraw', 300); r = await end();
  check(g, 'end moment: DRAW', has(r.cls, 'ending') && r.word === 'Draw' && !/is-win|is-lose/.test(r.end) && /^team battle · /i.test(r.line), JSON.stringify(r));
  await step(page, 'endteam', 300); r = await end();
  check(g, 'end moment: my team wins a one-life round', has(r.cls, 'ending') && r.word === 'Victory' && /^team battle · 8 players$/i.test(r.line), JSON.stringify(r));
  await step(page, 'endduel', 300); r = await end(); const where = () => D(() => { const b = document.getElementById('hudEnd').getBoundingClientRect(); return (b.bottom + 14) / innerHeight; }); let under = await where();
  check(g, 'the score makes room for that line', await D(() => getComputedStyle(document.getElementById('hudScore')).visibility === 'hidden'));
  check(g, 'two friends: "You got Pink Frog" and nothing else, in the top third, off the friend and the OUT over him', r.word === 'You got Pink Frog' && r.line === '' && /is-win/.test(r.end) && under < 0.34, JSON.stringify([r, under]));
  await step(page, 'endduellose', 300); r = await end(); under = await where(); const fits = await D(() => { const b = document.querySelector('#hudEnd b').getBoundingClientRect(); return b.left > 0 && b.right < innerWidth; });
  check(g, '...and the other way round, with a long name', r.word === 'Maximilian Bo got you' && /is-lose/.test(r.end) && fits && under < 0.34, JSON.stringify([r, under]));
  await step(page, 'endthree', 300); r = await end(); under = await where();
  check(g, 'three friends: Victory, and who got whom last', r.word === 'Victory' && r.line === 'Pink Frog got Omar' && under < 0.4, JSON.stringify([r, under]));
  await step(page, 'endwave', 300); r = await end();
  check(g, 'end moment: Last Stand shows WAVE n', has(r.cls, 'ending') && r.word === 'Wave 12' && !/is-win|is-lose/.test(r.end) && /^Last stand · \d+ players?( · \d+ bots?)? · 2 bosses down$/i.test(r.line), JSON.stringify(r));
  await D(() => { window.__demo.setPhase('results'); document.getElementById('stage').dataset.phase = 'results'; }); await frames(page, 2);
  r = await end(); check(g, 'leaving phase end ends the moment at once', !has(r.cls, 'ending') && r.hud === 'none', JSON.stringify(r));
  // the result can arrive without G.endAt (an older host): the moment starts at the phase change; a hostile result does no harm
  await step(page, 'respawn');
  await D(() => { const d = window.__demo; d.G.result = { mode: '<img src=x onerror=alert(1)>', reason: 'time', winner: { team: 0, id: 'me', draw: false }, board: [{ id: 'me', name: '<b>x</b>', team: 0, bot: 0 }, null, { id: 'p0', team: 0, bot: 1 }], waves: 'x', bosses: {} };
    d.G.endAt = 0; d.setPhase('end'); document.getElementById('stage').dataset.phase = 'end'; }); await frames(page, 3); await sleep(300);
  r = await end();
  check(g, 'end moment without G.endAt; the grey of being down is cleared', has(r.cls, 'ending') && !has(r.cls, 'dead') && r.word === 'Victory' && /^free for all · 1 player · 1 bot$/i.test(r.line) && (await D(() => document.querySelectorAll('#hudEnd img, #hudEnd b b').length)) === 0, JSON.stringify(r));
  await step(page, 'play');
  await D(() => { const d = window.__demo; d.G.result = { mode: 'ffa', outcome: 'lose', winner: { team: 0, id: 'me', draw: false }, board: [] }; d.G.endAt = d.G.now; d.setPhase('end'); document.getElementById('stage').dataset.phase = 'end'; }); await frames(page, 3);
  r = await end(); check(g, "end moment: Client's outcome is the word shown", has(r.cls, 'ending') && r.word === 'Defeat' && /is-lose/.test(r.end), JSON.stringify(r));
  // a run that ends at the second-chance card (turned down, or its seconds ran out, SPEC 13.16): 'gone' and the result
  // arrive in the same host tick, so no play frame runs in between and the hiding of the offer must end with the offer
  await step(page, 'horde');
  await D(() => { const d = window.__demo, s = d.G.self; s.alive = false; s.hp = 0; s.lives = 0; d.G.chance = { secs: 8, cost: 150, how: null, adUsed: false }; }); await frames(page, 3);
  r = await D(() => ({ cls: document.getElementById('hud').className, seen: Array.from(document.getElementById('hud').children).filter((n) => getComputedStyle(n).display !== 'none' && getComputedStyle(n).visibility !== 'hidden').map((n) => n.id || n.className) }));
  check(g, 'second chance: while the card stands the whole HUD is hidden', has(r.cls, 'offer') && r.seen.length === 0, JSON.stringify(r));
  await D(() => { const d = window.__demo; d.G.chance = null; d.bus.emit('chance', { op: 'gone', how: null, paid: 0 });
    d.G.result = { mode: 'horde', reason: 'wiped', winner: { team: 0, id: null, draw: false }, waves: 3, bosses: 0, board: [{ id: 'me', name: 'Riley', team: 0, bot: 0 }] };
    d.G.endAt = d.G.now; d.setPhase('end'); document.getElementById('stage').dataset.phase = 'end'; }); await frames(page, 3); await sleep(300);
  r = await end(); r.vis = await D(() => getComputedStyle(document.getElementById('hudEnd')).visibility);
  check(g, 'second chance turned down or run out: the end word shows over the live view, the offer class is gone', has(r.cls, 'ending') && !has(r.cls, 'offer') && r.shown && r.vis === 'visible' && r.word === 'Wave 3' && r.score, JSON.stringify(r));
  await D(() => { const d = window.__demo; d.G.result = null; d.setPhase('home'); document.getElementById('stage').dataset.phase = 'home'; d.state.holdEnd = true; }); await frames(page, 2);

  // writes only what changed: a quiet second touches the DOM a handful of times (the clock), not every frame
  await step(page, 'perks'); await sleep(2200);
  r = await ev(() => new Promise((res) => { let n = 0, f = 0; const mo = new MutationObserver((list) => { n += list.length; }); mo.observe(document.getElementById('hud'), { subtree: true, childList: true, characterData: true, attributes: true });
    const t = performance.now(); const tick = () => { f++; if (performance.now() - t < 1000) requestAnimationFrame(tick); else { mo.disconnect(); res({ mutations: n, frames: f }); } }; requestAnimationFrame(tick); }));
  check(g, 'idle second in Last Stand with upgrades: DOM written only when a value changes', r.frames > 20 && r.mutations <= 6, JSON.stringify(r));
  await step(page, 'team'); await sleep(2200);
  r = await ev(() => new Promise((res) => { let n = 0, f = 0; const mo = new MutationObserver((list) => { n += list.length; }); mo.observe(document.getElementById('hud'), { subtree: true, childList: true, characterData: true, attributes: true });
    const t = performance.now(); const tick = () => { f++; if (performance.now() - t < 1000) requestAnimationFrame(tick); else { mo.disconnect(); res({ mutations: n, frames: f }); } }; requestAnimationFrame(tick); }));
  check(g, 'idle second: DOM written only when a value changes', r.frames > 20 && r.mutations <= 6, JSON.stringify(r));
  // reduced motion (SPEC 13.18): nothing that says something goes missing, nothing keeps pulsing, the places hold
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await step(page, 'heal'); await sleep(300); await frames(page);
  r = await ev(() => { const v = document.getElementById('hudVitals'), a = getComputedStyle(v, '::after'), f = getComputedStyle(document.getElementById('hudHpFill'), '::after');
    return { heal: v.classList.contains('is-heal'), an: a.animationName, op: +a.opacity, fan: f.animationName, fop: +f.opacity, plus: window.__demo.shown(v.querySelector('.h-heal')) }; });
  check(g, 'reduced motion: healing still shows (the green glow and the plus stand), without the pulse', r.heal && r.an === 'none' && r.op >= 0.5 && r.fan === 'none' && r.fop >= 0.5 && r.plus, JSON.stringify(r));
  await step(page, 'empty'); await sleep(1700); await frames(page);
  r = await ev(() => { const b = document.querySelector('[data-act="reload"]'), cs = getComputedStyle(b); return { need: b.classList.contains('is-need'), an: cs.animationName, ring: cs.boxShadow.split(')')[0] + ')', prompt: document.getElementById('hudPrompt').dataset.k }; });
  check(g, 'reduced motion: the empty magazine still turns the Reload ring red and says RELOAD, without the pulse', r.need && r.an === 'none' && RED.test(r.ring) && r.prompt === 'reload', JSON.stringify(r));
  await step(page, 'scope'); await sleep(300); await frames(page);
  r = await ev(() => ({ fire: +(+getComputedStyle(document.querySelector('[data-act="fire"]')).opacity).toFixed(2), vit: +getComputedStyle(document.getElementById('hudVitals')).opacity, ammo: +getComputedStyle(document.getElementById('hudAmmo')).opacity }));
  check(g, 'reduced motion: the scope still fades the buttons to about 30% and keeps health and the ammo read-out', Math.abs(r.fire - 0.3) <= 0.05 && r.vit === 1 && r.ammo === 1, JSON.stringify(r));
  { const bad = []; for (const sc of ['stress+ar', 'stress3', 'stress4+lefty+sa']) { await step(page, sc); await sleep(450); const p2 = problems(await audit(page)); if (p2) bad.push(sc + ' ' + p2); }
    check(g, 'reduced motion: the busiest scenes keep their places (no overlap, nothing cut)', bad.length === 0, bad.join(' | ')); }
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  // outside a match nothing reacts
  r = await ev(() => { const D = window.__demo; D.setPhase('home'); const n0 = document.querySelectorAll('#hudFeed .h-kl.is-on').length; D.kill('p0', 'p1', 'pulse'); D.bus.emit('hitconfirm', { to: 'p1', kill: true }); D.Hud.update(0.016, D.G.now);
    return { n0, n1: document.querySelectorAll('#hudFeed .h-kl.is-on').length, hit: document.querySelector('#hudHit').getAnimations().length }; });
  check(g, 'events outside countdown / play are ignored', r.n0 === r.n1 && r.hit === 0, JSON.stringify(r));
  check(g, 'no page errors', errors.length === 0 && logs.length === 0, errors.concat(logs).join(' | '));
  await ctx.close();
}

// ---------------------------------------------------------------- a quiet screen (13.18): every fact in one place, and gone when it has been read
async function once(browser, url, w, h) {
  const g = 'once ' + w + 'x' + h; let r;
  const { ctx, page, errors, logs } = await open(browser, url, w, h);
  const ev = (fn, arg) => page.evaluate(fn, arg), shows = (sel) => ev((s) => window.__demo.shown(document.querySelector(s)), sel);
  // the one in my sights: a line and the metres, a moment
  await step(page, 'play', 1700); await ev(() => { const d = window.__demo; d.state.tickers.length = 0; d.G.players.get('p0').bot = 2; d.G.self.target = { id: 'p0', dist: 12.4, zone: 'body' }; }); await frames(page, 3); await sleep(80);
  const aim = () => ev(() => { const d = window.__demo, n = document.getElementById('hudTarget'), q = d.rectOf(n), b = d.rectOf(n.querySelector('.h-bar')); return { on: n.classList.contains('is-on'), name: d.shown(n.querySelector('.h-nm')), m: n.querySelector('.h-m').textContent, top: Math.round(b.y - d.View.h / 2), w: b.w, mid: Math.round(b.x + b.w / 2 - d.View.w / 2), bg: getComputedStyle(n).backgroundColor }; });
  r = await aim(); check(g, 'a bot in my sights: a thin line and the metres, 40 px under the dot, no name and no plate (nothing hangs over its head meanwhile either: actors.js)', r.on && !r.name && r.m === '12 m' && r.top >= 34 && r.top <= 54 && r.w < 60 && r.mid >= -9 && r.mid <= -7 && r.bg === 'rgba(0, 0, 0, 0)', JSON.stringify(r));      // a little to the scope side: at 640 px the muzzle stands 24 px beside the dot
  await ev(() => { window.__demo.G.now += 0.7; }); await frames(page, 2); const gone = (await aim()).on;
  await ev(() => { window.__demo.G.players.get('p0').hp = 60; }); await frames(page, 2); const back = (await aim()).on;
  await ev(() => { const s = window.__demo.G.self; s.ads = 1; s.adsOn = true; window.__demo.G.input.ads = true; window.__demo.G.players.get('p0').hp = 40; }); await frames(page, 3); const scoped = (await aim()).on;
  check(g, '... gone after half a second, there again when I hit it, never over the glass of a scope', !gone && back && !scoped, [gone, back, scoped].join());
  await step(page, 'play', 1700); await ev(() => { const d = window.__demo; d.state.tickers.length = 0; d.G.players.get('p3').bot = 0; d.G.self.target = { id: 'p3', dist: 9, zone: 'body' }; }); await frames(page, 3); await sleep(80);
  r = await aim(); await ev(() => { window.__demo.G.now += 1; }); await frames(page, 2); r.later = (await aim()).on; check(g, 'a person in my sights keeps the name under the dot', r.on && r.name && r.later, JSON.stringify(r));
  // what the play screen tells the renderer (actors.js): who is in my sights, and where something is written just now. A bot's name over its head makes way for both
  await step(page, 'play', 1700); await ev(() => { const d = window.__demo; d.state.tickers.length = 0; d.G.players.get('p0').bot = 2; d.G.self.target = { id: 'p0', dist: 12.4, zone: 'body' }; }); await frames(page, 3);
  r = await ev(async () => { const d = window.__demo, H = d.Hud, f = () => new Promise((q) => requestAnimationFrame(q)), o = { has: typeof H.aims === 'function' && typeof H.written === 'function' }; if (!o.has) return o;
    d.G.self.ads = 0; o.aimed = [H.aims('p0'), H.aims('p3')]; d.G.self.ads = 1; o.scoped = H.aims('p0'); d.G.self.ads = 0; o.down = H.aims('p0');
    d.G.self.target = null; d.G.now += 0.3; await f(); await f(); o.just = H.aims('p0'); d.G.now += 0.4; await f(); await f(); o.later = H.aims('p0');
    d.G.self.target = { id: 'p3', dist: 9, zone: 'body' }; o.first = H.aims('p3'); d.G.self.target = null; return o; });      // the very frame somebody comes into my sights, before the play screen has drawn anything
  check(g, 'Hud.aims: the bot in my sights, from the first frame and for half a second after; nobody else', r.has && r.aimed[0] === true && r.aimed[1] === false && r.just === true && r.later === false && r.first === true, JSON.stringify(r));
  check(g, '... not through a scope: no line stands under the dot there, so the plate over its head keeps its place', r.has && r.scoped === false && r.down === true, JSON.stringify(r));
  const wrote = (sel) => ev((q) => { const d = window.__demo, H = d.Hud, n = [...document.querySelectorAll(q)].find((e) => d.shown(e)); if (!n || typeof H.written !== 'function') return { on: !!n, has: typeof H.written === 'function' };
    const b = d.rectOf(n), W = d.View.w, Hh = d.View.h; return { on: true, has: true, box: [b.x, b.y, b.w, b.h].map(Math.round), in: H.written(b.x + 3, b.y + 3, b.x + b.w - 3, b.y + b.h - 3), edge: H.written(b.x - 30, b.y + b.h - 4, b.x + 6, b.y + b.h + 30), under: H.written(b.x, b.y + b.h + 8, b.x + b.w, b.y + b.h + 40), dot: H.written(W / 2 - 60, Hh / 2 - 30, W / 2 + 60, Hh / 2 + 30) }; }, sel);
  await ev(() => { const d = window.__demo; d.G.self.target = null; d.bus.emit('streak', { n: 10, label: 'Legendary', line: 'legendary' }); }); await frames(page, 3); await sleep(260); await frames(page, 2);
  r = await wrote('#hudSay, #hudBanner'); check(g, 'Hud.written: the news line beside the clock is written: a box on it or reaching into it says so, one under it or round the dot does not', r.on && r.has && r.in === true && r.edge === true && r.under === false && r.dot === false, JSON.stringify(r));
  await sleep(2300); await frames(page, 3); const quiet = await ev(([x, y, w, h]) => window.__demo.Hud.written(x + 3, y + 3, x + w - 3, y + h - 3), r.box || [0, 0, 9, 9]).catch(() => null);
  check(g, '... and when the line has gone, nothing is written there', quiet === false, String(quiet));
  await step(page, 'sunhorde', 600); await frames(page, 3); await sleep(260); await frames(page, 2);
  r = await wrote('#hudBoss'); check(g, 'Hud.written: a boss\'s bar at the top is written too', r.on && r.has && r.in === true && r.dot === false, JSON.stringify(r));
  // four hits, four pictures
  const mark = (o) => ev((e) => { const D = window.__demo, n = document.getElementById('hudHit'), p = D.G.players.get('p0'); p.shield = e.shield || 0; D.bus.emit('hitconfirm', { to: 'p0', zone: e.head ? 'head' : 'body', dmg: 12, kill: !!e.kill, head: !!e.head }); const b = n.querySelector('b'); p.shield = 0;
    return [getComputedStyle(n).getPropertyValue('--c').trim(), n.querySelector('i').offsetHeight, n.querySelector('i').offsetWidth, b.getAnimations().length].join('/'); }, o);
  const kinds = [await mark({}), await mark({ head: true }), await mark({ shield: 40 }), await mark({ kill: true }), await mark({ kill: true, head: true })];
  check(g, 'body, head, armor, tag and a tag by the head: five marks that differ', new Set(kinds).size === 5, kinds.join(' | '));
  // my health on the edge the first time, and not again
  await step(page, 'play'); await ev(() => { const s = window.__demo.G.self; window.__demo.state.tickers.length = 0; s.target = null; s.hp = 100; }); await sleep(1700); await frames(page, 2);
  const low = () => ev(async () => { const D = window.__demo, s = D.G.self, n = document.getElementById('hudPrompt'); const f = () => new Promise((q) => requestAnimationFrame(q)); s.hp = 20; for (let i = 0; i < 4; i++) await f(); const t = n.classList.contains('is-on') ? n.textContent : ''; s.hp = 100; D.G.now += 4; for (let i = 0; i < 4; i++) await f(); return t; });
  r = [await low(), await low()]; check(g, 'my health is low: "Take cover" the first time in a match, after that the colour and the edge say it', r[0] === 'Take cover' && r[1] === '', JSON.stringify(r));
  // just back in: the health in the colour of armor, no words
  const hue = () => ev(() => getComputedStyle(document.getElementById('hudHp')).color + '/' + getComputedStyle(document.getElementById('hudHpFill')).backgroundColor), h0 = await hue();
  await ev(() => { window.__demo.G.self.guard = true; }); await frames(page, 2); r = { on: await hue(), chip: await ev(() => document.getElementById('hudChips').textContent) };
  await ev(() => { window.__demo.G.self.guard = false; }); await frames(page, 2); r.off = await hue();
  check(g, 'nobody can hurt me yet: number and bar in the colour of armor, no "Spawn guard", and white again with it', r.on === 'rgb(166, 228, 255)/rgb(166, 228, 255)' && !/guard/i.test(r.chip) && r.off === h0 && h0 !== r.on, JSON.stringify([h0, r]));
  // a grenade beside me: only that, no line of a bot under the dot with it; and when I am out, no 0 and no rounds beside "You are out"
  // (the bot is hit in every frame, so its line would stand all the time; read inside the page, for a busy machine draws a frame in half a second)
  const line = () => ev(async () => { const d = window.__demo, p = d.G.players.get('p4'), n = document.getElementById('hudTarget'); d.G.self.hp = 100; d.G.self.target = { id: 'p4', dist: 9, zone: 'body' }; let on = false; for (let i = 0; i < 5; i++) { p.hp = p.hp === 60 ? 80 : 60; await new Promise((q) => requestAnimationFrame(q)); on = n.classList.contains('is-on'); } return on; });
  r = { before: await line() }; await ev(() => { const d = window.__demo, s = d.G.self; d.bus.emit('gadget', { by: 'p4', g: 'nade', from: [10, 1.4, -4], to: [s.x + 2.2, 0, s.z - 3.4], dur: 0.8, mine: false }); }); await frames(page, 2);
  r.during = await line(); r.alert = await shows('#hudAlert');
  check(g, 'a grenade warning stands alone under the dot', r.before && r.alert && !r.during, JSON.stringify(r));
  await step(page, 'respawn'); await frames(page, 2); r = { out: await shows('.h-respawn'), hp: await shows('#hudVitals'), ammo: await shows('#hudAmmo') }; await step(page, 'play'); await frames(page, 2); r.back = await shows('#hudVitals') && await shows('#hudAmmo');
  check(g, 'out: no health and no rounds beside "You are out"; both are there again with me', r.out && !r.hp && !r.ammo && r.back, JSON.stringify(r));
  // "You lost the lead", and a moment later I tag somebody: the line is old
  await sleep(1500); await ev(() => window.__demo.bus.emit('say', { line: 'lead_lost' })); await sleep(300); r = [await shows('#hudSay')];
  await ev(() => window.__demo.bus.emit('kill', { by: 'me', to: 'p4', src: 'pulse', head: false, streak: 1, assists: [], first: false, mine: true, me: false, byName: 'You', toName: 'Rook' })); await frames(page, 3); r.push(await shows('#hudSay'));
  check(g, 'my own tag takes "You lost the lead" away', r[0] && !r[1], JSON.stringify(r));
  // two sides: mine first, whichever team it is
  const sides = () => ev(() => { const d = window.__demo, q = (id) => { const n = document.getElementById(id); return { t: n.textContent, x: d.rectOf(n).x }; }; return ['hudT1Name', 'hudT1', 'hudT2', 'hudT2Name'].map(q).sort((a, b) => a.x - b.x).map((o) => o.t).join(' '); });
  await step(page, 'team', 400); const one = await sides();
  await ev(() => { const G = window.__demo.G; for (const p of G.players.values()) if (p.isMe) p.team = 2; }); await sleep(400); await frames(page, 2); const two = await sides();
  check(g, 'team score: You, my tags, theirs, Them - also for the second team', one === 'You 23 19 Them' && two === 'You 19 23 Them', one + ' | ' + two);
  // a wave: said once at the top, and then in the score line
  await step(page, 'horde', 60); await ev(() => { const d = window.__demo; d.state.tickers.length = 0; d.bus.emit('wave', { n: 5, count: 14 }); }); await sleep(450); await frames(page, 2);
  const wave = () => ev(() => { const d = window.__demo, o = (n) => +getComputedStyle(n).opacity; return { banner: +(document.getElementById('hudBanner').getAnimations().length > 0 && o(document.getElementById('hudBanner')) > 0.5), line: o(document.getElementById('hudWave').closest('.h-col')) }; });
  const w0 = await wave(); await sleep(2600); await frames(page, 2); const w1 = await wave();
  check(g, 'a new wave: the news line says it, the score line holds it after that, never both', w0.banner === 1 && w0.line < 0.1 && w1.banner === 0 && w1.line === 1, JSON.stringify([w0, w1]));
  // trying a weapon: no match, no clock
  await step(page, 'play'); await ev(() => { window.__demo.G.tryOut = 'volt'; }); await sleep(300); await frames(page, 2); r = { clock: await shows('#hudClock'), score: await shows('#hudScore'), name: await ev(() => document.getElementById('hudTry').textContent), on: await shows('#hudTry') };
  await ev(() => { window.__demo.G.tryOut = null; }); await sleep(300); await frames(page, 2); r.after = await shows('#hudClock');
  check(g, 'trying a weapon: its name, no clock and no score', !r.clock && !r.score && r.on && r.name === (await ev(() => window.__demo.C.WEAPONS.volt.name)) && r.after, JSON.stringify(r));
  // the arrows at the edge: two at most, one with metres; the first one of all says what it is for
  // just back in: the number is blue and a small shield beside it says why; low health is said in white, the red is the number's
  await step(page, 'play'); r = await ev(async () => { const d = window.__demo, s = d.G.self, g = document.querySelector('.h-guard'), two = () => new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(ok))); d.state.tickers.length = 0; s.guard = 0; await two(); const off = g ? d.shown(g) : null; s.guard = 1; await two(); const on = g ? d.shown(g) : null, q = g ? d.rectOf(g) : null, bar = d.rectOf(document.getElementById('hudVitals')); s.guard = 0; const p = document.getElementById('hudPrompt'); p.dataset.k = 'hp'; const ink = getComputedStyle(p).color; p.dataset.k = ''; d.G.now += 0; return { off, on, q, bar, ink }; });
  check(g, 'just back in, a small shield stands beside the blue number, and only then', r.off === false && r.on === true && r.q.y < r.bar.y + r.bar.h && r.q.x >= r.bar.x, JSON.stringify(r));
  check(g, '"Take cover" is white: orange on a dark sofa is not read', r.ink === 'rgb(255, 255, 255)', r.ink);
  await page.evaluate(() => { try { localStorage.clear(); } catch (e) { /* none */ } }); await page.reload(); await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  await step(page, 'horde'); await ev(() => { const d = window.__demo, G = d.G, V = d.View; d.state.tickers.length = 0; G.players.forEach((p) => { if (!p.isMe) { p.bot = 2; p.foe = true; p.alive = true; p.lastShot = -9; } }); G.self.x = G.self.z = 0;
    [...G.players.values()].filter((p) => !p.isMe).forEach((p, i) => { p.x = p.rx = (i % 2 ? 1 : -1) * (5 + i * 4); p.z = p.rz = 0; }); d.ctx.R = { toScreen(x, y, z, o) { o.x = V.w / 2 + (x > 0 ? 1 : -1) * V.w; o.y = V.h / 2; o.behind = false; return o; } }; }); await sleep(300); await frames(page, 3);
  const arrows = () => ev(() => { const q = window.__demo.Pointers.state(), d = window.__demo; return { l: q.left.map((x) => x.label), r: q.right.map((x) => x.label), at: Array.from(document.querySelectorAll('#ptr .p-it.is-on')).map((n) => { const b = d.rectOf(n); return [b.x, b.y, b.x + b.w, b.y + b.h].map(Math.round); }), H: d.View.h, W: d.View.w }; });
  const p0 = await arrows(); await ev(() => { window.__demo.G.now += 3.2; }); await sleep(250); await frames(page, 3); const p1 = await arrows();
  check(g, 'the first arrow of all says "Turn", then it says how far; six bots out of view are one arrow', p0.l.concat(p0.r).join() === 'Turn' && p1.l.concat(p1.r).join() === '5 m', JSON.stringify([p0, p1]));
  await ev(() => { const D = window.__demo, far = [...D.G.players.values()].filter((p) => !p.isMe && p.rx > 0).pop(); D.bus.emit('damage', { to: 'me', by: far.id, amt: 8, me: true, mine: false, fromYaw: 90 }); }); await sleep(250); await frames(page, 3); const p2 = await arrows();
  const btn = await ev(() => Array.from(document.querySelectorAll('#hud [data-act], #hudVitals, #hudAmmo')).filter((n) => window.__demo.shown(n)).map((n) => { const b = window.__demo.rectOf(n); return [b.x, b.y, b.x + b.w, b.y + b.h]; }));
  check(g, 'whoever hits me gets the second arrow, without metres; both stand at the edge, clear of every button and number', p2.l.join() === '5 m' && p2.r.length === 1 && p2.r[0] === '' && p2.at.every((a) => (a[0] < 60 || a[2] > p2.W - 60) && !btn.some((b) => a[0] < b[2] && a[2] > b[0] && a[1] < b[3] && a[3] > b[1])), JSON.stringify([p2, btn.length]));
  await page.reload(); await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 }); r = await ev(() => { try { return localStorage.length; } catch (e) { return -1; } });
  check(g, 'and "Turn" is kept as said on this phone', r >= 1, String(r));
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

  c = await centre('[data-act="fire"]'); const yaw0 = await ev(() => window.__demo.G.self.yaw);
  await touch('touchStart', [c]); await frames(page, 2); await sleep(140);
  // the whole ring answers. Until 27 December a white disc under the thumb did: it lay on the word "Fire" (seen on the walk photos)
  const ring = (act = 'fire') => ev((a) => { const b = document.querySelector('[data-act="' + a + '"]'), num = (c) => /rgba?\(([^)]+)\)/.exec(c)[1].split(',').map(Number), bg = num(getComputedStyle(b).backgroundColor), w = b.querySelector('.h-wd') || b, ink = num(getComputedStyle(w).color); return { light: bg[0] > 180 ? (bg.length < 4 ? 1 : bg[3]) : 0, ink: ink[0], disc: !!b.querySelector('.h-tp') }; }, act);
  const d0 = await ring();
  r = await ev(() => ({ fire: window.__demo.G.input.fire, held: document.querySelector('[data-act="fire"]').hasAttribute('data-held') }));
  await touch('touchMove', [[c[0] - 12, c[1] + 9]]); await frames(page, 3); await sleep(120);
  await touch('touchMove', [[c[0] - 40, c[1] - 10]]); await frames(page, 3); await sleep(120);
  const d2 = await ring(), yaw1 = await ev(() => window.__demo.G.self.yaw);
  await touch('touchEnd', []); await frames(page, 2); await sleep(320);
  const fireOff = await ev(() => window.__demo.G.input.fire), d3 = await ring();
  check(g, 'fire: held while the thumb is down; a thumb sliding on it never aims', r.fire === true && r.held && yaw1 === yaw0 && fireOff === false, JSON.stringify(r) + ' yaw ' + yaw0.toFixed(1) + ' -> ' + yaw1.toFixed(1));
  check(g, 'Fire under a thumb: the whole ring is light and its word dark, also while the thumb slides; let go it is a clear ring again', d0.light > 0.5 && d0.ink < 40 && !d0.disc && d2.light > 0.5 && d2.ink < 40 && d3.light === 0 && d3.ink > 150, JSON.stringify({ d0, d2, d3 }));
  // a press answers in the very frame: no fade in front of it
  c = await centre('[data-act="fire"]');
  r = await ev(([x, y]) => { const b = document.elementFromPoint(x, y).closest('[data-act]'), ev2 = (t) => b.dispatchEvent(new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'touch', clientX: x, clientY: y, isPrimary: true })); ev2('pointerdown'); const bg = getComputedStyle(b).backgroundColor, an = b.getAnimations().length; ev2('pointerup'); return { bg, an }; }, c);
  check(g, 'a press answers at once: the ring is light in the same frame, nothing fades in', r.an === 0 && /^rgba\(2\d\d/.test(r.bg), JSON.stringify(r)); await sleep(300);
  // a thumb that does not look: past the line of a ring it still counts, and never as the neighbour
  const at = (x, y) => ev(([px, py]) => { const n = document.elementFromPoint(px, py), b = n && n.closest('[data-act]'); return b ? b.dataset.act : ''; }, [x, y]);
  const rects = await ev(() => Object.fromEntries(['fire', 'ads', 'reload', 'g:nade'].map((a) => { const q = document.querySelector('[data-act="' + a + '"]').getBoundingClientRect(); return [a, [q.left, q.top, q.right, q.bottom]]; })));
  const F = rects.fire, A = rects.ads, L = rects.reload, N = rects['g:nade'], my = (q) => (q[1] + q[3]) / 2, mx = (q) => (q[0] + q[2]) / 2;
  const near = { fireOver: await at(mx(F), F[1] - 15), fireOverLeft: await at(mx(F) - 14, F[1] - 12), fireRight: await at(F[2] + 20, my(F)), fireUnder: await at(mx(F), F[3] + 22), between: await at((L[2] + F[0]) / 2 - 1, my(F)), reloadUnder: await at(mx(L), L[3] + 22), reloadLeft: await at(L[0] - 12, my(L)), scopeRight: await at(A[2] + 16, my(A)), scopeUnder: await at(mx(A), A[3] + 22), scopeLeft: await at(A[0] - 16, my(A)), nadeRight: await at(N[2] + 11, my(N)), nadeOver: await at(mx(N), N[1] - 8), middle: await at(422, 300), dot: await at(422, 195) };
  check(g, 'a thumb some way beside a ring still presses it, the middle of the picture presses nothing', ['fireOver', 'fireOverLeft', 'fireRight', 'fireUnder', 'between'].every((k) => near[k] === 'fire') && ['reloadUnder', 'reloadLeft'].every((k) => near[k] === 'reload') && ['scopeRight', 'scopeUnder', 'scopeLeft'].every((k) => near[k] === 'ads') && ['nadeRight', 'nadeOver'].every((k) => near[k] === 'g:nade') && !near.middle && !near.dot, JSON.stringify(near));
  // two thumbs: Fire stays held while the other one works
  {
    const fc = await centre('[data-act="fire"]'), ac = await centre('[data-act="ads"]'), nc = await centre('[data-act="g:nade"]'), seen = [];
    const st = () => ev(() => { const D = window.__demo, on = (a) => document.querySelector('[data-act="' + a + '"]').hasAttribute('data-held'); return [D.G.input.fire, D.G.input.ads, on('fire'), on('ads')].map(Number).join(''); });
    await touch('touchStart', [[...fc, 1]]); await frames(page, 2);
    for (let i = 0; i < 5; i++) { await touch('touchStart', [[...fc, 1], [...ac, 2]]); await frames(page, 2); seen.push(await st()); await touch('touchEnd', [[...ac, 2]]); await frames(page, 2); seen.push(await st()); }
    await touch('touchStart', [[...fc, 1], [...nc, 3]]); await frames(page, 2); await touch('touchEnd', [[...fc, 1]]); await frames(page, 2); seen.push(await st()); await touch('touchEnd', [[...nc, 3]]); await frames(page, 2); seen.push(await st());
    check(g, 'two thumbs: five times Scope while Fire is held, no press lost and none stuck; lifting Fire first leaves the other one', seen.join() === Array(5).fill('1111,1010').join() + ',0000,0000', seen.join());
    await ev(() => { window.__demo.G.self.energy = 6; });
  }
  await sleep(1900);                               // the reload from the first check finishes
  c = await centre('[data-act="slot:1"]'); const gun0 = await ev(() => window.__demo.G.self.weapon); n0 = await ev(() => window.__demo.taps.length);
  await touch('touchStart', [c]); await touch('touchEnd', []); await frames(page, 4);
  r = await ev(() => ({ gun: window.__demo.G.self.weapon, name: document.getElementById('hudAmmo').textContent, taps: window.__demo.taps.length }));
  check(g, 'a tap on another place takes it in hand', r.gun !== gun0 && r.gun === 'scatter' && r.taps === n0 + 1, gun0 + ' -> ' + JSON.stringify(r));
  c = await centre('[data-act="slot:1"]');            // it lies on the ammo number now: the weapon in hand is the one I look at
  await touch('touchStart', [c]); await sleep(620); await frames(page, 3);
  const insp = await ev(() => ({ n: window.__demo.state.inspects || 0, gun: window.__demo.G.self.weapon }));
  await touch('touchEnd', []); await frames(page, 2);
  check(g, 'holding the one in hand shows it off once and switches nothing', insp.n === 1 && insp.gun === 'scatter', JSON.stringify(insp));
  c = await centre('[data-act="slot:0"]'); await touch('touchStart', [c]); await touch('touchEnd', []); await frames(page, 4);
  {
    // 13.18: the scope is held. A thumb on Scope raises it, lifting the thumb lowers it; "Tap to scope" brings the switch back.
    const sc = () => ev(() => { const b = document.querySelector('[data-act="ads"]'), w = b.querySelector('.h-wd'); return { on: b.classList.contains('is-on'), inp: window.__demo.G.input.ads, word: +getComputedStyle(w).opacity, ring: getComputedStyle(b).boxShadow, text: w.textContent }; });
    const pc = await centre('[data-act="ads"]'), s0 = await sc();
    await touch('touchStart', [pc]); await frames(page, 3); await sleep(160);
    const s1 = await sc();
    await sleep(350);
    const s2 = await sc();
    await touch('touchEnd', []); await frames(page, 3); await sleep(160);
    const s3 = await sc();
    check(g, 'Scope: up while the thumb holds it (its word stays, ring in the accent colour), down when the thumb lifts', !s0.on && s0.word === 1 && /^scope$/i.test(s0.text) && s0.ring.indexOf('rgba(255, 255, 255') === 0 && s1.on && s1.inp === true && s1.word === 1
      && s1.ring.indexOf('rgb(233, 213, 164)') === 0 && s2.on && !s3.on && s3.inp === false && s3.word === 1, JSON.stringify({ s0, s1, s2, s3 }));
    await touch('touchStart', [pc]); await touch('touchEnd', []); await frames(page, 3);
    const s4 = await sc();
    check(g, 'Scope: a quick tap does not leave it up', !s4.on && s4.inp === false, JSON.stringify(s4));
    await ev(() => { window.__demo.G.cfg.scopeTap = true; });
    await touch('touchStart', [pc]); await touch('touchEnd', []); await frames(page, 3);
    const s5 = await sc();
    await touch('touchStart', [pc]); await touch('touchEnd', []); await frames(page, 3);
    const s6 = await sc();
    await ev(() => { window.__demo.G.cfg.scopeTap = false; });
    check(g, 'Tap to scope (a setting, off by default): a tap puts it up and it stays, a tap again takes it down', s5.on && s5.inp === true && !s6.on && s6.inp === false, JSON.stringify({ s5, s6 }));
  }
  const noGear = await ev(() => !Array.from(document.querySelectorAll('.h-gad:not(.h-g-nade), .h-sys [data-act="board"]')).some(window.__demo.shown));
  check(g, 'the simple screen has no gear but the grenade, and no scores button to press', noGear);

  await pro(page, true);                           // the pro layout: gear buttons and the scores button
  c = await centre('[data-act="g:shield"]');
  await touch('touchStart', [c]); await touch('touchEnd', []); await frames(page, 4);
  r = await ev(() => ({ s: document.querySelector('[data-act="g:shield"]').dataset.s, energy: Math.floor(window.__demo.G.self.energy), sh: document.getElementById('hudVitals').className }));
  check(g, 'pro: gadget tap reaches the match and the button shows it active', r.s === 'on' && r.energy === 4 && /is-sh/.test(r.sh), JSON.stringify(r));

  c = await centre('[data-act="ads"]');
  await touch('touchStart', [c]); await frames(page, 3); await sleep(120);
  const ads1 = await ev(() => document.querySelector('[data-act="ads"]').classList.contains('is-on'));
  await touch('touchEnd', []); await frames(page, 3);
  const ads2 = await ev(() => document.querySelector('[data-act="ads"]').classList.contains('is-on'));
  check(g, 'pro: the Scope button is held too: lit while the thumb is on it', ads1 && !ads2, ads1 + ' ' + ads2);

  c = await centre('[data-act="board"]');
  await touch('touchStart', [c]); await frames(page, 3);
  const b1 = await ev(() => ({ on: document.getElementById('hud').classList.contains('boarding'), btn: document.querySelector('[data-act="board"]').classList.contains('is-held') }));
  await touch('touchEnd', []); await frames(page, 3);
  const b2 = await ev(() => document.getElementById('hud').classList.contains('boarding'));
  check(g, 'pro: scores button: board while held', b1.on && b1.btn && !b2, JSON.stringify(b1) + ' after: ' + b2);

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
    for (const [w, h] of PLAY) if (!ONLY || ONLY === 'behaviour') await behaviour(browser, url, w, h);
    for (const [w, h] of PLAY) if (!ONLY || ONLY === 'tagged') await tagged(browser, url, w, h);
    for (const [w, h] of PLAY) if (!ONLY || ONLY === 'once') await once(browser, url, w, h);
    if (!ONLY || ONLY === 'input') inputRan = await withInput(browser, srv.url);
  } finally { await browser.close(); await srv.close(); }
  const failed = results.filter((r) => !r.ok), groups = {};
  for (const r of results) { const k = r.group.split(' ')[0]; groups[k] = groups[k] || [0, 0]; groups[k][r.ok ? 0 : 1]++; }
  console.log('\nHUD e2e: ' + (results.length - failed.length) + '/' + results.length + ' checks passed in ' + ((Date.now() - t0) / 1000).toFixed(0) + ' s'
    + '  (' + Object.keys(groups).map((k) => k + ' ' + groups[k][0] + '/' + (groups[k][0] + groups[k][1])).join(', ') + (inputRan === false ? ', input contract SKIPPED' : '') + ')');
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
