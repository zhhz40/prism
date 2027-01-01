// Shared Playwright helpers. Chromium is preinstalled: do NOT run "playwright install".
// const { launch, newPage } = require('./browser.cjs')
const { chromium } = require('playwright');
const path = require('path');
const VENDOR = path.join(__dirname, '..', 'vendor');
const ARGS = ['--use-gl=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', '--autoplay-policy=no-user-gesture-required'];
const launch = () => chromium.launch({ args: ARGS });
/** The test browser (chromium-headless-shell) sends a page that holds the pointer lock 70 to 100 thousand mouse moves a second,
 *  all of them empty, and keeps each as an object: about 0.5 GB while the page draws, 1.5 GB and more once it stands still for
 *  12 s. A Chrome with a window does not, and a phone never locks. So the lock is played in the page: the game sees it given
 *  and dropped as ever, real mouse events go on arriving, and the browser itself never locks. */
function stillLock() {
  let held = null;
  const set = (el) => { if (held === el) return; held = el; document.dispatchEvent(new Event('pointerlockchange')); };
  Object.defineProperty(Document.prototype, 'pointerLockElement', { configurable: true, get: () => held });
  Element.prototype.requestPointerLock = function () { return new Promise((given) => { setTimeout(() => { set(this); given(); }, 0); }); };
  Document.prototype.exitPointerLock = () => { setTimeout(set, 0, null); };
}
/** No finder of people: its cache does not open, so our own one gives up at once instead of trying the line four times. */
function noFinder() { const open = window.caches && CacheStorage.prototype.open; if (open) CacheStorage.prototype.open = function (name) { return name === 'prismfind-1' ? Promise.reject(new Error('no finder in this test')) : open.call(this, name); }; }
/** opts: {w, h, touch, scale, geo:{latitude, longitude, accuracy}, vision, lock}. Returns {ctx, page, errors, logs}.
 *  errors = uncaught page errors; logs = console.error lines. CDN scripts are served from ./vendor; the fonts are in the page.
 *  The person detector's files are blocked (fast, offline) unless opts.vision is true (needs a browser with a proxy).
 *  opts.lock: the browser's own pointer lock instead of stillLock (for the tests of the lock itself). */
async function newPage(browser, opts = {}) {
  const { w = 844, h = 390, touch = true, scale = 1, geo = null, vision = false, lock = false } = opts;
  const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: scale, hasTouch: touch, isMobile: touch, permissions: ['camera', 'geolocation'], geolocation: geo || undefined });
  const cors = { 'access-control-allow-origin': '*' };
  await ctx.route(/cdnjs\.cloudflare\.com\/.*three(\.min)?\.js/, (r) => r.fulfill({ path: path.join(VENDOR, 'three.min.js'), contentType: 'application/javascript', headers: cors }));
  await ctx.route(/cdn\.jsdelivr\.net\/npm\/peerjs/, (r) => r.fulfill({ path: path.join(VENDOR, 'peerjs.min.js'), contentType: 'application/javascript', headers: cors }));
  if (!vision) { await ctx.route(/mediapipe|storage\.googleapis\.com|room-find-/, (r) => r.abort()); await ctx.addInitScript(noFinder); }
  if (!lock) await ctx.addInitScript(stillLock);
  const page = await ctx.newPage(); const errors = [], logs = [];
  page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  page.on('console', (m) => { if (m.type() === 'error') logs.push(m.text()); });
  return { ctx, page, errors, logs };
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
module.exports = { launch, newPage, sleep, VENDOR };
