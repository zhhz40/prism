// One light through everything a match does, in the built game (needs dist/): node test/e2e/join.cjs [match | yard]
// (on a busy machine one part at a time: match = the ladder and the new place, yard = to the yard and back)
// A practice match in the real world, the room's picture pinned to a plain grey one. The quality ladder goes to its lowest step and up again, the player
// is put somewhere else as a respawn does, the match is left for the training yard and the yard for the real world again.
// After each of these the light of the place is still the Engine's one object with sound numbers in it, and the weapon in
// the hands is as bright as before. (A lost 3D view: test/e2e/app.cjs --only regained.)
// Run it through the slot script like every browser suite.
const { launch, newPage, sleep } = require('../../tools/browser.cjs');
const { startServer } = require('../../tools/serve.cjs');
const PART = process.argv[2] || '';
let failed = 0, total = 0; const T0 = Date.now();
function check(name, ok, detail) { total++; if (!ok) failed++; console.log(`${ok ? 'ok  ' : 'FAIL'}  ${((Date.now() - T0) / 1000).toFixed(0).padStart(3)} s  ${name}${!ok && detail !== undefined ? '  -> ' + JSON.stringify(detail).slice(0, 700) : ''}`); }
async function until(page, fn, arg, ms = 8000) { try { await page.waitForFunction(fn, arg, { timeout: ms, polling: 50 }); return true; } catch (e) { return false; } }
const phone = () => { setInterval(() => { const e = new Event('deviceorientation'); e.alpha = 180; e.beta = 0; e.gamma = -88; e.absolute = false; window.dispatchEvent(e); }, 16); };

/** In the page: the weapon alone on a black ground (how much of the picture it fills, how bright it is), and the light of the place. */
function look() {
  return new Promise((ok, no) => requestAnimationFrame(() => { try {
    const { ctx, mods, G } = window.__pt, R = ctx.R, r = R.renderer, was = r.getClearAlpha(), hue = r.getClearColor(new window.THREE.Color()); R.world.visible = false; r.setClearColor(0x000000, 0); mods.Engine.render(0.016, G.now);
    const g = r.getContext(), w = g.drawingBufferWidth, h = g.drawingBufferHeight, px = new Uint8Array(w * h * 4); g.readPixels(0, 0, w, h, g.RGBA, g.UNSIGNED_BYTE, px); R.world.visible = true; r.setClearColor(hue, was);
    let n = 0, sum = 0; for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 200) { n++; sum += px[i] + px[i + 1] + px[i + 2]; }
    const L = R.roomLight, s = mods.Engine.stats(), nums = [L.v, L.soft, L.share, L.view, ...L.dir.toArray(), ...L.key.toArray(), ...L.fill.toArray(), ...L.axis.toArray()], men = [];
    for (const a of mods.Actors.debug().list || []) { const u = a.rig && a.rig.mesh && a.rig.mesh.material && a.rig.mesh.material.uniforms; if (u && u.uSunCol) men.push(...u.uSunCol.value.toArray(), ...u.uSky.value.toArray()); }
    if (!window.__L0) window.__L0 = L;
    ok({ part: +(n / w / h).toFixed(3), light: +(sum / 3 / Math.max(1, n)).toFixed(1), same: L === window.__L0, sound: nums.every(Number.isFinite) && men.every(Number.isFinite), view: L.view, env: !!L.env, key: L.key.toArray().map((v) => +v.toFixed(3)),
      ar: R.isAR, q: s.quality, tier: s.tier, men: men.length });
  } catch (e) { no(e); } }));
}

(async () => {
  const b = await launch(), srv = await startServer(0), { page, errors } = await newPage(b); await page.addInitScript(phone);
  try {
    await page.goto(srv.url + '/dist/index.html?test=1'); await until(page, () => window.__pt && window.__pt.ready, null, 30000);
    const start = (world) => page.evaluate((world) => { window.__calm = 0; window.__pt.mods.Flow.practice({ mode: 'ffa', world, botCount: 1, botLevel: 0, mins: 5 }); }, world);
    const still = () => until(page, () => { const w = window, p = w.__pt.G.phase === 'play' && w.__pt.mods.Viewmodel._dbg.probe(); w.__calm = p && p.real ? (w.__calm || 0) + 1 : 0; return w.__calm > 5; }, null, 60000);
    const settled = async () => { let a = await page.evaluate(look); for (let i = 0; i < 8; i++) { await sleep(400); const q = await page.evaluate(look); const same = Math.abs(q.light / a.light - 1) < 0.015 && q.part > 0.02; a = q; if (same) break; } return a; };
    const like = (p, q, by) => q.part > 0.8 * p.part && q.part < 1.25 * p.part && Math.abs(q.light / p.light - 1) < by;
    const home = async () => { await page.evaluate(() => window.__pt.mods.Flow.leave()); await until(page, () => window.__pt.G.phase === 'home', null, 8000); await sleep(400); };

    await start('ar'); check('real world: the weapon is in the hands', await still());
    await page.evaluate(() => window.__pt.mods.Engine.pinCamLight(120, 120, 120)); await sleep(400);      // a fixed picture of the room: what the game learns of a place goes on changing for a while, and nothing could be compared
    const a = await settled();
    check('the light of the place is there, with sound numbers, and the camera does not look against a light it cannot see', a.sound && a.ar && a.view === 1 && a.part > 0.02, a);

    if (PART !== 'yard') {
    // ---- the quality ladder down to its last step and up again
    const steps = await page.evaluate(() => { const E = window.__pt.mods.Engine; let n = 0; while (n < 12 && E.tier(n + 1)) n++; return n; }); await sleep(500);
    const low = await settled();
    check('the ladder is at its lowest step: quality 0', steps >= 2 && low.q === 0 && low.tier === steps, { steps, low });
    check('... the same light, and the weapon about as bright (within a fifth)', low.same && low.sound && like(a, low, 0.2), [a, low]);
    await page.evaluate((t) => window.__pt.mods.Engine.tier(t), a.tier); await sleep(500); const up = await settled();
    check('up again: the quality of before, and the weapon as bright as before', up.q === a.q && up.same && up.sound && like(a, up, 0.03), [a, up]);

    // ---- put somewhere else, as a respawn does
    const moved = await page.evaluate(() => { const { G, mods } = window.__pt, s = G.self; window.__calm = 0; return mods.Host._place(G.meId, s.x + 1.5, s.z + 1, s.yaw); }); await sleep(900);
    check('a new place in the match: the weapon is in the hands again', moved && await still()); const re = await settled();
    check('... lit as before', re.same && re.sound && like(a, re, 0.03), [a, re]);

    }
    if (PART !== 'match') {
    // ---- to the training yard and back
    await home(); await start('sim'); check('training yard: the weapon is in the hands', await still()); const yard = await settled();
    const sun = await page.evaluate(() => { const A = window.__pt.mods.Arena3D, l = A && A.info().light; return l ? l.key : null; });
    check('the yard has the same one light, its key is the photographed sun, nothing is looked against and the place itself is the mirror picture', yard.same && yard.sound && !yard.ar && yard.view === 1 && !yard.env && !!sun && yard.key.every((v, i) => Math.abs(v - sun[i]) < 0.02), { yard, sun });
    await home(); await start('ar'); check('the real world again: the weapon is in the hands', await still()); const back = await settled();
    check('... lit as before the yard: nothing of the yard is left in the light', back.same && back.sound && back.ar && like(a, back, 0.03) && back.key.every((v, i) => Math.abs(v - a.key[i]) < 0.02), [a, back]);
    }
    check('no page errors', !errors.length, errors);
  } catch (e) { check('ran to the end', false, String(e && e.stack || e).split('\n').slice(0, 3).join(' | ')); }
  try { for (const c of b.contexts()) await c.close(); await srv.close(); await b.close(); } catch (e) { /* cut off from outside */ }
  console.log(`${total - failed}/${total} checks passed`); process.exit(failed ? 1 : 0);
})();
