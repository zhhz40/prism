// Prism Tag v2 — the film: one tone curve and a light grade for everything that is drawn (three.js puts it into every
// shader as its "custom" tone mapping, so it costs no extra pass and works on the slowest phone).
// Curve: straight through the middle, a soft toe and a long shoulder (after H. Uchimura's formula, 2017), so daylight keeps
// its colour and nothing clips hard. Grade: shadows a touch cool, lights a touch warm. Then the grain of a small camera,
// which also hides banding.
export const FILM = `
vec3 CustomToneMapping( vec3 color ) {
  vec3 x = max(color * toneMappingExposure, vec3(0.0));
  const float a = 1.05, m = 0.20, l = 0.40, c = 1.24;
  const float l0 = (1.0 - m) * l / a, S0 = m + l0, S1 = m + a * l0, C2 = a / (1.0 - S1);
  vec3 w0 = 1.0 - smoothstep(vec3(0.0), vec3(m), x), w2 = step(vec3(S0), x), w1 = 1.0 - w0 - w2;
  x = m * pow(x / m, vec3(c)) * w0 + (m + a * (x - m)) * w1 + (1.0 - (1.0 - S1) * exp(-C2 * (x - S0))) * w2;
  float y = dot(x, vec3(0.2126, 0.7152, 0.0722));
  x = mix(vec3(y), x, 1.05) * mix(vec3(0.97, 1.0, 1.045), vec3(1.02, 1.0, 0.965), smoothstep(0.0, 0.6, y));
  float n = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  return clamp(x + (n - 0.5) * (0.0012 + 0.012 * sqrt(max(y, 0.0))), 0.0, 1.0);
}`;
