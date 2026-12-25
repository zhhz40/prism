// The night picture by itself (src/render/night.js), for test/e2e/night.cjs: a drawn place at night seen by a camera that
// turns, with noise of its own in every picture and somebody walking through it. No camera and no photo is needed.
import { makeNight, shown } from '../src/render/night.js';
const W = 640, H = 360, D = Math.PI / 180, TX = Math.tan(33 * D), TY = TX * H / W;
/** Brightness (0..1 as displayed) of the place in a direction: a dark wall with lighter panels, a black corner, a lamp. walk: where somebody stands, degrees. */
function place(az, el, walk) {
  if (walk !== null && Math.abs(az - walk) < 3 && el < 6 && el > -14) return 0.24;
  if (Math.hypot(az - 14, el - 9) < 1.6) return 0.97;
  if (az < -20 && el < -8) return 0;
  const a = Math.floor((az + 90) / 6), b = Math.floor((el + 90) / 6);
  return (a + b) % 2 ? 0.075 : 0.14;
}
const src = document.createElement('canvas'); src.width = W; src.height = H; const c2 = src.getContext('2d', { willReadFrequently: true }), im = c2.createImageData(W, H); let clock = 0, seed = 1;
const rnd = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; }, NOISE = new Float32Array(65536); for (let i = 0; i < 65536; i++) NOISE[i] = Math.sqrt(-2 * Math.log(rnd() + 1e-9)) * Math.cos(6.2832 * rnd());
/** The camera's picture for a pose, straight from the definition: every pixel's ray turned by roll, pitch and yaw. */
function shoot(p, noise, walk) {
  const cy = Math.cos(p.yaw * D), sy = Math.sin(p.yaw * D), cx = Math.cos(p.pitch * D), sx = Math.sin(p.pitch * D), cz = Math.cos(p.roll * D), sz = Math.sin(p.roll * D); let n = (rnd() * 65536) | 0, sum = 0;
  for (let j = 0, i = 0; j < H; j++) for (let k = 0; k < W; k++, i += 4) {
    let x = ((k + 0.5) / W * 2 - 1) * TX, y = (1 - (j + 0.5) / H * 2) * TY; const X = x * cz + y * sz, Y = -x * sz + y * cz;      // roll: the phone turned clockwise, so what it sees is turned back
    const Y2 = Y * cx + sx, Z = cx - Y * sx, az = Math.atan2(X, Z), el = Math.atan2(Y2, Math.hypot(X, Z));
    const v = place(az / D + p.yaw, el / D, walk) * 255; sum += v; n = (n + 1 + ((i * 7) & 3)) & 65535; const g = noise ? NOISE[n] * noise : 0, r = noise ? NOISE[(n * 5 + 77) & 65535] * noise * 0.7 : 0, b = noise ? NOISE[(n * 9 + 31) & 65535] * noise * 0.7 : 0;
    im.data[i] = v + g + r; im.data[i + 1] = v + g - r * 0.3; im.data[i + 2] = v + g + b; im.data[i + 3] = 255;
  }
  c2.putImageData(im, 0, 0); clock += 1 / 30; return sum / (W * H);
}
Object.defineProperties(src, { videoWidth: { get: () => W }, videoHeight: { get: () => H }, readyState: { get: () => 4 }, currentTime: { get: () => clock } });
document.getElementById('cam').remove(); src.id = 'cam'; document.body.prepend(src); document.body.classList.add('ar');      // in the camera's place, so the game's own styles count for it
const back = document.createElement('canvas'); back.width = W; back.height = H; const b2 = back.getContext('2d', { willReadFrequently: true });
const read = (from) => { b2.drawImage(from, 0, 0, W, H); return b2.getImageData(0, 0, W, H).data; };
const patch = (d, x0, y0, x1, y1) => { let n = 0, s = 0, q = 0; for (let y = Math.round(y0 * H); y < y1 * H; y++) for (let x = Math.round(x0 * W); x < x1 * W; x++) { const v = d[(y * W + x) * 4 + 1]; n++; s += v; q += v * v; } const m = s / n; return { mean: m, sd: Math.sqrt(Math.max(0, q / n - m * m)) }; };
const pose = { yaw: 0, pitch: 0, roll: 0 }, state = { why: '' };
function rig(level, over) {
  const N = makeNight({ video: over || src, pose: (t, out) => { out.yaw = pose.yaw; out.pitch = pose.pitch; out.roll = pose.roll; return true; }, log: (w) => { state.why = w; } }), o = { lag: 0.08, tanX: TX, rot: 0, lens: 1, ms: 0, rate: 60, heat: 0, wide: W / H, glow: { u: 0.5, v: 0.6, k: 0, was: false } }; let t = 100;
  N.start(level); return { N, o, step: (luma, dt = 1 / 30) => { t += dt; N.step(t, dt, luma, o); } };
}
/** The filter that is on it when the fade is over. */
const filter = async () => { await new Promise((k) => setTimeout(k, 500)); return getComputedStyle(src).filter; };
window.__night = { W, H, src, filter, shoot, again: () => { clock += 1 / 30; }, pose, read, patch, rig, state, shown, place };
window.__ready = true;
