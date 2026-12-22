// Prism Tag v2 — the Foundry Yard: wet asphalt, painted lanes, containers, barriers, sandbags, crates, walls,
// watchtowers, floodlights and the industrial skyline. Contract: SPEC.md 6.7.
// Every solid is generated from ARENA.boxes with its exact footprint and height, so what you see is what stops a
// shot. Everything else is flat on the ground, on top of a box, or outside the perimeter.
// Static geometry is merged into one mesh per material (see the builder below): the whole yard is ~20 draw calls.
import { ARENA } from '../core/arena.js';
import { TEAM } from '../core/const.js';
import { makeRng, clamp, lerp, DEG } from '../core/util.js';

let T = null, R = null, CTX = null;
const A = {                // private module state
  group: null, meshes: {}, mats: null, quality: -1, lowTex: false, lamps: [], flares: [], light: null, lw: 0, lh: 0,
  flareMat: null, coneMat: null, shadeLo: null, shadeHi: null, cells: null, tex: null, tris: 0, lines: 0, buildMs: 0,
};
const KEY = [-0.5, 0.8, -0.36];                         // towards the key light (same as the engine)
{ const l = Math.hypot(KEY[0], KEY[1], KEY[2]); KEY[0] /= l; KEY[1] /= l; KEY[2] /= l; }
const LMI = 5;                                          // lightMapIntensity: the lightmap stores irradiance / LMI
const SODIUM = [1.0, 0.41, 0.065];                        // lamp colour (linear)
const YW = ARENA.w, YD = ARENA.d, X0 = ARENA.minX, Z0 = ARENA.minZ;

// ------------------------------------------------------------------ colour + canvas helpers ----
const toLin = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
/** 0xRRGGBB display colour -> linear [r, g, b] for vertex colours (k scales it). */
const hex = (h, k = 1) => [toLin(((h >> 16) & 255) / 255) * k, toLin(((h >> 8) & 255) / 255) * k, toLin((h & 255) / 255) * k];
const css = (h, a = 1) => 'rgba(' + ((h >> 16) & 255) + ',' + ((h >> 8) & 255) + ',' + (h & 255) + ',' + a + ')';
const mul = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
const WHITE = [1, 1, 1];
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function tex(c, o = {}) {
  const t = new T.CanvasTexture(c);
  t.encoding = o.data ? T.LinearEncoding : T.sRGBEncoding;
  t.wrapS = o.wrapS || (o.repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping);
  t.wrapT = o.wrapT || (o.repeat ? T.RepeatWrapping : T.ClampToEdgeWrapping);
  t.anisotropy = o.aniso ? Math.min(o.aniso, R.renderer.capabilities.getMaxAnisotropy()) : 1;
  return t;
}
/** Seamless smooth noise: a tiny random tile stretched over the canvas as a repeating pattern. */
function blotch(g, w, h, rng, cells, alpha, mode, lo, hi) {
  const n = canvas(cells, cells), ng = n.getContext('2d'), im = ng.createImageData(cells, cells);
  for (let i = 0; i < cells * cells; i++) { const v = lo + rng() * (hi - lo); im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = v; im.data[i * 4 + 3] = 255; }
  ng.putImageData(im, 0, 0);
  g.save(); g.globalAlpha = alpha; g.globalCompositeOperation = mode; g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high';
  const k = w / cells; g.scale(k, k); g.fillStyle = g.createPattern(n, 'repeat'); g.fillRect(0, 0, cells, h / k + 1); g.restore();
}
/** Per-pixel grain added to what is already painted. */
function grain(g, w, h, rng, amp) {
  const im = g.getImageData(0, 0, w, h), p = im.data;
  for (let i = 0; i < p.length; i += 4) { const n = (rng() - 0.5) * amp; p[i] += n; p[i + 1] += n; p[i + 2] += n; }
  g.putImageData(im, 0, 0);
}
/** Gaussian-ish blur of a white-on-transparent mask that works in every browser (canvas shadow trick). */
function blurMask(src, radius, color = '#fff') {
  const out = canvas(src.width, src.height), g = out.getContext('2d');
  g.shadowColor = color; g.shadowBlur = radius; g.shadowOffsetX = src.width * 2; g.drawImage(src, -src.width * 2, 0);
  return out;
}
/** Tangent-space normal map from the brightness of a height canvas (wraps at the edges). */
function normalFromHeight(src, strength) {
  const w = src.width, h = src.height, sd = src.getContext('2d').getImageData(0, 0, w, h).data;
  const out = canvas(w, h), og = out.getContext('2d'), im = og.createImageData(w, h), d = im.data;
  const H = (x, y) => sd[(((y + h) % h) * w + ((x + w) % w)) * 4];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const dx = (H(x + 1, y) - H(x - 1, y)) / 255 * strength, dy = (H(x, y + 1) - H(x, y - 1)) / 255 * strength;
    const l = 1 / Math.sqrt(dx * dx + dy * dy + 1), i = (y * w + x) * 4;
    d[i] = (-dx * l * 0.5 + 0.5) * 255; d[i + 1] = (dy * l * 0.5 + 0.5) * 255; d[i + 2] = (l * 0.5 + 0.5) * 255; d[i + 3] = 255;
  }
  og.putImageData(im, 0, 0);
  return out;
}
function speckle(g, rng, x, y, w, h, n, r0, r1, style) {
  g.fillStyle = style;
  for (let i = 0; i < n; i++) { g.beginPath(); g.arc(x + rng() * w, y + rng() * h, r0 + rng() * (r1 - r0), 0, 6.283); g.fill(); }
}

// ------------------------------------------------------------------ textures ----
function texAsphalt(rng) {
  const N = A.lowTex ? 512 : 1024, M = A.lowTex ? 256 : 512;
  const c = canvas(N, N), g = c.getContext('2d'), im = g.createImageData(N, N), p = im.data;
  for (let i = 0; i < N * N; i++) {
    let v = 57 + (rng() - 0.5) * 20; const r = rng();
    if (r < 0.028) v += 22 + rng() * 52; else if (r < 0.075) v -= 20;
    p[i * 4] = v * 0.985; p[i * 4 + 1] = v; p[i * 4 + 2] = v * 1.06; p[i * 4 + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  blotch(g, N, N, rng, 5, 0.26, 'multiply', 150, 255);
  blotch(g, N, N, rng, 19, 0.2, 'overlay', 60, 200);
  blotch(g, N, N, rng, 80, 0.2, 'overlay', 40, 215);
  const hc = canvas(M, M), hg = hc.getContext('2d'); hg.drawImage(c, 0, 0, M, M);
  blotch(hg, M, M, rng, 40, 0.5, 'overlay', 50, 205);
  const rc = canvas(M, M), rg = rc.getContext('2d');
  rg.fillStyle = '#8a8a8a'; rg.fillRect(0, 0, M, M);
  blotch(rg, M, M, rng, 4, 0.85, 'source-over', 62, 178);       // broad damp patches
  blotch(rg, M, M, rng, 14, 0.4, 'overlay', 40, 215);
  rg.globalAlpha = 0.3; rg.globalCompositeOperation = 'overlay'; rg.drawImage(c, 0, 0, M, M);
  const o = { repeat: true, aniso: A.lowTex ? 4 : 8 };
  return { map: tex(c, o), normal: tex(normalFromHeight(hc, 1.5), { ...o, data: true }), rough: tex(rc, { ...o, data: true }) };
}

function texCinder(rng) {
  const N = A.lowTex ? 256 : 512, k = N / 512, c = canvas(N, N), g = c.getContext('2d'), h = canvas(N, N), hg = h.getContext('2d');
  g.scale(k, k); hg.scale(k, k);
  g.fillStyle = '#3a3936'; g.fillRect(0, 0, 512, 512); hg.fillStyle = '#404040'; hg.fillRect(0, 0, 512, 512);
  for (let row = 0; row < 16; row++) for (let i = -1; i < 8; i++) {      // 8 blocks x 16 courses = 3.2 m x 3.2 m
    const x = i * 64 + (row % 2 ? 32 : 0), y = row * 32, t = 102 + rng() * 20, warm = rng() * 8;
    g.fillStyle = 'rgb(' + (t + warm * 0.6) + ',' + (t + warm * 0.5) + ',' + (t + 2) + ')';
    g.fillRect(x + 1.5, y + 1.5, 61, 29);
    if (x + 64 > 512) g.fillRect(x - 512 + 1.5, y + 1.5, 61, 29);
    hg.fillStyle = '#c8c8c8'; hg.fillRect(x + 2.5, y + 2.5, 59, 27); if (x + 64 > 512) hg.fillRect(x - 512 + 2.5, y + 2.5, 59, 27);
    if (rng() < 0.16) { g.fillStyle = 'rgba(30,26,22,' + (0.1 + rng() * 0.18) + ')'; g.fillRect(x + 2, y + 2, 60, 28); }
  }
  g.setTransform(1, 0, 0, 1, 0, 0); hg.setTransform(1, 0, 0, 1, 0, 0);
  grain(g, N, N, rng, 30); grain(hg, N, N, rng, 46);
  blotch(g, N, N, rng, 7, 0.22, 'multiply', 150, 255);
  const o = { repeat: true, aniso: 4 };
  return { map: tex(c, o), normal: tex(normalFromHeight(h, 2.2), { ...o, data: true }) };
}

function texConcrete(rng) {
  const N = A.lowTex ? 256 : 512, k = N / 512, c = canvas(N, N), g = c.getContext('2d');
  g.fillStyle = '#8a8883'; g.fillRect(0, 0, N, N);
  blotch(g, N, N, rng, 6, 0.36, 'multiply', 138, 255);
  blotch(g, N, N, rng, 28, 0.3, 'overlay', 58, 196);
  for (let i = 0; i < 52; i++) {                                                 // water runs and grime, top down
    const x = rng() * N, y0 = rng() * N, len = N * (0.07 + rng() * 0.3), w = (2 + rng() * 10) * k, a = 0.06 + rng() * 0.15;
    for (const oy of [0, -N]) {
      const gr = g.createLinearGradient(0, y0 + oy, 0, y0 + oy + len);
      gr.addColorStop(0, 'rgba(34,30,27,' + a + ')'); gr.addColorStop(1, 'rgba(34,30,27,0)');
      g.fillStyle = gr; g.fillRect(x, y0 + oy, w, len);
    }
  }
  for (let i = 0; i < 9; i++) {                                                  // pale lime bloom
    const x = rng() * N, y = rng() * N, r = (18 + rng() * 40) * k, gr = g.createRadialGradient(x, y, 0, x, y, r);
    gr.addColorStop(0, 'rgba(214,210,200,0.16)'); gr.addColorStop(1, 'rgba(214,210,200,0)');
    g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  grain(g, N, N, rng, 24);
  speckle(g, rng, 0, 0, N, N, N * 1.1, 0.4, 1.5, 'rgba(36,34,32,0.55)');         // pinholes
  speckle(g, rng, 0, 0, N, N, N * 0.3, 0.5, 1.6, 'rgba(210,208,200,0.35)');
  for (let i = 0; i < 14; i++) {                                                 // chips with a pale broken edge
    const x = rng() * N, y = rng() * N, r = (2.5 + rng() * 5) * k;
    g.fillStyle = 'rgba(40,37,34,0.6)'; g.beginPath(); g.ellipse(x, y, r * 1.5, r, rng() * 3, 0, 6.283); g.fill();
    g.strokeStyle = 'rgba(205,202,194,0.4)'; g.lineWidth = 1; g.beginPath(); g.ellipse(x, y - 0.6, r * 1.5, r, 0, 3.4, 6.0); g.stroke();
  }
  const h = canvas(N, N), hg = h.getContext('2d'); hg.drawImage(c, 0, 0);
  const o = { repeat: true, aniso: 4 };
  return { map: tex(c, o), normal: tex(normalFromHeight(h, 1.3), { ...o, data: true }) };
}

function texBag(rng) {
  const N = 256, c = canvas(N, N), g = c.getContext('2d'), h = canvas(N, N), hg = h.getContext('2d');
  g.fillStyle = '#a89a7c'; g.fillRect(0, 0, N, N); hg.fillStyle = '#909090'; hg.fillRect(0, 0, N, N);
  for (let i = 0; i < N; i += 8) {                                               // coarse woven hessian
    g.fillStyle = 'rgba(52,42,28,0.34)'; g.fillRect(i, 0, 2.2, N); g.fillRect(0, i, N, 2.2);
    g.fillStyle = 'rgba(238,226,196,0.16)'; g.fillRect(i + 4, 0, 2, N); g.fillRect(0, i + 4, N, 2);
    hg.fillStyle = '#343434'; hg.fillRect(i, 0, 2.2, N); hg.fillRect(0, i, N, 2.2);
  }
  for (let i = 0; i < 26; i++) {                                                 // slubs and pulled threads
    const x = rng() * N, y = rng() * N, len = 10 + rng() * 40, hz = rng() < 0.5;
    g.fillStyle = rng() < 0.5 ? 'rgba(44,36,24,0.3)' : 'rgba(240,230,204,0.2)'; g.fillRect(x, y, hz ? len : 1.6, hz ? 1.6 : len);
  }
  blotch(g, N, N, rng, 5, 0.42, 'multiply', 120, 255);                           // damp and dirt
  blotch(g, N, N, rng, 14, 0.2, 'overlay', 60, 200);
  grain(g, N, N, rng, 30); grain(hg, N, N, rng, 34);
  const o = { repeat: true, aniso: 4 };
  return { map: tex(c, o), normal: tex(normalFromHeight(h, 2.4), { ...o, data: true }) };
}

function texMetal(rng) {
  const N = 256, c = canvas(N, N), g = c.getContext('2d');
  g.fillStyle = '#d2d2d2'; g.fillRect(0, 0, N, N);
  blotch(g, N, N, rng, 22, 0.35, 'multiply', 170, 255);                          // galvanised spangle
  blotch(g, N, N, rng, 5, 0.2, 'multiply', 170, 255);
  grain(g, N, N, rng, 14);
  return tex(c, { repeat: true, aniso: 2 });
}

/** Container liveries: four full-length side rows (12.2 m each), a weathered roof strip and a plain paint strip. */
const LIVERY = [
  { base: 0x7b3226, name: 'TESSERA', ink: 0xe9e2d2, id: 'TSRU 482016 3' },
  { base: 0x2b4860, name: 'ARCLIGHT', ink: 0xe2cf8c, id: 'ARCU 730254 1' },
  { base: 0x33574a, name: 'KESTREL', ink: 0xe6e6dc, id: 'KSTU 115907 6' },
  { base: 0xa3a399, name: 'OSTRO', ink: 0x2c3236, id: 'OSTU 906431 0' },
];
const ROW = 224;                                        // px per livery row in the 1024 atlas
function texContainer(rng) {
  const N = A.lowTex ? 512 : 1024, k = N / 1024, c = canvas(N, N), g = c.getContext('2d');
  const m = canvas(N / 2, N / 2), mg = m.getContext('2d');                    // G = roughness, B = metalness
  g.scale(k, k); mg.scale(k / 2, k / 2);
  const rustAt = (x, y, rx, ry, a) => {
    for (const [ctx2, col] of [[g, [112, 54, 24]], [mg, [0, 240, 0]]]) {
      ctx2.save(); ctx2.translate(x, y); ctx2.scale(rx, ry);
      const gr = ctx2.createRadialGradient(0, 0, 0, 0, 0, 1), al = ctx2 === g ? a : Math.min(1, a * 1.3);
      gr.addColorStop(0, 'rgba(' + col + ',' + al + ')'); gr.addColorStop(0.6, 'rgba(' + col + ',' + al * 0.55 + ')'); gr.addColorStop(1, 'rgba(' + col + ',0)');
      ctx2.fillStyle = gr; ctx2.beginPath(); ctx2.arc(0, 0, 1, 0, 6.283); ctx2.fill(); ctx2.restore();
    }
  };
  LIVERY.forEach((L, row) => {
    const y = row * ROW;
    g.fillStyle = css(L.base); g.fillRect(0, y, 1024, ROW);
    mg.fillStyle = 'rgb(0,128,46)'; mg.fillRect(0, y, 1024, ROW);
    // replaced panels and sun fade
    for (let i = 0; i < 16; i++) { g.fillStyle = rng() < 0.5 ? 'rgba(255,255,255,' + rng() * 0.05 + ')' : 'rgba(0,0,0,' + rng() * 0.08 + ')'; g.fillRect(rng() * 1024, y, 30 + rng() * 120, ROW); }
    let gr = g.createLinearGradient(0, y, 0, y + ROW);
    gr.addColorStop(0, 'rgba(255,244,230,0.16)'); gr.addColorStop(0.35, 'rgba(255,244,230,0.03)'); gr.addColorStop(0.8, 'rgba(0,0,0,0.04)'); gr.addColorStop(1, 'rgba(18,13,9,0.5)');
    g.fillStyle = gr; g.fillRect(0, y, 1024, ROW);
    // company name and ISO number (kept clear of the first 2.6 m, which also covers the plain end wall)
    g.save(); g.fillStyle = css(L.ink, 0.86); g.textBaseline = 'middle'; g.textAlign = 'center';
    g.font = '900 ' + (row === 3 ? 96 : 104) + 'px Arial, Helvetica, sans-serif';
    g.translate(760, y + 108); g.scale(0.92, 1); g.fillText(L.name, 0, 0); g.restore();
    g.fillStyle = css(L.ink, 0.8); g.font = 'bold 19px Arial, Helvetica, sans-serif'; g.textAlign = 'right'; g.textBaseline = 'alphabetic';
    g.fillText(L.id, 1004, y + 30); g.font = 'bold 15px Arial, Helvetica, sans-serif'; g.fillText('45G1', 1004, y + 49);
    // scratches at fork height, scuffs
    for (let i = 0; i < 46; i++) {
      const sx = rng() * 1024, sy = y + ROW * (0.45 + rng() * 0.45), len = 12 + rng() * 70;
      g.strokeStyle = 'rgba(235,235,230,' + (0.05 + rng() * 0.13) + ')'; g.lineWidth = 0.6 + rng() * 1.2;
      g.beginPath(); g.moveTo(sx, sy); g.lineTo(sx + len, sy + (rng() - 0.5) * 10); g.stroke();
      if (i % 3 === 0) { mg.strokeStyle = 'rgb(0,70,210)'; mg.lineWidth = 1.5; mg.beginPath(); mg.moveTo(sx, sy); mg.lineTo(sx + len, sy); mg.stroke(); }
    }
    // rust: streaks bleeding from the top rail, blooms along the bottom rail and at the corner posts
    const rusty = row === 3 ? 1.5 : 1;
    for (let i = 0; i < 26 * rusty; i++) { const x = rng() * 1024, len = 26 + rng() * 120; rustAt(x, y + 6 + len * 0.5, 2 + rng() * 5, len * 0.5, 0.2 + rng() * 0.3); }
    for (let i = 0; i < 30 * rusty; i++) rustAt(rng() * 1024, y + ROW - 4 - rng() * 22, 8 + rng() * 34, 4 + rng() * 14, 0.28 + rng() * 0.38);
    for (let i = 0; i < 10; i++) rustAt(rng() < 0.5 ? rng() * 14 : 1024 - rng() * 14, y + rng() * ROW, 5 + rng() * 8, 10 + rng() * 26, 0.3 + rng() * 0.3);
    for (let i = 0; i < 9 * rusty; i++) { const x = rng() * 1024, yy = y + 20 + rng() * (ROW - 60), r = 3 + rng() * 9; rustAt(x, yy, r, r, 0.45); rustAt(x, yy + r * 3.5, r * 0.5, r * 4, 0.28); }
  });
  // roof strip: weathered ribs seen from the flight; plain strip: tinted by vertex colour (doors, sheet cladding)
  const yr = 4 * ROW, yp = yr + 64;
  g.fillStyle = '#b9b7b0'; g.fillRect(0, yr, 1024, 64); mg.fillStyle = 'rgb(0,150,40)'; mg.fillRect(0, yr, 1024, 128);
  for (let x = 0; x < 1024; x += 12) { g.fillStyle = 'rgba(0,0,0,0.2)'; g.fillRect(x, yr, 4, 64); g.fillStyle = 'rgba(255,255,255,0.12)'; g.fillRect(x + 6, yr, 3, 64); }
  for (let i = 0; i < 60; i++) rustAt(rng() * 1024, yr + rng() * 64, 6 + rng() * 30, 4 + rng() * 12, 0.25 + rng() * 0.4);
  g.fillStyle = '#c9c8c2'; g.fillRect(0, yp, 1024, 64);
  for (let i = 0; i < 90; i++) { g.fillStyle = 'rgba(0,0,0,' + rng() * 0.09 + ')'; g.fillRect(rng() * 1024, yp, 2 + rng() * 26, 64); }
  for (let i = 0; i < 26; i++) rustAt(rng() * 1024, yp + 6 + rng() * 52, 2 + rng() * 4, 8 + rng() * 22, 0.16 + rng() * 0.22);
  g.setTransform(1, 0, 0, 1, 0, 0); mg.setTransform(1, 0, 0, 1, 0, 0);
  blotch(g, N, N, rng, 37, 0.14, 'overlay', 70, 190);
  grain(g, N, N, rng, 12);
  return { map: tex(c, { wrapS: T.RepeatWrapping, aniso: 8 }), rm: tex(m, { wrapS: T.RepeatWrapping, data: true, aniso: 4 }) };
}
/** UVs inside the container atlas. row 0-3 = liveries, 'roof' and 'plain' strips. */
const contV = (row) => [1 - (row * ROW + ROW - 2) / 1024, 1 - (row * ROW + 2) / 1024];
const ROOF_V = [1 - (4 * ROW + 61) / 1024, 1 - (4 * ROW + 3) / 1024], PLAIN_V = [1 - (4 * ROW + 125) / 1024, 1 - (4 * ROW + 67) / 1024];

/** Wood atlas: [boards 512x512 = 2.4 m], [planks: 8 strips 64x512], [four plywood target panels 256x512 = 1.4 x 2.2 m]. */
function texWood(rng) {
  const N = A.lowTex ? 512 : 1024, k = N / 1024, c = canvas(N, N), g = c.getContext('2d');
  g.scale(k, k);
  const board = (x, y, w, h, vertical, tone) => {
    const t = tone + (rng() - 0.5) * 26;
    g.fillStyle = 'rgb(' + (t + 9) + ',' + (t + 2) + ',' + (t - 9) + ')'; g.fillRect(x, y, w, h);
    g.save(); g.beginPath(); g.rect(x, y, w, h); g.clip();
    for (let i = 0; i < (vertical ? w : h) * 0.5; i++) {                           // grain lines along the board
      g.strokeStyle = rng() < 0.6 ? 'rgba(52,36,20,' + (0.05 + rng() * 0.14) + ')' : 'rgba(236,220,186,' + (0.04 + rng() * 0.08) + ')';
      g.lineWidth = 0.5 + rng() * 1.2; g.beginPath();
      if (vertical) { const gx = x + rng() * w; g.moveTo(gx, y); g.bezierCurveTo(gx + (rng() - 0.5) * 5, y + h * 0.3, gx + (rng() - 0.5) * 5, y + h * 0.7, gx + (rng() - 0.5) * 3, y + h); }
      else { const gy = y + rng() * h; g.moveTo(x, gy); g.bezierCurveTo(x + w * 0.3, gy + (rng() - 0.5) * 5, x + w * 0.7, gy + (rng() - 0.5) * 5, x + w, gy + (rng() - 0.5) * 3); }
      g.stroke();
    }
    if (rng() < 0.6) { const kx = x + rng() * w, ky = y + rng() * h, r = 2 + rng() * 4; g.fillStyle = 'rgba(58,36,18,0.75)'; g.beginPath(); g.ellipse(kx, ky, vertical ? r : r * 1.6, vertical ? r * 1.6 : r, 0, 0, 6.283); g.fill(); }
    g.restore();
    g.fillStyle = 'rgba(20,14,8,0.7)'; if (vertical) g.fillRect(x + w - 1.5, y, 1.5, h); else g.fillRect(x, y + h - 1.5, w, 1.5);
  };
  for (let i = 0; i < 16; i++) board(i * 32, 0, 32, 512, true, 96);                // [A] boards
  for (let i = 0; i < 16; i++) for (const y of [70, 250, 440]) { g.fillStyle = 'rgba(30,26,24,0.8)'; g.beginPath(); g.arc(i * 32 + 9 + rng() * 14, y + rng() * 6, 1.6, 0, 6.283); g.fill(); }
  for (let i = 0; i < 8; i++) board(512, i * 64, 512, 64, false, i < 6 ? 94 : 70); // [C] planks (last two: dark stained timber)
  for (let v = 0; v < 4; v++) {                                                    // [B] plywood target panels
    const x = v * 256, y = 512;
    g.fillStyle = '#9a8a6c'; g.fillRect(x, y, 256, 512);
    g.save(); g.beginPath(); g.rect(x, y, 256, 512); g.clip();
    for (let i = 0; i < 150; i++) {                                                // rotary-cut grain
      g.strokeStyle = 'rgba(92,62,30,' + (0.05 + rng() * 0.12) + ')'; g.lineWidth = 0.6 + rng() * 1.6;
      const gx = x + rng() * 256, wob = 10 + rng() * 30; g.beginPath(); g.moveTo(gx, y);
      g.bezierCurveTo(gx + wob, y + 170, gx - wob, y + 340, gx + (rng() - 0.5) * 20, y + 512); g.stroke();
    }
    g.restore();
    g.strokeStyle = 'rgba(40,28,16,0.8)'; g.lineWidth = 3; g.strokeRect(x + 1.5, y + 1.5, 253, 509);
    if (v < 3) {                                                                   // spray-stencilled drone silhouette
      const cx = x + 128, top = y + 96, s = 1 + (v === 1 ? 0.06 : 0);
      const sil = canvas(256, 512), sg = sil.getContext('2d');
      sg.fillStyle = '#16171a'; sg.translate(128, 96); sg.scale(s, s);
      sg.beginPath(); sg.moveTo(-20, -8); sg.lineTo(-27, 10); sg.lineTo(-23, 44); sg.lineTo(-12, 56); sg.lineTo(12, 56); sg.lineTo(23, 44); sg.lineTo(27, 10); sg.lineTo(20, -8); sg.closePath(); sg.fill();   // head
      sg.beginPath(); sg.moveTo(-14, 60); sg.lineTo(14, 60); sg.lineTo(18, 74); sg.lineTo(64, 84); sg.lineTo(84, 108); sg.lineTo(88, 250); sg.lineTo(64, 250); sg.lineTo(60, 150); sg.lineTo(52, 330); sg.lineTo(-52, 330); sg.lineTo(-60, 150); sg.lineTo(-64, 250); sg.lineTo(-88, 250); sg.lineTo(-84, 108); sg.lineTo(-64, 84); sg.lineTo(-18, 74); sg.closePath(); sg.fill();   // shoulders, arms, torso
      sg.globalCompositeOperation = 'destination-out'; sg.fillRect(-27, 18, 54, 7); sg.fillRect(-2.5, 60, 5, 280); sg.fillRect(-90, 196, 180, 5);                     // stencil bridges + visor slot
      g.drawImage(blurMask(sil, 14, 'rgba(22,23,26,0.4)'), x, y);                  // overspray halo
      g.globalAlpha = 0.9; g.drawImage(sil, x, y); g.globalAlpha = 1;
      g.strokeStyle = 'rgba(226,84,30,0.85)'; g.lineWidth = 3;                     // scoring rings on the chest
      for (const r of [16, 34]) { g.beginPath(); g.arc(cx, top + 190, r, 0, 6.283); g.stroke(); }
      g.strokeStyle = 'rgba(232,228,214,0.8)'; g.lineWidth = 2.5; g.beginPath(); g.arc(cx, top + 26, 13, 0, 6.283); g.stroke();
      for (let i = 0; i < 26; i++) {                                               // scorch marks from old tags
        const a = rng() * 6.283, d = rng() * rng() * 110, hx = cx + Math.cos(a) * d, hy = top + 180 + Math.sin(a) * d * 1.3, r = 1.6 + rng() * 2.6;
        const gr = g.createRadialGradient(hx, hy, 0, hx, hy, r * 3.2); gr.addColorStop(0, 'rgba(12,10,9,0.95)'); gr.addColorStop(0.35, 'rgba(60,34,16,0.6)'); gr.addColorStop(1, 'rgba(60,34,16,0)');
        g.fillStyle = gr; g.beginPath(); g.arc(hx, hy, r * 3.2, 0, 6.283); g.fill();
      }
      g.fillStyle = 'rgba(22,23,26,0.85)'; g.font = '900 34px Arial, Helvetica, sans-serif'; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillText('T-0' + (v + 1), x + 16, y + 46);
    } else {
      g.fillStyle = 'rgba(22,23,26,0.8)'; g.font = '900 40px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.fillText('RANGE B', x + 128, y + 80);
      g.font = 'bold 22px Arial, Helvetica, sans-serif'; g.fillText('TARGET FRAME 4.2 M', x + 128, y + 112);
    }
    g.fillStyle = 'rgba(30,22,14,0.22)'; g.fillRect(x, y + 440, 256, 72);          // splash-back at the foot
  }
  g.setTransform(1, 0, 0, 1, 0, 0);
  blotch(g, N, N, rng, 23, 0.16, 'multiply', 150, 255);
  grain(g, N, N, rng, 14);
  return tex(c, { aniso: 8 });
}
const WOOD = {                                            // uv rects [u0, v0, u1, v1]
  boards: [0.002, 0.502, 0.498, 0.998], plank: (i) => [0.502, 1 - (i * 64 + 62) / 1024, 0.998, 1 - (i * 64 + 2) / 1024],
  panel: (i) => [(i * 256 + 2) / 1024, 0.002, (i * 256 + 254) / 1024, 0.498],
};

/** Decal atlas: stencil glyphs, paint lines, hatching, arrows, repairs, stains, plates and signs. White art is
 *  tinted by vertex colour; alpha comes from the vertex alpha. Returns the texture and the cell map. */
const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-./';
const STENCIL_FONT = '"Big Shoulders Stencil Display"';
function texDecals(rng) {
  const N = A.lowTex ? 512 : 1024, k = N / 1024, c = canvas(N, N), g = c.getContext('2d');
  const cells = {}, px = {}; let cx = 0, cy = 0, rowH = 0; const PAD = 6;
  const add = (name, w, h, draw) => {
    if (cx + w > 1024) { cx = 0; cy += rowH + PAD; rowH = 0; }
    g.save(); g.setTransform(k, 0, 0, k, cx * k, cy * k); g.beginPath(); g.rect(0, 0, w, h); g.clip(); if (draw) draw(g, w, h); g.restore();
    cells[name] = [(cx + 0.8) / 1024, 1 - (cy + h - 0.8) / 1024, (cx + w - 0.8) / 1024, 1 - (cy + 0.8) / 1024];
    px[name] = [cx, cy, w, h];
    cx += w + PAD; rowH = Math.max(rowH, h);
  };
  const wear = (g2, w, h, amount) => {                   // chipped, worn paint
    g2.globalCompositeOperation = 'destination-out';
    speckle(g2, rng, 0, 0, w, h, w * h * amount * 0.05, 0.4, 1.7, 'rgba(0,0,0,0.9)');
    speckle(g2, rng, 0, 0, w, h, w * h * amount * 0.004, 2, 5, 'rgba(0,0,0,0.55)');
    g2.globalCompositeOperation = 'source-over';
  };
  const GW = 50, GH = 72;
  for (const ch of GLYPHS) add('g' + ch, GW, GH, null);
  const paintGlyphs = (stencil) => {
    for (const ch of GLYPHS) {
      const [x, y] = px['g' + ch];
      g.save(); g.setTransform(k, 0, 0, k, x * k, y * k); g.clearRect(-1, -1, GW + 2, GH + 2);
      g.beginPath(); g.rect(0, 0, GW, GH); g.clip();
      g.fillStyle = '#fff'; g.textAlign = 'center'; g.textBaseline = 'alphabetic';
      const family = stencil ? STENCIL_FONT + ', Arial' : 'Arial, Helvetica, sans-serif';
      g.font = (stencil ? '900' : 'bold') + ' 100px ' + family;
      const mt = g.measureText('H'), asc = mt.actualBoundingBoxAscent || 72, size = 100 * (GH * 0.86) / asc;
      g.font = (stencil ? '900' : 'bold') + ' ' + size + 'px ' + family;
      const mw = g.measureText(ch).width, sx = Math.min(stencil ? 1.15 : 0.8, (GW * 0.9) / Math.max(1, mw));
      g.translate(GW / 2, GH * 0.93); g.scale(sx, 1); g.fillText(ch, 0, 0); g.setTransform(k, 0, 0, k, x * k, y * k);
      if (!stencil && 'ABDOPQR04689'.includes(ch)) { g.globalCompositeOperation = 'destination-out'; g.fillRect(GW / 2 - 2.2, 0, 4.4, GH); g.globalCompositeOperation = 'source-over'; }
      wear(g, GW, GH, 0.16);
      g.restore();
    }
  };
  let haveStencil = false;
  try { haveStencil = !!(document.fonts && document.fonts.check('900 40px ' + STENCIL_FONT)); } catch (e) { haveStencil = false; }
  paintGlyphs(haveStencil);

  add('line', 256, 24, (g2, w, h) => { g2.fillStyle = '#fff'; g2.fillRect(0, 3, w, h - 6); wear(g2, w, h, 0.22); });
  add('hatch', 128, 128, (g2, w, h) => {
    g2.fillStyle = '#fff';
    for (let i = -3; i < 3; i++) { g2.beginPath(); g2.moveTo(i * 64, 0); g2.lineTo(i * 64 + 30, 0); g2.lineTo(i * 64 + 30 + 128, 128); g2.lineTo(i * 64 + 128, 128); g2.closePath(); g2.fill(); }
    wear(g2, w, h, 0.2);
  });
  add('chev', 256, 64, (g2, w, h) => {
    g2.fillStyle = '#e0ac00'; g2.fillRect(0, 0, w, h); g2.fillStyle = '#18181a';
    for (let i = -2; i < 5; i++) { g2.beginPath(); g2.moveTo(i * 64, h); g2.lineTo(i * 64 + 32, h); g2.lineTo(i * 64 + 32 + 64, 0); g2.lineTo(i * 64 + 64, 0); g2.closePath(); g2.fill(); }
    g2.fillStyle = 'rgba(60,50,40,0.18)'; g2.fillRect(0, 0, w, h); wear(g2, w, h, 0.08);
  });
  add('arrow', 96, 256, (g2, w, h) => {
    g2.fillStyle = '#fff'; g2.fillRect(35, 100, 26, 150);
    g2.beginPath(); g2.moveTo(48, 6); g2.lineTo(90, 108); g2.lineTo(6, 108); g2.closePath(); g2.fill(); wear(g2, w, h, 0.2);
  });
  add('band', 256, 48, (g2, w, h) => { g2.fillStyle = '#fff'; g2.fillRect(0, 3, w, h - 6); wear(g2, w, h, 0.1); });
  add('white', 16, 16, (g2, w, h) => { g2.fillStyle = '#fff'; g2.fillRect(0, 0, w, h); });
  add('dark', 16, 16, (g2, w, h) => { g2.fillStyle = 'rgb(7,7,8)'; g2.fillRect(0, 0, w, h); });
  for (const n of ['patch1', 'patch2']) add(n, 192, 192, (g2, w, h) => {
    const pts = []; for (let i = 0; i < 16; i++) { const t = i / 16 * 6.283, sq = Math.max(Math.abs(Math.cos(t)), Math.abs(Math.sin(t))); pts.push([w / 2 + Math.cos(t) / sq * (78 + rng() * 9), h / 2 + Math.sin(t) / sq * (78 + rng() * 9)]); }
    g2.beginPath(); pts.forEach((p, i) => (i ? g2.lineTo(p[0], p[1]) : g2.moveTo(p[0], p[1]))); g2.closePath();
    g2.fillStyle = 'rgba(12,12,14,0.5)'; g2.fill(); g2.strokeStyle = 'rgba(3,3,4,0.8)'; g2.lineWidth = 3; g2.stroke();
    g2.save(); g2.clip(); speckle(g2, rng, 0, 0, w, h, 900, 0.5, 1.2, 'rgba(120,120,128,0.3)'); g2.restore();
  });
  for (const n of ['crack1', 'crack2']) add(n, 256, 44, (g2, w, h) => {
    const walk = (x0, y0, x1, wdt, al) => {
      g2.strokeStyle = 'rgba(5,5,7,' + al + ')'; g2.lineWidth = wdt; g2.lineJoin = 'round'; g2.beginPath(); g2.moveTo(x0, y0);
      let y = y0; for (let x = x0 + 8; x <= x1; x += 6 + rng() * 9) { y = clamp(y + (rng() - 0.5) * 9, 6, h - 6); g2.lineTo(x, y); } g2.stroke();
    };
    walk(4, h / 2, w - 4, 7, 0.14); walk(4, h / 2, w - 4, 2.4, 0.9);
    walk(60 + rng() * 60, h / 2, 150 + rng() * 80, 1.3, 0.7);
  });
  for (const n of ['oil1', 'oil2']) add(n, 128, 128, (g2, w, h) => {
    for (let i = 0; i < 9; i++) {
      const x = w / 2 + (rng() - 0.5) * 50, y = h / 2 + (rng() - 0.5) * 50, r = 14 + rng() * 26, gr = g2.createRadialGradient(x, y, 0, x, y, r);
      gr.addColorStop(0, 'rgba(8,8,10,0.42)'); gr.addColorStop(0.7, 'rgba(10,9,10,0.2)'); gr.addColorStop(1, 'rgba(10,9,10,0)');
      g2.fillStyle = gr; g2.beginPath(); g2.arc(x, y, r, 0, 6.283); g2.fill();
    }
  });
  add('tyre', 256, 48, (g2, w, h) => {
    for (const y of [5, 30]) for (let x = 0; x < w; x += 6) { g2.fillStyle = 'rgba(8,8,9,' + (0.42 * Math.sin(x / w * Math.PI) * (0.6 + rng() * 0.4)) + ')'; g2.fillRect(x, y, 4.2, 13); }
  });
  add('manhole', 128, 128, (g2, w, h) => {
    g2.fillStyle = '#2b2c2f'; g2.beginPath(); g2.arc(64, 64, 62, 0, 6.283); g2.fill();
    g2.strokeStyle = '#141416'; g2.lineWidth = 5; g2.beginPath(); g2.arc(64, 64, 55, 0, 6.283); g2.stroke();
    g2.save(); g2.beginPath(); g2.arc(64, 64, 50, 0, 6.283); g2.clip(); g2.fillStyle = '#414247';
    for (let y = 8; y < 128; y += 12) for (let x = 8 + ((y / 12) % 2) * 6; x < 128; x += 12) g2.fillRect(x, y, 6, 6);
    g2.restore(); g2.strokeStyle = 'rgba(210,210,222,0.22)'; g2.lineWidth = 2; g2.beginPath(); g2.arc(64, 64, 60, 3.4, 4.9); g2.stroke();
  });
  add('grate', 160, 56, (g2, w, h) => {
    g2.fillStyle = '#2a2b2e'; g2.fillRect(0, 0, w, h); g2.fillStyle = '#050506';
    for (let x = 10; x < w - 10; x += 12) g2.fillRect(x, 8, 6, h - 16);
    g2.fillStyle = 'rgba(200,200,212,0.16)'; g2.fillRect(0, 0, w, 2.5);
  });
  for (const [n, col] of [['drip', '22,19,17'], ['rust', '118,56,24']]) add(n, 40, 200, (g2, w, h) => {
    for (let i = 0; i < 5; i++) {
      const x = 4 + rng() * (w - 8), len = h * (0.35 + rng() * 0.6), gr = g2.createLinearGradient(0, 0, 0, len);
      gr.addColorStop(0, 'rgba(' + col + ',0.6)'); gr.addColorStop(1, 'rgba(' + col + ',0)');
      g2.fillStyle = gr; g2.fillRect(x - 1 - rng() * 3, 0, 2 + rng() * 6, len);
    }
  });
  add('plac', 128, 112, (g2, w, h) => {
    g2.fillStyle = 'rgba(240,238,230,0.92)'; g2.font = 'bold 12px Arial, Helvetica, sans-serif'; g2.textBaseline = 'top';
    ['MAX GROSS', 'TARE', 'NET', 'CU. CAP.'].forEach((s, i) => { g2.textAlign = 'left'; g2.fillText(s, 4, 6 + i * 26); g2.textAlign = 'right'; g2.fillText(['30 480 KG', '3 750 KG', '26 730 KG', '67.7 CU.M'][i], w - 4, 6 + i * 26); g2.textAlign = 'right'; g2.fillText(['67 200 LB', '8 270 LB', '58 930 LB', '2 390 CU.FT'][i], w - 4, 18 + i * 26); });
  });
  add('sign', 224, 128, (g2, w, h) => {
    g2.fillStyle = '#dfae08'; g2.fillRect(0, 0, w, h); g2.strokeStyle = '#131315'; g2.lineWidth = 7; g2.strokeRect(6, 6, w - 12, h - 12);
    g2.fillStyle = '#131315'; g2.textAlign = 'center'; g2.textBaseline = 'middle';
    g2.font = '900 29px Arial, Helvetica, sans-serif'; g2.fillText('TRAINING RANGE', w / 2, 38);
    g2.font = 'bold 17px Arial, Helvetica, sans-serif'; g2.fillText('VISORS DOWN PAST THIS LINE', w / 2, 72); g2.fillText('AUTHORISED OPERATORS ONLY', w / 2, 96);
    g2.fillStyle = 'rgba(40,30,20,0.16)'; g2.fillRect(0, 0, w, h);
  });
  add('plate', 64, 64, (g2, w, h) => {
    g2.fillStyle = '#5d6064'; g2.fillRect(2, 2, 60, 60); g2.strokeStyle = 'rgba(0,0,0,0.5)'; g2.lineWidth = 2; g2.strokeRect(2, 2, 60, 60);
    g2.fillStyle = '#1c1d1f'; for (const [x, y] of [[12, 12], [52, 12], [12, 52], [52, 52]]) { g2.beginPath(); g2.arc(x, y, 5, 0, 6.283); g2.fill(); }
  });
  add('disc', 64, 64, (g2, w, h) => { g2.fillStyle = '#fff'; g2.beginPath(); g2.arc(32, 32, 30, 0, 6.283); g2.fill(); wear(g2, w, h, 0.15); });
  g.setTransform(1, 0, 0, 1, 0, 0);
  const map = tex(c, { aniso: 8 });
  // The yard's stencil paint uses the game's display face when the page has it; repaint once it arrives.
  if (!haveStencil && document.fonts && document.fonts.load) {
    document.fonts.load('900 40px ' + STENCIL_FONT, 'A1').then((list) => { if (list && list.length) { paintGlyphs(true); map.needsUpdate = true; } }).catch(() => {});
  }
  return { map, cells };
}

function texPuddles(rng) {
  const N = 256, c = canvas(N, N), g = c.getContext('2d');
  for (let i = 0; i < 4; i++) {                                                 // four pools: soft blobs, then a threshold for a waterline
    const m = canvas(128, 128), mg = m.getContext('2d'); mg.fillStyle = '#fff';
    for (let j = 0; j < 11; j++) { mg.beginPath(); mg.ellipse(64 + (rng() - 0.5) * 62, 64 + (rng() - 0.5) * 50, 7 + rng() * 17, 5 + rng() * 11, rng() * 3, 0, 6.283); mg.fill(); }
    const soft = blurMask(m, 12), sg = soft.getContext('2d'), im = sg.getImageData(0, 0, 128, 128), d = im.data;
    for (let k = 0; k < d.length; k += 4) {
      const x = (k >> 2) & 127, y = (k >> 2) >> 7, edge = Math.min(x, y, 127 - x, 127 - y) / 10;
      const a = d[k + 3] / 255 * Math.min(1, edge) + (rng() - 0.5) * 0.05, t = clamp((a - 0.4) / 0.07, 0, 1);
      d[k] = 9; d[k + 1] = 10; d[k + 2] = 14; d[k + 3] = 255 * t * t * (3 - 2 * t) * 0.9;
    }
    sg.putImageData(im, 0, 0); g.drawImage(soft, (i % 2) * 128, (i >> 1) * 128);
  }
  return tex(c, { aniso: 4 });
}

function texGlow() {
  const N = 128, c = canvas(N, N), g = c.getContext('2d'), gr = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  gr.addColorStop(0, '#fff'); gr.addColorStop(0.07, '#e4e4e4'); gr.addColorStop(0.2, '#585858'); gr.addColorStop(0.45, '#161616'); gr.addColorStop(1, '#000');
  g.fillStyle = gr; g.fillRect(0, 0, N, N);
  return tex(c, { data: true });
}

// ------------------------------------------------------------------ geometry builder ----
// One growing vertex/index list per material. place() sets a yaw + offset applied to everything added after it.
function newMesh(alpha) { return { p: [], n: [], uv: [], c: [], i: [], count: 0, alpha: !!alpha }; }
const XF = { x: 0, y: 0, z: 0, c: 1, s: 0 };
function place(x = 0, y = 0, z = 0, deg = 0) { XF.x = x; XF.y = y; XF.z = z; XF.c = Math.cos(deg * DEG); XF.s = Math.sin(deg * DEG); }
function vert(m, x, y, z, nx, ny, nz, u, v, col) {
  m.p.push(XF.x + x * XF.c + z * XF.s, XF.y + y, XF.z - x * XF.s + z * XF.c);
  m.n.push(nx * XF.c + nz * XF.s, ny, -nx * XF.s + nz * XF.c);
  m.uv.push(u, v);
  if (m.alpha) m.c.push(col[0], col[1], col[2], col.length > 3 ? col[3] : 1); else m.c.push(col[0], col[1], col[2]);
  return m.count++;
}
/** Quad a-b-c-d, counter-clockwise seen from its front. uv = [u0, v0, u1, v1] (a = u0 v0, c = u1 v1).
 *  col = one colour or four. inside = a point behind the face: the winding is flipped if needed. */
function quad(m, a, b, c, d, uv, col, inside) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  const four = Array.isArray(col[0]);
  const t = uv.length === 8 ? uv : [uv[0], uv[1], uv[2], uv[1], uv[2], uv[3], uv[0], uv[3]];   // per-corner uvs a, b, c, d
  if (inside && nx * (a[0] - inside[0]) + ny * (a[1] - inside[1]) + nz * (a[2] - inside[2]) < 0) {
    return quad(m, b, a, d, c, [t[2], t[3], t[0], t[1], t[6], t[7], t[4], t[5]], four ? [col[1], col[0], col[3], col[2]] : col);
  }
  const i0 = vert(m, a[0], a[1], a[2], nx, ny, nz, t[0], t[1], four ? col[0] : col);
  const i1 = vert(m, b[0], b[1], b[2], nx, ny, nz, t[2], t[3], four ? col[1] : col);
  const i2 = vert(m, c[0], c[1], c[2], nx, ny, nz, t[4], t[5], four ? col[2] : col);
  const i3 = vert(m, d[0], d[1], d[2], nx, ny, nz, t[6], t[7], four ? col[3] : col);
  m.i.push(i0, i1, i2, i0, i2, i3);
  return undefined;
}
function tri(m, a, b, c, ta, tb, tc, col) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  const i0 = vert(m, a[0], a[1], a[2], nx, ny, nz, ta[0], ta[1], col), i1 = vert(m, b[0], b[1], b[2], nx, ny, nz, tb[0], tb[1], col), i2 = vert(m, c[0], c[1], c[2], nx, ny, nz, tc[0], tc[1], col);
  m.i.push(i0, i1, i2);
}
/** Axis-aligned box in the current placement. o: s = metres per texture tile, rect / rects{face} = fixed uv rect,
 *  skip = faces to leave out ('X' = +x face, 'x' = -x ...), grad = [bottom, top] brightness for the sides. */
function box(m, x0, y0, z0, x1, y1, z1, col, o) {
  o = o || {};
  const s = o.s || 1, skip = o.skip || '', g = o.grad, cb = g ? mul(col, g[0]) : col, ct = g ? mul(col, g[1]) : col, side = g ? [cb, cb, ct, ct] : col;
  const uv = (f, ua, ub, va, vb) => (o.rects && o.rects[f]) || o.rect || [ua / s, va / s, ub / s, vb / s];
  if (!skip.includes('Z')) quad(m, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], uv('Z', x0, x1, y0, y1), side);
  if (!skip.includes('z')) quad(m, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], uv('z', -x1, -x0, y0, y1), side);
  if (!skip.includes('X')) quad(m, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], uv('X', -z1, -z0, y0, y1), side);
  if (!skip.includes('x')) quad(m, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], uv('x', z0, z1, y0, y1), side);
  if (!skip.includes('Y')) quad(m, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], uv('Y', x0, x1, -z1, -z0), ct);
  if (!skip.includes('y')) quad(m, [x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], uv('y', x0, x1, z0, z1), cb);
}
/** Orthonormal frame around a direction: returns [side, up] vectors. */
function basis(dx, dy, dz) {
  const ry = Math.abs(dy) > 0.93 ? 0 : 1, rx = ry ? 0 : 1;
  let sx = dy * 0 - dz * ry, sy = dz * rx - dx * 0, sz = dx * ry - dy * rx; const sl = Math.hypot(sx, sy, sz); sx /= sl; sy /= sl; sz /= sl;
  return [[sx, sy, sz], [sy * dz - sz * dy, sz * dx - sx * dz, sx * dy - sy * dx]];
}
/** Straight member from a to b with a w x t rectangular section. */
function beam(m, a, b, w, t, col, o) {
  o = o || {};
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len = Math.hypot(dx, dy, dz) || 1e-6, [sd, up] = basis(dx / len, dy / len, dz / len), s = o.s || 1;
  const at = (p, i) => { const sx = (i === 1 || i === 2 ? 1 : -1) * w / 2, sy = (i >= 2 ? 1 : -1) * t / 2; return [p[0] + sd[0] * sx + up[0] * sy, p[1] + sd[1] * sx + up[1] * sy, p[2] + sd[2] * sx + up[2] * sy]; };
  const mid = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2], uvr = o.rect || [0, 0, len / s, w / s];
  for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; quad(m, at(a, i), at(b, i), at(b, j), at(a, j), uvr, col, mid); }
  if (o.caps) { quad(m, at(a, 0), at(a, 1), at(a, 2), at(a, 3), uvr, col, mid); quad(m, at(b, 0), at(b, 1), at(b, 2), at(b, 3), uvr, col, mid); }
}
/** Round member (n sides, smooth) from a to b, radius r0 -> r1. */
function tube(m, a, b, r0, r1, n, col, o) {
  o = o || {};
  const dx = b[0] - a[0], dy = b[1] - a[1], dz = b[2] - a[2], len = Math.hypot(dx, dy, dz) || 1e-6, [sd, up] = basis(dx / len, dy / len, dz / len), s = o.s || 1;
  const base = m.count, ca = o.cols ? o.cols[0] : col, cb = o.cols ? o.cols[1] : col;
  for (let k = 0; k <= n; k++) {
    const t = k / n * 6.2832, c = Math.cos(t), sn = Math.sin(t), rx = sd[0] * c + up[0] * sn, ry = sd[1] * c + up[1] * sn, rz = sd[2] * c + up[2] * sn;
    vert(m, a[0] + rx * r0, a[1] + ry * r0, a[2] + rz * r0, rx, ry, rz, k / n * 6.2832 * r0 / s, 0, ca);
    vert(m, b[0] + rx * r1, b[1] + ry * r1, b[2] + rz * r1, rx, ry, rz, k / n * 6.2832 * r0 / s, len / s, cb);
  }
  for (let k = 0; k < n; k++) { const i = base + k * 2; m.i.push(i, i + 3, i + 2, i, i + 1, i + 3); }
  if (o.cap) {                                                                  // flat cap on the b end
    const c0 = m.count; for (let k = 0; k < n; k++) { const t = k / n * 6.2832, c = Math.cos(t), sn = Math.sin(t); vert(m, b[0] + (sd[0] * c + up[0] * sn) * r1, b[1] + (sd[1] * c + up[1] * sn) * r1, b[2] + (sd[2] * c + up[2] * sn) * r1, dx / len, dy / len, dz / len, 0, 0, cb); }
    for (let k = 1; k < n - 1; k++) m.i.push(c0, c0 + k + 1, c0 + k);
  }
}
/** Box given by a centre and three axes (r, u, f) with half sizes. Used for tilted floodlight housings. */
function obox(m, c, r, u, f, hr, hu, hf, col, rect) {
  const P = (a, b, d) => [c[0] + r[0] * a * hr + u[0] * b * hu + f[0] * d * hf, c[1] + r[1] * a * hr + u[1] * b * hu + f[1] * d * hf, c[2] + r[2] * a * hr + u[2] * b * hu + f[2] * d * hf];
  const uvr = rect || [0, 0, 1, 1];
  quad(m, P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), uvr, col, c); quad(m, P(-1, -1, -1), P(1, -1, -1), P(1, 1, -1), P(-1, 1, -1), uvr, col, c);
  quad(m, P(1, -1, -1), P(1, -1, 1), P(1, 1, 1), P(1, 1, -1), uvr, col, c); quad(m, P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), uvr, col, c);
  quad(m, P(-1, 1, -1), P(1, 1, -1), P(1, 1, 1), P(-1, 1, 1), uvr, col, c); quad(m, P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), uvr, col, c);
}
/** Vertical face helper: origin (ox, oz), right vector (rx, rz) as seen from outside. pt(s, y, depth) steps along
 *  the face, up, and into the solid; the outward normal is (-rz, 0, rx). */
function face(ox, oz, rx, rz) {
  return { rx, rz, nx: -rz, nz: rx, pt: (s, y, d = 0) => [ox + rx * s + rz * d, y, oz + rz * s - rx * d] };
}
/** The same face pushed d metres into the solid. */
const inset = (F, d) => ({ rx: F.rx, rz: F.rz, nx: F.nx, nz: F.nz, pt: (s, y, dd = 0) => F.pt(s, y, dd + d) });
/** Corrugated sheet on a face: trapezoid ribs running vertically, crests flush with the face plane.
 *  uf(s) / vf(y) give the texture coordinates. */
function corr(m, F, s0, s1, y0, y1, depth, uf, vf, col, pitch = 0.277) {
  const n = Math.max(1, Math.round((s1 - s0) / pitch)), p = (s1 - s0) / n;
  const strip = (sa, sb, da, db, k) => { const c = mul(col, k), cb = mul(col, k * 0.78); quad(m, F.pt(sa, y0, da), F.pt(sb, y0, db), F.pt(sb, y1, db), F.pt(sa, y1, da), [uf(sa), vf(y0), uf(sb), vf(y1)], [cb, cb, c, c]); };
  for (let k = 0; k < n; k++) {
    const a = s0 + k * p;
    strip(a, a + p * 0.27, 0, 0, 1); strip(a + p * 0.27, a + p * 0.5, 0, depth, 0.86);
    strip(a + p * 0.5, a + p * 0.77, depth, depth, 0.72); strip(a + p * 0.77, a + p, depth, 0, 0.86);
  }
}
/** A board standing proud of a face: front at depth 0, edges running back to `depth`. */
function slab(m, F, s0, s1, y0, y1, depth, uv, col, front = 0) {
  const inside = F.pt((s0 + s1) / 2, (y0 + y1) / 2, depth + 0.02), edge = mul(col, 0.7), e = [uv[0], uv[1], uv[0] + (uv[2] - uv[0]) * 0.1, uv[3]];
  quad(m, F.pt(s0, y0, front), F.pt(s1, y0, front), F.pt(s1, y1, front), F.pt(s0, y1, front), uv, col);
  quad(m, F.pt(s0, y1, front), F.pt(s1, y1, front), F.pt(s1, y1, depth), F.pt(s0, y1, depth), e, edge, inside);
  quad(m, F.pt(s0, y0, front), F.pt(s1, y0, front), F.pt(s1, y0, depth), F.pt(s0, y0, depth), e, edge, inside);
  quad(m, F.pt(s0, y0, front), F.pt(s0, y1, front), F.pt(s0, y1, depth), F.pt(s0, y0, depth), e, edge, inside);
  quad(m, F.pt(s1, y0, front), F.pt(s1, y1, front), F.pt(s1, y1, depth), F.pt(s1, y0, depth), e, edge, inside);
}
/** Stencil text from the decal atlas. o = start of the baseline, r = reading direction, u = letter up (unit vectors). */
function label(m, str, o, r, u, h, col, align = 0) {
  const adv = h * 0.64, gw = h * 0.68, x0 = -(str.length * adv) * align;
  const P = (s, t) => [o[0] + r[0] * s + u[0] * t, o[1] + r[1] * s + u[1] * t, o[2] + r[2] * s + u[2] * t];
  for (let i = 0; i < str.length; i++) {
    const cell = A.cells['g' + str[i]]; if (!cell) continue;
    const s = x0 + i * adv; quad(m, P(s, 0), P(s + gw, 0), P(s + gw, h), P(s, h), cell, col);
  }
}
function finish(m, uv2) {
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(m.p, 3));
  geo.setAttribute('normal', new T.Float32BufferAttribute(m.n, 3));
  geo.setAttribute('uv', new T.Float32BufferAttribute(m.uv, 2));
  geo.setAttribute('color', new T.Float32BufferAttribute(m.c, m.alpha ? 4 : 3));
  if (uv2) {
    const u2 = new Float32Array(m.count * 2);
    for (let i = 0; i < m.count; i++) { u2[i * 2] = (m.p[i * 3] - X0) / YW; u2[i * 2 + 1] = 1 - (m.p[i * 3 + 2] - Z0) / YD; }
    geo.setAttribute('uv2', new T.BufferAttribute(u2, 2));
  }
  geo.setIndex(m.count > 65535 ? new T.Uint32BufferAttribute(m.i, 1) : new T.Uint16BufferAttribute(m.i, 1));
  A.tris += m.i.length / 3;
  return geo;
}

// ------------------------------------------------------------------ lamps + baked light ----
/** A floodlight: head position, the ground point it aims at, pool radius and strength at the pool centre. */
function addLamp(x, y, z, tx, tz, r, power, o) {
  o = o || {};
  const ax = tx - x, ay = -y, az = tz - z, al = Math.hypot(ax, ay, az), outer = Math.atan(r / al) * 1.25;
  const L = { x, y, z, tx, tz, r, power, col: o.col || SODIUM, cone: o.cone !== false, flare: o.flare || 1.5, al, ax: ax / al, ay: ay / al, az: az / al, co: Math.cos(outer), ci: Math.cos(outer * 0.3), ndl0: -ay / al, I: power * al * al / (-ay / al), vis: 1, clear: 1 };
  A.lamps.push(L); return L;
}
/** Irradiance factor of lamp L on a surface point with normal n (multiply by L.col). */
function lampE(L, px, py, pz, nx, ny, nz) {
  const dx = px - L.x, dy = py - L.y, dz = pz - L.z, dl = Math.hypot(dx, dy, dz) || 1e-3;
  const cosA = (dx * L.ax + dy * L.ay + dz * L.az) / dl;
  if (cosA <= L.co) return 0;
  const ndl = -(nx * dx + ny * dy + nz * dz) / dl; if (ndl <= 0) return 0;
  let s = (cosA - L.co) / (L.ci - L.co); s = s >= 1 ? 1 : s * s * (3 - 2 * s);
  return Math.min(L.power * s * (L.al * L.al) / (dl * dl) * ndl / L.ndl0, L.power * 2.5);
}
function convexHull(pts) {
  pts.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]), lower = [], upper = [];
  for (const p of pts) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], p) <= 0) lower.pop(); lower.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], p) <= 0) upper.pop(); upper.push(p); }
  lower.pop(); upper.pop(); return lower.concat(upper);
}
const corners = (b, grow = 0) => [[b.x - b.w / 2 - grow, b.z - b.d / 2 - grow], [b.x + b.w / 2 + grow, b.z - b.d / 2 - grow], [b.x + b.w / 2 + grow, b.z + b.d / 2 + grow], [b.x - b.w / 2 - grow, b.z + b.d / 2 + grow]];
function fillHull(g, pts, W, H) {
  const h = convexHull(pts); g.beginPath();
  h.forEach((p, i) => { const x = (p[0] - X0) / YW * W, y = (p[1] - Z0) / YD * H; if (i) g.lineTo(x, y); else g.moveTo(x, y); });
  g.closePath(); g.fill();
}
const WALLS = [
  { x: 0, z: Z0 - 0.25, w: YW + 1, d: 0.5, h: ARENA.wallH }, { x: 0, z: -Z0 + 0.25, w: YW + 1, d: 0.5, h: ARENA.wallH },
  { x: X0 - 0.25, z: 0, w: 0.5, d: YD + 1, h: ARENA.wallH }, { x: -X0 + 0.25, z: 0, w: 0.5, d: YD + 1, h: ARENA.wallH },
];
/** Ground lightmap: every lamp's pool, with the shadows the boxes throw in its light. Also kept as floats for lightAt(). */
function bakeLight() {
  const W = A.lowTex ? 256 : 512, H = W / 2, data = new Float32Array(W * H * 3);
  const mask = canvas(W, H), mg = mask.getContext('2d'); mg.fillStyle = '#000';
  for (const L of A.lamps) {
    const reach = L.r * 2.6 + 2;
    const x0 = clamp(Math.floor((L.tx - reach - X0) / YW * W), 1, W - 1), x1 = clamp(Math.ceil((L.tx + reach - X0) / YW * W), 1, W - 1);
    const y0 = clamp(Math.floor((L.tz - reach - Z0) / YD * H), 1, H - 1), y1 = clamp(Math.ceil((L.tz + reach - Z0) / YD * H), 1, H - 1);
    if (x1 <= x0 || y1 <= y0) continue;
    mg.clearRect(0, 0, W, H);
    for (const b of ARENA.boxes) {
      const s = L.y > b.h + 0.25 ? L.y / (L.y - b.h) : 40, pts = [];
      for (const c of corners(b)) pts.push(c, [L.x + (c[0] - L.x) * s, L.z + (c[1] - L.z) * s]);
      fillHull(mg, pts, W, H);
    }
    const md = blurMask(mask, W / 256 * 1.6, '#000').getContext('2d').getImageData(x0, y0, x1 - x0, y1 - y0).data, bw = x1 - x0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const e = lampE(L, X0 + (x + 0.5) / W * YW, 0, Z0 + (y + 0.5) / H * YD, 0, 1, 0); if (e <= 0) continue;
      const vis = 1 - md[((y - y0) * bw + (x - x0)) * 4 + 3] / 255, i = (y * W + x) * 3;
      data[i] += e * vis * L.col[0]; data[i + 1] += e * vis * L.col[1]; data[i + 2] += e * vis * L.col[2];
    }
  }
  const c = canvas(W, H), g = c.getContext('2d'), im = g.createImageData(W, H);
  for (let i = 0; i < W * H; i++) for (let k = 0; k < 3; k++) {
    const v = clamp(data[i * 3 + k] / LMI, 0, 1);
    im.data[i * 4 + k] = 255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055); im.data[i * 4 + 3] = 255;
  }
  g.putImageData(im, 0, 0);
  A.light = data; A.lw = W; A.lh = H;
  const t = tex(c); t.generateMipmaps = false; t.minFilter = T.LinearFilter;   // no mips: the apron must clamp to the dark border
  return t;
}
/** Ground shading layer (black, alpha = darkness): contact shading around every solid, plus — when the real
 *  shadow map is off — the key light's cast shadows as a baked projection. */
function bakeShade(withCast) {
  const W = A.lowTex ? 512 : 1024, H = W / 2, out = canvas(W, H), g = out.getContext('2d'), solids = ARENA.boxes.concat(WALLS), u = W / 1024;
  if (withCast) {
    const c = canvas(W, H), cg = c.getContext('2d'); cg.fillStyle = '#fff';
    const ox = -KEY[0] / KEY[1], oz = -KEY[2] / KEY[1];
    for (const b of solids) { const pts = []; for (const p of corners(b)) pts.push(p, [p[0] + ox * b.h, p[1] + oz * b.h]); fillHull(cg, pts, W, H); }
    g.globalAlpha = 0.66; g.drawImage(blurMask(c, 5 * u), 0, 0);
  }
  const a = canvas(W, H), ag = a.getContext('2d'); ag.fillStyle = '#fff';
  for (const b of solids) fillHull(ag, corners(b, 0.05), W, H);
  g.globalAlpha = 0.62; g.drawImage(blurMask(a, 6 * u), 0, 0);
  g.globalAlpha = 0.4; g.drawImage(blurMask(a, 26 * u), 0, 0);
  g.globalAlpha = 1;
  return tex(out, { aniso: 4 });
}
/** Bake lamp light into vertex colours: scale the albedo so the result equals base light + lamp light. */
const HEMI_SKY = [0x6f / 255 * 0.8, 0x7f / 255 * 0.8, 0xa8 / 255 * 0.8], HEMI_GND = [0x3a / 255 * 0.8, 0x2f / 255 * 0.8, 0x28 / 255 * 0.8], KEYC = [1.15, 1.15 * 0xd9 / 255, 1.15 * 0xa8 / 255];
function lampTint(m, skipUp) {
  const st = m.alpha ? 4 : 3, e = [0, 0, 0];
  for (let v = 0; v < m.count; v++) {
    const px = m.p[v * 3], py = m.p[v * 3 + 1], pz = m.p[v * 3 + 2], nx = m.n[v * 3], ny = m.n[v * 3 + 1], nz = m.n[v * 3 + 2];
    if (skipUp && ny > 0.9 && py < 0.1) continue;                               // ground decals use the lightmap instead
    e[0] = e[1] = e[2] = 0;
    for (const L of A.lamps) {
      const ddx = px - L.tx, ddz = pz - L.tz, reach = L.r * 3 + L.y; if (ddx * ddx + ddz * ddz > reach * reach) continue;
      const f = lampE(L, px, py, pz, nx, ny, nz); if (f > 0) { e[0] += f * L.col[0]; e[1] += f * L.col[1]; e[2] += f * L.col[2]; }
    }
    if (e[0] <= 0) continue;
    const hy = 0.5 + 0.5 * ny, kd = Math.max(0, nx * KEY[0] + ny * KEY[1] + nz * KEY[2]);
    for (let k = 0; k < 3; k++) {
      const e0 = HEMI_GND[k] + (HEMI_SKY[k] - HEMI_GND[k]) * hy + KEYC[k] * kd;
      m.c[v * st + k] *= 1 + Math.min(e[k], 3.4) / Math.max(e0, 0.32);
    }
  }
}

// ------------------------------------------------------------------ props built from ARENA.boxes ----
let B = null;                                             // geometry buckets while the yard is being built
const C = {                                               // linear vertex colours
  conc: hex(0xaaa8a2), steel: hex(0xa9adb2), galv: hex(0xc3c7cb), dark: hex(0x3a3d41), frame: hex(0x4d5a55),
  clad: hex(0x8a9a90), bag: hex(0xb9b3a2), timber: [0.62, 0.56, 0.5], ink: [...hex(0x17181b), 0.85],
  paintW: [...hex(0xe9e5d9), 0.82], paintY: [...hex(0xdfa80c), 0.85], lens: [7.5, 4.3, 1.7], lensCool: [5.5, 5.8, 6.2],
};
const TEAMC = { 1: (TEAM[1] && TEAM[1].int) || 0xff7a2e, 2: (TEAM[2] && TEAM[2].int) || 0x3cc8ff };

function sides(b) {
  const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2;
  return [{ F: face(x0, z1, 1, 0), len: b.w }, { F: face(x1, z1, 0, -1), len: b.d }, { F: face(x1, z0, -1, 0), len: b.w }, { F: face(x0, z0, 0, 1), len: b.d }];
}
/** Flat rectangle on a face (s0..s1, y0..y1) at a depth behind the face plane. */
function panel(m, F, s0, s1, y0, y1, depth, uv, col) {
  quad(m, F.pt(s0, y0, depth), F.pt(s1, y0, depth), F.pt(s1, y1, depth), F.pt(s0, y1, depth), uv, col);
}
/** The four inner walls of a recess (s0..s1, y0..y1) from depth d0 back to d1. */
function reveal(m, F, s0, s1, y0, y1, d0, d1, uv, col) {
  const sm = (s0 + s1) / 2, ym = (y0 + y1) / 2, dm = (d0 + d1) / 2;
  quad(m, F.pt(s0, y0, d0), F.pt(s1, y0, d0), F.pt(s1, y0, d1), F.pt(s0, y0, d1), uv, col, F.pt(sm, y0 - 1, dm));
  quad(m, F.pt(s0, y1, d0), F.pt(s1, y1, d0), F.pt(s1, y1, d1), F.pt(s0, y1, d1), uv, col, F.pt(sm, y1 + 1, dm));
  quad(m, F.pt(s0, y0, d0), F.pt(s0, y1, d0), F.pt(s0, y1, d1), F.pt(s0, y0, d1), uv, col, F.pt(s0 - 1, ym, dm));
  quad(m, F.pt(s1, y0, d0), F.pt(s1, y1, d0), F.pt(s1, y1, d1), F.pt(s1, y0, d1), uv, col, F.pt(s1 + 1, ym, dm));
}
/** Decal from the atlas on a face, a hair in front of `depth`. */
function sticker(F, cell, s0, s1, y0, y1, col, depth = 0) { panel(B.label, F, s0, s1, y0, y1, depth - 0.004, A.cells[cell], col); }
/** Stencil text on a face. align 0 = starts at s, 0.5 = centred on s. */
function stencil(F, str, s, y, h, col, depth = 0, align = 0) { label(B.label, str, F.pt(s, y, depth - 0.004), [F.rx, 0, F.rz], [0, 1, 0], h, col, align); }
const rotUV = (r) => [r[0], r[1], r[0], r[3], r[2], r[3], r[2], r[1]];      // the rect turned 90 degrees (for upright boards)

const CONT_ROWS = { 0: [0], 1: [1], 6: [2], 7: [3], 12: [3], 13: [0], 22: [1], 23: [0], 30: [2, 0], 31: [1, 3] };
function buildContainer(b) {
  const units = b.h > 3.2 ? Math.round(b.h / 2.6) : 1, uh = b.h / units, S = sides(b), lo = b.w >= b.d ? 0 : 1, m = B.cont;
  const len = S[lo].len, wid = S[lo + 1].len, pw = 0.15, rb = 0.16, rt = 0.11, cd = 0.02, cdeep = 0.045, mirrored = b.id & 1;
  const rows = CONT_ROWS[b.id] || [(b.id >> 1) % 4];
  for (let k = 0; k < units; k++) {
    const y0 = k * uh, y1 = y0 + uh, row = rows[k % rows.length], Lv = LIVERY[row], [v0, v1] = contV(row);
    const vf = (y) => v0 + (v1 - v0) * (y - y0) / uh, ink = [...hex(Lv.ink), 0.85];
    const frame = (F, L, uf, depth) => {
      const fc = [0.84, 0.84, 0.84], cast = [0.46, 0.46, 0.48];
      for (const [sa, sb] of [[0, pw], [L - pw, L]]) {                         // corner posts, darker castings at both ends
        panel(m, F, sa, sb, y0, y0 + 0.12, 0, [uf(sa), vf(y0), uf(sb), vf(y0 + 0.12)], cast);
        panel(m, F, sa, sb, y0 + 0.12, y1 - 0.12, 0, [uf(sa), vf(y0 + 0.12), uf(sb), vf(y1 - 0.12)], fc);
        panel(m, F, sa, sb, y1 - 0.12, y1, 0, [uf(sa), vf(y1 - 0.12), uf(sb), vf(y1)], cast);
        const sm = (sa + sb) / 2;
        sticker(F, 'dark', sm - 0.04, sm + 0.04, y0 + 0.035, y0 + 0.085, [1, 1, 1, 0.9]);
        sticker(F, 'dark', sm - 0.04, sm + 0.04, y1 - 0.085, y1 - 0.035, [1, 1, 1, 0.9]);
      }
      panel(m, F, pw, L - pw, y0, y0 + rb, 0, [uf(pw), vf(y0), uf(L - pw), vf(y0 + rb)], [0.66, 0.66, 0.66]);
      panel(m, F, pw, L - pw, y1 - rt, y1, 0, [uf(pw), vf(y1 - rt), uf(L - pw), vf(y1)], fc);
      reveal(m, F, pw, L - pw, y0 + rb, y1 - rt, 0, depth, [uf(pw), vf(y0), uf(pw) + 0.01, vf(y0) + 0.01], [0.42, 0.42, 0.42]);
    };
    const corrSide = (F, L, uf) => {
      frame(F, L, uf, cd + cdeep);
      corr(m, inset(F, cd), pw, L - pw, y0 + rb, y1 - rt, cdeep, uf, vf, WHITE);
    };
    for (const i of [lo, lo + 2]) {                                           // long sides carry the livery
      const F = S[i].F;
      corrSide(F, len, (s) => 1 - (len - s) / 12.2);
      if (len < 7) for (const o of [-1.05, 1.05]) sticker(F, 'dark', len / 2 + o - 0.18, len / 2 + o + 0.18, y0 + 0.03, y0 + 0.13, [1, 1, 1, 0.92]);   // fork pockets
    }
    const doorI = (lo + (mirrored ? 3 : 1)) % 4, backI = (doorI + 2) % 4;
    corrSide(S[backI].F, wid, (s) => s / 12.2);
    {                                                                         // door end: two leaves, locking bars, placard, stencils
      const F = S[doorI].F, dd = 0.055, mid = wid / 2, ya = y0 + rb, yb = y1 - rt, base = mul(hex(Lv.base), 1.7), lowc = mul(base, 0.7);
      frame(F, wid, (s) => s / 12.2, dd + 0.012);
      panel(m, F, mid - 0.012, mid + 0.012, ya, yb, dd + 0.012, [0.01, PLAIN_V[0], 0.012, PLAIN_V[1]], [0.05, 0.05, 0.05]);
      for (let leaf = 0; leaf < 2; leaf++) {
        const sa = leaf ? mid + 0.006 : pw, sb = leaf ? wid - pw : mid - 0.006, u0 = 0.1 + 0.37 * leaf + 0.11 * k;
        quad(m, F.pt(sa, ya, dd), F.pt(sb, ya, dd), F.pt(sb, yb, dd), F.pt(sa, yb, dd), [u0, PLAIN_V[0], u0 + (sb - sa) / 8, PLAIN_V[1]], [lowc, lowc, base, base]);
        for (const f of [0.3, 0.76]) {
          const s = sa + (sb - sa) * f, hs = leaf ? -1 : 1;
          tube(B.steel, F.pt(s, y0 + 0.05, dd - 0.026), F.pt(s, y1 - 0.03, dd - 0.026), 0.017, 0.017, 6, C.galv);
          beam(B.steel, F.pt(s, y0 + 1.16, dd - 0.034), F.pt(s + hs * 0.3, y0 + 1.1, dd - 0.034), 0.034, 0.012, C.galv);
          sticker(F, 'plate', s - 0.055, s + 0.055, y0 + 0.03, y0 + 0.14, [0.75, 0.76, 0.78, 1]);
          sticker(F, 'plate', s - 0.055, s + 0.055, y1 - 0.11, y1 - 0.005, [0.75, 0.76, 0.78, 1]);
          sticker(F, 'plate', s + hs * 0.25 - 0.045, s + hs * 0.25 + 0.045, y0 + 1.05, y0 + 1.16, [0.7, 0.7, 0.72, 1], dd);
        }
        for (const hy of [0.25, 0.9, 1.55, 2.15]) {                           // hinges on the outer edge
          const hsx = leaf ? wid - pw : pw;
          sticker(F, 'plate', hsx - 0.05, hsx + 0.05, y0 + hy, y0 + hy + 0.13, [0.6, 0.6, 0.62, 1]);
        }
      }
      stencil(F, Lv.id, mid + 0.14, y1 - 0.4, 0.082, ink, dd);
      stencil(F, '45G1', mid + 0.14, y1 - 0.52, 0.07, ink, dd);
      sticker(F, 'plac', mid + 0.36, mid + 0.36 + 0.5, y0 + 1.32, y0 + 1.32 + 0.44, [1, 1, 1, 0.9], dd);
      stencil(F, 'B' + String(11 + b.id + k).padStart(2, '0'), pw + 0.2, y0 + 1.62, 0.3, [...hex(Lv.ink), 0.78], dd);
    }
    if (k === units - 1) {                                                    // roof
      const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2, U = len / 12.2, rc = mul(hex(Lv.base), 1.5);
      const uv = lo === 0 ? [0, ROOF_V[0], U, ROOF_V[0], U, ROOF_V[1], 0, ROOF_V[1]] : [0, ROOF_V[0], 0, ROOF_V[1], U, ROOF_V[1], U, ROOF_V[0]];
      quad(m, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], uv, rc);
    }
  }
}

function buildBarrier(b, rng) {
  const alongX = b.w >= b.d, L = alongX ? b.w : b.d, H = b.h, k = Math.min(b.w, b.d) / 0.6, n = Math.max(1, Math.round(L / 2)), ul = L / n, m = B.conc;
  const P = [[0.3 * k, 0], [0.3 * k, 0.09], [0.215 * k, 0.33], [0.165 * k, H - 0.035], [0.14 * k, H]], TS = 2.56;
  place(b.x, 0, b.z, alongX ? 0 : 90);
  for (let i = 0; i < n; i++) {
    const xa = -L / 2 + i * ul + (i ? 0.015 : 0), xb = -L / 2 + (i + 1) * ul - (i < n - 1 ? 0.015 : 0), tone = 0.9 + rng() * 0.16, uo = rng() * 3;
    const colAt = (y) => mul(C.conc, tone * (0.62 + 0.38 * Math.min(1, y / 0.5)));
    for (let j = 0; j < 4; j++) {
      const [ta, ya] = P[j], [tb, yb] = P[j + 1], ca = colAt(ya), cb = colAt(yb), va = ya / TS, vb = va + Math.hypot(yb - ya, tb - ta) / TS;
      quad(m, [xa, ya, ta], [xb, ya, ta], [xb, yb, tb], [xa, yb, tb], [uo + xa / TS, va, uo + xb / TS, vb], [ca, ca, cb, cb]);
      quad(m, [xb, ya, -ta], [xa, ya, -ta], [xa, yb, -tb], [xb, yb, -tb], [uo + xa / TS + 0.5, va, uo + xb / TS + 0.5, vb], [ca, ca, cb, cb]);
      quad(m, [xb, ya, ta], [xb, ya, -ta], [xb, yb, -tb], [xb, yb, tb], [0.2, va, 0.2 + 0.6 / TS, vb], [ca, ca, cb, cb]);
      quad(m, [xa, ya, -ta], [xa, ya, ta], [xa, yb, tb], [xa, yb, -tb], [0.6, va, 0.6 + 0.6 / TS, vb], [ca, ca, cb, cb]);
    }
    quad(m, [xa, H, P[4][0]], [xb, H, P[4][0]], [xb, H, -P[4][0]], [xa, H, -P[4][0]], [uo + xa / TS, 0.7, uo + xb / TS, 0.7 + 0.28 / TS], colAt(H));
    const end = i === 0 || i === n - 1;
    for (const sg of [1, -1]) {
      const at = (x, y, off) => { const f = (y - P[2][1]) / (P[3][1] - P[2][1]), t = P[2][0] + (P[3][0] - P[2][0]) * f + off; return [x, y, sg * t]; };
      const put = (cell, x0, x1, ya, yb, col) => {
        const a = at(x0, ya, 0.004), bb = at(x1, ya, 0.004), c = at(x1, yb, 0.004), d = at(x0, yb, 0.004);
        if (sg > 0) quad(B.label, a, bb, c, d, A.cells[cell], col); else quad(B.label, bb, a, d, c, A.cells[cell], col);
      };
      if (end && n > 1 || n === 1) {                                         // hazard chevrons on the end units only
        const half = (xb - xa - 0.24) / 2;
        put('chev', xa + 0.12, xa + 0.12 + half, 0.5, 0.78, [1, 1, 1, 0.92]); put('chev', xa + 0.12 + half, xb - 0.12, 0.5, 0.78, [1, 1, 1, 0.92]);
      } else {
        const id = 'JB-' + String(((b.id * 7 + i * 3) % 89) + 10), gh = 0.17, w = id.length * gh * 0.64, x0 = (xa + xb) / 2 - (sg > 0 ? w / 2 : -w / 2);
        const f0 = at(x0, 0.56, 0.004), f1 = at(x0, 0.56 + gh, 0.004), ul2 = Math.hypot(f1[1] - f0[1], f1[2] - f0[2]);
        label(B.label, id, f0, [sg, 0, 0], [0, (f1[1] - f0[1]) / ul2, (f1[2] - f0[2]) / ul2], gh, [...hex(0x25272b), 0.6]);
      }
      for (let d = 0; d < 2; d++) {                                          // runs of grime below the top edge
        if (rng() < 0.3) continue;
        const x0 = xa + 0.1 + rng() * (xb - xa - 0.5), w = 0.12 + rng() * 0.2, len = 0.25 + rng() * 0.42;
        put(rng() < 0.2 ? 'rust' : 'drip', x0, x0 + w, H - 0.04 - len, H - 0.04, [1, 1, 1, 0.3 + rng() * 0.34]);
      }
      for (const o of [-0.55, 0.55]) {                                       // drain slots in the toe
        const xm = (xa + xb) / 2 + o, a = [xm - 0.16, 0.006, sg * (P[0][0] + 0.004)], bb = [xm + 0.16, 0.006, sg * (P[0][0] + 0.004)];
        const c = [xm + 0.16, 0.072, sg * (P[0][0] + 0.004)], d = [xm - 0.16, 0.072, sg * (P[0][0] + 0.004)];
        if (sg > 0) quad(B.label, a, bb, c, d, A.cells.dark, [1, 1, 1, 0.9]); else quad(B.label, bb, a, d, c, A.cells.dark, [1, 1, 1, 0.9]);
      }
    }
  }
  place();
}

/** One filled sandbag: a slumped pillow with rounded ends, in the current placement. Only facets qa..qb of the
 *  eight round its length are built (hidden ones are skipped); capA / capB close the two ends. */
function bag(m, cx, cy, cz, len, wid, hgt, yaw, col, qa, qb, capA, capB) {
  const cs = Math.cos(yaw), sn = Math.sin(yaw), RT = [-0.975, -0.74, 0.74, 0.975], RS = [0.72, 1, 1, 0.72], base = m.count, nq = qb - qa + 1;
  const put = (lx, ly, lz, nx, ny, nz, u, v, c) => vert(m, cx + lx * cs - lz * sn, cy + ly, cz + lx * sn + lz * cs, nx * cs - nz * sn, ny, nx * sn + nz * cs, u, v, c);
  for (let r = 0; r < 4; r++) {
    const lx = RT[r] * len / 2, sc = RS[r], endN = r === 0 ? -0.85 : r === 3 ? 0.85 : 0;
    for (let q = qa; q <= qb; q++) {
      const th = (q + 0.5) * 0.7854, c = Math.cos(th), s = Math.sin(th);
      const pz = Math.sign(c) * Math.pow(Math.abs(c), 0.5) * wid / 2 * sc, py = Math.sign(s) * Math.pow(Math.abs(s), 0.5) * hgt / 2 * (0.4 + 0.6 * sc);
      let nz = Math.sign(c) * Math.pow(Math.abs(c), 1.5) / wid, ny = Math.sign(s) * Math.pow(Math.abs(s), 1.5) / hgt, nx = endN * Math.hypot(nz, ny);
      const nl = 1 / Math.hypot(nx, ny, nz); nx *= nl; ny *= nl; nz *= nl;
      const shade = (0.6 + 0.4 * Math.min(1, py / hgt + 0.72)) * (r === 0 || r === 3 ? 0.78 : 1);   // creases read darker
      put(lx, py, pz, nx, ny, nz, q / 4, lx / 0.42, mul(col, shade));
    }
  }
  for (let r = 0; r < 3; r++) for (let q = 0; q < nq - 1; q++) { const i = base + r * nq + q; m.i.push(i, i + nq, i + nq + 1, i, i + nq + 1, i + 1); }
  for (const e of [0, 1]) {
    if (!(e ? capB : capA)) continue;
    const cidx = put((e ? 1 : -1) * len / 2, 0, 0, e ? 1 : -1, 0, 0, 0.5, e ? len / 0.84 : -len / 0.84, mul(col, 0.7)), ring = base + (e ? 3 * nq : 0);
    for (let q = 0; q < nq - 1; q++) { if (e) m.i.push(cidx, ring + q + 1, ring + q); else m.i.push(cidx, ring + q, ring + q + 1); }
  }
}
function buildSandbags(b, rng) {
  const alongX = b.w >= b.d, L = alongX ? b.w : b.d, D = alongX ? b.d : b.w, courses = Math.max(1, Math.round(b.h / 0.145)), ch = b.h / courses;
  const n = Math.max(1, Math.round(L / 0.62)), bl = L / n, rows = Math.max(2, Math.round(D / 0.31)), rw = D / rows;
  place(b.x, 0, b.z, alongX ? 0 : 90);
  for (let c = 0; c < courses; c++) {
    const top = c === courses - 1, damp = 0.66 + 0.34 * Math.min(1, c / 3.2), odd = c % 2 === 1, cnt = odd ? n + 1 : n;
    for (let ri = 0; ri < rows; ri++) {
      const outerP = ri === rows - 1, outerN = ri === 0;
      const zr = -D / 2 + (ri + 0.5) * rw;
      for (let i = 0; i < cnt; i++) {
        const endBag = i === 0 || i === cnt - 1, full = top || endBag;
        if (!full && !outerP && !outerN) continue;                            // the core of the wall is never seen
        const qa = full ? 0 : outerP ? 6 : 1, qb = full ? 8 : outerP ? 10 : 5;
        let x0 = -L / 2 + (odd ? i - 0.5 : i) * bl, x1 = x0 + bl; x0 = Math.max(x0, -L / 2); x1 = Math.min(x1, L / 2);
        const tone = damp * (0.8 + rng() * 0.3), col = [C.bag[0] * tone, C.bag[1] * tone * (0.97 + rng() * 0.05), C.bag[2] * tone * (0.88 + rng() * 0.16)];
        const squash = 1.16 + rng() * 0.1, drop = top ? rng() * 0.008 : 0;
        bag(B.bag, (x0 + x1) / 2 + (rng() - 0.5) * 0.014, (c + 0.5) * ch - 0.004 - drop, zr + (rng() - 0.5) * 0.012, (x1 - x0) * 1.03, rw * 1.05, ch * squash, (rng() - 0.5) * 0.06, col, qa, qb, i === 0, i === cnt - 1);
      }
    }
  }
  place();
}

const CRATE_TEXT = ['PT-2 CELLS', 'VISOR SPARES', 'TAG VESTS', 'BEACON KIT', 'DRONE PARTS', 'RANGE STORES', 'LENS KIT', 'FIELD RADIO'];
function buildCrate(b, rng) {
  const S = sides(b), h = b.h, bw = 0.085, ins = 0.022, m = B.wood, R0 = WOOD.boards, pu = (R0[2] - R0[0]) / 2.4, tone = 0.62 + rng() * 0.2, col = [tone, tone * 0.99, tone * 0.97];
  const dk = mul(col, 0.74), strip = () => WOOD.plank(Math.floor(rng() * 6));
  const cut = (r, l) => [r[0], r[1], r[0] + (r[2] - r[0]) * Math.min(1, l / 2.4), r[3]];
  S.forEach(({ F, len }, i) => {
    const uo = R0[0] + rng() * Math.max(0, 2.4 - len) * pu, vo = R0[1] + rng() * Math.max(0, 2.4 - h) * pu, low = mul(col, 0.66);
    quad(m, F.pt(0, 0, ins), F.pt(len, 0, ins), F.pt(len, h, ins), F.pt(0, h, ins), [uo, vo, uo + len * pu, vo + h * pu], [low, low, col, col]);
    slab(m, F, 0, len, 0, bw, ins, cut(strip(), len), mul(dk, 0.8)); slab(m, F, 0, len, h - bw, h, ins, cut(strip(), len), dk);
    slab(m, F, 0, bw, bw, h - bw, ins, rotUV(cut(strip(), h)), dk); slab(m, F, len - bw, len, bw, h - bw, ins, rotUV(cut(strip(), h)), dk);
    if (i % 2 === 1) {                                                       // diagonal brace on two opposite faces
      const ax = bw, ay = bw, bx = len - bw, by = h - bw, dl = Math.hypot(bx - ax, by - ay), px = -(by - ay) / dl * bw / 2, py = (bx - ax) / dl * bw / 2, d = 0.006, r = cut(strip(), dl);
      const a = F.pt(ax - px, ay - py, d), bb = F.pt(bx - px, by - py, d), c = F.pt(bx + px, by + py, d), e = F.pt(ax + px, ay + py, d);
      quad(m, a, bb, c, e, r, dk);
      quad(m, a, bb, F.pt(bx - px, by - py, ins), F.pt(ax - px, ay - py, ins), r, mul(dk, 0.6), F.pt(len / 2, h / 2, ins));
      quad(m, e, c, F.pt(bx + px, by + py, ins), F.pt(ax + px, ay + py, ins), r, mul(dk, 0.75), F.pt(len / 2, h / 2, ins));
    } else {
      const t = CRATE_TEXT[(b.id * 3 + i) % CRATE_TEXT.length], gh = Math.min(0.13, (len - 2 * bw - 0.2) / (t.length * 0.64));
      stencil(F, t, bw + 0.1, h - bw - 0.12 - gh, gh, C.ink, ins);
      stencil(F, 'LOT ' + String(1040 + b.id * 37 + i * 11), bw + 0.1, h - bw - 0.2 - gh * 1.75, gh * 0.62, C.ink, ins);
      sticker(F, 'arrow', len - bw - 0.3, len - bw - 0.18, bw + 0.1, bw + 0.42, [...hex(0x17181b), 0.7], ins);
      sticker(F, 'arrow', len - bw - 0.16, len - bw - 0.04, bw + 0.1, bw + 0.42, [...hex(0x17181b), 0.7], ins);
    }
    for (const [sa, ya] of [[0, 0], [len - 0.13, 0], [0, h - 0.13], [len - 0.13, h - 0.13]]) sticker(F, 'plate', sa, sa + 0.13, ya, ya + 0.13, [0.62, 0.63, 0.66, 1]);
  });
  const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2, uo = R0[0], vo = R0[1];     // lid
  quad(m, [x0, h - ins, z1], [x1, h - ins, z1], [x1, h - ins, z0], [x0, h - ins, z0], [uo, vo, uo + b.w * pu, vo + b.d * pu], mul(col, 0.92));
  const lid = (xa, za, xb, zb, along) => { const r = cut(strip(), along ? xb - xa : zb - za); box(m, xa, h - ins, za, xb, h, zb, dk, { skip: 'y', rect: r }); };
  lid(x0, z0, x1, z0 + bw, 1); lid(x0, z1 - bw, x1, z1, 1); lid(x0, z0 + bw, x0 + bw, z1 - bw, 0); lid(x1 - bw, z0 + bw, x1, z1 - bw, 0);
  lid(b.x - bw / 2, z0 + bw, b.x + bw / 2, z1 - bw, 0);
}

function buildWall(b, rng) {
  const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2, cap = 0.07, tall = b.h > 2, S = sides(b);
  const tone = 0.92 + rng() * 0.12, col = [tone, tone, tone * 0.98];
  box(B.cinder, x0, 0, z0, x1, b.h - cap, z1, col, { s: 3.2, skip: 'Yy', grad: [0.6, 1] });
  box(B.conc, x0, b.h - cap, z0, x1, b.h, z1, mul(C.conc, 0.86), { s: 2.56, skip: 'y' });
  S.forEach(({ F, len }, i) => {
    if (len < 1) return;
    for (let k = 0; k < len * 0.9; k++) {                                     // rain streaks under the coping
      const s = 0.2 + rng() * (len - 0.5), w = 0.16 + rng() * 0.2, l = Math.min(b.h - cap - 0.1, 0.5 + rng() * 1.3);
      sticker(F, 'drip', s, s + w, b.h - cap - l, b.h - cap, [1, 1, 1, 0.3 + rng() * 0.3]);
    }
    if (tall) {
      stencil(F, 'SECTOR ' + (b.x < 0 ? 'W' : 'E') + (i < 2 ? '1' : '2'), len / 2, 1.86, 0.36, [...hex(0xe9e5d9), 0.66], 0, 0.5);
      panel(B.label, F, 0.5, len - 0.5, 1.02, 1.1, -0.004, A.cells.band, [...hex(0xe9e5d9), 0.5]);
      const ss = i < 2 ? 0.7 : len - 1.7;
      sticker(F, 'sign', ss, ss + 1.0, 2.05, 2.62, [1, 1, 1, 0.95]);
    } else {
      stencil(F, 'C' + (b.id % 4 + 1), 0.3, b.h - cap - 0.42, 0.26, [...hex(0xe9e5d9), 0.6]);
    }
  });
}

function buildPlywood(b, rng) {
  const S = sides(b), lo = b.w >= b.d ? 0 : 1, len = S[lo].len, thick = S[lo + 1].len, h = b.h, m = B.wood, sheet = 0.02, mirrored = b.id & 1;
  const front = S[mirrored ? (lo + 0) % 4 : (lo + 2) % 4].F, back = S[mirrored ? (lo + 2) % 4 : (lo + 0) % 4].F, n = Math.max(1, Math.round(len / 1.4)), sw = len / n;
  const tim = (i) => WOOD.plank(6 + (i % 2)), col = [0.9, 0.9, 0.9];
  for (let i = 0; i < n; i++) {
    const tone = 0.9 + rng() * 0.14;
    slab(m, front, i * sw + 0.004, (i + 1) * sw - 0.004, 0, h, sheet, WOOD.panel(i % 3), [tone, tone, tone * 0.97]);
    const j = n - 1 - i;                                                     // the same sheet seen from behind
    panel(m, back, j * sw, (j + 1) * sw, 0, h, thick - sheet, WOOD.panel(3), [tone * 0.62, tone * 0.6, tone * 0.56]);
  }
  const depth = thick - sheet;
  for (let i = 0; i <= n; i++) { const s = i === 0 ? 0 : i === n ? len - 0.075 : i * sw - 0.0375; slab(m, back, s, s + 0.075, 0, h, depth, rotUV(tim(i)), col); }
  for (const [ya, yb] of [[0, 0.075], [h - 0.075, h], [h * 0.5 - 0.037, h * 0.5 + 0.038]]) slab(m, back, 0.075, len - 0.075, ya, yb, depth - 0.002, tim(1), mul(col, 0.92), 0.002);
  for (let i = 0; i < n; i++) for (const yy of [0.5, h - 0.45]) sticker(back, 'plate', i * sw + sw / 2 - 0.05, i * sw + sw / 2 + 0.05, yy, yy + 0.1, [0.5, 0.5, 0.52, 1], depth);
}

/** Floodlight head: housing, lens and (optionally) a lamp entry with cone and flare. */
function floodHead(pos, tx, tz, r, power, o) {
  o = o || {};
  let fx = tx - pos[0], fy = -pos[1], fz = tz - pos[2]; const fl = Math.hypot(fx, fy, fz); fx /= fl; fy /= fl; fz /= fl;
  const [sd, up] = basis(fx, fy, fz), f = [fx, fy, fz], sz = o.size || 1, hw = 0.2 * sz, hh = 0.15 * sz, hd = 0.11 * sz;
  const c = [pos[0] - fx * hd, pos[1] - fy * hd, pos[2] - fz * hd];
  obox(B.paint, c, sd, up, f, hw, hh, hd, C.dark);
  const lc = [pos[0] + fx * 0.006, pos[1] + fy * 0.006, pos[2] + fz * 0.006], P = (a, bb) => [lc[0] + sd[0] * a * hw * 0.86 + up[0] * bb * hh * 0.82, lc[1] + sd[1] * a * hw * 0.86 + up[1] * bb * hh * 0.82, lc[2] + sd[2] * a * hw * 0.86 + up[2] * bb * hh * 0.82];
  quad(B.glow, P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), [0, 0, 1, 1], o.lens || C.lens, c);
  if (power > 0) addLamp(pos[0], pos[1], pos[2], tx, tz, r, power, o);
  return c;
}

function buildTower(b) {
  const S = sides(b), x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2, mirrored = b.id & 1;
  const foot = 0.2, deckY = 3.4, deckT = 0.1, leg = 0.14, clad = 0.11, cabY = deckY + deckT, cabTop = b.h - 0.2, roofT = 0.12, oh = 0.4;
  const pm = B.paint, fc = C.frame, mt = (a, bb) => [a / 0.8, 0, bb / 0.8, 0.3];
  box(B.conc, x0, 0, z0, x1, foot, z1, mul(C.conc, 0.9), { s: 2.56, skip: 'y', grad: [0.68, 1] });
  const girts = [foot, 1.26, 2.32, deckY - 0.1];
  S.forEach(({ F, len }, i) => {
    for (const [sa, sb] of [[0, leg], [len - leg, len]]) panel(pm, F, sa, sb, foot, deckY, 0, mt(sa, sb), [mul(fc, 0.7), mul(fc, 0.7), fc, fc]);
    quad(pm, F.pt(leg, foot, 0), F.pt(leg, deckY, 0), F.pt(leg, deckY, clad), F.pt(leg, foot, clad), mt(0, 0.1), mul(fc, 0.6), F.pt(leg - 1, 1, 0.05));
    quad(pm, F.pt(len - leg, foot, 0), F.pt(len - leg, deckY, 0), F.pt(len - leg, deckY, clad), F.pt(len - leg, foot, clad), mt(0, 0.1), mul(fc, 0.6), F.pt(len - leg + 1, 1, 0.05));
    for (const gy of girts) slab(pm, F, leg, len - leg, gy, gy + 0.1, 0.05, mt(leg, len - leg), fc);
    for (let g = 0; g < 3; g++) {                                            // X bracing in every bay
      const ya = girts[g] + 0.1, yb = girts[g + 1], sa = leg, sb = len - leg, dl = Math.hypot(sb - sa, yb - ya), px = -(yb - ya) / dl * 0.035, py = (sb - sa) / dl * 0.035;
      for (const flip of [0, 1]) {
        const s0 = flip ? sb : sa, s1 = flip ? sa : sb, qx = flip ? -px : px, d = 0.02 + flip * 0.012;
        quad(pm, F.pt(s0 - qx, ya - py, d), F.pt(s1 - qx, yb - py, d), F.pt(s1 + qx, yb + py, d), F.pt(s0 + qx, ya + py, d), mt(0, dl), mul(fc, 0.92), F.pt(len / 2, 1, 1));
      }
      panel(pm, F, len / 2 - 0.09, len / 2 + 0.09, (ya + yb) / 2 - 0.09, (ya + yb) / 2 + 0.09, 0.012, mt(0, 0.2), fc);
    }
    corr(B.cont, inset(F, clad), leg, len - leg, foot, deckY, 0.028, (s) => 0.3 + i * 0.13 + s / 8, (y) => PLAIN_V[0] + (PLAIN_V[1] - PLAIN_V[0]) * (y - foot) / (deckY - foot), mul(C.clad, 1.25), 0.2);
    // cabin: sheet below, window band, fascia
    const wy0 = cabY + 0.82, wy1 = cabTop - 0.3, cabc = mul(C.clad, 1.5);
    panel(B.cont, F, 0, len, cabY, wy0, 0, [0.2 + i * 0.2, PLAIN_V[0], 0.2 + i * 0.2 + len / 8, PLAIN_V[1]], [mul(cabc, 0.8), mul(cabc, 0.8), cabc, cabc]);
    panel(pm, F, 0, len, wy1, cabTop, 0, mt(0, len), fc);
    for (const [sa, sb] of [[0, 0.1], [len - 0.1, len], [len / 2 - 0.03, len / 2 + 0.03]]) panel(pm, F, sa, sb, wy0, wy1, 0, mt(sa, sb), fc);
    const warm = (i + (mirrored ? 2 : 0)) % 4 === 0, g0 = warm ? [0.34, 0.17, 0.05] : [0.05, 0.13, 0.16], g1 = warm ? [0.08, 0.035, 0.012] : [0.014, 0.03, 0.045];
    for (const [sa, sb] of [[0.1, len / 2 - 0.03], [len / 2 + 0.03, len - 0.1]]) panel(B.glow, F, sa, sb, wy0, wy1, 0.03, [0, 0, 1, 1], [g0, g0, g1, g1]);
    panel(pm, F, 0.1, len - 0.1, (wy0 + wy1) / 2 - 0.02, (wy0 + wy1) / 2 + 0.02, 0.01, mt(0, len), fc);
    reveal(pm, F, 0.1, len - 0.1, wy0, wy1, 0, 0.03, mt(0, 0.1), mul(fc, 0.5));
    if (i === (mirrored ? 2 : 0)) {                                          // access door in the cladding
      const ds = len / 2 - 0.44;
      panel(pm, F, ds, ds + 0.88, foot, foot + 2.02, clad - 0.03, mt(0, 0.88), [mul(C.steel, 0.5), mul(C.steel, 0.5), mul(C.steel, 0.72), mul(C.steel, 0.72)]);
      reveal(pm, F, ds, ds + 0.88, foot, foot + 2.02, clad - 0.03, clad + 0.03, mt(0, 0.1), mul(fc, 0.5));
      sticker(F, 'plate', ds + 0.7, ds + 0.8, foot + 0.98, foot + 1.1, [0.8, 0.8, 0.82, 1], clad - 0.03);
      stencil(F, 'TOWER ' + (mirrored ? '2' : '1'), len / 2, cabY + 0.3, 0.26, [...hex(0xe9e5d9), 0.8], 0, 0.5);
      stencil(F, 'NO ENTRY', len / 2, foot + 1.5, 0.1, [...hex(0xe9e5d9), 0.75], clad - 0.03, 0.5);
    }
    if (i === (mirrored ? 3 : 1)) {                                          // ladder up to the deck
      const ls = len / 2 - 0.23, top = deckY + deckT + 1.0;
      for (const s of [ls, ls + 0.46]) beam(B.steel, F.pt(s, foot, -0.02), F.pt(s, top, -0.02), 0.04, 0.03, C.galv);
      for (let y = foot + 0.3; y < top - 0.1; y += 0.3) beam(B.steel, F.pt(ls, y, -0.02), F.pt(ls + 0.46, y, -0.02), 0.025, 0.025, C.galv);
    }
  });
  // deck with railing, knee braces under the overhang
  box(pm, x0 - oh, deckY, z0 - oh, x1 + oh, deckY + deckT, z1 + oh, mul(fc, 0.8), { s: 0.8 });
  for (const [cx, cz] of [[x0, z0], [x1, z0], [x1, z1], [x0, z1]]) {
    const ox = cx < b.x ? -1 : 1, oz = cz < b.z ? -1 : 1;
    beam(pm, [cx, deckY - 0.55, cz], [cx + ox * oh * 0.95, deckY, cz + oz * oh * 0.95], 0.06, 0.06, fc);
  }
  const rx0 = x0 - oh + 0.04, rx1 = x1 + oh - 0.04, rz0 = z0 - oh + 0.04, rz1 = z1 + oh - 0.04, ry = deckY + deckT, ring = [[rx0, rz0], [rx1, rz0], [rx1, rz1], [rx0, rz1]];
  for (let k = 0; k < 4; k++) {
    const [ax, az] = ring[k], [bx, bz] = ring[(k + 1) % 4];
    for (const t of [0, 0.5]) tube(B.steel, [ax + (bx - ax) * t, ry, az + (bz - az) * t], [ax + (bx - ax) * t, ry + 1.05, az + (bz - az) * t], 0.022, 0.022, 5, C.galv);
    for (const hy of [0.55, 1.05]) tube(B.steel, [ax, ry + hy, az], [bx, ry + hy, bz], 0.02, 0.02, 5, C.galv);
    box(pm, Math.min(ax, bx) - 0.012, ry, Math.min(az, bz) - 0.012, Math.max(ax, bx) + 0.012, ry + 0.12, Math.max(az, bz) + 0.012, mul(fc, 0.7), { s: 0.8, skip: 'y' });   // kick plate
  }
  // roof, mast and beacon
  box(pm, x0 - 0.28, cabTop, z0 - 0.28, x1 + 0.28, cabTop + roofT, z1 + 0.28, mul(fc, 0.7), { s: 0.8 });
  const mx = b.x + (mirrored ? -0.7 : 0.7), mz = b.z + (mirrored ? -0.7 : 0.7), mTop = cabTop + roofT + 2.5;
  tube(B.steel, [mx, cabTop + roofT, mz], [mx, mTop, mz], 0.035, 0.02, 6, C.galv);
  for (const hy of [0.9, 1.5]) beam(B.steel, [mx - 0.32, cabTop + roofT + hy, mz], [mx + 0.32, cabTop + roofT + hy, mz], 0.02, 0.02, C.galv);
  box(B.glow, mx - 0.045, mTop, mz - 0.045, mx + 0.045, mTop + 0.1, mz + 0.045, [3.2, 0.22, 0.14]);
  A.flares.push({ x: mx, y: mTop + 0.05, z: mz, size: 0.62, col: [1, 0.1, 0.06], blink: 2.4, phase: mirrored ? 0.5 : 0 });
  // two floods on the roof edge, aimed into the yard
  const sx = mirrored ? -1 : 1, hy = cabTop + roofT + 0.34;
  const fl = [[b.x + sx * 1.3, hy, b.z + sx * 0.5, b.x + sx * 8.2, b.z + sx * 1.6], [b.x + sx * 0.4, hy, b.z + sx * 1.3, b.x + sx * 1.2, b.z + sx * 7.4]];
  for (const [px, py, pz, tx, tz] of fl) {
    const c = floodHead([px, py, pz], tx, tz, 4.8, 2.6, { flare: 1.25 });
    beam(B.steel, [c[0], cabTop + roofT, c[2]], [c[0], c[1] - 0.05, c[2]], 0.05, 0.05, C.galv);
  }
}

// ------------------------------------------------------------------ perimeter, masts, lights on the boxes ----
const TH = 0.5;                                           // perimeter wall thickness
function wallFaces() {
  return [
    { F: face(X0, Z0, 1, 0), len: YW, tag: 'N' }, { F: face(-X0, -Z0, -1, 0), len: YW, tag: 'S' },
    { F: face(X0, -Z0, 0, -1), len: YD, tag: 'W', team: 1 }, { F: face(-X0, Z0, 0, 1), len: YD, tag: 'E', team: 2 },
  ];
}
function wire(a, b, col) { B.wire.p.push(a[0], a[1], a[2], b[0], b[1], b[2]); B.wire.c.push(col[0], col[1], col[2], col[0], col[1], col[2]); }

function buildGate(F, s0, s1, team) {
  const H = ARENA.wallH, gh = 3.3, dd = 0.07, tc = TEAMC[team], tl = hex(tc), grey = hex(0x8b8f93);
  const paint = [tl[0] * 0.5 + grey[0] * 0.2, tl[1] * 0.5 + grey[1] * 0.2, tl[2] * 0.5 + grey[2] * 0.2], hi = mul(paint, 2.3), lo = mul(paint, 1.5);
  panel(B.conc, F, s0, s1, gh, H - 0.1, 0, [s0 / 2.56, gh / 2.56, s1 / 2.56, H / 2.56], mul(C.conc, 0.8));      // lintel
  reveal(B.conc, F, s0, s1, 0, gh, 0, dd + 0.03, [0, 0, 0.1, 0.1], mul(C.conc, 0.5));
  const G = inset(F, dd), fr = 0.14, mid = (s0 + s1) / 2, mt = [0, 0, 2, 0.3];
  for (const [a, bb, ya, yb] of [[s0, s1, 0, 0.32], [s0, s1, gh - fr, gh], [s0, s0 + fr, 0.32, gh - fr], [s1 - fr, s1, 0.32, gh - fr], [mid - fr / 2, mid + fr / 2, 0.32, gh - fr], [s0 + fr, s1 - fr, 1.72, 1.72 + fr]]) {
    panel(B.paint, G, a, bb, ya, yb, 0, mt, mul(C.dark, 1.2));
  }
  for (const [a, bb] of [[s0 + fr, mid - fr / 2], [mid + fr / 2, s1 - fr]]) for (const [ya, yb] of [[0.32, 1.72], [1.72 + fr, gh - fr]]) {
    corr(B.cont, inset(G, 0.02), a, bb, ya, yb, 0.03, (s) => 0.05 + s / 8, (y) => PLAIN_V[0] + (PLAIN_V[1] - PLAIN_V[0]) * (y / gh), ya > 1 ? hi : lo, 0.2);
  }
  for (let s = s0 + fr; s < s1 - fr - 0.01; s += (s1 - s0 - 2 * fr) / 6) sticker(G, 'chev', s, s + (s1 - s0 - 2 * fr) / 6, 0.04, 0.28, [1, 1, 1, 0.9]);
  const name = team === 1 ? 'EMBER' : 'FROST';
  stencil(G, name, mid, 2.2, 0.82, [...hex(0xf1ede2), 0.88], 0.02, 0.5);
  stencil(G, 'GATE ' + (team === 1 ? 'W' : 'E'), mid, 0.62, 0.34, [...hex(0xf1ede2), 0.7], 0.02, 0.5);
}

function buildPerimeter(rng) {
  const H = ARENA.wallH, rec = 0.1, pil = 0.22, cop = 0.1;
  for (const { F, len, tag, team } of wallFaces()) {
    const cuts = [];
    if (team) { for (let s = 0; s <= 16; s += 4) cuts.push(s); cuts.push(18, 26); for (let s = 28; s <= len; s += 4) cuts.push(s); }
    else for (let s = 0; s <= len; s += 4) cuts.push(s);
    for (let k = 0; k < cuts.length - 1; k++) {
      const a = cuts[k], bb = cuts[k + 1], gate = team && a === 18, pa = a + pil, pb = bb - pil;
      if (gate) { buildGate(F, pa, pb, team); continue; }
      const tone = 0.86 + rng() * 0.16, col = [tone, tone, tone * 0.98], lowc = mul(col, 0.5);
      quad(B.cinder, F.pt(pa, 0, rec), F.pt(pb, 0, rec), F.pt(pb, H - cop, rec), F.pt(pa, H - cop, rec), [a / 3.2, 0, a / 3.2 + (pb - pa) / 3.2, (H - cop) / 3.2], [lowc, lowc, col, col]);
      reveal(B.conc, F, pa, pb, -0.5, H - cop, 0, rec, [0, 0, 0.05, 1.4], mul(C.conc, 0.6));
      for (let d = 0; d < 2; d++) { const s = pa + 0.2 + rng() * (pb - pa - 0.7), w = 0.2 + rng() * 0.22, l = 0.7 + rng() * 1.7; sticker(F, rng() < 0.3 ? 'rust' : 'drip', s, s + w, H - cop - l, H - cop, [1, 1, 1, 0.32 + rng() * 0.3], rec); }
      if (k % 4 === 1 && !team) sticker(F, 'sign', (pa + pb) / 2 - 0.6, (pa + pb) / 2 + 0.6, 1.75, 2.44, [1, 1, 1, 0.9], rec);
    }
    for (let k = 0; k < cuts.length; k++) {                                  // pilasters, numbered
      const s = cuts[k], a = Math.max(0, s - pil), bb = Math.min(len, s + pil), pc = mul(C.conc, 0.84 + rng() * 0.1), pl = mul(pc, 0.55);
      quad(B.conc, F.pt(a, 0, 0), F.pt(bb, 0, 0), F.pt(bb, H - cop, 0), F.pt(a, H - cop, 0), [s * 0.37, 0, s * 0.37 + (bb - a) / 2.56, (H - cop) / 2.56], [pl, pl, pc, pc]);
      if (k > 0 && k < cuts.length - 1) stencil(F, tag + String(k).padStart(2, '0'), s, 2.5, 0.17, [...hex(0xe9e5d9), 0.6], 0, 0.5);
      // razor wire bracket leaning out over the top
      const base = F.pt(s, H, TH * 0.5), tip = F.pt(s, H + 0.62, TH + 0.22);
      beam(B.steel, base, tip, 0.045, 0.045, mul(C.galv, 0.8));
    }
    quad(B.conc, F.pt(-TH, H - cop, 0), F.pt(len + TH, H - cop, 0), F.pt(len + TH, H, 0), F.pt(-TH, H, 0), [0, 0, (len + 1) / 2.56, cop / 2.56], mul(C.conc, 0.92));   // coping
    quad(B.conc, F.pt(-TH, H, 0), F.pt(len + TH, H, 0), F.pt(len + TH, H, TH), F.pt(-TH, H, TH), [0, 0.3, (len + 1) / 2.56, 0.3 + TH / 2.56], mul(C.conc, 0.8), F.pt(len / 2, H - 1, TH / 2));
    quad(B.cinder, F.pt(-TH, 0, TH), F.pt(len + TH, 0, TH), F.pt(len + TH, H, TH), F.pt(-TH, H, TH), [0, 0, (len + 1) / 3.2, H / 3.2], [0.5, 0.5, 0.52], F.pt(len / 2, 2, 0));
    // razor wire: one coil and two tension wires on the brackets
    const cy = H + 0.44, cd = TH + 0.12, rad = 0.25, turns = Math.round((len + 1) / 0.42), seg = 9, wc = hex(0x6c7178);
    let prev = null;
    for (let i = 0; i <= turns * seg; i++) {
      const t = i / seg, s = -TH + t * (len + 2 * TH) / turns, an = t * 6.2832, p = F.pt(s, cy + Math.sin(an) * rad, cd + Math.cos(an) * rad);
      if (prev) { const k = 0.55 + 0.45 * Math.sin(an * 0.5 + s) * Math.sin(an * 0.5 + s); wire(prev, p, mul(wc, k)); }
      prev = p;
    }
    wire(F.pt(-TH, H + 0.62, TH + 0.22), F.pt(len + TH, H + 0.62, TH + 0.22), mul(wc, 0.7));
    wire(F.pt(-TH, H + 0.3, TH * 0.75), F.pt(len + TH, H + 0.3, TH * 0.75), mul(wc, 0.7));
  }
}

/** Street-light mast standing outside the wall with an arm reaching over it. */
function lampMast(F, s, r, power) {
  const base = F.pt(s, 0, TH + 0.55), top = F.pt(s, 8.6, TH + 0.55), head = F.pt(s, 9.0, -1.9), tgt = F.pt(s, 0, -6.6);
  box(B.conc, base[0] - 0.3, 0, base[2] - 0.3, base[0] + 0.3, 0.35, base[2] + 0.3, mul(C.conc, 0.8), { s: 2.56, skip: 'y' });
  tube(B.steel, base, top, 0.125, 0.075, 8, C.galv, { cols: [mul(C.galv, 0.55), C.galv] });
  tube(B.steel, top, [head[0], head[1] + 0.1, head[2]], 0.06, 0.045, 6, C.galv);
  floodHead(head, tgt[0], tgt[2], r, power, { size: 1.3, flare: 1.7 });
}
/** Work light on a short stand, bolted to the roof of a box. */
function roofFlood(x, y, z, tx, tz, r, power) {
  box(B.paint, x - 0.16, y, z - 0.16, x + 0.16, y + 0.05, z + 0.16, C.dark, { s: 0.8, skip: 'y' });
  const c = floodHead([x + (tx - x) * 0.03, y + 1.15, z + (tz - z) * 0.03], tx, tz, r, power, { flare: 1.3 });
  tube(B.steel, [x, y + 0.05, z], [x, c[1] - 0.04, z], 0.03, 0.025, 6, C.galv);
  beam(B.steel, [x, c[1] - 0.06, z], [c[0], c[1], c[2]], 0.04, 0.04, C.galv);
}
/** The tall floodlight bank beyond the north-west corner: the yard's key light. */
function buildStadiumMast() {
  const bx = X0 - 7.5, bz = Z0 - 6.5, H = 27, st = mul(C.steel, 0.5), legs = [[-1, -1], [1, -1], [1, 1], [-1, 1]], w0 = 1.5, w1 = 0.5;
  const at = (i, y) => { const w = w0 + (w1 - w0) * (y / H); return [bx + legs[i][0] * w, y, bz + legs[i][1] * w]; };
  box(B.conc, bx - 2, 0, bz - 2, bx + 2, 0.5, bz + 2, mul(C.conc, 0.7), { s: 2.56, skip: 'y' });
  for (let i = 0; i < 4; i++) beam(B.steel, at(i, 0.5), at(i, H), 0.16, 0.16, st);
  for (let k = 0; k < 7; k++) {
    const ya = 0.5 + k * (H - 0.5) / 7, yb = 0.5 + (k + 1) * (H - 0.5) / 7;
    for (let i = 0; i < 4; i++) { const j = (i + 1) % 4; beam(B.steel, at(i, ya), at(j, yb), 0.07, 0.07, st); beam(B.steel, at(i, yb), at(j, yb), 0.07, 0.07, st); }
  }
  // lamp frame tilted towards the yard
  let fx = -bx, fy = -H * 0.9, fz = -bz; const fl = Math.hypot(fx, fy, fz); fx /= fl; fy /= fl; fz /= fl;
  const [sd, up] = basis(fx, fy, fz), c = [bx + fx * 0.9, H + 0.6, bz + fz * 0.9], f = [fx, fy, fz];
  obox(B.paint, c, sd, up, f, 2.3, 1.5, 0.14, mul(C.dark, 0.8));
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
    const a = (i - 1.5) * 1.08, bb = (j - 1) * 0.92, lc = [c[0] + sd[0] * a + up[0] * bb + fx * 0.15, c[1] + sd[1] * a + up[1] * bb + fy * 0.15, c[2] + sd[2] * a + up[2] * bb + fz * 0.15];
    const P = (u, v) => [lc[0] + sd[0] * u * 0.42 + up[0] * v * 0.36, lc[1] + sd[1] * u * 0.42 + up[1] * v * 0.36, lc[2] + sd[2] * u * 0.42 + up[2] * v * 0.36];
    quad(B.glow, P(-1, -1), P(1, -1), P(1, 1), P(-1, 1), [0, 0, 1, 1], [9, 7.2, 4.6], c);
  }
  A.flares.push({ x: c[0] + fx * 0.3, y: c[1] + fy * 0.3, z: c[2] + fz * 0.3, size: 7.5, col: [1, 0.86, 0.62], aim: f, far: 1 });
  A.flares.push({ x: c[0] + fx * 0.3, y: c[1] + fy * 0.3, z: c[2] + fz * 0.3, size: 2.2, col: [1, 0.95, 0.85], aim: f, far: 1 });
}
function buildLights() {
  const W = wallFaces();
  for (const s of [20, 36, 52]) { lampMast(W[0].F, s, 6.8, 2.6); lampMast(W[1].F, s, 6.8, 2.6); }
  for (const s of [13, 29]) { lampMast(W[2].F, s, 6.6, 2.7); lampMast(W[3].F, s, 6.6, 2.7); }
  for (const sg of [1, -1]) {
    roofFlood(sg * -1.6, 2.6, sg * -4.2, sg * -0.7, sg * -0.2, 4.8, 2.2);            // centre containers light the middle
    roofFlood(sg * 17.95, 5.2, sg * -12.3, sg * 13.0, sg * -8.2, 5.2, 2.7);           // on the stacks, over the inner lanes
    roofFlood(sg * -16.5, 2.6, sg * 3.0, sg * -14.2, sg * -1.6, 4.6, 2.4);            // long container end, towards the middle lane
  }
  buildStadiumMast();
}

// ------------------------------------------------------------------ ground and paint ----
const GY = 0.012;
function gq(cell, cx, cz, w, l, deg, col, m) {
  const a = deg * DEG, ux = Math.sin(a), uz = -Math.cos(a), rx = Math.cos(a), rz = Math.sin(a), hw = w / 2, hl = l / 2;
  quad(m || B.decal, [cx - rx * hw - ux * hl, GY, cz - rz * hw - uz * hl], [cx + rx * hw - ux * hl, GY, cz + rz * hw - uz * hl],
    [cx + rx * hw + ux * hl, GY, cz + rz * hw + uz * hl], [cx - rx * hw + ux * hl, GY, cz - rz * hw + uz * hl], typeof cell === 'string' ? A.cells[cell] : cell, col);
}
function gline(x0, z0, x1, z1, w, col, dash = 0, gap = 0) {
  const len = Math.hypot(x1 - x0, z1 - z0), dx = (x1 - x0) / len, dz = (z1 - z0) / len, deg = Math.atan2(dz, dx) / DEG, step = dash || 2.4;
  for (let t = 0; t < len - 0.01; t += step + gap) { const l = Math.min(step, len - t); gq('line', x0 + dx * (t + l / 2), z0 + dz * (t + l / 2), l, w, deg, col); }
}
function gring(cx, cz, r, w, col, n = 40, skip = 0) {
  for (let i = 0; i < n; i++) {
    if (skip && i % skip === skip - 1) continue;
    const a = (i + 0.5) / n * 6.2832, l = 6.2832 * r / n * 1.02;
    gq('line', cx + Math.cos(a) * r, cz + Math.sin(a) * r, l, w, a / DEG + 90, col);
  }
}
/** Stencil text on the ground, upright for someone looking along heading `deg`. */
function gtext(str, cx, cz, h, deg, col, align = 0.5) {
  const a = deg * DEG, u = [Math.sin(a), 0, -Math.cos(a)], r = [Math.cos(a), 0, Math.sin(a)];
  label(B.decal, str, [cx - u[0] * h / 2, GY + 0.002, cz - u[2] * h / 2], r, u, h, col, align);
}
function grect(x0, z0, x1, z1, w, col, dash = 0, gap = 0) {
  gline(x0, z0, x1, z0, w, col, dash, gap); gline(x1, z0, x1, z1, w, col, dash, gap); gline(x1, z1, x0, z1, w, col, dash, gap); gline(x0, z1, x0, z0, w, col, dash, gap);
}
const inBox = (x, z, grow) => ARENA.boxes.some((b) => Math.abs(x - b.x) < b.w / 2 + grow && Math.abs(z - b.z) < b.d / 2 + grow);

function buildGround(rng) {
  const g = B.ground, s = 8, tn = (x, z) => 0.86 + 0.26 * (0.5 + 0.5 * Math.sin(x * 0.173 + Math.sin(z * 0.121) * 2.1) * Math.cos(z * 0.157 + Math.sin(x * 0.09) * 1.7));
  const cv = (x, z) => { const t = tn(x, z); return [t, t, t]; };
  for (let x = X0; x < -X0; x += 4) for (let z = Z0; z < -Z0; z += 4) {
    quad(g, [x, 0, z + 4], [x + 4, 0, z + 4], [x + 4, 0, z], [x, 0, z], [x / s, -(z + 4) / s, (x + 4) / s, -z / s], [cv(x, z + 4), cv(x + 4, z + 4), cv(x + 4, z), cv(x, z)]);
  }
  const far = 260, ring = [[X0, Z0, -X0, Z0, -far, -far, far, -far], [-X0, Z0, -X0, -Z0, far, -far, far, far], [-X0, -Z0, X0, -Z0, far, far, -far, far], [X0, -Z0, X0, Z0, -far, far, -far, -far]];
  for (const [ax, az, bx, bz, cx, cz, dx, dz] of ring) {                       // apron outside the wall, out into the haze
    const uv = (x, z) => [x / s, -z / s], q = [[bx, 0, bz], [ax, 0, az], [cx, 0, cz], [dx, 0, dz]];
    quad(g, q[0], q[1], q[2], q[3], [...uv(bx, bz), ...uv(ax, az), ...uv(cx, cz), ...uv(dx, dz)], [[0.6, 0.6, 0.62], [0.6, 0.6, 0.62], [0.5, 0.5, 0.52], [0.5, 0.5, 0.52]], [0, -5, 0]);
  }
  const W = [...hex(0xe6e2d6), 0.6], Wf = [...hex(0xe6e2d6), 0.42], Y = [...hex(0xd9a50f), 0.66];
  // broad stains first (they sit under the paint)
  for (let i = 0; i < 14; i++) gq(i % 2 ? 'oil1' : 'oil2', (rng() - 0.5) * 58, (rng() - 0.5) * 38, 7 + rng() * 8, 6 + rng() * 7, rng() * 360, [1, 1, 1, 0.14 + rng() * 0.12]);
  for (let i = 0; i < 11; i++) gq(i % 2 ? 'patch1' : 'patch2', (rng() - 0.5) * 56, (rng() - 0.5) * 38, 2.4 + rng() * 3.4, 2 + rng() * 2.6, Math.round(rng() * 2) * 90 + (rng() - 0.5) * 8, [1, 1, 1, 0.5 + rng() * 0.25]);
  for (let i = 0; i < 30; i++) gq(i % 2 ? 'crack1' : 'crack2', (rng() - 0.5) * 60, (rng() - 0.5) * 40, 2.4 + rng() * 3.6, 0.4 + rng() * 0.3, rng() * 360, [1, 1, 1, 0.75]);
  for (let i = 0; i < 9; i++) { const z = [-18.8, 0.3, 18.8][i % 3] + (rng() - 0.5) * 1.6; gq('tyre', (rng() - 0.5) * 50, z, 5 + rng() * 4, 0.8, (rng() - 0.5) * 14, [1, 1, 1, 0.3 + rng() * 0.25]); }
  // lanes, halfway line, zone rings
  for (const z of [-2.7, 2.7]) gline(-27.6, z, 27.6, z, 0.12, Wf, 3, 3);
  for (const z of [-16.6, 16.6]) gline(-27.6, z, 27.6, z, 0.12, Wf, 3, 3);
  gline(0, Z0 + 1.1, 0, -Z0 - 1.1, 0.16, W);
  grect(X0 + 1.1, Z0 + 1.1, -X0 - 1.1, -Z0 - 1.1, 0.12, [...hex(0xd9a50f), 0.5]);
  ARENA.zones.forEach((zn, i) => {
    gring(zn.x, zn.z, 5, 0.16, W, 44, i ? 4 : 0);
    gq('disc', zn.x, zn.z, 0.5, 0.5, 0, W);
    gtext('ZONE ' + 'ABC'[i], zn.x + (i === 1 ? 0 : 0), zn.z + (i === 2 ? -3.7 : 3.7), 0.7, i === 2 ? 270 : 90, Wf);
  });
  for (const [x, z, deg] of [[-24.6, 1.0, 90], [24.6, -1.0, 270], [-13, -18.7, 90], [-1.5, -18.7, 90], [13, 18.7, 270], [1.5, 18.7, 270], [-27, -11.3, 0], [27, 11.3, 180]]) gq('arrow', x, z, 0.7, 2.1, deg, Wf);
  // team spawn boxes
  for (const team of [1, 2]) {
    const tc = [...hex(TEAMC[team]), 0.8], tf = [...hex(TEAMC[team]), 0.62], sg = team === 1 ? -1 : 1, deg = team === 1 ? 90 : 270;
    ARENA.spawns[team].forEach((sp, i) => {
      grect(sp.x - 1.2, sp.z - 1.2, sp.x + 1.2, sp.z + 1.2, 0.14, tc);
      gtext(String(i + 1), sp.x + sg * 0.1, sp.z, 1.05, deg, tf);
      gq('arrow', sp.x - sg * 2.35, sp.z, 0.6, 1.4, deg, tf);
    });
    gline(sg * 27.4, -17.4, sg * 27.4, 17.4, 0.16, tf);
    for (let z = -3.6; z <= 3.61; z += 0.9) gq('hatch', sg * 31.45, z, 0.9, 0.9, 0, Y);
    gtext(team === 1 ? 'EMBER' : 'FROST', sg * 26.2, 11.2, 1.2, deg, tf);
    gtext(team === 1 ? 'EMBER' : 'FROST', sg * 26.2, -11.2, 1.2, deg, tf);
  }
  // bay outlines and numbers round every container
  for (const b of ARENA.boxes) {
    if (b.kind !== 'container') continue;
    const m = 0.32, x0 = b.x - b.w / 2 - m, x1 = b.x + b.w / 2 + m, z0 = b.z - b.d / 2 - m, z1 = b.z + b.d / 2 + m, lo = b.w >= b.d;
    grect(x0, z0, x1, z1, 0.1, Wf);
    const id = 'B' + String(11 + b.id).padStart(2, '0'), mirrored = b.id & 1, dir = mirrored ? -1 : 1;
    if (lo) gtext(id, b.x + dir * (b.w / 2 + 1.3), b.z, 0.62, dir > 0 ? 270 : 90, W); else gtext(id, b.x, b.z - dir * (b.d / 2 + 1.3), 0.62, dir > 0 ? 180 : 0, W);
  }
  // supply drop pads: corner brackets
  for (const d of ARENA.drops) for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    gline(d.x + sx * 0.95, d.z + sz * 0.95, d.x + sx * 0.4, d.z + sz * 0.95, 0.1, Wf); gline(d.x + sx * 0.95, d.z + sz * 0.95, d.x + sx * 0.95, d.z + sz * 0.4, 0.1, Wf);
  }
  // ironwork
  for (const [x, z] of [[-12.6, 0.9], [12.6, -0.9], [5.5, -12.6], [-5.5, 12.6], [-26.5, -19], [26.5, 19]]) gq('manhole', x, z, 0.82, 0.82, rng() * 360, [1, 1, 1, 1]);
  for (let x = -24; x <= 24; x += 16) { gq('grate', x + 3, Z0 + 0.62, 1.05, 0.37, 0, [1, 1, 1, 1]); gq('grate', -x - 3, -Z0 - 0.62, 1.05, 0.37, 0, [1, 1, 1, 1]); }
  for (const b of ARENA.boxes) if (b.kind === 'container' || b.kind === 'crate') gq(rng() < 0.5 ? 'oil1' : 'oil2', b.x + (rng() - 0.5) * (b.w + 1.6), b.z + (rng() - 0.5) * (b.d + 1.6), 1.2 + rng() * 1.6, 1.2 + rng() * 1.4, rng() * 360, [1, 1, 1, 0.75]);
  // standing water in the low spots
  let placed = 0;
  for (let i = 0; i < 90 && placed < 20; i++) {
    const x = (rng() - 0.5) * 58, z = (rng() - 0.5) * 39, w = 1.8 + rng() * 2.8, l = 1.3 + rng() * 2.0;
    if (inBox(x, z, 0.3)) continue;
    const q = placed % 4, qx = q % 2, qy = q >> 1;
    gq([qx * 0.5 + 0.004, 0.504 - qy * 0.5, qx * 0.5 + 0.496, 0.996 - qy * 0.5], x, z, w, l, rng() * 360, [1, 1, 1, 0.62], B.puddle);
    placed++;
  }
}

// ------------------------------------------------------------------ beyond the wall: stacks, sheds, skyline ----
function plainContainer(x, y, z, alongX, row, tone) {
  const hw = alongX ? 6.1 : 1.25, hd = alongX ? 1.25 : 6.1, [v0, v1] = contV(row), c = [tone, tone, tone], S = sides({ x, z, w: hw * 2, d: hd * 2 });
  S.forEach(({ F, len }) => { const u0 = len > 3 ? 0 : 0.02, u1 = len > 3 ? 1 : 0.2; quad(B.cont, F.pt(0, y, 0), F.pt(len, y, 0), F.pt(len, y + 2.6, 0), F.pt(0, y + 2.6, 0), [u0, v0, u1, v1], [mul(c, 0.7), mul(c, 0.7), c, c]); });
  quad(B.cont, [x - hw, y + 2.6, z + hd], [x + hw, y + 2.6, z + hd], [x + hw, y + 2.6, z - hd], [x - hw, y + 2.6, z - hd], [0, ROOF_V[0], 1, ROOF_V[1]], mul(hex(LIVERY[row].base), 1.2 * tone));
}
/** Unlit silhouette box for the far skyline: faces towards the afterglow are a little warmer. */
function fbox(x0, y0, z0, x1, y1, z1, col) {
  const m = B.far, w = [col[0] * 1.9 + 0.012, col[1] * 1.35 + 0.004, col[2] * 1.1], n = mul(col, 1.15), e = mul(col, 0.8), t = mul(col, 1.3), uv = [0, 0, 1, 1];
  quad(m, [x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], uv, e); quad(m, [x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], uv, n);
  quad(m, [x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], uv, e); quad(m, [x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], uv, w);
  quad(m, [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], uv, t);
}
function windows(rng, x0, y0, z0, x1, y1, z1, n, warm) {
  for (let i = 0; i < n; i++) {
    const onX = rng() < 0.5, k = 0.25 + rng() * 0.9, col = warm > rng() ? [1.5 * k, 0.95 * k, 0.4 * k] : [0.8 * k, 1.0 * k, 1.15 * k], y = y0 + rng() * (y1 - y0), sz = 0.9 + rng() * 0.8;
    if (onX) { const x = x0 + rng() * (x1 - x0), z = Math.abs(z0) < Math.abs(z1) ? z0 : z1, o = z === z0 ? -0.3 : 0.3; quad(B.glow, [x, y, z + o], [x + sz * 1.6, y, z + o], [x + sz * 1.6, y + sz, z + o], [x, y + sz, z + o], [0, 0, 1, 1], col, [x, y, z - o * 9]); }
    else { const z = z0 + rng() * (z1 - z0), x = Math.abs(x0) < Math.abs(x1) ? x0 : x1, o = x === x0 ? -0.3 : 0.3; quad(B.glow, [x + o, y, z], [x + o, y, z + sz * 1.6], [x + o, y + sz, z + sz * 1.6], [x + o, y + sz, z], [0, 0, 1, 1], col, [x - o * 9, y, z]); }
  }
}
function beacon(x, y, z, size = 1.6, phase = 0, period = 3) { A.flares.push({ x, y, z, size, col: [1, 0.1, 0.06], blink: period, phase, far: 1 }); }
function shed(rng, x0, z0, x1, z1, h, teeth, lit) {
  const col = [0.03, 0.032, 0.048];
  fbox(x0, 0, z0, x1, h, z1, col);
  const alongX = x1 - x0 >= z1 - z0, n = teeth, L = alongX ? x1 - x0 : z1 - z0;
  for (let i = 0; i < n; i++) {                                               // saw-tooth north lights
    const a = i * L / n, bb = (i + 1) * L / n, th = Math.min(4.5, L / n * 0.55), m = B.far, c1 = mul(col, 1.5), c2 = mul(col, 0.7), uv = [0, 0, 1, 1];
    if (alongX) {
      quad(m, [x0 + a, h + th, z1], [x0 + bb, h, z1], [x0 + bb, h, z0], [x0 + a, h + th, z0], uv, c1, [x0 + a, h - 9, (z0 + z1) / 2]);
      quad(m, [x0 + a, h, z1], [x0 + a, h + th, z1], [x0 + a, h + th, z0], [x0 + a, h, z0], uv, c2, [x0 + a + 5, h, (z0 + z1) / 2]);
      tri(m, [x0 + a, h, z1], [x0 + bb, h, z1], [x0 + a, h + th, z1], [0, 0], [1, 0], [0, 1], c2); tri(m, [x0 + bb, h, z0], [x0 + a, h, z0], [x0 + a, h + th, z0], [0, 0], [1, 0], [0, 1], c1);
    } else {
      quad(m, [x0, h + th, z0 + a], [x0, h, z0 + bb], [x1, h, z0 + bb], [x1, h + th, z0 + a], uv, c1, [(x0 + x1) / 2, h - 9, z0 + a]);
      quad(m, [x0, h, z0 + a], [x0, h + th, z0 + a], [x1, h + th, z0 + a], [x1, h, z0 + a], uv, c2, [(x0 + x1) / 2, h, z0 + a + 5]);
      tri(m, [x0, h, z0 + a], [x0, h, z0 + bb], [x0, h + th, z0 + a], [0, 0], [1, 0], [0, 1], c1); tri(m, [x1, h, z0 + bb], [x1, h, z0 + a], [x1, h + th, z0 + a], [0, 0], [1, 0], [0, 1], c2);
    }
  }
  if (lit) windows(rng, x0, h * 0.25, z0, x1, h * 0.8, z1, lit, 0.7);
}
function chimney(x, z, h, r, phase) {
  tube(B.far, [x, 0, z], [x, h, z], r, r * 0.62, 8, [0.03, 0.03, 0.045], { cols: [[0.034, 0.032, 0.05], [0.05, 0.036, 0.046]] });
  beacon(x, h + 0.5, z, 2.2, phase, 3.4); beacon(x, h * 0.6, z, 1.5, phase + 0.5, 3.4);
}
function crane(x, z, deg, up, phase) {
  const m = B.far, c = [0.03, 0.03, 0.046], H = 34, bw = 9, bd = 13, st = 1.5;
  place(x, 0, z, deg);
  for (const sx of [-bw, bw]) {
    for (const sz of [-bd, bd]) beam(m, [sx, 0, sz], [sx, H, sz * 0.72], st, st, c);
    beam(m, [sx, H, -bd * 0.72], [sx, H, bd * 0.72], st, st * 1.3, c); beam(m, [sx, 12, -bd * 0.9], [sx, 12, bd * 0.9], 1, 1, c);
    beam(m, [sx, 12, -bd * 0.9], [sx, H, bd * 0.72], 0.8, 0.8, c);
  }
  for (const sz of [-bd * 0.72, bd * 0.72]) beam(m, [-bw, H, sz], [bw, H, sz], st, st, c);
  beam(m, [0, H + 1.2, -bd * 0.72 - 16], [0, H + 1.2, bd * 0.72], 2.6, 2.4, c);                 // back reach
  const tip = up ? [0, H + 46, bd * 0.72 + 14] : [0, H + 1.2, bd * 0.72 + 44];
  beam(m, [0, H + 1.2, bd * 0.72], tip, 2.2, 2.2, c);                                          // boom over the water
  const apex = [0, H + 21, bd * 0.3];
  for (const sx of [-bw * 0.5, bw * 0.5]) { beam(m, [sx, H, -bd * 0.72], apex, 1, 1, c); beam(m, [sx, H, bd * 0.72], apex, 1, 1, c); }
  beam(m, apex, [tip[0], tip[1] + 0.8, tip[2] * 0.82], 0.45, 0.45, c); beam(m, apex, [0, H + 2.4, -bd * 0.72 - 15], 0.45, 0.45, c);
  box(m, -4, H + 2.4, -bd * 0.72 - 11, 4, H + 8, -bd * 0.72 - 1, mul(c, 1.2));
  const w = (lx, ly, lz) => [x + lx * XF.c + lz * XF.s, ly, z - lx * XF.s + lz * XF.c], a = w(apex[0], apex[1] + 1, apex[2]), t = w(tip[0], tip[1] + 1.5, tip[2]);
  place();
  beacon(a[0], a[1], a[2], 2.4, phase, 2.8); beacon(t[0], t[1], t[2], 2, phase + 0.35, 2.8);
  A.flares.push({ x: a[0], y: H + 6, z: a[2], size: 2.6, col: [1, 0.78, 0.5], far: 1 });
}
function buildOutside(rng) {
  // container stacks just beyond the wall: the rest of the terminal
  const rows = [[-27, -31.5, 1], [-12, -30.2, 1], [4, -31.8, 1], [22, -30.5, 1], [27, 31.5, 1], [12, 30.2, 1], [-4, 31.8, 1], [-22, 30.5, 1], [-37.5, -12, 0], [-38.5, 14, 0], [37.5, 12, 0], [38.5, -14, 0]];
  rows.forEach(([x, z, alongX], ri) => {
    const lanes = 2 + (ri % 2);
    for (let l = 0; l < lanes; l++) {
      const high = 2 + Math.floor(rng() * 3) - (l === 0 ? 0 : Math.floor(rng() * 2)), ox = alongX ? 0 : (x < 0 ? -1 : 1) * l * 2.9, oz = alongX ? (z < 0 ? -1 : 1) * l * 2.9 : 0;
      for (let k = 0; k < Math.max(1, high); k++) plainContainer(x + ox + (rng() - 0.5) * 0.3, k * 2.6, z + oz, alongX, Math.floor(rng() * 4), 0.55 + rng() * 0.3);
    }
  });
  // sheds and plant, 60-140 m out
  shed(rng, -112, -138, -18, -104, 15, 8, 9); shed(rng, 6, -150, 78, -118, 12, 6, 6); shed(rng, 96, -86, 132, -8, 14, 5, 8);
  shed(rng, 104, 22, 150, 74, 11, 6, 5); shed(rng, -70, 100, 30, 132, 13, 8, 8); shed(rng, 50, 108, 118, 140, 10, 5, 4);
  shed(rng, -150, 20, -108, 92, 12, 5, 5); shed(rng, -160, -70, -112, -18, 16, 4, 6);
  for (const [x, z, h, r, ph] of [[-64, -172, 64, 3.2, 0], [-41, -180, 52, 2.6, 0.3], [34, -190, 58, 2.8, 0.6], [-196, -96, 70, 3.6, 0.2], [176, 60, 48, 2.6, 0.8], [-20, 176, 50, 2.4, 0.45]]) chimney(x, z, h, r, ph);
  // gas holder against the afterglow
  { const gx = -188, gz = -34, gr = 23, gh = 40, c = [0.03, 0.03, 0.046];
    tube(B.far, [gx, 0, gz], [gx, gh * 0.55, gz], gr * 0.93, gr * 0.93, 20, c, { cols: [[0.03, 0.03, 0.046], [0.055, 0.04, 0.05]], cap: true });
    for (let i = 0; i < 14; i++) {
      const a0 = i / 14 * 6.2832, a1 = (i + 1) / 14 * 6.2832, p0 = [gx + Math.cos(a0) * gr, 0, gz + Math.sin(a0) * gr], p1 = [gx + Math.cos(a1) * gr, 0, gz + Math.sin(a1) * gr];
      beam(B.far, p0, [p0[0], gh, p0[2]], 0.9, 0.9, c);
      for (const y of [gh, gh * 0.72, gh * 0.44]) beam(B.far, [p0[0], y, p0[2]], [p1[0], y, p1[2]], 0.6, 0.6, c);
      beam(B.far, [p0[0], gh * 0.72, p0[2]], [p1[0], gh, p1[2]], 0.3, 0.3, c);
    }
    beacon(gx, gh + 1, gz, 2.2, 0.1, 3.2); }
  // tank farm, silos
  for (const [x, z, r, h] of [[150, -52, 11, 13], [176, -38, 11, 13], [162, -18, 9, 11], [-52, 152, 7, 24], [-66, 150, 7, 24], [-80, 152, 7, 21], [128, 96, 10, 12]]) tube(B.far, [x, 0, z], [x, h, z], r, r, 14, [0.03, 0.031, 0.047], { cols: [[0.028, 0.03, 0.046], [0.04, 0.04, 0.058]], cap: true });
  // quay cranes
  crane(-205, 62, 62, 0, 0); crane(-188, 118, 52, 1, 0.4); crane(-150, 166, 40, 0, 0.7); crane(198, -128, 236, 1, 0.2); crane(232, -60, 252, 0, 0.55); crane(120, 196, 150, 0, 0.9);
  // far town to the east and south-east, mostly window lights
  for (let i = 0; i < 26; i++) {
    const a = (58 + i * 3.4 + rng() * 2) * DEG, d = 300 + rng() * 90, x = Math.sin(a) * d, z = -Math.cos(a) * d, w = 14 + rng() * 18, h = 18 + rng() * rng() * 60;
    fbox(x - w / 2, 0, z - w / 2, x + w / 2, h, z + w / 2, [0.03, 0.031, 0.047]);
    windows(rng, x - w / 2, 3, z - w / 2, x + w / 2, h - 2, z + w / 2, 5 + Math.floor(h / 7), 0.75);
    if (h > 50) beacon(x, h + 1, z, 2, rng(), 3);
  }
  // pylons striding north-east to south-east with sagging lines
  let prev = null;
  for (let i = 0; i < 6; i++) {
    const x = 150 + i * 6, z = -210 + i * 82, h = 38, c = [0.03, 0.03, 0.046], m = B.far;
    for (const [sx, sz] of [[-4, -4], [4, -4], [4, 4], [-4, 4]]) beam(m, [x + sx, 0, z + sz], [x + sx * 0.12, h, z + sz * 0.12], 0.7, 0.7, c);
    const arms = [];
    for (const [y, l] of [[h - 3, 9], [h - 10, 12], [h - 17, 10]]) { beam(m, [x - l, y, z], [x + l, y, z], 0.6, 0.6, c); arms.push([x - l, y - 1.2, z], [x + l, y - 1.2, z]); }
    if (prev) for (let k = 0; k < arms.length; k++) for (let sgm = 0; sgm < 8; sgm++) {
      const t0 = sgm / 8, t1 = (sgm + 1) / 8, sag = (t) => 7 * (4 * t * (1 - t)), P = (t) => [lerp(prev[k][0], arms[k][0], t), lerp(prev[k][1], arms[k][1], t) - sag(t), lerp(prev[k][2], arms[k][2], t)];
      wire(P(t0), P(t1), [0.04, 0.04, 0.06]);
    }
    prev = arms;
  }
}

// ------------------------------------------------------------------ light cones and flares ----
const CONE_VS = `
attribute float aT; attribute vec3 aCol;
varying float vT; varying float vEdge; varying vec3 vCol;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  vec3 n = normalize(normalMatrix * normal);
  vEdge = abs(dot(n, normalize(-mv.xyz)));
  vT = aT; vCol = aCol;
  gl_Position = projectionMatrix * mv;
}`;
const CONE_FS = `
varying float vT; varying float vEdge; varying vec3 vCol;
void main() {
  float a = pow(vEdge, 1.7) * pow(1.0 - vT, 1.3) * (0.3 + 0.7 * smoothstep(0.0, 0.07, vT));
  gl_FragColor = vec4(vCol * a, 1.0);
}`;
const FLARE_VS = `
attribute vec2 aCorner; attribute vec4 aData; attribute vec3 aCol; attribute vec3 aAim;
uniform float uTime;
varying vec2 vUv; varying vec3 vCol;
void main() {
  vec4 mv = modelViewMatrix * vec4(position, 1.0);
  float d = length(mv.xyz);
  mv.xyz -= normalize(mv.xyz) * min(0.45, d * 0.4);
  mv.xy += aCorner * aData.x * (1.0 + d * aData.w);
  gl_Position = projectionMatrix * mv;
  vUv = aCorner * 0.5 + 0.5;
  float k = 1.0;
  if (aData.y > 0.0) { float ph = fract(uTime / aData.y + aData.z); k = smoothstep(0.0, 0.05, ph) * (1.0 - smoothstep(0.26, 0.4, ph)); }
  if (dot(aAim, aAim) > 0.0) { k *= 0.22 + 0.78 * smoothstep(-0.3, 0.5, dot(aAim, normalize(cameraPosition - position))); }
  vCol = aCol * k;
}`;
const FLARE_FS = `
uniform sampler2D tGlow;
varying vec2 vUv; varying vec3 vCol;
void main() { gl_FragColor = vec4(vCol * texture2D(tGlow, vUv).r, 1.0); }`;

function buildCones() {
  const p = [], n = [], t = [], c = [], idx = [], N = 16; let count = 0;
  for (const L of A.lamps) {
    if (!L.cone) continue;
    const r0 = 0.17, r1 = L.r * 0.62, len = L.al * 1.12, [sd, up] = basis(L.ax, L.ay, L.az), sl = (r1 - r0) / len, k = 0.052 * L.power, base = count;
    for (let i = 0; i <= N; i++) {
      const a = i / N * 6.2832, ca = Math.cos(a), sa = Math.sin(a), rx = sd[0] * ca + up[0] * sa, ry = sd[1] * ca + up[1] * sa, rz = sd[2] * ca + up[2] * sa;
      let nx = rx - L.ax * sl, ny = ry - L.ay * sl, nz = rz - L.az * sl; const nl = 1 / Math.hypot(nx, ny, nz); nx *= nl; ny *= nl; nz *= nl;
      p.push(L.x + rx * r0, L.y + ry * r0, L.z + rz * r0, L.x + L.ax * len + rx * r1, L.y + L.ay * len + ry * r1, L.z + L.az * len + rz * r1);
      n.push(nx, ny, nz, nx, ny, nz); t.push(0, 1); c.push(k, k * 0.6, k * 0.27, k, k * 0.6, k * 0.27); count += 2;
    }
    for (let i = 0; i < N; i++) { const j = base + i * 2; idx.push(j, j + 1, j + 3, j, j + 3, j + 2); }
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3)); geo.setAttribute('normal', new T.Float32BufferAttribute(n, 3));
  geo.setAttribute('aT', new T.Float32BufferAttribute(t, 1)); geo.setAttribute('aCol', new T.Float32BufferAttribute(c, 3));
  geo.setIndex(idx); A.tris += idx.length / 3;
  return geo;
}
function buildFlares() {
  for (const L of A.lamps) A.flares.push({ x: L.x, y: L.y, z: L.z, size: L.flare, col: [1, 0.66, 0.34], aim: [L.ax, L.ay, L.az] });
  const p = [], cr = [], d = [], c = [], am = [], idx = []; let count = 0;
  for (const f of A.flares) {
    const aim = f.aim || [0, 0, 0];
    for (const [cx, cy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      p.push(f.x, f.y, f.z); cr.push(cx, cy); d.push(f.size, f.blink || 0, f.phase || 0, f.far ? 0.004 : 0.011); c.push(f.col[0], f.col[1], f.col[2]); am.push(aim[0], aim[1], aim[2]);
    }
    idx.push(count, count + 1, count + 2, count, count + 2, count + 3); count += 4;
  }
  const geo = new T.BufferGeometry();
  geo.setAttribute('position', new T.Float32BufferAttribute(p, 3)); geo.setAttribute('aCorner', new T.Float32BufferAttribute(cr, 2));
  geo.setAttribute('aData', new T.Float32BufferAttribute(d, 4)); geo.setAttribute('aCol', new T.Float32BufferAttribute(c, 3)); geo.setAttribute('aAim', new T.Float32BufferAttribute(am, 3));
  geo.setIndex(idx); A.tris += idx.length / 3;
  return geo;
}

// ------------------------------------------------------------------ wet ground: the lamps' reflections ----
// The lamps' diffuse light is baked, but their reflections in the wet asphalt move with the eye, so the ground
// shader gets the nearest few lamps as specular-only point lights (5 at quality 1, 10 at quality 2, none at 0).
const SPEC_N = [0, 5, 10], SPEC_GAIN = 0.16;
const LS = { order: [], key: [], u: [null, null, null], tick: 0 };
function wetGround(mat, q) {
  const n = SPEC_N[q], u = LS.u[q];
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uYardLamp = { value: u };
    sh.uniforms.uYardCol = { value: new T.Vector3(SODIUM[0], SODIUM[1] * 1.25, SODIUM[2] * 2.2) };
    sh.fragmentShader = 'uniform vec4 uYardLamp[' + n + '];\nuniform vec3 uYardCol;\n' + sh.fragmentShader.replace('#include <lights_fragment_maps>', `
  for (int i = 0; i < ${n}; i++) {
    vec3 yv = uYardLamp[i].xyz - geometry.position;
    float yd = dot(yv, yv);
    IncidentLight yl;
    yl.direction = yv * inversesqrt(yd); yl.color = uYardCol * (uYardLamp[i].w / yd); yl.visible = true;
    reflectedLight.directSpecular += saturate(dot(geometry.normal, yl.direction)) * PI * yl.color * BRDF_Specular_GGX(yl, geometry.viewDir, geometry.normal, material.specularColor, material.specularRoughness);
  }
  #include <lights_fragment_maps>`);
  };
  mat.customProgramCacheKey = () => 'yard-wet-' + n;
  return mat;
}
/** True when the straight line a-b is clear of every box. No allocations (runs every frame). */
function clearLine(ax, ay, az, bx, by, bz) {
  const dx = bx - ax, dy = by - ay, dz = bz - az, boxes = ARENA.boxes;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i]; let t0 = 0, t1 = 1, a, c, q;
    if (Math.abs(dx) < 1e-9) { if (Math.abs(ax - b.x) > b.w / 2) continue; } else { a = (b.x - b.w / 2 - ax) / dx; c = (b.x + b.w / 2 - ax) / dx; if (a > c) { q = a; a = c; c = q; } if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) continue; }
    if (Math.abs(dy) < 1e-9) { if (ay < 0 || ay > b.h) continue; } else { a = -ay / dy; c = (b.h - ay) / dy; if (a > c) { q = a; a = c; c = q; } if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) continue; }
    if (Math.abs(dz) < 1e-9) { if (Math.abs(az - b.z) > b.d / 2) continue; } else { a = (b.z - b.d / 2 - az) / dz; c = (b.z + b.d / 2 - az) / dz; if (a > c) { q = a; a = c; c = q; } if (a > t0) t0 = a; if (c < t1) t1 = c; if (t0 > t1) continue; }
    return false;
  }
  return true;
}
function updateLampSpec(dt) {
  const q = R.quality, n = SPEC_N[q], u = LS.u[q];
  if (!n || !u) return;
  const lamps = A.lamps, cam = R.camera, e = cam.matrixWorld.elements, ord = LS.order, key = LS.key, px = cam.position.x, pz = cam.position.z;
  let fx = -e[8], fz = -e[10]; const fl = Math.hypot(fx, fz) || 1; fx /= fl; fz /= fl;
  const ax = px + fx * 11, az = pz + fz * 11;                                 // rank by distance to a point ahead of the eye
  for (let i = 0; i < lamps.length; i++) { const dx = lamps[i].x - ax, dz = lamps[i].z - az; key[i] = Math.sqrt(dx * dx + dz * dz); ord[i] = i; }
  for (let i = 1; i < lamps.length; i++) { const o = ord[i], k = key[o]; let j = i - 1; while (j >= 0 && key[ord[j]] > k) { ord[j + 1] = ord[j]; j--; } ord[j + 1] = o; }
  const cut = lamps.length > n ? key[ord[n]] : 1e9, mv = cam.matrixWorldInverse.elements, ey = Math.max(0.3, cam.position.y), fadeK = Math.min(1, dt * 7);
  LS.tick = (LS.tick + 1) % n;
  for (let r = 0; r < n; r++) {
    if (r >= lamps.length) { u[r].w = 0; continue; }
    const L = lamps[ord[r]];
    if (r === LS.tick) {                                                      // one line-of-sight test per frame: is its mirror image hidden?
      const t = ey / (ey + L.y);
      L.clear = clearLine(px + (L.x - px) * t, 0.03, pz + (L.z - pz) * t, L.x, L.y, L.z) ? 1 : 0;
    }
    L.vis += (L.clear - L.vis) * fadeK;
    u[r].set(mv[0] * L.x + mv[4] * L.y + mv[8] * L.z + mv[12], mv[1] * L.x + mv[5] * L.y + mv[9] * L.z + mv[13], mv[2] * L.x + mv[6] * L.y + mv[10] * L.z + mv[14],
      L.I * SPEC_GAIN * L.vis * clamp((cut - key[ord[r]]) / 5, 0, 1));
  }
}

// ------------------------------------------------------------------ materials and assembly ----
function makeMaterials() {
  const t = A.tex, std = (o) => new T.MeshStandardMaterial(Object.assign({ vertexColors: true, metalness: 0, roughness: 0.9, envMapIntensity: 0.6 }, o));
  const lam = (o) => new T.MeshLambertMaterial(Object.assign({ vertexColors: true }, o));
  const dec = { transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 };
  const lm = { lightMap: t.light, lightMapIntensity: LMI };
  A.mats = {
    hi: {
      ground: std(Object.assign({ map: t.asphalt.map, normalMap: t.asphalt.normal, roughnessMap: t.asphalt.rough, roughness: 1, envMapIntensity: 0.6 }, lm)),
      decal: std(Object.assign({ map: t.decal, roughness: 0.93, envMapIntensity: 0.25 }, lm, dec)),
      puddle: std(Object.assign({ map: t.puddle, roughness: 0.2, envMapIntensity: 0.6 }, dec)),
      cont: std({ map: t.cont.map, roughnessMap: t.cont.rm, metalnessMap: t.cont.rm, roughness: 1, metalness: 1 }),
      conc: std({ map: t.conc.map, normalMap: t.conc.normal, roughness: 0.93 }),
      cinder: std({ map: t.cinder.map, normalMap: t.cinder.normal, roughness: 0.95 }),
      wood: std({ map: t.wood, roughness: 0.84 }),
      bag: std({ map: t.bag.map, normalMap: t.bag.normal, roughness: 0.96 }),
      steel: std({ map: t.metal, metalness: 0.6, roughness: 0.42, envMapIntensity: 0.9 }),
      paint: std({ map: t.metal, metalness: 0.05, roughness: 0.55 }),
      label: std(Object.assign({ map: t.decal, roughness: 0.8, envMapIntensity: 0.3 }, dec)),
    },
    lo: {
      ground: lam(Object.assign({ map: t.asphalt.map }, lm)), decal: lam(Object.assign({ map: t.decal }, lm, dec)),
      puddle: new T.MeshBasicMaterial(Object.assign({ map: t.puddle, color: new T.Color(2.2, 2.1, 2.8), vertexColors: true }, dec)),
      cont: lam({ map: t.cont.map }), conc: lam({ map: t.conc.map }), cinder: lam({ map: t.cinder.map }), wood: lam({ map: t.wood }),
      bag: lam({ map: t.bag.map }), steel: lam({ map: t.metal }), paint: lam({ map: t.metal }), label: lam(Object.assign({ map: t.decal }, dec)),
    },
    shade: new T.MeshBasicMaterial(Object.assign({ map: A.shadeLo, color: 0x000000 }, dec, { polygonOffsetFactor: -3, polygonOffsetUnits: -3 })),
    glow: new T.MeshBasicMaterial({ vertexColors: true, fog: false }),
    far: new T.MeshBasicMaterial({ vertexColors: true }),
    wire: new T.LineBasicMaterial({ vertexColors: true }),
    cone: new T.ShaderMaterial({ vertexShader: CONE_VS, fragmentShader: CONE_FS, transparent: true, depthWrite: false, blending: T.AdditiveBlending, side: T.DoubleSide, fog: false }),
    flare: new T.ShaderMaterial({ vertexShader: FLARE_VS, fragmentShader: FLARE_FS, uniforms: { uTime: { value: 0 }, tGlow: { value: t.glow } }, transparent: true, depthWrite: false, blending: T.AdditiveBlending, fog: false }),
  };
  A.mats.hi.puddle.polygonOffsetFactor = -1; A.mats.lo.puddle.polygonOffsetFactor = -1;
  for (const q of [1, 2]) { LS.u[q] = []; for (let i = 0; i < SPEC_N[q]; i++) LS.u[q].push(new T.Vector4(0, 0, 0, 0)); }
  A.mats.wet = [null, { ground: wetGround(A.mats.hi.ground, 1), puddle: wetGround(A.mats.hi.puddle, 1) }, { ground: wetGround(A.mats.hi.ground.clone(), 2), puddle: wetGround(A.mats.hi.puddle.clone(), 2) }];
}
function addMesh(name, geo, mat, o) {
  const m = name === 'wire' ? new T.LineSegments(geo, mat) : new T.Mesh(geo, mat);
  m.name = 'yard-' + name; m.matrixAutoUpdate = false;
  if (o) Object.assign(m, o);
  A.group.add(m); A.meshes[name] = m;
  return m;
}
function assemble() {
  makeMaterials();
  const M = A.mats, solid = { castShadow: true, receiveShadow: true };
  addMesh('ground', finish(B.ground, true), M.hi.ground, { receiveShadow: true });
  addMesh('puddle', finish(B.puddle), M.hi.puddle, { renderOrder: -31 });
  addMesh('decal', finish(B.decal, true), M.hi.decal, { renderOrder: -30, receiveShadow: true });
  const sg = new T.PlaneGeometry(YW, YD); sg.rotateX(-Math.PI / 2); sg.translate(0, 0.016, 0);
  addMesh('shade', sg, M.shade, { renderOrder: -29 }); A.tris += 2;
  for (const k of ['cont', 'conc', 'cinder', 'wood', 'bag', 'paint']) addMesh(k, finish(B[k]), M.hi[k], solid);
  addMesh('steel', finish(B.steel), M.hi.steel, { receiveShadow: true });
  addMesh('label', finish(B.label), M.hi.label, { renderOrder: -20, receiveShadow: true });
  addMesh('glow', finish(B.glow), M.glow);
  addMesh('far', finish(B.far), M.far);
  const wg = new T.BufferGeometry();
  wg.setAttribute('position', new T.Float32BufferAttribute(B.wire.p, 3)); wg.setAttribute('color', new T.Float32BufferAttribute(B.wire.c, 3));
  A.lines = B.wire.p.length / 6;
  addMesh('wire', wg, M.wire);
  addMesh('cone', buildCones(), M.cone, { renderOrder: -10 });
  addMesh('flare', buildFlares(), M.flare, { renderOrder: -9, frustumCulled: false });
}
function applyQuality(q) {
  A.quality = q;
  const set = q <= 0 ? A.mats.lo : A.mats.hi;
  for (const k in set) if (A.meshes[k]) A.meshes[k].material = set[k];
  if (q >= 1) { A.meshes.ground.material = A.mats.wet[q].ground; A.meshes.puddle.material = A.mats.wet[q].puddle; }
  A.mats.shade.map = q >= 2 ? A.shadeHi : A.shadeLo;                          // real shadows take over from the baked ones
}

export const Arena3D = {
  init(ctx, Rin) {
    CTX = ctx; R = Rin;
    if (!R || !R.THREE) return;
    T = R.THREE;
    const t0 = performance.now(), rng = makeRng(0x51a7e5);
    A.lowTex = !!(ctx.G && ctx.G.cfg && ctx.G.cfg.quality === 'low') || R.quality === 0;
    A.lamps.length = 0; A.flares.length = 0; A.tris = 0; A.meshes = {};
    const dec = texDecals(rng); A.cells = dec.cells;
    A.tex = { decal: dec.map, asphalt: texAsphalt(rng), cinder: texCinder(rng), conc: texConcrete(rng), bag: texBag(rng), metal: texMetal(rng), cont: texContainer(rng), wood: texWood(rng), puddle: texPuddles(rng), glow: texGlow() };
    B = { wire: { p: [], c: [] } };
    for (const k of ['ground', 'cont', 'conc', 'cinder', 'wood', 'bag', 'steel', 'paint', 'glow', 'far']) B[k] = newMesh(false);
    for (const k of ['decal', 'puddle', 'label']) B[k] = newMesh(true);
    place();
    buildLights();
    for (const b of ARENA.boxes) {
      if (b.kind === 'container') buildContainer(b);
      else if (b.kind === 'barrier') buildBarrier(b, rng);
      else if (b.kind === 'sandbag') buildSandbags(b, rng);
      else if (b.kind === 'crate') buildCrate(b, rng);
      else if (b.kind === 'plywood') buildPlywood(b, rng);
      else if (b.kind === 'tower') buildTower(b);
      else buildWall(b, rng);
    }
    buildPerimeter(rng); buildGround(rng); buildOutside(rng);
    A.tex.light = bakeLight(); A.shadeLo = bakeShade(true); A.shadeHi = bakeShade(false);
    for (const k of ['cont', 'conc', 'cinder', 'wood', 'bag', 'steel', 'paint', 'label']) lampTint(B[k]);
    A.group = new T.Group(); A.group.name = 'yard'; A.group.matrixAutoUpdate = false;
    assemble();
    B = null;
    R.world.add(A.group);
    applyQuality(R.quality);
    A.group.visible = !R.isAR;
    A.buildMs = Math.round(performance.now() - t0);
  },

  update(dt, now) {
    const E = CTX && CTX.mods && CTX.mods.Engine;
    if (E && E.updateCamera) E.updateCamera(dt, now);                         // every render module after this sees this frame's camera
    if (!A.group) return;
    const show = !R.isAR;
    if (A.group.visible !== show) A.group.visible = show;
    if (R.quality !== A.quality) applyQuality(R.quality);
    if (show) { A.mats.flare.uniforms.uTime.value = now; updateLampSpec(dt); }
  },

  /** Lamp light (linear RGB irradiance, 0 = none) on the ground at (x, z). Lets other modules warm things up in the pools. */
  lightAt(x, z, out) {
    const o = out || [0, 0, 0], d = A.light;
    if (!d) { o[0] = o[1] = o[2] = 0; return o; }
    const fx = clamp((x - X0) / YW * A.lw - 0.5, 0, A.lw - 1.001), fz = clamp((z - Z0) / YD * A.lh - 0.5, 0, A.lh - 1.001), ix = fx | 0, iz = fz | 0, tx = fx - ix, tz = fz - iz;
    const i0 = (iz * A.lw + ix) * 3, i1 = i0 + 3, i2 = i0 + A.lw * 3, i3 = i2 + 3;
    for (let k = 0; k < 3; k++) o[k] = (d[i0 + k] * (1 - tx) + d[i1 + k] * tx) * (1 - tz) + (d[i2 + k] * (1 - tx) + d[i3 + k] * tx) * tz;
    return o;
  },

  /** Build figures for demos and tests. */
  info() { return { triangles: Math.round(A.tris), lines: A.lines, lamps: A.lamps.length, flares: A.flares.length, meshes: Object.keys(A.meshes).length, lowTex: A.lowTex, buildMs: A.buildMs }; },
};
