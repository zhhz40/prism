// Shared Playwright helpers. Chromium is preinstalled: do NOT run "playwright install".
// const { launch, newPage } = require('./browser.cjs')
const { chromium } = require('playwright');
const path = require('path');
const VENDOR = path.join(__dirname, '..', 'vendor');
const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const launch = () => chromium.launch({ args: ARGS });
/** opts: {w, h, touch, scale, geo:{latitude, longitude, accuracy}, vision}. Returns {ctx, page, errors, logs}.
 *  errors = uncaught page errors; logs = console.error lines. CDN scripts and fonts are served from ./vendor.
 *  The person detector's files are blocked (fast, offline) unless opts.vision is true (needs a browser with a proxy). */
async function newPage(browser, opts = {}) {
  const { w = 844, h = 390, touch = true, scale = 1, geo = null, vision = false } = opts;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, hasTouch: touch, isMobile: touch, permissions: ['camera', 'geolocation'], geolocation: geo || undefined });
  const cors = { 'access-control-allow-origin': '*' };
  await ctx.route(/cdnjs\.cloudflare\.com\/.*three(\.min)?\.js/, (r) => r.fulfill({ path: path.join(VENDOR, 'three.min.js'), contentType: 'application/javascript', headers: cors }));
  await ctx.route(/cdn\.jsdelivr\.net\/npm\/peerjs/, (r) => r.fulfill({ path: path.join(VENDOR, 'peerjs.min.js'), contentType: 'application/javascript', headers: cors }));
  // Google Fonts are served from vendor/fonts so screenshots show the real typography.
  await ctx.route(/fonts\.googleapis\.com\/css2/, (r) => {
    const u = r.request().url(), key = /Big\+Shoulders/.test(u) ? 'bigshoulders' : /Barlow/.test(u) ? 'barlow' : /Chivo/.test(u) ? 'chivo' : null;
    return key ? r.fulfill({ path: path.join(VENDOR, 'fonts', key + '.css'), contentType: 'text/css', headers: cors }) : r.abort();
  });
  await ctx.route(/fonts\.gstatic\.com\/local\//, (r) => r.fulfill({ path: path.join(VENDOR, 'fonts', r.request().url().split('/local/')[1]), contentType: 'font/woff2', headers: cors }));
  if (!vision) await ctx.route(/mediapipe|storage\.googleapis\.com/, (r) => r.abort());
  const page = await ctx.newPage(); const errors = [], logs = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
  return { ctx, page, errors, logs };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = { launch, newPage, sleep, VENDOR };
