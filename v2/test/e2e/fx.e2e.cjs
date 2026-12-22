// Fx end-to-end checks in headless Chromium (uses the Fx demo page): node test/e2e/fx.e2e.cjs
// Budgets, pooling (everything drains, nothing leaks, nothing allocates per frame), damage-number rules, AR rules,
// pause / clear behaviour, tolerance of malformed events, and Last Stand's bursts (boss down, upgrade taken / offered).
const path = require('path');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage } = require('../../tools/browser.cjs');

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok, detail }); console.log(`${ok ? 'ok  ' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };

/** Sum of sampled allocations per function name while `run` executes in the page. */
async function sampleAllocations(page, run) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('HeapProfiler.enable');
  await cdp.send('HeapProfiler.startSampling', { samplingInterval: 256, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });   // garbage counts too
  await run();
  const { profile } = await cdp.send('HeapProfiler.stopSampling');
  const by = {};
  let total = 0;
  (function walk(node) {
    if (node.selfSize) { const k = node.callFrame.functionName || '(anonymous)'; by[k] = (by[k] || 0) + node.selfSize; total += node.selfSize; }
    (node.children || []).forEach(walk);
  })(profile.head);
  await cdp.detach();
  return { total, top: Object.entries(by).sort((a, b) => b[1] - a[1]).slice(0, 6) };
}

(async () => {
  await buildPage('demo/fx.demo.js', path.join(ROOT, '.tmp', 'fx.html'));
  const srv = await startServer(0), browser = await launch();
  const { page, errors, logs } = await newPage(browser, { w: 844, h: 390 });
  try {
    await page.goto(`${srv.url}/.tmp/fx.html?test=1`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    const step = (s) => page.evaluate((x) => { window.__step(x); return window.__info(); }, s);
    const ev = (fn, arg) => page.evaluate(fn, arg);

    // --- scene objects ---------------------------------------------------------------------------------------------
    const objs = await ev(() => window.__fx.R.world.children.filter((o) => /^fx-/.test(o.name)).map((o) => [o.name, o.type, o.renderOrder]));
    check('adds exactly two meshes and one light to R.world', objs.length === 3 && objs.filter((o) => o[1] === 'Mesh').length === 2 && objs.some((o) => o[1] === 'PointLight'), JSON.stringify(objs));

    // --- budget: 30 tracers + 3 explosions -----------------------------------------------------------------------
    const b2 = await step('budget'), b1 = await step('budget_q1'), b0 = await step('budget_q0');
    check('budget scene: Fx costs at most 2 draw calls', b2.fxCalls <= 2 && b1.fxCalls <= 2 && b0.fxCalls <= 2, `q2 ${b2.fxCalls}, q1 ${b1.fxCalls}, q0 ${b0.fxCalls}`);
    check('budget scene: Fx triangles stay small', b2.fxTriangles < 4500, `q2 ${b2.fxTriangles}, q1 ${b1.fxTriangles}, q0 ${b0.fxTriangles} triangles; whole demo scene ${b2.calls} calls / ${b2.triangles} triangles`);
    check('quality scales the particle count', b0.fx.instances < b1.fx.instances && b1.fx.instances < b2.fx.instances, `${b0.fx.instances} < ${b1.fx.instances} < ${b2.fx.instances}`);
    check('30 tracers alive in the budget scene', b2.fx.tracers === 30, String(b2.fx.tracers));
    check('no light at quality 0', await ev(() => { window.__step('budget_q0'); const l = window.__fx.R.world.children.find((o) => o.name === 'fx-light'); return l.visible === false || l.intensity === 0; }));

    // --- everything drains -------------------------------------------------------------------------------------------
    const drained = await ev(() => { window.__step('budget'); window.__fx.tick(32); return window.__fx.Fx.stats(); });
    check('all pools drain to zero', drained.decals === 0 && drained.smoke === 0 && drained.glow === 0 && drained.tracers === 0 && drained.digits === 0, JSON.stringify(drained));
    check('only ambient motes remain', drained.instances <= 64, `${drained.instances} instances`);

    // --- storm: caps hold, no NaN reaches the GPU ------------------------------------------------------------------
    const storm = await ev(() => {
      const { Fx, bus, fire, tick, reset, place, addPlayer, G } = window.__fx;
      reset(); place(-28, -6, 90, 0);
      for (let i = 0; i < 12; i++) addPlayer('s' + i, -26 + (i % 6) * 2.5, -9 + Math.floor(i / 6) * 6, 90, 1 + (i % 2));
      let peak = 0, peakDecal = 0, peakTr = 0;
      for (let f = 0; f < 240; f++) {
        if (f % 2 === 0) for (let k = 0; k < 6; k++) fire('s' + ((f + k) % 12), ['pulse', 'scatter', 'volt', 'longshot'][k % 4], 60 + ((f * 37 + k * 71) % 60), ((f * 13) % 9) - 6);
        if (f % 6 === 0) bus.emit('boom', { kind: ['nade', 'rocket', 'strike', 'flash', 'turret'][(f / 6) % 5], p: [-24 + (f % 17), 0.2, -8 + (f % 11)], r: 5 });
        if (f % 10 === 0) { bus.emit('kill', { by: 's1', to: 's' + (f % 12), mine: false, me: false }); bus.emit('spawn', { id: 's' + (f % 12), x: -20, z: -6, me: false }); }
        tick(1 / 60);
        const st = Fx.stats(); peak = Math.max(peak, st.instances); peakDecal = Math.max(peakDecal, st.decals); peakTr = Math.max(peakTr, st.tracers);
      }
      const S = Fx._debug.S, a = S.buf.array; let bad = 0;
      for (let i = 0; i < S.count * 20; i++) if (a[i] !== a[i] || a[i] === Infinity || a[i] === -Infinity) bad++;
      return { peak, peakDecal, peakTr, bad, cap: a.length / 20, st: Fx.stats() };
    });
    check('storm (12 shooters, an explosion every 100 ms for 4 s): instance cap holds', storm.peak <= storm.cap, `peak ${storm.peak} of ${storm.cap} instances, ${storm.peakTr} tracers, ${storm.peakDecal} decals`);
    check('storm: decals stay capped', storm.peakDecal <= 72, String(storm.peakDecal));
    check('storm: no NaN / Infinity in the instance buffer', storm.bad === 0, String(storm.bad));
    const stormInfo = await ev(() => { window.__fx.render(); return window.__info(); });
    check('storm: still at most 2 draw calls', stormInfo.fxCalls <= 2, `${stormInfo.fxCalls} calls, ${stormInfo.fxTriangles} triangles`);

    // --- per-frame allocations ---------------------------------------------------------------------------------------
    // Sampled with the heap profiler, garbage included. No forced GC before sampling: that would flush the optimised
    // code, and the interpreter boxes every float it touches (that garbage is the engine's, not Fx's).
    const scene = () => {
      window.__step('budget'); const { confirm, addBoss, bus } = window.__fx; confirm('b1', 11, false, false); confirm('b2', 140, true, false); confirm('b3', 70, false, true);
      addBoss('tempest', -20, -3, 270); confirm('tempest', 24, false, false);                      // a number on a boss, and an offer whose targets never arrive
      bus.emit('perk', { op: 'offer', ids: ['late1', 'late2', 'late3'], id: null, by: null, at: null, mine: false });
    };
    const frames = (n) => { const { Fx } = window.__fx; for (let i = 0; i < n; i++) Fx.update(1 / 60000, 0); return Fx.stats(); };   // tiny steps: everything stays alive
    for (let k = 0; k < 4; k++) { await ev(scene); await ev(frames, 2500); }                 // warm up every path in the JIT
    await ev(scene);
    let live = null;
    const alloc = await sampleAllocations(page, async () => { live = await ev(frames, 1800); });
    check('Fx.update does not allocate (1800 frames: tracers, explosions, numbers, motes alive)', alloc.total < 16 * 1024 && live.tracers >= 20 && live.digits > 0,
      `${alloc.total} bytes sampled in total (${(alloc.total / 1800).toFixed(1)} per frame); live: ${live.tracers} tracers, ${live.glow} glow, ${live.smoke} smoke, ${live.digits} digits; top: ${JSON.stringify(alloc.top)}`);
    const control = await sampleAllocations(page, () => ev(() => { const { Fx } = window.__fx; for (let i = 0; i < 1800; i++) { Fx.update(1 / 60000, 0); window.__sink = { frame: i, at: [i, i * 0.5] }; } return 1; }));
    check('control: the detector sees one small throw-away object per frame', control.total > 40 * 1024, `${control.total} bytes sampled`);

    // --- damage numbers ------------------------------------------------------------------------------------------------
    const nums = await ev(() => {
      const { Fx, bus, tick, reset, place, addPlayer } = window.__fx, out = {};
      const hit = (to, dmg, head, kill) => bus.emit('hitconfirm', { to, zone: head ? 'head' : 'body', dmg, kill, head });
      const dmg = (to, amt, mine = true) => bus.emit('damage', { to, by: 'host', amt, src: 'pulse', zone: 'body', hp: 50, absorbed: 0, me: false, mine, fromYaw: 0 });
      const fresh = () => { reset(); place(-28, -6, 90, 0); addPlayer('a', -20, -6, 270, 0); addPlayer('b', -20, -3, 270, 0); };
      fresh(); hit('a', 11, false, false); dmg('a', 11); tick(0.05); out.dedupe = Fx.stats().digits;               // "11"
      fresh(); dmg('a', 11); hit('a', 11, false, false); tick(0.05); out.dedupeRev = Fx.stats().digits;
      fresh(); dmg('a', 11, false); tick(0.05); out.notMine = Fx.stats().digits;
      fresh(); hit('a', 60, false, false); tick(0.05); hit('a', 60, false, false); tick(0.05); out.merge = Fx.stats().digits;   // "120"
      fresh(); hit('a', 11, false, false); tick(0.3); hit('a', 11, false, false); tick(0.05); out.burst = Fx.stats().digits;    // "22"
      fresh(); hit('a', 11, false, false); tick(0.6); hit('a', 11, false, false); tick(0.05); out.stack = Fx.stats().digits;    // "11" + "11"
      fresh(); hit('a', 11, false, false); hit('b', 140, true, false); tick(0.05); out.two = Fx.stats().digits;                 // "11" + "140"
      fresh(); for (let i = 0; i < 8; i++) { hit('a', 11, false, false); tick(0.6); } out.cap = Fx.stats().digits;              // at most 3-4 lines
      fresh(); hit('a', 140, true, true); bus.emit('kill', { by: 'host', to: 'a', mine: true, me: false, head: true }); tick(0.05); out.kill = Fx.stats().digits;
      fresh(); hit('ghost', 50, false, false); tick(0.05); out.unknown = Fx.stats().digits;
      fresh(); hit('a', 11, false, false); tick(3); out.gone = Fx.stats().digits;
      return out;
    });
    check('hitconfirm + damage{mine} for one hit show one number', nums.dedupe === 2 && nums.dedupeRev === 2, JSON.stringify([nums.dedupe, nums.dedupeRev]));
    check('damage by others shows no number', nums.notMine === 0);
    check('rapid hits merge into one running total', nums.merge === 3, `${nums.merge} digits`);
    check('a burst keeps one number counting up (hits up to 0.45 s apart)', nums.burst === 2, `${nums.burst} digits`);
    check('hits further apart stack as separate numbers', nums.stack === 4, `${nums.stack} digits`);
    check('numbers on two targets are independent', nums.two === 5, `${nums.two} digits`);
    check('a stack never grows past four lines', nums.cap <= 8, `${nums.cap} digits`);
    check('a tag keeps one number', nums.kill === 3, `${nums.kill} digits`);
    check('unknown target: no number, no error', nums.unknown === 0);
    check('numbers expire', nums.gone === 0);

    // --- AR rules --------------------------------------------------------------------------------------------------------
    const ar = await ev(() => {
      const { Fx, bus, tick, reset, place } = window.__fx, out = {};
      reset({ ar: true }); place(0, 0, 0, 0); tick(1);
      out.ambient = Fx.stats().instances;
      bus.emit('shot', { by: 'x', w: 'pulse', o: [0, 1.6, 0], d: [0, 0, -1], len: 8, pellet: 0, mine: false, hit: { kind: 'world', id: null, zone: null, p: [0, 1.6, -8], n: [0, 0, 1] } });
      tick(0.2); out.wallDecals = Fx.stats().decals;
      bus.emit('shot', { by: 'x', w: 'pulse', o: [0, 1.6, 0], d: [0, -0.6, -0.8], len: 2.7, pellet: 0, mine: false, hit: { kind: 'world', id: null, zone: null, p: [0, 0, -2.16], n: [0, 1, 0] } });
      tick(0.2); out.groundDecals = Fx.stats().decals;
      reset(); place(-23, -5, 100, 6); tick(1); out.simAmbient = Fx.stats().instances;
      reset({ q: 0 }); place(-23, -5, 100, 6); tick(1); out.q0Ambient = Fx.stats().instances;
      return out;
    });
    check('AR: no ambient motes', ar.ambient === 0, String(ar.ambient));
    check('AR: no scorch decals on vertical surfaces, ground decals allowed', ar.wallDecals === 0 && ar.groundDecals === 1, JSON.stringify([ar.wallDecals, ar.groundDecals]));
    check('sim: ambient motes at quality 2, none at quality 0', ar.simAmbient > 8 && ar.q0Ambient === 0, JSON.stringify([ar.simAmbient, ar.q0Ambient]));

    // --- pause, clear, phase ---------------------------------------------------------------------------------------------
    const flow = await ev(() => {
      const { Fx, G, bus, tick, fire, addPlayer, reset, place } = window.__fx, out = {};
      const snap = () => { const S = Fx._debug.S; let h = 0; for (let i = 0; i < S.count * 20; i++) h = (h * 31 + Math.fround(S.buf.array[i]) * 1000) % 2147483647; return h + ':' + S.count; };
      reset(); place(-28, -6.1, 90, 0); addPlayer('a', -19, -6, 270, 1);
      fire('a', 'volt', 270, 0); bus.emit('boom', { kind: 'nade', p: [-22, 0.2, -6], r: 6.5 }); tick(0.03);
      const before = Fx.stats(), h0 = snap();
      G.paused = true; G.role = 'solo'; tick(1.5);
      out.frozen = Fx.stats().tracers === before.tracers && Fx.stats().glow === before.glow && snap() === h0;
      G.role = 'host'; tick(0.5); out.mpRuns = Fx.stats().tracers === 0;                 // a paused multiplayer menu does not stop the world
      G.role = 'solo'; G.paused = false; tick(0.5);
      fire('a', 'pulse', 270, 0); tick(0.02);
      Fx.clear(); const S = Fx._debug.S;
      out.clear = Fx.stats().instances === 0 && S.mesh.visible === false && S.numMesh.visible === false && S.light.intensity === 0;
      bus.emit('boom', { kind: 'nade', p: [-22, 0.2, -6], r: 6.5 }); tick(0.1);
      bus.emit('phase', { from: 'end', to: 'countdown' });
      out.phase = Fx.stats().glow === 0 && Fx.stats().smoke === 0 && Fx.stats().decals === 0;
      return out;
    });
    check('solo pause freezes every effect (identical instance buffer)', flow.frozen);
    check('pause in a hosted match does not freeze effects', flow.mpRuns);
    check('Fx.clear() empties the pools and hides the meshes and the light', flow.clear);
    check('phase -> countdown clears the previous match', flow.phase);

    // --- event shapes: turret, drops, own events, junk ---------------------------------------------------------------
    const misc = await ev(() => {
      const { Fx, G, bus, tick, reset, place, addPlayer } = window.__fx, out = {};
      reset(); place(-28, -6, 90, 0); addPlayer('a', -20, -6, 270, 1);
      G.ents.turrets = [{ id: 't1', owner: 'a', team: 1, x: -24, z: -6, yaw: 0, hp: 60 }];
      bus.emit('turret', { op: 'fire', id: 't1', to: [-20, 1.15, -6], hit: false }); tick(0.05); out.turretMiss = Fx.stats().glow + Fx.stats().tracers;
      bus.emit('turret', { op: 'fire', id: 't1', to: [-20, 1.15, -6], hit: true }); tick(0.05); out.turretHit = Fx.stats().glow; out.turretTracers = Fx.stats().tracers;
      Fx.clear();
      bus.emit('turret', { op: 'fire', id: 't1', to: 'a', hit: true }); tick(0.05); out.turretHitById = Fx.stats().glow;
      Fx.clear();
      bus.emit('drop', { op: 'pick', id: 'd', kind: 'health', x: -22, z: -6, by: 'a', me: false }); tick(0.05); out.pick = Fx.stats().glow;
      bus.emit('drop', { op: 'land', id: 'd', kind: 'health', x: -22, z: -6 }); tick(0.05); out.land = Fx.stats().smoke;
      bus.emit('drop', { op: 'call', id: 'd', kind: 'health', x: -22, z: -6, eta: 6 }); tick(0.05);
      Fx.clear();
      const junk = [
        ['shot', null], ['shot', {}], ['shot', { by: 'a', w: 'nope', o: [0, 1, 0], d: [0, 0, -1], len: NaN, hit: null }], ['shot', { by: 'zz', w: 'pulse', o: [NaN, 1, 0], d: [0, 0, -1], len: 5 }],
        ['shot', { by: 'a', w: 'pulse', o: [-20, 1.6, -6], d: [1, 0, 0], len: 0, pellet: 0, mine: false, hit: { kind: 'world' } }],
        ['shot', { by: 'a', w: 'scatter', o: [-20, 1.6, -6], d: [1, 0, 0], len: 9, pellet: 3, mine: true, hit: { kind: 'player', id: 'nobody', zone: 'head', p: null, n: null } }],
        ['hitconfirm', null], ['hitconfirm', {}], ['hitconfirm', { to: 'a', dmg: 'x' }], ['hitconfirm', { to: 'a', dmg: -5 }], ['hitconfirm', { to: 'a', dmg: 123456 }],
        ['damage', null], ['damage', { mine: true }], ['damage', { to: 'a', mine: true, amt: null, absorbed: 12 }],
        ['kill', null], ['kill', {}], ['kill', { to: 'nobody', mine: true }], ['spawn', null], ['spawn', { id: 'a' }], ['spawn', { id: 'nobody', x: 1, z: 2 }],
        ['drop', null], ['drop', { op: 'pick' }], ['drop', { op: 'pick', kind: 'mystery', x: 0, z: 0 }], ['boom', null], ['boom', {}], ['boom', { kind: 'mystery', p: [0, 0, 0] }],
        ['boom', { kind: 'nade', p: [0, -3, 0], r: -1 }], ['boom', { kind: 'rocket', p: [0, 40, 0], r: 4.5 }], ['boom', { kind: 'flash', p: { x: 1, y: 1, z: 1 } }],
        ['turret', null], ['turret', { op: 'fire', id: 'nope' }], ['turret', { op: 'fire', id: 't1', to: null, hit: true }], ['turret', { op: 'die', id: 't1' }], ['turret', { op: 'expire', id: 't1' }],
        ['phase', null], ['phase', {}],
      ];
      for (const [name, e] of junk) bus.emit(name, e);
      tick(0.5);
      const S = Fx._debug.S, a = S.buf.array, n = S.numBuf.array; let bad = 0;
      for (let i = 0; i < S.count * 20; i++) if (!Number.isFinite(a[i])) bad++;
      for (let i = 0; i < S.digits * 16; i++) if (!Number.isFinite(n[i])) bad++;
      out.junkBad = bad; out.junkStats = Fx.stats();
      return out;
    });
    check('turret miss: Fx adds nothing (Props draws the bolt)', misc.turretMiss === 0, String(misc.turretMiss));
    check('turret hit: splash on the target, no Fx tracer', misc.turretHit > 0 && misc.turretTracers === 0 && misc.turretHitById > 0, JSON.stringify([misc.turretHit, misc.turretTracers, misc.turretHitById]));
    check('drop pick sparkles, drop land raises dust', misc.pick > 10 && misc.land >= 5, JSON.stringify([misc.pick, misc.land]));
    check('malformed events: nothing thrown, no NaN drawn', misc.junkBad === 0, JSON.stringify(misc.junkStats));

    // --- Last Stand (SPEC 13.7): a boss going down, an upgrade taken, upgrades appearing ----------------------------------
    const ls = await ev(() => {
      const { Fx, G, bus, tick, reset, place, addPlayer, addBoss, addPerk, confirm, C } = window.__fx, out = {}, { S, P, SPR, F } = Fx._debug;
      const near = (a, b) => Math.abs(a - b) < 0.02, rgb = (h) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255];
      /** Live glow particles of one sprite: [count, widest end size, tint of the widest (unit scale), its x, y, z]. */
      const scan = (sprite) => {
        const d = P.glow.d; let n = 0, best = -1;
        for (let i = 0; i < P.glow.n; i++) { const o = i * F.STRIDE; if (d[o + F.SPRITE] !== sprite) continue; n++; if (best < 0 || d[o + F.S1] > d[best + F.S1]) best = o; }
        if (best < 0) return { n: 0, size: 0, at: [0, 0, 0] };
        return { n, size: d[best + F.S1], at: [d[best + F.PX], d[best + F.PY], d[best + F.PZ]] };
      };
      /** How many live particles of a sprite carry exactly this colour (whatever its brightness). */
      const tinted = (sprite, hex) => {
        const d = P.glow.d, w = rgb(hex), wm = Math.max(...w); let n = 0;
        for (let i = 0; i < P.glow.n; i++) { const o = i * F.STRIDE, m = Math.max(d[o + F.TR], d[o + F.TG], d[o + F.TBL]) || 1; if (d[o + F.SPRITE] === sprite && near(d[o + F.TR] / m, w[0] / wm) && near(d[o + F.TG] / m, w[1] / wm) && near(d[o + F.TBL] / m, w[2] / wm)) n++; }
        return n;
      };
      const kill = (to) => bus.emit('kill', { by: 'host', to, src: 'pulse', head: false, streak: 1, assists: [], first: false, mine: false, me: false });
      const fresh = () => { reset(); place(-28, -6, 90, 0); };
      // a drone, then a boss, each on its own
      fresh(); addPlayer('d', -20, -6, 270, 0); kill('d'); tick(1 / 60); out.drone = { glow: Fx.stats().glow, ring: scan(SPR.ring).size, shake: window.__info().shake.length };
      tick(1.1); out.droneLate = Fx.stats().glow;
      fresh(); const boss = addBoss('lancer', -20, -6, 270), def = C.bossOf('lancer'); kill(boss.id); tick(1 / 60);
      out.boss = { glow: Fx.stats().glow, ring: scan(SPR.ring).size, tinted: tinted(SPR.ring, def.tint), hostile: tinted(SPR.ring, C.HOSTILE.int), shake: window.__info().shake.length };
      tick(1.1); out.bossLate = Fx.stats().glow; out.bossColumn = scan(SPR.beam).n;
      tick(4); out.bossGone = Fx.stats().glow + Fx.stats().smoke;
      // numbers on a boss hang beside its shoulder
      fresh(); const b2 = addBoss('colossus', -20, -6, 270); confirm(b2.id, 24, false, false); tick(0.05);
      out.numDigits = Fx.stats().digits; out.numY = +S.numBuf.array[1].toFixed(2); out.numSide = Math.round(S.numBuf.array[4]); out.numWantY = +(1.5 * C.bossOf('colossus').size).toFixed(2);
      // an upgrade target is never "tagged out" and never "respawns"
      fresh(); const u = addPerk('medic', -22, -6); kill(u.id); bus.emit('spawn', { id: u.id, x: u.x, z: u.z, yaw: 0, me: false }); tick(1 / 60); out.perkKill = Fx.stats().glow;
      // taken: rings in its colour at `at`
      fresh(); bus.emit('perk', { op: 'take', ids: [], id: 'plating', by: 'host', at: [-22, 1.1, -5], mine: true }); tick(1 / 60);
      const tr = scan(SPR.ring);
      out.take = { glow: Fx.stats().glow, rings: tr.n, ring: tr.size, at: tr.at.map((v) => +v.toFixed(2)), tinted: tinted(SPR.ring, C.PERKS.plating.tint) };
      tick(3); out.takeGone = Fx.stats().glow;
      // offered: a shimmer at each target; targets that are not in my state yet get theirs when they arrive, or never
      fresh(); const ps = ['medic', 'overclock', 'siphon'].map((id, i) => addPerk(id, -24, -8 + i * 2));
      bus.emit('perk', { op: 'offer', ids: ps.map((p) => p.id), id: null, by: null, at: null, mine: false }); tick(1 / 60);
      out.offer = { rings: scan(SPR.ring).n, columns: scan(SPR.beam).n, glow: Fx.stats().glow };
      fresh(); bus.emit('perk', { op: 'offer', ids: ['u_medic', 'u_siphon'], id: null, by: null, at: null, mine: false }); tick(0.2); out.offerEarly = Fx.stats().glow;
      addPerk('medic', -24, -6); tick(1 / 60); out.offerArrived = scan(SPR.ring).n; tick(1); addPerk('siphon', -24, -4); tick(0.1); out.offerTooLate = scan(SPR.ring).n;
      // junk
      fresh();
      for (const e of [null, {}, { op: 'take' }, { op: 'take', id: 'nope', at: [0, 1, 0] }, { op: 'take', id: 'medic', at: [NaN, 1, 0] }, { op: 'take', id: 'medic', at: 'x' }, { op: 'take', id: 'toString', at: [0, 1, 0] },
        { op: 'offer' }, { op: 'offer', ids: 'abc' }, { op: 'offer', ids: [null, 5, {}] }, { op: 'offer', ids: ['a', 'b', 'c', 'd', 'e', 'f'] }, { op: 'gone' }, { op: 'what', id: 'medic', at: [0, 1, 0] }]) bus.emit('perk', e);
      addPlayer('odd', -20, -6, 270, 0).boss = 'nobody'; kill('odd'); addPlayer('odd2', -20, -4, 270, 0).boss = 'constructor'; kill('odd2');
      tick(0.5);
      const a = S.buf.array; let bad = 0;
      for (let i = 0; i < S.count * 20; i++) if (!Number.isFinite(a[i])) bad++;
      out.junk = { bad, rings: scan(SPR.ring).n };
      return out;
    });
    check('boss down: a bigger burst than a drone (more than twice the particles, rings more than twice as wide, shakes the camera)',
      ls.boss.glow > ls.drone.glow * 2 && ls.boss.ring > ls.drone.ring * 2 && ls.boss.shake > 0 && ls.drone.shake === 0, JSON.stringify({ drone: ls.drone, boss: ls.boss }));
    check('boss down: in the boss\'s own tint, not hostile red', ls.boss.tinted >= 2 && ls.boss.hostile === 0, JSON.stringify([ls.boss.tinted, ls.boss.hostile]));
    check('boss down: keeps going while the rig sinks (column of light after 1.1 s, a drone\'s burst is nearly over), then drains', ls.bossColumn >= 1 && ls.bossLate > ls.droneLate * 3 && ls.bossGone === 0, JSON.stringify([ls.bossLate, ls.droneLate, ls.bossColumn, ls.bossGone]));
    check('numbers on a boss hang beside its shoulder', ls.numDigits === 2 && ls.numY === ls.numWantY && ls.numSide > 20, JSON.stringify([ls.numDigits, ls.numY, ls.numWantY, ls.numSide]));
    check('an upgrade target: no tag burst, no respawn beam', ls.perkKill === 0, String(ls.perkKill));
    check('upgrade taken: a ring burst in its tint at `at`, then drains', ls.take.rings >= 3 && ls.take.glow > 30 && ls.take.tinted >= 2 && ls.take.at[0] === -22 && ls.take.at[2] === -5 && ls.take.ring > 4 && ls.takeGone === 0, JSON.stringify(ls.take));
    check('upgrades offered: a shimmer at each of the three', ls.offer.rings === 3 && ls.offer.columns === 3, JSON.stringify(ls.offer));
    check('offer before the targets are known: shimmer when one arrives within 0.6 s, none after', ls.offerEarly === 0 && ls.offerArrived === 1 && ls.offerTooLate === 0, JSON.stringify([ls.offerEarly, ls.offerArrived, ls.offerTooLate]));
    check('malformed perk events and unknown boss ids: nothing thrown, no NaN, a plain drone burst', ls.junk.bad === 0 && ls.junk.rings >= 2, JSON.stringify(ls.junk));
    const lsSteps = [];
    for (const n of ['boss_down', 'boss_down_end', 'boss_down_q0', 'boss_numbers', 'perk_take', 'perk_offer', 'ar_boss_down', 'ar_perk_take', 'ar_perk_offer']) { const i = await step(n); lsSteps.push(`${n} ${i.fxCalls}/${i.fxTriangles}`); if (i.fxCalls > 2) lsSteps.push('TOO MANY'); }
    check('Last Stand steps render within 2 draw calls', !lsSteps.includes('TOO MANY'), lsSteps.join(', '));

    // --- other viewports ---------------------------------------------------------------------------------------------------
    for (const [w, h] of [[667, 375], [1280, 720]]) {
      await page.setViewportSize({ width: w, height: h });
      await page.waitForFunction(([ww, hh]) => window.__info().view[0] === ww && window.__info().view[1] === hh, [w, h], { timeout: 5000 }).catch(() => {});
      const info = await step('budget');
      check(`${w}x${h}: budget scene renders within 2 draw calls`, info.fxCalls <= 2 && info.view[0] === w, `${info.fxCalls} calls, ${info.fxTriangles} triangles, view ${info.view}`);
    }
  } catch (e) { errors.push('e2e: ' + (e && e.stack || e)); }
  check('no page errors or console errors', errors.length === 0 && logs.length === 0, JSON.stringify({ errors, logs }).slice(0, 1500));
  await browser.close(); await srv.close();
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
