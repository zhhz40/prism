// The studio pictures of the weapons (src/ui/gunpic.js): every weapon in its Stock finish, photographed by the game's own
// renderer from the packs in assets/guns (a weapon without a pack: its built model) -> assets/pics-pack.js
//   node tools/gunpics.cjs [id,id,...] [--sheet shots/pics.png]      (ids: only these are taken again, the others are kept)
// Run it again when a pack is added or baked anew. 480 px wide at most, WebP, about 8 to 14 KB each.
const fs = require('fs'), path = require('path');
const { buildPage, ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { launch, newPage } = require('./browser.cjs');
const OUT = path.join(ROOT, 'assets/pics-pack.js'), W = 480, H = 240, TMP = path.join(ROOT, '.tmp');
const ENTRY = `import '../demo/viewmodel-engine.demo.js';
import { WEAPON_IDS } from '../src/core/const.js';
import { PACKED, stepPacks } from '../src/render/gunpack.js';
import { trim } from '../src/ui/gunpic.js';
window.__p = { ids: WEAPON_IDS, packed: Object.keys(PACKED), async take(id, W, H, V) {
  const { Viewmodel } = V; let cv = null; V.G.phase = 'home'; Viewmodel._dbg.keep = [id];
  const live = Viewmodel.here(id); Viewmodel.picture(id, 'stock', (c) => { cv = c; }, { w: 1024, h: 512, view: 'stage' });
  for (let i = 0; i < 2000 && !cv; i++) { V.tick(1 / 60); await new Promise((r) => setTimeout(r, 5)); }
  if (!cv) return null;
  const t = trim(cv), k = Math.min(W / t.width, H / t.height, 1), o = document.createElement('canvas'); o.width = Math.round(t.width * k); o.height = Math.round(t.height * k);
  const g = o.getContext('2d'); g.imageSmoothingQuality = 'high'; g.drawImage(t, 0, 0, o.width, o.height); Viewmodel.dropPictures();
  return { url: o.toDataURL('image/webp', 0.84), w: o.width, h: o.height, real: Object.keys(PACKED).includes(id) && Viewmodel.here(id) };
} };`;
(async () => {
  const a = process.argv.slice(2), only = a[0] && !a[0].startsWith('--') ? a[0].split(',') : null, sheet = a.includes('--sheet') ? a[a.indexOf('--sheet') + 1] : '';
  const old = {}; if (only && fs.existsSync(OUT)) { const w = {}; new Function('window', fs.readFileSync(OUT, 'utf8'))(w); Object.assign(old, w.PT_PICS.pics); }
  fs.mkdirSync(TMP, { recursive: true }); fs.writeFileSync(path.join(TMP, 'gunpics.entry.js'), ENTRY);
  for (const f of fs.readdirSync(path.join(ROOT, 'assets/guns'))) fs.copyFileSync(path.join(ROOT, 'assets/guns', f), path.join(TMP, f));
  await buildPage('.tmp/gunpics.entry.js', path.join(TMP, 'gunpics.html'));
  const srv = await startServer(0), browser = await launch(), pics = {}; let bad = 0;
  try {
    const { page, errors } = await newPage(browser, { w: 844, h: 390, touch: true });
    await page.goto(`${srv.url}/.tmp/gunpics.html?test=1&world=ar&q=2`, { waitUntil: 'domcontentloaded', timeout: 90000 }); await page.waitForFunction(() => window.__p && window.__ready, null, { timeout: 120000 });
    const V = await page.evaluate(() => Object.keys(window).filter((k) => window[k] && window[k].Viewmodel && window[k].tick)[0]), ids = await page.evaluate(() => window.__p.ids);
    for (const id of ids) {
      if (only && !only.includes(id) && old[id]) { pics[id] = old[id]; continue; }
      const r = await page.evaluate(([i, w, h, v]) => window.__p.take(i, w, h, window[v]), [id, W, H, V]);
      if (!r) { console.error('no picture of ' + id); bad++; continue; }
      pics[id] = r.url; console.log(id.padEnd(9), r.w + ' x ' + r.h, Math.round(r.url.length * 0.75 / 102.4) / 10 + ' KB', r.real ? '' : '(built model: no pack yet)');
    }
    if (errors.length) { console.error(errors); bad++; }
    if (sheet) { await page.setViewportSize({ width: 1300, height: 900 }); await page.setContent('<body style="margin:0;background:#2b3034;display:grid;grid-template-columns:repeat(5,1fr);gap:8px">' + Object.entries(pics).map(([i, u]) => `<div style="height:210px;display:grid;place-items:center"><img src="${u}" style="max-width:240px;max-height:190px"></div>`).join('')); await page.screenshot({ path: path.resolve(ROOT, sheet) }); }
  } finally { await browser.close(); await srv.close(); }
  const js = 'window.PT_PICS = ' + JSON.stringify({ v: 1, pics }) + ';\n'; fs.writeFileSync(OUT, js); console.log('assets/pics-pack.js', Math.round(js.length / 1024) + ' KB,', Object.keys(pics).length, 'weapons');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
