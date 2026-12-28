// Prism Tag v2 - the scanned-look models of the blasters and the hands (SPEC 14.11): gun-<id>.js beside the page, made by
// forge/. Asked for when a blaster is carried or shown; until it is here, and wherever it cannot be had, the model built in
// code stands in. This file loads and unpacks; realgun.js makes a blaster of it.

/* global THREE */

/** Blasters that have a pack. Everything else keeps its built model. */
export const PACKED = { pulse: 1, forge: 1, trident: 1, meridian: 1, volt: 1, wasp: 1, cyclone: 1, spark: 1, hush: 1, buzz: 1, brute: 1, longshot: 1, skylark: 1, cadence: 1, scatter: 1, torrent: 1, monsoon: 1, edge: 1 };
/** What is thrown by hand comes the same way (nadehand.js). */
export const IN_HAND = { nade: 1, flash: 1 };
// How they come: the hands and the blaster in hand first, then what is carried, then what a menu shows; two at a time, and
// one that is slow or missing holds up nobody. A pack is opened a few milliseconds a frame and its pictures are decoded
// off the main thread and sent to the graphics chip one a frame, so one that arrives in the middle of a fight costs no
// hitch. What is no longer carried or shown is let go whole (keepPacks); it comes back from the browser's own store.
export const NOW = 0, CARRIED = 1, SHOWN = 2;                          // askPack: how soon it is needed
const LANES = 2, PATIENCE = 9000, AGAIN = 20000, TRIES = 3;
const KEYS = ['col', 'orm', 'nrm'];
const P = {};                        // id -> { state: 'wait' | 'asked' | 'came' | 'open' | 'gone', pri, data, work, tex }
let onReady = null, order = 0;
export function packsReady(f) { onReady = f; }
export const packState = (id) => (P[id] ? P[id].state : 'none');
const clock = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

/** Which of the waiting packs may be fetched now. list: [{ id, state, pri, no, at }]: the most urgent first, LANES at a
 *  time; what is needed at once goes beside the others, and one on its way for longer than PATIENCE no longer counts. */
export function nextPacks(list, now) {
  let busy = 0; for (const e of list) if (e.state === 'asked' && now - e.at < PATIENCE) busy++;
  const out = [];
  for (const e of list.filter((x) => x.state === 'wait').sort((a, b) => a.pri - b.pri || a.no - b.no)) if (e.pri === NOW || busy < LANES) { busy++; out.push(e.id); }
  return out;
}
/** Ask for a pack; `then` is told by packsReady when it can be used. The hands come along with the first blaster. */
export function askPack(id, pri = CARRIED) {
  if (id !== 'hands') { if (!PACKED[id] && !IN_HAND[id]) return; askPack('hands', NOW); }
  if (typeof document === 'undefined') return;
  let e = P[id];
  if (e && e.state === 'gone' && e.tries < TRIES && clock() - e.at > AGAIN) { e.state = 'wait'; e.tex = null; }      // no network a while ago: try again
  if (!e) e = P[id] = { id, state: 'wait', pri, no: ++order, at: 0, tries: 0, data: null, work: null, tex: null };
  if (pri < e.pri) e.pri = pri;
  if (e.state === 'wait') pump();
}
function pump() { for (const id of nextPacks(Object.values(P), clock())) fetchPack(P[id]); }
function fetchPack(e) {
  e.state = 'asked'; e.at = clock(); e.tries++;
  const have = () => window.PT_GUNS && window.PT_GUNS[e.id];
  const take = () => { if (P[e.id] !== e || e.state !== 'asked') return; const g = have(); if (g && g.v === 1) { e.state = 'came'; e.data = g; e.work = openSteps(g.mesh); } else e.state = 'gone'; };
  if (have()) { take(); return; }
  try {
    const s = document.createElement('script'), end = () => { s.remove(); pump(); }; s.src = 'gun-' + e.id + '.js'; s.async = true;
    s.onload = () => { take(); end(); }; s.onerror = () => { if (P[e.id] === e) e.state = 'gone'; end(); }; document.head.appendChild(s);
  } catch (x) { e.state = 'gone'; }
}
/** What the pack holds, or null while it is not here. */
export function pack(id) { const e = P[id]; return e && e.state === 'open' ? e.data : null; }
/** Its three pictures as textures; null until they are on the graphics chip. */
export function packTex(id) { const e = P[id]; return e && e.state === 'open' && e.tex && e.tex.n === 3 ? e.tex : null; }
/** Let go of every pack but these (and the hands). */
export function keepPacks(ids) {
  for (const id of Object.keys(P)) if (id !== 'hands' && !ids.includes(id)) {
    const e = P[id]; if (e.state === 'asked') continue;                // on its way: it is dropped the next time round
    if (e.tex) dropTex(e.tex); delete P[id]; if (window.PT_GUNS) delete window.PT_GUNS[id];
  }
}
export const packsHeld = () => Object.keys(P).filter((id) => P[id].state !== 'gone');
function dropTex(T) { T.gone = true; for (const k of KEYS) if (T[k]) { if (T[k].image && T[k].image.close) T[k].image.close(); T[k].dispose(); } }

/** One frame's share of the work that is waiting: up to ms milliseconds of unpacking, or one picture sent to the chip. */
export function stepPacks(ms, renderer) {
  const end = clock() + ms; let todo = null;
  for (const e of Object.values(P)) if ((e.state === 'came' || (e.tex && e.tex.up.length)) && (!todo || e.pri < todo.pri)) todo = e;
  if (!todo) return false;
  const e = todo;
  try {
    if (e.state === 'came') {
      for (;;) { const r = e.work.next(); if (r.done) { e.data = { ...e.data, mesh: r.value }; e.work = null; e.state = 'open'; e.tex = pictures(e); return true; } if (clock() >= end) return true; }
    }
    const T = e.tex, k = T.up.shift(); if (renderer && renderer.initTexture) renderer.initTexture(T[k]);
    if (++T.n === 3 && onReady) onReady(e.id);
  } catch (x) { e.state = 'gone'; e.tries = TRIES; if (typeof console !== 'undefined') console.warn('[gunpack]', e.id, x); }
  return true;
}
let ANISO = 4, SIDE = 1024;
/** How the pictures are made: anisotropy, and the longest side (weak phones get half, a quarter of the memory). Only the paint
 *  is read at its full sharpness on a slanted face: what the surface is made of (orm) does without, its bumps (nrm) with half.
 *  At 200 % no difference shows, and it pays for the wear the shader draws (realgun.js). */
export function packAniso(a) { ANISO = a; }
export function packSide(n) { SIDE = n; }
function pictures(e) {
  const T = { n: 0, up: [], col: null, orm: null, nrm: null, gone: false };
  for (const k of KEYS) {
    const t = T[k] = new THREE.Texture(); t.format = THREE.RGBFormat; t.flipY = false; t.anisotropy = k === 'orm' ? 1 : k === 'nrm' ? Math.min(2, ANISO) : ANISO; if (k === 'col') t.encoding = THREE.sRGBEncoding;
    t.onUpdate = () => { if (t.image && t.image.close) { t.image.close(); t.image = undefined; } };      // the chip has it: the copy here is given back
    paint(e, T, k);
  }
  return T;
}
let REDO = 0;
function paint(e, T, k, again) {
  return picture(e.data[k]).then((im) => { if (T.gone) { if (im.close) im.close(); return; } const t = T[k]; t.image = im; t.needsUpdate = true; if (!again) T.up.push(k); }, () => { if (!T.gone && !again) { e.state = 'gone'; e.tries = TRIES; } });
}
/** After the phone took the graphics chip away and gave it back: every picture once more. */
export function repaintPacks() { for (const e of Object.values(P)) if (e.tex) for (const k of KEYS) if (e.tex[k] && !e.tex.up.includes(k)) { REDO++; paint(e, e.tex, k, true).then(() => { REDO--; }); } }
/** Are they still being unpacked? Until then a blaster has nothing on. */
export const repainting = () => REDO > 0;
const plainImage = (src) => new Promise((done, no) => { const im = new Image(); im.onload = () => done(im); im.onerror = no; im.src = src; });
/** A data address to a decoded picture, off the main thread where the phone can. */
function picture(src) {
  if (typeof createImageBitmap !== 'function') return plainImage(src);
  try {
    const at = src.indexOf(','), blob = new Blob([bytesOf(src.slice(at + 1))], { type: src.slice(5, src.indexOf(';')) }), o = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
    return createImageBitmap(blob, o).then((b) => { if (Math.max(b.width, b.height) <= SIDE) return b; return createImageBitmap(b, { ...o, resizeWidth: SIDE, resizeHeight: SIDE, resizeQuality: 'medium' }).then((c) => { b.close(); return c; }, () => b); }).catch(() => plainImage(src));
  } catch (x) { return plainImage(src); }
}
const bytesOf = (b64) => { const s = atob(b64), z = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) z[i] = s.charCodeAt(i); return z; };
const run = (steps) => { for (;;) { const r = steps.next(); if (r.done) return r.value; } };

// ---------------------------------------------------------------- the mesh: deflated, one column after another, as differences
/** Unpack { n, t, lo, hi, names, skin, raw, data } into typed arrays. */
export function openMesh(m) { return run(openSteps(m)); }
/** The same in steps of about a millisecond (on a slow phone a few): a generator, its last value is the mesh. */
export function* openSteps(m) {
  const b = yield* inflateSteps(bytesOf(m.data), m.raw), n = m.n; let at = 0;
  const col = (N, two) => { const out = two ? new Uint16Array(N) : new Uint8Array(N), hi = at + N, mask = two ? 65535 : 255; let v = 0; for (let i = 0; i < N; i++) { const q = b[at + i] | (two ? b[hi + i] << 8 : 0); v = (v + (q & 1 ? -((q + 1) >> 1) : q >> 1)) & mask; out[i] = v; } at += two ? N * 2 : N; return out; };
  const pos = new Float32Array(n * 3), uv = new Uint16Array(n * 2), nrm = new Float32Array(n * 3), tan = new Float32Array(n * 3), sign = new Int8Array(n), part = new Uint8Array(n), kind = new Uint8Array(n);
  for (let c = 0; c < 3; c++) { const a = col(n, true), lo = m.lo[c], k = (m.hi[c] - lo) / 65535; for (let i = 0; i < n; i++) pos[i * 3 + c] = lo + a[i] * k; yield; }
  for (let c = 0; c < 2; c++) { const a = col(n, true); for (let i = 0; i < n; i++) uv[i * 2 + c] = a[i]; yield; }
  for (let c = 0; c < 3; c++) { const a = col(n, false); for (let i = 0; i < n; i++) nrm[i * 3 + c] = (a[i] - 127) / 127; yield; }
  const f = col(n, false); for (let i = 0; i < n; i++) { part[i] = f[i] & 15; kind[i] = (f[i] >> 4) & 7; sign[i] = f[i] & 128 ? -1 : 1; }
  const out = { n, t: m.t, names: m.names, pos, uv, nrm, tan, sign, part, kind };
  if (m.skin) { out.bones = new Uint8Array(n * 4); out.weights = new Float32Array(n * 4); for (const [d, k] of [[out.bones, 1], [out.weights, 1 / 255]]) for (let c = 0; c < 4; c++) { const a = col(n, false); for (let i = 0; i < n; i++) d[i * 4 + c] = a[i] * k; } }
  const ix = col(m.t * 3, true), index = out.index = new Uint16Array(m.t * 3); let next = 0;
  for (let i = 0; i < index.length; i++) { const v = next - ix[i]; index[i] = v; if (v === next) next++; }
  yield; yield* tangents(out);
  return out;
}
/** Tangents from positions and uv, weighted by corner angle like the baker does (vertices are already split at every seam). */
function* tangents({ pos, uv, nrm, tan, index }) {
  const e = new Float64Array(6), p = (i, c) => pos[i * 3 + c];
  for (let t = 0; t < index.length; t += 3) {
    if (t % 2400 === 2397) yield;
    const v = [index[t], index[t + 1], index[t + 2]], [a, b, c] = v, u1 = uv[b * 2] - uv[a * 2], v1 = uv[b * 2 + 1] - uv[a * 2 + 1], u2 = uv[c * 2] - uv[a * 2], v2 = uv[c * 2 + 1] - uv[a * 2 + 1], s = Math.sign(u1 * v2 - u2 * v1);
    for (let k = 0; k < 3; k++) e[k] = ((p(b, k) - p(a, k)) * v2 - (p(c, k) - p(a, k)) * v1) * s;
    for (let q = 0; q < 3; q++) {
      const o = v[q], l = v[(q + 1) % 3], r = v[(q + 2) % 3]; let en = 0, ln = 0, rn = 0, ll = 0, rr = 0, lr = 0, ee = 0;
      for (let k = 0; k < 3; k++) { const n = nrm[o * 3 + k]; en += e[k] * n; ln += (p(l, k) - p(o, k)) * n; rn += (p(r, k) - p(o, k)) * n; }
      for (let k = 0; k < 3; k++) { const n = nrm[o * 3 + k], x = p(l, k) - p(o, k) - ln * n, y = p(r, k) - p(o, k) - rn * n; e[3 + k] = e[k] - en * n; ee += e[3 + k] * e[3 + k]; ll += x * x; rr += y * y; lr += x * y; }
      const w = Math.acos(Math.max(-1, Math.min(1, lr / (Math.sqrt(ll * rr) || 1)))) / (Math.sqrt(ee) || 1);
      for (let k = 0; k < 3; k++) tan[o * 3 + k] += e[3 + k] * w;
    }
  }
  for (let i = 0; i < tan.length; i += 3) { const l = Math.hypot(tan[i], tan[i + 1], tan[i + 2]) || 1; tan[i] /= l; tan[i + 1] /= l; tan[i + 2] /= l; }
}
/** A deflated, delta-coded column of n bytes. */
export function openBytes(data, n) {
  const b = inflate(bytesOf(data), n); let v = 0; for (let i = 0; i < n; i++) { const q = b[i]; v = (v + (q & 1 ? -((q + 1) >> 1) : q >> 1)) & 255; b[i] = v; }
  return b;
}
/** Plain inflate (RFC 1951) of a whole block of known size: no stream interface on every phone we serve. */
export function inflate(src, size) { return run(inflateSteps(src, size)); }
function* inflateSteps(src, size) {
  const out = new Uint8Array(size); let ip = 0, op = 0, hold = 0, have = 0;
  const bits = (n) => { while (have < n) { hold |= src[ip++] << have; have += 8; } const v = hold & ((1 << n) - 1); hold >>>= n; have -= n; return v; };
  const tree = (len) => { const count = new Uint16Array(16), off = new Uint16Array(16), sym = new Uint16Array(len.length); for (const l of len) count[l]++; count[0] = 0; for (let i = 1; i < 16; i++) off[i] = off[i - 1] + count[i - 1]; for (let i = 0; i < len.length; i++) if (len[i]) sym[off[len[i]]++] = i; return { count, sym }; };
  const read = (t) => { let code = 0, first = 0, at = 0; for (let l = 1; l < 16; l++) { code |= bits(1); const c = t.count[l]; if (code - c < first) return t.sym[at + code - first]; at += c; first = (first + c) << 1; code <<= 1; } throw new Error('bad pack'); };
  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258], LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577], DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  for (let last = 0; !last;) {
    last = bits(1); const type = bits(2); let lit, dist;
    if (type === 0) { hold = have = 0; const n = src[ip] | (src[ip + 1] << 8); ip += 4; out.set(src.subarray(ip, ip + n), op); ip += n; op += n; continue; }
    if (type === 1) { const l = new Uint8Array(288).fill(8); l.fill(9, 144, 256); l.fill(7, 256, 280); lit = tree(l); dist = tree(new Uint8Array(30).fill(5)); }
    else {
      const nl = bits(5) + 257, nd = bits(5) + 1, nc = bits(4) + 4, cl = new Uint8Array(19), O = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]; for (let i = 0; i < nc; i++) cl[O[i]] = bits(3);
      const t = tree(cl), len = new Uint8Array(nl + nd); for (let i = 0; i < len.length;) { const s = read(t); if (s < 16) { len[i++] = s; continue; } const v = s === 16 ? len[i - 1] : 0; let n = s === 16 ? 3 + bits(2) : s === 17 ? 3 + bits(3) : 11 + bits(7); while (n--) len[i++] = v; }
      lit = tree(len.subarray(0, nl)); dist = tree(len.subarray(nl));
    }
    for (let rest = op + 12000; ;) {
      if (op > rest) { rest = op + 12000; yield; }
      let s = read(lit); if (s < 256) { out[op++] = s; continue; } if (s === 256) break;
      s -= 257; let n = LB[s] + bits(LE[s]); const d = read(dist), back = DB[d] + bits(DE[d]); for (; n--; op++) out[op] = out[op - back];
    }
  }
  return out;
}
