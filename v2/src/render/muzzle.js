// Prism Tag v2 - the flash at the player's own weapon (SPEC 14.10): hot gas torn out of the muzzle, not a star. Owner:
// light and effects agent. Everything about it is here: the clouds painted into the light atlas (gunskin.js calls
// paintGas), the cards that show them (gunkit.js, flashCards), how one flash differs from the last and how it goes out
// (viewmodel.js, a few lines), and the colours (GAS_GLSL). fx.js draws other people's flashes.
//
// A cell of the atlas holds how dense the gas is, not a picture: the shader joins two of the six clouds, each turned at
// random, tears them with a cell of grain (another part of it every shot), burns them away on the second frame, and
// turns density into colour: white inside, yellow, a thin orange rim, on the second frame as on the first.
import { clamp, lerp, makeRng } from '../core/util.js';

export const FLASH_T = 0.030;        // two frames at 60 a second, one at 30
export const GLARE_T = 0.045;        // the light it throws on weapon and gloves goes with it
export const WISP = { loud: 0.07, quiet: 0.03 };     // how warm a muzzle must be to smoke for a moment after a shot
const BALL_CELLS = [12, 13, 14, 15, 1, 2], TONGUE_CELLS = [3, 11], GRAIN = 4;      // places in the 4 x 4 atlas (FX_CELLS)
export const SHAPES = BALL_CELLS.length;
/** Where a cloud's cell lies in the atlas (its lower left corner). */
export const shapeAt = (i) => { const c = BALL_CELLS[i]; return [(c % 4) / 4, (3 - (c >> 2)) / 4]; };

// ---- painting
// three lobes each (x, y, radius), in a card that reaches from -1 to 1
const LOBES = [
  [0.00, 0.04, 0.72, 0.30, -0.24, 0.44, -0.34, 0.22, 0.40],      // a ball with two shoulders
  [-0.22, 0.10, 0.58, 0.26, 0.06, 0.56, 0.02, -0.36, 0.40],      // two side by side, one below
  [0.06, -0.10, 0.62, 0.04, 0.36, 0.46, -0.38, -0.24, 0.34],     // stands up, a scrap to the left
  [-0.10, -0.04, 0.62, 0.40, 0.22, 0.40, 0.18, -0.40, 0.36],     // leans to the right
  [0.02, 0.02, 0.76, -0.10, -0.44, 0.34, 0.46, -0.06, 0.34],     // one fat puff
  [-0.30, -0.16, 0.50, 0.10, 0.16, 0.56, 0.44, 0.34, 0.36],      // drawn out to a slant
];
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
/** How thick the thread of smoke off my muzzle is, `since` seconds after the last shot (0 = none, 1 = thickest). One
 *  shot smokes for less than half a second, a hot barrel for about one, and held fire (`gap` between rounds) only once it
 *  stops. With the sight up there is none: the muzzle is under the dot, the thread would stand before who I aim at. */
export function threadOf(heat, quiet, since, gap, ads) {
  if (heat <= (quiet ? WISP.quiet : WISP.loud) || since <= (gap > 0.25 ? 0.045 : gap + 0.02)) return 0;
  const lasts = 0.45 + 0.95 * smooth(0.3, 0.7, heat);
  return (0.6 + 0.4 * heat) * clamp((lasts - since) / 0.25, 0, 1) * clamp(1 - ads / 0.35, 0, 1);
}
const TABLE = (() => { const r = makeRng(4711), t = new Float32Array(4096); for (let i = 0; i < 4096; i++) t[i] = r(); return t; })();
const cellAt = (i, j) => TABLE[((i & 63) << 6) | (j & 63)];
function noise(x, y) {
  const i = Math.floor(x), j = Math.floor(y), u = x - i, v = y - j, f = u * u * (3 - 2 * u), g = v * v * (3 - 2 * v);
  return lerp(lerp(cellAt(i, j), cellAt(i + 1, j), f), lerp(cellAt(i, j + 1), cellAt(i + 1, j + 1), f), g);
}
const grain = (x, y, s) => noise(x * 2.6 + s, y * 2.6 - s) * 0.36 + noise(x * 6.1 - s * 1.7, y * 6.1 + s) * 0.34 + noise(x * 13.7 + s * 0.6, y * 13.7 + s * 2.3) * 0.30;
/** One cell of N x N bytes. ball: gas seen from behind; tongue: a jet from the left edge to the right; grain: what tears both. */
export function gasCell(kind, i, N) {
  const out = new Uint8Array(N * N), seed = 3.7 + i * 11.3;
  for (let py = 0; py < N; py++) for (let px = 0; px < N; px++) {
    const x = (px + 0.5) / N * 2 - 1, y = (py + 0.5) / N * 2 - 1; let d;
    if (kind === 'grain') { out[py * N + px] = Math.round(255 * clamp(0.5 + ((noise(x * 5 + 9, y * 5) * 0.4 + noise(x * 11, y * 11 + 5) * 0.35 + noise(x * 23 + 3, y * 23) * 0.25) - 0.5) * 1.7, 0, 1)); continue; }
    if (kind === 'ball') {
      const r = Math.hypot(x, y), k = 1 - 0.3 * r, n = grain(x * k, y * k, seed), m = noise(x * k * 3.1 - seed * 2.3, y * k * 3.1 + seed * 1.1), X = x + (m - 0.5) * 0.34, Y = y + (n - 0.5) * 0.34, L = LOBES[i];
      let f = 0; for (let l = 0; l < 9; l += 3) { const q = 1 - Math.hypot(X - L[l], Y - L[l + 1]) / L[l + 2]; f = Math.max(f, q) + 0.30 * Math.min(f, Math.max(q, 0)); }
      d = f * 1.25 + (n - 0.5) * (0.9 + 0.8 * r) - 0.10 - smooth(0.70, 0.98, r) * 1.6;
    } else {
      const u = (x + 1) / 2, m = noise(u * 3 - seed, y * 1.2 + seed * 0.37), n = grain(u * 1.9, y * 0.62, seed * 1.3), w = 0.36 + 0.46 * Math.sqrt(u) - 0.16 * u * u;
      d = (1 - Math.abs(y - (m - 0.5) * 0.8 * u) / w) * 1.05 + (n - 0.5) * (1.0 + 1.2 * u) + 0.04 - smooth(0.40, 0.96, u + (m - 0.5) * 0.5) * 1.6 - smooth(0.70, 0.96, Math.abs(y)) * 1.4 - (1 - smooth(0, 0.06, u)) * 1.2;
    }
    out[py * N + px] = Math.round(255 * clamp((d + 0.25) / 1.5, 0, 1));                                       // GAS_GLSL undoes this
  }
  for (let q = 0; kind !== 'grain' && q < N; q++) out[q] = out[(N - 1) * N + q] = out[q * N] = out[q * N + N - 1] = 0;
  return out;
}
/** Paint the clouds, the jets and their grain into the light atlas (canvas context g, cells of C pixels, 4 a row). The
 *  clouds are worked out at half that size: the shader's grain gives them their detail, and a slow phone waits less. */
export function paintGas(g, C) {
  const im = g.createImageData(C, C), px = im.data, H = C >> 1; for (let i = 0; i < px.length; i++) px[i] = 255;
  const put = (c, d, n) => {
    for (let y = 0, i = 3; y < C; y++) for (let x = 0; x < C; x++, i += 4) {
      if (n === C) { px[i] = d[y * C + x]; continue; }
      const u = clamp((x - 0.5) / 2, 0, n - 1), v = clamp((y - 0.5) / 2, 0, n - 1), a = u | 0, b = v | 0, e = Math.min(n - 1, a + 1), h = Math.min(n - 1, b + 1);
      px[i] = lerp(lerp(d[b * n + a], d[b * n + e], u - a), lerp(d[h * n + a], d[h * n + e], u - a), v - b) + 0.5;
    }
    g.putImageData(im, (c % 4) * C, (c >> 2) * C);
  };
  BALL_CELLS.forEach((c, i) => put(c, gasCell('ball', i, H), H));
  TONGUE_CELLS.forEach((c, i) => put(c, gasCell('tongue', i, H), H));
  put(GRAIN, gasCell('grain', 0, C), C);
}

// ---- cards
// width of the cloud as seen from behind, in metres, least and most by class, with the sight up; HIP: how much of it at the hip
const WIDE = { sidearm: [0.120, 0.165], smg: [0.130, 0.165], rifle: [0.175, 0.210], heavy: [0.215, 0.240], shotgun: [0.235, 0.265], sniper: [0.265, 0.310] };
const HIP = { sidearm: 0.66, smg: 0.65, rifle: 0.65 }, HIP_BIG = 0.70, SIGHT = 0.64;
const CLOUD_R = 0.58, PLUME = 0.66, JET = 0.62;                         // measured: how far the gas reaches from its middle, of its width; the plume against the cloud; a jet's length against the cloud
/** How large a flash is: ball (width of the cloud), reach (how far ahead of the muzzle its tip lies), side (length of
 *  the jets out of a brake, 0: none). null: a silenced muzzle, or none at all. */
export function flashSizes(f, style, fam) {
  if (!f || style === 'quiet') return null;
  const [lo, hi] = WIDE[fam] || WIDE.rifle, ball = clamp(f.burst * (style === 'long' ? 1.25 : 1), lo, hi);
  return { ball, reach: clamp(f.len, 0.5 * ball, 0.75 * ball), side: f.side && fam !== 'sidearm' && fam !== 'shotgun' ? JET * ball : 0, hip: HIP[fam] || HIP_BIG };
}
/** The cards around the origin (the node sits on the muzzle, -z is forward): the plume thrown ahead, the cloud, and jets
 *  to the sides where the weapon has a brake. All face the shooter; none stands on edge, so there are no spikes. Returns
 *  the sizes, null for no flash. */
export function gasCards(k, style, fam) {
  const s = flashSizes(k.flash, style, fam); if (!s) return null;
  const Q = s.ball / 0.72, cell = (c) => [(c % 4) / 4 + 0.004, 1 - ((c >> 2) + 1) / 4 + 0.004, 0.242, 0.242], card = (c, w, h, o) => k.quad(cell(c), w, h, 'rear', 'lit', o);      // a cloud fills about 0.72 of its card
  k.to('flash');
  card(BALL_CELLS[0], Q * PLUME, Q * PLUME, { p: [0, 0, -s.reach], bucket: 'hot' });
  card(BALL_CELLS[0], Q, Q, { p: [0, 0, -s.reach * 0.30], bucket: 'star' });
  if (s.side) for (const x of [-1, 1]) card(TONGUE_CELLS[x > 0 ? 0 : 1], s.side, s.side * 0.56, { p: [x * s.side * 0.50, 0, 0.004], r: [0, 0, x > 0 ? 0 : 180], bucket: 'flash' });
  return s;
}

/** The gas never lies on what is aimed at. The eye looks along the view's own axis, so the dot is x = y = 0 at any depth, and
 *  the middle of somebody nine metres away hangs a little below it. BODY and CLEAR are slopes (metres aside for each metre ahead). */
export const BODY = 0.032, CLEAR = 0.015;
/** How far a round thing at (x, y), z metres ahead and r wide each way, stays from the dot and that body: a slope, below 0 when it touches. */
export function gapOf(x, y, z, r) { return (Math.hypot(x, y - clamp(y, -BODY * z, 0)) - r) / z; }
/** Gas leaves in front of a muzzle and stays there: where the dot is too close it is made smaller, never moved back over the
 *  barrel. For a muzzle at (x, y), z metres ahead of the eye, the barrel leaning (lx, ly) aside for each metre: the part of its
 *  size (`size` times its width, `long` times its reach) that keeps clear, 1 where all of it does. */
export function fitGas(x, y, z, lx, ly, s, size, long) {
  let lo = LEAST, hi = 1;
  for (let i = 0; i < 9; i++) { const k = i ? (lo + hi) / 2 : 1; if (clears(x, y, z, lx, ly, s, size * k, long)) { if (!i) return 1; lo = k; } else hi = k; }
  return lo;
}
const LEAST = 0.12;
function clears(x, y, z, lx, ly, s, size, long) {
  for (let i = 0; i < (s.side ? 3 : 2); i++) {              // the cloud, the plume ahead of it, the jets at the brake
    const d = (i === 0 ? 0.3 : i === 1 ? 1 : 0) * s.reach * size * long, r = (i === 0 ? CLOUD_R * s.ball : i === 1 ? CLOUD_R * PLUME * s.ball : s.side) * size;
    if (gapOf(x + lx * d, y + ly * d, z + d, r) < CLEAR) return false;
  }
  return true;
}

// ---- one shot
/** A new flash: other clouds than the last one, turned, sized and torn at random (r: random numbers, 0 to 1). held: a shot in a string of them: for how many
 *  seconds the light on weapon, sight and glove stays on, so that it does not blink ten times a second with a held trigger. now: the game's clock. calm: reduced motion, then only three flames a second blaze (mayBlaze); otherwise every shot does. */
export function newFlash(A, r, held = 0, now = 0, calm = false) {
  A.dull = calm && !mayBlaze(A, now, held > 0 && held < 0.4); A.flash = FLASH_T; A.glare = held ? STEADY : A.dull ? DULL_GLARE : 1; A.hold = held; A.gasFit = 1;
  const was = A.gasA === undefined ? -1 : A.gasA;
  A.gasA = was < 0 ? (r() * SHAPES) | 0 : (was + 1 + ((r() * (SHAPES - 1)) | 0)) % SHAPES;
  A.gasB = (A.gasA + 1 + ((r() * (SHAPES - 1)) | 0)) % SHAPES;
  A.flashRoll = r() * Math.PI * 2; A.flashSize = 0.88 + r() * 0.22; A.flashLong = 0.8 + r() * 0.4; A.tearX = r() * 0.4; A.tearY = r() * 0.4; A.gasTurn = r() * Math.PI * 2;
}
const STEADY = 0.55, DULL_GLARE = 0.3;
/** With reduced motion: whether a shot at `now` may blaze: at most three bright flames in any one second, whatever is fired and however; in fast fire evenly apart. The shots between leave a dull glow (flashNow). */
export function mayBlaze(A, now, fast) {
  const t = A.blaze || (A.blaze = [-9, -9, -9]); if (now < t[2]) t.fill(-9);      // the clock of the next match starts again
  if (now - t[0] < 1.01 || (fast && now - t[2] < 0.335)) return false;
  t[0] = t[1]; t[1] = t[2]; t[2] = now; return true;
}
/** That light, dt seconds on. */
export function stepGlare(A, dt) { A.hold = (A.hold || 0) - dt; A.glare = Math.max(A.hold > 0 ? STEADY : 0, A.glare - dt / GLARE_T); }
const now = { on: false, power: 0, burn: 0, cool: 0, steep: 1, size: 1, drop: 0, glare: 0, hole: 0, core: 0 };
/** How large the core is for somebody who asked for less movement, against what everybody else sees. */
export const CALM = 0.5;
/** What the flash looks like at this moment. ads: 0 hip, 1 sight up; calm: the player asks for less movement and light: a
 *  small core at the muzzle, no cloud, a weak light; room: how light it is around (1 day); hip: how large it is at the hip,
 *  against its full width (flashSizes). The same object every time. */
export function flashNow(A, ads, calm, room, hip = HIP_BIG) {
  const k = clamp(A.flash / FLASH_T, 0, 1), dark = 1 - smooth(0.10, 0.60, room);
  now.on = A.flash > 0;
  now.power = (calm ? 0.35 + 0.15 * k : 0.96 + 0.04 * k) * (1 - 0.15 * ads);
  now.burn = 1.1 * (1 - k); now.cool = 0.10 * (1 - k) + 0.16 * dark;      // torn away and cooler on the second frame; less white in the dark
  now.steep = calm ? 1 : 1 + 3.2 * now.burn;                              // what is left then is thin: it still goes from orange to white inside
  now.size = (0.66 + 0.34 * k) * (1 - 0.20 * dark) * (calm ? CALM : 1) * lerp(hip, SIGHT, ads);      // less than a third of it is left on the second frame
  now.hole = ads; now.core = calm ? 1 : 0;
  now.drop = 0.010 * ads;
  now.glare = A.glare * A.glare * (calm ? 0.4 : 1) * (1 - 0.35 * dark);
  if (A.dull) { now.power *= 0.135 + 0.1 * dark - 0.045 * smooth(0.6, 1.1, room); now.cool = 9; now.size *= 0.85; }      // all of it as red as the rim, and so weak that it changes the light of no place by a tenth
  return now;
}

// ---- colour
export const RIM = [1.0, 0.25, 0.03];                                   // burning powder at its coolest (linear)
/** Put the flash of this moment into a weapon's light uniforms (gunskin.js: uGas, and the rim's colour in places 4 to 6 of
 *  uShine). tint: a bought tracer's colour, or null; it tints the rim a little, never the core. */
export function setGas(gas, shine, A, F, tint) {
  const a = ORIGIN[A.gasA], b = ORIGIN[A.gasB], ra = A.flashRoll, rb = A.gasTurn;
  gas[0].set(a[0], a[1], b[0], b[1]); gas[1].set(A.tearX, A.tearY, F.burn, F.power); gas[2].set(Math.cos(ra), Math.sin(ra), Math.cos(rb), Math.sin(rb)); gas[3].set(F.cool, F.hole, F.core, F.steep);
  for (let i = 4; i < 7; i++) { shine[i].setRGB(RIM[0], RIM[1], RIM[2]); if (tint) shine[i].lerp(tint, 0.3); }
}
const ORIGIN = BALL_CELLS.map((c, i) => shapeAt(i));
/** For the vertex shader (k: the kind of light, 4 cloud, 5 plume, 6 side jet). vGas: the place in the first and in the
 *  second cloud, from -0.5 to 0.5, each turned its own way; vOrg: the cell of the first; vUv: the place in the grain;
 *  vEye: how far from the middle of the screen (gl_Position's x, y and w, x in the measure of y). */
export const GAS_VERTEX = `
uniform vec4 uGas[ 4 ]; varying vec4 vGas; varying vec2 vOrg; varying vec3 vEye;
vec2 gasTurn( vec2 at, vec2 cs ) { return vec2( at.x * cs.x - at.y * cs.y, at.x * cs.y + at.y * cs.x ); }
void gasPlace( int k, vec2 at ) {
  vOrg = k == 4 ? uGas[ 0 ].xy : ( k == 5 ? uGas[ 0 ].zw : floor( at * 4.0 ) * 0.25 ); at = fract( at * 4.0 ) - 0.5;
  vGas = vec4( k == 6 ? at : gasTurn( at, uGas[ 2 ].xy ), gasTurn( at, uGas[ 2 ].zw ) * 1.16 + vec2( 0.05, -0.04 ) ); vUv = ( at + 0.5 ) * 0.55 + uGas[ 1 ].xy;
}`;
/** gas(joined: 1 for two clouds in one, rim colour): premultiplied colour and how much it covers. A flash is
 *  brighter than daylight: its heart covers what is behind it, its thin rim only adds light, so no part of a flame is ever
 *  darker than the wall behind it. Fading gas gets cooler, not greyer. With the sight up it is torn open right round the aim point, so that what
 *  is shot at stays in view; at the hip it never gets there (fitGas). Colours are linear. */
export const GAS_GLSL = `
#define AIM_GAP 0.85
uniform vec4 uGas[ 4 ]; varying vec4 vGas; varying vec2 vOrg; varying vec3 vEye;
vec4 gas( float joined, vec3 rim ) {
  float dens = texture2D( map, vOrg + 0.125 + clamp( vGas.xy, -0.484, 0.484 ) * 0.25 ).a, power = uGas[ 1 ].w;
  if ( joined > 0.5 ) dens = max( dens, texture2D( map, uGas[ 0 ].zw + 0.125 + clamp( vGas.zw, -0.484, 0.484 ) * 0.25 ).a );
  float torn = texture2D( map, vec2( 0.004, 0.504 ) + clamp( vUv, 0.0, 1.0 ) * 0.242 ).a;      // the cell of grain
  float d = dens * 1.5 - 0.31 + ( torn - 0.5 ) * 0.42 - uGas[ 1 ].z;
  d -= AIM_GAP * uGas[ 3 ].y * ( 1.0 - smoothstep( 0.035, 0.135, length( vEye.xy / vEye.z ) ) ); float h = ( d - uGas[ 3 ].x ) * uGas[ 3 ].w;
  vec3 c = mix( rim, vec3( 1.0, 0.64, 0.15 ), smoothstep( 0.04, 0.40, h ) );
  c = mix( c, vec3( 1.0, 0.985, 0.94 ), smoothstep( 0.28, 0.90, h ) );
  float a = smoothstep( -0.05, 0.34, d ) * power;
  return vec4( linearToOutputTexel( vec4( c, 1.0 ) ).rgb * a, a * a * ( 0.78 + 0.22 * c.b ) );
}`;
