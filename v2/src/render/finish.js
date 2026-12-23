// Prism Tag v2 — the last touch, only on the best tier of a strong phone or a computer: the finished picture is copied
// once and drawn back with a little sharpening on the range, or a little of a phone camera's softness on what is drawn
// over the real world; moving grain; and light spilling only from what is as bright as a lamp. Everything else (tone curve,
// grade, still grain) is in film.js and costs nothing extra, so the picture without this pass is the same picture.
const QV = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
const BRIGHT = `uniform sampler2D t; uniform vec2 px; varying vec2 vUv;
void main() { vec4 s = vec4(0.0); for (int i = 0; i < 4; i++) { vec2 o = vec2(i == 0 || i == 3 ? -1.0 : 1.0, i < 2 ? -1.0 : 1.0); vec4 c = texture2D(t, vUv + o * px); float y = max(c.r, max(c.g, c.b)); s += c * smoothstep(0.94, 1.0, y); } gl_FragColor = vec4(s.rgb * 0.25, 1.0); }`;
const BLUR = `uniform sampler2D t; uniform vec2 px; varying vec2 vUv;
void main() { vec3 s = texture2D(t, vUv).rgb * 0.227; s += (texture2D(t, vUv + px * 1.385).rgb + texture2D(t, vUv - px * 1.385).rgb) * 0.316; s += (texture2D(t, vUv + px * 3.231).rgb + texture2D(t, vUv - px * 3.231).rgb) * 0.0703; gl_FragColor = vec4(s, 1.0); }`;
const LAST = `uniform sampler2D t, b; uniform vec2 px; uniform float sharp, grain, glow, seed; varying vec2 vUv;
void main() {
  vec4 c = texture2D(t, vUv), n = texture2D(t, vUv + vec2(0.0, px.y)), s = texture2D(t, vUv - vec2(0.0, px.y)), e = texture2D(t, vUv + vec2(px.x, 0.0)), w = texture2D(t, vUv - vec2(px.x, 0.0));
  vec4 lo = min(c, min(min(n, s), min(e, w))), hi = max(c, max(max(n, s), max(e, w))), avg = (n + s + e + w) * 0.25;
  vec4 r = sharp > 0.0 ? clamp(c + (c - avg) * sharp, lo - 0.03, hi + 0.03) : mix(c, avg, -sharp);
  vec3 g = texture2D(b, vUv).rgb;
  float h = fract(sin(dot(gl_FragCoord.xy + seed, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;
  r.rgb += h * grain * (0.35 + 0.65 * sqrt(max(r.g, 0.0))) * r.a + g * glow;
  r.a = clamp(max(r.a, max(g.r, g.g) * glow), 0.0, 1.0);
  gl_FragColor = clamp(r, 0.0, 1.0);
}`;
export function makeFinish(T, renderer, mobile) {
  const cam = new T.OrthographicCamera(-1, 1, 1, -1, 0, 1), scene = new T.Scene(), quad = new T.Mesh(new T.PlaneGeometry(2, 2), null), size = new T.Vector2(), zero = new T.Vector2();
  quad.frustumCulled = false; scene.add(quad);
  const mat = (fs, u) => new T.ShaderMaterial({ uniforms: u, vertexShader: QV, fragmentShader: fs, depthTest: false, depthWrite: false, toneMapped: false, blending: T.NoBlending });
  const mBright = mat(BRIGHT, { t: { value: null }, px: { value: new T.Vector2() } }), mBlur = mat(BLUR, { t: { value: null }, px: { value: new T.Vector2() } });
  const mLast = mat(LAST, { t: { value: null }, b: { value: null }, px: { value: new T.Vector2() }, sharp: { value: 0 }, grain: { value: 0 }, glow: { value: 0.5 }, seed: { value: 0 } });
  let copy = null, a = null, b = null, W = 0, H = 0;
  const free = () => { for (const x of [copy, a, b]) if (x) x.dispose(); copy = a = b = null; W = H = 0; };
  const pass = (m, to) => { quad.material = m; renderer.setRenderTarget(to); renderer.render(scene, cam); };
  return {
    on: true, reset: free,
    draw(R, now) {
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
      u.sharp.value = R.isAR ? -0.34 : 0.42; u.grain.value = R.isAR ? 0.045 : 0.018; u.glow.value = 0.5; u.seed.value = (now * 61) % 97;
      pass(mLast, null); renderer.shadowMap.autoUpdate = auto;
    },
  };
}
