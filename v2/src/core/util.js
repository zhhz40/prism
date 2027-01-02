// Small shared helpers. Angles in the protocol are DEGREES: yaw = compass heading, clockwise from north; pitch up = positive.
export const DEG = Math.PI / 180;
export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const lerp = (a, b, t) => a + (b - a) * t;
/** Frame-rate independent smoothing: move a toward b with rate k (1/s). */
export const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
/** The longest time between two pictures that what is only drawn still goes through in one step, s. (Three beats of a 60 Hz screen are 50 ms, four 67: a page held at 30 has both.) */
export const LONGEST = 0.1;
const CUT = { real: 0, slices: 1, step: 0, seen: 0 };
/** `ms` since the last picture -> real: the seconds the game goes on by (a stall of more than a quarter second is not caught up); step: the same for the rules, in `slices` equal steps
 *  of at most 50 ms (and a hair, for a clock that is a little off); seen: for everything that is only drawn, whole, up to LONGEST. One object, written anew every time. */
export function cutFrame(ms) {
  const real = clamp(ms / 1000, 0.001, 0.25); CUT.real = real; CUT.slices = Math.max(1, Math.ceil(real / 0.05 - 0.02)); CUT.step = real / CUT.slices; CUT.seen = Math.min(LONGEST, real); return CUT;
}
export const wrap360 = (d) => ((d % 360) + 360) % 360;
/** Signed shortest difference a-b in degrees, in (-180, 180]. */
export const angDiff = (a, b) => { let d = (a - b) % 360; if (d > 180) d -= 360; if (d <= -180) d += 360; return d; };
export const lerpAngle = (a, b, t) => wrap360(a + angDiff(b, a) * t);
export const dist2 = (ax, az, bx, bz) => { const dx = ax - bx, dz = az - bz; return Math.sqrt(dx * dx + dz * dz); };
/** Does this player (a view or a record) have a known position? `acc` null, or 500 m and worse, means no usable fix. */
export const located = (o) => Number.isFinite(o.x) && Number.isFinite(o.z) && o.acc !== null && !(o.acc >= 500);
/** Compass bearing (deg) from a to b in the arena frame (x east, z south). */
export const bearing = (ax, az, bx, bz) => wrap360(Math.atan2(bx - ax, -(bz - az)) / DEG);
/** Unit direction for yaw/pitch (deg): x east, y up, z south. yaw 0 looks north (-z). */
export function dirFrom(yaw, pitch) {
  const y = yaw * DEG, p = pitch * DEG, c = Math.cos(p);
  return [Math.sin(y) * c, Math.sin(p), -Math.cos(y) * c];
}
/** Inverse of dirFrom. */
export function anglesFrom(dx, dy, dz) {
  const h = Math.sqrt(dx * dx + dz * dz);
  return { yaw: wrap360(Math.atan2(dx, -dz) / DEG), pitch: Math.atan2(dy, h) / DEG };
}

/** GPS <-> arena metres. origin = {lat, lon}. */
export function toArena(lat, lon, origin) {
  return { x: (lon - origin.lon) * 111320 * Math.cos(origin.lat * DEG), z: -(lat - origin.lat) * 110540 };
}
export function fromArena(x, z, origin) {
  return { lat: origin.lat - z / 110540, lon: origin.lon + x / (111320 * Math.cos(origin.lat * DEG)) };
}

/** Deterministic RNG (mulberry32). rng() -> [0,1). */
export function makeRng(seed) {
  let a = seed >>> 0;
  return function rng() {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const rand = (rng, a, b) => a + (b - a) * rng();
export const pick = (rng, arr) => arr[Math.floor(rng() * arr.length) % arr.length];

export const uid = (n = 6) => Math.random().toString(36).slice(2, 2 + n);
export const nowS = () => performance.now() / 1000;
export function fmtClock(s) { s = Math.max(0, Math.ceil(s)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
/** Linear damage falloff helper: f = [start, minMul], full range `range`. */
export function falloffMul(dist, f, range) {
  if (dist <= f[0]) return 1;
  if (dist >= range) return f[1];
  return 1 + (f[1] - 1) * ((dist - f[0]) / Math.max(0.001, range - f[0]));
}
/** Radial blast damage: dmg = [centre, edge]; 0 outside radius. */
export function blastDmg(dist, radius, dmg) { return dist >= radius ? 0 : dmg[0] + (dmg[1] - dmg[0]) * (dist / radius); }
/** Escape text for innerHTML use. Prefer textContent. */
export const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/** What a roll call on another phone says somebody wears (client/outfit.js) -> up to three lists of whole numbers (five for the chest, eleven with the legs, and a 1 more at the end: it was dark), or null. */
export function cleanWear(w) {
  if (!Array.isArray(w) || !w.length || w.length > 3) return null; const ok = w.every((q) => Array.isArray(q) && [5, 6, 11, 12].includes(q.length) && q.every((v) => Number.isInteger(v) && Math.abs(v) <= 400));
  return ok ? w.map((q) => q.slice()) : null;
}
