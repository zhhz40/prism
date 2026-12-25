// The night picture on a graphics chip (SPEC 13.13): node test/e2e/night.cjs [picture | steps]   (through the slot script like every browser suite; on a busy machine one part at a time)
// A drawn dark place, a camera that turns, noise of its own in every picture: is it calmer, is it in the right place, does
// somebody who walks leave no ghost, does black stay black, and what happens where the phone cannot do it.
const fs = require('fs'), path = require('path');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage } = require('../../tools/browser.cjs');
const results = [], check = (name, ok, detail = '') => { results.push(!!ok); console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? '  — ' + (typeof detail === 'string' ? detail : JSON.stringify(detail)) : ''}`); };
(async () => {
  await buildPage('demo/night.demo.js', path.join(ROOT, '.tmp', 'night.html'));
  const PART = process.argv[2] || '', srv = await startServer(0), browser = await launch(), { page, errors } = await newPage(browser, { w: 640, h: 360, touch: true });
  await page.goto(srv.url + '/.tmp/night.html'); await page.waitForFunction(() => window.__ready === true);
  if (PART !== 'steps') {
  const still = await page.evaluate(async () => {
    const T = window.__night, out = {}; Object.assign(T.pose, { yaw: 0, pitch: 0, roll: 0 });
    for (const level of [2, 1]) {
      const r = T.rig(level), luma = T.shoot(T.pose, 0, null); let first = null;
      for (let i = 0; i < 70 && !(first && i > 40); i++) { T.shoot(T.pose, 7, null); r.step(luma); const cv = document.getElementById('night'); if (cv && r.N.canvas && !first) first = 1; if (!cv) await new Promise((k) => setTimeout(k, 5)); }
      T.shoot(T.pose, 7, null); r.step(luma); const cv = document.getElementById('night'), d = T.read(cv), raw = T.read(T.src).slice();
      const box = [0.505, 0.44, 0.55, 0.5];                             // inside one panel
      const a = T.patch(T.read(cv), ...box); r.step(luma); T.shoot(T.pose, 7, null); r.step(luma); const b = T.patch(T.read(cv), ...box), n = T.patch(raw, ...box);
      out[level] = { luma, lift: r.N.lift, how: r.N.how, w: cv.width, raw: n, shown: b, black: T.patch(T.read(cv), 0.02, 0.85, 0.1, 0.97), lamp: null, on: cv.className, late: r.N.late, gain: T.shown(n.mean, r.N.lift) / n.mean };
      const L = T.read(cv); let hi = 0, nHi = 0; for (let i = 1; i < L.length; i += 4) { hi = Math.max(hi, L[i]); if (L[i] > 252) nHi++; } out[level].lamp = { hi, nHi };
      r.N.stop(); out[level].after = { how: r.N.how, on: cv.className }; cv.remove();
    }
    return out;
  });
  for (const level of [2, 1]) {
    const s = still[level], k = s.shown.sd / (s.raw.sd * s.shown.mean / s.raw.mean);
    check(`${level === 2 ? 'the whole way' : 'the simple way'}: it is on, and lifts a picture of mean ${s.luma.toFixed(0)}`, s.how === (level === 2 ? 'full' : 'half') && s.on === 'on' && s.shown.mean > 1.7 * s.raw.mean, s);
    check('...the noise is calmed: lifted as much but untouched it would be more than twice as strong', k < 0.5, 'noise ' + k.toFixed(2) + ' of what a plain lift shows');
    check('...black stays black', s.black.mean < 9, s.black); check('...a lamp keeps its brightness and does not spread', s.lamp.hi > 225 && s.lamp.nHi < 900, s.lamp);
    check('...and off means off', s.after.how === 'off' && s.after.on === '', s.after);
  }
  const turn = await page.evaluate(() => {
    const T = window.__night, r = T.rig(2), luma = 28; let cv = null; const at = (i) => Object.assign(T.pose, { yaw: 20 + i * 0.7, pitch: 3 + 2 * Math.sin(i / 9), roll: 4 * Math.sin(i / 14) });
    for (let i = 0; i < 46; i++) { at(i); T.shoot(T.pose, 7, null); r.step(luma); } cv = document.getElementById('night'); const got = T.read(cv).slice();
    at(45); T.shoot(T.pose, 0, null); const q = T.rig(2); for (let i = 0; i < 46; i++) { T.shoot(T.pose, 0, null); q.step(luma); } const all = [...document.querySelectorAll('#night')], want = T.read(all.find((x) => x !== cv)).slice();
    let e = 0, n = 0; for (let i = 1; i < got.length; i += 4) { const d = got[i] - want[i]; e += d * d; n++; }
    // the same with a pose that stands still: what it would be without the phone's turn
    const lie = T.rig(2); const real = { ...T.pose }; let bad = 0; { for (let i = 0; i < 46; i++) { at(i); T.shoot(T.pose, 7, null); Object.assign(T.pose, { yaw: 0, pitch: 0, roll: 0 }); lie.step(luma); } const c = [...document.querySelectorAll('#night')].find((x) => x !== cv && x !== all.find((y) => y !== cv)), g = T.read(c); for (let i = 1; i < g.length; i += 4) { const d = g[i] - want[i]; bad += d * d; } }
    for (const x of document.querySelectorAll('#night')) x.remove(); void real; return { rms: Math.sqrt(e / n), lie: Math.sqrt(bad / n) };
  });
  check('while the phone turns 21 degrees a second, tilts and rolls, the last pictures are laid in the right place', turn.rms < 11 && turn.lie > turn.rms * 1.25, turn);
  const walk = await page.evaluate(() => {                              // the phone is carried sideways: things shift in the picture and no sensor says so. Without noise, what shows and is nowhere within four pixels of there is a double edge
    const T = window.__night, luma = 28, end = (level, lied) => { const r = T.rig(level); for (let i = 0; i < 24; i++) { Object.assign(T.pose, { yaw: 30 + (lied ? i * 0.25 : 5.75), pitch: 0, roll: 0 }); T.shoot(T.pose, 0, null); if (lied) T.pose.yaw = 0; r.step(luma); } const cv = [...document.querySelectorAll('#night')].pop(), d = T.read(cv).slice(); cv.remove(); return d; }, out = {};
    for (const level of [2, 1]) { const want = end(level, false), got = end(level, true), l = []; for (let y = 8; y < T.H - 8; y += 2) for (let x = 8; x < T.W - 8; x += 2) { let lo = 255, hi = 0; const g = got[(y * T.W + x) * 4 + 1]; for (let j = -4; j <= 4; j += 2) for (let k = -4; k <= 4; k += 2) { const v = want[((y + j) * T.W + x + k) * 4 + 1]; lo = Math.min(lo, v); hi = Math.max(hi, v); } l.push(Math.max(0, g - hi, lo - g)); } l.sort((a, b) => a - b); out[level] = { p97: l[(l.length * 0.97) | 0], p995: l[(l.length * 0.995) | 0], most: l[l.length - 1] }; } return out;
  });
  check('while the phone is carried past things there are no double edges', walk[2].p995 < 9 && walk[1].p995 < 9, walk);
  const ghost = await page.evaluate(() => {
    const T = window.__night, r = T.rig(2), luma = 28; Object.assign(T.pose, { yaw: 0, pitch: 0, roll: 0 }); const deg = (a) => 0.5 + Math.tan(a * Math.PI / 180) / Math.tan(33 * Math.PI / 180) / 2;
    for (let i = 0; i < 40; i++) { T.shoot(T.pose, 7, -14); r.step(luma); }
    let walk = -14; for (let i = 0; i < 24; i++) { walk += 0.6; T.shoot(T.pose, 7, walk); r.step(luma); }                        // 18 degrees a second: somebody running past at 5 m
    const cv = document.getElementById('night'), d = T.read(cv).slice(), box = [deg(walk - 5.5), 0.52, deg(walk - 4.2), 0.6], him = T.patch(d, deg(walk - 1.5), 0.52, deg(walk + 1.5), 0.6), left = T.patch(d, ...box);
    for (let i = 0; i < 40; i++) { T.shoot(T.pose, 7, null); r.step(luma); } const clean = T.patch(T.read(cv), ...box); cv.remove(); return { him, left, clean };
  });
  check('somebody running by leaves no ghost: a hand behind him the wall is the wall again', Math.abs(ghost.left.mean - ghost.clean.mean) < 0.18 * (ghost.him.mean - ghost.clean.mean), ghost);
  const flash = await page.evaluate(() => {
    const T = window.__night, r = T.rig(2); Object.assign(T.pose, { yaw: 0, pitch: 0, roll: 0 }); T.shoot(T.pose, 0, null); for (let i = 0; i < 60; i++) { T.again(); r.step(28); } const cv = document.getElementById('night'), near = [0.45, 0.55, 0.55, 0.65], far = [0.02, 0.05, 0.12, 0.15], black = [0.02, 0.85, 0.1, 0.97], see = () => { const d = T.read(cv); return [T.patch(d, ...near).mean, T.patch(d, ...far).mean, T.patch(d, ...black).mean]; };
    const a = see(); r.o.glow.k = 0.7; r.step(28); const b = see(); r.o.glow.k = 0; r.o.glow.was = true; r.step(28); const c = see(); cv.remove(); return { a, b, c };
  });
  check('a shot lights up what is near the muzzle, less what is far, and black stays black', flash.b[0] > flash.a[0] * 1.3 && flash.b[1] < flash.a[1] * 1.25 && flash.b[2] < 12 && Math.abs(flash.c[0] - flash.a[0]) < 3, flash);
  }
  if (PART !== 'picture') {
  const day = await page.evaluate(async () => { const T = window.__night, r = T.rig(2); T.shoot(T.pose, 0, null); for (let i = 0; i < 60; i++) { T.again(); r.step(120); } return { n: document.querySelectorAll('#night').length, how: r.N.how, late: r.N.late, filter: await T.filter() }; });
  check('by day there is no canvas, no context and no filter at all', day.n === 0 && day.how === 'off' && day.late === 0 && day.filter === 'none', day);
  const poor = await page.evaluate(async () => {
    const T = window.__night, out = {}; { const r = T.rig(0); for (let i = 0; i < 60; i++) { T.again(); r.step(28); } out.none = { how: r.N.how, n: document.querySelectorAll('#night').length, filter: await T.filter(), late: r.N.late };
      const hud = document.getElementById('hud'); hud.classList.add('dead'); out.out = await T.filter(); hud.classList.remove('dead'); r.N.stop(); out.gone = await T.filter(); hud.classList.add('dead'); out.dayOut = await T.filter(); hud.classList.remove('dead'); await T.filter(); }
    { const r = T.rig(2); for (let i = 0; i < 40; i++) { T.again(); r.step(28); } const cv = document.getElementById('night'); cv.getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); await new Promise((k) => setTimeout(k, 60)); for (let i = 0; i < 5; i++) { T.again(); r.step(28); } out.lost = { how: r.N.how, n: document.querySelectorAll('#night').length, filter: await T.filter() }; r.N.stop(); return out; }
  });
  check('a weak phone: the page\'s own filter, no canvas', poor.none.how === 'filter' && poor.none.n === 0 && /^brightness\(1\.[4-9]/.test(poor.none.filter) && poor.none.late === 0 && poor.gone === 'none', poor);
  const bright = (f) => [...f.matchAll(/brightness\(([\d.]+)/g)].reduce((n, m) => n * m[1], 1), lifted = bright(poor.none.filter);
  check('...tagged out there: the camera picture loses its colour as by day, and is dimmed from where it was lifted to', /grayscale\(1\)/.test(poor.out) && /grayscale\(1\)/.test(poor.dayOut) && Math.abs(bright(poor.out) / lifted - bright(poor.dayOut)) < 0.02 && bright(poor.dayOut) < 0.8, { day: poor.dayOut, night: poor.out });
  check('the graphics chip is taken away: the filter takes over at once', poor.lost.how === 'filter' && poor.lost.n === 0 && /brightness/.test(poor.lost.filter), poor.lost);
  const hand = await page.evaluate(() => {
    const T = window.__night, P = WebGL2RenderingContext.prototype, all = P.texImage2D, sub = P.texSubImage2D, fix = P.texStorage2D, n = { whole: 0, part: 0, pictures: 0 }, fixed = new Set(), r = T.rig(2); let bound = null; const bind = P.bindTexture;
    P.bindTexture = function (t, x) { bound = x; return bind.call(this, t, x); }; P.texStorage2D = function (...a) { fixed.add(bound); return fix.apply(this, a); };
    P.texImage2D = function (...a) { if (a[a.length - 1] === T.src) { n.whole++; if (fixed.has(bound)) n.fixed = 1; n.args = a.slice(0, -1).join() === [this.TEXTURE_2D, 0, this.RGBA8, this.RGBA, this.UNSIGNED_BYTE].join() && !this.getParameter(this.UNPACK_FLIP_Y_WEBGL); } return all.apply(this, a); }; P.texSubImage2D = function (...a) { if (a[a.length - 1] === T.src) n.part++; return sub.apply(this, a); };
    T.shoot(T.pose, 0, null); for (let i = 0; i < 40; i++) { T.again(); r.step(28); } n.pictures = 40; n.err = document.getElementById('night').getContext('webgl2').getError(); Object.assign(P, { texImage2D: all, texSubImage2D: sub, texStorage2D: fix, bindTexture: bind }); r.N.stop(); document.getElementById('night').remove(); return n;
  });
  check('each camera picture is handed over whole (texImage2D, RGBA8): the only call an iPhone and Android Chrome copy on the chip', hand.whole > 30 && hand.part === 0 && hand.args && !hand.fixed && hand.err === 0, hand);
  const dear = await page.evaluate(() => {
    const T = window.__night, P = WebGL2RenderingContext.prototype, was = P.texImage2D, r = T.rig(2); P.texImage2D = function (...a) { const t = performance.now(); while (performance.now() - t < 9); return was.apply(this, a); };
    r.o.ms = 1000 / 60; T.shoot(T.pose, 0, null); for (let i = 0; i < 60; i++) { T.again(); r.step(28); } P.texImage2D = was; const o = { how: r.N.how, why: T.state.why, n: document.querySelectorAll('#night').length }; r.N.stop(); return o;
  });
  check('a phone that has to carry every picture over by itself (9 ms each) gets the filter', dear.how === 'filter' && dear.why === 'slow' && dear.n === 0, dear);
  const again = await page.evaluate(async () => {
    const T = window.__night, r = T.rig(2), out = {}, go = () => { for (let i = 0; i < 40; i++) { T.again(); r.step(28); } return r.N.how; }, rest = () => new Promise((k) => setTimeout(k, 80));
    out.first = go(); r.N.start(0); await rest(); out.slow = go(); out.why = T.state.why; await rest(); r.N.start(2); out.next = go();                    // too slow in one match, the next one
    document.getElementById('night').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(); await rest(); out.lost = go(); r.N.start(2); out.after = go(); await rest(); out.still = go(); const n = document.querySelectorAll('#night').length; r.N.start(0); await rest(); r.N.stop(); return { ...out, n };
  });
  check('a new match tries the whole way again, after a slow one and after a lost chip', again.first === 'full' && again.slow === 'filter' && again.why === 'slow' && again.next === 'full' && again.lost === 'filter' && again.after === 'full' && again.still === 'full' && again.n === 1, again);
  const soon = await page.evaluate(async () => {                       // taken away while the shaders are still being made: the drawing finds out before the page is told
    const T = window.__night, P = WebGL2RenderingContext.prototype, link = P.linkProgram, out = {}, lose = () => document.getElementById('night').getContext('webgl2').getExtension('WEBGL_lose_context').loseContext(), go = (r, n = 700) => { for (let i = 0; i < n && !r.N.canvas; i++) { T.again(); r.step(28); } return r.N.how; };
    const r = T.rig(2); P.linkProgram = function (p) { link.call(this, p); const x = this.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }; go(r); P.linkProgram = link; out.lost = r.N.how; out.why = T.state.why; r.N.back(); out.back = go(r); out.n = document.querySelectorAll('#night').length;
    lose(); r.N.back(); out.twice = go(r, 5); r.N.start(2); out.next = go(r); document.getElementById('night').remove(); r.N.stop(); return out;
  });
  check('...found out by a shader that will not link it is still a loss and no fault for good; back once in the same match, and again in the next', soon.lost === 'filter' && soon.why === 'lost' && soon.back === 'full' && soon.n === 1 && soon.twice === 'filter' && soon.next === 'full', soon);
  const black = await page.evaluate(() => { const T = window.__night, k = document.createElement('canvas'); k.width = 640; k.height = 360; k.getContext('2d').fillRect(0, 0, 640, 360); let t = 0; Object.defineProperties(k, { videoWidth: { get: () => 640 }, videoHeight: { get: () => 360 }, readyState: { get: () => 4 }, currentTime: { get: () => ++t } }); document.body.append(k); const r = T.rig(2, k); for (let i = 0; i < 40; i++) r.step(28); const o = { how: r.N.how, why: T.state.why, n: document.querySelectorAll('#night').length }; return o; });
  check('a phone that hands over black pictures here is found out before anything is shown', black.how === 'filter' && black.why === 'black' && black.n === 0, black);
  const hp = await page.evaluate(async () => {                          // the life bar and its number, healthy to nearly out, by day and in the calmer screen
    const box = document.getElementById('hud'), out = {}; document.getElementById('stage').dataset.phase = 'play'; box.innerHTML = [0, 1, 2, 3].map((l) => `<div class="h-vitals" data-lv="${l}"><b id="hudHp">9</b><i class="h-fill">x</i></div>`).join('');
    const see = () => [...box.children].map((v) => [getComputedStyle(v.firstChild).color, getComputedStyle(v.lastChild).backgroundColor]); out.day = see(); document.body.classList.add('night'); await new Promise((k) => setTimeout(k, 400)); out.night = see(); document.body.classList.remove('night'); box.innerHTML = ''; return out;
  });
  check('low health turns amber, orange and red at night as it does by day; only the healthy white is calmer', [1, 2, 3].every((l) => String(hp.night[l]) === String(hp.day[l])) && String(hp.night[0]) !== String(hp.day[0]) && new Set(hp.night.map(String)).size === 4, hp);
  }
  check('no errors on the page', !errors.length, errors);
  await browser.close(); await srv.close(); const bad = results.filter((x) => !x).length; console.log(`${results.length - bad} of ${results.length} ok`); process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
