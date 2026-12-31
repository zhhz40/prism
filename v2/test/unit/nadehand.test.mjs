// The hands of a throw (src/render/nadehand.js): the pure timeline, on the clock of core/throwing.js.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { THROW, newPrime, beginPrime, stepPrime, endPrime } from '../../src/core/throwing.js';
import { newHands, throwHands, PULL, HOLD, initHands, stepHands, handGuns, handPoint, handThrew, handProbe, dropHands, handGear, leverPoint } from '../../src/render/nadehand.js';
import { stagePoint } from '../../src/render/viewmodel.js';

vm.runInThisContext(fs.readFileSync(new URL('../../vendor/three.min.js', import.meta.url), 'utf8'));   // the global THREE of the page
const END = THROW.away + THROW.after, P = newHands(), at = (t, go = -1, calm = false) => throwHands(t, go, calm, P);
const onScreen = (rig, aspect) => stagePoint({ p: rig.slice(0, 3), r: rig.slice(3, 6) }, [0, 0, 0], aspect);
const span = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

test('the weapon is gone when the throwing hand comes, and stays gone', () => {
  assert.equal(at(0).low, 0);
  assert.equal(at(THROW.down).low, 1);
  assert.ok(at(THROW.down * 0.5).low > 0.2);
  assert.equal(at(0.02).shown, false);
  assert.equal(at(THROW.down).shown, true);
  assert.equal(at(30, 29.9).low, 1);
  assert.ok(onScreen(at(THROW.down - 0.05).rig, 2.16)[1] < -1, 'the hand comes from below the picture');
});

test('ring and pin: the other hand has hold of the ring before it pulls, and the pin is clear when the rules say so', () => {
  const o = (t) => { const l = at(t).left; return Math.hypot(l[0], l[1], l[2]); };
  assert.ok(o(PULL - 0.03) < 0.002 && o(PULL - 0.001) < 0.002);
  assert.equal(at(PULL - 0.001).ring, false);
  assert.equal(at(PULL + 0.001).ring, true);
  assert.ok(o(THROW.pin) > 0.026, 'the pin is 2.6 cm long');
  assert.ok(PULL < THROW.pin && THROW.pin - PULL <= 0.09, 'a yank, not a haul');
  assert.ok(at(PULL - 0.02).openL < 0.05, 'the finger is closed on it');
  assert.ok(at(THROW.down).openL > 0.4, 'it comes open');
});

test('held: the pose rests as long as the button does, and the clock keeps its hands off it', () => {
  const a = [...at(THROW.ready + 0.2).rig], b = [...at(300).rig];
  assert.deepEqual(a, b);
  for (let c = 0; c < 6; c++) assert.ok(Math.abs(a[c] - HOLD[c]) < 1e-9);
});

test('held: the grenade is well inside the picture and leaves the middle free, on every phone', () => {
  for (const aspect of [2.16, 1.78, 1.33]) {                          // the stage is always wider than high (view.js turns it)
    const [x, y, z] = onScreen(HOLD, aspect);
    assert.ok(Math.abs(x) < 0.75 && y > -0.9, `${aspect}: ${x} ${y}`);
    assert.ok(y + 0.055 / (z * 0.466) < 0, `${aspect}: its top stays under the crosshair`);
  }
});

test('the arm goes back, comes over and lets go in full swing', () => {
  const go = 1, r = (a) => [...at(go + a, go).rig], h = r(0), w = r(THROW.wind), o = r(THROW.away);
  for (let c = 0; c < 6; c++) assert.ok(Math.abs(h[c] - HOLD[c]) < 1e-9);
  assert.ok(w[2] > h[2] + 0.12 && w[1] > h[1] + 0.05 && w[3] > 35, 'back beside the head, tipped back');
  assert.ok(o[2] < h[2] - 0.08 && o[1] > h[1], 'let go in front and high');
  assert.ok(o[3] < w[3] - 10 && r(0.31)[3] < o[3] - 10, 'the wrist goes over, and on after it');
  let top = 0, when = 0;
  for (let a = 0; a < END; a += 0.004) { const v = span(r(a + 0.002), r(a - 0.002)) / 0.004; if (v > top) { top = v; when = a; } }
  assert.ok(top > 4, `${top} m/s`); assert.ok(when > THROW.wind && when < THROW.away + 0.02, `fastest at ${when}`);
  assert.ok(onScreen(r(END), 2.16)[1] < -1.2, 'the empty hand has sunk before the weapon comes up');
});

test('a grenade is primed and thrown past the right of the dot: the hand never crosses it or somebody under it', () => {
  for (const [W, H] of [[844, 390], [667, 375]]) for (let t = THROW.down; t < 1 + END; t += 0.01) {
    const [x, y] = onScreen([...at(t, 1).rig], W / H); if (Math.abs(y) > 1.1) continue;
    assert.ok(x * W / 2 > 92, `${W}: ${(x * W / 2).toFixed(0)} px right of the dot ${t.toFixed(2)} s after the press`);
  }
});

test('lever and grenade leave at the moments of the rules, the hand opens with it', () => {
  const go = 1;
  assert.equal(at(go + THROW.lever - 0.001, go).lever, -1);
  assert.ok(Math.abs(at(go + THROW.lever + 0.05, go).lever - 0.05) < 1e-9);
  assert.equal(at(go + THROW.away - 0.001, go).body, -1);
  assert.ok(at(go + THROW.away + 0.05, go).body > 0.049);
  assert.equal(at(go + THROW.wind, go).openR, 0);
  assert.ok(at(go + THROW.away + 0.04, go).openR > 0.9);
  assert.equal(at(5).lever, -1); assert.equal(at(5).body, -1);
});

test('nothing jumps: a short tap, a long hold, and with reduced motion', () => {
  for (const [go, calm] of [[THROW.ready, false], [2.5, false], [THROW.ready, true]]) {
    let was = null; const dt = 1 / 480;
    for (let t = 0.1; t < go + END; t += dt) {
      const p = at(t, t >= go ? go : -1, calm), now = [...p.rig, ...p.left];
      if (was) for (let c = 0; c < now.length; c++) { const v = Math.abs(now[c] - was[c]) / dt, turn = c % 7 > 2; assert.ok(v < (turn ? 1900 : 14), `${calm} t ${t.toFixed(3)} channel ${c}: ${v}`); }
      was = now;
    }
  }
});

test('reduced motion: the same steps at the same times, with a smaller swing', () => {
  const swing = (calm) => { let far = 0; for (let a = 0; a < THROW.away; a += 0.01) far = Math.max(far, Math.abs(at(1 + a, 1, calm).rig[3])); return far; };
  assert.ok(swing(true) < swing(false) * 0.65);
  assert.equal(at(1 + THROW.away + 0.001, 1, true).body >= 0, true);
  assert.ok(onScreen([...at(1 + END, 1, true).rig], 2.16)[1] < -1.2);
});

test('the same object comes back every time: nothing is made per frame', () => {
  const rig = P.rig, left = P.left;
  assert.equal(at(1), P); assert.equal(P.rig, rig); assert.equal(P.left, left);
});

// ---- what draws them, with the plain model (no pack in Node)
const root = new THREE.Group(), look = { open: { value: 0 }, pull: { value: 0 } }, still = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 };
initHands({ assemble(m) { const group = new THREE.Group(), parts = {}; for (const n of m.names) group.add(parts[n] = new THREE.Group()); return { group, parts, look, model: m }; }, look: () => look, draw() {}, free() {} }, root);
function play(p, until, held, feel = still) { let t = p.on ? p.t : 0; const t0 = p.at; while (t < until - 1e-9) { t = Math.min(until, t + 1 / 120); stepPrime(p, t0 + t, t < held); stepHands(1 / 120, p, feel, false, true); } root.updateMatrixWorld(true); return handGuns()[0]; }
const ringSpot = (g, m) => new THREE.Vector3().fromArray(g.model.def.tie).applyMatrix4(m);

test('drawn: the ring stays where the finger has it, before and after it is off', () => {
  dropHands(); const p = beginPrime(newPrime(), 'nade', 5), g = play(p, PULL - 0.01, 99);
  const finger = () => ringSpot(g, new THREE.Matrix4().multiplyMatrices(g.parts.handL.matrix, g.unhook)), ring = () => ringSpot(g, g.parts.ring.matrix);
  assert.ok(finger().distanceTo(ring()) < 0.001, 'the finger is in it');
  play(p, 0.9, 99); assert.ok(finger().distanceTo(ring()) < 1e-6); assert.ok(ring().distanceTo(ringSpot(g, g.parts.body.matrix)) > 0.05, 'the ring has gone with the hand');
  assert.ok(g.parts.lever.matrix.equals(new THREE.Matrix4()), 'the lever is held down');
});

test('drawn: the lever flies, the grenade goes, the real one starts where the hand let go, mirrored for the left-handed', () => {
  dropHands(); const p = beginPrime(newPrime(), 'nade', 0), g = play(p, THROW.ready + THROW.away - 0.005, 0);
  assert.equal(g.parts.body.visible, true, 'in the hand to the last'); play(p, THROW.ready + THROW.away + 0.004, 0); assert.equal(g.parts.body.visible, false, 'the real one is in the air: never two of them'); assert.ok(g.parts.lever.matrix.elements[13] !== 0);
  const cam = (f) => { const c = new THREE.PerspectiveCamera(f, 2.16, 0.01, 100); c.updateMatrixWorld(); return c; }, R = { viewCam: cam(50), camera: cam(62) }, out = [0, 0, 0], flip = [0, 0, 0];
  assert.equal(handPoint(R, false, out), true); handPoint(R, true, flip);
  assert.ok(Math.abs(out[0] + flip[0]) < 1e-9 && out[1] === flip[1]);
  const see = (c, v) => v.applyMatrix4(c.matrixWorldInverse).applyMatrix4(c.projectionMatrix), a = see(R.camera, new THREE.Vector3().fromArray(out)), b = stagePoint({ p: at(1 + THROW.away, 1).rig.slice(0, 3), r: [0, 0, 0] }, [0, 0, 0], 2.16);
  assert.ok(Math.abs(a.x - b[0]) < 1e-3 && Math.abs(a.y - b[1]) < 1e-6, 'on the same spot of the screen');
  const inHand = R.viewCam.projectionMatrix.elements[5] / -at(1 + THROW.away, 1).rig[2], outThere = R.camera.projectionMatrix.elements[5] / -new THREE.Vector3().fromArray(out).applyMatrix4(R.camera.matrixWorldInverse).z;
  assert.ok(Math.abs(outThere / inHand - 1) < 0.02, 'and as large as it was in the hand: ' + outThere / inHand);
  // and tilted as it was in the hand, whichever way I look
  const up = (q) => new THREE.Vector3(0, 1, 0).applyQuaternion(new THREE.Quaternion().fromArray(q)), rig = at(1 + THROW.away, 1).rig, d = Math.PI / 180, held = new THREE.Vector3(0, 1, 0).applyEuler(new THREE.Euler(rig[3] * d, rig[4] * d, rig[5] * d, 'YXZ')), turn = [0, 0, 0, 1], mirrored = [0, 0, 0, 1];
  handPoint(R, false, out, turn); assert.ok(held.y < 0.9, 'it is not upright in a throwing hand'); assert.ok(up(turn).distanceTo(held) < 1e-6);
  handPoint(R, true, flip, mirrored); const m = up(mirrored); assert.ok(Math.abs(m.x + held.x) < 1e-6 && Math.abs(m.y - held.y) < 1e-6 && Math.abs(m.z - held.z) < 1e-6);
  R.camera.rotation.y = 1.3; R.camera.updateMatrixWorld(); handPoint(R, false, out, turn); assert.ok(up(turn).distanceTo(held.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), 1.3)) < 1e-6);
  assert.equal(handThrew(), true); assert.equal(handThrew(), false);
  // the hand is swayed by a walk or a turn: it starts from where it was seen
  dropHands(); beginPrime(p, 'nade', 0); const o2 = [0, 0, 0]; play(p, THROW.ready + THROW.away - 0.005, 0, { ...still, x: 0.02 }); handPoint(R, false, o2);
  assert.ok(o2[0] > out[0] + 0.005 && Math.abs(o2[1] - out[1]) < 1e-6);
});

test('a long hitch over the end of the throw: the weapon comes up alone, no hand with a grenade beside it', () => {
  const cam = new THREE.PerspectiveCamera(50, 2.16, 0.01, 100); cam.updateMatrixWorld();
  for (const seen of [true, false]) {                             // whether or not the client has asked where the hand let go
    dropHands(); const p = beginPrime(newPrime(), 'nade', 0); play(p, THROW.ready + 0.17, 0); assert.equal(handProbe().on, true);
    stepPrime(p, THROW.ready + END + 0.6, false); assert.equal(p.on, false, 'one frame, and the throw is over');
    if (seen) { handPoint({ viewCam: cam, camera: cam }, false, [0, 0, 0]); handThrew(); }
    stepHands(0.05, p, still, false, true); assert.equal(handProbe().on, false);
  }
});

test('drawn: put away in the middle, the hands sink and are gone; the next press starts afresh', () => {
  dropHands(); const p = beginPrime(newPrime(), 'nade', 0); play(p, 0.8, 99); assert.equal(handProbe().on, true);
  endPrime(p); for (let i = 0; i < 10; i++) stepHands(1 / 120, p, still, false, true); assert.equal(handProbe().on, true);
  for (let i = 0; i < 14; i++) stepHands(1 / 120, p, still, false, true); assert.equal(handProbe().on, false);
  // and with the arm already on its way: it goes down in the hand, it does not just disappear
  beginPrime(p, 'nade', 20); play(p, THROW.ready + 0.15, 0); endPrime(p); stepHands(1 / 120, p, still, false, true); assert.equal(handProbe().on, true); assert.equal(handProbe().body, true);
  for (let i = 0; i < 24; i++) stepHands(1 / 120, p, still, false, true); assert.equal(handProbe().on, false);
  beginPrime(p, 'nade', 40); play(p, 0.02, 99); assert.equal(handProbe().on, false); play(p, 0.3, 99); assert.equal(handProbe().on, true); assert.equal(handProbe().ring, false);
});

test('what is kept ready: the grenade alone on the simple screen, the flash too with the professional controls', () => {
  assert.deepEqual(handGear({ cfg: {} }), ['nade']); assert.deepEqual(handGear({ cfg: { nade: false } }), []); assert.deepEqual(handGear({ cfg: { controls: 'pro' } }), ['nade', 'flash']);
});

test('in a real room the lever goes on into it: handed over once a throw, from where it was seen, and then no longer drawn at the hand', () => {
  dropHands(); const p = beginPrime(newPrime(), 'nade', 60), g = play(p, THROW.ready + THROW.lever + 0.05, 0), cam = new THREE.PerspectiveCamera(60, 2.16, 0.01, 100); cam.position.set(1, 1.62, 2); cam.updateMatrixWorld(); const R = { viewCam: cam, camera: cam }, out = new THREE.Vector3(), v = [0, 0, 0];
  assert.equal(leverPoint(R, false, out, v), false, 'not yet'); assert.equal(g.parts.lever.visible, true); play(p, THROW.ready + THROW.lever + 0.2, 0); const seen = new THREE.Vector3().setFromMatrixPosition(g.parts.lever.matrixWorld).applyMatrix4(cam.matrixWorld);
  assert.equal(leverPoint(R, false, out, v), true); assert.equal(g.parts.lever.visible, false); assert.ok(out.distanceTo(seen) < 0.02, `${out.toArray()} seen at ${seen.toArray()}`); assert.ok(v[1] < 0 && v[0] > 0.5);
  assert.equal(leverPoint(R, false, out, v), false, 'once'); play(p, THROW.ready + THROW.lever + 0.24, 0); assert.equal(g.parts.lever.visible, false);
  dropHands(); beginPrime(p, 'nade', 80); play(p, 0.9, 99); assert.equal(g.parts.lever.visible, true, 'the next one has its own');
});
