// Prism Tag v2 — shadows on the real floor, and on the range where the shadow map is off. The camera shows the floor, so
// nothing is drawn there but the darkening. One quad a figure lies on the floor where its shadow falls, and the shader
// works the shadow out from the figure's own joints (head, chest, hips, both feet, the muzzle), so it kneels, runs and
// falls with it. Three layers, as on a real floor:
//   the cast shadow: each limb as a rod seen from the key light, sharp at the foot and softer the higher the part is;
//     as dark as the key's share of the floor's light (hard and dark in the sun, hardly there under a grey sky)
//   the shade of the body: a wide soft pool for the light from all round that the body keeps off
//   contact: a tight dark shade under each sole, a few centimetres soft, which lets go as the foot lifts
// The same on every tier: the shadow map (best tier) only shades the figures themselves over the camera picture.
/** Is anything drawn that throws a shadow? o: the scene, or a part of it. */
export function throwsShadow(o) {
  if (!o.visible) return false; if (o.isMesh && o.castShadow && !(o.isInstancedMesh && !o.count)) return true;
  for (const c of o.children) if (throwsShadow(c)) return true;
  return false;
}
/** In a real room most of the time nobody near the player throws a shadow. Then the shadow map is emptied once and left alone:
 *  the picture is the same, the phone stays cooler (SPEC 14.13). */
export function makeShadowRest(renderer) {
  let empty = false;
  return {
    /** Something else was drawn with this lamp, or the shadows were switched: the map is drawn again. */
    wake(on) { empty = false; renderer.shadowMap.autoUpdate = !!on; },
    /** Once a frame before it is drawn. on: shadows are on; real: in the real world (the range has its fixed shade in the map). Returns true when there is no shadow to look for. */
    frame(scene, on, real) { const none = on && real && !throwsShadow(scene); renderer.shadowMap.autoUpdate = !!on && !(none && empty); empty = none; return none; },
  };
}

// The soft shadows. What the quad must hold: the wide pool ends WIDE m from the body; the rods' radii (head, chest, hips, feet, muzzle)
// and how far above its joint a rod starts or ends.
const WIDE = 0.75, RAD = [0.105, 0.17, 0.17, 0.075, 0.075, 0.05], UP = [0.05, 0.12, 0, 0, 0, 0];
const SVS = `
attribute vec4 iAt, iBox, iA, iB, iC, iD, iE, iF;        // x, z, cast, size; the quad (along the shadow from..to, across from..to); head, chest, hips, left foot, right foot, muzzle (xyz from x, z)
uniform vec2 uDir;
varying vec2 vQ; varying vec4 vK, vA, vB, vC, vD, vE, vF;
void main() {
  vec2 d = uDir, n = vec2(-d.y, d.x), p = d * mix(iBox.x, iBox.y, position.y) + n * mix(iBox.z, iBox.w, position.x + 0.5);
  vQ = p; vK = iAt; vA = iA; vB = iB; vC = iC; vD = iD; vE = iE; vF = iF;
  vec4 mv = modelViewMatrix * vec4(iAt.x + p.x, 0.012, iAt.y + p.y, 1.0); mv.xyz *= 0.9988;
  gl_Position = projectionMatrix * mv;
}`;
const SFS = `
uniform vec2 uDir; uniform vec3 uCol; uniform float uCot, uSoft, uPool, uTouch;
varying vec2 vQ; varying vec4 vK, vA, vB, vC, vD, vE, vF;
float gone = 1.0;                                        // share of the key's light that still gets through
/** A rod from a to b (metres from the figure, y up), radius r. */
void rod(vec3 a, vec3 b, float r) {
  vec2 p0 = a.xz + uDir * a.y * uCot, e = b.xz + uDir * b.y * uCot - p0;
  float t = clamp(dot(vQ - p0, e) / max(dot(e, e), 1e-4), 0.0, 1.0), h = max(0.0, mix(a.y, b.y, t)), blur = 0.012 + uSoft * h, d = distance(vQ, p0 + e * t);
  gone *= 1.0 - smoothstep(r + blur, max(0.0, r - blur), d) * min(1.0, 1.15 * r / blur);
}
/** The shade right under a sole at f (xyz), the foot pointing along to: 1 on the floor, gone when it is lifted. */
float sole(vec3 f, vec2 to, float s) {
  vec2 q = vQ - f.xz - to * 0.05 * s - uDir * 0.012, o = vec2(abs(dot(q, to)) - 0.125 * s, abs(dot(q, vec2(-to.y, to.x))) - 0.036 * s);
  float d = length(max(o, 0.0)) + min(max(o.x, o.y), 0.0) - 0.03 * s, up = clamp(f.y / (0.2 * s), 0.0, 1.0);
  return (1.0 - smoothstep(-0.015, 0.05 + 0.12 * up, d)) * (1.0 - up) * (1.0 - up);
}
void main() {
  float s = vK.w; vec2 to = vec2(vA.w, vB.w);
  vec3 neck = vB.xyz + (vB.xyz - vC.xyz) * 0.3;
  rod(vD.xyz, vC.xyz, 0.075 * s); rod(vE.xyz, vC.xyz, 0.075 * s);
  rod(vC.xyz, neck, 0.17 * s);
  rod(vB.xyz + vec3(0.0, 0.12 * s, 0.0), vF.xyz, 0.05 * s);
  rod(vA.xyz - vec3(0.0, 0.04 * s, 0.0), vA.xyz + vec3(0.0, 0.05 * s, 0.0), 0.105 * s);
  vec2 e = vB.xz - vC.xz, q = vQ - vC.xz; float low = 1.0 - clamp(vC.y / (0.95 * s), 0.0, 1.0);
  float pd = distance(q, e * clamp(dot(q, e) / max(dot(e, e), 1e-4), 0.0, 1.0)) / s, wide = max(0.0, 1.0 - pd * pd / ${(WIDE * WIDE).toFixed(4)}), pool = uPool * ((0.9 + 0.7 * low) * exp(-pd * pd / (0.07 + 0.05 * low)) + 0.45 * wide * wide);      // tight under the body, and a wide soft one that ends where the quad does
  float touch = uTouch * vC.w * max(sole(vD.xyz, to, s), sole(vE.xyz, to, s));
  float a = 1.0 - (1.0 - (1.0 - gone) * vK.z) * (1.0 - min(0.6, pool) * vD.w) * (1.0 - touch);
  if (a < 0.004) discard;
  gl_FragColor = vec4(uCol * a, a);
}`;
const FIGS = 14, D2R = Math.PI / 180;
/** The key's share of the light that falls on a floor (share: of all light, roomlight.js; sin: how high the key stands), as the darkening a screen needs (display values, not light). */
export function castDark(share, sin) { const k = 4 * share * sin, lit = k / (k + (1 - share) + 1e-6); return Math.min(0.74, 1 - Math.pow(Math.max(0, 1 - lit), 1 / 2.2)); }
export function makeSoftShadows(T) {
  const geo = new T.InstancedBufferGeometry(); geo.setAttribute('position', new T.Float32BufferAttribute([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0], 3)); geo.setIndex([0, 1, 2, 0, 2, 3]);
  const names = ['iAt', 'iBox', 'iA', 'iB', 'iC', 'iD', 'iE', 'iF'], att = names.map((n) => { const a = new T.InstancedBufferAttribute(new Float32Array(FIGS * 4), 4); a.setUsage(T.DynamicDrawUsage); geo.setAttribute(n, a); return a; });
  geo.instanceCount = 0;
  const u = { uDir: { value: new T.Vector2(1, 0) }, uCot: { value: 0.6 }, uSoft: { value: 0.1 }, uPool: { value: 0.2 }, uTouch: { value: 0.6 }, uCol: { value: new T.Vector3(0.012, 0.011, 0.014) } };
  const mat = new T.ShaderMaterial({ uniforms: u, vertexShader: SVS, fragmentShader: SFS, transparent: true, depthWrite: false, side: T.DoubleSide, fog: false, toneMapped: false, blending: T.CustomBlending, blendSrc: T.OneFactor, blendDst: T.OneMinusSrcAlphaFactor, blendSrcAlpha: T.OneFactor, blendDstAlpha: T.OneMinusSrcAlphaFactor });
  const mesh = new T.Mesh(geo, mat); mesh.name = 'soft-shadows'; mesh.frustumCulled = false; mesh.matrixAutoUpdate = false; mesh.renderOrder = -39; mesh.visible = false;
  let n = 0, R = null, ctx = null, dark = 0, men = null, cot = 1, dx = 1, dz = 0, soft = 0.1, a0 = 0, a1 = 0, n0 = 0, n1 = 0; const [AT, BOX, A, B, C, D, E, F] = att.map((a) => a.array), P = new Float32Array(18);
  const reach = (al, ac, r) => { if (al - r < a0) a0 = al - r; if (al + r > a1) a1 = al + r; if (ac - r < n0) n0 = ac - r; if (ac + r > n1) n1 = ac + r; };
  const one = (p) => {
    if (n >= FIGS || p.isMe || p.perk || p.alive === false || p.outside || (R.isAR && !(p.bot > 0))) return;      // a real person throws a real shadow
    const x = p.rx !== undefined ? p.rx : p.x, z = p.rz !== undefined ? p.rz : p.z, c = R.camera.position, d = Math.sqrt((x - c.x) * (x - c.x) + (z - c.z) * (z - c.z)); if (!(d < 30)) return;
    let k = dark * (1 - Math.max(0, d - 18) / 12);
    if (!R.isAR) { const Y = ctx.mods.Arena3D; k *= Y && Y.sunAt ? Y.sunAt(x, z, 0.05) : 1; if (k < 0.02) return; }
    const yw = (p.ryaw !== undefined ? p.ryaw : p.yaw || 0) * D2R, g = p.boss ? 1.3 : 1, fx = Math.sin(yw), fz = -Math.cos(yw), a = men && men.figure ? men.figure(p.id) : null, t = a && a.pt;
    let feet = 1, pool = 1;
    const ax = a && a.x !== undefined ? a.x : x, az = a && a.z !== undefined ? a.z : z;
    if (t && a.kind === 4 && t[7] > 0.05 && Math.abs(t[18] - ax) + Math.abs(t[20] - az) < 1.6 * g && Math.abs(ax - x) + Math.abs(az - z) < 3) {      // a soldier: the joints it is drawn with (actors.js: head, muzzle, chest, .., feet, hips); not old ones of somebody who is not drawn
      for (let i = 0, o = 0; i < 6; i++, o += 3) { const q = [0, 6, 18, 12, 15, 3][i]; P[o] = t[q] - ax; P[o + 1] = t[q + 1]; P[o + 2] = t[q + 2] - az; }
      AT[n * 4] = ax; AT[n * 4 + 1] = az; pool = Math.min(1, (1 - Math.max(0, d - 18) / 12) * (a.state === 0 || a.state === undefined ? 1 : 0.8));
    } else {                                                           // anything else: it stands or hovers where it is said to be
      const up = t && a.kind !== 4 ? Math.max(0, t[7] - 1.1) : 0, st = p.speed > 0.6 ? 0.24 * Math.sin((x + z) * 3.6) : 0.05, sx = -fz, sz = fx;
      P.set([fx * 0.02, 1.66 * g + up, fz * 0.02, 0, 1.3 * g + up, 0, 0, 0.92 * g + up, 0, -sx * 0.13 + fx * st, 0.03 + up, -sz * 0.13 + fz * st, sx * 0.13 - fx * st, 0.03 + up, sz * 0.13 - fz * st, fx * 0.62, 1.32 * g + up, fz * 0.62]);
      AT[n * 4] = x; AT[n * 4 + 1] = z; if (up > 0.05) { feet = 0; pool = 0.5; }
    }
    // the quad: round what the shadow can reach and no wider, for every pixel of it is worked out. Each joint's shadow as wide as its
    // rod and the blur up there (the neck is a little past the chest); the pool under hips and chest; the soles
    a0 = n0 = 1e9; a1 = n1 = -1e9;
    for (let j = 0, o = 0; j < 6; j++, o += 3) {
      const h = Math.max(0, P[o + 1]), al = P[o] * dx + P[o + 2] * dz, ac = -P[o] * dz + P[o + 2] * dx, top = h + UP[j] * g, r = RAD[j] * g + 0.025 + soft * top;
      reach(al + h * cot, ac, r); if (UP[j]) reach(al + top * cot, ac, r);
      if (j === 1 || j === 2) reach(al, ac, WIDE * g); else if (j === 3 || j === 4) reach(al, ac, 0.4 * g);
    }
    { const x1 = P[3] + (P[3] - P[6]) * 0.3, y1 = Math.max(0, P[4] + (P[4] - P[7]) * 0.3), z1 = P[5] + (P[5] - P[8]) * 0.3; reach(x1 * dx + z1 * dz + y1 * cot, -x1 * dz + z1 * dx, RAD[1] * g + 0.025 + soft * y1); }
    const i = n++ * 4; if (men && men.floorShade) men.floorShade(p.id, 1 - Math.max(0, d - 18) / 12);      // the shade under this one is drawn here: the figure's own blob draws only what is left
    AT[i + 2] = k; AT[i + 3] = g; BOX[i] = a0; BOX[i + 1] = a1; BOX[i + 2] = n0; BOX[i + 3] = n1;
    A[i] = P[0]; A[i + 1] = P[1]; A[i + 2] = P[2]; A[i + 3] = fx; B[i] = P[3]; B[i + 1] = P[4]; B[i + 2] = P[5]; B[i + 3] = fz; C[i] = P[6]; C[i + 1] = P[7]; C[i + 2] = P[8]; C[i + 3] = feet;
    D[i] = P[9]; D[i + 1] = P[10]; D[i + 2] = P[11]; D[i + 3] = pool; E[i] = P[12]; E[i + 1] = P[13]; E[i + 2] = P[14]; E[i + 3] = 0; F[i] = P[15]; F[i + 1] = P[16]; F[i + 2] = P[17]; F[i + 3] = 0;
  };
  return {
    mesh,
    /** key: unit, towards the key light. light: the light of the place (engine.js: share, soft, fill), or nothing. */
    update(Rin, ctxIn, key, level, light) {
      R = Rin; ctx = ctxIn; n = 0;
      if ((R.isAR || R.quality < 2) && ctx.G.phase !== 'home') {
        const h = Math.sqrt(key[0] * key[0] + key[2] * key[2]) || 1e-3, ar = R.isAR, A3 = ctx.mods && ctx.mods.Actors, lv = Math.min(1.4, level);
        dx = -key[0] / h; dz = -key[2] / h; cot = Math.min(3, h / Math.max(0.05, key[1])); u.uDir.value.set(dx, dz); u.uCot.value = cot;
        soft = u.uSoft.value = ar ? (light ? light.soft : 0.12) : 0.02; dark = ar ? (light ? Math.min(0.74, 1.3 * castDark(light.share, key[1])) : 0.48 + 0.16 * lv) * (0.9 + 0.1 * lv) : 0.62;      // a touch darker than the sum says: a shadow one cannot see holds nobody on the floor
        u.uPool.value = ar ? 0.44 - 0.14 * dark : 0.16; u.uTouch.value = ar ? 0.88 : 0.55;      // all the shade under a figure is drawn here (the figures' own blobs are gone where this runs)
        const f = light ? light.fill : null, c = 0.02 * (ar ? lv : 0.6); if (f) u.uCol.value.set(c * f[0] * 0.95, c * f[1] * 0.95, c * f[2] * 1.1); else u.uCol.value.set(0.012, 0.011, 0.014);
        men = A3 || null;
        ctx.G.players.forEach(one);
      }
      geo.instanceCount = n; const on = n > 0; if (mesh.visible !== on) mesh.visible = on; if (on) for (const a of att) a.needsUpdate = true;
    },
  };
}
