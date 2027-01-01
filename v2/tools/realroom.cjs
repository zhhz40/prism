// A real room for tests: a page whose camera picture TURNS with the phone's sensors, and the true distance in every
// direction to judge by. The rooms are rendered all-round pictures (360 degrees, pitch -70..+50) with the straight
// distance of every point; they stay on this machine and are never part of the game (no picture lies in this folder).
//
//   const { roomPage, truth, ROOMS } = require('./tools/realroom.cjs');
//   const p = await roomPage(browser, url, { room: 'living', point: 'A' });   // like phonePage of tools/artest.cjs; browser: launch() of tools/browser.cjs
//   await p.room.look(yaw, pitch, roll);                                      // hold the phone so, at once; window.__phone.look does the same inside the page
//   await p.room.turn([[0, 0, -10], [1.5, 60, -25], [3, 0, -10, 5]]);         // seconds, yaw, pitch, roll: a smooth move through these, waits for its end
//   p.room.dist(yaw, pitch)                                                   // TRUE straight distance in metres, from the phone
//   await p.room.stand('B')                                                   // the same room from another point (0.5 to 1.1 m away)
//
// Options (all have an ordinary phone as default):
//   room, point     living | kitchen | yard, A | B | C
//   hfov 66         degrees across the whole camera picture: other phones have 56 to 78
//   camLag 0.08     s: how old the camera picture is. The browser adds its own way from canvas to video (one to three frames)
//   sensorLag 0     s: how late the angles come. The game believes pose.lag (0.08 where nothing measures it), so
//                   camLag - sensorLag - 0.08 is how wrong its time stamp is
//   noise 0         degrees: random error of every reading;  yawError, pitchError, rollError 0: a constant one, in degrees
//   rate 60         sensor events a second;  fps 30, size [1280, 720]: the camera
//   light 1, grain 0   how bright the picture is, and its noise (0..255 steps)
//   expo 0          s: how long the camera's shutter is open: a picture taken while the phone turns is smeared that far
// Who wants something else in the picture (people: tools/irlset.cjs) hangs a function on window.__room.also: it draws over every picture, with the same graphics.
// It draws with the software graphics of this machine: never measure the speed of the game with it.
// Yaw is clockwise from the room's "ahead" (= north = -z in the game), as in tools/artest.cjs. The world's x is right, z back.
const fs = require('fs'), path = require('path');
const OUT = process.env.PT_ROOMS || path.join(__dirname, '..', '.tmp', 'rooms');
const DEG = Math.PI / 180;
const ROOMS = fs.existsSync(OUT) ? fs.readdirSync(OUT).filter((d) => /^[a-z]+$/.test(d) && fs.readdirSync(path.join(OUT, d)).some((f) => /^[A-Z]\.f32$/.test(f))) : [];

/** What is really there, seen from one standing point: { eye, x, y, dist(yaw, pitch), along(X, Y, Z) } in metres. */
function truth(room, point = 'A') {
  const f = path.join(OUT, room, point);
  if (!fs.existsSync(f + '.f32')) throw new Error(`no room ${room}/${point} in ${OUT} (there are: ${ROOMS.join(', ') || 'none'}); see ${path.join(OUT, '..', 'README.txt')}`);
  const I = JSON.parse(fs.readFileSync(f + '.json', 'utf8')), b = fs.readFileSync(f + '.f32'), r = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)), { w, h, low, high } = I;
  const dist = (yaw, pitch) => { const i = Math.floor((((yaw / 360 + 0.5) % 1) + 1) % 1 * w), j = Math.max(0, Math.min(h - 1, Math.floor((high - pitch) / (high - low) * h))); return r[j * w + Math.min(w - 1, i)]; };
  return { room, point, eye: I.eye, x: I.x, y: I.y, w, h, low, high, r, dist, jpg: f + '.jpg', f32: f + '.f32',
    /** along a world direction (x right, y up, z back; any length) */
    along: (X, Y, Z) => dist(Math.atan2(X, -Z) / DEG, Math.atan2(Y, Math.hypot(X, Z)) / DEG) };
}

/** Runs in the page before the game boots, after fakePhone of artest.cjs. */
function fakeRoom(cfg) {
  if (!/^http/.test(location.protocol)) return;
  const D = Math.PI / 180, P = window.__phone, convert = P.look, N = 512, H = new Float64Array(N * 4), C = document.createElement('canvas');
  const now = () => performance.now() / 1000, V = { yaw: P.yaw, pitch: P.pitch, roll: P.roll }, R = window.__room = { cfg, shown: null, told: null, ready: false, point: cfg.point, error: '' };
  let head = 0, n = 0, path = null, seed = 1, gl = null, U = null, tex = null, prog = null, buf = null, told = 0;
  const rnd = () => { let s = 0; for (let i = 0; i < 6; i++) { seed = (seed * 16807) % 2147483647; s += seed / 2147483647; } return (s - 3) * 1.41; };       // about normal, spread 1
  const push = (t, y, p, r) => { const k = (head + N - 1) % N * 4; if (n) { y = H[k + 1] + ((y - H[k + 1]) % 360 + 540) % 360 - 180; r = H[k + 3] + ((r - H[k + 3]) % 360 + 540) % 360 - 180; } H.set([t, y, p, r], head * 4); head = (head + 1) % N; if (n < N) n++; V.yaw = y; V.pitch = p; V.roll = r; };
  /** where the phone really pointed at time t */
  const was = (t) => { let b = (head + N - 1) % N, a = b; for (let i = 1; i < n && H[a * 4] > t; i++) { b = a; a = (a + N - 1) % N; } const T = H[b * 4] - H[a * 4], k = H[a * 4] >= t ? 0 : T > 1e-6 ? Math.min(1, (t - H[a * 4]) / T) : 1, m = (i) => H[a * 4 + i] + (H[b * 4 + i] - H[a * 4 + i]) * k; return { yaw: m(1), pitch: m(2), roll: m(3) }; };
  push(now() - 1, V.yaw, V.pitch, V.roll);
  let on = P.on !== false; Object.defineProperty(P, 'on', { get: () => false, set: (v) => { on = v; }, configurable: true });       // its own timer rests: the angles come from here
  P.look = (yaw, pitch, roll) => { path = null; P.yaw = yaw; P.pitch = pitch; P.roll = roll || 0; const t = now(); push(t - 1e-4, V.yaw, V.pitch, V.roll); push(t, yaw, pitch, roll || 0); };
  /** keys: [seconds, yaw, pitch, roll]: a smooth line through them (Catmull-Rom) */
  R.turn = (keys) => new Promise((done) => { path = { t0: now(), K: keys.map((k) => [k[0], k[1], k[2] || 0, k[3] || 0]), done }; });
  R.was = was;
  const step = () => {
    const t = now();
    if (path) {
      const K = path.K, s = t - path.t0, e = K[K.length - 1][0]; let i = 0; while (i < K.length - 2 && s > K[i + 1][0]) i++;
      const a = K[Math.max(0, i - 1)], b = K[i], c = K[Math.min(K.length - 1, i + 1)], d = K[Math.min(K.length - 1, i + 2)], u = Math.max(0, Math.min(1, (s - b[0]) / Math.max(1e-6, c[0] - b[0])));
      const q = (j) => 0.5 * (2 * b[j] + (c[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * u * u + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * u * u * u);
      push(t, q(1), q(2), q(3)); P.yaw = V.yaw; P.pitch = V.pitch; P.roll = V.roll;
      if (s >= e) { const f = path.done; path = null; f(); }
    }
    if (on && t - told >= 1 / cfg.rate - 0.002) {
      told = t; const w = was(t - cfg.sensorLag), ok = { yaw: w.yaw + cfg.yawError + cfg.noise * rnd(), pitch: w.pitch + cfg.pitchError + cfg.noise * rnd(), roll: w.roll + cfg.rollError + cfg.noise * rnd() }, keep = [P.yaw, P.pitch, P.roll];
      convert(ok.yaw, ok.pitch, ok.roll); P.yaw = keep[0]; P.pitch = keep[1]; P.roll = keep[2]; R.told = ok;
      const init = { alpha: P.a, beta: P.b, gamma: P.g };
      try { if (P.abs) window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { ...init, absolute: true })); window.dispatchEvent(new DeviceOrientationEvent('deviceorientation', { ...init, alpha: P.abs ? P.a : (P.a + 37) % 360, absolute: false })); } catch (e) { /* no constructor */ }
    }
  };
  window.setInterval(step, 8);
  // the camera: the all-round picture, cut out as a lens of cfg.hfov degrees sees it
  const FS = 'precision highp float; varying vec2 p; uniform sampler2D t; uniform mat3 M; uniform vec4 Q; uniform vec3 L; float h(vec2 q){ return fract(sin(dot(q, vec2(12.9898, 78.233))) * 43758.5453); } void main() { vec3 d = M * vec3(p * L.xy, -1.0); float lon = atan(d.x, -d.z) / 6.2831853 + 0.5, lat = degrees(atan(d.y, length(d.xz))); vec3 c = texture2D(t, vec2(lon, (Q.y - lat) / (Q.y - Q.x))).rgb * Q.z; c += (h(gl_FragCoord.xy + L.z) + h(gl_FragCoord.yx - L.z * 1.7) - 1.0) * Q.w; gl_FragColor = vec4(c, 1.0); }';
  function start() {
    C.width = cfg.size[0]; C.height = cfg.size[1]; gl = C.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: true }); if (!gl) throw new Error('no graphics for the test room');
    const sh = (k, s) => { const o = gl.createShader(k); gl.shaderSource(o, s); gl.compileShader(o); if (!gl.getShaderParameter(o, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(o)); return o; }, g = gl.createProgram();
    gl.attachShader(g, sh(gl.VERTEX_SHADER, 'attribute vec2 a; varying vec2 p; void main() { p = a; gl_Position = vec4(a, 0.0, 1.0); }')); gl.attachShader(g, sh(gl.FRAGMENT_SHADER, FS)); gl.linkProgram(g); gl.useProgram(g);
    prog = g; buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); gl.enableVertexAttribArray(0); gl.bindAttribLocation(g, 0, 'a'); gl.linkProgram(g); gl.useProgram(g); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    U = { M: gl.getUniformLocation(g, 'M'), Q: gl.getUniformLocation(g, 'Q'), L: gl.getUniformLocation(g, 'L') };
  }
  function draw() {
    if (!R.ready) return;
    const t = now(), w = was(t - cfg.camLag), v = cfg.expo > 0 ? was(t - cfg.camLag - cfg.expo) : w, far = Math.max(Math.abs(v.yaw - w.yaw), Math.abs(v.pitch - w.pitch)) / cfg.hfov * C.width, k = cfg.expo > 0 ? Math.max(1, Math.min(6, Math.ceil(far / 4))) : 1;
    if (k > 1) { gl.enable(gl.BLEND); gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA); }
    let m = null, tx = 0; for (let i = 0; i < k; i++) { const u = k > 1 ? 1 - i / (k - 1) : 0; if (k > 1) gl.blendColor(0, 0, 0, 1 / (i + 1)); [m, tx] = one(u ? { yaw: w.yaw + (v.yaw - w.yaw) * u, pitch: w.pitch + (v.pitch - w.pitch) * u, roll: w.roll + (v.roll - w.roll) * u } : w, t, Math.sqrt(k)); }
    if (k > 1) gl.disable(gl.BLEND);
    R.shown = { ...w, at: t }; R.frames = (R.frames || 0) + 1;
    if (R.also) { try { R.also(gl, { m, tx, ty: tx * C.height / C.width, t, w, v, W: C.width, H: C.height }); } catch (e) { R.error = String(e && e.stack || e); } gl.useProgram(prog); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex); }
  }
  function one(w, t, noisy) {
    const a = -w.yaw * D, b = w.pitch * D, c = -w.roll * D, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c), tx = Math.tan(cfg.hfov * D / 2);
    const m = [[ca * cc + sa * sb * sc, -ca * sc + sa * sb * cc, sa * cb], [cb * sc, cb * cc, -sb], [-sa * cc + ca * sb * sc, sa * sc + ca * sb * cc, ca * cb]];                      // Ry(yaw) Rx(pitch) Rz(roll), as the game's camera turns
    gl.uniformMatrix3fv(U.M, false, [m[0][0], m[1][0], m[2][0], m[0][1], m[1][1], m[2][1], m[0][2], m[1][2], m[2][2]]); gl.uniform4f(U.Q, cfg.low, cfg.high, cfg.light, cfg.grain / 255 * noisy); gl.uniform3f(U.L, tx, tx * C.height / C.width, cfg.grain ? t % 7 : 0);
    gl.drawArrays(gl.TRIANGLES, 0, 3); return [m, tx];
  }
  R.stand = (point) => new Promise((ok, no) => {
    const im = new Image(); im.onerror = () => no(new Error('no picture ' + point)); im.src = `/__realroom/${cfg.room}/${point}.jpg`;
    im.onload = () => {
      try {
        if (!gl) start(); if (tex) gl.deleteTexture(tex); tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex); gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, im);
        for (const [k, v] of [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE], [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
        R.point = point; R.ready = true; draw(); ok(point);
      } catch (e) { R.error = String(e && e.message || e); no(e); }
    };
  });
  const first = R.stand(cfg.point); first.catch((e) => { R.error = String(e && e.message || e); });
  window.setInterval(draw, 1000 / cfg.fps);
  const media = navigator.mediaDevices; if (!media) return;
  const back = { kind: 'videoinput', deviceId: 'room', groupId: 'room', label: 'camera2 0, facing back', toJSON() { return this; } };
  media.getUserMedia = async (c) => { if (!c || !c.video) throw new DOMException('no such device', 'NotFoundError'); await first; return C.captureStream(cfg.fps); };
  media.enumerateDevices = async () => [back];
  R.canvas = C;
}

const DEFAULTS = { room: 'living', point: 'A', hfov: 66, camLag: 0.08, sensorLag: 0, noise: 0, yawError: 0, pitchError: 0, rollError: 0, rate: 60, fps: 30, size: [1280, 720], light: 1, grain: 0, expo: 0 };
/** Put the room into a page made by newPage() of tools/browser.cjs, before its first goto. o: the options above and those of fakePhone (abs, gps, lat, lon, hold). */
async function putRoom(page, o = {}) {
  const { fakePhone } = require('./artest.cjs'), cfg = {}; for (const k of Object.keys(DEFAULTS)) cfg[k] = o[k] === undefined ? DEFAULTS[k] : o[k];
  let T = truth(cfg.room, cfg.point); cfg.low = T.low; cfg.high = T.high;
  await page.route('**/__realroom/**', (r) => { const m = /__realroom\/([a-z]+)\/([A-Z])\.jpg/.exec(r.request().url()), f = m && path.join(OUT, m[1], m[2] + '.jpg'); return f && fs.existsSync(f) ? r.fulfill({ path: f, contentType: 'image/jpeg' }) : r.abort(); });
  await page.addInitScript(fakePhone, { abs: o.abs, gps: o.gps === undefined ? false : o.gps, lat: o.lat, lon: o.lon, acc: o.acc, hold: o.hold === undefined ? 90 : o.hold });
  await page.addInitScript(fakeRoom, cfg);
  return {
    cfg, get truth() { return T; }, dist: (yaw, pitch) => T.dist(yaw, pitch),
    look: (yaw, pitch, roll = 0, settle = 400) => page.evaluate(([y, p, r]) => window.__phone.look(y, p, r), [yaw, pitch, roll]).then(() => new Promise((r) => setTimeout(r, settle))),
    turn: (keys) => page.evaluate((k) => window.__room.turn(k), keys),
    stand: (point) => page.evaluate((q) => window.__room.stand(q), point).then(() => { T = truth(cfg.room, point); return T; }),
    /** change options while it runs: camLag, sensorLag, noise, yawError, pitchError, rollError, hfov, light, grain */
    set: (s) => { Object.assign(cfg, s); return page.evaluate((q) => { Object.assign(window.__room.cfg, q); }, s); },
    state: () => page.evaluate(() => ({ shown: window.__room.shown, told: window.__room.told, ready: window.__room.ready, point: window.__room.point, error: window.__room.error, frames: window.__room.frames })),
  };
}
/** A phone held in landscape inside the room, on `url`; { ctx, page, errors, logs, room }. Waits for the game when it is one (o.game !== false). */
async function roomPage(browser, url, o = {}) {
  const { newPage } = require('./browser.cjs'), w = o.w || 844, h = o.h || 390, scale = o.scale || 1, p = await newPage(browser, { w, h, touch: true, vision: !!o.vision, scale });
  p.room = await putRoom(p.page, o);
  if (w > h) { const cdp = await p.ctx.newCDPSession(p.page); await cdp.send('Emulation.setDeviceMetricsOverride', { width: w, height: h, deviceScaleFactor: scale, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } }); }
  await p.page.goto(url);
  await p.page.waitForFunction(() => window.__room && (window.__room.ready || window.__room.error), null, { timeout: 30000 });
  const bad = await p.page.evaluate(() => window.__room.error); if (bad) throw new Error('the test room: ' + bad);
  if (o.game !== false) await p.page.waitForFunction(() => window.__pt && window.__pt.ready, null, { timeout: 40000 });
  return p;
}

module.exports = { roomPage, putRoom, truth, fakeRoom, ROOMS, OUT, DEFAULTS };
