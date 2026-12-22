// HUD demo: the real Hud module over fake match state and fake bus events, on a CSS backdrop that stands in for the
// 3D yard (mid grey, so contrast is judged honestly) or for a bright, busy camera image (AR).
//   node tools/shot.cjs demo/hud.demo.js --steps play,team,zone,horde,lowhp,scope,blind,respawn,countdown,board,ar,lefty,desk
// Step grammar: <scene>[+mod...][.label]   mods: lefty | ar | desk | pro | sa (the safe areas a phone of this size has) | cut (one-sided punch-hole) | touch
//   scenes: play team zone horde lowhp scope blind respawn out countdown board boardffa ar lefty desk alert empty reload
//           stress stress2 deadwave icons          e.g.  --steps play+sa,team+lefty.small
//           cash cashhead assist (the cash notes) · boost boost1 (boosts line at match start; --wait 1200) · mark2 mark3
//           (ammo plate with an upgrade mark)       extra mod: pro (the pro control scheme)
// By hand: open the page (?scene=team+lefty), drag to look, use the stick and the buttons; [ and ] change scene.
// test/e2e/hud.cjs drives the same page through window.__demo.
import { G, resetSelf, resetMatch, setPhase, isFoe, gunOf } from '../src/core/state.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, DEFAULT_CFG } from '../src/core/store.js';
import * as C from '../src/core/const.js';
import * as U from '../src/core/util.js';
import * as Arena from '../src/core/arena.js';
import { Hud } from '../src/hud/hud.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text) n.textContent = text; return n; };

// ---------------------------------------------------------------- backdrops (demo only)
const CSS = `
#dmBg{position:absolute;inset:0;overflow:hidden;background:linear-gradient(180deg,#3f4852 0%,#5d6870 30%,#8b918f 47%,#a3a49b 50%,#6c6e68 50.2%,#5a5c57 64%,#474945 100%)}
#dmBg i{position:absolute;display:block}
#dmBg .fl{left:-60%;right:-60%;top:50%;height:140%;transform-origin:50% 0;transform:perspective(calc(var(--vh)*60)) rotateX(74deg);
  background:repeating-linear-gradient(90deg,rgba(20,22,20,.28) 0 2px,transparent 2px calc(var(--vh)*22)),repeating-linear-gradient(0deg,rgba(20,22,20,.28) 0 2px,transparent 2px calc(var(--vh)*22)),
  linear-gradient(90deg,transparent 46%,rgba(233,238,228,.22) 46% 47%,transparent 47% 53%,rgba(233,238,228,.22) 53% 54%,transparent 54%)}
#dmBg .bx{background:linear-gradient(90deg,#7d827a 0 62%,#565a54 62%);box-shadow:inset 0 calc(var(--vh)*1.2) 0 #9aa093,0 calc(var(--vh)*2) calc(var(--vh)*3) rgba(0,0,0,.35)}
#dmBg .b1{left:6%;top:36%;width:17%;height:27%}
#dmBg .b2{left:27%;top:42%;width:9%;height:14%;filter:brightness(.82)}
#dmBg .b3{right:7%;top:30%;width:22%;height:36%;background:repeating-linear-gradient(90deg,#8b5a3a 0 6px,#74482c 6px 12px);box-shadow:inset 0 calc(var(--vh)*1.2) 0 #a8724c,0 calc(var(--vh)*2) calc(var(--vh)*3) rgba(0,0,0,.35)}
#dmBg .b4{left:58%;top:44%;width:7%;height:10%;filter:brightness(.74)}
#dmBg .b5{left:41%;top:45.5%;width:5%;height:7%;filter:brightness(.66)}
#dmBg .hz{left:6%;top:59%;width:17%;height:4%;background:repeating-linear-gradient(-45deg,#c9a400 0 8px,#22231d 8px 16px)}
#dmBg .lamp{left:52%;top:6%;width:1.2%;height:44%;background:#2c302d}
#dmBg .glow{left:39%;top:-6%;width:28%;height:30%;background:radial-gradient(ellipse at 50% 40%,rgba(255,236,200,.5),rgba(255,236,200,0) 62%)}
#dmBg .foe{left:63.4%;top:39.5%;width:2.6%;height:17%;background:#31363a;border-radius:40% 40% 8% 8%/18% 18% 4% 4%;box-shadow:0 0 0 1px rgba(255,74,61,.6)}
#dmBg .gun{right:23%;bottom:-4%;width:17%;height:31%;background:linear-gradient(115deg,#22262a 0 46%,#33383a 46% 60%,#1a1d1f 60%);clip-path:polygon(34% 0,48% 0,52% 14%,70% 30%,100% 78%,100% 100%,30% 100%,22% 62%,30% 30%)}
#dmBg.ar{background:linear-gradient(180deg,#bfe3ff 0%,#e9f6ff 30%,#fffdf2 46%,#d9d4c6 50%,#cfc9ba 62%,#b9b3a4 100%)}
#dmBg.ar .fl,#dmBg.ar .bx,#dmBg.ar .hz,#dmBg.ar .lamp,#dmBg.ar .glow,#dmBg.ar .foe{display:none}
#dmBg .ph{display:none}
#dmBg.ar .ph{display:block}
#dmBg .sun{left:58%;top:-22%;width:52%;height:78%;background:radial-gradient(circle at 50% 50%,#fff 0 16%,rgba(255,255,236,.8) 26%,rgba(255,255,236,0) 62%)}
#dmBg .bl1{left:-2%;top:8%;width:36%;height:44%;background:repeating-linear-gradient(90deg,rgba(40,58,84,.75) 0 3.2%,transparent 3.2% 7.5%) 0 12%/100% 9% repeat-y,repeating-linear-gradient(0deg,rgba(0,0,0,.12) 0 2px,transparent 2px 9px),#e6dcc8}
#dmBg .bl2{left:33%;top:20%;width:24%;height:32%;background:repeating-linear-gradient(90deg,rgba(255,255,255,.85) 0 5%,transparent 5% 11%) 0 16%/100% 14% repeat-y,repeating-linear-gradient(0deg,#b4553f 0 5px,#9c4533 5px 6px)}
#dmBg .bl3{right:-2%;top:14%;width:30%;height:38%;background:repeating-linear-gradient(90deg,rgba(60,90,120,.6) 0 6%,transparent 6% 12%) 0 10%/100% 12% repeat-y,#f4f1e8}
#dmBg .tr1{left:20%;top:26%;width:20%;height:30%;background:radial-gradient(ellipse at 40% 45%,#5d9b48 0 30%,#3f7a35 52%,rgba(63,122,53,0) 70%),radial-gradient(ellipse at 70% 60%,#7fbf5a 0 22%,rgba(127,191,90,0) 55%)}
#dmBg .tr2{right:18%;top:22%;width:22%;height:32%;background:radial-gradient(ellipse at 55% 50%,#6fae52 0 28%,#44813a 50%,rgba(68,129,58,0) 70%)}
#dmBg .pv{left:-10%;right:-10%;top:50%;height:120%;transform-origin:50% 0;transform:perspective(calc(var(--vh)*60)) rotateX(72deg);
  background:repeating-linear-gradient(90deg,rgba(90,84,70,.5) 0 2px,transparent 2px calc(var(--vh)*13)),repeating-linear-gradient(0deg,rgba(90,84,70,.5) 0 2px,transparent 2px calc(var(--vh)*13)),
  repeating-linear-gradient(45deg,rgba(255,255,255,.35) 0 6px,rgba(0,0,0,.05) 6px 12px)}
#dmBg .van{left:8%;top:46%;width:22%;height:17%;background:linear-gradient(180deg,#fff 0 46%,#e9e9e4 46% 80%,#2b2b2b 80%);border-radius:10% 18% 4% 4%/22% 30% 6% 6%;box-shadow:inset -22% 12% 0 -8% #7db4dc}
#dmBg .pp{left:47.6%;top:34%;width:5%;height:34%;background:linear-gradient(180deg,#f3c9a4 0 15%,#d7372f 15% 56%,#2c3a56 56%);border-radius:44% 44% 10% 10%/14% 14% 3% 3%}
#dmBg .pp2{left:70%;top:41%;width:2.6%;height:17%;background:linear-gradient(180deg,#e8b48a 0 15%,#f4f4f4 15% 56%,#3a3a3a 56%);border-radius:44% 44% 10% 10%/14% 14% 3% 3%}
#dmSheet{position:absolute;inset:0;background:#6b6f69;display:grid;grid-template-columns:repeat(7,1fr);gap:6px;padding:10px;align-content:start;z-index:70}
#dmSheet div{display:grid;justify-items:center;gap:4px;padding:8px 4px 5px;background:rgba(9,12,10,.82);color:#e9eee4;font:600 10px var(--ui);letter-spacing:.1em;text-transform:uppercase}
#dmSheet svg{width:46px;height:46px;fill:currentColor}
#dmSheet .wide svg{width:92px;height:34.5px;margin:5.75px 0}
#dmSheet .wide{grid-column:span 2}
#dmPause{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);padding:14px 22px;background:var(--panel-solid);border:1px solid var(--line);border-radius:var(--r);font:900 26px var(--display);letter-spacing:.08em;pointer-events:auto}
#dmStick{position:absolute;width:104px;height:104px;margin:-52px 0 0 -52px;border-radius:50%;box-shadow:inset 0 0 0 1.5px rgba(233,238,228,.6);background:rgba(9,12,10,.25);pointer-events:none;display:none}
#dmStick i{position:absolute;left:50%;top:50%;width:44px;height:44px;margin:-22px 0 0 -22px;border-radius:50%;background:rgba(233,238,228,.28);box-shadow:inset 0 0 0 1.5px rgba(233,238,228,.8)}
[hidden]{display:none!important}`;
document.head.appendChild(el('style')).textContent = CSS;
const bg = el('div'); bg.id = 'dmBg';
['fl', 'glow', 'lamp', 'bx b1', 'hz', 'bx b2', 'bx b3', 'bx b4', 'bx b5', 'foe', 'ph sun', 'ph bl1', 'ph bl2', 'ph bl3', 'ph tr1', 'ph tr2', 'ph pv', 'ph van', 'ph pp', 'ph pp2', 'gun'].forEach((c) => bg.appendChild(el('i', c)));
dom.stage.insertBefore(bg, dom.hud);
dom.gl.style.display = 'none';

// ---------------------------------------------------------------- fake match
const ctx = { G, bus, View, Store, C, Arena, U, Flow: { pause(on) { G.paused = !!on; bus.emit('pause', { on: !!on }); } }, dom, mods: {}, query, R: null };
const taps = [];
ctx.mods.Sound = { play(id) { taps.push(id); } };
const state = { scene: 'play', mods: {}, sa: { t: 0, r: 0, b: 0, l: 0 }, tickers: [], live: query.has('live') };
G.now = 100; G.test = query.has('test'); G.cfg = { ...DEFAULT_CFG }; G.meId = 'me';
resetSelf();
View.init(dom.stage);
View.setLock(true);
Hud.init(ctx);

const NAMES = ['Kestrel', 'Viper', 'Mako', 'Onyx', 'Rook', 'Jinx', 'Talon'];
const SPOTS = [[9, -14], [-11, -9], [16, 4], [-6, 13], [22, -20], [-19, 2], [4, -24]];
function player(id, name, team, bot, k, d, a, x, z) {
  const p = { id, name, team, bot, skin: 'stock', w: 'pulse', x, z, yaw: 0, pitch: 0, ads: false, hp: 100, alive: true, guard: false, shield: 0, over: false,
    energy: 3, k, d, a, score: k * 100 + a * 50, streak: 0, lives: 3, away: false, acc: 5, rx: x, rz: z, ryaw: 0, rpitch: 0, speed: 0,
    isMe: id === 'me', foe: false, lastShot: -9, lastHurt: -9, diedAt: -9, spawnedAt: -9 };
  G.players.set(id, p); return p;
}
function roster(mode, opts) {
  const o = opts || {}, teams = C.MODES[mode].teams, horde = mode === 'horde';
  player('me', o.myName || 'Riley', teams ? 1 : 0, 0, 7, 4, 3, 2, 6);
  const tags = [9, 6, 5, 4, 3, 2, 1];
  NAMES.forEach((n, i) => {
    const human = horde ? i < 2 : i === 3 || i === 5;
    const team = teams ? (i < 3 ? 1 : 2) : 0;
    player('p' + i, i === 4 && o.longNames ? 'RookTheUnbreakable' : n, team, human ? 0 : 2, tags[i], 3 + (i * 2) % 5, i % 4, SPOTS[i][0], SPOTS[i][1]);
  });
  const mine = G.players.get('me');
  for (const p of G.players.values()) p.foe = isFoe(mine, p);
}
function base(mode, opts) {
  state.tickers.length = 0;
  G.world = 'sim'; G.role = 'solo'; G.paused = false;
  G.set = { mode, mins: 5, world: 'sim', botCount: 7, botLevel: 2, hit: 'both' };
  G.cfg = { ...DEFAULT_CFG };
  Object.assign(G.input, { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, reload: false, swap: false, gadget: null, board: false, pause: false, touch: true, locked: false });
  G.pose = { ok: false, yaw: 0, pitch: 0, fix: null, acc: 999, heading: null, camera: false, seen: null, anchor: true, err: '' };
  G.net = { code: 'SOLO', status: 'open', ping: 0 };
  resetMatch(); resetSelf(['pulse', 'scatter']);
  roster(mode, opts);
  const s = G.self;
  s.x = 2; s.z = 6; s.yaw = 24; s.energy = 6; s.hp = 100; s.lives = 3; s.ammo.pulse = 19; s.spread = 1.3;
  G.clock.left = 272; G.clock.countdown = 0;
  G.teamScore = { 1: 23, 2: 19 };
  G.ents.turrets = [{ id: 't1', owner: 'me', team: 0, x: -3, z: 0, yaw: 0, hp: 90 }, { id: 't2', owner: 'p4', team: 0, x: 14, z: -6, yaw: 0, hp: 60 }];
  G.ents.drops = [{ id: 'd1', kind: 'energy', x: 8, z: -2, state: 'ground' }, { id: 'd2', kind: 'health', x: -12, z: -16, state: 'falling' }];
  G.players.get('p0').lastShot = G.now - 0.4; G.players.get('p2').lastShot = G.now - 1.2;
  if (mode === 'zone') { G.teamScore = { 1: 64, 2: 71 }; G.ents.zone = { x: 6, z: -8, r: C.MODES.zone.zoneR, owner: 2, cap: 1, prog: 0.55, contested: false }; }
  if (mode === 'horde') { G.ents.wave = { n: 4, left: 9, next: 0 }; s.lives = 2; G.players.get('p0').lives = 1; }
  if (mode === 'team' || mode === 'zone') s.target = null;
}
function phase(to) {
  setPhase('home'); setPhase(to);
  dom.stage.dataset.phase = to;
}
const say = (line) => bus.emit('say', { line, text: C.LINES[line] });
const kill = (by, to, src, head, extra) => {
  const a = G.players.get(by), b = G.players.get(to);
  bus.emit('kill', Object.assign({ by, to, src, head: !!head, streak: 1, assists: [], first: false, mine: by === 'me', me: to === 'me', byName: a ? a.name : null, toName: b ? b.name : null }, extra || {}));
};
const every = (sec, fn) => { const t = { sec, fn, at: 0 }; state.tickers.push(t); return t; };
/** A real pointer press on a HUD control (what a thumb does), without the demo's own gameplay reaction. */
function tapOn(act) {
  const b = dom.hud.querySelector('[data-act="' + act + '"]'); if (!b) return;
  state.synthetic = true;
  b.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerId: 91, pointerType: 'touch' }));
  window.dispatchEvent(new PointerEvent('pointerup', { bubbles: true, pointerId: 91, pointerType: 'touch' }));
  state.synthetic = false;
}
function feedSome() { kill('p0', 'p2', 'pulse'); kill('p3', 'p4', 'nade'); kill('me', 'p1', 'scatter', true); }
function useGadget(id, mine) {
  const g = C.GADGETS[id], s = G.self, by = mine === false ? 'p4' : 'me';
  const from = [s.x, 1.4, s.z], to = [s.x + 3, 0, s.z - 4];
  const e = { by, g: id, from, to, dur: id === 'shield' ? g.dur : id === 'strike' ? g.warn : g.flight, d: [0, 0, -1], speed: g.speed, maxT: 2.3, mine: by === 'me' };
  if (by === 'me' && id === 'shield') s.shield = g.absorb;
  if (by === 'me' && id === 'turret') G.ents.turrets.push({ id: 't' + G.now, owner: 'me', team: 0, x: to[0], z: to[2], yaw: 0, hp: g.hp });
  bus.emit('gadget', e);
}

const SCENES = {
  play() {
    base('ffa'); phase('play'); feedSome();
    const s = G.self; s.hp = 86; s.energy = 8; useGadget('shield'); s.energy = 6; s.shield = 54;
    s.target = { id: 'p2', dist: 18.4, zone: 'body' }; G.players.get('p2').hp = 62;
  },
  team() {
    base('team'); phase('play');
    kill('p1', 'p5', 'volt'); kill('p4', 'p0', 'longshot', true); kill('me', 'p3', 'pulse');
    G.self.energy = 4;
  },
  zone() {
    base('zone'); phase('play'); kill('p5', 'p1', 'rocket'); kill('p0', 'p6', 'pulse');
    G.self.energy = 9; G.self.weapon = 'scatter'; G.self.spread = 4.2; G.self.ammo.scatter = 4;
    every(1.6, () => say('zone_lost'));
  },
  horde() {
    base('horde'); phase('play'); kill('me', 'p4', 'pulse', true); kill('p6', 'p1', 'pulse'); kill('p0', 'p5', 'turret');
    G.self.energy = 10; G.self.slots = ['volt', 'longshot']; G.self.weapon = 'volt'; G.self.ammo = { volt: 27, longshot: 4 }; G.self.spread = 1.9;
    every(1.4, () => bus.emit('wave', { n: 4, count: 12 }));
  },
  lowhp() {
    base('ffa'); phase('play'); feedSome();
    const s = G.self; s.hp = 100; s.ammo.pulse = 5; s.energy = 2; s.target = { id: 'p0', dist: 11, zone: 'head' };
    let n = 0;
    every(0.45, () => {
      s.hp = n ? 22 : 58; n++;
      bus.emit('damage', { to: 'me', by: 'p0', amt: 26, src: 'pulse', zone: 'body', hp: s.hp, absorbed: 0, me: true, mine: false, fromYaw: s.yaw + 118 });
      bus.emit('damage', { to: 'me', by: 'p2', amt: 12, src: 'volt', zone: 'body', hp: s.hp, absorbed: 0, me: true, mine: false, fromYaw: s.yaw - 52 });
    });
    every(0.14, () => bus.emit('hitconfirm', { to: 'p0', zone: 'head', dmg: 18, kill: false, head: true }));
  },
  scope() {
    base('ffa'); phase('play'); feedSome();
    const s = G.self; s.slots = ['longshot', 'volt']; s.weapon = 'longshot'; s.ammo = { longshot: 3, volt: 32 }; s.ads = 1; s.adsOn = true; s.spread = 0.03;
    s.target = { id: 'p4', dist: 46.2, zone: 'head' }; G.input.ads = true;
  },
  blind() {
    base('ffa'); phase('play'); feedSome();
    every(2.2, () => { G.self.blindUntil = G.now + 2.8; bus.emit('blind', { id: 'me', dur: 2.8, me: true }); });
  },
  respawn() {
    base('ffa'); phase('play'); feedSome();
    const s = G.self; s.alive = false; s.hp = 0; s.respawnAt = G.now + 2.9; s.killedBy = 'Kestrel'; G.players.get('me').alive = false;
    kill('p0', 'me', 'longshot', true);
    every(0.1, () => { if (s.respawnAt - G.now < 0.4) s.respawnAt = G.now + 3.4; });
  },
  out() {
    base('horde'); phase('play');
    const s = G.self; s.alive = false; s.hp = 0; s.lives = 0; s.respawnAt = 0; G.players.get('me').alive = false; kill('p5', 'me', 'pulse');
  },
  countdown() {
    base('team'); G.clock.countdown = 2.6; G.clock.left = 300; G.teamScore = { 1: 0, 2: 0 }; phase('countdown');
    for (const p of G.players.values()) { p.k = 0; p.d = 0; p.a = 0; p.score = 0; }
    every(0.1, () => { if (G.clock.countdown < 2.1) G.clock.countdown = 2.9; });
  },
  board() { base('team'); phase('play'); feedSome(); G.input.board = true; G.players.get('p5').alive = false; G.players.get('p2').away = true; },
  boardffa() { base('ffa', { longNames: true }); phase('play'); G.input.board = true; G.net.code = 'KJTM'; G.role = 'host'; },
  ar() {
    base('team'); G.world = 'ar'; G.role = 'host'; G.net.code = 'KJTM';
    G.pose = { ok: true, yaw: 24, pitch: 0, fix: { lat: 1, lon: 1, acc: 6, t: 0 }, acc: 6, heading: 24, camera: true, seen: true, anchor: false, err: '' };
    for (const p of G.players.values()) { p.bot = 0; p.acc = 4 + (p.k % 4) * 3; }
    phase('play'); kill('p4', 'p0', 'pulse'); kill('me', 'p3', 'pulse', true);
    G.self.energy = 5; G.self.target = { id: 'p4', dist: 12.6, zone: 'body' };
  },
  lefty() { SCENES.play(); G.cfg.lefty = true; },
  desk() { SCENES.play(); G.input.locked = true; G.input.touch = false; },
  alert() {
    base('ffa'); phase('play'); feedSome();
    const s = G.self; s.energy = 3; s.target = null;
    every(1.5, () => {
      bus.emit('gadget', { by: 'p4', g: 'nade', from: [10, 1.4, -4], to: [s.x + 2.2, 0, s.z - 3.4], dur: 0.8, mine: false });
      bus.emit('streak', { n: 3, label: 'Triple Tag', line: 'triple' });
      say('lead_taken'); bus.emit('energy', { amt: 2, why: 'tag' });
    });
  },
  empty() { base('ffa'); phase('play'); feedSome(); G.self.ammo.pulse = 0; G.self.energy = 1; G.self.target = null; },
  reload() {
    base('ffa'); phase('play'); feedSome();
    const s = G.self; s.ammo.pulse = 2; s.reloadDur = 1.7; s.reloadUntil = G.now + 0.85;
    every(0.1, () => { if (s.reloadUntil - G.now < 0.6) s.reloadUntil = G.now + 1.0; });
  },
  /** Everything that can be on screen at once, with the longest strings: the overlap test's worst case. */
  stress() {
    base('zone', { longNames: true, myName: 'RileyTheRelentless' }); phase('play');
    const s = G.self; s.hp = 31; s.energy = 10; s.overcharge = 9; s.guard = true; s.shield = 80; s.ammo.pulse = 3;
    G.net.status = 'reconnecting'; G.ents.zone.contested = true;
    s.target = { id: 'p4', dist: 104, zone: 'body' };
    kill('p4', 'me', 'longshot', true); kill('me', 'p4', 'scatter', true); kill('p4', 'p0', 'strike'); kill('me', 'p4', 'turret', true);
    s.target = { id: 'p4', dist: 104, zone: 'body' };
    every(1.2, () => {
      useGadget('shield'); s.shield = 80;
      bus.emit('gadget', { by: 'p4', g: 'strike', from: null, to: [s.x + 3, 0, s.z - 3], dur: 3, mine: false });
      bus.emit('streak', { n: 7, label: 'Unstoppable', line: 'unstoppable' });
      say('strike_in'); bus.emit('energy', { amt: 4, why: 'zone' });
      bus.emit('drop', { op: 'pick', id: 'd1', kind: 'health', x: 0, z: 0, eta: 0, by: 'me', me: true });
    });
  },
  /** The other half of the shared slots: target name + "need energy" prompt instead of confirm + alert. */
  stress2() {
    base('team', { longNames: true, myName: 'RileyTheRelentless' }); phase('play');
    const s = G.self; s.hp = 64; s.energy = 6; s.overcharge = 12; s.ammo.pulse = 11;
    kill('p4', 'p0', 'longshot', true); kill('p1', 'p4', 'rocket'); kill('p4', 'p2', 'flash'); kill('p5', 'p4', 'volt', true);
    s.target = { id: 'p4', dist: 128, zone: 'head' };
    every(1.1, () => {
      tapOn('g:strike');                                         // not enough energy: "Need 7 energy"
      bus.emit('streak', { n: 5, label: 'Rampage', line: 'rampage' });
      say('lead_lost'); bus.emit('energy', { amt: 3, why: 'assist' });
    });
  },
  /** Down in Last stand while the next wave is announced. */
  deadwave() {
    base('horde', { longNames: true }); phase('play');
    const s = G.self; s.alive = false; s.hp = 0; s.lives = 1; s.respawnAt = G.now + 2.9; G.players.get('me').alive = false;
    kill('p4', 'me', 'strike');
    every(0.1, () => { if (s.respawnAt - G.now < 0.4) s.respawnAt = G.now + 3.4; });
    every(1.2, () => { bus.emit('wave', { n: 5, count: 14 }); say('wave'); bus.emit('energy', { amt: 2, why: 'wave' }); });
  },
  icons() { SCENES.play(); sheet(true); },
  /** Money notes on the simple screen: what a tag, a headshot and an assist are worth. */
  cash() { base('ffa'); phase('play'); feedSome(); G.self.target = null; every(2.6, () => kill('me', 'p2', 'pulse')); },
  cashhead() { base('ffa'); phase('play'); G.self.target = null; kill('me', 'p2', 'pulse', true); },      // "+15 Tag", then "+5 Headshot" (photograph with --wait 1300)
  assist() { base('team'); phase('play'); G.self.target = null; every(2.6, () => kill('p0', 'p4', 'volt', false, { assists: ['me'] })); },
  /** Match start with two boosts (and with one): the line that names them shows 0.6 s after "Go" and leaves. */
  boost() { base('ffa'); G.self.boosts = ['armor', 'xp2']; G.self.shield = 30; G.self.target = null; setPhase('home'); setPhase('countdown'); setPhase('play'); dom.stage.dataset.phase = 'play'; },
  boost1() { base('team'); G.self.boosts = ['hands']; G.self.target = null; setPhase('home'); setPhase('countdown'); setPhase('play'); dom.stage.dataset.phase = 'play'; },
  /** Upgraded blasters: the ammo plate names the mark and shows the bigger magazine. */
  mark2() { base('ffa'); phase('play'); feedSome(); resetSelf(['pulse', 'scatter'], [2, 3]); G.self.energy = 6; G.self.ammo.pulse = 21; },
  mark3() { base('ffa'); phase('play'); feedSome(); resetSelf(['longshot', 'volt'], [3, 2]); G.self.energy = 6; },
};

// ---------------------------------------------------------------- modifiers, stepping
function sheet(on) {
  let box = $('dmSheet'); if (box) box.remove();
  if (!on) return;
  box = el('div'); box.id = 'dmSheet';
  dom.hud.querySelectorAll('.h-sprite symbol').forEach((sym) => {
    const id = sym.id, wide = sym.getAttribute('viewBox') !== '0 0 24 24', cell = el('div', wide ? 'wide' : '');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg'), use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', '#' + id); svg.appendChild(use); cell.append(svg, el('span', '', id.replace('hi-', '')));
    box.appendChild(cell);
  });
  dom.stage.appendChild(box);
}
/** Safe-area insets a real phone of this size reports in landscape: notch phones both sides + home bar; a punch-hole
 *  phone ("cut") one side only; the old 16:9 sizes have none, so "sa" gives them a mild one-sided inset. */
function insetsFor(kind) {
  const W = View.w;
  if (kind === 'cut') return { t: 0, r: 0, b: 0, l: 32 };
  if (W >= 900) return { t: 0, r: 59, b: 21, l: 59 };       // 932x430
  if (W >= 830) return { t: 0, r: 47, b: 21, l: 47 };       // 844x390
  if (W >= 700) return { t: 0, r: 44, b: 21, l: 44 };       // 812x375
  return { t: 0, r: 0, b: 0, l: 20 };
}
function safeAreas(kind) {
  const on = !!kind, sa = on ? insetsFor(kind) : { t: 0, r: 0, b: 0, l: 0 };
  state.sa = sa;
  for (const k of ['t', 'r', 'b', 'l']) { if (on) dom.stage.style.setProperty('--sa-' + k, sa[k] + 'px'); else dom.stage.style.removeProperty('--sa-' + k); }
}
function step(spec) {
  const parts = String(spec || 'play').split('.')[0].split('+'), scene = SCENES[parts[0]] ? parts[0] : 'play';
  const mods = {}; parts.slice(1).forEach((m) => { mods[m] = true; });
  state.scene = scene; state.mods = mods;
  sheet(false);
  safeAreas(mods.sa ? 'sa' : mods.cut ? 'cut' : '');
  SCENES[scene]();
  if (mods.lefty) G.cfg.lefty = true;
  if (mods.pro) G.cfg.controls = 'pro';
  if (mods.desk) { G.input.locked = true; G.input.touch = false; }
  if (mods.touch) { G.input.locked = false; G.input.touch = true; }
  if (mods.ar) { G.world = 'ar'; G.pose = { ok: true, yaw: 24, pitch: 0, fix: { lat: 1, lon: 1, acc: 6, t: 0 }, acc: 6, heading: 24, camera: true, seen: null, anchor: false, err: '' }; }
  bg.classList.toggle('ar', G.world === 'ar');
  document.body.classList.toggle('ar', false);     // the stand-in photo is drawn by #dmBg, not by the camera element
  $('dmPause').hidden = true;
  Hud.update(0, G.now);                              // the HUD knows the scene before the scene's events arrive
  for (const t of state.tickers) { t.at = G.now + t.sec; t.fn(); }
  Hud.update(0, G.now); Hud.update(0.016, G.now);
  return scene;
}

// ---------------------------------------------------------------- hands-on: enough of a game to feel the controls
const pauseBox = el('button', '', 'Paused — tap to resume'); pauseBox.id = 'dmPause'; pauseBox.hidden = true; dom.screens.appendChild(pauseBox);
pauseBox.addEventListener('click', () => { ctx.Flow.pause(false); pauseBox.hidden = true; });
const stickEl = el('div'); stickEl.id = 'dmStick'; stickEl.appendChild(el('i'));
const ptr = new Map();
let stickId = null, sx = 0, sy = 0;
function act(name, down) {
  const s = G.self, w = gunOf(s);
  if (name === 'fire') { G.input.fire = down; if (down && !s.ammo[s.weapon]) bus.emit('dry', {}); return; }
  if (name === 'board') { G.input.board = down; return; }
  if (!down) return;
  if (name === 'pause') { ctx.Flow.pause(!G.paused); pauseBox.hidden = !G.paused; return; }
  if (name === 'ads') { s.adsOn = !s.adsOn; G.input.ads = s.adsOn; return; }
  if (name === 'reload') { if (s.alive && s.ammo[s.weapon] < w.mag && s.reloadUntil < G.now) { s.reloadDur = w.reload; s.reloadUntil = G.now + w.reload; } return; }
  if (name === 'swap') { s.weapon = s.slots[0] === s.weapon ? s.slots[1] : s.slots[0]; s.reloadUntil = 0; s.spread = C.WEAPONS[s.weapon].spreadHip; return; }
  if (name.slice(0, 2) === 'g:') { const g = C.GADGETS[name.slice(2)]; if (g && s.alive && s.energy >= g.cost) { s.energy -= g.cost; useGadget(g.id); } }
}
dom.stage.addEventListener('pointerdown', (e) => {
  if (dom.screens.contains(e.target) || state.synthetic || state.real) return;
  const b = e.target.closest ? e.target.closest('[data-act]') : null, zone = !b && e.target.closest && e.target.closest('#stickZone');
  const p = View.point(e.clientX, e.clientY);
  ptr.set(e.pointerId, { act: b ? b.dataset.act : null, x: p.x, y: p.y });
  if (b) act(b.dataset.act, true);
  else if (zone && stickId === null) {
    stickId = e.pointerId; sx = p.x; sy = p.y;
    if (stickEl.parentNode !== zone) zone.appendChild(stickEl);
    const zr = zone.getBoundingClientRect(), zp = View.rot ? { x: zr.top, y: window.innerWidth - zr.right } : { x: zr.left, y: zr.top };
    stickEl.style.left = (p.x - zp.x) + 'px'; stickEl.style.top = (p.y - zp.y) + 'px'; stickEl.style.display = 'block'; stickEl.firstChild.style.transform = '';
  }
  try { dom.stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
});
dom.stage.addEventListener('pointermove', (e) => {
  const q = ptr.get(e.pointerId); if (!q) return;
  const p = View.point(e.clientX, e.clientY), dx = p.x - q.x, dy = p.y - q.y; q.x = p.x; q.y = p.y;
  if (e.pointerId === stickId) {
    let mx = (p.x - sx) / 52, my = (p.y - sy) / 52; const len = Math.hypot(mx, my); if (len > 1) { mx /= len; my /= len; }
    G.input.mx = mx; G.input.mz = -my; stickEl.firstChild.style.transform = 'translate(' + mx * 52 + 'px,' + my * 52 + 'px)';
  } else if (!q.act || q.act === 'fire') { G.self.yaw = U.wrap360(G.self.yaw + dx * 0.3); G.self.pitch = U.clamp(G.self.pitch - dy * 0.2, -60, 60); }
});
const lift = (e) => {
  const q = ptr.get(e.pointerId); if (!q) return; ptr.delete(e.pointerId);
  if (q.act) act(q.act, false);
  if (e.pointerId === stickId) { stickId = null; G.input.mx = G.input.mz = 0; stickEl.style.display = 'none'; }
};
dom.stage.addEventListener('pointerup', lift); dom.stage.addEventListener('pointercancel', lift);
window.addEventListener('keydown', (e) => {
  const list = Object.keys(SCENES), i = list.indexOf(state.scene);
  if (e.key === ']') step(list[(i + 1) % list.length]); else if (e.key === '[') step(list[(i + list.length - 1) % list.length]);
  else if (e.key === 'Tab' && !state.real) { G.input.board = true; e.preventDefault(); }
});
window.addEventListener('keyup', (e) => { if (e.key === 'Tab' && !state.real) G.input.board = false; });

/** demo/hud.input.demo.js hands over the real Input module: it then reads the HUD's controls instead of the stand-in
 *  handlers above, and a few lines of stand-in Client turn G.input into the same reactions. */
function useInput(Input) {
  state.real = true;
  Input.init(ctx); Input.setMode('play');
  state.hook = (dt) => {
    Input.update(dt);
    const inp = G.input, s = G.self;
    if (inp.reload) act('reload', true);
    if (inp.swap) act('swap', true);
    if (inp.gadget) act('g:' + inp.gadget, true);
    if (inp.ads !== s.adsOn) s.adsOn = inp.ads;
    if (inp.lookX || inp.lookY) { s.yaw = U.wrap360(s.yaw + inp.lookX); s.pitch = U.clamp(s.pitch + inp.lookY, -60, 60); }
    $('dmPause').hidden = !G.paused;
  };
}

function sim(dt) {
  const s = G.self, w = gunOf(s), now = G.now;
  if (G.phase === 'play' && !G.paused) G.clock.left = Math.max(0, G.clock.left - dt);
  if (G.phase === 'countdown') G.clock.countdown = Math.max(0, G.clock.countdown - dt);
  for (const t of state.tickers) if (now >= t.at) { t.at = now + t.sec; t.fn(); }
  s.ads = U.clamp(s.ads + (s.adsOn ? 1 : -1) * dt * 7, 0, 1);
  const hip = s.adsOn ? w.spreadAds : w.spreadHip;
  s.spread = Math.max(hip, s.spread - dt * 6);
  if (s.reloadUntil && now >= s.reloadUntil && s.reloadDur) { s.ammo[s.weapon] = w.mag; s.reloadUntil = 0; s.reloadDur = 0; }
  if (G.input.fire && s.alive && s.ammo[s.weapon] > 0 && now >= s.nextFire && !(s.reloadUntil > now)) {
    s.ammo[s.weapon]--; s.nextFire = now + w.gap; s.lastShot = now; s.spread = Math.min(hip + 2.4, s.spread + w.bloom + 0.3);
    if (Math.random() < 0.4) { const head = Math.random() < 0.25; bus.emit('hitconfirm', { to: 'p2', zone: head ? 'head' : 'body', dmg: w.dmg, kill: false, head }); }
  }
  if (G.input.mx || G.input.mz) {
    const y = s.yaw * U.DEG, f = G.input.mz * C.RULES.walk * dt, r = G.input.mx * C.RULES.walk * dt;
    s.x = U.clamp(s.x + Math.sin(y) * f + Math.cos(y) * r, -30, 30); s.z = U.clamp(s.z - Math.cos(y) * f + Math.sin(y) * r, -20, 20);
  }
  if (s.shield > 0 && state.live) s.shield = Math.max(0, s.shield - dt * 9);
  if (state.live) s.energy = Math.min(C.RULES.energyMax, s.energy + dt / 4);
}

// ---------------------------------------------------------------- layout audit (also used by test/e2e/hud.cjs)
function rectOf(node) {
  const r = node.getBoundingClientRect();
  return View.rot ? { x: r.top, y: window.innerWidth - r.right, w: r.height, h: r.width } : { x: r.left, y: r.top, w: r.width, h: r.height };
}
function shown(node) {
  for (let n = node; n && n !== dom.stage; n = n.parentElement) {
    const cs = getComputedStyle(n);
    if (cs.display === 'none' || cs.visibility === 'hidden' || +cs.opacity < 0.05) return false;
  }
  const r = node.getBoundingClientRect(); return r.width > 1 && r.height > 1;
}
const r1 = (v) => Math.round(v * 10) / 10;
function audit() {
  const W = View.w, H = View.h, sa = state.sa, out = { w: W, h: H, rot: View.rot, cls: dom.hud.className, mode: dom.hud.dataset.mode, blocks: [], overlaps: [], small: [], unsafe: [], outside: [], board: null };
  const list = [];
  dom.hud.querySelectorAll('[data-block],[data-act],#stickZone').forEach((n) => {
    if (!shown(n)) return;
    const name = n.id === 'stickZone' ? 'stickZone' : n.dataset.act ? 'act:' + n.dataset.act : n.dataset.block, r = rectOf(n);
    list.push({ name, r, act: n.dataset.act || '' });
    out.blocks.push(name + ' ' + [r1(r.x), r1(r.y), r1(r.w), r1(r.h)].join(','));
    if (n.dataset.act && n.dataset.act !== '' && getComputedStyle(n).pointerEvents !== 'none') {
      if (r.w < 43.95 || r.h < 43.95) out.small.push(name + ' ' + r1(r.w) + 'x' + r1(r.h));
      if (r.x < sa.l - 0.5 || r.y < sa.t - 0.5 || r.x + r.w > W - sa.r + 0.5 || r.y + r.h > H - sa.b + 0.5) out.unsafe.push(name);
    }
    if (name !== 'stickZone' && (r.x < -0.5 || r.y < -0.5 || r.x + r.w > W + 0.5 || r.y + r.h > H + 0.5)) out.outside.push(name);
  });
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j];
    const ox = Math.min(a.r.x + a.r.w, b.r.x + b.r.w) - Math.max(a.r.x, b.r.x), oy = Math.min(a.r.y + a.r.h, b.r.y + b.r.h) - Math.max(a.r.y, b.r.y);
    if (ox > 0.6 && oy > 0.6) out.overlaps.push(a.name + ' x ' + b.name + ' ' + r1(ox) + 'x' + r1(oy));
  }
  const board = $('hudBoard');
  if (board && shown(board)) {
    const r = rectOf(board), hits = [];
    dom.hud.querySelectorAll('[data-act="board"],[data-act="pause"]').forEach((n) => {
      if (!shown(n)) return; const q = rectOf(n);
      if (Math.min(r.x + r.w, q.x + q.w) - Math.max(r.x, q.x) > 0.6 && Math.min(r.y + r.h, q.y + q.h) - Math.max(r.y, q.y) > 0.6) hits.push(n.dataset.act);
    });
    out.board = { rect: [r1(r.x), r1(r.y), r1(r.w), r1(r.h)].join(','), covers: hits, inside: r.x >= 0 && r.y >= 0 && r.x + r.w <= W && r.y + r.h <= H };
  }
  return out;
}

// ---------------------------------------------------------------- run
let last = performance.now();
function frame(t) {
  const dt = Math.min(0.05, Math.max(0, (t - last) / 1000)); last = t;
  G.dt = dt; G.now += dt;
  if (state.hook) state.hook(dt);
  sim(dt);
  Hud.update(dt, G.now);
  requestAnimationFrame(frame);
}
window.__demo = { G, bus, Hud, View, C, ctx, state, step, audit, taps, rectOf, shown, tapOn, useGadget, kill, say, setPhase, useInput };
window.__step = (name) => step(name);
window.__info = () => { const a = audit(); return { size: a.w + 'x' + a.h, rot: a.rot, cls: a.cls, mode: a.mode, overlaps: a.overlaps, small: a.small, unsafe: a.unsafe, outside: a.outside, board: a.board, blocks: a.blocks.length }; };
step(query.get('scene') || 'play');
requestAnimationFrame(frame);
const ready = () => { window.__ready = true; };
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => setTimeout(ready, 60)); else setTimeout(ready, 200);
