// Actors end-to-end checks on the module demo (headless Chromium): node test/e2e/actors.e2e.cjs
// Verifies: every demo step runs without page errors, the 12-actor crowd stays inside its share of the frame budget,
// planted feet do not slide, rigs are pooled, the life cycle (down -> gone -> materialise) and the plate rules hold,
// and Last Stand's boss (size, tint, card, slow fall), hover rigs and upgrade canisters (SPEC 11.3, 13.7).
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
    // 8. Last Stand: the boss
    const boss = await page.evaluate(() => {
      const { G, Actors, sim, reset, add, eye, C } = window.__demo, bus = window.__demo.bus, S = Actors.debug(), o = {};
      reset('horde', 0); window.__demo.setWorld(false); eye(0, 1.62, 0, 0, 8);
      const def = C.bossOf('colossus');
      const p = add({ name: 'COLOSSUS', bot: 3, team: 2, wave: true, boss: 'colossus', hpMax: def.hp, hp: def.hp * 0.25, x: 0, z: -12, yaw: 180 });
      const d = add({ name: 'Rook', bot: 2, team: 2, wave: true, x: 4, z: -12, yaw: 180 });
      const odd = add({ name: 'ODD', bot: 3, team: 2, wave: true, boss: 'nobody', hpMax: 'x', hp: 50, x: -5, z: -12, yaw: 180 });
      sim(1.0);
      const a = S.byId.get(p.id), e = S.byId.get(d.id), u = S.byId.get(odd.id), m = { x: 0, y: 0, z: 0 }, md = { x: 0, y: 0, z: 0 };
      o.size = def.size; o.scale = a.rig.mesh.scale.x; o.droneScale = e.rig.mesh.scale.x; o.tint = a.tint; o.wantTint = def.tint; o.droneTint = e.tint;
      o.hp = +a.hp.toFixed(3); o.plate = +a.plate.toFixed(2); o.dronePlate = +e.plate.toFixed(2); o.trim = a.rig.u.uSel.value.y; o.droneTrim = e.rig.u.uSel.value.y;
      o.hover = a.rig.u.uSel.value.z; o.look = a.rig.u.uFxA.value.w;
      Actors.muzzle(p.id, m); Actors.muzzle(d.id, md); o.muzzleY = +m.y.toFixed(2); o.droneMuzzleY = +md.y.toFixed(2);
      const card = S.atlas.map.get(a.plateKey); o.card = card ? [card.kind, card.name] : null;
      o.oddScale = u.rig.mesh.scale.x; o.oddHp = +u.hp.toFixed(2);
      // the card: one mode-6 quad above the head, its bar fed with hp / hpMax
      const A = S.over.arr; o.cards = 0;
      for (let i = 0; i < S.over.n; i++) if (A[i * 20 + 5] === 6 && Math.abs(A[i * 20] - p.x) < 0.01) { o.cards++; o.cardY = +A[i * 20 + 1].toFixed(2); o.cardHp = +A[i * 20 + 14].toFixed(3); o.cardW = Math.round(A[i * 20 + 3]); }
      // falls more slowly than a drone
      p.alive = false; p.hp = 0; bus.emit('kill', { by: 'me', to: p.id, head: false, mine: true });
      d.alive = false; d.hp = 0; bus.emit('kill', { by: 'me', to: d.id, head: false, mine: true });
      sim(1.5); o.bossAt15 = a.rig.mesh.visible; o.droneAt15 = e.rig.mesh.visible; o.plateDown = +a.plate.toFixed(2);
      sim(0.9); o.bossAt24 = a.rig.mesh.visible;
      // the same rig serves an ordinary drone afterwards at life size
      G.players.delete(p.id); G.players.delete(odd.id); sim(0.1);
      const n = add({ name: 'Next', bot: 1, team: 2, x: 0, z: -8, yaw: 180 }); sim(0.3);
      o.reuseScale = S.byId.get(n.id).rig.mesh.scale.x; o.reuseTrim = S.byId.get(n.id).rig.u.uSel.value.y; o.reuseLook = S.byId.get(n.id).rig.u.uFxA.value.w;
      return o;
    });
    check('boss: the drone rig at its size, in its tint, with the boss trim', boss.scale === boss.size && boss.droneScale === 1 && boss.tint === boss.wantTint && boss.droneTint !== boss.tint && boss.trim === 4 && boss.droneTrim === 2 && boss.look === 1 && boss.hover === 0, boss);
    check('boss: card always shown, bar = hp / hpMax, above the head', boss.plate > 0.9 && boss.dronePlate < 0.05 && Math.abs(boss.hp - 0.25) < 0.01 && boss.cards === 1 && Math.abs(boss.cardHp - 0.25) < 0.01 && boss.cardY > 1.87 * boss.size && boss.cardW >= 180 && boss.card && boss.card[0] === 1 && boss.card[1] === 'COLOSSUS', boss);
    check('boss: muzzle scales with it', Math.abs(boss.muzzleY / boss.droneMuzzleY - boss.size) < 0.25, { boss: boss.muzzleY, drone: boss.droneMuzzleY });
    check('boss: goes down slowly (still there at 1.5 s when a drone is gone, gone by 2.4 s), card leaves with it', boss.bossAt15 && !boss.droneAt15 && !boss.bossAt24 && boss.plateDown < 0.05, boss);
    check('boss: an unknown boss id or a junk hpMax is still drawn (boss size 1.8, bar from the usual 100)', boss.oddScale === 1.8 && boss.oddHp === 0.5, { scale: boss.oddScale, hp: boss.oddHp });
    check('boss: its rig goes back to the pool and serves a drone at life size', boss.reuseScale === 1 && boss.reuseTrim === 1 && boss.reuseLook === 0, { scale: boss.reuseScale, trim: boss.reuseTrim });

    // 9. real world: drones are hover rigs (SPEC 11.3), the boss too
    const hov = await page.evaluate(() => {
      const { Actors, sim, reset, add, eye, C } = window.__demo, S = Actors.debug(), o = {};
      reset('horde', 0); window.__demo.setWorld(true); eye(0, 1.62, 0, 0, 0);
      const d = add({ name: 'Rook', bot: 2, team: 2, x: -2, z: -8, yaw: 180, vx: 2 }), b = add({ name: 'LANCER', bot: 3, team: 2, boss: 'lancer', hpMax: 1100, hp: 1100, x: 2, z: -10, yaw: 180 });
      sim(0.8);
      const a = S.byId.get(d.id), ab = S.byId.get(b.id);
      o.hover = a.rig.u.uSel.value.z; o.bossHover = ab.rig.u.uSel.value.z; o.bossScale = ab.rig.mesh.scale.x; o.thrusterY = +a.pt[13].toFixed(2); o.bossThrusterY = +ab.pt[13].toFixed(2);
      o.legs = a.legReach; o.hipY = +a.rig.bones[0].position.y.toFixed(2);
      window.__demo.setWorld(false); sim(0.1); o.simHover = a.rig.u.uSel.value.z;
      return o;
    });
    check('real world: drones and the boss float on a thruster, the range keeps legs', hov.hover === 1 && hov.bossHover === 1 && hov.simHover === 0 && hov.bossScale === 1.9 && hov.thrusterY > 0.35 && hov.thrusterY < 0.75 && hov.bossThrusterY > hov.thrusterY * 1.6, hov);

    // 10. upgrade targets: canisters, not drones
    const perk = await page.evaluate(() => {
      const { G, Actors, sim, reset, add, eye, C } = window.__demo, bus = window.__demo.bus, S = Actors.debug(), o = { cans: [], gaps: [] };
      const offer = (ids, r) => ids.map((id, i) => { const an = (i - 1) * 24 * Math.PI / 180; return add({ id: 'u' + i + '_' + (++o.n), name: C.PERKS[id] ? C.PERKS[id].name.toUpperCase() : 'WHAT', bot: 1, team: 2, wave: true, perk: id, hp: 1, x: Math.sin(an) * r, z: -Math.cos(an) * r, yaw: 0 }); });
      o.n = 0;
      for (const ar of [false, true]) {
        reset('horde', 0); window.__demo.setWorld(ar); eye(0, 1.62, 0, 0, -4);
        const ps = offer(['medic', 'overclock', 'plating'], 3.5); sim(1.0);
        const A = S.over.arr; let widest = 0, cards = 0;
        for (let i = 0; i < S.over.n; i++) if (A[i * 20 + 5] === 6) { cards++; widest = Math.max(widest, A[i * 20 + 3] * S.perkBw / 256); }
        o.gaps.push({ ar, cards, widest: Math.round(widest), gap: Math.round(S.pxTan * Math.tan(24 * Math.PI / 180)) });
        if (ar) continue;
        const a = S.byId.get(ps[0].id), m = { x: 0, y: 0, z: 0 };
        o.kind = a.kind; o.rig = !!a.rig; o.can = !!(a.can && a.can.mesh.visible); o.y = +a.can.mesh.position.y.toFixed(2); o.tint = a.tint; o.wantTint = C.PERKS.medic.tint; o.muzzle = Actors.muzzle(ps[0].id, m);
        const card = S.atlas.map.get(a.plateKey); o.card = card ? [card.kind, card.name, card.text] : null;
        const spin0 = a.can.mesh.rotation.y; sim(0.5); o.turns = a.can.mesh.rotation.y !== spin0;
        // shots and tags do nothing to it
        bus.emit('damage', { to: ps[0].id, by: 'me', amt: 20, zone: 'body', mine: true, absorbed: 0 }); bus.emit('kill', { by: 'me', to: ps[0].id, head: false, mine: true }); bus.emit('shot', { by: ps[0].id, w: 'pulse', o: [0, 1, 0], d: [0, 0, -1], len: 5 });
        sim(0.4); o.afterHit = a.can.mesh.visible && a.state === 0;
        // five offers in a row: three canisters serve them all, and nothing is left on screen afterwards
        for (let round = 0; round < 5; round++) {
          G.players.forEach((q, id) => { if (q.perk) G.players.delete(id); }); sim(0.1);
          offer(['siphon', 'medic', round % 2 ? 'plating' : 'overclock'], 6); sim(0.3); o.cans.push(Actors.stats().cans);
        }
        G.players.forEach((q, id) => { if (q.perk) G.players.delete(id); }); sim(0.1);
        o.left = S.list.filter((q) => q.can).length; o.pooled = S.canPool.length; o.shown = S.canPool.filter((c) => c.mesh.visible).length;
        // an id nobody knows is a plain canister, not a crash
        const odd = offer(['what'], 4)[0]; sim(0.3); o.odd = S.byId.get(odd.id).kind; o.oddDrawn = S.byId.get(odd.id).can.mesh.visible;
      }
      return o;
    });
    check('upgrade target: a canister (no drone rig) about 1.1 m up in its tint, turning, with no muzzle', perk.kind === 3 && !perk.rig && perk.can && perk.y > 1.0 && perk.y < 1.2 && perk.tint === perk.wantTint && perk.turns && !perk.muzzle, perk);
    check('upgrade target: two-line card (name, what it does)', perk.card && perk.card[0] === 2 && perk.card[1] === 'MEDIC' && perk.card[2] === 'Full health and a life back', perk.card);
    check('upgrade target: shots and tags leave it alone', perk.afterHit === true);
    check('upgrade targets: canisters are pooled', perk.cans.every((n) => n === 3) && perk.left === 0 && perk.pooled === 3 && perk.shown === 0, { cans: perk.cans, left: perk.left, pooled: perk.pooled, shown: perk.shown });
    check('upgrade target: an unknown id is still a canister', perk.odd === 3 && perk.oddDrawn === true);
    for (const g of perk.gaps) check(`upgrade cards ${g.ar ? 'over the camera' : 'on the range'}: three, none wider than the 24 degree gap`, g.cards === 3 && g.widest > 100 && g.widest <= g.gap, g);

    // 11. the busiest Last Stand picture: a boss, four escorts and three upgrade targets (SPEC 1.1: frame <= 140 calls, 250k triangles)
    for (const [name, maxCalls, maxTris] of [['q2_laststand', 30, 90000], ['q1_laststand', 16, 60000], ['q0_laststand', 16, 45000], ['q2_arlaststand', 30, 90000]]) {
      const i = await step(name);
      check(`${name}: boss + 4 escorts + 3 targets within ${maxCalls} draw calls / ${maxTris} triangles (frame within 140 / 250000)`,
        i.stats.actors === 8 && i.actorCalls <= maxCalls && i.actorTris <= maxTris && i.calls <= 140 && i.tris <= 250000, { actorCalls: i.actorCalls, actorTris: i.actorTris, frameCalls: i.calls, frameTris: i.tris });
    }
    check('no page errors or console noise', errors.length === 0 && logs.length === 0, { errors, logs: logs.slice(0, 5) });
  } catch (e) { check('run', false, String(e && e.stack || e)); }
  await browser.close(); await srv.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} checks passed`);
  process.exit(bad.length ? 1 : 0);
})();
