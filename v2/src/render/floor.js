// Prism Tag v2 — shadows on the real floor. The camera shows the floor, so nothing is drawn there but the darkening: a
// soft shadow of the figures from the engine's shadow map (narrow where a foot touches, wider with the height of what
// throws it) and a wide faint one for the light the body takes away all round. Only where the shadow map is on.
const VS = `
#include <common>
#include <shadowmap_pars_vertex>
varying vec3 vW;
void main() {
  vec3 objectNormal = vec3(0.0, 1.0, 0.0), transformedNormal = normalMatrix * objectNormal;
  vec4 worldPosition = modelMatrix * vec4(position, 1.0); vW = worldPosition.xyz;
  gl_Position = projectionMatrix * viewMatrix * worldPosition;
  #include <shadowmap_vertex>
}`;
const FS = `
#include <common>
#include <packing>
#include <bsdfs>
#include <lights_pars_begin>
#include <shadowmap_pars_fragment>
uniform vec3 uEye; uniform float uDark, uSpan;
varying vec3 vW;
void main() {
  float a = 0.0;
  #if NUM_DIR_LIGHT_SHADOWS > 0
  vec3 c = vDirectionalShadowCoord[0].xyz / vDirectionalShadowCoord[0].w; c.z -= 0.0009;
  if (c.x > 0.02 && c.x < 0.98 && c.y > 0.02 && c.y < 0.98) {
    float t = 1.5707963 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), m = 1.0 / uSpan;
    float hit = 0.0, gap = 0.0, s = 0.0, w = 0.0;
    for (int i = 0; i < 8; i++) {                       // how far above the floor is what is in the way? (metres)
      float f = (float(i) + 0.5) / 8.0, r = sqrt(f) * 0.55 * m, g = t + float(i) * 2.3999632;
      float d = c.z - unpackRGBAToDepth(texture2D(directionalShadowMap[0], c.xy + r * vec2(cos(g), sin(g))));
      if (d > 0.0) { hit += 1.0; gap += min(d * 170.0, 2.2); }
    }
    if (hit > 0.0) {
      float soft = (0.018 + 0.13 * gap / hit) * m;
      for (int i = 0; i < 14; i++) {
        float f = (float(i) + 0.5) / 14.0, g = t + float(i) * 2.3999632; vec2 o = sqrt(f) * vec2(cos(g), sin(g));
        s += clamp((c.z - unpackRGBAToDepth(texture2D(directionalShadowMap[0], c.xy + o * soft))) * 2600.0 + 0.5, 0.0, 1.0);
      }
      a = s / 14.0 * 0.72 + hit / 8.0 * 0.28;
    }
  }
  #endif
  // each block of 2 x 2 pixels looked in four different directions: their mean takes the grain out, for nothing
  vec2 q = mod(floor(gl_FragCoord.xy), 2.0); a = a + (0.5 - q.x) * dFdx(a) + (0.5 - q.y) * dFdy(a); a = clamp(a, 0.0, 1.0);
  a *= uDark * (1.0 - smoothstep(9.0, 15.0, distance(uEye, vW)));
  if (a < 0.004) discard;
  gl_FragColor = vec4(0.012, 0.011, 0.014, a);
}`;
/** Is anything drawn that throws a shadow? o: the scene, or a part of it. */
export function throwsShadow(o) {
  if (!o.visible) return false; if (o.isMesh && o.castShadow && !(o.isInstancedMesh && !o.count)) return true;
  for (const c of o.children) if (throwsShadow(c)) return true;
  return false;
}
/** In a real room most of the time nobody near the player throws a shadow. Then the shadow map is emptied once and left alone, and the floor is not searched for shadows, 22 looks for
 *  each of its pixels: the picture is the same, the phone stays cooler (SPEC 14.13). */
export function makeShadowRest(renderer) {
  let empty = false;
  return {
    /** Something else was drawn with this lamp, or the shadows were switched: the map is drawn again. */
    wake(on) { empty = false; renderer.shadowMap.autoUpdate = !!on; },
    /** Once a frame before it is drawn. on: shadows are on; real: in the real world (the range has its fixed shade in the map). Returns true when there is no shadow to look for. */
    frame(scene, on, real) { const none = on && real && !throwsShadow(scene); renderer.shadowMap.autoUpdate = !!on && !(none && empty); empty = none; return none; },
  };
}
export function makeFloor(T, renderer) {
  const geo = new T.PlaneGeometry(26, 26); geo.rotateX(-Math.PI / 2);
  const u = T.UniformsUtils.merge([T.UniformsLib.lights, { uDark: { value: 0.6 }, uSpan: { value: 26 }, uEye: { value: new T.Vector3() } }]);
  const mat = new T.ShaderMaterial({ uniforms: u, vertexShader: VS, fragmentShader: FS, lights: true, transparent: true, depthWrite: false, fog: false, toneMapped: false }); mat.extensions.derivatives = true;
  const mesh = new T.Mesh(geo, mat); mesh.name = 'real-floor'; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.renderOrder = -40; mesh.visible = false;
  return {
    mesh,
    /** none: nobody throws a shadow in this frame (makeShadowRest). */
    update(R, key, level, none) {
      const on = R.isAR && key.castShadow && R.quality > 1 && !none;
      if (mesh.visible !== on) mesh.visible = on;
      if (!on) return;
      const p = R.camera.position, e = R.camera.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1;
      mesh.position.set(p.x - e[8] / l * 8, 0.006, p.z - e[10] / l * 8);
      u.uEye.value.copy(p); u.uDark.value = 0.42 + 0.22 * Math.min(1.4, level); u.uSpan.value = key.shadow.camera.right * 2;
    },
  };
}

// ------------------------------------------------ middle and low tiers: no shadow map ------------------------------------------------
// One quad a figure lies on the floor where its shadow falls, and the shader works the shadow out: two legs, a trunk, a
// head and what it holds, each as a rod seen from the light, sharper near the feet and softer the higher the part is.
const SVS = `
attribute vec4 iAt; attribute vec4 iTo;                  // x, z, size, strength; facing (sin, cos), stride, lying
uniform vec2 uDir; uniform float uCot;
varying vec2 vQ; varying vec4 vTo; varying float vK;
void main() {
  float s = iAt.z, len = 1.9 * uCot * s, w = 0.75 * s;
  vec2 d = uDir, n = vec2(-d.y, d.x), p = d * mix(-0.7 * s, len + 0.35 * s, position.y) + n * w * position.x * 2.0;
  vQ = p / s; vTo = iTo; vK = iAt.w;
  vec4 mv = modelViewMatrix * vec4(iAt.x + p.x, 0.012, iAt.y + p.y, 1.0); mv.xyz *= 0.9988;
  gl_Position = projectionMatrix * mv;
}`;
const SFS = `
uniform vec2 uDir; uniform float uCot, uSoft;
varying vec2 vQ; varying vec4 vTo; varying float vK;
float gone = 1.0;                                        // share of the light that still gets through
/** A rod from a (floor plan) at height h0 to b at h1, radius r. */
void rod(vec2 a, float h0, vec2 b, float h1, float r) {
  vec2 p0 = a + uDir * h0 * uCot, p1 = b + uDir * h1 * uCot, e = p1 - p0;
  float t = clamp(dot(vQ - p0, e) / max(dot(e, e), 1e-4), 0.0, 1.0), h = mix(h0, h1, t), blur = 0.012 + uSoft * h, d = distance(vQ, p0 + e * t);
  gone *= 1.0 - smoothstep(r + blur, max(0.0, r - blur), d) * min(1.0, 1.15 * r / blur);
}
void main() {
  vec2 f = vTo.xy, s = vec2(-f.y, f.x);                  // ahead, to its right
  vec2 l = -s * 0.13 + f * vTo.z, r = s * 0.13 - f * vTo.z;
  rod(l, 0.03, -s * 0.08, 0.88, 0.075); rod(r, 0.03, s * 0.08, 0.88, 0.075);
  rod(vec2(0.0), 0.92, vec2(0.0), 1.42, 0.19);
  rod(s * 0.17 + f * 0.05, 1.20, f * 0.62, 1.32, 0.06);
  rod(vec2(0.0), 1.60, f * 0.02, 1.72, 0.105);
  float a = (1.0 - gone) * vK; if (a < 0.004) discard;
  gl_FragColor = vec4(0.012, 0.011, 0.014, a);
}`;
const FIGS = 14;
export function makeSoftShadows(T) {
  const geo = new T.InstancedBufferGeometry(); geo.setAttribute('position', new T.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3)); geo.setIndex([0, 1, 2, 0, 2, 3]);
  const at = new T.InstancedBufferAttribute(new Float32Array(FIGS * 4), 4), to = new T.InstancedBufferAttribute(new Float32Array(FIGS * 4), 4); at.setUsage(T.DynamicDrawUsage); to.setUsage(T.DynamicDrawUsage);
  geo.setAttribute('iAt', at); geo.setAttribute('iTo', to); geo.instanceCount = 0;
  const u = { uDir: { value: new T.Vector2(1, 0) }, uCot: { value: 0.6 }, uSoft: { value: 0.1 } };
  const mat = new T.ShaderMaterial({ uniforms: u, vertexShader: SVS, fragmentShader: SFS, transparent: true, depthWrite: false, side: T.DoubleSide, fog: false, toneMapped: false });
  const mesh = new T.Mesh(geo, mat); mesh.name = 'soft-shadows'; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = -39; mesh.visible = false;
  let n = 0, R = null, ctx = null, dark = 0; const A = at.array, B = to.array;
  const one = (p) => {
    if (n >= FIGS || p.isMe || p.perk || p.alive === false || p.outside || (R.isAR && !(p.bot > 0))) return;      // a real person throws a real shadow
    const x = p.rx !== undefined ? p.rx : p.x, z = p.rz !== undefined ? p.rz : p.z, c = R.camera.position, d = Math.sqrt((x - c.x) * (x - c.x) + (z - c.z) * (z - c.z)); if (!(d < 30)) return;
    let k = dark * (1 - Math.max(0, d - 18) / 12);
    if (!R.isAR) { const Y = ctx.mods.Arena3D; k *= Y && Y.sunAt ? Y.sunAt(x, z, 0.05) : 1; if (k < 0.02) return; }
    const yw = (p.ryaw !== undefined ? p.ryaw : p.yaw || 0) * Math.PI / 180, i = n++ * 4, g = p.boss ? 1.3 : 1;
    A[i] = x; A[i + 1] = z; A[i + 2] = g; A[i + 3] = k; B[i] = Math.sin(yw); B[i + 1] = -Math.cos(yw); B[i + 2] = p.speed > 0.6 ? 0.24 * Math.sin((x + z) * 3.6) : 0.05; B[i + 3] = 0;
  };
  return {
    mesh,
    update(Rin, ctxIn, key, level) {
      R = Rin; ctx = ctxIn; n = 0;
      if (R.quality < 2 && ctx.G.phase !== 'home') {
        const h = Math.sqrt(key[0] * key[0] + key[2] * key[2]); u.uDir.value.set(-key[0] / h, -key[2] / h); u.uCot.value = h / key[1]; u.uSoft.value = R.isAR ? 0.12 : 0.02; dark = R.isAR ? 0.48 + 0.16 * Math.min(1.4, level) : 0.62;
        ctx.G.players.forEach(one);
      }
      geo.instanceCount = n; const on = n > 0; if (mesh.visible !== on) mesh.visible = on; if (on) { at.needsUpdate = true; to.needsUpdate = true; }
    },
  };
}
