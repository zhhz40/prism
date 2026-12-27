// Real cover without a network, for tools/artest.cjs cover: a made-up room of flat boxes whose true distances are known exactly, a stand-in for
// the depth network that answers with them as the network would (nearer is larger, in a measure of its own), and the check of the picture on the
// screen against the truth, pixel by pixel. All after the network is the game's own code: the floor look, the metres, the memory, the cut, the chip.
//   const E = await makeEyesIn(ROOM);  await E.put(page);      before the match: Depth of that page is the stand-in. ROOM may also be a function: metres along a direction (X, Y, Z) from the eye
//   E.how.light, E.how.silent, E.how.wall, E.how.wait          the camera's brightness; no answers; a wall this near everywhere; s between two looks
//   await E.judge(page, id)                                    the figure on the screen against the truth -> { all, cut, shown, .. }
const path = require('path'), { pathToFileURL } = require('url'), DEG = Math.PI / 180, W = 322, H = 182, EYE = 1.62;
// x right, y up from the floor, z back (the phone's own north is -z); the phone stands at 0, 0 and is held EYE above the floor
const ROOM = { box: [-3.6, 0, -6.2, 3.6, 2.6, 2.5], things: [
  { name: 'sofa', at: [-1.7, 0, -3.8, 0.5, 0.85, -2.9] },
  { name: 'wardrobe', at: [1.5, 0, -3.3, 2.7, 2.1, -2.7] },
] };

/** Metres from the eye along a direction of any length to the first thing of the room. */
function along(room, X, Y, Z) {
  const l = Math.hypot(X, Y, Z), d = [X / l, Y / l, Z / l], o = [0, EYE, 0]; let best = Infinity;
  { const b = room.box; let t = Infinity; for (let i = 0; i < 3; i++) if (d[i] > 1e-9) t = Math.min(t, (b[i + 3] - o[i]) / d[i]); else if (d[i] < -1e-9) t = Math.min(t, (b[i] - o[i]) / d[i]); best = t; }
  for (const { at: b } of room.things) { let lo = 0, hi = Infinity; for (let i = 0; i < 3; i++) { if (Math.abs(d[i]) < 1e-9) { if (o[i] < b[i] || o[i] > b[i + 3]) hi = -1; continue; } const p = (b[i] - o[i]) / d[i], q = (b[i + 3] - o[i]) / d[i]; lo = Math.max(lo, Math.min(p, q)); hi = Math.min(hi, Math.max(p, q)); } if (hi > lo && lo > 0) best = Math.min(best, lo); }
  return best;
}
/** World from camera, as Engine.poseAR turns it. */
function turnOf(yaw, pitch, roll) {
  const a = -yaw * DEG, b = pitch * DEG, c = -(roll || 0) * DEG, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c);
  return [ca * cc + sa * sb * sc, -ca * sc + sa * sb * cc, sa * cb, cb * sc, cb * cc, -sb, -sa * cc + ca * sb * sc, sa * sc + ca * sb * cc, ca * cb];
}

/** Runs in the page: the game's Depth, with the answers from outside. */
function standIn() {
  const D = window.__pt.mods.Depth, T = window.__cover = { looks: 0, stops: 0, clears: 0, floors: [], asked: 0, gets: 0, have: true, can: { route: 'cpu', why: '' }, slow: 0 }, bytes = (s) => { const b = atob(s), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  let user = null, busy = false, next = 0, sweep = false, halt = false, gen = 0, still = { yaw: NaN, at: 0, n: 0, off: null }; const view = {}, mem = (m) => { const o = { ...m }; for (const k in o) if (o[k] && o[k].b64) { const u = bytes(o[k].b64); o[k] = o[k].f ? new Float32Array(u.buffer) : u; } return o; };
  Object.assign(D, {
    can: async () => { T.asked++; return T.can; }, has: async () => T.have, size: () => ({ wire: 25.6e6, disk: 36e6 }), left: async () => 25.6e6, warm: async () => {}, words: () => '', halt: () => { halt = true; }, again: () => { D.state = 'rest'; }, forget: async () => { T.have = false; },
    get: async (on) => { T.gets++; halt = false; for (let i = 1; i <= 20; i++) { await new Promise((r) => setTimeout(r, T.slow || 60)); if (halt) return { ok: false, why: 'stopped' }; on({ part: i / 20, done: i, total: 20 }); } T.have = true; return { ok: true, why: '' }; },
    start: async (u) => { user = u; gen++; sweep = false; D.state = 'on'; D.why = ''; D.ms = 100; D.looks = 0; return true; }, stop: () => { if (user) T.stops++; user = null; gen++; D.state = 'rest'; }, clear: () => { T.clears++; sweep = false; window.__coverDo('clear'); },
    update: (now) => {
      // how far the page's turn is from the phone's: always the same, so it is taken while the phone is held still. In the middle of a turn, on a busy machine, the page is some degrees behind, and the picture would show the room turned by that much
      const at = window.__phone.yaw; if (at !== still.yaw) { still.yaw = at; still.at = now; still.n = 0; } else if (++still.n > 5 && now - still.at > 0.4) still.off = window.__pt.G.pose.turn - at;
      if (!user || busy || now < next) return; const t = now - 0.05; if (!user.poseAt(t, view)) return; busy = true; const g = gen, v = { ...view, ratio: 322 / 182 }, off = T.off !== undefined ? T.off : still.off !== null ? still.off : window.__pt.G.pose.turn - at;
      window.__coverDo('look', { view: v, now, off, sweep }).then((a) => {
        busy = false; next = performance.now() / 1000 + (a.wait || 0.2); if (g !== gen || !user || a.silent) return; T.looks++; D.looks++;
        user.onAnswer({ d: null, cut: a.cut ? new Float32Array(bytes(a.cut).buffer) : null, w: a.w, h: a.h, view: v, fit: a.fit, light: a.light, against: a.against, floor: a.floor, ms: 100, all: 110, at: t }); if (a.mem && user.onMemory) user.onMemory(mem(a.mem));
      });
    },
    floor: (on) => { if (on) { if (!user) return false; sweep = true; window.__coverDo('floor', { on: true, now: performance.now() / 1000 }); return true; } return window.__coverDo('floor', { on: false, now: performance.now() / 1000 }).then((f) => { sweep = false; T.floors.push(f && { ok: f.ok, sure: f.sure }); if (f && f.mem && user) user.onMemory(mem(f.mem)); return f; }); },
  });
  Object.defineProperty(D, 'key', { get: () => 'made-up', configurable: true }); D.state = 'rest'; return true;
}

/** Runs in the page: one frame of the game with real things and one without, of one figure alone; what is drawn where in both: how much it covers, with `light` also how bright it is (a glow covers nothing). */
function twoPictures(o) {
  const pt = window.__pt, R = pt.ctx.R, G = pt.G, E = pt.mods.Engine, cover = R.scene.getObjectByName('cover'), c = R.renderer.domElement, w = c.width, h = c.height, g = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true });
  const hide = []; const off = (q) => { if (q && q.visible) { q.visible = false; hide.push(q); } }; if (!o.hands) off(R.viewScene); R.scene.traverse((q) => { if (/^fx-|^cover-dots/.test(q.name || '') || (o.bare && q.isMesh && q.renderOrder >= 25)) off(q); });
  const take = () => { E.render(0, performance.now() / 1000); g.clearRect(0, 0, w, h); g.drawImage(c, 0, 0); const a = g.getImageData(0, 0, w, h).data, u = new Uint8Array(w * h); for (let i = 0; i < u.length; i++) u[i] = o.light ? Math.max(a[i * 4], a[i * 4 + 1], a[i * 4 + 2], a[i * 4 + 3]) : a[i * 4 + 3]; return u; };
  const was = cover.visible, x0 = (v) => { let s = ''; for (let i = 0; i < v.length; i += 32768) s += String.fromCharCode.apply(null, v.subarray(i, i + 32768)); return btoa(s); };
  cover.visible = false; const bare = take(); cover.visible = was; const cut = take(); for (const q of hide) q.visible = true;
  const q = o.id && G.players.get(o.id), e = R.camera.projectionMatrix.elements, f = window.__phone;
  return { w, h, bare: x0(bare), cut: x0(cut), tx: 1 / e[0], ty: 1 / e[5], phone: [f.yaw, f.pitch, f.roll], north: G.pose.yaw - f.yaw, at: q ? [q.rx - G.self.x, q.rz - G.self.z] : null, pose: [G.pose.yaw, G.pose.pitch, G.pose.roll], state: pt.mods.Room.state, chip: pt.mods.Room.debug().cover };
}

const b64 = (a) => Buffer.from(a.buffer, a.byteOffset, a.byteLength).toString('base64'), un = (s) => new Uint8Array(Buffer.from(s, 'base64'));
async function makeEyesIn(room = ROOM) {
  const { makeEyes } = await import(pathToFileURL(path.join(__dirname, '..', 'src', 'room', 'see.js'))), eyes = makeEyes(), n = W * H, how = { light: 120, silent: false, wall: 0, wait: 0.15, seed: 1 };
  const pack = (m) => { const o = {}; for (const [k, v] of Object.entries(m)) o[k] = ArrayBuffer.isView(v) ? { b64: b64(v), f: v instanceof Float32Array } : v; return o; };
  const far = (X, Y, Z) => (how.wall ? how.wall : typeof room === 'function' ? room(X, Y, Z) : along(room, X, Y, Z));
  function look({ view, now, off, sweep }) {
    if (how.silent) return { silent: true, wait: how.wait }; const M = turnOf(view.yaw - off, view.pitch, view.roll), tx = Math.tan(view.hfov * DEG / 2), ty = tx * H / W, d = new Float32Array(n), px = new Uint8Array(n * 4); let hi = 0;
    for (let j = 0, o = 0; j < H; j++) for (let i = 0; i < W; i++, o++) { const x = (2 * (i + 0.5) / W - 1) * tx, y = (1 - 2 * (j + 0.5) / H) * ty; d[o] = Math.hypot(x, y, 1) / far(M[0] * x + M[1] * y - M[2], M[3] * x + M[4] * y - M[5], M[6] * x + M[7] * y - M[8]); if (d[o] > hi) hi = d[o]; }
    // the picture has its edges where the distances have them; the network smears its answer over a few points and speaks in a measure of its own
    for (let o = 0; o < n; o++) { const v = Math.min(255, how.light * (0.6 + 0.8 * d[o] / hi)); px[o * 4] = px[o * 4 + 1] = px[o * 4 + 2] = v; px[o * 4 + 3] = 255; } const s = new Float32Array(n), a = 0.8 + 0.4 * ((how.seed = how.seed * 16807 % 2147483647) / 2147483647);
    for (let j = 0; j < H; j++) for (let i = 0; i < W; i++) { let v = 0, k = 0; for (let y = Math.max(0, j - 1); y <= Math.min(H - 1, j + 1); y++) for (let x = Math.max(0, i - 1); x <= Math.min(W - 1, i + 1); x++) { v += d[y * W + x]; k++; } s[j * W + i] = (v / k / hi - 0.05) * a; }
    const r = eyes.look(s, px, W, H, view, now, null), m = r.fit && !sweep ? pack(eyes.memory(null)) : null; return { cut: r.cut ? b64(r.cut) : null, w: W, h: H, fit: r.fit, light: r.light, against: r.against, floor: r.floor, mem: m, wait: how.wait };
  }
  const E = { how, along: far, async put(page) {
    await page.exposeFunction('__coverDo', (what, a) => { if (what === 'look') return look(a); if (what === 'clear') { eyes.clear(); return null; } const f = eyes.floor(a.on, a.now); return f ? { ok: f.ok, sure: f.sure, why: f.why, tilt: f.tilt, hfov: f.hfov, lensSure: f.lensSure, mem: f.ok ? pack(eyes.memory(null)) : null } : null; });
    await page.evaluate(standIn);
  },
  /** The figure's points on the screen: how many should be hidden and are not, how many should be seen and are not. Points within `edge` pixels of a true edge are counted apart. */
  async judge(page, id, o = {}) {
    const P = await page.evaluate(twoPictures, { id, bare: true }), { w, h, tx, ty } = P, A = un(P.bare), B = un(P.cut), M = turnOf(P.phone[0], P.phone[1], P.phone[2]), n = P.north * DEG, cn = Math.cos(n), sn = Math.sin(n), at = [P.at[0] * cn + P.at[1] * sn, P.at[1] * cn - P.at[0] * sn], D = Math.hypot(at[0], at[1]), e = o.edge === undefined ? 3 : o.edge;
    const T = new Uint8Array(w * h), r = { all: 0, open: 0, hid: 0, cut: 0, shown: 0, edgeCut: 0, edgeShown: 0, state: P.state, d: +D.toFixed(2), px: w * h, north: +P.north.toFixed(2) };
    for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) { const x = (2 * (i + 0.5) / w - 1) * tx, y = (1 - 2 * (j + 0.5) / h) * ty, X = M[0] * x + M[1] * y - M[2], Y = M[3] * x + M[4] * y - M[5], Z = M[6] * x + M[7] * y - M[8], l = Math.hypot(X, Y, Z), c = (X * at[0] + Z * at[1]) / D; T[k] = c > 0 && far(X, Y, Z) < D * l / c - 0.2 ? 1 : 0; }      // hidden: the real thing is nearer than the upright plane the figure stands in
    for (let j = 0, k = 0; j < h; j++) for (let i = 0; i < w; i++, k++) {
      if (A[k] < 200) continue; r.all++; const t = T[k], gone = B[k] < 128; let near = false; for (const [a, b] of [[-e, 0], [e, 0], [0, -e], [0, e], [-e, -e], [e, e], [-e, e], [e, -e]]) { const x = i + a, y = j + b; if (x >= 0 && y >= 0 && x < w && y < h && T[y * w + x] !== t) near = true; }
      if (t) r.hid++; else r.open++; if (t && !gone) { if (near) r.edgeShown++; else r.shown++; } else if (!t && gone) { if (near) r.edgeCut++; else r.cut++; }
    }
    return r;
  } };
  return E;
}
module.exports = { makeEyesIn, ROOM, along, twoPictures, un, EYE };
