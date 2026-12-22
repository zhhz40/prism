// Input without a browser: importing it has no side effects, and every method is safe when there is no DOM
// (other modules' unit tests and tools load it this way). Touch, mouse, keys, pad and gyro: test/e2e/input.cjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { G } from '../../src/core/state.js';
import { bus } from '../../src/core/bus.js';
import { View } from '../../src/core/view.js';
import { DEFAULT_CFG } from '../../src/core/store.js';
import { Input } from '../../src/client/input.js';

const NEUTRAL = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, reload: false, swap: false, pause: false, gadget: null, board: false, touch: false, locked: false };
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

test('play mode, pause events, gyro config and rumble do not throw without a DOM', () => {
  G.cfg = { ...DEFAULT_CFG, gyro: true };
  G.world = 'sim'; G.pose.ok = true; G.pose.yaw = 10; G.pose.pitch = 0;
  Input.setMode('play');
  assert.equal(Input.mode, 'play');
  Input.update(1 / 60, 0);
  G.pose.yaw = 12.5; G.pose.pitch = -1;
  Input.update(1 / 60, 0);
  assert.deepEqual({ ...G.input }, { ...NEUTRAL, lookX: 2.5, lookY: -1 });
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
