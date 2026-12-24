// The flat side pictures of the blasters (SPEC 14.8): every weapon seen from the side and traced to one short path. The
// shape comes from its pack in assets/guns; a weapon that has none yet from its model in src/render/guns. Writes
// src/hud/gunicons.js. Run it again when a pack is added or baked anew, or a model changes.
//   node tools/gunicons.cjs [--check]     (--check: writes nothing, fails when the file is not what the models give)
// Muzzle to the right, in a box of 120 x 48.
const fs = require('fs'), path = require('path');
const { buildPage, ROOT } = require('../build.cjs');
const { startServer } = require('./serve.cjs');
const { launch, newPage } = require('./browser.cjs');

const OUT = path.join(ROOT, 'src/hud/gunicons.js'), MAX = 590;
const ENTRY = `import { WEAPON_IDS } from '../src/core/const.js';
import { BUILDERS } from '../src/render/guns/index.js';
import { Kit } from '../src/render/gunkit.js';
import { PACKED, openMesh } from '../src/render/gunpack.js';
/** The triangles of a weapon at rest, seen from its left side turned round: [u, v] with the muzzle to the right. */
window.__g = { ids: WEAPON_IDS, packed: Object.keys(PACKED),
  tris(id) {
    const out = [], skip = /^(hand|flash|aim|mk\\d)/, P = PACKED[id] && window.PT_GUNS && window.PT_GUNS[id];
    if (P) {
      const m = openMesh(P.mesh), p = m.pos;
      for (let t = 0; t < m.index.length; t += 3) { if (skip.test(m.names[m.part[m.index[t]]])) continue; const q = []; for (let c = 0; c < 3; c++) { const i = m.index[t + c] * 3; q.push(-p[i + 2], p[i + 1]); } out.push(q); }
      return out;
    }
    const k = new Kit(7); BUILDERS[id](k); const geo = k.finish();
    for (const part of Object.keys(geo)) if (!skip.test(part)) for (const b of ['pbr', 'glow']) { const g = geo[part][b]; if (!g) continue; const p = g.attributes.position.array; for (let i = 0; i < p.length; i += 9) out.push([-p[i + 2], p[i + 1], -p[i + 5], p[i + 4], -p[i + 8], p[i + 7]]); }
    return out;
  } };`;
/** In the page: one model to one path. Boxes, not pixels: 8 raster px a unit. */
function trace(id, limit) {
  const K = 8, W = 120, H = 48, tris = window.__g.tris(id);
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (const t of tris) for (let k = 0; k < 6; k += 2) { u0 = Math.min(u0, t[k]); u1 = Math.max(u1, t[k]); v0 = Math.min(v0, t[k + 1]); v1 = Math.max(v1, t[k + 1]); }
  const pad = 0.7, s = Math.min((W - pad * 2) / (u1 - u0), (H - pad * 2) / (v1 - v0)), w = Math.ceil((u1 - u0) * s + pad * 2), h = Math.ceil((v1 - v0) * s + pad * 2);
  const cv = document.createElement('canvas'); cv.width = w * K + 2; cv.height = h * K + 2;
  const c = cv.getContext('2d'), X = (u) => ((u - u0) * s + pad) * K + 1, Y = (v) => ((v1 - v) * s + pad) * K + 1;
  c.fillStyle = c.strokeStyle = '#000'; c.lineWidth = pad * 2 * K; c.lineJoin = 'round';       // a little fuller than life: thin barrels must survive 16 px
  for (const t of tris) { c.beginPath(); c.moveTo(X(t[0]), Y(t[1])); c.lineTo(X(t[2]), Y(t[3])); c.lineTo(X(t[4]), Y(t[5])); c.closePath(); c.fill(); c.stroke(); }
  const px = c.getImageData(0, 0, cv.width, cv.height).data, cw = cv.width, ch = cv.height;
  const on = (x, y) => x >= 0 && y >= 0 && x < cw && y < ch && px[(y * cw + x) * 4 + 3] > 127;
  // the edges between full and empty pixels, walked with the full side on the right, chained into loops
  const next = new Map(), key = (x, y) => y * 4096 + x, add = (x, y, X2, Y2) => { const k = key(x, y); if (!next.has(k)) next.set(k, []); next.get(k).push([X2, Y2]); };
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) if (on(x, y)) {
    if (!on(x, y - 1)) add(x, y, x + 1, y);
    if (!on(x + 1, y)) add(x + 1, y, x + 1, y + 1);
    if (!on(x, y + 1)) add(x + 1, y + 1, x, y + 1);
    if (!on(x - 1, y)) add(x, y + 1, x, y);
  }
  const loops = [];
  for (const [k0, list] of next) while (list.length) {
    const start = [k0 % 4096, Math.floor(k0 / 4096)], loop = [start];
    let at = list.pop();
    while (at[0] !== start[0] || at[1] !== start[1]) { loop.push(at); at = next.get(key(at[0], at[1])).pop(); }
    loops.push(loop.map(([x, y]) => [(x - 1) / K, (y - 1) / K]));
  }
  const area = (l) => { let a = 0; for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p[0] * q[1] - q[0] * p[1]; } return a / 2; };
  const far = (p, a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], n = Math.hypot(dx, dy); return n ? Math.abs((p[0] - a[0]) * dy - (p[1] - a[1]) * dx) / n : Math.hypot(p[0] - a[0], p[1] - a[1]); };
  const thin = (l, e) => {
    if (l.length < 3) return l;
    let m = 0, at = 0;
    for (let i = 1; i < l.length - 1; i++) { const d = far(l[i], l[0], l[l.length - 1]); if (d > m) { m = d; at = i; } }
    return m <= e ? [l[0], l[l.length - 1]] : thin(l.slice(0, at + 1), e).slice(0, -1).concat(thin(l.slice(at), e));
  };
  const simplify = (l, e) => {                 // a closed loop: cut at its two ends, thin both halves
    let a = 0, b = 0;
    l.forEach((p, i) => { if (p[0] < l[a][0]) a = i; if (p[0] > l[b][0]) b = i; });
    const r = l.slice(a).concat(l.slice(0, a)), n = (b - a + l.length) % l.length;
    return thin(r.slice(0, n + 1), e).slice(0, -1).concat(thin(r.slice(n).concat([r[0]]), e).slice(0, -1));
  };
  const write = (l) => {
    const h = (v) => Math.round(v * 2) / 2, q = [];
    const put = (p) => {                       // on half units, without the steps that lie on one straight line
      const y = q[q.length - 1], z = q[q.length - 2];
      if (y && y[0] === p[0] && y[1] === p[1]) return;
      if (z && (y[0] - z[0]) * (p[1] - y[1]) === (y[1] - z[1]) * (p[0] - y[0])) q.pop();
      q.push(p);
    };
    for (const [x, y] of l) put([h(x), h(y)]);
    if (q.length < 3) return '';
    const n = (v) => String(v).replace(/^(-?)0\./, '$1.');
    let d = `M${n(q[0][0])} ${n(q[0][1])}`, cmd = '';
    for (let i = 1; i < q.length; i++) {
      const dx = q[i][0] - q[i - 1][0], dy = q[i][1] - q[i - 1][1];
      if (!dy) { d += 'h' + n(dx); cmd = 'h'; } else if (!dx) { d += 'v' + n(dy); cmd = 'v'; } else { d += (cmd === 'l' ? (dx < 0 ? '' : ' ') : 'l') + n(dx) + (dy < 0 ? '' : ' ') + n(dy); cmd = 'l'; }
    }
    return d + 'z';
  };
  let d = '', e = 0.45;
  do { d = loops.filter((l) => Math.abs(area(l)) > (area(l) > 0 ? 8 : 6 + e * 4)).map((l) => write(simplify(l, e))).join(''); e += 0.1; } while (d.length > limit && e < 4);
  return { d, w, h };
}

async function main() {
  fs.mkdirSync(path.join(ROOT, '.tmp'), { recursive: true });
  fs.writeFileSync(path.join(ROOT, '.tmp/gunicons.entry.js'), ENTRY);
  await buildPage('.tmp/gunicons.entry.js', path.join(ROOT, '.tmp/gunicons.html'));
  const srv = await startServer(), browser = await launch(), lines = [];
  try {
    const { page, errors } = await newPage(browser, { w: 640, h: 360, touch: false });
    await page.goto(`${srv.url}/.tmp/gunicons.html`, { waitUntil: 'domcontentloaded', timeout: 90000 });
    await page.waitForFunction(() => window.__g || document.readyState === 'complete');
    for (const f of fs.readdirSync(path.join(ROOT, 'assets/guns'))) await page.addScriptTag({ path: path.join(ROOT, 'assets/guns', f) });
    const ids = await page.evaluate(() => window.__g && window.__g.ids);
    if (!ids) throw new Error('the page did not start: ' + errors.join(' | '));
    for (const id of ids) {
      const r = await page.evaluate(`(${trace})`.replace(/^\((.*)\)$/s, `($1)('${id}', ${MAX})`));
      lines.push(`  ${id}: { d: '${r.d}', w: ${r.w}, h: ${r.h} },`);
    }
  } finally { await browser.close(); srv.close(); }
  const text = `// Written by tools/gunicons.cjs from the packed weapons (and the models in src/render/guns where there is none yet). Do not edit: run the tool again (SPEC 14.8).
// d: one path seen from the side, muzzle to the right, fill-rule evenodd, in a box of w x h.
export const GUN_ICON = {
${lines.join('\n')}
};
`;
  if (process.argv.includes('--check')) {
    if (!fs.existsSync(OUT) || fs.readFileSync(OUT, 'utf8') !== text) { console.error('src/hud/gunicons.js is not what the models give: run node tools/gunicons.cjs'); process.exitCode = 1; } else console.log('src/hud/gunicons.js is up to date');
    return;
  }
  fs.writeFileSync(OUT, text);
  console.log(`traced ${lines.length} blasters, longest path ${Math.max(...lines.map((l) => l.length))} characters`);
}
main().catch((e) => { console.error(e); process.exit(1); });
