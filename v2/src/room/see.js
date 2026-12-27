// Real cover: what is made of one answer of the network, in the worker. Pure numbers, no page.
//   toInput()    the small camera picture as the network was taught to see it
//   swapMemory() the memory from the worker becomes the one of the page
//   sameWay()    does a frame of the camera show what the page would have drawn?
//   makeEyes()   floor fit (fit.js) -> metres, edges cut along the picture's own edges, the memory by direction (memory.js), the numbers the chip cuts with (cut.js)
// The network says only what is nearer than what, with another scale every time; the floor turns that into metres. Where there is nothing
// to hold on to, look() says so with d = null: when unsure, the soldier is shown. The first look of all has to see enough of the floor. Only what the
// floor proves without any metres still hides (cutFloor): a wall two steps ahead that fills the picture hides who stands far behind it.
import { fitLook, floorLook, cameraAngle, straighten } from './fit.js';
import { Memory, HELD } from './memory.js';
import { cutLook, cutFloor, makeNear, cutMemory } from './cut.js';

const MEAN = [0.485, 0.456, 0.406], STD = [0.229, 0.224, 0.225], LUT = [0, 1, 2].map((c) => Float32Array.from({ length: 256 }, (_, v) => (v / 255 - MEAN[c]) / STD[c]));
/** RGBA bytes -> three planes of n = w * h numbers. */
export function toInput(px, n, out) {
  const [r, g, b] = LUT; for (let i = 0, k = 0; i < n; i++, k += 4) { out[i] = r[px[k]]; out[n + i] = g[px[k + 1]]; out[2 * n + i] = b[px[k + 2]]; } return out;
}

const CELLS = ['inv', 'sure', 'seen', 'back', 'hold'];                       // the arrays of memory.js that a question looks at
/** On the page: what the worker sent becomes the memory M (memory.js, same size) by changing places, array for array: no loop, no copy. The arrays M had are in m then and go back. */
export function swapMemory(M, m) {
  if (!m.inv || m.inv.length !== M.n) return false; for (const k of CELLS) { const a = M[k]; M[k] = m[k]; m[k] = a; }
  M.now = m.now; M.open = m.open; M.looks = m.looks; M.px = M.pz = 0; M.changed(); return true;
}

/** What of a message can be handed over instead of copied. */
export const arraysOf = (m) => Object.values(m).filter((v) => ArrayBuffer.isView(v)).map((v) => v.buffer);

/** Do two small pictures (RGBA, n points) show the same the same way up? undefined: the first is too plain to tell. */
export function sameWay(a, b, n) {
  let ma = 0, mb = 0, ab = 0, aa = 0, bb = 0; const g = (p, i) => p[i * 4] + 2 * p[i * 4 + 1] + p[i * 4 + 2]; for (let i = 0; i < n; i++) { ma += g(a, i) / n; mb += g(b, i) / n; }
  for (let i = 0; i < n; i++) { const x = g(a, i) - ma, y = g(b, i) - mb; ab += x * y; aa += x * x; bb += y * y; }
  if (aa / n < 200) return undefined; return bb > 0 && ab / Math.sqrt(aa * bb) > 0.9;
}

const RAD = Math.PI / 180, FAREST = 0.01;                                                        // 1/metres: 100 m is as far as anything is
const R = 3, EDGE = 1.15, NEAR = 0.75, FAR = 0.25, CLOSE = 0.12, COLOR = 0.0046;   // neighbours looked at; two surfaces when 1/z differs this much; who votes; weight by distance and by colour (bytes)
const REACH = Float32Array.from({ length: (2 * R + 1) ** 2 }, (_, k) => Math.exp(-((k % (2 * R + 1) - R) ** 2 + (Math.floor(k / (2 * R + 1)) - R) ** 2) * CLOSE));
const DIFF = Float32Array.from({ length: 1024 }, (_, k) => Math.exp(-k * 8 * COLOR) + 0.004);   // by squared colour difference / 8
let lows = null, highs = null, lowRow = null, highRow = null;
/** Smallest and largest value within R of every point: first along the rows, then down the columns. */
function range(d, w, h) {
  const n = w * h; if (!lows || lows.length !== n) { lows = new Float32Array(n); highs = new Float32Array(n); lowRow = new Float32Array(n); highRow = new Float32Array(n); }
  const lr = lowRow, hr = highRow, lo = lows, hi = highs;
  for (let j = 0, o = 0; j < h; j++) for (let i = 0; i < w; i++, o++) {
    let a = d[o], b = a; const from = o - Math.min(R, i), to = o + Math.min(R, w - 1 - i); for (let e = from; e <= to; e++) { const v = d[e]; if (v < a) a = v; else if (v > b) b = v; } lr[o] = a; hr[o] = b;
  }
  for (let j = 0, o = 0; j < h; j++) { const from = -Math.min(R, j), to = Math.min(R, h - 1 - j); for (let i = 0; i < w; i++, o++) {
    let a = lr[o], b = hr[o]; for (let e = from; e <= to; e++) { const q = o + e * w; if (lr[q] < a) a = lr[q]; if (hr[q] > b) b = hr[q]; } lo[o] = a; hi[o] = b;
  } }
}
/** The network's soft edges, cut where the picture has its edge: every neighbour votes for the near or the far side, by how alike in
 *  colour and how close it is. 1/z = A * d + B. out: 1/z. */
export function sharpen(d, px, w, h, A, B, out) {
  const inv = (v) => { const q = A * v + B; return q > FAREST ? q : FAREST; };
  range(d, w, h);
  for (let j = 0, o = 0; j < h; j++) for (let i = 0; i < w; i++, o++) {
    const a = lows[o], b = highs[o]; if (inv(b) < inv(a) * EDGE) { out[o] = inv(d[o]); continue; }
    const near = a + (b - a) * NEAR, far = a + (b - a) * FAR, r = px[o * 4], g = px[o * 4 + 1], u = px[o * 4 + 2]; let wn = 0, wf = 0, sn = 0, sf = 0;
    for (let y = Math.max(0, j - R); y <= Math.min(h - 1, j + R); y++) for (let x = Math.max(0, i - R); x <= Math.min(w - 1, i + R); x++) {
      const q = y * w + x, v = d[q]; if (v < near && v > far) continue;
      const e = q * 4, dr = px[e] - r, dg = px[e + 1] - g, db = px[e + 2] - u, c = (dr * dr + dg * dg + db * db) >> 3, m = REACH[(y - j + R) * (2 * R + 1) + x - i + R] * (c < 1024 ? DIFF[c] : 0.004);
      if (v >= near) { wn += m; sn += m * v; } else { wf += m; sf += m * v; }
    }
    out[o] = inv(wn > wf ? sn / wn : wf > 0 ? sf / wf : d[o]);
  }
  return out;
}

const SWEEP = 14, AGAINST = 5, LENS = 0.5;                                              // looks kept of the floor look; looks in a row that contradict the memory until it starts anew; how sure the camera's angle has to be to be used
const MUCH = 0.25, SURE = 0.5, NOTHING = 0.04;                                           // a look that can say by itself what a metre is: so much of the picture is floor, and the fit so sure of it. A phone held level in a small room sees a strip of floor and reads things up to 1.7 times too near; memory known in less of the picture than this: nothing
const CLEAR = 56, NIGHT = 36;                                                            // brightness of the picture (0..255) from which on, and down to which, the margin before something hides grows: the network sees less in the dark
const STRIP = 0.12, OUT = 9;                                                             // or this much, where it runs out so far (metres): a yard. Down a hallway a room reads the same with less floor, and a fifth too near
const enough = (g) => !!g && g.good && (g.floor >= MUCH || (g.floor >= STRIP && g.reach >= OUT)) && g.sure >= SURE;
/** One room as one phone sees it. */
export function makeEyes() {
  let mem = new Memory(), nigh = makeNear(), near = null, eyeAt = 1.62, last = null, tilt = null, angle = 0, kept = null, against = 0, px0 = NaN, pz0 = NaN, now0 = 0;
  const f32 = (b, n) => (b && b.byteLength === n * 4 ? new Float32Array(b) : new Float32Array(n)), u8 = (b, n) => (b && b.byteLength === n ? new Uint8Array(b) : new Uint8Array(n));
  const forget = () => { mem.clear(); last = null; against = 0; };
  /** The floor look was not enough for the lean and the angle, but every look of it that was steep enough counts by itself. */
  const alone = (S, now) => { for (const l of S || []) { if (angle) l.view.hfov = angle; const g = fitLook(l.d, l.w, l.h, l.view, mem.looks ? mem : null, last); if (mem.looks ? g && g.good : enough(g)) { straighten(l.d, l.w * l.h, g); mem.put(l.d, l.w, l.h, l.view, g, now); last = g; now0 = now; } } };
  const none = (why) => ({ ok: false, sure: 0, why, looks: 0, tilt: { x: 0, z: 0 }, hfov: 0, lensSure: 0 });
  return {
    /** d: the network's answer (w x h, larger = nearer); px: the picture it saw, RGBA; view: { hfov, ratio, yaw, pitch, roll, eye, x, z } when that picture
     *  was taken (x, z: where the player stood, metres east and south, or left out; lens: how much of a zoom the phone's own lens did in it, left out = 1);
     *  now: s; back: { d, cut, rgba } buffers of an earlier look, to be filled again.
     *  -> { d: 1/metres along the viewing axis or null, cut: from where on somebody is hidden (cutLook of cut.js; without metres, fit = null, only what the floor proves, in this look or a few seconds ago: cutFloor and makeNear, or null), rgba: the picture with the network's own answer (lo..hi as 0..255) in
     *  the fourth byte, fit, light: how bright the picture is, 0..255, against: true when it contradicts everything remembered,
     *  floor: true when nothing is known and this look saw too little of the floor to begin with: the phone has to look down once } */
    look(d, px, w, h, view, now, back) {
      const n = w * h; let lo = Infinity, hi = -Infinity, sane = true; if (tilt) view.tilt = tilt; if (angle) view.hfov = view.lens > 1 ? 2 * Math.atan(Math.tan(angle * RAD / 2) / view.lens) / RAD : angle; eyeAt = view.eye;
      for (let i = 0; i < n; i++) { const v = d[i]; if (v < lo) lo = v; if (v > hi) hi = v; if (v !== v) { sane = false; break; } }
      if (view.x === view.x && view.z === view.z && view.x !== undefined) { if (px0 === px0 && (view.x !== px0 || view.z !== pz0)) { mem.walk(view.x - px0, view.z - pz0); nigh.clear(); } px0 = view.x; pz0 = view.z; }
      const rgba = u8(back && back.rgba, n * 4); rgba.set(px); mem.tick(now); let light = 0, m = 0; for (let i = 0; i < n * 4; i += 28, m++) light += px[i] * 0.3 + px[i + 1] * 0.59 + px[i + 2] * 0.11; light /= m; mem.dim = Math.min(1, Math.max(0, (CLEAR - light) / (CLEAR - NIGHT))); if (!sane || !(hi - lo > 1e-6)) return { d: null, cut: null, rgba, w, h, fit: null, light, against: false, floor: false };
      const s = 255 / (hi - lo); for (let i = 0; i < n; i++) rgba[i * 4 + 3] = (d[i] - lo) * s + 0.5;
      if (kept) { const grey = new Uint8Array(n); for (let i = 0, k = 0; i < n; i++, k += 4) grey[i] = (px[k] * 77 + px[k + 1] * 151 + px[k + 2] * 28) >> 8; kept.push({ d: Float32Array.from(d), w, h, view: { ...view, tilt: undefined }, grey }); if (kept.length > SWEEP) thinOut(kept); }
      if (mem.looks && now - now0 > HELD) forget();                                    // nothing left that is new enough to hold on to
      let g = fitLook(d, w, h, view, mem.looks ? mem : null, last), lone = !mem.looks;
      if (!lone && !(g && g.known >= NOTHING)) { g = fitLook(d, w, h, view, null, last); lone = true; }      // turned away from all that is known, or walked too far from it
      const bare = (against, floor) => { const c = f32(back && back.cut, n), e = sharpen(d, px, w, h, 1, 0, near && near.length === n ? near : near = new Float32Array(n)); return { d: null, cut: nigh.add(e, w, h, view, now, cutFloor(e, w, h, view, c), c), rgba, w, h, fit: null, light, against, floor }; };
      if (lone && !enough(g)) return bare(false, !mem.looks);      // what a metre is, nobody has said yet: one look down at the floor does
      if (g && g.against && ++against >= AGAINST) forget();
      if (!g || !g.good) return bare(!!(g && g.against), false);
      last = g; against = 0; straighten(d, n, g); const out = sharpen(d, px, w, h, g.a, g.b, f32(back && back.d, n));
      if (!kept) { mem.put(d, w, h, view, g, now); now0 = now; }                                       // during the floor look nothing is remembered yet: it is put in at the end, when the lean is known
      return { d: out, cut: cutLook(out, w, h, view, g.reach > 0 ? 1 / g.reach : 0.4, mem, f32(back && back.cut, n)), rgba, w, h, fit: { a: g.a, b: g.b, lo, hi, floor: g.floor, mem: g.mem, reach: g.reach, sure: g.sure, good: true }, light, against: false, floor: false };
    },
    /** The floor look: floor(true), the player turns with the phone at the bare floor for about 3 s, floor(false, now).
     *  -> { ok, sure 0..1, why, looks, tilt, hfov (0: not found out), lensSure, known: not ok, but some looks of it are remembered all the same }. From then on every look knows the lean of the floor. */
    floor(on, now) {
      if (on) { kept = []; mem.clear(); last = null; tilt = null; against = 0; return null; }
      const S = kept; kept = null; if (!S || S.length < 2) { alone(S, now); return { ...none('too few looks'), known: mem.looks > 0 }; } const a = cameraAngle(S), wide = a && a.sure > LENS, f = wide ? a.look : floorLook(S), o = { ...none(f.why || ''), ok: f.ok, sure: f.sure, looks: S.length, known: false };
      if (a) { o.hfov = a.hfov; o.lensSure = a.sure; } if (wide) angle = a.hfov; if (!f.ok) { alone(S, now); o.known = mem.looks > 0; return o; }
      tilt = o.tilt = f.tilt; mem.clear(); S.forEach((l, i) => { const g = f.fits[i]; l.view.tilt = tilt; if (angle) l.view.hfov = angle; if (g.good) { mem.put(l.d, l.w, l.h, l.view, g, now); last = g; now0 = now; } }); return o;
    },
    /** All that is known by direction, copied out for the page: swapMemory() there; cut: the same as cutMemory() of cut.js makes it. old: a message that came back, its arrays are filled again. */
    memory(old) { mem.settle(); const { W, H, low, high, now, open, looks } = mem, o = { W, H, low, high, now, open, looks }; for (const k of CELLS) { const a = o[k] = old && old[k] && old[k].length === mem.n ? old[k] : new Float32Array(mem.n); a.set(mem[k]); } o.cut = cutMemory(mem, eyeAt, old && old.cut && old.cut.length === mem.n ? old.cut : new Float32Array(mem.n)); return o; },
    /** For tests: the memory itself. */
    peek(f) { f(mem); },
    clear() { mem.clear(); nigh.clear(); last = null; tilt = null; kept = null; against = 0; px0 = pz0 = NaN; },
  };
}
/** Too many looks of one sweep: the one goes that tells least, because its neighbour looks almost the same way. */
function thinOut(L) { let at = 1, least = Infinity; for (let i = 1; i < L.length - 1; i++) { const a = L[i - 1].view, b = L[i + 1].view, s = Math.abs(a.yaw - b.yaw) + Math.abs(a.pitch - b.pitch); if (s < least) { least = s; at = i; } } L.splice(at, 1); }
