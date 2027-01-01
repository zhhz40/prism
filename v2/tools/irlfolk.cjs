// The page's side of tools/irlset.cjs (the kit for play with real friends): what runs inside the test pages, after fakePhone, fakeRoom and the clock.
//   folk     people in the pretend camera picture: photographs of whole people who stand on the ground at a true place in metres; the finder on the page's clock;
//            the line between the phones; where the friends truly are and where the game draws its marks
//   camera   the camera's own picture on the glass, and every animation of the page on our clock
// Nothing here is part of the game.
//
// A place is [x, z] in metres from my phone: x to the right (east), z back (south), as in the game. Yaw 0 looks at -z, clockwise.
// People: { id, photo, h (metres), keys: [[seconds, x, z], ...], t0 (page time of second 0), swing: legs move while they walk, face: 'me' or degrees }

/** Runs in every page. cfg: { me, eye, people, look: 'real' | ms, truth, lib, model, light, grain, gain, shade, sun: [from north, high], wall: { from, to, m }, noBlur, lat, lon } */
function folk(cfg) {
  if (!/^http/.test(location.protocol)) return;
  const D = Math.PI / 180, R = window.__room, C = window.__clock, P = window.__phone, W = window.__irl = { cfg, people: cfg.people, wall: cfg.wall || null, out: [], jobs: [], took: [], show: true };
  const EAST = 111320 * Math.cos(cfg.lat * D), NORTH = 110540;

  // ---- where everybody is. The line through the keys is smoothed over 0.3 s: nobody starts or stops at once
  const line = (K, s) => { let i = 0; while (i < K.length - 2 && s > K[i + 1][0]) i++; const a = K[i], b = K[Math.min(K.length - 1, i + 1)], u = Math.max(0, Math.min(1, (s - a[0]) / Math.max(1e-6, b[0] - a[0]))); let way = 0; for (let j = 0; j < i; j++) way += Math.hypot(K[j + 1][1] - K[j][1], K[j + 1][2] - K[j][2]); return [a[1] + (b[1] - a[1]) * u, a[2] + (b[2] - a[2]) * u, way + Math.hypot(b[1] - a[1], b[2] - a[2]) * u]; };
  /** Where p stands at page time t (ms) -> { x, z, way: metres walked, v: metres a second, dx: to which side as I see it } */
  W.at = (p, t) => { const s = (t - (p.t0 || 0)) / 1000, o = [0, 0, 0], q = (at) => { const r = [0, 0, 0]; for (let i = -3; i <= 3; i++) { const k = line(p.keys, at + i * 0.05); for (let j = 0; j < 3; j++) r[j] += k[j] / 7; } return r; }; const a = q(s), b = q(s - 0.05); o[0] = a[0]; o[1] = a[1]; const l = Math.hypot(a[0], a[1]) || 1; return { x: a[0], z: a[1], way: a[2], v: (a[2] - b[2]) / 0.05, m: l, dx: ((a[0] - b[0]) * -a[1] + (a[1] - b[1]) * a[0]) / l }; };
  /** Another way for somebody, from now on. */
  W.dress = (id, o) => { Object.assign(W.people.find((q) => q.id === id), { swing: false, gain: 1, flip: false }, o); };
  W.walk = (id, keys) => { const p = W.people.find((q) => q.id === id); p.keys = keys; p.t0 = C.t; };
  const turnOf = (w) => { const a = -w.yaw * D, b = w.pitch * D, c = -w.roll * D, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c); return [[ca * cc + sa * sb * sc, -ca * sc + sa * sb * cc, sa * cb], [cb * sc, cb * cc, -sb], [-sa * cc + ca * sb * sc, sa * sc + ca * sb * cc, ca * cb]]; };      // as realroom's draw
  /** A place (x, y up from my phone, z) in the picture of a camera that points at w -> [x, y] in its dots, or null behind it. */
  W.dot = (w, x, y, z) => { const m = turnOf(w), a = m[0][0] * x + m[1][0] * y + m[2][0] * z, b = m[0][1] * x + m[1][1] * y + m[2][1] * z, c = m[0][2] * x + m[1][2] * y + m[2][2] * z; if (c > -0.05) return null; const f = R.canvas.width / 2 / Math.tan(R.cfg.hfov * D / 2); return [R.canvas.width / 2 + a / -c * f, R.canvas.height / 2 - b / -c * f]; };
  /** How much of somebody at this place the wall hides, 0..1. */
  const hidden = (q, half) => { const w = W.wall; if (!w || q.m <= w.m) return 0; const b = Math.atan2(q.x, -q.z) / D, h = Math.atan2(half, q.m) / D, over = Math.min(b + h, w.to) - Math.max(b - h, w.from); return Math.max(0, Math.min(1, over / (2 * h))); };
  /** The person as the picture that is shown now has them: in the picture's own dots. */
  W.inPicture = (p) => { const w = R.shown; if (!w) return null; const at = (w.at - R.cfg.camLag) * 1000, q = W.at(p, at), me = mine(); if (me) { const o = W.at(me, at); q.x -= o.x; q.z -= o.z; q.m = Math.hypot(q.x, q.z); } const top = W.dot(w, q.x, p.h - cfg.eye, q.z), foot = W.dot(w, q.x, -cfg.eye, q.z); return top && foot ? { x: (top[0] + foot[0]) / 2, top: top[1], foot: foot[1], m: q.m, v: q.v, hid: hidden(q, 0.25) } : null; };

  // ---- the picture: the people over the panorama, the furthest first
  const VS = 'attribute vec2 a; attribute vec4 b; attribute vec3 c; varying vec2 q; varying vec3 d; void main() { q = a; d = c; gl_Position = b; }';
  const FS = 'precision highp float; varying vec2 q; varying vec3 d; uniform sampler2D t; uniform vec4 G, H, N, B; uniform vec2 S; uniform int k;\n' +
    'float h(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }\n' +
    'vec4 one(vec2 p) { float s = mix(1.0, H.y, smoothstep(0.52, 0.92, p.y)), x = H.x + (p.x - H.x) / s; return x < 0.0 || x > 1.0 || p.y < 0.0 || p.y > 1.0 ? vec4(0.0) : texture2D(t, vec2(x, p.y) * S, H.z); }\n' +
    'void main() { float lon = atan(d.x, -d.z), cut = B.w > 0.5 ? smoothstep(B.x - B.z, B.x + B.z, lon) * (1.0 - smoothstep(B.y - B.z, B.y + B.z, lon)) : 0.0, open = 1.0 - cut;\n' +
    '  if (k == 1) { vec2 r = q * 2.0 - 1.0; gl_FragColor = vec4(0.0, 0.0, 0.0, G.a * exp(-2.6 * dot(r, r)) * smoothstep(1.0, 0.8, length(r)) * open); return; }\n' +
    '  if (k == 2) { float s = 0.0; for (int i = -2; i <= 2; i++) for (int j = -1; j <= 1; j++) s += one(q + vec2(float(i) * 0.03, float(j) * 0.012)).a; gl_FragColor = vec4(0.0, 0.0, 0.0, G.a * s / 15.0 * open); return; }\n' +
    '  vec4 c = vec4(0.0); for (int i = 0; i < 5; i++) c += one(q + vec2((float(i) / 4.0 - 0.5) * H.w, 0.0)) / 5.0;\n' +
    '  vec3 l = pow(max(c.rgb / max(c.a, 0.004), 0.0), vec3(2.2)) * G.rgb; l = pow(l, vec3(1.0 / 2.2)) * N.z; l += (h(gl_FragCoord.xy + N.x) + h(gl_FragCoord.yx - N.x * 1.7) - 1.0) * N.y; gl_FragColor = vec4(l, c.a * open); }';
  let gp = null, U = null, vb = null; const tex = {}, F = new Float32Array(4 * 9);
  const load = () => Promise.all(Object.entries(cfg.photos || {}).map(([name, M]) => new Promise((ok, no) => { const im = new Image(); im.onerror = () => no(new Error('no photo of a person: ' + name)); im.onload = () => { const c = document.createElement('canvas'); c.width = 512; c.height = 1024; const k = 1000 / M.h; c.getContext('2d').drawImage(im, 0, 0, M.w * k, 1000); tex[name] = { c, u: M.w * k / 512, v: 1000 / 1024, M, ratio: M.w / M.h, k: null }; ok(); }; im.src = '/__people/' + name + '.png'; })));
  W.ready = false; if (cfg.draw) load().then(() => { W.ready = true; }, (e) => { W.ready = true; R.error = String(e && e.message || e); }); else W.ready = true;
  const build = (gl) => {
    const sh = (k, s) => { const o = gl.createShader(k); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; };
    gp = gl.createProgram(); gl.attachShader(gp, sh(gl.VERTEX_SHADER, VS)); gl.attachShader(gp, sh(gl.FRAGMENT_SHADER, FS)); ['a', 'b', 'c'].forEach((n, i) => gl.bindAttribLocation(gp, i, n)); gl.linkProgram(gp); vb = gl.createBuffer(); U = {}; for (const n of ['G', 'H', 'N', 'B', 'S', 'k']) U[n] = gl.getUniformLocation(gp, n);
  };
  const upload = (gl, T) => { T.k = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, T.k); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, true); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, T.c); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.generateMipmap(gl.TEXTURE_2D); for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v); };
  if (cfg.draw) R.also = (gl, o) => {
    if (!W.ready || !W.show || !W.people.length) return; if (!gp) build(gl); const m = o.m, at = o.t * 1000 - R.cfg.camLag * 1000, eye = cfg.eye;
    gl.useProgram(gp); gl.bindBuffer(gl.ARRAY_BUFFER, vb); gl.enable(gl.BLEND); gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA); for (let i = 0; i < 3; i++) gl.enableVertexAttribArray(i);
    const corner = (i, u, v, x, y, z) => { const a = m[0][0] * x + m[1][0] * y + m[2][0] * z, b = m[0][1] * x + m[1][1] * y + m[2][1] * z, c = -(m[0][2] * x + m[1][2] * y + m[2][2] * z); F.set([u, v, a / o.tx, b / o.ty, c * 0.99, c, x, y, z], i * 9); };
    const go = (kind) => { gl.uniform1i(U.k, kind); gl.bufferData(gl.ARRAY_BUFFER, F, gl.STREAM_DRAW); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 36, 0); gl.vertexAttribPointer(1, 4, gl.FLOAT, false, 36, 8); gl.vertexAttribPointer(2, 3, gl.FLOAT, false, 36, 24); gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); };
    const all = W.people.filter((p) => p.photo && tex[p.photo]).map((p) => ({ p, q: W.at(p, at) })).sort((a, b) => b.q.m - a.q.m);
    for (const pass of [0, 1]) for (const { p, q } of all) {
      const T = tex[p.photo], M = T.M, b = Math.atan2(q.x, -q.z), rx = Math.cos(b), rz = Math.sin(b), way = q.way + (p.step || 0), f = p.swing ? 0.3 + 0.7 * Math.abs(Math.cos(way / 0.75 * Math.PI)) : 1, wall = W.wall && q.m > W.wall.m ? [W.wall.from * D, W.wall.to * D, 0.0009, 1] : [0, 0, 1, 0];
      if (!T.k) upload(gl, T); gl.bindTexture(gl.TEXTURE_2D, T.k); gl.uniform4f(U.B, ...wall); gl.uniform2f(U.S, T.u, T.v);
      const high = p.h * M.h / (M.foot - M.top), wide = high * T.ratio, flip = p.swing ? (q.dx < -0.02 ? -1 : q.dx > 0.02 ? 1 : p.last || 1) : p.flip ? -1 : 1; if (p.swing) p.last = flip;
      const left = -M.x / M.w * wide, low = -(1 - M.foot / M.h) * high, bob = p.swing && q.v > 0.2 ? 0.035 * (1 - f) : 0;
      if (pass === 0) {
        gl.uniform4f(U.G, 0, 0, 0, cfg.shade); gl.uniform4f(U.H, M.hip / M.w, f, 0, 0);      // a soft shade under the feet
        for (const [r, s] of [[0.62, 0.42], [0.3, 0.2]]) { const c = [[-1, -1], [1, -1], [-1, 1], [1, 1]]; c.forEach(([i, j], k) => { const across = i * r * (0.6 + 0.4 * f), deep = j * s; corner(k, (i + 1) / 2, (j + 1) / 2, q.x + rx * across + Math.sin(b) * deep, -eye + 0.002, q.z + rz * across - Math.cos(b) * deep); }); go(1); }
        if (cfg.sun) {                                         // and the shadow the sun of the picture throws: his outline laid on the ground
          const az = (cfg.sun[0] + 180) * D, len = 1 / Math.tan(cfg.sun[1] * D), sx = Math.cos(az), sz = Math.sin(az), dx = Math.sin(az), dz = -Math.cos(az); gl.uniform4f(U.G, 0, 0, 0, cfg.sunShade || 0.6); gl.uniform4f(U.H, M.hip / M.w, f, 2, 0);
          [[0, 1], [1, 1], [0, 0], [1, 0]].forEach(([u, v], k) => { const a = (left + u * wide) * flip, h = (low + (1 - v) * high) * len; corner(k, u, v, q.x + sx * a + dx * h, -eye + 0.004, q.z + sz * a + dz * h); }); go(2);
        }
        continue;
      }
      const g = (p.gain || 1), G = cfg.gain; gl.uniform4f(U.G, G[0] * g, G[1] * g, G[2] * g, 1); gl.uniform4f(U.N, R.cfg.grain ? o.t % 7 : 0, R.cfg.grain / 255, R.cfg.light, 0);
      const turn = ((o.w.yaw - o.v.yaw + 540) % 360 - 180) * D, slip = R.cfg.expo ? (q.dx * R.cfg.expo - turn * q.m) / wide : 0;      // the open shutter smears whoever walks, and everybody when the phone turns
      gl.uniform4f(U.H, M.hip / M.w, f, 0.35, Math.min(0.5, Math.abs(slip)));
      [[0, 1], [1, 1], [0, 0], [1, 0]].forEach(([u, v], k) => { const a = (left + u * wide) * flip, y = -eye + low + (1 - v) * high + bob; corner(k, u, v, q.x + rx * a, y, q.z + rz * a); }); go(0);
    }
    gl.disable(gl.BLEND); for (let i = 1; i < 3; i++) gl.disableVertexAttribArray(i);
  };

  // ---- the finder: the game's own worker, on our clock. It gets the picture at once and the page hears of it `look` ms later, however long this machine took;
  // look 'real': as long as it did take. truth: nobody looks, the true box is handed over
  const crops = new WeakMap(), bits = new WeakMap(), Real = window.Worker;
  { const k = CanvasRenderingContext2D.prototype, real = k.drawImage; k.drawImage = function (s, ...a) { if (s instanceof HTMLVideoElement && a.length === 8) crops.set(this.canvas, a); return real.call(this, s, ...a); }; }
  { const real = window.createImageBitmap; window.createImageBitmap = (s, ...a) => { const crop = s && crops.get(s), shown = R.shown, q = real.call(window, s, ...a); if (!crop) return q; C.busy++; const end = () => C.later(() => { C.busy--; }, 0); return q.then((b) => { bits.set(b, { crop, shown }); end(); return b; }, (e) => { end(); throw e; }); }; }
  const trueList = (job) => { const list = [], [sx, sy, sw, sh] = job.crop, was = R.shown; R.shown = job.shown; for (const p of W.people) { const b = p.id === cfg.me ? null : W.inPicture(p); if (!b || b.hid > 0.75 || b.m < 0.3) continue; const h = b.foot - b.top, w = h * 0.3, x0 = Math.max(0, (b.x - w / 2 - sx) / sw), x1 = Math.min(1, (b.x + w / 2 - sx) / sw), y0 = Math.max(0, (b.top - sy) / sh), y1 = Math.min(1, (b.foot - sy) / sh); if (x1 - x0 > 0.004 && y1 - y0 > 0.02) list.push({ x: x0, y: y0, w: x1 - x0, h: y1 - y0, score: 0.8 }); } R.shown = was; return list; };
  window.Worker = function (url, o) {
    const real = cfg.truth ? null : new Real(url, o), me = { onmessage: null, onerror: null, onmessageerror: null }, jobs = new Map(); let open = 0;
    const say = (data) => { if (me.onmessage) me.onmessage({ data }); }, late = (ms, data) => window.setTimeout(() => say(data), Math.max(0, ms));
    if (real) {
      real.onerror = (e) => { if (open) { open--; C.busy--; } if (me.onerror) me.onerror(e); };
      real.onmessage = (e) => { const m = e.data; if (m && (m.up || m.down)) { open--; C.busy--; W.finder = m.up || 'none: ' + m.down; late(0, m); return; } const j = m && jobs.get(m.id); if (!j) { say(m); return; } jobs.delete(m.id); open--; C.busy--; const ms = cfg.look === 'real' ? m.ms : cfg.look; W.took.push(m.ms); W.jobs.push({ t: j.t, crop: j.crop.slice(0, 4).map(Math.round), list: (m.list || []).map((q) => [q.x, q.y, q.w, q.h, q.score].map((v) => +v.toFixed(3))), ms: +ms.toFixed(1) }); late(j.t + ms - C.t, { ...m, ms }); };
    }
    me.postMessage = (m, tr) => {
      if (m && m.lib && m.model) { if (!real) { W.finder = 'the truth'; late(20, { up: 'TRUTH' }); return; } open++; C.busy++; real.postMessage({ ...m, lib: cfg.lib || m.lib, model: cfg.model || m.model }); return; }
      const j = m && m.pic && bits.get(m.pic); if (!j) { if (real) real.postMessage(m, tr); return; }
      if (!real) { const list = trueList(j), ms = cfg.look === 'real' ? 60 : cfg.look; try { m.pic.close(); } catch (e) { /* closed */ } W.jobs.push({ t: C.t, crop: j.crop.slice(0, 4).map(Math.round), list: list.map((q) => [q.x, q.y, q.w, q.h].map((v) => +v.toFixed(3))), ms }); late(ms, { id: m.id, list, ms }); return; }
      jobs.set(m.id, { t: C.t, crop: j.crop }); open++; C.busy++; real.postMessage(m, tr);
    };
    me.terminate = () => { if (real) real.terminate(); while (open > 0) { open--; C.busy--; } }; me.addEventListener = (k, f) => { me['on' + k] = f; }; me.removeEventListener = () => {};
    return me;
  };

  // ---- the line between the phones: what a page says is fetched by the tool after every step and handed to the others when the line has carried it
  const chans = new Set();
  window.BroadcastChannel = class { constructor(name) { this.name = name; this.onmessage = null; chans.add(this); } postMessage(d) { W.out.push([this.name, d]); } close() { chans.delete(this); } addEventListener(k, f) { this['on' + k] = f; } removeEventListener() {} };
  W.hear = (list) => { for (const [name, d] of list) for (const c of [...chans]) if (c.name === name && c.onmessage) { try { c.onmessage({ data: d }); } catch (e) { C.bad.push(String(e && e.stack || e)); } } };

  // ---- the phone itself: it stands where its owner stands, and GPS and compass are as wrong as they are told to be
  W.gps = [0, 0]; W.aim = null; W.wobble = 0; W.path = null; W.hold = [];
  const cat = (K, s) => { const one = (t, j) => { let i = 0; while (i < K.length - 2 && t > K[i + 1][0]) i++; const b = K[i], c = K[Math.min(K.length - 1, i + 1)]; return b[j] + (c[j] - b[j]) * Math.max(0, Math.min(1, (t - b[0]) / Math.max(1e-6, c[0] - b[0]))); }; return (j) => { let v = 0; for (let i = -3; i <= 3; i++) v += one(s + i * 0.03, j) / 7; return v; }; };      // from key to key, a hand's 0.2 s to get going and to stop
  const mine = () => W.people.find((p) => p.id === cfg.me);
  /** Before every step (t: the page time after it). aim: { id, up: metres over the ground, dx, dy: degrees beside it, lag: seconds behind them } | null; path: { t0, K: [[s, yaw, pitch], ...] } */
  W.before = (t) => {
    const me = mine(), q = me ? W.at(me, t) : { x: 0, z: 0 }; P.lat = cfg.lat + (-q.z + W.gps[1]) / NORTH; P.lon = cfg.lon + (q.x + W.gps[0]) / EAST;
    if (W.path) { const s = (t - W.path.t0) / 1000, k = cat(W.path.K, s); W.head = k(1); P.look(k(1), k(2), 0); return; }
    const a = W.aim; if (!a) return; const to = a.id === 'me' ? { x: 0, z: 0 } : W.at(W.people.find((p) => p.id === a.id), t - (a.lag || 0) * 1000), x = to.x - q.x, z = to.z - q.z, m = Math.hypot(x, z) || 1, s = t / 1000, w = a.wobble || 0; if (a.id === 'me') { const want = a.dx || 0, k = Math.min(1, Math.max(0, (t - (W.turnAt || 0)) / 1000)) * 60; W.turnAt = t; W.turned = (W.turned || 0) + Math.max(-k, Math.min(k, want - (W.turned || 0))); }      // the friend's hand turns at 60 degrees a second at most
    P.look(W.head = Math.atan2(x, -z) / D + (a.id === 'me' ? W.turned : a.dx || 0) + w * (0.6 * Math.sin(s * 2.1 + 1) + 0.4 * Math.sin(s * 5.3 + 2)), Math.atan2((a.up === undefined ? 1.2 : a.up) - cfg.eye, m) / D + (a.dy || 0) + w * 0.6 * (0.6 * Math.sin(s * 1.7) + 0.4 * Math.sin(s * 4.1 + 4)), 0);
  };
  const step = C.step; C.step = (ms) => { if (ms > 0 && W.on) W.before(C.t + ms); step(ms); };
}

/** In my page, once the match runs: the camera's canvas lies on the glass itself (no frame of the browser's video is waited for), animations go by our clock, and
 *  every frame can say where the friend truly is and where the game's marks are. */
function camera(o) {
  const pt = window.__pt, G = pt.G, M = pt.mods, R = pt.ctx.R, C = window.__clock, W = window.__irl, room = window.__room, V = document.getElementById('cam'), c = room.canvas, D = Math.PI / 180;
  c.id = 'camc'; c.setAttribute('style', 'position:fixed;inset:0;width:100%;height:100%;object-fit:cover;background:#000'); V.before(c); V.style.visibility = 'hidden'; W.ev = [];
  const st = document.createElement('style'); st.textContent = 'body:has(#hud.dead) #camc { filter: grayscale(1) brightness(.62) contrast(1.04); } body:has(#hud.watch) #camc { filter: grayscale(1) brightness(.85); }'; document.head.appendChild(st);      // as style/hud.css dims the camera when I am out
  const r2 = (v) => Math.round(v * 100) / 100, note = (k, f) => pt.bus.on(k, (e) => { try { W.ev.push([k, f(e || {})]); } catch (x) { /* no matter */ } });
  note('shot', (e) => ({ mine: !!e.mine, by: e.by, w: e.w, sure: e.sure, at: e.mine ? null : (W.flame = e.sure === 0 ? null : spot(...e.o)), hit: e.hit ? [e.hit.kind, e.hit.id, e.hit.zone] : null, len: r2(e.len || 0), p: e.hit && e.hit.p ? e.hit.p.map(r2) : null })); note('damage', (e) => { if (e.me) W.from = e.fromYaw === null || e.fromYaw === undefined ? null : r2(e.fromYaw); return { mine: !!e.mine, me: !!e.me, to: e.to, amt: e.amt, from: e.me ? W.from : undefined }; }); note('kill', (e) => ({ mine: !!e.mine, me: !!e.me, to: e.to })); note('spawn', (e) => ({ id: e.id })); note('boom', (e) => ({ p: e.p || e.at || null, kind: e.kind || e.g }));
  /** A dot of the camera's picture on the stage (844 x 390), with the zoom the game gives the picture. */
  const glass = (x, y) => { const k = Math.max(G_W() / c.width, G_H() / c.height), z = scaleOf(); return [G_W() / 2 + (x - c.width / 2) * k * z, G_H() / 2 + (y - c.height / 2) * k * z, k * z]; };
  const G_W = () => pt.View.w, G_H = () => pt.View.h, scaleOf = () => { const t = V.style.transform, m = /scale\(([\d.]+)/.exec(t || ''); return m ? +m[1] : 1; };
  const spot = (x, y, z) => { const q = R.toScreen(x, y, z, {}); return q.behind ? null : [r2(q.x), r2(q.y)]; };
  /** One friend: truth and marks, all on the stage's dots. */
  W.read = (id, pid) => {
    const p = W.people.find((q) => q.id === id), b = W.inPicture(p), v = G.players.get(pid), L = M.Lock.of(pid), A = M.Actors.debug(), a = A && A.byId ? A.byId.get(pid) : null, out = { t: r2(C.t), pic: r2(room.shown.at), sent: W.jobs.length };
    if (b) { const q = W.at(p, (room.shown.at - room.cfg.camLag) * 1000); out.at = r2(Math.atan2(q.x, -q.z) * q.m * 100) / 100; const t = glass(b.x, b.top), f = glass(b.x, b.foot); out.true = { x: r2(t[0]), top: r2(t[1]), foot: r2(f[1]), m: r2(b.m), v: r2(b.v), hid: r2(b.hid) }; }
    if (L) { const B = L.body, q = spot(B.x, B.y, B.z), an = [0, 0, 0]; if (q) out.light = { x: q[0], y: q[1], w: r2(B.w), h: r2(B.h), k: r2(B.k) }; M.Lock.anchor(pid, v.rx, 2.15, v.rz, false, an); const e = spot(an[0], an[1], an[2]); if (e) out.plate = { x: e[0], y: e[1], k: r2(L.k), d: r2(L.dist), going: !!L.going }; }
    if (v) { const g = spot(v.rx, 2.15, v.rz); if (g) out.map = { x: g[0], y: g[1] }; }      // where GPS has them: tracers, grenades and the marks of whoever is not in the sights go there
    if (a) { out.lit = r2(a.light.v); out.veil = r2(a.light.veil); out.pk = r2(a.plate); }
    const s = [...document.querySelectorAll('.h-om')].find((n) => n.classList.contains('is-on')); if (s) { const m = /translate\(([-\d.]+)px, ?([-\d.]+)px/.exec(s.style.transform || ''); if (m) out.out = { x: +m[1], y: +m[2], back: s.classList.contains('is-back') }; }
    if (p && W.head !== undefined) { const q = W.at(p, C.t); out.way = r2(((Math.atan2(q.x, -q.z) / D - W.head) % 360 + 540) % 360 - 180); }      // the truth: how many degrees to the right of where my phone points they stand
    if (W.flame !== undefined) out.flame = W.flame;      // where his last shot was drawn: the flame and the start of the tracer
    const h = document.getElementById('hudHurt'); if (h && W.from !== undefined) { out.from = W.from; out.edge = ['--ht', '--hr', '--hb', '--hl'].map((k) => +h.style.getPropertyValue(k)); }      // what came from where when I was hit, the edge that glows, and the arc on the glass
    const q = [...document.querySelectorAll('#hudArcs .h-arc:not(.is-warn)')].find((n) => +n.style.opacity > 0); if (q) { const g = q.querySelector('path').getBoundingClientRect(), o = document.getElementById('hud').getBoundingClientRect(); out.arc = [g.left - o.left, g.top - o.top, g.right - o.left, g.bottom - o.top, +((/rotate\((-?[\d.]+)deg/.exec(q.style.transform) || [])[1] || 0), +q.style.opacity].map(r2); }
    out.alive = v ? v.alive !== false : null; out.seen = G.pose.seen; out.tgt = G.self.target ? G.self.target.id === pid : false; out.yaw = r2(G.pose.yaw); return out;
  };
  /** The page's animations by our clock. */
  W.anim = () => { c.style.transform = V.style.transform; c.style.filter = ''; for (const a of document.getAnimations()) { try { if (a.__at === undefined) { a.__at = C.t; a.pause(); } const e = a.effect && a.effect.getComputedTiming().endTime, at = C.t - a.__at; if (e !== undefined && e !== Infinity && at >= e) a.finish(); else a.currentTime = at; } catch (e) { /* gone */ } } };
  /** This very moment on the glass, ready to be photographed. */
  W.photo = async () => { C.skip = false; C.step(0); C.skip = true; W.anim(); await new Promise((ok) => window.__raf(() => window.__raf(ok))); return true; };
}

/** Before anything else in the page: the browser's own frame is kept for waiting. */
function early() { window.__raf = window.requestAnimationFrame.bind(window); }

module.exports = { folk, camera, early };
