// Input without a browser: importing it has no side effects, and every method is safe when there is no DOM
// (other modules' unit tests and tools load it this way). Touch, mouse, keys, pad and motion aim: test/e2e/input.cjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { G } from '../../src/core/state.js';
import { bus } from '../../src/core/bus.js';
import { View } from '../../src/core/view.js';
import { DEFAULT_CFG } from '../../src/core/store.js';
import { Input } from '../../src/client/input.js';

const NEUTRAL = { mx: 0, mz: 0, lookX: 0, lookY: 0, aimX: 0, fire: false, ads: false, reload: false, swap: false, pause: false, gadget: null, board: false, touch: false, locked: false };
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
  Object.assign(G.input, { mx: 0.5, mz: -1, lookX: 3, lookY: -2, fire: true, ads: true, reload: true, swap: true, pause: true, gadget: 'nade', board: true });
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
