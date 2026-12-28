// Actors end-to-end checks on the module demo (headless Chromium): node test/e2e/actors.e2e.cjs
// Verifies: every demo step runs without page errors, the 12-actor crowd stays inside its share of the frame budget,
// an operator's planted feet do not slide, rigs are pooled, the life cycle (down -> gone -> materialise) and the plate rules hold,
// Last Stand's boss (size, tint, card, slow fall) and upgrade canisters (SPEC 11.3, 13.7), and the drones (SPEC 13.21):
// they hover in both worlds and fill the host's hit volumes, the emitter leads the hull onto the aim, they bank, flinch,
// list when badly hurt, go dark and drop when tagged, arrive from above, every boss has its own accent, their plates
// are thin, and what the module lights itself follows Engine.camLight.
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

    // 6b. the play screen and the plates (SPEC 13.18, "every fact once"): a bot in my sights has its health under the dot, so nothing hangs over its
    //     head meanwhile; a person keeps the plate. Nothing hangs over anybody while the results stand, and no bot's name lies under what is written
    const once = await page.evaluate(() => {
      const { G, Actors, R, sim, reset, add, eye, mods } = window.__demo, bus = window.__demo.bus, S = Actors.debug(), o = {};
      window.__demo.setWorld(false); reset('team', 1); eye(0, 1.5, 0, 0, 0);
      const bot = add({ name: 'Echo', bot: 2, team: 2, x: -2, z: -7, yaw: 180 }), man = add({ name: 'Mara', bot: 0, team: 2, x: 2, z: -7, yaw: 180 }), mate = add({ name: 'Brick', bot: 1, team: 1, x: 0, z: -9, yaw: 180 });
      const quads = (p) => { const a = S.byId.get(p.id), A = S.over.arr; let n = 0; for (let i = 0; i < S.over.n; i++) { const q = i * 20, m = A[q + 5]; if ((m === 2 || m === 4) && Math.abs(A[q] - a.pt[6]) < 0.01 && Math.abs(A[q + 2] - a.pt[8]) < 0.01) n++; } return n; };
      const all = () => { const A = S.over.arr; let n = 0; for (let i = 0; i < S.over.n; i++) { const m = A[i * 20 + 5]; if (m === 2 || m === 4 || m === 5 || m === 6) n++; } return n; };
      const aim = (p) => { G.self.target = p ? { id: p.id, dist: 7, zone: 'body' } : null; };
      sim(0.6);
      aim(bot); sim(0.4); o.alone = quads(bot);                                    // this page without a play screen: as it was
      // a stand-in that answers as the play screen does (hud.js, Hud.aims): who is in my sights now, or was half a second ago; not through a scope
      let aimed = null, scoped = false, box = null; mods.Hud = { marked: () => false, aims: (id) => !scoped && ((!!G.self.target && G.self.target.id === id) || id === aimed), written: (x0, y0, x1, y1) => !!box && x1 > box[0] && x0 < box[2] && y1 > box[1] && y0 < box[3] };
      aim(null); sim(1); aim(bot); sim(1 / 60); o.first = quads(bot);                 // the frame in which it comes into the sights
      aimed = bot.id; sim(0.4); o.bot = quads(bot); o.botPlate = +S.byId.get(bot.id).plate.toFixed(2);
      scoped = true; sim(0.4); o.scope = quads(bot); scoped = false; sim(0.1); o.unscope = quads(bot);       // through a scope no line stands under the dot: the plate keeps its place
      bus.emit('damage', { to: bot.id, by: 'me', amt: 20, zone: 'body', mine: true, absorbed: 0 }); sim(0.3); o.botHit = quads(bot);
      aim(null); sim(0.3); o.justLeft = quads(bot);                                   // half a second after it has left the sights the play screen still stands for it
      aimed = null; sim(0.3); o.after = quads(bot); sim(2.2); o.later = quads(bot);       // then, for what I did to it, as before
      aim(man); aimed = man.id; sim(0.4); o.man = quads(man); o.manPlate = +S.byId.get(man.id).plate.toFixed(2); aim(null); aimed = null;
      sim(0.5); o.mate = quads(mate);
      G.phase = 'end'; sim(0.6); o.endMate = quads(mate); o.endAll = all(); G.phase = 'play'; sim(0.5); o.mateBack = quads(mate);
      const at = R.toScreen(S.byId.get(mate.id).pt[6], 2, S.byId.get(mate.id).pt[8], {}); o.at = [Math.round(at.x), Math.round(at.y)];
      box = [at.x - 20, at.y - 40, at.x + 20, at.y - 12]; sim(0.2); o.underWords = quads(mate); o.underPlate = +S.byId.get(mate.id).plate.toFixed(2);
      const man2 = add({ name: 'Ines', bot: 0, team: 1, x: 0, z: -9, yaw: 180 }); mate.x = mate.rx = 6; sim(0.5); o.manUnder = quads(man2); o.mateBeside = quads(mate);
      box = null; sim(0.2); o.wordsGone = quads(man2) + quads(mate);
      mods.Hud = null; G.players.delete(man2.id);
      return o;
    });
    check('this page has no play screen: a bot in my sights has its plate, as before', once.alone === 1, once);
    check('a bot in my sights: its health stands under the dot, nothing hangs over its head (from the first frame, while I hit it, and half a second after)', once.first === 0 && once.bot === 0 && once.botPlate < 0.05 && once.botHit === 0 && once.justLeft === 0, once);
    check('... through a scope the play screen shows no such line: there the plate stays, and goes again when the scope comes down', once.scope === 1 && once.unscope === 0, once);
    check('... out of my sights its plate is there for what I did to it, and goes after 2 s', once.after === 1 && once.later === 0, once);
    check('a person in my sights keeps the plate', once.man === 1 && once.manPlate > 0.9, once);
    check('while the results stand nothing hangs over anybody; in the next match it is there again', once.mate === 1 && once.endMate === 0 && once.endAll === 0 && once.mateBack === 1, once);
    check('a bot\'s name does not lie under what the play screen has written; a person\'s plate stays, and so does a bot\'s beside the words', once.underWords === 0 && once.underPlate > 0.9 && once.manUnder === 1 && once.mateBeside === 1 && once.wordsGone === 2, once);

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
      o.accent = a.rig.u.uSel.value.z; o.droneAccent = e.rig.u.uSel.value.z; o.oddAccent = u.rig.u.uSel.value.z; o.oddTrim = u.rig.u.uSel.value.y; o.look = a.rig.u.uFxA.value.w;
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
      o.reuseScale = S.byId.get(n.id).rig.mesh.scale.x; o.reuseTrim = S.byId.get(n.id).rig.u.uSel.value.y; o.reuseLook = S.byId.get(n.id).rig.u.uFxA.value.w; o.reuseAccent = S.byId.get(n.id).rig.u.uSel.value.z;
      return o;
    });
    check('boss: the drone rig at its size, in its tint, with the boss trim', boss.scale === boss.size && boss.droneScale === 1 && boss.tint === boss.wantTint && boss.droneTint !== boss.tint && boss.trim === 4 && boss.droneTrim === 2 && boss.look === 1, boss);
    check('boss: card always shown, bar = hp / hpMax, above the head', boss.plate > 0.9 && boss.dronePlate < 0.05 && Math.abs(boss.hp - 0.25) < 0.01 && boss.cards === 1 && Math.abs(boss.cardHp - 0.25) < 0.01 && boss.cardY > 1.87 * boss.size && boss.cardW >= 180 && boss.card && boss.card[0] === 1 && boss.card[1] === 'COLOSSUS', boss);
    check('boss: muzzle scales with it', Math.abs(boss.muzzleY / boss.droneMuzzleY - boss.size) < 0.25, { boss: boss.muzzleY, drone: boss.droneMuzzleY });
    check('boss: goes down slowly (still there at 1.5 s when a drone is gone, gone by 2.4 s), card leaves with it', boss.bossAt15 && !boss.droneAt15 && !boss.bossAt24 && boss.plateDown < 0.05, boss);
    check('boss: an unknown boss id or a junk hpMax is still drawn (boss size 1.8, bar from the usual 100)', boss.oddScale === 1.8 && boss.oddHp === 0.5, { scale: boss.oddScale, hp: boss.oddHp });
    check('boss: its rig goes back to the pool and serves a drone at life size, without the accent', boss.reuseScale === 1 && boss.reuseTrim === 1 && boss.reuseLook === 0 && boss.reuseAccent === 0, { scale: boss.reuseScale, trim: boss.reuseTrim, accent: boss.reuseAccent });
    check('boss: Colossus wears its own accent (5), a drone none, an unknown boss the boss trim without an accent', boss.accent === 5 && boss.droneAccent === 0 && boss.oddAccent === 0 && boss.oddTrim === 4, { accent: boss.accent, drone: boss.droneAccent, odd: boss.oddAccent, oddTrim: boss.oddTrim });

    // 9. drones are hovering machines in both worlds (SPEC 13.21), the boss too; people on the range keep their legs
    const hov = await page.evaluate(() => {
      const { Actors, sim, reset, add, eye } = window.__demo, S = Actors.debug(), o = {};
      for (const ar of [true, false]) {
        reset('horde', 0); window.__demo.setWorld(ar); eye(0, 1.62, 0, 0, 0);
        const d = add({ name: 'Rook', bot: 2, team: 2, x: -2, z: -8, yaw: 180 }), b = add({ name: 'LANCER', bot: 3, team: 2, boss: 'lancer', hpMax: 1100, hp: 1100, x: 2, z: -10, yaw: 180 });
        const op = ar ? null : add({ name: 'Mara', bot: 0, team: 2, x: 5, z: -8, yaw: 180, vx: 2 });
        sim(0.8);
        const a = S.byId.get(d.id), ab = S.byId.get(b.id);
        o[ar ? 'ar' : 'sim'] = { hover: a.hover, bossHover: ab.hover, bossScale: ab.rig.mesh.scale.x, thrusterY: +a.pt[13].toFixed(2), bossThrusterY: +ab.pt[13].toFixed(2), hullY: +a.pt[7].toFixed(2) };
        if (op) { const ao = S.byId.get(op.id); o.op = { hover: ao.hover, kind: ao.kind, strides: ao.moveW > 0.5 }; }
      }
      return o;
    });
    for (const k of ['ar', 'sim']) {
      const h = hov[k];
      check(`drones float on a thruster ${k === 'ar' ? 'over the camera' : 'on the range'}, the boss too`, h.hover === true && h.bossHover === true && h.bossScale === 1.9 && h.thrusterY > 0.35 && h.thrusterY < 0.75 && h.hullY > 1.05 && h.hullY < 1.45 && h.bossThrusterY > h.thrusterY * 1.6, h);
    }
    check('people on the range are operators who walk', hov.op && hov.op.hover === false && hov.op.kind === 1 && hov.op.strides === true, hov.op);

    // 10. upgrade targets: canisters, not drones
    const perk = await page.evaluate(() => {
      const { G, Actors, sim, reset, add, eye, C } = window.__demo, bus = window.__demo.bus, S = Actors.debug(), o = { cans: [], gaps: [] };
      const offer = (ids, r) => ids.map((id, i) => { const an = (i - 1) * 24 * Math.PI / 180; return add({ id: 'u' + i + '_' + (++o.n), name: C.PERKS[id] ? C.PERKS[id].name.toUpperCase() : 'WHAT', bot: 1, team: 2, wave: true, perk: id, hp: 1, x: Math.sin(an) * r, z: -Math.cos(an) * r, yaw: 0 }); });
      o.n = 0;
      for (const ar of [false, true]) {
        reset('horde', 0); window.__demo.setWorld(ar); eye(0, 1.62, 0, 0, -4);
        const ps = offer(['medic', 'overclock', 'plating'], 3.5); sim(1.0);
        const B = S.ar ? S.free : S.over, A = B.arr;                          // in the real world nothing real hides the cards: they have a batch of their own
        let widest = 0, cards = 0;
        for (let i = 0; i < B.n; i++) if (A[i * 20 + 5] === 6) { cards++; widest = Math.max(widest, A[i * 20 + 3] * S.perkBw / 256); }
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
    // 12. the machine fills the host's hit volumes (const.js: body cylinder, head sphere) and floats half a metre up
    const fit = await page.evaluate(() => {
      const { Actors, C } = window.__demo, S = Actors.debug(), B = S.droneBones, o = {};
      if (!B) return { missing: 'Actors.debug().droneBones' };
      for (const [name, g] of [['lo', S.geo[0]], ['hi', S.geo[1]]]) {
        if (!g) { o[name] = null; continue; }
        const P = g.attributes.position.array, sel = g.attributes.aSel.array, si = g.attributes.skinIndex.array, n = P.length / 3;
        const head = { x0: 9, x1: -9, y0: 9, y1: -9, z0: 9, z1: -9, out: 0, n: 0 }, body = { rMax: 0, y0: 9, y1: -9, out: 0, n: 0, bands: [0, 0, 0, 0] }, r = { gunReach: 0, top: 0, shownSel: [] };
        for (let i = 0; i < n; i++) {
          const s = sel[i];
          if (!(s === 0 || s === 1 || s === 11 || s === 12)) continue;      // a Veteran with the pulse emitter
          const x = P[i * 3], y = P[i * 3 + 1], z = P[i * 3 + 2], bone = si[i * 4];
          r.top = Math.max(r.top, y);
          if (bone === B.gun) { r.gunReach = Math.max(r.gunReach, Math.hypot(x, z)); continue; }
          if (bone === B.ant) continue;
          if (bone === B.head) {
            head.n++; head.x0 = Math.min(head.x0, x); head.x1 = Math.max(head.x1, x); head.y0 = Math.min(head.y0, y); head.y1 = Math.max(head.y1, y); head.z0 = Math.min(head.z0, z); head.z1 = Math.max(head.z1, z);
            if (Math.hypot(x, y - C.HEAD_Y, z) > C.HEAD_R + 0.015) head.out++;
            continue;
          }
          const rad = Math.hypot(x, z);
          body.n++; body.rMax = Math.max(body.rMax, rad); body.y0 = Math.min(body.y0, y); body.y1 = Math.max(body.y1, y);
          if (rad > C.BODY_R + 0.015 || y > C.BODY_H + 0.06) body.out++;
          const band = Math.floor((y - 0.44) / 0.255);
          if (band >= 0 && band < 4) body.bands[band] = Math.max(body.bands[band], rad);
        }
        const f = (v) => +v.toFixed(3);
        o[name] = { tris: g.userData.tris, head: { w: f(head.x1 - head.x0), h: f(head.y1 - head.y0), d: f(head.z1 - head.z0), cy: f((head.y0 + head.y1) / 2), out: head.out, n: head.n },
          body: { rMax: f(body.rMax), y0: f(body.y0), y1: f(body.y1), out: body.out, bands: body.bands.map(f), n: body.n }, gunReach: f(r.gunReach), top: f(r.top) };
      }
      o.zone = { r: C.BODY_R, h: C.BODY_H, hy: C.HEAD_Y, hr: C.HEAD_R };
      return o;
    });
    for (const k of ['lo', 'hi']) {
      const m = fit[k];
      check(`fit (${k} model): the sensor head sits in the head zone and fills it`, !!m && m.head.n > 20 && m.head.out === 0 && Math.abs(m.head.cy - 1.64) < 0.05 && m.head.w >= 0.28 && m.head.h >= 0.28 && m.head.d >= 0.3, m ? m.head : fit);
      check(`fit (${k} model): hull, pods and thruster column stay inside the body zone and fill it from 0.5 m up to its top`,
        !!m && m.body.out === 0 && m.body.rMax >= 0.38 && m.body.y0 >= 0.34 && m.body.y0 <= 0.5 && m.body.y1 >= 1.4 && m.body.bands.every((r) => r >= 0.19), m ? m.body : fit);
      check(`fit (${k} model): only the emitter reaches out of the zones and only the antenna stands over them`, !!m && m.gunReach > 0.45 && m.gunReach < 0.8 && m.top < 2.0, m ? { gunReach: m.gunReach, top: m.top } : fit);
    }
    check('budget: the drone model costs about what it did (was 3523 / 7122 triangles)', fit.lo && fit.hi && fit.lo.tris <= 3700 && fit.hi.tris <= 7700, { lo: fit.lo && fit.lo.tris, hi: fit.hi && fit.hi.tris });

    // 13. motion: the emitter and the head lead the hull onto the aim; a moving drone banks into its travel
    const motion = await page.evaluate(() => {
      const { Actors, sim, reset, add, eye, pose } = window.__demo, S = Actors.debug(), B = S.droneBones, o = {};
      if (!B) return { missing: 'Actors.debug().droneBones' };
      const wrap = (d) => ((d % 360) + 540) % 360 - 180, D = 180 / Math.PI;
      const fwd = (bone) => { const e = bone.matrixWorld.elements, l = Math.hypot(e[8], e[9], e[10]); return [-e[8] / l, -e[9] / l, -e[10] / l]; };
      const up = (bone) => { const e = bone.matrixWorld.elements, l = Math.hypot(e[4], e[5], e[6]); return [e[4] / l, e[5] / l, e[6] / l]; };
      const yawOf = (d) => Math.atan2(d[0], -d[2]) * D, pitchOf = (d) => Math.asin(d[1]) * D;
      reset('ffa', 0); window.__demo.setWorld(false); eye(0, 1.62, 0, 0, 0);
      const p = add({ name: 'Aim', bot: 2, x: 0, z: -6, yaw: 180 }), still = add({ name: 'Still', bot: 2, x: -4, z: -8, yaw: 180 }), mover = add({ name: 'Mover', bot: 2, x: 4, z: -8, yaw: 180, vx: 3 });
      sim(1.0); pose();
      const a = S.byId.get(p.id), as = S.byId.get(still.id), am = S.byId.get(mover.id), b = a.rig.bones;
      o.restGun = +wrap(yawOf(fwd(b[B.gun])) - 180).toFixed(1);
      const um = up(am.rig.bones[B.hull]), us = up(as.rig.bones[B.hull]);
      o.moverTilt = +Math.acos(Math.min(1, um[1])).toFixed(3); o.moverLean = +um[0].toFixed(3); o.stillTilt = +Math.acos(Math.min(1, us[1])).toFixed(3);
      p.yaw = 230; p.pitch = 25; sim(0.2); pose();
      o.gunErr = +Math.abs(wrap(yawOf(fwd(b[B.gun])) - 230)).toFixed(1); o.headErr = +Math.abs(wrap(yawOf(fwd(b[B.head])) - 230)).toFixed(1);
      o.hullErr = +Math.abs(wrap(yawOf(fwd(b[B.hull])) - 230)).toFixed(1); o.gunPitch = +pitchOf(fwd(b[B.gun])).toFixed(1);
      sim(1.4); pose();
      o.gunErrLate = +Math.abs(wrap(yawOf(fwd(b[B.gun])) - 230)).toFixed(1); o.hullErrLate = +Math.abs(wrap(yawOf(fwd(b[B.hull])) - 230)).toFixed(1); o.gunPitchLate = +pitchOf(fwd(b[B.gun])).toFixed(1);
      const m = { x: 0, y: 0, z: 0 }; Actors.muzzle(p.id, m);
      o.muzzleYaw = +wrap(Math.atan2(m.x - p.x, -(m.z - p.z)) * D - 230).toFixed(1); o.muzzleY = +m.y.toFixed(2);
      return o;
    });
    check('emitter and head lead: 0.2 s after the aim jumps 50 degrees the emitter is on it and the hull is still turning', !motion.missing && motion.gunErr < 12 && motion.headErr < motion.hullErr - 5 && motion.hullErr > motion.gunErr + 8 && motion.gunPitch > 12, motion);
    check('hull follows: 1.6 s later it faces the aim, the emitter holds yaw and pitch, the muzzle is ahead of it', !motion.missing && motion.hullErrLate < 4 && motion.gunErrLate < 3 && Math.abs(motion.gunPitchLate - 25) < 4 && Math.abs(motion.muzzleYaw) < 6 && motion.muzzleY > 1.3, motion);
    check('a drone moving at 3 m/s on the range banks into its travel; one that hovers in place stays upright', !motion.missing && motion.moverTilt > 0.08 && motion.moverLean > 0.05 && motion.stillTilt < 0.05, { moverTilt: motion.moverTilt, moverLean: motion.moverLean, stillTilt: motion.stillTilt });

    // 14. hit: a flinch; a head hit throws the sensor head, a body hit shoves the hull
    const hit = await page.evaluate(() => {
      const { Actors, sim, reset, add, eye, pose } = window.__demo, bus = window.__demo.bus, S = Actors.debug(), B = S.droneBones, o = {};
      if (!B) return { missing: 'Actors.debug().droneBones' };
      const fwd = (bone) => { const e = bone.matrixWorld.elements, l = Math.hypot(e[8], e[9], e[10]); return [-e[8] / l, -e[9] / l, -e[10] / l]; };
      const pos = (bone) => { const e = bone.matrixWorld.elements; return [e[12], e[13], e[14]]; };
      const ang = (u, v) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2])));
      reset('ffa', 0); window.__demo.setWorld(true); eye(0, 1.62, 0, 0, 0);
      const pb = add({ name: 'Body', bot: 2, x: -2, z: -6, yaw: 180 }), ph = add({ name: 'Head', bot: 2, x: 2, z: -6, yaw: 180 });
      sim(1.0); pose();
      const ab = S.byId.get(pb.id), ah = S.byId.get(ph.id);
      const rest = [ab, ah].map((a) => ({ head: fwd(a.rig.bones[B.head]), hull: pos(a.rig.bones[B.hull]) }));
      bus.emit('damage', { to: pb.id, by: 'me', amt: 30, zone: 'body', mine: true, absorbed: 0 }); bus.emit('damage', { to: ph.id, by: 'me', amt: 30, zone: 'head', mine: true, absorbed: 0 });
      sim(0.07); pose();
      const now = [ab, ah].map((a) => ({ head: fwd(a.rig.bones[B.head]), hull: pos(a.rig.bones[B.hull]) }));
      o.bodyHit = { head: +ang(rest[0].head, now[0].head).toFixed(3), shove: +Math.hypot(now[0].hull[0] - rest[0].hull[0], now[0].hull[2] - rest[0].hull[2]).toFixed(3), away: +(rest[0].hull[2] - now[0].hull[2]).toFixed(3), flash: +ab.flash.toFixed(2) };
      o.headHit = { head: +ang(rest[1].head, now[1].head).toFixed(3), shove: +Math.hypot(now[1].hull[0] - rest[1].hull[0], now[1].hull[2] - rest[1].hull[2]).toFixed(3), flash: +ah.flash.toFixed(2) };
      sim(1.3); pose();
      o.settled = +Math.max(Math.abs(rest[0].head[1] - fwd(ab.rig.bones[B.head])[1]), Math.abs(rest[1].head[1] - fwd(ah.rig.bones[B.head])[1])).toFixed(3);      // nod only: at rest the head looks about
      return o;
    });
    check('hit: the hull is shoved away from the shot and flashes; a head hit throws the head much further than a body hit does; both settle', !hit.missing && hit.bodyHit.shove > 0.015 && hit.bodyHit.away > 0.01 && hit.bodyHit.flash > 0.3 && hit.headHit.flash > 0.3 && hit.headHit.head > hit.bodyHit.head + 0.12 && hit.bodyHit.shove > hit.headHit.shove && hit.settled < 0.12, hit);

    // 15. badly hurt: it lists and drops sparks; a healthy one does neither
    const hurt = await page.evaluate(() => {
      const { Actors, sim, reset, add, eye, pose } = window.__demo, S = Actors.debug(), B = S.droneBones, o = {};
      if (!B) return { missing: 'Actors.debug().droneBones' };
      const tiltOf = (a) => { const e = a.rig.bones[B.hull].matrixWorld.elements; return Math.acos(Math.min(1, e[5] / Math.hypot(e[4], e[5], e[6]))); };
      for (const hp of [100, 14]) {
        reset('ffa', 0); window.__demo.setWorld(true); eye(0, 1.62, 0, 0, 0);
        const p = add({ name: 'HP' + hp, bot: 2, x: 0, z: -6, yaw: 180, hp });
        sim(1.0); S.sparks.forEach((s) => { s.life = 0; });
        const a = S.byId.get(p.id); let tilt = 0, sparks = 0;
        for (let i = 0; i < 40; i++) { sim(0.05); pose(); tilt += tiltOf(a) / 40; sparks = Math.max(sparks, S.sparks.filter((s) => s.life > 0).length); }
        o['hp' + hp] = { tilt: +tilt.toFixed(3), sparks };
      }
      return o;
    });
    check('badly hurt (14 of 100): the hull lists and it drops sparks; at full health it does neither', !hurt.missing && hurt.hp14.tilt > 0.08 && hurt.hp14.sparks >= 1 && hurt.hp100.tilt < 0.04 && hurt.hp100.sparks === 0, hurt);

    // 16. tagged: the lights die, it tumbles and drops; a new one arrives from above
    const fall = await page.evaluate(() => {
      const { Actors, sim, reset, add, eye, pose } = window.__demo, bus = window.__demo.bus, S = Actors.debug(), B = S.droneBones, o = {};
      if (!B) return { missing: 'Actors.debug().droneBones' };
      const hull = (a) => { const e = a.rig.bones[B.hull].matrixWorld.elements; return { y: e[13], tilt: Math.acos(Math.max(-1, Math.min(1, e[5] / Math.hypot(e[4], e[5], e[6])))) }; };
      const lit = (a) => { const g = a.rig.u.uGlow.value; return g.r + g.g + g.b; };
      reset('ffa', 0); window.__demo.setWorld(true); eye(0, 1.62, 0, 0, 0);
      const p = add({ name: 'Down', bot: 2, x: 0, z: -6, yaw: 180 });
      let rest = 0; sim(1.0);
      const a = S.byId.get(p.id);
      for (let i = 0; i < 20; i++) { sim(0.05); pose(); rest += hull(a).y / 20; }
      const g0 = lit(a);
      p.alive = false; p.hp = 0; bus.emit('kill', { by: 'me', to: p.id, head: false, mine: true });
      sim(0.5); pose();
      const h = hull(a);
      o.rest = +rest.toFixed(2); o.lightLeft = +(lit(a) / g0).toFixed(3); o.dropped = +(rest - h.y).toFixed(2); o.tilt = +h.tilt.toFixed(2); o.stillDrawn = a.rig.mesh.visible;
      sim(1.2);
      p.alive = true; p.hp = 100; bus.emit('spawn', { id: p.id });
      sim(0.1); pose(); o.arriveAbove = +(hull(a).y - rest).toFixed(2); o.arriveCut = +a.rig.u.uFxA.value.x.toFixed(2);
      sim(0.9); pose(); o.arrived = +Math.abs(hull(a).y - rest).toFixed(2); o.lightBack = +(lit(a) / g0).toFixed(2);
      return o;
    });
    check('tagged: half a second on the lights are out, it has dropped and tumbled', !fall.missing && fall.stillDrawn && fall.lightLeft < 0.15 && fall.dropped > 0.25 && fall.tilt > 0.35, fall);
    check('spawn: it arrives from above while it materialises, then holds its height with its lights on', !fall.missing && fall.arriveAbove > 0.12 && fall.arriveCut < 1.2 && fall.arrived < 0.08 && fall.lightBack > 0.8, fall);

    // 17. every boss has its own accent: a different selector and a different shape
    const acc = await page.evaluate(() => {
      const { Actors, sim, reset, add, eye, C } = window.__demo, S = Actors.debug(), o = { ids: [], sel: [], box: [] };
      reset('horde', 0); window.__demo.setWorld(false); eye(0, 1.62, 0, 0, 8);
      const ps = C.BOSSES.map((b, i) => add({ name: b.name.toUpperCase(), bot: 3, team: 2, wave: true, boss: b.id, hpMax: b.hp, hp: b.hp, x: (i - 2) * 6, z: -14, yaw: 180 }));
      const d = add({ name: 'Rook', bot: 2, team: 2, wave: true, x: 0, z: -8, yaw: 180 });
      sim(0.6);
      ps.forEach((p, i) => { o.ids.push(C.BOSSES[i].id); o.sel.push(S.byId.get(p.id).rig.u.uSel.value.z); });
      const g = S.byId.get(ps[0].id).rig.mesh.geometry, P = g.attributes.position.array, sel = g.attributes.aSel.array;
      for (const k of o.sel) {
        const b = [9, -9, 9, -9, 9, -9]; let n = 0;
        for (let i = 0; i < sel.length; i++) if (sel[i] === 30 + k) { n++; for (let j = 0; j < 3; j++) { b[j * 2] = Math.min(b[j * 2], P[i * 3 + j]); b[j * 2 + 1] = Math.max(b[j * 2 + 1], P[i * 3 + j]); } }
        o.box.push(n ? [+(b[1] - b[0]).toFixed(2), +(b[3] - b[2]).toFixed(2), +(b[5] - b[4]).toFixed(2), +b[3].toFixed(2), n] : null);
      }
      o.bossTris = g.userData.tris; o.droneGeoHasAccents = Array.prototype.some.call(S.byId.get(d.id).rig.mesh.geometry.attributes.aSel.array, (v) => v > 30);
      return o;
    });
    {
      const distinct = acc.box.every((a, i) => a && a[4] >= 12 && acc.box.every((b, j) => i === j || (b && Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]), Math.abs(a[2] - b[2]), Math.abs(a[3] - b[3])) >= 0.12)));
      check('bosses: Anvil, Mauler, Lancer, Tempest and Colossus each wear their own accent (selectors 1 to 5, shapes that differ by 12 cm or more)', acc.sel.join() === '1,2,3,4,5' && distinct, acc);
      check('bosses: the accents live in the boss model only; a drone does not carry them', acc.droneGeoHasAccents === false && acc.bossTris <= 11000, { droneGeoHasAccents: acc.droneGeoHasAccents, bossTris: acc.bossTris });
    }

    // 18. plates: a drone's plate is thin and light (letters with a dark edge, no panel); a person's plate is as it was
    const thin = await page.evaluate(() => {
      const { Actors, sim, reset, add, eye } = window.__demo, S = Actors.debug(), o = {};
      reset('team', 1); window.__demo.setWorld(false); eye(0, 1.5, 0, 0, 0);
      const drone = add({ name: 'Brick', bot: 2, team: 1, x: -2, z: -7, yaw: 180 }), person = add({ name: 'Mara', bot: 0, team: 1, x: 2, z: -7, yaw: 180 });
      sim(0.8);
      const A = S.over.arr, c2 = S.atlas.c2;
      for (const [k, p] of [['drone', drone], ['person', person]]) {
        const a = S.byId.get(p.id), slot = S.atlas.map.get(a.plateKey), r = { plate: null, chevron: null };
        for (let i = 0; i < S.over.n; i++) {
          const q = i * 20, mode = A[q + 5];
          if (Math.abs(A[q] - a.pt[6]) > 0.01 || Math.abs(A[q + 2] - a.pt[8]) > 0.01) continue;
          if (mode === 2 || mode === 4) r.plate = { thin: A[q + 19], w: Math.round(A[q + 3]), h: Math.round(A[q + 4]) };
          if (mode === 5) r.chevron = { stroke: +A[q + 14].toFixed(2), w: +A[q + 3].toFixed(1) };
        }
        if (slot) {
          const d = c2.getImageData(slot.x, slot.y, 256, 64).data; let panel = 0, ink = 0;
          for (let i = 0; i < d.length; i += 4) { if ((i >> 2) >= 5 * 256 && (i >> 2) < 6 * 256 && d[i + 2] > 200) panel++; if (d[i] > 128) ink++; }
          const lit = (x) => { for (let y = 13; y < 28; y++) if (d[(y * 256 + x) * 4] > 110) return true; return false; };            // from the right: the chevrons of the level (their tips touch: one block), then the free columns up to the name
          let x = 255; while (x > 0 && !lit(x)) x--; r.marks = x; while (x > 0 && lit(x)) x--; r.marks -= x; r.gap = 0; while (x > 0 && !lit(x)) { x--; r.gap++; }
          r.panel = +(panel / 256).toFixed(3); r.ink = +(ink / (256 * 64)).toFixed(3);                       // a row just above the letters: a panel is there, their dark edge is not
        }
        o[k] = r;
      }
      return o;
    });
    check('drone plate: thin and light (flagged thin, no solid dark panel in its slot, a finer chevron); the name is still written', thin.drone.plate && thin.drone.plate.thin === 1 && thin.drone.panel === 0 && thin.drone.ink > 0.01 && thin.drone.chevron && thin.person.chevron && thin.drone.chevron.stroke < thin.person.chevron.stroke, thin.drone);
    check('drone plate: the first chevron stands clear of the last letter: their dark edges (3 slot px each) do not touch', thin.drone.marks > 9 && thin.drone.marks < 15 && thin.drone.gap >= 9 && thin.drone.gap <= 12, thin.drone);
    check('a person\'s plate is as it was (dark panel, not flagged thin)', thin.person.plate && thin.person.plate.thin === 0 && thin.person.panel > 0.25, thin.person);

    // 19. light: what the module lights itself follows Engine.camLight over the camera, and is neutral without it
    const light = await page.evaluate(() => {
      const { Actors, sim, reset, add, eye, mods } = window.__demo, S = Actors.debug(), o = {};
      if (!mods) return { missing: '__demo.mods' };
      reset('ffa', 0); window.__demo.setWorld(true); eye(0, 1.62, 0, 0, 0);
      const p = add({ name: 'Lit', bot: 2, x: 0, z: -6, yaw: 180 });
      const read = () => { const a = S.byId.get(p.id), u = a.rig.u, A = S.ground.arr; let sh = 0; for (let i = 0; i < S.ground.n; i++) if (A[i * 20 + 5] === 0) sh = Math.max(sh, A[i * 20 + 9]); return { env: +a.rig.mat.envMapIntensity.toFixed(3), rim: +u.uRim.value.w.toFixed(3), warm: +(u.uRim.value.x / Math.max(1e-6, u.uRim.value.z)).toFixed(3), shadow: +sh.toFixed(3) }; };
      const set = (v, ar) => { mods.Engine = v === undefined ? undefined : { camLight: v }; window.__demo.setWorld(ar !== false); sim(1.5); return read(); };
      o.none = set(undefined); o.neutral = set({ level: 1, r: 1, g: 1, b: 1 }); o.dark = set({ level: 0.35, r: 1, g: 1, b: 1 }); o.sun = set({ level: 1.6, r: 1, g: 1, b: 1 });
      o.warm = set({ level: 1, r: 1.12, g: 1, b: 0.88 }); o.junk = set({ level: NaN, r: 'x' }); o.junk2 = set('bright'); o.range = set({ level: 0.35, r: 1, g: 1, b: 1 }, false);
      mods.Engine = undefined; window.__demo.setWorld(false); sim(0.2);
      return o;
    });
    {
      const same = (a, b) => a && b && Math.abs(a.env - b.env) < 0.02 && Math.abs(a.rim - b.rim) < 0.02 && Math.abs(a.warm - b.warm) < 0.02;
      check('light: no Engine.camLight, a neutral one and junk all give the same neutral look', !light.missing && same(light.none, light.neutral) && same(light.none, light.junk) && same(light.none, light.junk2), { none: light.none, neutral: light.neutral, junk: light.junk, junk2: light.junk2 });
      check('light: in a dark room reflections, rim light and the floor shadow go down; in sunlight they go up', !light.missing && light.dark.env < light.none.env * 0.6 && light.dark.rim < light.none.rim * 0.8 && light.dark.shadow < light.none.shadow && light.sun.env > light.none.env * 1.3 && light.sun.rim > light.none.rim && light.sun.shadow >= light.none.shadow, { none: light.none, dark: light.dark, sun: light.sun });
      check('light: a warm picture warms the rim light; on the range the camera light is ignored', !light.missing && light.warm.warm > light.none.warm * 1.15 && Math.abs(light.range.env - light.none.env) < 0.02 && Math.abs(light.range.rim - light.none.rim) < 0.02, { none: light.none, warm: light.warm, range: light.range });
    }

    // 20. the light round a real person ends before the square it is drawn on does: on a black street every last step of it shows
    const rim = await page.evaluate(() => {
      const { Actors, sim, render, reset, add, eye, mods, R, bus } = window.__demo, L = mods.Lock, gl = R.renderer.getContext(), k = gl.drawingBufferWidth / innerWidth, o = {};
      for (const [name, w, h] of [['near', 100, 300], ['far', 24, 70]]) {
        reset('ffa', 0); window.__demo.setWorld(true); eye(0, 1.6, 0, 0, 0);
        const p = add({ name: 'Mara', bot: 0, x: 0, z: -5, yaw: 180 }); sim(0.3);
        Object.assign(L, { id: p.id, k: 1, x: 0, y: 3.4, z: -5, dist: 5 }); Object.assign(L.body, { x: 0, y: 1.6, z: -5, w, h, k: 1 });
        bus.emit('damage', { to: p.id, by: 'me', mine: true, amt: 60, absorbed: 0 }); sim(1 / 60); render();
        const at = (x, y) => { const q = new Uint8Array(4); gl.readPixels(Math.round((innerWidth / 2 + x) * k), Math.round((innerHeight / 2 + y) * k), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, q); return Math.max(q[0], q[1], q[2]); };
        const X = w * 0.75 + 12, Y = h * 0.6 + 12;
        o[name] = { inside: at(0, 0), beside: at(w * 0.5 + 6, 0), edges: [at(X - 1.5, 0), at(1.5 - X, 0), at(0, Y - 1.5), at(0, 1.5 - Y)], out: at(X + 4, 0) };
      }
      L.id = null; L.k = 0; return o;
    });
    check('the light round a person fades out before the edge of its square', ['near', 'far'].every((k) => rim[k].inside > 60 && rim[k].beside > 8 && rim[k].out === 0 && Math.max(...rim[k].edges) <= 2), rim);

    check('no page errors or console noise', errors.length === 0 && logs.length === 0, { errors, logs: logs.slice(0, 5) });
  } catch (e) { check('run', false, String(e && e.stack || e)); }
  await browser.close(); await srv.close();
  const bad = results.filter((r) => !r.ok);
  console.log(`\n${results.length - bad.length}/${results.length} checks passed`);
  process.exit(bad.length ? 1 : 0);
})();
