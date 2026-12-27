// Prism Tag v2 — gameplay props (SPEC 6.11): turrets, supply drops, the zone, thrown gadgets, rockets,
// airstrikes and my gadget aim marker. Reads G.ents and the bus; never writes game state.
//
// Everything is drawn in immediate mode through a few instanced batches that are refilled every frame:
//   solids    one InstancedMesh per part, one shared PBR material (per-instance tint, light level, dissolve)
//   sprites   camera-facing quads and axial beams (icons, signal smoke, sparks, tracers)
//   decals    procedural ground markings (painted zone ring, pick-up ring, strike marking, aim ring, blob shadows)
// A busy scene costs about a dozen draw calls; no objects, arrays or vectors are created after init.
import { GADGETS, GADGET_IDS, MODES, TEAM, HOSTILE, FRIENDLY } from '../core/const.js';
import { isFoe } from '../core/state.js';
import { DEG, clamp, lerp, angDiff, bearing, makeRng, LONGEST } from '../core/util.js';
import { CALM, calmer } from '../core/calm.js';
import { makePhysics, planThrow, sampleThrow, PLAN_N, NADE_S, NADE_R } from './physics.js';

const EMPTY = [], TAU = Math.PI * 2;
const sat = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
const smooth = (x) => x * x * (3 - 2 * x);
const backOut = (x) => { const y = x - 1; return 1 + 2.70158 * y * y * y + 1.70158 * y * y; };

// ---------- tuning ----------
const TURRET_HP = GADGETS.turret.hp;
const TS = 1.3;                                           // head and yoke scale, baked into the geometry
const TZ = 1.25;                                          // whole turret, applied per instance: guns at about 0.95 m, a sentry and not a toy
const LEG_L = 0.5, LEG_R0 = 0.095 * TS, PAD_H = 0.014, A_OPEN = 36 * DEG, A_FOLD = 86 * DEG, TRUN = 0.33 * TS;
const LEG_AZ = [60 * DEG, 180 * DEG, 300 * DEG];
const FOLD_PITCH = -38 * DEG, MANTLET_Z = -0.262 * TS, MUZZLE_Z = -0.575 * TS, BARREL_X = 0.054 * TS, BARREL_Y = -0.008 * TS;
const EYE_P = [0, 0.124 * TS, -0.137 * TS], MAST_P = [-0.078 * TS, 0.335 * TS, 0.15 * TS];
const HEAD_Y = (LEG_L * Math.sin(A_OPEN) + PAD_H + TRUN) * TZ;   // trunnion height of a standing turret (about 0.92 m)
const ROCKET_S = 1.35, HAND_S = NADE_S, HAND_R = NADE_R, POSTS = 8;
const DROP_H = 35, CHUTE_Y = 0.52, CHUTE_PIVOT = 3.7, PICK_R = 2;
const STRIKE_TAIL = GADGETS.strike.spreadT + 0.7;
const SPOT_COST = Math.min(...GADGET_IDS.map((id) => GADGETS[id]).filter((g) => g.aim === 'spot').map((g) => g.cost));
const DEPLOY = 0, LIVE = 1, DYING = 2, EXPIRING = 3;          // turret states
const FALL = 0, GROUND = 1, PICKED = 2;                        // drop states
const CELL = { glow: 0, nade: 1, smoke: 2, beam: 3, energy: 4, health: 5, overcharge: 6, muzzle: 7 };
const DEC = { shadow: 0, zone: 1, supply: 2, landing: 3, strike: 4, aim: 5, shock: 6, tag: 7 };
const KIND = { energy: 0x86a9bf, health: 0x6fa362, overcharge: 0xcf9a3c };      // paint and signal smoke, not light
const SIGNAL = { energy: 2, health: 3, overcharge: 4 };
const C = { white: TEAM[0].int, hazard: 0xe0b23a, danger: HOSTILE.int, warn: 0xffc9bd, paint: 0xe9e5d8, hot: 0xffd9a6, fire: 0xffa75e, red: 0xb8402f, smoke: 0x8d8f96, soot: 0x4a4947, black: 0x000000 };
// Paint (sRGB). Mid values on purpose: the yard is dark and these must separate from wet asphalt.
const PAL = { armour: 0x7d806c, armour2: 0x55594b, gun: 0x6f7278, steel: 0xd4d7da, rubber: 0x26282a, crate: 0x5a604d, lid: 0x676d59, med: 0xa89c80, medlid: 0xb4a88b, plate: 0xe6e3d8, green: 0x3f8a4a, strap: 0xc9a55c, canopy: 0xeeeadd, nade: 0x57633f, alu: 0xb9bdc2, rocket: 0x5d664f, nose: 0xd7dacd, dark: 0x16181a, black: 0x050505 };

let G = null, R = null, View = null, root = null, ready = false;
let T = 0, warm = 3, stamp = 0, quality = 1, softShadow = 0.55;
let calm = false, dim = 1, wide = 1;                        // calm light (core/calm.js): what is left of the brightness and the width of a flash
const cam = { x: 0, y: 1.6, z: 0 };

// ---------- small helpers ----------
const seed = new Uint32Array([0x2f6e2b1]);                  // typed: the state never becomes a boxed number
const rnd = () => { seed[0] = Math.imul(seed[0], 1664525) + 1013904223; return seed[0] / 4294967296; };
const rr = (a, b) => a + (b - a) * rnd();
const len2 = (x, z) => Math.sqrt(x * x + z * z);
const len3 = (x, y, z) => Math.sqrt(x * x + y * y + z * z);

const colours = new Map();
/** Cached colour: display-space r,g,b (sprites, decals) and linear lr,lg,lb (lit materials). */
function rgb(int) {
  let c = colours.get(int);
  if (!c) {
    c = { r: ((int >> 16) & 255) / 255, g: ((int >> 8) & 255) / 255, b: (int & 255) / 255, lr: 0, lg: 0, lb: 0 };
    c.lr = Math.pow(c.r, 2.2); c.lg = Math.pow(c.g, 2.2); c.lb = Math.pow(c.b, 2.2);
    colours.set(int, c);
  }
  return c;
}
/** Colour of something owned by a player, as I see it (SPEC 2): team colours in team modes, else friend / hostile. */
function sideColour(ownerId, team) {
  const mode = MODES[G.set && G.set.mode], owner = G.players.get(ownerId), t = owner ? owner.team : team;
  if (mode && mode.teams && (t === 1 || t === 2)) return TEAM[t].int;
  if (ownerId === G.meId) return FRIENDLY.int;
  const mine = G.players.get(G.meId);
  return mine && owner && !isFoe(mine, owner) ? FRIENDLY.int : HOSTILE.int;
}
/** Is an explosive thrown by this player a danger to me? (my own: yes, half damage; team mates: no) */
function threat(byId) {
  if (byId == null || byId === G.meId) return true;
  const mine = G.players.get(G.meId), by = G.players.get(byId);
  return !mine || !by || isFoe(mine, by);
}
const _pt = { x: 0, y: 0, z: 0 };
/** Read a position from an event: [x,y,z], [x,z] or {x,y,z}. Result in _pt. */
function readPoint(p) {
  if (!p) return false;
  if (Array.isArray(p)) { if (p.length < 2) return false; _pt.x = +p[0] || 0; _pt.y = p.length > 2 ? +p[1] || 0 : 0; _pt.z = +p[p.length > 2 ? 2 : 1] || 0; return true; }
  if (typeof p === 'object' && 'x' in p && 'z' in p) { _pt.x = +p.x || 0; _pt.y = +p.y || 0; _pt.z = +p.z || 0; return true; }
  return false;
}

// ============================================================ textures
function mkCanvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

/** 4x2 material atlas, 256 px cells: 0 worn paint, 1 gunmetal, 2 rubber/polymer, 3 ripstop fabric, 4 hazard stripes,
 *  5 stencilled panel, 6 LED lens, 7 bright steel. Second canvas: R = bare-metal wear mask, G = roughness, B = metalness. */
function paintSolidAtlas() {
  const S = 256, ca = mkCanvas(S * 4, S * 2), cr = mkCanvas(S * 4, S * 2), A = ca.getContext('2d'), M = cr.getContext('2d');
  const rng = makeRng(4242), rn = (a, b) => a + (b - a) * rng();
  const rm = (wear, rough, metal) => 'rgb(' + Math.round(wear * 255) + ',' + Math.round(rough * 255) + ',' + Math.round(metal * 255) + ')';
  const cell = (i, albedo, rough, metal, fn) => {
    for (const c of [A, M]) { c.save(); c.beginPath(); c.rect((i % 4) * S, (i >> 2) * S, S, S); c.clip(); c.translate((i % 4) * S, (i >> 2) * S); }
    A.fillStyle = albedo; A.fillRect(0, 0, S, S); M.fillStyle = rm(0, rough, metal); M.fillRect(0, 0, S, S);
    fn(); A.restore(); M.restore();
  };
  const blotch = (n, amt) => {
    for (let i = 0; i < n; i++) {
      const x = rn(0, S), y = rn(0, S), r = rn(12, 52), v = rng() < 0.5 ? 0 : 255, g = A.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, 'rgba(' + v + ',' + v + ',' + v + ',' + amt + ')'); g.addColorStop(1, 'rgba(' + v + ',' + v + ',' + v + ',0)');
      A.fillStyle = g; A.fillRect(x - r, y - r, r * 2, r * 2);
    }
  };
  const grain = (n, amt) => { for (let i = 0; i < n; i++) { A.fillStyle = 'rgba(' + (rng() < 0.5 ? '0,0,0,' : '255,255,255,') + amt + ')'; A.fillRect(rn(0, S), rn(0, S), rn(1, 2.5), rn(1, 2.5)); } };
  const scratches = (n, wear, rough, metal) => {
    for (let i = 0; i < n; i++) {
      const x = rn(0, S), y = rn(0, S), a = rn(-0.5, 0.5) + (rng() < 0.3 ? 1.4 : 0), l = rn(14, 90);
      for (const c of [A, M]) { c.beginPath(); c.moveTo(x, y); c.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l); c.lineWidth = rn(0.6, 1.4); }
      A.strokeStyle = 'rgba(255,255,255,' + rn(0.08, 0.28) + ')'; A.stroke();
      M.strokeStyle = rm(wear * rng(), rough, metal); M.stroke();
    }
  };
  const edgeWear = (n, depth) => {                      // chipped paint along every plate edge (cells map to whole faces)
    M.strokeStyle = rm(0.55, 0.42, 0.7); M.lineWidth = 3; M.strokeRect(1, 1, S - 2, S - 2);
    A.strokeStyle = 'rgba(255,255,255,0.3)'; A.lineWidth = 3; A.strokeRect(1, 1, S - 2, S - 2);
    for (let i = 0; i < n; i++) {
      const t = rn(0, S), d = rng() * rng() * depth, side = Math.floor(rng() * 4), w = rn(2, 9), h = rn(1.5, 5);
      const x = side === 0 ? t : side === 1 ? t : side === 2 ? d : S - d - h, y = side === 0 ? d : side === 1 ? S - d - h : t;
      M.fillStyle = rm(1, 0.4, 0.92); M.fillRect(x, y, side < 2 ? w : h, side < 2 ? h : w);
    }
  };
  const chips = (n) => { for (let i = 0; i < n; i++) { M.fillStyle = rm(1, 0.4, 0.92); M.beginPath(); M.ellipse(rn(0, S), rn(0, S), rn(1.5, 5), rn(1, 3), rn(0, 3), 0, TAU); M.fill(); } };
  const brushed = (n, lo, hi, metal) => {
    for (let i = 0; i < n; i++) {
      const y = rn(0, S), v = rng() < 0.5 ? 0 : 255;
      A.fillStyle = 'rgba(' + v + ',' + v + ',' + v + ',' + rn(0.03, 0.1) + ')'; A.fillRect(0, y, S, rn(0.6, 2));
      M.fillStyle = 'rgba(0,' + Math.round(rn(lo, hi) * 255) + ',' + Math.round(metal * 255) + ',0.35)'; M.fillRect(0, y, S, rn(0.6, 2));
    }
  };
  cell(0, '#e9e9e4', 0.56, 0.1, () => { blotch(40, 0.07); grain(900, 0.05); scratches(26, 0.9, 0.36, 0.6); chips(16); edgeWear(240, 16); A.fillStyle = 'rgba(40,34,26,0.14)'; A.fillRect(0, S * 0.82, S, S * 0.18); });
  cell(1, '#b4b7bd', 0.46, 0.6, () => { blotch(18, 0.08); brushed(150, 0.34, 0.58, 0.6); A.strokeStyle = 'rgba(255,255,255,0.35)'; A.lineWidth = 3; A.strokeRect(1, 1, S - 2, S - 2); });
  cell(2, '#d2d2d0', 0.86, 0, () => { grain(1600, 0.07); blotch(12, 0.05); });
  cell(3, '#f3f1ea', 0.93, 0, () => {
    blotch(24, 0.06);
    A.strokeStyle = 'rgba(60,60,50,0.13)'; A.lineWidth = 1;
    for (let k = 0; k <= S; k += 8) { A.beginPath(); A.moveTo(k + 0.5, 0); A.lineTo(k + 0.5, S); A.moveTo(0, k + 0.5); A.lineTo(S, k + 0.5); A.stroke(); }
    A.strokeStyle = 'rgba(40,40,34,0.22)'; A.lineWidth = 4; A.strokeRect(2, 2, S - 4, S - 4);      // hem / seam
  });
  cell(4, '#f2c200', 0.6, 0.1, () => {
    A.fillStyle = '#191917';
    for (let k = -S; k < S * 2; k += 64) { A.beginPath(); A.moveTo(k, S); A.lineTo(k + 32, S); A.lineTo(k + 32 + S, 0); A.lineTo(k + S, 0); A.closePath(); A.fill(); }
    grain(500, 0.06); scratches(14, 0.9, 0.4, 0.6); edgeWear(120, 10);
  });
  cell(5, '#69735c', 0.6, 0.1, () => {
    blotch(30, 0.07); grain(700, 0.05);
    A.fillStyle = '#e3e6da'; A.strokeStyle = '#e3e6da'; A.lineWidth = 6;
    A.strokeRect(22, 34, S - 44, S - 68);
    A.font = '900 74px "Arial Narrow", "Helvetica Neue", Arial, sans-serif'; A.textAlign = 'center'; A.textBaseline = 'middle';
    A.fillText('PT·04', S / 2, S / 2 - 22);
    A.font = '700 30px "Arial Narrow", "Helvetica Neue", Arial, sans-serif'; A.fillText('FIELD SUPPLY', S / 2, S / 2 + 38);
    A.fillStyle = '#69735c'; for (let x = 40; x < S - 30; x += 23) A.fillRect(x, 60, 3, 150);      // stencil bridges
    A.fillStyle = '#e3e6da'; A.beginPath(); A.moveTo(46, 196); A.lineTo(58, 176); A.lineTo(70, 196); A.fill();
    A.beginPath(); A.moveTo(S - 46, 196); A.lineTo(S - 58, 176); A.lineTo(S - 70, 196); A.fill();
    scratches(18, 0.9, 0.4, 0.6); edgeWear(200, 14);
  });
  cell(6, '#0d1114', 0.18, 0, () => {
    for (let y = 8; y < S; y += 16) for (let x = 8 + ((y >> 4) & 1) * 8; x < S; x += 16) {
      const g = A.createRadialGradient(x, y, 0, x, y, 7.5); g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(255,255,255,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      A.fillStyle = g; A.fillRect(x - 8, y - 8, 16, 16);
    }
  });
  cell(7, '#dcdfe3', 0.34, 0.82, () => { brushed(170, 0.22, 0.46, 0.82); blotch(10, 0.05); });
  return { map: ca, rm: cr };
}

/** 4x2 sprite atlas, 256 px cells: glow, flare, smoke, beam, three supply icons, muzzle burst. White; tinted per instance. */
function paintSpriteAtlas() {
  const S = 256, c = mkCanvas(S * 4, S * 2), x = c.getContext('2d'), rng = makeRng(99), H = S / 2;
  const cell = (i, fn) => { x.save(); x.translate((i % 4) * S, (i >> 2) * S); x.beginPath(); x.rect(0, 0, S, S); x.clip(); fn(); x.restore(); };
  const radial = (cx, cy, r, stops) => { const g = x.createRadialGradient(cx, cy, 0, cx, cy, r); for (const s of stops) g.addColorStop(s[0], 'rgba(255,255,255,' + s[1] + ')'); x.fillStyle = g; x.fillRect(cx - r, cy - r, r * 2, r * 2); };
  const streak = (ang, len, thick, a) => { x.save(); x.translate(H, H); x.rotate(ang); x.scale(1, thick); radial(0, 0, 120 * len, [[0, a], [0.25, a * 0.45], [1, 0]]); x.restore(); };
  cell(CELL.glow, () => radial(H, H, 122, [[0, 1], [0.08, 0.86], [0.22, 0.44], [0.42, 0.17], [0.68, 0.045], [1, 0]]));
  cell(CELL.nade, () => {                               // a live grenade close by: dark disc, white outline of one
    x.beginPath(); x.arc(H, H, 108, 0, TAU); x.fillStyle = 'rgba(8,10,10,0.72)'; x.fill(); x.lineWidth = 7; x.strokeStyle = 'rgba(255,255,255,0.9)'; x.stroke();
    x.fillStyle = '#fff'; x.beginPath(); x.ellipse(H - 6, H + 18, 40, 48, 0, 0, TAU); x.fill(); x.fillRect(H - 24, H - 52, 36, 22); x.lineWidth = 11; x.strokeStyle = '#fff';
    x.beginPath(); x.moveTo(H + 8, H - 46); x.lineTo(H + 44, H - 30); x.lineTo(H + 50, H + 16); x.stroke();
  });
  cell(CELL.smoke, () => {                              // a billow of overlapping blobs, lit from above
    for (let i = 0; i < 44; i++) {
      const a = rng() * TAU, d = Math.sqrt(rng()) * 76, bx = H + Math.cos(a) * d, by = H + Math.sin(a) * d * 0.94, rad = 26 + rng() * 22;
      const v = Math.round(255 - 80 * sat((by - H + 44) / 130) - rng() * 14), g = x.createRadialGradient(bx, by, 0, bx, by, rad);
      g.addColorStop(0, 'rgba(' + v + ',' + v + ',' + v + ',0.5)'); g.addColorStop(0.6, 'rgba(' + v + ',' + v + ',' + v + ',0.2)'); g.addColorStop(1, 'rgba(' + v + ',' + v + ',' + v + ',0)');
      x.fillStyle = g; x.fillRect(bx - rad, by - rad, rad * 2, rad * 2);
    }
  });
  cell(CELL.beam, () => { const g = x.createLinearGradient(0, 0, S, 0); for (const s of [[0.02, 0], [0.18, 0.05], [0.32, 0.22], [0.42, 0.7], [0.47, 0.96], [0.5, 1], [0.53, 0.96], [0.58, 0.7], [0.68, 0.22], [0.82, 0.05], [0.98, 0]]) g.addColorStop(s[0], 'rgba(255,255,255,' + s[1] + ')'); x.fillStyle = g; x.fillRect(0, 0, S, S); });
  const badge = (glyph) => () => {                      // dark disc, thin rim: readable on pale stone and on a bright camera image
    x.beginPath(); x.arc(H, 110, 92, 0, TAU); x.fillStyle = 'rgba(8,10,10,0.72)'; x.fill(); x.lineWidth = 6; x.strokeStyle = 'rgba(255,255,255,0.85)'; x.stroke();
    x.fillStyle = '#fff'; x.strokeStyle = '#fff'; glyph();
  };
  cell(CELL.energy, badge(() => { x.beginPath(); for (const p of [[146, 48], [92, 114], [123, 114], [108, 170], [166, 98], [133, 98], [156, 48]]) x.lineTo(p[0], p[1]); x.closePath(); x.fill(); }));
  cell(CELL.health, badge(() => { x.fillRect(110, 54, 36, 108); x.fillRect(74, 90, 108, 36); }));
  cell(CELL.overcharge, badge(() => { x.lineWidth = 20; x.lineCap = 'butt'; for (const y of [106, 152]) { x.beginPath(); x.moveTo(82, y); x.lineTo(128, y - 44); x.lineTo(174, y); x.stroke(); } }));
  cell(CELL.muzzle, () => {
    for (let i = 0; i < 7; i++) {
      const a = (i / 7) * TAU + rng() * 0.5, len = 62 + rng() * 54, w = 0.1 + rng() * 0.08, g = x.createRadialGradient(H, H, 0, H, H, len);
      g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.5, 'rgba(255,255,255,0.7)'); g.addColorStop(1, 'rgba(255,255,255,0)'); x.fillStyle = g;
      x.beginPath(); x.moveTo(H, H); x.lineTo(H + Math.cos(a - w) * len * 0.5, H + Math.sin(a - w) * len * 0.5); x.lineTo(H + Math.cos(a) * len, H + Math.sin(a) * len); x.lineTo(H + Math.cos(a + w) * len * 0.5, H + Math.sin(a + w) * len * 0.5); x.closePath(); x.fill();
    }
    radial(H, H, 56, [[0, 1], [0.4, 0.7], [1, 0]]);
  });
  return c;
}

function texture(canvas, srgb) {
  const t = new THREE.CanvasTexture(canvas);
  t.encoding = srgb ? THREE.sRGBEncoding : THREE.LinearEncoding;
  t.anisotropy = Math.min(4, (R.renderer && R.renderer.capabilities.getMaxAnisotropy()) || 1);
  return t;
}

// ============================================================ geometry
/** Collects transformed parts into one non-indexed geometry with normals, atlas UVs, vertex paint and aFx (tint, glow). */
function builder() {
  const P = [], N = [], U = [], K = [], F = [];
  const m4 = new THREE.Matrix4(), n3 = new THREE.Matrix3(), q = new THREE.Quaternion(), e = new THREE.Euler(), vp = new THREE.Vector3(), vs = new THREE.Vector3(), v = new THREE.Vector3(), col = new THREE.Color();
  const INSET = 0.02;
  return {
    /** o: p [x,y,z], r [x,y,z] euler, q Quaternion, s scale, c sRGB paint, cell, tint 0..1, glow 0..1, box (planar uv), flat */
    add(geo, o = {}) {
      const g = geo.index ? geo.toNonIndexed() : geo;
      if (o.flat) g.computeVertexNormals();
      const pos = g.attributes.position, nor = g.attributes.normal, uv = g.attributes.uv, box = o.box || !uv, cell = o.cell || 0;
      if (box) g.computeBoundingBox();
      const bb = g.boundingBox, cx = cell % 4, cy = cell >> 2;
      if (o.q) q.copy(o.q); else { const r = o.r || [0, 0, 0]; q.setFromEuler(e.set(r[0], r[1], r[2])); }
      const p = o.p || [0, 0, 0], s = o.s == null ? 1 : o.s;
      m4.compose(vp.set(p[0], p[1], p[2]), q, typeof s === 'number' ? vs.set(s, s, s) : vs.set(s[0], s[1], s[2]));
      n3.getNormalMatrix(m4);
      col.setHex(o.c == null ? 0xffffff : o.c).convertSRGBToLinear();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(nor, i);
        let uu, vv;
        if (box) {
          const ax = Math.abs(v.x), ay = Math.abs(v.y), az = Math.abs(v.z), px = pos.getX(i), py = pos.getY(i), pz = pos.getZ(i);
          const fx = (px - bb.min.x) / Math.max(1e-6, bb.max.x - bb.min.x), fy = (py - bb.min.y) / Math.max(1e-6, bb.max.y - bb.min.y), fz = (pz - bb.min.z) / Math.max(1e-6, bb.max.z - bb.min.z);
          if (ax >= ay && ax >= az) { uu = fz; vv = fy; } else if (ay >= az) { uu = fx; vv = fz; } else { uu = fx; vv = fy; }
        } else { uu = uv.getX(i); vv = uv.getY(i); }
        U.push((cx + INSET + sat(uu) * (1 - 2 * INSET)) / 4, 1 - (cy + INSET + (1 - sat(vv)) * (1 - 2 * INSET)) / 2);
        v.applyMatrix3(n3).normalize(); N.push(v.x, v.y, v.z);
        v.fromBufferAttribute(pos, i).applyMatrix4(m4); P.push(v.x, v.y, v.z);
        K.push(col.r, col.g, col.b); F.push(o.tint || 0, o.glow || 0);
      }
      return this;
    },
    build() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(N, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(K, 3));
      g.setAttribute('aFx', new THREE.Float32BufferAttribute(F, 2));
      return g;
    },
  };
}

/** Box with chamfered edges and corners (44 triangles): catches the light like a machined part. */
function bevelBox(w, h, d, b) {
  const hx = w / 2, hy = h / 2, hz = d / 2, pos = [], S = [-1, 1];
  const V = (f, sx, sy, sz) => (f === 0 ? [sx * hx, sy * (hy - b), sz * (hz - b)] : f === 1 ? [sx * (hx - b), sy * hy, sz * (hz - b)] : [sx * (hx - b), sy * (hy - b), sz * hz]);
  const tri = (a, c, e) => {                             // convex and centred: wind every face outward
    const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = e[0] - a[0], vy = e[1] - a[1], vz = e[2] - a[2];
    const out = (uy * vz - uz * vy) * (a[0] + c[0] + e[0]) + (uz * vx - ux * vz) * (a[1] + c[1] + e[1]) + (ux * vy - uy * vx) * (a[2] + c[2] + e[2]);
    if (out >= 0) pos.push(a[0], a[1], a[2], c[0], c[1], c[2], e[0], e[1], e[2]); else pos.push(a[0], a[1], a[2], e[0], e[1], e[2], c[0], c[1], c[2]);
  };
  const quad = (a, c, e, f) => { tri(a, c, e); tri(a, e, f); };
  for (const s of S) {
    quad(V(0, s, -1, -1), V(0, s, 1, -1), V(0, s, 1, 1), V(0, s, -1, 1));
    quad(V(1, -1, s, -1), V(1, 1, s, -1), V(1, 1, s, 1), V(1, -1, s, 1));
    quad(V(2, -1, -1, s), V(2, 1, -1, s), V(2, 1, 1, s), V(2, -1, 1, s));
    for (const t of S) {
      quad(V(0, s, t, -1), V(0, s, t, 1), V(1, s, t, 1), V(1, s, t, -1));
      quad(V(0, s, -1, t), V(0, s, 1, t), V(2, s, 1, t), V(2, s, -1, t));
      quad(V(1, -1, s, t), V(1, 1, s, t), V(2, 1, s, t), V(2, -1, s, t));
      for (const u of S) tri(V(0, s, t, u), V(1, s, t, u), V(2, s, t, u));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
  return g;
}
const cyl = (rt, rb, h, seg, open) => new THREE.CylinderGeometry(rt, rb, h, seg, 1, !!open);
/** Flip an indexed geometry inside out when its signed volume says it faces inward. */
function outward(g) {
  const p = g.attributes.position, ix = g.index.array, a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let vol = 0;
  for (let i = 0; i < ix.length; i += 3) { a.fromBufferAttribute(p, ix[i]); b.fromBufferAttribute(p, ix[i + 1]); c.fromBufferAttribute(p, ix[i + 2]); vol += a.dot(b.cross(c)); }
  if (vol < 0) {
    for (let i = 0; i < ix.length; i += 3) { const t = ix[i + 1]; ix[i + 1] = ix[i + 2]; ix[i + 2] = t; }
    const n = g.attributes.normal.array; for (let i = 0; i < n.length; i++) n[i] = -n[i];
  }
  return g;
}
/** Turned part: pts = [[radius, y], ...] bottom to top. Repeat a point for a hard edge. */
const lathe = (pts, seg) => outward(new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(Math.max(p[0], 1e-5), p[1])), seg));
/** Plate cut from a side profile [[z, y], ...] (forward = -z) and extruded across x with chamfered edges. */
function profile(pts, width, bevel) {
  const sh = new THREE.Shape(), depth = Math.max(0.001, width - 2 * bevel);
  pts.forEach((p, i) => (i ? sh.lineTo(-p[0], p[1]) : sh.moveTo(-p[0], p[1])));
  const g = new THREE.ExtrudeGeometry(sh, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelOffset: -bevel, bevelSegments: 1, steps: 1, curveSegments: 1 });
  g.applyMatrix4(new THREE.Matrix4().makeRotationY(Math.PI / 2)); g.translate(-depth / 2, 0, 0);
  g.deleteAttribute('uv');
  return g;
}

function geoLeg() {                                      // pivot at the origin, reaches along +x; rotated down by the splay angle
  const b = builder(), HP = Math.PI / 2;
  b.add(bevelBox(0.1, 0.068, 0.084, 0.01), { p: [0.03, 0, 0], c: PAL.steel, cell: 7 });                    // knuckle
  b.add(cyl(0.022, 0.022, 0.118, 8), { r: [HP, 0, 0], c: PAL.gun, cell: 1 });                              // hinge pin
  b.add(bevelBox(0.27, 0.06, 0.066, 0.012), { p: [0.185, 0, 0], c: PAL.armour2, cell: 0 });                // upper leg
  b.add(bevelBox(0.06, 0.084, 0.09, 0.01), { p: [0.33, 0, 0], c: PAL.gun, cell: 1 });                      // clamp collar
  b.add(new THREE.BoxGeometry(0.018, 0.046, 0.026), { p: [0.33, 0.058, 0.022], c: PAL.steel, cell: 7 });   // clamp lever
  b.add(cyl(0.021, 0.021, 0.17, 8), { p: [0.42, 0, 0], r: [0, 0, HP], c: PAL.steel, cell: 7 });            // lower tube
  b.add(new THREE.SphereGeometry(0.034, 8, 6), { p: [LEG_L, 0, 0], c: PAL.gun, cell: 1 });                 // ankle
  b.add(cyl(0.078, 0.088, 0.028, 12), { p: [LEG_L, 0, 0], r: [0, 0, A_OPEN], c: PAL.rubber, cell: 2 });    // pad, flat on the ground when deployed
  return b.build();
}
function geoBody() {                                     // origin at the leg pivots; turns with the head
  const b = builder(), HP = Math.PI / 2;
  b.add(lathe([[0, -0.04], [0.086, -0.04], [0.086, -0.04], [0.114, -0.02], [0.114, -0.02], [0.114, 0.02], [0.114, 0.02], [0.086, 0.04], [0.086, 0.04], [0, 0.04]], 12), { c: PAL.gun, cell: 1 });
  b.add(cyl(0.058, 0.05, 0.13, 10), { p: [0, -0.105, 0], c: PAL.rubber, cell: 2 });
  b.add(cyl(0.0605, 0.0605, 0.018, 10, true), { p: [0, -0.062, 0], cell: 0, tint: 1, glow: 0.08 });
  b.add(cyl(0.044, 0.048, 0.012, 10), { p: [0, -0.176, 0], c: PAL.steel, cell: 7 });
  b.add(cyl(0.05, 0.058, 0.07, 10), { p: [0, 0.074, 0], c: PAL.gun, cell: 1 });
  b.add(lathe([[0.05, 0.106], [0.138, 0.106], [0.138, 0.106], [0.15, 0.116], [0.15, 0.116], [0.15, 0.14], [0.15, 0.14], [0.138, 0.15], [0.138, 0.15], [0.05, 0.15]], 16), { c: PAL.steel, cell: 7 });
  b.add(bevelBox(0.33, 0.03, 0.19, 0.008), { p: [0, 0.165, 0], c: PAL.armour, cell: 0 });
  for (const s of [-1, 1]) {
    b.add(profile([[-0.066, 0.18], [0.066, 0.18], [0.05, 0.3], [0.032, 0.374], [-0.032, 0.374], [-0.05, 0.3]], 0.026, 0.005), { p: [s * 0.148, 0, 0], c: PAL.armour, cell: 0 });
    b.add(cyl(0.037, 0.037, 0.014, 10), { p: [s * 0.167, 0.33, 0], r: [0, 0, HP], c: PAL.steel, cell: 7 });
  }
  const g = b.build(); g.scale(TS, TS, TS);
  return g;
}
function geoGun() {                                      // origin on the trunnion axis, forward = -z
  const b = builder(), HP = Math.PI / 2;
  b.add(profile([[-0.2, -0.085], [-0.255, -0.045], [-0.255, 0.03], [-0.17, 0.092], [0.13, 0.092], [0.195, 0.055], [0.195, -0.06], [0.15, -0.085]], 0.228, 0.012), { c: PAL.armour, cell: 0 });
  b.add(bevelBox(0.196, 0.066, 0.022, 0.006), { p: [0, -0.008, -0.262], c: PAL.gun, cell: 1 });                       // mantlet
  b.add(profile([[-0.118, 0.09], [-0.118, 0.152], [-0.07, 0.172], [0.03, 0.172], [0.064, 0.09]], 0.104, 0.008), { c: PAL.armour2, cell: 0 });   // sensor pod
  b.add(bevelBox(0.094, 0.012, 0.05, 0.004), { p: [0, 0.166, -0.128], c: PAL.dark, cell: 2 });                        // visor brow
  b.add(cyl(0.04, 0.04, 0.012, 12), { p: [0, 0.124, -0.117], r: [HP, 0, 0], c: PAL.gun, cell: 1 });                   // bezel
  b.add(cyl(0.031, 0.031, 0.014, 12), { p: [0, 0.124, -0.12], r: [HP, 0, 0], cell: 6, tint: 1, glow: 0.7 });            // eye
  for (const s of [-1, 1]) {
    b.add(bevelBox(0.014, 0.104, 0.27, 0.005), { p: [s * 0.121, 0.002, -0.04], c: PAL.armour2, cell: 0 });            // cheek armour
    b.add(new THREE.BoxGeometry(0.006, 0.018, 0.13), { p: [s * 0.1295, 0.03, -0.092], cell: 0, tint: 1, glow: 0.08 });  // owner's paint band
  }
  b.add(new THREE.BoxGeometry(0.15, 0.064, 0.008), { p: [0, -0.004, 0.197], c: PAL.dark, cell: 2 });                  // rear grille
  b.add(new THREE.BoxGeometry(0.12, 0.014, 0.008), { p: [0, 0.04, 0.2], cell: 0, tint: 1, glow: 0.08 });              // owner's paint band
  b.add(bevelBox(0.086, 0.12, 0.15, 0.01), { p: [0.166, -0.02, 0.135], c: PAL.armour2, cell: 0 });                    // ammo box
  b.add(bevelBox(0.09, 0.024, 0.154, 0.006), { p: [0.166, 0.05, 0.135], c: PAL.armour2, cell: 0 });                                   // lid
  b.add(new THREE.BoxGeometry(0.03, 0.05, 0.06), { p: [0.124, -0.01, 0.09], c: PAL.gun, cell: 1 });                   // feed
  b.add(bevelBox(0.032, 0.076, 0.12, 0.006), { p: [-0.138, -0.022, 0.135], c: PAL.gun, cell: 1 });                    // actuator
  b.add(bevelBox(0.13, 0.012, 0.1, 0.004), { p: [0.03, 0.098, 0.11], c: PAL.armour2, cell: 0 });                      // top hatch
  b.add(cyl(0.012, 0.014, 0.022, 6), { p: [-0.078, 0.103, 0.15], c: PAL.gun, cell: 1 });
  b.add(cyl(0.004, 0.005, 0.22, 5), { p: [-0.078, 0.22, 0.15], c: PAL.gun, cell: 1 });                                // antenna
  b.add(new THREE.SphereGeometry(0.010, 6, 5), { p: [-0.078, 0.335, 0.15], cell: 6, tint: 1, glow: 0.8 });
  const g = b.build(); g.scale(TS, TS, TS);
  return g;
}
function geoBarrel() {                                   // origin at the mantlet, muzzle 0.31 m ahead on -z (before scale)
  const b = builder();
  b.add(lathe([[0, -0.1], [0.024, -0.1], [0.024, 0], [0.024, 0], [0.035, 0], [0.035, 0], [0.035, 0.032], [0.03, 0.036], [0.03, 0.046], [0.035, 0.05], [0.035, 0.074], [0.03, 0.078], [0.03, 0.088], [0.035, 0.092], [0.035, 0.114], [0.035, 0.114], [0.021, 0.12], [0.021, 0.12], [0.021, 0.236]], 8), { c: PAL.gun, cell: 1 });
  b.add(lathe([[0.021, 0.232], [0.034, 0.236], [0.034, 0.236], [0.034, 0.3], [0.034, 0.3], [0.028, 0.307], [0.028, 0.307], [0.015, 0.307], [0.015, 0.307], [0.015, 0.26], [0, 0.26]], 8), { c: PAL.steel, cell: 7 });
  b.add(cyl(0.015, 0.015, 0.002, 8), { p: [0, 0.262, 0], c: PAL.black, cell: 2 });
  const g = b.build(); g.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2)); g.scale(TS, TS, TS);
  return g;
}
/** A hard field case, 0.80 x 0.42 x 0.52 m, origin at the centre of its base. med: sand coloured, white plate and a green
 *  cross; else olive with three painted bars. The band round it carries the colour of what is inside. */
function geoCase(med) {
  const b = builder(), HP = Math.PI / 2, body = med ? PAL.med : PAL.crate, lid = med ? PAL.medlid : PAL.lid;
  b.add(bevelBox(0.78, 0.25, 0.50, 0.03), { p: [0, 0.145, 0], c: body, cell: 0 });
  b.add(bevelBox(0.80, 0.022, 0.52, 0.006), { p: [0, 0.272, 0], c: PAL.rubber, cell: 2 });                                    // seal
  b.add(bevelBox(0.78, 0.12, 0.50, 0.03), { p: [0, 0.345, 0], c: lid, cell: 0 });
  for (const x of [-0.25, 0, 0.25]) {                                                                                         // ribs front and back
    if (x) for (const s of [-1, 1]) b.add(new THREE.BoxGeometry(0.05, 0.20, 0.026), { p: [x * 1.28, 0.14, s * 0.252], c: body, cell: 0 });
  }
  for (const s of [-1, 1]) {
    b.add(bevelBox(0.36, 0.15, 0.010, 0.004), { p: [0, 0.135, s * 0.253], r: [0, s < 0 ? Math.PI : 0, 0], c: med ? PAL.plate : 0xffffff, cell: med ? 0 : 5 });       // label
    if (med) { b.add(new THREE.BoxGeometry(0.036, 0.11, 0.006), { p: [0, 0.135, s * 0.259], c: PAL.green, cell: 2 }); b.add(new THREE.BoxGeometry(0.11, 0.036, 0.006), { p: [0, 0.135, s * 0.259], c: PAL.green, cell: 2 }); }
    b.add(new THREE.BoxGeometry(0.786, 0.028, 0.004), { p: [0, 0.228, s * 0.2515], cell: 0, tint: 1, glow: 0.06 });            // painted band
    b.add(new THREE.BoxGeometry(0.004, 0.028, 0.505), { p: [s * 0.3915, 0.228, 0], cell: 0, tint: 1, glow: 0.06 });
    for (const x of [-0.22, 0.22]) {
      b.add(bevelBox(0.075, 0.095, 0.018, 0.005), { p: [x, 0.292, s * 0.262], c: PAL.gun, cell: 1 });                          // latch
      b.add(new THREE.BoxGeometry(0.055, 0.030, 0.012), { p: [x, 0.262, s * 0.274], c: PAL.steel, cell: 7 });
    }
    b.add(bevelBox(0.030, 0.030, 0.20, 0.008), { p: [s * 0.425, 0.20, 0], c: PAL.rubber, cell: 2 });                          // carrying handle
    for (const z of [-0.10, 0.10]) b.add(new THREE.BoxGeometry(0.045, 0.026, 0.026), { p: [s * 0.405, 0.20, z], c: PAL.gun, cell: 1 });
    for (const z of [-1, 1]) {
      b.add(bevelBox(0.075, 0.10, 0.075, 0.014), { p: [s * 0.362, 0.055, z * 0.222], c: PAL.rubber, cell: 2 });               // corner guards
      b.add(bevelBox(0.075, 0.075, 0.075, 0.014), { p: [s * 0.362, 0.372, z * 0.222], c: PAL.rubber, cell: 2 });
    }
    b.add(new THREE.BoxGeometry(0.045, 0.006, 0.53), { p: [s * 0.13, 0.408, 0], c: PAL.strap, cell: 3 });                     // webbing over the lid
  }
  if (med) {
    b.add(bevelBox(0.19, 0.008, 0.19, 0.003), { p: [0, 0.410, 0], c: PAL.plate, cell: 0 });
    b.add(new THREE.BoxGeometry(0.046, 0.006, 0.145), { p: [0, 0.415, 0], c: PAL.green, cell: 2 }); b.add(new THREE.BoxGeometry(0.145, 0.006, 0.046), { p: [0, 0.4155, 0], c: PAL.green, cell: 2 });
  } else for (const x of [-0.055, 0, 0.055]) {                                                                                // three rounds, painted
    b.add(new THREE.BoxGeometry(0.030, 0.004, 0.10), { p: [x, 0.408, 0.03], cell: 0, tint: 1, glow: 0.08 });
    b.add(cyl(0.015, 0.015, 0.004, 10), { p: [x, 0.408, -0.02], cell: 0, tint: 1, glow: 0.08 });
  }
  b.add(cyl(0.028, 0.032, 0.05, 8), { p: [0.30, 0.43, 0.16], c: PAL.gun, cell: 1 });                                          // the smoke cartridge that marks it
  return b.build();
}
/** Range pennant: a thin steel rod with a small cloth flag in the holder's colour; origin at the ground. */
function geoPost() {
  const b = builder(), f = new THREE.BufferGeometry();
  b.add(cyl(0.006, 0.008, 0.92, 5), { p: [0, 0.46, 0], c: PAL.steel, cell: 7 });
  b.add(cyl(0.030, 0.045, 0.02, 8), { p: [0, 0.01, 0], c: PAL.rubber, cell: 2 });
  f.setAttribute('position', new THREE.Float32BufferAttribute([0, 0.91, 0, 0, 0.72, 0, 0.13, 0.835, 0.02, 0.13, 0.835, 0.02, 0, 0.72, 0, 0.13, 0.775, 0.02, 0.13, 0.835, 0.02, 0.13, 0.775, 0.02, 0.27, 0.800, -0.01], 3)); f.computeVertexNormals();
  b.add(f, { cell: 3, tint: 1, glow: -0.25 }); const back = f.clone(); { const a = back.attributes.position.array; for (let i = 0; i < a.length; i += 9) for (let k = 0; k < 3; k++) { const t = a[i + 3 + k]; a[i + 3 + k] = a[i + 6 + k]; a[i + 6 + k] = t; } } back.computeVertexNormals();
  b.add(back, { cell: 3, tint: 1, glow: -0.25 });
  return b.build();
}
function geoChute() {                                    // origin where the lines meet, canopy skirt 2.7 m above
  const b = builder(), GORES = 12, ROWS = 6, Rc = 1.75, Hc = 1.05, P0 = 0.14, P1 = 1.48, Y0 = 2.7, up = new THREE.Vector3(0, 1, 0), dir = new THREE.Vector3(), q = new THREE.Quaternion();
  const point = (i, gg, row, out) => {
    const phi = P0 + (P1 - P0) * (row / ROWS), th = ((i + gg) / GORES) * TAU, sp = Math.sin(phi), belly = Math.sin(Math.PI * gg);
    const r = (Rc / Math.sin(P1)) * sp * (1 + 0.06 * belly * sp * sp);
    return out.set(Math.cos(th) * r, Y0 + Hc * (Math.cos(phi) - Math.cos(P1)) + 0.12 * belly * Math.pow(sp, 8), Math.sin(th) * r);
  };
  const gore = (i, flip) => {
    const pos = [], ix = [], v = new THREE.Vector3();
    for (let row = 0; row <= ROWS; row++) for (let k = 0; k < 3; k++) { point(i, k / 2, row, v); pos.push(v.x, v.y, v.z); }
    for (let row = 0; row < ROWS; row++) for (let k = 0; k < 2; k++) { const a = row * 3 + k, c = a + 3; if (flip) ix.push(a, c, a + 1, a + 1, c, c + 1); else ix.push(a, a + 1, c, a + 1, c + 1, c); }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(ix); g.computeVertexNormals();
    return g;
  };
  for (let i = 0; i < GORES; i++) {
    b.add(gore(i, false), { c: PAL.canopy, cell: 3, tint: i & 1 ? 1 : 0, glow: -0.3 });                                       // negative glow = lit by its own colour
    b.add(gore(i, true), { c: 0xd6d2c4, cell: 3, tint: i & 1 ? 1 : 0, glow: -0.5, s: [0.99, 0.995, 0.99] });                    // underside: light through the cloth
    const th = (i / GORES) * TAU; dir.set(Math.cos(th) * Rc, Y0, Math.sin(th) * Rc);
    const len = dir.length(); q.setFromUnitVectors(up, dir.clone().normalize());
    b.add(cyl(0.009, 0.009, len, 3), { p: [dir.x / 2, dir.y / 2, dir.z / 2], q, c: 0xd8d2c0, cell: 3 });                        // suspension line
  }
  b.add(cyl(0.022, 0.03, 0.16, 6), { p: [0, -0.07, 0], c: PAL.strap, cell: 3 });                                               // riser
  return b.build();
}
/** The hand grenades, our own: what the world throws and what the hands hold. Life size in metres, the middle of the body at
 *  the origin, +y to the fuse, the lever on +x, the ring of the pin on -x. lod 0 for the hands (about 2500 triangles), 1 for
 *  the world close by (about 450), 2 for the world from a few metres on (about 150: the outline and the colours).
 *  Returns geometries { body, lever, pin }: a pulled pin and a released lever are simply left out or moved. */
export function grenadeParts(kind, lod = 0) {
  const fine = lod === 0, far = lod > 1, seg = fine ? 40 : far ? 8 : 10, b = builder(), lever = builder(), pin = builder(), flash = kind === 'flash', y = flash ? 0.0445 : 0.0345;      // y: where the fuse sits
  if (far) {
    b.add(lathe(flash ? [[0, -0.0445], [0.0205, -0.0435], [0.0205, -0.0325], [0.0186, -0.0315], [0.0186, 0.0315], [0.0205, 0.0325], [0.0205, 0.0435], [0, 0.0445]] : [[0, -0.037], [0.0205, -0.0342], [0.0300, -0.0218], [0.0310, 0], [0.0296, 0.0190], [0.0200, 0.0314], [0, 0.0372]], seg), { c: flash ? PAL.gun : PAL.nade, cell: flash ? 1 : 0 });
    b.add(cyl(flash ? 0.0190 : 0.0313, flash ? 0.0190 : 0.0313, flash ? 0.010 : 0.0034, seg, true), { p: [0, flash ? 0.0245 : 0, 0], c: flash ? 0xb7c4c6 : 0xa8893c, cell: 0 });
  } else if (flash) {                                       // a straight can: aluminium body, dark capped ends, two rows of vents, a pale band
    b.add(lathe([[0, -0.0445], [0.0185, -0.0445], [0.0205, -0.0425], [0.0205, -0.0425], [0.0205, -0.033], [0.0205, -0.033], [0.0186, -0.032], [0.0186, -0.032], [0.0186, 0.032], [0.0186, 0.032], [0.0205, 0.033], [0.0205, 0.033], [0.0205, 0.0425], [0.0205, 0.0425], [0.0185, 0.0445], [0, 0.0445]], seg), { c: PAL.gun, cell: 1 });
    b.add(cyl(0.0190, 0.0190, 0.010, seg, true), { p: [0, 0.0245, 0], c: 0xb7c4c6, cell: 0 });
    for (let k = 0; k < 12; k += fine ? 1 : 2) { const t = k * TAU / 12 + 0.13; b.add(cyl(0.0032, 0.0032, 0.0012, fine ? 10 : 5), { p: [Math.cos(t) * 0.0186, -0.017 + (fine ? k & 1 : (k >> 1) & 1) * 0.022, Math.sin(t) * 0.0186], r: [0, -t, Math.PI / 2], c: PAL.black, cell: 2 }); }
  } else {                                                  // a steel egg pressed from two shells: a seam round the middle, shallow flutes for grip below it
    const skin = lathe([[0, -0.037], [0.0115, -0.0366], [0.0205, -0.0342], [0.0268, -0.0292], [0.0300, -0.0218], [0.0310, -0.0130], [0.0310, -0.0030], [0.0310, -0.0030], [0.0294, -0.0018], [0.0294, 0.0018], [0.0310, 0.0030], [0.0310, 0.0030], [0.0309, 0.0110], [0.0296, 0.0190], [0.0262, 0.0262], [0.0200, 0.0314], [0.0135, 0.0336], [0.0135, 0.0336], [0.0135, 0.0372], [0, 0.0372]], seg);
    if (fine) {
      const p = skin.attributes.position;
      for (let i = 0; i < p.count; i++) { const x = p.getX(i), z = p.getZ(i), h = p.getY(i), at = sat((-0.005 - h) / 0.004) * sat((h + 0.031) / 0.005), k = 1 - 0.075 * at * Math.pow(0.5 + 0.5 * Math.cos(Math.atan2(z, x) * 10), 3); p.setX(i, x * k); p.setZ(i, z * k); }
      skin.computeVertexNormals();
    }
    b.add(skin, { c: PAL.nade, cell: 0 });
    b.add(cyl(0.0298, 0.0298, 0.0034, seg, true), { c: 0xa8893c, cell: 0 });                // the painted seam
  }
  // the fuse: a hexagonal nut, a neck, a head with the hinge of the lever
  if (!far) b.add(cyl(0.0118, 0.0118, 0.006, 6), { p: [0, y + 0.005, 0], c: PAL.gun, cell: 1 });
  b.add(cyl(0.0086, far ? 0.0110 : 0.0096, 0.016, fine ? 20 : far ? 6 : 8, far), { p: [0, y + 0.015, 0], c: PAL.steel, cell: 1 });
  b.add(fine ? bevelBox(0.019, 0.007, 0.0135, 0.0016) : new THREE.BoxGeometry(0.019, 0.007, 0.0135), { p: [0.001, y + 0.0255, 0], c: PAL.gun, cell: 1 });
  if (fine) b.add(cyl(0.0019, 0.0019, 0.0162, 8), { p: [-0.0062, y + 0.0262, 0], r: [Math.PI / 2, 0, 0], c: PAL.steel, cell: 1 });
  // the lever: a pressed strip from the hinge over the shoulder and down along the body, narrower to its end
  const wide = flash ? 0.0228 : 0.0338, path = [[-0.005, y + 0.0302], [0.010, y + 0.0302], [0.0165, y + 0.0282], [wide - 0.0045, y + 0.016], [wide, y - 0.004], [wide + 0.0004, -0.006], [wide - 0.0022, flash ? -0.026 : -0.0215]];
  for (let i = 0; i + 1 < path.length; i++) {
    const [x0, y0] = path[i], [x1, y1] = path[i + 1], l = Math.hypot(x1 - x0, y1 - y0) + 0.0012, w = 0.0125 - 0.0006 * i;
    lever.add(new THREE.BoxGeometry(l, 0.0013, w), { p: [(x0 + x1) / 2, (y0 + y1) / 2, 0], r: [0, 0, Math.atan2(y1 - y0, x1 - x0)], c: flash ? PAL.steel : 0x8b9079, cell: 1 });
    lever.add(new THREE.BoxGeometry(l, 0.0026, 0.0011), { p: [(x0 + x1) / 2, (y0 + y1) / 2 - 0.0006, w / 2], r: [0, 0, Math.atan2(y1 - y0, x1 - x0)], c: flash ? PAL.steel : 0x8b9079, cell: 1 });
    lever.add(new THREE.BoxGeometry(l, 0.0026, 0.0011), { p: [(x0 + x1) / 2, (y0 + y1) / 2 - 0.0006, -w / 2], r: [0, 0, Math.atan2(y1 - y0, x1 - x0)], c: flash ? PAL.steel : 0x8b9079, cell: 1 });
  }
  // the pin through the head, its ring hanging behind it
  pin.add(cyl(0.0011, 0.0011, 0.026, 8), { p: [-0.0035, y + 0.0205, 0], r: [0, 0, Math.PI / 2], c: PAL.steel, cell: 1 });
  pin.add(new THREE.TorusGeometry(0.0112, 0.00105, 6, fine ? 22 : 10), { p: [-0.0172, y + 0.0098, 0], r: [0, Math.PI / 2, 0.16], c: PAL.steel, cell: 1 });
  return { body: b.build(), lever: lever.build(), pin: pin.build() };
}
let solidArt = null;                                        // the painted sheet of all solid things here, made once
const solidMaps = () => { if (!solidArt) { const a = paintSolidAtlas(); solidArt = { map: texture(a.map, true), rm: texture(a.rm, false) }; } return solidArt; };
let handMat = null;
/** A grenade to hold: a THREE.Group with the children 'body', 'lever' and 'pin' (see grenadeParts), in a plain standard
 *  material of its own (vertex colours, map, roughness and metal; give it your scene's envMap). kind: 'nade' | 'flash'. */
export function makeGrenade(kind) {
  if (!handMat) { const m = solidMaps(); handMat = new THREE.MeshStandardMaterial({ map: m.map, roughnessMap: m.rm, metalnessMap: m.rm, roughness: 1, metalness: 1, vertexColors: true }); }
  const g = new THREE.Group(), parts = grenadeParts(kind); g.name = 'grenade-' + kind;
  for (const n of ['body', 'lever', 'pin']) { const m = new THREE.Mesh(parts[n], handMat); m.name = n; g.add(m); }
  return g;
}
/** One geometry of a grenade: part 'body' | 'lever' | 'pin', or all of it. */
const geoPart = (kind, part, lod) => {
  const p = grenadeParts(kind, lod); if (part) return p[part];
  const all = [p.body, p.lever, p.pin], g = new THREE.BufferGeometry();
  for (const n of Object.keys(p.body.attributes)) { const w = p.body.attributes[n].itemSize, a = new Float32Array(all.reduce((k, q) => k + q.attributes[n].array.length, 0)); let o = 0; for (const q of all) { a.set(q.attributes[n].array, o); o += q.attributes[n].array.length; } g.setAttribute(n, new THREE.BufferAttribute(a, w)); }
  return g;
};
export const geoNade = (part, lod) => geoPart('nade', part, lod), geoFlash = (part, lod) => geoPart('flash', part, lod);
/** The one that flies: the pin is out and the lever has sprung off. A little over life size, or it is lost at ten metres. */
const geoThrown = (kind, lod) => geoPart(kind, 'body', lod).scale(HAND_S, HAND_S, HAND_S);
const NADE_NEAR = 3.5;                                      // metres from the eye: closer than this the thrown ones are drawn in full
function geoRocket() {                                   // 0.56 m, nose on -z
  const b = builder(), fin = new THREE.Shape();
  b.add(lathe([[0, -0.2], [0.016, -0.2], [0.03, -0.25], [0.03, -0.25], [0.035, -0.25], [0.035, -0.25], [0.046, -0.17], [0.046, 0.09]], 10), { c: PAL.rocket, cell: 0 });
  b.add(cyl(0.0475, 0.0475, 0.05, 10, true), { p: [0, 0.115, 0], cell: 4 });
  b.add(lathe([[0.046, 0.14], [0.046, 0.14], [0.044, 0.2], [0.034, 0.255], [0.018, 0.295], [0, 0.31]], 10), { c: PAL.nose, cell: 0 });
  b.add(cyl(0.046, 0.046, 0.05, 10, true), { p: [0, 0.115, 0], c: PAL.rocket, cell: 0 });
  b.add(cyl(0.0475, 0.0475, 0.014, 10, true), { p: [0, -0.1, 0], cell: 0, tint: 1, glow: 0.1 });
  fin.moveTo(0.04, -0.245); fin.lineTo(0.118, -0.275); fin.lineTo(0.118, -0.205); fin.lineTo(0.04, -0.1);
  const fg = new THREE.ExtrudeGeometry(fin, { depth: 0.007, bevelEnabled: false, steps: 1 }); fg.translate(0, 0, -0.0035); fg.deleteAttribute('uv');
  for (let k = 0; k < 4; k++) b.add(fg, { r: [0, k * Math.PI / 2 + Math.PI / 4, 0], c: PAL.armour2, cell: 0 });
  const g = b.build(); g.applyMatrix4(new THREE.Matrix4().makeRotationX(-Math.PI / 2)); g.scale(ROCKET_S, ROCKET_S, ROCKET_S);
  return g;
}

// ============================================================ batches
const B = {}, solids = [];                               // solid batches by part name
let sprites = null, decals = null, solidMat = null, depthMat = null;
const DITHER = 'fract( 52.9829189 * fract( dot( gl_FragCoord.xy, vec2( 0.06711056, 0.00583715 ) ) ) )';

function makeSolidMaterial(map, rm) {
  const m = new THREE.MeshStandardMaterial({ map, roughnessMap: rm, metalnessMap: rm, roughness: 1, metalness: 1, vertexColors: true, envMapIntensity: 0.6 });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec2 aFx;\nattribute vec3 iTint;\nattribute vec3 iFx;\nvarying vec3 vPtGlow;\nvarying vec2 vPtFade;')
      .replace('#include <color_vertex>', '#include <color_vertex>\n\tfloat ptLamp = max( aFx.y, 0.0 );\n\tvColor.xyz *= mix( vec3( 1.0 ), iTint, aFx.x ) * ( 1.0 - 0.82 * iFx.z * ( 1.0 - ptLamp ) );\n\tvPtGlow = iTint * ( ptLamp * iFx.y );\n\tvPtFade = vec2( iFx.x, max( -aFx.y, 0.0 ) );');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vPtGlow;\nvarying vec2 vPtFade;')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n\tif ( vPtFade.x < 0.995 ) { if ( ' + DITHER + ' > vPtFade.x ) discard; }')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tdiffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.5, 0.49, 0.47 ), texelRoughness.r );')
      .replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\n\ttotalEmissiveRadiance += vPtGlow * ( 0.2 + 0.8 * dot( texelColor.rgb, vec3( 0.3333 ) ) ) + diffuseColor.rgb * vPtFade.y;');
  };
  return m;
}
/** Shadow pass twin of the dissolve: a prop that fades takes its shadow with it. */
function makeDepthMaterial() {
  const m = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
  m.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute vec3 iFx;\nvarying float vPtFade;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvPtFade = iFx.x;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vPtFade;')
      .replace('#include <clipping_planes_fragment>', '#include <clipping_planes_fragment>\n\tif ( vPtFade < 0.995 ) { if ( ' + DITHER + ' > vPtFade ) discard; }');
  };
  return m;
}
function solidBatch(name, geo, cap, shadow) {
  const mesh = new THREE.InstancedMesh(geo, solidMat, cap), dyn = THREE.DynamicDrawUsage;
  const tint = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3), fx = new THREE.InstancedBufferAttribute(new Float32Array(cap * 3), 3);
  tint.setUsage(dyn); fx.setUsage(dyn); mesh.instanceMatrix.setUsage(dyn);
  geo.setAttribute('iTint', tint); geo.setAttribute('iFx', fx);
  mesh.name = 'props-' + name; mesh.frustumCulled = false; mesh.castShadow = !!shadow; mesh.count = 0; mesh.visible = false;
  if (shadow) mesh.customDepthMaterial = depthMat;
  root.add(mesh);
  solids.push(B[name] = { mesh, cap, n: 0, tint, fx });
}
/** A second, lighter shape for a batch: used while none of it is close (b.near). */
function lighter(name, geo) { const b = B[name]; geo.setAttribute('iTint', b.tint); geo.setAttribute('iFx', b.fx); b.full = b.mesh.geometry; b.light = geo; b.near = false; }
/** One instance: matrix, colour (cached rgb object), fade 1..0 (dissolve), light level, char 0..1. */
function put(b, m, c, fade, glow, dark) {
  if (b.n >= b.cap) return;
  const i = b.n++, o = i * 3;
  m.toArray(b.mesh.instanceMatrix.array, i * 16);
  b.tint.array[o] = c.lr; b.tint.array[o + 1] = c.lg; b.tint.array[o + 2] = c.lb;
  b.fx.array[o] = fade; b.fx.array[o + 1] = glow; b.fx.array[o + 2] = dark;
}
function flushSolid(b) {
  if (warm > 0 && b.n === 0) put(b, _zero, rgb(0), 1, 0, 0);            // compile the program before the first match
  b.mesh.count = b.n; b.mesh.visible = b.n > 0;
  if (b.light) { b.mesh.geometry = (warm > 0 ? warm & 1 : b.near) ? b.full : b.light; b.near = false; }      // both reach the graphics chip while warming up
  if (!b.n) return;
  b.mesh.instanceMatrix.needsUpdate = true; b.tint.needsUpdate = true; b.fx.needsUpdate = true;
  b.n = 0;
}

const PREMULT = { transparent: true, depthWrite: false, blending: 0, fog: false, toneMapped: false };   // blending filled in at init
/** A quad drawn `cap` times with four vec4 instance attributes iA..iD (the whole language of sprites and decals). */
function quadBatch(name, cap, geo, material, order) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', geo.attributes.position); g.setIndex(geo.index);
  const attrs = ['iA', 'iB', 'iC', 'iD'].map((k) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a); return a; });
  const mesh = new THREE.Mesh(g, material);
  mesh.name = 'props-' + name; mesh.frustumCulled = false; mesh.renderOrder = order; mesh.visible = false;
  root.add(mesh);
  return { mesh, geo: g, cap, n: 0, attrs, a: attrs[0].array, b: attrs[1].array, c: attrs[2].array, d: attrs[3].array };
}
function flushQuads(q) {
  if (warm > 0 && q.n === 0) { const o = 0; q.a[o + 3] = 0; q.c[o + 3] = 0; q.n = 1; }
  q.geo.instanceCount = q.n; q.mesh.visible = q.n > 0;
  for (let i = 0; i < 4; i++) { const a = q.attrs[i]; a.updateRange.offset = 0; a.updateRange.count = q.n * 4; a.needsUpdate = q.n > 0; }
  q.n = 0;
}
function shader(vertexShader, fragmentShader, uniforms, extra) {
  return new THREE.ShaderMaterial(Object.assign({ vertexShader, fragmentShader, uniforms }, PREMULT, extra || {}));
}

const SPRITE_VS = `
attribute vec4 iA;   // position, size (half extent, m)
attribute vec4 iB;   // beam axis (m, zero for a point), rotation | far-end fade power
attribute vec4 iC;   // colour, alpha
attribute vec4 iD;   // atlas cell, solidity (0 additive .. 1 opaque), minimum size (css px), pull towards the eye (m)
uniform float uPx, uAR;
varying vec2 vUv; varying vec4 vCol; varying vec3 vK;
void main() {
  vec4 mv = modelViewMatrix * vec4(iA.xyz, 1.0);
  vec3 ax = (modelViewMatrix * vec4(iB.xyz, 0.0)).xyz;
  float dist = max(0.05, -mv.z);
  float size = iA.w * max(1.0, iD.z * dist / max(iA.w * uPx, 1e-5));
  vec2 q = position.xy * 0.5 + 0.5;
  vec3 p; float near;
  if (dot(ax, ax) > 1e-8) {
    vec3 at = mv.xyz + ax * q.y;
    p = at + normalize(cross(ax, at) + vec3(1e-6)) * (position.x * size);
    vK = vec3(q.y, iB.w, 1.0);
    near = smoothstep(0.1, 0.9, -at.z);
  } else {
    float k = (dist - min(iD.w, dist * 0.6)) / dist;
    float c = cos(iB.w), s = sin(iB.w);
    p = (mv.xyz + vec3(position.x * c - position.y * s, position.x * s + position.y * c, 0.0) * size) * k;
    vK = vec3(0.0);
    near = smoothstep(0.15 + 0.3 * iA.w, 1.0 + 1.6 * iA.w, dist);
  }
  vec2 t = clamp(q, 0.03, 0.97);
  vUv = vec2((mod(iD.x, 4.0) + t.x) * 0.25, 1.0 - (floor(iD.x * 0.25 + 0.001) + 1.0 - t.y) * 0.5);
  vCol = vec4(iC.rgb * (1.0 - 0.3 * uAR * (1.0 - iD.y)), iC.a * near);   // over a camera image light becomes ink
  vK.z = clamp(iD.y + uAR * 0.7, 0.0, 1.0);
  gl_Position = projectionMatrix * vec4(p, 1.0);
}`;
const SPRITE_FS = `
uniform sampler2D uMap;
varying vec2 vUv; varying vec4 vCol; varying vec3 vK;
void main() {
  vec4 t = texture2D(uMap, vUv);
  float a = t.a * vCol.a * pow(max(1.0 - vK.x, 1e-4), vK.y);
  gl_FragColor = vec4(t.rgb * vCol.rgb * a, a * vK.z);
}`;

const DECAL_VS = `
attribute vec4 iA;   // x, z, radius, rotation
attribute vec4 iB;   // colour A, alpha
attribute vec4 iC;   // colour B, solidity
attribute vec4 iD;   // type, p0, p1, p2 (shadow and aim ring: metres over the floor)
uniform float uY;
varying vec2 vP; varying vec4 vA; varying vec4 vB; varying vec4 vD; varying float vInv;
void main() {
  float c = cos(iA.w), s = sin(iA.w);
  vec2 l = position.xy * 1.25;
  vec2 o = vec2(l.x * c - l.y * s, l.x * s + l.y * c) * iA.z;
  vP = l; vA = iB; vB = iC; vD = iD; vInv = 1.0 / max(iA.z, 1e-3);
  float up = iD.x < 0.5 || abs(iD.x - 5.0) < 0.5 ? iD.w : 0.0;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(iA.x + o.x, uY + up, iA.y + o.y, 1.0);
}`;
// r = 1 on the nominal radius, m = one metre in local units, a01 = compass angle 0..1 (0 north, clockwise).
const DECAL_FS = `
uniform float uTime, uAR;
varying vec2 vP; varying vec4 vA; varying vec4 vB; varying vec4 vD; varying float vInv;
float aa(float d, float w) { return 1.0 - smoothstep(-w, w, d); }
float h2(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float noise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f); return mix(mix(h2(i), h2(i + vec2(1.0, 0.0)), f.x), mix(h2(i + vec2(0.0, 1.0)), h2(i + vec2(1.0, 1.0)), f.x), f.y); }
float ring(float r, float rc, float hw, float w) { float h = max(hw, w * 0.75); return 1.0 - smoothstep(h - w, h + w, abs(r - rc)); }
void main() {
  float r = length(vP);
  if (r > 1.24) discard;
  float w = fwidth(r) * 0.8 + 1e-4, m = vInv, wm = w / m;
  float a01 = fract(atan(vP.x, -vP.y) / 6.2831853 + 1.0);
  int ty = int(vD.x + 0.5);
  vec3 c = vA.rgb; float a = 0.0, under = 0.0; float solid = clamp(vB.a + uAR * 0.72, 0.0, 1.0);
  if (ty == 0) {                                   // blob shadow
    c = vec3(0.0); a = exp(-r * r * 3.4) * (1.0 - smoothstep(0.85, 1.2, r)); solid = 1.0;
  } else if (ty == 1) {                            // zone: a ring painted on the ground. p0 capture progress, p1 reveal sweep, p2 contested
    vec2 g = vP / m;                               // metres
    float worn = 0.62 + 0.38 * smoothstep(0.18, 0.62, noise(g * 5.0) * 0.6 + noise(g * 21.0) * 0.4);
    float rim = ring(r, 1.0 - 0.06 * m, 0.06 * m, w);
    float ticks = aa(abs(r - (1.0 - 0.25 * m)) - 0.10 * m, w) * step(abs(fract(a01 * 36.0 + 0.5) - 0.5), 0.05);
    float lane = aa(abs(r - (1.0 - 0.52 * m)) - 0.10 * m, w), on = step(0.002, vD.y) * (1.0 - vD.w), took = aa(a01 - vD.y, 0.002) * on;
    float flick = step(0.5, fract(a01 * 6.0 + uTime * 0.25));    // contested: both colours in turn
    c = mix(vA.rgb, vB.rgb, lane * took); c = mix(c, mix(vA.rgb, vB.rgb, flick), vD.w);
    float shown = clamp(aa(a01 - vD.z, 0.004) + step(0.999, vD.z), 0.0, 1.0);
    a = max(max(rim * 0.92, ticks * 0.75), lane * max(took * 0.92, max(vD.w * 0.8, 0.10))) * worn * shown;
    solid = 1.0; under = 0.0;
  } else if (ty == 2) {                            // supply pick-up ring: p0 clock, p1 reveal
    float seg = step(0.12, abs(fract(a01 * 4.0) - 0.5));
    a = ring(r, 1.0 - 0.02 * m, 0.02 * m, w) * seg * vD.z; under = ring(r, 1.0 - 0.02 * m, 0.07 * m, w) * seg * vD.z;
  } else if (ty == 3) {                            // landing marker: p0 descent progress
    float dash = step(0.5, fract(a01 * 12.0));
    a = max(ring(r, 1.0 - 0.025 * m, 0.025 * m, w) * dash, ring(r, max(1.0 - vD.y, 0.05), 0.02 * m, w) * 0.7); under = a * 0.7;
  } else if (ty == 4) {                            // airstrike designator: p0 warning progress, p1 danger to me
    float p = vD.y;
    float rim = ring(r, 1.0 - 0.06 * m, 0.05 * m, w) * step(0.3, fract(a01 * 40.0));
    float cd = ring(r, 1.0 - p, 0.05 * m, w) * step(p, 0.999);
    float cx = min(abs(vP.x), abs(vP.y)) / m;
    float cross = aa(cx - 0.05, wm) * aa(r - 1.2 * m, w) * (1.0 - aa(r - 0.4 * m, w));
    a = max(max(rim, cross), cd * 0.8); c = mix(vA.rgb, vB.rgb, max(cross, cd)); a *= mix(0.5, 0.95, vD.z); under = ring(r, 1.0 - 0.06 * m, 0.16 * m, w);
  } else if (ty == 5) {                            // my aim reticle
    float seg = step(0.09, abs(fract(a01 * 4.0) - 0.5));
    a = max(ring(r, 0.84, 0.04, w) * seg, aa(r - 0.09, w) * 0.9); under = ring(r, 0.84, 0.12, w);
  } else if (ty == 6) {                            // shock ring: p0 progress, p1 thickness (m)
    float rc = mix(0.12, 1.0, vD.y);
    a = (ring(r, rc, vD.z * m, w * 1.5) + 0.25 * aa(r - rc, w) * r / max(rc, 0.05)) * (1.0 - vD.y) * (1.0 - vD.y);
  } else {                                         // owner tag: thin broken ring under a turret or a live grenade
    float seg = step(0.06, abs(fract(a01 * 3.0 + vD.y) - 0.5));
    a = ring(r, 0.95, 0.016 * m, w) * seg; under = ring(r, 0.95, 0.07 * m, w) * seg;
  }
  a *= vA.a;
  float cover = a * solid;                         // over a camera image a faint dark disc keeps bright markings readable
  gl_FragColor = vec4(c * a, cover + uAR * 0.36 * under * vA.a * (1.0 - cover));
}`;

/** Sprite: x,y,z, half size (m), colour object, alpha, cell, solidity, min css px, rotation, pull towards the eye. */
function spr(x, y, z, size, c, a, cell, solid, minPx, rot, pull) {
  const q = sprites; if (q.n >= q.cap || a <= 0.003) return;
  const o = q.n++ * 4;
  q.a[o] = x; q.a[o + 1] = y; q.a[o + 2] = z; q.a[o + 3] = size;
  q.b[o] = 0; q.b[o + 1] = 0; q.b[o + 2] = 0; q.b[o + 3] = rot || 0;
  q.c[o] = c.r; q.c[o + 1] = c.g; q.c[o + 2] = c.b; q.c[o + 3] = a;
  q.d[o] = cell; q.d[o + 1] = solid; q.d[o + 2] = minPx || 0; q.d[o + 3] = pull || 0;
}
/** Beam from x,y,z along ax,ay,az (metres), half width, colour, alpha, solidity, fade power towards the far end, min px. */
function beam(x, y, z, ax, ay, az, hw, c, a, solid, fade, minPx) {
  const q = sprites; if (q.n >= q.cap || a <= 0.003) return;
  const o = q.n++ * 4;
  q.a[o] = x; q.a[o + 1] = y; q.a[o + 2] = z; q.a[o + 3] = hw;
  q.b[o] = ax; q.b[o + 1] = ay; q.b[o + 2] = az; q.b[o + 3] = fade || 0;
  q.c[o] = c.r; q.c[o + 1] = c.g; q.c[o + 2] = c.b; q.c[o + 3] = a;
  q.d[o] = CELL.beam; q.d[o + 1] = solid; q.d[o + 2] = minPx || 0; q.d[o + 3] = 0;
}
function decal(type, x, z, radius, rot, c, a, c2, solid, p0, p1, p2) {
  const q = decals; if (q.n >= q.cap || a <= 0.003) return;
  const o = q.n++ * 4;
  q.a[o] = x; q.a[o + 1] = z; q.a[o + 2] = radius; q.a[o + 3] = rot;
  q.b[o] = c.r; q.b[o + 1] = c.g; q.b[o + 2] = c.b; q.b[o + 3] = a;
  q.c[o] = c2.r; q.c[o + 1] = c2.g; q.c[o + 2] = c2.b; q.c[o + 3] = solid;
  q.d[o] = type; q.d[o + 1] = p0 || 0; q.d[o + 2] = p1 || 0; q.d[o + 3] = p2 || 0;
}
function buildBatches() {
  const art = solidMaps(); solidMat = makeSolidMaterial(art.map, art.rm); depthMat = makeDepthMaterial();
  solidBatch('leg', geoLeg(), 36, true); solidBatch('body', geoBody(), 12, true); solidBatch('gun', geoGun(), 12, true); solidBatch('barrel', geoBarrel(), 24, true);
  solidBatch('crate', geoCase(false), 6, true); solidBatch('med', geoCase(true), 6, true); solidBatch('chute', geoChute(), 6, true); solidBatch('post', geoPost(), POSTS * 2, false);
  solidBatch('nade', geoThrown('nade', 1), 12, true); solidBatch('flash', geoThrown('flash', 1), 12, true); lighter('nade', geoThrown('nade', 2)); lighter('flash', geoThrown('flash', 2)); solidBatch('rocket', geoRocket(), 6, false);

  PREMULT.blending = THREE.CustomBlending; PREMULT.blendEquation = THREE.AddEquation; PREMULT.blendSrc = THREE.OneFactor; PREMULT.blendDst = THREE.OneMinusSrcAlphaFactor;
  const quad = new THREE.PlaneGeometry(2, 2);
  const smap = texture(paintSpriteAtlas(), false);
  decals = quadBatch('decals', 64, quad, shader(DECAL_VS, DECAL_FS, { uTime: { value: 0 }, uAR: { value: 0 }, uY: { value: 0.03 } },
    { extensions: { derivatives: true }, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, side: THREE.DoubleSide }), -1);
  sprites = quadBatch('sprites', 720, quad, shader(SPRITE_VS, SPRITE_FS, { uMap: { value: smap }, uPx: { value: 400 }, uAR: { value: 0 } }, { side: THREE.DoubleSide }), 3);
}

// ---------- matrix scratch ----------
let _zero, mBase, mA, mB, mC, _s, _v, _v2, _q, _q2, _ax, FWD;
function scratch() {
  _zero = new THREE.Matrix4().makeScale(0, 0, 0); mBase = new THREE.Matrix4(); mA = new THREE.Matrix4(); mB = new THREE.Matrix4(); mC = new THREE.Matrix4(); _s = new THREE.Matrix4();
  _v = new THREE.Vector3(); _v2 = new THREE.Vector3(); _q = new THREE.Quaternion(); _q2 = new THREE.Quaternion(); _ax = new THREE.Vector3(); FWD = new THREE.Vector3(0, 0, -1);
}
const mT = (m, x, y, z) => m.multiply(_s.makeTranslation(x, y, z));
const mRX = (m, a) => m.multiply(_s.makeRotationX(a));
const mRY = (m, a) => m.multiply(_s.makeRotationY(a));
const mRZ = (m, a) => m.multiply(_s.makeRotationZ(a));
const mS = (m, x, y, z) => m.multiply(_s.makeScale(x, y, z));

// ============================================================ particles (smoke puffs and sparks)
const PN = 320;
const pKind = new Uint8Array(PN), pX = new Float32Array(PN), pY = new Float32Array(PN), pZ = new Float32Array(PN), pVX = new Float32Array(PN), pVY = new Float32Array(PN), pVZ = new Float32Array(PN);
const pAge = new Float32Array(PN), pLife = new Float32Array(PN), pS0 = new Float32Array(PN), pS1 = new Float32Array(PN), pRot = new Float32Array(PN), pHeat = new Float32Array(PN), pTone = new Float32Array(PN), pA = new Float32Array(PN), pHue = new Uint8Array(PN);
const HUES = [null, 'red', KIND.energy, KIND.health, KIND.overcharge];                       // 0: plain smoke; else marking smoke of that colour
let pNext = 0;
function particle(kind, x, y, z, vx, vy, vz, life, s0, s1, heat, tone, a, hue) {
  let i = pNext;
  for (let k = 0; k < PN && pKind[i]; k++) i = (i + 1) % PN;             // oldest slot is recycled when the pool is full
  pNext = (i + 1) % PN;
  pKind[i] = kind; pX[i] = x; pY[i] = y; pZ[i] = z; pVX[i] = vx; pVY[i] = vy; pVZ[i] = vz;
  pAge[i] = 0; pLife[i] = life; pS0[i] = s0; pS1[i] = s1; pRot[i] = rr(-0.7, 0.7); pHeat[i] = heat; pTone[i] = tone; pA[i] = a; pHue[i] = hue || 0;
}
/** Soft smoke puff. heat > 0 starts it as glowing exhaust; tone 0 dark soot .. 1 pale; a = opacity. */
const smoke = (x, y, z, vx, vy, vz, life, s0, s1, heat, tone, a, hue) => particle(1, x, y, z, vx, vy, vz, life, s0, s1, heat, tone, a === undefined ? 1 : a, hue);
/** Dust knocked up in a low ring. */
function dust(n, x, z, r, v, a) { for (let i = 0; i < n; i++) { const t = (i + rnd()) / n * TAU, c = Math.cos(t), s = Math.sin(t); smoke(x + c * r, 0.08, z + s * r, c * v, rr(0.15, 0.4), s * v, rr(0.6, 1.1), 0.12, rr(0.35, 0.6), 0, 0.95, a); } }
function sparks(n, x, y, z, speed, up) {
  if (calm) n = Math.ceil(n * CALM.count);
  for (let i = 0; i < n; i++) {
    const a = rnd() * TAU, e = rr(-0.2, 1), h = Math.sqrt(1 - Math.min(1, e * e)), v = speed * rr(0.45, 1);
    particle(2, x, y, z, Math.cos(a) * h * v, e * v + up, Math.sin(a) * h * v, rr(0.3, 0.7), 0.012, 0, 0, 0, 1);
  }
}
const _pc = { r: 0, g: 0, b: 0 };
function drawParticles(dt) {
  const hot = rgb(C.hot), pale = rgb(C.smoke), soot = rgb(C.soot);
  for (let i = 0; i < PN; i++) {
    const kind = pKind[i]; if (!kind) continue;
    const age = (pAge[i] += dt), u = age / pLife[i];
    if (u >= 1) { pKind[i] = 0; continue; }
    if (kind === 1) {
      const drag = Math.exp(-1.6 * dt);
      pVX[i] *= drag; pVZ[i] *= drag; pVY[i] = pVY[i] * drag + 0.5 * dt;
      pX[i] += pVX[i] * dt; pY[i] += pVY[i] * dt; pZ[i] += pVZ[i] * dt;
      const h = Math.max(0, 1 - age / 0.08) * pHeat[i] * dim, tn = pTone[i], k = 1 - (1 - u) * (1 - u);
      _pc.r = lerp(lerp(soot.r, pale.r, tn), hot.r * 1.25, h); _pc.g = lerp(lerp(soot.g, pale.g, tn), hot.g, h); _pc.b = lerp(lerp(soot.b, pale.b, tn), hot.b * 0.8, h);
      const hue = pHue[i]; if (hue) { const c = rgb(hue === 1 ? C.red : HUES[hue]), l = 0.75 + 0.35 * u; _pc.r = c.r * l + 0.1; _pc.g = c.g * l + 0.1; _pc.b = c.b * l + 0.1; }
      spr(pX[i], pY[i], pZ[i], lerp(pS0[i], pS1[i], k), _pc, pA[i] * (0.7 + 0.3 * h) * sat(age * 28) * (1 - u) * (1 - 0.5 * u), CELL.smoke, 1 - 0.75 * h, 0, pRot[i] * (1 + age * 0.35), 0);
    } else {
      pVY[i] -= 9.8 * dt;
      pX[i] += pVX[i] * dt; pY[i] += pVY[i] * dt; pZ[i] += pVZ[i] * dt;
      if (pY[i] < 0.03 && pVY[i] < 0) { pY[i] = 0.03; pVY[i] *= -0.35; pVX[i] *= 0.6; pVZ[i] *= 0.6; }
      beam(pX[i], pY[i], pZ[i], -pVX[i] * 0.04, -pVY[i] * 0.04, -pVZ[i] * 0.03, 0.012, hot, 1.3 * (1 - u * u) * dim, 0, 0.6, 1.3);
    }
  }
}

// ============================================================ turrets
const turrets = [], tombs = new Array(16).fill(''), tombT = new Float32Array(16); let tombAt = 0;
const newTurret = () => ({ on: false, id: '', st: DEPLOY, t0: 0, x: 0, z: 0, yaw: 0, yawT: 0, yaw0: 0, hp: TURRET_HP, owner: null, team: 0, seen: 0, lostAt: -1,
  rec: [0, 0], shots: 0, flashAt: -9, flashK: 0, flashRot: 0, kick: 0, trAt: -9, trOn: false, tx: 0, ty: 0, tz: 0, sparkAt: 0, smokeAt: 0, hitAt: -9, seed: 0, leanAz: 0,
  mx: [0, 0], my: [0, 0], mz: [0, 0] });
function findTurret(id) { for (let i = 0; i < turrets.length; i++) if (turrets[i].on && turrets[i].id === id) return turrets[i]; return null; }
/** Removed a moment ago: a snapshot that still lists it is stale, not a new one. */
function buried(id) { for (let i = 0; i < tombs.length; i++) if (tombs[i] === id && T - tombT[i] < 3) return true; return false; }
function bury(o) { o.on = false; tombs[tombAt] = o.id; tombT[tombAt] = T; tombAt = (tombAt + 1) % tombs.length; }
function spawnTurret(e) {
  let t = null; for (let i = 0; i < turrets.length && !t; i++) if (!turrets[i].on) t = turrets[i];
  if (!t) return null;
  t.on = true; t.id = e.id; t.st = DEPLOY; t.t0 = T; t.x = e.x; t.z = e.z; t.yaw = t.yawT = t.yaw0 = e.yaw || 0; t.hp = e.hp == null ? TURRET_HP : e.hp;
  t.owner = e.owner; t.team = e.team || 0; t.lostAt = -1; t.rec[0] = t.rec[1] = 0; t.shots = 0; t.flashAt = t.trAt = t.hitAt = -9; t.kick = 0;
  t.sparkAt = t.smokeAt = 0; t.seed = rnd() * 100; t.leanAz = rnd() * TAU;
  return t;
}
function setTurretState(t, st) { t.st = st; t.t0 = T; }
function syncTurrets() {
  const list = (G.ents && G.ents.turrets) || EMPTY;
  for (let i = 0; i < list.length; i++) {
    const e = list[i]; if (!e || e.id == null) continue;
    let t = findTurret(e.id);
    if (!t) { if (buried(e.id)) continue; t = spawnTurret(e); if (!t) continue; }
    t.seen = stamp;
    if (t.st >= DYING) continue;
    if (e.hp < t.hp - 0.5) t.hitAt = T;
    t.x = e.x; t.z = e.z; t.yawT = e.yaw || 0; t.hp = e.hp == null ? t.hp : e.hp; t.owner = e.owner; t.team = e.team || 0;
  }
  for (let i = 0; i < turrets.length; i++) {
    const t = turrets[i]; if (!t.on || t.st >= DYING) continue;
    if (t.seen === stamp) t.lostAt = -1;
    else if (t.lostAt < 0) t.lostAt = T;
    else if (T - t.lostAt > 0.3) setTurretState(t, EXPIRING);            // gone without a word: fold up quietly
  }
}
function onTurret(e) {
  if (!ready || !e) return;
  const t = findTurret(e.id); if (!t) return;
  if (e.op === 'fire') { if (t.st <= LIVE) fireTurret(t, e); }
  else if (e.op === 'die') { if (t.st !== DYING && !(t.st === EXPIRING && T - t.t0 > 0.5)) wreckTurret(t); }
  else if (e.op === 'expire') { if (t.st <= LIVE) setTurretState(t, EXPIRING); }
}
function fireTurret(t, e) {
  const k = t.shots++ & 1;
  t.rec[k] = 1; t.flashK = k; t.flashAt = T; t.flashRot = rnd() * TAU; t.kick = 1; t.trAt = T;
  let ok = readPoint(e.to);
  if (!ok && typeof e.to === 'string') { const p = G.players.get(e.to); if (p) { _pt.x = p.rx == null ? p.x : p.rx; _pt.y = 1.15; _pt.z = p.rz == null ? p.z : p.rz; ok = true; } }
  t.trOn = ok;
  if (!ok) return;
  t.tx = _pt.x; t.ty = _pt.y; t.tz = _pt.z;
  if (len2(t.tx - t.x, t.tz - t.z) > 0.6) { t.yawT = bearing(t.x, t.z, t.tx, t.tz); t.yaw += angDiff(t.yawT, t.yaw) * 0.8; }   // the barrels must point where the bolt goes
}
function wreckTurret(t) {
  setTurretState(t, DYING);
  sparks(8 + quality * 5, t.x, HEAD_Y, t.z, 4.5, 1.5);
  for (let i = 0; i < 4 + quality * 2; i++) smoke(t.x + rr(-0.15, 0.15), HEAD_Y + rr(0, 0.3), t.z + rr(-0.15, 0.15), rr(-0.5, 0.5), rr(0.6, 1.6), rr(-0.5, 0.5), rr(1.2, 2), 0.16, 0.75, 1, 0.4);
}

function drawTurret(t, dt) {
  const age = T - t.t0, col = rgb(sideColour(t.owner, t.team)), hpK = sat(t.hp / TURRET_HP), white = rgb(C.white);
  let splay = A_OPEN, pitch = 0, slide = 0, lift = 0, glow = 1, fade = 1, dark = (1 - hpK) * 0.45, lean = 0, roll = 0, droop = 0, twitch = 0, slump = 0, ember = 0;
  if (t.st === DEPLOY) {                                 // drop in, legs swing out, gun unfolds, eye boots
    const g = sat((age - 0.36) / 0.4), b = sat((age - 0.62) / 0.33);
    lift = (1 - smooth(sat(age / 0.16))) * 0.5;
    splay = lerp(A_FOLD, A_OPEN, backOut(sat((age - 0.14) / 0.42)));
    pitch = lerp(FOLD_PITCH, 0, backOut(smooth(g))); slide = (1 - smooth(g)) * 0.15;
    glow = b <= 0 ? 0 : b >= 1 ? 1 : calm || Math.sin(b * 42) > -0.3 ? b : 0.08;
    if (age >= 0.98) setTurretState(t, LIVE);
  } else if (t.st === LIVE) {
    pitch = Math.sin(T * 1.3 + t.seed) * 0.008;
    if (hpK < 0.4) {                                     // failing: sparks, smoke, an ember inside, a stutter in the eye and the servos
      const n = Math.sin(T * 31 + t.seed) * Math.sin(T * 17.3 + t.seed * 2);
      glow = calm ? 0.5 : n > 0.55 ? 0.12 : 0.65 + 0.35 * n; twitch = (n > 0.7 ? 1 : 0) * 0.05 * Math.sin(T * 90);
      droop = 0.17; pitch -= 0.06; ember = calm ? 0.35 : 0.6 + 0.4 * Math.sin(T * 23 + t.seed) * Math.sin(T * 7.1 + t.seed);
      if (T >= t.sparkAt) { sparks(3 + quality * 2, t.x + rr(-0.1, 0.1), HEAD_Y + rr(-0.05, 0.12), t.z + rr(-0.1, 0.1), 2.8, 1.3); t.sparkAt = T + rr(0.15, 0.5); t.hitAt = T - 0.1; }
      if (T >= t.smokeAt) { smoke(t.x + rr(-0.06, 0.06), HEAD_Y + 0.2, t.z + rr(-0.06, 0.06), rr(-0.2, 0.2), rr(0.7, 1.1), rr(-0.2, 0.2), rr(1, 1.5), 0.08, 0.42, 0, 0.45); t.smokeAt = T + (quality ? 0.1 : 0.22); }
    } else if (hpK < 0.7 && T >= t.sparkAt) { sparks(2, t.x, HEAD_Y, t.z, 2, 1); t.sparkAt = T + rr(1.4, 3.2); }
  } else if (t.st === DYING) {                           // wreck: slumped, charred, burning out, then dissolves
    const k = backOut(sat(age / 0.32));
    lean = 0.17 * k; pitch = -0.46 * k; roll = 0.26 * k; droop = 0.3 * k; slump = 0.1 * k; slide = 0.05 * k;
    dark = lerp(dark, 0.9, sat(age / 0.25)); glow = calm ? 0.5 * sat(1 - age / 0.4) : age < 0.4 && Math.sin(age * 70) > 0.2 ? 0.7 : 0;
    fade = 1 - sat((age - 3.1) / 0.9);
    ember = Math.max(0, 1 - age / 2.4) * (calm ? 0.35 : 0.65 + 0.35 * Math.sin(T * 29 + t.seed) * Math.sin(T * 11.3));
    if (age < 2.8 && T >= t.smokeAt) { smoke(t.x + rr(-0.1, 0.1), HEAD_Y - 0.12, t.z + rr(-0.1, 0.1), rr(-0.25, 0.25), rr(0.8, 1.5), rr(-0.25, 0.25), rr(1.2, 2), 0.12, 0.7, age < 0.6 ? 0.8 : 0, 0.4); t.smokeAt = T + (quality ? 0.075 : 0.17) + age * 0.04; }
    if (age < 1.5 && T >= t.sparkAt) { sparks(3 + quality * 2, t.x, HEAD_Y - 0.1, t.z, 3, 1.4); t.sparkAt = T + rr(0.15, 0.4); }
    if (age > 4) { bury(t); return; }
  } else {                                               // expiring: power down, fold, dissolve
    const g = smooth(sat((age - 0.1) / 0.4));
    glow = calm ? sat(1 - age / 0.3) : age < 0.3 ? (Math.sin(age * 60) > 0 ? 1 : 0.1) : 0;
    pitch = FOLD_PITCH * g; slide = 0.15 * g;
    splay = lerp(A_OPEN, A_FOLD, smooth(sat((age - 0.4) / 0.45)));
    fade = 1 - sat((age - 0.72) / 0.4);
    if (age > 1.14) { bury(t); return; }
  }
  t.yaw += angDiff(t.yawT, t.yaw) * (1 - Math.exp(-12 * dt));
  t.rec[0] *= Math.exp(-15 * dt); t.rec[1] *= Math.exp(-15 * dt); t.kick *= Math.exp(-18 * dt);
  const flinch = Math.max(0, 1 - (T - t.hitAt) / 0.18), hubY = LEG_L * Math.sin(splay + slump) + PAD_H;

  mBase.makeTranslation(t.x, lift, t.z); mS(mBase, TZ, TZ, TZ);
  if (lean) mBase.multiply(_s.makeRotationAxis(_ax.set(Math.cos(t.leanAz), 0, Math.sin(t.leanAz)), lean));
  for (let k = 0; k < 3; k++) {
    mA.copy(mBase); mT(mA, 0, hubY, 0); mRY(mA, Math.PI / 2 - (t.yaw0 * DEG + LEG_AZ[k])); mT(mA, LEG_R0, 0, 0); mRZ(mA, -(splay + slump));
    put(B.leg, mA, col, fade, glow, dark);
  }
  mA.copy(mBase); mT(mA, 0, hubY, 0); mRY(mA, -t.yaw * DEG + twitch + flinch * 0.05 * Math.sin(T * 80));
  put(B.body, mA, col, fade, glow, dark);
  mB.copy(mA); mT(mB, 0, TRUN, 0); mRX(mB, pitch + t.kick * 0.03 - flinch * 0.03); if (roll) mRZ(mB, roll);
  put(B.gun, mB, col, fade, glow * (1 + 1.2 * dim * Math.max(0, 1 - (T - t.flashAt) / 0.12)), dark);
  for (let k = 0; k < 2; k++) {
    const sx = k ? BARREL_X : -BARREL_X, back = slide + t.rec[k] * 0.09 + (t.st === DYING && k ? 0.07 : 0);
    mC.copy(mB); mT(mC, sx, BARREL_Y, MANTLET_Z + back); if (droop && !k) mRX(mC, -droop);
    put(B.barrel, mC, col, fade, 0, dark);
    _v.set(sx, BARREL_Y, MUZZLE_Z + back).applyMatrix4(mB); t.mx[k] = _v.x; t.my[k] = _v.y; t.mz[k] = _v.z;
  }
  const live = fade * glow, e = mB.elements;
  decal(DEC.shadow, t.x, t.z, (0.3 + 0.75 * Math.cos(splay)) * TZ, 0, rgb(0), softShadow * fade * (1 - lift), rgb(0), 1, 0, 0, 0);
  if (t.st === DEPLOY && age >= 0.16 && age - dt < 0.16) dust(4 + quality * 2, t.x, t.z, 0.3, 0.9, 0.35);
  if (ember > 0.02) {                                    // something is burning inside
    _v.set(0.02, 0.03, 0.02).applyMatrix4(mB);
    spr(_v.x, _v.y, _v.z, 0.12 + 0.08 * ember, rgb(C.fire), 0.7 * ember * fade, CELL.glow, 0, 2, 0, 0.36);
    spr(_v.x, _v.y + 0.05, _v.z, 0.05, rgb(C.hot), 0.9 * ember * fade, CELL.glow, 0, 1.4, 0, 0.38);
  }
  if (live <= 0.01) return;
  // lights: the eye looks where the gun looks; the mast light and the painted bands keep the owner readable from any side
  _v.set(EYE_P[0], EYE_P[1], EYE_P[2]).applyMatrix4(mB);
  const dx = cam.x - _v.x, dy = cam.y - _v.y, dz = cam.z - _v.z, dl = len3(dx, dy, dz) || 1, facing = (-e[8] * dx - e[9] * dy - e[10] * dz) / (dl * TZ);
  const look = sat((facing + 0.15) / 0.75), boost = Math.max(0, 1 - (T - t.flashAt) / 0.12);
  spr(_v.x, _v.y, _v.z, 0.065 + 0.02 * boost, col, 0.8 * live * look, CELL.glow, 0.1, 2.2, 0, 0.3);
  _v.set(MAST_P[0], MAST_P[1], MAST_P[2]).applyMatrix4(mB);
  const blink = (T * 0.7 + t.seed) % 1 < 0.14 ? 1 : 0.55;
  spr(_v.x, _v.y, _v.z, 0.03, col, live * blink, CELL.glow, 0.1, 1.8, 0, 0.1);
  drawTurretFire(t);
}
function drawTurretFire(t) {
  const k = t.flashK, x = t.mx[k], y = t.my[k], z = t.mz[k], fa = T - t.flashAt, ta = T - t.trAt;
  if (fa < 0.05) {
    const u = fa / 0.05;
    spr(x, y, z, 0.26 * (1 - 0.35 * u) * wide, rgb(C.hot), (1 - u) * dim, CELL.muzzle, 0.2, 4, t.flashRot, 0.16);
    spr(x, y, z, 0.42 * wide, rgb(C.fire), 0.4 * (1 - u) * dim, CELL.glow, 0, 4, 0, 0.1);
  }
  if (ta > 0.3) return;
  let dx, dy, dz;                                        // its round: a short hot streak from the muzzle to the target, or 14 m down the barrel
  if (t.trOn) { dx = t.tx - x; dy = t.ty - y; dz = t.tz - z; } else { const e = mB.elements, k = 14 / TZ; dx = -e[8] * k; dy = -e[9] * k; dz = -e[10] * k; }
  const len = len3(dx, dy, dz) || 1, head = Math.max(ta * 300, Math.min(len * 0.6, 3)), tail = Math.max(0, head - 1.8);      // seen for one frame at least
  if (tail >= len) return;
  const a0 = tail / len, a1 = Math.min(1, head / len), sx = dx * (a1 - a0), sy = dy * (a1 - a0), sz = dz * (a1 - a0);
  beam(x + dx * a1, y + dy * a1, z + dz * a1, -sx, -sy, -sz, 0.03, rgb(C.fire), 0.5 * dim, 0.1, 1.1, 1.8);
  beam(x + dx * a1, y + dy * a1, z + dz * a1, -sx, -sy, -sz, 0.011, rgb(C.hot), 0.95 * dim, 0.2, 0.7, 1);
}

// ============================================================ supply drops
const drops = [];
const newDrop = () => ({ on: false, id: '', kind: 'energy', st: FALL, t0: 0, born: 0, eta: 6, h0: DROP_H, h: DROP_H, x: 0, z: 0, chute: true, wind: 0, spin: 0, seed: 0, seen: 0, ever: false, lostAt: -1, quiet: false, smokeAt: 0 });
function findDrop(id) { for (let i = 0; i < drops.length; i++) if (drops[i].on && drops[i].id === id) return drops[i]; return null; }
function spawnDrop(id, kind, x, z) {
  let d = null; for (let i = 0; i < drops.length && !d; i++) if (!drops[i].on) d = drops[i];
  if (!d) return null;
  d.on = true; d.id = id; d.kind = KIND[kind] ? kind : 'energy'; d.x = +x || 0; d.z = +z || 0; d.st = FALL; d.t0 = d.born = T; d.eta = 6; d.h0 = d.h = DROP_H;
  d.chute = true; d.wind = rnd() * TAU; d.spin = rnd() * TAU; d.seed = rnd() * 50; d.ever = false; d.lostAt = -1; d.seen = 0; d.quiet = false;
  return d;
}
function settleDrop(d, already) { d.st = GROUND; d.t0 = already ? T - 9 : T; d.h = 0; if (already) { d.chute = false; d.born = T; d.eta = 0; } }
/** The host says it has landed: finish the descent quickly from wherever it is. */
function landDrop(d) { if (d.h > 0.6) { d.h0 = d.h; d.t0 = T; d.eta = 0.3; } else settleDrop(d, false); }
function onDrop(e) {
  if (!ready || !e || e.id == null) return;
  let d = findDrop(e.id);
  if (e.op === 'call') {
    if (!d) d = spawnDrop(e.id, e.kind, e.x, e.z);
    if (d) { d.st = FALL; d.t0 = T; d.eta = e.eta > 0.2 ? e.eta : 6; d.h0 = d.h = DROP_H; d.chute = true; }
  } else if (e.op === 'land') {
    if (!d) { d = spawnDrop(e.id, e.kind, e.x, e.z); if (d) settleDrop(d, true); } else if (d.st === FALL) landDrop(d);
  } else if (e.op === 'pick' && d && d.st !== PICKED) { d.st = PICKED; d.t0 = T; d.quiet = false; }
}
function syncDrops() {
  const list = (G.ents && G.ents.drops) || EMPTY;
  for (let i = 0; i < list.length; i++) {
    const e = list[i]; if (!e || e.id == null) continue;
    let d = findDrop(e.id);
    if (!d) {                                            // late joiner, or the call event was missed
      if (buried(e.id)) continue;
      d = spawnDrop(e.id, e.kind, e.x, e.z); if (!d) continue;
      if (e.state === 'ground') settleDrop(d, true); else { d.eta = 3; d.h0 = d.h = DROP_H * 0.5; }
    }
    d.seen = stamp; d.ever = true;
    if (d.st === PICKED) continue;
    d.x = e.x; d.z = e.z; if (KIND[e.kind]) d.kind = e.kind;
    if (d.st === FALL && e.state === 'ground') landDrop(d);
  }
  for (let i = 0; i < drops.length; i++) {
    const d = drops[i]; if (!d.on || d.st === PICKED) continue;
    if (d.seen === stamp) { d.lostAt = -1; continue; }
    if (!d.ever) { if (T - d.born > d.eta + 4) bury(d); continue; }      // announced but never confirmed
    if (d.lostAt < 0) d.lostAt = T; else if (T - d.lostAt > 0.6) { d.st = PICKED; d.t0 = T; d.quiet = true; }   // timed out, nobody took it
  }
}
/** The case itself, whichever it is. */
const putCase = (d, m, c, fade) => put(d.kind === 'health' ? B.med : B.crate, m, c, fade, 1, 0);
/** What is in it, floating small above it; far away it stands a little higher, clear of whoever is in front. */
function dropIcon(d, y, a) {
  const l = len2(d.x - cam.x, d.z - cam.z), far = smooth(sat((l - 12) / 14));
  spr(d.x, y + 0.42 + 1.0 * far, d.z, 0.14 + 0.05 * far, rgb(C.white), 0.92 * a * sat((l - 0.8) / 1.2), CELL[d.kind], 1, 9, 0, 0.3);
}
/** Marking smoke out of the cartridge on the lid: thick while it is new, then a thread that still shows the way. */
function signal(d, age) {
  if (T < d.smokeAt) return;
  const k = age < 14 ? 1 : 0.55, near = len2(d.x - cam.x, d.z - cam.z) < 3.5 ? 0.35 : 1;                   // never a curtain in front of whoever picks it up
  d.smokeAt = T + (quality ? 0.17 : 0.34) / k;
  smoke(d.x + 0.3 * Math.cos(d.spin) + rr(-0.02, 0.02), 0.5, d.z - 0.3 * Math.sin(d.spin) + rr(-0.02, 0.02), Math.cos(d.wind) * 0.35 + rr(-0.1, 0.1), rr(1.5, 2.6), Math.sin(d.wind) * 0.35 + rr(-0.1, 0.1), rr(2.2, 3.2), 0.08, rr(0.65, 1.0), 0, 0.9, 0.62 * k * near, SIGNAL[d.kind]);
}
function drawDrop(d, dt) {
  const kc = rgb(KIND[d.kind]), age = T - d.t0, black = rgb(0), paint = rgb(C.paint);
  if (d.st === FALL) {
    const p = sat(age / d.eta);
    d.h = d.h0 * Math.pow(1 - p, 1.12);
    if (p >= 1) { settleDrop(d, false); dust(6 + quality * 3, d.x, d.z, 0.35, 1.5, 0.45); drawDrop(d, 0); return; }
    const k = sat(d.h / 6), ph = T * 2.3 + d.seed, br = 1 + 0.03 * Math.sin(T * 3.1 + d.seed);
    mA.makeTranslation(d.x, d.h, d.z); mT(mA, 0, CHUTE_PIVOT, 0); mRZ(mA, Math.sin(ph) * 0.11 * k); mRX(mA, Math.cos(ph * 0.83) * 0.08 * k); mT(mA, 0, -CHUTE_PIVOT, 0); mRY(mA, d.spin + T * 0.25);
    putCase(d, mA, kc, 1);
    mB.copy(mA); mT(mB, 0, CHUTE_Y, 0); mS(mB, br, 1, br);
    put(B.chute, mB, kc, 1, 0, 0);
    decal(DEC.shadow, d.x, d.z, 0.5 + d.h * 0.05, 0, black, softShadow * (1 - sat(d.h / 14)), black, 1, 0, 0, 0);
    decal(DEC.landing, d.x, d.z, 0.9, 0, paint, 0.6, paint, 0.6, p, 0, 0);
    return;
  }
  if (d.st === GROUND) {
    const sq = age < 0.3 ? Math.sin(sat(age / 0.3) * Math.PI) * 0.05 * (1 - age / 0.3) : 0, seen = sat((T - d.born) / 0.4);
    mA.makeTranslation(d.x, 0, d.z); mRY(mA, d.spin); mS(mA, 1, 1 - sq, 1);
    putCase(d, mA, kc, seen);
    if (d.chute && age < 1.9) {                          // canopy tips over down-wind and deflates
      const c = smooth(sat(age / 1.3));
      mB.makeTranslation(d.x, CHUTE_Y, d.z); mB.multiply(_s.makeRotationAxis(_ax.set(Math.cos(d.wind), 0, Math.sin(d.wind)), c * 1.42)); mRY(mB, d.spin); mS(mB, 1 + 0.3 * c, 1 - 0.7 * c, 1 + 0.3 * c);
      put(B.chute, mB, kc, 1 - sat((age - 0.9) / 0.95), 0, 0);
    }
    decal(DEC.shadow, d.x, d.z, 0.62, 0, black, softShadow * seen, black, 1, 0, 0, 0);
    decal(DEC.supply, d.x, d.z, PICK_R, 0, paint, 0.5 * seen * (1 - smooth(sat((len2(d.x - cam.x, d.z - cam.z) - 9) / 9))), kc, 0.6, 0, 1, 0);
    signal(d, age); dropIcon(d, 0.44, seen * sat((age - 0.2) / 0.4));
    return;
  }
  const u = age / (d.quiet ? 0.9 : 0.32);
  if (u >= 1) { bury(d); return; }
  const f = d.quiet ? 1 - smooth(sat((u - 0.25) / 0.75)) : 1 - smooth(u);      // timed out, or taken: gone, no fireworks
  mA.makeTranslation(d.x, d.h + (d.quiet ? 0 : 0.25 * u), d.z); mRY(mA, d.spin);
  putCase(d, mA, kc, f);
  if (d.quiet && d.h > 0.5) { mB.copy(mA); mT(mB, 0, CHUTE_Y, 0); put(B.chute, mB, kc, f, 0, 0); }
  decal(DEC.shadow, d.x, d.z, 0.62, 0, black, softShadow * f * (1 - sat(d.h / 14)), black, 1, 0, 0, 0);
  if (d.quiet) decal(DEC.supply, d.x, d.z, PICK_R, 0, paint, 0.5 * f, kc, 0.6, 0, 1, 0);
  dropIcon(d, d.h + 0.44, f);
}

// ============================================================ zone
const newZone = () => ({ on: false, x: 0, z: 0, r: 5, t0: 0, dying: false, t1: 0, owner: 0, cap: 0, prog: 0, progT: 0, contested: false, col: { r: 1, g: 1, b: 1 }, pulseAt: -9, pulseC: C.white });
const zones = [newZone(), newZone()];                    // [current, previous (fading)]
/** Ground paint and pennants, not light: a team's colour as it would look out of a tin. */
const PAINT = [C.paint, 0, 0];
for (const t of [1, 2]) { const c = TEAM[t].int; let o = 0; for (const sh of [16, 8, 0]) o |= Math.round(((c >> sh) & 255) * 0.72 + 34) << sh; PAINT[t] = o; }
function zoneColour(team) { return team === 1 || team === 2 ? PAINT[team] : C.paint; }
function startZone(x, z, r) {
  const o = zones[0];
  o.on = true; o.x = x; o.z = z; o.r = r || o.r || MODES.zone.zoneR; o.t0 = T; o.dying = false; o.owner = 0; o.cap = 0; o.prog = o.progT = 0; o.contested = false;
  const c = rgb(C.paint); o.col.r = c.r; o.col.g = c.g; o.col.b = c.b;
}
function retireZone() {
  const o = zones[0]; if (!o.on || o.dying) return;
  zones[0] = zones[1]; zones[1] = o; zones[0].on = false;
  o.dying = true; o.t1 = T;
}
function syncZone() {
  const z = G.ents && G.ents.zone, old = zones[1];
  if (!z) { retireZone(); return; }
  if (old.on && T - old.t1 < 1 && len2(z.x - old.x, z.z - old.z) < 0.75) return;   // stale snapshot of the zone that just moved
  let cur = zones[0];
  if (cur.on && len2(z.x - cur.x, z.z - cur.z) > 0.75) { retireZone(); cur = zones[0]; }
  if (!cur.on) { startZone(z.x, z.z, z.r); cur = zones[0]; }
  cur.r = z.r || cur.r; cur.owner = z.owner | 0; cur.cap = z.cap | 0; cur.progT = sat(+z.prog || 0); cur.contested = !!z.contested;
}
function onZone(e) {
  if (!ready || !e) return;
  const cur = zones[0];
  if (e.op === 'move') { if (e.x != null && e.z != null && !(cur.on && len2(e.x - cur.x, e.z - cur.z) < 0.75)) { const r = cur.r; retireZone(); startZone(e.x, e.z, r); } }
  else if (e.op === 'cap' && cur.on) { cur.pulseAt = T; cur.pulseC = e.team === 1 || e.team === 2 ? TEAM[e.team].int : C.white; }   // ('lost' always comes with a 'cap')
}
function drawZone(o, dt) {
  const out = o.dying ? sat((T - o.t1) / 0.8) : 0, sweep = smooth(sat((T - o.t0) / 0.9));
  if (out >= 1) { o.on = false; return; }
  const target = rgb(zoneColour(o.owner)), k = 1 - Math.exp(-7 * dt), c = o.col, vis = (1 - out) * (1 - out);
  c.r += (target.r - c.r) * k; c.g += (target.g - c.g) * k; c.b += (target.b - c.b) * k;
  o.prog = o.progT < o.prog - 0.3 ? o.progT : o.prog + (o.progT - o.prog) * (1 - Math.exp(-10 * dt));
  const pu = (T - o.pulseAt) / 0.7, flash = pu < 1 ? (1 - pu) * (1 - pu) : 0, r = o.r * (1 - 0.12 * out);
  const a = o.contested ? rgb(PAINT[1]) : c, b = o.contested ? rgb(PAINT[2]) : rgb(zoneColour(o.cap || o.owner));
  const share = o.cap && !o.contested ? o.prog : 0;      // the capturing team's colour is laid round the inner lane
  decal(DEC.zone, o.x, o.z, r, 0, a, 0.9 * vis, b, 1, share, sweep, o.contested ? 1 : 0);
  if (flash > 0) decal(DEC.shock, o.x, o.z, r, 0, rgb(o.pulseC), 0.55, rgb(o.pulseC), 0.3, 0.9 + 0.1 * sat(pu), 0.05, 0);
  for (let i = 0; i < POSTS; i++) {                      // pennants round the ring: seen edge-on from across the yard when paint is not
    const t = (i + 0.5) / POSTS * TAU, up = smooth(sat((T - o.t0 - i * 0.05) / 0.5)) * (1 - out); if (up < 0.02) continue;
    const k2 = o.contested ? (i & 1 ? 2 : 1) : share > (i + 0.5) / POSTS ? o.cap : o.owner;
    mA.makeTranslation(o.x + Math.sin(t) * r, (up - 1) * 0.9, o.z - Math.cos(t) * r); mRY(mA, 0.7 + 0.22 * Math.sin(T * 2.1 + i * 1.7) + 0.1 * Math.sin(T * 5.3 + i));
    put(B.post, mA, rgb(zoneColour(k2)), 1, 1, 0);
  }
}

// ============================================================ thrown gadgets, rockets, airstrikes
const thrown = [], rockets = [], strikes = [], streaks = [];
const newThrown = () => ({ on: false, g: 0, t0: 0, dur: 0.8, fuse: 1, tx: 0, ty: 0, tz: 0, plan: new Float32Array(PLAN_N * 3), q: new THREE.Quaternion(), px: 0, py: 0, pz: 0, vy: 0, sx: 1, sz: 0, w: 12, puff: 0, danger: true, near: 0 });
let roomPhys = null, yardPhys = null; const _at = new Float32Array(3);
const newRocket = () => ({ on: false, t0: 0, fx: 0, fy: 0, fz: 0, dx: 0, dy: 0, dz: -1, speed: 30, maxT: 2.4, acc: 0, col: C.fire, mine: false, ox: 0, oy: 0, oz: 0 });
const newStrike = () => ({ on: false, t0: 0, dur: 3, x: 0, z: 0, r: 9, danger: 1, booms: 0, endAt: 0, az: 0, smokeAt: 0 });
const newStreak = () => ({ on: false, t0: 0, x: 0, y: 0, z: 0, ax: 0, ay: 60, az: 0 });
function claim(pool) { for (let i = 0; i < pool.length; i++) if (!pool[i].on) return pool[i]; let o = pool[0]; for (let i = 1; i < pool.length; i++) if (pool[i].t0 < o.t0) o = pool[i]; return o; }

function onGadget(e) {
  if (!ready || !e) return;
  const def = GADGETS[e.g]; if (!def) return;
  if (e.g === 'nade' || e.g === 'flash') throwGadget(e, def);
  else if (e.g === 'rocket') launchRocket(e, def);
  else if (e.g === 'strike') markStrike(e, def);
}
function throwGadget(e, def) {
  if (!readPoint(e.to)) return;
  const o = claim(thrown), tx = _pt.x, ty = _pt.y, tz = _pt.z;
  if (!readPoint(e.from)) { _pt.x = tx; _pt.y = ty + 1.4; _pt.z = tz; }
  o.on = true; o.g = e.g === 'flash' ? 1 : 0; o.t0 = T; o.dur = e.dur > 0.05 ? e.dur : def.flight; o.fuse = e.fuse > 0 ? +e.fuse : def.fuse; o.danger = threat(e.by);
  const fx = _pt.x, fy = Math.max(HAND_R, _pt.y - ty), fz = _pt.z, dx = tx - fx, dz = tz - fz, d = len2(dx, dz);
  o.tx = tx; o.ty = ty; o.tz = tz; o.px = fx; o.py = fy + ty; o.pz = fz; o.vy = 0; o.puff = 0;
  if (e.plan && e.plan.length === o.plan.length) o.plan.set(e.plan);     // my own, in a real room: the way it was flown
  else { planThrow(o.plan, G.world === 'sim' && !R.isAR ? yardPhys : roomPhys, fx, fy, fz, tx, tz, o.dur, o.fuse, HAND_R); if (ty) for (let i = 1; i < o.plan.length; i += 3) o.plan[i] += ty; }
  o.sx = d > 0.01 ? dz / d : 1; o.sz = d > 0.01 ? -dx / d : 0; o.w = rr(9, 14);
  if (Array.isArray(e.turn)) o.q.fromArray(e.turn).normalize(); else o.q.setFromAxisAngle(_ax.set(0, 1, 0), rnd() * TAU);     // out of my own hand: tilted as it was held
}
function launchRocket(e, def) {
  if (!readPoint(e.from)) return;
  const fx = _pt.x, fy = _pt.y, fz = _pt.z;
  if (!readPoint(e.d)) return;
  const l = len3(_pt.x, _pt.y, _pt.z); if (l < 1e-4) return;
  const o = claim(rockets);
  o.on = true; o.t0 = T; o.fx = fx; o.fy = fy; o.fz = fz; o.dx = _pt.x / l; o.dy = _pt.y / l; o.dz = _pt.z / l;
  o.speed = e.speed > 1 ? e.speed : def.speed; o.maxT = e.maxT > 0 ? e.maxT : def.range / def.speed; o.acc = 0; o.col = sideColour(e.by, 0);
  o.mine = e.mine === true || (e.by != null && e.by === G.meId); o.ox = o.oy = o.oz = 0;
  if (o.mine) launchOffset(o);
}
/** My own rocket is launched from my eye line (the host's truth). Draw it leaving the launcher instead: start at the
 *  weapon muzzle when the view model offers one, else low on the right, and ease onto the true line. */
function launchOffset(o) {
  const hl = len2(o.dx, o.dz) || 1, rx = -o.dz / hl, rz = o.dx / hl;       // my right-hand side
  o.ox = rx * 0.24 + o.dx * 0.5; o.oy = -0.17 + o.dy * 0.5; o.oz = rz * 0.24 + o.dz * 0.5;
  if (typeof R.muzzle !== 'function') return;
  try {
    R.muzzle(_v);
    const mx = _v.x - o.fx, my = _v.y - o.fy, mz = _v.z - o.fz;
    if (len3(mx, my, mz) < 1.5) { o.ox = mx; o.oy = my; o.oz = mz; }     // (NaN fails this test too)
  } catch (err) { /* keep the default */ }
}
function markStrike(e, def) {
  if (!readPoint(e.to)) return;
  const o = claim(strikes);
  o.on = true; o.t0 = T; o.dur = e.dur > 0 ? e.dur : def.warn; o.x = _pt.x; o.z = _pt.z; o.r = def.radius; o.danger = threat(e.by) ? 1 : 0; o.booms = 0; o.endAt = 0; o.az = rnd() * TAU;
}
function onBoom(e) {
  if (!ready || !e || !readPoint(e.p)) return;
  const x = _pt.x, y = _pt.y, z = _pt.z;
  if (e.kind === 'nade' || e.kind === 'flash') {
    const g = e.kind === 'flash' ? 1 : 0; let best = null, bd = 6;
    for (let i = 0; i < thrown.length; i++) { const o = thrown[i]; if (!o.on || o.g !== g) continue; const d = len2(o.tx - x, o.tz - z) + Math.abs(T - (o.t0 + o.dur + o.fuse)) * 0.5; if (d < bd) { bd = d; best = o; } }
    if (best) best.on = false;
  } else if (e.kind === 'rocket') {
    let best = null, bd = 9;
    for (let i = 0; i < rockets.length; i++) {
      const o = rockets[i]; if (!o.on) continue;
      const along = (x - o.fx) * o.dx + (y - o.fy) * o.dy + (z - o.fz) * o.dz, px = o.fx + o.dx * along - x, py = o.fy + o.dy * along - y, pz = o.fz + o.dz * along - z;
      const d = len3(px, py, pz) * 2 + Math.abs(along - (T - o.t0) * o.speed) * 0.25;            // off the flight line counts most
      if (d < bd) { bd = d; best = o; }
    }
    if (best) best.on = false;
  } else if (e.kind === 'strike') {
    let best = null, bd = 1e9;
    for (let i = 0; i < strikes.length; i++) { const o = strikes[i]; if (!o.on) continue; const d = len2(o.x - x, o.z - z); if (d < o.r + 3 && d < bd) { bd = d; best = o; } }
    const s = claim(streaks), az = best ? best.az : rnd() * TAU;
    s.on = true; s.t0 = T; s.x = x; s.y = y; s.z = z; s.ax = Math.cos(az) * 16; s.ay = 70; s.az = Math.sin(az) * 16;
    if (best && ++best.booms >= GADGETS.strike.blasts) best.endAt = T + 0.25;
  } else if (e.kind === 'turret') {
    for (let i = 0; i < turrets.length; i++) { const t = turrets[i]; if (t.on && t.st <= LIVE && len2(t.x - x, t.z - z) < 1.2) wreckTurret(t); }
  }
}

function drawThrown(o, dt) {
  const t = T - o.t0, total = o.dur + o.fuse;
  if (t > total + 1) { o.on = false; return; }
  sampleThrow(o.plan, t, total, _at);
  const x = _at[0], y = _at[1], z = _at[2], mx = x - o.px, mz = z - o.pz, my = y - o.py, run = len2(mx, mz);
  // it tumbles in the air and rolls on what it touches: a ball of its size turns run / radius
  const flat = y < HAND_R * 1.35 ? 0 : o.ty > 0 && Math.abs(y - o.ty - HAND_R) < HAND_R * 0.35 && Math.abs(my) < 1.2 * dt ? o.ty : -1;      // how high the thing is it lies on: the floor, a table; -1: in the air
  const low = flat >= 0, under = o.ty > 0 && t > o.dur && y >= o.ty ? o.ty : 0; let turn = o.w * dt;
  if (run > 1e-5) { o.sx = mz / run; o.sz = -mx / run; }
  if (low) { turn = run / HAND_R; o.w *= Math.exp(-3 * dt); }
  if (dt > 0 && turn > 1e-5) { _q.setFromAxisAngle(_ax.set(o.sx, 0, o.sz), turn); o.q.premultiply(_q); }
  if (low && dt > 0) {                                     // on the ground it falls onto its side and rolls about its long axis
    _v.set(0, 1, 0).applyQuaternion(o.q); const side = _v.x * o.sx + _v.z * o.sz < 0 ? -1 : 1;
    _q.setFromUnitVectors(_v, _ax.set(o.sx * side, 0, o.sz * side)); _q2.identity().slerp(_q, 1 - Math.exp(-14 * dt)); o.q.premultiply(_q2);
  }
  if (dt > 0) {
    const vy = my / dt;
    if (vy > 0.3 && o.vy < -1.2) { smoke(x, y - HAND_R + 0.05, z, rr(-0.3, 0.3), 0.25, rr(-0.3, 0.3), 0.7, 0.06, 0.28, 0, 0.95, 0.35); o.w = rr(5, 12); }     // knocked off the ground: a little dust, a new tumble
    o.vy = vy;
    if (quality && T >= o.puff && t < total) { o.puff = T + 0.06; smoke(x, y + 0.05, z, 0, 0.25, 0, 0.55, 0.018, 0.09, 0, 0.9, 0.28); }              // the fuse
  }
  o.px = x; o.py = y; o.pz = z;
  const big = 1 / HAND_S + (1 - 1 / HAND_S) * smooth(sat(t / 0.3));                // it leaves the hand at the size it had there
  mA.compose(_v.set(x, y, z), o.q, _v2.set(big, big, big));
  const lot = o.g ? B.flash : B.nade; if (Math.hypot(x - cam.x, y - cam.y, z - cam.z) < NADE_NEAR) lot.near = true;
  put(lot, mA, rgb(C.white), 1, 0, 0);
  decal(DEC.shadow, x, z, 0.085 + (y - under) * 0.12, 0, rgb(0), softShadow * 1.2 * (1 - sat((y - under) / 1.5)), rgb(0), 1, 0, 0, under);
  if (o.danger && t > o.dur * 0.7) {                      // one that can hurt me: a small sign over it, stronger the closer it is
    const l = len2(x - cam.x, z - cam.z), a = sat((t - o.dur * 0.7) / 0.15) * (1 - smooth(sat((l - 7) / 8)));
    spr(x, y + 0.34, z, 0.11, rgb(C.warn), 0.9 * a, CELL.nade, 1, 11, 0, 0.3);
  }
}
function drawRocket(o, dt) {
  const t = T - o.t0, fire = rgb(C.fire), hot = rgb(C.hot);
  if (t > o.maxT + 0.05) { o.on = false; return; }
  const s = o.speed * t, j = o.mine ? 1 - smooth(sat(s / 12)) : 0, shiver = 0.85 + 0.3 * rnd(), fl = calm ? 1 : shiver;
  const x = o.fx + o.dx * s + o.ox * j, y = o.fy + o.dy * s + o.oy * j, z = o.fz + o.dz * s + o.oz * j;
  _q.setFromUnitVectors(FWD, _v.set(o.dx, o.dy, o.dz)); _q2.setFromAxisAngle(FWD, t * 9); _q.multiply(_q2);
  mA.compose(_v.set(x, y, z), _q, _v2.set(1, 1, 1));
  put(B.rocket, mA, rgb(o.col), 1, 2, 0);
  const B0 = 0.27 * ROCKET_S, tx = x - o.dx * B0, ty = y - o.dy * B0, tz = z - o.dz * B0;
  beam(tx, ty, tz, -o.dx * 0.9 * fl, -o.dy * 0.9 * fl, -o.dz * 0.9 * fl, 0.10, fire, 0.9 * dim, 0.05, 1.2, 2);
  spr(tx, ty, tz, 0.42 * fl * wide, fire, 0.45 * dim, CELL.glow, 0, 4, 0, 0);
  spr(tx, ty, tz, 0.12 * fl, hot, dim, CELL.glow, 0.2, 2.2, 0, 0.12);
  // a trail that hangs in the air: one puff every `gap` metres. Mine is seen end-on, down my own sight line, so it
  // starts further out and stays thin: I must be able to watch the rocket arrive.
  const gap = (quality ? 0.55 : 1.1) * (o.mine ? 1.6 : 1), thin = o.mine ? 0.4 : 1, grow = o.mine ? 0.6 : 1;
  o.acc += o.speed * dt;
  while (o.acc >= gap) {
    o.acc -= gap; const b = B0 + o.acc;
    if (o.mine && s - b < 7) continue;
    smoke(x - o.dx * b + rr(-0.05, 0.05), y - o.dy * b + rr(-0.05, 0.05), z - o.dz * b + rr(-0.05, 0.05), -o.dx * 1.5 + rr(-0.3, 0.3), -o.dy * 1.5 + rr(-0.1, 0.4), -o.dz * 1.5 + rr(-0.3, 0.3), rr(1.1, 1.7), quality ? 0.3 : 0.5, (quality ? 0.95 : 1.2) * grow, 1, 0.85, thin);
  }
}
function drawStrike(o) {
  const t = T - o.t0, end = o.endAt || o.t0 + o.dur + STRIKE_TAIL;
  if (T > end + 0.45) { o.on = false; return; }
  const p = sat(t / o.dur), vis = sat(t / 0.25) * (1 - sat((T - end) / 0.45)), haz = rgb(C.hazard), red = rgb(C.red);
  decal(DEC.strike, o.x, o.z, o.r, 0, haz, 0.85 * vis, red, 0.8, p, o.danger, 0);
  if (T >= o.smokeAt && !o.booms && t < o.dur + 0.6) {    // the spot is marked the way it is done: red smoke
    o.smokeAt = T + (quality ? 0.05 : 0.11);
    smoke(o.x + rr(-0.08, 0.08), 0.12, o.z + rr(-0.08, 0.08), Math.cos(o.az) * 1.1 + rr(-0.6, 0.6), rr(2.2, 5.4), Math.sin(o.az) * 1.1 + rr(-0.6, 0.6), rr(2.2, 3.4), 0.22, rr(1.3, 2.1), 0, 0.9, 0.8, 1);
  }
}
function drawStreak(s) {
  const u = (T - s.t0) / 0.15;                             // the shell itself is too fast to see: torn air over the last metres, gone in a blink
  if (u >= 1) { s.on = false; return; }
  beam(s.x, s.y, s.z, s.ax * 0.1, s.ay * 0.1, s.az * 0.1, 0.04 + 0.12 * u, rgb(C.smoke), 0.35 * (1 - u) * (1 - u), 0.8, 0.8, 1);
}

// ============================================================ my aim marker
// The crosshair is a white dot and nothing else (SPEC 6.11): no ring lies on a real floor, and none at all on the simple
// screen, whose one grenade goes where the dot is. Only the pro layout on the range still marks where a turret or a drop
// will come down.
const aim = { x: 0, y: 0, z: 0, a: 0 };
const marksFloor = () => G.world === 'sim' && !!G.cfg && G.cfg.controls === 'pro';
function drawAim(dt) {
  const s = G.self, show = s && marksFloor() && G.phase === 'play' && s.alive && s.aim && s.aim.ok && s.energy >= SPOT_COST && !G.paused;
  const want = show ? (1 - sat((s.ads || 0) * 1.6)) * clamp(1.15 - s.aim.dist / 55, 0.3, 1) : 0;
  if (show) { const k = aim.a < 0.02 ? 1 : 1 - Math.exp(-26 * dt); aim.x += (s.aim.x - aim.x) * k; aim.z += (s.aim.z - aim.z) * k; aim.y += ((s.aim.flat ? s.aim.y : 0) - aim.y) * k; }
  aim.a += (want - aim.a) * (1 - Math.exp(-12 * dt));
  if (aim.a < 0.01) return;
  const dist = len2(aim.x - cam.x, aim.z - cam.z), white = rgb(C.white);
  decal(DEC.aim, aim.x, aim.z, 0.26 + dist * 0.018, 0, white, 0.6 * aim.a, white, 0.5, 0, 0, aim.y);
  beam(aim.x, aim.y + 0.03, aim.z, 0, 0.16 + dist * 0.012, 0, 0.012, white, 0.35 * aim.a, 0.4, 0.4, 1);   // a short pin: finds the spot when the ring is edge-on
}

// ============================================================ module
function reset() {
  for (const pool of [turrets, drops, thrown, rockets, strikes, streaks, zones]) for (const o of pool) o.on = false;
  pKind.fill(0); tombs.fill(''); aim.a = 0;
}
function frameSetup() {
  quality = R.quality == null ? 1 : R.quality; calm = calmer(); dim = calm ? CALM.light : 1; wide = calm ? CALM.size : 1;
  const e = R.camera.matrixWorld.elements, r = R.renderer, ar = (R.isAR == null ? G.world === 'ar' : R.isAR) ? 1 : 0;
  cam.x = e[12]; cam.y = e[13]; cam.z = e[14];
  softShadow = r && r.shadowMap.enabled && quality >= 2 ? 0.28 : 0.55;
  const env = R.env && (R.env.isTexture ? R.env : R.env.texture) || null;
  if (solidMat.envMap !== env) { solidMat.envMap = env; solidMat.needsUpdate = true; }
  const h = (View && View.h) || (r && r.domElement ? r.domElement.height / r.getPixelRatio() : 0) || 400;   // css px, without a layout read
  sprites.mesh.material.uniforms.uPx.value = 0.5 * h * R.camera.projectionMatrix.elements[5];
  const du = decals.mesh.material.uniforms;
  sprites.mesh.material.uniforms.uAR.value = du.uAR.value = ar; du.uTime.value = T % 3600;
}

export const Props = {
  init(ctx, r) {
    ready = false; G = ctx.G; R = r; View = ctx.View;
    if (!R || !R.world || !R.camera || typeof THREE === 'undefined') return;
    root = new THREE.Group(); root.name = 'props'; R.world.add(root);
    scratch(); buildBatches();
    const yard = ctx.Arena && ctx.Arena.ARENA; roomPhys = makePhysics([], null); yardPhys = yard ? makePhysics(yard.boxes, yard) : roomPhys;
    if (!turrets.length) {
      for (let i = 0; i < 12; i++) { turrets.push(newTurret()); thrown.push(newThrown()); streaks.push(newStreak()); }
      for (let i = 0; i < 6; i++) { drops.push(newDrop()); rockets.push(newRocket()); }
      for (let i = 0; i < 4; i++) strikes.push(newStrike());
    }
    const bus = ctx.bus;
    bus.on('turret', onTurret); bus.on('drop', onDrop); bus.on('zone', onZone); bus.on('gadget', onGadget); bus.on('boom', onBoom);
    bus.on('phase', (e) => { if (e && (e.to === 'home' || e.to === 'lobby' || e.to === 'countdown')) reset(); });
    ready = true;
  },

  update(dt, now) {
    if (!ready) return;
    // Alone, a pause freezes the host, and so does a second chance on offer (SPEC 13.16): its props wait with it, or a
    // grenade's flight and a drop's fall would be over here while the host still has them in the air.
    const d = (G.paused || G.chance) && G.role === 'solo' ? 0 : Math.min(dt, LONGEST);
    T += d; stamp++;
    frameSetup();
    syncTurrets(); syncDrops(); syncZone();
    drawParticles(d);
    for (let i = 0; i < zones.length; i++) if (zones[i].on) drawZone(zones[i], d);
    for (let i = 0; i < strikes.length; i++) if (strikes[i].on) drawStrike(strikes[i]);
    for (let i = 0; i < turrets.length; i++) if (turrets[i].on) drawTurret(turrets[i], d);
    for (let i = 0; i < thrown.length; i++) if (thrown[i].on) drawThrown(thrown[i], d);
    for (let i = 0; i < rockets.length; i++) if (rockets[i].on) drawRocket(rockets[i], d);
    for (let i = 0; i < streaks.length; i++) if (streaks[i].on) drawStreak(streaks[i]);
    for (let i = 0; i < drops.length; i++) if (drops[i].on) drawDrop(drops[i], d);
    drawAim(d);
    for (let i = 0; i < solids.length; i++) flushSolid(solids[i]);
    flushQuads(decals); flushQuads(sprites);
    if (warm > 0) warm--;
  },
};
