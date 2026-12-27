// Real cover on the screen (SPEC, the real room): real things hide what the game draws behind them.
// Before anything else is drawn over the camera picture, one triangle over the whole screen writes only DEPTH: how far away the real thing is that the camera
// sees at that point (src/room/cut.js, made in the worker). Everything drawn after it into the world, figures, plates, smoke, tracers, is then cut by the
// chip's own depth test, with no change to any of it. Own hands and weapon are drawn later with a depth of their own, the HUD is not on this canvas.
//   Two small pictures say where things hide: the last camera look (sharp edges), turned to where the phone looks now, and the memory by direction for
//   everything outside that look. The mask follows the VIDEO: the pose of the sensors without the kick of a shot, and the angle the picture is shown at now,
//   scope and lens included.
//   A soft edge: where the canvas has several samples a pixel (every phone with graphics to spare), the triangle is drawn four times, each into a part of the
//   samples and moved by a part of a pixel. So the edge of a sofa runs over about two pixels for everything alike. The three extra draws are kept to the part
//   of the screen where figures are. The same four parts take turns when a new look comes in (0.12 s) and when cover comes or goes, so nothing blinks.
//   Without samples to spare: one draw, and the edge is spread over a 2 x 2 pattern.
// sweep(): the wave of fine dots that runs once over the real things when the room was understood.
import { DEG } from '../core/util.js';
import { RIM } from '../room/cut.js';

const VS = `
uniform mat3 uLook, uTurn; uniform vec4 uTan; uniform vec2 uJit;
varying vec3 vQ, vW;
void main() {
  vec3 c = vec3((position.x + uJit.x) * uTan.x, (position.y + uJit.y) * uTan.y, -1.0);
  vW = uTurn * c; vQ = uLook * vW; gl_Position = vec4(position.xy, 0.0, 1.0);
}`;
const WHERE = `
uniform sampler2D tMem; uniform vec3 uMem;                 // is there one; its highest and lowest direction, degrees
varying vec3 vQ, vW;
vec2 way(vec3 w) { return vec2(atan(w.x, -w.z) * 0.159154943 + 1.0, (uMem.y - degrees(atan(w.y, length(w.xz)))) / (uMem.y - uMem.z)); }`;
const FS = `
uniform sampler2D tLook; uniform vec4 uTan; uniform vec3 uHow;   // is there a look; how firmly real things hide (one draw only); spread the edge by pattern
${WHERE}
void main() {
  vec3 q = vQ, w = vW; float part = 0.5;
  if (uHow.z > 0.0) {
    vec2 g = mod(floor(gl_FragCoord.xy), 2.0); part = (g.x * 2.0 + abs(g.x - g.y)) * 0.25 + 0.125;
    vec2 o = (vec2(g.y, 1.0 - g.x) - 0.5) * 0.9; q += dFdx(vQ) * o.x + dFdy(vQ) * o.y; w += dFdx(vW) * o.x + dFdy(vW) * o.y;
  }
  float v = 0.0, a = -q.z; vec2 p = q.xy / (max(a, 1e-3) * uTan.zw);
  if (uHow.x > 0.5 && a > 0.05 && abs(p.x) < RIM && abs(p.y) < RIM) v = texture2D(tLook, vec2(p.x, -p.y) * 0.5 + 0.5).r * a;
  else if (uMem.x > 0.5) { vec2 m = way(w); if (m.y > 0.0 && m.y < 1.0) v = texture2D(tMem, m).r * length(w); }
  if (part > uHow.y) v = 0.0;
  gl_FragDepthEXT = clamp(uDepth.x - uDepth.y * v, 0.0, 1.0);
  gl_FragColor = vec4(0.0);
}`;
const DOTS = `
uniform float uT;
${WHERE}
void main() {
  vec2 m = way(vW); if (uMem.x < 0.5 || m.y < 0.0 || m.y > 1.0) discard;
  float el = mix(uMem.y, uMem.z, m.y), row = floor(el / STEP), ce = (row + 0.5) * STEP, n = floor(360.0 * cos(radians(ce)) / STEP), x = fract(m.x) * n + mod(row, 2.0) * 0.5;
  vec2 at = vec2((floor(x) + 0.5 - mod(row, 2.0) * 0.5) / n, (uMem.y - ce) / (uMem.y - uMem.z));
  float v = texture2D(tMem, at).r; if (v <= 0.0) discard;                                             // nothing there that could hide anybody
  float d = length(vec2(fract(x) - 0.5, (el - ce) / STEP)), px = length(vec2(dFdx(vW.x), dFdy(vW.y))) * 57.3 / STEP, spot = 1.0 - smoothstep(0.10, 0.10 + 1.4 * px, d);
  float r = 1.0 / v, wave = uT * 9.0, k = exp(-pow((r - wave) / (0.7 + 0.12 * r), 2.0)) * (1.0 - smoothstep(0.75, 1.0, uT)); float al = spot * k * 0.85; if (al < 0.01) discard;
  gl_FragColor = vec4(0.72, 0.97, 1.0, al);
}`;
const JIT = [[0.35, -0.75], [-0.75, -0.35], [0.75, 0.35], [-0.35, 0.75]];      // pixels: the four parts of a soft edge
const TURN = [0.45, 0.2, 0.7, 0.05];                                         // when each part goes over to the new look, share of BLEND
const BLEND = 0.12, SWEEP = 0.65;                                            // s

/** Turn of a camera (compass yaw, pitch up, roll; degrees) as the rows of world-from-camera, into the 9 numbers of out. Same turn as Engine.poseAR. */
export function turnOf(yaw, pitch, roll, out) {
  const a = -yaw * DEG, b = pitch * DEG, c = -(roll || 0) * DEG, ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b), cc = Math.cos(c), sc = Math.sin(c);
  out[0] = ca * cc + sa * sb * sc; out[1] = -ca * sc + sa * sb * cc; out[2] = sa * cb; out[3] = cb * sc; out[4] = cb * cc; out[5] = -sb; out[6] = -sa * cc + ca * sb * sc; out[7] = sa * sc + ca * sb * cc; out[8] = ca * cb;
  return out;
}

/** The other way round, from the room to that camera: the turn laid on its side. */
export function lay(M, out) { out[0] = M[0]; out[1] = M[3]; out[2] = M[6]; out[3] = M[1]; out[4] = M[4]; out[5] = M[7]; out[6] = M[2]; out[7] = M[5]; out[8] = M[8]; return out; }

/** R: the Engine's. -> null where the browser has no WebGL 2 (then nothing is hidden). */
export function makeCover(R) {
  const T = R.THREE, r = R.renderer, gl = r.getContext(); if (!r.capabilities.isWebGL2) return null;
  const many = gl.getParameter(gl.SAMPLES) >= 4, parts = many ? 4 : 1, near = R.camera.near, far = R.camera.far;
  const tri = new T.BufferGeometry(); tri.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
  const sheet = () => { const t = new T.DataTexture(new Float32Array(1), 1, 1, T.RedFormat, T.FloatType); t.internalFormat = 'R16F'; t.minFilter = t.magFilter = T.LinearFilter; t.generateMipmaps = false; t.flipY = false; t.unpackAlignment = 4; return t; };
  const looks = [0, 1].map(() => ({ tex: sheet(), R: new Float32Array(9), tx: 1, ty: 1, on: false, cut: null, w: 1, h: 1 })), mem = sheet(); mem.wrapS = T.RepeatWrapping;
  const uMem = { value: new T.Vector3(0, 90, -90) }, uTurn = { value: new T.Matrix3() }, tMem = { value: mem }, group = new T.Group(), box = [0, 0, 0, 0], N = new Float32Array(9);
  const defs = `#define RIM ${RIM.toFixed(4)}\n#define STEP 1.35\nconst vec2 uDepth = vec2(${(0.5 * (far + near) / (far - near) + 0.5).toFixed(9)}, ${(far * near / (far - near)).toFixed(9)});\n`;
  const meshes = []; let cur = 0, born = -9, shown = 0, wait = null, sweepAt = -9, have = false;
  const all = { depthTest: true, depthWrite: true, depthFunc: T.AlwaysDepth, colorWrite: false, transparent: false, toneMapped: false, fog: false, extensions: { fragDepth: true, derivatives: true } };
  for (let g = 0; g < parts; g++) {
    const mat = new T.ShaderMaterial({ ...all, uniforms: { tLook: { value: looks[0].tex }, tMem, uMem, uTurn, uLook: { value: new T.Matrix3() }, uTan: { value: new T.Vector4(1, 1, 1, 1) }, uJit: { value: new T.Vector2() }, uHow: { value: new T.Vector3(0, 1, many ? 0 : 1) } }, vertexShader: VS, fragmentShader: defs + FS });
    const mesh = new T.Mesh(tri, mat); mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = -1e6 + g; mesh.name = 'cover-' + g; mesh.visible = false; meshes.push(mesh); group.add(mesh);
    if (g > 0) {
      mesh.onBeforeRender = () => { gl.enable(gl.SAMPLE_COVERAGE); gl.sampleCoverage(1 - g * 0.25, false); gl.enable(gl.SCISSOR_TEST); gl.scissor(box[0], box[1], box[2], box[3]); };
      mesh.onAfterRender = () => { gl.disable(gl.SAMPLE_COVERAGE); gl.disable(gl.SCISSOR_TEST); };
    }
  }
  const dotU = { tMem, uMem, uTurn, uLook: { value: new T.Matrix3() }, uTan: { value: new T.Vector4(1, 1, 1, 1) }, uJit: { value: new T.Vector2() }, uT: { value: 0 } };
  const dots = new T.Mesh(tri, new T.ShaderMaterial({ uniforms: dotU, vertexShader: VS, fragmentShader: defs + DOTS, transparent: true, depthTest: false, depthWrite: false, toneMapped: false, fog: false, extensions: { derivatives: true } }));
  dots.frustumCulled = false; dots.matrixAutoUpdate = false; dots.renderOrder = 40; dots.name = 'cover-dots'; dots.visible = false; group.add(dots);
  group.name = 'cover'; R.scene.add(group);

  function put(tex, data, w, h) { const im = tex.image; im.data = data; im.width = w; im.height = h; tex.needsUpdate = true; }
  function show(on) { for (const m of meshes) if (m.visible !== on) m.visible = on; }
  const C = {
    parts, looks, get at() { return born; },
    /** A new look: { cut, w, h, view: { yaw, pitch, roll, hfov, ratio } }. now: s. The numbers are read when the next frame is drawn. */
    look(a, now) {
      cur = 1 - cur; const L = looks[cur]; put(L.tex, a.cut, a.w, a.h); L.cut = a.cut; L.w = a.w; L.h = a.h; lay(turnOf(a.view.yaw, a.view.pitch, a.view.roll, N), L.R); L.tx = Math.tan(a.view.hfov * DEG / 2); L.ty = L.tx / a.view.ratio; L.on = true; born = now;
    },
    /** The last look is too old or was no good: the memory alone. */
    blind(now) { if (!looks[cur].on) return; cur = 1 - cur; looks[cur].on = false; born = now; },
    /** The memory: { cut, W, H, low, high }; it is brought over one frame after a look that came with it, so no frame has to carry both. */
    memory(m) { wait = m; },
    /** Which look counts now, for whoever asks with numbers: the chip and they must agree. */
    get now() { const L = looks[cur]; return L.on ? L : null; },
    /** Every frame. sure 0..1: how firmly real things hide; yaw, pitch, roll: where the picture on the screen was taken, in the room's turn; area: what holds all figures, [x0, y0, x1, y1] in shares of the screen (0, 0 = bottom left), or null; bare: what is remembered is not true any more, only the look counts */
    frame(now, sure, yaw, pitch, roll, area, bare) {
      uMem.value.x = have && !bare ? 1 : 0; shown = sure; const on = sure > 0.01 && (looks[0].on || looks[1].on || uMem.value.x > 0);
      if (wait && now > born + 0.001) { put(mem, wait.cut, wait.W, wait.H); uMem.value.set(bare ? 0 : 1, wait.high, wait.low); have = true; wait = null; }
      const t = (now - sweepAt) / SWEEP, wave = t >= 0 && t < 1 && uMem.value.x > 0; if (dots.visible !== wave) dots.visible = wave; if (!on) { show(false); if (!wave) return; }
      turnOf(yaw, pitch, roll, N); uTurn.value.set(N[0], N[1], N[2], N[3], N[4], N[5], N[6], N[7], N[8]);
      const e = R.camera.projectionMatrix.elements, tx = 1 / e[0], ty = 1 / e[5], W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
      if (wave) { dotU.uT.value = t; dotU.uTan.value.set(tx, ty, 1, 1); }
      if (!on) return;
      if (area) { box[0] = Math.max(0, Math.floor(area[0] * W) - 2); box[1] = Math.max(0, Math.floor(area[1] * H) - 2); box[2] = Math.min(W, Math.ceil(area[2] * W) + 2) - box[0]; box[3] = Math.min(H, Math.ceil(area[3] * H) + 2) - box[1]; }
      const mix = (now - born) / BLEND;
      for (let g = 0; g < parts; g++) {
        const m = meshes[g], u = m.material.uniforms, L = looks[mix >= (many ? TURN[g] : 0) ? cur : 1 - cur], M = L.R, want = g === 0 || (!!area && box[2] > 0 && box[3] > 0); if (m.visible !== want) m.visible = want; if (!want) continue;
        u.tLook.value = L.tex; u.uLook.value.set(M[0], M[1], M[2], M[3], M[4], M[5], M[6], M[7], M[8]); u.uTan.value.set(tx, ty, L.tx, L.ty);
        const j = many ? JIT[g] : null; if (j) u.uJit.value.set(j[0] * 2 / W, j[1] * 2 / H);
        u.uHow.value.x = L.on ? 1 : 0; u.uHow.value.y = many ? (sure > (g + 0.5) / parts ? 1 : 0) : sure;
      }
    },
    /** The wave of dots, once. */
    sweep(now) { sweepAt = now; }, get sweeping() { return dots.visible; },
    /** Everything seen is forgotten (another match, the picture was lost). */
    clear() { looks[0].on = looks[1].on = have = false; uMem.value.x = 0; wait = null; born = -9; show(false); dots.visible = false; },
    state: () => ({ parts, shown, on: meshes[0].visible, soft: parts > 1 && meshes[1].visible, look: looks[cur].on, memory: uMem.value.x > 0, box: box.slice() }),
  };
  // The browser took the graphics away and gave them back: the arrays of the old pictures may be in the worker by now, so both start empty and the next look fills them.
  r.domElement.addEventListener('webglcontextrestored', () => { for (const t of [looks[0].tex, looks[1].tex, mem]) put(t, new Float32Array(1), 1, 1); C.clear(); });
  return C;
}
