// Real cover in a real browser: the files come from the game's own folder only after they were asked for, a broken piece is mended, and the REAL
// network runs here (on the processor, slowly) on one picture and says what the Python reference says. Needs dist/ (node build.cjs).
//   node test/e2e/room.cjs [--only files,net,check,again]
const http = require('http'), fs = require('fs'), path = require('path');
const { launch, newPage, sleep } = require('../../tools/browser.cjs');
const { ROOT } = require('../../tools/serve.cjs');
const DIST = path.join(ROOT, 'dist'), SHOTS = path.join(ROOT, '.tmp'), args = process.argv.slice(2), only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
/** What the network of net-cpu.onnx.gz says under Python (onnxruntime, processor) about the drawn room of src/room/known.js at 1288 x 728, every 4 x 4 points one: means of
 *  7 x 7 points of its 322 x 182 answer, lowest .. highest as 0 .. 255. */
const PYTHON = { w: 46, h: 26, data: 'KigkHxoMCgoJCQkJCQkICAgICAcHBgYGBgUFBQUEBQUFBQUFBgYGBwgQExYYGisoJB8aDAoKCQkJCQkICAgICAcHBgYGBgUFBAQEBAQFBQUFBQUFBgcJEBMWGBorKCQfGQ0KCQgJCAgICAgICAgHBgYGBgUFBAQEBAQEBAQEBAUFBQYGCRATFRcZKygjHhkOCQkICAgICAgIBwcHBgYGBgUFBAQDBAQEBAQEBAQEBAUFBggQEhUYGisoIx4YDgkICAgHCAcIBwYGBgYFBQUFBQQEAwMDAwMDAwMEBAQEBQUIDxMVGBosKCQeGA8ICAgHBwcHBwYGBgYGBgYFBQQDAwMDAwMDAwMDAwMDBAQECQ8SFRgbLCgjHhgQCQgICAcHBwcHBgYGBgYGBgUEAwMCAwICAgMCAwIDAwMDBAkPEhYYGywoJB4YEAoJCQkJCQgIBwcHBwcHBwcGBQMDAgICAgIDAgICAwICAwQJDxMWGRssKSQeGBELFhsbGxsbGxsbGxscGxsbGhUDAgICAgICAgICAgICAgIDCg8SFhkcLSkkHhgSD0RIR0dISElKS0tLTExLS0xAAwICAgICAgIBAgECAQECAwoPExYaHS0pJB4YExJASEhISEhJSktLS0xMTExMQQQCAgICAgICAgEBAQIBAgMJDhIWGh0uKiQeGBQTOktKSkpJSktMTU1NTU5OT0UEAgMDAwICAgICAgICAQIDCQ0SFxodLyolHxkVFDdNTEtKSkpMTExNTU1PUFNLBAMDAwMDAwMDAwICAwICAwkOEhcbHjAsJyEbFzRdYWBgYGBgYWJiY2NiYWBiXQkJCQkJCAcHBgYFBQUFBQYKDxMYHB8yLikjNmx/f3x7e3p6enl5eHh4eHd2dngYFhcWFhUSEQ8ODg0NDQ0OEBIWGh4hNDAvZouLi4uKioqJiYiIh4eGhoWFhYWENCgnJiUlIh8cGhgYFxcXGRsdHR8hJDg/SYaNjI2NjIyMjIuKioqKiYmIiIiIiEc6ODc2NDIvQ4+anJ2en56QQy8uKydQVViBjIyMjYyNjIyLi4uKioqJiYiIiIhYS0hHRkVDQWjAxsnLzc7Q0896QUJAYmRmf4yMjIyNjYyMjIyLioqKiYmJiIiJZ1tZWFdWVVOAy9ne4OHj5efq7MBcUXFzdoKMjI2NjY2NjYyMi4uLioqJiYiIiHNsaWhnZmZkltDi7vHy8vT19/n732KAgoSIjI2Oj4+Pj4+Ojo6NjY2Mi4qJiIaAe3l4dnZ1daDT5fHz9PX29/n7/PJwjY+QkpSVlpaXl5eWlZaVlZWUlJOSkZCOjImHhoWFg4Kr0+bx8/T29/j6+/zqgJmanJ6fn6CgoKGgoKCfn56enp2dnJuamZeVlJOSkpGQsdPm8fP09vf4+vv72Y+lpqeoqaqqqquqqqqqqamoqKinpqalpaOioaCgn56enrPS6PLz9PX2+Pn6+syesLGys7O0tLS0tLS0s7OzsrKxsbCwr66urayrq6qqqqqx0+jx8vP19fb3+PnKrLq6uru8vLy8vb28vLy8u7u7urm5uLi4t7a2tbW0tLO0tc7o8fHy8/T19vf5yLc=' };
let failed = 0, total = 0, group = '';
function check(name, ok, detail) { total++; if (!ok) { failed++; console.log(`  FAIL [${group}] ${name}${detail !== undefined ? '  -> ' + JSON.stringify(detail).slice(0, 500) : ''}`); } else console.log(`  ok   [${group}] ${name}`); }

/** dist/ under /prism/. site.fault(name, nth time) -> 'cut' | 'gone' | null; site.down: no network. */
async function serve() {
  const { picture } = await import('../../src/room/known.js'), known = Buffer.from(picture(1288, 728).buffer);
  const site = { fault: () => null, down: false, got: [] };
  const srv = http.createServer((q, r) => {
    const u = new URL(q.url, 'http://x'), name = u.pathname.replace(/^\/prism\//, '') || 'index.html', n = site.got.filter((g) => g === name).length; site.got.push(name);
    if (site.down) { q.socket.destroy(); return; }
    let b = name === 'known.rgba' ? known : /^[\w.-]+$/.test(name) && fs.existsSync(path.join(DIST, name)) ? fs.readFileSync(path.join(DIST, name)) : null; const f = site.fault(name, n);
    if (!b || f === 'gone') { r.writeHead(404); r.end(); return; } if (f === 'cut') b = b.subarray(0, b.length >> 1);
    r.writeHead(200, { 'content-type': { '.html': 'text/html; charset=utf-8', '.js': 'application/javascript' }[path.extname(name)] || 'application/octet-stream', 'cache-control': 'max-age=600' }); r.end(b);
  });
  return new Promise((ok) => srv.listen(0, '127.0.0.1', () => ok(Object.assign(site, { url: 'http://127.0.0.1:' + srv.address().port + '/prism/', close: () => { srv.closeAllConnections(); srv.close(); } }))));
}
const wait = (page, fn, arg, ms = 100000) => page.waitForFunction(fn, arg, { timeout: ms, polling: 100 }).then(() => true, () => false);
const G = {}, st = {};

G.files = async (b, site) => {
  const { page, errors } = await newPage(b); st.page = page; st.errors = errors; const hosts = new Set(); page.on('request', (r) => hosts.add(new URL(r.url()).host));
  await page.goto(site.url + '?test=1'); check('the game comes up', await wait(page, () => window.__pt && window.__pt.ready));
  const a = await page.evaluate(async () => { const D = window.__pt.mods.Depth, r = await D.can(), chip = navigator.gpu ? await navigator.gpu.requestAdapter() : null; const c = { r, f16: !!chip && chip.features.has('shader-f16'), jspi: typeof WebAssembly.Suspending }; D.force = 'cpu'; D.slowMs = 60000; await D.can(); return { ...c, has: await D.has(), size: D.size(), keys: await caches.keys() }; });
  console.log('       this browser: ' + JSON.stringify(a.r) + ', half floats ' + a.f16 + ', JSPI ' + a.jspi);
  check('without half floats on the chip the graphics route is not taken', a.f16 || a.r.route !== 'gpu', a.r);
  check('nothing was loaded yet, no cache was made, and the size is known: 25 to 27 MB', !a.has && !site.got.some((n) => /^room-/.test(n)) && !a.keys.some((k) => /room/.test(k)) && a.size.wire > 25e6 && a.size.wire < 27e6, [a.size, a.keys]);
  site.fault = (n, i) => (n === 'room-cpu-net-3.bin' && i === 0 ? 'cut' : n === 'room-cpu-ort-1.bin' && i === 0 ? 'gone' : null); hosts.clear();
  await page.evaluate(() => { const D = window.__pt.mods.Depth; window.__bar = []; D.get((p) => window.__bar.push([p.part, p.done])).then((r) => { window.__got = r; }); });
  const done = await wait(page, () => window.__got, null, 100000), g = await page.evaluate(async () => ({ got: window.__got, bar: window.__bar, has: await window.__pt.mods.Depth.has(), state: window.__pt.mods.Depth.state, note: JSON.parse(localStorage.getItem('prismtag2:room')), ms: window.__pt.mods.Depth.ms, heap: window.__pt.mods.Depth.heap }));
  check('loaded, mended and tried out', done && g.got.ok && g.has && g.state === 'rest', g.got || g); check('the bar only grows and ends full', g.bar.length > 10 && g.bar.every((v, i) => !i || v[0] >= g.bar[i - 1][0]) && g.bar.at(-1)[0] === 1, g.bar.length);
  check('the cut piece and the missing one were asked for twice, the others once', site.got.filter((n) => n === 'room-cpu-net-3.bin').length === 2 && site.got.filter((n) => n === 'room-cpu-ort-1.bin').length === 2 && site.got.filter((n) => n === 'room-cpu-net-1.bin').length === 1);
  check('from the game\'s own folder only, and only this route', [...hosts].every((h) => h === new URL(site.url).host) && !site.got.some((n) => /^room-gpu/.test(n)), [...hosts]);
  check('the known picture: the right answer; the note about this phone is small and holds no picture', g.note.ok === true && g.note.like > 0.98 && JSON.stringify(g.note).length < 300, g.note);
  console.log(`       a pass on the processor here: ${g.ms} ms (middle of ten), memory of the runtime ${g.heap} MB`);
};
G.net = async (b, site) => {
  const { page, errors } = st, r = await page.evaluate(async () => {
    const px = new Uint8ClampedArray(await (await fetch('known.rgba')).arrayBuffer()), c = document.createElement('canvas'); c.width = 1288; c.height = 728; const g = c.getContext('2d'); const put = () => g.putImageData(new ImageData(px, 1288, 728), 0, 0); put();
    const v = document.createElement('video'); v.muted = true; v.srcObject = c.captureStream(10); const tick = setInterval(put, 100); await v.play(); while (!v.videoWidth) await new Promise((q) => setTimeout(q, 50));
    const D = window.__pt.mods.Depth, A = [], M = [], S = []; const ok = await D.start({ video: v, onAnswer: (a) => A.push(a), onMemory: (m) => M.push([m.W, m.H, m.low, m.high, m.sure.reduce((n, x) => n + (x > 0 ? 1 : 0), 0)]), onState: (s, w) => S.push(s + w), poseAt: (t, o) => { o.yaw = 0; o.pitch = -14; o.roll = 0; o.hfov = 66; o.eye = 1.5; return true; } });
    const t0 = performance.now(); let cost = 0, n = 0; while (A.length < 3 && performance.now() - t0 < 60000) { await new Promise((q) => requestAnimationFrame(q)); const t = performance.now(); D.update(t / 1000, { moving: false, calm: 0, cut: false }); cost = Math.max(cost, performance.now() - t); n++; }
    const ways = [...D.ways.values()]; D.stop(); clearInterval(tick); const a = A[1] || A[0]; if (!a) return { ok, S, why: D.why };
    const raw = []; for (let i = 3; i < a.rgba.length; i += 4) raw.push(a.rgba[i]); const z = (x, y) => (a.d ? 1 / a.d[y * a.w + x] : 0);
    return { ok, S, ways, w: a.w, h: a.h, ms: a.ms, all: a.all, fit: a.fit, view: a.view, raw, M, cost, n, sofa: z(95, 125), wall: z(150, 20), floor: z(161, 170), color: Array.from(a.rgba.slice((125 * a.w + 95) * 4, (125 * a.w + 95) * 4 + 3)) };
  });
  check('it looks and answers', r.ok && r.raw && r.raw.length === 322 * 182, r.S || r.why); if (!r.raw) return;
  const ref = Buffer.from(PYTHON.data, 'base64'), mine = new Float64Array(ref.length); r.raw.forEach((v, i) => { mine[Math.floor(Math.floor(i / 322) / 7) * 46 + Math.floor((i % 322) / 7)] += v / 49; });
  let ma = 0, mb = 0, ab = 0, aa = 0, bb = 0; const n = ref.length, off = []; for (let i = 0; i < n; i++) { ma += mine[i] / n; mb += ref[i] / n; } for (let i = 0; i < n; i++) { const x = mine[i] - ma, y = ref[i] - mb; ab += x * y; aa += x * x; bb += y * y; off.push(Math.abs(mine[i] - ref[i]) / 255); } off.sort((x, y) => x - y);
  const like = ab / Math.sqrt(aa * bb); console.log(`       against Python: correlation ${like.toFixed(4)}, off by ${(off[n >> 1] * 100).toFixed(2)} % of the range in the middle, ${(off[Math.floor(n * 0.99)] * 100).toFixed(1)} % at worst (99 of 100); pass ${r.ms} ms, with floor, edges and memory ${r.all} ms`);
  check('the network says here what it says under Python', like > 0.995 && off[n >> 1] < 0.015 && off[Math.floor(n * 0.99)] < 0.08, [like, off[n >> 1], off[Math.floor(n * 0.99)]]);
  console.log(`       metres: sofa front ${r.sofa.toFixed(2)} (drawn at 3.4), wall ${r.wall.toFixed(2)} (5.1), floor ${r.floor.toFixed(2)}; the one look the page draws itself cost it ${r.cost.toFixed(1)} ms`);
  check('and the floor makes metres of it', r.fit && r.fit.good && Math.abs(r.sofa - 3.4) < 0.7 && r.wall > 3.8, [r.fit, r.sofa, r.wall]); check('the colours it saw are the sofa\'s', r.color[0] > r.color[2] + 25, r.color);
  check('the memory came, and holds this part of the room only', r.M.length > 0 && r.M[0][4] > 5000 && r.M[0][4] < r.M[0][0] * r.M[0][1] * 0.3, r.M[0]); check('frames of the camera show here what the page draws: from the second look on nothing is drawn on the page', r.ways.length === 1 && r.ways[0] === true, r.ways); check('no page errors', !errors.length, errors);
};
/** The phone check with everything real: the (fake) camera, two ends of a line, the network. Chromium here has no motion sensors (newer ones ask, and here nobody says yes), and the person finder's files are kept from it. */
G.check = async (b, site) => {
  const { page, errors } = st, asked = []; page.on('request', (r) => asked.push(new URL(r.url()).host)); await page.evaluate(() => { window.__rtc = []; const R = window.RTCPeerConnection; window.RTCPeerConnection = class extends R { constructor(c) { super(c); window.__rtc.push(c); } }; });
  await page.click('#btnSettings'); await page.click('#cfgTab-place'); await page.evaluate(() => document.getElementById('btnCheck').scrollIntoView()); await page.click('#btnCheck'); await sleep(700);
  const first = await page.evaluate(() => ({ note: !!document.getElementById('btnSafetyOk'), cam: !!document.getElementById('cam').srcObject, code: !!document.getElementById('ckCode') })); check('the first time the notes come first, and no camera before his yes', first.note && !first.cam && !first.code, first);
  const t0 = Date.now(); await page.click('#btnSafetyOk'); await sleep(6000); await page.screenshot({ path: path.join(SHOTS, 'phonecheck-run.png') });
  const code = await wait(page, () => /^PC-/.test((document.getElementById('ckCode') || {}).textContent || ''), null, 90000), secs = (Date.now() - t0) / 1000; await sleep(300); await page.screenshot({ path: path.join(SHOTS, 'phonecheck-real.png') });
  const v = await page.evaluate(() => ({ rows: Object.fromEntries([...document.querySelectorAll('.ck-v')].map((x) => [x.id.slice(3), x.textContent])), code: document.getElementById('ckCode').textContent, rtc: window.__rtc, asks: typeof DeviceOrientationEvent.requestPermission === 'function', cam: !!document.getElementById('cam').srcObject, state: window.__pt.mods.Depth.state })); console.log('       ' + JSON.stringify(v.rows));
  const { checkFrom } = await import('../../src/client/check.js'), r = checkFrom(v.code); check('it ends with a code that can be read', code && !!r, v.code); check('in about 20 seconds (the machine is shared)', secs > 18 && secs < 60, secs);
  check('it saw the camera, its rate, the frame rate, the sound', /^\d+ x \d+, \d+ a second/.test(v.rows.camera) && /a second/.test(v.rows.fps) && v.rows.sound === 'On', v.rows); check('both lines open between two ends on this phone, no server asked', v.rows.line === 'Ready, network not tested' && r && r.line === 2 && v.rtc.length === 2 && v.rtc.every((c) => c.iceServers.length === 0), [v.rows.line, v.rtc]);
  check('real cover: it says that it works, the code holds the pass time', /^Works/.test(v.rows.cover) && r && r.cover.ms > 0 && r.cover.route === 'cpu', [v.rows.cover, r && r.cover]); const none = v.asks ? 'Not allowed' : 'No sensor'; check('no sensors here: it says so, and whether there are none or the browser said no', v.rows.turn === none && v.rows.step === none, [none, v.rows]);
  check('nothing went out but the questions for the person finder\'s own files', asked.every((h) => h === new URL(site.url).host || /jsdelivr|storage\.googleapis/.test(h)), [...new Set(asked)]); check('camera and network are put away', !v.cam && v.state === 'rest', v); check('no page errors', !errors.length, errors);
};
G.again = async (b, site) => {
  const { page } = st; site.fault = () => null; await page.reload(); await wait(page, () => window.__pt && window.__pt.ready); site.got.length = 0; site.down = true;
  const r = await page.evaluate(async () => { const D = window.__pt.mods.Depth; D.force = 'cpu'; D.slowMs = 60000; const has = await D.has(), t = performance.now(), ok = await D.start({ video: document.createElement('video'), poseAt: () => false }); return { has, ok, why: D.why, state: D.state, secs: (performance.now() - t) / 1000 }; });
  check('the next visit, without a network: up from the phone\'s own copy, not tried again', r.has && r.ok && r.state === 'on', r); console.log(`       up in ${r.secs.toFixed(1)} s`); check('nothing was loaded again', !site.got.some((n) => /^room-/.test(n)), site.got); site.down = false;
  const f = await page.evaluate(async () => { const D = window.__pt.mods.Depth; await D.forget(); return { has: await D.has(), keys: await caches.keys(), note: localStorage.getItem('prismtag2:room') }; }); check('forget: files gone', !f.has && !f.keys.some((k) => /room/.test(k)), f);
};
(async () => {
  fs.mkdirSync(SHOTS, { recursive: true }); const site = await serve(), b = await launch();
  for (const g of ['files', 'net', 'check', 'again']) { if (only && !only.includes(g)) continue; group = g; console.log(g); try { await G[g](b, site); } catch (e) { check('ran to the end', false, String(e && e.stack || e)); } }
  await b.close(); site.close(); console.log(`${total - failed}/${total} checks passed`); process.exit(failed ? 1 : 0);
})();
