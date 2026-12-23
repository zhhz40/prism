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
    float t = 6.2831853 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))), m = 1.0 / uSpan;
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
        s += step(unpackRGBAToDepth(texture2D(directionalShadowMap[0], c.xy + o * soft)), c.z);
      }
      a = s / 14.0 * 0.72 + hit / 8.0 * 0.28;
    }
  }
  #endif
  a *= uDark * (1.0 - smoothstep(9.0, 15.0, distance(uEye, vW)));
  if (a < 0.004) discard;
  gl_FragColor = vec4(0.012, 0.011, 0.014, a);
}`;
export function makeFloor(T, renderer) {
  const geo = new T.PlaneGeometry(26, 26); geo.rotateX(-Math.PI / 2);
  const u = T.UniformsUtils.merge([T.UniformsLib.lights, { uDark: { value: 0.6 }, uSpan: { value: 26 }, uEye: { value: new T.Vector3() } }]);
  const mat = new T.ShaderMaterial({ uniforms: u, vertexShader: VS, fragmentShader: FS, lights: true, transparent: true, depthWrite: false, fog: false, toneMapped: false });
  const mesh = new T.Mesh(geo, mat); mesh.name = 'real-floor'; mesh.receiveShadow = true; mesh.frustumCulled = false; mesh.renderOrder = -40; mesh.visible = false;
  return {
    mesh,
    update(R, key, level) {
      const on = R.isAR && key.castShadow && R.quality > 1;
      if (mesh.visible !== on) mesh.visible = on;
      if (!on) return;
      const p = R.camera.position, e = R.camera.matrixWorld.elements, l = Math.hypot(e[8], e[10]) || 1;
      mesh.position.set(p.x - e[8] / l * 8, 0.006, p.z - e[10] / l * 8);
      u.uEye.value.copy(p); u.uDark.value = 0.42 + 0.22 * Math.min(1.4, level); u.uSpan.value = key.shadow.camera.right * 2;
    },
  };
}
