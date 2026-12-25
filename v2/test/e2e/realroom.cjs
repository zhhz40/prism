// The test room itself (tools/realroom.cjs): is what the camera shows at a place on the screen really what stands in that
// direction, and does the game's own overlay agree with it?   node test/e2e/realroom.cjs [--no-build]
// The rooms lie beside the game folder and only on this machine: without them this check says so and passes.
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const { roomPage, truth, ROOMS, OUT } = require('../../tools/realroom.cjs'), { launch, sleep } = require('../../tools/browser.cjs'), { startServer, ROOT } = require('../../tools/serve.cjs');
let bad = 0, n = 0; const check = (what, ok, got) => { n++; if (!ok) bad++; console.log((ok ? 'ok    ' : '  x   ') + what + (ok ? '' : '  -> ' + JSON.stringify(got))); };
/** In the page: how many degrees the camera picture lies beside the all-round picture, where the game says each direction is on the screen. Tries shifts of up to 2 degrees and returns the one that suits best. */
async function glued({ room, point, yaw, pitch }) {
  const im = new Image(); im.src = `/__realroom/${room}/${point}.jpg`; await im.decode();
  const all = (el, w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(el, 0, 0); return { w, h, d: g.getImageData(0, 0, w, h).data }; };
  const v = document.getElementById('cam'), A = all(im, im.width, im.height), B = all(v, v.videoWidth, v.videoHeight), pt = window.__pt, R = pt.ctx.R, W = pt.View.w, H = pt.View.h, s = Math.max(W / B.w, H / B.h), D = Math.PI / 180, { low, high } = window.__room.cfg, P = [];
  const avg = (X, x, y, r) => { const a = [0, 0, 0]; let n = 0; for (let j = Math.round(y) - r; j <= Math.round(y) + r; j += 2) for (let i = Math.round(x) - r; i <= Math.round(x) + r; i += 2) { const k = (Math.max(0, Math.min(X.h - 1, j)) * X.w + ((i % X.w) + X.w) % X.w) * 4; n++; for (let q = 0; q < 3; q++) a[q] += X.d[k + q]; } return a.map((x) => x / n); };
  for (let a = -26; a <= 26; a += 4) for (let b = -10; b <= 10; b += 4) {
    const Y = yaw + a, p = pitch + b, o = { x: 0, y: 0, behind: false }, h = Math.cos(p * D) * 10; R.toScreen(pt.G.self.x + Math.sin(Y * D) * h, pt.C.EYE + Math.sin(p * D) * 10, pt.G.self.z - Math.cos(Y * D) * h, o);
    if (!o.behind && o.x > 12 && o.y > 12 && o.x < W - 12 && o.y < H - 12) P.push([Y, p, avg(B, (o.x - W / 2) / s + B.w / 2, (o.y - H / 2) / s + B.h / 2, 6)]);
  }
  let best = null, here = 0; for (let y = -2; y <= 2; y += 0.25) for (let p = -2; p <= 2; p += 0.25) {
    let e = 0; for (const [Y, q, c] of P) { const a = avg(A, (((Y + y) / 360 + 0.5) % 1 + 1) % 1 * A.w, (high - q - p) / (high - low) * A.h, 4); e += Math.min(60, Math.hypot(a[0] - c[0], a[1] - c[1], a[2] - c[2])) / P.length; }
    if (!y && !p) here = e; if (!best || e < best.e) best = { yaw: y, pitch: p, e };
  }
  return { n: P.length, yaw: best.yaw, pitch: best.pitch, left: +best.e.toFixed(1), here: +here.toFixed(1) };
}
(async () => {
  if (!ROOMS.length) { console.log('SKIP  no test rooms in ' + OUT); return; }
  if (!process.argv.includes('--no-build')) execFileSync('node', [path.join(ROOT, 'build.cjs')], { stdio: 'inherit' });
  const srv = await startServer(0), browser = await launch(), room = ROOMS.includes('living') ? 'living' : ROOMS[0]; fs.mkdirSync(path.join(ROOT, 'shots'), { recursive: true });
  try {
    const T = truth(room, 'A'); check('straight down is the floor, one eye height below', Math.abs(T.dist(0, -69) * Math.sin(69 * Math.PI / 180) - T.eye) < 0.02 || T.dist(0, -69) < T.eye, [T.dist(0, -69), T.eye]);
    const p = await roomPage(browser, srv.url + '/dist/index.html?test=1&seed=3', { room });
    await p.page.evaluate(() => window.__pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 1, mins: 3 }));
    const play = await p.page.waitForFunction(() => window.__pt.G.phase === 'play', null, { timeout: 40000 }).then(() => true, () => false); check('camera practice starts in the room', play, await p.page.evaluate(() => [window.__pt.G.phase, window.__pt.G.pose.err]));
    for (const [yaw, pitch, roll] of [[0, -10, 0], [40, -25, 0], [-75, 5, 8], [170, -12, -12]]) {
      await p.room.look(yaw, pitch, roll, 1500);
      // pose.yaw carries the game's own compass correction, which goes up to a degree wrong while the player turns even with perfect sensors; pose.turn is the same angle without it. The picture has to agree with the second
      const g = await p.page.evaluate(glued, { room, point: 'A', yaw, pitch }), c = await p.page.evaluate(() => { const o = window.__pt.G.pose; return ((o.turn - o.yaw) % 360 + 540) % 360 - 180; }); console.log('      ' + JSON.stringify({ ...g, compass: +c.toFixed(2) }));
      check(`looking at ${yaw}, ${pitch}, roll ${roll}: the picture under the game's overlay lies within half a degree of the sensors`, g.n >= 40 && Math.hypot(g.yaw - c, g.pitch) <= 0.5 && g.left < 14, { ...g, c });
      await p.page.screenshot({ path: path.join(ROOT, 'shots', `realroom-${room}-${yaw}.png`) });
    }
    await p.room.look(0, -10, 0, 800); const A = await p.room.state(), run = p.room.turn([[0, 0, -10], [1.2, 60, -20, 5], [2.4, 20, -10]]), mid = []; for (let i = 0; i < 8; i++) { await sleep(250); mid.push(await p.page.evaluate(() => { const R = window.__room, w = R.was(performance.now() / 1000); return [w.yaw, R.told.yaw, R.shown.yaw]; })); } await run; await sleep(600);
    const B = await p.room.state(), end = await p.page.evaluate(() => window.__pt.G.pose.yaw); check('a turn goes through its points and the game follows', Math.max(...mid.map((m) => (m[0] % 360 + 540) % 360 - 180)) > 45 && Math.abs(((end - 20) % 360 + 540) % 360 - 180) < 3, [mid, end]); check('the camera keeps on giving pictures', B.frames > A.frames + 10, [A.frames, B.frames]);
    if (fs.existsSync(path.join(OUT, room, 'B.jpg'))) { const t = await p.room.stand('B'); await sleep(500); check('standing somewhere else shows and measures it from there', (await p.room.state()).point === 'B' && Math.abs(t.dist(10, -5) - T.dist(10, -5)) > 0.02, [t.dist(10, -5), T.dist(10, -5)]); }
    check('no errors', !p.errors.length, p.errors);
  } finally { await browser.close(); await srv.close(); }
  console.log(`${bad ? 'FAIL' : 'PASS'}  realroom (${n - bad}/${n})`); process.exit(bad ? 1 : 0);
})();
