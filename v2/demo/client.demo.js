// Client lab: src/client/client.js in a real browser, playing practice matches against the real Host, Bots and Net
// loopback on a fake clock, drawn from above. Everything on screen is read from G and from the bus events the Client
// emits, so this is what the renderers, the HUD and the audio get to work with.
//   node tools/shot.cjs demo/client.demo.js --steps countdown,fight,scatter,gadgets,end,again,ar,heal,onelife,boss,upgrade,taken
// The lab player owns a Pulse Rifle Mk II and has Armor and Fast Hands armed (two Armor, one Fast Hands), so the
// loadout, the boosts and the match pay of SPEC 12.4 are on screen too.
// The feel round (SPEC 13): heal = health growing back, onelife = a one-life round to its end, boss / upgrade / taken =
// Last Stand from the boss wave to the upgrade the squad takes.
// window.__step(name) plays up to a moment worth looking at; window.__info() reports counters and broken invariants.
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';
import { bus } from '../src/core/bus.js';
import { G, resetSelf, resetMatch, setPhase, gunOf } from '../src/core/state.js';
import { Store, newProfile, DEFAULT_CFG } from '../src/core/store.js';
import { stock } from '../src/core/economy.js';
import { createNet } from '../src/net/net.js';
import { Host } from '../src/host/host.js';
import { Bots } from '../src/host/bots.js';
import { Client } from '../src/client/client.js';

const { EYE, WEAPONS, GADGETS, RULES } = C;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const INK = css('--ink'), DIM = css('--dim'), HOT = css('--hot'), FROST = css('--frost'), HOSTILE = css('--hostile'), OK = css('--ok'), WARN = css('--warn'), BASE2 = css('--base-2');
const MONO = css('--mono'), UI = css('--ui'), DISPLAY = css('--display');
const hex = (n) => '#' + n.toString(16).padStart(6, '0');

// ---------------------------------------------------------------------------------------------- the real stack
const Net = createNet(), left = [], errors = [], counts = {}, broken = [];
const Flow = { leave: (why) => left.push(why) };
const ctx = { G, bus, C, Arena, U, Flow, mods: { Net, Host, Bots, Client, Flow, Input: { rumble() {} } }, query: new URLSearchParams('seed=' + (new URLSearchParams(location.search).get('seed') || 11)) };
const guard = (where, fn) => { try { return fn(); } catch (err) { if (errors.length < 8) errors.push(where + ': ' + err.message); return undefined; } };
Net.init(ctx); Host.init(ctx); Client.init(ctx);
Net.onHost = (id, msg) => guard('Host.onMessage', () => Host.onMessage(id, msg));
Net.onClient = (msg) => guard('Client.onMessage ' + msg.t, () => Client.onMessage(msg));
Net.onPeer = (id, what) => Host.onPeer(id, what);
Net.hello = () => Client.hello();
Net.onStatus = (status) => { G.net.status = status; };

/** SPEC section 5: the exact fields of every event the Client emits. */
const SHAPES = {
  shot: 'by,w,o,d,len,pellet,mine,hit', hitconfirm: 'to,zone,dmg,kill,head', damage: 'to,by,amt,src,zone,hp,absorbed,me,mine,fromYaw',
  kill: 'by,to,src,head,streak,assists,first,mine,me,byName,toName', streak: 'n,label,line', spawn: 'id,x,z,yaw,me',
  reload: 'by,w,dur,mine', swap: 'by,w,mine', dry: '', gadget: 'by,g,from,to,dur,d,speed,maxT,mine', boom: 'kind,p,r', blind: 'id,dur,me',
  turret: 'op,id,to,hit', drop: 'op,id,kind,x,z,eta,by,me', zone: 'op,team,x,z,mine', wave: 'n,count,boss', perk: 'op,ids,id,by,at,mine', say: 'line,text', energy: 'amt,why',
  result: 'result', toast: 'text,kind',
};
const tracers = [], marks = [], booms = [], feed = [], thrown = [];
let T = 100, frames = 0;
const note = (text, color) => { feed.push({ text, color, t: T }); if (feed.length > 7) feed.shift(); };
for (const name of Object.keys(SHAPES)) bus.on(name, (e) => {
  counts[name] = (counts[name] || 0) + 1;
  if (Object.keys(e).join(',') !== SHAPES[name] && broken.length < 8) broken.push('shape of ' + name + ': ' + Object.keys(e).join(','));
});
bus.on('shot', (e) => { tracers.push({ e, t: T }); if (tracers.length > 400) tracers.shift(); });
bus.on('hitconfirm', (e) => { const v = G.players.get(e.to); if (v) marks.push({ id: e.to, x: v.rx, z: v.rz, text: e.kill ? 'TAG' : e.head ? 'HEAD' : String(Math.round(e.dmg)), color: e.head ? WARN : HOT, t: T }); });
bus.on('damage', (e) => { if (e.me) marks.push({ x: G.self.x, z: G.self.z, text: '-' + Math.round(e.amt), color: HOSTILE, t: T }); });
bus.on('boom', (e) => booms.push({ e, t: T }));
bus.on('gadget', (e) => { if (e.to) thrown.push({ e, t: T }); });
bus.on('kill', (e) => note(e.byName + ' tagged ' + e.toName + (e.head ? ' (head)' : ''), e.mine ? HOT : e.me ? HOSTILE : DIM));
bus.on('say', (e) => note('“' + e.text + '”', INK));
bus.on('toast', (e) => note(e.text, WARN));
bus.on('streak', (e) => note(e.label.toUpperCase(), HOT));
bus.on('wave', (e) => note('wave ' + e.n + ': ' + e.count + (e.boss ? ' with ' + C.bossOf(e.boss).name : ' drones'), DIM));
bus.on('perk', (e) => {
  note(e.op === 'offer' ? 'upgrades on offer: ' + e.ids.length : e.op === 'take' ? C.PERKS[e.id].name + ' taken' + (e.mine ? ' by me' : '') : 'upgrades gone', OK);
  if (e.op === 'take') booms.push({ e: { kind: 'flash', p: e.at, r: 1.5 }, t: T });
});

function frame(dt = 1 / 60) {
  T += dt; G.now = T; G.dt = dt; frames++;
  Net.update(T);
  guard('Client.update', () => Client.update(dt, T));
  if (Host.active) guard('Host.update', () => Host.update(T));
  Net.flush();
  const inp = G.input; inp.lookX = 0; inp.lookY = 0; inp.reload = false; inp.swap = false; inp.gadget = null;
  check();
}
/** The promises of SPEC 4 that every reader relies on, checked after every frame. */
function check() {
  if (G.phase !== 'countdown' && G.phase !== 'play') return;
  const s = G.self, v = G.players.get(G.meId), bad = (what) => { if (broken.length < 8 && !broken.includes(what)) broken.push(what); };
  for (const k of ['x', 'z', 'yaw', 'pitch', 'speed', 'hp', 'spread', 'kickPitch', 'kickYaw', 'ads', 'energy']) if (!Number.isFinite(s[k])) bad('G.self.' + k + ' is not a number');
  if (v && (v.rx !== s.x || v.rz !== s.z || v.ryaw !== s.yaw)) bad('my player view does not mirror G.self');
  for (const o of G.players.values()) if (![o.rx, o.rz, o.ryaw, o.rpitch, o.speed].every(Number.isFinite)) bad('view of ' + o.id + ' has a non-number');
  if (G.world === 'sim' && s.alive && Arena.blocked('sim', s.x, s.z, C.MOVE_R - 0.02)) bad('I am standing in the fence');
  if (s.slots.some((id) => s.ammo[id] > C.gunAt(id, s.marks[id]).mag)) bad('more rounds than the magazine holds');
  if (typeof s.healing !== 'boolean' || typeof G.noHeal !== 'boolean' || G.endAt !== 0) bad('healing / noHeal / endAt are not what SPEC 13.1 says');
  if (!s.alive && s.lives === 0 && C.livesOf(G.set) && s.respawnAt) bad('a respawn countdown although I am out');
  const w = G.ents.wave;
  if (w && !(C.PERK_IDS.every((id) => Number.isInteger(w.perks[id])) && w.pick >= 0 && (w.boss === null || G.players.has(w.boss)))) bad('G.ents.wave is not sane');
  for (const o of G.players.values()) if (!(o.hpMax > 0) || (o.boss !== null && !C.bossOf(o.boss)) || (o.perk !== null && !C.PERKS[o.perk])) bad('view of ' + o.id + ': boss / hpMax / perk');
}
function run(sec, each) { const n = Math.round(sec * 60); for (let i = 0; i < n; i++) { if (each && each() === false) return false; frame(); } return true; }
const hands = () => { const inp = G.input; inp.mx = 0; inp.mz = 0; inp.fire = false; inp.ads = false; };
const foes = () => [...G.players.values()].filter((v) => v.foe && v.alive && !v.isMe);
const rec = () => Host.H.players.get(G.meId);

function turnTo(x, z, y = 1.1, rate = 420) {
  const s = G.self, d = U.dist2(s.x, s.z, x, z), dt = 1 / 60;
  const dy = U.angDiff(U.bearing(s.x, s.z, x, z), s.yaw), dp = Math.atan2(y - EYE, Math.max(0.5, d)) / U.DEG - s.pitch;
  G.input.lookX = U.clamp(dy, -rate * dt, rate * dt); G.input.lookY = U.clamp(dp, -rate * dt, rate * dt);
  return Math.abs(dy) + Math.abs(dp);
}
function walkTo(x, z) {
  const s = G.self, p = Arena.findPath(G.world, s.x, s.z, x, z)[0] || { x, z }, rel = U.angDiff(U.bearing(s.x, s.z, p.x, p.z), s.yaw) * U.DEG;
  G.input.mz = Math.cos(rel); G.input.mx = Math.sin(rel);
}
function nearest() {
  const s = G.self; let best = null, bd = Infinity;
  for (const v of foes()) { const d = U.dist2(s.x, s.z, v.rx, v.rz); if (d < bd) { bd = d; best = v; } }
  return best;
}
/** A plain player: go to the nearest opponent, face them, sights up when far, trigger down while on target. */
function autoplay(chosen) {
  const s = G.self, v = chosen || nearest();
  hands();
  if (!s.alive || G.phase !== 'play' || !v) return;
  const d = U.dist2(s.x, s.z, v.rx, v.rz);
  if (!Arena.canSee(G.world, s.x, s.z, v.rx, v.rz) || d > WEAPONS[s.weapon].range * 0.8) { walkTo(v.rx, v.rz); turnTo(v.rx, v.rz, 1.1, 240); return; }
  const off = turnTo(v.rx, v.rz);
  G.input.ads = d > 12; G.input.mx = Math.sin(T * 1.3) > 0 ? 0.6 : -0.6; G.input.fire = off < 2.5;
}
async function practice(set, pose) {
  if (Host.active) Host.close();
  Net.close();
  if (G.phase !== 'home') setPhase('home');
  resetMatch(); resetSelf(G.profile.slots);
  G.role = null; G.meId = null; G.world = 'sim'; G.origin = null; G.paused = false;
  Object.assign(G.pose, { ok: false, yaw: 0, pitch: 0, heading: null, fix: null, anchor: true, seen: null }, pose);
  tracers.length = 0; marks.length = 0; booms.length = 0; thrown.length = 0; feed.length = 0;
  await Net.solo(); G.role = 'solo';
  Host.open({ mode: 'ffa', mins: 1.5, world: 'sim', botCount: 3, botLevel: 2, hit: 'both', ...set });
  Net.send(Client.hello()); Net.flush();
  Host.start(); Net.flush();
}

// ---------------------------------------------------------------------------------------------- the picture
const cv = document.createElement('canvas');
cv.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;z-index:50;background:' + css('--base');
document.body.appendChild(cv);
const g = cv.getContext('2d');
let W = 0, H = 0, S = 1, OX = 0, OZ = 0;
const px = (x) => OX + x * S, pz = (z) => OZ + z * S;

function text(str, x, y, color = INK, font = '500 11px ' + MONO, align = 'left') { g.font = font; g.fillStyle = color; g.textAlign = align; g.fillText(str, x, y); }
function drawRange() {
  const A = Arena.ARENA;
  g.fillStyle = BASE2; g.fillRect(px(A.minX), pz(A.minZ), A.w * S, A.d * S);
  g.strokeStyle = 'rgba(226,234,220,.05)'; g.lineWidth = 1; g.beginPath();
  for (let x = A.minX; x <= A.maxX; x += 4) { g.moveTo(px(x), pz(A.minZ)); g.lineTo(px(x), pz(A.maxZ)); }
  for (let z = A.minZ; z <= A.maxZ; z += 4) { g.moveTo(px(A.minX), pz(z)); g.lineTo(px(A.maxX), pz(z)); }
  g.stroke();
  g.strokeStyle = 'rgba(226,234,220,.45)'; g.lineWidth = 2; g.strokeRect(px(A.minX), pz(A.minZ), A.w * S, A.d * S);
}
function drawField() {
  g.strokeStyle = 'rgba(226,234,220,.25)'; g.lineWidth = 1; g.setLineDash([4, 4]);
  g.beginPath(); g.arc(px(0), pz(0), Arena.AR_RADIUS * S, 0, 7); g.stroke(); g.setLineDash([]);
  for (const r of [10, 20, 30, 40]) { g.strokeStyle = 'rgba(226,234,220,.06)'; g.beginPath(); g.arc(px(0), pz(0), r * S, 0, 7); g.stroke(); }
  text('N', px(0), pz(-Arena.AR_RADIUS) + 12, DIM, '700 11px ' + MONO, 'center');
}
function drawEnts() {
  const e = G.ents;
  if (e.zone) { g.strokeStyle = e.zone.owner === 1 ? css('--ember') : e.zone.owner === 2 ? FROST : INK; g.lineWidth = 2; g.beginPath(); g.arc(px(e.zone.x), pz(e.zone.z), e.zone.r * S, 0, 7); g.stroke(); }
  for (const d of e.drops) { g.fillStyle = d.state === 'ground' ? OK : 'rgba(123,227,107,.4)'; g.fillRect(px(d.x) - 4, pz(d.z) - 4, 8, 8); }
  for (const u of e.turrets) {
    const a = u.yaw * U.DEG, mineT = u.owner === G.meId;
    g.fillStyle = mineT ? INK : HOSTILE; g.beginPath(); g.arc(px(u.x), pz(u.z), 5, 0, 7); g.fill();
    g.strokeStyle = g.fillStyle; g.lineWidth = 2; g.beginPath(); g.moveTo(px(u.x), pz(u.z)); g.lineTo(px(u.x) + Math.sin(a) * 11, pz(u.z) - Math.cos(a) * 11); g.stroke();
  }
}
function drawAim() {
  const s = G.self, w = gunOf(s);
  if (!s.alive) return;
  const a0 = (s.yaw - 90 - s.spread) * U.DEG, a1 = (s.yaw - 90 + s.spread) * U.DEG;
  g.fillStyle = 'rgba(255,107,26,.16)'; g.beginPath(); g.moveTo(px(s.x), pz(s.z)); g.arc(px(s.x), pz(s.z), w.range * S, a0, a1); g.closePath(); g.fill();
  if (s.aim.ok) {
    g.strokeStyle = 'rgba(233,238,228,.5)'; g.lineWidth = 1; g.setLineDash([3, 4]); g.beginPath(); g.moveTo(px(s.x), pz(s.z)); g.lineTo(px(s.aim.x), pz(s.aim.z)); g.stroke(); g.setLineDash([]);
    g.strokeStyle = INK; g.beginPath(); g.arc(px(s.aim.x), pz(s.aim.z), 5, 0, 7); g.moveTo(px(s.aim.x) - 8, pz(s.aim.z)); g.lineTo(px(s.aim.x) + 8, pz(s.aim.z)); g.moveTo(px(s.aim.x), pz(s.aim.z) - 8); g.lineTo(px(s.aim.x), pz(s.aim.z) + 8); g.stroke();
  }
}
function drawPlayers() {
  for (const v of G.players.values()) {
    const big = v.boss ? C.bossOf(v.boss).size : 1, up = v.perk ? C.PERKS[v.perk] : null;
    const col = up ? hex(up.tint) : v.boss ? hex(C.bossOf(v.boss).tint) : v.isMe ? INK : v.foe ? HOSTILE : FROST, x = px(v.rx), z = pz(v.rz), a = v.ryaw * U.DEG, r = Math.max(4.5, C.BODY_R * S) * big;
    if (up) { drawUpgrade(v, up, x, z, r, col); continue; }
    if (!v.isMe) { g.strokeStyle = 'rgba(233,238,228,.35)'; g.lineWidth = 1; g.beginPath(); g.arc(px(v.x), pz(v.z), 2.5, 0, 7); g.stroke(); }   // where the last snapshot has them
    g.globalAlpha = v.alive ? 1 : 0.25;
    g.fillStyle = col; g.beginPath(); g.arc(x, z, r, 0, 7); g.fill();
    g.strokeStyle = col; g.lineWidth = 2; g.beginPath(); g.moveTo(x, z); g.lineTo(x + Math.sin(a) * (r + 7), z - Math.cos(a) * (r + 7)); g.stroke();
    if (v.guard) { g.strokeStyle = WARN; g.lineWidth = 1; g.beginPath(); g.arc(x, z, r + 4, 0, 7); g.stroke(); }
    if (G.self.target && G.self.target.id === v.id) { g.strokeStyle = HOT; g.lineWidth = 2; g.strokeRect(x - r - 5, z - r - 5, 2 * r + 10, 2 * r + 10); }
    const bar = 12 * big;
    g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(x - bar, z - r - 9, 2 * bar, 3); g.fillStyle = col; g.fillRect(x - bar, z - r - 9, 2 * bar * U.clamp(v.hp / v.hpMax, 0, 1), 3);
    text(v.name + (v.boss ? '  ' + v.hp + '/' + v.hpMax : v.bot ? ' ·' + v.bot : '') + (!v.alive && C.oneLife(G.set) ? '  OUT' : ''), x, z + r + 12, col, '600 10px ' + MONO, 'center');
    g.globalAlpha = 1;
  }
}
/** An upgrade target is no drone: a six-sided canister in the upgrade's colour, with what it gives. */
function drawUpgrade(v, up, x, z, r, col) {
  g.fillStyle = col; g.beginPath();
  for (let i = 0; i < 6; i++) { const a = i * Math.PI / 3; g.lineTo(x + Math.cos(a) * (r + 2), z + Math.sin(a) * (r + 2)); }
  g.closePath(); g.fill();
  if (G.self.target && G.self.target.id === v.id) { g.strokeStyle = HOT; g.lineWidth = 2; g.strokeRect(x - r - 6, z - r - 6, 2 * r + 12, 2 * r + 12); }
  text(v.name, x, z - r - 8 - 11 * upgrades().indexOf(v), col, '700 10px ' + MONO, 'center');      // they stand close: stack the names
}
function drawEffects() {
  for (const t of tracers) {
    const age = T - t.t, e = t.e; if (age > 0.4) continue;
    g.strokeStyle = e.mine ? HOT : HOSTILE; g.globalAlpha = (1 - age / 0.4) * (e.mine ? 0.9 : 0.6); g.lineWidth = e.mine ? 1.4 : 1;
    g.beginPath(); g.moveTo(px(e.o[0]), pz(e.o[2])); g.lineTo(px(e.o[0] + e.d[0] * e.len), pz(e.o[2] + e.d[2] * e.len)); g.stroke();
    if (e.hit) { g.fillStyle = e.hit.kind === 'world' ? DIM : INK; g.beginPath(); g.arc(px(e.hit.p[0]), pz(e.hit.p[2]), e.hit.kind === 'world' ? 1.5 : 3, 0, 7); g.fill(); }
  }
  g.globalAlpha = 1;
  for (const b of thrown) {
    const age = T - b.t, e = b.e, dur = e.g === 'strike' ? GADGETS.strike.warn + GADGETS.strike.spreadT : e.g === 'turret' ? 0 : (e.dur || 0) + (GADGETS[e.g].fuse || 0);
    if (age > dur) continue;
    g.strokeStyle = WARN; g.lineWidth = 1; g.setLineDash([2, 3]); g.beginPath(); g.arc(px(e.to[0]), pz(e.to[2]), (GADGETS[e.g].radius || 1) * S, 0, 7); g.stroke(); g.setLineDash([]);
    text(GADGETS[e.g].name.toUpperCase(), px(e.to[0]), pz(e.to[2]) - (GADGETS[e.g].radius || 1) * S - 4, WARN, '700 10px ' + MONO, 'center');
  }
  for (const b of booms) {
    const age = T - b.t; if (age > 0.6) continue;
    g.strokeStyle = b.e.kind === 'flash' ? INK : HOT; g.globalAlpha = 1 - age / 0.6; g.lineWidth = 3;
    g.beginPath(); g.arc(px(b.e.p[0]), pz(b.e.p[2]), b.e.r * S * (0.4 + 0.6 * age / 0.6), 0, 7); g.stroke();
  }
  g.globalAlpha = 1;
  for (const m of marks) { const age = T - m.t; if (age > 0.9) continue; g.globalAlpha = 1 - age / 0.9; text(m.text, px(m.x), pz(m.z) - 16 - age * 22, m.color, '800 13px ' + MONO, 'center'); }
  g.globalAlpha = 1;
}
function drawPanel(x) {
  const s = G.self, w = gunOf(s), r = G.result, p = G.profile;
  let y = 30;
  const line = (label, value, color = INK) => { text(label, x, y, DIM, '600 11px ' + MONO); text(String(value), x + 86, y, color, '600 11px ' + MONO); y += 15; };
  text('CLIENT LAB', x, y, INK, '900 24px ' + DISPLAY); y += 20;
  text((G.world === 'ar' ? 'REAL WORLD · ' : 'RANGE · ') + G.set.mode.toUpperCase() + ' · ' + G.phase.toUpperCase(), x, y, HOT, '700 12px ' + UI); y += 18;
  const lives = C.livesOf(G.set), w8 = G.ents.wave;
  line('clock', G.phase === 'countdown' ? 'starts in ' + G.clock.countdown.toFixed(1) : U.fmtClock(G.clock.left) + (G.noHeal ? '   NO HEALING' : ''), G.noHeal ? WARN : INK);
  line('hp / shield', Math.round(s.hp) + ' / ' + Math.round(s.shield) + (s.alive ? (s.healing ? '  + healing' : s.guard ? '  guarded' : '') : s.respawnAt ? '  down, back in ' + Math.max(0, s.respawnAt - T).toFixed(1) : '  out this round'), s.alive ? (s.healing ? OK : INK) : HOSTILE);
  if (lives) line('lives', s.lives + ' of ' + lives + (C.oneLife(G.set) ? '   ' + [...G.players.values()].filter((v) => v.alive).length + ' still in' : ''));
  if (w8) line('wave', w8.n + '  left ' + w8.left + (w8.boss ? '  boss ' + G.players.get(w8.boss).name : '') + (w8.pick ? '  pick ' + w8.pick.toFixed(1) + ' s' : w8.next ? '  next ' + w8.next.toFixed(1) + ' s' : ''), w8.boss ? HOSTILE : INK);
  if (w8) line('upgrades', C.PERK_IDS.filter((id) => w8.perks[id]).map((id) => C.PERKS[id].name + ' x' + w8.perks[id]).join('  ') || 'none', DIM);
  for (const v of upgrades()) line('on offer', C.PERKS[v.perk].name + ': ' + C.PERKS[v.perk].text, hex(C.PERKS[v.perk].tint));
  line('weapon', w.name + ' ' + C.MARKS[w.mk].name + '  ' + s.ammo[w.id] + '/' + w.mag + (s.reloadUntil ? '  reloading ' + s.reloadDur.toFixed(2) + ' s' : ''));
  line('boosts', (s.boosts.map((id) => C.BOOSTS[id].name).join(' + ') || 'none') + '   left ' + C.BOOST_IDS.map((id) => stock(p, id)).join('/'), s.boosts.length ? OK : DIM);
  line('cash', p.cash.toLocaleString('en-US') + (G.set.fair ? '   fair play' : ''));
  line('energy', '●'.repeat(Math.round(s.energy)) + '○'.repeat(Math.max(0, RULES.energyMax - Math.round(s.energy))), OK);
  line('sights', (s.ads * 100).toFixed(0) + '%   spread ' + s.spread.toFixed(2) + '°');
  line('kick', 'up ' + s.kickPitch.toFixed(2) + '°  side ' + s.kickYaw.toFixed(2) + '°');
  line('speed', s.speed.toFixed(2) + ' m/s   yaw ' + s.yaw.toFixed(0) + '°  pitch ' + s.pitch.toFixed(1) + '°');
  line('target', s.target ? s.target.id + '  ' + s.target.dist.toFixed(1) + ' m  ' + s.target.zone : '—', s.target ? HOT : DIM);
  line('aim point', s.aim.ok ? s.aim.dist.toFixed(1) + ' m' : '—');
  line('shots', s.stats.shots + '  hits ' + s.stats.hits + '  heads ' + s.stats.heads);
  y += 4;
  for (const f of feed) { text(f.text.slice(0, 44), x, y, f.color, '600 11px ' + MONO); y += 14; }
  if (r) {
    y = Math.max(y + 6, 300);
    text('RESULT  ' + r.outcome + ' (' + r.reason + (r.secs === undefined ? '' : ', ' + r.secs + ' s') + (r.bosses ? ', ' + r.bosses + ' boss' : '') + ')', x, y, HOT, '700 12px ' + MONO); y += 15;
    text('XP +' + r.xp.gained + '  (level ' + r.xp.levelBefore + ' → ' + r.xp.levelAfter + ')', x, y, HOT, '700 12px ' + MONO); y += 15;
    if (r.pay) { text('CASH +' + r.pay.cash.gained + '  ' + r.pay.cash.parts.map((q) => q.label + ' ' + q.cash).join(', ').slice(0, 31), x, y, OK, '600 11px ' + MONO); y += 14; }
    if (r.xp.unlocked.length) { text('NEW  ' + r.xp.unlocked.join(', ').slice(0, 40), x, y, INK, '600 11px ' + MONO); y += 14; }
    for (const b of r.board.slice(0, 4)) { text((b.name + '          ').slice(0, 9) + ' ' + b.k + ' tags  ' + b.d + ' downs  ' + b.score + '  ' + C.WEAPONS[b.w].cls + (b.out ? '  OUT' : '') + (b.awards.length ? '  ' + b.awards.join(' ') : ''), x, y, b.id === G.meId ? INK : DIM, '600 11px ' + MONO); y += 14; }
  }
}
function draw() {
  const dpr = window.devicePixelRatio || 1;
  W = window.innerWidth; H = window.innerHeight; cv.width = W * dpr; cv.height = H * dpr; g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, W, H);
  const mapW = W - 318, ar = G.world === 'ar';
  S = ar ? Math.min(mapW, H - 20) / (Arena.AR_RADIUS * 2 + 4) : Math.min((mapW - 20) / Arena.ARENA.w, (H - 20) / Arena.ARENA.d);
  OX = 10 + (mapW - 20) / 2; OZ = H / 2;
  if (ar) drawField(); else drawRange();
  drawEnts(); drawAim(); drawEffects(); drawPlayers(); drawPanel(mapW + 8);
}

// ---------------------------------------------------------------------------------------------- the steps
const STEPS = {
  async countdown() { await practice({ mode: 'ffa' }); run(2.2, autoplay); },
  async fight() {
    if (G.phase !== 'countdown' && G.phase !== 'play') await practice({ mode: 'ffa' });
    const had = counts.hitconfirm || 0;
    run(40, () => { autoplay(); return (counts.hitconfirm || 0) < had + 3; });
    run(0.08, autoplay);
  },
  async scatter() {
    if (G.phase !== 'play') await STEPS.fight();
    if (G.self.weapon !== 'scatter') { G.input.swap = true; frame(); }
    run(30, () => { autoplay(); const v = nearest(), s = G.self; G.input.ads = false; return !(v && s.alive && s.target && U.dist2(s.x, s.z, v.rx, v.rz) < 9 && G.input.fire && T >= s.nextFire); });
    run(0.07, autoplay);
  },
  async gadgets() {
    if (G.phase !== 'play') await STEPS.fight();
    run(30, () => { autoplay(); return !(G.self.alive && G.self.aim.ok && G.self.aim.dist > 6); });
    rec().energy = RULES.energyMax; run(0.3, autoplay);
    for (const id of ['nade', 'turret', 'strike']) { rec().energy = RULES.energyMax; run(0.5, autoplay); G.input.gadget = id; frame(); }
    run(GADGETS.nade.flight + GADGETS.nade.fuse + 0.12, autoplay);
  },
  async end() { if (G.phase !== 'play') await STEPS.fight(); run(200, () => { autoplay(); return G.phase !== 'end'; }); run(0.5); },
  /** Play again: practice goes straight to the next countdown, and the armed boosts are used up once more. */
  async again() { if (G.phase !== 'end') await STEPS.end(); Host.rematch(); Net.flush(); run(RULES.countdown + 1.5, autoplay); },
  async ar() {
    await practice({ mode: 'ffa', world: 'ar', botCount: 3, botLevel: 1, mins: 2 }, { ok: true, heading: 0, camera: true });
    run(RULES.countdown + 0.2);
    const had = counts.hitconfirm || 0;
    run(40, () => {
      const s = G.self, v = nearest(); G.input.fire = false;
      if (!v || !s.alive) return;
      const d = U.dist2(s.x, s.z, v.rx, v.rz), err = U.angDiff(U.bearing(s.x, s.z, v.rx, v.rz), G.pose.yaw);
      G.pose.yaw = U.wrap360(G.pose.yaw + U.clamp(err, -4, 4)); G.pose.heading = G.pose.yaw; G.pose.pitch = Math.atan2(1.1 - EYE, d) / U.DEG;
      G.input.fire = Math.abs(err) < 1 && d < WEAPONS[s.weapon].range;
      return (counts.hitconfirm || 0) < had + 4;
    });
    run(0.08);
  },
  /** SPEC 13.1: out of fire for a while, my health grows back (G.self.healing); the final minute stops it (G.noHeal). */
  async heal() {
    await practice({ mode: 'ffa', mins: 3, botCount: 0 });
    run(RULES.countdown + 0.3);
    rec().hp = 35; rec().hurtAt = Host.H.now - RULES.regenDelay + 0.3;
    run(2.4);
  },
  /** SPEC 13.2: one life each. Played to the end: whoever is tagged is out, the last one standing wins. */
  async onelife() {
    await practice({ mode: 'ffa', mins: 3, botCount: 3, lives: 1 });
    run(170, () => { autoplay(); return G.phase !== 'end'; });
    hands(); run(0.4);
  },
  /** SPEC 13.3: Last Stand at its first boss wave; I shoot the boss until the host has confirmed a few hits. */
  async boss() {
    G.test = true;
    await practice({ mode: 'horde', mins: 10 });
    Host.skipToWave(C.BOSS_EVERY);
    G.test = false;
    const hits = () => { const id = G.ents.wave && G.ents.wave.boss; return id ? marks.filter((m) => m.id === id).length : 0; };
    run(60, () => { safe(); autoplay(bossView()); return hits() < 6; });
    run(0.08, () => { safe(); autoplay(bossView()); });
  },
  /** SPEC 13.4: the boss wave is cleared (every drone on its last point) and three upgrades stand in front of me. */
  async upgrade() {
    if (!(G.ents.wave && G.ents.wave.boss)) await STEPS.boss();
    run(240, () => { safe(); for (const p of Host.H.players.values()) if (p.wave && !p.perk && p.alive) p.hp = Math.min(p.hp, 1); autoplay(); return !upgrades().length; });
    hands(); run(1.2, safe);
  },
  /** ... and I tag the middle one: taken for the squad, no tag in the feed. */
  async taken() {
    if (!upgrades().length) await STEPS.upgrade();
    const v = upgrades()[1] || upgrades()[0];
    run(8, () => { safe(); hands(); if (!v) return false; G.input.fire = turnTo(v.rx, v.rz) < 0.5; return (counts.perk || 0) < 2; });
    hands(); run(0.25, safe);
  },
};
const safe = () => { const r = rec(); if (r) r.hp = RULES.hp; };
const bossView = () => (G.ents.wave && G.ents.wave.boss ? G.players.get(G.ents.wave.boss) : null);
const upgrades = () => [...G.players.values()].filter((v) => v.perk);
window.__step = async (name) => { if (STEPS[name]) await STEPS[name](); draw(); };
window.__info = () => ({
  phase: G.phase, world: G.world, frames, simSeconds: +(T - 100).toFixed(1), players: G.players.size, counts, broken, errors, left,
  self: { hp: G.self.hp, shield: G.self.shield, weapon: G.self.weapon, marks: G.self.marks, boosts: G.self.boosts, stats: G.self.stats, alive: G.self.alive, lives: G.self.lives, healing: G.self.healing, respawnAt: G.self.respawnAt },
  set: G.set, noHeal: G.noHeal, endAt: G.endAt, now: G.now, wave: G.ents.wave, special: [...G.players.values()].filter((v) => v.boss || v.perk).map((v) => ({ id: v.id, name: v.name, boss: v.boss, perk: v.perk, hp: v.hp, hpMax: v.hpMax })),
  result: G.result ? { reason: G.result.reason, outcome: G.result.outcome, secs: G.result.secs, bosses: G.result.bosses, board: G.result.board.map((b) => [b.name, b.out, b.w]) } : null, xp: G.result ? G.result.xp : null,
  pay: G.result && G.result.pay ? { cash: G.result.pay.cash.gained, parts: G.result.pay.cash.parts.length, levels: G.result.pay.levels.length } : null,
  stored: (Store.get('profile') || {}).xp, profileXp: G.profile.xp, cash: G.profile.cash, storedCash: (Store.get('profile') || {}).cash, boostsLeft: { ...G.profile.boosts },
});

(async () => {
  G.profile = { ...newProfile(), name: 'Ada', marks: { pulse: 2 }, boosts: { armor: 2, hands: 1 }, use: ['armor', 'hands'] }; G.cfg = { ...DEFAULT_CFG, aimAssist: false }; G.profile.cfg = G.cfg; resetSelf(G.profile.slots);
  if (document.fonts && document.fonts.ready) await document.fonts.ready;
  window.addEventListener('resize', draw);
  draw();
  window.__ready = true;
})();
