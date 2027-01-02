// Demo + test bench for src/ui/screens.js. Everything around Screens is faked here: G state, a Flow that records its
// calls (window.__calls), Sensors/Sound/Pay/Ads stubs, and a painted dusk range standing in for the 3D scene (no WebGL used).
//   node tools/shot.cjs demo/screens.demo.js --steps home,practice,lobby-host,end-win --w 844 --h 390
// Query flags: live=1 runs the real entrance / count-up animations (the harness opens pages with ?test=1, which skips them).
// The shop and money steps live in demo/shop.demo.js, which starts this bench and adds to window.__demo.STEPS.
// The real src/flow.js runs here too, on recording stand-ins for the modules it drives (window.__demo.RealFlow): it
// marks the stage and times the wait before the results, and the tests read what it hands to Host.open.
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, loadProfile, saveProfile, commit, setCfg, DEFAULT_CFG } from '../src/core/store.js';
import * as Econ from '../src/core/economy.js';
const { PRODUCTS, packBonus, deliver, grant, equip, setSlot, arm, claimDaily, applyMatch } = Econ;
import { G, setPhase, resetSelf } from '../src/core/state.js';
import { Screens } from '../src/ui/screens.js';
import { Move } from '../src/client/move.js';
import { Cloth } from '../src/client/outfit.js';
import { Flow as RealFlow } from '../src/flow.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
const calls = [];
const rec = (name, ...args) => { calls.push({ name, args: JSON.parse(JSON.stringify(args)) }); };
const demo = { sup: { secure: true, camera: true, motion: true, gps: true }, arResult: null, aimResult: null, joinFails: false, hostFails: false, sounds: [], buzz: [], said: [], scene: 'dusk' };

// ------------------------------------------------------------------ fake match flow
const ME = 'me';
const human = (id, name, team, level, extra) => ({ id, name, team, bot: 0, host: false, fix: true, level, skin: 'stock', ...extra });
const drone = (id, name, team, skill) => ({ id, name, team, bot: skill, host: false, fix: true, level: 0, skin: 'stock' });
const count = (t) => G.lobby.players.filter((p) => p.team === t).length;
let botSeq = 0;

function relobby() {
  const L = G.lobby, set = G.set, teams = C.MODES[set.mode].teams;
  for (const p of L.players) {
    if (!teams) p.team = 0;
    else if (p.team !== 1 && p.team !== 2) p.team = count(1) <= count(2) ? 1 : 2;
  }
  let why = '';
  if (set.mode !== 'horde' && L.players.length < 2) why = 'Add a drone or wait for a friend to join.';
  else if (teams && (!count(1) || !count(2))) why = 'Both teams need at least one player.';
  else if (set.world === 'ar') { const p = L.players.find((q) => !q.bot && !q.fix); if (p) why = 'Waiting for ' + p.name + ' to get a location fix.'; }
  L.canStart = !why; L.why = why;
}
const Flow = {
  goFullscreen() { rec('goFullscreen'); },
  defaultWorld() { return demo.sup.secure && demo.sup.camera && demo.sup.motion ? 'ar' : 'sim'; },        // as in flow.js
  async practice({ refused, ...opts } = {}) {
    rec('practice', opts);
    if (demo.refused && opts.world === 'ar') { if (!(refused && await refused(demo.refused))) return false; opts.world = 'sim'; }     // the phone said no to the camera (Flow asks the menu what now)
    if (demo.practiceMs) await new Promise((r) => setTimeout(r, demo.practiceMs));     // a phone taking its time over the camera
    G.role = 'solo'; G.meId = ME; G.set = { mode: 'ffa', mins: 5, lives: 0, world: 'sim', botCount: 3, botLevel: 2, hit: 'both', space: 'yard', fair: false, ...opts }; G.world = G.set.world;
    setPhase('countdown');
    return true;
  },
  async host(set = {}) {
    rec('host', set);
    await new Promise((r) => setTimeout(r, 30));
    if (demo.hostFails) throw new Error('Could not reach the match service. Check your connection and try again.');
    G.role = 'host'; G.meId = ME; G.net.code = 'KRWT'; G.net.status = 'open';
    G.set = { mode: 'team', mins: 5, lives: 0, world: 'sim', botCount: 0, botLevel: 2, hit: 'both', space: 'yard', fair: false, ...set }; G.world = G.set.world;
    G.lobby = { players: [human(ME, G.profile.name, 1, C.levelForXp(G.profile.xp), { host: true })], canStart: false, why: '' };
    relobby(); setPhase('lobby');
    return 'KRWT';
  },
  async join(code, o) {
    rec('join', ...(o ? [code, o] : [code]));
    await new Promise((r) => setTimeout(r, 30));
    if (demo.joinFails === 'end') throw new Error('The host ended the match.');
    if (demo.joinFails || code === 'NOPE') throw new Error('No match with that code.');      // net.js, in its own words
    G.role = 'guest'; G.meId = ME; G.net.code = code; G.net.status = 'open';
    G.set = { mode: 'team', mins: 8, lives: 0, world: 'sim', botCount: 0, botLevel: 2, hit: 'both', space: 'yard', fair: false }; G.world = 'sim';
    G.lobby = { players: [human('h1', 'Mika', 1, 9, { host: true }), human(ME, G.profile.name, 2, C.levelForXp(G.profile.xp))], canStart: true, why: '' };
    setPhase('lobby'); bus.emit('net', { status: 'open' });
    return true;
  },
  prepAR(opts) {
    rec('prepAR', opts);
    if (opts && opts.motion && !opts.camera) {                    // the training range on a phone: only the motion sensors are asked for
      return new Promise((res) => setTimeout(() => { const r = demo.aimResult || { camera: false, motion: true, gps: false, errors: [] }; G.pose.ok = !!r.motion; res(r); }, 40));
    }
    return new Promise((res) => setTimeout(() => {
      const r = demo.arResult || { camera: true, motion: true, gps: true, errors: [] };
      G.pose.camera = !!r.camera; G.pose.ok = !!r.motion;
      if (r.gps) { G.pose.fix = { lat: 52.52, lon: 13.405, acc: 6, t: Date.now() }; G.pose.acc = 6; const me = G.lobby.players.find((p) => p.id === ME); if (me) me.fix = true; relobby(); }
      res(r);
    }, 40));
  },
  start() { rec('start'); if (G.lobby.canStart) setPhase('countdown'); },
  again() { rec('again'); setPhase('countdown'); },
  toLobby() { rec('toLobby'); setPhase('lobby'); },
  seat() { return demo.seat || ''; },
  endWait() { return RealFlow.endWait(); },                       // the real gate: Screens opens the results when it says 0
  setOption(key, value) {
    rec('setOption', key, value);
    if (key === demo.refuse || (key === 'lives' && value !== 0 && value !== 1)) return;   // the host refuses what it does not know (SPEC 13.2)
    G.set = { ...G.set, [key]: value }; if (key === 'world') G.world = value; relobby();
  },
  addBot(level) {
    rec('addBot', level);
    if (G.lobby.players.length >= C.RULES.maxPlayers) return;
    const used = new Set(G.lobby.players.map((p) => p.name)), name = C.BOT_NAMES.find((n) => !used.has(n)) || 'Drone';
    G.lobby.players.push(drone('b' + (++botSeq), name, 0, level || 2)); relobby();
  },
  removeBot(id) { rec('removeBot', id); G.lobby.players = G.lobby.players.filter((p) => p.id !== id); relobby(); },
  setTeam(team) { rec('setTeam', team); const me = G.lobby.players.find((p) => p.id === ME); if (me) me.team = team; relobby(); },
  pause(on) { rec('pause', !!on); G.paused = !!on; bus.emit('pause', { on: !!on }); },
  reset() { G.paused = false; },
  endMatch() { rec('endMatch'); G.paused = false; bus.emit('pause', { on: false }); return true; },      // the host would now end the match (SPEC 13.11)
  leave(reason) {
    rec('leave', reason || null);
    G.role = null; G.paused = false; G.net.code = ''; G.net.status = 'idle'; G.result = null; G.world = 'sim';
    setPhase('home');
    if (reason) Screens.toast(reason, 'warn');
  },
};
// The real Flow marks the stage (data-phase, data-moment) and locks the view; it is started before Screens, as in main.js.
const bench = [], recB = (name, ...args) => { bench.push({ name, args: JSON.parse(JSON.stringify(args)) }); if (bench.length > 200) bench.shift(); };   // what the real Flow asked of its modules
const benchMods = {
  Sensors: { support: () => ({ ...demo.sup }), prep: async (o) => { recB('Sensors.prep', o); return { camera: !demo.prepFail && !!demo.sup.camera, motion: !!demo.sup.motion, gps: !!demo.sup.gps, errors: demo.prepFail ? [demo.prepFail] : [] }; }, stop() {} },   // prepFail: the camera is there and was refused
  Input: { setMode() {} }, Engine: { setWorld() {} },
  Net: { code: 'KRWT', host: async () => 'KRWT', join: async () => true, solo: async () => true, send() {}, flush() {}, close() {} },
  Host: { active: false, open(set) { recB('Host.open', set); }, start() { recB('Host.start'); }, close() {}, rematch() {}, setOption() {}, addBot() {}, removeBot() {} },
  Client: { hello: () => ({ t: 'hello' }), setTeam() {}, endLocal() { recB('Client.endLocal'); return G.role === 'guest' && G.phase === 'play'; } },
  Screens: { toast(text) { recB('toast', text); } },
};
RealFlow.init({ mods: benchMods, dom });
bus.on('phase', () => paintScene());

// ------------------------------------------------------------------ the stand-in scene (2D canvas, not the game renderer)
function paintScene() {
  const cv = dom.gl, w = Math.max(1, View.w), h = Math.max(1, View.h), dpr = Math.min(2, window.devicePixelRatio || 1);
  cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0);
  const day = demo.scene === 'day' || (G.world === 'ar' && G.phase !== 'home');
  if (day) paintPark(g, w, h); else paintRange(g, w, h);
  if (G.phase === 'play' || G.phase === 'countdown') ghostHud(g, w, h);
}
function paintRange(g, w, h) {
  const rnd = U.makeRng(77), hz = h * 0.56, u = Math.max(w, h * 1.6) / 100;
  let grad = g.createLinearGradient(0, 0, 0, hz);
  grad.addColorStop(0, '#0a0f1e'); grad.addColorStop(0.42, '#1a2140'); grad.addColorStop(0.74, '#5a3550'); grad.addColorStop(0.9, '#b8573a'); grad.addColorStop(1, '#f0a35c');
  g.fillStyle = grad; g.fillRect(0, 0, w, hz + 1);
  for (let i = 0; i < 70; i++) { g.fillStyle = 'rgba(230,236,255,' + (0.15 + rnd() * 0.5).toFixed(2) + ')'; const s = 0.6 + rnd() * 1.1; g.fillRect(rnd() * w, rnd() * hz * 0.6, s, s); }
  // cloud bands lit from below
  for (let i = 0; i < 9; i++) {
    const y = hz * (0.42 + rnd() * 0.44), x = rnd() * w, len = u * (14 + rnd() * 30), th = u * (0.5 + rnd() * 1.1);
    const c = g.createLinearGradient(0, y - th, 0, y + th); c.addColorStop(0, 'rgba(60,40,70,0)'); c.addColorStop(0.55, 'rgba(240,140,90,' + (0.1 + rnd() * 0.16).toFixed(2) + ')'); c.addColorStop(1, 'rgba(60,40,70,0)');
    g.fillStyle = c; g.beginPath(); g.ellipse(x, y, len, th, 0, 0, 6.3); g.fill();
  }
  // far skyline: sheds, stacks, a gantry crane
  g.fillStyle = '#161624';
  let x = -u * 2;
  while (x < w + u * 4) {
    const bw = u * (3 + rnd() * 7), bh = u * (1.4 + rnd() * 4.2), kind = rnd();
    g.fillRect(x, hz - bh, bw, bh + 2);
    if (kind < 0.3) { g.beginPath(); for (let k = 0; k < 3; k++) { const sx = x + (bw / 3) * k; g.moveTo(sx, hz - bh); g.lineTo(sx + bw / 3, hz - bh - u * 0.9); g.lineTo(sx + bw / 3, hz - bh); } g.fill(); }
    else if (kind < 0.48) { g.fillRect(x + bw * 0.3, hz - bh - u * (3 + rnd() * 4), u * 0.55, u * 8); }
    else if (kind < 0.6) { g.fillRect(x + bw * 0.5, hz - bh - u * 5, u * 0.3, u * 5); g.fillRect(x + bw * 0.5 - u * 2.4, hz - bh - u * 5, u * 6, u * 0.3); g.fillRect(x + bw * 0.5 + u * 3.2, hz - bh - u * 5, u * 0.12, u * 2.6); }
    x += bw + u * (0.2 + rnd() * 1.6);
  }
  for (let i = 0; i < 26; i++) { g.fillStyle = rnd() < 0.7 ? 'rgba(255,196,120,.75)' : 'rgba(140,220,255,.7)'; g.fillRect(rnd() * w, hz - u * (0.4 + rnd() * 3.2), u * 0.14, u * 0.14); }
  // ground: wet asphalt running to the horizon
  grad = g.createLinearGradient(0, hz, 0, h);
  grad.addColorStop(0, '#4a2f2a'); grad.addColorStop(0.07, '#2a2424'); grad.addColorStop(0.4, '#171a1a'); grad.addColorStop(1, '#0a0d0c');
  g.fillStyle = grad; g.fillRect(0, hz, w, h - hz);
  const vx = w * 0.58;
  g.save(); g.beginPath(); g.rect(0, hz, w, h - hz); g.clip();
  // reflected sky glow on the wet ground
  grad = g.createRadialGradient(vx, hz, 0, vx, hz, u * 46); grad.addColorStop(0, 'rgba(255,160,90,.34)'); grad.addColorStop(0.5, 'rgba(210,100,70,.1)'); grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad; g.fillRect(0, hz, w, h - hz);
  // painted lane lines converging on the vanishing point
  for (const k of [-2.6, -1.15, 0.2, 1.5, 3.1]) {
    const bx = vx + k * u * 30;
    g.strokeStyle = 'rgba(226,232,218,.2)'; g.lineWidth = 1;
    for (let s = 0; s < 9; s++) {
      const t0 = Math.pow(s / 9, 2.2), t1 = Math.pow((s + 0.55) / 9, 2.2);
      const y0 = hz + (h - hz) * t0, y1 = hz + (h - hz) * t1;
      g.lineWidth = 0.6 + t1 * u * 0.5; g.beginPath(); g.moveTo(vx + (bx - vx) * t0, y0); g.lineTo(vx + (bx - vx) * t1, y1); g.stroke();
    }
  }
  g.restore();
  // floodlight masts
  const mast = (mx, top, s) => {
    g.strokeStyle = '#0d0f14'; g.lineWidth = Math.max(1.2, u * 0.26 * s); g.beginPath(); g.moveTo(mx, hz + u * 1.5); g.lineTo(mx, top); g.stroke();
    g.fillStyle = '#0d0f14'; g.fillRect(mx - u * 1.5 * s, top - u * 0.5 * s, u * 3 * s, u * 0.8 * s);
    const glow = g.createRadialGradient(mx, top, 0, mx, top, u * 15 * s); glow.addColorStop(0, 'rgba(255,238,205,.95)'); glow.addColorStop(0.06, 'rgba(255,220,170,.5)'); glow.addColorStop(0.3, 'rgba(255,190,130,.12)'); glow.addColorStop(1, 'rgba(255,190,130,0)');
    g.fillStyle = glow; g.fillRect(mx - u * 16 * s, top - u * 16 * s, u * 32 * s, u * 32 * s);
    g.fillStyle = 'rgba(255,214,160,.055)'; g.beginPath(); g.moveTo(mx - u * 1.2 * s, top); g.lineTo(mx + u * 1.2 * s, top); g.lineTo(mx + u * 16 * s, h); g.lineTo(mx - u * 16 * s, h); g.fill();
    const streak = g.createLinearGradient(0, hz, 0, hz + u * 20 * s); streak.addColorStop(0, 'rgba(255,214,160,.3)'); streak.addColorStop(1, 'rgba(255,214,160,0)');
    g.fillStyle = streak; g.fillRect(mx - u * 0.5 * s, hz + u * 1.4, u * 1 * s, u * 20 * s);
  };
  mast(w * 0.47, hz - u * 19, 0.8); mast(w * 0.9, hz - u * 25, 1.1);
  // haze and a vignette
  grad = g.createLinearGradient(0, hz - u * 7, 0, hz + u * 7); grad.addColorStop(0, 'rgba(255,170,120,0)'); grad.addColorStop(0.5, 'rgba(255,170,120,.16)'); grad.addColorStop(1, 'rgba(255,170,120,0)');
  g.fillStyle = grad; g.fillRect(0, hz - u * 7, w, u * 14);
  grad = g.createRadialGradient(w * 0.6, h * 0.5, Math.min(w, h) * 0.3, w * 0.6, h * 0.5, Math.max(w, h) * 0.8); grad.addColorStop(0, 'rgba(0,0,0,0)'); grad.addColorStop(1, 'rgba(0,0,0,.5)');
  g.fillStyle = grad; g.fillRect(0, 0, w, h);
}
function paintPark(g, w, h) {
  const rnd = U.makeRng(31), hz = h * 0.52, u = Math.max(w, h * 1.6) / 100;
  let grad = g.createLinearGradient(0, 0, 0, hz); grad.addColorStop(0, '#6fa7dc'); grad.addColorStop(0.7, '#b9d6ee'); grad.addColorStop(1, '#e6eef0');
  g.fillStyle = grad; g.fillRect(0, 0, w, hz + 1);
  for (let i = 0; i < 7; i++) { g.fillStyle = 'rgba(255,255,255,' + (0.35 + rnd() * 0.4).toFixed(2) + ')'; g.beginPath(); g.ellipse(rnd() * w, hz * (0.15 + rnd() * 0.5), u * (6 + rnd() * 10), u * (1 + rnd() * 1.6), 0, 0, 6.3); g.fill(); }
  g.fillStyle = '#3f6a3c';
  for (let x = -u * 3; x < w + u * 3; x += u * (2.4 + rnd() * 2.4)) { g.beginPath(); g.ellipse(x, hz - u * (1 + rnd() * 1.4), u * (2.6 + rnd() * 2.6), u * (2.4 + rnd() * 3), 0, 0, 6.3); g.fill(); }
  g.fillStyle = '#2f5530'; g.fillRect(0, hz - u * 1.2, w, u * 1.6);
  grad = g.createLinearGradient(0, hz, 0, h); grad.addColorStop(0, '#7fae5a'); grad.addColorStop(0.5, '#6a9a48'); grad.addColorStop(1, '#4f7d36');
  g.fillStyle = grad; g.fillRect(0, hz, w, h - hz);
  g.fillStyle = '#d8cfae'; g.beginPath(); g.moveTo(w * 0.46, hz); g.lineTo(w * 0.5, hz); g.lineTo(w * 0.82, h); g.lineTo(w * 0.3, h); g.fill();
  for (let i = 0; i < 900; i++) { g.fillStyle = rnd() < 0.5 ? 'rgba(255,255,220,.12)' : 'rgba(20,60,20,.14)'; const y = hz + rnd() * (h - hz); g.fillRect(rnd() * w, y, 1 + (y - hz) / (h - hz) * 2, 1); }
  for (const [px, s] of [[0.62, 1], [0.7, 0.8], [0.24, 0.6]]) {      // people in the distance
    const x = w * px, y = hz + u * 3.4 * s, ph = u * 5 * s;
    g.fillStyle = '#22303c'; g.fillRect(x - ph * 0.13, y - ph, ph * 0.26, ph * 0.62); g.fillRect(x - ph * 0.12, y - ph * 0.4, ph * 0.1, ph * 0.4); g.fillRect(x + ph * 0.02, y - ph * 0.4, ph * 0.1, ph * 0.4);
    g.beginPath(); g.arc(x, y - ph * 1.1, ph * 0.11, 0, 6.3); g.fill();
  }
}
/** Outlines where the real HUD puts its blocks, so pause and toast shots can be judged in context. */
function ghostHud(g, w, h) {
  const u = Math.min(1.3, Math.max(0.9, h * 0.002564)), pad = 10, plate = 'rgba(9,12,10,.72)', edge = 'rgba(233,238,228,.3)';
  const rr = (x, y, bw, bh) => { g.fillStyle = plate; g.fillRect(x, y, bw, bh); g.strokeStyle = edge; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, bw - 1, bh - 1); };
  const r = Math.max(82, 92 * u); g.fillStyle = plate; g.beginPath(); g.arc(pad + r / 2, 8 + r / 2, r / 2, 0, 6.3); g.fill(); g.strokeStyle = edge; g.stroke();
  rr(w / 2 - 110 * u, 8, 220 * u, 38 * u); rr(w / 2 - 107 * u, 8 + 42 * u, 214 * u, 17 * u);
  rr(w - pad - 44, 8, 44, 44); rr(w - pad - 92, 8, 44, 44);
  for (let i = 0; i < 3; i++) rr(w - pad - 150 + i * 14, 58 + i * 19, 150 - i * 14, 17);
  rr(w / 2 - 170 * u, h - 8 - 50 * u, 166 * u, 50 * u); rr(w / 2 + 4 * u, h - 8 - 50 * u, 166 * u, 50 * u);
  g.strokeStyle = 'rgba(233,238,228,.4)'; g.lineWidth = 2;
  g.beginPath(); g.arc(pad + 116 * u, h - 8 - 96 * u, 52 * u, 0, 6.3); g.stroke();
  g.fillStyle = 'rgba(233,238,228,.2)'; g.beginPath(); g.arc(w - pad - 70 * u, h - 8 - 76 * u, 44 * u, 0, 6.3); g.fill(); g.stroke();
  g.fillStyle = '#fff'; g.fillRect(w / 2 - 1, h / 2 - 14, 2, 9); g.fillRect(w / 2 - 1, h / 2 + 5, 2, 9); g.fillRect(w / 2 - 14, h / 2 - 1, 9, 2); g.fillRect(w / 2 + 5, h / 2 - 1, 9, 2);
}

// ------------------------------------------------------------------ fake data
const row = (id, name, team, bot, k, d, a, heads, shots, hits, awards) => ({ id, name, team, bot, k, d, a, heads, shots, hits, score: k * 100 + a * 50 + heads * 25, dmg: hits * 11, best: Math.max(1, Math.round(k / 3)), awards: awards || [] });
const byScore = (list) => list.sort((p, q) => q.score - p.score);
/** What the rules add this round (SPEC 13.2, 13.3): every row has the blaster in hand (w) and out; the result has secs. */
function stamp(r, o = {}) {
  r.board.forEach((b, i) => { b.w = C.WEAPON_IDS[(i * 3) % C.WEAPON_IDS.length]; b.out = (o.out || []).includes(b.id); });
  r.secs = o.secs == null ? 300 : o.secs;
  return r;
}
function results(kind) {
  const n = G.profile.name, one = (k) => kind === 'one-' + k;
  if (one('win') || one('out') || one('time') || one('draw')) {     // a one-life Free For All: still in first, then the last one out first
    const list = [row(ME, n, 0, 0, 3, 0, 0, 2, 96, 41, ['mvp']), row('b1', 'Viper', 0, 2, 2, 1, 0, 1, 120, 33), row('h2', 'Mika', 0, 0, 1, 1, 0, 0, 88, 19, ['survivor']), row('b2', 'Mako', 0, 2, 0, 1, 0, 0, 61, 9), row('b3', 'Onyx', 0, 2, 0, 1, 0, 0, 40, 5)];
    if (one('win')) return stamp({ mode: 'ffa', reason: 'last', winner: { id: ME }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: list }, { out: ['b1', 'h2', 'b2', 'b3'], secs: 84 });
    if (one('time')) return stamp({ mode: 'ffa', reason: 'time', winner: { id: ME }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: list }, { out: ['b2', 'b3'], secs: 180 });
    if (one('draw')) return stamp({ mode: 'ffa', reason: 'last', winner: { draw: true }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: list }, { out: [ME, 'b1', 'h2', 'b2', 'b3'], secs: 71 });
    // I was the last player out: two drones are still in, and the round ends because no player is (SPEC 13.2)
    const out = [row('b1', 'Viper', 0, 2, 2, 0, 0, 1, 120, 33), row('b2', 'Mako', 0, 2, 1, 0, 0, 0, 61, 9), row(ME, n, 0, 0, 3, 1, 0, 2, 96, 41, ['mvp']), row('h2', 'Mika', 0, 0, 1, 1, 0, 0, 88, 19), row('b3', 'Onyx', 0, 2, 0, 1, 0, 0, 40, 5)];
    return stamp({ mode: 'ffa', reason: 'last', winner: { id: 'b1' }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: out }, { out: [ME, 'h2', 'b3'], secs: 52 });
  }
  if (one('duel') || one('duel-lose')) {
    const won = one('duel'), a = row(ME, n, 1, 0, won ? 1 : 0, won ? 0 : 1, 0, 0, 30, 14, won ? ['mvp'] : []), b = row('h2', 'Mika', 2, 0, won ? 0 : 1, won ? 1 : 0, 0, 0, 41, 9, won ? [] : ['mvp']);
    return stamp({ mode: 'team', reason: 'last', winner: { team: won ? 1 : 2 }, teamScore: { 1: won ? 1 : 0, 2: won ? 0 : 1 }, waves: 0, board: won ? [a, b] : [b, a] }, { out: [won ? 'h2' : ME], secs: 48 });
  }
  if (one('team') || one('team-lose')) {
    const won = one('team');
    return stamp({ mode: 'team', reason: 'last', winner: { team: won ? 1 : 2 }, teamScore: { 1: won ? 3 : 1, 2: won ? 1 : 3 }, waves: 0, board: [
      row(won ? ME : 'h3', won ? n : 'Jonas', won ? 1 : 2, 0, 2, 0, 1, 1, 90, 38, ['mvp']), row(won ? 'h2' : 'h4', won ? 'Mika' : 'Priya', won ? 1 : 2, 0, 1, 1, 0, 0, 70, 22),
      row(won ? 'h3' : ME, won ? 'Jonas' : n, won ? 2 : 1, 0, 1, 1, 0, 0, 80, 25), row(won ? 'h4' : 'h2', won ? 'Priya' : 'Mika', won ? 2 : 1, 0, 0, 1, 1, 0, 66, 14),
    ] }, { out: won ? ['h2', 'h3', 'h4'] : [ME, 'h2', 'h4'], secs: 97 });
  }
  if (kind === 'alone') return stamp({ mode: 'ffa', reason: 'left', winner: { id: ME }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: [row(ME, n, 0, 0, 4, 2, 0, 1, 80, 30)] });
  if (kind === 'two') {
    return stamp({ mode: 'ffa', reason: 'limit', winner: { id: ME }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: byScore([row(ME, n, 0, 0, 20, 11, 0, 6, 260, 121, ['mvp']), row('h2', 'Mika', 0, 0, 14, 20, 0, 2, 240, 90)]) });
  }
  if (kind === 'eight') {
    return stamp({ mode: 'ffa', reason: 'time', winner: { id: 'h2' }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: byScore([
      row(ME, n, 0, 0, 9, 9, 0, 2, 201, 70), row('h2', 'Commander Long', 0, 0, 17, 8, 0, 5, 260, 101, ['mvp', 'headhunter']), row('b2', 'Mako', 0, 3, 11, 12, 0, 1, 255, 77), row('b3', 'Onyx', 0, 3, 10, 13, 0, 2, 240, 66),
      row('h3', 'Jonas', 0, 0, 8, 7, 0, 0, 120, 41, ['survivor']), row('h4', 'Priya', 0, 0, 7, 12, 0, 1, 180, 51), row('b4', 'Kestrel', 0, 2, 5, 14, 0, 0, 150, 30), row('b5', 'Rook', 0, 1, 2, 15, 0, 0, 90, 12),
    ]) });
  }
  return stamp(resultsOld(kind), kind === 'horde' ? { secs: 412 } : {});
}
function resultsOld(kind) {
  const n = G.profile.name;
  if (kind === 'win') {
    return { mode: 'team', reason: 'limit', winner: { team: 1 }, teamScore: { 1: 40, 2: 33 }, waves: 0, board: byScore([
      row(ME, n, 1, 0, 14, 6, 5, 4, 212, 97, ['mvp']), row('h2', 'Mika', 1, 0, 11, 8, 7, 2, 240, 81, ['support']), row('b1', 'Viper', 1, 2, 9, 9, 3, 1, 260, 70), row('b2', 'Onyx', 1, 2, 6, 10, 4, 0, 198, 49),
      row('h3', 'Jonas', 2, 0, 12, 9, 2, 6, 131, 68, ['sharpshooter', 'headhunter']), row('h4', 'Priya', 2, 0, 9, 7, 6, 1, 222, 74, ['survivor']), row('b3', 'Mako', 2, 2, 7, 12, 3, 0, 250, 61), row('b4', 'Kestrel', 2, 2, 5, 12, 2, 1, 190, 44),
    ]), xp: { gained: 2150, before: 4600, after: 6750, levelBefore: 6, levelAfter: 7, unlocked: [] } };
  }
  if (kind === 'lose') {
    return { mode: 'zone', reason: 'limit', winner: { team: 2 }, teamScore: { 1: 84, 2: 100 }, waves: 0, board: byScore([
      row(ME, n, 1, 0, 6, 9, 3, 1, 188, 52), row('h2', 'Mika', 1, 0, 8, 7, 4, 2, 170, 66, ['sharpshooter']), row('b1', 'Viper', 1, 3, 7, 8, 2, 0, 210, 58),
      row('h3', 'Jonas', 2, 0, 11, 6, 3, 5, 150, 61, ['mvp', 'headhunter']), row('h4', 'Priya', 2, 0, 7, 6, 8, 0, 205, 63, ['support', 'survivor']), row('b3', 'Mako', 2, 3, 6, 9, 2, 1, 232, 60),
    ]), xp: { gained: 1043, before: 4600, after: 5643, levelBefore: 6, levelAfter: 6, unlocked: [] } };
  }
  if (kind === 'horde') {
    return { mode: 'horde', reason: 'wiped', winner: {}, teamScore: { 1: 0, 2: 0 }, waves: 7, bosses: 1, board: byScore([
      row(ME, n, 0, 0, 31, 3, 6, 9, 420, 188, ['mvp', 'headhunter']), row('h2', 'Mika', 0, 0, 24, 3, 11, 3, 398, 151, ['support']), row('h3', 'Jonas', 0, 0, 19, 3, 5, 4, 260, 122, ['sharpshooter']),
      row('b1', 'Viper', 0, 1, 2, 14, 0, 0, 90, 14), row('b2', 'Mako', 0, 2, 3, 11, 0, 0, 80, 19),
    ]), xp: { gained: 4715, before: 900, after: 5615, levelBefore: 2, levelAfter: 6, unlocked: ['Mk II upgrades', 'Longshot'] } };
  }
  if (kind === 'draw') {
    return { mode: 'ffa', reason: 'time', winner: { draw: true }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: byScore([
      row(ME, n, 0, 0, 12, 8, 0, 3, 160, 71, ['sharpshooter']), row('b1', 'Viper', 0, 2, 12, 9, 0, 3, 240, 80, ['mvp']), row('b2', 'Mako', 0, 2, 9, 11, 0, 0, 230, 60), row('b3', 'Onyx', 0, 2, 7, 12, 0, 1, 210, 52, ['headhunter']),
    ]) };
  }
  return { mode: 'ffa', reason: 'time', winner: { id: 'b1' }, teamScore: { 1: 0, 2: 0 }, waves: 0, board: byScore([     // 'ffa': a loss on time, no xp object from Client
    row(ME, n, 0, 0, 13, 9, 0, 4, 201, 88, ['sharpshooter']), row('b1', 'Viper', 0, 3, 17, 8, 0, 5, 260, 101, ['mvp', 'headhunter']), row('b2', 'Mako', 0, 3, 11, 12, 0, 1, 255, 77),
    row('b3', 'Onyx', 0, 3, 9, 13, 0, 2, 240, 66), row('h2', 'Mika', 0, 0, 8, 7, 0, 0, 120, 41, ['survivor']),
  ]) };
}
/** Build the results again from G.result (after a test changed it): the results screen is built once per visit. */
function reEnd() { const r = G.result; setPhase('home'); G.result = r; setPhase('end'); }
/** XP of a row the way Client works it out (XP table; a round under 90 s pays part of "played" and "win", SPEC 13.2). */
function matchXp(r, row, won) {
  const X = C.XP, short = typeof r.secs === 'number' ? Math.min(1, r.secs / 90) : 1;
  return Math.round((X.played + (won ? X.win : 0)) * short + X.tag * row.k + X.assist * row.a + X.head * row.heads + (r.mode === 'horde' ? X.wave * r.waves + X.boss * (r.bosses || 0) : 0));
}
const WEAR = [[5, 5, -60, 10, 0], [10, -60, -20, 10, 0], [40, 20, 10, 10, 0], [-30, 45, -40, 5, 10]];
function fullLobby(o = {}) {
  const lvl = C.levelForXp(G.profile.xp), ar = o.world === 'ar';
  G.role = o.guest ? 'guest' : 'host'; G.meId = ME; G.net.code = 'KRWT'; G.net.status = 'open';
  G.set = { mode: o.mode || 'team', mins: o.lives ? 3 : 5, lives: o.lives ? 1 : 0, world: o.world || 'sim', botCount: 0, botLevel: 2, hit: o.roll || o.same ? 'cam' : 'both', space: o.roll || o.same ? 'room' : 'yard', fair: !!o.fair }; G.world = G.set.world;
  const mika = human('h2', 'Mika', o.duel && !o.guest ? 2 : 1, 9, { host: !!o.guest }), me = human(ME, G.profile.name, o.guest ? 2 : 1, lvl, { host: !o.guest });
  const list = ar
    ? o.duel ? [me, mika] : [me, mika, human('h3', 'Jonas', 2, 4, { fix: !!(o.roll || o.same) }), human('h4', 'Priya', 2, 12)]
    : [me, mika, drone('b1', 'Viper', 1, 2), human('h3', 'Jonas', 2, 4), human('h4', 'Priya', 2, 12), drone('b2', 'Mako', 2, 3)];
  Cloth.clear(); if (!o.roll) for (const [i, p] of list.entries()) if (p !== me) Cloth.named(p.id, [o.same ? WEAR[1] : WEAR[i % 4]]);      // a roll call was held already, unless the step is about it
  G.pose.vision = o.roll ? 'on' : 'off'; G.pose.box = null;
  G.lobby = { players: o.alone ? [me] : list, canStart: false, why: '' };
  G.pose.camera = !!o.ready; G.pose.ok = !!o.ready; G.pose.fix = o.ready ? { lat: 52.52, lon: 13.405, acc: o.acc || 6, t: Date.now() } : null; G.pose.acc = o.ready ? (o.acc || 6) : 999; G.pose.err = '';
  me.fix = !ar || !!o.ready;
  relobby();
}

// ------------------------------------------------------------------ scenarios
const frames = (n = 2) => new Promise((res) => { const go = () => (n-- > 0 ? window.requestAnimationFrame(go) : res()); go(); });
const tap = (sel) => { const el = document.querySelector(sel); if (!el) throw new Error('demo: nothing matches ' + sel); el.click(); return el; };
function goHome(o = {}) {
  demo.refuse = '';
  window.history.replaceState(null, '', window.location.pathname + window.location.search + (o.hash ? '#' + o.hash : ''));
  ctx.R = o.no3d ? null : {};
  G.role = null; G.paused = false; G.result = null; G.world = 'sim'; G.net.code = ''; G.net.status = 'idle'; demo.scene = 'dusk';
  bus.emit('net', { status: 'idle' });
  if (G.phase === 'home') setPhase('countdown');      // leave and come back so the home screen is rebuilt
  setPhase('home');
}
function goLobby(o) { goHome(); fullLobby(o); setPhase('lobby'); bus.emit('net', { status: 'open' }); }
/** o: { role, pay: false = a result without pay (an older host), spectate: true = I am not on the board, used: [boost ids],
 *  old: true = a result from a host of before this round (no w, out, secs or bosses),
 *  moment: true = the match ends now, as in the game: the results wait for the win or lose moment (G.endAt, Flow.endWait).
 *  Without it the results stand at once, as on a page that opens on them: there is no match to wait for. }
 *  The cash is paid the way Client pays it: economy.applyMatch on the profile, then commit. */
function goEnd(kind, o = {}) {
  if (typeof o === 'string') o = { role: o };
  goHome();
  const r = results(kind), solo = /^(ffa|draw|horde|alone|one-(win|out|time|draw))$/.test(kind);
  if (o.old) { delete r.secs; delete r.bosses; r.board.forEach((b) => { delete b.w; delete b.out; }); }     // a host from before this round
  G.role = o.role || (solo ? 'solo' : 'host'); G.meId = o.spectate ? 'watcher' : ME; G.set = { ...G.set, mode: r.mode };
  const row = r.board.find((b) => b.id === G.meId) || null;
  if (r.xp) G.profile.xp = r.xp.before;
  if (o.pay === false) { if (r.xp) G.profile.xp = r.xp.after; }
  else {
    const mode = C.MODES[r.mode], w = r.winner || {}, won = !!row && !w.draw && (r.mode === 'horde' ? r.reason === 'time' : mode.teams ? w.team === row.team : w.id === row.id);
    const humans = r.board.filter((b) => !b.bot).length;
    r.pay = row ? applyMatch(G.profile, { xp: r.xp ? r.xp.gained : matchXp(r, row, won), result: r, row, outcome: won ? 'win' : w.draw ? 'draw' : 'lose', humans, used: o.used || [], now: Date.now() }) : null;
    if (r.xp && r.pay) r.xp = { ...r.xp, gained: r.pay.xp.gained, after: r.pay.xp.after, levelAfter: r.pay.xp.levelAfter };
    commit(G, 'match');
  }
  G.result = r; G.endAt = 0;
  G.set = { ...G.set, lives: /^one-/.test(kind) ? 1 : 0 };
  if (!o.moment) { setPhase('end'); return; }
  setPhase('countdown'); setPhase('play');
  G.endAt = o.stamp === false ? 0 : G.now - (o.ago || 0);          // Client stamps the moment the result arrived (stamp: false = a client that does not)
  setPhase('end');
}
function goPlay(role) { goHome(); G.role = role || 'solo'; G.meId = ME; setPhase('countdown'); setPhase('play'); }

/** How to play with one heading open and in sight. */
function howto(title) { goHome(); tap('#btnHowTo'); const d = [...document.querySelectorAll('.sc-m-howto .sc-fold')].find((x) => x.querySelector('summary').textContent === title); d.open = true; d.scrollIntoView(); }

const STEPS = {
  home: () => goHome(),
  // "Move my progress" (an iPhone, 14.13): somebody with progress, and a place where nobody has played
  move: async () => { reseed(); await goHome(); bus.emit('move', {}); },
  'move-new': async () => { reseed({ fresh: true }); await goHome(); bus.emit('move', {}); },
  'home-invite': () => goHome({ hash: 'KRWT' }),
  'home-no3d': () => goHome({ no3d: true }),
  'home-error': async () => { goHome(); demo.joinFails = true; document.querySelector('#joinCode').value = 'QQQQ'; tap('#btnJoin'); await new Promise((r) => setTimeout(r, 80)); demo.joinFails = false; },
  practice: () => { goHome(); tap('#btnPracticeSet'); },               // nothing saved: a new player starts on Last Stand
  'practice-ffa': () => { goHome(); tap('#btnPracticeSet'); tap('.sc-m-practice [data-v="ffa"]'); },
  'practice-one': () => { goHome(); tap('#btnPracticeSet'); tap('.sc-m-practice [data-v="team"]'); tap('#btnPracticeMore'); tap('#scLives [data-v="1"]'); },
  'practice-one-2': () => { goHome(); tap('#btnPracticeSet'); tap('.sc-m-practice [data-v="ffa"]'); tap('#btnPracticeMore'); tap('#scLives [data-v="1"]'); const b = document.querySelector('.sc-modal-body'); b.scrollTop = b.scrollHeight; },
  'practice-horde': () => { goHome(); tap('#btnPracticeSet'); tap('.sc-m-practice [data-v="horde"]'); tap('#btnPracticeMore'); },
  'practice-ar': () => { goHome(); tap('#btnPracticeSet'); tap('#scWorld [data-v="room"]'); },
  'practice-ar-2': () => { goHome(); tap('#btnPracticeSet'); tap('#scWorld [data-v="field"]'); },
  safety: () => { goHome(); G.cfg.arSafety = false; tap('#btnPracticeSet'); tap('#scWorld [data-v="room"]'); tap('#btnPracticeStart'); },
  'safety-2': () => { goHome(); G.cfg.arSafety = false; tap('#btnPracticeSet'); tap('#scWorld [data-v="room"]'); tap('#btnPracticeStart'); tap('#btnSafetyMore'); },
  settings: () => { goHome(); tap('#btnSettings'); tap('#cfgTab-controls'); },
  ...Object.fromEntries(['sound', 'picture', 'place', 'more'].map((id) => ['settings-' + id, () => { goHome(); tap('#btnSettings'); tap('#cfgTab-' + id); }])),
  howto: () => { goHome(); tap('#btnHowTo'); },
  'howto-2': () => { goHome(); tap('#btnHowTo'); for (const d of document.querySelectorAll('.sc-m-howto .sc-fold')) d.open = true; const b = document.querySelector('.sc-modal-body'); b.scrollTop = b.scrollHeight; },
  'howto-cover': () => howto('Cover and health'),
  'howto-boss': () => howto('Bosses and upgrades'),
  'lobby-host': () => goLobby({}),
  'lobby-match': async () => { goLobby({}); await frames(3); tap('#btnMatch'); },
  'lobby-match-2': async () => { goLobby({}); await frames(3); tap('#btnMatch'); tap('#btnMatchMore'); const b = document.querySelector('.sc-modal-body'); b.scrollTop = b.scrollHeight; },
  'lobby-rules': async () => { goLobby({ guest: true }); await frames(3); tap('#btnMatch'); },
  'lobby-name': async () => { goLobby({}); await frames(3); tap('[data-k="name"]'); },
  'lobby-ffa': () => goLobby({ mode: 'ffa' }),
  'lobby-one': () => goLobby({ mode: 'ffa', lives: 1 }),
  'lobby-one-team': () => goLobby({ mode: 'team', lives: 1, world: 'ar', ready: true }),
  'lobby-one-guest': () => goLobby({ mode: 'team', lives: 1, guest: true }),
  'lobby-one-guest-2': async () => { goLobby({ mode: 'team', lives: 1, guest: true }); await frames(3); tap('#btnMatch'); },
  'lobby-one-2': async () => { goLobby({ mode: 'ffa', lives: 1 }); await frames(3); tap('#btnMatch'); tap('#btnMatchMore'); },
  'lobby-duel': () => goLobby({ mode: 'team', lives: 1, world: 'ar', ready: true, duel: true }),
  'lobby-duel-guest': async () => { goLobby({ mode: 'team', lives: 1, world: 'ar', ready: true, duel: true, guest: true }); await frames(3); tap('#btnMatch'); },
  'lobby-alone': () => goLobby({ alone: true }),
  'lobby-guest': () => goLobby({ guest: true }),
  'lobby-ar': () => goLobby({ world: 'ar', ready: true }),
  'lobby-ar-ask': () => goLobby({ world: 'ar', alone: true }),       // no friend is in and no link sent: what is missing is asked on Start
  'lobby-roll': () => goLobby({ world: 'ar', ready: true, roll: true }),
  'lobby-same': () => goLobby({ world: 'ar', ready: true, same: true }),
  roll: async () => { setCfg(G, 'arSafety', true); goLobby({ world: 'ar', ready: true, roll: true }); await frames(3); tap('#btnRoll'); await frames(3); },
  'lobby-ar-guest': () => goLobby({ world: 'ar', guest: true, ready: true, acc: 34 }),
  'lobby-ar-2': async () => { goLobby({ world: 'ar', ready: true }); await frames(3); tap('#btnMatch'); tap('#btnMatchMore'); const b = document.querySelector('.sc-modal-body'); b.scrollTop = b.scrollHeight; },
  'lobby-reconnect': () => { goLobby({ guest: true }); bus.emit('net', { status: 'reconnecting' }); },
  qr: async () => { goLobby({}); await frames(3); tap('.sc-qr'); },
  'copy-fallback': async () => { goLobby({}); await frames(3); try { Object.defineProperty(navigator, 'clipboard', { value: undefined, configurable: true }); } catch (e) { /* keep */ } tap('#btnCopy'); },
  'end-round': () => { setCfg(G, 'arSafety', true); goEnd('win'); fullLobby({ world: 'ar', ready: true, roll: true }); },      // a round with friends in the real world has ended; nobody has been in a roll call
  'end-win': () => goEnd('win'),
  'end-lose': () => goEnd('lose'),
  'end-horde': () => goEnd('horde', 'solo'),
  'end-ffa': () => goEnd('ffa'),
  'end-draw': () => goEnd('draw'),
  'end-guest': () => goEnd('win', 'guest'),
  'end-nopay': () => goEnd('win', { pay: false }),
  'end-watch': () => goEnd('win', { role: 'guest', spectate: true }),
  'end-one': () => goEnd('one-win'),
  'end-one-out': () => goEnd('one-out'),
  'end-one-time': () => goEnd('one-time'),
  'end-one-draw': () => goEnd('one-draw'),
  'end-one-team': () => goEnd('one-team', 'host'),
  'end-one-team-lose': () => goEnd('one-team-lose', 'guest'),
  'end-one-duel': () => goEnd('one-duel', 'host'),
  'end-one-duel-lose': () => goEnd('one-duel-lose', 'guest'),
  'end-two': () => goEnd('two', 'host'),
  'end-eight': () => goEnd('eight', 'host'),
  'end-eight-2': async () => { goEnd('eight', 'host'); await frames(3); const b = document.querySelector('.sc-end-body'); b.scrollTop = b.scrollHeight; },
  'end-old': () => goEnd('ffa', { old: true }),
  'end-alone': () => goEnd('alone'),
  'end-moment': () => goEnd('one-win', { moment: true }),          // the match ends now: nothing of the results shows yet
  pause: () => { goPlay('solo'); Flow.pause(true); },
  'pause-online': () => { goPlay('guest'); Flow.pause(true); },
  'pause-host': () => { goPlay('host'); Flow.pause(true); },
  'pause-settings': () => { goPlay('solo'); Flow.pause(true); tap('#btnPauseSettings'); },
  play: () => goPlay('solo'),
  toasts: () => { goHome(); Screens.toast('Link copied.', 'info'); Screens.toast('Jonas joined the match.', 'good'); Screens.toast('The host ended the match.', 'warn'); },
  'toasts-play': () => { goPlay('guest'); bus.emit('net', { status: 'reconnecting' }); bus.emit('toast', { text: 'Priya left the match.', kind: 'info' }); },
  'toasts-lobby': () => { goLobby({}); Screens.toast('Jonas joined the match.', 'good'); Screens.toast('Camera or motion sensors are not available here. Starting on the training range.', 'warn'); },
};

// ------------------------------------------------------------------ layout audit (used by the e2e script)
function audit() {
  // rects are compared in stage space, so the turned stage (a match held upright) is checked the same way
  const turned = View.rot === 90, W = window.innerWidth, issues = [], seen = new Set();
  const box = (q) => (turned ? { left: q.top, right: q.bottom, top: W - q.right, bottom: W - q.left, width: q.height, height: q.width } : q);
  const st = box(dom.stage.getBoundingClientRect()), px = document.createElement('i'), sizes = {};
  const safe = (k) => { if (!(k in sizes)) { px.style.cssText = 'position:absolute;height:1px;width:var(--sa-' + k + ')'; dom.stage.append(px); sizes[k] = turned ? px.getBoundingClientRect().height : px.getBoundingClientRect().width; px.remove(); } return sizes[k]; };
  const name = (el) => (el.id ? '#' + el.id : el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).join('.') : ''));
  const note = (kind, el, extra) => { const key = kind + ' ' + name(el); if (seen.has(key)) return; seen.add(key); issues.push(key + (extra ? ' ' + extra : '')); };
  for (const el of document.querySelectorAll('#screens *, #toasts *')) {
    if (!el.getClientRects().length || el.closest('.sc-title, svg, .sc-range, .st-box') || el.classList.contains('st-stage') || el.classList.contains('sc-home-head')) continue;   // the still of the stage covers more than the screen on purpose
    const cs = window.getComputedStyle(el); if (cs.visibility === 'hidden' || cs.display === 'inline') continue;
    const r = box(el.getBoundingClientRect()); if (r.width <= 2 || r.height <= 2) continue;      // nothing to see, or a label for screen readers
    const tap = el.matches('button, input'), says = tap || [...el.childNodes].some((n) => n.nodeType === 3 && n.data.trim());      // under the island or in the round corners nothing is read or tapped
    if (says && (r.left < st.left + safe('l') - 0.6 || r.right > st.right - safe('r') + 0.6)) note('under-the-island', el, Math.round(r.left) + '..' + Math.round(r.right));
    let scrollY = false;
    for (let p = el.parentElement; p && p !== dom.stage; p = p.parentElement) { const o = window.getComputedStyle(p).overflowY; if (o === 'auto' || o === 'scroll') { scrollY = true; break; } }
    if (r.left < st.left - 0.6 || r.right > st.right + 0.6) note('off-stage-x', el, Math.round(r.left) + '..' + Math.round(r.right));
    if (tap && !scrollY && r.bottom > st.bottom - safe('b') + 0.6) note('on-the-home-bar', el, Math.round(r.bottom) + '');
    if (!scrollY && (r.top < st.top - 0.6 || r.bottom > st.bottom + 0.6)) note('off-stage-y', el, Math.round(r.top) + '..' + Math.round(r.bottom));
    const scroller = cs.overflowY === 'auto' || cs.overflowY === 'scroll';
    if (el.scrollWidth > el.clientWidth + 1 && cs.textOverflow !== 'ellipsis' && el.clientWidth > 0 && (el.tagName !== 'INPUT' || el.readOnly)) note(scroller ? 'scrolls-x' : 'spills-x', el, el.scrollWidth + '>' + el.clientWidth);
    if (!scroller && el.scrollHeight > el.clientHeight + 2 && el.clientHeight > 0 && cs.overflowY !== 'visible') note('clips-y', el, el.scrollHeight + '>' + el.clientHeight);
  }
  const title = document.querySelector('.sc-title-t');
  if (title && title.offsetWidth > title.closest('.sc-home-head').clientWidth + 1) issues.push('title wider than its column');
  if (document.documentElement.scrollWidth > window.innerWidth + 1 || document.documentElement.scrollHeight > window.innerHeight + 1) issues.push('page scrolls');
  return issues;
}

// ------------------------------------------------------------------ boot
G.test = query.has('test') && !query.has('live');
if (!query.has('keep')) { try { for (const k of Object.keys(window.localStorage)) if (k.indexOf('prismtag2:') === 0) window.localStorage.removeItem(k); } catch (e) { /* no storage */ } }
/** The bench player: level 6, some cash, a few things bought, a two-day reward streak (so day 3 is waiting) and one
 *  match played today (so the tasks have moved). Everything goes through economy.js, the way the game changes a profile.
 *  o: { fresh (a new player), claimed (today's reward is taken), xp, cash (extra) }. */
function reseed(o = {}) {
  const cfg = G.cfg, now = Date.now(), DAY = 864e5;
  Store.set('profile', null);
  const p = G.profile = loadProfile();
  if (cfg) p.cfg = cfg;
  G.cfg = p.cfg;
  if (!o.fresh) {
    Object.assign(p, { pid: 'bench-nadia', name: query.get('name') || 'Nadia', xp: o.xp == null ? 4600 : o.xp });
    Object.assign(p.stats, { matches: 38, wins: 21, tags: 412, downs: 301, assists: 96, heads: 88, bestStreak: 9, shots: 6120, hits: 2390, waves: 31 });
    grant(p, { cash: 700 + (o.cash || 0), items: ['b:longshot', 'm:pulse:2', 'f:frost', 't:ice'], boosts: { armor: 2 } }, now, 'demo');
    equip(p, 'f:range'); setSlot(p, 1, 'longshot'); arm(p, 'armor', true);
    claimDaily(p, now - 2 * DAY); claimDaily(p, now - DAY);
    if (o.claimed) claimDaily(p, now);
    p.tasks = { day: Econ.dayKey(now), bonus: false, list: [['tags', 1], ['heads', 2], ['matches', 2]].map(([id, tier]) => ({ id, tier, have: 0, done: false })) };      // the same three on any date
    applyMatch(p, { xp: 0, result: { mode: 'ffa' }, row: { k: 9, a: 3, heads: 2 }, outcome: 'win', humans: 2, used: [], now });
  }
  saveProfile(p);
  bus.emit('econ', { why: 'demo', cash: p.cash });
  return p;
}
if (query.has('keep')) G.profile = loadProfile(); else reseed({ fresh: query.has('fresh'), claimed: query.has('claimed') });
if (query.has('fresh')) G.profile.name = '';
G.cfg = G.profile.cfg; resetSelf(G.profile.slots);
// Stand-ins for src/client/pay.js and ads.js (their contract: SPEC 12.6, 12.7). Off until a step or a test switches them on.
const wait = (ms) => new Promise((res) => setTimeout(res, ms));
const DEMO_CODE = 'PRISM-DEMO-STACK';
const Pay = {
  provider: 'off', enabled: false, canRedeem: false,
  products() { return PRODUCTS.map((pr) => ({ ...pr, price: '$' + pr.usd.toFixed(2), bonus: packBonus(pr), owned: !!(pr.once && G.profile.perks[pr.id]), url: '' })); },
  async buy(id) {
    rec('pay.buy', id); await wait(30);
    if (demo.payWhy) return { ok: false, why: demo.payWhy };
    const r = deliver(G.profile, id, Date.now(), 'store');
    if (r.ok) commit(G, 'store');
    return r;
  },
  async redeem(code) {
    rec('pay.redeem', code); await wait(30);
    if (code !== DEMO_CODE) return { ok: false, why: 'bad' };
    if (G.profile.codes[code]) return { ok: false, why: 'used' };
    const r = deliver(G.profile, 'cash1', Date.now(), 'code');
    if (r.ok) { G.profile.codes[code] = true; commit(G, 'code'); }
    return r;
  },
};
const Ads = {
  provider: 'off', on: false,
  ready() { return this.on; },
  async rewarded() { rec('ads.rewarded'); await wait(demo.adMs == null ? 60 : demo.adMs); return demo.adWhy ? { ok: false, why: demo.adWhy } : { ok: true }; },
};
const mods = {
  Sensors: { support: () => ({ ...demo.sup }) },
  Sound: { play: (id) => { demo.sounds.push(id); if (demo.sounds.length > 200) demo.sounds.shift(); }, say: (line) => { demo.said.push(line); if (demo.said.length > 50) demo.said.shift(); } },
  Input: { rumble: (ms) => { demo.buzz.push(ms); return true; } },
  Net: { send: (m) => rec(m.t, m) }, Client: { wore: (m) => rec('wear', m) }, Flow, Pay, Ads,
};
const ctx = { G, bus, View, Store, C, Arena, U, Flow, dom, mods, query, R: {} };
mods.Screens = Screens;
View.init(dom.stage);
bus.on('resize', paintScene);
paintScene();
Screens.init(ctx); Move.init(ctx);

let last = performance.now();
function frame(t) {
  window.requestAnimationFrame(frame);
  const now = t / 1000, dt = Math.min(0.05, Math.max(0.001, (t - last) / 1000)); last = t;
  G.now = now; G.dt = dt;
  Screens.update(dt, now);
}
window.requestAnimationFrame(frame);

window.__calls = calls;
window.__demo = { rec, Cloth, setCfg, DEFAULT_CFG, RealFlow, bench, setPhase, reEnd, G, bus, ctx, demo, Flow, Screens, View, Store, C, results, fullLobby, relobby, STEPS, Pay, Ads, DEMO_CODE, Econ, reseed, goHome, goLobby, goEnd, tap, frames, get steps() { return Object.keys(STEPS); } };
window.__audit = audit;
window.__step = async (name) => {
  if (!STEPS[name]) throw new Error('demo: unknown step ' + name);
  await STEPS[name]();
  await frames(3);
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  await frames(2);
};
window.__info = () => ({ w: View.w, h: View.h, stage: dom.stage.className, phase: G.phase, issues: audit(), calls: calls.length });
const ready = () => { window.__ready = true; };
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => frames(2)).then(ready, ready); else ready();
