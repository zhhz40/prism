// The training range and its light: the real Engine and Arena3D, two stand-in figures, named views at the player's eye.
//   node tools/shot.cjs demo/range.demo.js --steps corner,wide,west,south,gate,floor,home --query "q=2"
import * as C from '../src/core/const.js';
import * as Arena from '../src/core/arena.js';
import * as U from '../src/core/util.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, DEFAULT_CFG } from '../src/core/store.js';
import { G, resetSelf } from '../src/core/state.js';
import { Engine } from '../src/render/engine.js';
import { Arena3D } from '../src/render/arena3d.js';
const $ = (id) => document.getElementById(id), query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
G.test = true; G.cfg = { ...DEFAULT_CFG }; G.profile = { cfg: G.cfg, slots: C.DEFAULT_SLOTS.slice() }; resetSelf();
const mods = { Engine, Arena3D }, ctx = { G, bus, View, Store, C, Arena, U, Flow: null, dom, mods, query, R: null };
View.init(dom.stage); $('hud').style.display = 'none'; $('screens').style.display = 'none';
const R = ctx.R = Engine.init(ctx); Arena3D.init(ctx, R);
const T = R.THREE;
const { GEO } = { GEO: [new T.CylinderGeometry(0.2, 0.16, 0.8, 14), new T.CylinderGeometry(0.27, 0.2, 0.75, 16), new T.SphereGeometry(0.14, 16, 12)] };
for (const [x, z, c] of [[21, -13.5, 0x5a5f58], [10, -6, 0x6b6250], [-14, -9, 0x50555c]]) {
  const g = new T.Group(); let y = 0; GEO.forEach((geo, i) => { const m = new T.Mesh(geo, new T.MeshStandardMaterial({ color: i === 1 ? c : 0x3a3b3c, roughness: 0.6, metalness: 0.2 })); m.position.y = [0.42, 1.2, 1.74][i]; m.castShadow = true; g.add(m); });
  g.position.set(x, 0, z); if (!query.has('empty')) R.world.add(g);
}
function eye(x, z, yaw, pitch = 0) { G.phase = 'play'; G.world = 'sim'; Engine.setWorld('sim'); resetSelf(); Object.assign(G.self, { x, z, yaw, pitch }); }
const at = (x, z, yaw, pitch) => { Object.assign(G.self, { x, z, yaw, pitch, w: '' }); };
const STEPS = {
star() { at(3.4, 4.4, -38, -14); }, green() { at(-22, -12, 262, 2); }, green2() { at(20, -12, 40, 2); }, lane() { at(4, 4, 184, 6); }, across() { at(-22, 10, 66, 0); },
  corner: () => eye(16, -9, 47, 3), corner2: () => eye(24.5, -12, 30, 4), wide: () => eye(-27, 3, 78, 2), west: () => eye(6, 1, 292, 4), south: () => eye(4, -8, 205, 3), gate: () => eye(8, 0, 92, 3), sun: () => eye(12, -12, 235, 10),
  still: () => { eye(-23, 6.5, 62, 3.5); }, still2: () => { eye(19, -4, 318, 5); }, shade: () => eye(13.6, -2.6, 309, -12), menu: () => eye(12, -5, 312, -1), house: () => eye(4, -10, 2, 8), floor: () => eye(4, -2, 20, -28), door: () => eye(-14, -18.6, 340, 2), tower: () => eye(-18, -4, 285, 14), home: () => { G.phase = 'home'; Engine.flightAt(0); }, home2: () => { G.phase = 'home'; Engine.flightAt(33); },
};
let now = 1;
function draw() { now += 1 / 30; Arena3D.update(1 / 30, now); Engine.render(1 / 30, now); }
window.__step = (s) => { if (STEPS[s]) STEPS[s](); for (let i = 0; i < 4; i++) draw(); };
window.__info = () => ({ ...Arena3D.info(), ...Engine.stats() });
window.__d = { R, Engine, Arena3D, T };
window.addEventListener('keydown', () => {});
Arena3D.load();
(function wait() { if (Arena3D.state === 'ready' || Arena3D.state === 'missing') { STEPS.corner(); draw(); window.__ready = true; } else setTimeout(wait, 60); })();
(function loop() { requestAnimationFrame(loop); if (window.__ready) draw(); })();
