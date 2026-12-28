// Prism Tag v2 — the last touch, only on the best tier of a strong phone or a computer: the finished picture is copied
// once and drawn back with a little sharpening on the range, or the softness, the moving grain and the smear of a turn that
// the phone's own camera shows (measured: Vision.grain) on what is drawn over the real world; and light spilling only from
// what is as bright as a lamp. Everything else (tone curve,
// grade, still grain) is in film.js and costs nothing extra, so the picture without this pass is the same picture.
const QV = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const BRIGHT = `uniform sampler2D t; uniform vec2 px; varying vec2 vUv;
void main() { vec4 s = vec4(0.0); for (int i = 0; i < 4; i++) { vec2 o = vec2(i == 0 || i == 3 ? -1.0 : 1.0, i < 2 ? -1.0 : 1.0); vec4 c = texture2D(t, vUv + o * px); float y = max(c.r, max(c.g, c.b)); s += c * smoothstep(0.94, 1.0, y); } gl_FragColor = vec4(s.rgb * 0.25, 1.0); }`;
const BLUR = `uniform sampler2D t; uniform vec2 px; varying vec2 vUv;
void main() { vec3 s = texture2D(t, vUv).rgb * 0.227; s += (texture2D(t, vUv + px * 1.385).rgb + texture2D(t, vUv - px * 1.385).rgb) * 0.316; s += (texture2D(t, vUv + px * 3.231).rgb + texture2D(t, vUv - px * 3.231).rgb) * 0.0703; gl_FragColor = vec4(s, 1.0); }`;
// The grain's random numbers are those of film.js (the "hash without sine" of Dave Hoskins, 2014, MIT licence).
const LAST = `// grain numbers: "hash without sine", (c) 2014 Dave Hoskins, MIT licence
uniform sampler2D t, b; uniform vec2 px, move; uniform float sharp, soft, grain, chroma, cell, glow, seed; varying vec2 vUv;
void main() {
  vec4 c = texture2D(t, vUv), r;
  if (sharp > 0.0) {
    vec4 n = texture2D(t, vUv + vec2(0.0, px.y)), s = texture2D(t, vUv - vec2(0.0, px.y)), e = texture2D(t, vUv + vec2(px.x, 0.0)), w = texture2D(t, vUv - vec2(px.x, 0.0));
    vec4 lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w)));
    r = clamp(c + (c - (n + s + e + w) * 0.25) * sharp, lo - 0.03, hi + 0.03);
  } else {                                               // a phone lens: each pixel takes in a little of the four round it, the wider the softer the camera draws
    vec2 o = px * (0.55 + 0.9 * soft);
    r = mix(c, (texture2D(t, vUv + o) + texture2D(t, vUv - o) + texture2D(t, vUv + vec2(o.x, -o.y)) + texture2D(t, vUv + vec2(-o.x, o.y))) * 0.25, 0.3 + 0.5 * soft);
    if (move.x != 0.0 || move.y != 0.0)                  // the phone turns: the picture is smeared along the way, as the camera smears its own
      r = r * 0.3 + (texture2D(t, vUv + move * 0.33) + texture2D(t, vUv - move * 0.33)) * 0.16 + (texture2D(t, vUv + move * 0.66) + texture2D(t, vUv - move * 0.66)) * 0.115 + (texture2D(t, vUv + move) + texture2D(t, vUv - move)) * 0.075;
  }
  vec3 g = texture2D(b, vUv).rgb;
  vec3 p = fract(vec3(floor(gl_FragCoord.xyx / max(cell, 1.0)) + seed * vec3(37.0, 17.0, 37.0)) * 0.1031); p += dot(p, p.yzx + 33.33);
  float h = fract((p.x + p.y) * p.z), h2 = fract(h * 61.7 + p.x * 7.3), h3 = fract(h * 113.3 + p.y * 5.9);
  r.rgb += ((h - 0.5) + chroma * vec3(h2 - 0.5, 0.5 - 0.5 * (h2 + h3), h3 - 0.5)) * grain * (0.45 + 0.55 * smoothstep(0.0, 0.12, r.g)) * r.a + g * glow;
  r.a = clamp(max(r.a, max(g.r, g.g) * glow), 0.0, 1.0);
  gl_FragColor = clamp(r, 0.0, 1.0);
}`;
export function makeFinish(T, renderer, mobile) {
  const cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), scene = new T.Scene(), quad = new T.Mesh(new T.PlaneGeometry(2, 2), null), size = new T.Vector2(), zero = new T.Vector2();
  quad.frustumCulled = false; scene.add(quad);
  const mat = (fs, u) => new T.ShaderMaterial({ uniforms: u, vertexShader: QV, fragmentShader: fs, depthTest: false, depthWrite: false, toneMapped: false, blending: T.NoBlending });
  const mBright = mat(BRIGHT, { t: { value: null }, px: { value: new T.Vector2() } }), mBlur = mat(BLUR, { t: { value: null }, px: { value: new T.Vector2() } });
  const mLast = mat(LAST, { t: { value: null }, b: { value: null }, px: { value: new T.Vector2() }, sharp: { value: 0 }, soft: { value: 0 }, grain: { value: 0 }, chroma: { value: 0 }, cell: { value: 1 }, glow: { value: 0.5 }, seed: { value: 0 }, move: { value: new T.Vector2() } });
  let copy = null, a = null, b = null, W = 0, H = 0;
  const free = () => { for (const x of [copy, a, b]) if (x) x.dispose(); copy = a = b = null; W = H = 0; };
  const pass = (m, to) => { quad.material = m; renderer.setRenderTarget(to); renderer.render(scene, cam); };
  return {
    on: true, reset: free,
    /** cam: how the camera draws (engine.js): { noise, soft, chroma, cell: pixels of ours to one of the camera's, move: [x, y] of the picture's width and height the turning phone smears }, or nothing. */
    draw(R, now, cam) {
      if (!this.on || R.quality < 2 || R.chip !== 'high') return;
      renderer.getDrawingBufferSize(size);
      if (size.x !== W || size.y !== H) {
        free(); W = size.x; H = size.y;
        copy = new T.DataTexture(null, W, H, T.RGBAFormat); copy.minFilter = copy.magFilter = T.LinearFilter; copy.generateMipmaps = false; copy.needsUpdate = true; renderer.initTexture(copy);
        const o = { depthBuffer: false, stencilBuffer: false, minFilter: T.LinearFilter, magFilter: T.LinearFilter, generateMipmaps: false }, w = Math.max(2, W >> 2), h = Math.max(2, H >> 2);
        a = new T.WebGLRenderTarget(w, h, o); b = new T.WebGLRenderTarget(w, h, o);
      }
      const auto = renderer.shadowMap.autoUpdate; renderer.shadowMap.autoUpdate = false;
      renderer.copyFramebufferToTexture(zero, copy);
      mBright.uniforms.t.value = copy; mBright.uniforms.px.value.set(1 / W, 1 / H); pass(mBright, a);
      mBlur.uniforms.t.value = a.texture; mBlur.uniforms.px.value.set(1.6 / a.width, 0); pass(mBlur, b);
      mBlur.uniforms.t.value = b.texture; mBlur.uniforms.px.value.set(0, 1.6 / a.height); pass(mBlur, a);
      const u = mLast.uniforms; u.t.value = copy; u.b.value = a.texture; u.px.value.set(1 / W, 1 / H);
      const ar = R.isAR, known = ar && cam && cam.known;
      u.sharp.value = ar ? -1 : 0.42; u.soft.value = known ? cam.soft : 0.35; u.grain.value = ar ? (known ? cam.noise * 3.46 : 0.045) : 0.018; u.chroma.value = known ? cam.chroma : 0; u.cell.value = known ? cam.cell : 1;
      u.glow.value = 0.5; u.seed.value = Math.floor(now * 60) % 64; if (known) u.move.value.set(cam.move[0], cam.move[1]); else u.move.value.set(0, 0);
      pass(mLast, null); renderer.shadowMap.autoUpdate = auto;
    },
  };
}
