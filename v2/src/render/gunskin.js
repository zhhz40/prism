// Prism Tag v2 - what the blasters look like (SPEC 14.10): the textures drawn in code, the finishes, and the four
// materials a blaster is drawn with (solid, stencils, glass, light), whatever it is made of. Owner: viewmodel agent.
// Geometry comes fused from gunkit.js (Kit.fuse): each vertex says which part it belongs to, the parts' matrices are a
// uniform, so a blaster in hand is four draw calls however much of it moves.
import { WEAPONS, WEAPON_IDS, SKINS } from '../core/const.js';
import { clamp, lerp, makeRng } from '../core/util.js';
import { ATLAS_W, ATLAS_H, DECALS, FX_CELLS, TONE, OPEN_R, MAX_PARTS, smooth } from './gunkit.js';
import { paintGas, GAS_VERTEX, GAS_GLSL } from './muzzle.js';

/* global THREE */

// ---------------------------------------------------------------- textures (all drawn in code)
function grainTexture(aniso) {
  const N = 256, d = new Uint8Array(N * N * 4), rng = makeRng(77);
  const layer = (cells) => {
    const g = new Float32Array(cells * cells); for (let i = 0; i < g.length; i++) g[i] = rng();
    return (x, y) => {
      const fx = x / N * cells, fy = y / N * cells, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = smooth(fx - x0), ty = smooth(fy - y0);
      const a = g[(y0 % cells) * cells + (x0 % cells)], b = g[(y0 % cells) * cells + ((x0 + 1) % cells)], c = g[((y0 + 1) % cells) * cells + (x0 % cells)], e = g[((y0 + 1) % cells) * cells + ((x0 + 1) % cells)];
      return lerp(lerp(a, b, tx), lerp(c, e, tx), ty);
    };
  };
  const blotch = layer(5), mid = layer(20), fine = layer(128);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (y * N + x) * 4, b = blotch(x, y), m = mid(x, y), f = fine(x, y);
    d[i] = Math.round(255 * (0.5 + 0.34 * (f - 0.5) + 0.16 * (m - 0.5)));           // R: bump height (fine grain)
    d[i + 1] = Math.round(255 * clamp(0.80 + 0.16 * b + 0.07 * m - 0.03 * f, 0, 1));  // G: roughness mottling
    d[i + 2] = Math.round(255 * clamp(0.25 + 0.42 * (m - 0.5) + 0.12 * (f - 0.5), 0.02, 0.5));   // B, lower half: patches rubbed smooth (above a quarter) or gone dull; upper half: scratches
    d[i + 3] = 0;                                                             // A: dust
  }
  for (let s = 0; s < 46; s++) {                                           // handling marks: slightly shinier hairlines
    let x = rng() * N, y = rng() * N; const a = (rng() - 0.5) * 0.7 + (rng() < 0.2 ? 1.57 : 0), len = 6 + rng() * 34, k = 0.80 + rng() * 0.12;
    for (let t = 0; t < len; t++) { const i = ((Math.floor(y) & 255) * N + (Math.floor(x) & 255)) * 4; d[i + 1] = Math.round(d[i + 1] * k); x += Math.cos(a); y += Math.sin(a); }
  }
  const rub = makeRng(131);
  for (let s = 0; s < 64; s++) {                                           // B: scratches, a few of them long and two wide
    let x = rub() * N, y = rub() * N; const a = (rub() - 0.5) * 0.9 + (rub() < 0.25 ? 1.3 : 0), long = rub() < 0.10, len = long ? 40 + rub() * 70 : 6 + rub() * 30, k = 165 + rub() * 90, bend = (rub() - 0.5) * 0.012;
    for (let t = 0; t < len; t++) { const u = Math.sin(Math.PI * t / len), c = a + bend * t; for (let w = 0; w < (long ? 2 : 1); w++) { const i = (((Math.floor(y) + w) & 255) * N + (Math.floor(x) & 255)) * 4; d[i + 2] = Math.max(d[i + 2], Math.round(k * u)); } x += Math.cos(c); y += Math.sin(c); }
  }
  for (let s = 0; s < 520; s++) {                                          // A: specks of dust, some of them fibres
    const x = Math.floor(rub() * N), y = Math.floor(rub() * N), k = 90 + rub() * 165, n = rub() < 0.12 ? 3 + Math.floor(rub() * 5) : 1, a = rub() * 6.28;
    for (let t = 0; t < n; t++) { const i = (((y + Math.round(Math.sin(a) * t)) & 255) * N + ((x + Math.round(Math.cos(a) * t)) & 255)) * 4; d[i + 3] = Math.max(d[i + 3], Math.round(k)); }
  }
  const t = new THREE.DataTexture(d, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter;
  t.anisotropy = aniso; t.needsUpdate = true;
  return t;
}

function fxTexture() {
  const N = 512, C = 128, cv = document.createElement('canvas'); cv.width = cv.height = N;
  const g = cv.getContext('2d'), rng = makeRng(31);
  const cell = (name, draw) => { const i = FX_CELLS[name]; g.save(); g.translate((i % 4) * C + C / 2, ((i / 4) | 0) * C + C / 2); g.beginPath(); g.rect(-C / 2, -C / 2, C, C); g.clip(); draw(); g.restore(); };
  const glow = (r, stops) => { const gr = g.createRadialGradient(0, 0, 0, 0, 0, r); for (const [o, a] of stops) gr.addColorStop(o, 'rgba(255,255,255,' + a + ')'); g.fillStyle = gr; g.fillRect(-C / 2, -C / 2, C, C); };
  cell('dot', () => glow(60, [[0, 1], [0.25, 0.55], [0.6, 0.12], [1, 0]]));
  cell('glint', () => {
    g.shadowColor = '#fff'; g.shadowBlur = 10; g.lineCap = 'round';
    g.lineWidth = 9; g.strokeStyle = 'rgba(255,255,255,0.75)'; g.beginPath(); g.arc(0, 0, 40, Math.PI * 1.08, Math.PI * 1.5); g.stroke();
    g.lineWidth = 4; g.strokeStyle = 'rgba(255,255,255,0.4)'; g.beginPath(); g.arc(0, 0, 30, Math.PI * 0.12, Math.PI * 0.4); g.stroke();
  });
  cell('reticle', () => {
    g.shadowColor = '#fff'; g.shadowBlur = 6; g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 3.2;
    g.beginPath(); g.arc(0, 0, 34, 0, 7); g.stroke(); g.beginPath(); g.arc(0, 0, 3.4, 0, 7); g.fill();
    for (let i = 0; i < 4; i++) { g.save(); g.rotate(i * Math.PI / 2); g.fillRect(-1.6, 34, 3.2, 12); g.restore(); }
  });
  // the aim marks are drawn at the size they have on screen, so they stay crisp
  cell('aimdot', () => { glow(60, [[0, 1], [0.30, 1], [0.42, 0.30], [0.7, 0.08], [1, 0]]); });      // a small lamp: hot heart, soft spill
  cell('aimring', () => {
    g.shadowColor = '#fff'; g.shadowBlur = 7; g.strokeStyle = g.fillStyle = '#fff'; g.lineWidth = 4.5; g.lineCap = 'round';
    for (let i = 0; i < 4; i++) { g.beginPath(); g.arc(0, 0, 48, i * Math.PI / 2 + 0.22, (i + 1) * Math.PI / 2 - 0.22); g.stroke(); }
    g.beginPath(); g.arc(0, 0, 6.5, 0, 7); g.fill();
  });
  cell('halo', () => { g.save(); g.scale(1, 0.34); glow(62, [[0, 0.9], [0.35, 0.4], [1, 0]]); g.restore(); });
  paintGas(g, C);
  const t = new THREE.CanvasTexture(cv); t.encoding = THREE.sRGBEncoding; t.anisotropy = 2;
  return t;
}

function decalTexture(onRedraw) {
  const cv = document.createElement('canvas'); cv.width = ATLAS_W; cv.height = ATLAS_H;
  const g = cv.getContext('2d'), tex = new THREE.CanvasTexture(cv);
  const draw = () => {
    g.clearRect(0, 0, ATLAS_W, ATLAS_H); g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.textBaseline = 'middle';
    const disp = '"Prism UI", "Arial Narrow", Impact, sans-serif', mono = '"Prism UI", ui-monospace, Menlo, Consolas, monospace';
    const text = (key, str, font, align) => {
      const d = DECALS[key]; g.save(); g.beginPath(); g.rect(d[0], d[1], d[2], d[3]); g.clip(); g.font = font; g.textAlign = align || 'left';
      g.fillText(str, align === 'center' ? d[0] + d[2] / 2 : d[0] + 2, d[1] + d[3] / 2 + 2, d[2] - 4); g.restore();
    };
    for (const id of WEAPON_IDS) text(id, WEAPONS[id].code, (DECALS[id][3] > 50 ? '900 64px ' : '900 42px ') + disp);
    text('maker', 'PRISM RANGE EQUIPMENT', '700 26px ' + disp); text('serial', 'SER 2-04417 / FY', '500 17px ' + mono);
    text('safe', 'S   F', '700 34px ' + disp); text('num', '07', '900 60px ' + disp);
    let d = DECALS.hot; g.lineWidth = 4; g.lineJoin = 'round';
    g.beginPath(); g.moveTo(d[0] + 20, d[1] + 6); g.lineTo(d[0] + 36, d[1] + 34); g.lineTo(d[0] + 4, d[1] + 34); g.closePath(); g.stroke(); g.fillRect(d[0] + 18.5, d[1] + 16, 3, 10); g.fillRect(d[0] + 18.5, d[1] + 28, 3, 3);
    g.font = '900 34px ' + disp; g.textAlign = 'left'; g.fillText('HOT', d[0] + 46, d[1] + d[3] / 2 + 2);
    d = DECALS.stripe; g.save(); g.beginPath(); g.rect(d[0], d[1], d[2], d[3]); g.clip(); for (let x = -40; x < d[2] + 40; x += 28) { g.beginPath(); g.moveTo(d[0] + x, d[1] + d[3]); g.lineTo(d[0] + x + 14, d[1] + d[3]); g.lineTo(d[0] + x + 14 + d[3], d[1]); g.lineTo(d[0] + x + d[3], d[1]); g.fill(); } g.restore();
    d = DECALS.ticks; for (let i = 0; i <= 20; i++) g.fillRect(d[0] + 3 + i * 6, d[1] + 2, 2, i % 5 ? 10 : 22);
    d = DECALS.arrow; g.lineWidth = 6; g.lineJoin = 'miter'; for (let i = 0; i < 4; i++) { const x = d[0] + 10 + i * 26; g.beginPath(); g.moveTo(x, d[1] + 5); g.lineTo(x + 12, d[1] + d[3] / 2); g.lineTo(x, d[1] + d[3] - 5); g.stroke(); }
    tex.needsUpdate = true; if (onRedraw) onRedraw();
  };
  draw();
  try { if (document.fonts && document.fonts.load) Promise.all([document.fonts.load('900 64px "Prism UI"'), document.fonts.load('500 17px "Prism UI"')]).then(draw, () => {}); } catch (e) { /* font loading is optional */ }
  tex.encoding = THREE.sRGBEncoding; tex.anisotropy = 4;
  return tex;
}

// ---------------------------------------------------------------- finishes
// SKINS[].style. The pattern is drawn by the shader on the body-masked surfaces, in gun space, so one material serves
// every blaster and a finish change is a handful of uniforms.
const STYLE = { plain: 0, stripes: 1, camo: 2, weave: 3, metal: 4, glow: 5, flow: 6, holo: 7, fade: 8, patina: 9, contour: 10, circuit: 11, marble: 12 };
export const VM_TIME = { value: 0 };          // seconds, shared by every finish that moves
/** Where the weapon is, for all of them at once: rot turns a direction of the weapon's own view into one of the place (so what it
 *  mirrors stays with the room when the phone turns), tint is the colour of the light there while the place itself is not known, hue how
 *  much of its colour what comes from all round keeps on weapon and gloves (1 all of it). Made by the viewmodel. */
export const PLACE = { rot: { value: null }, tint: { value: null }, hue: { value: 1 } };
export const FINISH_PARS = `
varying vec4 vSurf;
varying vec4 vTone;
varying vec2 vKind;
varying vec3 vObj;
varying vec3 vObjN;
uniform vec3 uBody;
uniform vec3 uAccent;
uniform vec3 uAlt;
uniform float uInk;
uniform float uStyle;
uniform float uTime;
uniform vec3 uRoom;
uniform vec2 uSpan;
uniform float uBare;
uniform vec3 uGauge;
uniform vec3 uGlow;
uniform vec3 uLamp;
float vmHash( vec3 p ) { p = fract( p * 0.3183099 + vec3( 0.71, 0.113, 0.419 ) ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float vmNoise( vec3 x ) {
  vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( vmHash( i ), vmHash( i + vec3( 1.0, 0.0, 0.0 ) ), f.x ), mix( vmHash( i + vec3( 0.0, 1.0, 0.0 ) ), vmHash( i + vec3( 1.0, 1.0, 0.0 ) ), f.x ), f.y ),
    mix( mix( vmHash( i + vec3( 0.0, 0.0, 1.0 ) ), vmHash( i + vec3( 1.0, 0.0, 1.0 ) ), f.x ), mix( vmHash( i + vec3( 0.0, 1.0, 1.0 ) ), vmHash( i + vec3( 1.0, 1.0, 1.0 ) ), f.x ), f.y ), f.z );
}`;
export const FINISH_MAIN = `
{
  float vmB = vSurf.z, vmA = vSurf.w;
  vec3 vmBody = uBody, vmGlow = vec3( 0.0 );
  float vmShade = dot( diffuseColor.rgb, vec3( 0.3333 ) );
  if ( uStyle > 0.5 && vmB + vmA > 0.01 ) {
    vec3 q = vObj, an = abs( vObjN );
    vec2 uv = an.x > max( an.y, an.z ) ? vec2( q.z, q.y ) : ( an.y > an.z ? vec2( q.z, q.x ) : vec2( q.x, q.y ) );
    vec3 vmV = normalize( vViewPosition );
    float ndv = saturate( dot( normal, vmV ) );
    if ( uStyle < 1.5 ) {                                    // stripes: diagonal bands of alt
      float s = dot( q, vec3( 0.45, 1.0, 1.0 ) ) / 0.027, w = fwidth( s ) * 0.75;
      vmBody = mix( uBody, uAlt, smoothstep( 0.25 - w, 0.25 + w, abs( fract( s ) - 0.5 ) ) );
    } else if ( uStyle < 2.5 ) {                             // camo: square blocks in three tones
      vec2 c = floor( uv / 0.0056 );
      float n = vmNoise( vec3( c * 0.2, 1.7 ) ) * 0.62 + vmNoise( vec3( c * 0.57, 7.3 ) ) * 0.38;
      float n2 = vmNoise( vec3( c * 0.31 + 31.7, 4.1 ) );
      vmBody = n > 0.55 ? uAlt : ( n2 > 0.63 ? mix( uBody, uAccent, 0.42 ) : ( n < 0.4 ? uBody * 1.5 : uBody ) );
    } else if ( uStyle < 3.5 ) {                             // weave: 2 x 2 carbon twill under a clear coat
      vec2 c = uv / 0.0036, ci = floor( c ), cf = fract( c );
      float over = step( 2.0, mod( ci.x + ci.y, 4.0 ) );
      float tow = mix( sin( 3.14159 * cf.x ), sin( 3.14159 * cf.y ), over );
      float sheen = mix( over, 1.0 - over, smoothstep( 0.35, 0.8, ndv ) );       // the two tow directions trade places as the view tilts
      float keep = saturate( 1.8 - fwidth( c.x ) * 1.8 - fwidth( c.y ) * 1.8 );  // too small to draw: fade to the mean
      vmBody = mix( uBody, uAlt, mix( 1.1, ( 0.2 + 2.5 * sheen ) * ( 0.35 + 0.65 * tow ), keep ) );
      roughnessFactor = mix( roughnessFactor, 0.16 + 0.2 * sheen, vmB ); metalnessFactor = mix( metalnessFactor, 0.45, vmB );
    } else if ( uStyle < 4.5 ) {                             // metal: polished, with a studio horizon in the reflection
      vec3 r = reflect( -vmV, normal );
      float sky = smoothstep( -0.2, 0.4, r.y );
      vmBody = uBody * 2.6;
      metalnessFactor = mix( metalnessFactor, 1.0, vmB ); roughnessFactor = mix( roughnessFactor, clamp( roughnessFactor * 0.3, 0.06, 1.0 ), vmB );
      float band = smoothstep( 0.0, 0.12, r.y ) * ( 1.0 - smoothstep( 0.12, 0.5, r.y ) );        // the bright strip just above the horizon
      vmGlow = vmBody * vmB * ( 0.13 + 0.38 * sky + 0.9 * band + 1.4 * pow( saturate( r.y ), 20.0 ) );
    } else if ( uStyle < 5.5 ) {                             // glow: accent parts shine, thin traces run along the body
      float pitch = 0.0125, row = floor( uv.y / pitch ), off = abs( fract( uv.y / pitch ) - 0.5 ) * pitch;
      float lw = 0.0006 + fwidth( uv.y ) * 0.6;
      float line = 1.0 - smoothstep( lw * 0.6, lw * 1.5, off );
      float dash = step( 0.4, vmHash( vec3( row, floor( uv.x / 0.034 + row * 0.37 ), 3.0 ) ) );
      float run = 0.5 + 0.5 * sin( uv.x * 42.0 + uTime * 2.6 + row * 1.7 );
      float tr = line * dash * vmB;
      vmBody = mix( uBody, uAccent * 0.4, tr );
      vmGlow = uAccent * ( tr * ( 0.7 + 1.5 * run * run ) + vmA * ( 1.15 + 0.25 * sin( uTime * 2.0 ) ) );
    } else if ( uStyle < 6.5 ) {                             // flow: veins of alt drift slowly along the body
      vec3 p = q * vec3( 34.0, 44.0, 27.0 ) + vec3( 0.0, 0.0, uTime * 0.5 );
      float n = vmNoise( p ) * 0.62 + vmNoise( p * 2.3 + 5.1 ) * 0.38;
      float vein = 1.0 - smoothstep( 0.0, 0.09, abs( n - 0.5 ) ), heat = vein * vein;
      vec3 lava = mix( uAccent, uAlt, heat );
      vmBody = mix( uBody * ( 0.5 + 1.0 * n ), lava, heat * 0.8 );
      vmGlow = lava * ( heat * vmB * ( 1.2 + 0.3 * sin( uTime * 1.3 + n * 9.0 ) ) );
      roughnessFactor = mix( roughnessFactor, 0.78, vmB );
    } else if ( uStyle < 7.5 ) {                             // holo: the colour depends on the angle you look from
      float hue = ndv * 1.2 + dot( q, vec3( 2.0, 5.5, 3.2 ) ) + vmNoise( q * 55.0 ) * 0.07;
      vec3 rain = 0.5 + 0.5 * cos( 6.28318 * ( hue + vec3( 0.0, 0.33, 0.67 ) ) );
      vmBody = mix( uBody, rain, 0.85 );
      metalnessFactor = mix( metalnessFactor, 0.8, vmB ); roughnessFactor = mix( roughnessFactor, 0.2, vmB );
      vmGlow = rain * ( vmB * ( 0.1 + 0.4 * pow( 1.0 - ndv, 2.0 ) ) );
    } else if ( uStyle < 8.5 ) {                             // fade: muzzle to stock through three colours, a fine pearl in it
      float t = saturate( ( q.z - uSpan.x ) / ( uSpan.y - uSpan.x ) + q.y * 0.9 );
      vmBody = mix( mix( uAccent, uBody, smoothstep( 0.02, 0.40, t ) ), uAlt, smoothstep( 0.44, 0.92, t ) );
      vmBody *= 0.94 + 0.10 * vmHash( floor( q * 2600.0 ) ) + 0.18 * pow( 1.0 - ndv, 3.0 );
      roughnessFactor = mix( roughnessFactor, 0.27, vmB ); metalnessFactor = mix( metalnessFactor, 0.35, vmB );
    } else if ( uStyle < 9.5 ) {                             // patina: steel drawn through a flame, bands of straw, violet and blue along it
      float n = vmNoise( q * vec3( 26.0, 30.0, 16.0 ) ) * 0.62 + vmNoise( q * vec3( 90.0, 96.0, 70.0 ) + 9.0 ) * 0.38;
      float h = fract( q.z * 5.2 + q.y * 1.6 + ( n - 0.5 ) * 0.62 );
      vec3 c = mix( vec3( 0.40, 0.40, 0.42 ), uAccent * 0.9, smoothstep( 0.04, 0.24, h ) );
      c = mix( c, uAlt, smoothstep( 0.24, 0.40, h ) ); c = mix( c, vec3( 0.17, 0.045, 0.21 ), smoothstep( 0.40, 0.52, h ) );
      c = mix( c, uBody * 2.1, smoothstep( 0.52, 0.66, h ) ); c = mix( c, vec3( 0.40, 0.40, 0.42 ), smoothstep( 0.78, 0.98, h ) );
      vmBody = c;
      metalnessFactor = mix( metalnessFactor, 0.80, vmB ); roughnessFactor = mix( roughnessFactor, 0.22 + 0.16 * n, vmB );
      vmGlow = c * vmB * 0.10;
    } else if ( uStyle < 10.5 ) {                            // contour: height lines of a hill map, every fourth one heavier
      float h = ( vmNoise( q * vec3( 20.0, 26.0, 15.0 ) + 3.0 ) * 0.75 + vmNoise( q * vec3( 46.0, 52.0, 36.0 ) ) * 0.25 ) * 15.0;
      float w = fwidth( h ), f = abs( fract( h ) - 0.5 ), big = step( 3.5, mod( floor( h ), 4.0 ) + 0.75 );
      float line = 1.0 - smoothstep( 0.035 + 0.04 * big, 0.035 + 0.04 * big + max( w, 0.02 ) * 1.1, 0.5 - f );
      vmBody = mix( uBody * ( 0.75 + 0.05 * floor( h ) ), mix( uAlt, uAccent, big ), line * saturate( 1.5 - w * 1.6 ) );
      roughnessFactor = mix( roughnessFactor, 0.5, vmB );
    } else if ( uStyle < 11.5 ) {                            // circuit: buses of fine tracks that step aside together at 45 degrees, ending in pads
      float pt = 0.0046, sl = 0.034, xs = uv.x / sl, xi = floor( xs ), lane = floor( uv.y / 0.09 + 0.31 );
      float o0 = floor( vmHash( vec3( xi, lane, 2.0 ) ) * 4.0 ), o1 = floor( vmHash( vec3( xi + 1.0, lane, 2.0 ) ) * 4.0 );
      float off = mix( o0, o1, saturate( ( fract( xs ) * sl - ( sl - abs( o1 - o0 ) * pt ) ) / max( abs( o1 - o0 ) * pt, 1e-5 ) ) );
      float y = uv.y / pt - off, row = floor( y ), px = fwidth( uv.y ) / pt * 1.2 + fwidth( uv.x ) / pt * 0.4;
      float run1 = uv.x / 0.075 + vmHash( vec3( row, lane, 7.0 ) ) * 9.0, ri = floor( run1 ), is = step( 0.36, vmHash( vec3( ri, row, lane + 11.0 ) ) );
      float fx = fract( run1 ), len0 = 0.12 + 0.3 * vmHash( vec3( row, ri, 5.0 ) ), dy = abs( fract( y ) - 0.5 );
      float line = ( 1.0 - smoothstep( 0.13, 0.13 + px, dy ) ) * step( len0, fx ) * is;
      float pd = length( vec2( ( fx - len0 ) * 0.075 / pt, fract( y ) - 0.5 ) ), pad = ( 1.0 - smoothstep( 0.40, 0.40 + px, pd ) ) * smoothstep( 0.17 - px, 0.17, pd ) * is;
      float on = max( line * smoothstep( 0.17, 0.2, pd ), pad ) * saturate( 1.7 - px ), pulse = pow( 0.5 + 0.5 * sin( uv.x * 52.0 + row * 1.3 + uTime * 2.6 ), 8.0 );
      vmBody = mix( uBody * ( 0.9 + 0.2 * vmHash( vec3( floor( uv / 0.021 ), 1.0 ) ) ), uAlt, on );
      vmGlow = uAccent * ( on * vmB * ( 0.08 + 1.0 * pulse ) + vmA * 0.5 );
      metalnessFactor = mix( metalnessFactor, 0.85 * on, vmB ); roughnessFactor = mix( roughnessFactor, mix( 0.40, 0.24, on ), vmB );
    } else {                                                 // marble: polished stone with dark veins, a thread of gold in some
      vec3 p = q * vec3( 21.0, 24.0, 15.0 ); float w1 = vmNoise( p * 1.4 + 4.0 );
      float n = vmNoise( p + 2.6 * w1 ), v = abs( n - 0.5 ), m = abs( vmNoise( p * 2.1 + 3.4 * w1 + 11.0 ) - 0.5 );
      float vein = 1.0 - smoothstep( 0.0, 0.075, v ), thin = 1.0 - smoothstep( 0.0, 0.028, m ), gold = ( 1.0 - smoothstep( 0.006, 0.022, v ) ) * smoothstep( 0.52, 0.62, w1 );
      vmBody = mix( uBody * ( 0.80 + 0.26 * w1 ), uAlt, vein * 0.55 + thin * 0.28 );
      vmBody = mix( vmBody, uAccent, gold );
      metalnessFactor = mix( metalnessFactor, 0.9 * gold, vmB ); roughnessFactor = mix( roughnessFactor, 0.13 + 0.1 * vein, vmB );
    }
  }
  // handling: paint is worn through to metal along the edges in places, and rubbed smoother around them
  if ( vTone.w > 0.02 && vmB + vmA > 0.5 ) {
    float rub = vmNoise( vObj * vec3( 120.0, 120.0, 85.0 ) ) * 0.6 + vmNoise( vObj * 58.0 + 2.0 ) * 0.4;
    float bare = smoothstep( 0.55, 0.65, rub * ( 0.55 + vTone.w * 0.75 ) + uBare );
    vmBody = mix( vmBody, vec3( 0.46 ), bare * vmB ); vmA *= 1.0 - bare; vmB = max( vmB, bare );
    vmBody = mix( vmBody, vec3( 0.46 ), bare );
    vmGlow *= 1.0 - bare; metalnessFactor = mix( metalnessFactor, 0.9, bare ); roughnessFactor = mix( roughnessFactor, 0.36, bare );
  }
  diffuseColor.rgb *= mix( vec3( 1.0 ), vmBody, vmB ) * mix( vec3( 1.0 ), uAccent, vmA );
  totalEmissiveRadiance += vmGlow * vmShade;
}`;
// Every material of a blaster moves its vertices the same way: by the matrix of the part they belong to (three rows a
// part, all zero = not drawn), and between the holding and the open hand for the support hand.
export const PART_PARS = `
attribute vec4 part;
uniform vec4 uPart[ ${MAX_PARTS * 3} ];
vec3 vmMove( vec3 p, float w ) { int i = int( part.x + 0.5 ) * 3; vec4 h = vec4( p, w ); return vec3( dot( uPart[ i ], h ), dot( uPart[ i + 1 ], h ), dot( uPart[ i + 2 ], h ) ); }
`;
const PBR_ENV = 0.6, GLASS_ENV = 1.6, REAL_GLASS = 0.10;
export const REAL_ENV = 1.0;             // the packed models: their own roughness and shade maps carry the look
/** Standard material fed by the packed attributes. ink: the stencils. */
function solidMaterial(set, room, opts, ink) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 1, envMapIntensity: PBR_ENV, ...opts });
  m.extensions = { derivatives: true };                    // fwidth for the finish patterns (WebGL 1)
  m.customProgramCacheKey = () => (ink ? 'vm5-ink' : 'vm5');
  m.onBeforeCompile = (sh) => {
    const s = set.skin, own = { uBody: s.uBody, uAccent: s.uAccent, uAlt: s.uAlt, uInk: s.uInk, uStyle: s.uStyle, uBare: s.uBare, uTime: VM_TIME, uRoom: room, uPart: set.part, uOpen: set.open, uSpan: set.span, uGauge: set.gauge, uGlow: set.glow, uLamp: set.lamp };
    Object.assign(sh.uniforms, own);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 surf; attribute vec4 tone; attribute vec4 openD; attribute vec4 openN;\nuniform float uOpen;\nvarying vec4 vSurf; varying vec4 vTone; varying vec2 vKind; varying vec3 vObj; varying vec3 vObjN;' + PART_PARS)
      .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vmMove( normal + openN.xyz * 2.0 * uOpen, 0.0 );')
      .replace('#include <begin_vertex>', `vec3 transformed = vmMove( position + openD.xyz * ${OPEN_R.toFixed(4)} * uOpen, 1.0 );\nvSurf = surf; vTone = vec4( tone.rgb * tone.rgb * ${TONE.toFixed(4)}, tone.w ); vKind = vec2( part.y, uv.x ); vObj = position; vObjN = normal;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>' + FINISH_PARS)
      .replace('#include <map_fragment>', '#include <map_fragment>\ndiffuseColor.rgb *= vTone.rgb;')
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * vSurf.x, 0.045, 1.0);')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= vSurf.y;')
      .replace('#include <normal_fragment_maps>', '#ifdef USE_BUMPMAP\nnormal = perturbNormalArb( -vViewPosition, normal, dHdxy_fwd() * ( 1.0 - 0.8 * vSurf.y ), faceDirection );\n#endif')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>' + FINISH_MAIN
        + (ink ? '\ndiffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.012), uInk * (1.0 - vSurf.w));' : ''))   // stencils turn dark on a pale finish
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.directDiffuse *= uRoom; reflectedLight.indirectDiffuse *= uRoom; reflectedLight.directSpecular *= uRoom; reflectedLight.indirectSpecular *= uRoom;');   // its own glow is not the room's
    // lamps, gauge cells and upgrade bars: their own colour, past the tone curve
    if (!ink) sh.fragmentShader = sh.fragmentShader.replace('#include <dithering_fragment>', `#include <dithering_fragment>
if ( vKind.x > 0.5 ) {
  vec3 lit = vec3( 1.4, 0.86, 0.2 );
  if ( vKind.x < 1.5 ) { float c = vKind.y * uGauge.x, on = uGauge.z >= 0.0 ? uGauge.z : ( floor( c ) < uGauge.y ? 1.0 : 0.07 ); lit = uGlow * ( fract( c ) > 0.75 ? 0.0 : on ); }
  else if ( vKind.x < 2.5 ) lit = uLamp;
  gl_FragColor.rgb = linearToOutputTexel( vec4( lit, 1.0 ) ).rgb;
}`);
  };
  return m;
}
/** Light that only adds: colour is summed and the canvas alpha is left alone, so in AR a glow never dims the camera
 *  picture behind it (plain additive blending also raises alpha, which shows as dark fringes over the video). */
export function additive(m) {
  m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation;
  m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = THREE.OneFactor; m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  return m;
}
/** Kinds of light (gunkit.js, SLOT): glowing barrel, glints, gauge halo, upgrade halo, the flash (muzzle.js: its cloud,
 *  the plume ahead, the jets to the sides), the aim mark. Each has its own colour; all are one draw call. */
export const LIGHT = { heat: 0, add: 1, halo: 2, pip: 3, star: 4, hot: 5, flash: 6, aim: 7 };
function lightMaterial(set, tex) {
  const m = new THREE.ShaderMaterial({
    uniforms: { uPart: set.part, uShine: set.shine, uCell: set.cell, uAim: set.aim, uFade: set.fade, uGas: set.gas, map: { value: tex } },
    transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false,
    vertexShader: PART_PARS + `uniform vec3 uShine[ 8 ]; uniform vec4 uCell; uniform float uAim; varying vec2 vUv; varying vec3 vCol; varying float vHow;${GAS_VERTEX}
void main() {
  int k = int( part.y + 0.5 ); vCol = uShine[ k ]; vHow = k == 0 ? 0.0 : ( k == 7 ? 2.0 : ( k == 4 ? 4.0 : ( k > 4 ? 3.0 : 1.0 ) ) );
  vUv = uv + ( k == 7 ? uCell.zw : vec2( 0.0 ) ); vGas = vec4( 0.0 ); vOrg = vec2( 0.0 );
  if ( k > 3 && k < 7 ) gasPlace( k, uv );
  gl_Position = projectionMatrix * modelViewMatrix * vec4( vmMove( position, 1.0 ), 1.0 );
  vEye = vec3( gl_Position.x * projectionMatrix[ 1 ][ 1 ] / projectionMatrix[ 0 ][ 0 ], gl_Position.yw );
  if ( uGas[ 3 ].z > 0.5 && ( k == 4 || k == 6 ) ) gl_Position = vec4( 0.0, 0.0, -2.0, 1.0 );      // a calm flash: its core alone
  if ( k == 7 && uAim > 0.5 ) gl_Position.z = -0.99 * gl_Position.w;   // the aim mark is seen through the sight, not covered by it
}`,
    // light adds and leaves the canvas alpha alone (see additive); the aim mark covers what is behind its heart and
    // darkens it around, most in a thin rim at its edge (as the dot at the hip has), so it reads on a white wall and on cloud as well as in the dark
    fragmentShader: `uniform sampler2D map; uniform float uFade; varying vec2 vUv; varying vec3 vCol; varying float vHow;${GAS_GLSL}
void main() {
  if ( vHow > 2.5 ) { gl_FragColor = gas( vHow > 3.5 ? 1.0 : 0.0, vCol ) * uFade; return; }
  vec3 c = linearToOutputTexel( vec4( vCol, 1.0 ) ).rgb;
  float a = vHow < 0.5 ? 1.0 : texture2D( map, vUv ).a;
  if ( vHow < 1.5 ) gl_FragColor = vec4( c * a * uFade, 0.0 );
  else {      // a lamp seen in the glass: a full heart, a little light round it, and a dark shade under both that keeps it readable on any ground
    float core = smoothstep( 0.42, 0.82, a );
    gl_FragColor = vec4( c * ( core + 0.12 * a * ( 1.0 - core ) ), max( core, 0.42 * smoothstep( 0.03, 0.35, a ) + 0.46 * smoothstep( 0.10, 0.33, a ) ) ) * uFade; }
}`,
  });
  m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = m.blendSrcAlpha = THREE.OneFactor; m.blendDst = m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  return m;
}

// ---------------------------------------------------------------- one blaster's look
export function skinUniforms(id) {
  const c = () => ({ value: new THREE.Color() });
  return applySkin({ uBody: c(), uAccent: c(), uAlt: c(), uInk: { value: 0 }, uStyle: { value: 0 }, uBare: { value: 0 }, uStock: { value: 1 }, id: null }, SKINS.find((k) => k.id === id) || SKINS[0]);
}
export function applySkin(u, s) {
  // Finishes are stored as sRGB swatches; lift the darkest bodies a little so the blaster still reads at dusk.
  u.uBody.value.setHex(s.body).convertSRGBToLinear(); u.uAccent.value.setHex(s.accent).convertSRGBToLinear();
  u.uAlt.value.setHex(s.alt === undefined ? s.accent : s.alt).convertSRGBToLinear(); u.uStyle.value = STYLE[s.style] || 0;
  const b = u.uBody.value, lum = 0.2126 * b.r + 0.7152 * b.g + 0.0722 * b.b, k = lum < 0.035 ? 0.035 / Math.max(lum, 0.004) : 1;
  b.multiplyScalar(Math.min(k, 2.4)); u.uInk.value = lum > 0.3 ? 1 : 0; u.id = s.id; u.uStock.value = s.id === 'stock' ? 1 : 0;
  // how easily the paint wears through at the edges: not at all where the finish is metal, stone or light itself
  u.uBare.value = { metal: -1, holo: -1, marble: -0.06, glow: -0.05, circuit: -0.05, weave: -0.05, patina: -0.03 }[s.style] || 0;
  return u;
}
/** Textures of the viewmodel, once. */
export function makeTextures(aniso) { return { grain: grainTexture(aniso), fx: fxTexture(), decal: decalTexture() }; }
/** The materials and live values of one blaster in hand or on show. skin: uniforms from skinUniforms (may be shared).
 *  room: uniform with the room's light. env, bump as the engine's tier has them. */
export function gunLook(tex, skin, room, env, bump, bare) {
  const set = { skin, part: { value: new Float32Array(MAX_PARTS * 12) }, open: { value: 0 }, span: { value: new THREE.Vector2(-0.4, 0.2) }, gauge: { value: new THREE.Vector3(8, 8, -1) },
    glow: { value: new THREE.Color() }, lamp: { value: new THREE.Color() }, shine: { value: Array.from({ length: 8 }, () => new THREE.Color(0, 0, 0)) }, cell: { value: new THREE.Vector4(0, 0, 0, 0) }, gas: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) }, aim: { value: 0 }, fade: { value: 1 }, tint: new THREE.Color(1, 1, 1) };
  if (!bare) set.solid = solidMaterial(set, room, { roughnessMap: tex.grain, bumpMap: bump ? tex.grain : null, bumpScale: 0.00007, envMap: env }, false);
  if (!bare) set.decal = solidMaterial(set, room, { map: tex.decal, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, envMap: env, opacity: INK }, true);
  set.glass = new THREE.MeshStandardMaterial({ color: 0x0d1c26, roughness: 0.03, metalness: 0.9, transparent: true, opacity: GLASS, depthWrite: false, envMap: env, envMapIntensity: GLASS_ENV, side: THREE.DoubleSide });
  set.glass.customProgramCacheKey = () => 'vm5-glass';
  set.glass.onBeforeCompile = (sh) => {
    sh.uniforms.uPart = set.part;
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>' + PART_PARS).replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vmMove( normal, 0.0 );').replace('#include <begin_vertex>', 'vec3 transformed = vmMove( position, 1.0 );');
  };
  set.light = lightMaterial(set, tex.fx);
  set.shine.value[LIGHT.pip].setRGB(0.5, 0.3, 0.07);
  return set;
}
const INK = 0.86, GLASS = 0.16;
const COVER = ['solid', 'hand'], ALL = ['solid', 'hand', 'decal', 'glass', 'light'];
/** Dissolve every material of a look (1 = solid). */
export function fadeLook(set, f) {
  for (const k of COVER) if (set[k]) { set[k].opacity = f; set[k].transparent = f < 0.995; }
  if (set.decal) set.decal.opacity = INK * f; set.glass.opacity = (set.real ? REAL_GLASS : GLASS) * f; set.fade.value = f;
}
export function lightLook(set, env, glass) { const e = set.real ? REAL_ENV : PBR_ENV; set.solid.envMapIntensity = e * env; if (set.hand) set.hand.envMapIntensity = e * env; if (set.decal) set.decal.envMapIntensity = e * env; if (set.plain) set.plain.value = env; set.glass.envMapIntensity = GLASS_ENV * glass; }
export const lookLevels = (set) => ({ env: set.solid.envMapIntensity / (set.real ? REAL_ENV : PBR_ENV), glass: set.glass.envMapIntensity / GLASS_ENV });
const ORDER = ['REAL_HAND', 'REAL_BUMP', 'REAL_MIX', 'REAL_PULL', 'REAL_MARKS', 'REAL_PLAIN', 'REAL_LEFT'];
/** Switch defines of a packed model's material on and off, always in the same order: three.js names a shader by them as they come, and one that is there must be found again. True if any changed. */
export function setDefines(m, want) {
  const d = m.defines, all = { ...d }; let moved = false;
  for (const k of Object.keys(want)) if (want[k] !== (k in d)) { moved = true; if (want[k]) all[k] = 1; else delete all[k]; }
  if (!moved) return false;
  for (const k of ORDER) if (k in all) { const v = all[k]; delete all[k]; all[k] = v; }
  m.defines = all; return true;
}
export function envLook(set, env) {
  for (const k of ['solid', 'hand', 'decal', 'glass']) if (set[k] && set[k].envMap !== env) {
    set[k].envMap = env; set[k].needsUpdate = true;
    if (set.real && k !== 'glass') setDefines(set[k], { REAL_PLAIN: !env });
  }
}
export function bumpLook(set, map) { if (!set.real && set.solid.bumpMap !== map) { set.solid.bumpMap = map; set.solid.needsUpdate = true; } }
export function disposeLook(set) { for (const k of ALL) if (set[k]) set[k].dispose(); }
