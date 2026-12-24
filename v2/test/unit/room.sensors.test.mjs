// What real cover asks of the sensors and the person finder: the pose at a moment that has passed, a measured camera delay, and "I cut out my picture in this frame".
import test from 'node:test';
import assert from 'node:assert/strict';
import { createSensors, cameraPose } from '../../src/client/sensors.js';
import { Vision } from '../../src/client/vision.js';

/** A phone without a page: the listeners are caught, the clock is ours. */
function phone() {
  const L = {}, on = (t, f) => { (L[t] = L[t] || []).push(f); }, clock = { t: 50 };
  const W = { isSecureContext: true, addEventListener: on, removeEventListener() {}, DeviceOrientationEvent: function () {}, DeviceMotionEvent: function () {}, setTimeout, clearTimeout }; W.self = W.top = W;
  const was = [globalThis.window, globalThis.document, Object.getOwnPropertyDescriptor(globalThis, 'navigator')];
  globalThis.window = W; globalThis.document = { hidden: false, addEventListener() {} }; Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { maxTouchPoints: 5 } });
  const G = { pose: {}, self: {}, players: new Map(), phase: 'menu', role: 'solo' }, S = createSensors({ now: () => clock.t }); S.init({ G, View: { screenAngle: () => 90, rot: false } });
  const send = (alpha, type = 'deviceorientation') => { for (const f of L[type] || []) f({ type, alpha, beta: 0, gamma: -85, absolute: type !== 'deviceorientation' }); };
  return { S, G, clock, send, L, end() { [globalThis.window, globalThis.document] = was; Object.defineProperty(globalThis, 'navigator', was[2]); } };
}

test('Sensors.poseAt: where the camera looked a moment ago, smooth across north', async () => {
  const p = phone(); try {
    const o = {}; assert.equal(p.S.poseAt(50, o), false, 'no reading yet');
    const up = p.S.prep({ motion: true }); await new Promise((r) => setTimeout(r, 10)); for (let i = 0; i <= 60; i++) { p.clock.t = 50 + i / 60; p.send((10 - i + 360) % 360); } await up; p.S.update(1 / 60, p.clock.t);
    const at = (t) => { assert.equal(p.S.poseAt(t, o), true); return o.yaw; }, start = cameraPose(10, 0, -85, 90).yaw;
    for (const back of [0, 0.1, 0.25, 0.5]) assert.ok(Math.abs(((at(51 - back) - start - (60 - back * 60)) % 360 + 540) % 360 - 180) < 0.2, back + ' s ago: ' + o.yaw);
    assert.ok(Math.abs((at(51) - at(50.5)) - 30) < 0.2, 'no jump at 360'); assert.ok(Math.abs(o.pitch - cameraPose(10, 0, -85, 90).pitch) < 0.01); assert.equal(typeof o.turn, 'number'); assert.equal(typeof o.roll, 'number');
  } finally { p.S.stop(); p.end(); }
});
test('Sensors.cameraDelay: a measured delay replaces the guess, within reason', () => {
  const p = phone(); try { assert.ok(Math.abs(p.S.cameraDelay() - 0.08) < 1e-9); p.S.cameraDelay(0.11); assert.ok(Math.abs(p.S.cameraDelay() - (0.11 + 1 / 30)) < 0.002, String(p.S.cameraDelay())); p.S.cameraDelay(NaN); assert.ok(p.S.cameraDelay() > 0.1); p.S.cameraDelay(3); assert.ok(p.S.cameraDelay() <= 0.2); } finally { p.end(); }
});
test('Vision.cutAt starts as "never"', () => { assert.ok(Vision.cutAt < 0); });
