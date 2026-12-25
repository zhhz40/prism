// The rules and real things with the real network: a match in a rendered room (tools/realroom.cjs), judged by the true distance in every direction. Do shots end
// where something stands, is a bot shown as far as he can be seen there, does a hurt bot find his way? The made-up rooms of tools/coverrules.cjs have clean
// edges; this one has a doorway, chairs and a network that is a few percent off.   Needs dist/.
//   node test/e2e/rules-real.cjs [living|kitchen] [--only room|hurt] [--shots folder] [--worst]      (--only: shots and bots that stand there, or the hurt bot; together they take over two minutes. PT_WATCH=25: he is watched for 25 s instead of 42)
// The rooms lie beside the game folder and only on this machine: without them this check says so and passes.
const { launch, sleep } = require('../../tools/browser.cjs'), { startServer } = require('../../tools/serve.cjs'), EYE = 1.62, DEG = Math.PI / 180;
let rig = null; try { rig = require('../../tools/realroom.cjs'); } catch (e) { rig = { ROOMS: [] }; }
let failed = 0, total = 0; const check = (name, ok, got) => { total++; if (!ok) failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}  -> ${JSON.stringify(got).slice(0, 400)}`); };
const SPOTS = { living: [[12, 2.6, 8, -10], [40, 3, 34, -8], [-20, 3.1, -16, -8]], kitchen: [[0, 2.5, 0, -8], [-8, 4, -4, -6], [40, 3, 34, -8]] };      // a bot: degrees, metres; the phone: yaw, pitch
const HURT = { living: [30, 3.1, 25], kitchen: [-5, 2.4, 0] }, MAN = [0.3, 0.6, 0.9, 1.2, 1.5, 1.7];

(async () => {
  const name = process.argv[2] || 'living', i = process.argv.indexOf('--shots'), dir = i > 0 ? process.argv[i + 1] : '', j = process.argv.indexOf('--only'), part = (n) => j < 0 || process.argv[j + 1] === n; if (!SPOTS[name] || !rig.ROOMS.includes(name)) { console.log(`SKIP  no test room "${name}" on this machine`); return; }
  const srv = await startServer(0), browser = await launch();
  try {
    const p = await rig.roomPage(browser, srv.url + '/dist/index.html?test=1&seed=3', { room: name, point: 'A' }), { page } = p, T = p.room.truth, K = EYE / T.eye, far = (x, y, z) => T.along(x, y, z) * K;      // the game takes every player for 1.62 m at the eyes
    const shot = (n) => (dir ? page.screenshot({ path: `${dir}/real-${name}-${n}.png` }) : null);
    await page.evaluate(async () => { const m = window.__pt.mods; m.Depth.force = 'cpu'; m.Depth.slowMs = 60000; await m.Room.learn(); return m.Room.turnOn(); });
    await page.evaluate(() => { const pt = window.__pt; window.__tick = pt.mods.Bots.tick; pt.mods.Bots.tick = () => {}; return pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 2, mins: 30, space: 'room' }); });
    await p.room.look(-30, -30, 0, 300); await page.waitForFunction(() => /play|countdown/.test(window.__pt.G.phase), null, { timeout: 90000 });
    const state = () => page.evaluate(() => { const { Room: R, Depth: D } = window.__pt.mods; return { state: R.state, why: R.why, looks: D.looks, ms: Math.round(D.ms) }; }); let s = null;
    for (let n = 0; n < 8; n++) { await p.room.turn([[0, -40, -30], [4, 0, -30], [8, 45, -30], [9, 45, -14], [12, 0, -10], [15, -40, -10], [16, -40, -30]]); s = await state(); if (s.state === 'on' && s.looks > 20) break; }
    check('the real network sees the room', s.state === 'on', s); await page.evaluate(() => { window.__pt.mods.Host.H.hp = 1; });
    for (const [y, t] of [[-35, -12], [0, -14], [35, -12], [60, -10], [20, -16]]) await p.room.look(y, t, 0, 2200);

    if (part('room')) {
    const dirs = []; for (let a = -40; a <= 70; a += 5) for (let b = -30; b <= 5; b += 5) if (T.dist(a, b) * K < 12) dirs.push([a, b]);
    const got = await page.evaluate((L) => { const { G, mods } = window.__pt, off = G.self.yaw - window.__room.told.yaw, D = Math.PI / 180, o = { n: [0, 0, 0] }; return L.map(([a, b]) => { const A = (a + off) * D, B = b * D, d = [Math.sin(A) * Math.cos(B), Math.sin(B), -Math.cos(A) * Math.cos(B)], t = mods.Room.wall(d, 60, o), g = d[1] < 0 ? 1.62 / -d[1] : Infinity; return t < 60 || g < 5 ? Math.min(t, g) : 0; }); }, dirs);
    const err = dirs.map(([a, b], n) => (got[n] ? Math.abs(got[n] / (T.dist(a, b) * K) - 1) : -1)).filter((e) => e >= 0).sort((a, b) => a - b), mid = err[err.length >> 1];
    check('shots end where something stands: off by 12 % at most in the middle', err.length > dirs.length * 0.8 && mid < 0.12, { directions: err.length, of: dirs.length, middle: +mid.toFixed(3), 'nine of ten': +err[Math.floor(err.length * 0.9)].toFixed(2) });

    if (process.argv.includes('--worst')) {
      const known = await page.evaluate((L) => { const M = window.__pt.mods.Room.memory, D = Math.PI / 180; return L.map(([a, b]) => { const k = M.know(Math.sin(a * D) * Math.cos(b * D), Math.sin(b * D), -Math.cos(a * D) * Math.cos(b * D), M.out); return [+k.m.toFixed(1), +k.trust.toFixed(2)]; }); }, dirs);
      console.log('  degrees, degrees: the game, the truth, in memory, trust\n    ' + dirs.map(([a, b], n) => [a, b, got[n], T.dist(a, b) * K, known[n]]).filter(([, , g, t]) => g && Math.abs(g / t - 1) > 0.25).map(([a, b, g, t, k]) => `${a} ${b}: ${g.toFixed(1)} ${t.toFixed(1)} ${k.join(' ')}`).join(' | '));
    }
    }
    const put = (a, r, hp) => page.evaluate(([a, r, hp]) => { const { G, mods } = window.__pt, b = [...mods.Host.H.players.values()].find((q) => q.bot), A = (a + G.self.yaw - window.__room.told.yaw) * Math.PI / 180; b.x = G.self.x + Math.sin(A) * r; b.z = G.self.z - Math.cos(A) * r; b.hp = hp; b.alive = true; b.guardUntil = 0; b.yaw = (a + 180) % 360; }, [a, r, hp]);
    const shows = () => page.evaluate(() => { const { mods } = window.__pt, b = [...mods.Host.H.players.values()].find((q) => q.bot); return +mods.Room.share({ x: b.x, z: b.z }).toFixed(2); });
    const real = (a, r) => { const x = Math.sin(a * DEG) * r, z = -Math.cos(a * DEG) * r; return +(1 - MAN.filter((h) => far(x, h - EYE, z) < Math.hypot(x, h - EYE, z) * 0.97).length / MAN.length).toFixed(2); };
    if (part('room')) {
    const seen = []; for (const [n, [a, r, y, t]] of SPOTS[name].entries()) { await p.room.look(y, t, 0, 1800); await put(a, r, 100); await sleep(2600); seen.push([a, r, await shows(), real(a, r)]); await shot('bot' + n); }
    check('a bot is shown as far as he can be seen there (degrees, metres, the game, the truth)', seen.every(([, , g, t]) => Math.abs(g - t) <= 0.35), seen);

    }
    if (part('hurt')) {
    // hurt, he plays for himself: on his way to a hiding place he gets there or gives it up, he does not run to and fro
    const [ha, hr, hy] = HURT[name]; await p.room.look(hy, -10, 0, 2500); await put(ha, hr, 100);
    await page.evaluate(() => {
      const { mods } = window.__pt, H = mods.Host.H, all = () => [...H.players.values()], b = all().find((q) => q.bot), L = window.__log = []; mods.Bots.tick = window.__tick; let was = '', since = 0, n = 0, way = 0, x = b.x, z = b.z;
      setInterval(() => { const h = all().find((q) => !q.bot); h.hp = 100; h.alive = true; if (++n % 25 === 0 && !b.ai.rc.mode) { b.hp = Math.min(b.hp, 60) - 4; if (b.hp < 20) b.hp = 60; } const m = window.__mode = b.ai.rc.mode; way += Math.hypot(b.x - x, b.z - z); x = b.x; z = b.z; if (m !== was) { if (was) L.push({ did: was, s: +(H.now - since).toFixed(1), way: +way.toFixed(1), then: m || 'fights', shows: +mods.Room.share(b).toFixed(2) }); was = m; since = H.now; way = 0; } }, 100);
    });
    let pics = 0; for (let n = 0, end = Date.now() + +(process.env.PT_WATCH || 1e6) * 1000; n < 60 && Date.now() < end; n++) { await sleep(700); if (pics < 2 && await page.evaluate(() => window.__mode === 'wait')) { await sleep(400); await shot('hides' + pics++); } if (n % 6 === 0) await p.room.look(hy + 12 * Math.sin(n), -10, 0, 100); }
    const log = await page.evaluate(() => window.__log), gone = log.filter((l) => l.did === 'go'); check('a hurt bot does not run to and fro on his way to a hiding place', gone.every((l) => l.s < 6 || l.then === 'wait'), log);
    }
    s = await state(); check('it never stopped looking', s.state === 'on', s); check('no page errors', !p.errors.length, p.errors);
  } finally { await browser.close(); await srv.close(); console.log(`${total - failed}/${total} checks passed`); process.exitCode = failed ? 1 : 0; }
})();
