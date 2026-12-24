// A light meter for the effects: the real Fx and Props on a manual clock, without a browser. It adds up what each frame puts
// into the picture that shines (additive sprites, the fire in a blast, the point light), so a test can say how bright a moment is.
import { readFileSync } from 'node:fs';

const paper = new Proxy({}, { get: (t, k) => (k in t ? t[k] : (t[k] = k === 'getImageData' || k === 'createImageData' ? (...a) => ({ data: new Uint8ClampedArray(4 * (a.length > 2 ? a[2] * a[3] : a[0] * a[1])) }) : k === 'measureText' ? () => ({ width: 10 }) : () => paper)), set: () => true });
export async function openMeter(src = new URL('../../src/', import.meta.url)) {
  globalThis.document = { createElement: () => ({ width: 1, height: 1, style: {}, getContext: () => paper }) }; globalThis.Image = class {};
  const lib = { exports: {} }; new Function('module', 'exports', readFileSync(new URL('../vendor/three.min.js', src), 'utf8'))(lib, lib.exports); const THREE = globalThis.THREE = lib.exports;
  const at = (f) => import(new URL(f, src)), { bus } = await at('core/bus.js'), { G, resetSelf } = await at('core/state.js'), Arena = await at('core/arena.js'), { View } = await at('core/view.js');
  const { Fx } = await at('render/fx.js'), { Props } = await at('render/props.js');
  const R = { world: new THREE.Group(), camera: new THREE.PerspectiveCamera(70, 844 / 390, 0.1, 300), quality: 2, isAR: false, muzzle: null, shake() {}, renderer: { capabilities: { getMaxAnisotropy: () => 1 }, shadowMap: { enabled: false }, domElement: { height: 390 }, getPixelRatio: () => 1 } };
  R.camera.position.set(0, 1.6, 0); R.camera.updateMatrixWorld(); Object.assign(View, { w: 844, h: 390 });
  Object.assign(G, { test: true, phase: 'play', world: 'sim', role: 'host', meId: 'me', profile: null }); resetSelf(); Object.assign(G.self, { x: 0, z: 0, yaw: 0, pitch: 0, ads: 0, alive: true });
  const ctx = { G, bus, Arena, View, mods: {} }; Fx.init(ctx, R); Props.init(ctx, R);
  const S = Fx._debug.S, quads = {}, solids = []; R.world.traverse((o) => { if (o.isInstancedMesh) solids.push(o); else if (o.name.startsWith('props-') && o.geometry.attributes.iA) quads[o.name] = o.geometry; });
  const shine = quads[Object.keys(quads).find((n) => /spr/.test(n))]; let now = 10;
  /** One frame: light = what shines in it, room = the point light on everything round it, plain = how much smoke, dust and marks are drawn. */
  function frame(dt = 1 / 60) {
    now += dt; G.now = now; Props.update(dt, now); Fx.update(dt, now);
    const o = S.buf.array; let light = 0, plain = 0;
    for (let i = 0; i < S.count * 20; i += 20) {
      const tone = Math.max(o[i + 16], o[i + 17], o[i + 18]) * o[i + 19] * o[i + 8] * o[i + 9];
      if (o[i + 10] >= 0.5) light += tone * (1 + o[i + 11]); else { plain++; if (o[i + 10] < 0 && o[i + 13] < 0.26) light += tone * 2 * o[i + 11]; }        // the first row of the sheet: a blast while it still burns
    }
    const a = shine.attributes, n = shine.instanceCount;
    for (let i = 0; i < n * 4; i += 4) {
      const cell = a.iD.array[i], tone = Math.max(a.iC.array[i], a.iC.array[i + 1], a.iC.array[i + 2]) * a.iC.array[i + 3] * (1 - a.iD.array[i + 1]); if (cell !== 0 && cell !== 3 && cell !== 7) continue;
      light += tone * 2 * a.iA.array[i + 3] * (cell === 3 ? Math.hypot(a.iB.array[i], a.iB.array[i + 1], a.iB.array[i + 2]) : 2 * a.iA.array[i + 3]);
    }
    return { light, room: S.light.intensity, plain, digits: S.digits };
  }
  /** Everything that goes to the graphics chip for this frame. */
  const buffers = () => [...solids.flatMap((o) => [o.instanceMatrix.array.slice(0, o.count * 16), ...['iTint', 'iFx'].filter((k) => o.geometry.attributes[k]).map((k) => o.geometry.attributes[k].array.slice(0, o.count * 3))]),
    S.buf.array.slice(0, S.count * 20), S.numBuf.array.slice(0, S.digits * 16), Float32Array.of(S.light.intensity), ...Object.values(quads).flatMap((g) => ['iA', 'iB', 'iC', 'iD'].map((k) => g.attributes[k].array.slice(0, g.instanceCount * 4)))];
  const clear = () => { Fx.clear(); bus.emit('phase', { from: 'play', to: 'lobby' }); G.players.clear(); G.ents = { turrets: [], drops: [], zone: null }; };
  return { bus, G, Fx, Props, R, frame, buffers, clear, src };
}
const shot = (o) => ({ by: 'me', w: 'pulse', o: [0, 1.6, 0], d: [0, 0, -1], len: 6, mine: true, ...o });
const other = (w) => shot({ by: 'b1', w, mine: false, o: [2, 1.6, -5], d: [0, 0, 1], len: 12, hit: { kind: 'world', p: [2, 1.6, 7], n: [0, 0, -1] } });
const turret = (hp = 100) => ({ id: 't1', x: 0, z: -5, yaw: 0, hp, owner: 'b1', team: 0 });
/** Every bright, brief moment of the game that these two draw. first: what must stand there before it. */
export const MOMENTS = {
  'my round on a wall': (m) => m.bus.emit('shot', shot({ hit: { kind: 'world', p: [0, 1.6, -6], n: [0, 0, 1] } })),
  'my round on metal, a ricochet': (m) => m.bus.emit('shot', shot({ hit: { kind: 'turret', p: [0, 1, -6], n: [0, 0, 1] } })),
  'my round on a helmet': (m) => m.bus.emit('shot', shot({ hit: { kind: 'player', id: 'b1', zone: 'head', p: [0, 1.7, -6], n: [0, 0, 1] } })),
  'my burst on metal': [(m) => m.bus.emit('shot', shot({ w: 'volt', hit: { kind: 'turret', p: [0, 1, -3], n: [0, 0, 1] } })), 6],
  'the flash of a rifle that shoots at me': (m) => m.bus.emit('shot', other('pulse')), 'the flash of a shotgun': (m) => m.bus.emit('shot', other('scatter')), 'the flash of a big rifle': (m) => m.bus.emit('shot', other('longshot')),
  'a grenade': (m) => m.bus.emit('boom', { kind: 'nade', p: [0, 0.1, -7], r: 5 }), 'a flash grenade': (m) => m.bus.emit('boom', { kind: 'flash', p: [0, 0.4, -7], r: 8 }),
  'a rocket that lands': (m) => m.bus.emit('boom', { kind: 'rocket', p: [0, 1, -9], r: 4 }), 'a shell of the strike': (m) => m.bus.emit('boom', { kind: 'strike', p: [0, 0, -14], r: 6 }),
  'a turret that goes up': (m) => m.bus.emit('boom', { kind: 'turret', p: [0, 0.8, -6], r: 2.6 }),
  'an upgrade that is knocked apart': (m) => m.bus.emit('perk', { op: 'take', id: m.perk, at: [0, 1.2, -5] }),
  'a boss that goes down': (m) => { m.G.players.set('b9', { id: 'b9', x: 0, z: -6, bot: 2, boss: m.boss, alive: false }); m.bus.emit('kill', { to: 'b9', by: 'me', mine: true }); },
  'a turret that fires': [(m) => m.bus.emit('turret', { op: 'fire', id: 't1', to: [6, 1, 4] }), 8, (m) => { m.G.ents.turrets = [turret()]; }],
  'a turret that is nearly broken': [(m) => { m.G.ents.turrets = [turret(20)]; }, 0, (m) => { m.G.ents.turrets = [turret(20)]; }],
  'a rocket in flight': (m) => m.bus.emit('gadget', { by: 'b1', g: 'rocket', from: [-8, 1.5, -6], d: [1, 0, 0], speed: 30, maxT: 1 }),
};
/** Play a moment for a second; every: again after so many frames (automatic fire). */
export async function play(m, name, seen) {
  const { PERKS, BOSSES } = await import(new URL('core/const.js', m.src)); m.perk ||= Array.isArray(PERKS) ? PERKS[0].id : Object.keys(PERKS)[0]; m.boss ||= Array.isArray(BOSSES) ? BOSSES[0].id : Object.keys(BOSSES)[0];
  const [go, every = 0, first] = [MOMENTS[name]].flat(), rows = []; m.clear(); m.frame();
  if (first) { first(m); for (let i = 0; i < 80; i++) m.frame(); }
  for (let i = 0; i < 60; i++) { if (i === 0 || (every && i % every === 0)) { m.Fx._debug.S.shots = 39; go(m); }        // the fortieth round: every weapon shows its tracer
    rows.push(m.frame()); if (seen) seen(m.buffers()); }
  return rows;
}
