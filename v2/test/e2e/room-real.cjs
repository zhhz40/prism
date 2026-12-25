// Real cover from end to end: a phone that turns in a rendered room (tools/realroom.cjs), the game's own sensors, the real network on the processor, the
// floor look, the memory. Judged by the true distance in every direction. Slow here (a pass takes seconds), so everything turns slowly. Needs dist/.
//   node test/e2e/room-real.cjs [living|kitchen|yard] [--dump file.json]     (what the phone knew at the end, to draw it)
//   ... --only age | look     half of it, on a busy machine: how old the camera's picture is (up to four times 15 s of turning), or the rest after one such turn
// The rooms lie beside the game folder and only on this machine: without them this check says so and passes.
const path = require('path'), { launch, sleep } = require('../../tools/browser.cjs'), { startServer } = require('../../tools/serve.cjs');
let R = null; try { R = require('../../tools/realroom.cjs'); } catch (e) { R = { ROOMS: [] }; }
let failed = 0, total = 0; const check = (name, ok, detail) => { total++; if (!ok) failed++; console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : '  -> ' + JSON.stringify(detail).slice(0, 500)}`); };
const mid = (l, p = 0.5) => { const s = l.slice().sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; }, DEG = Math.PI / 180;

/** In the page: the network looks with what the game's sensors say, as room.js will do it. */
async function begin({ hfov, eye }) {
  const { Depth: D, Sensors: S } = window.__pt.mods, v = document.getElementById('cam'), K = window.__look = { answers: [], mem: null, lag: null, state: [], on: true, ages: [] };
  const poseAt = (t, o) => { if (!S.poseAt(t, o)) return false; o.yaw = o.turn; o.hfov = hfov; o.eye = eye; return true; };
  const ok = await D.start({ video: v, poseAt, onMemory: (m) => { K.mem = m; }, onState: (s, w) => K.state.push(s + w), onLag: (s) => { K.lag = s; }, onAnswer: (a) => K.answers.push({ yaw: a.view.yaw, pitch: a.view.pitch, at: a.at, good: !!a.fit, ms: a.ms, all: a.all, was: D.lag === undefined ? null : window.__room.was(a.at - window.__room.cfg.camLag + D.lag) }) });
  const f = () => { if (!K.on) return; D.update(performance.now() / 1000, { moving: true, calm: 0, cut: false }); requestAnimationFrame(f); }; requestAnimationFrame(f); return { ok, state: D.state, why: D.why };
}
(async () => {
  const at = process.argv.indexOf('--only'), ONLY = at < 0 ? '' : process.argv[at + 1];
  const room = process.argv[2] || 'living', ONE = { living: 'A', kitchen: 'A', yard: 'A' }; if (!R.ROOMS.includes(room)) { console.log(`SKIP  no test room "${room}" on this machine`); return; }
  const { Memory } = await import('../../src/room/memory.js'), { swapMemory } = await import('../../src/room/see.js'), srv = await startServer(0), browser = await launch(), TRUE = 66, TOLD = 60;
  try {
    const p = await R.roomPage(browser, srv.url + '/dist/index.html?test=1&seed=3', { room, point: ONE[room], hfov: TRUE }), { page } = p, T = p.room.truth;
    const up = await page.evaluate(async () => { const D = window.__pt.mods.Depth; D.force = 'cpu'; D.slowMs = 60000; await D.can(); return D.get(() => {}); }); check('the network is on the phone', up.ok, up);
    await page.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 1, mins: 20 }));
    check('camera practice runs in the room', await page.waitForFunction(() => window.__pt.G.phase === 'play', null, { timeout: 60000 }).then(() => true, () => false));
    const b = await page.evaluate(begin, { hfov: TOLD, eye: T.eye }); check('it looks', b.ok, b); if (!b.ok) return;
    // how old is the camera's picture? Quick turns to and fro, the way a player looks round
    const keys = [[0, 0, -8]]; for (let i = 1; i <= 16; i++) keys.push([i * 0.9, i % 2 ? 32 : -32, -8]); keys.push([15.3, 0, -8]);
    for (let i = 0; i < (ONLY === 'look' ? 1 : 4) && await page.evaluate(() => window.__look.lag === null); i++) await p.room.turn(keys); const lag = await page.evaluate(() => ({ lag: window.__look.lag, real: window.__room.cfg.camLag })); const real = Math.round(lag.real * 1000);
    if (lag.lag === null) console.log('       the age of the camera picture was not found out (few pictures between passes of seconds): it stays at the 80 ms a phone starts with');
    else check(`the age of the camera picture, found from the picture and the sensors alone: ${Math.round(lag.lag * 1000)} ms, the room draws ${real} ms old ones`, Math.abs(lag.lag - lag.real) < 0.04, lag);
    if (ONLY === 'age') { check('it never stopped', await page.evaluate(() => window.__look.state.join() === 'on')); check('no page errors', !p.errors.length, p.errors); return; }
    // the floor look: 80 degrees with the phone at the floor
    await p.room.look(-40, -32, 0, 600); const first = await page.evaluate(() => { window.__pt.mods.Depth.floor(true); return window.__look.answers.length; }); await p.room.turn([[0, -40, -32], [14, -14, -30], [28, 14, -34], [42, 40, -32], [44, 40, -32]]);
    const f = await page.evaluate(async () => { const f = await window.__pt.mods.Depth.floor(false); window.__look.swept = window.__look.answers.length; return f; }); console.log('       floor look: ' + JSON.stringify(f)); check('the floor look worked', f.ok && f.sure > 0.35, f);
    if (f.lensSure > 0.5) check(`the camera's angle: told ${TOLD}, really ${TRUE}`, Math.abs(f.hfov - TRUE) < 4, f.hfov); else console.log(`       the camera's angle was not found (sure ${f.lensSure.toFixed(2)}): it stays at the ${TOLD} it was told`);
    // then he looks round as in a match
    for (const [yaw, pitch] of [[0, -8], [35, -6], [70, -8], [-35, -8], [0, -14]]) { const n = await page.evaluate(() => window.__look.answers.length); await p.room.look(yaw, pitch, 0, 300); await page.waitForFunction((m) => window.__look.answers.length >= m, n + 2, { timeout: 60000 }).catch(() => {}); }
    const r = await page.evaluate(() => { const K = window.__look, D = window.__pt.mods.Depth; K.on = false; const s = { state: D.state, why: D.why, ms: D.ms, heap: D.heap, looks: D.looks }; const m = K.mem, o = {}; for (const k in m) o[k] = m[k] && m[k].buffer ? Array.from(m[k]) : m[k]; D.stop(); return { s, answers: K.answers, swept: K.swept, m: o, state: K.state }; });
    const M = new Memory(), m = {}; for (const k in r.m) m[k] = Array.isArray(r.m[k]) ? Float32Array.from(r.m[k]) : r.m[k]; if (process.argv.includes('--dump')) require('fs').writeFileSync(process.argv[process.argv.indexOf('--dump') + 1], JSON.stringify({ room, W: m.W, H: m.H, low: m.low, high: m.high, inv: r.m.inv, sure: r.m.sure }));
    check('the memory came', swapMemory(M, m));
    const err = [], near = []; for (let yaw = -60; yaw <= 90; yaw += 2) for (let pit = -40; pit <= 8; pit += 2) { const q = M.at(yaw, pit), t = T.dist(yaw, pit); if (q.trust > 0.25 && t < 12) { err.push(Math.abs(q.m / t - 1)); if (t < 6) near.push(Math.abs(q.m / t - 1)); } }
    // soldiers of 1.2 m half height at 2 to 8 m: is what stands before them real?
    let hid = 0, hidden = 0, open = 0, wrong = 0; for (let yaw = -50; yaw <= 80; yaw += 5) for (const d of [2, 3, 4, 5.5]) for (const h of [0.5, 1, 1.5]) { const x = Math.sin(yaw * DEG) * d, z = -Math.cos(yaw * DEG) * d, D = Math.hypot(d, h - T.eye), t = T.along(x, h - T.eye, z), says = M.hides(x, h, z, T.eye) >= 0.5; if (t < D * 0.9) { hidden++; if (says) hid++; } else if (t > D * 1.03) { open++; if (says) wrong++; } }
    const stamp = r.answers.filter((a) => a.was).map((a) => Math.abs((a.yaw - a.was.yaw + 540) % 360 - 180));
    console.log(`       ${r.answers.length} answers, ${r.answers.filter((a) => a.good).length} with metres; a pass ${r.s.ms} ms here; ${err.length} directions known: off by ${(100 * mid(err)).toFixed(1)} % in the middle (nearer than 6 m: ${(100 * mid(near)).toFixed(1)} %), ${(100 * mid(err, 0.9)).toFixed(0)} % at the 90th of 100`);
    console.log(`       points of a soldier: behind something real ${hid} of ${hidden} found; in the open ${wrong} of ${open} wrongly gone${stamp.length ? `; the pose of a look off by ${mid(stamp).toFixed(2)} degrees in the middle, ${mid(stamp, 0.9).toFixed(2)} at the 90th` : ''}`);
    check('it never stopped', r.state.join() === 'on', r.state); const has = (l) => l.filter((a) => a.good).length, later = r.answers.slice(r.swept);
    console.log(`       looks with metres: before the floor look ${has(r.answers.slice(0, first))} of ${first}, in it ${has(r.answers.slice(first, r.swept))} of ${r.swept - first}, after it ${has(later)} of ${later.length}; without: ${later.filter((a) => !a.good).map((a) => Math.round(a.yaw) + '/' + Math.round(a.pitch)).join(' ')}`);
    check('after the floor look nearly every look has metres (before it none has to: SPEC 19.1)', later.length >= 8 && has(later) > later.length * 0.8, [has(later), later.length]); check('metres are right to 15 % in the middle', mid(err) < 0.15, mid(err));
    check('hardly anybody in the open is hidden (5 % at most)', wrong <= open * 0.05, [wrong, open]); check('half of what stands behind something is found at least', hid > hidden * 0.5, [hid, hidden]); check('no page errors', !p.errors.length, p.errors);
  } finally { await browser.close(); await srv.close(); console.log(`${total - failed}/${total} checks passed`); process.exitCode = failed ? 1 : 0; }
})();
