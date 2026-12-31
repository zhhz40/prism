// Prism Tag v2 — the film: one tone curve and a light grade for everything that is drawn (three.js puts it into every
// shader as its "custom" tone mapping, so it costs no extra pass and works on the slowest phone).
// Curve: straight through the middle, a soft toe and a long shoulder (after H. Uchimura's formula, 2017), so daylight keeps
// its colour and nothing clips hard. Grade: shadows a touch cool, lights a touch warm. Then the grain of a small camera,
// which also hides banding.
// The grain's random numbers: the "hash without sine" of Dave Hoskins (2014, MIT licence), three lines of sums.
//
// Over the camera picture the drawn things must look taken by the same camera (SPEC 13.20). The Engine measures how the
// camera draws (Vision.grain) and hands four numbers to every shader, ptCam:
//   x  noise of one pixel of the camera picture (deviation, 0..1 as displayed): the grain gets as strong, and moves
//   y  softness 0..0.45: each pixel is mixed with its neighbours in its block of 2 x 2 (the difference the chip has anyway),
//      as a phone lens softens fine detail; more while the phone turns quickly. Never more than 0.45: at 1 the
//      blocks would show as a mosaic
//   z  how many pixels of ours one pixel of the camera picture covers (1 or more): the grain is as coarse
//   w  black of the camera picture (0..1 as displayed): nothing drawn is darker. Not for what only adds light to the picture
//      behind it (grain 0: the sight glass), where the camera's black is in already
// What that costs is taken back in the toe: its power is 1.25, two square roots, where it was a pow() of 1.24 (the curve
// moves by less than 0.0005, a third of one step of a screen).
// All four are 0 on the range: then this is the old film. The grain's counter rides on the exposure: the Engine sets it
// in 1024ths and adds counter / 65536, which changes nothing one could see.
/** How much of the camera picture's softness is laid on what is drawn, at most: beyond it a figure stops looking out of
 *  focus and starts looking smeared (the last pass then takes its neighbours from one dot away, no further). */
export const SOFT_MAX = 0.5;
/** The softness for a camera picture of sharpness `sharp` (Vision.grain; below 0: not known) shown `cell` of our dots a pixel. */
export function filmSoft(sharp, cell) {
  if (!(sharp >= 0)) return 0.35;
  const z = cell > 0 ? cell : 1;
  return Math.min(SOFT_MAX, Math.max(0, (0.85 - Math.min(1, Math.max(0, sharp / z))) * 1.7));
}
/** The black of what is drawn, dt seconds on. seen: the darkest thing the camera showed in the last seconds (Vision.grain, 0..1 as displayed; a little under it, for it is
 *  told from coarse dots; in the sun a phone picture has no real black). Down within a second, up slowly: a white wall has no black to show. */
export const filmBlack = (was, seen, dt) => Math.max(0, was - Math.max(0, dt) * 0.3, Math.min(seen * 0.8, 0.18, was + Math.max(0, dt) * 0.01));
/** How much of it goes on men and weapon (the shade on the floor ends on all of it): under the open sky (sky 1) little, for dark cloth is what a man is seen by before a pale, sunlit yard. */
export const filmLift = (black, sky) => Math.min(black, 0.18 - 0.135 * sky);
/** Where a shader takes the film's numbers: null if it has no film in it, undefined while the driver still builds it
 *  (asking then would wait for it: a stall in the middle of a fight). */
export function filmSlot(gl, ext, program) {
  if (!program) return null;
  if (ext && gl.getProgramParameter(program, ext.COMPLETION_STATUS_KHR) === false) return undefined;
  return gl.getUniformLocation(program, 'ptCam') || null;
}
export const FILM = `
#define PT_FILM
uniform vec4 ptCam;
// grain numbers: "hash without sine", (c) 2014 Dave Hoskins, MIT licence
vec3 ptFilm( vec3 color, float ptG ) {
  float ptE = toneMappingExposure * 1024.0, ptF = fract(ptE);
  vec3 x = max(color * ((ptE - ptF) / 1024.0), vec3(0.0));
  #if __VERSION__ >= 300
  vec2 ptQ = 0.5 - step(0.5, fract(gl_FragCoord.xy * 0.5));
  x = max(x + ptCam.y * (ptQ.x * dFdx(x) + ptQ.y * dFdy(x)), vec3(0.0));
  #endif
  const float a = 1.05, m = 0.20, l = 0.40;
  const float l0 = (1.0 - m) * l / a, S0 = m + l0, S1 = m + a * l0, C2 = a / (1.0 - S1);
  vec3 w0 = 1.0 - smoothstep(vec3(0.0), vec3(m), x), w2 = step(vec3(S0), x), w1 = 1.0 - w0 - w2, ptT = x / m;
  x = m * ptT * sqrt(sqrt(ptT)) * w0 + (m + a * (x - m)) * w1 + (1.0 - (1.0 - S1) * exp(-C2 * (x - S0))) * w2;
  float y = dot(x, vec3(0.2126, 0.7152, 0.0722));
  x = mix(vec3(y), x, 1.05) * mix(vec3(0.97, 1.0, 1.045), vec3(1.02, 1.0, 0.965), smoothstep(0.0, 0.6, y));
  vec3 ptS = sqrt(max(x, vec3(0.0))); ptS = ptCam.w * ptG + ptS * (1.0 - ptCam.w * ptG); x = ptS * ptS;
  vec3 ptP = fract(vec3(floor(gl_FragCoord.xyx / max(ptCam.z, 1.0)) + floor(ptF * 64.0 + 0.5) * vec3(37.0, 17.0, 37.0)) * 0.1031); ptP += dot(ptP, ptP.yzx + 33.33);
  float n = fract((ptP.x + ptP.y) * ptP.z), n2 = fract(n * 61.7 + ptP.x * 7.3), n3 = fract(n * 113.3 + ptP.y * 5.9);
  vec3 g = (n - 0.5) + step(0.0001, ptCam.x) * 0.45 * vec3(n2 - 0.5, 0.5 - 0.5 * (n2 + n3), n3 - 0.5);
  return clamp(x + ptG * g * (0.0012 + ptCam.x * 0.27 + (0.012 + ptCam.x * 7.6) * sqrt(max(y, 0.0))), 0.0, 1.0);
}
vec3 CustomToneMapping( vec3 color ) { return ptFilm( color, 1.0 ); }`;
