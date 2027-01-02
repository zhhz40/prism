// HUD demo: the real Hud module over fake match state and fake bus events, on a CSS backdrop that stands in for the
// 3D yard (mid grey, so contrast is judged honestly) or for a bright, busy camera image (AR).
//   node tools/shot.cjs demo/hud.demo.js --steps play,team,zone,horde,lowhp,scope,blind,respawn,countdown,board,ar,lefty,desk
// Step grammar: <scene>[+mod...][.label]   mods: lefty | ar | desk | pro | radar | sa (the safe areas a phone of this size has) | cut (one-sided punch-hole) | touch
//   scenes: play team zone horde lowhp scope blind respawn out countdown board boardffa ar lefty desk alert empty reload
//           stress stress2 deadwave icons          e.g.  --steps play+sa,team+lefty.small
//           cash cashhead assist (the cash notes) · boost boost1 (boosts line at match start; --wait 1200) · mark2 mark3
//           (ammo plate with an upgrade mark)       extra mod: pro (the pro control scheme)
//           feel round: heal noheal · one oneteam outone outdock outjoin (one-life rounds) · boss bossaim pick perktake
//           armoury round: longshot longshot2 skylark skylark2 cadence cadence2 meridian (scopes, 2 = second step) sight blade
//           places auto100 burst · hitbody hithead hitkill · cross-<style> cross-black cross-open
//           tagged outmark outmarkone (who is out)
//           sun sunlow sunempty sunreload sunnews sunteam sunhorde sunscope sunaim (a match against one bot in the real world: test/e2e/sun.cjs)
//           load floorcd (the lines of real cover beside the HUD: its download, the floor look in the 3-2-1)
//           perks (Last Stand) · endwin endlose enddraw endteam endwave (the end moment) · stress3 stress4
// By hand: open the page (?scene=team+lefty), drag to look, use the buttons; [ and ] change scene.
// test/e2e/hud.cjs drives the same page through window.__demo.
import { nameOf } from '../src/client/dress.js';
import { G, resetSelf, resetMatch, setPhase, isFoe, gunOf } from '../src/core/state.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, DEFAULT_CFG } from '../src/core/store.js';
import * as C from '../src/core/const.js';
import { CROSS_DEFAULT } from '../src/core/crosshair.js';
import * as U from '../src/core/util.js';
import * as Arena from '../src/core/arena.js';
import { Hud } from '../src/hud/hud.js';
import { Pointers } from '../src/hud/pointers.js';
import { Lock } from '../src/render/lock.js';
import { makeFloorAsk, makeLoadLine } from '../src/ui/realcover.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
const tag = (name, o = {}, ...kids) => { const n = document.createElement(name); if (o.class) n.className = o.class; if (o.text) n.textContent = o.text; n.hidden = !!o.hidden; n.append(...kids); return n; };      // h() of the screens, as far as realcover.js needs it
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
Hud.init(ctx); Pointers.init(ctx);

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
  const o = opts || {};
  state.tickers.length = 0; ctx.R = null; Lock.id = Lock.out = Lock.maybe = null; Lock.k = 0;
  G.world = 'sim'; G.role = mode === 'horde' ? 'solo' : 'host'; G.paused = false; G.noHeal = false; G.endAt = 0; G.result = null; state.jump = 0; state.ending = null;
  G.set = { mode, mins: 5, world: 'sim', botCount: 7, botLevel: 2, hit: 'both', lives: o.lives ? 1 : 0 };
  G.cfg = { ...DEFAULT_CFG };
  Object.assign(G.input, { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, reload: false, swap: false, slot: null, zoom: false, inspect: false, gadget: null, board: false, pause: false, touch: true, locked: false });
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
  if (mode === 'horde') { G.ents.wave = { n: 4, left: 9, next: 0, boss: null, perks: { medic: 0, overclock: 0, plating: 0, siphon: 0 }, pick: 0 }; s.lives = 2; G.players.get('p0').lives = 1; }
  if (mode === 'team' || mode === 'zone') s.target = null;
}
/** Me and one real friend of the other side, in the real world. */
function two(name = 'Pink Frog') {
  base('team', { lives: 1 }); G.world = G.set.world = 'ar'; G.set.space = 'room'; G.pose.ok = G.pose.camera = true;
  const foe = [...G.players.values()].find((p) => p.team === 2); two.id = foe.id; foe.bot = 0; foe.name = name; foe.alive = true;
  for (const id of [...G.players.keys()]) if (id !== 'me' && id !== foe.id) G.players.delete(id);
  G.ents.turrets = []; G.ents.drops = []; G.teamScore = { 1: 0, 2: 0 };
}
/** Me, three real friends and a bot in a one-life round in the real world. */
function friends() {
  base('team', { lives: 1 }); G.world = G.set.world = 'ar'; G.set.space = 'yard'; G.pose.ok = G.pose.camera = true; G.ents.turrets = []; G.ents.drops = [];
  const names = ['Mia', 'Noah', 'Lina']; let i = 0;
  for (const p of [...G.players.values()]) if (p.id !== 'me') { if (i < 3) { p.name = names[i++]; p.bot = 0; p.alive = true; } else if (i++ > 3) G.players.delete(p.id); }
  phase('play'); G.clock.left = 118;
}
const duelBoard = (won) => [...G.players.values()].map((p) => ({ id: p.id, name: p.name, team: p.team, bot: 0, k: (p.id === 'me') === won ? 1 : 0, d: (p.id === 'me') === won ? 0 : 1, out: (p.id === 'me') !== won }));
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
/** Player `id` is out and the camera has them: the point over their head is at x, y on the stage. */
function outInView(id, x, y) {
  const p = G.players.get(id); p.alive = false; p.hp = 0; p.diedAt = G.now; G.self.target = null;
  Lock.id = Lock.out = id; Lock.k = 1; Lock.x = x; Lock.y = y; Lock.z = -5; Lock.dist = 5;
  ctx.R = { toScreen(px, py, pz, o) { o.x = px; o.y = py; o.behind = pz > 0; return o; } };
}
/** One-life rounds: these players are out (snap: alive false, lives 0). */
function outNow(ids) { for (const id of ids) { const p = G.players.get(id); p.alive = false; p.lives = 0; p.hp = 0; } }
function tagMeOut(by, src, head) {
  const s = G.self; s.alive = false; s.hp = 0; s.lives = 0; s.respawnAt = 0; s.target = null; outNow(['me']);
  if (by) { s.killedBy = G.players.get(by).name; kill(by, 'me', src, head); }
}
/** Last Stand: a boss wave with the boss as a wave drone record, the way the snap carries it (SPEC 13.3). */
function bossWave(id, frac) {
  const b = C.bossOf(id), hpMax = Math.round(b.hp * 1.35), p = player('b1', b.name.toUpperCase(), 0, 3, 0, 0, 0, 4, -12);
  Object.assign(p, { boss: id, hpMax, hp: Math.round(hpMax * frac), wave: true, foe: true });
  Object.assign(G.ents.wave, { n: 5, left: 4, boss: 'b1' });
  return p;
}
/** The three upgrade targets after a boss: players of normal size with `perk`, standing in front of me. */
function offer(ids, left) {
  ids.forEach((id, i) => { const p = player('u' + i, C.PERKS[id].name.toUpperCase(), 0, 1, 0, 0, 0, 2 + (i - 1) * 2.4, 0); Object.assign(p, { perk: id, hp: 1, wave: true, foe: true }); });
  Object.assign(G.ents.wave, { n: 5, left: 0, next: 0, boss: null, pick: left });
  bus.emit('perk', { op: 'offer', ids: ids.map((x, i) => 'u' + i) });
}
/** The match is decided: the result arrives the way Client hands it over (G.result, G.endAt, phase end). step() calls
 *  it once the scene is on screen, so the fight (and the layout the step asked for) was there until this frame. */
function endWith(result) {
  const board = []; for (const p of G.players.values()) if (!p.wave && !(G.set.mode === 'horde' && p.bot)) board.push({ id: p.id, name: p.name, team: p.team, bot: p.bot, k: p.k, d: p.d, a: p.a, score: p.score, out: !p.alive, w: p.w });
  G.result = Object.assign({ mode: G.set.mode, reason: 'time', winner: { team: 0, id: null, draw: false }, teamScore: { ...G.teamScore }, waves: 0, bosses: 0, secs: 170, board }, result);
  G.endAt = G.now; setPhase('end'); dom.stage.dataset.phase = 'end';
  if (state.holdEnd !== false) every(1.0, () => { G.endAt = G.now; });      // held for a photograph; the e2e sets state.holdEnd = false and lets it run out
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

/** Scoped in with blaster `id` at step lv. */
function aimWith(id, lv) {
  base('ffa'); phase('play'); feedSome();
  resetSelf([id, 'spark']); const m = G.self;
  m.energy = 6; m.ads = 1; m.adsOn = true; m.zoomLv = lv; m.zoom = C.zoomAt(C.WEAPONS[id], lv); m.spread = 0.03; m.target = { id: 'p4', dist: 46.2, zone: 'head' }; G.input.ads = true;
}
/** Takes place n in hand, the way Client does it. */
function take(n) {
  const s = G.self, id = n > 1 ? s.blade || 'edge' : s.slots[n]; if (!id || id === s.weapon) return;
  const from = s.weapon; if (!C.WEAPONS[from].melee) s.lastGun = from;
  s.weapon = id; s.reloadUntil = 0; s.zoomLv = 0; s.adsOn = false; G.input.ads = false; s.spread = C.WEAPONS[id].spreadHip || 0;
  bus.emit('swap', { by: 'me', w: id, from, draw: 0.5, mine: true });
}
function marksOf(kind) {
  base('ffa'); phase('play'); G.self.target = null;
  every(0.12, () => bus.emit('hitconfirm', { to: 'p0', zone: kind === 'head' ? 'head' : 'body', dmg: 18, kill: kind === 'kill', head: kind === 'head' }));
}
/** One scene for each kind of crosshair, "cross-<style>". */
function crossScenes() {
  const out = {}, own = { cross: { color: 1 }, crossdot: { color: 2, gap: 5 }, tee: { color: 3, size: 7 }, circle: { color: 4, size: 8, gap: 0 }, circledot: { color: 0, size: 9, gap: 0, alpha: 7 }, chevron: { color: 5, size: 7 }, dot: {} };
  for (const k in own) out['cross-' + k] = () => { base('ffa'); phase('play'); G.self.target = null; G.cfg.cross = { ...CROSS_DEFAULT, style: k, ...own[k] }; };
  out['cross-black'] = () => { base('ffa'); phase('play'); G.self.target = null; G.cfg.cross = { ...CROSS_DEFAULT, style: 'crossdot', color: 7 }; };
  out['cross-open'] = () => { base('ffa'); phase('play'); G.self.target = null; G.cfg.cross = { ...CROSS_DEFAULT, style: 'cross', move: true }; every(0.05, () => { G.self.spread = 4; }); };
  return out;
}

/** One match against one bot in the real world: 806 x 353 of glass, the radar on, the clock and the score of a good run. */
const duelPose = () => ({ ok: true, yaw: 24, pitch: 0, fix: { lat: 1, lon: 1, acc: 17, t: 0 }, acc: 17, heading: 24, camera: true, seen: null, anchor: false, err: '' });
function duel() {
  base('ffa'); G.world = 'ar'; G.cfg.radar = true; G.pose = duelPose(); G.set.botCount = 1;
  for (const id of [...G.players.keys()]) if (id !== 'me' && id !== 'p4') G.players.delete(id);
  const p = G.players.get('p4'); p.bot = 2; p.k = 0; p.d = 7; G.ents.turrets = []; G.ents.drops = []; phase('play');
  const s = G.self; s.hp = 84; s.ammo.pulse = 24;
}
function feedSun() { kill('me', 'p4', 'nade'); kill('me', 'p4', 'pulse', true); }
/** Bots outside the view: id -> [x on the stage, metres, behind]. */
function edges(at) {
  const s = G.self;
  for (const id in at) {
    const p = G.players.get(id) || player(id, 'Onyx', 0, 1, 0, 0, 0, 0, 0); p.foe = true; p.x = p.rx = s.x + at[id][1]; p.z = p.rz = s.z; p.edge = at[id];
  }
  ctx.R = { toScreen(x, y, z, o) { for (const id in at) { const p = G.players.get(id); if (p && Math.abs(p.rx - x) < 1e-6) { o.x = at[id][0]; o.behind = at[id][2]; } } o.y = 0; return o; } };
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
  /** Two friends and nobody else (SPEC 15.9): the card of the 3-2-1, the score in play, the end of it for each of them; and three friends, where the small line names the last tag. */
  duelcount() { two(); G.clock.walk = false; G.clock.countdown = 2.6; G.clock.left = 180; G.teamScore = { 1: 0, 2: 0 }; phase('countdown'); every(0.1, () => { if (G.clock.countdown < 2.1) G.clock.countdown = 2.9; }); },
  duel() { two(); phase('play'); },
  endduel() { two(); phase('play'); outNow([two.id]); state.ending = { reason: 'last', winner: { team: 1, id: null, draw: false }, board: duelBoard(true) }; },
  endduellose() { two('Maximilian Bo'); phase('play'); outNow(['me']); state.ending = { reason: 'last', winner: { team: 2, id: null, draw: false }, board: duelBoard(false) }; },
  endthree() { two(); const q = { ...G.players.get(two.id), id: 'p9', name: 'Omar', alive: false }; G.players.set('p9', q); G.players.get(two.id).team = 1; phase('play'); kill(two.id, 'p9', 'pulse', false, { byName: 'Pink Frog', toName: 'Omar' }); state.ending = { reason: 'last', winner: { team: 1, id: null, draw: false } }; },
  /** With friends in the real world: the first seconds of the countdown, in which they walk apart. */
  walk() { base('team'); G.set.space = 'room'; G.clock.countdown = 7.6; G.clock.walk = true; G.clock.left = 180; G.teamScore = { 1: 0, 2: 0 }; phase('countdown'); every(0.1, () => { if (G.clock.countdown < 7.1) G.clock.countdown = 7.9; }); },
  countdown() {
    base('team'); G.clock.walk = false; G.clock.countdown = 2.6; G.clock.left = 300; G.teamScore = { 1: 0, 2: 0 }; phase('countdown');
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
  /** I have just tagged somebody (SPEC 13.20): the name and OUT under the dot. */
  tagged() { base('ffa'); phase('play'); G.self.target = null; kill('me', 'p1', 'pulse', true, { first: true }); say('first'); every(1.6, () => kill('me', 'p1', 'pulse', true)); },
  /** A friend in the picture is out: OUT and the seconds over them, for everybody who sees them. */
  outmark() { SCENES.ar(); outInView('p4', View.w * 0.42, View.h * 0.42); kill('p5', 'p4', 'pulse'); },
  outmarkone() { SCENES.outmark(); G.set.lives = 1; },
  // ---- a match in the real world against one bot, the way most players start: what test/e2e/sun.cjs lays over bright pictures
  sun() {
    duel(); feedSun(); const s = G.self; s.overcharge = 7; s.target = { id: 'p4', dist: 18.4, zone: 'body' }; G.players.get('p4').hp = 62;
    edges({ p4: [420, 8, false], t1: [-200, 33, false], t2: [-90, 7, true], t3: [2000, 21, false] });
  },
  sunlow() { duel(); feedSun(); const s = G.self; s.hp = 22; s.ammo.pulse = 6; G.clock.left = 8; s.shield = 24; s.energy = 0.6; s.target = null; },
  sunempty() { duel(); const s = G.self; s.hp = 47; s.ammo.pulse = 0; s.target = null; },
  /** Reloading, held half way for a photograph: shots left, and none. */
  sunreload() { duel(); const s = G.self; s.target = null; s.reloadDur = 600; s.reloadUntil = G.now + 300; },
  sunreload0() { SCENES.sunreload(); G.self.ammo.pulse = 0; },
  sunalert() { duel(); const s = G.self; s.hp = 58; s.target = null; every(1.5, () => bus.emit('gadget', { by: 'p4', g: 'nade', from: [10, 1.4, -4], to: [s.x + 2.2, 0, s.z - 3.4], dur: 0.8, mine: false })); },
  sunnews() { duel(); feedSun(); G.self.target = null; state.jump = 1.2; every(1.6, () => bus.emit('streak', { n: 10, label: 'Legendary', line: 'legendary' })); },
  sunsaid() { duel(); G.self.target = null; kill('p4', 'me', 'pulse'); },
  sunteam() { SCENES.team(); G.world = 'ar'; G.cfg.radar = true; G.pose = duelPose(); G.self.target = { id: 'p3', dist: 31, zone: 'body' }; },
  sunhorde() { SCENES.horde(); G.world = 'ar'; G.cfg.radar = true; G.pose = duelPose(); G.ents.wave.perks = { medic: 1, overclock: 2, plating: 0, siphon: 0 }; const b = bossWave('anvil', 0.64); G.self.target = { id: 'b1', dist: 14.2, zone: 'head' }; b.lastShot = G.now; },
  sunscope() { duel(); feedSun(); const s = G.self; s.slots = ['longshot', 'volt']; s.weapon = 'longshot'; s.ammo = { longshot: 3, volt: 32 }; s.ads = 1; s.adsOn = true; s.zoomLv = 1; s.zoom = 4; s.spread = 0.03; G.input.ads = true; s.target = { id: 'p4', dist: 46.2, zone: 'head' }; },
  /** The sight of a blaster without a glass is up: nothing dark lies behind what steps back. */
  sunaim() { duel(); feedSun(); const s = G.self; s.ads = 1; s.adsOn = true; s.spread = 0.2; G.input.ads = true; s.target = { id: 'p4', dist: 12.4, zone: 'body' }; },
  // ---- armoury round (SPEC 14)
  longshot() { aimWith('longshot', 1); }, longshot2() { aimWith('longshot', 2); }, skylark() { aimWith('skylark', 1); }, skylark2() { aimWith('skylark', 2); },
  cadence() { aimWith('cadence', 1); }, cadence2() { aimWith('cadence', 2); }, meridian() { aimWith('meridian', 1); },
  /** Aiming over the blaster's own lit sight: the HUD's dot makes room. */
  sight() { aimWith('wasp', 1); },
  blade() { base('ffa'); phase('play'); feedSome(); take(2); G.self.target = null; },
  /** Every 2.4 s the next place is taken: the name line, the bright icon, the count of the other one. */
  places() { base('ffa'); phase('play'); feedSome(); resetSelf(['forge', 'hush']); G.self.energy = 6; G.self.target = null; let n = 0; every(2.4, () => take(++n % 3)); },
  auto100() { base('ffa'); phase('play'); resetSelf(['monsoon', 'trident']); G.self.energy = 6; G.self.target = null; },
  burst() { base('ffa'); phase('play'); resetSelf(['trident', 'brute']); G.self.ammo.trident = 6; G.self.ammo.brute = 0; G.self.energy = 6; G.self.target = null; },
  hitbody() { marksOf('body'); }, hithead() { marksOf('head'); }, hitkill() { marksOf('kill'); },
  ...crossScenes(),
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
  /** The real room asks for a look at the floor: the last of all lines (room.js, hud.js floorLine). */
  floor() { base('ffa'); phase('play'); kill('p0', 'p2', 'pulse'); kill('p3', 'p4', 'nade'); G.self.target = null; ctx.mods.Room = { ask: { part: 0.4 }, on: null, read(v) { this.on = v; } }; state.jump = 8; },
  /** The two lines of src/ui/realcover.js that stand over the bare picture beside the HUD: the files of real cover on their way, and the floor look in the 3-2-1. */
  load() { SCENES.sun(); const l = makeLoadLine(tag); l.set({ part: 0.8 }); dom.toasts.replaceChildren(l.el); },
  floorcd() { SCENES.countdown(); const l = makeFloorAsk(tag); l.set(0.4); dom.toasts.replaceChildren(l.el); },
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
  // ---- feel round (SPEC 13.5)
  /** Out of fire: the health plate breathes green while the number climbs. */
  heal() {
    base('ffa'); phase('play'); feedSome();
    const s = G.self; s.hp = 46; s.healing = true; s.target = null;
    every(0.1, () => { s.hp = s.hp >= 92 ? 46 : s.hp + 1.2; });
  },
  /** The final minute against people: no healing, and the clock says so. */
  noheal() { base('ffa'); phase('play'); feedSome(); G.self.target = null; G.self.hp = 71; G.clock.left = 52; G.noHeal = true; every(1.8, () => say('final_min')); },
  /** One-life rounds: who is still in, instead of the tag target. */
  one() { base('ffa', { lives: 1 }); phase('play'); G.set.mins = 3; G.clock.left = 141; outNow(['p1', 'p4', 'p6']); kill('p0', 'p4', 'pulse'); kill('me', 'p1', 'scatter', true); G.self.target = { id: 'p2', dist: 9.4, zone: 'body' }; },
  oneteam() { base('team', { lives: 1 }); phase('play'); G.set.mins = 3; G.clock.left = 96; outNow(['p1', 'p3', 'p4', 'p6']); kill('p5', 'p1', 'volt'); kill('me', 'p3', 'pulse'); },
  /** Tagged out: the card of a one-life round, and (outdock) what is left of it a moment later. */
  outone() { base('ffa', { lives: 1 }); phase('play'); G.clock.left = 118; outNow(['p1', 'p4', 'p6']); kill('p2', 'p4', 'pulse'); tagMeOut('p0', 'longshot', true); },
  /** Friends in the real world (SPEC 15.9): I am out; I came in while the round runs, with the camera still off and then on. */
  outfriends() { friends(); tagMeOut([...G.players.values()].find((p) => p.name === 'Mia').id, 'pulse'); },
  latefriend(on) { friends(); tagMeOut(null); G.pose.camera = on === true; G.clock.left = 72; },
  /** Nobody knows whether it is them in my sights: the loud line says who is out. */
  outloud() { friends(); const p = [...G.players.values()].find((q) => q.name === 'Noah'); phase('play'); outNow([p.id]); G.self.target = null; every(0.1, () => { Lock.maybe = p.id; }); },
  latewatch() { SCENES.latefriend(true); state.jump = 4; },
  outdock() { SCENES.outone(); state.jump = 4; },
  outteam() { base('team', { lives: 1 }); phase('play'); G.clock.left = 77; outNow(['p1', 'p4']); tagMeOut('p5', 'nade'); },
  outjoin() { base('ffa', { lives: 1 }); phase('play'); G.clock.left = 64; outNow(['p1']); tagMeOut(null); },
  /** Last Stand, wave 5: the boss bar under the score block, and the hint the first time. */
  boss() {
    base('horde'); phase('play'); kill('me', 'p4', 'pulse', true);
    const b = bossWave('anvil', 0.64); G.self.target = { id: 'b1', dist: 14.2, zone: 'head' };
    bus.emit('wave', { n: 5, count: 4, boss: 'b1' }); say('boss');
    every(0.4, () => { b.hp = b.hp < b.hpMax * 0.25 ? b.hpMax * 0.64 : b.hp - 9; });
  },
  bossaim() { SCENES.boss(); const s = G.self; s.slots = ['longshot', 'volt']; s.weapon = 'longshot'; s.ammo = { longshot: 3, volt: 32 }; s.ads = 1; s.adsOn = true; s.spread = 0.03; G.input.ads = true; },
  /** The boss is down: three upgrades stand in front of the squad. */
  pick() {
    base('horde'); phase('play'); kill('me', 'b1', 'pulse', true, { toName: 'ANVIL' }); G.ents.wave.perks.medic = 1;
    offer(['overclock', 'plating', 'siphon'], 9.4); say('boss_down'); G.self.target = { id: 'u0', dist: 6, zone: 'body' };
    every(0.2, () => { if (G.ents.wave.pick < 8.6) G.ents.wave.pick = 9.4; });
  },
  perktake() {
    base('horde'); phase('play'); Object.assign(G.ents.wave, { n: 5, left: 0, next: 2.6 }); G.self.target = null;
    Object.assign(G.ents.wave.perks, { medic: 1, overclock: 2 });
    every(2.4, () => bus.emit('perk', { op: 'take', id: 'overclock', by: 'me', at: [2, 1.1, 0] }));
  },
  perks() { base('horde'); phase('play'); kill('me', 'p4', 'volt'); Object.assign(G.ents.wave, { n: 17, left: 11 }); Object.assign(G.ents.wave.perks, { medic: 4, overclock: 3, plating: 2, siphon: 3 }); G.self.target = null; },
  /** The end moment: the result has arrived, the controls are gone, the word stands over the live view. */
  endwin() { base('ffa', { lives: 1 }); phase('play'); feedSome(); outNow(['p0', 'p1', 'p2', 'p3', 'p4', 'p5', 'p6']); state.ending = { reason: 'last', winner: { team: 0, id: 'me', draw: false } }; },
  endlose() { base('ffa'); phase('play'); feedSome(); state.ending = { reason: 'limit', winner: { team: 0, id: 'p0', draw: false } }; },
  enddraw() { base('team'); phase('play'); G.teamScore = { 1: 23, 2: 23 }; state.ending = { winner: { team: 0, id: null, draw: true } }; },
  endteam() { base('team', { lives: 1 }); phase('play'); for (const p of G.players.values()) p.bot = 0; outNow(['p3', 'p4', 'p5', 'p6']); state.ending = { reason: 'last', winner: { team: 1, id: null, draw: false } }; },
  endwave() { base('horde'); phase('play'); kill('p5', 'me', 'pulse'); Object.assign(G.ents.wave.perks, { medic: 2, plating: 1 }); state.ending = { reason: 'dead', waves: 12, bosses: 2 }; },
  /** Last Stand with everything at once: boss and hint, all four upgrades, three status chips, banner, line, toast, alert. */
  stress3() {
    base('horde', { longNames: true, myName: 'RileyTheRelentless' }); phase('play');
    const s = G.self; s.hp = 31; s.overcharge = 9; s.guard = true; s.shield = 80; s.ammo.pulse = 3; s.healing = true; G.net.status = 'reconnecting';
    Object.assign(G.ents.wave.perks, { medic: 12, overclock: 3, plating: 3, siphon: 3 });
    bossWave('colossus', 0.4); s.target = { id: 'b1', dist: 104, zone: 'body' };
    kill('me', 'p4', 'scatter', true); kill('p4', 'p0', 'strike'); kill('me', 'p4', 'turret', true); kill('b1', 'p1', 'pulse');
    every(1.2, () => {
      bus.emit('gadget', { by: 'p4', g: 'strike', from: null, to: [s.x + 3, 0, s.z - 3], dur: 3, mine: false });
      bus.emit('wave', { n: 25, count: 9, boss: 'colossus' }); say('boss');
      bus.emit('drop', { op: 'pick', id: 'd1', kind: 'health', x: 0, z: 0, eta: 0, by: 'me', me: true });
    });
  },
  /** A one-life round in its final minute: the no-healing tab, the count of who is in, banner, line and cash note. */
  stress4() {
    base('ffa', { lives: 1, longNames: true, myName: 'RileyTheRelentless' }); phase('play'); outNow(['p1', 'p6']);
    const s = G.self; s.hp = 44; s.overcharge = 9; s.guard = true; G.net.status = 'reconnecting'; G.noHeal = true; G.clock.left = 9;
    s.target = { id: 'p4', dist: 104, zone: 'head' };
    every(1.2, () => { bus.emit('streak', { n: 7, label: 'Unstoppable', line: 'unstoppable' }); say('final_min'); kill('me', 'p4', 'scatter', true); s.target = { id: 'p4', dist: 104, zone: 'head' }; });
  },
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
  ctx.mods.Room = null;
  sheet(false);
  safeAreas(mods.sa ? 'sa' : mods.cut ? 'cut' : '');
  SCENES[scene]();
  if (mods.lefty) G.cfg.lefty = true;
  if (mods.pro) { G.cfg.controls = 'pro'; G.cfg.radar = true; }      // the pro scheme the way its players keep it: radar on
  if (mods.radar) G.cfg.radar = true;                                 // the simple screen with the radar switched on in Settings
  if (mods.desk) { G.input.locked = true; G.input.touch = false; }
  if (mods.touch) { G.input.locked = false; G.input.touch = true; }
  if (mods.ar) { G.world = 'ar'; G.pose = { ok: true, yaw: 24, pitch: 0, fix: { lat: 1, lon: 1, acc: 6, t: 0 }, acc: 6, heading: 24, camera: true, seen: null, anchor: false, err: '' }; }
  bg.classList.toggle('ar', G.world === 'ar');
  document.body.classList.toggle('ar', false);     // the stand-in photo is drawn by #dmBg, not by the camera element
  $('dmPause').hidden = true;
  Hud.update(0, G.now);                              // the HUD knows the scene before the scene's events arrive
  for (const t of state.tickers) { t.at = G.now + t.sec; t.fn(); }
  Hud.update(0, G.now); Hud.update(0.016, G.now);
  if (state.jump) { G.now += state.jump; Hud.update(0.016, G.now); Hud.update(0.016, G.now); }      // "a moment later"
  if (state.ending) { endWith(state.ending); Hud.update(0.016, G.now); }
  return scene;
}

// ---------------------------------------------------------------- hands-on: enough of a game to feel the controls
const pauseBox = el('button', '', 'Paused — tap to resume'); pauseBox.id = 'dmPause'; pauseBox.hidden = true; dom.screens.appendChild(pauseBox);
pauseBox.addEventListener('click', () => { ctx.Flow.pause(false); pauseBox.hidden = true; });
const ptr = new Map();
function act(name, down) {
  const s = G.self, w = gunOf(s);
  if (name === 'fire') { G.input.fire = down; if (down && !w.melee && !s.ammo[s.weapon]) bus.emit('dry', {}); return; }
  if (name === 'board') { G.input.board = down; return; }
  if (!down) return;
  if (name === 'pause') { ctx.Flow.pause(!G.paused); pauseBox.hidden = !G.paused; return; }
  if (name === 'ads') { if (w.melee) return; s.adsOn = !s.adsOn; G.input.ads = s.adsOn; return; }
  if (name === 'reload') { if (s.alive && !w.melee && s.ammo[s.weapon] < w.mag && s.reloadUntil < G.now) { s.reloadDur = w.reload; s.reloadUntil = G.now + w.reload; } return; }
  if (name === 'swap') { take(s.slots[0] === s.weapon ? 1 : 0); return; }
  if (name.slice(0, 5) === 'slot:') { take(+name[5]); return; }
  if (name.slice(0, 2) === 'g:') { const g = C.GADGETS[name.slice(2)]; if (g && s.alive && s.energy >= g.cost) { s.energy -= g.cost; useGadget(g.id); } }
}
dom.stage.addEventListener('pointerdown', (e) => {
  if (dom.screens.contains(e.target) || state.synthetic || state.real) return;
  const b = e.target.closest ? e.target.closest('[data-act]') : null;
  const p = View.point(e.clientX, e.clientY);
  ptr.set(e.pointerId, { act: b ? b.dataset.act : null, x: p.x, y: p.y });
  if (b) act(b.dataset.act, true);
  try { dom.stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer */ }
});
dom.stage.addEventListener('pointermove', (e) => {
  const q = ptr.get(e.pointerId); if (!q) return;
  const p = View.point(e.clientX, e.clientY), dx = p.x - q.x, dy = p.y - q.y; q.x = p.x; q.y = p.y;
  if (!q.act || q.act === 'fire') { G.self.yaw = U.wrap360(G.self.yaw + dx * 0.3); G.self.pitch = U.clamp(G.self.pitch - dy * 0.2, -60, 60); }
});
const lift = (e) => {
  const q = ptr.get(e.pointerId); if (!q) return; ptr.delete(e.pointerId);
  if (q.act) act(q.act, false);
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
    if (inp.slot !== null) take(inp.slot);
    if (inp.zoom && s.adsOn && C.WEAPONS[s.weapon].zooms) s.zoomLv = s.zoomLv === 2 ? 1 : 2;
    if (inp.inspect) state.inspects = (state.inspects || 0) + 1;
    if (inp.gadget) act('g:' + inp.gadget, true);
    const aim = inp.ads && !C.WEAPONS[s.weapon].melee; if (aim !== s.adsOn) s.adsOn = aim;
    if (inp.lookX || inp.lookY) { s.yaw = U.wrap360(s.yaw + inp.lookX); s.pitch = U.clamp(s.pitch + inp.lookY, -60, 60); }
    $('dmPause').hidden = !G.paused;
  };
}

function sim(dt) {
  const s = G.self, w = gunOf(s), now = G.now;
  if (G.phase === 'play' && !G.paused) G.clock.left = Math.max(0, G.clock.left - dt);
  if (G.phase === 'countdown') G.clock.countdown = Math.max(0, G.clock.countdown - dt);
  const wave = G.ents.wave; if (wave && wave.pick > 0 && G.phase === 'play') wave.pick = Math.max(0, wave.pick - dt);
  for (const t of state.tickers) if (now >= t.at) { t.at = now + t.sec; t.fn(); }
  s.ads = U.clamp(s.ads + (s.adsOn ? 1 : -1) * dt * 7, 0, 1);
  if (s.adsOn && !s.zoomLv) s.zoomLv = 1; if (!s.adsOn && s.ads < 0.1) s.zoomLv = 0;
  s.zoom = 1 + ((s.zoomLv ? C.zoomAt(w, s.zoomLv) || 1 : 1) - 1) * s.ads;
  const hip = s.adsOn ? w.spreadAds : w.spreadHip;
  s.spread = Math.max(hip, s.spread - dt * 6);
  if (s.reloadUntil && now >= s.reloadUntil && s.reloadDur) { s.ammo[s.weapon] = w.mag; s.reloadUntil = 0; s.reloadDur = 0; }
  if (G.input.fire && s.alive && !w.melee && s.ammo[s.weapon] > 0 && now >= s.nextFire && !(s.reloadUntil > now)) {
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
// the simple screen: the place of the weapon in hand lies, unseen, on its number (SPEC 14.4)
const inHand = (a, b) => a.name === 'ammo' && a.r.y < b.r.y + b.r.h && b.act.startsWith('slot:') && dom.hud.classList.contains('simple') && !!dom.hud.querySelector('[data-act="' + b.act + '"].is-in');
function audit() {
  const W = View.w, H = View.h, sa = state.sa, out = { w: W, h: H, rot: View.rot, cls: dom.hud.className, mode: dom.hud.dataset.mode, blocks: [], overlaps: [], small: [], unsafe: [], outside: [], centre: [], board: null };
  const list = [];
  dom.hud.querySelectorAll('[data-block],[data-act]').forEach((n) => {
    if (!shown(n)) return;
    const name = n.dataset.act ? 'act:' + n.dataset.act : n.dataset.block, r = rectOf(n);
    // on the simple screen the score is two lines of their own width: the clock with the news beside it, and the score under them
    const rs = name === 'score' && dom.hud.classList.contains('simple') ? Array.from(n.querySelectorAll('.h-clock, .h-zone, .h-side')).filter(shown).map(rectOf) : [r];
    list.push({ name, r, rs, act: n.dataset.act || '' });
    out.blocks.push(name + ' ' + [r1(r.x), r1(r.y), r1(r.w), r1(r.h)].join(','));
    if (n.dataset.act && n.dataset.act !== '' && getComputedStyle(n).pointerEvents !== 'none') {
      if (r.w < 43.95 || r.h < 43.95) out.small.push(name + ' ' + r1(r.w) + 'x' + r1(r.h));
      if (r.x < sa.l - 0.5 || r.y < sa.t - 0.5 || r.x + r.w > W - sa.r + 0.5 || r.y + r.h > H - sa.b + 0.5) out.unsafe.push(name);
    }
    if ((r.x < -0.5 || r.y < -0.5 || r.x + r.w > W + 0.5 || r.y + r.h > H + 0.5)) out.outside.push(name);
    // the middle of the view (the dot and a thumb's width around it) belongs to the fight: only a card that stops play may sit there
    const card = name === 'end' || name === 'board' || name === 'brief' || (name === 'respawn' && !n.classList.contains('is-dock'));
    if (!card && r.x < W / 2 + 22 && r.x + r.w > W / 2 - 22 && r.y < H / 2 + 22 && r.y + r.h > H / 2 - 22) out.centre.push(name);
  });
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j]; if (inHand(a, b) || inHand(b, a)) continue;
    for (const q of a.rs) for (const k of b.rs) {
      const ox = Math.min(q.x + q.w, k.x + k.w) - Math.max(q.x, k.x), oy = Math.min(q.y + q.h, k.y + k.h) - Math.max(q.y, k.y);
      if (ox > 0.6 && oy > 0.6) out.overlaps.push(a.name + ' x ' + b.name + ' ' + r1(ox) + 'x' + r1(oy));
    }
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
  Hud.update(dt, G.now); Pointers.update(dt, G.now);
  requestAnimationFrame(frame);
}
window.__demo = { nameOf, G, bus, Hud, Pointers, Lock, View, C, ctx, state, step, audit, taps, rectOf, shown, tapOn, useGadget, kill, say, setPhase, useInput };
window.__step = (name) => step(name);
window.__info = () => { const a = audit(); return { size: a.w + 'x' + a.h, rot: a.rot, cls: a.cls, mode: a.mode, overlaps: a.overlaps, small: a.small, unsafe: a.unsafe, outside: a.outside, centre: a.centre, board: a.board, blocks: a.blocks.length }; };
step(query.get('scene') || 'play');
requestAnimationFrame(frame);
const ready = () => { window.__ready = true; };
if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => setTimeout(ready, 60)); else setTimeout(ready, 200);
