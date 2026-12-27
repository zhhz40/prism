// Pictures that do not come evenly: a browser that holds the page at 30 may leave 17, 50 and now and then 67 ms between two of them. What moves on the screen has to be
// where it would be with a picture every 33 ms: the weapon in the hands, the other figures, their legs, what flies.   node --test test/unit/beats.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { cutFrame, LONGEST, angDiff } from '../../src/core/util.js';
import { HELD, critStep, lagTarget } from '../../src/render/viewmodel.js';
import { Playback } from '../../src/client/playback.js';
vm.runInThisContext(fs.readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'));
const src = (f) => fs.readFileSync(new URL('../../src/' + f, import.meta.url), 'utf8');

const B = 1000 / 60, CLOCKS = { even: [2, 2], turns: [1, 3], ragged: [1, 3, 4, 2, 1, 1] };              // beats of a 60 Hz screen between two pictures; every list is an even number of twos long
/** The pictures of one clock: f(t, seen, real) for each, t in seconds; both clocks have one at every whole 12 beats. */
function play(list, secs, f) { let n = 0; for (let i = 0; n < secs * 60 - 1e-9; i++) { const k = list[i % list.length]; n += k; const c = cutFrame(k * B); f(n / 60, c.seen, c.real); } }
/** A hand that looks round: slow sweeps and quick corrections, degrees. */
const hand = (t) => 38 * Math.sin(t * 0.9) + 9 * Math.sin(t * 3.1 + 1) + 2.2 * Math.sin(t * 7.3);

test('how a picture is cut: the rules step at most 50 ms, what is only drawn gets the whole time, and a stall is not caught up', () => {
  const of = (ms) => { const c = cutFrame(ms); return [c.slices, +(c.step * 1000).toFixed(1), +(c.seen * 1000).toFixed(1), +(c.real * 1000).toFixed(1)]; };
  assert.deepEqual([of(16.7), of(33.4), of(50)], [[1, 16.7, 16.7, 16.7], [1, 33.4, 33.4, 33.4], [1, 50, 50, 50]]);
  assert.deepEqual(of(50.4), [1, 50.4, 50.4, 50.4], 'three beats by a clock that is a little off are not worked out twice'); assert.deepEqual(of(66.8), [2, 33.4, 66.8, 66.8]); assert.deepEqual(of(150), [3, 50, 100, 150]); assert.deepEqual(of(900), [5, 50, 100, 250]); assert.deepEqual(of(-3), [1, 1, 1, 1]);
});

test('the weapon trails a turn alike, however the pictures come: within a twentieth of a degree', () => {
  const at = (list) => { const s = { x: 0, v: 0 }, out = new Map(); let was = hand(0); play(list, 12, (t, seen) => { const y = hand(t); critStep(s, lagTarget(angDiff(y, was) / seen, HELD.maxYaw, false), HELD.w, seen); was = y; out.set(Math.round(t * 60), s.x); }); return out; };
  const even = at(CLOCKS.even); for (const how of ['turns', 'ragged']) { let worst = 0, n = 0; for (const [k, x] of at(CLOCKS[how])) if (even.has(k) && k > 60) { n++; worst = Math.max(worst, Math.abs(x - even.get(k))); } assert.ok(n > 100 && worst < 0.05, `${how}: ${worst.toFixed(3)} degrees apart (${n} pictures)`); }
});

test('nobody shortens the time of a picture behind the loop: weapon, figures, tracers and props take all of LONGEST', () => {
  assert.equal(LONGEST, 0.1); for (const f of ['render/viewmodel.js', 'render/actors.js', 'render/fx.js', 'render/props.js']) assert.ok(/\bLONGEST\b/.test(src(f)), f); assert.match(src('main.js'), /cutFrame\(/);
});

test('a figure that walks is where the clock says in every picture, and covers the ground of the time since the last one', () => {
  for (const [how, list] of Object.entries(CLOCKS)) {
    const p = new Playback(), v = {}, V = 3; let next = 0, was = null; p.newest = 0;
    play(list, 8, (t, seen, real) => { while (next <= t) { p.push(next, V * next, 0, 0, 0, t); next += 1 / 20; } p.step(v, t, real); if (t > 4 && was) { const v2 = (v.rx - was.x) / (t - was.t); assert.ok(Math.abs(v2 - V) < 0.12, `${how}: ${v2.toFixed(2)} m/s at ${t.toFixed(2)}`); } was = { x: v.rx, t }; });
  }
});

test('legs keep the pace of the body with every clock', async () => {
  const M = await import('../../src/render/troopmove.js'), text = fs.readFileSync(new URL('../../assets/trooper-pack.js', import.meta.url), 'utf8'); M.setBind(JSON.parse(text.slice('window.PT_TROOPER='.length, text.lastIndexOf(';'))));
  const ROWS = new Float32Array(M.count() * 12), SP = 2.8;
  for (const [how, list] of Object.entries(CLOCKS)) {
    const a = { x: 0, z: 0, size: 1, bodyYaw: 0, legYaw: 20, tw: 0.35, pitch: 0, spd: SP, dirX: 0, dirZ: -1, moveW: 1, phase: 0, ads: 1, alert: 1, hurt: 0, flinch: 0, flinchK: 0, pushX: 0, pushZ: 1, hitZone: 'body', kickSide: 1, yawRate: 0, accX: 0, accZ: 0, crouch: 0, brace: 0, seed: 0.37, boss: null, downWay: 0, downAt: 1, pt: new Float32Array(21), mo: M.memory() };
    let feet = null, slid = 0, far = 0; play(list, 6, (t, seen) => { a.z -= SP * seen; a.phase = (a.phase + SP * seen / M.stride(SP)) % 1; M.move(a, ROWS, seen, t + 1, 9, false, 0); const f = a.mo.feet.map((q) => ({ x: q.x, z: q.z, k: q.k })); if (feet && t > 2) f.forEach((q, i) => { if (q.k < 0 && feet[i].k < 0) slid = Math.max(slid, Math.hypot(q.x - feet[i].x, q.z - feet[i].z)); far = Math.max(far, Math.hypot(q.x - a.x, q.z - a.z)); }); feet = f; });
    assert.equal(slid, 0, how + ': a foot that is down stays where it is'); assert.ok(far < 0.9, `${how}: a foot is ${far.toFixed(2)} m away`);
  }
});

/* main.js's own loop over the slices of one picture, run with whatever modules a test hands in */
const SLICES = /for \(let i = 1; i <= slices; i\+\+\) \{[\s\S]*?\n    \}\n/.exec(src('main.js'))[0];
const slicesOf = (G, mods) => { const run = new Function('cut', 'now', 'G', 'step', 'Input', 'Sensors', 'Net', 'Client', `const { real, slices } = cut, d = cut.step; ${SLICES}`), no = { update() {} }; return (cut, now) => run(cut, now, G, (name, f) => f(), mods.Input || no, mods.Sensors || no, no, mods.Client || no); };
const LONG = [1, 3, 1, 4, 2, 1, 5, 1, 3, 6, 1, 1, 4, 2];                       // with beats of 67, 83 and 100 ms: two slices of the rules

test('the view turns as far as the phone in every picture, also in the long ones, and the training range hears of that very turn', async () => {
  const { createSensors } = await import('../../src/client/sensors.js'), was = [globalThis.window, globalThis.document, Object.getOwnPropertyDescriptor(globalThis, 'navigator')], L = {}, clock = { t: 50 };
  const W = { isSecureContext: true, addEventListener: (t, f) => { (L[t] = L[t] || []).push(f); }, removeEventListener() {}, DeviceOrientationEvent: function () {}, setTimeout, clearTimeout }; W.self = W.top = W;
  globalThis.window = W; globalThis.document = { hidden: false, addEventListener() {} }; Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { maxTouchPoints: 5 } });
  const G = { pose: {}, self: {}, players: new Map(), phase: 'play', role: 'solo' }, S = createSensors({ now: () => clock.t }), RATE = 90;                 // degrees a second
  try {
    S.init({ G, View: { screenAngle: () => 90, rot: false } }); const up = S.prep({ motion: true }); await new Promise((r) => setTimeout(r, 5)); let told = 50, turn = null; const heard = [];
    const until = (t) => { while (told + 1 / 60 <= t) { told += 1 / 60; clock.t = told; for (const f of L.deviceorientation || []) f({ type: 'deviceorientation', alpha: ((-RATE * told) % 360 + 360) % 360, beta: 0, gamma: -85, absolute: false }); } clock.t = t; };
    const Input = { update() { heard.push(turn === null ? 0 : angDiff(G.pose.turn, turn)); turn = G.pose.turn; } }, loop = slicesOf(G, { Input, Sensors: { update: (d, now) => S.update(d, now) } });
    until(51); await up; let t = 51, yaw = null, n = 0, long = 0;
    for (let round = 0; round < 6; round++) for (const k of LONG) {
      t += k / 60; until(t + 0.05); clock.t = t; heard.length = 0; const cut = cutFrame(k * B); loop(cut, t); if (yaw !== null && round) { const by = angDiff(G.pose.yaw, yaw), want = RATE * k / 60; n++; if (cut.slices > 1) long++; assert.ok(Math.abs(by - want) < 0.05, `${Math.round(k * B)} ms: the view turned by ${by.toFixed(2)}, the phone by ${want.toFixed(2)}`); assert.ok(Math.abs(heard.reduce((a, b) => a + b, 0) - want) < 0.05, 'the range: ' + heard); } yaw = G.pose.yaw;
    }
    assert.ok(n > 60 && long > 15);
  } finally { S.stop(); [globalThis.window, globalThis.document] = was; if (was[2]) Object.defineProperty(globalThis, 'navigator', was[2]); }
});

test('a shot goes where the dot was in the picture the player saw, however far the phone turns until the next one', async () => {
  const [{ Client }, { bus }, { G, resetSelf, resetMatch, setPhase }, { DEFAULT_CFG, newProfile }, C, Arena, U] = await Promise.all(['client/client.js', 'core/bus.js', 'core/state.js', 'core/store.js', 'core/const.js', 'core/arena.js', 'core/util.js'].map((f) => import('../../src/' + f)));
  const sent = [], P = (id, o) => ({ id, name: id, team: 0, bot: 0, skin: 'stock', w: 'pulse', x: 0, z: 0, yaw: 0, pitch: 0, ads: false, hp: 100, alive: true, guard: false, shield: 0, over: false, energy: 3, k: 0, d: 0, a: 0, score: 0, streak: 0, lives: 0, away: false, acc: 0, ...o });
  if (G.phase !== 'home') setPhase('home'); resetMatch(); G.role = 'guest'; G.meId = null; G.cfg = { ...DEFAULT_CFG, aimAssist: false }; G.profile = { ...newProfile(), name: 'Ada' }; G.profile.cfg = G.cfg;
  G.input = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, gadget: null, gadgetHold: null, touch: true }; G.pose = { ok: true, yaw: 10, pitch: 0, roll: 0, heading: null, fix: null, acc: 999, camera: true, seen: null, anchor: true, err: '' }; resetSelf();
  Client.init({ G, bus, C, Arena, U, Flow: {}, mods: { Net: { send: (m) => sent.push({ ...m }) }, Input: { rumble() {} } }, query: new URLSearchParams('seed=7'), wall: () => 0 });
  const set = { ...G.set, world: 'ar', mode: 'ffa' }; Client.onMessage({ t: 'welcome', id: 'me', ver: C.VERSION, set, phase: 'lobby', hid: 1 });
  let t = 100, hold = false; const RATE = 90, yawAt = (s) => U.wrap360(RATE * s), loop = slicesOf(G, { Client, Input: { update() { G.input.fire = hold; } }, Sensors: { update: (d, now) => { G.pose.yaw = yawAt(now); } } });
  const picture = (k) => { t += k / 60; const c = cutFrame(k * B); loop(c, t); G.now = t; Client.shown(t); return G.self.yaw; };
  G.now = t; Client.onMessage({ t: 'phase', phase: 'countdown', n: 1, set, countdown: 3, origin: null }); Client.onMessage({ t: 'snap', left: 200, players: [P('me')], ents: { turrets: [], drops: [], zone: null, wave: null }, score: { 1: 0, 2: 0 } }); Client.onMessage({ t: 'ev', e: [{ k: 'spawn', id: 'me', x: 0, z: 0, yaw: 0 }] }); Client.onMessage({ t: 'phase', phase: 'play', n: 1, set, origin: null });
  for (let i = 0; i < 90; i++) picture(1); let shots = 0, long = 0;
  for (let round = 0; round < 5; round++) for (const k of LONG) { const saw = G.self.yaw; sent.length = 0; hold = G.self.ammo[G.self.weapon] > 0; const now = picture(k); if (!hold) for (let i = 0; i < 200 && !(G.self.ammo[G.self.weapon] > 0); i++) picture(1);
    for (const m of sent.filter((q) => q.t === 'fire')) { shots++; if (k > 3) long++; const off = Math.abs(angDiff(m.yaw, saw + G.self.sprayX)); assert.ok(off < 1.2, `${Math.round(k * B)} ms: the dot was at ${saw.toFixed(1)}, the shot went to ${m.yaw}, the next picture looks at ${now.toFixed(1)}`); } }
  assert.ok(shots > 20 && long > 4, shots + ' shots, in long pictures ' + long); if (G.phase !== 'home') setPhase('home'); resetMatch(); G.pose.ok = false;
});

test('main.js draws first and then tells the Client which picture is on the glass', () => { const m = src('main.js'), at = (s) => m.indexOf(s); assert.ok(at("'Engine.render', () =>") > 0 && at('Client.shown(now)') > at("'Engine.render', () =>")); });
