// Actors end-to-end checks on the module demo (headless Chromium): node test/e2e/actors.e2e.cjs
// Verifies: every demo step runs without page errors, the 12-actor crowd stays inside its share of the frame budget,
// planted feet do not slide, rigs are pooled, the life cycle (down -> gone -> materialise) and the plate rules hold.
const path = require('path');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage } = require('../../tools/browser.cjs');

const results = [];
const check = (name, ok, detail) => { results.push({ name, ok: !!ok, detail }); console.log((ok ? 'ok   ' : 'FAIL ') + name + (detail !== undefined ? '  ' + JSON.stringify(detail) : '')); };

(async () => {
  await buildPage('demo/actors.demo.js', path.join(ROOT, '.tmp', 'actors.html'));
  const srv = await startServer(0), browser = await launch();
  const { page, errors, logs } = await newPage(browser, { w: 844, h: 390 });
  try {
    await page.goto(`${srv.url}/.tmp/actors.html?test=1`, { timeout: 90000 });
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 90000 });
    const step = (s) => page.evaluate((x) => { window.__step(x); return window.__info(); }, s);

    // 1. every step of the demo runs clean
    const names = await page.evaluate(() => Object.keys(window.__demo.STEPS));
    for (const n of names) { const i = await step(n); check('step ' + n, i.errors.length === 0 && errors.length === 0, i.errors.length ? i.errors : undefined); }

    // 2. budget: twelve actors, 10 to 40 m
    for (const [q, maxCalls, maxTris] of [[2, 30, 80000], [1, 16, 45000], [0, 16, 45000]]) {
      const i = await step(`q${q}_crowd`);
      check(`crowd q${q}: 12 actors within ${maxCalls} draw calls / ${maxTris} triangles`, i.stats.actors === 12 && i.actorCalls <= maxCalls && i.actorTris <= maxTris,
        { actorCalls: i.actorCalls, actorTris: i.actorTris, frameCalls: i.calls, frameTris: i.tris });
    }

    // 3. feet stay planted, arms reach their grips
    const g = (await step('gait')).gait;
    for (const k of Object.keys(g)) check('gait ' + k + ': planted foot slides < 1.5 mm per frame, arms reach', g[k].slidePerFrame_mm < 1.5 && g[k].armOverreach_mm < 1 && g[k].plantedFrames > 60, g[k]);

    // 4. pooling: players coming and going never grow the rig count past the peak
    const pool = await page.evaluate(() => {
      const { G, Actors, sim, reset, add, eye } = window.__demo, out = [];
      reset('team', 1); eye(0, 1.5, 0, 0, 0);
      for (let round = 0; round < 6; round++) {
        G.players.forEach((p, id) => { if (!p.isMe) G.players.delete(id); });
        for (let i = 0; i < 6; i++) add({ bot: (i + round) % 4, x: i * 2 - 5, z: -8 });
        sim(0.2); out.push(Actors.stats().rigs);
      }
      return out;
    });
    check('rigs are pooled', pool[pool.length - 1] === pool[1] && pool[1] <= 18, pool);

    // 5. life cycle and the muzzle helper
    const life = await page.evaluate(() => {
      const { G, Actors, sim, reset, add, eye } = window.__demo, bus = window.__demo.bus;
      reset('team', 1); eye(0, 1.5, 0, 0, 0);
      const p = add({ bot: 2, team: 2, x: 1, z: -6, yaw: 180 });
      sim(0.5);
      const a = Actors.debug().byId.get(p.id), m = { x: 0, y: 0, z: 0 }, o = {};
      o.alive = a.rig.mesh.visible; o.muzzle = Actors.muzzle(p.id, m); o.muzzleDist = Math.hypot(m.x - 1, m.z + 6); o.muzzleY = m.y;
      p.alive = false; p.hp = 0; bus.emit('kill', { by: 'me', to: p.id, head: true, mine: true });
      sim(0.6); o.downVisible = a.rig.mesh.visible; o.downCut = a.rig.u.uFxA.value.x; o.muzzleDown = Actors.muzzle(p.id, m);
      sim(0.9); o.goneVisible = a.rig.mesh.visible;
      p.alive = true; p.hp = 100; bus.emit('spawn', { id: p.id });
      sim(0.15); o.spawnVisible = a.rig.mesh.visible; o.spawnCut = a.rig.u.uFxA.value.x;
      sim(0.6); o.spawnDone = a.rig.u.uFxA.value.x;
      return o;
    });
    check('alive actor is drawn and reports its muzzle', life.alive && life.muzzle && life.muzzleDist > 0.3 && life.muzzleDist < 1.3 && life.muzzleY > 1.1 && life.muzzleY < 1.7, life);
    check('tagged: still dissolving at 0.6 s, gone by 1.5 s, no muzzle while down', life.downVisible && !life.goneVisible && !life.muzzleDown, life);
    check('spawn: materialise sweep, then solid', life.spawnVisible && life.spawnCut < 1.2 && life.spawnDone >= 2, life);

    // 6. plates: friends always, foes only while targeted or freshly hurt by me
    const plates = await page.evaluate(() => {
      const { G, Actors, sim, reset, add, eye } = window.__demo, bus = window.__demo.bus, S = Actors.debug(), o = {};
      reset('team', 1); eye(0, 1.5, 0, 0, 0);
      const friend = add({ bot: 1, team: 1, x: -2, z: -7, yaw: 180 }), foe = add({ bot: 1, team: 2, x: 2, z: -7, yaw: 180 });
      sim(0.6);
      const af = S.byId.get(friend.id), ae = S.byId.get(foe.id);
      o.friend = +af.plate.toFixed(2); o.foe = +ae.plate.toFixed(2);
      G.self.target = { id: foe.id, dist: 7, zone: 'body' }; sim(0.4); o.foeTargeted = +ae.plate.toFixed(2);
      G.self.target = null; sim(0.8); o.foeAfter = +ae.plate.toFixed(2);
      bus.emit('damage', { to: foe.id, by: 'me', amt: 20, zone: 'body', mine: true, absorbed: 0 }); sim(0.4); o.foeHurt = +ae.plate.toFixed(2);
      sim(2.4); o.foeLater = +ae.plate.toFixed(2);
      o.friendTint = af.tint; o.foeTint = ae.tint;
      return o;
    });
    check('plate rule', plates.friend > 0.9 && plates.foe < 0.05 && plates.foeTargeted > 0.9 && plates.foeAfter < 0.05 && plates.foeHurt > 0.9 && plates.foeLater < 0.05 && plates.friendTint !== plates.foeTint, plates);

    // 7. AR: people are markers (no body), drones keep their bodies
    const ar = await page.evaluate(() => {
      window.__step('ar');
      const S = window.__demo.Actors.debug(), o = { markers: 0, bodies: 0, people: 0 };
      S.list.forEach((a) => { if (a.p.bot === 0) { o.people++; if (!a.rig) o.markers++; } else if (a.rig && a.rig.mesh.visible) o.bodies++; });
      return o;
    });
    check('AR: people are markers, drones are bodies', ar.people === 3 && ar.markers === 3 && ar.bodies === 3, ar);
    check('no page errors or console noise', errors.length === 0 && logs.length === 0, { errors, logs: logs.slice(0, 5) });
  } catch (e) { check('run', false, String(e && e.stack || e)); }
  await browser.close(); await srv.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} checks passed`);
  process.exit(bad.length ? 1 : 0);
})();
