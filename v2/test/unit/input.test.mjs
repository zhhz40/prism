// Input without a browser: importing it has no side effects, and every method is safe when there is no DOM
// (other modules' unit tests and tools load it this way). Touch, mouse, keys, pad and motion aim: test/e2e/input.cjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { G, resetSelf } from '../../src/core/state.js';
import { bus } from '../../src/core/bus.js';
import { View } from '../../src/core/view.js';
import { GADGET_IDS } from '../../src/core/const.js';
import { DEFAULT_CFG } from '../../src/core/store.js';
import { Input } from '../../src/client/input.js';
import { beginPrime, endPrime } from '../../src/core/throwing.js';

const NEUTRAL = { mx: 0, mz: 0, lookX: 0, lookY: 0, aimX: 0, fire: false, ads: false, reload: false, swap: false, slot: null, zoom: false, inspect: false, pause: false, gadget: null, gadgetHold: null, board: false, touch: false, locked: false };
const ctx = { G, bus, View, Flow: { pause(on) { G.paused = !!on; bus.emit('pause', { on: G.paused }); } }, dom: {}, mods: {} };

test('before init every method is a safe no-op', () => {
  assert.equal(Input.mode, 'menu');
  Input.update(1 / 60, 0);
  Input.setMode('play');
  assert.equal(Input.mode, 'menu');
  assert.equal(Input.rumble(30), false);
});

test('without a DOM, update publishes the exact neutral G.input of SPEC 4.5', () => {
  const fields = Object.keys(G.input).sort();
  Input.init(ctx);
  Object.assign(G.input, { mx: 0.5, mz: -1, lookX: 3, lookY: -2, fire: true, ads: true, reload: true, swap: true, slot: 1, zoom: true, inspect: true, pause: true, gadget: 'nade', board: true });
  Input.update(1 / 60, 0);
  assert.deepEqual({ ...G.input }, NEUTRAL);
  assert.deepEqual(Object.keys(G.input).sort(), fields);
});

test('the phone itself is the aim on the training range: its turn is published 1:1 as aimX, with no setting', () => {
  G.cfg = { ...DEFAULT_CFG, sens: 2.5, invertY: true };
  assert.equal('gyro' in DEFAULT_CFG, false, 'there is no gyro switch any more: motion aim is simply how a phone aims');
  G.world = 'sim'; G.pose.ok = true; G.pose.yaw = 10; G.pose.pitch = 0;
  Input.setMode('play');
  assert.equal(Input.mode, 'play');
  Input.update(1 / 60, 0);
  assert.deepEqual({ ...G.input }, NEUTRAL, 'the first reading is the reference');
  G.pose.yaw = 12.5; G.pose.pitch = -1;
  Input.update(1 / 60, 0);
  assert.deepEqual({ ...G.input }, { ...NEUTRAL, aimX: 2.5 }, 'never scaled by sensitivity; the tilt is read from the pose by the Client');
  Input.update(1 / 60, 0);
  assert.deepEqual({ ...G.input }, NEUTRAL, 'holding still adds nothing');
  ctx.Flow.pause(true);
  G.pose.yaw = 20;
  Input.update(1 / 60, 0);
  assert.deepEqual({ ...G.input }, NEUTRAL);
  ctx.Flow.pause(false);
  bus.emit('spawn', { id: 'x', me: true }); bus.emit('kill', { me: true }); bus.emit('swap', { mine: true }); bus.emit('resize', { w: 800, h: 400, rot: 0 });
  assert.equal(Input.rumble(30), false);
  assert.equal(Input.rumble([10, 20, 10]), false);
  Input.setMode('menu');
  Input.update(1 / 60, 0);
  assert.deepEqual({ ...G.input }, NEUTRAL);
  G.cfg = null; G.pose.ok = false;
});

test('on the training range your own steps walk you forward; there is no joystick (the owner’s rule: two main buttons)', () => {
  G.cfg = { ...DEFAULT_CFG }; G.world = 'sim'; G.pose.ok = true; G.pose.yaw = 0; G.pose.pitch = 0; G.pose.turn = null; G.pose.steps = true;
  Input.setMode('play');
  Input.update(1 / 60, 0); assert.deepEqual([G.input.mx, G.input.mz], [0, 1], 'stepping: forward at a full walk');
  G.pose.steps = false; Input.update(1 / 60, 0); assert.deepEqual([G.input.mx, G.input.mz], [0, 0], 'standing still');
  G.pose.steps = true; G.world = 'ar'; Input.update(1 / 60, 0); assert.equal(G.input.mz, 0, 'in the real world your place is your place');
  G.world = 'sim'; ctx.Flow.pause(true); Input.update(1 / 60, 0); assert.equal(G.input.mz, 0, 'paused'); ctx.Flow.pause(false);
  G.pose.ok = false; Input.update(1 / 60, 0); assert.equal(G.input.mz, 0, 'no motion aim: not a phone in the hand');
  Input.setMode('menu'); Input.update(1 / 60, 0); G.pose.steps = false; G.cfg = null; G.world = 'sim';
});

test('motion aim keeps up on a slow device, and a re-centred sensor is not a turn', () => {
  G.cfg = { ...DEFAULT_CFG };
  G.world = 'sim'; G.pose.ok = true; G.pose.yaw = 0; G.pose.pitch = 0; G.paused = false;
  Input.setMode('play');
  Input.update(1 / 60, 0);
  G.pose.yaw = 80;                                     // 80 degrees in one 16 ms frame: no hand does that, the sensor re-centred
  Input.update(1 / 60, 0);
  assert.equal(G.input.aimX, 0);
  G.pose.yaw = 84;
  Input.update(1 / 60, 0);
  assert.equal(G.input.aimX, 4, 'the turn after the jump counts again');
  G.pose.yaw = 144;                                    // 60 degrees over a 250 ms frame (a slow phone): a real, quick turn
  Input.update(0.25, 0);
  assert.equal(G.input.aimX, 60);
  // one slow frame cut into slices (main.js): the reading changes once, the turn must not be lost or doubled
  G.pose.yaw = 190;
  let sum = 0;
  for (let i = 0; i < 5; i++) { Input.update(0.05, 0); sum += G.input.aimX; }
  assert.equal(sum, 46);
  G.world = 'ar'; G.pose.yaw = 200;
  Input.update(1 / 60, 0);
  assert.equal(G.input.aimX, 0, 'in the real world the Client reads the pose itself');
  G.world = 'sim'; G.pose.ok = false;
  Input.update(1 / 60, 0);
  assert.equal(G.input.aimX, 0);
  Input.setMode('menu');
  G.cfg = null;
});

test('motion aim on the range follows the phone, not the compass: slow north corrections never turn the view', () => {
  G.cfg = { ...DEFAULT_CFG };
  G.world = 'sim'; G.paused = false; Object.assign(G.pose, { ok: true, yaw: 40, turn: 300, pitch: 0 });
  Input.setMode('play');
  Input.update(1 / 60, 0);
  G.pose.yaw = 43;                                     // the compass nudged the heading; the phone did not move
  Input.update(1 / 60, 0);
  assert.equal(G.input.aimX, 0);
  G.pose.yaw = 49; G.pose.turn = 306;                  // the phone turned six degrees
  Input.update(1 / 60, 0);
  assert.equal(G.input.aimX, 6);
  G.pose.turn = null; G.pose.yaw = 60;                 // a pose without the compass-free turn (older sensors code, tests): the heading is used
  Input.update(1 / 60, 0); Input.update(1 / 60, 0);
  G.pose.yaw = 62;
  Input.update(1 / 60, 0);
  assert.equal(G.input.aimX, 2);
  Input.setMode('menu'); G.pose.ok = false; G.pose.turn = null; G.cfg = null;
});

/** The few browser objects Input touches for the mouse capture, enough to drive it without a browser. */
function fakeBrowser() {
  const hear = () => { const on = {}; return { on, addEventListener(type, fn) { (on[type] = on[type] || []).push(fn); }, removeEventListener(type, fn) { on[type] = (on[type] || []).filter((f) => f !== fn); } }; };
  const fire = (target, type, ev) => (target.on[type] || []).slice().forEach((fn) => fn(ev || {}));
  const asked = [], gl = { requestPointerLock() { asked.push('lock'); } };
  const doc = Object.assign(hear(), { pointerLockElement: null, activeElement: null, head: { appendChild() {} }, createElement: () => ({}),
    exitPointerLock() { asked.push('free'); doc.pointerLockElement = null; fire(doc, 'pointerlockchange'); } });
  const old = { window: globalThis.window, document: globalThis.document, navigator: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };
  globalThis.window = hear(); globalThis.document = doc;
  Object.defineProperty(globalThis, 'navigator', { value: { userActivation: { isActive: true } }, configurable: true, writable: true });
  const stage = Object.assign(hear(), { contains: () => false });
  return { asked, gl, stage, send: (type, ev) => fire(globalThis.window, type, ev), wheel: (ev) => fire(stage, 'wheel', ev), touch: (type, ev) => fire(stage, type, ev),
    /** The browser grants (or takes away) the capture. */
    capture(on) { doc.pointerLockElement = on ? gl : null; fire(doc, 'pointerlockchange'); },
    restore() { globalThis.window = old.window; globalThis.document = old.document; if (old.navigator) Object.defineProperty(globalThis, 'navigator', old.navigator); else delete globalThis.navigator; } };
}

test('while the second-chance card stands the mouse is never captured; taking it brings mouse look back (SPEC 13.16)', () => {
  const b = fakeBrowser();
  try {
    G.cfg = { ...DEFAULT_CFG }; G.paused = false; G.chance = null; G.role = 'solo';
    Input.init({ ...ctx, dom: { stage: b.stage, gl: b.gl } });
    Input.setMode('play');
    b.capture(true);
    Input.update(1 / 60, 0);
    assert.equal(G.input.locked, true, 'the mouse is captured for play');
    G.chance = { secs: 8, cost: 150, how: null, adUsed: false };
    bus.emit('chance', { op: 'offer', secs: 8, cost: 150 });
    assert.deepEqual(b.asked, ['free'], 'the card gets the cursor');
    ctx.Flow.pause(true); ctx.Flow.pause(false);          // P twice, or Esc and a click on Resume, or the window lost and found again
    assert.deepEqual(b.asked, ['free'], 'a resume under the card does not take the cursor back');
    b.capture(true);                                      // a capture asked for just before the card came up is granted late
    assert.deepEqual(b.asked, ['free', 'free'], 'a capture that arrives while the card stands is handed back');
    ctx.Flow.pause(true); ctx.Flow.pause(false);
    assert.deepEqual(b.asked, ['free', 'free'], 'and it stays that way however often the run is paused');
    G.chance = null;
    bus.emit('chance', { op: 'take', how: 'cash', paid: 150 });
    assert.deepEqual(b.asked, ['free', 'free', 'lock'], '"Carry on" taken: mouse look is asked for again, once');
    b.capture(true);
    Input.update(1 / 60, 0);
    assert.equal(G.input.locked, true);
    // turned down, or the seconds ran out: nothing is asked for, also not by a later resume
    G.chance = { secs: 8, cost: 150, how: null, adUsed: false };
    bus.emit('chance', { op: 'offer', secs: 8, cost: 150 });
    ctx.Flow.pause(true); ctx.Flow.pause(false);
    G.chance = null;
    bus.emit('chance', { op: 'gone', how: null, paid: 0 });
    ctx.Flow.pause(true); ctx.Flow.pause(false);
    assert.deepEqual(b.asked, ['free', 'free', 'lock', 'free'], 'a run that ended at the card never captures the mouse again');
    Input.setMode('menu');
  } finally { G.chance = null; G.cfg = null; G.paused = false; G.role = null; Input.init(ctx); b.restore(); }
});

test('keys and the wheel pick places, the last blaster, the scope step and a look at the blaster (SPEC 14.4)', () => {
  const b = fakeBrowser(), was = G.self;
  const next = () => { Input.update(1 / 60, 0); const i = G.input; return { slot: i.slot, swap: i.swap, zoom: i.zoom, inspect: i.inspect, gadget: i.gadget }; };
  const key = (code, extra) => { b.send('keydown', { code, preventDefault() {}, ...extra }); return next(); };
  const none = { slot: null, swap: false, zoom: false, inspect: false, gadget: null };
  try {
    G.cfg = { ...DEFAULT_CFG, controls: 'pro' }; G.paused = false; resetSelf(); G.self.slots = ['longshot', 'pulse']; G.self.weapon = 'longshot';
    Input.init({ ...ctx, dom: { stage: b.stage, gl: b.gl } });
    Input.setMode('play');
    for (let i = 0; i < 3; i++) for (const k of ['Digit', 'Numpad']) { assert.deepEqual(key(k + (i + 1)), { ...none, slot: i }); assert.deepEqual(next(), none, 'one frame'); }
    assert.deepEqual(key('Digit2', { repeat: true }), none);
    assert.deepEqual(key('KeyQ'), { ...none, swap: true });
    assert.deepEqual(key('KeyF'), { ...none, inspect: true });
    GADGET_IDS.forEach((id, i) => assert.deepEqual(key('Digit' + (i + 4)), { ...none, gadget: id }));
    G.cfg.controls = 'simple';
    assert.equal(key('Digit4').gadget, null, 'gear other than the grenade stays with the pro controls');
    b.stage.contains = () => true;
    let at = 1000;
    const real = performance.now, turn = (deltaY) => { at += 400; performance.now = () => at; b.wheel({ deltaY, target: { nodeType: 1 }, preventDefault() {} }); return next(); };
    try {
      assert.equal(turn(1).slot, 1, 'the wheel goes on to the next place'); assert.equal(turn(-1).slot, 2, 'and back round to the blade');
      G.self.weapon = G.self.blade; assert.equal(turn(1).slot, 0);
      G.self.weapon = 'longshot'; b.send('keydown', { code: 'ShiftLeft', preventDefault() {} }); next();
      assert.deepEqual(turn(1), { ...none, zoom: true }, 'while aiming it is the next scope step');
      G.self.weapon = 'pulse'; assert.deepEqual(turn(1), none, 'a blaster with one step has none');
    } finally { performance.now = real; }
    Input.setMode('menu');
  } finally { G.cfg = null; G.self = was; Input.init(ctx); b.restore(); }
});

/** A finger on a HUD button with this data-act, 40 px square with its middle at 100, 100. */
function thumb(b, act, id = 5) {
  const el = { nodeType: 1, dataset: { act }, closest: () => el, setAttribute() {}, removeAttribute() {}, getBoundingClientRect: () => ({ left: 80, top: 80, right: 120, bottom: 120, width: 40, height: 40 }) };
  const ev = (type, x, y) => ({ type, pointerId: id, pointerType: 'touch', width: 30, height: 30, clientX: x, clientY: y, target: el, preventDefault() {} });
  return { down: (x = 100, y = 100) => b.touch('pointerdown', ev('pointerdown', x, y)), move: (x, y) => b.send('pointermove', ev('pointermove', x, y)),
    up: (x = 100, y = 100) => b.send('pointerup', ev('pointerup', x, y)), cancel: () => b.send('pointercancel', ev('pointercancel', 100, 100)),
    lost: () => b.touch('lostpointercapture', { ...ev('lostpointercapture', 100, 100), target: b.stage }) };
}

test('a grenade is held as long as its button is: thumb, key and pad; sliding off lets go', () => {
  const b = fakeBrowser(), was = G.self;
  b.stage.contains = () => true;
  const next = () => { Input.update(1 / 60, 0); return [G.input.gadget, G.input.gadgetHold]; };
  try {
    G.cfg = { ...DEFAULT_CFG }; G.paused = false; resetSelf();
    Input.init({ ...ctx, dom: { stage: b.stage, gl: b.gl } });
    Input.setMode('play');
    const t = thumb(b, 'g:nade');
    t.down(); assert.deepEqual(next(), ['nade', 'nade']); assert.deepEqual(next(), [null, 'nade'], 'pressed once, held on');
    t.move(112, 108); assert.deepEqual(next(), [null, 'nade'], 'a thumb that rolls stays on it');
    t.up(); assert.deepEqual(next(), [null, null]);
    t.down(); t.up(); assert.deepEqual(next(), ['nade', null], 'a tap shorter than a frame is still a press');
    t.down(); next(); t.move(100, 10); assert.deepEqual(next(), [null, null], 'slid off the button'); t.move(100, 100); assert.deepEqual(next(), [null, null], 'and back on is no new press'); t.up();
    b.send('keydown', { code: 'KeyG', preventDefault() {} }); assert.deepEqual(next(), ['nade', 'nade']);
    b.send('keydown', { code: 'KeyG', repeat: true, preventDefault() {} }); assert.deepEqual(next(), [null, 'nade'], 'the key repeats, the press does not');
    b.send('keyup', { code: 'KeyG' }); assert.deepEqual(next(), [null, null]);
    G.cfg.controls = 'pro';
    b.send('keydown', { code: 'Digit8', preventDefault() {} }); const id = GADGET_IDS[4]; assert.deepEqual(next(), [id, id], 'the pro keys too'); b.send('keyup', { code: 'Digit8' }); assert.deepEqual(next(), [null, null]);
    G.cfg.controls = 'simple'; G.cfg.nade = false;
    b.send('keydown', { code: 'KeyG', preventDefault() {} }); assert.deepEqual(next(), [null, null], 'grenades switched off'); b.send('keyup', { code: 'KeyG' });
    Input.setMode('menu');
  } finally { G.cfg = null; G.self = was; Input.init(ctx); b.restore(); }
});

test('the phone takes the touch away: that is no letting go, the grenade is put away', () => {
  const b = fakeBrowser(), was = G.self, heard = [];
  const off = bus.on('away', () => heard.push(1));
  b.stage.contains = () => true;
  const next = () => { Input.update(1 / 60, 0); return [G.input.gadget, G.input.gadgetHold]; };
  try {
    G.cfg = { ...DEFAULT_CFG }; G.paused = false; resetSelf();
    Input.init({ ...ctx, dom: { stage: b.stage, gl: b.gl } });
    Input.setMode('play');
    const t = thumb(b, 'g:nade');
    t.down(); next(); t.cancel(); t.lost(); assert.equal(heard.length, 1, 'said once'); assert.deepEqual(next(), [null, null]);
    t.down(); next(); t.lost(); assert.equal(heard.length, 2, 'only the capture is lost: nobody let go either');
    t.down(); next(); b.send('touchcancel', { type: 'touchcancel', touches: [] }); assert.equal(heard.length, 3); assert.deepEqual(next(), [null, null]);
    t.down(); t.cancel(); assert.deepEqual(next(), [null, null], 'taken away before the frame saw it: never pressed');
    heard.length = 0;
    t.down(); next(); t.up(); t.lost(); t.down(); next(); t.move(100, 10); t.cancel(); assert.equal(heard.length, 0, 'let go, or slid off, before'); next();
    thumb(b, 'reload').down(); thumb(b, 'reload').cancel(); assert.equal(heard.length, 0, 'any other button'); next();
    const u = thumb(b, 'g:nade', 6); t.down(); u.down(); next(); next(); t.cancel(); assert.equal(heard.length, 0, 'another finger still holds it'); assert.deepEqual(next(), [null, 'nade']); u.up();
    Input.setMode('menu');
  } finally { off(); G.cfg = null; G.self = was; Input.init(ctx); b.restore(); }
});

test('other gear pressed with a grenade in the hand lets go of nothing, nor does a second finger on the same button', () => {
  const b = fakeBrowser(), was = G.self;
  b.stage.contains = () => true;
  const next = () => { Input.update(1 / 60, 0); return [G.input.gadget, G.input.gadgetHold]; };
  try {
    G.cfg = { ...DEFAULT_CFG, controls: 'pro' }; G.paused = false; resetSelf();
    Input.init({ ...ctx, dom: { stage: b.stage, gl: b.gl } });
    Input.setMode('play');
    const nade = thumb(b, 'g:nade', 1), again = thumb(b, 'g:nade', 2), flash = thumb(b, 'g:flash', 3), shield = thumb(b, 'g:shield', 4), prime = G.self.prime;
    nade.down(); assert.deepEqual(next(), ['nade', 'nade']); beginPrime(prime, 'nade', 0);
    for (const o of [shield, flash]) { o.down(); assert.equal(next()[1], 'nade'); assert.equal(next()[1], 'nade'); o.up(); assert.equal(next()[1], 'nade'); }
    const heard = [], off = bus.on('away', () => heard.push(1)); shield.down(); next(); shield.cancel(); assert.equal(next()[1], 'nade'); assert.equal(heard.length, 0, 'the touch on other gear is taken away: the grenade stays'); off();
    again.down(); next(); again.up(); assert.equal(next()[1], 'nade', 'the first finger still has it');
    b.send('keydown', { code: 'KeyG', preventDefault() {} }); next(); nade.up(); assert.equal(next()[1], 'nade', 'a key holds it as well'); b.send('keyup', { code: 'KeyG' }); assert.equal(next()[1], null);
    endPrime(prime);
    // a thumb left on one button from before does not let go of the next one
    nade.down(); next(); flash.down(); assert.deepEqual(next(), ['flash', 'flash']); beginPrime(prime, 'flash', 0); assert.equal(next()[1], 'flash'); flash.up(); assert.notEqual(next()[1], 'flash'); nade.up(); endPrime(prime);
    // both inside one frame: they are reported one after the other, each held when it comes
    nade.down(); flash.down(); assert.deepEqual(next(), ['nade', 'nade']); assert.equal(next()[0], 'flash'); nade.up(); flash.up(); next();
    Input.setMode('menu');
  } finally { G.cfg = null; G.self = was; Input.init(ctx); b.restore(); }
});

test('the page hidden or the window left is said out loud, so a grenade in the hand is put away and not thrown', () => {
  const b = fakeBrowser(), was = G.self, heard = [];
  const off = bus.on('away', () => heard.push(G.input.gadgetHold));
  try {
    G.cfg = { ...DEFAULT_CFG }; G.paused = false; G.role = 'guest'; resetSelf();
    Input.init({ ...ctx, dom: { stage: b.stage, gl: b.gl } });
    Input.setMode('play');
    b.send('keydown', { code: 'KeyG', preventDefault() {} }); Input.update(1 / 60, 0);
    b.send('blur'); assert.equal(heard.length, 1);
    Input.update(1 / 60, 0); assert.equal(G.input.gadgetHold, null);
    Input.setMode('menu'); b.send('blur'); assert.equal(heard.length, 1, 'not from a menu');
  } finally { off(); G.role = null; G.cfg = null; G.self = was; Input.init(ctx); b.restore(); }
});

test('the scope is held, not switched: "Tap to scope" is a setting and it is off for a new player (SPEC 13.18)', () => {
  assert.equal(DEFAULT_CFG.scopeTap, false);
  assert.equal(DEFAULT_CFG.controls, 'simple');
  assert.equal(DEFAULT_CFG.nade, true);
});

test('a shot does not cut off what the phone says about a tag: a pattern plays to its end, short knocks wait (SPEC 13.20)', () => {
  const b = fakeBrowser(), was = performance.now, took = []; let t = 1e6;
  Object.defineProperty(globalThis.navigator, 'vibrate', { value: (v) => { took.push(v); return true; }, configurable: true, writable: true });
  performance.now = () => t;
  try {
    G.cfg = { ...DEFAULT_CFG, haptics: true };
    assert.equal(Input.rumble(13), true);
    assert.equal(Input.rumble([45, 45, 170]), true, 'the tag');
    for (let i = 0; i < 3; i++) { t += 80; assert.equal(Input.rumble(13), false, 'a shot ' + 80 * (i + 1) + ' ms after it'); }
    t += 30; assert.equal(Input.rumble(13), true, '270 ms: it is over');
    Input.rumble([45, 45, 170]); assert.equal(Input.rumble([300, 90, 300, 90, 520]), true, 'I am out: that is more, and it is said at once');
    t += 1250; assert.equal(Input.rumble(45), false); assert.equal(Input.rumble(120), true, 'a long one is not a knock');
    assert.deepEqual(took, [13, [45, 45, 170], 13, [45, 45, 170], [300, 90, 300, 90, 520], 120]);
    t += 3000; took.length = 0; Input.rumble([300, 90, 300]); assert.equal(Input.rumble(0), true, '0 is no knock, it means stop'); assert.equal(Input.rumble(13), true, 'and nothing plays any more');
    assert.deepEqual(took, [[300, 90, 300], 0, 13]);
  } finally { performance.now = was; delete globalThis.navigator.vibrate; G.cfg = null; b.restore(); }
});
