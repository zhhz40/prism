// The throw by hand as a plain clock: down, ring, hold, arm, away, empty hand.   node --test test/unit/throwing.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { THROW, M_DOWN, M_PIN, M_ARM, M_LEVER, M_AWAY, M_OVER, BY_HAND, newPrime, beginPrime, letGo, stepPrime, endPrime, stageOf } from '../../src/core/throwing.js';

const near = (a, b, eps, msg) => assert.ok(Math.abs(a - b) <= eps, `${msg || ''} expected ${b}, got ${a}`);
/** Runs a throw at a frame rate; held(t) says whether the button is down. Returns when each moment came. */
function run(held, dt = 1 / 60, most = 20) {
  const p = newPrime(), at = {}, count = {};
  beginPrime(p, 'nade', 10);
  for (let t = dt; t < most && p.on; t += dt) {
    const m = stepPrime(p, 10 + t, held(t));
    for (const [k, bit] of [['down', M_DOWN], ['pin', M_PIN], ['arm', M_ARM], ['lever', M_LEVER], ['away', M_AWAY], ['over', M_OVER]]) if (m & bit) { at[k] = t; count[k] = (count[k] || 0) + 1; }
  }
  for (const k in count) assert.equal(count[k], 1, k + ' comes once');
  return at;
}

test('the owner\'s times: 0.2 s down, 0.45 s for the ring, 0.35 s of empty hand', () => {
  near(THROW.down, 0.2, 1e-9); near(THROW.ready - THROW.down, 0.45, 1e-9); near(THROW.after, 0.35, 1e-9);
  assert.ok(THROW.pin > THROW.down && THROW.pin < THROW.ready, 'the ring comes out inside its own part');
  assert.ok(THROW.wind > 0 && THROW.away > THROW.wind + 0.06 && THROW.away <= 0.3, 'the arm goes back before it comes over, and it is quick');
  assert.deepEqual(Object.keys(BY_HAND), ['nade', 'flash'], 'what a hand throws');
});

test('a tap runs through every step without waiting', () => {
  const at = run(() => false);
  near(at.pin, THROW.pin, 0.02); near(at.away, THROW.ready + THROW.away, 0.02); near(at.over, at.away + THROW.after, 0.03);
  near(at.arm, THROW.ready, 0.02, 'the arm sets off'); assert.ok(at.down < at.pin && at.pin < at.arm && at.arm < at.lever && at.lever <= at.away && at.away < at.over);
});

test('a held button waits, however long, and the throw starts when it is let go', () => {
  const at = run((t) => t < 7.5);
  near(at.pin, THROW.pin, 0.02); near(at.away, 7.5 + THROW.away, 0.03); near(at.over, at.away + THROW.after, 0.03);
});

test('let go while the ring is still coming out: it is thrown as soon as the ring is off, and pressing again changes nothing', () => {
  const at = run((t) => t < 0.3 || (t > 0.4 && t < 5));
  near(at.away, THROW.ready + THROW.away, 0.02);
});

test('stages, for the drawing', () => {
  const p = newPrime();
  assert.equal(stageOf(p), 'off');
  beginPrime(p, 'flash', 3); assert.equal(p.g, 'flash'); assert.equal(stageOf(p), 'down');
  stepPrime(p, 3.3, true); assert.equal(stageOf(p), 'ring');
  stepPrime(p, 4.3, true); assert.equal(stageOf(p), 'hold');
  stepPrime(p, 4.4, false); assert.equal(stageOf(p), 'arm');
  stepPrime(p, 4.4 + THROW.away + 0.01, false); assert.equal(stageOf(p), 'after'); assert.equal(p.out, true);
  stepPrime(p, 5.5, false); assert.equal(stageOf(p), 'off'); assert.equal(p.on, false); assert.equal(p.g, null);
});

test('one long frame loses no moment, and never throws while the button is held', () => {
  const p = newPrime();
  beginPrime(p, 'nade', 0);
  assert.equal(stepPrime(p, 3, true), M_DOWN | M_PIN);
  assert.equal(stepPrime(p, 9, false), M_ARM, 'let go is counted from the frame that saw it');
  assert.equal(stepPrime(p, 12, false), M_LEVER | M_AWAY | M_OVER);
});

test('put away: the clock stops, nothing more comes, and it can start again', () => {
  const p = newPrime();
  beginPrime(p, 'nade', 0); stepPrime(p, 0.5, true); endPrime(p);
  assert.equal(p.on, false); assert.equal(stepPrime(p, 5, false), 0);
  beginPrime(p, 'nade', 6); letGo(p);
  assert.equal(p.out, false); assert.equal(stageOf(p), 'down');
  near(p.go, THROW.ready, 1e-9);
});
