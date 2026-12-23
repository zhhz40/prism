// Staging search for the blaster at the hip: tries a grid of rig poses in the viewmodel demo, measures what is drawn
// (width, clear space round the centre dot, how much of each hand shows) at two phone sizes and prints the best.
//   node tools/vm-pose.cjs <weapon> [--top 8] [--grid "x=0.13,0.16;y=-0.10,-0.12;z=-0.45,-0.52;rx=3,6;ry=8,12;rz=-8,0"]
const path = require('path');
const { buildPage, ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { launch, newPage, sleep } = require('./browser.cjs');
(async () => {
  const a = process.argv.slice(2), w = a.shift(), opts = {};
  for (let i = 0; i < a.length; i++) if (a[i].startsWith('--')) opts[a[i].slice(2)] = a[++i];
  const grid = { x: [0.13, 0.15, 0.17, 0.19], y: [-0.10, -0.115, -0.13], z: [-0.42, -0.47, -0.52, -0.58], rx: [3, 6], ry: [8, 11, 14], rz: [-10, -4, 2] };
  if (opts.grid) for (const part of opts.grid.split(';')) { const [k, v] = part.split('='); grid[k] = v.split(',').map(Number); }
  await buildPage('demo/viewmodel-engine.demo.js', path.join(ROOT, '.tmp', 'vm-pose.html'));
  const srv = await startServer(0), browser = await launch();
  const { page, errors } = await newPage(browser, { w: 844, h: 390 });
  await page.goto(`${srv.url}/.tmp/vm-pose.html?test=1&q=2`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  const all = {};
  for (const [W, H] of [[844, 390], [640, 360]]) {
    await page.setViewportSize({ width: W, height: H }); await sleep(250);
    const rows = await page.evaluate(([w, grid, asp]) => {
      const d = window.__demo, V = d.Viewmodel, out = [], edge = 1 + (Math.max(0.72, Math.min(1.12, asp / 2.164)) - 1) * 0.6;
      d.reset(w, 'open', 'ar');
      for (const x of grid.x) for (const y of grid.y) for (const z of grid.z) for (const rx of grid.rx) for (const ry of grid.ry) for (const rz of grid.rz) {
        V._dbg.pose = { p: [x * edge, y, z], r: [rx, ry, rz] }; d.tick(1 / 60);
        const st = d.stage(), pr = d.probe();
        out.push({ k: [x, y, z, rx, ry, rz].join(','), st, m: pr.muzzle, L: pr.handL, R: pr.handR });
      }
      V._dbg.pose = null;
      return out;
    }, [w, grid, W / H]);
    for (const r of rows) (all[r.k] = all[r.k] || []).push(r);
  }
  const under = (v, min, k) => (v < min ? (min - v) * k : 0), over = (v, max, k) => (v > max ? (v - max) * k : 0);
  const off = (p) => Math.abs(p[0]) > 1 || p[1] < -1 || p[2] < 0.05;
  const scored = Object.keys(all).map((k) => {
    let s = 0; const notes = [];
    for (const r of all[k]) {
      const { st, m, L, R } = r, wd = st.x1 - st.x0;
      s += under(st.handL, 0.016, 400) + under(st.handR, 0.007, 900) + under(wd, 0.33, 30) + over(wd, 0.47, 30) + under(st.x0, 0.41, 40) + under(st.clear, 0.13, 60) + under(st.top, 0.55, 60);
      s += under(m[0], 0.04, 30) + over(m[0], 0.30, 30) + over(m[1], -0.18, 30) + under(m[1], -0.5, 30);
      s += (off(L.end) ? 0 : 5) + (off(R.end) ? 0 : 5) + (Math.abs(L.wrist[0]) < 1 && Math.abs(L.wrist[1]) < 1 ? 0 : 4) + under(st.area, 0.075, 60);
      notes.push(`w ${wd.toFixed(2)} x0 ${st.x0.toFixed(2)} clr ${st.clear.toFixed(2)} top ${st.top.toFixed(2)} L ${st.handL.toFixed(3)} R ${st.handR.toFixed(3)} area ${st.area.toFixed(3)} mz ${m[0].toFixed(2)},${m[1].toFixed(2)}`);
    }
    return { k, s, notes };
  }).sort((p, q) => p.s - q.s);
  for (const r of scored.slice(0, +(opts.top || 8))) console.log(r.s.toFixed(2).padStart(6), r.k.padEnd(28), '|', r.notes.join(' | '));
  await browser.close(); await srv.close();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
