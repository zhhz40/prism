// Prism Tag v2 - a blaster and its hands from the packs (SPEC 14.11): puts the unpacked meshes into the same shape the
// built models have (names of the moving parts, one geometry per kind of surface, the def with its anchors), so every
// move, reload, switch and finish of viewmodel.js works on them; and the materials they are drawn with. Two textured
// materials, one for the blaster, one for the gloves and sleeves; glass and light are those of gunskin.js.
import { anchor, reloadHands, OPEN_R, MAX_PARTS } from './gunkit.js';
import { handRig, handBones, handSkin, moved } from './handpose.js';
import { pack, packTex, openBytes } from './gunpack.js';
import { reflect } from './reflect.js';
import { FINISH_PARS, FINISH_MAIN, PART_PARS, VM_TIME, REAL_ENV, PLACE, gunLook, setDefines } from './gunskin.js';

/* global THREE */

/** Can blaster `w` be drawn from its pack right now? */
export const realReady = (w) => !!(pack(w) && pack('hands') && packTex(w) && packTex('hands'));

let RIG = null;
const q8 = (v) => Math.max(-127, Math.min(127, Math.round(v * 127)));
const put = (g, name, arr, size, norm) => g.setAttribute(name, new THREE.BufferAttribute(arr, size, norm));

/** The def of a pack: plain numbers turned into the anchors the animations use. */
export function realDef(w) {
  const d = pack(w).def, h = d.hands, a = (o) => anchor(o.at, o.on, o.y, o.z), P = pack('hands').poses, poses = { grip: { ...P.grip, ...(d.poses || {}).grip }, hold: { ...P.hold, ...(d.poses || {}).hold }, open: { ...P.open, ...(d.poses || {}).open } }; poses.cell = { ...poses.hold, ...(d.poses || {}).cell };
  poses.pull = { ...(P.pull || poses.cell), ...(d.poses || {}).pull };
  const def = { ...d, poses, hands: h.hold ? { R: a(h.R), hold: a(h.hold) } : { R: a(h.R) } };
  if (!h.cellAt) delete def.reload;                                     // a blade: nothing to load
  else if (d.reload) Object.assign(def.hands, reloadHands(d.reload.pose, h.cellAt, h.chargeAt || null, h.rackAt || null, h.grab));
  for (const k of ['cell', 'charge', 'rack']) if (h[k]) def.hands[k] = a(h[k]);
  if (h.pull) { def.hands.charge = a(h.pull); def.fitPull = true; }
  def.moving = (d.moving || []).map((m) => ({ ...m }));
  return def;
}
/** Bounds of every moving part: { part: [lo, hi] }. */
export function realBounds(w) {
  const m = pack(w).mesh, out = {};
  for (let i = 0; i < m.n; i++) { const b = out[m.names[m.part[i]]] || (out[m.names[m.part[i]]] = [[9, 9, 9], [-9, -9, -9]]); for (let c = 0; c < 3; c++) { const v = m.pos[i * 3 + c]; if (v < b[0][c]) b[0][c] = v; if (v > b[1][c]) b[1][c] = v; } }
  return out;
}
/** Add the pack's geometry to a fused model that so far holds only the light cards. */
export function realGeo(model, w, def, hands) { const g = realSteps(model, w, def, hands); for (;;) { const r = g.next(); if (r.done) return r.value; } }
/** The same in small steps, for a pack that arrives while a match is being played. */
export function* realSteps(model, w, def, hands) {
  const m = pack(w).mesh, at = m.names.map((n) => model.names.push(n) - 1), geo = {}, two = hands && !!def.hands.hold;
  const right = hands ? model.names.push('handR') - 1 : 0, left = two ? model.names.push('handL') - 1 : 0, armR = hands ? model.names.push('armR') - 1 : 0, armL = two ? model.names.push('armL') - 1 : 0;
  if (model.names.length > MAX_PARTS) throw new Error('too many moving parts: ' + w);
  geo.solid = weaponGeo(m, at); yield;
  if (def.glass) geo.glass = glassGeo(def.glass, at[Math.max(0, m.names.indexOf('body'))]);
  if (hands) geo.hand = yield* handSteps(def, right, left, two, armR, armL, shadeOf(pack(w)));
  model.geo = { ...geo, ...model.geo }; model.tris += m.t + (hands ? pack('hands').mesh.t * (two ? 2 : 1) : 0);
  for (let i = 0; i < m.t; i++) { const n = m.names[m.part[m.index[i * 3]]]; model.parts[n] = (model.parts[n] || 0) + 1; }
  model.real = true; return model;
}
function weaponGeo(m, at) {
  const n = m.n, g = new THREE.BufferGeometry(), nrm = new Int8Array(n * 4), tan = new Int8Array(n * 4), part = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) { for (let c = 0; c < 3; c++) { nrm[i * 4 + c] = q8(m.nrm[i * 3 + c]); tan[i * 4 + c] = q8(m.tan[i * 3 + c]); } tan[i * 4 + 3] = m.sign[i] * 127; part[i * 4] = at[m.part[i]]; part[i * 4 + 1] = m.kind[i]; }
  put(g, 'position', m.pos, 3); put(g, 'uv', m.uv, 2, true); put(g, 'normal', nrm, 4, true); put(g, 'tang', tan, 4, true); put(g, 'part', part, 4);
  g.setIndex(new THREE.BufferAttribute(m.index, 1)); g.computeBoundingSphere(); return g;
}
function glassGeo(panes, at) {
  const pos = [], nrm = [], ix = [];
  const rim = [];
  for (const p of panes) {
    const b = pos.length / 3, lo = [9, 9], hi = [-9, -9]; for (const q of p.pts) for (let c = 0; c < 2; c++) { lo[c] = Math.min(lo[c], q[c]); hi[c] = Math.max(hi[c], q[c]); }
    // a middle point, so that every pane runs from 0 at its heart to 1 at its rim. rim: that; which glass is the one at the eye;
    // and the way out from the heart (a lens bulges)
    const mx = (lo[0] + hi[0]) / 2, my = (lo[1] + hi[1]) / 2, half = Math.max(hi[0] - lo[0], hi[1] - lo[1]) / 2 || 1, eye = p.u < 0 ? 1 : 0;
    pos.push(mx, my, -p.u); nrm.push(0, 0, 1); rim.push(0, eye, 0, 0);
    for (const q of p.pts) { pos.push(q[0], q[1], -p.u); nrm.push(0, 0, 1); rim.push(1, eye, (q[0] - mx) / half, (q[1] - my) / half); }
    for (let i = 0; i < p.pts.length; i++) ix.push(b, b + 1 + i, b + 1 + (i + 1) % p.pts.length);
  }
  const g = new THREE.BufferGeometry(), n = pos.length / 3, part = new Uint8Array(n * 4); for (let i = 0; i < n; i++) part[i * 4] = at;
  put(g, 'position', new Float32Array(pos), 3); put(g, 'normal', new Float32Array(nrm), 3); put(g, 'part', part, 4); put(g, 'rim', new Float32Array(rim), 4); g.setIndex(ix); g.computeBoundingSphere(); return g;
}
/** Light left at every point of the gloves where they hold this blaster (forge/fit.py): { R, hold, cell, pull }, 0..15. */
function shadeOf(P) {
  if (!P.shade || P.shade.n !== pack('hands').mesh.n) return {};
  const out = {}; for (const k of ['R', 'hold', 'cell', 'pull']) if (P.shade[k]) out[k] = openBytes(P.shade[k], P.shade.n); return out;
}
/** Both hands in the poses this blaster asks for. Each stands in its own hand space; the left is the right one mirrored.
 *  openD / openN: the way to a second pose - the open hand (left), the pulled trigger (right; def.free: that hand open instead); cellD / cellN: the way from
 *  the handguard to the magazine (left); pullD / pullN: to the bolt handle, for weapons that have that pose fitted.
 *  gone: the light each of these poses takes from the gloves close to the weapon: closed (right: on the grip), cell, pull. */
const SUPPORT = 1.4;
function* handSteps(def, right, left, two, armR, armL, shade) {
  const H = pack('hands'), m = H.mesh, n = m.n, N = two ? n * 2 : n, g = new THREE.BufferGeometry(); RIG = RIG || handRig(H.joints, H.tback);
  const pos = new Float32Array(N * 3), uv = new Uint16Array(N * 2), nrm = new Int8Array(N * 4), tan = new Int8Array(N * 4), part = new Uint8Array(N * 4), od = new Int16Array(N * 4), on = new Int8Array(N * 4), cd = new Int16Array(N * 4), cn = new Int8Array(N * 4), pd = two && def.fitPull ? new Int16Array(N * 4) : null, pn = pd && new Int8Array(N * 4), gone = new Uint8Array(N * 4), index = new Uint16Array(m.t * (two ? 6 : 3)), P = def.poses;
  const pull = def.free || { ...P.grip, curl: P.grip.curl.map((c, i) => (i ? c : [c[0] + 2, c[1] + 11, c[2] + 7])) }, arm = (b, y) => moved(b[16], [0, y, 0]), mir = (v) => [-v[0], v[1], v[2]];
  const far = (v) => Math.max(-32767, Math.min(32767, Math.round(v / OPEN_R * 32767)));
  const lost = (s, i) => (s ? Math.round((15 - s[i]) * 17) : 0);
  // a blade is swung across the picture: its sleeve is drawn out so that its end never comes into view
  // (a support arm that reaches for the bolt or the pump shows more of itself than one at rest: SUPPORT)
  const longer = (s, b, k = two ? def.long || 0 : def.long || 3.5) => { if (!k) return s; const p = arm(b, -0.16), q = arm(b, -0.30), d = [0, 1, 2].map((c) => (q[c] - p[c]) / 0.14); for (let i = 0; i < n; i++) { const j = i * 3, t = (s.pos[j] - p[0]) * d[0] + (s.pos[j + 1] - p[1]) * d[1] + (s.pos[j + 2] - p[2]) * d[2]; if (t > 0) for (let c = 0; c < 3; c++) s.pos[j + c] += d[c] * t * k; } return s; };
  // how far each point goes with the forearm when the wrist bends (part.z of 255)
  const bend = new Uint8Array(n); for (let i = 0; i < n; i++) { let a = 0, all = 0; for (let c = 0; c < 4; c++) { const w = m.weights[i * 4 + c]; all += w; if (m.bones[i * 4 + c] === 16) a += w; } bend[i] = Math.round(255 * a / (all || 1)); }
  const side = function* (o, a, b, e, at, sx, f) {
    const k = two && !def.long && sx < 0 ? SUPPORT : undefined, more = (x) => (k ? longer(handSkin(m, x), x, k) : handSkin(m, x));
    const A = longer(handSkin(m, a), a, k); yield; const B = longer(handSkin(m, b), b, k); yield; const C = e ? more(e) : A; yield; const F = pd && f ? more(f) : A; yield;
    for (let i = 0; i < n; i++) {
      const v = o + i;
      for (let c = 0; c < 3; c++) {
        const s = c ? 1 : sx, j = i * 3 + c; pos[v * 3 + c] = A.pos[j] * s; nrm[v * 4 + c] = q8(A.nrm[j] * s); tan[v * 4 + c] = q8(A.tan[j] * s);
        od[v * 4 + c] = far((B.pos[j] - A.pos[j]) * s); on[v * 4 + c] = q8((B.nrm[j] - A.nrm[j]) * s / 2);
        cd[v * 4 + c] = far((C.pos[j] - A.pos[j]) * s); cn[v * 4 + c] = q8((C.nrm[j] - A.nrm[j]) * s / 2);
        if (pd) { pd[v * 4 + c] = far((F.pos[j] - A.pos[j]) * s); pn[v * 4 + c] = q8((F.nrm[j] - A.nrm[j]) * s / 2); }
      }
      tan[v * 4 + 3] = m.sign[i] * sx * 127; uv[v * 2] = m.uv[i * 2]; uv[v * 2 + 1] = m.uv[i * 2 + 1]; part[v * 4] = at; part[v * 4 + 1] = sx > 0 ? 1 : 0; part[v * 4 + 2] = bend[i]; part[v * 4 + 3] = sx > 0 ? armR : armL;
      gone[v * 4] = lost(sx > 0 ? shade.R : shade.hold, i); if (sx < 0) { gone[v * 4 + 1] = lost(shade.cell, i); gone[v * 4 + 2] = lost(shade.pull || shade.cell, i); }
    }
    for (let i = 0; i < m.t; i++) { const k = (o ? m.t : 0) * 3 + i * 3; index[k] = m.index[i * 3] + o; index[k + 1] = m.index[i * 3 + (sx > 0 ? 1 : 2)] + o; index[k + 2] = m.index[i * 3 + (sx > 0 ? 2 : 1)] + o; }
  };
  const bR = handBones(RIG, P.grip); yield* side(0, bR, handBones(RIG, pull), null, right, 1); def.arms = { R: { fore: arm(bR, -0.12), end: arm(bR, two ? -0.30 : -0.79) } };
  if (two) { yield; const bL = handBones(RIG, P.hold); yield* side(n, bL, handBones(RIG, { ...P.open, arm: P.hold.arm }), handBones(RIG, P.cell), left, -1, pd && handBones(RIG, P.pull)); def.arms.L = { fore: mir(arm(bL, -0.12)), end: mir(arm(bL, -0.30 - (def.long ? 0 : 0.14 * SUPPORT))) }; }
  put(g, 'position', pos, 3); put(g, 'uv', uv, 2, true); put(g, 'normal', nrm, 4, true); put(g, 'tang', tan, 4, true); put(g, 'part', part, 4); put(g, 'openD', od, 4, true); put(g, 'openN', on, 4, true); put(g, 'cellD', cd, 4, true); put(g, 'cellN', cn, 4, true); put(g, 'gone', gone, 4, true);
  if (pd) { put(g, 'pullD', pd, 4, true); put(g, 'pullN', pn, 4, true); }
  g.setIndex(new THREE.BufferAttribute(index, 1)); g.computeBoundingSphere(); return g;
}

// ---------------------------------------------------------------- the two materials
// Mean brightness of the paint in the stock pictures: another finish keeps every speck of dust and rub, and swaps the paint.
const PAINT = 0.040, SECOND = 0.105;
// The grain, scratches and dust that hold up from near (gunskin.js, grainTexture) lie flat on the side of the weapon they are on,
// DETAIL metres a tile whatever the weapon: a texel of it is a fifth of a millimetre.
const DETAIL = 0.052;
/** What stands all round, read as three.js stores it (cube_uv_reflection_fragment). The soft light of the place needs one look at
 *  its most blurred copy, not the four of three.js: which of the four neighbours is taken is drawn by lot, weighted, so there are no steps. */
const PLACE_PARS = `
uniform mat3 uEnvRot; uniform vec3 uEnvTint; uniform float uEnvHue; uniform sampler2D tDet;
vec3 rgHue( vec3 c ) { return mix( vec3( dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ), c, uEnvHue ); }
float rgDice() { return fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) ); }
#ifdef ENVMAP_TYPE_CUBE_UV
vec3 rgSoftLight( vec3 d, float n ) {
  float face = getFace( d ); vec2 uv = getUV( d, face ) * 15.0;
  uv = floor( uv + vec2( n, fract( n * 7.31 + 0.37 ) ) ) + 0.5;
  if ( face > 2.0 ) { uv.y += 16.0; face -= 3.0; }
  uv.x += face * 16.0 + 672.0; uv.y += 704.0;
  return envMapTexelToLinear( texture2D( envMap, uv / 768.0 ) ).rgb;
}
// the mirror picture from one copy, the nearer in sharpness (three.js reads two and mixes them); the lot only blurs the step between
vec3 rgMirror( vec3 d, float rough, float n ) { return bilinearCubeUV( envMap, d, floor( clamp( roughnessToMip( rough ), m0, cubeUV_maxMipLevel ) + 0.45 + 0.1 * n ) ); }
#endif
`;
/** In place of three.js's lights_fragment_maps: the same two lights, turned with the place and tinted, with 5 looks at the map
 *  for its 12 (9 at quality 2, where the mirror picture is mixed from two copies as three.js does). */
const PLACE_LIGHT = `
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
{ vec3 rgRf = reflect( - geometry.viewDir, geometry.normal ); rgRf = normalize( mix( rgRf, geometry.normal, material.specularRoughness * material.specularRoughness ) );
  vec3 rgK = envMapIntensity * uEnvTint; float rgN = rgDice();
  vec3 rgSoft = rgSoftLight( uEnvRot * geometry.normal, rgN ); iblIrradiance += PI * rgHue( rgSoft * rgK );
  // what a mirror would show from below the surface it cannot show
  rgK *= saturate( 1.0 + 1.6 * dot( rgRf, normalize( vNormal ) ) );
  // a dull coat spreads a window over a wide patch: no speck of it may be brighter than that patch, however the grain turns it
  float rgWide = material.specularRoughness; vec3 rgTop = vec3( mix( 12.0, 0.6, smoothstep( 0.16, 0.5, rgWide ) ) ) + 2.5 * rgSoft;
#ifdef REAL_MIX
  radiance += rgHue( min( textureCubeUV( envMap, uEnvRot * rgRf, clamp( rgWide * mix( 1.0, rgFine, 0.5 ), 0.05, 1.0 ) ).rgb, rgTop ) * rgK ); }
#else
  // one copy cannot be a little sharper here and duller there without a hard step, so the fine patches are left out of its sharpness
  radiance += rgHue( min( rgMirror( uEnvRot * rgRf, rgWide, fract( rgN * 3.17 + 0.61 ) ), rgTop ) * rgK ); }
#endif
#endif`;
/** The most a black coat sends back of whatever stands before it (linear; about 100 of 255 on the screen with the coat's own grey). */
export const SHEEN = 0.11;
const LIGHTS = `
#ifdef REAL_PLAIN
// no picture of the surroundings on this phone: a bright ceiling, a dim floor, softer the rougher the surface
{ vec3 rr = uEnvRot * reflect( -normalize( vViewPosition ), normal ); float sf = 0.10 + 0.75 * roughnessFactor, up = smoothstep( -sf, sf + 0.15, rr.y + 0.25 * rr.x );
  float fr = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 5.0 ) * ( 1.0 - roughnessFactor );
  reflectedLight.indirectSpecular += ( material.specularColor + fr * 0.5 ) * rgHue( mix( vec3( 0.07, 0.065, 0.06 ), vec3( 0.95, 0.98, 1.05 ), up ) * uPlain * uEnvTint ); }
#endif
// corners stay dark: the light of the place does not reach into them, and neither does its mirror picture
reflectedLight.indirectDiffuse *= rgAo; reflectedLight.indirectSpecular *= mix( 1.0, rgAo, 0.85 ) * ( 0.35 + 0.65 * rgAo ); reflectedLight.directDiffuse *= 0.45 + 0.55 * rgAo; reflectedLight.directSpecular *= 0.25 + 0.75 * rgAo;
// the lamp that stands for the window is a point far off: on a dull flat seen at a slant its gleam would be a white sheet, brighter
// than the window in the camera picture. The window itself is in the mirror picture; a polished part may still flash
float rgLid = mix( 3.0, 0.2, smoothstep( 0.15, 0.5, roughnessFactor / rgFine ) );
#if defined( REAL_BUMP ) && ! defined( REAL_HAND )
// along a flat that is no bare metal (the deck under the raised sight) the gleam is a breath, whatever its polish: a white slab there hides who stands behind it
rgLid = mix( 0.05, rgLid, max( metalnessFactor, smoothstep( 0.25, 0.60, dot( geometry.normal, geometry.viewDir ) ) ) );
#endif
reflectedLight.directSpecular = min( reflectedLight.directSpecular, vec3( rgLid ) );
#if defined( REAL_BUMP ) && ! defined( REAL_HAND )
// a black coat stays black: held flat to a window (every reload) the whole side of the weapon mirrored it and was silver. Rubbed edges, bare steel and the shop's paints may shine
{ vec3 rgSum = reflectedLight.indirectSpecular + reflectedLight.directSpecular; float rgY = max( rgSum.r, max( rgSum.g, rgSum.b ) ), rgCap = mix( ${SHEEN}, 4.0, max( metalnessFactor, 1.0 - uStock ) );
  rgY = min( 1.0, ( rgCap + 0.12 * max( rgY - rgCap, 0.0 ) ) / max( rgY, 1e-4 ) ); reflectedLight.indirectSpecular *= rgY; reflectedLight.directSpecular *= rgY; }
#endif
reflectedLight.directDiffuse *= uRoom; reflectedLight.indirectDiffuse *= uRoom; reflectedLight.directSpecular *= uRoom; reflectedLight.indirectSpecular *= uRoom;`;
/** Left-handed play mirrors the whole weapon; every printed mark is mirrored once more on its own ground, so it reads. */
export const LEFT = { value: 0 };
const flipPars = (n) => `uniform float uLeft; uniform vec4 uMarkA[ ${n} ]; uniform vec4 uMarkB[ ${n} ];
vec2 rgFlip( vec2 uv ) {
  if ( uLeft < 0.5 ) return uv;
  for ( int i = 0; i < ${n}; i ++ ) {
    vec4 a = uMarkA[ i ], b = uMarkB[ i ]; vec2 p; float f;
    if ( b.x < 1.5 ) { p = vec2( - vObj.z, vObj.y ); f = b.x < 0.5 ? - vObjN.x : vObjN.x; }
    else if ( b.x < 3.5 ) { p = vec2( vObj.x, - vObj.z ); f = b.x < 2.5 ? vObjN.y : - vObjN.y; }
    else { p = vObj.xy; f = b.x < 4.5 ? - vObjN.z : vObjN.z; }
    if ( f > 0.75 && abs( p.x - a.x ) < a.z && abs( p.y - a.y ) < a.w ) return uv - 2.0 * ( p.x - a.x ) * b.yz;
  }
  return uv;
}
#if __VERSION__ >= 300
#define rgTex( t ) textureGrad( t, rgUv, rgDx, rgDy )
#else
#define rgTex( t ) texture2D( t, rgUv )
#endif
`;
/** Get a look ready for left-handed play: only then does its shader look for the marks. */
export function markLeft(look) { const m = look.solid; if (!m || !m.defines || m.defines.REAL_LEFT || !m.userData.marks) return; setDefines(m, { REAL_LEFT: true }); m.needsUpdate = true; }
/** The sleeve goes with the forearm, the glove with the hand, the cuff between them with both. */
const HAND_MOVE = `
vec3 rgMove( vec3 p, float w ) { vec3 a = vmMove( p, w ); if ( part.z < 0.5 ) return a; int i = int( part.w + 0.5 ) * 3; vec4 h = vec4( p, w ); return mix( a, vec3( dot( uPart[ i ], h ), dot( uPart[ i + 1 ], h ), dot( uPart[ i + 2 ], h ) ), part.z / 255.0 ); }
`;
// What the weapon is made of. The pictures say how much metal a point holds: none is moulded polymer or rubber, about a third
// anodised aluminium, more than half phosphated steel, all of it steel or brass left bright. Each answers the light in its own
// way: the two coatings are dark and mirror the place softly (the anodising more evenly, the phosphate duller and mottled), bare
// metal mirrors it in its own colour, polymer scatters it and shows its grain. A finish from the shop is paint on the same stuff.
const STUFF = `
float rgBare = smoothstep( 0.72, 0.92, rgS.g ), rgCoat = smoothstep( 0.18, 0.30, rgS.g ) * ( 1.0 - rgBare ), rgPhos = rgCoat * smoothstep( 0.44, 0.54, rgS.g ), rgPoly = 1.0 - rgCoat - rgBare;
float rgF0 = 0.04 + rgCoat * ( 0.020 - 0.012 * rgPhos );
roughnessFactor = clamp( roughnessFactor * ( 1.0 - rgCoat * ( 0.26 - 0.22 * rgPhos ) - 0.14 * rgBare ), 0.05, 1.0 );
float metalnessFactor = rgBare, rgDim = 1.0 - rgCoat * ( 0.40 - 0.25 * rgPhos );      // the stock coatings are darker than their picture; paint over them is not`;
// The same from near, and what use has done to it. Only where the surface is drawn with its bumps (quality 1 and up): it reads
// how the surface bends, and one more picture (DETAIL_GET, before the paint is looked at).
const DETAIL_GET = `
#ifdef REAL_BUMP
vec4 rgD; { vec3 rgQa = abs( vObjN );      // laid flat on the side the point belongs to; a plain look, the chip chooses its width
  rgD = texture2D( tDet, ( rgQa.x > max( rgQa.y, rgQa.z ) ? vObj.zy : rgQa.y > rgQa.z ? vObj.zx : vObj.xy ) * ${(1 / DETAIL).toFixed(3)} ); }
#else
vec4 rgD = vec4( 0.5, 0.9, 0.25, 0.0 );
#endif`;
const WEAR = `
#ifdef REAL_BUMP
{ float rgRub = clamp( rgD.b * 4.0 - 1.0, - 1.0, 1.0 ), rgCut = smoothstep( 0.60, 0.92, rgD.b ) * rgCanWear, rgPatch = smoothstep( 0.86, 0.94, rgD.g );
  // how the surface bends, per metre: above nought a ridge or an edge, below a groove or a corner
  vec3 rgPx = dFdx( vViewPosition ), rgPy = dFdy( vViewPosition );
  float rgBend = - ( dot( dFdx( normal ), rgPx ) + dot( dFdy( normal ), rgPy ) ) / ( dot( rgPx, rgPx ) + dot( rgPy, rgPy ) + 1e-10 );
  float rgEdge = smoothstep( 120.0, 520.0, rgBend ) * rgCanWear, rgNook = smoothstep( 120.0, 520.0, - rgBend );
  // where hands and slings rub the coating is gone from the edges, in patches; a scratch goes through it too. Polymer only pales
  float rgGone = max( rgEdge * rgPatch, 0.45 * rgCut * ( 0.35 + 0.65 * rgPatch ) ) * ( 1.0 - rgPoly ) * ( 1.0 - rgInk );
  diffuseColor.rgb *= 1.0 + 0.30 * rgEdge + 0.12 * rgCut * rgPoly;      // a rubbed patch of polymer is a shade paler, no more: at 0.5 a lit flat stood in pale clouds
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.34, 0.34, 0.35 ), rgGone ); metalnessFactor = mix( metalnessFactor, 1.0, rgGone );
  roughnessFactor = mix( roughnessFactor * ( 1.0 - 0.25 * rgEdge ), 0.32, rgGone );
  // old oil and dust lie where no cloth reaches, and a speck here and there
  float rgDust = saturate( 0.7 * rgNook + rgD.a * ( 0.25 + 0.75 * rgNook ) ) * ( 1.0 - 0.8 * rgBare ), rgWas = mix( roughnessFactor, 0.92, 0.42 * rgNook * ( 1.0 - 0.8 * rgBare ) );
  rgAo *= 1.0 - 0.45 * rgNook;
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.20, 0.17, 0.125 ), 0.45 * rgDust ); roughnessFactor = mix( roughnessFactor, 0.92, 0.6 * rgDust ); metalnessFactor *= 1.0 - 0.5 * rgDust;
  // rubbed patches mirror more sharply, dull ones less
  roughnessFactor = clamp( roughnessFactor * ( 1.0 - ( 0.20 - 0.10 * rgPoly - 0.13 * rgBare ) * rgRub ), 0.05, 1.0 ); rgFine = roughnessFactor / rgWas;
  // the grain to feel, and marks stamped a little below the surface
  float rgHt = rgD.r * ( 0.000014 + 0.000085 * rgPoly ) - rgInk * 0.00006;
  vec3 rgR1 = cross( rgPy, normal ), rgR2 = cross( normal, rgPx ); float rgFd = dot( rgPx, rgR1 );
  normal = normalize( abs( rgFd ) * normal + sign( rgFd ) * ( dFdx( rgHt ) * rgR1 + dFdy( rgHt ) * rgR2 ) );
}
#endif`;
/** The name of the shader of a weapon (or of the hand) on one step of the ladder. */
export const realKey = (hand, level, info, plain, left) => 'real6' + (hand ? 'h' : 'w') + (level > 0 ? 'b' : '') + (level > 1 && !hand ? 'x' : '') + (plain ? 'p' : '') + (hand && info.pull ? 'c' : '') + (!hand && info.mask === 2 ? 'm' : '') + (!hand && left ? 'l' + (info.flip || []).length : '');
function realMaterial(set, room, tex, opts, hand, bump, info) {
  const mix = !hand && bump > 1;
  const plain = !opts.envMap, m = new THREE.MeshStandardMaterial({ map: tex.col, roughness: 1, metalness: 1, envMapIntensity: REAL_ENV, ...opts });
  m.extensions = { derivatives: true }; m.defines = { ...m.defines, ...(hand ? { REAL_HAND: 1 } : {}), ...(bump ? { REAL_BUMP: 1 } : {}), ...(mix ? { REAL_MIX: 1 } : {}), ...(info.pull ? { REAL_PULL: 1 } : {}), ...(info.mask === 2 ? { REAL_MARKS: 1 } : {}) };
  const lum = info.lum || [PAINT, SECOND], flip = hand ? [] : info.flip || []; m.userData.marks = flip.length;
  if (plain) m.defines.REAL_PLAIN = 1;
  m.customProgramCacheKey = () => { const d = m.defines; return realKey(hand, 'REAL_MIX' in d ? 2 : 'REAL_BUMP' in d ? 1 : 0, info, 'REAL_PLAIN' in d, 'REAL_LEFT' in d); };      // the step it is on now: weapons on one step share one shader
  const move = hand ? 'rgMove' : 'vmMove';
  m.onBeforeCompile = (sh) => {
    const s = set.skin; Object.assign(sh.uniforms, { uBody: s.uBody, uAccent: s.uAccent, uAlt: s.uAlt, uInk: s.uInk, uStyle: s.uStyle, uBare: s.uBare, uStock: s.uStock, uTime: VM_TIME, uRoom: room, uPart: set.part, uOpen: set.open, uPull: set.pull, uCellK: set.cellK, uPullK: set.pullK, uLum: { value: new THREE.Vector2(lum[0], lum[1]) }, uSpan: set.span, uGauge: set.gauge, uGlow: set.glow, uLamp: set.lamp, tOrm: { value: tex.orm }, tNrm: { value: tex.nrm }, uPlain: set.plain, uEnvRot: PLACE.rot, uEnvTint: PLACE.tint, uEnvHue: PLACE.hue, tDet: { value: set.fine || set.grain } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 tang; varying vec3 vTan; varying vec3 vBit; varying vec2 vKind; varying vec3 vObj; varying vec3 vObjN;\n#ifdef REAL_HAND\nattribute vec4 openD; attribute vec4 openN; attribute vec4 cellD; attribute vec4 cellN; attribute vec4 gone; uniform float uOpen; uniform float uPull; uniform float uCellK; uniform float uPullK;\n#ifdef REAL_PULL\nattribute vec4 pullD; attribute vec4 pullN;\n#endif\n#endif' + PART_PARS + (hand ? HAND_MOVE : ''))
      .replace('#include <beginnormal_vertex>', `vec3 rgP = position, rgN = normal; float rgGone = 0.0;
#ifdef REAL_HAND
float rgO = part.y > 0.5 ? uPull : uOpen; float rgC = uCellK * ( 1.0 - rgO );
#ifdef REAL_PULL
float rgH = uPullK * ( 1.0 - rgO ); rgP += pullD.xyz * rgH * ${OPEN_R.toFixed(4)}; rgN += pullN.xyz * rgH * 2.0;
#else
float rgH = 0.0;
#endif
rgGone = part.y > 0.5 ? gone.x : ( 1.0 - rgO ) * mix( gone.x, 0.0, clamp( uCellK + uPullK, 0.0, 1.0 ) ) + gone.y * rgC + gone.z * rgH;
rgP += ( openD.xyz * rgO + cellD.xyz * rgC ) * ${OPEN_R.toFixed(4)}; rgN += ( openN.xyz * rgO + cellN.xyz * rgC ) * 2.0;
#endif
vec3 objectNormal = ${move}( rgN, 0.0 ); vec3 rgT = ${move}( tang.xyz, 0.0 ); vTan = normalMatrix * rgT; vBit = normalMatrix * ( cross( objectNormal, rgT ) * tang.w );`)
      .replace('#include <begin_vertex>', 'vec3 transformed = ' + move + '( rgP, 1.0 ); vKind = vec2( part.y, rgGone ); vObj = position; vObjN = normal;');
    if (m.defines.REAL_LEFT) {
      Object.assign(sh.uniforms, { uLeft: LEFT, uMarkA: { value: flip.map((f) => new THREE.Vector4(f[1], f[2], f[3], f[4])) }, uMarkB: { value: flip.map((f) => new THREE.Vector4(f[0], f[5], f[6], 0)) } });
      sh.fragmentShader = sh.fragmentShader.replace('#include <map_fragment>', 'vec2 rgDx = dFdx( vUv ), rgDy = dFdy( vUv ), rgUv = rgFlip( vUv ); diffuseColor *= mapTexelToLinear( rgTex( map ) );\n#include <map_fragment>').replace('#include <clipping_planes_pars_fragment>', '#include <clipping_planes_pars_fragment>\n' + flipPars(flip.length));
    }
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vTan; varying vec3 vBit; uniform sampler2D tOrm; uniform sampler2D tNrm; uniform float uStock; uniform float uPlain; uniform vec2 uLum;' + FINISH_PARS.replace('varying vec4 vSurf;', '').replace('varying vec4 vTone;', ''))
      .replace('#include <envmap_physical_pars_fragment>', '#include <envmap_physical_pars_fragment>' + PLACE_PARS)
      .replace('#include <map_fragment>', (m.defines.REAL_LEFT ? 'vec4 rgS = rgTex( tOrm ); vec4 rgM = rgTex( tNrm );' : '#include <map_fragment>\nvec4 rgS = texture2D( tOrm, vUv ); vec4 rgM = texture2D( tNrm, vUv );') + ' float rgAo = rgS.b * ( 1.0 - 0.80 * vKind.y ); diffuseColor.rgb *= 1.0 - 0.30 * vKind.y;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( rgS.r, 0.05, 1.0 ), rgFine = 1.0;').replace('#include <metalnessmap_fragment>', hand ? 'float metalnessFactor = rgS.g, rgF0 = 0.04;' : STUFF)
      .replace('#include <normal_fragment_maps>', `#ifdef REAL_BUMP
vec2 rgXy = rgM.xy * 2.0 - 1.0; normal = normalize( normalize( vTan ) * rgXy.x + normalize( vBit ) * rgXy.y + normal * sqrt( max( 0.05, 1.0 - dot( rgXy, rgXy ) ) ) );
#endif`)
      // in a dim place the tan of the glove (red over green, which the sleeve is not) goes darker and greyer: there, in the light of a lamp, it is too close to a bare hand
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>' + (hand ? `
{ vec3 c = diffuseColor.rgb; diffuseColor.rgb = mix( c, vec3( 0.65 * dot( c, vec3( 0.2126, 0.7152, 0.0722 ) ) ), ( 1.0 - uEnvHue ) * saturate( 5.0 - 5.0 * c.g / max( c.r, 0.001 ) ) );
  float fz = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 ) * rgM.b; diffuseColor.rgb *= 1.0 + 1.3 * fz; }` : `
float rgInk = 0.0, rgCanWear = 1.0;` + DETAIL_GET + `
if ( vKind.x > 1.5 ) { totalEmissiveRadiance += diffuseColor.rgb * 1.6; rgCanWear = 0.0; }
else if ( uStock < 0.5 ) {                                    // another finish: the paint is swapped, what lies on it stays
  float rgL = dot( diffuseColor.rgb, vec3( 0.3333 ) ), rgMean = mix( uLum.x, uLum.y, step( 0.5, vKind.x ) );
#ifdef REAL_MARKS
  // the mask says where a mark is printed (above 0.75), the picture says which specks of it are ink
  float rgZone = smoothstep( 0.80, 0.90, rgM.b ); rgInk = rgZone * smoothstep( rgMean * 1.30 + 0.004, rgMean * 1.60 + 0.045, rgL ); rgM.b = min( 1.0, rgM.b * 1.3334 );
#else
  float rgZone = 0.0; rgInk = smoothstep( 0.09, 0.22, rgL ) * ( 1.0 - smoothstep( 0.15, 0.5, rgS.g ) ) * step( vKind.x, 0.5 );
#endif
  rgM.b *= 1.0 - rgInk; float rgA = step( 0.5, vKind.x ) * rgM.b, rgB = rgM.b - rgA;
  // a second, paler paint of the stock look (cheek pad, handguard) comes out a shade lighter than the body, not white
  float rgR = rgL / rgMean; rgR = min( rgR / ( 1.0 + 0.55 * max( 0.0, rgR - 1.0 ) ), 1.45 - 0.40 * rgZone );
  vec3 rgOld = diffuseColor.rgb; diffuseColor.rgb = mix( rgOld, vec3( max( rgR, 0.25 ) ), step( 0.02, rgM.b ) );
  ` + FINISH_MAIN.replace('float vmB = vSurf.z, vmA = vSurf.w;', 'float vmB = rgB, vmA = rgA;').replace('if ( vTone.w > 0.02', 'if ( ( uStyle > 0.5 && uStyle < 2.5 ) || ( uStyle > 4.5 && uStyle < 5.5 ) || ( uStyle > 10.5 && uStyle < 11.5 ) ) { vmBody = mix( vmBody, uBody, rgZone ); vmGlow *= 1.0 - rgZone; }      // lettering stands on a plain field\n  if ( false').replace(/vTone\.w/g, '0.0') + `
  rgOld *= rgDim * ( 1.0 - 0.92 * rgInk * smoothstep( 0.20, 0.29, dot( uBody, vec3( 0.3333 ) ) ) );
  diffuseColor.rgb = mix( rgOld, diffuseColor.rgb, smoothstep( 0.0, 0.6, rgM.b ) );
  rgCanWear = step( - 0.5, uBare ); rgInk *= 0.5;
} else {
#ifdef REAL_MARKS
  // the marks of the stock look were stamped and filled with paint long ago: grey by now, and rubbed thin
  rgInk = smoothstep( 0.80, 0.90, rgM.b ) * smoothstep( uLum.x * 1.6 + 0.02, uLum.x * 2.4 + 0.10, dot( diffuseColor.rgb, vec3( 0.3333 ) ) );
  diffuseColor.rgb *= 1.0 - rgInk * ( 0.34 + 0.40 * smoothstep( 0.21, 0.36, rgD.b ) );
#endif
  diffuseColor.rgb *= rgDim;
}` + WEAR))
      // the gleam of a lamp does not know the rubbed patches: seen at a slant they stood on a flat as pale clouds. What is mirrored knows half of them (PLACE_LIGHT)
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\nmaterial.specularColor = mix( vec3( rgF0 ), diffuseColor.rgb, metalnessFactor ); material.specularRoughness = min( 1.0, material.specularRoughness / rgFine );')
      .replace('#include <lights_fragment_maps>', PLACE_LIGHT)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>' + LIGHTS);
  };
  return m;
}
/** Sight glass: clear to look through, a coating that mirrors the place in its own colour and more so at a slant, darker to its
 *  rim. Its light is added to the picture behind it and its shade taken from it, as a pane of glass does. */
function realGlass(set, env) {
  const m = new THREE.MeshStandardMaterial({ color: 0x0a1420, roughness: 0.02, metalness: 0, transparent: true, depthWrite: false, envMap: env, envMapIntensity: 1.6, side: THREE.DoubleSide });
  m.blending = THREE.CustomBlending; m.blendEquation = THREE.AddEquation; m.blendSrc = m.blendSrcAlpha = THREE.OneFactor; m.blendDst = m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  m.customProgramCacheKey = () => 'real6-glass';      // none of three.js's lights: what it shows is worked out below
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { uPart: set.part, uEnvRot: PLACE.rot, uEnvTint: PLACE.tint, uEnvHue: PLACE.hue, uFade: set.fade, uRoom: set.room });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute vec4 rim; varying vec2 vRim; varying vec3 vRad;' + PART_PARS).replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vmMove( normal, 0.0 );').replace('#include <begin_vertex>', 'vec3 transformed = vmMove( position, 1.0 ); vRim = rim.xy; vRad = normalMatrix * vmMove( vec3( rim.zw, 0.0 ), 0.0 );');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vRim; varying vec3 vRad; uniform mat3 uEnvRot; uniform vec3 uEnvTint; uniform float uEnvHue; uniform float uFade; uniform vec3 uRoom;')
      .replace('#include <lights_fragment_begin>', '').replace('#include <lights_fragment_maps>', '').replace('#include <lights_fragment_end>', '')
      .replace('gl_FragColor = vec4( outgoingLight, diffuseColor.a );', `vec3 gV = normalize( vViewPosition ), gN = normalize( normal + 0.32 * faceDirection * vRad );      // a lens bulges: each point of it mirrors another part of the place
  float gNv = saturate( dot( gN, gV ) ), gSlant = pow( 1.0 - gNv, 4.0 ), gEdge = smoothstep( 0.80, 1.0, vRim.x );
  float gThru = smoothstep( 0.70, 0.92, saturate( dot( normal, gV ) ) );
  // the coating sends one band of colours back, which wanders as the glass tilts: blue-green head-on, pale, then amber at a slant.
  // Behind the sight no colour is left of it towards the rim (the tube round the window stood there as a green ring); the middle keeps
  // its breath of blue, which sets the lit mark off
  float gGrey = gThru * smoothstep( 0.45, 0.72, vRim.x ); vec3 gCoat = 0.5 + ( 0.5 - 0.45 * gGrey ) * cos( 6.2832 * ( 0.50 + 0.62 * ( 1.0 - gNv ) + vec3( 0.0, 0.33, 0.67 ) ) );
  vec3 gDir = uEnvRot * reflect( - gV, gN );
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_CUBE_UV )
  vec3 gSee = min( bilinearCubeUV( envMap, gDir, 5.0 ) * envMapIntensity * uEnvTint, vec3( 1.5 ) );      // a window in it is bright, not a lamp of its own
#else
  vec3 gSee = mix( vec3( 0.05 ), vec3( 0.8, 0.84, 0.9 ), smoothstep( - 0.2, 0.5, gDir.y ) ) * uEnvTint;
#endif
  // of the colour of a lamp it takes the share the weapon round it takes
  float gLum = dot( gSee, vec3( 0.3333 ) ); gSee = mix( vec3( gLum ), gSee, uEnvHue );
  // looked through it is clear and a shade darker, with a breath of the coating's colour, and it darkens to the rim, where a
  // soft gleam of the place lies. From the side it mirrors the place in the coating's colours: a window brightly, a wall hardly
  float gLit = 0.30 + 0.70 * smoothstep( 0.35, 1.8, gLum );
  vec3 gBack = gSee * uRoom * ( mix( 0.030, 0.001, gThru ) + 0.50 * gSlant + ( mix( 0.075, 0.002, gThru ) * gLit + 0.018 * gEdge ) * gCoat );
  // two panes lie in the way of the eye: together they take a fifth of the light, so a white wall behind the lit mark is
  // never as white as the wall beside the sight. No dark ring stands inside the tube
  float gDark = 0.105 + 0.10 * gEdge * gEdge + 0.25 * gSlant;
  gl_FragColor = vec4( gBack + mix( vec3( 0.015, 0.025, 0.036 ), vec3( 0.020, 0.025, 0.031 ), gGrey ) * gDark * uRoom, gDark ) * uFade;`)
      // the grain and the black of the camera are on what is seen through the glass already: the glass adds neither a second time
      .replace('#include <tonemapping_fragment>', `#ifdef PT_FILM
  gl_FragColor.rgb = ptFilm( gl_FragColor.rgb, 0.0 );
#elif defined( TONE_MAPPING )
  gl_FragColor.rgb = toneMapping( gl_FragColor.rgb );
#endif`);
  };
  return m;
}
/** The grain once more, read the cheap way (the nearer copy only, no filter for slanted faces): on every point of a weapon the
 *  dear way costs a quarter of its drawing. */
function fineOf(tex) {
  if (!tex.fine) { const g = tex.grain.image, t = tex.fine = new THREE.DataTexture(g.data, g.width, g.height, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapNearestFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; }
  return tex.fine;
}
/** Materials and live values of a blaster drawn from its pack: gunLook's, with the two textured ones in it. bump: 0 flat, 1 with
 *  the bumps of its pictures and grain, wear and dust from near, 2 with the mirror picture mixed from two copies as well. */
export function realLook(w, tex, skin, room, env, bump) {
  const set = gunLook(tex, skin, room, env, !!bump, true); if (bump > 0) set.fine = fineOf(tex); set.pull = { value: 0 }; set.cellK = { value: 0 }; set.pullK = { value: 0 }; set.plain = { value: 1 }; set.grain = tex.grain; set.room = room;
  const P = pack(w), info = set.info = { ...P.look, pull: !!(P.def.hands && P.def.hands.pull) }; set.w = w;
  set.solid = realMaterial(set, room, packTex(w), { envMap: env }, false, bump, { ...info, pull: false }); set.hand = realMaterial(set, room, packTex('hands'), { envMap: env }, true, bump, { pull: info.pull });
  set.glass.dispose(); set.glass = realGlass(set, env); set.real = true; set.level = bump | 0; set.been = new Set([set.level]); set.tex = tex; return set;
}
/** The ladder has stepped (quality 0..2): a look made for another step takes this one's material. Without it a weapon carried
 *  through a step down kept the dear one it was made with. True if anything changed (the shader is then another one: stepReady says whether it is there). */
export function realLevel(set, level) {
  if (!set.real || set.level === level) return false;
  set.level = level; if (set.been) set.been.add(level); if (level > 0 && !set.fine && set.tex) set.fine = fineOf(set.tex);
  for (const [m, want] of [[set.solid, { REAL_BUMP: level > 0, REAL_MIX: level > 1 }], [set.hand, { REAL_BUMP: level > 0 }]]) {
    if (setDefines(m, want)) m.needsUpdate = true;
  }
  return true;
}

/** What the other steps of the ladder will ask of these looks: one entry for each shader, however many weapons share it, steps down
 *  first. steps: what R.quality may become here; now: what it is. spare: warm.js. */
export function stepLooks(looks, steps, now) {
  const out = [], has = new Set();
  if (steps.length > 1) for (const spare of [1, 2]) for (const level of steps) if (level !== now && (level > now ? 2 : 1) === spare) for (const look of looks) if (look.real) for (const hand of [false, true]) {
    const key = realKey(hand, level, look.info, !look.solid.envMap, 'REAL_LEFT' in look.solid.defines); if (!has.has(key)) { has.add(key); out.push({ key, look, hand, level, spare }); }
  }
  return out;
}
/** Are the shaders of this step there for this look: was it on that step before, or do they stand ready (standing: key -> stand-in)? */
export const stepReady = (look, level, standing) => look.been.has(level) || [false, true].every((hand) => { const m = standing.get(realKey(hand, level, look.info, !look.solid.envMap, 'REAL_LEFT' in look.solid.defines)); return !!m && m.userData.ready === true; });
/** The material of such an entry: the look's own, as it will be on that step. */
export function stepMaterial({ look, hand, level }) {
  if (level > 0 && !look.fine) look.fine = fineOf(look.tex);
  const m = realMaterial(look, look.room, packTex(hand ? 'hands' : look.w), { envMap: look.solid.envMap }, hand, level, hand ? { pull: look.info.pull } : { ...look.info, pull: false });
  if (!hand && 'REAL_LEFT' in look.solid.defines) setDefines(m, { REAL_LEFT: true }); return m;
}

/** A plain room to mirror: pale ceiling, two windows, a lamp. The engine's own surroundings are a yard at dusk, which
 *  turns black steel brown; over a camera picture the blaster should stand in a room. Made once, about 1 MB. */
let ROOM = null;
/** The phone took the 3D view away and gave it back: the map is gone with it and is made again when it is next asked for. */
export function forgetRoom() { ROOM = null; }
export function roomEnv(renderer) {
  if (ROOM) return ROOM;
  const es = new THREE.Scene(), tmp = [], M = (o) => { const m = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, ...o }); tmp.push(m); return m; };
  const geo = new THREE.SphereGeometry(20, 24, 16), n = geo.attributes.position.count, col = new Float32Array(n * 3); tmp.push(geo);
  for (let i = 0; i < n; i++) { const y = geo.attributes.position.getY(i) / 20, up = Math.max(0, y), dn = Math.max(0, -y), k = 0.17 + 0.55 * Math.pow(up, 1.1) - 0.13 * Math.pow(dn, 0.5); col[i * 3] = k * (1 - 0.02 * up + 0.05 * dn); col[i * 3 + 1] = k; col[i * 3 + 2] = k * (1 + 0.05 * up - 0.08 * dn); }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3)); es.add(new THREE.Mesh(geo, M({ vertexColors: true })));
  const card = (w, h, c, az, el) => { const g = new THREE.PlaneGeometry(w, h), m = new THREE.Mesh(g, M({ color: new THREE.Color(c[0], c[1], c[2]) })), a = az * Math.PI / 180, e = el * Math.PI / 180; tmp.push(g); m.position.set(Math.sin(a) * Math.cos(e) * 12, Math.sin(e) * 12, -Math.cos(a) * Math.cos(e) * 12); m.lookAt(0, 0, 0); es.add(m); };
  card(7, 8, [5.2, 5.6, 6.2], -62, 20); card(5, 8, [4.0, 4.3, 4.8], 150, 24); card(4, 4, [6.5, 5.9, 5.0], 40, 66); card(9, 2.2, [0.05, 0.05, 0.05], 85, 4); card(7, 1.6, [0.07, 0.07, 0.07], -130, -2);
  try { ROOM = reflect(renderer, es, 0.02, 0.1, 60).texture; } catch (e) { ROOM = null; }
  for (const o of tmp) o.dispose();
  return ROOM;
}
