// The figures end to end (headless Chromium, demo/actors-room.demo.js): node test/e2e/actors-figures.e2e.cjs [part]
// Parts: life (stand-ins until the pack arrives, then figures, one draw call each, down and back, plates, friends), cost (draw
// calls and triangles of eight bots and a leader at each quality tier, nothing drawn or moved for figures out of the picture).
const path = require('path'), fs = require('fs');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { newPage } = require('../../tools/browser.cjs');
const { chromium } = require('playwright');
const { ARGS } = require('../../tools/artest.cjs');
const results = [], PART = process.argv[2] || 'all';
const check = (name, ok, detail) => { results.push(!!ok); console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail !== undefined ? '  ' + JSON.stringify(detail) : '')); };
(async () => {
  await buildPage('demo/actors-room.demo.js', path.join(ROOT, '.tmp', 'actors-room.html'));
  for (const f of ['trooper-pack.js', 'range-pack.js']) if (fs.existsSync(path.join(ROOT, 'assets', f))) fs.copyFileSync(path.join(ROOT, 'assets', f), path.join(ROOT, '.tmp', f));
  const srv = await startServer(0), browser = await chromium.launch({ args: ARGS });
  const { page, errors, logs } = await newPage(browser, { w: 640, h: 300 });
  const lost = []; page.on('response', (r) => { if (r.status() >= 400) lost.push(r.url()); });
  try {
    await page.goto(`${srv.url}/.tmp/actors-room.html?test=1&robots=1`, { timeout: 90000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
    const calls = (o) => page.evaluate((x) => {
      const { begin, add, at, face, run, Engine } = window.__demo; begin('ffa', 0); const base = Engine.stats(); add(Object.assign({ name: 'One', bot: 2, yaw: face(-20) }, at(5, 0), x)); run(1.4); const s = Engine.stats();
      return { calls: s.calls - base.calls, tris: s.triangles - base.triangles };
    }, o || {});
    if (PART === 'all' || PART === 'life') {
      const o = await page.evaluate(async () => {
        const { begin, add, at, face, run, emit, Actors, Trooper, want } = window.__demo, S = Actors.debug(), out = {};
        begin('ffa', 0); const p = add(Object.assign({ name: 'One', bot: 2, yaw: face(0) }, at(5, 0))); run(0.6);
        out.before = { state: Trooper.info().state, kind: S.byId.get(p.id).kind, seen: S.byId.get(p.id).rig.mesh.visible };
        want(); for (let i = 0; i < 400 && Trooper.info().state === 'loading'; i++) await new Promise((r) => setTimeout(r, 50));
        run(0.4); const a = S.byId.get(p.id), m = { x: 0, y: 0, z: 0 };
        out.after = { state: Trooper.info().state, err: Trooper.info().err, kind: a.kind, seen: a.rig.mesh.visible, list: S.list.length, muzzle: Actors.muzzle(p.id, m), y: +m.y.toFixed(2), ahead: +Math.hypot(m.x - p.x, m.z - p.z).toFixed(2) };
        emit.down(p, false); run(0.6); out.down = { seen: a.rig.mesh.visible, head: +a.pt[1].toFixed(2), muzzle: Actors.muzzle(p.id, m) }; run(4.5); out.gone = a.rig ? a.rig.mesh.visible : false;
        emit.spawn(p); run(0.1); out.back = { seen: a.rig.mesh.visible, fade: +a.rig.u.uFade.value.toFixed(2) }; run(1.5); out.whole = { fade: a.rig.u.uFade.value, head: +a.pt[1].toFixed(2), muzzle: Actors.muzzle(p.id, m) };
        return out;
      });
      check('until the pack is there a stand-in is drawn', o.before.state === 'idle' && o.before.kind !== o.after.kind && o.before.seen, o.before);
      check('then the same player is a figure with a muzzle at the end of its barrel', o.after.state === 'ready' && o.after.seen && o.after.list === 1 && o.after.muzzle === true && o.after.y > 1.15 && o.after.y < 1.65 && o.after.ahead > 0.45 && o.after.ahead < 1.15, o.after);
      check('tagged: it is still there while it falls, without a muzzle, and is gone later', o.down.seen && !o.down.muzzle && o.down.head < 1.4 && !o.gone, { down: o.down, gone: o.gone });
      check('back again: it fades in and stands whole', o.back.seen && o.back.fade < 1 && o.whole.fade === 1 && o.whole.head > 1.45 && o.whole.muzzle === true, { back: o.back, whole: o.whole });
      const kinds = [];
      for (const w of ['pulse', 'wasp', 'scatter', 'longshot', 'spark', 'monsoon', 'edge']) kinds.push([w, (await calls({ w })).calls]);
      check('whatever it carries, a figure is one draw call (its soft shadow on the floor, its name and marks are shared by all)', kinds.every((k) => k[1] === kinds[0][1] && k[1] <= 6), kinds);
      const bosses = await page.evaluate(() => {
        const { begin, add, at, face, run, emit, Actors, C, G } = window.__demo, S = Actors.debug(), out = {};
        begin('horde', 3); C.BOSSES.forEach((b, i) => add(Object.assign({ name: b.name, bot: 3, team: 2, wave: true, boss: b.id, hpMax: b.hp, hp: b.hp, yaw: face(0) }, at(14, (i - 2) * 13)))); run(0.8);
        G.players.forEach((p) => { if (!p.boss) return; const a = S.byId.get(p.id); out[p.boss] = { size: a.rig.mesh.scale.x, tris: a.rig.mesh.geometry.userData.tris, id: a.rig.mesh.geometry.id, plates: a.mo.plate.map((q) => q.s) }; });
        G.players.forEach((p) => { if (p.boss) p.hp = p.hpMax * 0.5; }); run(0.5); G.players.forEach((p) => { if (p.boss) out[p.boss].half = S.byId.get(p.id).mo.plate.map((q) => q.s > 0); });
        G.players.forEach((p) => { if (p.boss) p.hp = p.hpMax * 0.2; }); run(0.5); G.players.forEach((p) => { if (p.boss) out[p.boss].low = S.byId.get(p.id).mo.plate.map((q) => q.s > 0); });
        G.players.forEach((p) => { if (p.boss) emit.down(p, false); }); run(0.05); G.players.forEach((p) => { if (p.boss) out[p.boss].way = S.byId.get(p.id).downWay; }); return out;
      });
      const B = Object.values(bosses);
      check('the five: each in a body of its own and at its size', new Set(B.map((b) => b.id)).size === 5 && bosses.colossus.size === 2.2 && bosses.anvil.size === 1.8, bosses);
      check('the five: one plate is shot off below two thirds, the second below one third', B.every((b) => b.half[0] && !b.half[1] && b.low[0] && b.low[1]));
      check('the five: not all go down the same way', new Set(B.map((b) => b.way)).size >= 3, B.map((b) => b.way));
      const f = await page.evaluate(() => {
        const { begin, add, at, face, run, Actors, Trooper } = window.__demo, S = Actors.debug();
        begin('team', 0); const q = [[1, 'stock'], [2, 'stock']].map(([team, skin], i) => add(Object.assign({ name: 'P' + i, bot: 0, team, skin, yaw: face(0) }, at(5, i * 20 - 10)))); run(0.6); const o = q.map((p) => { const a = S.byId.get(p.id); return { kind: a.kind, fig: !!(a.rig && a.rig.u.uTint), patch: a.rig && a.rig.u.uTint ? a.rig.u.uTint.value[6].toArray().map((v) => +v.toFixed(3)) : null }; }); return o;
      });
      check('friends in the real world stay marks', f.every((x) => !x.fig), f);
      const g = await page.evaluate(async () => { await window.__step('sim_friends'); const S = window.__demo.Actors.debug(); return S.list.map((a) => ({ fig: !!(a.rig && a.rig.u.uTint), patch: a.rig && a.rig.u.uTint ? a.rig.u.uTint.value[6].toArray().map((v) => +v.toFixed(3)).join() : '', metal: a.rig && a.rig.u.uTint ? a.rig.u.uTint.value[8].toArray().map((v) => +v.toFixed(3)).join() : '' })); });
      check('friends in the training yard are figures in their team colour, with the finish they chose', g.length === 4 && g.every((x) => x.fig) && g[0].patch === g[1].patch && g[0].patch !== g[2].patch && g[1].metal !== g[0].metal, g);
    }
    if (PART === 'all' || PART === 'cost') {
      await page.evaluate(async () => { const { Trooper, want } = window.__demo; want(); for (let i = 0; i < 400 && Trooper.info().state === 'loading'; i++) await new Promise((r) => setTimeout(r, 50)); });
      // the most: what the machines before them took in the same scene, and one for the soft shadows on the floor (all in one draw).
      // Top tier: a far figure is drawn once more for its outline (a call each, few triangles); the lower tiers draw the line in the figure's own shader.
      for (const [q, maxCalls, maxTris] of [[2, 31, 70100], [1, 12, 30100], [0, 12, 19500]]) {
        const i = await page.evaluate(async (x) => { await window.__step(`q${x}_budget`); const { G, Actors } = window.__demo; return Object.assign(window.__info(), { casts: [...G.players.values()].map((p) => Actors.figure(p.id)).filter((a) => a && a.rig).map((a) => [a.casts, a.rig.mesh.castShadow && a.rig.mesh.visible, a.dist < 14]) }); }, q);
        check(`eight bots and a leader, tier ${q}: at most ${maxCalls} draw calls and ${maxTris} triangles`, i.actors.calls <= maxCalls && i.actors.triangles <= maxTris && !i.errors.length, { actors: i.actors, errors: i.errors });
        check(`the floor is told who is in the shadow map, tier ${q}`, i.casts.length > 5 && i.casts.every((c) => c[0] === c[1] && (c[0] || !c[2] || q < 2)) && i.casts.some((c) => c[0]) === q > 1, i.casts.map((c) => +c[0]));
      }
      const h = await page.evaluate(async () => {
        const { begin, add, at, face, run, Actors } = window.__demo, S = Actors.debug(); await window.__step('d6'); begin('ffa', 0);
        const near = add(Object.assign({ name: 'Near', bot: 2, yaw: face(0) }, at(5, 0))), back = add(Object.assign({ name: 'Back', bot: 2, yaw: face(0) }, at(6, 180))); run(0.8);
        const ab = S.byId.get(back.id), an = S.byId.get(near.id), row = Array.from(ab.rig.u.uB.value); run(0.5); return { casts: ab.casts, back: ab.rig.mesh.visible, near: an.rig.mesh.visible, still: row.every((v, i) => v === ab.rig.u.uB.value[i]), muzzle: Actors.muzzle(back.id, { x: 0, y: 0, z: 0 }) };
      });
      // far away too, and at 60 and 120 pictures a second: the bones of somebody who walks are new in each one (SPEC 14.13)
      const w = await page.evaluate(async () => {
        const { begin, add, at, face, run, Actors, G } = window.__demo, S = Actors.debug(), out = {}; begin('ffa', 0);
        const l = [5, 30, 60].map((d) => add(Object.assign({ name: 'At' + d, bot: 2, yaw: face(90) }, at(d, 0)))); run(0.8);
        for (const hz of [60, 120]) out[hz] = l.map((p) => { let still = 0; const a = S.byId.get(p.id); for (let i = 0; i < 40; i++) { const was = Array.from(a.rig.u.uB.value); p.x += 2 / hz; p.rx = p.x; G.now += 1 / hz; Actors.update(1 / hz, G.now); if (i > 4 && was.every((v, k) => v === a.rig.u.uB.value[k])) still++; } return [a.rig.lod, still]; });
        return out;
      });
      check('somebody who walks is moved in every picture, 5, 30 and 60 m away, at 60 and at 120 a second', [60, 120].every((hz) => w[hz].every((x) => x[1] === 0)) && w[60][2][0] > w[60][0][0], w);
      check('a figure behind me is neither drawn nor moved, its muzzle is still known', h.near && !h.back && !h.casts && h.still && h.muzzle === true, h);
    }
    check('no page errors or console noise', errors.length === 0 && logs.length === 0, { errors, logs: logs.slice(0, 5), lost });
  } catch (e) { check('run', false, String(e && e.stack || e)); }
  await browser.close(); await srv.close();
  const bad = results.filter((r) => !r).length; console.log(bad ? `${bad} of ${results.length} FAILED` : `all ${results.length} passed`); process.exit(bad ? 1 : 0);
})();
