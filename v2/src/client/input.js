// Player input (SPEC 6.5): touch, mouse, keyboard, gamepad and the phone's own motion -> G.input (SPEC 4.5).
// On a phone you aim by moving the phone, in both worlds, and by nothing else: a finger on the glass never turns the
// view (the owner's rule: no swipe-to-aim), also before the phone's motion is live. The mouse and the pad aim a desktop.
// Event handlers only collect. update() publishes once per frame and then clears the one-frame buffers, so Client
// sees every pulse and every look delta for exactly one frame. Positions and deltas go through View, so a stage
// rotated by the landscape lock plays exactly like an upright one.
import { GADGETS, GADGET_IDS, SIMPLE_GADGET } from '../core/const.js';
import { clamp, angDiff } from '../core/util.js';

const MOUSE_DEG = 0.08;    // pointer-locked mouse: degrees per count
const DRAG_DEG = 0.14;     // hold-drag mouse look (pointer lock refused): degrees per px
const STICK_R = 52;        // px of thumb travel from the stick centre to full speed
const STICK_MIN = 28;      // ...and the least it shrinks to when the thumb lands against an edge of the screen
const STICK_EDGE = 6;      // px along a screen edge that the pad of a thumb cannot reach
const STICK_DEAD = 0.12;
const STICK_CURVE = 1.4;   // above 1: finer control around the centre
const ADS_SLOP = 10;       // px the mouse may move on the ADS button before it starts to drag the view
const ADS_TAP = 0.22;      // s: with "Tap to scope" (cfg.scopeTap) a shorter press on Scope is a tap and switches the scope; a longer one is a hold
const WHEEL_GAP = 160;     // ms without wheel events that separates two swap gestures
const GHOST_MS = 800;      // mouse events this soon after a touch are the browser echoing the tap
const LOCK_ECHO_MS = 400;  // an Escape keydown this soon after the lock dropped is the same key press
const LOCK_TRIES = 3;      // refusals in a row, where the lock was never granted, before a match settles for hold-drag look
const GYRO_JUMP = 30;      // degrees in one reading: the sensor re-centred, nobody turned...
const GYRO_RATE = 1500;    // ...unless that much time went by: a person turns the phone at up to this many degrees a second
const TICK_MS = 12;        // haptic tick under a touch button
const PAD_RECENT_MS = 15000;
const PAD = { deadMove: 0.16, deadLook: 0.12, curve: 1.8, yaw: 230, pitch: 150, pull: 0.35, ease: 0.2, start: 9, back: 8, lt: 6, rt: 7 };
/** Standard-mapping buttons: X reload, Y swap, bumpers and d-pad throw the six gadgets. */
const PAD_TAPS = { 2: 'reload', 3: 'swap', 4: 'g:shield', 5: 'g:nade', 12: 'g:strike', 13: 'g:turret', 14: 'g:flash', 15: 'g:rocket' };
const KEY_TAPS = { KeyR: 'reload', KeyQ: 'swap', KeyG: 'g:' + SIMPLE_GADGET };
GADGET_IDS.forEach((id, i) => { KEY_TAPS['Digit' + (i + 1)] = KEY_TAPS['Numpad' + (i + 1)] = 'g:' + id; });
const MOUSE = 'mouse';     // the mouse's key in the pointer table while it presses a HUD control
const NO_CFG = {};

// the floating stick in the thin look of the play screen (SPEC 13.18): white strokes with a soft dark edge, no filled plate
const STICK_CSS = '#stick{position:absolute;left:0;top:0;width:0;height:0;pointer-events:none;opacity:0;transition:opacity .2s linear;z-index:1}'
  + '#stick.on{opacity:1;transition-duration:.05s}'
  + '#stick .pt-dial{position:absolute;left:-58px;top:-58px;width:116px;height:116px;overflow:visible}'
  + '#stick .pt-shade{fill:none;stroke:rgba(0,0,0,.22);stroke-width:3.5}'
  + '#stick .pt-ring{fill:none;stroke:rgba(255,255,255,.85);stroke-width:1.5;stroke-dasharray:71.68 10;stroke-dashoffset:35.84}'
  + '#stick .pt-ticks{fill:none;stroke:rgba(255,255,255,.85);stroke-width:1.5}'
  + '#stick .pt-knob{position:absolute;left:-23px;top:-23px;width:46px;height:46px;box-sizing:border-box;border-radius:50%;'
  + 'background:rgba(255,255,255,.2);border:1.5px solid rgba(255,255,255,.9);box-shadow:0 0 0 1px rgba(0,0,0,.2),0 1px 7px rgba(0,0,0,.35)}'
  + '#stick.full .pt-knob{border-color:var(--hot,#ff6b1a);background:rgba(255,107,26,.2)}';
const SVG_NS = 'http://www.w3.org/2000/svg';

let ctx = null, G = null, View = null, dom = null;
let mode = 'menu', wired = false, unsub = [];
let touch = false, locked = false, adsToggle = false, clock = 0;   // clock: seconds of published frames (times a press on Scope)
let rawLook = true, lockAsync = false, lockProven = false, expectUnlock = false, relock = false, skipMove = false, pauseTap = false;
let touchAt = -1e9, wheelAt = -1e9, lockDropAt = -1e9, padAt = -1e9, lockMisses = 0;
const pointers = new Map();   // pointerId -> { role, look, finger, el, x, y, sx, sy, deg } in client px
const held = { fire: false, board: false, ads: false };
const key = { KeyW: false, KeyA: false, KeyS: false, KeyD: false, ArrowUp: false, ArrowLeft: false, ArrowDown: false, ArrowRight: false, Tab: false, Space: false, ShiftLeft: false, ShiftRight: false };
const mouse = { fire: false, ads: false, drag: false, x: 0, y: 0 };
const stick = { id: null, r: STICK_R, ox: 0, oy: 0, x: 0, y: 0, kx: 0, ky: 0, hx: 0, hy: 0, full: false, dirty: false, el: null, knob: null };
const pend = { lookX: 0, lookY: 0, fire: false, reload: false, swap: false, pause: false, gadgets: [] };
const pad = { off: false, live: false, seeded: false, scan: 0, index: -1, was: [], mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, ads: false, board: false };
const gyro = { on: false, yaw: 0, age: 0 };

const live = () => mode === 'play' && !G.paused;
const isEl = (t) => !!t && t.nodeType === 1;
const editable = (t) => isEl(t) && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
/** The canvas and the HUD are ours. Menus and toasts (#screens, #toasts) keep every event. */
const owns = (t) => isEl(t) && dom.stage.contains(t) && !(dom.screens && dom.screens.contains(t)) && !(dom.toasts && dom.toasts.contains(t));
const control = (t) => { const el = isEl(t) ? t.closest('[data-act]') : null; return el && owns(el) ? el : null; };
const px = (v) => Math.round(v * 10) / 10 + 'px';

// ---------- actions ----------
function togglePause() {
  const flow = ctx.Flow;
  if (flow && flow.pause) flow.pause(!G.paused);
  pend.pause = true;
}
/** Gear (shield, rocket ...) belongs to the pro control scheme; the simple play screen has fire, reload and the
 *  grenade (SPEC 13.14). */
const proControls = () => { const g = ctx && ctx.G; return !!(g && g.cfg && g.cfg.controls === 'pro'); };
const simpleGear = (id) => { const g = ctx && ctx.G; return id === SIMPLE_GADGET && !(g && g.cfg && g.cfg.nade === false); };
/** "Tap to scope" (Settings, Controls; off by default): for players who cannot hold a thumb down. */
const tapScope = () => { const g = ctx && ctx.G; return !!(g && g.cfg && g.cfg.scopeTap); };
/** One-shot actions: reload | swap | g:<gadgetId>. */
function tap(act) {
  if (act === 'reload') pend.reload = true;
  else if (act === 'swap') pend.swap = true;
  else if (act.startsWith('g:') && (proControls() || simpleGear(act.slice(2))) && GADGETS[act.slice(2)] && pend.gadgets.length < GADGET_IDS.length) pend.gadgets.push(act.slice(2));
}
/** A pointer (finger, or the mouse on a HUD control) lands on a [data-act] element other than pause. */
function press(p, el) {
  const act = el.dataset.act;
  p.el = el; p.drag = p.mouse && act === 'fire';   // the mouse held on Fire drags the view; a thumb only fires
  p.role = act === 'fire' || act === 'ads' || act === 'board' ? act : 'tap';
  if (act === 'fire') pend.fire = true;         // latched for one frame, so a tap shorter than a frame still fires
  else if (act === 'ads') { p.t0 = clock; p.was = adsToggle; }   // the scope is up while the thumb is down; lifting it decides what stays (endPointer)
  else if (act !== 'board') tap(act);
  el.setAttribute('data-held', '');
}

// ---------- pointers (touch and pen) ----------
/** A finger or pen on the glass, or the mouse on a HUD control (`mouse`). Only the mouse can ever drag the view. */
const newPointer = (x, y, finger, mouse) => ({ role: 'rest', drag: false, mouse: !!mouse, finger, el: null, x, y, sx: x, sy: y });
/** The phone's motion is live: it is the aim, and its flick reloads. */
const motionAim = () => { const p = G && G.pose; return !!(p && p.ok); };
function addLook(dx, dy, deg) { const d = View.delta(dx, dy); pend.lookX += d.x * deg; pend.lookY -= d.y * deg; }
function recount() {
  held.fire = held.board = held.ads = false;
  for (const p of pointers.values()) { if (p.role === 'fire') held.fire = true; else if (p.role === 'board') held.board = true; else if (p.role === 'ads') held.ads = true; }
}
function holding(el) {
  for (const p of pointers.values()) { if (p.el === el) return true; }
  return false;
}
function onPointerDown(e) {
  if (e.pointerType === 'mouse') return;        // the mouse is read from mouse events: the dependable path under pointer lock
  const el = control(e.target);
  if (el && el.dataset.act === 'pause') { e.preventDefault(); pauseTap = true; togglePause(); Input.rumble(TICK_MS); return; }
  if (G.paused || !owns(e.target)) return;
  e.preventDefault();
  if (locked) unlock();                         // a thumb on the glass: give the screen back to the touch controls
  endPointer(e.pointerId);
  const p = newPointer(e.clientX, e.clientY, e.pointerType === 'touch', false);
  pointers.set(e.pointerId, p);
  // Capture on the stage: the HUD may redraw the element under the thumb without costing us the touch.
  try { dom.stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer: its events still bubble to us */ }
  const zone = !el && stick.id === null && e.target.closest('#stickZone');
  if (el) { press(p, el); if (p.role === 'tap' || p.role === 'ads') Input.rumble(TICK_MS); }
  else if (zone) startStick(p, e.pointerId, zone);
  recount();
}
function movePointer(p, cx, cy) {
  const dx = cx - p.x, dy = cy - p.y;
  p.x = cx; p.y = cy;
  if (p.role === 'stick') moveStick(cx, cy);
  else if (!p.mouse) return;                    // a finger never aims: on a phone the phone itself is the aim (SPEC 6.5)
  else if (p.drag) addLook(dx, dy, DRAG_DEG);
  else if (p.role === 'ads' && Math.hypot(cx - p.sx, cy - p.sy) >= ADS_SLOP) p.drag = true;   // a deliberate drag aims; a click never nudges
}
function endPointer(id) {
  const p = pointers.get(id);
  if (!p) return;
  pointers.delete(id);
  if (p.role === 'stick') endStick();
  // Scope: it is up while the thumb is down and comes down with it (SPEC 13.18). Only with "Tap to scope" does a quick
  // tap switch it (on stays on); a hold was the scope itself there too and ends with the thumb.
  else if (p.role === 'ads') adsToggle = tapScope() && clock - p.t0 < ADS_TAP ? !p.was : false;
  recount();
  if (p.el && !holding(p.el)) p.el.removeAttribute('data-held');
  if (id !== MOUSE) { try { dom.stage.releasePointerCapture(id); } catch (err) { /* already released */ } }
}
function onPointerMove(e) { const p = pointers.get(e.pointerId); if (p) movePointer(p, e.clientX, e.clientY); }
function onPointerEnd(e) { endPointer(e.pointerId); }
function onLostCapture(e) { if (e.target === dom.stage) endPointer(e.pointerId); }
/** The last finger has left the glass: whatever became of its pointerup, no touch can still be holding anything. */
function onTouchEnd(e) {
  if (e.touches.length) return;
  for (const [id, p] of pointers) { if (p.finger) endPointer(id); }
}
/** Keeps a held thumb from becoming a selection, callout, zoom or click: the first three would cancel the touch, and the
 *  click of the tap that paused must not land on the overlay that opens under it. */
function onTouchGuard(e) {
  if ((live() || pauseTap) && e.cancelable && owns(e.target)) e.preventDefault();
  if (e.type === 'touchstart') pauseTap = false;
}
function onAnyPointer(e) {
  if (e.pointerType === 'touch' || e.pointerType === 'pen') { touch = true; touchAt = performance.now(); } else if (e.type === 'pointerdown' && e.pointerType === 'mouse') touch = false;
}

// ---------- floating move stick ----------
function startStick(p, id, zone) {
  const o = View.point(p.x, p.y);
  p.role = 'stick';
  stick.id = id; stick.ox = p.x; stick.oy = p.y; stick.x = stick.y = stick.kx = stick.ky = 0; stick.full = false;
  // Against an edge a full-size stick could never be pushed that way: fit this one to the room the thumb has.
  stick.r = clamp(Math.min(o.x, o.y, View.w - o.x, View.h - o.y) - STICK_EDGE, STICK_MIN, STICK_R);
  if (!stick.el || stick.el.parentNode !== zone) buildStick(zone);
  homeStick();
  stick.el.classList.add('on');
}
function moveStick(cx, cy) {
  let dx = cx - stick.ox, dy = cy - stick.oy;
  const r = stick.r, len = Math.hypot(dx, dy), m = Math.min(1, len / r);
  if (len > r) {                                // the base trails a thumb that pushes past the rim: reversing never costs more than a diameter
    const over = 1 - r / len;
    stick.ox += dx * over; stick.oy += dy * over; dx -= dx * over; dy -= dy * over;
  }
  const d = View.delta(dx, dy);
  const gain = m > STICK_DEAD ? Math.pow((m - STICK_DEAD) / (1 - STICK_DEAD), STICK_CURVE) / (m * r) : 0;
  stick.x = d.x * gain; stick.y = -d.y * gain; stick.kx = d.x; stick.ky = d.y; stick.full = m >= 1; stick.dirty = true;
}
function endStick() {
  stick.id = null; stick.x = stick.y = 0; stick.dirty = false;
  if (stick.el) stick.el.classList.remove('on', 'full');
}
function svgNode(tag, cls, attrs) {
  const n = document.createElementNS(SVG_NS, tag);
  n.setAttribute('class', cls);
  for (const k in attrs) n.setAttribute(k, attrs[k]);
  return n;
}
function buildStick(zone) {
  if (stick.el) stick.el.remove();
  const el = zone.querySelector('#stick') || document.createElement('div');
  const dial = svgNode('svg', 'pt-dial', { viewBox: '-58 -58 116 116', 'aria-hidden': 'true' });
  dial.append(svgNode('circle', 'pt-shade', { r: 52 }), svgNode('circle', 'pt-ring', { r: 52 }), svgNode('path', 'pt-ticks', { d: 'M0-52v7M52 0h-7M0 52v-7M-52 0h7' }));
  const knob = document.createElement('i');
  knob.className = 'pt-knob';
  el.id = 'stick'; el.textContent = ''; el.append(dial, knob);
  zone.appendChild(el);
  stick.el = el; stick.knob = knob;
}
/** Where the stick element's own origin sits on the stage, whatever the zone's layout and the stage rotation. */
function homeStick() {
  stick.el.style.transform = 'none';
  const r = stick.el.getBoundingClientRect(), h = View.point(r.left, r.top);
  stick.hx = h.x; stick.hy = h.y;
  drawStick();
}
function drawStick() {
  const o = View.point(stick.ox, stick.oy), k = stick.r / STICK_R;
  stick.dirty = false;
  stick.el.style.transform = 'translate3d(' + px(o.x - stick.hx) + ',' + px(o.y - stick.hy) + ',0) scale(' + k + ')';
  stick.knob.style.transform = 'translate3d(' + px(stick.kx / k) + ',' + px(stick.ky / k) + ',0)';
  stick.el.classList.toggle('full', stick.full);
}
function onResize() { if (stick.id !== null) homeStick(); }

// ---------- mouse and pointer lock ----------
/** Browsers echo a tap as mouse events. Those are not a mouse. */
function ghost(e) { const sc = e.sourceCapabilities; return sc ? sc.firesTouchEvents : performance.now() - touchAt < GHOST_MS; }
function onMouseDown(e) {
  if (ghost(e)) return;
  const el = locked || e.button !== 0 ? null : control(e.target);   // only the left button presses HUD controls
  if (el && el.dataset.act === 'pause') { e.preventDefault(); togglePause(); return; }
  if (G.paused || !(locked || owns(e.target))) return;
  e.preventDefault();
  touch = false; mouse.x = e.clientX; mouse.y = e.clientY;
  if (el) return pressWithMouse(el);
  if (e.button === 0) { mouse.fire = true; pend.fire = true; } else if (e.button === 2) mouse.ads = true;
  mouse.drag = true;                            // until the lock is granted (or for good, if it is refused) a held button drags the view
  if (!locked) requestLock();
}
function pressWithMouse(el) {
  endPointer(MOUSE);
  const p = newPointer(mouse.x, mouse.y, false, true);
  pointers.set(MOUSE, p);
  press(p, el);
  recount();
}
function onMouseMove(e) {
  if (!live()) return;
  if (locked) {
    if (skipMove) skipMove = false;             // the first report after locking can carry the cursor's jump to the centre
    else addLook(e.movementX || 0, e.movementY || 0, MOUSE_DEG);
    return;
  }
  if (!(e.buttons & 1)) { mouse.fire = false; endPointer(MOUSE); }   // a button let go outside the window never sends mouseup
  if (!(e.buttons & 2)) mouse.ads = false;
  if (!e.buttons) mouse.drag = false;
  const p = pointers.get(MOUSE);
  if (p) movePointer(p, e.clientX, e.clientY);
  else if (mouse.drag) addLook(e.clientX - mouse.x, e.clientY - mouse.y, DRAG_DEG);
  mouse.x = e.clientX; mouse.y = e.clientY;
}
function onMouseUp(e) {
  if (e.button === 0) { mouse.fire = false; endPointer(MOUSE); } else if (e.button === 2) mouse.ads = false;
  if (!e.buttons) mouse.drag = false;
  if (live() && (locked || owns(e.target))) e.preventDefault();      // side buttons must not navigate away mid-match
}
function onWheel(e) {
  if (!live() || !(locked || owns(e.target))) return;
  e.preventDefault();
  const t = performance.now();
  if (t - wheelAt > WHEEL_GAP) { pend.swap = true; touch = false; }   // one swap per gesture, however long a trackpad keeps coasting
  wheelAt = t;
}
function onContextMenu(e) { if (live() && !editable(e.target)) e.preventDefault(); }
function requestLock() {
  const el = dom.gl;
  // A sandboxed frame refuses every time and logs each refusal: stop asking there. A browser that has granted the lock
  // before is only refusing for a moment (Chrome does for a second after Esc), so there every click asks again.
  if (!el || !el.requestPointerLock || (!lockProven && lockMisses >= LOCK_TRIES)) return;
  if (G.chance) return;                         // the second-chance card stands (SPEC 13.16): its buttons need the cursor until it is answered
  try {
    const p = rawLook ? el.requestPointerLock({ unadjustedMovement: true }) : el.requestPointerLock();   // raw counts: no OS pointer acceleration
    lockAsync = !!(p && p.catch);
    if (lockAsync) p.catch(onLockRefused);
  } catch (err) { lockMisses++; }               // refused: hold-drag look keeps working
}
function onLockRefused(err) {
  if (!rawLook || !err || err.name !== 'NotSupportedError') { lockMisses++; return; }
  rawLook = false;                              // this platform has no raw mouse input: ask again for the ordinary lock
  if (live() && !touch) requestLock();
}
function unlock() {
  if (!document.pointerLockElement) return;
  expectUnlock = true;
  try { document.exitPointerLock(); } catch (err) { expectUnlock = false; }
}
function onLockChange() {
  const was = locked;
  locked = !!dom.gl && document.pointerLockElement === dom.gl;
  if (locked) { skipMove = true; lockProven = true; lockMisses = 0; if (!live() || G.chance) unlock(); return; }   // granted too late: a menu or the card is up
  if (!was) return;
  mouse.fire = mouse.ads = mouse.drag = false;
  if (expectUnlock) { expectUnlock = false; return; }
  if (!live()) return;
  relock = true; lockDropAt = performance.now();
  togglePause();                                // Escape belongs to the browser while locked: losing the lock is the pause key
}
function onLockError() { if (!lockAsync) { rawLook = false; lockMisses++; } }   // engines without a promise report a refusal only here

// ---------- keyboard ----------
function onKeyDown(e) {
  if (e.isComposing || editable(e.target)) return;
  const c = e.code, combo = e.ctrlKey || e.metaKey || e.altKey;
  if (c === 'Escape' || (c === 'KeyP' && !combo)) {
    if (!e.repeat && (c !== 'Escape' || performance.now() - lockDropAt > LOCK_ECHO_MS)) togglePause();
    return;
  }
  if (G.paused || G.chance || combo) return;      // the pause sheet and the second-chance card (SPEC 13.16) own the keyboard
  const act = KEY_TAPS[c];
  if (!act && !(c in key)) return;
  e.preventDefault();
  touch = false;
  if (!act) key[c] = true; else if (!e.repeat) tap(act);
}
function onKeyUp(e) { if (key[e.code]) key[e.code] = false; }

// ---------- gamepad ----------
const padDown = (b) => !!b && (b.pressed || b.value > 0.5);
/** Triggers latch with hysteresis so a finger resting on one cannot flutter. */
const padPull = (b, was) => (b ? Math.max(b.value || 0, b.pressed ? 1 : 0) : 0) > (was ? PAD.ease : PAD.pull);
/** Gain for a stick vector: radial dead zone, response rescaled to start from zero at its edge, then curved. */
function padGain(x, y, dead, curve) {
  const m = Math.hypot(x, y);
  return m > dead ? Math.pow(Math.min(1, (m - dead) / (1 - dead)), curve) / m : 0;
}
function restPad() { pad.fire = pad.ads = pad.board = false; pad.mx = pad.mz = pad.yaw = pad.pitch = 0; }
function pollPad(dt) {
  if (pad.off || !navigator.getGamepads) return;
  if (!pad.live && (pad.scan -= dt) > 0) return;
  pad.scan = 1;
  let list, g = null;
  try { list = navigator.getGamepads(); } catch (err) { pad.off = true; pad.live = false; return restPad(); }   // blocked by the embedding page's permissions policy
  for (let i = 0; i < list.length; i++) {
    const c = list[i];
    if (c && c.connected !== false && c.buttons && (!g || (c.mapping === 'standard' && g.mapping !== 'standard'))) g = c;
  }
  if (g && g.index !== pad.index) { pad.index = g.index; pad.seeded = false; }
  pad.live = !!g;
  if (g) readPad(g); else restPad();
}
function readPad(g) {
  const b = g.buttons, a = g.axes, was = pad.was;
  let busy = false;
  for (let i = 0; i < b.length; i++) {
    const down = padDown(b[i]);
    if (down) busy = true;
    if (down && !was[i] && pad.seeded) { if (i === PAD.start) togglePause(); else if (PAD_TAPS[i] && live()) tap(PAD_TAPS[i]); }
    was[i] = down;
  }
  pad.seeded = true;                            // buttons already held when we first look are not presses
  if (!live()) return restPad();
  const lx = a[0] || 0, ly = a[1] || 0, rx = a[2] || 0, ry = a[3] || 0;
  const move = padGain(lx, ly, PAD.deadMove, 1), look = padGain(rx, ry, PAD.deadLook, PAD.curve);
  pad.mx = lx * move; pad.mz = -ly * move; pad.yaw = rx * look * PAD.yaw; pad.pitch = -ry * look * PAD.pitch;
  pad.fire = padPull(b[PAD.rt], pad.fire); pad.ads = padPull(b[PAD.lt], pad.ads); pad.board = padDown(b[PAD.back]);
  if (busy || move || look) { touch = false; padAt = performance.now(); }
}
function onPadChange() { pad.scan = 0; }
function buzzPad(ms) {
  try {
    const g = navigator.getGamepads()[pad.index], act = g && g.vibrationActuator;
    if (act && act.playEffect) act.playEffect('dual-rumble', { duration: ms, strongMagnitude: 0.5, weakMagnitude: 0.8 }).catch(() => {});
  } catch (err) { /* no rumble motor to drive */ }
}

// ---------- lifecycle ----------
function releaseHeld() {
  for (const id of Array.from(pointers.keys())) endPointer(id);
  for (const c in key) key[c] = false;
  mouse.fire = mouse.ads = mouse.drag = false;
  pad.seeded = false; restPad();
  gyro.on = false;
  pend.lookX = pend.lookY = 0; pend.fire = pend.reload = pend.swap = false; pend.gadgets.length = 0;
}
function onPause(ev) {
  const on = !!(ev && ev.on);
  if (on && locked) relock = true;
  releaseHeld();
  if (on) return unlock();                      // the pause overlay needs the cursor
  if (G.chance) return;                         // resumed under the second-chance card: the cursor stays with it, mouse look comes back when it is taken (onChance)
  const again = relock && mode === 'play' && !touch && navigator.userActivation && navigator.userActivation.isActive;
  relock = false;
  if (again) requestLock();                     // resumed by a click or a key: go straight back to mouse look
}
/** The second chance is a card with buttons (SPEC 13.16): it needs the cursor, like the pause sheet; mouse look
 *  comes back with the click or the key that takes it. */
function onChance(ev) {
  const op = ev && ev.op;
  if (op === 'offer') { if (locked) relock = true; releaseHeld(); unlock(); return; }
  if (op !== 'take') { if (op === 'gone') relock = false; return; }
  const again = relock && live() && !touch && navigator.userActivation && navigator.userActivation.isActive;
  relock = false;
  if (again) requestLock();
}
function onAway() {
  releaseHeld();
  if (G.role === 'solo' && live()) togglePause();   // nobody is at the controls: hold the practice match
}
function onHide() { if (document.hidden) onAway(); }
function onLife(ev) { if (ev && ev.me) adsToggle = false; }
/** The reload gesture (Sensors): the phone snapped towards the ground. Only where the phone itself is the aim. */
function onFlick() { if (live() && motionAim() && (G.cfg || NO_CFG).flick !== false) pend.reload = true; }
function onSwap(ev) { if (ev && ev.mine) adsToggle = false; }
function wire(on) {
  const s = dom.stage, hard = { passive: false };
  const set = (target, type, fn, opts) => (on ? target.addEventListener(type, fn, opts) : target.removeEventListener(type, fn, opts));
  set(s, 'pointerdown', onPointerDown, hard); set(s, 'lostpointercapture', onLostCapture);
  set(s, 'touchstart', onTouchGuard, hard); set(s, 'touchmove', onTouchGuard, hard);
  set(window, 'touchend', onTouchEnd); set(window, 'touchcancel', onTouchEnd);
  set(s, 'mousedown', onMouseDown); set(s, 'wheel', onWheel, hard);
  set(window, 'pointermove', onPointerMove); set(window, 'pointerup', onPointerEnd); set(window, 'pointercancel', onPointerEnd);
  set(window, 'mousemove', onMouseMove); set(window, 'mouseup', onMouseUp); set(window, 'contextmenu', onContextMenu);
  set(window, 'keydown', onKeyDown); set(window, 'keyup', onKeyUp);
  set(window, 'blur', onAway); set(window, 'pagehide', onAway); set(document, 'visibilitychange', onHide);
}
function wireAlways() {
  const quiet = { capture: true, passive: true };
  window.addEventListener('pointerdown', onAnyPointer, quiet); window.addEventListener('pointerup', onAnyPointer, quiet); window.addEventListener('pointercancel', onAnyPointer, quiet);
  window.addEventListener('gamepadconnected', onPadChange); window.addEventListener('gamepaddisconnected', onPadChange);
  document.addEventListener('pointerlockchange', onLockChange); document.addEventListener('pointerlockerror', onLockError);
  const css = document.createElement('style');
  css.id = 'pt-input-css'; css.textContent = STICK_CSS;
  document.head.appendChild(css);
}

// ---------- publish ----------
function publish(dt) {
  const inp = G.input, cfg = G.cfg || NO_CFG, on = live();
  clock += dt > 0 ? dt : 0;
  let mx = 0, mz = 0, lookX = 0, lookY = 0, aimX = 0;
  if (on) {
    mx = stick.x + pad.mx + (key.KeyD || key.ArrowRight ? 1 : 0) - (key.KeyA || key.ArrowLeft ? 1 : 0);
    mz = stick.y + pad.mz + (key.KeyW || key.ArrowUp ? 1 : 0) - (key.KeyS || key.ArrowDown ? 1 : 0);
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    const s = clamp(cfg.sens > 0 ? cfg.sens : 1, 0.05, 5);   // the Client scales what we publish for ADS, zoom and aim assist
    lookX = (pend.lookX + pad.yaw * dt) * s;
    lookY = (pend.lookY + pad.pitch * dt) * s * (cfg.invertY ? -1 : 1) || 0;      // || 0: never a negative zero
    // The phone is the aim on the training range too: every degree it turns is a degree of view, never scaled.
    // The range has no north, so the turn is published as a change (aimX); the tilt the Client reads from the pose
    // itself, as it does for both angles in the real world.
    // pose.turn is the phone's turn with no compass in it: the range needs no north, and the compass's slow corrections
    // would otherwise creep into the view.
    const pose = G.pose, at = pose && Number.isFinite(pose.turn) ? pose.turn : pose ? pose.yaw : NaN;
    if (pose && pose.ok && G.world === 'sim' && Number.isFinite(at)) {
      const dy = angDiff(at, gyro.yaw);
      gyro.age += dt;
      if (dy) {
        if (gyro.on && Math.abs(dy) < Math.max(GYRO_JUMP, GYRO_RATE * gyro.age)) aimX = dy;
        gyro.age = 0;
      }
      gyro.on = true; gyro.yaw = at;
    } else { gyro.on = false; gyro.age = 0; }
  } else { gyro.on = false; gyro.age = 0; }
  inp.mx = mx; inp.mz = mz; inp.lookX = lookX; inp.lookY = lookY; inp.aimX = aimX;
  inp.fire = on && (held.fire || mouse.fire || key.Space || pad.fire || pend.fire);
  if (adsToggle && !cfg.scopeTap) adsToggle = false;      // the setting was switched off while a tap held the scope up
  inp.ads = mode === 'play' && (adsToggle || held.ads || mouse.ads || key.ShiftLeft || key.ShiftRight || pad.ads);
  inp.reload = on && pend.reload; inp.swap = on && pend.swap; inp.pause = pend.pause;
  inp.gadget = on && pend.gadgets.length ? pend.gadgets.shift() : null;
  inp.board = on && (held.board || key.Tab || pad.board);
  inp.touch = touch; inp.locked = locked;
  pend.lookX = pend.lookY = 0; pend.fire = pend.reload = pend.swap = pend.pause = false;
}

export const Input = {
  get mode() { return mode; },

  init(c) {
    if (ctx) Input.setMode('menu');
    unsub.forEach((off) => off()); unsub = [];
    ctx = c; G = c.G; View = c.View; dom = c.dom || {};
    if (typeof window === 'undefined' || !dom.stage) return;
    touch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    unsub = [c.bus.on('pause', onPause), c.bus.on('spawn', onLife), c.bus.on('kill', onLife), c.bus.on('swap', onSwap), c.bus.on('flick', onFlick), c.bus.on('resize', onResize),
      c.bus.on('chance', onChance)];
    if (!wired) { wired = true; wireAlways(); }
  },

  /** Publish G.input for this frame, then clear the one-frame buffers. */
  update(dt) {
    if (!G) return;
    if (mode === 'play' && wired) pollPad(dt);
    publish(dt);
    if (stick.dirty) drawStick();
  },

  /** 'play': read the controls. 'menu': let go of everything and leave every event to the page. */
  setMode(next) {
    next = next === 'play' ? 'play' : 'menu';
    if (!ctx || next === mode) return;      // countdown -> play repeats 'play': thumbs already down must stay down
    mode = next;
    releaseHeld();
    adsToggle = false; relock = false; pend.pause = false; lockMisses = 0;
    if (!wired) return;
    wire(next === 'play');
    if (next === 'menu') return unlock();
    const a = document.activeElement;
    if (a && a !== document.body && a.blur) a.blur();   // a menu button left focused would be pressed by Space
  },

  /** Vibrate for ms (or a pattern array) when cfg.haptics is on. Safe everywhere; returns whether the phone took it. */
  rumble(ms) {
    if (!G || !G.cfg || !G.cfg.haptics || typeof navigator === 'undefined') return false;
    const pattern = Array.isArray(ms) ? ms : clamp(Math.round(+ms) || 0, 0, 2000);
    if (pad.live && performance.now() - padAt < PAD_RECENT_MS) buzzPad(Array.isArray(pattern) ? pattern.reduce((sum, v) => sum + v, 0) : pattern);
    try { return !!(navigator.vibrate && navigator.vibrate(pattern)); } catch (err) { return false; }
  },
};
