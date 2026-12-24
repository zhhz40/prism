// Prism Tag v2 - a blaster and its hands from the packs (SPEC 14.11): puts the unpacked meshes into the same shape the
// built models have (names of the moving parts, one geometry per kind of surface, the def with its anchors), so every
// move, reload, switch and finish of viewmodel.js works on them; and the materials they are drawn with. Two textured
// materials, one for the blaster, one for the gloves and sleeves; glass and light are those of gunskin.js.
import { anchor, reloadHands, OPEN_R, MAX_PARTS } from './gunkit.js';
import { handRig, handBones, handSkin, moved } from './handpose.js';
import { pack, packTex, openBytes } from './gunpack.js';
import { reflect } from './reflect.js';
import { FINISH_PARS, FINISH_MAIN, PART_PARS, VM_TIME, REAL_ENV, gunLook } from './gunskin.js';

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
  for (const p of panes) { const b = pos.length / 3; for (const q of p.pts) { pos.push(q[0], q[1], -p.u); nrm.push(0, 0, 1); } for (let i = 1; i < p.pts.length - 1; i++) ix.push(b, b + i, b + i + 1); }
  const g = new THREE.BufferGeometry(), n = pos.length / 3, part = new Uint8Array(n * 4); for (let i = 0; i < n; i++) part[i * 4] = at;
  put(g, 'position', new Float32Array(pos), 3); put(g, 'normal', new Float32Array(nrm), 3); put(g, 'part', part, 4); g.setIndex(ix); g.computeBoundingSphere(); return g;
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
const LIGHTS = `
#ifdef REAL_PLAIN
// no picture of the surroundings on this phone: a bright ceiling, a dim floor, softer the rougher the surface
{ vec3 rr = reflect( -normalize( vViewPosition ), normal ); float sf = 0.10 + 0.75 * roughnessFactor, up = smoothstep( -sf, sf + 0.15, rr.y + 0.25 * rr.x );
  float fr = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 5.0 ) * ( 1.0 - roughnessFactor );
  reflectedLight.indirectSpecular += ( material.specularColor + fr * 0.5 ) * mix( vec3( 0.07, 0.065, 0.06 ), vec3( 0.95, 0.98, 1.05 ), up ) * uPlain; }
#endif
reflectedLight.indirectDiffuse *= rgAo; reflectedLight.indirectSpecular *= mix( 1.0, rgAo, 0.85 ); reflectedLight.directDiffuse *= 0.45 + 0.55 * rgAo; reflectedLight.directSpecular *= 0.25 + 0.75 * rgAo;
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
export function markLeft(look) { const m = look.solid; if (!m || !m.defines || m.defines.REAL_LEFT || !m.userData.marks) return; m.defines.REAL_LEFT = 1; m.needsUpdate = true; }
/** The sleeve goes with the forearm, the glove with the hand, the cuff between them with both. */
const HAND_MOVE = `
vec3 rgMove( vec3 p, float w ) { vec3 a = vmMove( p, w ); if ( part.z < 0.5 ) return a; int i = int( part.w + 0.5 ) * 3; vec4 h = vec4( p, w ); return mix( a, vec3( dot( uPart[ i ], h ), dot( uPart[ i + 1 ], h ), dot( uPart[ i + 2 ], h ) ), part.z / 255.0 ); }
`;
function realMaterial(set, room, tex, opts, hand, bump, info) {
  const plain = !opts.envMap, m = new THREE.MeshStandardMaterial({ map: tex.col, roughness: 1, metalness: 1, envMapIntensity: REAL_ENV, ...opts });
  m.extensions = { derivatives: true }; m.defines = { ...m.defines, ...(hand ? { REAL_HAND: 1 } : {}), ...(bump ? { REAL_BUMP: 1 } : {}), ...(info.pull ? { REAL_PULL: 1 } : {}), ...(info.mask === 2 ? { REAL_MARKS: 1 } : {}) };
  const lum = info.lum || [PAINT, SECOND], flip = hand ? [] : info.flip || []; m.userData.marks = flip.length;
  if (plain) m.defines.REAL_PLAIN = 1;
  m.customProgramCacheKey = () => 'real3' + (hand ? 'h' : 'w') + (bump ? 'b' : '') + (m.defines.REAL_PLAIN ? 'p' : '') + (info.pull ? 'c' : '') + (info.mask === 2 ? 'm' : '') + (m.defines.REAL_LEFT ? 'l' + flip.length : '');
  const move = hand ? 'rgMove' : 'vmMove';
  m.onBeforeCompile = (sh) => {
    const s = set.skin; Object.assign(sh.uniforms, { uBody: s.uBody, uAccent: s.uAccent, uAlt: s.uAlt, uInk: s.uInk, uStyle: s.uStyle, uBare: s.uBare, uStock: s.uStock, uTime: VM_TIME, uRoom: room, uPart: set.part, uOpen: set.open, uPull: set.pull, uCellK: set.cellK, uPullK: set.pullK, uLum: { value: new THREE.Vector2(lum[0], lum[1]) }, uSpan: set.span, uGauge: set.gauge, uGlow: set.glow, uLamp: set.lamp, tOrm: { value: tex.orm }, tNrm: { value: tex.nrm }, uPlain: set.plain });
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
      .replace('#include <map_fragment>', (m.defines.REAL_LEFT ? 'vec4 rgS = rgTex( tOrm ); vec4 rgM = rgTex( tNrm );' : '#include <map_fragment>\nvec4 rgS = texture2D( tOrm, vUv ); vec4 rgM = texture2D( tNrm, vUv );') + ' float rgAo = rgS.b * ( 1.0 - 0.80 * vKind.y ); diffuseColor.rgb *= 1.0 - 0.30 * vKind.y;')
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp( rgS.r, 0.05, 1.0 );').replace('#include <metalnessmap_fragment>', 'float metalnessFactor = rgS.g;')
      .replace('#include <normal_fragment_maps>', `#ifdef REAL_BUMP
vec2 rgXy = rgM.xy * 2.0 - 1.0; normal = normalize( normalize( vTan ) * rgXy.x + normalize( vBit ) * rgXy.y + normal * sqrt( max( 0.05, 1.0 - dot( rgXy, rgXy ) ) ) );
#endif`)
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>' + (hand ? `
{ float fz = pow( 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) ), 3.0 ) * rgM.b; diffuseColor.rgb *= 1.0 + 1.3 * fz; }` : `
if ( vKind.x > 1.5 ) totalEmissiveRadiance += diffuseColor.rgb * 1.6;
else if ( uStock < 0.5 ) {                                    // another finish: the paint is swapped, what lies on it stays
  float rgL = dot( diffuseColor.rgb, vec3( 0.3333 ) ), rgMean = mix( uLum.x, uLum.y, step( 0.5, vKind.x ) );
#ifdef REAL_MARKS
  // the mask says where a mark is printed (above 0.75), the picture says which specks of it are ink
  float rgZone = smoothstep( 0.80, 0.90, rgM.b ), rgInk = rgZone * smoothstep( rgMean * 1.30 + 0.004, rgMean * 1.60 + 0.045, rgL ); rgM.b = min( 1.0, rgM.b * 1.3334 );
#else
  float rgInk = smoothstep( 0.09, 0.22, rgL ) * ( 1.0 - smoothstep( 0.15, 0.5, rgS.g ) ) * step( vKind.x, 0.5 ), rgZone = 0.0;
#endif
  rgM.b *= 1.0 - rgInk; float rgA = step( 0.5, vKind.x ) * rgM.b, rgB = rgM.b - rgA;
  // a second, paler paint of the stock look (cheek pad, handguard) comes out a shade lighter than the body, not white
  float rgR = rgL / rgMean; rgR = min( rgR / ( 1.0 + 0.55 * max( 0.0, rgR - 1.0 ) ), 1.45 - 0.40 * rgZone );
  vec3 rgOld = diffuseColor.rgb; diffuseColor.rgb = mix( rgOld, vec3( max( rgR, 0.25 ) ), step( 0.02, rgM.b ) );
  ` + FINISH_MAIN.replace('float vmB = vSurf.z, vmA = vSurf.w;', 'float vmB = rgB, vmA = rgA;').replace('vTone.w > 0.02', 'false').replace(/vTone\.w/g, '0.0').replace('// handling:', 'if ( ( uStyle > 0.5 && uStyle < 2.5 ) || ( uStyle > 4.5 && uStyle < 5.5 ) || ( uStyle > 10.5 && uStyle < 11.5 ) ) { vmBody = mix( vmBody, uBody, rgZone ); vmGlow *= 1.0 - rgZone; }      // lettering stands on a plain field\n  // handling:') + `
  rgOld *= 1.0 - 0.92 * rgInk * smoothstep( 0.20, 0.29, dot( uBody, vec3( 0.3333 ) ) );
  diffuseColor.rgb = mix( rgOld, diffuseColor.rgb, smoothstep( 0.0, 0.6, rgM.b ) );
}`))
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>' + LIGHTS);
  };
  return m;
}
/** Materials and live values of a blaster drawn from its pack: gunLook's, with the two textured ones in it. */
export function realLook(w, tex, skin, room, env, bump) {
  const set = gunLook(tex, skin, room, env, bump, true); set.pull = { value: 0 }; set.cellK = { value: 0 }; set.pullK = { value: 0 }; set.plain = { value: 1 };
  const P = pack(w), info = { ...P.look, pull: !!(P.def.hands && P.def.hands.pull) };
  set.solid = realMaterial(set, room, packTex(w), { envMap: env }, false, bump, { ...info, pull: false }); set.hand = realMaterial(set, room, packTex('hands'), { envMap: env }, true, bump, { pull: info.pull });
  set.glass.color.setHex(0x0a1420); set.glass.roughness = 0.02; set.real = true; return set;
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
