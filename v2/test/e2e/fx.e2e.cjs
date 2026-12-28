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

    // Numbers jump off whoever I hit on the Pro screen only (SPEC 13.18): the rules below are its rules, and the simple screen has a check of its own.
    await ev(() => { window.__fx.G.cfg.controls = 'pro'; });

    // --- scene objects ---------------------------------------------------------------------------------------------
    const objs = await ev(() => window.__fx.R.world.children.filter((o) => /^fx-/.test(o.name)).map((o) => [o.name, o.type, o.renderOrder]));
    check('adds exactly three meshes (particles, numbers, brass) and one light to R.world', objs.length === 4 && objs.filter((o) => o[1] === 'Mesh').length === 3 && objs.some((o) => o[1] === 'PointLight'), JSON.stringify(objs));

    // --- budget: 30 tracers + 3 explosions -----------------------------------------------------------------------
    const b2 = await step('budget'), b1 = await step('budget_q1'), b0 = await step('budget_q0');
    check('budget scene: Fx costs at most 2 draw calls', b2.fxCalls <= 2 && b1.fxCalls <= 2 && b0.fxCalls <= 2, `q2 ${b2.fxCalls}, q1 ${b1.fxCalls}, q0 ${b0.fxCalls}`);
    check('budget scene: Fx triangles stay small', b2.fxTriangles < 4500, `q2 ${b2.fxTriangles}, q1 ${b1.fxTriangles}, q0 ${b0.fxTriangles} triangles; whole demo scene ${b2.calls} calls / ${b2.triangles} triangles`);
    check('quality scales the particle count', b0.fx.instances < b1.fx.instances && b1.fx.instances < b2.fx.instances, `${b0.fx.instances} < ${b1.fx.instances} < ${b2.fx.instances}`);
    check('20 tracers alive in the budget scene (30 shots, not every one shows its tracer)', b2.fx.tracers === 20, String(b2.fx.tracers));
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
    // the simple screen says a hit once, at the dot (the mark, the thin line, OUT +23): no number over the fight
    const plain = await ev(() => {
      const { Fx, G, bus, tick, reset, place, addPlayer, addBoss } = window.__fx, out = {};
      const hit = (to, dmg, head, kill) => bus.emit('hitconfirm', { to, zone: head ? 'head' : 'body', dmg, kill, head });
      const fresh = () => { reset(); place(-28, -6, 90, 0); addPlayer('a', -20, -6, 270, 0); };
      G.cfg.controls = 'simple';
      fresh(); hit('a', 44, false, false); bus.emit('damage', { to: 'a', by: 'host', amt: 44, src: 'pulse', zone: 'body', hp: 50, absorbed: 0, me: false, mine: true, fromYaw: 0 }); tick(0.05); out.hit = Fx.stats().digits;
      fresh(); hit('a', 154, true, true); bus.emit('kill', { by: 'host', to: 'a', mine: true, me: false, head: true }); tick(0.05); out.tag = Fx.stats().digits;
      fresh(); addBoss('tempest', -20, -3, 270); hit('tempest', 24, false, false); tick(0.05); out.boss = Fx.stats().digits;
      G.cfg.controls = 'pro'; hit('a', 44, false, false); tick(0.05); out.pro = Fx.stats().digits;
      G.cfg.controls = 'simple'; tick(0.05); out.left = Fx.stats().digits; G.cfg.controls = 'pro';
      return out;
    });
    check('the simple screen: no number jumps off a hit, a tag or a boss (the mark at the dot says it once); the Pro screen shows them', plain.hit === 0 && plain.tag === 0 && plain.boss === 0 && plain.pro === 2, JSON.stringify(plain));
    check('... and one that was in the air when the buttons were changed is gone with them', plain.left === 0, JSON.stringify(plain));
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

    // --- the armoury (SPEC 14.10): every weapon has a round that is seen, the quiet ones next to none; spent cases; the blade
    const arm = await ev(() => {
      const { Fx, G, C, bus, tick, reset, place, addPlayer, fire } = window.__fx, S = Fx._debug.S, out = { light: {}, bad: [] }, q0 = S.q;
      const ink = () => { const a = S.buf.array; let sum = 0; for (let i = 0; i < S.count; i++) sum += Math.min(1, a[i * 20 + 8]) * Math.min(4, a[i * 20 + 9]) * a[i * 20 + 19] * (a[i * 20 + 16] + a[i * 20 + 17] + a[i * 20 + 18]); return sum; };
      for (const w of C.WEAPON_IDS) { if (C.WEAPONS[w].melee) continue; reset(); place(-28, -6, 90, 0); addPlayer('a', -20, -2, 270, 1); fire('a', w, 270, 0); tick(0.016); const v = ink(); out.light[w] = +v.toFixed(3); if (!(v > 0)) out.bad.push(w); tick(2); if (Fx.stats().tracers) out.bad.push(w + ' stays'); }
      const cell = (q) => { reset(); place(0, 0, 0, 0); S.q = q; addPlayer('a', 0, -4, 90, 1); fire('a', 'pulse', 90, 0); tick(0.05); const n = Fx.stats().cases, d = S.cases.data; tick(1.6); const y = d[1], still = Math.hypot(d[3], d[4], d[5]); tick(8); return { n, y: +y.toFixed(3), still: +still.toFixed(2), left: Fx.stats().cases }; };
      out.cell = [cell(0), cell(1), cell(2)];
      reset(); place(0, 0, 0, 0); fire('host', 'pulse', 0, 0); fire('host', 'scatter', 0, 0); tick(0.05); out.mine = Fx.stats().cases;
      reset(); place(0, 0, 0, 0); addPlayer('a', 0, -4, 90, 1); fire('a', 'scatter', 90, 0); tick(0.05); out.shell = Fx.stats().cases;
      reset(); place(0, 0, 0, 0); addPlayer('a', 0, -26, 90, 1); fire('a', 'pulse', 90, 0); tick(0.05); out.farCase = Fx.stats().cases;
      reset({ ar: true }); place(0, 0, 0, 0); addPlayer('a', 0, -4, 90, 1, 0); fire('a', 'pulse', 90, 0); tick(0.05); out.personCase = Fx.stats().cases;
      // the first frame shows a round however slow the phone and however close the mark (tick() steps at 60 a second whatever it is given: a slow phone takes one long step)
      const slow = (dt) => Fx.update(dt, G.now);
      out.close = 0; for (let k = 0; k < 8; k++) { reset(); place(-28, -6, 90, 0); addPlayer('d', -25, -6, 270, 0, 2); fire('host', 'longshot', 90, -8, { spread: 0 }); slow(1 / 20); if (ink() > 0 && Fx.stats().tracers) out.close++; }
      const wisp = (q) => { reset(); S.q = q; Fx.wisp(0, 1.4, -1, 1); tick(0.05); return Fx.stats().smoke; }; out.wisp = [wisp(0), wisp(1), wisp(2)];
      // a paused solo match stands still: what is let off then would hang in one spot and burst out on Resume
      { reset(); S.q = 2; tick(0.05); const role = G.role, n0 = Fx.stats().smoke; G.role = 'solo'; G.paused = true; for (let i = 0; i < 30; i++) { Fx.wisp(0, 1.4, -1, 1); tick(0.05); } G.paused = false; tick(0.05); out.pausedWisp = Fx.stats().smoke - n0; G.role = role; }
      // another shooter's flash: how many frames it is drawn at 60, 30 and 15 pictures a second, how far it reaches, and the wisp after a burst
      const flash = (w, fps) => { reset(); place(0, 0, 0, 0); addPlayer('a', 0, -6, 90, 1); fire('a', w, 90, 0); let n = 0, reach = 0; for (let i = 0; i < fps; i++) { slow(1 / fps); const d = Fx._debug.P.glow.d, F = Fx._debug.F; let on = 0; for (let k = 0; k < Fx.stats().glow; k++) { const o = k * F.STRIDE; if (d[o + F.AGE] >= 0 && d[o + F.SPRITE] === Fx._debug.SPR.muzzle && Math.abs(d[o + F.PZ] + 6) < 0.5 && Math.abs(d[o + F.PX]) < 1.2) { on++; reach = Math.max(reach, d[o + F.S0]); } } if (on) n++; } return [n, +reach.toFixed(2)]; };
      out.flash = { q60: flash('pulse', 60), q30: flash('pulse', 30), q15: flash('pulse', 15), big: flash('scatter', 60), quiet: flash('wasp', 60) };
      const burst = (w, shots) => { reset(); place(0, 0, 0, 0); addPlayer('a', 0, -6, 90, 1); for (let i = 0; i < shots; i++) { fire('a', w, 90, 8); tick(0.09); } const n0 = Fx.stats().smoke; tick(0.06); return Fx.stats().smoke - n0; };
      out.burst = [burst('pulse', 1), burst('pulse', 6), burst('longshot', 1)];
      S.q = q0;
      const cut = (ar, tm, bot) => { reset({ ar }); place(0, 0, 0, 0); addPlayer('p', 0, -2, 180, tm); const p = G.players.get('p'); if (p && bot !== undefined) p.bot = bot; bus.emit('swing', { by: 'host', heavy: true, mine: true, hit: { kind: 'player', id: 'p', p: [0, 1.2, -1.8] } }); tick(0.02); return Fx.stats().smoke; };
      out.cutRange = cut(false, 1);
      for (const junk of [null, {}, { hit: {} }, { hit: { kind: 'world', p: [NaN, 0, 0] } }]) bus.emit('swing', junk);
      reset(); return out;
    });
    check('every weapon has a round that shows and goes', arm.bad.length === 0, JSON.stringify(arm.bad));
    check('the quiet weapons leave next to nothing in the air', Math.max(arm.light.hush, arm.light.wasp) < 0.2 * Math.min(arm.light.pulse, arm.light.forge, arm.light.spark), JSON.stringify(arm.light));
    check('the case of a bot\'s weapon falls, lies on the ground and is cleared away; none on the lowest quality', arm.cell[0].n === 0 && arm.cell.slice(1).every((c) => c.n === 1 && c.y > 0 && c.y < 0.03 && c.still < 0.3 && c.left === 0), JSON.stringify(arm.cell));
    check('one case a pull (a shotgun too), none from my own hands (the weapon there throws it itself), none far away, none off a real person', arm.mine === 0 && arm.shell === 1 && arm.farCase === 0 && arm.personCase === 0, JSON.stringify([arm.mine, arm.shell, arm.farCase, arm.personCase]));
    check('a round at three metres is seen at 20 frames a second', arm.close === 8, String(arm.close));
    check('nothing is let off into a paused match', arm.pausedWisp === 0, String(arm.pausedWisp));
    check('vapour off a hot muzzle, not on the lowest quality', arm.wisp[0] === 0 && arm.wisp[1] === 1 && arm.wisp[2] === 1, JSON.stringify(arm.wisp));
    check('another shooter\'s flash: two frames at 60 a second, one however slow the phone, bigger for a shotgun, none for a quiet weapon', arm.flash.q60[0] === 2 && arm.flash.q30[0] === 1 && arm.flash.q15[0] === 1 && arm.flash.big[1] > arm.flash.q60[1] && arm.flash.quiet[0] === 0, JSON.stringify(arm.flash));
    check('a barrel smokes after a burst and after one round of a bolt rifle, not after a single shot', arm.burst[0] <= 0 && arm.burst[1] > 0 && arm.burst[2] > 0, JSON.stringify(arm.burst));
    check('a swing that lands on a drawn body raises a puff of cloth and threads', arm.cutRange > 3, String(arm.cutRange));

    // --- event shapes: turret, drops, own events, junk ---------------------------------------------------------------
    const misc = await ev(() => {
      const { Fx, G, bus, tick, reset, place, addPlayer } = window.__fx, out = {};
      reset(); place(-28, -6, 90, 0); addPlayer('a', -20, -6, 270, 1);
      G.ents.turrets = [{ id: 't1', owner: 'a', team: 1, x: -24, z: -6, yaw: 0, hp: 60 }];
      bus.emit('turret', { op: 'fire', id: 't1', to: [-20, 1.15, -6], hit: false }); tick(0.05); out.turretMiss = Fx.stats().glow + Fx.stats().tracers;
      bus.emit('turret', { op: 'fire', id: 't1', to: [-20, 1.15, -6], hit: true }); tick(0.05); out.turretHit = Fx.stats().smoke; out.turretTracers = Fx.stats().tracers;
      Fx.clear();
      bus.emit('turret', { op: 'fire', id: 't1', to: 'a', hit: true }); tick(0.05); out.turretHitById = Fx.stats().smoke;
      Fx.clear();
      bus.emit('drop', { op: 'pick', id: 'd', kind: 'health', x: -22, z: -6, by: 'a', me: false }); tick(0.05); out.pick = Fx.stats().smoke;
      bus.emit('drop', { op: 'land', id: 'd', kind: 'health', x: -22, z: -6 }); tick(0.05); out.land = Fx.stats().smoke - out.pick;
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
    check('a drop taken or landing raises a little dust', misc.pick >= 3 && misc.land >= 5, JSON.stringify([misc.pick, misc.land]));
    check('malformed events: nothing thrown, no NaN drawn', misc.junkBad === 0, JSON.stringify(misc.junkStats));

    // --- Last Stand (SPEC 13.7): a boss going down, an upgrade taken, upgrades appearing ----------------------------------
    const ls = await ev(() => {
      const { Fx, G, bus, tick, reset, place, addPlayer, addBoss, addPerk, confirm, C } = window.__fx, out = {}, { S, P, SPR, F } = Fx._debug;
      /** Live glow particles of one sprite: [count, widest end size, tint of the widest (unit scale), its x, y, z]. */
      const scan = (sprite) => {
        const d = P.glow.d; let n = 0, best = -1;
        for (let i = 0; i < P.glow.n; i++) { const o = i * F.STRIDE; if (d[o + F.SPRITE] !== sprite) continue; n++; if (best < 0 || d[o + F.S1] > d[best + F.S1]) best = o; }
        if (best < 0) return { n: 0, size: 0, at: [0, 0, 0] };
        return { n, size: d[best + F.S1], at: [d[best + F.PX], d[best + F.PY], d[best + F.PZ]] };
      };
      const kill = (to) => bus.emit('kill', { by: 'host', to, src: 'pulse', head: false, streak: 1, assists: [], first: false, mine: false, me: false });
      const fresh = () => { reset(); place(-28, -6, 90, 0); };
      // a drone, then a boss, each on its own
      fresh(); addPlayer('d', -20, -6, 270, 0); kill('d'); tick(1 / 60); out.drone = { all: Fx.stats().glow + Fx.stats().smoke, light: scan(SPR.ring).n + scan(SPR.beam).n, shake: window.__info().shake.length };
      tick(1.1); out.droneLate = Fx.stats().smoke;
      fresh(); const boss = addBoss('lancer', -20, -6, 270); kill(boss.id); tick(1 / 60);
      out.boss = { all: Fx.stats().glow + Fx.stats().smoke, light: scan(SPR.ring).n + scan(SPR.beam).n, shake: window.__info().shake.length };
      tick(1.1); out.bossLate = Fx.stats().smoke;
      tick(4); out.bossGone = Fx.stats().glow + Fx.stats().smoke;
      // numbers on a boss hang beside its shoulder
      fresh(); const b2 = addBoss('colossus', -20, -6, 270); confirm(b2.id, 24, false, false); tick(0.05);
      out.numDigits = Fx.stats().digits; out.numY = +S.numBuf.array[1].toFixed(2); out.numSide = Math.round(S.numBuf.array[4]); out.numWantY = +(1.5 * C.bossOf('colossus').size).toFixed(2);
      // an upgrade target is never "tagged out" and never "respawns"
      fresh(); const u = addPerk('medic', -22, -6); kill(u.id); bus.emit('spawn', { id: u.id, x: u.x, z: u.z, yaw: 0, me: false }); tick(1 / 60); out.perkKill = Fx.stats().glow + Fx.stats().smoke;
      // taken: rings in its colour at `at`
      fresh(); bus.emit('perk', { op: 'take', ids: [], id: 'plating', by: 'host', at: [-22, 1.1, -5], mine: true }); tick(1 / 60);
      { const d = P.smoke.d; out.take = { sparks: Fx.stats().glow, smoke: Fx.stats().smoke, rings: scan(SPR.ring).n, near: P.smoke.n > 0 && Math.hypot(d[F.PX] + 22, d[F.PZ] + 5) < 0.6 }; }
      tick(3); out.takeGone = Fx.stats().glow + Fx.stats().smoke;
      // offered: a shimmer at each target; targets that are not in my state yet get theirs when they arrive, or never
      fresh(); const ps = ['medic', 'overclock', 'siphon'].map((id, i) => addPerk(id, -24, -8 + i * 2));
      bus.emit('perk', { op: 'offer', ids: ps.map((p) => p.id), id: null, by: null, at: null, mine: false }); tick(1 / 60);
      out.offer = { glow: Fx.stats().glow, dust: ps.map((p) => { const d = P.smoke.d; let n = 0; for (let i = 0; i < P.smoke.n; i++) if (Math.hypot(d[i * F.STRIDE + F.PX] - p.x, d[i * F.STRIDE + F.PZ] - p.z) < 0.8) n++; return n; }) };
      fresh(); bus.emit('perk', { op: 'offer', ids: ['u_medic', 'u_siphon'], id: null, by: null, at: null, mine: false }); tick(0.2); out.offerEarly = Fx.stats().smoke;
      addPerk('medic', -24, -6); tick(1 / 60); out.offerArrived = Fx.stats().smoke; tick(3); addPerk('siphon', -24, -4); tick(0.1); out.offerTooLate = Fx.stats().smoke;
      // junk
      fresh();
      for (const e of [null, {}, { op: 'take' }, { op: 'take', id: 'nope', at: [0, 1, 0] }, { op: 'take', id: 'medic', at: [NaN, 1, 0] }, { op: 'take', id: 'medic', at: 'x' }, { op: 'take', id: 'toString', at: [0, 1, 0] },
        { op: 'offer' }, { op: 'offer', ids: 'abc' }, { op: 'offer', ids: [null, 5, {}] }, { op: 'offer', ids: ['a', 'b', 'c', 'd', 'e', 'f'] }, { op: 'gone' }, { op: 'what', id: 'medic', at: [0, 1, 0] }]) bus.emit('perk', e);
      addPlayer('odd', -20, -6, 270, 0).boss = 'nobody'; kill('odd'); addPlayer('odd2', -20, -4, 270, 0).boss = 'constructor'; kill('odd2');
      tick(0.5);
      const a = S.buf.array; let bad = 0;
      for (let i = 0; i < S.count * 20; i++) if (!Number.isFinite(a[i])) bad++;
      out.junk = { bad, dust: Fx.stats().smoke };
      return out;
    });
    check('boss down: much more than a bot going down, felt too; no rings, no columns of light', ls.boss.all > ls.drone.all * 2 && ls.boss.shake > 0 && ls.drone.shake === 0 && ls.boss.light === 0 && ls.drone.light === 0, JSON.stringify({ drone: ls.drone, boss: ls.boss }));
    check('boss down: the dust of its fall hangs longer than a bot\'s, then drains', ls.bossLate > ls.droneLate && ls.bossGone === 0, JSON.stringify([ls.bossLate, ls.droneLate, ls.bossGone]));
    check('numbers on a boss hang beside its shoulder', ls.numDigits === 2 && ls.numY === ls.numWantY && ls.numSide > 20, JSON.stringify([ls.numDigits, ls.numY, ls.numWantY, ls.numSide]));
    check('an upgrade target: no tag burst, no respawn beam', ls.perkKill === 0, String(ls.perkKill));
    check('upgrade taken: the canister bursts at `at`, sparks and a hiss of vapour, no rings, then drains', ls.take.sparks > 8 && ls.take.smoke >= 3 && ls.take.near && ls.take.rings === 0 && ls.takeGone === 0, JSON.stringify(ls.take));
    check('upgrades offered: a little dust where each of the three is set down, no light', ls.offer.dust.every((n) => n >= 3) && ls.offer.glow === 0, JSON.stringify(ls.offer));
    check('offer before the targets are known: dust when one arrives within 0.6 s, none after', ls.offerEarly === 0 && ls.offerArrived >= 3 && ls.offerTooLate === 0, JSON.stringify([ls.offerEarly, ls.offerArrived, ls.offerTooLate]));
    check('malformed perk events and unknown boss ids: nothing thrown, no NaN, a plain bot\'s dust', ls.junk.bad === 0 && ls.junk.dust >= 2, JSON.stringify(ls.junk));
    const lsSteps = [];
    for (const n of ['boss_down', 'boss_down_end', 'boss_down_q0', 'boss_numbers', 'perk_take', 'perk_offer', 'ar_boss_down', 'ar_perk_take', 'ar_perk_offer']) { const i = await step(n); lsSteps.push(`${n} ${i.fxCalls}/${i.fxTriangles}`); if (i.fxCalls > 2) lsSteps.push('TOO MANY'); }
    check('Last Stand steps render within 2 draw calls', !lsSteps.includes('TOO MANY'), lsSteps.join(', '));

    // --- the phone's "reduce motion": light for people who are sensitive to flashes (core/calm.js) ------------------------------
    const glare = () => ev(() => {
      const { Fx, bus, tick, reset, place } = window.__fx, S = Fx._debug.S, out = {};
      for (const kind of ['nade', 'flash']) {
        reset(); place(-28, -6, 90, 0); bus.emit('boom', { kind, p: [-22, 0.15, -6], r: 6.5 }); let light = 0, room = 0;
        for (let f = 0; f < 12; f++) { tick(1 / 60); const o = S.buf.array; let sum = 0; for (let i = 0; i < S.count * 20; i += 20) if (o[i + 10] >= 0.5) sum += o[i + 8] * o[i + 9] * o[i + 19]; light = Math.max(light, sum); room = Math.max(room, S.light.intensity); }
        out[kind] = { light: +light.toFixed(2), room: +room.toFixed(2), smoke: Fx.stats().smoke };
      }
      return out;
    });
    const loud = await glare(); await page.emulateMedia({ reducedMotion: 'reduce' }); const calm = await glare(); await page.emulateMedia({ reducedMotion: null }); const again = await glare();
    check('reduced motion on the phone: a third of the light of a blast at most, as much smoke; switched off again it is all back', ['nade', 'flash'].every((k) => loud[k].light > 5 && calm[k].light <= loud[k].light / 3 && calm[k].room <= loud[k].room / 3 && calm[k].smoke >= loud[k].smoke * 0.85 && again[k].light > loud[k].light * 0.8), JSON.stringify([loud, calm, again]));

    // --- shots, hits and tags, as they have to read at room distances (SPEC 13.20) ---------------------------------------
    const sh = await ev(() => {
      const { Fx, G, bus, tick, reset, place, addPlayer, addBoss, fire, confirm, R, C } = window.__fx, out = {}, { S, P, SPR, F } = Fx._debug;
      /** Live particles of a pool: all, or one sprite, or those within r of a point. */
      const live = (pool, sprite, at, r) => {
        const d = pool.d; let n = 0;
        for (let i = 0; i < pool.n; i++) { const o = i * F.STRIDE; if (d[o + F.AGE] < 0 || (sprite != null && d[o + F.SPRITE] !== sprite)) continue; if (at && Math.hypot(d[o + F.PX] - at[0], d[o + F.PY] - at[1], d[o + F.PZ] - at[2]) > r) continue; n++; }
        return n;
      };
      const widest = (sprite) => { const d = P.glow.d; let w = 0; for (let i = 0; i < P.glow.n; i++) { const o = i * F.STRIDE; if (d[o + F.SPRITE] === sprite) w = Math.max(w, d[o + F.S0], d[o + F.S1]); } return w; };
      const kill = (to) => bus.emit('kill', { by: 'host', to, src: 'pulse', head: false, streak: 1, assists: [], first: false, mine: false, me: false });
      const spawn = (p) => bus.emit('spawn', { id: p.id, x: p.x, z: p.z, yaw: p.yaw, me: false });
      // 1. my shots at a bot 6 m away: a tracer now and then, a streak in flight and never a line that stays
      out.lines = {};
      for (const w of ['pulse', 'scatter', 'hush', 'longshot']) {
        reset(); place(-28, -6, 90, 0); addPlayer('d', -22, -6, 270, 0, 2); let seen = 0, stays = 0;
        for (let k = 0; k < 24; k++) { fire('host', w, 90, -3.8, { spread: 0 }); if (Fx.stats().tracers) seen++; let f = 0; while (Fx.stats().tracers && f < 60) { tick(1 / 60); f++; } stays = Math.max(stays, f); }
        out.lines[w] = { seen, stays };
      }
      // 2. a drone that is hit: a ring and sparks where the shot lands
      reset(); place(-28, -6, 90, 0); addPlayer('d', -24, -6, 270, 0, 2);
      let h = fire('host', 'pulse', 90, -5.7, { spread: 0 })[0]; tick(0.05);
      out.droneHit = { zone: h.zone, light: Fx.stats().glow, puff: live(P.smoke, null, h.p, 0.5) };
      // 3. the real world: on a real person nothing is drawn where the shot lands; the number still counts up
      reset({ ar: true }); place(0, 0, 0, 0); addPlayer('friend', 0, -6, 180, 0, 0);
      h = fire('host', 'pulse', 0, -3.8, { spread: 0 })[0]; tick(1 / 60);
      out.person = { hit: h && h.kind, particles: Fx.stats().glow + Fx.stats().smoke + Fx.stats().decals };
      confirm('friend', 11, false, false); tick(0.1); out.person.digits = Fx.stats().digits; out.person.after = Fx.stats().glow + Fx.stats().smoke + Fx.stats().decals;
      tick(1.5); kill('friend'); tick(1 / 60); out.person.tagged = Fx.stats().glow + Fx.stats().smoke;       // tagged out: still nothing on them
      G.ents.turrets = [{ id: 't1', owner: 'host', team: 0, x: 3, z: -3, yaw: 0, hp: 60 }];
      bus.emit('turret', { op: 'fire', id: 't1', to: [0, 1.15, -6], hit: true }); bus.emit('turret', { op: 'fire', id: 't1', to: 'friend', hit: true }); tick(0.1);
      out.person.turret = Fx.stats().glow + Fx.stats().smoke;
      addPlayer('rig2', 6, -6, 180, 0, 2); bus.emit('turret', { op: 'fire', id: 't1', to: [6, 1.15, -6], hit: true }); tick(0.1); out.person.turretOnRig = Fx.stats().smoke;
      reset({ ar: true }); place(0, 0, 0, 0); addPlayer('rig', 0, -6, 180, 0, 2);
      h = fire('host', 'pulse', 0, -3.8, { spread: 0 })[0]; tick(0.05);
      out.arDrone = { light: Fx.stats().glow, puff: live(P.smoke, null, h.p, 0.5) };
      // 4. a shot that lands on nothing ends in a puff where it runs out
      out.miss = {};
      for (const ar of [false, true]) {
        reset({ ar }); place(-28, -6, 90, 25);
        fire('host', 'pulse', 90, 25, { spread: 0 }); const d = C.WEAPONS.pulse.range, dir = [Math.cos(25 * Math.PI / 180), Math.sin(25 * Math.PI / 180)];
        const end = [-28 + dir[0] * d, C.EYE + dir[1] * d, -6];
        tick(0.1); const early = live(P.glow, null, end, 1.5) + live(P.smoke, null, end, 1.5);
        tick(d / 220); out.miss[ar ? 'ar' : 'range'] = { early, puff: live(P.glow, null, end, 1.5) + live(P.smoke, null, end, 1.5) };
        tick(2); out.miss[ar ? 'ar' : 'range'].left = Fx.stats().glow + Fx.stats().smoke;
      }
      // 5. a drone going down: a flash, sparks, debris that bounces, smoke that hangs for a moment
      out.down = {};
      for (const q of [2, 0]) {
        reset({ q }); place(-28, -6, 90, 0); addPlayer('d', -21, -6, 270, 0, 2); kill('d'); tick(1 / 60);
        const r = { light: Fx.stats().glow, total: Fx.stats().glow + Fx.stats().smoke };
        tick(0.9); r.smoke = Fx.stats().smoke; tick(3.5); r.left = Fx.stats().glow + Fx.stats().smoke;
        out.down['q' + q] = r;
      }
      // 6. a boss arrives with more than a drone does
      reset(); place(-28, -6, 90, 0); let p = addPlayer('d', -21, -6, 270, 0, 2); spawn(p); tick(1 / 60);
      out.droneIn = { dust: Fx.stats().smoke, light: Fx.stats().glow };
      reset(); place(-28, -6, 90, 0); p = addBoss('mauler', -21, -6, 270); spawn(p); tick(1 / 60);
      out.bossIn = { dust: Fx.stats().smoke, light: Fx.stats().glow };
      tick(4); out.bossIn.left = Fx.stats().glow + Fx.stats().smoke;
      // 7. a grenade: the smoke hangs, then it is gone
      reset({ ar: true }); place(0, 0, 0, 0); bus.emit('boom', { kind: 'nade', p: [0, 0.15, -5], r: 6.5 }); tick(0.1);
      out.nade = { smoke: Fx.stats().smoke }; tick(1.4); out.nade.hang = Fx.stats().smoke; tick(2.1); out.nade.left = Fx.stats().smoke + Fx.stats().glow;
      // ...its light is a flash and not a ball of fire: how long, how wide, and what is under it afterwards; a flash grenade is white
      const bright = () => { const d = P.glow.d; let n = 0, w = 0, blue = 0; for (let i = 0; i < P.glow.n; i++) { const o = i * F.STRIDE; if (d[o + F.AGE] < 0 || d[o + F.SPRITE] === SPR.streak) continue; n++; w = Math.max(w, d[o + F.S0], d[o + F.S1]); if (d[o + F.TBL] > d[o + F.TR] * 1.02) blue++; } return { n, w: +w.toFixed(1), blue }; };
      const boom = (kind, rad) => { reset({ ar: true }); place(0, 0, 0, 0); bus.emit('boom', { kind, p: [0, 0.15, -5], r: rad }); tick(1 / 60); const a = bright(), ring = live(P.smoke, null, [0, 0.1, -5], 1.6); let ms = 17; while (bright().n && ms < 900) { tick(1 / 60); ms += 17; } const far = P.smoke.n ? Math.max(...Array.from({ length: P.smoke.n }, (_, i) => Math.hypot(P.smoke.d[i * F.STRIDE + F.PX], P.smoke.d[i * F.STRIDE + F.PZ] + 5))) : 0; return { ...a, ms, ring, far: +far.toFixed(1), marks: Fx.stats().decals }; };
      out.blast = boom('nade', 6.5); out.white = boom('flash', 8);
      // ...and one that lies on a real thing blackens no floor: the camera shows that floor in front of the sofa. The host tells a blast half a metre above where it lies; a rocket at a wall marks the floor below as ever
      const at = (kind, y, how = { ar: true }) => { reset(how); place(0, 0, 0, 0); bus.emit('boom', { kind, p: [0, y, -5], r: 6.5 }); tick(0.1); return { marks: Fx.stats().decals, smoke: Fx.stats().smoke, light: Fx.stats().glow }; };
      out.lies = { floor: at('nade', 0.5), sofa: at('nade', 0.5 + 0.85), low: at('nade', 0.5 + 0.35), rocket: at('rocket', 1.1), flash: at('flash', 0.5), flashSofa: at('flash', 1.35), range: at('nade', 1.35, {}) };
      // 8. what is not light takes the room's light (smoke, dust, debris); glow does not
      const lit = () => { tick(1 / 60); const u = S.mat.uniforms.uLit.value; return [u.x, u.y, u.z].map((v) => +v.toFixed(3)); };
      reset({ ar: true }); R.camLight = { level: 0.35, r: 1, g: 1, b: 1 }; out.litDark = lit();
      R.camLight = { level: 1.6, r: 1.1, g: 1, b: 0.9 }; out.litSun = lit();
      reset(); out.litRange = lit();                                  // the range has its own light
      // a mark on a real wall is a part of that wall: it takes all of the light, not the root of it, or it would shine in a dim room
      const hole = (level) => { reset({ ar: true }); if (level) R.camLight = { level, r: 1, g: 1, b: 1 }; else delete R.camLight; place(0, 0, 0, 0); tick(1 / 60); bus.emit('shot', { by: 'me', w: 'pulse', o: [0, 1.62, 0], d: [0, 0, -1], len: 4, pellet: 0, mine: true, hit: { kind: 'world', id: null, zone: null, p: [0, 1.62, -4], n: [0, 0, 1], real: true, soft: false } }); tick(0.2); const o = P.decal.last; return P.decal.n ? +(P.decal.d[o + F.TR] * S.mat.uniforms.uLit.value.x).toFixed(4) : 0; };
      out.hole = [hole(0), hole(0.36), hole(1.4)];
      delete R.camLight; reset({ ar: true }); out.litNone = lit();     // an Engine without the value: as before
      return out;
    });
    check('tracers now and then: one pulse shot in four, one in eight for a quiet weapon, every one of the big rifle', sh.lines.pulse.seen === 6 && sh.lines.hush.seen === 3 && sh.lines.longshot.seen === 24 && sh.lines.scatter.seen > 0, JSON.stringify(sh.lines));
    check('a tracer is a streak in flight, not a line that stays (the air behind the big rifle\'s is gone in a seventh of a second)', sh.lines.pulse.stays <= 4 && sh.lines.scatter.stays <= 5 && sh.lines.longshot.stays <= 9, JSON.stringify(sh.lines));
    check('a bot that is hit: a puff of cloth where the shot lands, no ring, no sparks, no blood', sh.droneHit.zone === 'body' && sh.droneHit.puff >= 3 && sh.droneHit.light === 0, JSON.stringify(sh.droneHit));
    check('real world, a real person: nothing where it lands; the number still shows', sh.person.hit === 'player' && sh.person.particles === 0 && sh.person.after === 0 && sh.person.digits === 2, JSON.stringify(sh.person));
    check('real world, a real person: no burst when they are tagged out, no splash from a turret (a rig beside them still gets one)', sh.person.tagged === 0 && sh.person.turret === 0 && sh.person.turretOnRig > 0, JSON.stringify(sh.person));
    check('real world, a bot: the same puff as in the yard', sh.arDrone.puff >= 3 && sh.arDrone.light === 0, JSON.stringify(sh.arDrone));
    check('a shot that lands on nothing: a puff where it runs out, when the bolt gets there, then gone', sh.miss.range.early === 0 && sh.miss.range.puff >= 1 && sh.miss.range.left === 0 && sh.miss.ar.early === 0 && sh.miss.ar.puff >= 1 && sh.miss.ar.left === 0, JSON.stringify(sh.miss));
    check('a bot going down: dust where it falls, no light, then nothing', sh.down.q2.light === 0 && sh.down.q2.total >= 8 && sh.down.q2.smoke >= 1 && sh.down.q2.left === 0, JSON.stringify(sh.down.q2));
    check('...at quality 0 less of it', sh.down.q0.total < sh.down.q2.total && sh.down.q0.total >= 4 && sh.down.q0.left === 0, JSON.stringify(sh.down.q0));
    check('a boss arrives with more dust than a bot, neither with a beam of light', sh.bossIn.dust > sh.droneIn.dust * 1.5 && sh.bossIn.light === 0 && sh.droneIn.light === 0 && sh.bossIn.left === 0, JSON.stringify([sh.droneIn, sh.bossIn]));
    check('a grenade: smoke at once, still hanging a second and a half on, thinned out to nothing after three and a half', sh.nade.smoke >= 6 && sh.nade.hang >= 3 && sh.nade.left === 0, JSON.stringify(sh.nade));
    check('a grenade that goes off on a real sofa or a low table leaves no black mark on the floor under it and throws up no floor; on the floor it does, and so does a rocket at a wall', [sh.lies.sofa, sh.lies.low].every((l) => l.marks === 0 && l.smoke > 4 && l.light > 0 && l.smoke < sh.lies.floor.smoke) && sh.lies.floor.marks === 1 && sh.lies.rocket.marks === 1 && sh.lies.flashSofa.smoke < sh.lies.flash.smoke && sh.lies.range.marks === 1, JSON.stringify(sh.lies));
    check('its light is a flash of at most 80 ms and 7 m, dust runs out along the ground at once, a scorch is left', sh.blast.n > 0 && sh.blast.ms <= 84 && sh.blast.w <= 7 && sh.blast.far > 2.5 && sh.blast.marks === 1, JSON.stringify(sh.blast));
    check('a flash grenade is white, not blue, and fades within half a second', sh.white.n > 0 && sh.white.blue === 0 && sh.white.ms > 80 && sh.white.ms <= 500, JSON.stringify(sh.white));
    check('a mark on a real wall is as dim as the wall in a dim room', sh.hole[0] > 0 && Math.abs(sh.hole[1] / sh.hole[0] - 0.36) < 0.03 && sh.hole[2] >= sh.hole[0], JSON.stringify(sh.hole));
    check('smoke and dust take the room\'s light in the real world (dimmer in a dark room, brighter and tinted in sunlight), never on the range',
      sh.litDark[0] < 0.7 && sh.litDark[0] > 0.5 && sh.litSun[0] > 1.15 && sh.litSun[0] > sh.litSun[2] && sh.litRange.join() === '1,1,1' && sh.litNone.join() === '1,1,1', JSON.stringify([sh.litDark, sh.litSun, sh.litRange, sh.litNone]));
    const shSteps = [];
    for (const n of ['shots_room', 'shots_room_q0', 'ar_shots_room', 'drone_down', 'drone_down_q0', 'ar_drone_down', 'boss_in', 'ar_boss_in']) { const i = await step(n); shSteps.push(`${n} ${i.fxCalls}/${i.fxTriangles}`); if (i.fxCalls > (/_q0$/.test(n) ? 2 : 3)) shSteps.push('TOO MANY'); }
    check('room-distance steps render within 3 draw calls (particles, numbers, cases), 2 on the lowest quality', !shSteps.includes('TOO MANY'), shSteps.join(', '));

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
