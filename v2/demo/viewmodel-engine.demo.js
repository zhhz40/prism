// Viewmodel integration check: the real Engine, Arena3D and Fx with the real Viewmodel on top, driven by fake G state
// and bus events on a manual clock. Shows the blasters under the game's own weapon-layer lights, environment map
// and yard, and that my bolts leave the drawn muzzle.
//   node tools/shot.cjs demo/viewmodel-engine.demo.js --steps hip-pulse,fire-scatter,ads-volt,reload-longshot,pool-pulse,ar-pulse --query "q=2"
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, DEFAULT_CFG } from '../src/core/store.js';
import { G, resetSelf } from '../src/core/state.js';
import { Engine } from '../src/render/engine.js';
import { Arena3D } from '../src/render/arena3d.js';
import { Fx } from '../src/render/fx.js';
import { Viewmodel } from '../src/render/viewmodel.js';
import { THROW, newPrime, beginPrime, stepPrime, M_AWAY, M_OVER } from '../src/core/throwing.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
G.test = true; G.cfg = { ...DEFAULT_CFG, ...(query.get('lefty') ? { lefty: true } : {}) }; G.profile = { cfg: G.cfg, slots: C.DEFAULT_SLOTS.slice(), skin: query.get('skin') || 'stock' };
resetSelf(); G.meId = 'host'; G.phase = 'play'; G.world = 'sim';
if (query.get('arm')) Viewmodel._dbg.holdArm = query.get('arm').split('_').map(Number);
if (query.get('calm')) Viewmodel._dbg.calm = true;
const mods = { Engine, Arena3D, Fx, Viewmodel };
const ctx = { G, bus, View, Store, C, Arena, U, Flow: null, dom, mods, query, R: null };
View.init(dom.stage);
const errors = [];
const safe = (name, fn) => { try { return fn(); } catch (err) { errors.push(name + ': ' + String(err && err.message || err)); return null; } };
const R = ctx.R = safe('Engine.init', () => Engine.init(ctx));
if (R) {
  safe('Arena3D.init', () => Arena3D.init(ctx, R));
  safe('Viewmodel.init', () => Viewmodel.init(ctx, R));
  safe('Fx.init', () => Fx.init(ctx, R));
}

let clock = 20;
function tick(dt) {
  clock += dt; G.now = clock; G.dt = dt;
  if (!R) return;
  safe('Arena3D.update', () => Arena3D.update(dt, clock));
  safe('Viewmodel.update', () => Viewmodel.update(dt, clock));
  safe('Fx.update', () => Fx.update(dt, clock));
}
const draw = () => { if (R) safe('Engine.render', () => Engine.render(1 / 60, clock)); };
function run(seconds, each) {
  const n = Math.max(1, Math.round(seconds * 60));
  for (let i = 0; i < n; i++) { if (each) each(i / 60); tick(1 / 60); }
}
const SPOTS = { yard: [-13.5, 0.8, 86, -3], pool: [-14, 4, 60, -4], lane: [-7.6, -3.25, 84, 2], open: [-22, 5, 78, -3] };
function reset(w, spot, world) {
  const other = w === 'pulse' ? 'scatter' : 'pulse', p = SPOTS[spot] || SPOTS.yard;
  G.world = world || 'sim'; safe('Engine.setWorld', () => Engine.setWorld(G.world));
  document.body.classList.toggle('ar', G.world === 'ar');
  if (G.world === 'ar') {
    // test material stays where it is: the page only points at it (served by tools/serve.cjs), nothing is bundled
    document.body.style.background = query.get('bg') === 'room' ? '#000 url(/.tmp/clips/room.jpg) center / cover no-repeat' : 'linear-gradient(115deg,#d9d2c4 0%,#9fb6c8 45%,#7c8f6a 100%)';
    dom.cam.style.background = 'transparent';
  }
  resetSelf([w, other]); G.self.weapon = w; G.input.ads = false;
  Object.assign(G.self, { x: p[0], z: p[1], yaw: p[2], pitch: p[3] });
  G.phase = 'play'; G.paused = false;
  bus.emit('spawn', { id: 'host', x: G.self.x, z: G.self.z, yaw: G.self.yaw, me: true });
  run(1.5);
}
function shoot(w) {
  const s = G.self, d = U.dirFrom(s.yaw, s.pitch), o = [s.x, C.EYE, s.z], n = C.WEAPONS[w].pellets;
  const hit = Arena.ray ? Arena.ray('sim', o[0], o[1], o[2], d[0], d[1], d[2], 60) : null, len = hit && hit.kind !== 'none' ? hit.t : 60;
  s.ammo[w] = Math.max(0, s.ammo[w] - 1);
  for (let i = 0; i < n; i++) bus.emit('shot', { by: 'host', w, o, d, len, pellet: i, mine: true, hit: null });
}
/** A switch as the client makes it (SPEC 14.3). */
function swapTo(to) {
  const s = G.self, from = s.weapon, draw = C.WEAPONS[to].draw;
  s.lastGun = from; s.weapon = to; s.drawDur = draw; s.drawUntil = clock + draw; s.reloadUntil = 0; s.reloadDur = 0; if (!(to in s.ammo)) s.ammo[to] = C.WEAPONS[to].mag;
  bus.emit('swap', { by: 'host', w: to, from, draw, mine: true });
}
/** ?pose=px,py,pz,rx,ry,rz pins the rig (staging trials). */
function tryPose() {
  Viewmodel._dbg.pose = null;
  if (!query.has('pose')) return;
  const a = query.get('pose').split(',').map(Number);
  Viewmodel._dbg.pose = { p: a.slice(0, 3), r: a.slice(3, 6) }; run(0.05);
}
function sheet(list, back) {
  let box = $('sheet'); if (!box) { box = document.body.appendChild(document.createElement('div')); box.id = 'sheet'; }
  box.style.cssText = 'position:fixed;inset:0;z-index:99;display:flex;flex-wrap:wrap;background:' + (back || '#1b2126');
  box.textContent = ''; G.phase = 'home';
  for (const make of list) make((cv) => { if (!cv) return; const c = document.createElement('canvas'); c.width = cv.width; c.height = cv.height; c.getContext('2d').drawImage(cv, 0, 0); c.style.margin = '4px'; box.appendChild(c); });
  run(1.5);
}
/** A grenade under way with weapon `w` in hand, one step a call (for test/e2e/viewmodel.cjs). */
function throwing(g, w, held = 0) {
  const p = G.self.prime = newPrime(), t0 = clock; beginPrime(p, g, clock);
  return () => {
    if (!p.on) return; const m = stepPrime(p, clock + 1 / 60, clock - t0 < held);
    if (m & M_AWAY) { const at = [0, 0, 0], ok = Viewmodel.thrownFrom(at), d = U.dirFrom(G.self.yaw, G.self.pitch); toss.at = at; bus.emit('gadget', { by: 'host', g, from: ok ? at : null, to: [G.self.x + d[0] * 14, 0, G.self.z + d[2] * 14], dur: 0.9, mine: true }); }
    if (m & M_OVER) { const d = C.WEAPONS[G.self.weapon].draw; G.self.drawDur = d; G.self.drawUntil = clock + d; }
  };
}
function toss(what, until, held) { const [g, w] = what.split('_'); reset(w || 'pulse', query.get('spot'), query.get('world')); run(until, throwing(g, w, held)); }
const POSES = {
  hip(w) { reset(w, query.get('spot'), query.get('world')); tryPose(); },
  pool(w) { reset(w, 'pool'); },
  lane(w) { reset(w, 'lane'); },
  fire(w) {
    reset(w, query.get('spot') || 'open', query.get('world'));
    const gap = C.WEAPONS[w].gap, shots = C.WEAPONS[w].auto ? 4 : 1;
    for (let i = 0; i < shots; i++) { shoot(w); if (i < shots - 1) run(gap); }
    tick(1 / 60); tick(1 / 60);
  },
  ads(w) { reset(w, query.get('spot'), query.get('world')); G.self.adsOn = true; run(0.6, (t) => { G.self.ads = Math.min(1, t / 0.2); }); },
  reload(w, f) {
    reset(w, query.get('spot'), query.get('world'));
    const dur = C.WEAPONS[w].reload;
    G.self.ammo[w] = 0; run(0.3);
    G.self.reloadUntil = clock + dur; G.self.reloadDur = dur;
    bus.emit('reload', { by: 'host', w, dur, mine: true });
    run(dur * +(f || query.get('f') || 0.52));
  },
  // Film steps with the time in seconds as the last part (vm-try.cjs --film-at 0.02,0.05,...).
  /** One pull of the trigger, `t` seconds ago. */
  single(w, t) { reset(w, query.get('spot') || 'open', query.get('world')); shoot(w); run(+(t || 0.05)); },
  /** Held fire at the weapon's own pace: six shots, `t` seconds after the first. */
  burst(w, t) { reset(w, query.get('spot') || 'open', query.get('world')); const gap = C.WEAPONS[w].gap; let n = 0; run(+(t || 0.3), (x) => { if (n < 6 && x >= n * gap - 1e-6) { n++; shoot(w); } }); },
  /** The last cartridge: the weapon is empty after it. */
  last(w, t) { reset(w, query.get('spot') || 'open', query.get('world')); G.self.ammo[w] = 1; shoot(w); run(+(t || 0.2)); },
  /** The first time in hand at the start of a match. */
  first(w, t) { reset(w, query.get('spot'), query.get('world')); G.phase = 'home'; run(0.1); G.phase = 'countdown'; bus.emit('phase', { from: 'home', to: 'countdown' }); run(+(t || 0.4)); },
  /** Scope up at 0, down again at 0.6 s; the client's own clock (0.2 s up, 0.15 s down). */
  scope(w, t) { reset(w, query.get('spot'), query.get('world')); const up = query.get('up') ? +query.get('up') : 0.2; run(+(t || 0.1), (x) => { G.self.ads = x < 0.6 ? Math.min(1, (x + 1 / 60) / up) : Math.max(0, 1 - (x - 0.6 + 1 / 60) / (up * 0.75)); }); G.self.ads = 0; },
  /** Walking fast (pace in m/s as ?pace=), `t` seconds of it. */
  walk(w, t) { reset(w, query.get('spot') || 'open', query.get('world')); const v = +(query.get('pace') || 5), a = G.self.yaw * Math.PI / 180; run(+(t || 1), () => { G.self.speed = v; G.self.vx = Math.sin(a) * v; G.self.vz = -Math.cos(a) * v; }); },
  /** The frame of the shot itself. */
  shot(w) { reset(w, query.get('spot') || 'open', query.get('world')); shoot(w); tick(1 / 60); },
  /** The top of the kick. */
  kick(w) { reset(w, query.get('spot') || 'open', query.get('world')); shoot(w); for (let i = 0; i < 4; i++) tick(1 / 60); },
  /** The first shot of a burst is long gone; f: how far the spent cell is through its 1.2 s. */
  spent(w, f) { reset(w, query.get('spot') || 'open', query.get('world')); shoot(w); run(1.2 * +(f || 0.1)); },
  /** A switch from one blaster to another, `f` of the way through (film strips: tools/vm-try.cjs --film). */
  switch(from, to, f) { reset(from, query.get('spot'), query.get('world')); swapTo(to); run(C.WEAPONS[to].draw * +(f || 0.5)); },
  inspect(w, f) { reset(w, query.get('spot'), query.get('world')); bus.emit('inspect', { mine: true }); run(2.5 * +(f || 0.4)); },
  /** The blade: swing-quick-f, swing-back-f (the one right after it) or swing-heavy-f, f seconds after the press in tenths of the whole. */
  swing(kind, f) {
    reset('edge', query.get('spot'), query.get('world')); const heavy = kind === 'heavy', W = C.WEAPONS.edge, T = heavy ? 0.8 : 0.42, at = T * +(f || 0.3); let hit = false;
    if (heavy) G.input.ads = true; else bus.emit('swing', { by: 'host', heavy, hit: null, mine: true });
    if (kind === 'back') { run(W.gap); bus.emit('swing', { by: 'host', heavy, hit: null, mine: true }); }
    run(at, (t) => { if (heavy && !hit && t >= W.heavy.wind) { hit = true; bus.emit('swing', { by: 'host', heavy, hit: null, mine: true }); } }); G.input.ads = false;
  },
  /** The same with the time in seconds. */
  swingt(kind, t) { POSES.swing(kind, t / (kind === 'heavy' ? 0.8 : 0.42)); },
  /** A grenade thrown by hand (core/throwing.js), as the client runs it: throw-<nade|flash>[_weapon]-<f>: a short tap, `f` of the
   *  way from the press to the weapon back in hand (1.6 s). prime-...: the first 0.7 s of it. hold-<gear>: held for 2 s. */
  throw(what, f) { toss(what, 1.6 * +(f || 0.5), 0); },
  prime(what, f) { toss(what, 0.7 * +(f || 0.5), 9); },
  over(what, f) { toss(what, THROW.ready + (THROW.away + THROW.after) * +(f || 0.5), 0); },
  hold(what, s) { toss(what, +(s || 2), 99); },
  /** A reload with shots left. */
  topup(w, f) { reset(w, query.get('spot'), query.get('world')); G.self.ammo[w] = 3; startReload(w); run(C.WEAPONS[w].reload * +(f || 0.5)); },
  /** Blaster `w` in finish `id`, looked at from its side. */
  skin(id, w, f) { G.profile.skin = id; reset(w || 'pulse', query.get('spot'), query.get('world')); if (f) { bus.emit('inspect', { mine: true }); run(2.5 * +f); } },
  /** The menu pictures of a few blasters (SPEC 14.8) on a dark plate. side-...: the shapes tools trace. */
  pics(ids, skin) { sheet(ids.split('_').map((id) => (cb) => Viewmodel.picture(id, skin, cb, { w: 400, h: 170 }))); },
  side(ids) { sheet(ids.split('_').map((id) => (cb) => cb(Viewmodel.side(id, 400, 170))), '#cfd6da'); },
  /** Time of a whole frame with the coded and the packed model, drawn to the end (software here: compare, do not quote). */
  cost(w) {
    const gl = R.renderer.getContext(), px = new Uint8Array(4), out = {};
    for (const round of [0, 1]) for (const built of [true, false, 'none']) {
      Viewmodel._dbg.built = built === true; reset(w, query.get('spot'), query.get('world')); R.viewScene && (R.viewScene.visible = built !== 'none'); for (let i = 0; i < 3; i++) draw();
      const t = []; for (let i = 0; i < 9; i++) { const a = performance.now(); draw(); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); t.push(performance.now() - a); }
      out[built + '' + round] = [+t.sort((a, b) => a - b)[4].toFixed(1), R.renderer.info.render.calls, R.renderer.info.render.triangles];
    }
    Viewmodel._dbg.built = false; if (R.viewScene) R.viewScene.visible = true; warm.cost = out;
  },
  mark(n, w) { reset(w || 'pulse', query.get('spot'), query.get('world')); G.self.marks = { [w || 'pulse']: +n }; run(0.2); },          // the upgrade plates
  /** A grenade close by: the view shakes, the weapon with it. */
  shake(w, f) { reset(w, query.get('spot'), query.get('world')); if (R && R.shake) R.shake(0.8); run(+(f || 0.08)); },
  ar(w) { reset(w, 'open', 'ar'); },
  arfire(w) { reset(w, 'open', 'ar'); shoot(w); tick(1 / 60); tick(1 / 60); },
};
window.__step = (name) => {
  if (name.startsWith('pose=')) {                       // pose=<weapon>=px_py_pz_rx_ry_rz : a staging trial over the room
    const [, w, nums] = name.split('=');
    reset(w, query.get('spot'), query.get('world') || 'ar');
    const a = nums.split('_').map(Number); Viewmodel._dbg.pose = { p: a.slice(0, 3), r: a.slice(3, 6) }; run(0.05); draw();
    return;
  }
  Viewmodel._dbg.pose = null; if ($('sheet')) $('sheet').remove();
  const [pose, w, x, y] = name.split('-');
  (POSES[pose] || POSES.hip)(w || 'pulse', x, y);
  draw();
};
/** Tick until the packed models of `list` are in hand (they stay: a film goes back and forth between them). True when all are. */
window.__packs = async (list) => {
  const ids = [...new Set(list)].filter((w) => C.WEAPONS[w]); Viewmodel._dbg.keep.push(...ids); let ok = true;
  for (const w of ids) { reset(w); let n = 0; while (!Viewmodel._dbg.info(w).real && n++ < 1200) { tick(1 / 60); await new Promise((r) => setTimeout(r, 30)); } ok = ok && Viewmodel._dbg.info(w).real; }
  return ok;
};
window.__info = () => {
  const out = { size: [View.w, View.h], errors, quality: R ? R.quality : null, warm };
  if (!R) return out;
  const v = new R.THREE.Vector3(), eye = new R.THREE.Vector3();
  for (const w of C.WEAPON_IDS) {
    safe('measure ' + w, () => {
      reset(w, 'open'); draw();
      const cost = Engine.stats ? Engine.stats() : null;
      R.muzzle(v); eye.copy(R.camera.position);
      const s = R.toScreen(v.x, v.y, v.z, {});
      out[w] = { muzzleFromEye: +v.distanceTo(eye).toFixed(3), muzzleScreen: [Math.round(s.x), Math.round(s.y)], frameCalls: cost && cost.calls, frameTris: cost && cost.triangles };
    });
  }
  return out;
};
// ---------- measurements for test/e2e/viewmodel.cjs ----------
let rt = null, buf = null;
/** The weapon layer alone on a small target (RGBA, row 0 at the bottom). hide: part names of the shown blaster left out. */
function grab(hide) {
  const T = R.THREE, r = R.renderer, w = 211, h = Math.max(2, Math.round(w * View.h / View.w));
  if (!rt || rt.width !== w || rt.height !== h) { if (rt) rt.dispose(); rt = new T.WebGLRenderTarget(w, h); rt.texture.encoding = T.sRGBEncoding; buf = new Uint8Array(w * h * 4); }
  const gun = R.viewScene.getObjectByName('vm-' + G.self.weapon), off = [];
  for (const n of hide || []) { const node = gun && gun.getObjectByName(n); if (node && node.visible) { node.visible = false; off.push(node); } }
  const col = new T.Color(), alpha = r.getClearAlpha(); r.getClearColor(col);
  r.setRenderTarget(rt); r.setClearColor(0x000000, 0); r.clear(true, true, false); r.render(R.viewScene, R.viewCam);
  r.readRenderTargetPixels(rt, 0, 0, w, h, buf); r.setRenderTarget(null); r.setClearColor(col, alpha);
  for (const node of off) node.visible = true;
  return { w, h, px: buf.slice() };
}
const FLASH = ['flash', 'aim'];
/** How the blaster sits in the picture: fractions of the picture's width and height, measured on what is drawn. */
function stage() {
  const all = grab(FLASH), { w, h } = all, a = all.px, noL = grab(['handL', ...FLASH]).px, noR = grab(['handR', ...FLASH]).px, bare = grab(['handL', 'handR', ...FLASH]).px;
  let n = 0, x0 = w, x1 = -1, g0 = w, g1 = -1, top = 0, clear = 9, L = 0, Rn = 0, zone = 0, zoneN = 0, low = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4, fx = (x + 0.5) / w, fy = 1 - (y + 0.5) / h, solid = a[i + 3] > 150;
    const diff = (b) => Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]) > 12;
    if (diff(noL)) L++; if (diff(noR)) Rn++;
    const inZone = Math.abs(fx - 0.5) < 0.15 && fy > 0.15 && fy < 0.62;
    if (inZone) zoneN++;
    if (bare[i + 3] > 150) { if (x < g0) g0 = x; if (x > g1) g1 = x; }
    if (!solid) continue;
    n++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (1 - fy > top) top = 1 - fy;
    if (inZone) zone++; if (fy > 0.9) low++;
    clear = Math.min(clear, Math.hypot((fx - 0.5) * w / h, fy - 0.5));
  }
  const c = (Math.floor(h / 2) * w + Math.floor(w / 2)) * 4, r3 = (v) => Math.round(v * 1000) / 1000;
  return { area: r3(n / (w * h)), x0: r3(x0 / w), x1: r3((x1 + 1) / w), gun: [r3(g0 / w), r3((g1 + 1) / w)], top: r3(1 - top), clear: r3(clear), centre: a[c + 3], handL: r3(L / (w * h)), handR: r3(Rn / (w * h)), zone: r3(zone / Math.max(1, zoneN)) };
}
/** Mean brightness (0..255) of the pixels that part `name` owns in the picture, flash cards left out. */
function owned(name) {
  const a = grab(FLASH).px, b = grab([name, ...FLASH]).px, list = [];
  for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) + Math.abs(a[i + 3] - b[i + 3]) > 12) list.push(i);
  return list;
}
function brightness(list) {
  const a = grab(FLASH).px; let sum = 0;
  for (const i of list) sum += 0.3 * a[i] + 0.6 * a[i + 1] + 0.1 * a[i + 2];
  return list.length ? sum / list.length : 0;
}
function startReload(w, dur) {
  dur = dur || C.gunAt(w, 1).reload;
  G.self.reloadUntil = clock + dur; G.self.reloadDur = dur;
  bus.emit('reload', { by: 'host', w, dur, mine: true });
  return dur;
}
window.__demo = {
  Fx,
  G, bus, C, U, View, R, Engine, Viewmodel, tick, run, draw, reset, shoot, startReload, swapTo, throwing, stage, owned, brightness, grab,
  probe: () => Viewmodel._dbg.probe(), get clock() { return clock; }, set clock(v) { clock = v; }, errors,
};
bus.on('resize', () => draw());
// Menu first: the viewmodel should build the loadout and compile its shaders here, so that opening a match adds none.
const warm = { bootPrograms: null, menuPrograms: null, matchPrograms: null };
safe('warm-up', () => {
  G.phase = 'home';
  for (let i = 0; i < 5; i++) { tick(1 / 60); draw(); }
  warm.bootPrograms = Engine.stats().programs;                        // before the viewmodel has warmed anything
  for (let i = 0; i < 120; i++) { tick(1 / 60); if (i % 20 === 0) draw(); }
  draw(); warm.menuPrograms = Engine.stats().programs;
  POSES.fire('pulse'); draw(); POSES.reload('pulse'); draw(); POSES.fire('scatter'); draw();
  warm.matchPrograms = Engine.stats().programs;
});
safe('first frame', () => { POSES.hip('pulse'); draw(); });
window.__ready = true;
