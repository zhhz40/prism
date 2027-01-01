// Real cover: which way can the depth network run on this phone? Asked before anything is downloaded.
//   'gpu'   the graphics chip: WebGPU with half floats (shader-f16) and JSPI (WebAssembly that may wait for the chip)
//   'cpu'   the processor, one thread, slower and rarer: only where a short try says a pass will be quick enough
//   ''      not on this phone; why: 'old' | 'slow' | 'memory'. The game then plays as it always did.
// There is no third build on purpose: the one that waits without JSPI ("asyncify") eats memory on iPhones until the page
// dies (github.com/microsoft/onnxruntime/issues/26827, bugs.webkit.org/show_bug.cgi?id=304810).
// Who has what: WebGPU and shader-f16 in Chrome for Android since 121 and Safari since 26, JSPI in Chrome since 137 and Safari since 27.

/** One short line for the player per reason (files.js and depth.js use the same words). */
export const WHY = {
  old: 'This browser cannot do it. Update it and try again.',
  slow: 'This phone is too slow for it.',
  memory: 'This phone has too little memory for it.',
  died: 'The page closed twice while it ran.',
  net: 'The download stopped.',
  space: 'There is not enough free space on this phone.',
  files: 'The files are damaged. Get them again.',
  store: 'This browser window cannot keep files. Open the game in a normal window.',
  stale: 'Reload the page to get the new version.',
  error: 'It stopped working. The game plays on without it.',
  hot: 'The phone is warm. Real cover rests for now.',
  wrong: 'This phone gets the distances wrong.',
};
export const PASS_MAX = { gpu: 400, cpu: 600 };      // ms a pass may take: over it the network steps down (pace.js)
const GUESS_MAX = 900;                               // the short try may be off by half: over this the download is not worth it
const AGAIN = [500, 2000, 5000];                     // ms: too slow may be a busy moment (the finder of people comes up, the page has just opened): it is tried again after these, and the best try counts
const MEMORY_MIN = 4, CORES_MIN = 4;                 // GB as the browser rounds it (0 = it does not say); processor cores

/** Facts -> { route, why }. guess: ms a pass on the processor will probably take (0 = not known). */
export function routeOf(f) {
  if (!f.secure || !f.worker || !f.caches || !f.crypto || !f.canvas || !f.gunzip) return { route: '', why: 'old' };
  if (f.memory > 0 && f.memory < MEMORY_MIN) return { route: '', why: 'memory' };
  if (f.gpu && !f.soft && f.f16 && f.jspi) return { route: 'gpu', why: '' };
  if (!f.simd) return { route: '', why: 'old' };
  if (f.cores < CORES_MIN || f.guess > GUESS_MAX) return { route: '', why: 'slow' };
  return { route: 'cpu', why: '' };
}

// A loop of int8-style multiply-and-add over 64 KB, 95 bytes of WebAssembly: what most of a pass on the processor is made of.
const TRY = 'AGFzbQEAAAABBgFgAX8BfwMCAQAFAwEAAgcFAQFmAAAKNAEyAgF/AXsDQCACIAH9AAQAIAH9AASAgAT9ugH9rgEhAiABQRBqIgEgAEkNAAsgAv0bAAs=';
const PER_US = 283;                                  // measured: 1.70 us a round <-> 482 ms a pass (int8 at 322 x 182, one 2.3 GHz server core)
let mod = null;
const tryMod = () => { if (!mod) mod = new WebAssembly.Module(Uint8Array.from(atob(TRY), (c) => c.charCodeAt(0))); return mod; };
export function simdHere() { try { return !!tryMod(); } catch (e) { return false; } }
/** How long a pass on the processor will probably take here, ms. Takes about 12 ms itself; call it from a menu. */
export function predict() {
  try {
    const f = new WebAssembly.Instance(tryMod()).exports.f, now = () => performance.now(); let best = Infinity;
    for (let k = 0; k < 6; k++) { const t = now(); let n = 0; do { for (let i = 0; i < 40; i++) f(65536); n += 40; } while (now() - t < 2); if (k) best = Math.min(best, (now() - t) / n); }
    return best * 1000 * PER_US;
  } catch (e) { return 0; }
}

/** What this browser says about itself. Everything can be handed in (tests); nothing here downloads or draws. */
export function envHere() {
  const has = (n) => typeof self !== 'undefined' && typeof self[n] !== 'undefined', nav = typeof navigator !== 'undefined' ? navigator : {};
  let canvas = false; try { canvas = has('OffscreenCanvas') && !!new OffscreenCanvas(1, 1).getContext('2d'); } catch (e) { canvas = false; }
  return {
    secure: has('isSecureContext') && self.isSecureContext === true, worker: has('Worker'), caches: has('caches'), crypto: !!(has('crypto') && self.crypto.subtle), canvas,
    gunzip: has('DecompressionStream'), jspi: typeof WebAssembly === 'object' && typeof WebAssembly.Suspending === 'function' && typeof WebAssembly.promising === 'function',
    gpu: nav.gpu || null, memory: nav.deviceMemory || 0, cores: nav.hardwareConcurrency || 8, guess: predict, wait: 4000,
  };
}
/** Ask the browser -> { route, why, chip, guess }. chip: what the graphics chip calls itself, for the phone check. */
export async function askRoute(env) {
  const e = env || envHere(), f = { ...e, simd: simdHere(), gpu: false, soft: false, f16: false, guess: 0 }; let chip = '';
  if (e.gpu && f.secure) {
    const late = new Promise((ok) => setTimeout(ok, e.wait || 4000, null));
    let a = null; try { a = await Promise.race([e.gpu.requestAdapter({ powerPreference: 'high-performance' }), late]); } catch (x) { a = null; }
    if (a) { const i = a.info || {}; f.gpu = true; f.soft = !!(i.isFallbackAdapter || a.isFallbackAdapter); f.f16 = a.features.has('shader-f16'); chip = [i.vendor, i.architecture].filter(Boolean).join(' '); }
  }
  let r = routeOf(f);
  if (r.route === 'cpu') {
    const guess = () => Math.round((typeof e.guess === 'function' ? e.guess() : e.guess) || 0); f.guess = guess(); r = routeOf(f);
    for (const ms of e.again || AGAIN) { if (r.why !== 'slow') break; await new Promise((ok) => setTimeout(ok, ms)); f.guess = Math.min(f.guess, guess() || f.guess); r = routeOf(f); }
  }
  return { ...r, chip, guess: f.guess, f16: f.f16, jspi: !!f.jspi, gpu: f.gpu };
}
