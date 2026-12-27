// Prism Tag v2 — the picture at night (SPEC 13.13). In the dark the camera picture is lifted the way a phone's night mode
// does it: shadows open, lamps keep their shape, black stays black, the noise is calmed. By day nothing of this exists.
//
// How: a second canvas (#night) lies exactly over the camera's <video>, under everything the game draws. Each camera
// picture goes to the graphics chip and is laid over the last ones, which are first turned to where the phone looks now
// (Sensors.poseAt); where something moved, only the new picture counts, so a running friend leaves no ghost. Then it is
// drawn once with the curve below. It costs one upload and two passes a camera picture, not a frame.
// Steps: 2 the whole thing, 1 half size and simpler, 0 a plain CSS filter on the video (no WebGL 2, a phone that cannot
// hold its frames, a lost context). It only ever steps down, and starts again with the next match; a lost context is tried
// once more when the game's own 3D view has come back.
// No picture is kept or leaves the page. One pixel of its coarsest copy is read back, once, to see that the phone hands over a picture at all.
import { clamp, DEG } from '../core/util.js';

// ---------------------------------------------------------------- how much ----
const DAY = 78;                       // a picture this bright on average (0..255) is left alone
const GOAL = 5;                       // how quickly the goal rises out of the black: a mean of 30 is shown as about 67, one of 14 as about 46
const EASE = 0.75;                    // seconds
const ON = 0.12, OFF = 0.04, STAY = 10;      // lift from which the canvas is there; under OFF for STAY seconds it goes: at dusk it must not be made anew at every turn
const TOE = 0.011;                    // about 3 of 255: a camera's black in the dark is noise
export const LIFT_MAX = 3.4;
/** The mean brightness of the picture (0..255) -> how strongly to lift it, 0 = not at all. thin: what each picture has of the light a longer one would have had (sensors.js), so that it is shown as bright as that one. */
export function liftFor(luma, thin = 1) {
  if (!(luma > 0)) return 0; const want = luma / (1 - (1 - thin) * clamp((DAY + 17 - luma) / 25, 0, 1));      // as bright as the longer one; towards daylight, where a camera shortens nothing, it fades out
  if (luma >= DAY && want <= luma) return 0;
  const x = luma / 255, y = want >= DAY ? want / 255 : DAY / 255 * (1 - Math.exp(-GOAL * want / DAY)) / (1 - Math.exp(-GOAL)); if (y <= x) return 0;
  return clamp((y - x) / (x * (1 - y)), 0, LIFT_MAX);
}
/** The curve every pixel goes through, brightness 0..1 as displayed. */
export function toneCurve(x, g) { const t = x * x / (x + TOE) * (1 + TOE); return t * (1 + g) / (1 + g * t); }
/** What a picture of this mean looks like after it: the light the weapon, the hands and the bots stand in. */
export function shown(luma, g) { return g > 0 ? 255 * (luma / 255) * (1 + g) / (1 + g * luma / 255) : luma; }
export function easeLift(cur, to, dt) { return to + (cur - to) * Math.exp(-Math.max(0, dt) / EASE); }

const DUSK = 1.2, DAWN = 0.5, LINGER = 4;      // a mean brightness of about 39 and 56; seconds
/** Is it really dark here? For the calmer play screen (style/night.css): it comes at DUSK and goes only after LINGER seconds
 *  under DAWN, or every turn in a street with lamps would change the colour of all strokes and letters. */
export function makeDusk() {
  let on = false, since = 0;
  return {
    get on() { return on; }, stop() { on = false; },
    step(now, lift) { if (lift > (on ? DAWN : DUSK)) { on = true; since = now; } else if (on && now - since > LINGER) on = false; return on; },
  };
}

/** How much of the pictures before stays under a new one. gap: s since the last one came. At 30 a second and below it is HOLD_30; a camera that gives 60 has half the light and so more noise in each, and what
 *  is laid over each other has to reach as far back in time, or the picture would be calmer in the dark than in a dim room. */
const HOLD_30 = 0.86;
export const holdFor = (gap) => Math.pow(HOLD_30, clamp((gap || 1 / 30) * 30, 0.5, 1));

// ---------------------------------------------------------------- the light of a shot ----
const APART = 0.36, HOLD = 0.16, FALL = 0.09, KEEP = 0.55, SINK = 0.25;   // s between two rises; s a burst's glow waits for the next shot; how fast it goes; what is left of it in a burst, and how fast it gets there
/** A shot lights up the place round it. Never a strobe: at most one rise in APART seconds; shots in between only keep the
 *  light there, so automatic fire is one steady glow. calm ("reduce motion"): a quarter of it, and slow. */
export function makeGlow() {
  let v = 0, to = 0, riseAt = -9, shotAt = -9, peak = 0, soft = false;
  return {
    shot(now, k, calm) {
      soft = calm; shotAt = now;
      if (now - riseAt < APART || v > 0.3 * peak) { to = Math.min(v, peak * KEEP); return; }   // the last one's light is still there and stays, or it has just gone and none comes
      riseAt = now; peak = calm ? 0.24 * k : k; to = peak;
    },
    step(now, dt) {
      if (now - shotAt > (soft ? 0.3 : shotAt > riseAt ? HOLD : 0.05)) to = 0;
      if (v < to) v = soft ? Math.min(to, v + dt * 1.2) : to;
      else v = to + (v - to) * Math.exp(-dt / (soft ? 0.5 : to > 0 ? SINK : FALL));
      if (v < 0.004 && !to) { v = 0; peak = 0; }
      return v;
    },
    get on() { return v > 0 || to > 0; },
  };
}

// ---------------------------------------------------------------- the phone's own turn ----
/** Where a point of this picture was in the last one. a, b: the poses of the last and of this picture (yaw, pitch, roll in
 *  degrees, as G.pose); tx, ty: tangents of half the picture's width and height; rot: 90 when the stage lies on its side in
 *  the page. out: 3x3, by columns, for (u - 0.5, v - 0.5, 1) with v counted down. */
const A = new Float64Array(9), B = new Float64Array(9), K = new Float64Array(3);
function axes(p, rot, m) {                                            // rows: right, up, back of the page's picture in the world
  const y = -p.yaw * DEG, x = p.pitch * DEG, z = -(p.roll || 0) * DEG, cy = Math.cos(y), sy = Math.sin(y), cx = Math.cos(x), sx = Math.sin(x), cz = Math.cos(z), sz = Math.sin(z);
  // Ry * Rx * Rz, as three.js does it with the order YXZ
  const r0 = cy * cz + sy * sx * sz, r1 = cx * sz, r2 = -sy * cz + cy * sx * sz, u0 = -cy * sz + sy * sx * cz, u1 = cx * cz, u2 = sy * sz + cy * sx * cz;
  m[6] = sy * cx; m[7] = -sx; m[8] = cy * cx;
  if (rot) { m[0] = u0; m[1] = u1; m[2] = u2; m[3] = -r0; m[4] = -r1; m[5] = -r2; } else { m[0] = r0; m[1] = r1; m[2] = r2; m[3] = u0; m[4] = u1; m[5] = u2; }
}
export function turnMat(a, b, tx, ty, rot, out) {
  axes(a, rot, A); axes(b, rot, B);
  K[0] = 2 * tx; K[1] = -2 * ty; K[2] = -1;
  for (let c = 0; c < 3; c++) for (let r = 0; r < 3; r++) { const i = r * 3, j = c * 3; out[c * 3 + r] = (A[i] * B[j] + A[i + 1] * B[j + 1] + A[i + 2] * B[j + 2]) * K[c] / K[r]; }
  return out;
}

// ---------------------------------------------------------------- cheaper when it has to be ----
const UPLOAD = 5;                     // ms of the page's own time for one camera picture that are too many
const TRIAL = 12;                     // s from the first frame that is judged in which lost frames are its fault; later the governor looks after them
export function makeSteps(level) {
  let from = -1, span = 0, n = 0, late = 0, bad = 0, ups = 0, long = 0;
  const S = {
    level,
    /** One drawn frame: its length in ms, the clock in seconds, the pictures a second aimed for (governor.js), skip: do not count it; spare: asked before the canvas goes for the plain filter, true: something
     *  else went instead (order.js). -> true: stepped down */
    frame(ms, now, rate, skip, spare) {
      if (skip || !(ms > 0) || S.level < 1) return false;
      if (from < 0) from = now; if (now - from > TRIAL) return false;
      span += Math.min(ms, 250); n++; if (ms > 1450 / rate) late++;      // one long hitch is one late frame among many
      if (span < 700) return false;
      const slow = late / n > 0.25 && span / n > 1080 / rate; span = n = late = 0;      // the second: 17 and 50 ms in turn are an uneven 30, not a slow one
      bad = slow ? bad + 1 : 0;
      if (bad < 2) return false;
      if (S.level === 1 && spare && spare()) { bad = 0; from = now; return false; }
      return S.down(now);
    },
    down(now) { bad = 0; from = now === undefined ? from : now; if (S.level < 1) return false; S.level--; return true; },
    /** May it take a step for the sake of the frames? The canvas goes only in the first seconds. */
    can(now) { return S.level > 1 || (S.level === 1 && (from < 0 || now - from <= TRIAL)); },
    /** The governor has found out that this picture alone makes the frames late (governor.js, 'other'). -> true: stepped down */
    asked(now, spare) { if (!S.can(now) || (S.level === 1 && spare && spare())) return false; return S.down(now); },
    /** The page's own time for handing one camera picture to the chip, ms. Most phones copy it on the chip (well under one); where the
     *  page has to do it, no smaller canvas helps: straight to the filter. -> true: stepped down */
    upload(ms) {
      if (ms > UPLOAD) long++; if (++ups < 12) return false;
      const slow = long > 6; ups = long = 0; if (!slow || S.level < 1) return false; S.level = 0; return true;
    },
    hot(heat) { return heat > 1 && S.level > 1 ? S.down() : false; },
  };
  return S;
}

// ---------------------------------------------------------------- on the graphics chip ----
const VS = `#version 300 es
uniform float up; out vec2 p; void main() { vec2 q = vec2(gl_VertexID & 1, gl_VertexID >> 1) * 2.0; p = q; gl_Position = vec4(q.x * 2.0 - 1.0, (q.y * 2.0 - 1.0) * up, 0.0, 1.0); }`;
/** Lay the new picture over the old ones. Both are looked at 8 pixels coarser first, where noise is averaged out: what differs there has moved. */
const LAY = `#version 300 es
precision highp float; uniform sampler2D now, old; uniform mat3 turn; uniform vec2 px; uniform float keep, hold; in vec2 p; out vec4 c;
const vec3 Y = vec3(0.299, 0.587, 0.114);
void main() {
  vec3 n = texture(now, p).rgb;
#ifdef FINE
  float y = dot(n, Y), s = 0.045 + 0.05 * y, w = 1.0; vec3 a = n;                       // the new picture by itself: a pixel and its alike neighbours
  for (int i = 0; i < 4; i++) { vec2 o = vec2(i < 2 ? float(i * 2 - 1) : 0.0, i < 2 ? 0.0 : float(i * 2 - 5)) * 1.4; vec3 t = texture(now, p + o * px).rgb; float d = (dot(t, Y) - y) / s, k = exp(-d * d); a += t * k; w += k; }
  n = mix(n, a / w, 0.75);
#endif
  vec3 h = turn * vec3(p - 0.5, 1.0); vec2 q = h.xy / h.z + 0.5;
  float in1 = step(abs(q.x - 0.5), 0.5) * step(abs(q.y - 0.5), 0.5) * keep;
  vec3 a1 = textureLod(now, p, 3.0).rgb, b1 = textureLod(old, q, 3.0).rgb, d1 = abs(a1 - b1);
  float l = max(dot(a1, Y), dot(b1, Y)), moved = smoothstep(0.010 + 0.05 * l, 0.035 + 0.16 * l, max(d1.g, 0.6 * max(d1.r, d1.b)));
#ifdef FINE
  vec2 tp = q / px - 0.5, f = fract(tp), i0 = (floor(tp) + 0.5) * px;                    // Catmull-Rom, or the picture goes soft after a few turns
  vec2 w0 = f * (-0.5 + f * (1.0 - 0.5 * f)), w1 = 1.0 + f * f * (-2.5 + 1.5 * f), w2 = f * (0.5 + f * (2.0 - 1.5 * f)), w3 = f * f * (-0.5 + 0.5 * f), w12 = w1 + w2, m = i0 + w2 / w12 * px, l0 = i0 - px, l3 = i0 + 2.0 * px;
  vec4 o = vec4(textureLod(old, vec2(m.x, l0.y), 0.0).rgb, 1.0) * w12.x * w0.y + vec4(textureLod(old, vec2(l0.x, m.y), 0.0).rgb, 1.0) * w0.x * w12.y + vec4(textureLod(old, m, 0.0).rgb, 1.0) * w12.x * w12.y + vec4(textureLod(old, vec2(l3.x, m.y), 0.0).rgb, 1.0) * w3.x * w12.y + vec4(textureLod(old, vec2(m.x, l3.y), 0.0).rgb, 1.0) * w12.x * w3.y;
  vec3 was = clamp(o.rgb / o.a, 0.0, 1.0);
#else
  vec3 was = textureLod(old, q, 0.0).rgb;
#endif
  float b = log2(float(textureSize(now, 0).x) * px.x) + 1.0; vec3 lo = textureLod(now, p, b).rgb, hi = lo;      // a thin bright edge is lost eight pixels coarser: the old picture may hold nothing here that the new one does not have close by
  for (int i = 0; i < 4; i++) { vec3 t = textureLod(now, p + vec2(i < 2 ? -2.2 : 2.2, (i & 1) == 0 ? -2.2 : 2.2) * px, b).rgb; lo = min(lo, t); hi = max(hi, t); }
  float room = 0.018 + 0.06 * dot(a1, Y); was = clamp(was, lo - room, hi + room);
  c = vec4(mix(n, was, in1 * (1.0 - moved) * hold), 1.0);
}`;
/** The curve, colour that is calmer than the brightness where it is dark, and the light of a shot. */
const SHOW = `#version 300 es
precision highp float; uniform sampler2D pic; uniform float lift, toe, wide, seed; uniform vec3 at; uniform vec3 warm; in vec2 p; out vec4 c;
const vec3 Y = vec3(0.299, 0.587, 0.114);
void main() {
  vec3 s = texture(pic, p).rgb, m = textureLod(pic, p, 2.6).rgb; float x = dot(s, Y), xm = dot(m, Y), dim = 1.0 - smoothstep(0.05, 0.30, xm);
  float near = dot(textureLod(pic, p, 5.0).rgb, Y), deep = 1.0 - smoothstep(0.02, 0.09, xm); x = mix(x, dot(textureLod(pic, p, 1.0 + 0.9 * deep).rgb, Y), 0.5 * dim + 0.35 * deep);      // the deepest shadows are nothing but noise
  vec3 hue = mix(s - x, m - xm, dim);
  float g = lift * (1.0 - 0.45 * smoothstep(0.18, 0.6, near));                           // where it is bright already the curve is gentler: a lamp's surroundings keep their depth
  float t = x * x / (x + toe) * (1.0 + toe), y = t * (1.0 + g) / (1.0 + g * t), k = y / max(x, 0.004);
  vec3 e = hue * k * mix(0.72, 1.0, smoothstep(0.03, 0.16, xm)) / (1.0 + 0.32 * g);       // the eye sees less colour at night, and a lifted lawn must not glow
  vec2 d = (p - at.xy) * vec2(wide, 1.0); float r = at.z / (1.0 + 7.0 * dot(d, d));      // more light on the same things: what is black stays black
  float f = 1.0 + r * (1.0 - 0.75 * smoothstep(0.25, 0.8, y)); y *= f; e *= f;
  float hi = max(e.r, max(e.g, e.b)), lo = min(e.r, min(e.g, e.b)), fit = min(1.0, min((1.0 - min(y, 0.98)) / max(hi, 1e-4), y / max(-lo, 1e-4)));      // a colour that does not fit goes paler, not flat
  vec3 o = max(y + e * mix(1.0, fit, 0.85), 0.0) * mix(vec3(1.0), warm, clamp(f - 1.0, 0.0, 1.0));
  c = vec4(o + (fract(sin(dot(gl_FragCoord.xy + seed, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 200.0, 1.0);
}`;

/** dom: { cam }. pose(t, out): where the camera looked at time t (seconds), false when nobody knows. */
export function makeNight({ video, doc = document, pose, log }) {
  let cv = null, gl = null, ext = null, lay = null, show = null, tex = null, tgt = [], fb = [], W = 0, H = 0, cur = 0, laid = 0, steps = null, dead = false, checked = 0, id = 0, fresh = 0, takenAt = 0, seed = 0;
  let lift = 0, goal = 0, on = false, dark = 0, gone = 0, css = 1, zoom = '', ready = false, lastT = -1, lastNow = 0, laidAt = 0, fine = false, building = 0, plain = false;
  const pa = { yaw: 0, pitch: 0, roll: 0, turn: 0 }, pb = { yaw: 0, pitch: 0, roll: 0, turn: 0 }, M = new Float32Array(9), ONE = new Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]); let had = false, lensWas = 1;
  const hasRvfc = typeof video.requestVideoFrameCallback === 'function';
  const tick = (now, meta) => { if (!on) { id = 0; return; } fresh++; takenAt = meta && meta.captureTime > 0 ? meta.captureTime / 1000 : 0; id = video.requestVideoFrameCallback(tick); };

  function program(fs, more) {
    const p = gl.createProgram(), add = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); gl.attachShader(p, s); };
    add(gl.VERTEX_SHADER, VS); add(gl.FRAGMENT_SHADER, more ? fs.replace('\n', '\n#define FINE\n') : fs); gl.linkProgram(p); return { p, u: null };
  }
  const uni = (o, names) => { o.u = {}; for (const n of names) o.u[n] = gl.getUniformLocation(o.p, n); };
  /** The canvas and its shaders. They compile beside the game where the browser can (KHR_parallel_shader_compile). -> true when it can draw */
  function build() {
    if (dead) return false;
    if (!cv) {
      cv = doc.createElement('canvas'); cv.id = 'night'; cv.setAttribute('aria-hidden', 'true');
      gl = cv.getContext('webgl2', { alpha: false, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance', preserveDrawingBuffer: false });
      if (!gl) { dead = true; cv = null; return false; }
      const mine = cv; cv.addEventListener('webglcontextlost', (e) => { e.preventDefault(); if (mine === cv) fail('lost'); });      // not the one given back below
      video.after(cv); cv.style.transform = zoom;
    }
    if (!lay || fine !== steps.level > 1) { fine = steps.level > 1; if (lay) gl.deleteProgram(lay.p); lay = program(LAY, fine); if (!show) show = program(SHOW); ext = gl.getExtension('KHR_parallel_shader_compile'); ready = false; building = 0; }
    if (!ready) {
      if (ext && building++ < 600 && !(gl.getProgramParameter(lay.p, ext.COMPLETION_STATUS_KHR) && gl.getProgramParameter(show.p, ext.COMPLETION_STATUS_KHR))) return false;
      if (!gl.getProgramParameter(lay.p, gl.LINK_STATUS) || !gl.getProgramParameter(show.p, gl.LINK_STATUS)) { fail('shader'); return false; }
      uni(lay, ['now', 'old', 'turn', 'px', 'keep', 'hold', 'up']); uni(show, ['pic', 'lift', 'toe', 'wide', 'seed', 'at', 'warm', 'up']); ready = true;
    }
    return true;
  }
  function texture(w, h, fmt) {
    const t = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, t);
    if (fmt) gl.texStorage2D(gl.TEXTURE_2D, 1 + Math.floor(Math.log2(Math.max(w, h))), fmt, w, h);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }
  function drop() { if (gl && !gl.isContextLost()) { if (tex) gl.deleteTexture(tex); for (const t of tgt) gl.deleteTexture(t); for (const f of fb) gl.deleteFramebuffer(f); } tex = null; tgt = []; fb = []; W = H = 0; laid = 0; }
  function sizes() {
    const vw = video.videoWidth, vh = video.videoHeight, most = steps.level > 1 ? 1280 : 800, k = Math.min(1, most / Math.max(vw, vh)), w = Math.round(vw * k / 2) * 2, h = Math.round(vh * k / 2) * 2;
    if (w === W && h === H && tex) return;
    drop(); W = w; H = h; cv.width = w; cv.height = h; tex = texture();
    for (let i = 0; i < 2; i++) { tgt.push(texture(w, h, gl.RGB10_A2)); fb.push(gl.createFramebuffer()); gl.bindFramebuffer(gl.FRAMEBUFFER, fb[i]); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tgt[i], 0); }
  }
  function fail(why) {                                                 // the plain filter it is: until the next match when it was slow or the chip was taken away, else for good
    if (gl && gl.isContextLost()) why = 'lost';                        // in the middle of a step it looks like a shader that will not link or a black picture, and those two are for good
    if (why === 'lost' && !gone && steps) gone = steps.level;
    if (log) log(why); dead = why !== 'slow' && why !== 'lost'; drop(); ready = false; lay = show = null; if (steps) steps.level = 0;
    if (cv) { cv.remove(); const x = gl && gl.getExtension('WEBGL_lose_context'); if (x && !gl.isContextLost()) x.loseContext(); } cv = gl = null; checked = 0;
  }
  const draw3 = () => gl.drawArrays(gl.TRIANGLES, 0, 3);
  /** One camera picture. o: { lag, tanX, rot, lens }. */
  function add(now, o) {
    sizes();
    gl.disable(gl.BLEND); gl.disable(gl.DEPTH_TEST);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
    // Whole, and into a texture without a fixed size: Safari copies a video on the chip only for texImage2D (any other call paints it into memory first), Chrome has its shortest way there too
    const t0 = performance.now(); gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, video); tex.w = video.videoWidth; tex.h = video.videoHeight; if (o.ms > 0) steps.upload(performance.now() - t0); gl.generateMipmap(gl.TEXTURE_2D);
    const ok = pose(takenAt || now - o.lag, pb), ty = o.tanX * video.videoHeight / video.videoWidth, keep = laid > 0 && (ok === had) && Math.abs(o.lens / lensWas - 1) < 0.01;
    if (keep && ok) turnMat(pa, pb, o.tanX, ty, o.rot, M); else M.set(ONE);
    if (o.easy && laid) { plain = true; return; }                      // the governor is finding something out: for half a second the new picture is shown as it comes, only the curve on it
    plain = false; const from = tgt[cur]; cur = 1 - cur;
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb[cur]); gl.viewport(0, 0, W, H); gl.useProgram(lay.p);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, from);
    gl.uniform1i(lay.u.now, 0); gl.uniform1i(lay.u.old, 1); gl.uniformMatrix3fv(lay.u.turn, false, M); gl.uniform2f(lay.u.px, 1 / W, 1 / H); gl.uniform1f(lay.u.keep, keep ? Math.min(1, laid / 3 + 0.5) : 0); gl.uniform1f(lay.u.hold, holdFor(now - laidAt)); laidAt = now; gl.uniform1f(lay.u.up, 1); draw3();
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tgt[cur]); gl.generateMipmap(gl.TEXTURE_2D);
    laid = keep ? laid + 1 : 1; had = ok; lensWas = o.lens; pa.yaw = pb.yaw; pa.pitch = pb.pitch; pa.roll = pb.roll;
  }
  const px = new Uint8Array(4);
  /** Some phones hand over a black picture here while the video itself is fine. Seen once from the coarsest copy: then the filter. */
  function black(luma) {
    if (checked || !(luma > 5)) return false;
    checked = 1; const f = gl.createFramebuffer(), top = Math.floor(Math.log2(Math.max(tex.w, tex.h)));
    gl.bindFramebuffer(gl.FRAMEBUFFER, f); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, top); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); gl.deleteFramebuffer(f);
    return px[0] + px[1] + px[2] < 2;
  }
  function present(glow, wide) {
    gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, W, H); gl.useProgram(show.p); gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, plain ? tex : tgt[cur]);
    seed = (seed + 7.31) % 97; const u = show.u;
    gl.uniform1i(u.pic, 0); gl.uniform1f(u.lift, lift); gl.uniform1f(u.toe, TOE); gl.uniform1f(u.wide, wide); gl.uniform1f(u.seed, seed); gl.uniform3f(u.at, glow.u, glow.v, glow.k); gl.uniform3f(u.warm, 1.12, 0.97, 0.76); gl.uniform1f(u.up, -1); draw3();
  }
  /** The page's own filter. Only its strength is set here (--lift, base.css), so that the style sheet can still take the colour away when the player is tagged out (hud.css). */
  function filter(k) {
    if (Math.abs(k - css) < 0.01) return; css = k;
    if (k > 1.01) video.style.setProperty('--lift', k.toFixed(2)); else video.style.removeProperty('--lift');
    video.classList.toggle('lifted', k > 1.01);
  }

  return {
    get lift() { return lift; },
    /** Is the picture being lifted? False by day, and in the seconds in which the canvas only waits whether it gets dark again. */
    get dark() { return on && lift >= OFF; },
    /** How the picture is drawn now: 'off', 'full', 'half' or 'filter'. */
    get how() { return !on ? 'off' : !steps || steps.level < 1 || dead ? 'filter' : steps.level > 1 ? 'full' : 'half'; },
    /** Could it do with less work, if that is what the frames need? */
    get can() { return on && !dead && ready && !!steps && steps.can(lastNow); },
    /** Seconds by which the picture is later on the glass than the plain video would be. */
    get late() { return cv && cv.className === 'on' ? 1 / 60 : 0; },
    get canvas() { return cv && laid > 2 && cv.className === 'on' ? cv : null; },
    /** A new match: it may try the best way again. level: 2 or 1 by what the phone can carry, 0 the filter only. */
    start(level) { gone = 0; steps = makeSteps(level); if (level < 1 && cv) fail('slow'); },
    /** The game's own 3D view was taken away and has come back: once a match the night picture tries again too, on the step it stood on. */
    back() { if (gl && gl.isContextLost()) fail('lost'); if (gone > 0) { steps = makeSteps(gone); gone = -1; } },
    zoom(css2) { zoom = css2; if (cv) cv.style.transform = css2; },
    stop() { goal = lift = 0; this.off(); },
    off() { if (!on) return; on = false; if (cv) cv.className = ''; filter(1); drop(); if (id && video.cancelVideoFrameCallback) video.cancelVideoFrameCallback(id); id = 0; },
    /** Once a frame in the real world. luma: mean of the camera's picture or -1; o: { lag, tanX, rot, lens, thin, ms, rate, heat, spare, easy (cheaply, for a moment), down (a step down, now), glow: {u, v, k}, wide }. */
    step(now, dt, luma, o) {
      lastNow = now;
      if (luma >= 0) goal = liftFor(luma, o.thin);
      lift = easeLift(lift, goal, dt); if (lift < 0.002 && !goal) lift = 0;
      if (!on) { if (lift < ON || !video.videoWidth) return; on = true; dark = now; fresh = 1; laid = 0; if (hasRvfc && !id) id = video.requestVideoFrameCallback(tick); }
      else if (lift >= OFF) dark = now; else if (now - dark > STAY) { this.off(); return; }
      if (!steps) steps = makeSteps(2);
      if (steps.hot(o.heat) || (o.down ? steps.asked(now, o.spare) : steps.frame(o.ms, now, o.rate, !ready, o.spare))) { if (log) log('step ' + steps.level); if (steps.level < 1) fail('slow'); else laid = 0; }
      if (steps.level < 1 || dead) { filter(clamp(shown(luma > 0 ? luma : 40, lift) / Math.max(luma > 0 ? luma : 40, 8), 1, 1.9)); return; }
      if (cv && gl.isContextLost()) { fail('lost'); return; }          // the page is told of it only later
      if (!build()) return;
      if (!hasRvfc && video.currentTime !== lastT) { lastT = video.currentTime; fresh++; takenAt = 0; }
      if (!video.videoWidth || (!fresh && !(o.glow.k > 0 || o.glow.was) && Math.abs(lift - goal) < 0.01) || !(video.readyState >= 2)) return;
      try {
        if (fresh) { add(now, o); fresh = 0; if (steps.level < 1) { fail('slow'); return; } if (black(luma)) { fail('black'); return; } }
        if (laid) { present(o.glow, o.wide); if (laid > 1) cv.className = 'on'; }
        if (css !== 1) filter(1);
      } catch (e) { fail('error ' + (e && e.message)); }
    },
  };
}
