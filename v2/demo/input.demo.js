// Input test rig: the real Input module driving a stand-in HUD (the data-act protocol of SPEC 6.5),
// a stand-in Client (walks the range with G.input and, like the real one, slows the look by cfg.adsSens / zoom while
// aiming) and a stand-in menu + pause overlay (to prove menu mode lets go).
// Play it on a phone or desktop, or drive it from test/e2e/input.cjs through window.__demo.
//   ?mode=menu  start in the menu      ?lock=1  hold the landscape lock from the start (rotates in a portrait viewport)
//   ?controls=simple  the default play scheme (SPEC 12.1): gear buttons, keys and pad buttons do nothing
import { G, resetSelf } from '../src/core/state.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { Store, DEFAULT_CFG } from '../src/core/store.js';
import * as C from '../src/core/const.js';
import * as U from '../src/core/util.js';
import * as Arena from '../src/core/arena.js';
import { Input } from '../src/client/input.js';

const $ = (id) => document.getElementById(id);
const query = new URLSearchParams(window.location.search);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
const el = (tag, attrs, text) => { const n = document.createElement(tag); for (const k in attrs) n.setAttribute(k, attrs[k]); if (text) n.textContent = text; return n; };

const CSS = `
.dm-btn{position:absolute;pointer-events:auto;display:grid;place-items:center;padding:0;border-radius:50%;background:rgba(12,16,13,.6);
  border:1.5px solid rgba(233,238,228,.42);color:var(--ink);font:600 12px var(--ui);letter-spacing:.08em;text-transform:uppercase;
  text-shadow:0 1px 2px #000;transition:transform .05s}
.dm-btn[data-held]{background:rgba(233,238,228,.3);border-color:var(--ink);transform:scale(.93)}
.dm-btn.is-on{border-color:var(--hot);color:var(--hot)}
#dmFire{right:calc(26px + var(--sa-r));bottom:calc(26px + var(--sa-b));width:92px;height:92px;border:2px solid var(--hot);font-size:15px}
#dmAds{right:calc(128px + var(--sa-r));bottom:calc(64px + var(--sa-b));width:60px;height:60px}
#dmReload{right:calc(172px + var(--sa-r));bottom:calc(140px + var(--sa-b));width:52px;height:52px}
#dmSlots{position:absolute;right:calc(26px + var(--sa-r));bottom:calc(136px + var(--sa-b));display:flex;gap:2px} #dmSlots .dm-btn{position:static;width:44px;height:44px;border-radius:var(--r);font-size:10px}
#dmGadgets{position:absolute;right:calc(26px + var(--sa-r));bottom:calc(200px + var(--sa-b));display:grid;grid-template-columns:repeat(3,46px);gap:6px}
#dmGadgets .dm-btn{position:static;width:46px;height:46px;border-radius:var(--r);font-size:10px;letter-spacing:.04em}
#dmPause,#dmBoard{top:calc(10px + var(--sa-t));width:44px;height:44px;border-radius:var(--r)}
#dmPause{right:calc(12px + var(--sa-r))} #dmBoard{right:calc(64px + var(--sa-r))}
#dmCross{position:absolute;left:50%;top:50%;width:22px;height:22px;margin:-11px;border:1.5px solid rgba(233,238,228,.85);border-radius:50%;box-shadow:0 0 0 1px rgba(0,0,0,.5)}
#dmCross.shot{border-color:var(--hot);transform:scale(1.35)}
#dmRead{position:absolute;left:calc(10px + var(--sa-l));top:calc(8px + var(--sa-t));padding:6px 9px;background:var(--panel);border:1px solid var(--line);
  border-radius:var(--r);font:500 11px/1.35 var(--mono);white-space:pre;color:var(--ink)}
#dmBoardBox{position:absolute;left:50%;top:22%;transform:translateX(-50%);padding:10px 22px;background:var(--panel);border:1px solid var(--line);font:700 22px var(--display);letter-spacing:.08em}
.dm-panel{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);width:min(88%,360px);max-height:92%;overflow:auto;padding:16px;pointer-events:auto;
  background:var(--panel-solid);border:1px solid var(--line);border-radius:var(--r);display:grid;gap:10px}
.dm-panel h1{font:900 30px var(--display);letter-spacing:.04em} .dm-panel p{color:var(--dim);font-size:15px}
.dm-panel input[type=text]{padding:9px 10px;background:var(--base);border:1px solid var(--line);border-radius:var(--r)}
.dm-panel label{display:grid;grid-template-columns:auto 1fr;gap:12px;align-items:center;color:var(--dim);font-size:14px}
.dm-panel input[type=range]{width:100%;height:28px;accent-color:var(--hot)}
.dm-panel button{padding:10px 12px;background:var(--hot);color:#140a04;font-weight:700;border-radius:var(--r);text-transform:uppercase;letter-spacing:.06em}
.dm-panel button.quiet{background:none;border:1px solid var(--line);color:var(--ink)}
#menuList{height:96px;overflow-y:auto;border:1px solid var(--line);border-radius:var(--r);-webkit-overflow-scrolling:touch}
#menuList div{padding:6px 10px;border-bottom:1px solid var(--line);font-family:var(--mono);font-size:13px}
[hidden]{display:none!important}`;
document.head.appendChild(el('style')).textContent = CSS;

// ---------- stand-in HUD: the protocol hud.js follows (buttons with data-act) ----------
const hudBtn = (id, act, label) => el('button', { id, class: 'dm-btn', type: 'button', tabindex: '-1', 'data-act': act }, label);
const gadgets = el('div', { id: 'dmGadgets' });
C.GADGET_IDS.forEach((g) => gadgets.appendChild(hudBtn('dmG_' + g, 'g:' + g, C.GADGETS[g].name.slice(0, 6))));
const slots = el('div', { id: 'dmSlots' });
for (let i = 0; i < 3; i++) slots.appendChild(hudBtn('dmSlot' + i, 'slot:' + i, String(i + 1)));
const read = el('div', { id: 'dmRead' }), cross = el('div', { id: 'dmCross' }), boardBox = el('div', { id: 'dmBoardBox', hidden: '' }, 'SCOREBOARD');
dom.hud.append(cross, boardBox, hudBtn('dmFire', 'fire', 'Fire'), hudBtn('dmAds', 'ads', 'Aim'),
  hudBtn('dmReload', 'reload', 'Rld'), slots, gadgets, hudBtn('dmPause', 'pause', 'II'), hudBtn('dmBoard', 'board', 'Tab'), read);

// ---------- stand-in menu and pause overlay: what screens.js puts in #screens ----------
const menu = el('div', { id: 'menu', class: 'dm-panel' }), pauseBox = el('div', { id: 'pauseBox', class: 'dm-panel', hidden: '' });
const menuList = el('div', { id: 'menuList' });
for (let i = 1; i <= 40; i++) menuList.appendChild(el('div', null, 'Row ' + i));
const menuBtn = el('button', { id: 'menuBtn', class: 'quiet', type: 'button' }, 'Clicks: 0');
menu.append(el('h1', null, 'Input rig'), el('p', null, 'Menu mode. Input must leave typing, clicks and scrolling alone.'),
  el('input', { id: 'menuName', type: 'text', placeholder: 'Type here', maxlength: '16', autocomplete: 'off' }), menuBtn, menuList, el('button', { id: 'menuPlay', type: 'button' }, 'Enter play mode'));
const sens = el('input', { id: 'pauseSens', type: 'range', min: '0.3', max: '2.5', step: '0.05', value: '1' }), sensRow = el('label', null, 'Look sensitivity');
sensRow.append(sens);
pauseBox.append(el('h1', null, 'Paused'), el('p', null, 'The cursor and every tap belong to this panel.'), el('input', { id: 'pauseName', type: 'text', placeholder: 'Typing works here too' }),
  sensRow, el('button', { id: 'btnResume', type: 'button' }, 'Resume'), el('button', { id: 'btnMenu', class: 'quiet', type: 'button' }, 'Leave to menu'));
dom.screens.append(menu, pauseBox);

// ---------- context ----------
const demo = { auto: true, client: true, frame: 0, log: [], pauseCalls: [], count: { shots: 0, reload: 0, swap: 0, inspect: 0, gadgets: [], menuClicks: 0, clicks: 0 } };
const Flow = { pause(on) { G.paused = !!on; demo.pauseCalls.push(G.paused); bus.emit('pause', { on: G.paused }); } };
G.test = query.has('test');
// the rig has every control of the pro scheme (aim, swap, six gear buttons); ?controls=simple checks that gear stays off
G.cfg = { ...DEFAULT_CFG, controls: query.get('controls') === 'simple' ? 'simple' : 'pro' }; G.profile = { cfg: G.cfg, slots: C.DEFAULT_SLOTS.slice() };
resetSelf();
{ const at = Arena.ARENA.spawns[0][5]; G.self.x = at.x; G.self.z = at.z; G.self.yaw = at.yaw; }
const ctx = { G, bus, View, Store, C, Arena, U, Flow, dom, mods: { Input, Flow }, query, R: null };
window.__pt = { G, bus, ctx, mods: ctx.mods, C, Arena, View, errors: [], frames: 0 };

function setPlay(on) {
  dom.stage.dataset.phase = on ? 'play' : 'home';
  View.setLock(on || query.has('lock'));
  if (!on && G.paused) Flow.pause(false);
  Input.setMode(on ? 'play' : 'menu');
  menu.hidden = on;
}
menuBtn.addEventListener('click', () => { demo.count.menuClicks++; menuBtn.textContent = 'Clicks: ' + demo.count.menuClicks; });
$('menuPlay').addEventListener('click', () => setPlay(true));
$('btnResume').addEventListener('click', () => Flow.pause(false));
$('btnMenu').addEventListener('click', () => setPlay(false));
sens.addEventListener('input', () => { G.cfg.sens = +sens.value; });
bus.on('pause', ({ on }) => { pauseBox.hidden = !on; if (on) sens.value = String(G.cfg.sens); });
dom.stage.addEventListener('click', () => { demo.count.clicks++; });

// ---------- stand-in Client: walk and look with G.input ----------
function client(dt, now) {
  const s = G.self, inp = G.input;
  if (G.paused || Input.mode !== 'play') return;
  const aim = U.lerp(1, G.cfg.adsSens / Math.max(1, s.zoom), s.ads);
  s.yaw = U.wrap360(s.yaw + inp.lookX * aim); s.pitch = U.clamp(s.pitch + inp.lookY * aim, -80, 80);
  const w = C.WEAPONS[s.weapon], up = inp.ads && !w.melee;
  if (up && !s.adsOn) s.zoomLv = 1; else if (!up) s.zoomLv = 0; else if (inp.zoom && w.zooms) s.zoomLv = 3 - s.zoomLv;
  s.zoom = s.zoomLv ? C.zoomAt(w, s.zoomLv) : 1;
  s.adsOn = up; s.ads = U.clamp(s.ads + (s.adsOn ? dt : -dt) / 0.16, 0, 1);
  const speed = U.lerp(C.RULES.walk, C.RULES.adsWalk, s.ads), y = s.yaw * U.DEG, fx = Math.sin(y), fz = -Math.cos(y);
  const to = Arena.collide('sim', s.x + (-fz * inp.mx + fx * inp.mz) * speed * dt, s.z + (fx * inp.mx + fz * inp.mz) * speed * dt);
  s.x = to.x; s.z = to.z;
  const next = inp.slot === 2 ? s.blade : inp.slot !== null ? s.slots[inp.slot] : inp.swap ? (s.weapon === s.slots[0] ? s.slots[1] : s.slots[0]) : s.weapon;
  if (next !== s.weapon) { const from = s.weapon; s.weapon = next; s.zoomLv = 0; s.adsOn = false; demo.count.swap++; bus.emit('swap', { by: 'me', w: next, from, draw: 0.5, mine: true }); }
  if (inp.inspect) demo.count.inspect++;
  if (inp.reload) demo.count.reload++;
  if (inp.gadget) demo.count.gadgets.push(inp.gadget);
  if (inp.fire && now >= s.nextFire) { s.nextFire = now + C.WEAPONS[s.weapon].gap; s.lastShot = now; demo.count.shots++; }
}

// ---------- a plain open 3D range so look and move can be felt ----------
const THREE = window.THREE;
let R = null;
function buildRange() {
  const renderer = new THREE.WebGLRenderer({ canvas: dom.gl, antialias: true });
  renderer.outputEncoding = THREE.sRGBEncoding;
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(62, 2, 0.1, 200);
  scene.background = new THREE.Color(0x141a2c); scene.fog = new THREE.Fog(0x141a2c, 30, 90);
  camera.rotation.order = 'YXZ';
  const key = new THREE.DirectionalLight(0xffd9a8, 1.1);
  key.position.set(-20, 30, -10);
  scene.add(new THREE.HemisphereLight(0x6f7fa8, 0x3a2f28, 0.9), key);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(Arena.ARENA.w, Arena.ARENA.d), new THREE.MeshLambertMaterial({ color: 0x23272b }));
  ground.rotation.x = -Math.PI / 2;
  const grid = new THREE.GridHelper(64, 32, 0x4a5560, 0x323a42);
  grid.position.y = 0.01;
  scene.add(ground, grid);
  // nothing stands on the range (SPEC 11.1): thin posts along the fence line give the eye something to turn against
  const A = Arena.ARENA, post = new THREE.CylinderGeometry(0.06, 0.06, 3, 6), paint = [0xff7a2e, 0x3cc8ff].map((color) => new THREE.MeshLambertMaterial({ color }));
  for (let i = 0; i <= 8; i++) for (const z of [A.minZ, A.maxZ]) {
    const m = new THREE.Mesh(post, paint[i % 2]);
    m.position.set(A.minX + (A.w * i) / 8, 1.5, z);
    scene.add(m);
  }
  const size = () => { renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2)); renderer.setSize(View.w, View.h, false); camera.aspect = View.w / View.h; };
  bus.on('resize', size); size();
  return { renderer, scene, camera };
}
function render() {
  const s = G.self;
  R.camera.position.set(s.x, C.EYE, s.z); R.camera.rotation.y = -s.yaw * U.DEG; R.camera.rotation.x = s.pitch * U.DEG;
  R.camera.fov = 62 / s.zoom; R.camera.updateProjectionMatrix();
  R.renderer.render(R.scene, R.camera);
}

// ---------- readout (only touches the DOM when something changed) ----------
const f2 = (v) => (v >= 0 ? ' ' : '') + v.toFixed(2);
let lastText = '', lastOn = '';
function paint(now) {
  const i = G.input, s = G.self;
  const text = `move  ${f2(i.mx)} ${f2(i.mz)}   ${Input.mode}${G.paused ? ' PAUSED' : ''}\nlook  yaw ${s.yaw.toFixed(1).padStart(5)}  pitch ${f2(s.pitch)}\n`
    + `fire ${i.fire ? 'ON ' : 'off'} ads ${i.ads ? 'ON ' : 'off'} board ${i.board ? 'ON ' : 'off'}\n${s.weapon}  shots ${demo.count.shots}  rld ${demo.count.reload}  swap ${demo.count.swap}  look ${demo.count.inspect}  x${s.zoom}\n`
    + `gadget ${demo.count.gadgets.slice(-3).join(' ') || '-'}\n${i.touch ? 'touch' : 'mouse/keys'}${i.locked ? '  LOCKED' : ''}  rot ${View.rot}`;
  if (text !== lastText) { read.textContent = lastText = text; }
  const on = (i.ads ? 'a' : '') + (i.board ? 'b' : '') + (now - s.lastShot < 0.06 ? 's' : '');
  if (on === lastOn) return;
  lastOn = on;
  $('dmAds').classList.toggle('is-on', i.ads); boardBox.hidden = !i.board; cross.classList.toggle('shot', on.includes('s'));
}

// ---------- frame loop + test hooks ----------
const FIELDS = ['mx', 'mz', 'lookX', 'lookY', 'aimX', 'fire', 'ads', 'reload', 'swap', 'slot', 'zoom', 'inspect', 'gadget', 'gadgetHold', 'board', 'pause', 'touch', 'locked'];
function step(dt, now) {
  G.now = now; G.dt = dt;
  Input.update(dt, now);
  const snap = { f: ++demo.frame };
  for (const k of FIELDS) snap[k] = G.input[k];
  demo.log.push(snap);
  if (demo.log.length > 3000) demo.log.splice(0, 1000);
  if (demo.client) client(dt, now);
  return snap;
}
let last = performance.now();
function frame(t) {
  window.requestAnimationFrame(frame);
  const now = t / 1000, dt = Math.min(0.05, Math.max(0.001, (t - last) / 1000));
  last = t; window.__pt.frames++;
  try {
    if (demo.auto) step(dt, now);
    if (R) render();
    paint(now);
  } catch (err) { if (window.__pt.errors.length < 20) window.__pt.errors.push(String(err && err.stack || err)); }
}
/** Tests: demo.auto = false, then tick(n) runs exactly n Input frames and returns their G.input snapshots. */
demo.tick = (n = 1, dt = 1 / 60) => { const out = []; for (let i = 0; i < n; i++) out.push(step(dt, performance.now() / 1000)); return out; };
demo.setPlay = setPlay;
/** Stage px -> client px (for scripted touches when the stage is rotated). */
demo.toClient = (x, y) => (View.rot ? { x: window.innerWidth - y, y: x } : { x, y });
window.__demo = demo;

// Screenshot steps (tools/shot.cjs): scripted fingers through the same handlers real touches use.
const finger = (type, id, x, y, target) => {
  const c = demo.toClient(x, y), on = target || document.elementFromPoint(c.x, c.y) || dom.stage;
  on.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: c.x, clientY: c.y, bubbles: true, cancelable: true }));
};
window.__step = (name) => {
  for (const id of [91, 92, 93]) finger('pointerup', id, 0, 0, window);
  if (name === 'menu') return setPlay(false);
  setPlay(true);
  if (G.paused !== (name === 'pause')) Flow.pause(name === 'pause');
  const thumb = { stick: [142, 136], combo: [150, 160], full: [240, 190] }[name];     // inside the rim, on it, and far past it
  if (thumb) { finger('pointerdown', 91, 120, View.h - 110); finger('pointermove', 91, thumb[0], View.h - thumb[1], window); }
  if (name === 'combo') {
    finger('pointerdown', 92, View.w - 72, View.h - 72); finger('pointermove', 92, View.w - 110, View.h - 60, window);
    finger('pointerdown', 93, View.w * 0.55, View.h * 0.4); finger('pointermove', 93, View.w * 0.55 + 30, View.h * 0.4 - 8, window);
  }
};
window.__info = () => ({ input: { ...G.input }, mode: Input.mode, view: { w: View.w, h: View.h, rot: View.rot }, self: { x: G.self.x, z: G.self.z, yaw: G.self.yaw, pitch: G.self.pitch }, errors: window.__pt.errors });

View.init(dom.stage);
demo.gKeys = Object.keys(G).sort().join();   // tests: Input must not add to G
Input.init(ctx);
if (THREE) { try { R = buildRange(); } catch (err) { R = null; } }
setPlay(query.get('mode') !== 'menu');
window.requestAnimationFrame(frame);
window.__ready = true;
