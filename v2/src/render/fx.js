// Prism Tag v2 — Fx (SPEC 6.10): tracers, muzzle flashes, impacts, energy splashes, explosions, damage numbers, dust.
// Two instanced meshes draw everything: one premultiplied-alpha particle batch (a particle can go from additive fire
// to occluding smoke inside a single draw call) and one batch of pixel-sized digits. One pooled PointLight.
// Nothing allocates per frame: particles live in flat Float32Array pools and are written into one instance buffer.
// SPEC 13.20: a shot leaves a line from the muzzle to where it lands, a rig that is hit gets a ring, a shot that lands
// on nothing ends in a puff, a rig going down throws debris and smoke; smoke, dust and debris take the room's light
// (R.camLight). On a real person in the real world nothing is drawn where the shot lands.
import { WEAPONS, TEAM, HOSTILE, FRIENDLY, EYE, BEAMS, BOSSES, PERKS } from '../core/const.js';
import { clamp, DEG, makeRng, located } from '../core/util.js';
import { Lock } from './lock.js';
import { SHEET_COLOR, SHEET_ALPHA, SHEET_SEQ } from './fxsheet.js';

const TAU = Math.PI * 2;
const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (a, b, v) => { const t = sat((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const rgb = (h, k = 1) => [((h >> 16) & 255) / 255 * k, ((h >> 8) & 255) / 255 * k, (h & 255) / 255 * k];

// ---------------------------------------------------------------------------------------------------------------
// Tunables
// ---------------------------------------------------------------------------------------------------------------
const INST = 20;                 // floats per instance: iPos, iAxis, iSize, iUv, iColor
const INST_MAX = 2200;
const CAP = { decal: 72, smoke: 230, glow: 1500 };
const SOFT = {                   // soft limits per quality level (0 low, 1 mid, 2 high)
  decal: [26, 44, 64], smoke: [90, 150, 220], glow: [520, 950, 1450], motes: [0, 36, 64], count: [0.5, 0.78, 1],
};
const TRACER_MAX = 72, NUM_MAX = 20, DIGITS_MAX = NUM_MAX * 4;
const BOLT = 0, BEAM = 1, ZAP = 2;
/** Per weapon tracer look. speed m/s, bolt = hot streak length m, trail = seconds the coloured wake stays behind
 *  the head, core/halo widths m, glow = head sprite size m, linger = beam fade time s, hit = impact scale,
 *  after = seconds the line between the muzzle and the bolt stays, line = its width m (0: none), every = one shot in
 *  so many shows its tracer (a bought beam: one in two). */
const RIFLE = { style: BOLT, speed: 300, bolt: 2.6, trail: 0.011, core: 0.016, halo: 0.07, glow: 0.12, linger: 0, hit: 1, after: 0, line: 0, every: 4 };
const PELLET = { style: BOLT, speed: 240, bolt: 0.8, trail: 0.006, core: 0.009, halo: 0.035, glow: 0.05, linger: 0, hit: 0.62, after: 0, line: 0, every: 5 };
const LANCE = { style: BEAM, speed: 900, bolt: 0, trail: 0, core: 0.012, halo: 0.05, glow: 0.14, linger: 0.16, hit: 1.45, after: 0, line: 0, every: 1 };
const ARC = { ...RIFLE, hit: 0.8, every: 3 };
const SMALL = { ...RIFLE, bolt: 1.8, core: 0.013, halo: 0.055, glow: 0.1, hit: 0.75, every: 5 };
// quiet blasters: next to nothing in the air. dim: share of the brightness; flash: how large another shooter's flash is.
const HUSHED = { ...SMALL, bolt: 0.9, hit: 0.6, dim: 0.35, flash: 0, every: 8 };
const TRACER = {
  pulse: RIFLE, scatter: { ...PELLET, flash: 1.25 }, longshot: { ...LANCE, flash: 1.4 }, volt: { ...ARC, flash: 0.85 },
  forge: { ...RIFLE, hit: 1.1, flash: 1.1 }, trident: RIFLE, meridian: { ...RIFLE, bolt: 3.0 },
  wasp: HUSHED, cyclone: { ...SMALL, hit: 0.7, flash: 0.85 }, spark: { ...SMALL, flash: 0.75 }, hush: HUSHED, buzz: { ...SMALL, hit: 0.65, flash: 0.75 }, brute: { ...RIFLE, hit: 1.3, flash: 1.15 },
  skylark: { ...LANCE, hit: 1.2, flash: 1.15 }, cadence: { ...RIFLE, hit: 1.25, flash: 1.25, every: 2 },
  torrent: { ...PELLET, flash: 1.15 }, monsoon: { ...RIFLE, hit: 1.05, flash: 1.3, every: 3 },
};
const TINT = { turret: [1, 0.86, 0.5] };
const TURRET_GUN_Y = 0.95, TURRET_BOLT_SPEED = 170;      // where Props' turret bolt leaves and how fast it flies
for (const id in WEAPONS) TINT[id] = rgb(WEAPONS[id].tint);
// Beams (SPEC 12): the shot colour a player bought. 'stock' (no entry here) keeps each blaster's own tint; a fixed tint
// replaces it; 'cycle' walks CYCLE one step per trigger pull. Everything is made once, so a shot allocates nothing.
const BEAM_TINT = {}, CYCLE = [], cycleAt = new Map();
for (const b of BEAMS) if (b.tint === 'cycle') BEAM_TINT[b.id] = CYCLE; else if (typeof b.tint === 'number') BEAM_TINT[b.id] = rgb(b.tint);
for (let i = 0; i < 12; i++) {                               // twelve clear hues, all bright enough to read on a dark yard
  const h = i / 12 * 6, f = (n) => { const k = (n + h) % 6; return 1 - 0.74 * Math.max(0, Math.min(k, 4 - k, 1)); };
  CYCLE.push([f(5), f(3), f(1)]);
}
const AMBER = [1, 0.80, 0.46], WHITE = [1, 1, 1], HOT = [1, 0.93, 0.78], FIRE = [1, 0.72, 0.38], ICE = [0.82, 0.93, 1];
const DROP_TINT = { energy: rgb(0x8fd2ff), health: rgb(0x6fe36b), overcharge: rgb(0xff9d2e) };   // as Props lights the crates
const NUM_BODY = [0.95, 0.97, 0.93], NUM_HEAD = [1, 0.83, 0.16], NUM_KILL = [1, 0.27, 0.22];

// ---------------------------------------------------------------------------------------------------------------
// Sprite atlas (procedural). Channels: R = body (tinted), G = hot core (drawn near white), A = coverage.
// R and G are stored premultiplied by coverage, so filtering and the premultiplied blend stay correct.
// ---------------------------------------------------------------------------------------------------------------
const AW = 1024, AH = 512;
// The second picture (fxsheet.js): sprites 200 and up. One blast in 12 frames that melt into each other, lit from above
// and from the side; marks, chips and dust. Its light is worked out in the shader (uAmb, uSun), so it fits the room.
const SHEET = 200, BURST = 200, PUFF = 201, PUFF2 = 202, BALL = 203, HOLE = 204, STONE = 208, CHIPS = 212, DUSTY = 216, SOOTED = 218, FRAMES = 12;
const isSheet = (s) => s >= SHEET;

const SPR = {};                  // name -> index
let RECT = null;                 // Float32Array, 4 per sprite: u0, v0, du, dv
let ATLAS = null;                // { data, tex }

function makeNoise(rnd) {
  const lat = new Float32Array(64 * 64);
  for (let i = 0; i < lat.length; i++) lat[i] = rnd();
  const noise = (x, y) => {
    const xi = Math.floor(x), yi = Math.floor(y), fx = x - xi, fy = y - yi;
    const u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy);
    const x0 = xi & 63, x1 = (xi + 1) & 63, y0 = (yi & 63) << 6, y1 = ((yi + 1) & 63) << 6;
    const a = lat[y0 + x0], b = lat[y0 + x1], c = lat[y1 + x0], d = lat[y1 + x1];
    return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
  };
  const fbm = (x, y, oct) => {
    let s = 0, amp = 0.5, n = 0;
    for (let i = 0; i < oct; i++) { s += amp * noise(x, y); n += amp; x = x * 2.03 + 17.1; y = y * 2.03 + 5.3; amp *= 0.5; }
    return s / n;
  };
  /** Seamless noise around a circle: (cx, sy) = unit vector of the direction, k = features per turn / 2 pi. */
  const ring = (cx, sy, k, s) => noise(cx * k + s, sy * k + s * 1.7 + 31);
  return { noise, fbm, ring };
}

function buildAtlas(THREE) {
  const data = new Uint8Array(AW * AH * 4), rects = [], o = [0, 0, 0, 0];
  const { noise, fbm, ring } = makeNoise(makeRng(0x9e3779b1));
  let sx = 0, sy = 0;
  const shelf = (x, y) => { sx = x; sy = y; };
  /** fn(x, y, o): x, y in [-1, 1] (y up); writes o = [body, core, unused, coverage] in 0..1. */
  const add = (name, w, h, fn) => {
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        o[0] = o[1] = o[2] = o[3] = 0;
        fn((x + 0.5) / w * 2 - 1, (y + 0.5) / h * 2 - 1, o);
        const i = ((sy + y) * AW + sx + x) * 4;
        data[i] = sat(o[0]) * 255; data[i + 1] = sat(o[1]) * 255; data[i + 2] = sat(o[2]) * 255; data[i + 3] = sat(o[3]) * 255;
      }
    }
    SPR[name] = rects.length / 4;
    rects.push((sx + 1) / AW, (sy + 1) / AH, (w - 2) / AW, (h - 2) / AH);
    sx += w; if (sx > AW || sy + h > AH) throw new Error('fx atlas is full: ' + name);
  };
  const glowish = (body, core) => { o[0] = body; o[1] = core; o[3] = Math.max(body, core); };

  // --- shelf 1: 256 px cells ---------------------------------------------------------------------------------
  const puff = (seed) => (x, y) => {
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    const n1 = fbm(x * 1.9 + seed, y * 1.9 + seed * 1.7, 4), n2 = fbm(x * 4.6 + seed * 3.1, y * 4.6 - seed, 3);
    const bill = 1 - Math.abs(2 * n2 - 1);
    const dens = smooth(0.98, 0.42, r + (n1 - 0.5) * 0.85 + (0.5 - bill) * 0.16);
    const shade = sat(0.34 + 0.6 * bill * (0.55 + 0.45 * n1) + y * 0.16);
    const fire = Math.pow(dens, 2) * sat(bill * n1 * 2.4 - 0.5 + (1 - r) * 0.55) * smooth(0.8, 0.25, r);
    o[0] = shade * dens; o[1] = fire; o[3] = dens * (0.82 + 0.18 * n2);
  };
  add('smokeA', 256, 256, puff(3.7));
  add('smokeB', 256, 256, puff(11.3));
  add('blast', 256, 256, (x, y) => {                 // ground scorch of an explosion: soot star + pale ash rim
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    const ux = x / (r + 1e-6), uy = y / (r + 1e-6), rays = ring(ux, uy, 2.6, 5) * 0.6 + ring(ux, uy, 7.5, 9) * 0.4, n = fbm(x * 3.2 + 40, y * 3.2 + 7, 4);
    const edge = r / (0.5 + 0.5 * rays) + (n - 0.5) * 0.5;
    const soot = smooth(1.0, 0.3, edge), ash = smooth(1.25, 0.75, edge) * (1 - soot) * smooth(1, 0.82, r);
    const speck = smooth(0.62, 0.8, noise(x * 21 + 3, y * 21 + 8)) * smooth(1, 0.5, r) * 0.5;
    const cov = sat(soot * (0.72 + 0.2 * n) + ash * 0.2 + speck * (1 - soot));
    o[0] = ash * 0.2 * 0.3 + soot * 0.03; o[1] = Math.pow(soot, 2) * sat(1.25 - r * 2.2) * (0.5 + 0.5 * n); o[3] = cov;
  });
  add('ring', 256, 256, (x, y) => {                  // shockwave: sharp leading edge, soft wake inside
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    const br = 0.72 + 0.28 * ring(x / (r + 1e-6), y / (r + 1e-6), 1.8, 13);
    const edge = Math.exp(-Math.pow((r - 0.9) / 0.03, 2)), wake = r < 0.9 ? Math.pow(sat((r - 0.35) / 0.55), 3.2) * 0.42 : 0;
    glowish(sat(edge + wake) * br, edge * 0.75 * br);
  });
  // --- shelf 2: the star, then two rows of small cells beside it ---------------------------------------------------
  shelf(0, 256);
  const SPIKE = new Float32Array(18);                // 6 lines through the centre: cos, sin, reach
  for (let k = 0; k < 6; k++) { const t = k * Math.PI / 6 + 0.19 + (k % 3) * 0.07; SPIKE[k * 3] = Math.cos(t); SPIKE[k * 3 + 1] = Math.sin(t); SPIKE[k * 3 + 2] = k % 2 ? 0.55 : 1 - (k % 3) * 0.12; }
  add('star', 256, 256, (x, y) => {                  // flash-bang burst: bold tapering spikes, fine rays, hot heart
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    const win = 1 - r;
    let spikes = 0;
    for (let k = 0; k < 18; k += 3) {
      const c = SPIKE[k], s = SPIKE[k + 1], u = 1 - Math.abs(x * c + y * s) / SPIKE[k + 2];
      if (u <= 0) continue;
      const e = Math.abs(y * c - x * s) * 34 / (0.1 + u);     // most pixels are far off this spike: skip the maths
      if (e < 9) spikes += Math.exp(-e) * Math.pow(u, 1.2);
    }
    const fr = ring(x / (r + 1e-6), y / (r + 1e-6), 9, 3), fine = fr * fr * fr * Math.pow(win, 1.8) * 1.5;
    glowish(sat(spikes * 0.95 + fine + Math.exp(-r * r * 14) * 0.9), sat(spikes * 0.6 + Math.exp(-r * r * 50)));
  });
  add('splash', 128, 128, (x, y) => {                // energy splash on a player: jagged radial crown
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    const ux = x / (r + 1e-6), uy = y / (r + 1e-6), reach = 0.3 + 0.7 * Math.pow(ring(ux, uy, 1.9, 21), 1.4), jag = 0.45 + 0.55 * ring(ux, uy, 6.5, 2);
    const body = sat(1 - r / reach);
    glowish(sat(Math.pow(body, 1.15) * jag * 1.25 + Math.exp(-r * r * 12) * 0.75) * smooth(1, 0.85, r), sat(Math.pow(body, 2.6) * 0.9 + Math.exp(-r * r * 38)));
  });
  add('glow', 128, 128, (x, y) => {
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    glowish(Math.pow(1 - r, 2.3), Math.exp(-r * r * 52));
  });
  add('flare', 128, 128, (x, y) => {                 // four-point sparkle
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    const ray = (al, pe) => Math.exp(-Math.abs(pe) * 30 / (0.16 + sat(1 - Math.abs(al)))) * Math.pow(sat(1 - Math.abs(al)), 1.5);
    const d1 = 0.7071 * (x + y), d2 = 0.7071 * (x - y);
    const rays = ray(x, y) + ray(y, x) + (ray(d1 * 1.7, d2) + ray(d2 * 1.7, d1)) * 0.5;
    glowish(sat(rays * 0.85 + Math.exp(-r * r * 14) * 0.7), sat(rays * 0.5 + Math.exp(-r * r * 60)));
  });
  add('scorch', 128, 128, (x, y) => {                // small impact scorch: soot core, pale ash rim
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    const n = fbm(x * 3 + 5, y * 3 + 9, 3), rays = ring(x / (r + 1e-6), y / (r + 1e-6), 2.2, 17);
    const edge = r / (0.55 + 0.45 * rays) + (n - 0.5) * 0.4;
    const soot = smooth(0.95, 0.25, edge), ash = smooth(1.3, 0.8, edge) * (1 - soot) * smooth(1, 0.8, r) * smooth(0.35, 0.7, noise(x * 9 + 2, y * 9 + 6));
    o[0] = ash * 0.2 * 0.42 + soot * 0.025; o[1] = Math.exp(-r * r * 9) * (0.55 + 0.45 * n); o[3] = sat(soot * 0.9 + ash * 0.2);
  });
  add('embers', 128, 128, (x, y) => {                // glowing bed under a fresh blast: cracks and coals
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    const n = fbm(x * 4.5 + 70, y * 4.5 + 13, 4), veins = Math.pow(1 - Math.abs(2 * fbm(x * 2.6 + 9, y * 2.6 + 55, 3) - 1), 5);
    const fall = Math.pow(1 - r, 1.3), coals = smooth(0.52, 0.72, n);
    glowish(sat((coals * 0.8 + veins * 0.9) * fall + Math.exp(-r * r * 7) * 0.45), sat(veins * coals * fall * 1.6));
  });
  add('muzzle', 128, 128, (x, y) => {                // irregular gas star for other players' muzzles
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    const reach = 0.28 + 0.72 * Math.pow(ring(x / (r + 1e-6), y / (r + 1e-6), 1.25, 44), 2.2);
    const body = sat(1 - r / reach);
    glowish(sat(Math.pow(body, 0.9) * 1.1 + Math.exp(-r * r * 10) * 0.6) * smooth(1, 0.86, r), sat(Math.pow(body, 2) + Math.exp(-r * r * 30)));
  });
  // --- stretched sprites: +y is the head / far end ---------------------------------------------------------------
  shelf(256, 384);
  add('dot', 64, 64, (x, y) => {
    const r = Math.sqrt(x * x + y * y); if (r >= 1) return;
    glowish(Math.pow(1 - r, 1.5), Math.exp(-r * r * 7));
  });
  const across = (x, w) => Math.exp(-Math.pow(x / w, 2)) * smooth(1, 0.78, Math.abs(x));
  add('trail', 64, 128, (x, y) => {                  // coloured body of a bolt: comet head, long thinning tail
    const v = (y + 1) * 0.5, along = (0.14 + 0.86 * Math.pow(v, 1.5)) * smooth(1, 0.9, v) * smooth(0, 0.12, v);
    glowish(across(x, 0.22 + 0.34 * v) * along, 0);
  });
  add('core', 32, 128, (x, y) => {                   // white-hot streak
    const v = (y + 1) * 0.5, along = Math.pow(v, 0.9) * smooth(1, 0.93, v) * smooth(0, 0.1, v);
    glowish(across(x, 0.62) * along * 0.55, across(x, 0.36) * along);
  });
  add('streak', 32, 128, (x, y) => {                 // spark spindle
    const along = Math.pow(sat(1 - y * y), 1.3);
    glowish(across(x, 0.6) * along * 0.7, across(x, 0.34) * along);
  });
  add('line', 32, 64, (x, y) => {                    // beam body with soft ends: peaked glow, never a flat band
    const along = smooth(-1, -0.86, y) * smooth(1, 0.9, y), ax = Math.abs(x);
    glowish((Math.exp(-ax * 4.4) * 0.72 + Math.exp(-x * x * 36) * 0.28) * smooth(1, 0.7, ax) * along, Math.exp(-x * x * 26) * along);
  });
  add('zap', 64, 128, (x, y) => {                    // jagged electric core
    const v = (y + 1) * 0.5, cx = (noise(y * 2.6 + 2, 0.5) - 0.5) * 0.95 * smooth(1, 0.7, v) + (noise(y * 8 + 4, 4.2) - 0.5) * 0.3;
    const along = Math.pow(v, 0.7) * smooth(1, 0.94, v) * smooth(0, 0.08, v), dx = x - cx;
    glowish(Math.exp(-dx * dx * 22) * along * 0.8 * smooth(1, 0.8, Math.abs(x)), Math.exp(-dx * dx * 120) * along);
  });
  add('cone', 64, 128, (x, y) => {                   // muzzle flame tongue, base at -y
    const v = (y + 1) * 0.5, n = noise(x * 3 + 9, y * 4 + 1), w = 0.62 * Math.pow(1 - v, 0.75) * (0.65 + 0.35 * n) + 0.02;
    const body = smooth(w, w * 0.25, Math.abs(x)) * Math.pow(1 - v, 0.55) * smooth(0, 0.07, v);
    glowish(body, body * smooth(w * 0.6, 0, Math.abs(x)) * (1 - v));
  });
  add('beam', 64, 128, (x, y) => {                   // respawn column: bright base, fades with height, streaky
    const v = (y + 1) * 0.5, st = 0.7 + 0.3 * noise(x * 7 + 3, y * 1.4 + 6);
    const along = Math.pow(1 - v, 1.25) * smooth(0, 0.04, v);
    glowish(across(x, 0.55) * along * st, across(x, 0.16) * along);
  });
  const CHIP = [0.25, 0.8, 1.5, 0.52, 2.65, 0.86, 3.9, 0.58, 5.15, 0.74];   // a chip of casing: five straight edges (angle, reach)
  add('shard', 64, 64, (x, y) => {                   // flat facets with one lit, the rim glows while it is hot
    let inside = 9;
    for (let k = 0; k < CHIP.length; k += 2) inside = Math.min(inside, (CHIP[k + 1] - x * Math.cos(CHIP[k]) - y * Math.sin(CHIP[k])) / 0.1);
    if (inside <= 0) return;
    const cov = sat(inside), facet = x * 0.55 - y * 0.8 > 0.08 ? 0.5 : 0.92;
    o[0] = facet * (0.82 + 0.18 * noise(x * 6 + 3, y * 6 + 8)) * cov; o[1] = Math.pow(sat(1 - inside * 0.22), 2) * cov; o[3] = cov;
  });
  add('casing', 32, 64, (x, y) => {                  // a spent brass case: rim, groove, body, shoulder, open neck; light down one side
    const w = y < -0.95 || y > 0.94 ? 0 : y < -0.86 ? 0.84 : y < -0.77 ? 0.64 : y < 0.34 ? 0.84 - 0.05 * (y + 0.77) : y < 0.54 ? 0.785 - 1.15 * (y - 0.34) : 0.555;
    const cov = smooth(w + 0.05, w - 0.09, Math.abs(x)); if (w <= 0 || cov <= 0) return;
    const u = x / w, round = Math.sqrt(Math.max(0, 1 - u * u)), hot = Math.exp(-(u + 0.34) * (u + 0.34) * 26), back = Math.exp(-(u - 0.72) * (u - 0.72) * 40);
    o[0] = (0.16 + 0.40 * round + 0.80 * hot + 0.16 * back) * (y > 0.86 ? 0.45 : y < -0.77 && y > -0.86 ? 0.4 : y > 0.34 && y < 0.54 ? 0.8 : 1) * cov; o[3] = cov;
  });

  RECT = new Float32Array(rects);
  const tex = new THREE.DataTexture(data, AW, AH, THREE.RGBAFormat, THREE.UnsignedByteType);
  tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  return { data, tex };
}

// ---------------------------------------------------------------------------------------------------------------
// Digit atlas for damage numbers. Channels: R = fill, G = fill + outline, B = soft shadow.
// ---------------------------------------------------------------------------------------------------------------
const GLYPH_W = 51, GLYPH_H = 128, GLYPH_CAP = 56;        // cell size and digit height in atlas px
const NUM_FONT = '680 80px "Prism UI", "Arial Narrow", "Helvetica Neue", Arial, sans-serif';
function drawGlyphs(canvas) {
  const g = canvas.getContext('2d');
  g.globalCompositeOperation = 'source-over'; g.shadowColor = 'transparent';
  g.fillStyle = '#000'; g.fillRect(0, 0, canvas.width, canvas.height);
  g.globalCompositeOperation = 'lighter';
  g.font = NUM_FONT; g.textAlign = 'center'; g.textBaseline = 'alphabetic'; g.lineJoin = 'round';
  for (let i = 0; i < 10; i++) {
    const ch = String(i), x = i * GLYPH_W + GLYPH_W / 2, y = 64 + GLYPH_CAP / 2;
    g.save();
    g.beginPath(); g.rect(i * GLYPH_W, 0, GLYPH_W, GLYPH_H); g.clip();
    g.shadowColor = '#00f'; g.shadowBlur = 6; g.shadowOffsetX = 600; g.shadowOffsetY = 3; g.fillStyle = '#00f';
    g.fillText(ch, x - 600, y);
    g.shadowColor = 'transparent'; g.shadowBlur = 0; g.shadowOffsetX = 0; g.shadowOffsetY = 0;
    g.strokeStyle = '#0f0'; g.lineWidth = 6; g.strokeText(ch, x, y);
    g.fillStyle = '#0f0'; g.fillText(ch, x, y);
    g.fillStyle = '#f00'; g.fillText(ch, x, y);
    g.restore();
  }
}
function buildGlyphs(THREE) {
  const canvas = document.createElement('canvas');
  canvas.width = 512; canvas.height = GLYPH_H;
  drawGlyphs(canvas);
  const tex = new THREE.CanvasTexture(canvas);
  tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = true;
  const redraw = () => { drawGlyphs(canvas); tex.needsUpdate = true; };
  try { if (document.fonts && document.fonts.load) document.fonts.load(NUM_FONT, '0123456789').then(redraw, () => {}); } catch (e) { /* fallback font stays */ }
  return tex;
}

// ---------------------------------------------------------------------------------------------------------------
// Colour ramps: RAMP_N samples of [r, g, b, alpha, additive, hot] over a particle's life.
// ---------------------------------------------------------------------------------------------------------------
const RAMP_N = 32, RAMP = {};
let RAMPS = null;
const RAMP_KEYS = {
  //        t    r     g     b     a    add  hot
  fade:   [[0,   1, 1, 1,          1,   1,   1], [0.5, 1, 1, 1, 0.5, 1, 0.5], [1, 1, 1, 1, 0, 1, 0]],
  flash:  [[0,   1, 1, 1,          1,   1,   1], [0.25, 1, 1, 1, 0.9, 1, 1], [1, 1, 1, 1, 0, 1, 0.3]],
  ring:   [[0,   1, 1, 1,          1,   1,   1], [0.4, 1, 1, 1, 0.7, 1, 0.5], [1, 1, 1, 1, 0, 1, 0]],
  beam:   [[0,   1, 1, 1,          0,   1,   1], [0.1, 1, 1, 1, 1, 1, 1], [0.5, 1, 1, 1, 0.65, 1, 0.5], [1, 1, 1, 1, 0, 1, 0]],
  mote:   [[0,   1, 1, 1,          0,   1,   0.8], [0.12, 1, 1, 1, 1, 1, 0.8], [0.7, 1, 1, 1, 0.7, 1, 0.4], [1, 1, 1, 1, 0, 1, 0]],
  spark:  [[0,   1, 0.95, 0.8,     1,   1,   1], [0.35, 1, 0.7, 0.28, 1, 1, 0.7], [0.75, 0.95, 0.34, 0.08, 0.85, 1, 0.15], [1, 0.5, 0.1, 0.02, 0, 1, 0]],
  tspark: [[0,   1, 1, 1,          1,   1,   1], [0.5, 1, 1, 1, 0.9, 1, 0.35], [1, 1, 1, 1, 0, 1, 0]],
  ember:  [[0,   1, 0.62, 0.2,     1,   1,   0.7], [0.5, 0.95, 0.34, 0.07, 0.9, 1, 0.2], [1, 0.5, 0.1, 0.02, 0, 1, 0]],
  cool:   [[0,   1, 0.92, 0.7,     1,   1,   1], [0.22, 1, 0.6, 0.18, 1, 1, 0.5], [0.6, 0.85, 0.25, 0.05, 0.7, 1, 0], [1, 0.3, 0.05, 0.01, 0, 1, 0]],
  fire:   [[0,   1, 0.9, 0.58,     1,   0.85, 1], [0.05, 1, 0.68, 0.24, 1, 0.8, 0.75], [0.1, 1, 0.44, 0.1, 1, 0.7, 0.4],
           [0.17, 0.72, 0.22, 0.05, 0.95, 0.45, 0.12], [0.25, 0.28, 0.11, 0.06, 0.9, 0.15, 0], [0.36, 0.1, 0.085, 0.078, 0.8, 0, 0],
           [0.7, 0.085, 0.078, 0.072, 0.45, 0, 0], [1, 0.07, 0.066, 0.06, 0, 0, 0]],
  smoke:  [[0,   1, 1, 1,          0,   0,   0], [0.08, 1, 1, 1, 1, 0, 0], [0.55, 1, 1, 1, 0.8, 0, 0], [1, 1, 1, 1, 0, 0, 0]],
  burst:  [[0,   1, 1, 1,          1,   0,   0], [0.7, 1, 1, 1, 0.9, 0, 0], [1, 1, 1, 1, 0, 0, 0]],
  stone:  [[0,   1, 1, 1,          1,   0,   0], [0.8, 1, 1, 1, 1, 0, 0], [1, 1, 1, 1, 0, 0, 0]],
  decal:  [[0,   1, 1, 1,          1,   0,   0], [0.82, 1, 1, 1, 1, 0, 0], [1, 1, 1, 1, 0, 0, 0]],
  // a spent case: brass in the room's light, gone before the next hundred
  spent:  [[0,   1, 1, 1,          1,   0, 0], [0.25, 1, 1, 1, 1, 0, 0], [0.6, 0.9, 0.9, 0.9, 1, 0, 0], [0.85, 0.85, 0.85, 0.85, 1, 0, 0], [1, 0.85, 0.85, 0.85, 0, 0, 0]],
  // debris: leaves glowing hot, cools to dull casing that takes the room's light, gone at the end
  chip:   [[0,   1, 0.82, 0.52,    1,   0.6, 1.3], [0.06, 1, 0.56, 0.24, 1, 0.4, 0.9], [0.16, 0.42, 0.33, 0.28, 1, 0, 0.35],
           [0.4, 0.27, 0.26, 0.26, 1, 0, 0.05], [0.8, 0.24, 0.24, 0.24, 1, 0, 0], [1, 0.22, 0.22, 0.22, 0, 0, 0]],
};
function bakeRamps() {
  const names = Object.keys(RAMP_KEYS);
  RAMPS = new Float32Array(names.length * RAMP_N * 6);
  names.forEach((name, r) => {
    const keys = RAMP_KEYS[name];
    RAMP[name] = r;
    for (let i = 0; i < RAMP_N; i++) {
      const t = i / (RAMP_N - 1);
      let k = 0; while (k < keys.length - 2 && t > keys[k + 1][0]) k++;
      const a = keys[k], b = keys[k + 1], f = sat((t - a[0]) / Math.max(1e-6, b[0] - a[0]));
      for (let c = 0; c < 6; c++) RAMPS[(r * RAMP_N + i) * 6 + c] = a[c + 1] + (b[c + 1] - a[c + 1]) * f;
    }
  });
}

// ---------------------------------------------------------------------------------------------------------------
// Shaders
// ---------------------------------------------------------------------------------------------------------------
const VERT = `
attribute vec4 iPos;   // xyz, w = rotation (billboard / plane) or minimum width in px (stretched)
attribute vec4 iAxis;  // xyz = axis (stretched) / normal (plane) / x = ground-soften distance (billboard); w = mode
attribute vec4 iSize;  // width, height, additive, hot
attribute vec4 iUv;    // atlas rect
attribute vec4 iColor;
uniform vec2 uView;    // stage size in CSS px
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vFx;      // additive, hot, fade, view depth
varying vec2 vGround;  // height above the ground plane, soften distance
varying vec4 vNext;    // the sheet: next frame, share of it, 1 = this sprite is on the sheet (-1: mirrored)
varying vec2 vSunAt;   // the sun as the sprite sees it: to its right, up
uniform vec3 uSunV;    // towards the sun, camera space
void main() {
  vNext = vec4(0.0); vSunAt = vec2(0.0);
  if (iSize.z < -0.5) {
    float left = min(iUv.x, iUv.x + iUv.z), to = left > 0.74 ? -0.75 : 0.25, mir = iUv.z < 0.0 ? -1.0 : 1.0;
    vNext = vec4(iUv.xy + uv * iUv.zw + (to > 0.0 ? vec2(0.25, 0.0) : vec2(-0.75, 0.25)), -iSize.z - 1.0, mir);
    float sn = sin(iPos.w), cs = cos(iPos.w);
    vSunAt = iAxis.w < 0.5 ? vec2(uSunV.x * cs + uSunV.y * sn, uSunV.y * cs - uSunV.x * sn) : vec2(0.0, 0.7);
  }
  vec4 mv = modelViewMatrix * vec4(iPos.xyz, 1.0);
  float pxk = 2.0 / (projectionMatrix[1][1] * uView.y);   // metres per px at depth 1
  vec2 c = position.xy;
  float fade = 1.0;
  vGround = vec2(1.0, 0.0);
  if (iAxis.w < 0.5) {                                    // camera-facing billboard
    float pw = max(-mv.z, 0.05) * pxk;
    vec2 q = c * clamp(iSize.xy, vec2(pw * 1.2), vec2(pw * uView.y * 0.9));
    float sn = sin(iPos.w), cs = cos(iPos.w);
    vec2 r = vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
    mv.xy += r;
    vGround = vec2(iPos.y + dot(modelViewMatrix[1].xyz, vec3(r, 0.0)), iAxis.x);
    fade = iAxis.y > 0.5 ? smoothstep(0.10, 0.22, -mv.z) : smoothstep(0.12, 0.9, -mv.z);      // what leaves my own blaster may be close
  } else if (iAxis.w < 1.5) {                             // ribbon stretched along an axis, facing the camera
    vec3 ax = (modelViewMatrix * vec4(iAxis.xyz, 0.0)).xyz;
    mv.xyz += ax * (c.y * iSize.y);
    vec3 side = cross(ax, mv.xyz);
    float sl = length(side);
    side = sl > 1e-5 ? side / sl : vec3(1.0, 0.0, 0.0);
    float pw = max(-mv.z, 0.05) * pxk;
    mv.xyz += side * (c.x * clamp(iSize.x, iPos.w * pw, iPos.w * 14.0 * pw));
    fade = smoothstep(0.1, 0.8, -mv.z);
  } else {                                                // quad lying on a surface
    vec3 n = iAxis.xyz;
    vec3 t = abs(n.y) > 0.9 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), n));
    vec3 b = cross(n, t);
    vec2 q = c * iSize.xy;
    float sn = sin(iPos.w), cs = cos(iPos.w);
    vec2 r = vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
    mv.xyz += (modelViewMatrix * vec4(t * r.x + b * r.y, 0.0)).xyz;
    mv.xyz *= 0.9985;                                     // pull towards the eye: no z-fighting with the surface
  }
  vUv = iUv.xy + uv * iUv.zw;
  vColor = iColor;
  vFx = vec4(iSize.z, iSize.w, fade, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const FRAG = `
uniform sampler2D uMap;
uniform vec2 uOcc;     // x: how much additive sprites also cover what is behind them (AR, bright camera image); y: core tint
uniform sampler2D uSheet;
uniform vec3 uAmb, uSunC;
varying vec4 vNext;
varying vec2 vSunAt;
uniform vec3 uLit;     // the room's light on what is not light itself: smoke, dust, debris, scorch (SPEC 13.20)
#ifdef USE_FOG
uniform vec3 fogColor;
#ifdef FOG_EXP2
uniform float fogDensity;
#else
uniform float fogNear;
uniform float fogFar;
#endif
#endif
varying vec2 vUv;
varying vec4 vColor;
varying vec4 vFx;
varying vec2 vGround;
void main() {
  vec4 t = texture2D(uMap, vUv);
  float op = vColor.a * vFx.z;
  if (vGround.y > 0.0) op *= clamp(vGround.x / vGround.y, 0.0, 1.0);
  if (vNext.w != 0.0) {
    vec4 s = texture2D(uSheet, vUv);
    if (vNext.z > 0.001) { vec4 b = texture2D(uSheet, vNext.xy); s = mix(vec4(s.rgb * s.a, s.a), vec4(b.rgb * b.a, b.a), vNext.z); s.rgb /= max(s.a, 0.004); }
    float da = s.a * op, side = (s.g - 0.5) * vNext.w;
    vec3 lit = uAmb * (0.30 + 0.70 * s.r) + uSunC * max(0.0, s.r * (0.55 + 0.45 * vSunAt.y) + side * 1.5 * vSunAt.x);
    float h = s.b * vFx.y;                                // fire: white-yellow where it is thick, orange, then dull red
    float q = min(1.15, h * (0.35 + 1.15 * h) * (0.72 + 0.5 * s.r));
    vec3 fire = min(vec3(2.6, 1.75, 0.95) * q * q + vec3(1.5, 0.52, 0.06) * q + vec3(0.30, 0.03, 0.0) * h, vec3(1.0, 0.96, 0.82));
    gl_FragColor = vec4((vColor.rgb * lit * (1.0 - 0.7 * min(h, 1.0)) + fire) * da, da * (1.0 - 0.10 * min(h, 1.0)));
    return;
  }
  vec3 hot = mix(vec3(1.0), vColor.rgb, uOcc.y);
  vec3 col = (vColor.rgb * mix(uLit, vec3(1.0), vFx.x) * t.r + hot * (t.g * vFx.y)) * op;
  float cov = t.a * op;                                   // additive light never hides more than it adds
  float a = cov * (1.0 - vFx.x) + min(cov, max(col.r, max(col.g, col.b))) * uOcc.x * vFx.x;
  #ifdef USE_FOG
  #ifdef FOG_EXP2
  float fog = 1.0 - exp(-fogDensity * fogDensity * vFx.w * vFx.w);
  #else
  float fog = smoothstep(fogNear, fogFar, vFx.w);
  #endif
  col = mix(col, sqrt(fogColor) * a, fog * 0.8);
  #endif
  gl_FragColor = vec4(col, a);
}`;
const NUM_VERT = `
attribute vec4 nPos;   // world anchor, px from this glyph's centre up to the top of its target's stack
attribute vec4 nOff;   // glyph centre offset (px), glyph size (px)
attribute vec4 nUv;
attribute vec4 nColor;
uniform vec2 uView;
varying vec2 vUv;
varying vec4 vColor;
varying float vY;
void main() {
  vec4 clip = projectionMatrix * modelViewMatrix * vec4(nPos.xyz, 1.0);
  // a target at the top edge of the view: slide its whole stack down so it stays on screen, below the HUD strip
  float up = clip.y / max(clip.w, 1e-4) * 0.5 * uView.y + nOff.y + nPos.w;
  float over = max(0.0, up - uView.y * 0.33);
  clip.xy += (nOff.xy + position.xy * nOff.zw - vec2(0.0, over)) * 2.0 / uView * clip.w;
  vUv = nUv.xy + uv * nUv.zw;
  vColor = nColor;
  vY = uv.y;
  gl_Position = clip;
}`;
const NUM_FRAG = `
uniform sampler2D uMap;
uniform vec3 uStyle;   // outline strength, shadow strength, ink darkness
varying vec2 vUv;
varying vec4 vColor;
varying float vY;
void main() {
  vec3 m = texture2D(uMap, vUv).rgb;
  vec3 ink = vColor.rgb * uStyle.z;
  vec3 col = mix(ink, vColor.rgb * (0.78 + 0.44 * vY), m.r);
  float a = max(max(m.r, m.g * uStyle.x), m.b * uStyle.y) * vColor.a;
  gl_FragColor = vec4(col * a, a);
}`;

// ---------------------------------------------------------------------------------------------------------------
// Module state
// ---------------------------------------------------------------------------------------------------------------
const S = {
  shots: 3,
  ready: false, ctx: null, R: null, G: null, View: null, Arena: null,
  q: 2, ar: false, time: 0.5, dt: 0.5, frame: 0, cam: [0, EYE, 0], count: 0, digits: 0,
  mesh: null, numMesh: null, inst: null, numInst: null, buf: null, numBuf: null, mat: null, numMat: null,
  light: null, lightPeak: 0, lightAge: 9, lightDur: 0.4,
};
// Own mulberry32 with its state in a typed array. core makeRng() keeps its state in a closure variable, which V8 boxes
// as a heap number on almost every call: measured at ~3.5 KB of garbage per frame with a few hundred flickering sparks.
const RNG = new Uint32Array([0x51ab7e]);
function rng() {
  RNG[0] += 0x6D2B79F5;
  const a = RNG[0];
  let t = Math.imul(a ^ (a >>> 15), a | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
const rnd = (a, b) => a + (b - a) * rng();
let V1 = null;                                           // scratch THREE.Vector3
const A = [0, 0, 0], B = [0, 0, 0], D = [0, 0, 0], TB = [0, 0, 0, 0, 0, 0];   // scratch vectors

// Particle layout (one pool = Float32Array of STRIDE floats per particle).
const PX = 0, PY = 1, PZ = 2, VX = 3, VY = 4, VZ = 5, AGE = 6, LIFE = 7, S0 = 8, S1 = 9, GROW = 10, ASPECT = 11,
  ROT = 12, SPIN = 13, TR = 14, TG = 15, TBL = 16, ALPHA = 17, GRAV = 18, DRAG = 19, BOUNCE = 20, RAMPI = 21, SPRITE = 22,
  MODE = 23, AX = 24, AY = 25, AZ = 26, STRETCH = 27, FLICK = 28, SOFTG = 29, HOTK = 30, MINPX = 31, STRIDE = 32;
const M_BILL = 0, M_VEL = 1, M_PLANE = 2, M_AXIS = 3;
const P = { decal: null, smoke: null, glow: null };

function makePool(cap, sorted) {
  return { d: new Float32Array((cap + 1) * STRIDE), n: 0, cap, sink: cap * STRIDE, soft: cap, sorted,
    order: sorted ? new Uint16Array(cap) : null, key: sorted ? new Float32Array(cap) : null };
}
/** Start a particle; returns its offset in pool.d (a harmless sink slot when the pool is full). */
function emit(pool, sprite, ramp, x, y, z, life, s0, s1) {
  const d = pool.d, o = pool.n < pool.soft ? pool.n++ * STRIDE : pool.sink;
  d.fill(0, o, o + STRIDE);
  d[o + PX] = x; d[o + PY] = y; d[o + PZ] = z; d[o + LIFE] = life; d[o + S0] = s0; d[o + S1] = s1;
  d[o + GROW] = 1; d[o + ASPECT] = 1; d[o + TR] = 1; d[o + TG] = 1; d[o + TBL] = 1; d[o + ALPHA] = 1;
  d[o + RAMPI] = ramp; d[o + SPRITE] = sprite; d[o + AY] = 1; d[o + HOTK] = 1; d[o + MINPX] = 1.3;
  return o;
}
const tint = (d, o, c, k = 1) => { d[o + TR] = c[0] * k; d[o + TG] = c[1] * k; d[o + TBL] = c[2] * k; };
const vel = (d, o, x, y, z) => { d[o + VX] = x; d[o + VY] = y; d[o + VZ] = z; };
const axis = (d, o, mode, x, y, z) => { d[o + MODE] = mode; d[o + AX] = x; d[o + AY] = y; d[o + AZ] = z; };
/** How many particles to emit for a nominal count, given quality and how full the glow pool is. */
function many(n) {
  const load = P.glow.n / P.glow.soft;
  return Math.max(1, Math.round(n * SOFT.count[S.q] * (load > 0.85 ? 0.35 : load > 0.6 ? 0.65 : 1)));
}

/** Frame scalars are read from S (S.dt), not passed: V8 boxes a float argument on every call that is not inlined. */
function stepPool(pool) {
  const d = pool.d, dt = S.dt;
  let i = 0;
  while (i < pool.n) {
    const o = i * STRIDE, age = d[o + AGE] + dt;
    if (age >= d[o + LIFE]) { pool.n--; if (i !== pool.n) d.copyWithin(o, pool.n * STRIDE, pool.n * STRIDE + STRIDE); continue; }
    d[o + AGE] = age; i++;
    if (age < 0 || dt === 0) continue;
    const drag = d[o + DRAG];
    if (drag > 0) { const k = Math.exp(-drag * dt); d[o + VX] *= k; d[o + VY] *= k; d[o + VZ] *= k; }
    d[o + VY] -= d[o + GRAV] * dt;
    d[o + PX] += d[o + VX] * dt; d[o + PY] += d[o + VY] * dt; d[o + PZ] += d[o + VZ] * dt;
    d[o + ROT] += d[o + SPIN] * dt;
    const bounce = d[o + BOUNCE];
    if (bounce > 0 && d[o + PY] < 0.03 && d[o + VY] < 0) {
      d[o + PY] = 0.03; d[o + VY] *= -bounce; d[o + VX] *= 0.62; d[o + VZ] *= 0.62;
      if (d[o + VY] < 0.5) { d[o + BOUNCE] = 0; d[o + VY] = 0; d[o + GRAV] = 0; d[o + DRAG] = 6; d[o + SPIN] = 0; }
    }
  }
}

function sortPool(pool) {                                  // far to near, so alpha-blended puffs layer correctly
  const d = pool.d, n = pool.n, ord = pool.order, key = pool.key, cx = S.cam[0], cy = S.cam[1], cz = S.cam[2];
  for (let i = 0; i < n; i++) {
    const o = i * STRIDE, dx = d[o] - cx, dy = d[o + 1] - cy, dz = d[o + 2] - cz;
    key[i] = dx * dx + dy * dy + dz * dz; ord[i] = i;
  }
  for (let i = 1; i < n; i++) {
    const v = ord[i], kv = key[v];
    let j = i - 1;
    while (j >= 0 && key[ord[j]] < kv) { ord[j + 1] = ord[j]; j--; }
    ord[j + 1] = v;
  }
}

/** Where on the sheet a sprite is at time t of its life: SF = [u, v, width, height, rise, share of the next frame]. */
const SF = new Float64Array(6);
function sheetFrame(sprite, t, size, s1, flip) {
  SF[4] = SF[5] = 0;
  let u, v, w;
  if (sprite < HOLE) {
    let f;
    if (sprite === BURST || sprite === BALL) {
      let i = 0; while (i < FRAMES - 2 && t > SHEET_SEQ[i + 1][0]) i++;
      const a = SHEET_SEQ[i], b = SHEET_SEQ[i + 1], k = sat((t - a[0]) / (b[0] - a[0]));
      f = Math.min(i + k, FRAMES - 1.001); size = s1 * (a[1] + (b[1] - a[1]) * k) * (0.55 + 0.45 * sat(t * 40)); SF[4] = s1 * (a[2] + (b[2] - a[2]) * k);
    } else f = 4.6 + 6.3 * Math.pow(t, 0.8);
    const i = f | 0; SF[5] = f - i; w = 0.25; u = (i & 3) * 0.25; v = (i >> 2) * 0.25;
  } else { const c = sprite - HOLE; w = 0.125; u = (c & 7) * 0.125; v = 0.75 + (c >> 3) * 0.125; }
  // the picture's rows run downwards; two texels in from the edge of the cell
  const e = 1.5 / 1024;
  SF[0] = flip ? u + w - e : u + e; SF[2] = flip ? 2 * e - w : w - 2 * e; SF[1] = v + w - e; SF[3] = 2 * e - w;
  return size;
}
function writePool(pool, out, n) {
  const d = pool.d, cnt = pool.n, sorted = pool.sorted && cnt > 1;
  if (sorted) sortPool(pool);
  for (let k = 0; k < cnt && n < INST_MAX; k++) {
    const o = (sorted ? pool.order[k] : k) * STRIDE, age = d[o + AGE];
    if (age < 0) continue;
    const t = age / d[o + LIFE], rf = t * (RAMP_N - 1), ri = rf | 0, rk = rf - ri;
    const a0 = (d[o + RAMPI] * RAMP_N + ri) * 6, a1 = a0 + 6;
    const grow = d[o + GROW], e = grow === 1 ? t : 1 - Math.pow(1 - t, grow);
    let size = d[o + S0] + (d[o + S1] - d[o + S0]) * e;
    const mode = d[o + MODE];
    let alpha = (RAMPS[a0 + 3] + (RAMPS[a1 + 3] - RAMPS[a0 + 3]) * rk) * d[o + ALPHA];
    if (d[o + FLICK] > 0) alpha *= 1 - d[o + FLICK] * rng();
    const i = n * INST, s = d[o + SPRITE] * 4, sheet = d[o + SPRITE] >= SHEET;
    out[i] = d[o + PX]; out[i + 1] = d[o + PY]; out[i + 2] = d[o + PZ];
    if (sheet) { size = sheetFrame(d[o + SPRITE], t, size, d[o + S1], d[o + ROT] < 0); out[i + 1] += SF[4]; }
    if (mode === M_BILL) {
      out[i + 3] = d[o + ROT]; out[i + 4] = d[o + SOFTG]; out[i + 5] = d[o + STRETCH]; out[i + 6] = 0; out[i + 7] = 0;
      out[i + 8] = size; out[i + 9] = size * d[o + ASPECT];
    } else if (mode === M_PLANE) {
      out[i + 3] = d[o + ROT]; out[i + 4] = d[o + AX]; out[i + 5] = d[o + AY]; out[i + 6] = d[o + AZ]; out[i + 7] = 2;
      out[i + 8] = size; out[i + 9] = size * d[o + ASPECT];
    } else {
      let len = d[o + STRETCH];
      if (mode === M_VEL) {
        const vx = d[o + VX], vy = d[o + VY], vz = d[o + VZ], sp = Math.sqrt(vx * vx + vy * vy + vz * vz);
        if (sp > 0.05) { d[o + AX] = vx / sp; d[o + AY] = vy / sp; d[o + AZ] = vz / sp; }
        len = size * d[o + ASPECT] + sp * d[o + STRETCH];
      }
      out[i + 3] = d[o + MINPX]; out[i + 4] = d[o + AX]; out[i + 5] = d[o + AY]; out[i + 6] = d[o + AZ]; out[i + 7] = 1;
      out[i + 8] = size; out[i + 9] = len;
    }
    out[i + 10] = sheet ? -1 - SF[5] : RAMPS[a0 + 4] + (RAMPS[a1 + 4] - RAMPS[a0 + 4]) * rk;
    out[i + 11] = (RAMPS[a0 + 5] + (RAMPS[a1 + 5] - RAMPS[a0 + 5]) * rk) * d[o + HOTK];
    if (sheet) { out[i + 11] = d[o + HOTK]; out[i + 12] = SF[0]; out[i + 13] = SF[1]; out[i + 14] = SF[2]; out[i + 15] = SF[3]; } else { out[i + 12] = RECT[s]; out[i + 13] = RECT[s + 1]; out[i + 14] = RECT[s + 2]; out[i + 15] = RECT[s + 3]; }
    out[i + 16] = (RAMPS[a0] + (RAMPS[a1] - RAMPS[a0]) * rk) * d[o + TR];
    out[i + 17] = (RAMPS[a0 + 1] + (RAMPS[a1 + 1] - RAMPS[a0 + 1]) * rk) * d[o + TG];
    out[i + 18] = (RAMPS[a0 + 2] + (RAMPS[a1 + 2] - RAMPS[a0 + 2]) * rk) * d[o + TBL];
    out[i + 19] = alpha;
    n++;
  }
  return n;
}

/** Write one instance directly (tracers, motes). mode: 0 billboard (w4 = rotation), 1 ribbon (w4 = min px). */
function put(out, n, x, y, z, w4, ax, ay, az, mode, w, h, add, hot, sprite, flip, c, k, alpha) {
  if (n >= INST_MAX) return n;
  const i = n * INST, s = sprite * 4;
  out[i] = x; out[i + 1] = y; out[i + 2] = z; out[i + 3] = w4;
  out[i + 4] = ax; out[i + 5] = ay; out[i + 6] = az; out[i + 7] = mode;
  out[i + 8] = w; out[i + 9] = h; out[i + 10] = add; out[i + 11] = hot;
  out[i + 12] = flip ? RECT[s] + RECT[s + 2] : RECT[s]; out[i + 13] = RECT[s + 1]; out[i + 14] = flip ? -RECT[s + 2] : RECT[s + 2]; out[i + 15] = RECT[s + 3];
  out[i + 16] = c[0] * k; out[i + 17] = c[1] * k; out[i + 18] = c[2] * k; out[i + 19] = alpha;
  return n + 1;
}

// ---------------------------------------------------------------------------------------------------------------
// Small vector helpers (scratch outputs, no allocation)
// ---------------------------------------------------------------------------------------------------------------
/** Tangent basis for a unit normal -> TB = [tx, ty, tz, bx, by, bz]. */
function basis(nx, ny, nz) {
  let tx, ty, tz;
  if (Math.abs(ny) > 0.9) { tx = 1; ty = 0; tz = 0; } else { const l = Math.hypot(nz, nx) || 1; tx = nz / l; ty = 0; tz = -nx / l; }
  TB[0] = tx; TB[1] = ty; TB[2] = tz;
  TB[3] = ny * tz - nz * ty; TB[4] = nz * tx - nx * tz; TB[5] = nx * ty - ny * tx;
}
/** Random unit vector within a cone around n; spread 0 = along n, 1 = hemisphere, 2 = full sphere. Needs basis(n). */
function coneDir(nx, ny, nz, spread, out) {
  const c = 1 - rng() * spread, s = Math.sqrt(Math.max(0, 1 - c * c)), a = rng() * TAU, ca = Math.cos(a) * s, sa = Math.sin(a) * s;
  out[0] = nx * c + TB[0] * ca + TB[3] * sa; out[1] = ny * c + TB[1] * ca + TB[4] * sa; out[2] = nz * c + TB[2] * ca + TB[5] * sa;
}
const vec3of = (v, out) => {
  if (!v) return false;
  if (typeof v.length === 'number') { out[0] = +v[0]; out[1] = +v[1]; out[2] = +v[2]; } else { out[0] = +v.x; out[1] = +v.y; out[2] = +v.z; }
  return out[0] === out[0] && out[1] === out[1] && out[2] === out[2];
};
/** Height of the surface under a point (ground or a box top), or -1 when it is more than `reach` below. */
function floorUnder(x, y, z, reach) {
  if (S.ar || S.G.world !== 'sim') return y <= reach ? 0 : -1;
  const h = S.Arena.ray('sim', x, y + 0.25, z, 0, -1, 0, reach + 0.25);
  if (h.t < 0.02) return y <= reach ? 0 : -1;               // the probe started inside a box (blast on a wall)
  return h.kind === 'none' ? -1 : y + 0.25 - h.t;
}

// ---------------------------------------------------------------------------------------------------------------
// Tracers
// ---------------------------------------------------------------------------------------------------------------
const TRC = [];
let trN = 0;
function addTracer(look, c, sx, sy, sz, dx, dy, dz, len, mine) {
  if (trN >= TRACER_MAX) return;
  const t = TRC[trN++], ar = S.ar ? 1.3 : 1;
  t.k = (mine ? 1.3 : 1) * (look.dim || 1); t.dim = look.dim || 1;                                     // my own bolts are seen end-on: a little bolder
  t.x = sx; t.y = sy; t.z = sz; t.dx = dx; t.dy = dy; t.dz = dz; t.len = len; t.head = 0; t.age = 0;
  t.style = look.style; t.speed = look.speed; t.bolt = look.bolt; t.trail = look.trail; t.linger = look.linger;
  t.core = look.core * ar; t.halo = look.halo * (S.ar ? 1.12 : 1); t.glow = look.glow * ar; t.c = c;
  // the line a bolt leaves: mine at every quality, other shooters' only above the lowest
  t.after = mine || S.q > 0 ? look.after : 0; t.line = look.line * (S.ar ? 1.3 : 1);
}
// Rows of a tracer are staged in LAY and written by one loop, so no float ever travels through a function call.
// Per layer: from, to (metres along the bolt), width, sprite, tint gain, alpha, hot, min px, additive, flags.
const LW = 10, LAY = new Float32Array(6 * LW), L_FLIP = 1, L_BILL = 2;   // L_BILL: a billboard at `to`, `width` across
function flushLayers(t, out, n, end) {
  const L = LAY, c = t.c;
  for (let o = 0; o < end && n < INST_MAX; o += LW, n++) {
    const from = L[o], to = L[o + 1], m = (from + to) * 0.5, flags = L[o + 9], i = n * INST, s = L[o + 3] * 4, k = L[o + 4], flip = flags === L_FLIP;
    out[i] = t.x + t.dx * m; out[i + 1] = t.y + t.dy * m; out[i + 2] = t.z + t.dz * m;
    if (flags === L_BILL) { out[i + 3] = 0; out[i + 4] = 0; out[i + 5] = 0; out[i + 6] = 0; out[i + 7] = 0; out[i + 8] = L[o + 2]; out[i + 9] = L[o + 2]; }
    else { out[i + 3] = L[o + 7]; out[i + 4] = t.dx; out[i + 5] = t.dy; out[i + 6] = t.dz; out[i + 7] = 1; out[i + 8] = L[o + 2]; out[i + 9] = to - from; }
    out[i + 10] = L[o + 8]; out[i + 11] = L[o + 6];
    out[i + 12] = flip ? RECT[s] + RECT[s + 2] : RECT[s]; out[i + 13] = RECT[s + 1]; out[i + 14] = flip ? -RECT[s + 2] : RECT[s + 2]; out[i + 15] = RECT[s + 3];
    out[i + 16] = c[0] * k; out[i + 17] = c[1] * k; out[i + 18] = c[2] * k; out[i + 19] = L[o + 5];
  }
  return n;
}
/** The line a bolt leaves between the muzzle and where it has got to (SPEC 13.20): a thin glowing thread, white-hot in
 *  the middle, that fades in t.after seconds - what makes a shot across a room visible at all, the bolt itself being
 *  there for one frame. Volt's is overlaid with jagged arcs that jump every frame. */
function writeAfter(t, out, n) {
  const f = 1 - t.age / t.after, b = Math.min(t.head, t.len), a = Math.min(b * 0.1, 0.05);
  if (f <= 0 || b - a < 0.05) return n;
  const L = LAY, fade = Math.pow(f, 1.2), k = t.k > 1 ? 1 : 0.8, px = 2.6 * t.k;
  let o = 0;
  if (S.ar && S.q > 0) {                                    // a dark casing: the thread reads on a bright camera picture
    L[o] = a; L[o + 1] = b; L[o + 2] = t.line * 1.5; L[o + 3] = SPR.line; L[o + 4] = 0.05; L[o + 5] = 0.6 * f; L[o + 6] = 0; L[o + 7] = px * 1.7; L[o + 8] = 0; L[o + 9] = 0; o += LW;
  }
  L[o] = a; L[o + 1] = b; L[o + 2] = t.line; L[o + 3] = SPR.line; L[o + 4] = 1; L[o + 5] = 0.95 * fade * k; L[o + 6] = 1.8; L[o + 7] = px; L[o + 8] = 1; L[o + 9] = 0; o += LW;
  if (t.style === ZAP && S.q > 0) {
    const segs = clamp(Math.ceil((b - a) / 1.3), 1, 4), step = (b - a) / segs, fl = fade * (0.6 + 0.4 * rng());
    for (let i = 0; i < segs; i++) {
      L[o] = a + step * i; L[o + 1] = a + step * (i + 1); L[o + 2] = t.core * 3.4; L[o + 3] = SPR.zap; L[o + 4] = 1; L[o + 5] = fl; L[o + 6] = 1.5; L[o + 7] = 4.5 * t.k; L[o + 8] = 1; L[o + 9] = rng() < 0.5 ? L_FLIP : 0; o += LW;
    }
  }
  return flushLayers(t, out, n, o);
}
function writeBolt(t, out, n) {
  const L = LAY, b = Math.min(t.head, t.len), zap = t.style === ZAP, flick = zap ? 0.75 + 0.5 * rng() : 1;
  const a = Math.min(b, Math.max(0, t.head - t.trail * t.speed)), a2 = Math.max(0, t.head - t.bolt);
  let o = 0;
  if (t.after > 0) n = writeAfter(t, out, n);
  if (b - a > 0.02) {
    if (S.ar && t.dim === 1) {                              // dark underlay: the bolt reads on a bright camera image
      L[o] = a; L[o + 1] = b; L[o + 2] = t.halo * 1.25; L[o + 3] = SPR.trail; L[o + 4] = 0.1; L[o + 5] = 0.55; L[o + 6] = 0; L[o + 7] = 6; L[o + 8] = 0; L[o + 9] = 0; o += LW;
      if (b - a2 > 0.02) {                                  // and a tight dark casing round the hot streak, for pale beams
        L[o] = a2; L[o + 1] = b; L[o + 2] = t.core * 3.4; L[o + 3] = SPR.core; L[o + 4] = 0.05; L[o + 5] = 0.8; L[o + 6] = 0; L[o + 7] = 5.5 * t.k; L[o + 8] = 0; L[o + 9] = 0; o += LW;
      }
    }
    L[o] = a; L[o + 1] = b; L[o + 2] = t.halo; L[o + 3] = SPR.trail; L[o + 4] = 1; L[o + 5] = 0.9 * t.k; L[o + 6] = 0; L[o + 7] = 4.5 * t.k; L[o + 8] = 1; L[o + 9] = 0; o += LW;
  }
  if (b - a2 > 0.02) {                                      // white-hot streak (jagged and flickering for Volt)
    L[o] = a2; L[o + 1] = b; L[o + 2] = zap ? t.core * 3.2 : t.core; L[o + 3] = zap ? SPR.zap : SPR.core; L[o + 4] = flick; L[o + 5] = t.dim < 1 ? 0.55 : 1; L[o + 6] = 1.5;
    L[o + 7] = (zap ? 5 : 1.8) * t.k; L[o + 8] = 1; L[o + 9] = zap && rng() < 0.5 ? L_FLIP : 0; o += LW;
  }
  if (t.head < t.len && S.q > 0 && t.dim === 1) {           // head glow while in flight
    L[o] = b; L[o + 1] = b; L[o + 2] = t.glow; L[o + 3] = SPR.glow; L[o + 4] = flick; L[o + 5] = 0.9; L[o + 6] = 1; L[o + 7] = 0; L[o + 8] = 1; L[o + 9] = L_BILL; o += LW;
  }
  return flushLayers(t, out, n, o);
}
function writeBeam(t, out, n) {
  const L = LAY, b = Math.min(t.head, t.len), k = sat(t.age / t.linger), a = Math.min(b * 0.1, 0.12);
  if (b - a < 0.05) return n;
  let o = 0;
  if (S.ar) {
    L[o] = a; L[o + 1] = b; L[o + 2] = t.halo * 0.8; L[o + 3] = SPR.line; L[o + 4] = 0.1; L[o + 5] = Math.pow(1 - k, 2) * 0.55; L[o + 6] = 0; L[o + 7] = 6; L[o + 8] = 0; L[o + 9] = 0; o += LW;
    L[o] = a; L[o + 1] = b; L[o + 2] = t.core * 2.6; L[o + 3] = SPR.line; L[o + 4] = 0.05; L[o + 5] = Math.pow(1 - k, 2) * 0.8; L[o + 6] = 0; L[o + 7] = 5.5; L[o + 8] = 0; L[o + 9] = 0; o += LW;
  }
  L[o] = a; L[o + 1] = b; L[o + 2] = t.halo * (0.7 + 0.5 * k); L[o + 3] = SPR.line; L[o + 4] = 1; L[o + 5] = Math.pow(1 - k, 1.2) * 0.9; L[o + 6] = 0; L[o + 7] = 6 * t.k; L[o + 8] = 1; L[o + 9] = 0; o += LW;
  L[o] = a; L[o + 1] = b; L[o + 2] = t.core * (1 - 0.65 * k); L[o + 3] = SPR.line; L[o + 4] = 1; L[o + 5] = Math.pow(1 - k, 1.8); L[o + 6] = 1.6; L[o + 7] = 2.8 * t.k; L[o + 8] = 1; L[o + 9] = 0; o += LW;
  if (t.head < t.len) {
    L[o] = b; L[o + 1] = b; L[o + 2] = t.glow; L[o + 3] = SPR.glow; L[o + 4] = 1; L[o + 5] = 1; L[o + 6] = 1.2; L[o + 7] = 0; L[o + 8] = 1; L[o + 9] = L_BILL; o += LW;
  }
  return flushLayers(t, out, n, o);
}
function stepTracers(out, n) {
  const dt = S.dt;
  let i = 0;
  while (i < trN) {
    const t = TRC[i];
    t.age += dt; t.head += t.speed * dt;
    const done = t.style === BEAM ? t.age >= t.linger : t.head - t.trail * t.speed >= t.len && t.age >= t.after;
    if (done) { trN--; TRC[i] = TRC[trN]; TRC[trN] = t; continue; }
    n = t.style === BEAM ? writeBeam(t, out, n) : writeBolt(t, out, n);
    i++;
  }
  return n;
}

// ---------------------------------------------------------------------------------------------------------------
// Effect recipes. Positions in arena space. `delay` postpones the effect until its tracer arrives.
// ---------------------------------------------------------------------------------------------------------------
function sparks(pool, n, ramp, x, y, z, nx, ny, nz, spread, v0, v1, life0, life1, size, c, ck, delay, grav, bounce) {
  const d = pool.d;
  basis(nx, ny, nz);
  for (let i = 0; i < n; i++) {
    coneDir(nx, ny, nz, spread, D);
    const sp = rnd(v0, v1), o = emit(pool, SPR.streak, ramp, x, y, z, rnd(life0, life1), size * rnd(0.7, 1.3), size * 0.5);
    vel(d, o, D[0] * sp, D[1] * sp, D[2] * sp); axis(d, o, M_VEL, D[0], D[1], D[2]);
    d[o + ASPECT] = 2.2; d[o + STRETCH] = 0.034; d[o + GRAV] = grav; d[o + DRAG] = 1.3; d[o + BOUNCE] = bounce;
    d[o + FLICK] = 0.25; d[o + AGE] = -delay; d[o + MINPX] = 1.3;
    tint(d, o, c, ck);
  }
}

/** Oldest decal out when the decal pool is at its soft limit (small scorches go before blast marks). */
function makeRoomForDecal() {
  const p = P.decal, d = p.d;
  if (p.n < p.soft) return;
  let best = -1, score = -1;
  for (let i = 0; i < p.n; i++) {
    const o = i * STRIDE, sc = d[o + AGE] / d[o + LIFE] + (d[o + S0] < 1 ? 1 : 0);
    if (sc > score) { score = sc; best = i; }
  }
  if (best >= 0) { p.n--; if (best !== p.n) d.copyWithin(best * STRIDE, p.n * STRIDE, p.n * STRIDE + STRIDE); }
}
/** Keep a decal on the face it landed on: FIT = [x, y, z, size], moved and shrunk inside that box face (sim only). */
const FIT = [0, 0, 0, 0];
const fit1 = (v, lo, hi, s) => clamp(v, lo + s * 0.5, hi - s * 0.5);
function fitDecal(x, y, z, nx, ny, nz, size) {
  FIT[0] = x; FIT[1] = y; FIT[2] = z; FIT[3] = size;
  if (S.ar || S.G.world !== 'sim') return;
  const h = S.Arena.ray('sim', x + nx * 0.12, y + ny * 0.12, z + nz * 0.12, -nx, -ny, -nz, 0.3), b = h.box;
  if (h.kind !== 'box' || !b) return;
  const x0 = b.x - b.w / 2, x1 = b.x + b.w / 2, z0 = b.z - b.d / 2, z1 = b.z + b.d / 2;
  if (ny > 0.7) { const s = Math.min(size, b.w, b.d); FIT[0] = fit1(x, x0, x1, s); FIT[2] = fit1(z, z0, z1, s); FIT[3] = s; }
  else if (Math.abs(nx) > 0.7) { const s = Math.min(size, b.d, b.h); FIT[2] = fit1(z, z0, z1, s); FIT[1] = fit1(y, 0, b.h, s); FIT[3] = s; }
  else if (Math.abs(nz) > 0.7) { const s = Math.min(size, b.w, b.h); FIT[0] = fit1(x, x0, x1, s); FIT[1] = fit1(y, 0, b.h, s); FIT[3] = s; }
}
function decal(sprite, x, y, z, nx, ny, nz, size, life, alpha, delay) {
  makeRoomForDecal();
  fitDecal(x, y, z, nx, ny, nz, size);
  const d = P.decal.d, o = emit(P.decal, sprite, RAMP.decal, FIT[0] + nx * 0.02, FIT[1] + ny * 0.02, FIT[2] + nz * 0.02, life, FIT[3], FIT[3]);
  axis(d, o, M_PLANE, nx, ny, nz); d[o + ROT] = rng() * TAU; d[o + ALPHA] = alpha; d[o + AGE] = -delay; d[o + HOTK] = 0; P.decal.last = o;
}
/** Blast mark on the nearest wall within reach of an explosion (sim only). */
function wallScorch(x, y, z, fb) {
  const reach = fb * 0.9 + 0.3;
  let best = reach, bx = 0, bz = 0;
  for (let i = 0; i < 4; i++) {
    const dx = i === 0 ? 1 : i === 1 ? -1 : 0, dz = i === 2 ? 1 : i === 3 ? -1 : 0;
    const h = S.Arena.ray('sim', x, y, z, dx, 0, dz, reach);
    if (h.kind === 'box' && h.t > 0.02 && h.t < best) { best = h.t; bx = dx; bz = dz; }
  }
  if (best < reach) decal(SOOTED, x + bx * best, y, z + bz * best, -bx, 0, -bz, fb * 1.9 * (1 - 0.5 * best / reach), 26, 0.8, 0.03);
}

function impactWorld(x, y, z, nx, ny, nz, ix, iy, iz, c, k, delay) {
  // a hole with the face broken off round it, a spit of dust along the surface normal, chips that fall; hardly any light
  const g = P.glow, d = g.d, s = P.smoke, sd = s.d, ground = ny > 0.7, sim = !S.ar && S.G.world === 'sim';
  const px = x + nx * 0.03, py = y + ny * 0.03, pz = z + nz * 0.03, sh = shadeAt(px, py, pz);
  const stuff = sim ? (ground || y < 0.95 ? STONEDUST : PLASTER) : ROOMDUST;
  let o = emit(g, SPR.glow, RAMP.flash, px, py, pz, 0.045, 0.17 * k, 0.1 * k); tint(d, o, HOT); d[o + ALPHA] = 0.8; d[o + AGE] = -delay;
  const dn = ix * nx + iy * ny + iz * nz;
  let rx = ix - 2 * dn * nx + nx * 0.9, ry = iy - 2 * dn * ny + ny * 0.9, rz = iz - 2 * dn * nz + nz * 0.9;
  const rl = Math.hypot(rx, ry, rz) || 1; rx /= rl; ry /= rl; rz /= rl;
  sparks(g, many(3 * k), RAMP.spark, px, py, pz, rx, ry, rz, 0.8, 3, 9, 0.08, 0.22, 0.012, HOT, 0.9, delay, 9.8, 0);
  if (!S.ar || ground) { decal((sim && !ground && y > 0.95 ? HOLE : STONE) + (rng() * 4 | 0), x, y, z, nx, ny, nz, rnd(0.22, 0.32) * Math.sqrt(k), 24 + rng() * 4, 1, delay); tint(P.decal.d, P.decal.last, stuff, sh * 1.12); }
  basis(nx, ny, nz);
  const chips = S.q > 0 ? many(5 * k) : 2;
  for (let i = 0; i < chips; i++) {
    coneDir(nx, ny, nz, 0.95, D); const v = rnd(1.2, 4.2), sz = rnd(0.012, 0.034) * Math.sqrt(k);
    o = emit(s, CHIPS + (rng() * 4 | 0), RAMP.stone, px, py, pz, rnd(0.6, 1.1), sz, sz); vel(sd, o, D[0] * v, D[1] * v + 0.8, D[2] * v);
    sd[o + GRAV] = 9.8; sd[o + BOUNCE] = 0.3; sd[o + ROT] = rng() * TAU; sd[o + SPIN] = rnd(-18, 18); sd[o + AGE] = -delay; tint(sd, o, stuff, sh * 1.1);
  }
  const jets = S.q > 0 ? 3 : 1;
  for (let i = 0; i < jets; i++) {                           // a quick narrow jet, then the cloud it leaves
    const v = i === 0 ? 3.4 : i === 1 ? 1.7 : 0.7, big = 0.55 + 0.35 * i;
    o = emit(s, i === 1 ? DUSTY : i & 1 ? PUFF : PUFF2, RAMP.smoke, px + nx * 0.04, py + ny * 0.04, pz + nz * 0.04, rnd(0.5, 0.75) + 0.35 * i, 0.07 * k, big * rnd(0.85, 1.15) * Math.sqrt(k));
    vel(sd, o, nx * v + rnd(-0.3, 0.3), ny * v + rnd(0, 0.35), nz * v + rnd(-0.3, 0.3)); sd[o + DRAG] = 5; sd[o + GROW] = 2.6; sd[o + GRAV] = 0.25;
    sd[o + ROT] = rnd(-3, 3); sd[o + SPIN] = rnd(-0.5, 0.5); sd[o + AGE] = -delay; sd[o + ALPHA] = i === 0 ? 0.72 : 0.5; sd[o + SOFTG] = 0.05; tint(sd, o, stuff, sh);
  }
}
/** How bright a thing made of plain matter stands there: full in the sun of the range, about a third in its shade. */
function shadeAt(x, y, z) { const m = S.ctx.mods && S.ctx.mods.Arena3D; return S.ar || !m || !m.sunAt ? 1 : 0.42 + 0.58 * m.sunAt(x, z, Math.max(0.05, y)); }
const PLASTER = [1.12, 1.02, 0.88], STONEDUST = [0.92, 0.80, 0.63], ROOMDUST = [0.92, 0.9, 0.87];
const lerp3 = (a, b, t) => a + (b - a) * t;
const DUST = [0.95, 0.83, 0.66], WISP = [0.7, 0.69, 0.68];

/** Real world: a soft dark patch behind a flash, so a pale beam still reads on a bright camera picture. */
function backing(x, y, z, size, life, delay) {
  if (!S.ar) return;
  const s = P.smoke, o = emit(s, SPR.glow, RAMP.smoke, x, y, z, life, size * 0.75, size);
  tint(s.d, o, SOOT); s.d[o + ALPHA] = 0.5; s.d[o + AGE] = -delay;
}
const SOOT = [0.02, 0.022, 0.03];

function splashPlayer(x, y, z, ix, iy, iz, c, head, delay, k) {
  // a round on armour: a hard bright point, sparks back along the shot, a breath of grey dust, a flake or two of paint
  const g = P.glow, d = g.d, s = P.smoke, sd = s.d, m = (head ? 1.35 : 1) * k, sh = shadeAt(x, y, z);
  let o = emit(g, SPR.muzzle, RAMP.flash, x, y, z, head ? 0.075 : 0.05, 0.22 * m, 0.1 * m);
  tint(d, o, AMBER, 1.1); d[o + ALPHA] = 0.85; d[o + ROT] = rng() * TAU; d[o + HOTK] = 1.5; d[o + AGE] = -delay;
  if (head) { o = emit(g, SPR.glow, RAMP.flash, x, y, z, 0.09, 0.7 * m, 0.3 * m); tint(d, o, HOT); d[o + AGE] = -delay; }
  sparks(g, many((head ? 16 : 9) * k), RAMP.spark, x, y, z, -ix, -iy + 0.25, -iz, 1.05, 3, 10 * Math.sqrt(m), 0.12, 0.42, 0.016, HOT, 1.05, delay, 9.8, 0.3);
  const puffs = S.q > 0 ? 2 : 1;
  for (let i = 0; i < puffs; i++) {
    o = emit(s, i ? PUFF : PUFF2, RAMP.smoke, x - ix * 0.06, y - iy * 0.06, z - iz * 0.06, rnd(0.45, 0.8), 0.08 * m, rnd(0.4, 0.65) * m);
    vel(sd, o, -ix * 1.1 + rnd(-0.3, 0.3), 0.4, -iz * 1.1 + rnd(-0.3, 0.3)); sd[o + DRAG] = 3.5; sd[o + GROW] = 2.2; sd[o + ROT] = rnd(-3, 3); sd[o + ALPHA] = 0.5; sd[o + AGE] = -delay; tint(sd, o, WISP, sh);
  }
  if (S.q > 0) debrisChips(head ? 4 : 2, x, y, z, -ix, -iz, sh, delay);
}
function debrisChips(n, x, y, z, dx, dz, sh, delay) {
  const s = P.smoke, sd = s.d;
  for (let i = 0; i < n; i++) {
    const sz = rnd(0.015, 0.035), o = emit(s, CHIPS + (rng() * 4 | 0), RAMP.stone, x, y, z, rnd(0.6, 1), sz, sz); vel(sd, o, dx * rnd(0.5, 2.5) + rnd(-1.4, 1.4), rnd(0.5, 2.6), dz * rnd(0.5, 2.5) + rnd(-1.4, 1.4));
    sd[o + GRAV] = 9.8; sd[o + BOUNCE] = 0.35; sd[o + ROT] = rng() * TAU; sd[o + SPIN] = rnd(-20, 20); sd[o + AGE] = -delay; tint(sd, o, CHIPGREY, sh);
  }
}
const CHIPGREY = [0.42, 0.43, 0.42];

/** A shot that lands on nothing: a small puff where it runs out, bigger the further away, so it can be seen at all. */
function fizzle(x, y, z, dist, c, k, delay) {
  if (S.q === 0) return;
  const s = P.smoke, sd = s.d, m = k * clamp(dist * 0.035, 0.35, 1.5);
  const o = emit(s, rng() < 0.5 ? PUFF : PUFF2, RAMP.smoke, x, y, z, rnd(0.4, 0.7), 0.1 * m, rnd(0.6, 0.85) * m);
  vel(sd, o, rnd(-0.2, 0.2) * m, rnd(0.15, 0.4) * m, rnd(-0.2, 0.2) * m);
  sd[o + DRAG] = 2; sd[o + GROW] = 2; sd[o + ROT] = rnd(-3, 3); sd[o + SPIN] = rnd(-0.6, 0.6); sd[o + ALPHA] = 0.4; sd[o + AGE] = -delay; tint(sd, o, WISP);
}
/** Debris: n chips of casing thrown out from (x, y0..y1, z), tumbling, bouncing, cooling (ramp 'chip'). */
function debris(n, x, y0, y1, z, c, size, speed, delay) {
  const g = P.glow, d = g.d;
  A[0] = lerp3(1, c[0], 0.3); A[1] = lerp3(1, c[1], 0.3); A[2] = lerp3(1, c[2], 0.3);
  for (let i = 0; i < n; i++) {
    randSphere(D);
    const sz = size * rnd(0.6, 1.25), o = emit(g, SPR.shard, RAMP.chip, x + D[0] * 0.2, rnd(y0, y1), z + D[2] * 0.2, rnd(0.9, 1.5), sz, sz * 0.85);
    vel(d, o, D[0] * rnd(0.45, 1) * speed, Math.abs(D[1]) * speed * 0.8 + 2, D[2] * rnd(0.45, 1) * speed);
    d[o + GRAV] = 11; d[o + BOUNCE] = 0.42; d[o + DRAG] = 0.3; d[o + ROT] = rng() * TAU; d[o + SPIN] = rnd(-16, 16); d[o + ASPECT] = rnd(0.4, 1);
    d[o + AGE] = -delay; tint(d, o, A);
  }
}
/** A spent brass case thrown from the port of the blaster in hand (viewmodel.js): falls, bounces once on the floor, fades. */
const BRASS = [0.78, 0.60, 0.31];
function casing(x, y, z, vx, vy, vz) {
  if (!S.ready || S.q < 1) return;
  const g = P.glow, d = g.d, o = emit(g, SPR.casing, RAMP.spent, x, y, z, rnd(0.95, 1.15), 0.011, 0.011);
  vel(d, o, vx, vy, vz); tint(d, o, BRASS); d[o + GRAV] = 9.8; d[o + BOUNCE] = 0.34; d[o + ROT] = rng() * TAU; d[o + SPIN] = rnd(-26, 26); d[o + ASPECT] = 2.5; d[o + MINPX] = 0; d[o + STRETCH] = 1;
}
/** A thread of warm vapour off a hot muzzle after long fire (k: how hot, 0..1). */
const VAPOUR = [0.42, 0.43, 0.45];
function wisp(x, y, z, k) {
  if (!S.ready || S.q < 2) return;
  const s = P.smoke, d = s.d, o = emit(s, PUFF, RAMP.smoke, x, y, z, rnd(0.6, 0.9), 0.022, rnd(0.09, 0.13));
  vel(d, o, rnd(-0.05, 0.05), rnd(0.22, 0.34), rnd(-0.05, 0.05)); tint(d, o, VAPOUR); d[o + ALPHA] = 0.18 * k; d[o + ROT] = rng() * TAU; d[o + SPIN] = rnd(-1, 1); d[o + GROW] = 1.6; d[o + SOFTG] = 0.05; d[o + STRETCH] = 1; d[o + DRAG] = 0.8;
}
/** Smoke that hangs for a moment where a rig came apart: n puffs between y0 and y1, rising slowly. */
function wreckSmoke(n, x, y0, y1, z, size) {
  const s = P.smoke, sd = s.d;
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, r = rnd(0, 0.3) * size;
    const o = emit(s, i & 1 ? PUFF : PUFF2, RAMP.smoke, x + Math.cos(a) * r, rnd(y0, y1), z + Math.sin(a) * r, rnd(1.1, 1.8), 0.5 * size, rnd(1.3, 1.8) * size);
    vel(sd, o, Math.cos(a) * 0.5, rnd(0.5, 1.3), Math.sin(a) * 0.5);
    sd[o + DRAG] = 1.4; sd[o + GRAV] = -0.5; sd[o + GROW] = 1.8; sd[o + ROT] = rng() * TAU; sd[o + SPIN] = rnd(-0.6, 0.6);
    sd[o + AGE] = -rnd(0.04, 0.2); sd[o + ALPHA] = 0.5; sd[o + SOFTG] = 0.3 * size; tint(sd, o, WRECK);
  }
}
const WRECK = [0.36, 0.35, 0.345];

function metalSparks(x, y, z, ix, iy, iz, c, k, delay) { splashPlayer(x, y, z, ix, iy, iz, c, false, delay, k); }

function muzzleFlash(x, y, z, dx, dy, dz, c, k) {
  const g = P.glow, d = g.d, f = S.ar ? 1.2 : 1, s = P.smoke, sd = s.d;
  let o = emit(g, SPR.muzzle, RAMP.flash, x + dx * 0.08, y + dy * 0.08, z + dz * 0.08, 0.045, 0.40 * k * f, 0.22 * k);
  tint(d, o, FIRE, 1.15); d[o + ROT] = rng() * TAU; d[o + HOTK] = 1.6;
  o = emit(g, SPR.cone, RAMP.flash, x + dx * 0.22 * k, y + dy * 0.22 * k, z + dz * 0.22 * k, 0.05, 0.18 * k * f, 0.14 * k);
  axis(d, o, M_AXIS, dx, dy, dz); d[o + STRETCH] = 0.44 * k; d[o + MINPX] = 2; tint(d, o, FIRE, 1.1); d[o + HOTK] = 1.4;
  if (S.q > 0) { o = emit(s, PUFF, RAMP.smoke, x + dx * 0.15, y + dy * 0.15, z + dz * 0.15, rnd(0.4, 0.7), 0.06, rnd(0.3, 0.45) * k); vel(sd, o, dx * 1.6, 0.35, dz * 1.6); sd[o + DRAG] = 4; sd[o + GROW] = 2; sd[o + ROT] = rnd(-3, 3); sd[o + ALPHA] = 0.28; tint(sd, o, WISP); }
}

function killBurst(x, z, c, me) {
  if (me) { burstAway(x, z, c); return; }
  // it comes apart: a short burst of flame inside a knot of smoke, sparks, pieces of its shell
  const s = P.smoke, sd = s.d, g = P.glow, d = g.d, y = 1.05, sh = shadeAt(x, y, z);
  let o = emit(g, SPR.glow, RAMP.flash, x, y, z, 0.1, 2.4, 1.2); tint(d, o, FIRE, 1.1); d[o + HOTK] = 1.4;
  o = emit(s, BURST, RAMP.burst, x, y - 0.1, z, 1.9, 2.1, 2.1); sd[o + ROT] = rnd(-0.3, 0.3); sd[o + HOTK] = 0.95; sd[o + SOFTG] = 0.3; tint(sd, o, WRECK, sh); vel(sd, o, 0, 0.2, 0);
  sparks(g, many(22), RAMP.spark, x, y, z, 0, 1, 0, 1.7, 3, 10, 0.35, 0.9, 0.022, HOT, 1.05, 0, 9.8, 0.35);
  debris(S.q > 0 ? many(10) : 3, x, 0.7, 1.4, z, WHITE, 0.1, 5, 0);
  if (S.q > 0) wreckSmoke(3, x, 0.6, 1.3, z, 0.9);
  pulseLight(x, y, z, FIRE, 2.2, 8, 0.2);
}

/** A boss goes down (SPEC 13.7): everything a drone's burst has, at the boss's size k, and then it keeps going while the
 *  big rig sinks - pops up the body, and a column of light with a last wide ring when it comes apart. */
function bossBurst(x, z, c, k) {
  const g = P.glow, d = g.d, y = 1.05 * k, end = 0.95;
  let o;
  A[0] = lerp3(1, c[0], 0.4); A[1] = lerp3(1, c[1], 0.4); A[2] = lerp3(1, c[2], 0.4);
  backing(x, y, z, 5.5 * k, 1.3, 0);
  for (let i = 0; i < 3; i++) {                              // three rings run out over the ground, the last with the column
    o = emit(g, SPR.ring, RAMP.ring, x, 0.05, z, 0.7 + 0.12 * i, 0.8 * k, (5 + 3.5 * i) * k);
    axis(d, o, M_PLANE, 0, 1, 0); d[o + GROW] = 2.4; d[o + AGE] = -(i < 2 ? 0.14 * i : end); tint(d, o, i === 2 ? A : c, 1.15);
  }
  o = emit(g, SPR.glow, RAMP.flash, x, y, z, 0.24, 4.2 * k, 2.4 * k); tint(d, o, c, 1.2); d[o + HOTK] = 1.5;
  o = emit(g, SPR.flare, RAMP.flash, x, y, z, 0.2, 5 * k, 2 * k); tint(d, o, A, 1.25); d[o + ROT] = rng() * TAU; d[o + HOTK] = 1.6;
  o = emit(g, SPR.ring, RAMP.ring, x, y, z, 0.32, 0.8 * k, 4.2 * k); d[o + GROW] = 2.6; tint(d, o, A, 1.15);
  sparks(g, many(56), RAMP.tspark, x, y, z, 0, 1, 0, 1.8, 4, 15, 0.45, 1.25, 0.062, c, 1.2, 0, 9, 0.4);
  for (let i = 0; i < 5; i++) {                              // charge lets go up the body, one pop after another
    const t = 0.12 + 0.17 * i + rnd(0, 0.06), a = rng() * TAU, r = 0.32 * k, px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r, py = rnd(0.5, 1.55) * k;
    o = emit(g, SPR.glow, RAMP.flash, px, py, pz, 0.16, 1.9 * k, 0.9 * k); tint(d, o, A, 1.2); d[o + AGE] = -t; d[o + HOTK] = 1.4;
    o = emit(g, SPR.flare, RAMP.flash, px, py, pz, 0.13, 2.4 * k, 0.8 * k); tint(d, o, A, 1.2); d[o + AGE] = -t; d[o + ROT] = rng() * TAU; d[o + HOTK] = 1.5;
    sparks(g, many(9), RAMP.tspark, px, py, pz, Math.cos(a), 0.5, Math.sin(a), 1.1, 3, 9, 0.3, 0.8, 0.05, c, 1.15, t, 9, 0.35);
  }
  let n = S.q > 0 ? 9 : 4;
  for (let i = 0; i < n; i++) {                              // a cloud of light that thins out
    randSphere(D);
    o = emit(g, i & 1 ? SPR.smokeA : SPR.smokeB, RAMP.fade, x + D[0] * 0.3 * k, rnd(0.5, 1.6) * k, z + D[2] * 0.3 * k, rnd(0.6, 0.95), 0.9 * k, rnd(1.7, 2.4) * k);
    vel(d, o, D[0] * 2.2, rnd(0.4, 1.8), D[2] * 2.2); d[o + DRAG] = 2; d[o + GROW] = 2.2; d[o + ROT] = rng() * TAU; d[o + SPIN] = rnd(-1.2, 1.2);
    tint(d, o, c, 0.6); d[o + HOTK] = 0.35; d[o + ALPHA] = 0.85; d[o + AGE] = -rnd(0, 0.5);
  }
  n = many(18);
  for (let i = 0; i < n; i++) {                              // glowing fragments that arc out and bounce
    randSphere(D);
    o = emit(g, SPR.dot, RAMP.mote, x, rnd(0.7, 1.5) * k, z, rnd(0.8, 1.5), rnd(0.13, 0.22), 0.06);
    vel(d, o, D[0] * rnd(3, 8), Math.abs(D[1]) * 6 + 2, D[2] * rnd(3, 8)); d[o + GRAV] = 11; d[o + BOUNCE] = 0.45; d[o + DRAG] = 0.4; tint(d, o, A, 1.2); d[o + HOTK] = 1.3;
    d[o + AGE] = -(i & 1 ? end : 0);
  }
  // the end: a column of light where it stood, and shards rising out of what is left
  o = emit(g, SPR.beam, RAMP.beam, x, 2.2 * k, z, 0.75, 2.2 * k, 0.5); axis(d, o, M_AXIS, 0, 1, 0); d[o + STRETCH] = 4.4 * k; d[o + MINPX] = 3; tint(d, o, c, 1.1); d[o + HOTK] = 0.3; d[o + AGE] = -end;
  o = emit(g, SPR.beam, RAMP.beam, x, 2.2 * k, z, 0.5, 0.5 * k, 0.06); axis(d, o, M_AXIS, 0, 1, 0); d[o + STRETCH] = 4.4 * k; d[o + MINPX] = 1.6; tint(d, o, A); d[o + HOTK] = 1.6; d[o + AGE] = -end;
  o = emit(g, SPR.glow, RAMP.flash, x, y * 0.8, z, 0.3, 4.6 * k, 2.2 * k); tint(d, o, A, 1.2); d[o + HOTK] = 1.5; d[o + AGE] = -end;
  n = many(26);
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, r = rnd(0.1, 0.5) * k;
    o = emit(g, SPR.streak, RAMP.mote, x + Math.cos(a) * r, rnd(0.2, 1.6) * k, z + Math.sin(a) * r, rnd(0.6, 1.2), rnd(0.05, 0.085), 0.02);
    vel(d, o, Math.cos(a) * 0.5, rnd(2, 5), Math.sin(a) * 0.5); axis(d, o, M_AXIS, 0, 1, 0);
    d[o + STRETCH] = rnd(0.4, 0.8); d[o + DRAG] = 1.1; d[o + FLICK] = 0.3; d[o + MINPX] = 1.6; d[o + AGE] = -(end + rnd(0, 0.2)); tint(d, o, c, 1.1);
  }
  debris(many(12), x, 0.7 * k, 1.5 * k, z, c, 0.2, 8, 0);
  debris(many(12), x, 0.5 * k, 1.5 * k, z, c, 0.22, 9, end);
  wreckSmoke(S.q > 0 ? 7 : 3, x, 0.6 * k, 1.6 * k, z, 1.6);
  if (!S.ar) dustRing(x, z, S.q > 0 ? 10 : 6, 4.2, 0.9 * k, 0.4);
  pulseLight(x, y, z, c, 4.2, 16, 0.55);
  shake(0.55, x, y, z, 6);
}

/** An upgrade is taken (SPEC 13.4): rings in its colour run out from where it hung, level with it and on the ground. */
function perkBurst(x, y, z, c) {
  const g = P.glow, d = g.d;
  let o;
  A[0] = lerp3(1, c[0], 0.45); A[1] = lerp3(1, c[1], 0.45); A[2] = lerp3(1, c[2], 0.45);
  backing(x, y, z, 3.2, 0.7, 0);
  for (let i = 0; i < 2; i++) {                              // two flat rings at its height, one after the other
    o = emit(g, SPR.ring, RAMP.ring, x, y, z, 0.55 + 0.15 * i, 0.4, 5.2 + 2.2 * i);
    axis(d, o, M_PLANE, 0, 1, 0); d[o + GROW] = 2.4; d[o + AGE] = -0.1 * i; tint(d, o, i ? A : c, 1.2); d[o + HOTK] = 1.2;
  }
  o = emit(g, SPR.ring, RAMP.ring, x, 0.05, z, 0.6, 0.5, 4.4); axis(d, o, M_PLANE, 0, 1, 0); d[o + GROW] = 2.2; tint(d, o, c, 1.1);
  o = emit(g, SPR.ring, RAMP.ring, x, y, z, 0.34, 0.4, 2.6); d[o + GROW] = 2.6; tint(d, o, A, 1.2);        // and one facing me
  o = emit(g, SPR.glow, RAMP.flash, x, y, z, 0.22, 2.6, 1.3); tint(d, o, c, 1.2); d[o + HOTK] = 1.4;
  o = emit(g, SPR.flare, RAMP.flash, x, y, z, 0.18, 3.2, 1.2); tint(d, o, A, 1.25); d[o + ROT] = rng() * TAU; d[o + HOTK] = 1.6;
  let n = many(26);
  for (let i = 0; i < n; i++) {                              // a wheel of sparks, level with the ring
    const a = (i + rng()) / n * TAU, ca = Math.cos(a), sa = Math.sin(a), sp = rnd(4.5, 8);
    o = emit(g, SPR.streak, RAMP.tspark, x + ca * 0.25, y + rnd(-0.06, 0.06), z + sa * 0.25, rnd(0.3, 0.6), rnd(0.045, 0.065), 0.02);
    vel(d, o, ca * sp, rnd(-0.3, 0.9), sa * sp); axis(d, o, M_VEL, ca, 0, sa);
    d[o + ASPECT] = 2.2; d[o + STRETCH] = 0.04; d[o + GRAV] = 2.5; d[o + DRAG] = 2.4; d[o + FLICK] = 0.25; tint(d, o, c, 1.2);
  }
  n = many(10);
  for (let i = 0; i < n; i++) {                              // stars that hang and twinkle
    const a = rng() * TAU, r = rnd(0.2, 0.9);
    o = emit(g, SPR.flare, RAMP.mote, x + Math.cos(a) * r, y + rnd(-0.4, 0.5), z + Math.sin(a) * r, rnd(0.5, 1.0), rnd(0.18, 0.4), 0.06);
    vel(d, o, Math.cos(a) * 0.8, rnd(0.6, 1.8), Math.sin(a) * 0.8);
    d[o + DRAG] = 1.4; d[o + FLICK] = 0.5; d[o + ROT] = rng() * TAU; d[o + SPIN] = rnd(-3, 3); d[o + AGE] = -rng() * 0.15; tint(d, o, A, 1.15); d[o + HOTK] = 1.4;
  }
  pulseLight(x, y, z, c, 2.8, 10, 0.4);
}
/** Where an upgrade target appears: a short shimmer in its colour, rising through the place the canister takes. */
function perkShimmer(x, z, c) {
  const g = P.glow, d = g.d;
  let o = emit(g, SPR.ring, RAMP.ring, x, 0.05, z, 0.6, 1.6, 0.5); axis(d, o, M_PLANE, 0, 1, 0); tint(d, o, c, 1.1);      // a ring closing in
  o = emit(g, SPR.beam, RAMP.beam, x, 1.3, z, 0.6, 0.9, 0.2); axis(d, o, M_AXIS, 0, 1, 0); d[o + STRETCH] = 2.6; d[o + MINPX] = 2.4; tint(d, o, c, 1.1); d[o + HOTK] = 0.3;
  o = emit(g, SPR.glow, RAMP.flash, x, 1.1, z, 0.35, 0.6, 1.8); tint(d, o, c); d[o + ALPHA] = 0.7; d[o + SOFTG] = 0.3;
  const n = many(12);
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, r = rnd(0.15, 0.5);
    o = emit(g, SPR.streak, RAMP.mote, x + Math.cos(a) * r, rnd(0.05, 0.9), z + Math.sin(a) * r, rnd(0.4, 0.8), rnd(0.03, 0.05), 0.02);
    vel(d, o, 0, rnd(1.2, 3), 0); axis(d, o, M_AXIS, 0, 1, 0);
    d[o + STRETCH] = rnd(0.16, 0.4); d[o + DRAG] = 1; d[o + FLICK] = 0.35; d[o + AGE] = -rng() * 0.2; d[o + MINPX] = 1.5; tint(d, o, c, 1.1);
  }
}

/** My own tag, seen from inside: sparks leave in every direction, none of them through the camera. */
function burstAway(x, z, c) {
  const g = P.glow, d = g.d, n = many(30);
  for (let i = 0; i < n; i++) {
    const a = (i + rng()) / n * TAU, ca = Math.cos(a), sa = Math.sin(a), sp = rnd(4, 10);
    const o = emit(g, SPR.streak, RAMP.tspark, x + ca * 0.7, rnd(0.7, 1.7), z + sa * 0.7, rnd(0.4, 0.9), rnd(0.045, 0.065), 0.02);
    vel(d, o, ca * sp, rnd(0.5, 3.5), sa * sp); axis(d, o, M_VEL, ca, 0, sa);
    d[o + ASPECT] = 2.2; d[o + STRETCH] = 0.046; d[o + GRAV] = 9; d[o + DRAG] = 1.3; d[o + BOUNCE] = 0.35; d[o + FLICK] = 0.25; tint(d, o, c, 1.15);
  }
  pulseLight(x, 1.2, z, c, 2, 8, 0.3);
}

function spawnBeam(x, z, c, me) {
  if (me) { pulseLight(x, 1.4, z, HOT, 1.2, 8, 0.6); return; }
  dustRing(x, z, S.q > 0 ? 7 : 4, 2.0, 0.6, 0.5);
}

/** A boss arrives (SPEC 13.20): a ring closes in on the spot, a column of light a boss wide comes down, and where it
 *  lands rings run out over the ground with a flash and sparks. k = the boss's size. */
function bossArrive(x, z, c, k) {
  const g = P.glow, d = g.d, land = 0.32, y = 1.1 * k;
  let o;
  A[0] = lerp3(1, c[0], 0.45); A[1] = lerp3(1, c[1], 0.45); A[2] = lerp3(1, c[2], 0.45);
  backing(x, y, z, 4.5 * k, 1.1, 0);
  o = emit(g, SPR.ring, RAMP.ring, x, 0.05, z, land + 0.1, 7 * k, 1.2 * k); axis(d, o, M_PLANE, 0, 1, 0); tint(d, o, c, 1.1);            // closing in
  for (let i = 0; i < 2; i++) {                              // running out from where it lands
    o = emit(g, SPR.ring, RAMP.ring, x, 0.05, z, 0.75 + 0.15 * i, 0.8 * k, (4.5 + 3 * i) * k);
    axis(d, o, M_PLANE, 0, 1, 0); d[o + GROW] = 2.3; d[o + AGE] = -(land + 0.12 * i); tint(d, o, i ? A : c, 1.15);
  }
  o = emit(g, SPR.beam, RAMP.beam, x, 3.4 * k, z, 1.1, 1.7 * k, 0.5 * k); axis(d, o, M_AXIS, 0, 1, 0); d[o + STRETCH] = 6.8 * k; d[o + MINPX] = 3; tint(d, o, c, 1.1); d[o + HOTK] = 0.3;
  o = emit(g, SPR.beam, RAMP.beam, x, 3.4 * k, z, 0.8, 0.4 * k, 0.06); axis(d, o, M_AXIS, 0, 1, 0); d[o + STRETCH] = 6.8 * k; d[o + MINPX] = 1.8; tint(d, o, A); d[o + HOTK] = 1.6;
  o = emit(g, SPR.glow, RAMP.fade, x, 0.06, z, 1.1, 2.6 * k, 1.6 * k); axis(d, o, M_PLANE, 0, 1, 0); tint(d, o, c); d[o + ALPHA] = 0.85;
  o = emit(g, SPR.glow, RAMP.flash, x, y, z, 0.3, 3.4 * k, 1.8 * k); tint(d, o, c, 1.2); d[o + HOTK] = 1.5; d[o + AGE] = -land;
  o = emit(g, SPR.flare, RAMP.flash, x, y, z, 0.22, 4 * k, 1.6 * k); tint(d, o, A, 1.25); d[o + ROT] = rng() * TAU; d[o + HOTK] = 1.6; d[o + AGE] = -land;
  o = emit(g, SPR.ring, RAMP.ring, x, y, z, 0.36, 0.6 * k, 3.2 * k); d[o + GROW] = 2.6; tint(d, o, A, 1.15); d[o + AGE] = -land;       // and one facing me
  let n = many(34);
  for (let i = 0; i < n; i++) {                              // light streaming down the column
    const a = rng() * TAU, r = rnd(0.15, 0.6) * k;
    o = emit(g, SPR.streak, RAMP.mote, x + Math.cos(a) * r, rnd(1.5, 4.2) * k, z + Math.sin(a) * r, rnd(0.4, 0.9), rnd(0.04, 0.07), 0.02);
    vel(d, o, 0, -rnd(2.5, 6), 0); axis(d, o, M_AXIS, 0, 1, 0);
    d[o + STRETCH] = rnd(0.3, 0.7); d[o + DRAG] = 0.6; d[o + FLICK] = 0.35; d[o + AGE] = -rng() * 0.3; d[o + MINPX] = 1.6; tint(d, o, c, 1.1);
  }
  n = many(26);
  for (let i = 0; i < n; i++) {                              // sparks skating out over the ground where it lands
    const a = (i + rng()) / n * TAU, ca = Math.cos(a), sa = Math.sin(a), sp = rnd(4, 9);
    o = emit(g, SPR.streak, RAMP.tspark, x + ca * 0.4 * k, rnd(0.08, 0.5), z + sa * 0.4 * k, rnd(0.35, 0.8), rnd(0.045, 0.07), 0.02);
    vel(d, o, ca * sp, rnd(0.2, 2.4), sa * sp); axis(d, o, M_VEL, ca, 0, sa);
    d[o + ASPECT] = 2.2; d[o + STRETCH] = 0.04; d[o + GRAV] = 9; d[o + DRAG] = 1.6; d[o + BOUNCE] = 0.35; d[o + FLICK] = 0.25; d[o + AGE] = -land; tint(d, o, c, 1.15);
  }
  if (!S.ar) dustRing(x, z, S.q > 0 ? 9 : 5, 3.6, 0.8 * k, 0.36);
  pulseLight(x, y, z, c, 3.2, 14, 0.7);
  shake(0.3, x, y, z, 6);
}

function pickupSparkle(x, z, c) {
  const g = P.glow, d = g.d;
  let o = emit(g, SPR.ring, RAMP.ring, x, 0.05, z, 0.5, 0.3, 2.4);
  axis(d, o, M_PLANE, 0, 1, 0); d[o + GROW] = 2.2; tint(d, o, c, 1.1);
  o = emit(g, SPR.glow, RAMP.flash, x, 0.7, z, 0.3, 1.7, 0.9); tint(d, o, c); d[o + ALPHA] = 0.8; d[o + SOFTG] = 0.25;
  let n = many(10);
  for (let i = 0; i < n; i++) {                              // twinkling four-point stars spiralling up
    const a = rng() * TAU, r = rnd(0.15, 0.6);
    o = emit(g, SPR.flare, RAMP.mote, x + Math.cos(a) * r, rnd(0.3, 1.1), z + Math.sin(a) * r, rnd(0.45, 0.95), rnd(0.16, 0.36), 0.06);
    vel(d, o, -Math.sin(a) * 1.1, rnd(0.9, 2.4), Math.cos(a) * 1.1);
    d[o + DRAG] = 1.4; d[o + FLICK] = 0.5; d[o + ROT] = rng() * TAU; d[o + SPIN] = rnd(-3, 3); d[o + AGE] = -rng() * 0.15; tint(d, o, c, 1.15); d[o + HOTK] = 1.4;
  }
  n = many(12);
  for (let i = 0; i < n; i++) {
    const a = rng() * TAU, r = rnd(0.1, 0.5);
    o = emit(g, SPR.dot, RAMP.mote, x + Math.cos(a) * r, rnd(0.1, 0.9), z + Math.sin(a) * r, rnd(0.5, 1.1), rnd(0.04, 0.08), 0.02);
    vel(d, o, Math.cos(a) * 0.5, rnd(1.4, 3.2), Math.sin(a) * 0.5); d[o + DRAG] = 1.1; d[o + FLICK] = 0.3; tint(d, o, c, 1.1);
  }
}

function dustRing(x, z, n, speed, size, alpha) {
  const s = P.smoke, d = s.d;
  for (let i = 0; i < n; i++) {
    const a = (i + rng()) / n * TAU, sp = speed * rnd(0.7, 1.2);
    const o = emit(s, i & 1 ? PUFF : PUFF2, RAMP.smoke, x + Math.cos(a) * size * 0.4, 0.28 * size, z + Math.sin(a) * size * 0.4, rnd(1.3, 2.2), size * 0.5, size * rnd(1.4, 2.0));
    vel(d, o, Math.cos(a) * sp, rnd(0.15, 0.5), Math.sin(a) * sp);
    d[o + DRAG] = 2.6; d[o + GROW] = 2.2; d[o + ROT] = rng() * TAU; d[o + SPIN] = rnd(-0.6, 0.6); d[o + ALPHA] = alpha; d[o + SOFTG] = 0.35 * size; tint(d, o, S.ar ? ROOMDUST : DUST, shadeAt(x, 0.3, z));
  }
}

/** Shared explosion core. fb = fireball radius (m). */
const BOOM = {
  //        fireball  balls   smoke     sparks      up        life       light     shake        scorch
  nade:   { fb: 0.3,  balls: 4, smoke: 5, sparks: 36, rise: 1,   last: 3.0, light: 6, shake: 0.75, scorch: 1.4, c: FIRE },
  rocket: { fb: 0.36, balls: 5, smoke: 5, sparks: 40, rise: 1.1, last: 3.2, light: 7, shake: 0.85, scorch: 1.5, c: FIRE },
  strike: { fb: 0.3,  balls: 6, smoke: 7, sparks: 46, rise: 1.8, last: 3.8, light: 9, shake: 1,    scorch: 1.6, c: FIRE },
  turret: { fb: 0.34, balls: 3, smoke: 3, sparks: 30, rise: 1.1, last: 2.4, light: 4, shake: 0.35, scorch: 1.2, c: FIRE },
};
function explode(kind, x, y, z, r) {
  if (kind === 'flash') { flashBang(x, y, z, r); return; }
  const b = BOOM[kind] || BOOM.nade, g = P.glow, d = g.d, s = P.smoke, sd = s.d;
  if (kind === 'turret') r = clamp(r || 2.6, 2.2, 3.4);
  else if (!(r > 0)) r = 4;                                 // event without a radius
  const fb = Math.max(0.6, r * b.fb), floor = floorUnder(x, y, z, 1.6), grounded = floor >= 0;
  const cy = grounded ? Math.max(y, floor + fb * 0.5) : y, sh = shadeAt(x, cy, z);
  // 1. the flash: three frames of white light
  let o = emit(g, SPR.glow, RAMP.flash, x, cy, z, 0.09, fb * 5, fb * 3); tint(d, o, HOT, 1.2); d[o + HOTK] = 1.8;
  // 2. the blast itself: one great ball of the simulated blast and smaller ones round it, each in its own time
  const n = S.q > 0 ? b.balls : 2, size = fb * 3.9;
  for (let i = 0; i < n; i++) {
    const a = (i + 0.3 * rng()) * 2.4, rad = i ? fb * rnd(0.45, 0.8) : 0, k = i ? rnd(0.5, 0.75) : 1;
    o = emit(s, i ? BALL : BURST, RAMP.burst, x + Math.cos(a) * rad, cy - size * k * 0.05 + (i ? rnd(0, 0.4) * fb : 0), z + Math.sin(a) * rad, b.last * rnd(0.85, 1.1) * (i ? 0.85 : 1), size * k, size * k);
    vel(sd, o, Math.cos(a) * (i ? 0.7 : 0) * fb, (i ? 0.45 : 0.3) * b.rise, Math.sin(a) * (i ? 0.7 : 0) * fb); sd[o + DRAG] = 1.2; sd[o + GRAV] = -0.12;
    sd[o + ROT] = (i & 1 ? -1 : 1) * rnd(0.02, 0.35); sd[o + SPIN] = rnd(-0.05, 0.05); sd[o + HOTK] = i ? 1.0 : 1.15; sd[o + SOFTG] = fb * 0.35; sd[o + ALPHA] = 0.97; sd[o + AGE] = i ? -rnd(0, 0.04) : 0; tint(sd, o, SMOKE, sh);
  }
  // 3. what is left hangs, drifts off on the wind and thins out
  const ns = Math.max(1, Math.round(b.smoke * SOFT.count[S.q]));
  for (let i = 0; i < ns; i++) {
    const a = rng() * TAU, rad = fb * rnd(0.2, 0.8);
    o = emit(s, i & 1 ? PUFF : PUFF2, RAMP.smoke, x + Math.cos(a) * rad, cy + fb * rnd(0.1, 0.9), z + Math.sin(a) * rad, rnd(3.2, 5.2), fb * rnd(1.0, 1.4), fb * rnd(2.6, 3.6));
    vel(sd, o, 0.35 + Math.cos(a) * 0.4, rnd(0.6, 1.1) * b.rise, 0.12 + Math.sin(a) * 0.4);
    sd[o + DRAG] = 0.35; sd[o + GRAV] = -0.08; sd[o + GROW] = 1.7; sd[o + ROT] = rnd(-0.6, 0.6); sd[o + SPIN] = rnd(-0.12, 0.12);
    sd[o + AGE] = -rnd(0.25, 0.6); sd[o + ALPHA] = 0.55; sd[o + SOFTG] = fb * 0.5; tint(sd, o, SMOKE, sh * 1.1);
  }
  // 4. sparks, thrown stones, and dust lifted off the floor
  sparks(g, many(b.sparks * 0.7), RAMP.spark, x, cy, z, 0, 1, 0, 1.05, 6, 17 * Math.sqrt(fb / 1.9) + 6, 0.3, 0.9, 0.026, HOT, 1.1, 0, 12, 0.3);
  if (grounded) {
    const big = Math.min(fb * b.scorch * 2, S.ar ? 6 : 99);
    decal(SOOTED, x, floor, z, 0, 1, 0, big, 26, 0.7, 0.03);
    dustRing(x, z, S.q > 0 ? 9 : 5, fb * 4.2, fb * 0.85, 0.6);
    const chips = many(14), stuff = S.ar ? ROOMDUST : STONEDUST;
    for (let i = 0; i < chips; i++) {
      randSphere(D); const sz = rnd(0.02, 0.07); o = emit(s, CHIPS + (rng() * 4 | 0), RAMP.stone, x, floor + 0.1, z, rnd(0.9, 1.6), sz, sz);
      vel(sd, o, D[0] * rnd(2, 7), Math.abs(D[1]) * 6 + 1.5, D[2] * rnd(2, 7)); sd[o + GRAV] = 9.8; sd[o + BOUNCE] = 0.35; sd[o + ROT] = rng() * TAU; sd[o + SPIN] = rnd(-18, 18); tint(sd, o, stuff, sh * 0.9);
    }
  }
  if (!S.ar && S.G.world === 'sim' && S.q > 0) wallScorch(x, Math.max(cy, 0.5), z, fb);
  pulseLight(x, cy + 0.6, z, b.c, b.light, r * 3.2 + 6, 0.32);
  shake(b.shake, x, cy, z, r);
}
const SMOKE = [0.46, 0.44, 0.42];
function randSphere(out) { const u = rng() * 2 - 1, a = rng() * TAU, s = Math.sqrt(1 - u * u); out[0] = Math.cos(a) * s; out[1] = u; out[2] = Math.sin(a) * s; }

function flashBang(x, y, z, r) {
  const g = P.glow, d = g.d, s = P.smoke, sd = s.d, cy = Math.max(y, 0.5);
  r = r || 8;
  let o = emit(g, SPR.glow, RAMP.flash, x, cy, z, 0.22, r * 1.6, r * 0.8); tint(d, o, WHITE, 1.3); d[o + HOTK] = 2.4;
  o = emit(g, SPR.muzzle, RAMP.flash, x, cy, z, 0.09, r * 0.5, r * 0.7); tint(d, o, WHITE, 1.2); d[o + ROT] = rng() * TAU; d[o + HOTK] = 2;
  o = emit(g, SPR.glow, RAMP.fade, x, cy, z, 0.6, r * 0.7, r * 1.1); tint(d, o, ICE, 0.5); d[o + ALPHA] = 0.4; d[o + HOTK] = 0;
  sparks(g, many(26), RAMP.spark, x, cy, z, 0, 1, 0, 1.6, 5, 15, 0.25, 0.7, 0.022, HOT, 1.2, 0, 9.8, 0.3);
  const n = S.q > 0 ? 6 : 3;
  for (let i = 0; i < n; i++) {
    randSphere(D);
    o = emit(s, i & 1 ? PUFF : PUFF2, RAMP.smoke, x + D[0] * 0.3, cy + D[1] * 0.25, z + D[2] * 0.3, rnd(1.8, 3.2), 0.5, rnd(1.6, 2.4));
    vel(sd, o, D[0] * 1.6 + 0.2, rnd(0.3, 0.8), D[2] * 1.6); sd[o + DRAG] = 1.6; sd[o + GROW] = 2; sd[o + ROT] = rnd(-1, 1); sd[o + SPIN] = rnd(-0.2, 0.2); sd[o + ALPHA] = 0.55; sd[o + SOFTG] = 0.4; tint(sd, o, WISP, shadeAt(x, cy, z));
  }
  if (cy < 2) dustRing(x, z, S.q > 0 ? 6 : 3, 3, 0.7, 0.4);
  pulseLight(x, cy + 0.5, z, ICE, 2.3, r * 3 + 6, 0.45);
  shake(0.25, x, cy, z, r);
}

// ---------------------------------------------------------------------------------------------------------------
// Light pulse + camera shake
// ---------------------------------------------------------------------------------------------------------------
function pulseLight(x, y, z, c, intensity, dist, dur) {
  const l = S.light;
  if (!l || S.q < 1) return;
  const left = S.lightPeak * Math.pow(Math.max(0, 1 - S.lightAge / S.lightDur), 2);
  if (intensity < left) return;
  l.position.set(x, y, z); l.color.setRGB(c[0], c[1], c[2]); l.distance = dist;
  S.lightPeak = intensity; S.lightAge = 0; S.lightDur = dur;
}
function stepLight() {
  const l = S.light;
  if (!l) return;
  const on = S.q >= 1;
  if (l.visible !== on) l.visible = on;
  S.lightAge += S.dt;
  l.intensity = on ? S.lightPeak * Math.pow(Math.max(0, 1 - S.lightAge / S.lightDur), 2) : 0;
}
function shake(amount, x, y, z, r) {
  const me = S.G.self, R = S.R;
  if (!me || typeof R.shake !== 'function') return;
  const dist = Math.hypot(x - me.x, y - EYE, z - me.z), k = sat(1 - dist / (r * 3 + 8));
  const amt = amount * k * k;
  if (amt > 0.02) { try { R.shake(Math.min(1, amt)); } catch (e) { /* engine not ready */ } }
}

// ---------------------------------------------------------------------------------------------------------------
// Damage numbers
// ---------------------------------------------------------------------------------------------------------------
const NUMS = [];
const NUM_STACK = 0.45;                                     // s: hits on one target this close together keep one number counting up
const lastHit = new Map();                                  // target id -> [x, y, z, time] of my latest shot on it
const seenH = new Map(), seenD = new Map();                 // per-frame event counters per target (dedupe)
// Numbers never cover what I am aiming at. Actors shows a nameplate with an hp bar on whoever I hurt (SPEC 6.8), in
// pixels above a point over the head: the number pops up at the right end of that plate (its metrics are mirrored
// here) and its stack grows upwards from there. Targets without a plate get their numbers straight above them.
const N_NONE = 0, N_PLATE = 1, N_MARK = 2, N_FREE = 3, N_BOSS = 4;      // anchor kinds: actor with a plate, AR marker, no plate, boss
const BOSS_NUM_Y = 1.5, BOSS_NUM_X = 0.66;                  // a boss's numbers hang beside its shoulder (x its size): its card can be off the stage
const PLATE_Y = 2.0, MARK_Y = 2.15, PL = new Float32Array(2), NK = new Float64Array(1);      // NK = size of the boss anchorOf just found
/** Nameplate of a target `dist` metres away -> PL = [half width, height of its centre line], px from the anchor. */
function plateBox(kind, dist) {
  let sc;
  if (kind === N_PLATE) { sc = clamp(1.12 - dist / 70, 0.66, 1.12) * (dist < 4 ? Math.min(1.3, 4 / Math.max(2, dist)) : 1); PL[1] = 18.4 * sc + 2; }
  else { sc = 1.18 * (dist < 5 ? Math.min(1.45, 5 / Math.max(1.5, dist)) : dist > 40 ? 40 / dist : 1); PL[1] = 24.4 * sc + 2; }
  PL[0] = 69 * sc;
}
/** Where a number for this target hangs -> anchor kind (0 = unknown target). */
function anchorOf(id, out) {
  const G = S.G, p = G.players.get(id);
  if (p) {
    const mark = S.ar && !(p.bot > 0);                      // a real person in AR is a floating marker
    out[0] = p.rx !== undefined ? p.rx : p.x; out[1] = mark ? MARK_Y : PLATE_Y; out[2] = p.rz !== undefined ? p.rz : p.z;
    if (mark && Lock.on(id)) Lock.anchor(id, out[0], MARK_Y, out[2], located(p), out);      // the camera has them: beside the plate over the person (SPEC 13.10)
    if (p.bot > 0 && own(BOSS_K, p.boss)) { NK[0] = BOSS_K[p.boss]; out[1] = BOSS_NUM_Y * NK[0]; return N_BOSS; }
    return mark ? N_MARK : N_PLATE;
  }
  const ts = G.ents && G.ents.turrets;
  if (ts) for (let i = 0; i < ts.length; i++) if (ts[i].id === id) { out[0] = ts[i].x; out[1] = 1.3; out[2] = ts[i].z; return N_FREE; }
  return N_NONE;
}
/** Numbers ride along with a moving target until it is gone or respawns somewhere else. */
function follow(m) {
  if (!m.follow) return;
  if (!anchorOf(m.id, A)) { m.follow = false; return; }
  const dx = A[0] - m.x, dz = A[2] - m.z;
  if (dx * dx + dz * dz > 9) { m.follow = false; return; }
  m.x = A[0]; m.y = A[1]; m.z = A[2];
}
function addNumber(id, amount, head, kill) {
  amount = Math.round(amount);
  if (!(amount > 0) && !kill) return;
  let m = null;
  for (let i = 0; i < NUM_MAX && !m; i++) { const q = NUMS[i]; if (q.on && q.id === id && S.time - q.t0 < NUM_STACK) m = q; }
  if (m) {                                                  // rapid hits on one target keep ticking up one number
    m.val = Math.min(9999, m.val + Math.max(0, amount)); m.head = m.head || head; m.kill = m.kill || kill;
    if (kill) m.follow = false;
    m.t0 = S.time; m.pop = 0.03; m.life = Math.max(m.life, m.age + (kill ? 1.1 : 0.8));
    return;
  }
  let kind = anchorOf(id, A);
  if (!kind) {                                              // not in my state (yet): hang it over my last hit on it
    const h = lastHit.get(id);
    if (!h || S.time - h[3] > 0.6) return;
    A[0] = h[0]; A[1] = h[1] + 0.3; A[2] = h[2]; kind = N_NONE;
  }
  m = NUMS[0];
  for (let i = 0; i < NUM_MAX; i++) { const q = NUMS[i]; if (!q.on) { m = q; break; } if (q.age > m.age) m = q; }
  for (let i = 0; i < NUM_MAX; i++) {                       // older ones step up a line; the fourth one up bows out
    const q = NUMS[i];
    if (!q.on || q === m || q.id !== id) continue;
    q.lift += 1;
    if (q.lift >= 3) q.life = Math.min(q.life, q.age + 0.22);
  }
  m.on = true; m.id = id; m.val = clamp(amount, 1, 9999); m.head = head; m.kill = kill; m.t0 = S.time; m.age = 0; m.pop = 0;
  m.lift = 0; m.shown = 0; m.jx = rnd(-0.32, 0.32);
  m.x = A[0]; m.y = A[1]; m.z = A[2]; m.kind = kind; m.k = kind === N_BOSS ? NK[0] : 1; m.follow = kind !== N_NONE && !kill;
  m.life = kill ? 1.25 : 0.95;
}
const DIG = new Int8Array(4), NF = new Float64Array(3);    // NF = [digit height in px, stack easing, px per unit of view tangent] of this frame
/** Age one number and work out where it hangs this frame (m.h, m.rise, m.top in px above its anchor).
 *  The frame's scalars come from NF, not as arguments: V8 boxes a float argument of a call it does not inline. */
function placeNumber(m) {
  const dt = S.dt, base = NF[0], ease = NF[1];
  m.age += dt; m.pop += dt; m.shown += (m.lift - m.shown) * ease;
  if (m.age >= m.life) { m.on = false; return; }
  follow(m);
  const ex = m.x - S.cam[0], ey = m.y - S.cam[1], ez = m.z - S.cam[2], dist = Math.sqrt(ex * ex + ey * ey + ez * ez);
  const pop = m.pop < 0.05 ? 0.6 + m.pop / 0.05 * 0.8 : 1 + 0.4 * Math.exp(-(m.pop - 0.05) * 15);
  const h0 = base * (1.2 - 0.32 * smooth(4, 30, dist)) * (m.kill ? 1.3 : m.head ? 1.12 : 1);
  const drift = h0 * 0.9 * (1 - Math.exp(-m.age * 3.2)) + m.shown * base * 1.5;
  m.h0 = h0; m.h = h0 * pop;
  if (m.kind === N_PLATE || m.kind === N_MARK) { plateBox(m.kind, dist); m.side = PL[0] + 7; m.rise = PL[1] + drift; }
  else if (m.kind === N_BOSS) { m.side = BOSS_NUM_X * m.k / Math.max(1, dist) * NF[2] + 6; m.rise = drift; }
  else { m.side = -1; m.rise = h0 * 0.6 + drift; }
  m.top = m.rise + h0 * 0.75;
}
function writeNumbers() {
  const out = S.numBuf.array;
  NF[0] = clamp(S.View.h * 0.056, 20, 44);               // digit height in CSS px before distance / emphasis
  NF[1] = 1 - Math.exp(-S.dt * 16);
  NF[2] = S.R.camera ? 0.5 * S.View.h * S.R.camera.projectionMatrix.elements[5] : S.View.h;
  for (let i = 0; i < NUM_MAX; i++) if (NUMS[i].on) placeNumber(NUMS[i]);
  let n = 0;
  for (let i = 0; i < NUM_MAX; i++) {
    const m = NUMS[i];
    if (!m.on) continue;
    let top = m.top;                                        // top of this target's whole stack
    for (let k = 0; k < NUM_MAX; k++) { const q = NUMS[k]; if (q.on && q.id === m.id && q.top > top) top = q.top; }
    const h = m.h, adv = h * 0.6, c = m.kill ? NUM_KILL : m.head ? NUM_HEAD : NUM_BODY, alpha = sat((m.life - m.age) / 0.28);
    let v = m.val, nd = 0;
    do { DIG[nd++] = v % 10; v = (v / 10) | 0; } while (v > 0 && nd < 4);
    const x0 = m.side >= 0 ? m.side + adv * 0.5 : m.jx * m.h0 - (nd - 1) * adv * 0.5;
    for (let k = 0; k < nd && n < DIGITS_MAX; k++, n++) {
      const j = n * 16, digit = DIG[nd - 1 - k];
      out[j] = m.x; out[j + 1] = m.y; out[j + 2] = m.z; out[j + 3] = top - m.rise;
      out[j + 4] = x0 + k * adv; out[j + 5] = m.rise; out[j + 6] = h * (GLYPH_W / GLYPH_CAP); out[j + 7] = h * (GLYPH_H / GLYPH_CAP);
      out[j + 8] = (digit * GLYPH_W + 0.5) / 512; out[j + 9] = 0; out[j + 10] = (GLYPH_W - 1) / 512; out[j + 11] = 1;
      out[j + 12] = c[0]; out[j + 13] = c[1]; out[j + 14] = c[2]; out[j + 15] = alpha;
    }
  }
  S.digits = n;
  S.numInst.instanceCount = n; S.numMesh.visible = n > 0;
  if (n > 0) { S.numBuf.updateRange.offset = 0; S.numBuf.updateRange.count = n * 16; S.numBuf.needsUpdate = true; }
}
/** Both 'hitconfirm' and 'damage (mine)' can describe the same hit; show max(count) numbers per target per frame. */
function countEvent(mine, other, id) {
  const n = (mine.get(id) || 0) + 1;
  mine.set(id, n);
  return n > (other.get(id) || 0);
}

// ---------------------------------------------------------------------------------------------------------------
// Ambient dust motes around the camera (sim only)
// ---------------------------------------------------------------------------------------------------------------
const MOTES = 64, MOTE = new Float32Array(MOTES * 6), BOXW = 11, BOXH = 5;
const wrapC = (v, size) => v - size * Math.round(v / size);
const MOTE_DUST = [1, 0.84, 0.6], MOTE_EMBER = [1, 0.5, 0.16];
function writeAmbient(out, n) {
  const count = S.ar || S.G.world === 'ar' ? 0 : SOFT.motes[S.q];
  const t = S.time, cx = S.cam[0], cy = S.cam[1], cz = S.cam[2];
  for (let i = 0; i < count; i++) {
    const m = i * 6, ember = false, ph = MOTE[m + 3];
    const x = cx + wrapC(MOTE[m] * BOXW + t * 0.2 + Math.sin(t * 0.33 + ph) * 0.4 - cx, BOXW);
    const z = cz + wrapC(MOTE[m + 2] * BOXW + t * 0.09 + Math.cos(t * 0.27 + ph * 1.7) * 0.4 - cz, BOXW);
    const yy = MOTE[m + 1] * BOXH + t * (ember ? 0.3 : 0.035) + Math.sin(t * 0.5 + ph * 2.3) * 0.12;
    const y = 0.25 + (yy - BOXH * Math.floor(yy / BOXH));
    const dx = x - cx, dy = y - cy, dz = z - cz, dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    const edge = smooth(BOXW * 0.5, BOXW * 0.36, Math.max(Math.abs(dx), Math.abs(dz))) * smooth(0, 0.6, y - 0.25) * smooth(BOXH, BOXH - 1.2, y - 0.25);
    const a = edge * smooth(0.7, 2.4, dist) * (0.55 + 0.45 * Math.sin(t * (ember ? 5 : 1.3) + ph * 9)) * (ember ? 0.9 : 0.16);
    if (a < 0.01) continue;
    const size = (ember ? 0.045 : 0.05) * (0.5 + MOTE[m + 4]);
    n = put(out, n, x, y, z, 0, 0, 0, 0, 0, size, size, 1, ember ? 0.9 : 0.4, SPR.dot, false, ember ? MOTE_EMBER : MOTE_DUST, 1, a);
  }
  return n;
}

// ---------------------------------------------------------------------------------------------------------------
// Bus events
// ---------------------------------------------------------------------------------------------------------------
/** Display colour of a player relative to me (SPEC 2). */
function colourOf(p) {
  if (!p) return HOSTILE_C;
  if (own(BOSS_C, p.boss)) return BOSS_C[p.boss];
  if (p.team) return TEAM_C[p.team] || HOSTILE_C;
  return p.foe ? HOSTILE_C : FRIEND_C;
}
const HOSTILE_C = rgb(HOSTILE.int), FRIEND_C = rgb(FRIENDLY.int), TEAM_C = { 1: rgb(TEAM[1].int), 2: rgb(TEAM[2].int) };
const BOSS_C = {}, BOSS_K = {}, PERK_C = {};                // Last Stand (SPEC 13): a boss and an upgrade keep their own colour; BOSS_K = a boss's size
for (const b of BOSSES) { BOSS_C[b.id] = rgb(b.tint); BOSS_K[b.id] = clamp(+b.size || 1.8, 1, 3); }
for (const id of Object.keys(PERKS)) PERK_C[id] = rgb(PERKS[id].tint);
const own = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k);

/** Where my own bolts start: the viewmodel muzzle, else just below-right of the eye. */
function myMuzzle(e, out) {
  const R = S.R, me = S.G.self;
  if (typeof R.muzzle === 'function') {
    try {
      const v = R.muzzle(V1) || V1;
      R.world.worldToLocal(v);
      out[0] = v.x; out[1] = v.y; out[2] = v.z;
      if (out[0] === out[0] && Math.hypot(out[0] - e.o[0], out[1] - e.o[1], out[2] - e.o[2]) < 3) return;
    } catch (err) { /* fall through */ }
  }
  let fx = e.d[0], fy = e.d[1], fz = e.d[2], ads = 0;
  if (me && typeof me.yaw === 'number') {
    const yw = me.yaw * DEG, pt = me.pitch * DEG, cp = Math.cos(pt);
    fx = Math.sin(yw) * cp; fy = Math.sin(pt); fz = -Math.cos(yw) * cp; ads = sat(me.ads || 0);
  }
  const hl = Math.hypot(fx, fz) || 1, rx = -fz / hl, rz = fx / hl;          // right, horizontal
  const ux = -fx * fy / hl, uy = hl, uz = -fz * fy / hl;                     // up, perpendicular to forward
  const side = 0.17 * (1 - ads), down = 0.13 - 0.07 * ads;
  out[0] = e.o[0] + fx * 0.6 + rx * side - ux * down;
  out[1] = e.o[1] + fy * 0.6 - uy * down;
  out[2] = e.o[2] + fz * 0.6 + rz * side - uz * down;
}
/** Where another shooter's bolts start: the muzzle Actors drew, else about 0.4 m ahead of their eye, lowered to the gun at 1.4 m. */
function gunOf(e, out) {
  const actors = S.ctx.mods && S.ctx.mods.Actors;
  if (actors && typeof actors.muzzle === 'function') {
    try {
      if (actors.muzzle(e.by, V1) && Math.hypot(V1.x - e.o[0], V1.y - e.o[1], V1.z - e.o[2]) < 2.5) { out[0] = V1.x; out[1] = V1.y; out[2] = V1.z; return; }
    } catch (err) { /* fall through */ }
  }
  const p = S.G.players.get(e.by), hl = Math.hypot(e.d[0], e.d[2]) || 1, fx = e.d[0] / hl, fz = e.d[2] / hl;
  const bx = p && p.rx !== undefined ? p.rx : e.o[0], bz = p && p.rz !== undefined ? p.rz : e.o[2];
  const eye = p ? Math.min(e.o[1], EYE) : e.o[1];
  out[0] = bx + fx * 0.4 - fz * 0.13; out[1] = eye - 0.22 + e.d[1] * 0.4; out[2] = bz + fz * 0.4 + fx * 0.13;
}

/** The colour of this shot: the shooter's beam (mine from the profile, others from their player record). */
function beamColor(e) {
  const G = S.G, p = e.mine ? G.profile : G.players && G.players.get(e.by), t = p && p.beam ? BEAM_TINT[p.beam] : null;
  if (!t) return TINT[e.w] || TINT.pulse;
  if (t !== CYCLE) return t;
  const who = e.mine ? 'me' : e.by;                         // 'me': the viewmodel walks the same hues for its muzzle flash
  let i = cycleAt.get(who) | 0;
  if (!e.pellet) { i = (i + 1) % CYCLE.length; cycleAt.set(who, i); }      // the pellets of one pull share its hue
  return CYCLE[i];
}
function onShot(e) {
  if (!S.ready || !e || !vec3of(e.o, A) || !vec3of(e.d, D)) return;
  const G = S.G, look = TRACER[e.w] || TRACER.pulse, c = beamColor(e);
  let hit = e.hit, len = +e.len || 0, kind = hit ? hit.kind : '', nx = 0, ny = 1, nz = 0;
  let ex = A[0] + D[0] * len, ey = A[1] + D[1] * len, ez = A[2] + D[2] * len;
  if (hit && vec3of(hit.p, B)) { ex = B[0]; ey = B[1]; ez = B[2]; }
  if (hit && vec3of(hit.n, B)) { nx = B[0]; ny = B[1]; nz = B[2]; } else if (kind === 'world') { if (ey < 0.08) { nx = nz = 0; ny = 1; } else { nx = -D[0]; ny = -D[1]; nz = -D[2]; } }
  if (!hit && !e.mine && G.world === 'sim' && !S.ar) {       // others' misses: never draw a bolt through a box
    const h = S.Arena.ray('sim', A[0], A[1], A[2], D[0], D[1], D[2], Math.max(len, 1) + 0.3);
    if (h.kind !== 'none') { len = h.t; ex = A[0] + D[0] * len; ey = A[1] + D[1] * len; ez = A[2] + D[2] * len; kind = 'world'; nx = h.nx; ny = h.ny; nz = h.nz; }
  }
  if (e.mine) myMuzzle(e, B); else gunOf(e, B);
  const sx = B[0], sy = B[1], sz = B[2];
  let dx = ex - sx, dy = ey - sy, dz = ez - sz;
  const L = Math.hypot(dx, dy, dz);
  if (L > 1e-3) { dx /= L; dy /= L; dz /= L; } else { dx = D[0]; dy = D[1]; dz = D[2]; }
  if (!e.mine && !e.pellet && look.flash !== 0) muzzleFlash(sx, sy, sz, dx, dy, dz, c, look.flash || 1);
  const bought = Array.isArray(c) && (CYCLE.includes(c) || Object.values(BEAM_TINT).includes(c)), every = bought ? Math.min(2, look.every) : look.every;
  if (L > 1.2 && (S.shots = (S.shots + 1) % 5040) % every === 0) addTracer(look, bought ? c : AMBER, sx, sy, sz, dx, dy, dz, L, !!e.mine);
  const delay = L > 1.2 ? Math.min(L / look.speed, 0.45) : 0, k = look.hit;
  if (kind === 'player') {
    if (drawnBody(hit.id)) splashPlayer(ex, ey, ez, dx, dy, dz, c, hit.zone === 'head', delay, k);
    if (e.mine && hit.id != null) rememberHit(hit.id, ex, ey, ez);
  } else if (kind === 'turret') {
    metalSparks(ex, ey, ez, dx, dy, dz, c, k, delay);
    if (e.mine && hit.id != null) rememberHit(hit.id, ex, ey, ez);
  } else if (kind === 'world') impactWorld(ex, ey, ez, nx, ny, nz, dx, dy, dz, c, k, delay);
  else if (L > 1.2 && (e.mine || S.q > 0)) fizzle(ex, ey, ez, L, c, k, delay);
}
/** Is whoever was hit something this game draws (a rig, a body on the range)? In the real world a real person is the
 *  person in the camera picture: nothing is ever drawn on them where a shot lands or when they are tagged out - the
 *  Hud's X and the number are all there is (SPEC 13.20). */
function drawnBody(id) {
  if (!S.ar) return true;
  const p = id == null ? undefined : S.G.players.get(id);
  return !!p && p.bot > 0;
}
/** Real world: does a real person other than me stand within 1.5 m of this spot? (A turret's event names a place, not a player.) */
function personAt(x, z) {
  if (!S.ar) return false;
  for (const p of S.G.players.values()) {
    if (p.bot > 0 || p.isMe || p.alive === false) continue;
    const dx = (p.rx !== undefined ? p.rx : p.x) - x, dz = (p.rz !== undefined ? p.rz : p.z) - z;
    if (dx * dx + dz * dz < 2.25) return true;
  }
  return false;
}
function rememberHit(id, x, y, z) {
  let h = lastHit.get(id);
  if (!h) { h = [0, 0, 0, 0]; lastHit.set(id, h); }
  h[0] = x; h[1] = y; h[2] = z; h[3] = S.time;
}
/** The blade landing on something this game draws: sparks where it went in. Never on a real person. */
function onSwing(e) {
  if (!S.ready || !e || !e.hit || !vec3of(e.hit.p, B) || (e.hit.kind === 'player' && !drawnBody(e.hit.id))) return;
  const me = S.G.self, p = e.mine || !S.G.players ? me : S.G.players.get(e.by), yw = ((p && (p.yaw || 0)) || 0) * DEG, dx = Math.sin(yw), dz = -Math.cos(yw), c = TINT.edge || TINT.pulse;
  if (e.hit.kind === 'player') { splashPlayer(B[0], B[1], B[2], dx, 0, dz, c, e.hit.zone === 'head', 0, e.heavy ? 1.2 : 0.8); if (e.mine && e.hit.id != null) rememberHit(e.hit.id, B[0], B[1], B[2]); }
  else metalSparks(B[0], B[1], B[2], dx, 0, dz, c, e.heavy ? 1 : 0.7, 0);
}
function onHitConfirm(e) {
  if (!S.ready || !e || e.to == null) return;
  if (countEvent(seenH, seenD, e.to)) addNumber(e.to, +e.dmg || 0, !!e.head || e.zone === 'head', !!e.kill);
  else upgradeNumber(e.to, !!e.head || e.zone === 'head', !!e.kill);
}
function onDamage(e) {
  if (!S.ready || !e || !e.mine || e.to == null || e.me) return;
  if (countEvent(seenD, seenH, e.to)) addNumber(e.to, +e.amt > 0 ? +e.amt : +e.absorbed || 0, e.zone === 'head', false);
}
function upgradeNumber(id, head, kill) {
  let best = null;
  for (let i = 0; i < NUM_MAX; i++) { const m = NUMS[i]; if (m.on && m.id === id && (!best || m.t0 > best.t0)) best = m; }
  if (!best || S.time - best.t0 > 0.5) return;
  if (kill && !best.kill) { best.kill = true; best.follow = false; best.pop = 0.02; best.life = Math.max(best.life, best.age + 0.9); }
  if (head) best.head = true;
}
function onKill(e) {
  if (!S.ready || !e || e.to == null) return;
  const p = S.G.players.get(e.to), me = S.G.self;
  if (e.mine) upgradeNumber(e.to, !!e.head, true);
  if (!p) { if (e.me && me) killBurst(me.x, me.z, FRIEND_C, true); return; }
  if (p.perk) return;                                       // an upgrade target is taken, not tagged out (SPEC 13.4)
  if (!e.me && !drawnBody(e.to)) return;                    // a real person in the camera picture: no burst on them
  const x = p.rx !== undefined ? p.rx : p.x, z = p.rz !== undefined ? p.rz : p.z, boss = !e.me && own(BOSS_C, p.boss);
  if (boss) bossBurst(x, z, BOSS_C[p.boss], BOSS_K[p.boss]); else killBurst(x, z, colourOf(p), !!e.me);
}
const PEND = [null, null, null, null], PD = new Float64Array(1);      // offered targets not in my state yet, and how long to keep looking
/** Shimmer on every pending target that has arrived; true while some are still missing. */
function shimmerPending() {
  const ps = S.G.players;
  let left = false;
  for (let i = 0; i < PEND.length; i++) {
    const id = PEND[i], p = id === null ? undefined : ps.get(id);
    if (id === null) continue;
    if (!p) { left = true; continue; }
    PEND[i] = null;
    if (own(PERK_C, p.perk)) perkShimmer(p.rx !== undefined ? p.rx : p.x, p.rz !== undefined ? p.rz : p.z, PERK_C[p.perk]);
  }
  return left;
}
/** Upgrades (SPEC 13.4): {op: 'offer', ids} -> a shimmer where each target appears; {op: 'take', id, at} -> the ring burst. */
function onPerk(e) {
  if (!S.ready || !e) return;
  if (e.op === 'take') { if (own(PERK_C, e.id) && vec3of(e.at, A)) perkBurst(A[0], clamp(A[1], 0.3, 3), A[2], PERK_C[e.id]); return; }
  if (e.op !== 'offer' || !Array.isArray(e.ids)) return;
  for (let i = 0; i < PEND.length; i++) PEND[i] = i < e.ids.length && typeof e.ids[i] === 'string' ? e.ids[i] : null;
  PD[0] = shimmerPending() ? S.time + 0.6 : 0;
}
function onSpawn(e) {
  if (!S.ready || !e || typeof e.x !== 'number') return;
  const p = S.G.players.get(e.id);
  if (p && p.perk) return;                                  // an upgrade target shimmers in (see onPerk)
  if (!e.me && p && own(BOSS_C, p.boss)) { bossArrive(e.x, e.z, BOSS_C[p.boss], BOSS_K[p.boss]); return; }
  spawnBeam(e.x, e.z, e.me ? (p && p.team ? TEAM_C[p.team] : ICE) : colourOf(p), !!e.me);
}
function onDrop(e) {
  if (!S.ready || !e || typeof e.x !== 'number') return;
  if (e.op === 'pick') pickupSparkle(e.x, e.z, DROP_TINT[e.kind] || DROP_TINT.energy);
  else if (e.op === 'land') dustRing(e.x, e.z, S.q > 0 ? 8 : 5, 3.4, 0.8, 0.46);
}
function onBoom(e) {
  if (!S.ready || !e || !vec3of(e.p, A)) return;
  explode(e.kind, A[0], Math.max(0, A[1]), A[2], +e.r || 0);
}
/** Props draws the turret's flash and bolt (SPEC 6.11); Fx adds the splash on whoever it hits and the last sparks. */
function onTurret(e) {
  if (!S.ready || !e) return;
  const G = S.G, ts = (G.ents && G.ents.turrets) || [];
  let t = null;
  for (let i = 0; i < ts.length; i++) if (ts[i].id === e.id) t = ts[i];
  if (!t) return;
  if (e.op === 'fire' && e.hit) {
    let ok = vec3of(typeof e.to === 'string' ? null : e.to, B);
    if (!ok) { const p = G.players.get(e.to); if (p) { B[0] = p.rx !== undefined ? p.rx : p.x; B[1] = 1.1; B[2] = p.rz !== undefined ? p.rz : p.z; ok = true; } }
    if (!ok || (typeof e.to === 'string' ? !drawnBody(e.to) : personAt(B[0], B[2]))) return;
    let dx = B[0] - t.x, dy = B[1] - TURRET_GUN_Y, dz = B[2] - t.z;
    const L = Math.hypot(dx, dy, dz); if (L < 0.5) return;
    dx /= L; dy /= L; dz /= L;
    splashPlayer(B[0] - dx * 0.25, B[1] - dy * 0.25, B[2] - dz * 0.25, dx, dy, dz, t.team ? TEAM_C[t.team] || TINT.turret : TINT.turret, false, L / TURRET_BOLT_SPEED, 0.7);
  } else if (e.op === 'expire') {
    sparks(P.glow, many(8), RAMP.spark, t.x, 0.8, t.z, 0, 1, 0, 1.1, 2, 7, 0.4, 1.1, 0.04, HOT, 1, 0, 11, 0.4);
  }
}
function clearAll() {
  P.decal.n = P.smoke.n = P.glow.n = 0; trN = 0;
  for (let i = 0; i < NUM_MAX; i++) NUMS[i].on = false;
  lastHit.clear(); seenH.clear(); seenD.clear();
  PEND.fill(null); PD[0] = 0;
  S.lightPeak = 0; S.light.intensity = 0;
  S.count = S.digits = 0; S.inst.instanceCount = 0; S.numInst.instanceCount = 0; S.mesh.visible = S.numMesh.visible = false;
}

// ---------------------------------------------------------------------------------------------------------------
// Setup + frame
// ---------------------------------------------------------------------------------------------------------------
function quadGeometry(THREE, buffer, names) {
  const geo = new THREE.InstancedBufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2));
  geo.setIndex([0, 1, 2, 0, 2, 3]);
  names.forEach((name, i) => geo.setAttribute(name, new THREE.InterleavedBufferAttribute(buffer, 4, i * 4)));
  geo.instanceCount = 0;
  return geo;
}
/** The sheet's two pictures (colour, density) put together into one texture; empty until they are decoded. */
function sheetTexture(THREE) {
  const tex = new THREE.DataTexture(new Uint8Array(4), 1, 1, THREE.RGBAFormat); tex.needsUpdate = true;
  if (typeof document === 'undefined') return tex;
  const pics = [SHEET_COLOR, SHEET_ALPHA].map((src) => { const im = new Image(); im.onload = join; im.src = src; return im; });
  function join() {
    if (!pics.every((p) => p.complete && p.naturalWidth)) return;
    const n = pics[0].naturalWidth, c = document.createElement('canvas'); c.width = c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true });
    g.drawImage(pics[0], 0, 0); const a = g.getImageData(0, 0, n, n); g.drawImage(pics[1], 0, 0); const b = g.getImageData(0, 0, n, n).data;
    for (let i = 3; i < b.length; i += 4) a.data[i] = b[i - 3];
    tex.image = { data: new Uint8Array(a.data.buffer), width: n, height: n };
    tex.generateMipmaps = true; tex.minFilter = THREE.LinearMipmapLinearFilter; tex.magFilter = THREE.LinearFilter; tex.needsUpdate = true;
  }
  return tex;
}
function buildMeshes(THREE, R) {
  const blend = { transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor };
  S.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(INST_MAX * INST), INST, 1);
  S.buf.setUsage(THREE.DynamicDrawUsage);
  S.inst = quadGeometry(THREE, S.buf, ['iPos', 'iAxis', 'iSize', 'iUv', 'iColor']);
  S.mat = new THREE.ShaderMaterial({ ...blend, vertexShader: VERT, fragmentShader: FRAG, fog: true, depthTest: true,
    uniforms: { uMap: { value: ATLAS.tex }, uView: { value: new THREE.Vector2(844, 390) }, uOcc: { value: new THREE.Vector2(0, 0.3) }, uLit: { value: new THREE.Vector3(1, 1, 1) }, uSheet: { value: sheetTexture(THREE) }, uSunV: { value: new THREE.Vector3(0, 1, 0) }, uAmb: { value: new THREE.Vector3(1, 1, 1) }, uSunC: { value: new THREE.Vector3(0, 0, 0) },
      fogColor: { value: new THREE.Color(0) }, fogNear: { value: 1 }, fogFar: { value: 1000 }, fogDensity: { value: 0.0001 } } });
  S.mesh = new THREE.Mesh(S.inst, S.mat);
  S.numBuf = new THREE.InstancedInterleavedBuffer(new Float32Array(DIGITS_MAX * 16), 16, 1);
  S.numBuf.setUsage(THREE.DynamicDrawUsage);
  S.numInst = quadGeometry(THREE, S.numBuf, ['nPos', 'nOff', 'nUv', 'nColor']);
  S.numMat = new THREE.ShaderMaterial({ ...blend, vertexShader: NUM_VERT, fragmentShader: NUM_FRAG, depthTest: false,
    uniforms: { uMap: { value: buildGlyphs(THREE) }, uView: S.mat.uniforms.uView, uStyle: { value: new THREE.Vector3(0.85, 0.5, 0.1) } } });
  S.numMesh = new THREE.Mesh(S.numInst, S.numMat);
  // Draw order among the transparent batches: after Props' ground decals and sprites, before Actors' shield bubbles and
  // nameplates (smoke must never paint over a nameplate); damage numbers last of all.
  for (const [m, order, name] of [[S.mesh, 8, 'fx-particles'], [S.numMesh, 40, 'fx-numbers']]) {
    m.frustumCulled = false; m.renderOrder = order; m.matrixAutoUpdate = false; m.name = name; m.visible = false;
    R.world.add(m);
  }
  S.light = new THREE.PointLight(0xffb070, 0, 30, 2);
  S.light.name = 'fx-light'; S.light.visible = S.q >= 1;
  R.world.add(S.light);
}

function syncEnv() {
  const R = S.R, G = S.G, View = S.View;
  S.q = clamp(R.quality == null ? 2 : R.quality | 0, 0, 2);
  S.ar = !!R.isAR;
  P.decal.soft = SOFT.decal[S.q]; P.smoke.soft = SOFT.smoke[S.q]; P.glow.soft = SOFT.glow[S.q];
  if (R.camera) {
    V1.setFromMatrixPosition(R.camera.matrixWorld); R.world.worldToLocal(V1);
    S.cam[0] = V1.x; S.cam[1] = V1.y; S.cam[2] = V1.z;
  } else if (G.self) { S.cam[0] = G.self.x; S.cam[1] = EYE; S.cam[2] = G.self.z; }
  S.mat.uniforms.uView.value.set(Math.max(1, View.w), Math.max(1, View.h));
  // The room's light (Engine.camLight, real world only): what is not light itself takes its tint and the root of its
  // level (smoke in a dark room is dim, not black); light covers more of a bright picture and less of a dark one.
  const cl = S.ar ? R.camLight : null, lv = cl && cl.level > 0 ? +cl.level : 1, lk = Math.sqrt(lv);
  S.mat.uniforms.uLit.value.set(lk * (cl && cl.r > 0 ? +cl.r : 1), lk * (cl && cl.g > 0 ? +cl.g : 1), lk * (cl && cl.b > 0 ? +cl.b : 1));
  S.mat.uniforms.uOcc.value.set(S.ar ? clamp(0.45 + 0.3 * lv, 0.5, 0.95) : 0, S.ar ? 0.5 : 0.3);
  // what lights smoke, dust, marks and chips: the sun of the range (as bright as where I stand), or the room
  const u = S.mat.uniforms, KY = S.ctx.mods && S.ctx.mods.Engine && S.ctx.mods.Engine.KEYS, sd = KY ? KY[S.ar ? 'ar' : 'sim'] : null;
  if (sd && R.camera) { V1.set(sd[0], sd[1], sd[2]).transformDirection(R.camera.matrixWorldInverse); u.uSunV.value.copy(V1); }
  if (S.ar) { const l = u.uLit.value; u.uAmb.value.copy(l).multiplyScalar(0.62); u.uSunC.value.copy(l).multiplyScalar(0.36); }
  else { u.uAmb.value.set(0.42, 0.47, 0.55); u.uSunC.value.set(0.66, 0.60, 0.50); }
  S.numMat.uniforms.uStyle.value.set(S.ar ? 1 : 0.9, S.ar ? 0.85 : 0.5, S.ar ? 0.03 : 0.1);
}

export const Fx = {
  init(ctx, R) {
    if (S.ready || !ctx || !R || !R.world || typeof THREE === 'undefined') return;
    S.ctx = ctx; S.R = R; S.G = ctx.G; S.View = ctx.View; S.Arena = ctx.Arena;
    RNG[0] = S.G.test ? 0x51ab7e : (Date.now() ^ 0x51ab7e) >>> 0;
    V1 = new THREE.Vector3();
    bakeRamps();
    ATLAS = buildAtlas(THREE);
    P.decal = makePool(CAP.decal, false); P.smoke = makePool(CAP.smoke, true); P.glow = makePool(CAP.glow, false);
    for (let i = 0; i < TRACER_MAX; i++) TRC.push({ x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 1, len: 0, head: 0, age: 0, style: 0, speed: 0, bolt: 0, trail: 0, linger: 0, core: 0, halo: 0, glow: 0, k: 1, after: 0, line: 0, dim: 1, c: WHITE });
    for (let i = 0; i < NUM_MAX; i++) NUMS.push({ on: false, id: null, val: 0, head: false, kill: false, t0: 0, age: 0, pop: 0, life: 1, lift: 0, shown: 0, x: 0, y: 0, z: 0, jx: 0, kind: 0, k: 1, follow: false, h: 0, h0: 0, rise: 0, top: 0, side: -1 });
    const mr = makeRng(0x0d057);
    for (let i = 0; i < MOTE.length; i++) MOTE[i] = mr();
    S.q = clamp(R.quality == null ? 2 : R.quality | 0, 0, 2);
    buildMeshes(THREE, R);
    const bus = ctx.bus;
    bus.on('shot', onShot); bus.on('swing', onSwing); bus.on('hitconfirm', onHitConfirm); bus.on('damage', onDamage); bus.on('kill', onKill);
    bus.on('spawn', onSpawn); bus.on('drop', onDrop); bus.on('boom', onBoom); bus.on('turret', onTurret); bus.on('perk', onPerk);
    bus.on('phase', (e) => { if (e && (e.to === 'countdown' || e.to === 'home' || e.to === 'lobby')) clearAll(); });
    S.ready = true;
  },

  update(dt, now) {
    if (!S.ready) return;
    const G = S.G, frozen = !!G.paused && G.role === 'solo', sdt = frozen ? 0 : Math.min(dt, 0.1);
    syncEnv();
    if (seenH.size) seenH.clear();                            // Map.clear() allocates a fresh table even when empty
    if (seenD.size) seenD.clear();
    if (frozen && S.frame > 0) return;                        // a paused practice match stands still, flicker and all
    S.dt = sdt; S.time += sdt; S.frame++;
    if (PD[0] > 0 && (!shimmerPending() || S.time > PD[0])) PD[0] = 0;
    stepPool(P.decal); stepPool(P.smoke); stepPool(P.glow);
    const out = S.buf.array;
    let n = writePool(P.decal, out, 0);
    n = writePool(P.smoke, out, n);
    n = writeAmbient(out, n);
    n = writePool(P.glow, out, n);
    n = stepTracers(out, n);
    S.count = n;
    S.inst.instanceCount = n; S.mesh.visible = n > 0;
    if (n > 0) { S.buf.updateRange.offset = 0; S.buf.updateRange.count = n * INST; S.buf.needsUpdate = true; }
    writeNumbers();
    stepLight();
  },

  casing, wisp,
  /** Remove every live effect (also done automatically when a match starts). */
  clear() { if (S.ready) clearAll(); },
  /** Counters for tests and budget checks. */
  stats() {
    return S.ready ? { instances: S.count, digits: S.digits, decals: P.decal.n, smoke: P.smoke.n, glow: P.glow.n, tracers: trN,
      drawCalls: (S.mesh.visible ? 1 : 0) + (S.numMesh.visible ? 1 : 0), triangles: (S.count + S.digits) * 2, quality: S.q, ar: S.ar } : null;
  },
  _debug: { S, P, SPR, atlas: () => ATLAS, rect: () => RECT, AW, AH, F: { PX, PY, PZ, AGE, S0, S1, TR, TG, TBL, SPRITE, STRIDE } },
};
