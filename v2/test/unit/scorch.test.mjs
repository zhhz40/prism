// The mark a blast leaves on the ground. In the yard the ground is known, so it can be wide. In the real world only the spot
// under the blast is known to be floor: a wide mark lies across the player's wall, door and window for half a minute.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openMeter } from './lightmeter.mjs';

const m = await openMeter(), { P, F } = m.Fx._debug;
const mark = (ar, kind, r) => {
  m.clear(); m.R.isAR = ar; m.G.world = ar ? 'ar' : 'sim'; m.frame(); m.bus.emit('boom', { kind, p: [0, 0.1, -4], r }); for (let i = 0; i < 30; i++) m.frame();
  const p = P.decal, out = []; for (let i = 0; i < p.n; i++) out.push(p.d[i * F.STRIDE + F.S0]); m.R.isAR = false; m.G.world = 'sim'; return out;
};

for (const [kind, r, yard] of [['nade', 6.5, 3.3], ['rocket', 4, 3], ['strike', 6, 4.5], ['turret', 2.6, 1.4]]) {
  test(`${kind}: at most 1.6 m of soot on a real floor, as wide as ever in the yard`, () => {
    const real = mark(true, kind, r), sim = mark(false, kind, r);
    assert.equal(real.length, 1); assert.ok(real[0] >= 0.9 && real[0] <= 1.61, `real ${real[0]}`);
    assert.ok(sim.length >= 1 && Math.max(...sim) >= yard, `yard ${sim}`);
  });
}
