// E2E for src/render/props.js against demo/props.demo.js (a stand-in Engine, fake G state and bus events).
//   node test/e2e/props.cjs
// Checks budgets (draw calls, triangles), pooling and clean-up, odd event orders, malformed events and allocation
// in the frame loop. Exit code 1 when a check fails.
const path = require('path');
const { chromium } = require('playwright');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { newPage } = require('../../tools/browser.cjs');

const results = [];
function check(name, cond, detail) {
  results.push({ name, ok: !!cond });
  console.log(`${cond ? '  ok  ' : '  FAIL'} ${name}${detail !== undefined ? '  ' + JSON.stringify(detail) : ''}`);
}

(async () => {
  await buildPage('demo/props.demo.js', path.join(ROOT, '.tmp', 'props-e2e.html'));
  const srv = await startServer(0);
  const browser = await chromium.launch({ args: ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--js-flags=--expose-gc', '--enable-precise-memory-info'] });
  const { page, errors, logs } = await newPage(browser, { w: 844, h: 390 });
  const run = (fn, arg) => page.evaluate(fn, arg);
  try {
    await page.goto(`${srv.url}/.tmp/props-e2e.html?test=1`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    await run(() => new Promise((r) => setTimeout(r, 400)));           // let the warm-up frames render

    // ---- structure and warm-up
    const boot = await run(() => { const d = window.__demo; d.freeze(true); d.baseState('team'); d.tick(0.016); return { kids: d.world.getObjectByName('props').children.map((m) => m.name), counts: d.counts(), programs: d.renderer.info.programs.length, cost: d.cost() }; });
    check('one root group with 11 solid batches and 2 quad batches', boot.kids.length === 13, boot.kids);
    check('nothing is drawn when nothing is in play', boot.cost.propsCalls === 0 && Object.values(boot.counts).every((n) => n === 0), boot.cost);

    // ---- budget: SPEC scene (2 turrets, 2 drops, zone, 3 projectiles, strike)
    const busy = await run(() => { const d = window.__demo; window.__step('all'); return { cost: d.cost(), counts: d.counts(), programs: d.renderer.info.programs.length }; });
    check('busy scene: props draw calls <= 30', busy.cost.propsCalls <= 30, busy.cost);
    check('busy scene: props triangles <= 40k', busy.cost.propsTris <= 40000, busy.cost.propsTris);
    check('shader programs were compiled during warm-up (none added by the first match)', busy.programs === boot.programs, [boot.programs, busy.programs]);
    check('busy scene draws 2 turrets (6 legs, 2 heads, 4 barrels), 2 crates, 1 chute', busy.counts.leg === 6 && busy.counts.gun === 2 && busy.counts.barrel === 4 && busy.counts.crate + busy.counts.med === 2 && busy.counts.chute === 1, busy.counts);

    // ---- reset on a new match
    const cleared = await run(() => { const d = window.__demo; d.bus.emit('phase', { from: 'play', to: 'home' }); d.G.ents = { turrets: [], drops: [], zone: null, wave: null }; d.tick(0.016); return { cost: d.cost(), counts: d.counts() }; });
    check('phase -> home clears every prop and particle', cleared.cost.propsCalls === 0, cleared.counts);

    // ---- turret life cycle and stale snapshots
    const tur = await run(() => {
      const d = window.__demo, G = d.G, out = {}; d.baseState('team');
      G.ents.turrets = [d.turret('a', 'host', 1, 0, 0, 0)]; d.ff(1.2); out.live = d.counts().leg;
      d.bus.emit('turret', { op: 'fire', id: 'a', to: [0, 1, -9], hit: true }); d.ff(0.02); out.firing = d.counts().sprites;
      d.bus.emit('turret', { op: 'die', id: 'a' }); d.ff(0.5); out.wreck = d.counts().leg;          // snapshot still lists it: stale
      G.ents.turrets = []; d.ff(4); out.gone = d.counts().leg;
      G.ents.turrets = [d.turret('a', 'host', 1, 0, 0, 0)]; d.ff(0.3); out.stale = d.counts().leg;  // late snapshot must not resurrect it
      G.ents.turrets = [d.turret('b', 'host', 1, 2, 0, 0)]; d.ff(1.2); out.next = d.counts().leg;
      G.ents.turrets = []; d.ff(0.2); out.grace = d.counts().leg; d.ff(1.6); out.folded = d.counts().leg;   // vanished without an event
      d.bus.emit('turret', { op: 'fire', id: 'nobody', to: [0, 0, 0] }); d.bus.emit('turret', { op: 'die', id: 'nobody' }); d.bus.emit('turret', null); d.bus.emit('turret', { op: 'fire', id: 'b' });
      G.ents.turrets = [d.turret('c', 'b1', 2, 0, 0, 0)]; d.ff(1.1); d.bus.emit('turret', { op: 'fire', id: 'c', to: 'host', hit: true }); d.bus.emit('turret', { op: 'fire', id: 'c' }); d.ff(0.05); out.oddTargets = d.counts().leg;
      d.bus.emit('boom', { kind: 'turret', p: [0, 0.7, 0], r: 3 }); d.ff(0.2); G.ents.turrets = []; d.ff(4.2); out.boomed = d.counts().leg;
      return out;
    });
    check('turret: 3 legs while live, still drawn as a wreck, gone after the fade', tur.live === 3 && tur.wreck === 3 && tur.gone === 0, tur);
    check('turret: a stale snapshot does not resurrect a destroyed turret', tur.stale === 0, tur.stale);
    check('turret: one that vanishes without an event folds away after a short grace', tur.next === 3 && tur.grace === 3 && tur.folded === 0, tur);
    check('turret: odd fire targets and unknown ids are harmless', tur.oddTargets === 3 && tur.boomed === 0, tur);

    // ---- drops
    const dr = await run(() => {
      const d = window.__demo, G = d.G, out = {}; d.baseState('team');
      d.bus.emit('drop', { op: 'call', id: 'x', kind: 'energy', x: 0, z: 0, eta: 2 }); d.ff(0.5); out.announced = d.counts();
      G.ents.drops = [d.drop('x', 'energy', 0, 0, 'falling')]; d.ff(1.6); G.ents.drops[0].state = 'ground'; d.bus.emit('drop', { op: 'land', id: 'x' }); d.ff(2); out.landed = d.counts();
      d.bus.emit('drop', { op: 'pick', id: 'x', by: 'host', me: true }); d.ff(0.1); out.popping = d.counts().decals; G.ents.drops = []; d.ff(0.6); out.picked = d.counts();
      G.ents.drops = [d.drop('late', 'health', 3, 3, 'ground'), d.drop('air', 'overcharge', -3, 3, 'falling')]; d.ff(0.5); out.late = d.counts();     // late joiner: no events at all
      G.ents.drops = [d.drop('late', 'health', 3, 3, 'ground'), d.drop('air', 'overcharge', -3, 3, 'ground')]; d.ff(1); out.settled = d.counts();
      G.ents.drops = []; d.ff(1.6); out.vanished = d.counts();          // 0.6 s grace + 0.9 s fade
      d.bus.emit('drop', { op: 'pick', id: 'ghost' }); d.bus.emit('drop', { op: 'land', id: 'ghost2', kind: 'banana', x: 1, z: 1 }); d.bus.emit('drop', {}); d.bus.emit('drop', null); d.ff(0.2); out.odd = d.counts().crate + d.counts().med;
      d.bus.emit('drop', { op: 'call', id: 'lost', kind: 'health', x: 5, z: 5, eta: 1 }); d.ff(6); out.unconfirmed = d.counts().crate + d.counts().med;
      G.ents.drops = [d.drop('old', 'energy', 0, 0, 'ground')]; d.ff(1); G.ents.drops = []; d.ff(0.8); out.expiring = d.counts(); d.ff(1); out.expired = d.counts().crate;   // DROP_LIFE ran out: no event
      G.ents.drops = [d.drop('old', 'energy', 0, 0, 'ground')]; d.ff(0.3); out.staleDrop = d.counts().crate; d.ff(3.2); out.reusedId = d.counts().crate;
      return out;
    });
    check('drop: crate and parachute while falling', dr.announced.crate === 1 && dr.announced.chute === 1, dr.announced);
    check('drop: crate without parachute once landed, nothing after the pick', dr.landed.crate === 1 && dr.landed.chute === 0 && dr.picked.crate === 0 && dr.picked.decals === 0, [dr.landed, dr.picked]);
    check('drop: a late joiner sees landed and falling drops from the snapshot alone', dr.late.crate === 1 && dr.late.med === 1 && dr.late.chute === 1 && dr.settled.crate + dr.settled.med === 2, [dr.late, dr.settled]);
    check('drop: drops that leave the snapshot disappear', dr.vanished.crate === 0 && dr.vanished.med === 0, dr.vanished);
    check('drop: unknown ids and kinds are harmless; unconfirmed drops time out', dr.odd === 1 && dr.unconfirmed === 0, [dr.odd, dr.unconfirmed]);
    check('drop: one that times out fades (crate still drawn, no shock ring) and is gone', dr.expiring.crate === 1 && dr.expiring.decals === 2 && dr.expired === 0, [dr.expiring, dr.expired]);
    check('drop: a stale snapshot does not bring it back, a re-used id shows after 3 s', dr.staleDrop === 0 && dr.reusedId === 1, [dr.staleDrop, dr.reusedId]);

    // ---- zone
    const zn = await run(() => {
      const d = window.__demo, G = d.G, out = {}; d.baseState('zone');
      G.ents.zone = { x: 0, z: 0, r: 5, owner: 0, cap: 1, prog: 0.5, contested: false }; d.ff(1.5); out.one = d.counts();
      d.bus.emit('zone', { op: 'move', team: 0, x: 11.5, z: 11.5 }); d.ff(0.1); out.staleKept = d.counts();          // snapshot still says the old place
      G.ents.zone = { x: 11.5, z: 11.5, r: 5, owner: 0, cap: 0, prog: 0, contested: false }; d.ff(0.3); out.moving = d.counts(); d.ff(1); out.moved = d.counts();
      G.ents.zone = { x: -11.5, z: -11.5, r: 5, owner: 2, cap: 0, prog: 0, contested: true }; d.ff(0.2); out.silentMove = d.counts(); d.ff(1);    // moved without an event
      d.bus.emit('zone', { op: 'cap', team: 2, x: -11.5, z: -11.5 }); d.bus.emit('zone', { op: 'lost', team: 1 }); d.bus.emit('zone', {}); d.bus.emit('zone', null); d.ff(0.1); out.pulse = d.counts();
      { const q = d.world.getObjectByName('props-decals').geometry, n = q.instanceCount, ty = q.attributes.iD.array, col = q.attributes.iB.array; out.pulseRgb = null;
        for (let i = 0; i < n; i++) if (ty[i * 4] === 6) out.pulseRgb = [col[i * 4], col[i * 4 + 1], col[i * 4 + 2]].map((v) => Math.round(v * 255)); }
      G.ents.zone = null; d.ff(0.2); out.fading = d.counts(); d.ff(1); out.none = d.counts();
      return out;
    });
    check('zone: one painted ring and eight pennants', zn.one.decals === 1 && zn.one.post === 8, zn.one);
    check('zone: on a move the old one fades while the new one sweeps in', zn.staleKept.post > 8 && zn.moving.post === 16 && zn.moved.post === 8, [zn.staleKept, zn.moving, zn.moved]);
    check('zone: a move seen only in the snapshot behaves the same', zn.silentMove.post > 8, zn.silentMove);
    check('zone: the capture pulse is in the capturing team\'s colour even when "lost" follows (Frost 3c c8 ff)', zn.pulse.decals === 2 && String(zn.pulseRgb) === '60,200,255', zn.pulseRgb);
    check('zone: fades out when the mode has no zone', zn.fading.post === 8 && zn.none.post === 0 && zn.none.decals === 0, [zn.fading, zn.none]);

    // ---- thrown gadgets, rockets, strikes
    const gd = await run(() => {
      const d = window.__demo, out = {}; d.baseState('team');
      d.bus.emit('gadget', { by: 'b1', g: 'nade', from: [-5, 1.5, 0], to: [0, 0, 0], dur: 0.8 }); d.bus.emit('gadget', { by: 'b1', g: 'flash', from: [5, 1.5, 0], to: [8, 0, 0], dur: 0.7 });
      d.ff(1.0); out.flying = d.counts();
      d.bus.emit('boom', { kind: 'flash', p: [8, 0.1, 0], r: 8 }); d.ff(0.02); out.flashGone = d.counts();
      d.bus.emit('boom', { kind: 'nade', p: [30, 0, 30], r: 6.5 }); d.ff(0.02); out.farBoom = d.counts().nade;       // someone else's grenade
      d.ff(1.9); out.expired = d.counts().nade;                                                                        // its own boom never came
      d.bus.emit('gadget', { by: 'b1', g: 'rocket', from: [-20, 1.5, 0], d: [1, 0, 0], speed: 30, maxT: 2.3 }); d.ff(0.5); out.rocket = d.counts().rocket;
      d.bus.emit('boom', { kind: 'rocket', p: [-4.5, 1.5, 0.2], r: 4.5 }); d.ff(0.02); out.rocketHit = d.counts().rocket;
      d.bus.emit('gadget', { by: 'b1', g: 'rocket', from: [-20, 1.5, 0], d: [0, 0, 2], speed: 30, maxT: 0.5 }); d.ff(0.6); out.rocketSpent = d.counts().rocket;
      d.ff(2.2); out.smokeGone = d.counts().sprites;
      d.bus.emit('gadget', { by: 'b1', g: 'strike', to: [0, 0, 0], dur: 3 }); d.ff(1); out.marked = d.counts();
      d.ff(2.05); for (let i = 0; i < 3; i++) { d.bus.emit('boom', { kind: 'strike', p: [i * 2 - 2, 0, 1], r: 9 }); d.ff(0.4); } out.afterBlasts = d.counts(); d.ff(5); out.cleared = d.counts();
      d.bus.emit('gadget', { by: 'p2', g: 'strike', to: [0, 0, 0], dur: 1 }); d.ff(1 + 1.2 + 0.7 + 0.6); out.neverBoomed = d.counts().decals;
      for (const e of [null, {}, { g: 'nade' }, { g: 'nade', to: 'x' }, { g: 'rocket', from: [0, 1, 0] }, { g: 'rocket', from: [0, 1, 0], d: [0, 0, 0] }, { g: 'strike' }, { g: 'shield', dur: 3 }, { g: 'turret', to: [1, 0, 1] }, { g: 'warp' }]) d.bus.emit('gadget', e);
      for (const e of [null, {}, { kind: 'nade' }, { kind: 'strike', p: [0, 0] }, { kind: 'mystery', p: [0, 0, 0] }, { kind: 'rocket', p: { x: 1, y: 1, z: 1 } }]) d.bus.emit('boom', e);
      d.ff(0.6); out.odd = d.counts();
      return out;
    });
    check('gadgets: a grenade and a flash in flight', gd.flying.nade === 1 && gd.flying.flash === 1, gd.flying);
    check('gadgets: a boom removes the nearest of its kind only', gd.flashGone.flash === 0 && gd.flashGone.nade === 1 && gd.farBoom === 1, [gd.flashGone, gd.farBoom]);
    check('gadgets: a grenade whose boom never arrives expires after fuse + 1 s', gd.expired === 0, gd.expired);
    check('rocket: flies, ends at a boom near its path, or at maxT', gd.rocket === 1 && gd.rocketHit === 0 && gd.rocketSpent === 0 && gd.smokeGone === 0, gd);
    check('strike: painted ring and marking smoke during the warning, gone after the last blast', gd.marked.decals === 1 && gd.marked.sprites > 2 && gd.cleared.decals === 0 && gd.cleared.sprites === 0, [gd.marked, gd.afterBlasts, gd.cleared]);
    check('strike: one that never booms times out', gd.neverBoomed === 0, gd.neverBoomed);
    check('malformed gadget and boom events are ignored', gd.odd.nade === 0 && gd.odd.rocket === 0 && gd.odd.decals === 0, gd.odd);

    // ---- the world stands still: a run played alone that is paused, or whose second chance is on offer (SPEC 13.16)
    const hold = await run(() => {
      const d = window.__demo, G = d.G, out = {}, role = G.role; d.baseState('team');
      const throwOne = () => { d.bus.emit('gadget', { by: 'b1', g: 'nade', from: [-5, 1.5, 0], to: [0, 0, 0], dur: 0.8 }); d.bus.emit('drop', { op: 'call', id: 'w', kind: 'energy', x: 4, z: 0, eta: 2 }); d.ff(0.4); };
      G.role = 'solo'; throwOne(); G.chance = { secs: 8, cost: 150, how: null, adUsed: false }; d.ff(6); out.offer = d.counts();   // the host waits: its boom and its landing come later
      G.chance = null; d.ff(0.2); out.after = d.counts(); d.ff(8); out.spent = d.counts();
      d.baseState('team'); G.role = 'solo'; throwOne(); G.paused = true; d.ff(6); out.paused = d.counts(); G.paused = false; d.ff(8);
      d.baseState('team'); G.role = 'host'; throwOne(); G.paused = true; d.ff(6); out.hosted = d.counts(); G.paused = false;
      G.role = role; d.baseState('team');
      return out;
    });
    check('alone, second chance on offer: a grenade in flight and a falling drop wait for the answer', hold.offer.nade === 1 && hold.offer.chute === 1 && hold.after.nade === 1 && hold.after.chute === 1, [hold.offer, hold.after]);
    check('alone, and they carry on from there once it is answered', hold.spent.nade === 0 && hold.spent.chute === 0, hold.spent);
    check('alone, a pause holds them too; a pause in a hosted match does not', hold.paused.nade === 1 && hold.paused.chute === 1 && hold.hosted.nade === 0, [hold.paused, hold.hosted]);

    // ---- aim marker
    const am = await run(() => {
      const d = window.__demo, G = d.G, out = {}; d.baseState('team'); d.eye(0, 1.62, 9, 0, 0, 0);
      G.self.aim = { ok: true, x: 0, z: 0, dist: 9 }; G.self.energy = 6; d.ff(0.6); out.simple = d.counts().decals;
      G.cfg.controls = 'pro'; G.world = 'ar'; d.ff(0.6); out.real = d.counts().decals; G.world = 'sim'; d.ff(0.6); out.shown = d.counts().decals;
      G.self.energy = 2; d.ff(0.8); out.poor = d.counts().decals; G.self.energy = 6; d.ff(0.6);
      G.self.ads = 1; d.ff(0.8); out.ads = d.counts().decals; G.self.ads = 0; d.ff(0.6);
      G.self.alive = false; d.ff(0.8); out.downed = d.counts().decals; G.self.alive = true; d.ff(0.6);
      G.self.aim.ok = false; d.ff(0.8); out.noGround = d.counts().decals; G.self.aim.ok = true; d.ff(0.6); out.back = d.counts().decals;
      G.phase = 'end'; d.ff(0.8); out.ended = d.counts().decals; delete G.cfg.controls;
      return out;
    });
    check('the crosshair is a dot: no ring on the floor on the simple screen, nor anywhere in the real world', am.simple === 0 && am.real === 0, am);
    check('aim marker (pro layout, range): shown only while a spot gadget is affordable, on valid ground, alive, not in ADS, in play', am.shown === 1 && am.poor === 0 && am.ads === 0 && am.downed === 0 && am.noGround === 0 && am.back === 1 && am.ended === 0, am);

    // ---- pool limits: far more of everything than a match can produce
    const flood = await run(() => {
      const d = window.__demo, G = d.G; d.baseState('team'); d.eye(0, 14, 34, 0, 0, 0);
      for (let i = 0; i < 40; i++) G.ents.turrets.push(d.turret('t' + i, i & 1 ? 'host' : 'b1', 1 + (i & 1), (i % 10) * 3 - 14, ((i / 10) | 0) * 3 - 6, i * 37, 20 + (i % 5) * 18));
      for (let i = 0; i < 20; i++) { G.ents.drops.push(d.drop('d' + i, ['energy', 'health', 'overcharge'][i % 3], (i % 10) * 3 - 14, 9 + ((i / 10) | 0) * 3, i & 1 ? 'ground' : 'falling')); }
      G.ents.zone = { x: 0, z: 0, r: 5, owner: 1, cap: 2, prog: 0.5, contested: true };
      let maxCalls = 0, maxTris = 0;
      for (let k = 0; k < 240; k++) {
        if (k % 4 === 0) {
          d.bus.emit('gadget', { by: 'b1', g: k & 4 ? 'nade' : 'flash', from: [-10, 1.5, 0], to: [(k % 17) - 8, 0, (k % 11) - 5], dur: 0.8 });
          d.bus.emit('gadget', { by: 'b1', g: 'rocket', from: [-20, 1.5, (k % 9) - 4], d: [1, 0.02, 0], speed: 30, maxT: 2.3 });
          d.bus.emit('gadget', { by: 'b2', g: 'strike', to: [(k % 13) - 6, 0, (k % 7) - 3], dur: 3 });
          d.bus.emit('boom', { kind: 'strike', p: [(k % 13) - 6, 0, (k % 7) - 3], r: 9 });
          for (let i = 0; i < 40; i++) d.bus.emit('turret', { op: 'fire', id: 't' + i, to: [0, 1, 20], hit: false });
        }
        if (k === 120) for (let i = 0; i < 40; i += 2) d.bus.emit('turret', { op: 'die', id: 't' + i });
        d.tick(1 / 30);
        if (k % 20 === 19) { const c = d.cost(); maxCalls = Math.max(maxCalls, c.propsCalls); maxTris = Math.max(maxTris, c.propsTris); }
      }
      const r = { maxCalls, maxTris, counts: d.counts(), mem: { ...d.renderer.info.memory }, programs: d.renderer.info.programs.length };
      d.baseState('team'); d.tick(0.016);
      return r;
    });
    check('flood: pools cap what is drawn (12 turrets, 6 drops, 12 thrown, 6 rockets, 4 strikes)', flood.counts.leg <= 36 && flood.counts.gun <= 12 && flood.counts.crate + flood.counts.med <= 6 && flood.counts.nade + flood.counts.flash <= 12 && flood.counts.rocket <= 6 && flood.counts.post <= 16 && flood.counts.sprites <= 720 && flood.counts.decals <= 64, flood.counts);
    check('flood: still <= 30 draw calls', flood.maxCalls <= 30, [flood.maxCalls, flood.maxTris]);
    check('flood: triangles stay far below the scene budget (250k)', flood.maxTris <= 60000, flood.maxTris);
    check('flood: no geometry, texture or program was created after init', flood.mem.geometries === (await run(() => window.__demo.renderer.info.memory.geometries)) && flood.programs === boot.programs, [flood.mem, flood.programs]);

    // ---- allocations in the frame loop (busy scene, 3000 frames, nothing rendered)
    const heap = await run(() => {
      const d = window.__demo; window.__step('all'); d.freeze(true);
      const counted = ['Vector3', 'Matrix4', 'Quaternion', 'Color', 'Euler', 'Vector2', 'Matrix3', 'BufferGeometry', 'BufferAttribute'], made = {};
      const real = {};
      for (const k of counted) { real[k] = THREE[k]; made[k] = 0; THREE[k] = new Proxy(real[k], { construct(t, a) { made[k]++; return new t(...a); } }); }
      for (let i = 0; i < 600; i++) d.tick(1 / 60);                       // settle (JIT, pools)
      if (window.gc) { window.gc(); window.gc(); }
      const m0 = performance.memory.usedJSHeapSize;
      for (let i = 0; i < 3000; i++) {
        if (i % 300 === 0) { d.bus.emit('gadget', { by: 'b1', g: 'rocket', from: [22, 2.2, 5], d: [-0.99, 0.01, 0.1], speed: 30, maxT: 2.3 }); d.bus.emit('gadget', { by: 'b1', g: 'nade', from: [8, 1.5, -6], to: [-1.5, 0, 11], dur: 0.8 }); }
        if (i % 20 === 0) d.bus.emit('turret', { op: 'fire', id: 't1', to: [3, 1.1, -2], hit: true });
        d.tick(1 / 60);
      }
      if (window.gc) { window.gc(); window.gc(); }
      const m1 = performance.memory.usedJSHeapSize;
      for (const k of counted) THREE[k] = real[k];
      return { retainedPerFrame: (m1 - m0) / 3000, made, hasGc: !!window.gc };
    });
    check('frame loop constructs no THREE math objects or geometry', Object.values(heap.made).every((n) => n === 0), heap.made);
    check('frame loop retains nothing: heap after GC grows < 16 bytes per frame over 3000 frames', heap.hasGc && heap.retainedPerFrame < 16, heap);
  } catch (e) { errors.push('e2e: ' + (e && e.stack || e)); }
  check('no page errors', errors.length === 0, errors);
  check('no console errors (shader compile problems show up here)', logs.length === 0, logs);
  await browser.close(); await srv.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\nprops e2e: ${results.length - failed}/${results.length} passed`);
  process.exit(failed ? 1 : 0);
})();
