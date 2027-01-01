// The photo set: the same pictures of the built game on every run, to judge how real it looks and to compare two builds.
//   node tools/realset.cjs <tag> [--dir <tree with dist>] [--only name,name | --half 1|2] [--tier high|phone|low] [--hud 1] [--jobs 1|2] [--place 0] [--draws n] [--list 1]
// -> shots/set/<tag>-<tier>-<name>.png at 844x390, two dots a pixel. Two of them (cropman, cropgun) are cut out at 100 %.
//
//   bright room   room3 (whole soldier at 3 m), cropman, three (3, 4.6 and 7.5 m), room16 (at 1.6 m, against the window),
//                 gunhip (the weapon at the hip, nobody in the picture), cropgun, sights, shot (the frame of a shot),
//                 hip (a man 5 m away before the bright window), hit (the frame of a hit high on his left arm),
//                 hitleg (that of a hit in the leg, just above the knee), long (a sniper weapon at the hip)
//                 kick0, kick1 (the phone held still: before a Scatter shot and 30 ms after it; the man stands beside the blast and is not hit)
//   sofa          behind a real sofa, with the real cover on
//   marks, marks9 the same room: three rounds into the real wall 3.5 m away and one into the floor, 2 s after the last round and 9 s after that
//   yard6, yard15, yardhit   outside on grass at 6 and 15 m, and the frame of a hit at 15 m
//   yardsun       the man of yard6 with free ground north of him, where the sun of the picture throws his shadow
//   dim, dimsights, dimhip, dimshot   a warm room by lamp and fire; dimshot is dimhip one frame later, at a shot
//   night         a street with lamps, as dark as a phone sees it     boss   a boss in a garden
//   train6, train20, trainlook, trainhit   the training yard, and the frame of a hit at 20 m
//
// The men stand on free floor: nothing real that is nearer than a man lies behind his outline (a photo has no cover but in the sofa's room).
// Who stands where is fixed: the bots b1, b2, b3 in the order of `men`, each in the uniform and kit of his id, with the sway and the step of
// his place; and what a photo draws by chance starts from the same number at every photo. So two builds show the same men in the same clothes
// in the same stance (--draws n proves it: n numbers are taken from the page's chance before anything starts, and the photos stay as they were).
// A staged hit lands where the dot is: the rifle's spread at the hip is taken out (steady below). Should a round miss the part of the body
// the photo is about, it is fired again; the report says where it landed (`shot`: rounds, zone, at, man) and what the rounds of `fire` met.
// The photo of a hit is the frame in which the hit is first drawn. The host counts a round at its next step (15 a second), so that is one to
// four frames after the round left; the report says how many (`shot.frames`) and what the host counted (`shot.counted`: zone and points).
// The yard has a made-up day and place that put the sun where the picture has it (YARD below). The game gets them the way a hosted match in a
// yard has them: the clock of the page (Date.now), and a position the player has allowed (G.pose.fix, as good as 17 m; the compass vouches:
// G.pose.heading). Nothing reads them for the light today. --place 0 leaves the position out, as in solo practice: the photos are then the same
// to the eye (the own weapon differs by 1 of 255 here and there, the edge of the man at 15 m by less than a dot).
// The report says for every yard photo where the sun of that clock and place stands (sunOfClock), where the picture has it (sunOfPicture) and,
// for every photo of a real place, where the game takes its main light from (sunDrawn): degrees from north, clockwise, and degrees high.
// Every picture is the same again because nothing in the page knows the real time: clocks, timers and frames are ours and go
// on only when told (clock below), chance is seeded, and what loads at its own pace (weapon files, camera) is waited for while
// the clock stands. The photos of one scene are always walked through in the same order, also those --only leaves out before the
// last one asked for: only the drawing is spared. The camera is a true all-round photograph, cut out as a phone at that angle
// would see it. Before the first photo the phone turns once round, so the game can learn the light of the place as it does in a hand
// (not in the sofa's room: there it only looks at the floor, as in the 3-2-1).
// Tiers: high  = quality 2, full sharpness, a strong chip (that is how a recent iPhone starts)
//        phone = quality 1 at 0.74 of that sharpness: the step of the ladder an ordinary iPhone or Android plays at
//        low   = quality 0 at half the sharpness: the bottom of the ladder
// PT_COST=120 adds what one frame of each photo costs (`cost`: the fastest, the middle and more of 120 frames, in ms). For numbers to compare
// take --jobs 1, base and own build in turn, three turns each, and keep the fastest (`cost.min`).
// The rooms living and yard are those of tools/realroom.cjs. The other four are CC0 photographs from polyhaven.com, fetched once
// into .tmp/panos (or PT_PANOS). They are for looking only: no part of the game, never committed.
// Photos of one scene (one line of SCENES) cost one start: ask for them together. Two scenes run at a time, each in a browser of its own
// (--jobs 1: one after the other). --half 1 and --half 2 took 115 and 85 s with other tests beside them (load 7 to 9 on 4 cores).
// Two runs with the same arguments give the same dots. Compare only such runs: another --only list can change a later photo of a scene by a
// hair (train20: 33 dots, by at most 2 of 255), and the photos of a PT_COST run are not for looking at (the 120 frames of one photo move the next).
const path = require('path'), fs = require('fs'), { execFileSync } = require('child_process');
const { chromium } = require('playwright');
const ROOT = path.join(__dirname, '..'), argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; };
const TAG = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'set', TIER = opt('tier', 'high'), HUD = opt('hud', '0') === '1', DIR = path.resolve(opt('dir', ROOT)), OUT = path.join(ROOT, 'shots', 'set');
const JOBS = opt('jobs', '2') === '1' ? 1 : 2, PLACE = opt('place', '1') !== '0', DRAWS = Math.max(0, +opt('draws', '0') | 0);
const W = 844, H = 390, TIERS = { high: { q: 2, ratio: 2 }, phone: { q: 1, ratio: 1.48 }, low: { q: 0, ratio: 1 } };

// ---- the places
const PANOS = { reading: 'reading_room', fireplace: 'fireplace', street: 'cobblestone_street_night', garden: 'studio_garden' };
/** One folder with every room, in the form tools/realroom.cjs reads: <room>/<point>.jpg, .json, .f32. */
function rooms() {
  const mine = path.join(ROOT, '.tmp', 'realset'), given = process.env.PT_ROOMS || path.join(ROOT, '.tmp', 'rooms');
  const link = (from, to) => { try { fs.unlinkSync(to); } catch (e) { /* new */ } fs.symlinkSync(from, to); };
  const store = [process.env.PT_PANOS, path.join(ROOT, '.tmp', 'panos')].filter(Boolean);
  for (const [room, name] of Object.entries(PANOS)) {
    const dir = path.join(mine, room); fs.mkdirSync(dir, { recursive: true });
    let file = store.map((d) => path.join(d, name + '.jpg')).find((f) => fs.existsSync(f));
    if (!file) {
      const d = store[0]; fs.mkdirSync(d, { recursive: true }); file = path.join(d, name + '.jpg');
      execFileSync('curl', ['-fsSL', '--retry', '3', '-o', file + '.part', `https://dl.polyhaven.org/file/ph-assets/HDRIs/extra/Tonemapped%20JPG/${name}.jpg`]); fs.renameSync(file + '.part', file);
    }
    link(fs.realpathSync(file), path.join(dir, 'A.jpg'));
    // nobody asks these for distances: a floor and a round wall five metres off are enough
    const w = 64, h = 32, r = new Float32Array(w * h); for (let j = 0; j < h; j++) { const p = (90 - (j + 0.5) / h * 180) * Math.PI / 180; r.fill(Math.min(5 / Math.cos(p), p < 0 ? 1.62 / -Math.sin(p) : Infinity), j * w, (j + 1) * w); }
    fs.writeFileSync(path.join(dir, 'A.f32'), Buffer.from(r.buffer)); fs.writeFileSync(path.join(dir, 'A.json'), JSON.stringify({ scene: room, point: 'A', x: 0, y: 0, eye: 1.62, low: -90, high: 90, w, h }));
  }
  for (const room of ['living', 'yard']) if (fs.existsSync(path.join(given, room))) link(fs.realpathSync(path.join(given, room)), path.join(mine, room));
  return mine;
}

// ---- the photos. look: yaw and pitch of the phone; men: [yaw, metres, turned from facing me], the others stand far behind; gun, ads; crop: x, y, w, h of a part at 100 %
// shot: true = the frame after a round; 'body' | 'legs' = after a round that hit a man there (fired again until one does); after: ms between the round and the photo (one frame if not given)
// on: true = goes on from the photo before it at once: the same weapon, look and men, no time to settle;  fire: [[yaw, pitch], ...] rounds put there before the photo;  rest: ms waited before it
// when, place: the made-up day and place of a scene (UTC; latitude, longitude, metres the fix is good to)
/** The yard is a rendered place and its sun is known: the lamp of the scene stands 177.3 degrees from north (clockwise) and 43.4 degrees high; the edge of the house's shadow on
 *  the paving says 176 and 43.7. 50.6 N 10.0 E on 12 Sep 2026 at 11:08:30 UTC has the sun there: 177.3 and 43.4. The clock starts so that the photos are taken about then. */
const YARD = { sun: [177.3, 43.4], when: '2026-09-12T11:04:20Z', place: [50.6, 10.0, 17] };
const SCENES = [
  { id: 'sofa', room: 'living', cover: true, photos: [
    { name: 'sofa', look: [-25, -7], men: [[-27, 4.25, 20]] },
    { name: 'marks', look: [-113, -14], men: [], fire: [[-110, -9], [-113, -6], [-107, -2], [-121.5, -27]], rest: 1000 },
    { name: 'marks9', on: true, rest: 9000 },
  ] },
  { id: 'bright', room: 'reading', photos: [
    { name: 'room3', look: [-123, -12.5], men: [[-132, 3.1, 25]] },
    { name: 'cropman', same: 'room3', crop: [110, 0, 422, 390] },
    { name: 'three', look: [-125, -8], men: [[-130, 3, 25], [-140, 4.6, -30], [-144.5, 7.5, 10]] },
    { name: 'room16', look: [28, -5], men: [[22, 1.6, -20]] },
  ] },
  { id: 'yard', room: 'yard', when: YARD.when, place: YARD.place, sun: YARD.sun, photos: [
    { name: 'yard6', look: [-75, -6], men: [[-82, 6, 25]] },
    { name: 'yard15', look: [-77, -4], men: [[-80, 15, -20]] },
    { name: 'yardhit', look: [-80, -1.5], men: [[-80, 15, -20]], shot: 'body' },
    { name: 'yardsun', look: [-62, -8], men: [[-82, 6, 25]] },      // a shadow that falls the way the picture's sun throws it lies whole on the ground here, left of the weapon (in yard6 and yard15 its upper half goes behind the hand)
  ] },
  { id: 'night', room: 'street', light: 0.4, grain: 9, fps: 20, wet: 10, photos: [{ name: 'night', look: [-11, -7], men: [[-18, 5, 20]] }] },
  { id: 'arms', room: 'reading', photos: [
    // gunhip, sights and shot look where the set before looked at hip, sights and shot, in that order: the game learns the light of a place from what the
    // camera has seen, so only the same looks give the same light on the weapon (the pale deck under the sight shows after these looks and not after others)
    { name: 'gunhip', look: [30, -6], men: [] },
    { name: 'cropgun', same: 'gunhip', crop: [422, 195, 422, 195] },
    { name: 'sights', look: [27, -5], men: [[27, 3, 20]], ads: true },      // he stands on the free floor 2 m before the armchair
    { name: 'shot', look: [27, -5], men: [[13, 3.6, 20]], shot: true },
    { name: 'hip', look: [39, -6], men: [[33, 5, 20]] },      // between armchair and sofa; his head before the glass of the middle leaf
    { name: 'hit', look: [35.7, -4.5], men: [[33, 5, 20]], shot: 'body' },      // 0.24 m beside his middle, as in the set before: the chest itself stays clear of the place that was hit
    { name: 'hitleg', look: [34, -12.5], men: [[33, 5, 20]], shot: 'legs' },
    { name: 'long', look: [39, -6], men: [[33, 5, 20]], gun: 'longshot' },
  ] },
  { id: 'dim', room: 'fireplace', light: 0.7, grain: 5, fps: 20, wet: 10, photos: [
    { name: 'dim', look: [-33, -13], men: [[-42, 2.7, 20]] },
    { name: 'dimsights', look: [-42, -9], men: [[-42, 2.7, 20]], ads: true },
    { name: 'dimhip', look: [-33, -13], men: [[-42, 2.7, 20]] },
    { name: 'dimshot', on: true, shot: true },
  ] },
  { id: 'boss', room: 'garden', boss: true, photos: [{ name: 'boss', look: [3, -2], men: [[-4, 6.5, 10]] }] },
  { id: 'train', world: 'sim', photos: [
    { name: 'train6', look: [6, -6], men: [[0, 6, 25]] },
    { name: 'train20', look: [3, -3], men: [[1, 20, -20]] },
    { name: 'trainlook', look: [-60, 2], men: [] },
    { name: 'trainhit', look: [1, -1.1], men: [[1, 20, -20]], shot: 'body' },
  ] },
  { id: 'kick', room: 'reading', photos: [
    { name: 'kick0', look: [-115, -12.5], men: [[-132, 3.1, 25]], gun: 'scatter' },
    { name: 'kick1', on: true, shot: true, after: 30 },
  ] },
];
/** Where the sun stands (the sums of NOAA's solar calculator, no bending of the light by the air): [degrees from north, clockwise; degrees above the horizon]. */
function sunAt(lat, lon, ms) {
  const D = Math.PI / 180, T = (ms / 86400000 + 2440587.5 - 2451545) / 36525, L0 = (280.46646 + T * (36000.76983 + T * 0.0003032)) % 360, M = 357.52911 + T * (35999.05029 - 0.0001537 * T), e = 0.016708634 - T * (0.000042037 + 0.0000001267 * T);
  const C = Math.sin(M * D) * (1.914602 - T * (0.004817 + 0.000014 * T)) + Math.sin(2 * M * D) * (0.019993 - 0.000101 * T) + Math.sin(3 * M * D) * 0.000289, om = 125.04 - 1934.136 * T, lam = L0 + C - 0.00569 - 0.00478 * Math.sin(om * D);
  const eps = 23 + (26 + (21.448 - T * (46.815 + T * (0.00059 - T * 0.001813))) / 60) / 60 + 0.00256 * Math.cos(om * D), dec = Math.asin(Math.sin(eps * D) * Math.sin(lam * D)), y = Math.tan(eps * D / 2) ** 2;
  const eot = 4 / D * (y * Math.sin(2 * L0 * D) - 2 * e * Math.sin(M * D) + 4 * e * y * Math.sin(M * D) * Math.cos(2 * L0 * D) - 0.5 * y * y * Math.sin(4 * L0 * D) - 1.25 * e * e * Math.sin(2 * M * D));
  const ha = ((((ms / 60000) % 1440 + 1440 + eot + 4 * lon) % 1440) / 4 - 180) * D, el = Math.asin(Math.sin(lat * D) * Math.sin(dec) + Math.cos(lat * D) * Math.cos(dec) * Math.cos(ha));
  return [+((Math.atan2(-Math.sin(ha), Math.tan(dec) * Math.cos(lat * D) - Math.sin(lat * D) * Math.cos(ha)) / D + 360) % 360).toFixed(2), +(el / D).toFixed(2)];
}
const namesOf = (list) => list.flatMap((s) => s.photos.map((p) => p.name)), NAMES = namesOf(SCENES), FIRST = ['sofa', 'bright', 'yard', 'night', 'kick'], HALF = { 1: namesOf(SCENES.filter((s) => FIRST.includes(s.id))), 2: namesOf(SCENES.filter((s) => !FIRST.includes(s.id))) };

/** Before anything of the page runs: time, timers, frames and chance are ours. __clock.step(ms) goes that far on and draws one frame. */
function clock(o) {
  const later = window.setTimeout.bind(window), D0 = Date, base = o.base || D0.UTC(2026, 5, 1, 10), timers = new Map(), chan = new MessageChannel(), asks = []; let frames = [], films = [], ids = 0, seed = 1, n = 0, filmAt = 0;
  // C.fresh: the page hears of a camera picture when there is a new one, as a browser tells it (tools/irlset.cjs); else at every frame
  const C = window.__clock = { t: 1000, bad: [], hold: null, skip: true, dry: false, busy: 0, fresh: false, later };
  const call = (f, a) => { try { f(...a); } catch (e) { C.bad.push(String(e && e.stack || e).slice(0, 300)); } };
  // whoever measures inside one frame how long something takes sees time go by with every look at the clock, not with the speed of this machine
  let looks = 0; performance.now = () => C.t + Math.max(0, ++looks - 3000) * 0.01;
  Object.defineProperty(Event.prototype, 'timeStamp', { get: () => C.t, configurable: true });
  window.Date = class extends D0 { constructor(...a) { if (a.length) super(...a); else super(base + C.t); } static now() { return base + C.t; } };
  C.seed = (s) => { seed = s; }; Math.random = () => { seed = seed * 16807 % 2147483647; return (seed - 1) / 2147483646; };
  const timer = (every) => (f, ms, ...a) => { const w = Math.max(every ? 1 : 0, +ms || 0); timers.set(++ids, { f, a, at: C.t + w, every: every ? w : 0 }); return ids; }, stop = (id) => { timers.delete(id); };
  window.setTimeout = timer(false); window.setInterval = timer(true); window.clearTimeout = window.clearInterval = stop; window.requestIdleCallback = (f) => window.setTimeout(() => f({ didTimeout: false, timeRemaining: () => 10 }), 1);
  window.requestAnimationFrame = (f) => { frames.push([++ids, f]); return ids; }; window.cancelAnimationFrame = (id) => { frames = frames.filter((q) => q[0] !== id); };
  HTMLVideoElement.prototype.requestVideoFrameCallback = function (f) { films.push([++ids, (t) => f(t, { mediaTime: t / 1000, presentedFrames: ++n, expectedDisplayTime: t, presentationTime: t, width: this.videoWidth, height: this.videoHeight })]); return ids; };
  HTMLVideoElement.prototype.cancelVideoFrameCallback = (id) => { films = films.filter((q) => q[0] !== id); };
  // whoever reads the camera's picture gets the one of this very moment, not the one the browser's video has got round to
  // (C.dry: nobody sees this frame, so the camera gives two pictures a second, a fresh one to whoever asks, and the night picture rests)
  const pic = (s) => { const r = window.__room; if (!(s instanceof HTMLVideoElement && s.srcObject && r && r.canvas)) return s; if (C.dry && r.drawnAt !== C.t && r.redraw) { r.drawnAt = C.t; r.redraw(); } return r.canvas; };
  for (const [k, m] of [[CanvasRenderingContext2D, 'drawImage'], [WebGLRenderingContext, 'texImage2D'], [WebGLRenderingContext, 'texSubImage2D'], [WebGL2RenderingContext, 'texImage2D'], [WebGL2RenderingContext, 'texSubImage2D']]) { const real = k.prototype[m]; k.prototype[m] = function (...a) { return real.apply(this, a.map(pic)); }; }
  { const real = window.createImageBitmap; window.createImageBitmap = (s, ...a) => real.call(window, pic(s), ...a); }
  for (const k of [WebGLRenderingContext, WebGL2RenderingContext]) { const real = k.prototype.getParameter; k.prototype.getParameter = function (p) { return p === 37446 ? 'Apple GPU' : p === 37445 ? 'Apple Inc.' : real.call(this, p); }; }
  // asked whether a shader is done, a browser answers only once the page rests: with a clock that stands the game would ask for ever. Without this it takes one after the other
  for (const k of [WebGLRenderingContext, WebGL2RenderingContext]) { const real = k.prototype.getExtension; k.prototype.getExtension = function (n) { return n === 'KHR_parallel_shader_compile' ? null : real.call(this, n); }; }
  { const k = WebGL2RenderingContext.prototype, real = k.drawArrays; k.drawArrays = function (...a) { if (!(C.dry && this.canvas && this.canvas.id === 'night')) real.apply(this, a); }; }
  window.AudioContext = window.webkitAudioContext = window.OfflineAudioContext = window.webkitOfflineAudioContext = undefined;      // no sound in a photo, and it is heavy to make
  /** The renderer, as soon as there is one: its sharpness is fixed, and while C.skip nothing is drawn on the glass. */
  function own() {
    const R = window.__pt && window.__pt.ctx && window.__pt.ctx.R; if (!R || C.R) return; C.R = R; const r = R.renderer, draw = r.render.bind(r), ratio = r.setPixelRatio.bind(r);
    r.render = (s, c) => { if (!C.skip || r.getRenderTarget()) draw(s, c); }; r.setPixelRatio = () => ratio(o.ratio); r.setPixelRatio(); window.dispatchEvent(new Event('resize'));
  }
  C.step = (ms) => {
    looks = 0; own(); if (C.hold) call(C.hold, []); const to = C.t + ms;
    for (let i = 0; i < 20000; i++) { let id = 0, a = null; for (const [k, q] of timers) if (q.at <= to && (!a || q.at < a.at)) { a = q; id = k; } if (!a) break; C.t = Math.max(C.t, a.at); if (a.every) a.at = Math.max(a.at, C.t) + a.every; else timers.delete(id); call(a.f, a.a); }
    C.t = to; const got = window.__room ? window.__room.frames : 0, film = C.dry ? C.t - filmAt >= 500 : !C.fresh || got !== C.got, now = film ? films.concat(frames) : frames; frames = []; if (film) { films = []; filmAt = C.t; C.got = got; if (C.dry && window.__room && window.__room.redraw) window.__room.redraw(); } for (const q of now) call(q[1], [C.t]);
  };
  chan.port1.onmessage = () => { const f = asks.shift(); if (f) f(); };
  const rest = (ms) => new Promise((ok) => { if (ms) later(ok, ms); else { asks.push(ok); chan.port2.postMessage(0); } });
  /** n frames of ms each; what was asked of the outside (busy) is answered before the next one. */
  C.run = async (k, ms, real) => { for (let i = 0; i < k; i++) { C.step(ms); await rest(real || 0); while (C.busy > 0) await rest(2); } return C.t; };
  /** From here on every run is alike: the same time, all regular timers in step, the same chance. */
  C.align = (t) => { const d = t - C.t; C.t = t; for (const q of timers.values()) q.at = q.every ? t + q.every : q.at + d; C.seed(20260); };
  /** Turn the phone there at no more than 70 degrees a second. */
  C.glide = async (yaw, pitch, ms = 50) => { const P = window.__phone, a = [P.yaw, P.pitch], k = Math.max(1, Math.ceil(Math.max(Math.abs(yaw - a[0]), Math.abs(pitch - a[1])) / 70 * 1000 / ms)); for (let i = 1; i <= k; i++) { const u = i / k; P.look(a[0] + (yaw - a[0]) * u, a[1] + (pitch - a[1]) * u, 0); await C.run(1, ms); } };
  /** Draw on the glass, the same moment again and again, and give the browser the time to show it (the camera's picture too). */
  C.photo = async () => { const room = window.__room; C.skip = false; for (let i = 0; i < 2; i++) { C.step(0); await rest(0); } C.skip = true; if (room && room.redraw) for (let i = 0; i < 3; i++) { room.redraw(); await rest(70); } await rest(200); return true; };
}
/** After fakeRoom: its camera picture can be drawn once more without the clock going on. */
function redraw() { const real = window.setInterval; window.setInterval = (f, ms) => { if (f.name !== 'draw' || !window.__room) return real(f, ms); window.__room.redraw = f; return real(() => { if (!window.__clock.dry) f(); }, ms); }; }

/** In the page, before anything of the game: the rifle of the photos puts its first round where the dot is. The game keeps its own frozen copy of a weapon's numbers
 *  (core/const.js gunAt), so the spread at the hip is taken out as that copy is made. Nothing else of the weapon changes; a held trigger still walks and blooms.
 *  draws: so many numbers are taken from the page's random numbers first (--draws, the proof that the men of a photo do not hang on them). */
function steady(draws) {
  const freeze = Object.freeze; window.__steady = 0; for (let i = 0; i < draws; i++) Math.random();
  Object.freeze = function (o) { if (o && o.id === 'pulse' && 'mk' in o && o.spreadHip > 0) { o.spreadHip = 0; window.__steady++; } return freeze.call(Object, o); };
}
/** In the page, once the match runs: soldiers stand where the photo needs them and do nothing. men: [yaw of the phone, metres, turned from facing me].
 *  Bots are taken in the order of their ids (the boss first), and each gets the sway and the step of his place: what he wears comes from his id (Actors, kinOf). */
function stage() {
  const pt = window.__pt, G = pt.G, M = pt.mods, HH = M.Host.H, D = Math.PI / 180, C = window.__clock, SWAY = [0.5, 0.25, 0.75, 0.125], num = (id) => +String(id).replace(/\D/g, '') || 0; M.Bots.tick = () => {}; window.__men = []; window.__staged = [];
  C.hold = () => {
    const me = [...HH.players.values()].find((p) => !p.bot); if (!me) return; me.hp = me.hpMax || 100; HH.ents.drops.length = 0;
    const off = G.world === 'ar' ? G.pose.yaw - window.__phone.yaw : G.self.yaw - window.__phone.yaw, boss = G.ents.wave && G.ents.wave.boss;
    const A = M.Actors.debug && M.Actors.debug(), seen = window.__staged; seen.length = 0;
    [...HH.players.values()].filter((p) => p.bot && p.alive && !p.perk).sort((a, b) => (b.id === boss) - (a.id === boss) || num(a.id) - num(b.id)).forEach((p, i) => {
      const a = A && A.byId ? A.byId.get(p.id) : null; if (a) { a.seed = SWAY[i % 4]; if (!a.staged) { a.staged = true; a.phase = SWAY[(i + 1) % 4]; } } if (window.__men[i]) seen.push([p.id, a && a.look ? a.look.id || 'boss' : '', window.__men[i][1], +p.x.toFixed(2), +p.z.toFixed(2)]);
      const m = window.__men[i], b = m ? (m[0] + (window.__offFixed !== undefined ? window.__offFixed : off)) * D : (window.__phone.yaw + 180 + 20 * i) * D, d = m ? m[1] : 18; p.hp = p.hpMax || 100;
      p.x = me.x + Math.sin(b) * d; p.z = me.z - Math.cos(b) * d; p.yaw = ((b / D + 180 + (m ? m[2] : 0)) % 360 + 360) % 360; p.pitch = 0; p.hist.length = 0; p.posAt = HH.now;
    });
  };
}

async function scene(browser, url, S, want, report) {
  const { newPage, sleep } = require('./browser.cjs'), { fakePhone, helpers } = require('./artest.cjs'), T = TIERS[TIER], world = S.world || 'ar', t0 = Date.now();
  const p = await newPage(browser, { w: W, h: H, touch: true, scale: 2 }), page = p.page, note = (t) => report.notes.push(`${S.id}: ${t}`); page.setDefaultTimeout(60000);
  const say = (t) => { if (process.env.SAY) console.error(S.id, ((Date.now() - t0) / 1000).toFixed(1), t); };
  const run = (n, ms, real) => page.evaluate(([n, ms, real]) => window.__clock.run(n, ms, real), [n, ms, real || 0]);
  /** Let the page work while the clock (almost) stands, until f is true. */
  const until = async (f, a, what, ms = 0.01, max = 40000) => { const from = Date.now(); while (!(await page.evaluate(f, a))) { if (Date.now() - from > max) { note('waited in vain: ' + what); return false; } await run(2, ms, 15); } return true; };
  const place = PLACE && S.place ? S.place : null; await page.addInitScript(clock, { ratio: T.ratio, base: S.when ? Date.parse(S.when) : 0 }); await page.addInitScript(redraw); await page.addInitScript(steady, DRAWS);
  if (world === 'ar') { const { putRoom } = require('./realroom.cjs'); p.room = await putRoom(page, { room: S.room, point: 'A', fps: S.fps || 4, size: [1920, 1080], light: S.light, grain: S.grain, abs: true, gps: !!place, lat: place ? place[0] : undefined, lon: place ? place[1] : undefined, acc: place ? place[2] : undefined }); } else await page.addInitScript(fakePhone, { abs: true, gps: false, hold: 90 });
  if (DIR !== ROOT) await page.route(/\/dist\//, (r) => { const f = path.join(DIR, 'dist', decodeURIComponent(new URL(r.request().url()).pathname).split('/dist/')[1]); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); });
  const cdp = await p.ctx.newCDPSession(page); await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: 2, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await page.goto(`${url}/dist/index.html?test=1&seed=16&q=${T.q}`);
  await until(() => !!(window.__pt && window.__pt.ready) && (!window.__room || window.__room.ready || !!window.__room.error), null, 'the game', 16); await page.evaluate(helpers); say('page up');
  // the rifle of the photos puts its round where the dot is, and every round of mine is written down
  await page.evaluate(() => { const pt = window.__pt; window.__shots = []; window.__dmg = []; pt.bus.on('damage', (e) => { if (e && e.mine) window.__dmg.push({ to: e.to, zone: e.zone, amt: e.amt }); }); pt.bus.on('shot', (e) => { if (e && e.mine) window.__shots.push({ kind: e.hit ? e.hit.kind : '', id: e.hit ? e.hit.id : null, zone: e.hit ? e.hit.zone : null, real: !!(e.hit && e.hit.real), soft: !!(e.hit && e.hit.soft), p: e.hit && e.hit.p ? e.hit.p.map((v) => +(+v).toFixed(3)) : null, len: +(+e.len).toFixed(2) }); }); });
  if (!HUD) await page.addStyleTag({ content: '#stage > *:not(canvas):not(video), #hud, #screens, #toasts, .rc-ask { visibility: hidden !important; } #hud *, #screens * { visibility: hidden !important; }' });
  let E = null; if (S.cover) { const { makeEyesIn } = require('./coverscene.cjs'), { truth } = require('./realroom.cjs'); E = await makeEyesIn(truth(S.room, 'A').along); await E.put(page); await page.evaluate(() => { const f = window.__coverDo, C = window.__clock; window.__coverDo = (...a) => { C.busy++; const r = f(...a); r.then(() => { C.busy--; }, () => { C.busy--; }); return r; }; window.__pt.G.cfg.arSafety = true; window.__pt.mods.Room.turnOn(); }); }

  // ---- the match
  const guns = ['pulse', ...S.photos.filter((q) => q.gun).map((q) => q.gun)];
  await page.evaluate(([g, set]) => {
    const pt = window.__pt, pr = pt.G.profile; pr.own = pr.own || {}; for (const q of g) pr.own['b:' + q] = true; pr.slots = [g[0], g[1] || 'volt']; pt.mods.Viewmodel._dbg.keep = g;
    window.__going = false; pt.mods.Flow.practice(set).then(() => { window.__going = true; }, (e) => { window.__going = String(e); }); if (set.mode === 'horde') window.__boss = true;
  }, [guns, S.boss ? { mode: 'horde', world, space: 'room', mins: 10 } : { mode: 'ffa', world, botCount: 3, botLevel: 1, mins: 60, space: 'room' }]);
  if (!(await until((w) => window.__pt.G.phase === 'countdown' && window.__pt.G.world === w && (w === 'sim' || (document.querySelector('video') || {}).videoWidth > 0), world, 'the match', 16))) note(JSON.stringify(await page.evaluate(() => [window.__going, window.__pt.G.phase, window.__pt.G.world])));
  await page.evaluate(() => { window.__clock.dry = true; }); say('match');
  if (!(await page.evaluate(() => { const g = window.__pt.C.gunAt; return !!g && g('pulse', 1).spreadHip === 0; }))) note('the rifle keeps its spread: a staged hit can land beside the dot');
  if (place) { await page.evaluate(() => { window.__pt.mods.Sensors.prep({ gps: true }); }); if (!(await until(() => !!window.__pt.G.pose.fix, null, 'the position', 16, 8000))) note('no position'); }      // as a hosted match in a yard has it: allowed before, never asked by a photo
  if (S.boss) await page.evaluate(() => window.__pt.mods.Host.skipToWave(5));
  if (S.cover) await page.evaluate(() => { const HH = window.__pt.mods.Host.H; window.__clock.hold = () => { if (HH.phase === 'countdown' && window.__pt.mods.Room.state !== 'on') { HH.playAt = HH.now + 3.4; window.__pt.G.clock.countdown = 3.4; } }; window.__pt.mods.Bots.tick = () => {}; });
  const inHand = (g) => { const v = window.__pt.mods.Viewmodel._dbg.probe(); return v.w === g && !!v.real; }, take = (g) => page.evaluate((g) => { const s = window.__pt.G.self; if (s.weapon !== g) { s.slots = [g, s.weapon]; s.ammo[g] = 5; window.__pt.mods.Client.swap(0); } }, g);
  await page.evaluate((c) => { window.__clock.align(60000); if (!c) { const HH = window.__pt.mods.Host.H; HH.playAt = HH.now; } }, !!S.cover);
  if (!S.cover) await until(() => window.__pt.G.phase === 'play', null, 'the start', 50);
  for (const g of [...guns.slice(1), guns[0]]) { if (!S.cover) await take(g); await until(inHand, g, 'the weapon ' + g, S.cover ? 5 : 50); }      // every file is there before the clock counts
  await until(() => window.__pt.mods.Actors.stats().trooper.state !== 'loading', null, 'the soldiers');
  if (world === 'sim') await until(() => { const A = window.__pt.mods.Arena3D, i = A.info ? A.info() : A.stats ? A.stats() : null; return !i || i.state === undefined || i.state === 'ready' || i.state === 'up'; }, null, 'the yard');
  if (S.boss) await until(() => { const w = window.__pt.G.ents.wave, v = w && w.boss != null ? window.__pt.G.players.get(w.boss) : null; return !!v && v.alive && !v.guard; }, null, 'the boss', 50);
  await page.evaluate(() => { window.__clock.align(200000); }); await run(3, 50); say('all there');

  if (S.cover) {                                               // the look at the floor, as a player does it in the 3-2-1
    await page.evaluate(() => window.__clock.glide(-30, -32, 100)); await run(6, 100); await page.evaluate(() => { window.__cover.off = window.__pt.G.pose.turn - window.__phone.yaw; });
    for (let i = 0; i <= 24; i++) { if (i > 5 && await page.evaluate(() => window.__pt.mods.Room.state === 'on')) break; await page.evaluate((i) => window.__clock.glide(5 - 35 * Math.cos(i * 0.6), -31 + 3 * Math.sin(i), 100), i); }
    if (await page.evaluate(() => window.__pt.mods.Room.state) !== 'on') note('the real cover did not come up'); await page.evaluate(() => window.__clock.glide(-25, -7)); for (let i = 0; i < 10 && await page.evaluate(() => window.__pt.G.phase !== 'play'); i++) await run(20, 50);
  }
  await page.evaluate(stage); if (!HUD) await page.evaluate(() => { const A = window.__pt.mods.Actors.debug(); for (const b of [A.over, A.free]) if (b) b.mesh.layers.set(9); });
  const first = S.photos[0].look; if (world === 'ar') { await page.evaluate(async ([y, cover]) => { const C = window.__clock; if (cover) return; await C.glide(y - 360, -4, 100); for (let i = 1; i <= 12; i++) { await C.glide(y - 360 + i * 30, i % 2 ? 8 : -14, 100); await C.run(3, 150); } window.__phone.look(y, -14, 0); await C.run(30, 200); }, [first[0], !!S.cover]); }
  else await page.evaluate(() => { const G = window.__pt.G; window.__offFixed = undefined; window.__pt.mods.Host._place(G.meId, 0, 13, 0); });

  // ---- the photos
  say('light learned');
  const lookAt = (y, pi, n, ms) => page.evaluate(([y, pi, n, ms]) => { window.__phone.look(y, pi, 0); return window.__clock.run(n, ms); }, [y, pi, n, ms]);
  /** One round as soon as the weapon lets it go (the tracer of this very round is drawn); -> what it met, or null when none left the barrel. */
  const round = async () => { let ok = false; for (let i = 0; i < 12 && !ok; i++) ok = await page.evaluate(() => { const x = window.__pt.mods.Fx._debug, me = window.__pt.G.self; if (me && !(me.ammo[me.weapon] > 2)) me.ammo[me.weapon] = 3; window.__shots.length = 0; window.__dmg.length = 0; window.__clock.step(1000 / 60); if (x) x.S.shots = 5039; return window.__pt.mods.Client.fire(); }); return ok ? page.evaluate(() => window.__shots.slice()) : null; };
  /** The round of a photo. zone 'body' | 'legs': again, each time after the weapon has come to rest, until one lands there. -> { rounds, kind, zone, real, at: where it landed in the room, man: [metres to the right of his middle as I see him, metres above the floor] } */
  const shoot = async (q) => {
    const zone = typeof q.shot === 'string' ? q.shot : null; let got = null, n = 0;
    for (; n < 8;) { const r = await round(); if (!r) break; n++; got = r.find((h) => h.kind === 'player' && (!zone || h.zone === zone)) || (zone ? null : r[0]); if (got || !zone) break; await run(30, 1000 / 60); }
    if (!n) { note(q.name + ': no shot'); return { rounds: 0 }; } if (zone && !got) note(q.name + ': no round landed in the ' + zone);
    const man = got && got.kind === 'player' && got.p ? await page.evaluate(([id, p]) => { const pt = window.__pt, v = pt.G.players.get(id), s = pt.G.self; if (!v) return null; const dx = v.rx - s.x, dz = v.rz - s.z, l = Math.hypot(dx, dz) || 1; return [+(((p[0] - v.rx) * -dz + (p[2] - v.rz) * dx) / l).toFixed(3), +p[1].toFixed(3)]; }, [got.id, got.p]) : null;
    // the host hears of the round at its next step (15 a second) and the hit comes back from there, one to four frames later: the photo of a hit is the frame in which it is first drawn
    let frames = 0, hit = null; if (zone && got) { for (; frames < 9; frames++) { hit = await page.evaluate((id) => window.__dmg.find((d) => d.to === id) || null, got.id); if (hit) break; await run(1, 1000 / 60); } if (!hit) note(q.name + ': the host counted no hit'); }
    return { rounds: n, kind: got ? got.kind : '', zone: got ? got.zone : null, real: got ? got.real : false, at: got ? got.p : null, man, ...(zone ? { frames, counted: hit } : {}) };
  };
  for (const q of S.photos) {
    if (!S.photos.slice(S.photos.indexOf(q)).some((k) => want.includes(k.name))) break;
    say(q.name);
    const wanted = want.includes(q.name), f = path.join(OUT, `${TAG}-${TIER}-${q.name}.png`), snap = async (clip) => { await page.screenshot({ path: f, animations: 'disabled', ...(clip ? { clip: { x: clip[0], y: clip[1], width: clip[2], height: clip[3] } } : {}) }); report.shots.push(path.relative(ROOT, f)); };
    if (q.same) { if (wanted) { if (!want.includes(q.same)) await page.evaluate(() => window.__clock.photo()); await snap(q.crop); } continue; }
    const gun = q.on ? S.photos.slice(0, S.photos.indexOf(q)).reverse().find((k) => !k.on && !k.same).gun || 'pulse' : q.gun || 'pulse', fired = [];
    if (!q.on) {
      await page.evaluate((n) => window.__clock.seed(7919 + 104729 * n), S.photos.indexOf(q));      // what a photo draws by chance (sparks, the side a man flinches to) starts from the same number in every build
      if (q.gun) await take(q.gun); else await take('pulse');      // tools/range/walk.cjs hangs its own step on this very line
      await page.evaluate((m) => { window.__men = m; }, q.men); await lookAt(q.look[0], q.look[1], 36, 100);
      if (q.ads) { await page.keyboard.down('Shift'); await run(20, 100); }
      if (!(await page.evaluate(inHand, gun))) note(q.name + ': the real weapon is not in hand');
      for (const at of q.fire || []) { await lookAt(at[0], at[1], 10, 50); const r = await round(); fired.push(r ? r[0] : null); await run(30, 1000 / 60); }      // the phone is turned there, the round goes off, the weapon comes to rest
      if (q.fire) await lookAt(q.look[0], q.look[1], 4, 50);
    }
    if (wanted || q.shot || q.rest) await page.evaluate((w) => { window.__clock.dry = !w; }, wanted);      // a photo nobody asked for is walked through all the same, only not drawn
    if (q.rest) await run(Math.round(q.rest / 50), 50);
    const shot = q.shot ? await shoot(q) : null; if (q.shot && !shot.frames) await run(q.after ? 2 : 1, q.after ? q.after / 2 : 1000 / 60);
    if (!q.shot) { if (!wanted) await page.evaluate(() => { window.__clock.dry = true; }); await run(S.wet || 6, 50); }
    if (wanted) {
      await page.evaluate(() => window.__clock.photo()); await snap();
      report.stats[q.name] = await page.evaluate(() => { const e = window.__pt.mods.Engine, s = e.stats(), c = e.camLight, G = window.__pt.G, po = G.pose; return { q: s.quality, ratio: s.pixelRatio, chip: s.chip, calls: s.calls, tris: s.triangles, place: e.roomLight ? e.roomLight() : null, light: +c.level.toFixed(2), tint: [c.r, c.g, c.b].map((v) => +v.toFixed(2)), night: e.night(), yaw: +G.self.yaw.toFixed(1), pitch: +G.self.pitch.toFixed(1), key: e.KEYS.ar.map((v) => +v.toFixed(2)), men: window.__staged.slice(), t: Math.round(window.__clock.t), at: new Date().toISOString(), fix: po.fix ? [po.fix.lat, po.fix.lon, po.fix.acc] : null, north: po.heading == null ? null : +(+po.heading).toFixed(1) }; });
      const st = report.stats[q.name]; if (shot) st.shot = shot; if (fired.length) st.fired = fired; if (q.on && !q.shot && !q.fire) st.fired = report.stats[S.photos[S.photos.indexOf(q) - 1].name] ? report.stats[S.photos[S.photos.indexOf(q) - 1].name].fired : undefined;
      if (st.place && st.place.dir) { const d = st.place.dir; st.sunDrawn = [+((Math.atan2(d[0], -d[2]) * 180 / Math.PI + 360) % 360).toFixed(1), +(Math.asin(Math.max(-1, Math.min(1, d[1] / Math.hypot(d[0], d[1], d[2])))) * 180 / Math.PI).toFixed(1)]; }
      if (S.sun) { st.sunOfPicture = S.sun; st.sunOfClock = st.fix ? sunAt(st.fix[0], st.fix[1], Date.parse(st.at)) : null; }
    }
    // PT_COST=120: what one frame of this photo costs, drawn 120 times with the page's own clock and waited for (one dot is read back, so the chip has to finish)
    if (process.env.PT_COST && wanted) report.stats[q.name].cost = await page.evaluate((N) => { const C = window.__clock, R = window.__pt.ctx.R, gl = R.renderer.getContext(), px = new Uint8Array(4), now = () => Performance.prototype.now.call(performance), out = []; C.skip = false; for (let i = 0; i < N; i++) { const t = now(); C.step(0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); out.push(now() - t); } C.skip = true; out.sort((a, b) => a - b); return { n: N, min: +out[0].toFixed(2), p10: +out[N / 10 | 0].toFixed(2), p25: +out[N >> 2].toFixed(2), med: +out[N >> 1].toFixed(2), p75: +out[N * 3 >> 2].toFixed(2), mean: +(out.reduce((x, y) => x + y, 0) / N).toFixed(2), size: [gl.drawingBufferWidth, gl.drawingBufferHeight] }; }, Math.max(40, +process.env.PT_COST || 0));
    const next = S.photos[S.photos.indexOf(q) + 1]; if (next && next.on) continue;      // the next one goes on from here
    await page.evaluate(() => { window.__clock.dry = true; }); if (S.photos.slice(0, S.photos.indexOf(q) + 1).reverse().find((k) => !k.on && !k.same).ads) { await page.keyboard.up('Shift'); await run(10, 100); }
    if (q.shot || q.fire) await run(20, 100);
  }
  const bad = await page.evaluate(() => [...window.__clock.bad, ...window.__pt.errors, window.__room && window.__room.error].filter(Boolean)); report.errors.push(...p.errors, ...bad.map((b) => S.id + ': ' + b)); await p.ctx.close(); report.seconds[S.id] = Math.round((Date.now() - t0) / 1000);
}

if (require.main !== module) module.exports = { clock, redraw, steady, TIERS, W, H };      // tools/irlset.cjs has the same clock
else (async () => {
  if (opt('list', '0') === '1') { console.log(NAMES.join(',')); return; }
  const want = opt('only', (HALF[opt('half', '0')] || NAMES).join(',')).split(','), odd = want.filter((n) => !NAMES.includes(n)); if (odd.length || !TIERS[TIER]) throw new Error('unknown: ' + (odd.join(', ') || TIER) + '; names: ' + NAMES.join(','));
  if (!fs.existsSync(path.join(DIR, 'dist', 'index.html'))) throw new Error('no dist in ' + DIR);
  process.env.PT_ROOMS = rooms(); fs.mkdirSync(OUT, { recursive: true });
  const { startServer } = require('./serve.cjs'), { ARGS } = require('./artest.cjs'), srv = await startServer(0), report = { tag: TAG, tier: TIER, shots: [], stats: {}, seconds: {}, notes: [], errors: [] };
  // two scenes at a time, each with a browser of its own: a page waits a lot, and no scene knows how long anything takes
  const todo = SCENES.filter((S) => S.photos.some((q) => want.includes(q.name))), two = async () => {
    const browser = await chromium.launch({ args: ARGS });
    for (let S; (S = todo.shift());) try { await scene(browser, srv.url, S, want, report); } catch (e) { report.notes.push(`${S.id}: stopped: ${String(e && e.message || e).slice(0, 400)}`); }
    await browser.close();
  };
  await Promise.all(JOBS === 2 ? [two(), two()] : [two()]); await srv.close(); console.log(JSON.stringify(report, null, 1).replace(/\n\s{3,}/g, ' ')); process.exit(report.errors.length || report.notes.some((n) => /stopped/.test(n)) ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
