// Whole matches played in numbers, for the names over people (SPEC 11.2.1, "The clothes"): the game's own vision.js, crowd.js, sights.js, stands.js, whereis.js, dress.js, outfit.js, client.js and lock.js, one phone of mine and
// made-up friends who stand, walk and turn in metres, with a compass and a GPS that are wrong. Only the camera, the network, the clock, the finder's answer and the eleven numbers of the clothes are made up: the finder returns
// whoever is in the cut and large enough, and the numbers differ from one person to another, and for one person from one light to another, as they did for 98 people in free photographs (no number in here is one of theirs).
import { figure } from './bodypoints.mjs';
import { nextOf } from '../../src/client/pose.js';
const get = (f) => import('../../src/' + f);
const [C, Arena, U, { bus }, { G, resetSelf, resetMatch, setPhase }, { DEFAULT_CFG, newProfile }, { View }, { Vision }, S, { Client }, { Lock }, { Who }, { Where }] = await Promise.all(
  ['core/const.js', 'core/arena.js', 'core/util.js', 'core/bus.js', 'core/state.js', 'core/store.js', 'core/view.js', 'client/vision.js', 'client/sights.js', 'client/client.js', 'render/lock.js', 'client/stands.js', 'client/whereis.js'].map(get));
export { C, U, G, Vision, S, Client, Lock, Who, Where, View };
const DEG = U.DEG, { rayIn, expect } = S;
export const W = 932, H = 430, VW = 1920, VH = 1080, TAN = Math.tan(33 * DEG), COVER = Math.max(W / VW, H / VH), GLASS = W / 2 / TAN;      // an iPhone 14 Pro Max lying on its side
const ORIGIN = { lat: 52, lon: 13 };
const fixAt = (x, z, acc) => { const g = U.fromArena(x, z, ORIGIN); return { lat: g.lat, lon: g.lon, acc, t: 0 }; };

export const world = { t: 1000, ms: 67, people: [], draws: [], asked: [], aim: null, looks: 0, wide: 0, tight: 0, calm: 0, stood: 0 }; let t0 = 0;
let line = null; const POINTS = process.env.POINTS === '1';      // a phone that also knows how people stand (SPEC 11.2.4): clothes.points.test.mjs
globalThis.window = { innerWidth: W, innerHeight: H };
const ctx2 = { setTransform() {}, fillRect() {}, globalAlpha: 1, drawImage(...a) { if (a.length > 5 && a[0] === video) world.draws.push({ side: a[3], high: a[4], pose: { ...world.aim }, people: world.people.map((p) => ({ ...p })) }); }, getImageData: () => ({ data: new Uint8ClampedArray(2048).fill(120) }) };
globalThis.document = { hidden: false, createElement: () => ({ width: 0, height: 0, getContext: () => ctx2 }) };
globalThis.OffscreenCanvas = class { getContext() { return {}; } };
globalThis.createImageBitmap = async () => ({ close() {} });
globalThis.Worker = class { constructor() { line = this; } postMessage(m) { if (m.lib) queueMicrotask(() => this.onmessage({ data: { up: 'GPU' } })); else { const d = world.draws[world.draws.length - 1]; world.looks++; if (d.side > d.high) world.wide++; else if (d.side < 400) world.tight++; world.asked.push({ id: m.id, at: world.t, most: POINTS ? m.most || 0 : 0, ...d }); } } terminate() {} };
performance.now = () => world.t * 1000;
const video = { readyState: 4, videoWidth: VW, videoHeight: VH };

/** What the finder says of a cut. A person: { yaw (degrees as MY phone has them), d, w (m), low, high (which part of them is to be seen: 0 = shoes, 1 = hair), left, right (shares of their width), miss (chance that a look misses them) } */
function see(look) {
  const half = look.side * COVER / 2 / GLASS, high = look.high * COVER / 2 / GLASS, q = [0, 0, 0], out = [];
  for (const p of look.people) {
    if (p.hidden) continue; rayIn(look.pose, [Math.sin(p.yaw * DEG), -0.62 / p.d, -Math.cos(p.yaw * DEG)], q); if (!(q[2] > 0)) continue;
    const H2 = 1.7 / p.d, foot = q[1] - H2 / 2, w = (p.w || 0.5) / p.d, L = q[0] - w / 2; let y0 = foot + H2 * (p.low || 0), y1 = foot + H2 * (p.high ?? 1), x0 = L + w * (p.left || 0), x1 = L + w * (p.right ?? 1);
    if (look.people.some((o) => o !== p && !o.hidden && o.d < p.d - 0.2 && Math.abs(U.angDiff(o.yaw, p.yaw)) * DEG < 0.3 / o.d)) continue;      // behind somebody nearer
    const full = (x1 - x0) * (y1 - y0); x0 = Math.max(-half, x0); x1 = Math.min(half, x1); y0 = Math.max(-high, y0); y1 = Math.min(high, y1); if (x1 <= x0 || y1 <= y0 || (x1 - x0) * (y1 - y0) < 0.25 * full) continue;
    const tall = (y1 - y0) / half / 2; if (tall < 0.095) continue; if (p.miss && world.rnd() < p.miss) continue;
    const score = (tall < 0.13 ? 0.45 : 0.75) * ((p.high ?? 1) - (p.low || 0) < 0.6 ? 0.8 : 1);
    const b = { x: (x0 / half + 1) / 2, y: (1 - y1 / half) / 2, w: (x1 - x0) / half / 2, h: tall, score }; out.push(b); if (!look.most) continue;
    const turn = p.p ? Math.cos(U.angDiff(p.p.face(world.t - t0), p.true + 180) * DEG) : 1, body = b.body = figure((q[0] / half + 1) / 2, (1 - (foot + H2) / half) / 2, H2 / half / 2, turn);      // whatever is hidden or cut off the network does not know
    for (let j = 0; j < 12; j++) if (body[3 * j] < b.x || body[3 * j] > b.x + b.w || body[3 * j + 1] < b.y || body[3 * j + 1] > b.y + b.h) body[3 * j + 2] = 0.1;
  }
  return out;
}
/** The worker's answer: the boxes, and how as many of them stand as it was asked for; each of them takes a third of a look more. */
function answer(a) { const list = see(a); let n = 0; for (let b; n < a.most && (b = nextOf(list)); n++) b.p = b.body; world.stood += n; return { id: a.id, list, ms: world.ms * (1 + n / 3), pose: world.ms * n / 3 }; }
const flush = async () => { for (let i = 0; i < 6; i++) await null; };

const sent = []; export const R = { isAR: true, camera: null, camZoom: 1 };
const ctx = { G, bus, C, Arena, U, R, View, Flow: { leave() { } }, mods: { Net: { send: (m) => sent.push(m) }, Input: { rumble() { } }, Lock }, query: new URLSearchParams('seed=7'), wall: () => Date.UTC(2026, 5, 15, 12) };
function camera(yaw, pitch) {
  const c = Math.cos(yaw * DEG), s = Math.sin(yaw * DEG), cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG), P = new Array(16).fill(0); P[0] = 1 / TAN; P[5] = W / H / TAN; P[10] = -1; P[11] = -1;
  // columns: right, up, back (arena: x east, y up, z south; yaw 0 looks to -z)
  R.camera = { projectionMatrix: { elements: P }, matrixWorld: { elements: [c, 0, s, 0, -s * sp, cp, c * sp, 0, -s * cp, -sp, c * cp, 0, G.self.x, C.EYE, G.self.z, 1] } };
}
const NOBODY = { name: '', team: 0, bot: 0, skin: 'stock', w: 'pulse', x: 0, z: 0, yaw: 0, pitch: 0, ads: false, hp: 100, alive: true, guard: false, shield: 0, over: false, energy: 3, k: 0, d: 0, a: 0, score: 0, streak: 0, lives: 0, away: false, acc: 0 };
bus.on('hitconfirm', (e) => Lock.landed(e.to, G.now, !!e.kill));

/** A match. o: { space, mode ('ffa'|'team'), hit, ms (a look takes), calm, me: { say, off: [x, z], comp (degrees) }, folk: [{ id, team, at(t) -> [x, z] (metres, the truth), face(t) -> degrees (the way their phone points, the truth), say (metres their phone says), off: [x, z], comp, top, dye(t), parts(t) }],
 *  dot(t, folk) -> [yaw, pitch] the truth: where my phone points, fire(t) -> bool, each(frame) } */
export async function match(o, secs) {
  const rnd = world.rnd = U.makeRng((o.seed || 1) * 7919 + 13); world.ms = o.ms || 67; world.people = []; world.draws.length = 0; world.asked.length = 0; world.looks = world.wide = world.tight = 0;
  Vision.stop(); Vision.calm = o.calm || 0; world.t += 100;
  if (G.phase !== 'home') setPhase('home'); resetMatch(); G.role = 'guest'; G.meId = null; G.world = 'sim'; G.origin = null; G.paused = false;
  const team = o.mode === 'team', hit = o.hit || (o.space === 'room' ? 'cam' : 'both'), me = { say: 5, off: [0, 0], comp: 0, ...o.me }, myTeam = team ? 1 : 0;
  G.set = { mode: team ? 'team' : 'ffa', mins: 5, world: 'ar', botCount: 0, botLevel: 2, hit, space: o.space || 'yard', fair: false, lives: 0 }; G.lobby = { players: [], canStart: false, why: '' };
  G.cfg = { ...DEFAULT_CFG, aimAssist: false }; G.profile = { ...newProfile(), name: 'Ada' }; G.profile.cfg = G.cfg;
  G.input = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, reload: false, swap: false, gadget: null, gadgetHold: null, board: false, pause: false, touch: false, locked: false };
  const gps = o.space === 'room' && hit === 'cam' ? false : o.gps !== false;
  const fix = () => (gps ? fixAt(me.off[0], me.off[1], me.say) : null);
  G.pose = { ok: true, yaw: 0, pitch: 0, roll: 0, heading: 0, fix: fix(), acc: me.say, camera: true, seen: null, box: null, found: null, others: null, vision: 'on', blind: false, dark: false, anchor: !gps, err: '', lens: 1 };
  View.w = W; View.h = H; View.rot = 0; resetSelf(); G.now = world.t; G.dt = 0; t0 = world.t;
  const aim = world.aim = { yaw: 0, pitch: 0, roll: 0, tan: TAN, near: 0, far: 0, at: -9, gap: 1 / 30, shot: -9 };
  await Vision.start(video); line.onmessage({ data: POINTS ? { posed: true } : { unposed: 'not in this test' } }); Client.init(ctx); Lock.init(ctx);
  const rows = (t) => o.folk.map((p) => { const [x, z] = p.at(t); return { ...NOBODY, id: p.id, name: p.id.toUpperCase(), team: team ? p.team : 0, x: gps ? x + p.off[0] : 0, z: gps ? z + p.off[1] : 0, acc: gps ? p.say : null, yaw: U.wrap360(p.face(t) + p.comp), alive: p.alive ? p.alive(t) : true, hp: 100, top: p.top ?? -1, at: Math.round(world.t * 1000) - 50 }; });
  const snap = (t) => Client.onMessage({ t: 'snap', at: Math.round(world.t * 1000), left: 200, players: [{ ...NOBODY, id: 'me', name: 'Ada', team: myTeam }, ...rows(t)], ents: { turrets: [], drops: [], zone: null, wave: null }, score: { 1: 0, 2: 0 } });
  Client.onMessage({ t: 'welcome', id: 'me', ver: C.VERSION, set: { ...G.set }, phase: 'lobby' }); Client.onMessage({ t: 'phase', phase: 'countdown', n: 1, set: { ...G.set }, countdown: 4, origin: ORIGIN });
  camera(0, 0); Lock.update(1 / 60, world.t); snap(0); Client.onMessage({ t: 'ev', e: [{ k: 'spawn', id: 'me', x: 0, z: 0, yaw: 0 }] }); Client.onMessage({ t: 'phase', phase: 'play', n: 1, set: { ...G.set }, countdown: 0, origin: ORIGIN });
  let snapAt = 0, first = true, drawn = -1; const shots = new Map(); sent.length = 0;
  for (let i = 0; i < Math.round(secs * 60); i++) {
    world.t += 1 / 60; const t = world.t - t0, now = world.t; G.now = now; G.dt = 1 / 60; let asked = false;
    while (world.asked.length) { const a = world.asked[0], data = a.data = a.data || answer(a); if (now - a.at < data.ms / 1000) break; asked = true; world.asked.shift(); line.onmessage({ data }); }
    const spot = o.folk.map((p) => { const [x, z] = p.at(t), a = Math.atan2(x, -z) / DEG; return { id: p.id, p, x, z, d: Math.hypot(x, z), yaw: U.wrap360(a + me.comp), true: a, ...(p.parts ? p.parts(t) : null), w: p.wide ? p.wide(t) : undefined, miss: p.miss }; });
    world.people = spot.concat((o.strangers ? o.strangers(t) : []).map((q) => ({ id: null, d: Math.hypot(q.x, q.z), yaw: U.wrap360(Math.atan2(q.x, -q.z) / DEG + me.comp), true: Math.atan2(q.x, -q.z) / DEG, ...q })));
    const [dy, dp] = o.dot(t, spot), yaw = U.wrap360(dy + me.comp);
    aim.yaw = yaw; aim.pitch = dp; aim.shot = G.self.lastShot;
    if (now - aim.at >= 0.25) { aim.at = now; expect(G.self, gps ? me.say : 0, yaw, G.players, aim); }
    Vision.calm = o.calm || 0; Vision.update(now, 1, aim); if (asked || world.draws.length !== drawn || i % 15 === 0) { await flush(); drawn = world.draws.length; }      // a turn for what the finder waits for, only when there is something to wait for: a promise for every frame is slow in here
    if (o.dye) o.dye(t, spot);
    const P = G.pose; P.yaw = P.heading = yaw; P.pitch = dp; P.fix = fix(); P.vision = Vision.state; P.seen = Vision.seen; P.box = Vision.box; P.found = Vision.found; P.others = Vision.others; P.look = Vision.look; P.dark = Vision.dark === true; P.blind = Vision.blind === true;
    if (now >= snapAt) { snapAt = now + 0.1; snap(t); }
    if (o.compass === false) P.heading = null;
    const s = G.self; s.ammo[s.weapon] = 30; s.reloadUntil = 0; G.input.fire = !!(o.fire && o.fire(t)); const n0 = sent.length;
    Client.update(1 / 60, now); camera(yaw, dp); Lock.update(1 / 60, now); Client.shown(now);
    const fired = [];
    for (let k = n0; k < sent.length; k++) { const m = sent[k]; if (m.t === 'fire') { const r = { t, who: m.hits.length ? m.hits[0].id : null, late: 0 }; fired.push(r); if (m.n) shots.set(m.n, r); } else if (m.t === 'late' && m.hits.length) { const r = shots.get(m.n); if (r) { r.who = m.hits[0].id; r.late = t - r.t; } } }
    if (o.each) o.each({ t, spot: world.people, yaw, pitch: dp, fired, plate: plate(), first }); first = false; sent.length = 0;
  }
}
/** What hangs in the picture over a real opponent (actors.js stepActor, drawPlateFor): the lock's plate, with a name or without. */
export function plate() {
  if (Lock.id === null || Lock.k < 0.3 || Lock.out !== null) return null; const p = G.players.get(Lock.id); if (!p || p.alive === false) return null;
  return { id: Lock.id, name: !Lock.vague, yaw: U.wrap360(Math.atan2(Lock.body.x - G.self.x, -(Lock.body.z - G.self.z)) / DEG), dist: Lock.dist, foe: p.foe };
}
/** Is the dot on this person's body? (the truth; margin in degrees) */
export const onBody = (q, yaw, pitch, more = 0) => { const a = Math.abs(U.angDiff(q.yaw, yaw)) * DEG, half = (q.w || 0.5) / 2 / q.d + more * DEG, up = Math.tan(pitch * DEG), foot = -1.47 / q.d, top = 0.23 / q.d, lo = foot + (top - foot) * (q.low || 0), hi = foot + (top - foot) * (q.high ?? 1); return a <= half && up >= lo && up <= hi && !q.hidden; };
export const inPicture = (q, yaw) => Math.abs(U.angDiff(q.yaw, yaw)) < 33;
export const inSquare = (q, yaw) => Math.abs(U.angDiff(q.yaw, yaw)) < Math.atan(H / W * TAN) / DEG;
export const gauss = (r) => Math.sqrt(-2 * Math.log(1 - r())) * Math.cos(2 * Math.PI * r());
export const med = (a, q = 0.5) => { const s = a.slice().sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : NaN; };
/** A phone held in a hand: trembles by about a third of a degree round where it is meant to point. */
export function hand(r) { let x = 0, y = 0; return () => { x += (r() - 0.5) * 0.25 - x * 0.06; y += (r() - 0.5) * 0.25 - y * 0.06; return [x, y]; }; }

/* ---------- clothes ---------- */
const { Cloth } = await get('client/dress.js'), NUM = 11, ODD = [2.2, 1.6, 1.6, 0.8, 1.3, 2.3, 1.5, 1.5, 0.75, 1.5, 2.4], LOOK = 0.25, LIGHT = (r) => 0.28 * Math.exp(0.7 * gauss(r));      // how much people differ, one person from look to look, and from light to light: mostly little, now and then a lot
export { Cloth };
/** What somebody wears: eleven numbers, and how they move in each of four lights (sun and shade of a place). */
export const clothes = (r) => ({ mid: ODD.map((s) => gauss(r) * s), lights: [0, 1, 2, 3].map(() => { const k = LIGHT(r); return ODD.map(() => gauss(r) * k); }) });
/** The numbers one look gives. light: 0 to 3. */
export const lookAt = (c, light, r) => c.mid.map((v, i) => v + c.lights[light][i] + gauss(r) * LOOK);
/** From here on a look at somebody reads what they wear: p.wear (clothes), p.sun (s: when their light changes), or nothing at all (on: false, as it was before the clothes counted). */
export function read(r, on = true) {
  Cloth.look = function (id, f, legs, now) {
    const o = on && Vision.others.find((q) => q.id === id), q = o && world.people.reduce((a, b) => (Math.abs(U.angDiff(b.yaw, o.yaw)) < Math.abs(U.angDiff(a.yaw, o.yaw)) ? b : a)), c = q && (q.p ? q.p.wear : q.wear); if (!c) return null;
    return Object.getPrototypeOf(Cloth).look.call(Cloth, id, Float64Array.from(lookAt(c, Math.floor((now + (q.p ? q.p.sun : 0)) / 7) % 4, r)), legs, now);
  };
}
/** Everybody gets dressed. call: a roll call was held, each of them seen once in one light. */
export function dressed(folk, r, call) { Cloth.clear(); for (const p of folk) { p.wear = clothes(r); p.sun = r() * 20; if (call) Cloth.named(p.id, [lookAt(p.wear, 0, r).map((v) => Math.round(v * 10))], world.t); } return folk; }

/** Friends stand or walk about me and turn to a new target every 2 to 4 s, me as often as anybody else. */
export function party(r, n, { space = 'yard', mates = 0, team = false } = {}) {
  const far = { room: [2, 5], yard: [3, 12], field: [6, 30] }[space], place = [], ways = [], err = () => gauss(r) * 6 / 1.51;
  return Array.from({ length: n }, (_, i) => {
    let a0 = 0, d0 = 0; for (let k = 0; k < 50; k++) { a0 = r() * 360; d0 = far[0] + r() * (far[1] - far[0]); if (!place.some((a) => Math.abs(U.angDiff(a, a0)) < 14)) break; } place.push(a0);
    const v = r() * 1.2, w = r() * 6, goals = Array.from({ length: 30 }, () => r()), gap = 2 + r() * 2; ways[i] = (t) => [Math.sin(a0 * DEG) * d0 + v * Math.sin(t * 0.8 + w), -Math.cos(a0 * DEG) * d0 + v * Math.cos(t * 0.7 + w)];
    return { id: 'b' + i, team: team ? (i < mates ? 1 : 2) : 0, say: 6, off: [err(), err()], comp: gauss(r) * 15, at: ways[i],
      face: (t) => { const k = Math.floor(t / gap), m = Math.floor(goals[k % 30] * n), me = ways[i](t), to = m === i || m >= n ? [0, 0] : ways[m](t); return Math.atan2(to[0] - me[0], -(to[1] - me[1])) / DEG + 6 * Math.sin(t * 3 + w); } };
  });
}
const under = (yaw) => world.people.reduce((a, b) => (Math.abs(U.angDiff(b.yaw, yaw)) < Math.abs(U.angDiff(a.yaw, yaw)) ? b : a)).id;
/** What stands over whoever is under my dot, and who gets the shots, over N matches. make(r, k) -> what match() takes, and call, on (read), phases [[name, from, to]], goal(t, people) -> whom I look at (left out: from one to the next, 2.5 s each). -> for each phase
 *  { right, wrong: of 100 moments the name is theirs, another's (also when my dot has just left that other one, and the name still hangs over him); lies: the name hangs over somebody it does not belong to; hits, astray: of 100 shots they go to them, to somebody else; on: moments }. */
export async function tally(N, secs, make) {
  let out = null, names = null;
  for (let k = 0; k < N; k++) {
    const r = U.makeRng(k * 31 + 5), r2 = U.makeRng(k + 400), h = hand(r), o = make(r, k), n = o.folk.length, phases = o.phases || [['', 0, secs]], shots = []; let goal = 0, at = 0, now = null; names = phases; if (!out) out = phases.map(() => ({ on: 0, right: 0, wrong: 0, lies: 0, shots: 0, hits: 0, astray: 0 }));
    dressed(o.folk, r2, o.call); read(r2, o.on !== false); const who = (t) => (o.goal ? o.goal(t, world.people) : world.people[goal]);
    await match({ seed: k + 1, ms: 100, ...o, fire: o.fire || (() => true), dot: (t) => { if (!o.goal && t - at > 2.5) { at = t; goal = (goal + 1 + Math.floor(r() * (n - 1))) % n; } const [x, y] = h(), q = who(t); now = now === null ? q.true : now + U.angDiff(q.true, now) * 0.14; return [now + x, Math.atan(-0.3 / q.d) / DEG + y]; },
      each: ({ t, yaw, pitch, plate, fired }) => { const i = phases.findIndex((p) => t >= p[1] && t < p[2]), a = out[i], q = who(t); if (!a || !onBody(q, yaw, pitch)) return; a.on++; if (plate && plate.name) { if (plate.id === q.id) a.right++; else a.wrong++; if (under(plate.yaw) !== plate.id) a.lies++; } for (const s of fired) shots.push([a, s, q.id]); } }, secs);
    for (const [a, s, id] of shots) { a.shots++; if (s.who && s.who === id) a.hits++; else if (s.who) a.astray++; }
  }
  delete Cloth.look; Cloth.clear(); const pc = (a, n) => Math.round(1000 * a / Math.max(1, n)) / 10;
  return out.map((a, i) => ({ name: names[i][0], on: a.on, right: pc(a.right, a.on), wrong: pc(a.wrong, a.on), lies: pc(a.lies, a.on), hits: pc(a.hits, a.shots), astray: pc(a.astray, a.shots) }));
}
/** Somebody at this angle (degrees from where I look first) and distance; and a phone that is wrong by m metres. */
export const spotAt = (a, d) => () => [Math.sin(a * DEG) * d, -Math.cos(a * DEG) * d], off = (r, m) => [gauss(r) * m / 1.51, gauss(r) * m / 1.51], one = (id, o) => ({ id, team: 2, say: 6, off: [0, 0], comp: 0, ...o });
