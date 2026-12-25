// Player input (SPEC 6.5): touch, mouse, keyboard, gamepad and the phone's own motion -> G.input (SPEC 4.5).
// On a phone you aim by moving the phone, in both worlds, and by nothing else: a finger on the glass never turns the
// view (the owner's rule: no swipe-to-aim), also before the phone's motion is live. The mouse and the pad aim a desktop.
// Event handlers only collect. update() publishes once per frame and then clears the one-frame buffers, so Client
// sees every pulse and every look delta for exactly one frame. Positions and deltas go through View, so a stage
// rotated by the landscape lock plays exactly like an upright one.
import { WEAPONS, GADGETS, GADGET_IDS, SIMPLE_GADGET } from '../core/const.js';
import { clamp, angDiff } from '../core/util.js';

const MOUSE_DEG = 0.08;    // pointer-locked mouse: degrees per count
const DRAG_DEG = 0.14;     // hold-drag mouse look (pointer lock refused): degrees per px
const ADS_SLOP = 10;       // px the mouse may move on the ADS button before it starts to drag the view
const ADS_TAP = 0.22;      // s: with "Tap to scope" (cfg.scopeTap) a shorter press on Scope is a tap and switches the scope; a longer one is a hold
const WHEEL_GAP = 160;     // ms without wheel events that separates two turns of the wheel
const INSPECT_HOLD = 0.45; // s a thumb rests on the icon of the blaster in hand before it is turned over and looked at
const INSPECT_SLOP = 26;   // ...and the px it may roll meanwhile
const ZOOM_SLIDE = 28;     // stage px the thumb on Scope slides up for the second step, and back down for the first
const ZOOM_AGAIN = 0.15;   // s before a scope that did not take the wanted step is asked again
const PALM_PX = 110;       // a touch this wide is the ball of a hand, on a phone whose fingers have measured under...
const FINGER_PX = 60;      // ...this much (some phones report one made-up size for every touch: those are left alone)
const GHOST_MS = 800;      // mouse events this soon after a touch are the browser echoing the tap
const LOCK_ECHO_MS = 400;  // an Escape keydown this soon after the lock dropped is the same key press
const LOCK_TRIES = 3;      // refusals in a row, where the lock was never granted, before a match settles for hold-drag look
const GYRO_JUMP = 30;      // degrees in one reading: the sensor re-centred, nobody turned...
const GYRO_RATE = 1500;    // ...unless that much time went by: a person turns the phone at up to this many degrees a second
const TICK_MS = 12;        // haptic tick under a touch button
const PAD_RECENT_MS = 15000;
const PAD = { deadMove: 0.16, deadLook: 0.12, curve: 1.8, yaw: 230, pitch: 150, pull: 0.35, ease: 0.2, start: 9, back: 8, lt: 6, rt: 7 };
/** Standard-mapping buttons: X reload, Y last blaster, right stick pressed = next scope step, bumpers and d-pad throw the
 *  six gadgets. The simple controls have no such gear: there the d-pad picks the three places and looks at the blaster. */
const PAD_TAPS = { 2: 'reload', 3: 'swap', 11: 'zoom', 4: 'g:shield', 5: 'g:nade', 12: 'g:strike', 13: 'g:turret', 14: 'g:flash', 15: 'g:rocket' };
const PAD_SIMPLE = { 12: 'slot:0', 15: 'slot:1', 13: 'slot:2', 14: 'inspect' };
const KEY_TAPS = { KeyR: 'reload', KeyQ: 'swap', KeyF: 'inspect', KeyG: 'g:' + SIMPLE_GADGET };
['slot:0', 'slot:1', 'slot:2', ...GADGET_IDS.map((id) => 'g:' + id)].forEach((act, i) => { KEY_TAPS['Digit' + (i + 1)] = KEY_TAPS['Numpad' + (i + 1)] = act; });   // 1 2 3 the places, 4 to 9 the gear
const MOUSE = 'mouse';     // the mouse's key in the pointer table while it presses a HUD control
const NO_CFG = {};

let ctx = null, G = null, View = null, dom = null;
let mode = 'menu', wired = false, unsub = [];
let touch = false, locked = false, adsToggle = false, tapLv = 0, clock = 0;   // clock: seconds of published frames (times a press); tapLv: the scope step taps have reached
let refire = false, zoomAsked = -9, finger = Infinity;   // finger: the smallest touch this phone has reported
let rawLook = true, lockAsync = false, lockProven = false, expectUnlock = false, relock = false, skipMove = false, pauseTap = false;
let touchAt = -1e9, wheelAt = -1e9, lockDropAt = -1e9, padAt = -1e9, lockMisses = 0;
const pointers = new Map();   // pointerId -> { role, finger, el, x, y, sx, sy, t0, ... } in client px
const held = { fire: false, board: false, ads: false };
const key = { KeyW: false, KeyA: false, KeyS: false, KeyD: false, ArrowUp: false, ArrowLeft: false, ArrowDown: false, ArrowRight: false, Tab: false, Space: false, ShiftLeft: false, ShiftRight: false };
const mouse = { fire: false, ads: false, drag: false, x: 0, y: 0 };
const pend = { lookX: 0, lookY: 0, fire: false, swing: false, reload: false, swap: false, slot: null, zoom: false, inspect: false, pause: false, gadgets: [] };
const grips = new Map();      // the gear buttons that are down: what holds each (a pointer, a key code, a pad button's number) -> its gear id
const SLIDE_OFF = 28;      // client px past the edge of the grenade button before a thumb has slid off it
const pad = { off: false, live: false, seeded: false, scan: 0, index: -1, was: [], mx: 0, mz: 0, yaw: 0, pitch: 0, fire: false, ads: false, board: false };
const gyro = { on: false, yaw: 0, age: 0 };

const live = () => mode === 'play' && !G.paused;
const isEl = (t) => !!t && t.nodeType === 1;
const editable = (t) => isEl(t) && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
/** The canvas and the HUD are ours. Menus and toasts (#screens, #toasts) keep every event. */
const owns = (t) => isEl(t) && dom.stage.contains(t) && !(dom.screens && dom.screens.contains(t)) && !(dom.toasts && dom.toasts.contains(t));
const control = (t) => { const el = isEl(t) ? t.closest('[data-act]') : null; return el && owns(el) ? el : null; };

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
const me = () => G.self || NO_CFG;
const gun = () => WEAPONS[me().weapon] || NO_CFG;
/** The place in hand: 0 | 1 a blaster, 2 the blade. */
const inHand = () => (gun().melee ? 2 : Math.max(0, (me().slots || []).indexOf(me().weapon)));
/** One-shot actions: reload | swap | zoom | inspect | slot:<0|1|2> | g:<gadgetId>. by: who presses it, for gear that is held
 *  in the hand until the button is let go (G.input.gadgetHold). */
function tap(act, by) {
  if (act === 'reload') pend.reload = true;
  else if (act === 'swap') pend.swap = true;
  else if (act === 'zoom') { if (gun().zooms && G.input.ads) { pend.zoom = true; if (adsToggle) tapLv = 3 - tapLv; } }
  else if (act === 'inspect') pend.inspect = true;
  else if (act.startsWith('slot:')) { const n = +act.slice(5); if (n === 0 || n === 1 || n === 2) pend.slot = n; }
  else if (act.startsWith('g:') && (proControls() || simpleGear(act.slice(2))) && GADGETS[act.slice(2)] && pend.gadgets.length < GADGET_IDS.length) {
    pend.gadgets.push(act.slice(2)); grips.set(by, act.slice(2));
  }
}
function ungrip(by) { grips.delete(by); }
/** The grenade that is up in the hand, or null. */
const inHandNow = () => { const p = me().prime; return p && p.on && !p.out ? p.g : null; };
const grasped = (g) => { for (const v of grips.values()) if (v === g) return true; return false; };
/** The button is no longer held, but nobody let go of it: the phone took the touch away, the pad is gone. Letting go throws,
 *  so a grenade that nothing else holds is put away (Client, bus `away`). */
function losegrip(by) {
  const g = grips.get(by), up = inHandNow();
  grips.delete(by);
  if (!g || grasped(g) || (up && up !== g)) return;
  const i = pend.gadgets.indexOf(g);
  if (i >= 0) pend.gadgets.splice(i, 1);          // the frame has not even seen the press
  ctx.bus.emit('away');
}
/** The gear held now (G.input.gadgetHold). A grenade in the hand counts for as long as any of its buttons is down, whatever
 *  else is pressed meanwhile; otherwise it is what was pressed in this frame, or last. */
function gripped(fresh) {
  const up = inHandNow();
  if (up && grasped(up)) return up;
  if (fresh && grasped(fresh)) return fresh;
  let last = null;
  for (const g of grips.values()) last = g;
  return last;
}
/** A pointer (finger, or the mouse on a HUD control) lands on a [data-act] element other than pause. */
function press(p, el) {
  const act = el.dataset.act;
  p.el = el; p.drag = p.mouse && act === 'fire';   // the mouse held on Fire drags the view; a thumb only fires
  p.role = act === 'fire' || act === 'ads' || act === 'board' ? act : 'tap'; p.t0 = clock;
  if (act === 'fire') pullFire();
  else if (act === 'ads') {                     // the scope is up while the thumb is down; lifting it decides what stays (endPointer)
    p.was = adsToggle; p.ay = View.point(p.x, p.y).y; p.lv = 0;
    if (gun().melee) pend.swing = true;         // the blade: Scope is the heavy swing, also for a tap shorter than a frame
  } else if (act === 'slot:' + inHand()) p.role = 'hand';   // the one in hand: resting on it inspects it (update)
  else if (act !== 'board') {
    tap(act, p);
    if (grips.has(p)) p.box = el.getBoundingClientRect ? el.getBoundingClientRect() : null;
  }
  el.setAttribute('data-held', '');
}

/** Fire counts from the touch itself, not from the next look at the glass: latched for one frame, so a tap shorter than a
 *  frame still fires. Let go and pressed again between two frames, the trigger is seen open for one frame first:
 *  otherwise a blaster that shoots once a pull would miss the second tap on a slow phone. */
function pullFire() { if (!pend.fire && G.input.fire && !held.fire && !mouse.fire) refire = true; pend.fire = true; }
/** The thumb on Scope slid up far enough = the second step, back down = the first. Measured from the furthest it has
 *  been, so neither way ever takes more than one slide. It never moves the view. */
function slideZoom(p) {
  if (!gun().zooms) return;
  const y = View.point(p.x, p.y).y, on = p.lv || me().zoomLv || 1;
  p.ay = on === 2 ? Math.min(p.ay, y) : Math.max(p.ay, y);
  if (Math.abs(y - p.ay) < ZOOM_SLIDE) return;
  p.lv = on === 2 ? 1 : 2; p.ay = y; zoomAsked = -9;
  Input.rumble(TICK_MS);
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
/** The ball of the hand holding the phone is no press. */
function palm(e) {
  const size = Math.max(e.width || 0, e.height || 0);
  if (e.pointerType !== 'touch' || size <= 1) return false;
  finger = Math.min(finger, size);
  return size > PALM_PX && finger < FINGER_PX;
}
function onPointerDown(e) {
  if (e.pointerType === 'mouse') return;        // the mouse is read from mouse events: the dependable path under pointer lock
  const el = palm(e) ? null : control(e.target);
  if (el && el.dataset.act === 'pause') { e.preventDefault(); pauseTap = true; togglePause(); Input.rumble(TICK_MS); return; }
  if (G.paused || !owns(e.target)) return;
  e.preventDefault();
  if (locked) unlock();                         // a thumb on the glass: give the screen back to the touch controls
  endPointer(e.pointerId);
  const p = newPointer(e.clientX, e.clientY, e.pointerType === 'touch', false);
  pointers.set(e.pointerId, p);
  // Capture on the stage: the HUD may redraw the element under the thumb without costing us the touch.
  try { dom.stage.setPointerCapture(e.pointerId); } catch (err) { /* synthetic pointer: its events still bubble to us */ }
  if (el) { press(p, el); if (p.role !== 'fire' && p.role !== 'board') Input.rumble(TICK_MS); }
  recount();
}
function movePointer(p, cx, cy) {
  const dx = cx - p.x, dy = cy - p.y;
  p.x = cx; p.y = cy;
  if (p.box && grips.has(p) && (cx < p.box.left - SLIDE_OFF || cx > p.box.right + SLIDE_OFF || cy < p.box.top - SLIDE_OFF || cy > p.box.bottom + SLIDE_OFF)) ungrip(p);
  if (p.role === 'ads' && !p.mouse) slideZoom(p);
  else if (!p.mouse) return;                    // a finger never aims: on a phone the phone itself is the aim (SPEC 6.5)
  else if (p.drag) addLook(dx, dy, DRAG_DEG);
  else if (p.role === 'ads' && Math.hypot(cx - p.sx, cy - p.sy) >= ADS_SLOP) p.drag = true;   // a deliberate drag aims; a click never nudges
}
/** lost: the touch is over without the finger having been lifted. */
function endPointer(id, lost) {
  const p = pointers.get(id);
  if (!p) return;
  pointers.delete(id); if (lost) losegrip(p); else ungrip(p);
  // Scope: it is up while the thumb is down and comes down with it (SPEC 13.18). Only with "Tap to scope" does a quick
  // tap switch it (on stays on); a hold was the scope itself there too and ends with the thumb.
  if (p.role === 'ads') letScope(p);
  recount();
  if (p.el && !holding(p.el)) p.el.removeAttribute('data-held');
  if (id !== MOUSE) { try { dom.stage.releasePointerCapture(id); } catch (err) { /* already released */ } }
}
/** What a lifted thumb leaves of the scope. "Tap to scope" walks step 1, step 2 (a blaster with two), off. */
function letScope(p) {
  const w = gun(), quick = tapScope() && !w.melee && !p.lv && clock - p.t0 < ADS_TAP;
  if (quick && !p.was) { adsToggle = true; tapLv = 1; }
  else if (quick && tapLv === 1 && w.zooms) { tapLv = 2; zoomAsked = -9; }
  else { adsToggle = false; tapLv = 0; }
}
function onPointerMove(e) { const p = pointers.get(e.pointerId); if (p) movePointer(p, e.clientX, e.clientY); }
function onPointerEnd(e) { endPointer(e.pointerId); }
function onPointerCancel(e) { endPointer(e.pointerId, true); }
function onLostCapture(e) { if (e.target === dom.stage) endPointer(e.pointerId, true); }      // after a pointerup there is nothing left to end
/** The last finger has left the glass: whatever became of its pointerup, no touch can still be holding anything. */
function onTouchEnd(e) {
  if (e.touches.length) return;
  for (const [id, p] of pointers) { if (p.finger) endPointer(id, e.type === 'touchcancel'); }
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
  if (e.button === 0) { pullFire(); mouse.fire = true; } else if (e.button === 2) { mouse.ads = true; if (gun().melee) pend.swing = true; }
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
  if (t - wheelAt > WHEEL_GAP) {                // one step per gesture, however long a trackpad keeps coasting
    touch = false;
    if (G.input.ads && !gun().melee) tap('zoom'); else pend.slot = (inHand() + (e.deltaY < 0 ? 2 : 1)) % 3;
  }
  wheelAt = t;
}
/** Long presses, pinches and drags that are not caught at the touch itself (a thumb that lands beside the stage). */
function onNative(e) { if (live() && !editable(e.target) && e.cancelable) e.preventDefault(); }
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
  if (act) { if (!e.repeat) tap(act, c); return; }
  if (c === 'Space' && !e.repeat) pullFire();
  if (c.startsWith('Shift') && !e.repeat && gun().melee) pend.swing = true;
  key[c] = true;
}
function onKeyUp(e) { if (key[e.code]) key[e.code] = false; ungrip(e.code); }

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
  if (g) return readPad(g);
  restPad();
  for (const by of Array.from(grips.keys())) { if (typeof by === 'number') losegrip(by); }      // the pad is gone, nobody let go
}
function readPad(g) {
  const b = g.buttons, a = g.axes, was = pad.was;
  let busy = false;
  for (let i = 0; i < b.length; i++) {
    const down = padDown(b[i]);
    if (down) busy = true;
    if (down && !was[i] && pad.seeded) { if (i === PAD.start) togglePause(); else if (live()) { const act = (!proControls() && PAD_SIMPLE[i]) || PAD_TAPS[i]; if (act) tap(act, i); } }
    if (!down && was[i]) ungrip(i);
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
const KNOCK = 100;                             // ms: what is shorter is one knock
let buzzUntil = 0;                             // when the pattern that plays now is over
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
  grips.clear();
  gyro.on = false;
  pend.lookX = pend.lookY = 0; clearTaps(); refire = false; pend.gadgets.length = 0;
}
function clearTaps() { pend.fire = pend.swing = pend.reload = pend.swap = pend.zoom = pend.inspect = false; pend.slot = null; }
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
  ctx.bus.emit('away');                         // letting go throws: a grenade in the hand is put away instead (Client)
  if (G.role === 'solo' && live()) togglePause();   // nobody is at the controls: hold the practice match
}
function onHide() { if (document.hidden) onAway(); }
function dropTap() { adsToggle = false; tapLv = 0; }
function onLife(ev) { if (ev && ev.me) dropTap(); }
/** The reload gesture (Sensors): the phone snapped towards the ground. Only where the phone itself is the aim. */
function onFlick() { if (live() && motionAim() && (G.cfg || NO_CFG).flick !== false) pend.reload = true; }
/** Another blaster comes up: a scope a tap held up is gone, a thumb still on Scope starts at the first step. */
function onSwap(ev) { if (!(ev && ev.mine)) return; dropTap(); for (const p of pointers.values()) { if (p.role === 'ads') { p.lv = 0; p.ay = View.point(p.x, p.y).y; } } }
function wire(on) {
  const s = dom.stage, hard = { passive: false };
  const set = (target, type, fn, opts) => (on ? target.addEventListener(type, fn, opts) : target.removeEventListener(type, fn, opts));
  set(s, 'pointerdown', onPointerDown, hard); set(s, 'lostpointercapture', onLostCapture);
  set(s, 'touchstart', onTouchGuard, hard); set(s, 'touchmove', onTouchGuard, hard);
  set(window, 'touchend', onTouchEnd); set(window, 'touchcancel', onTouchEnd);
  set(s, 'mousedown', onMouseDown); set(s, 'wheel', onWheel, hard);
  set(window, 'pointermove', onPointerMove); set(window, 'pointerup', onPointerEnd); set(window, 'pointercancel', onPointerCancel);
  set(window, 'mousemove', onMouseMove); set(window, 'mouseup', onMouseUp); set(window, 'contextmenu', onContextMenu);
  set(document, 'gesturestart', onNative, hard); set(document, 'selectstart', onNative); set(document, 'dragstart', onNative);
  set(window, 'keydown', onKeyDown); set(window, 'keyup', onKeyUp);
  set(window, 'blur', onAway); set(window, 'pagehide', onAway); set(document, 'visibilitychange', onHide);
}
function wireAlways() {
  const quiet = { capture: true, passive: true };
  window.addEventListener('pointerdown', onAnyPointer, quiet); window.addEventListener('pointerup', onAnyPointer, quiet); window.addEventListener('pointercancel', onAnyPointer, quiet);
  window.addEventListener('gamepadconnected', onPadChange); window.addEventListener('gamepaddisconnected', onPadChange);
  document.addEventListener('pointerlockchange', onLockChange); document.addEventListener('pointerlockerror', onLockError);
}

// ---------- publish ----------
/** Resting a thumb on the icon of the one in hand looks at it, once per rest. */
function restingThumb() {
  for (const p of pointers.values()) {
    if (p.role !== 'hand' || clock - p.t0 < INSPECT_HOLD) continue;
    p.role = 'tap';
    if (Math.hypot(p.x - p.sx, p.y - p.sy) <= INSPECT_SLOP) { pend.inspect = true; Input.rumble(TICK_MS); }
  }
}
/** The step a sliding thumb or a tap has asked for, until the scope shows it (a bolt being worked lowers it for a moment). */
function wantZoom() {
  let want = adsToggle && tapLv === 2 ? 2 : 0;
  for (const p of pointers.values()) if (p.role === 'ads' && p.lv) want = p.lv;
  const lv = me().zoomLv;
  if (!want || !lv || lv === want || !gun().zooms || clock - zoomAsked < ZOOM_AGAIN) return;
  zoomAsked = clock; pend.zoom = true;
}
function publish(dt) {
  const inp = G.input, cfg = G.cfg || NO_CFG, on = live();
  clock += dt > 0 ? dt : 0;
  let mx = 0, mz = 0, lookX = 0, lookY = 0, aimX = 0;
  if (on) {
    restingThumb(); wantZoom();
    // On the range the player's own steps walk them forward, the way the phone looks (SPEC 6.5): no joystick on the glass.
    const walk = G.world === 'sim' && !!G.pose && G.pose.ok && G.pose.steps === true ? 1 : 0;
    mx = pad.mx + (key.KeyD || key.ArrowRight ? 1 : 0) - (key.KeyA || key.ArrowLeft ? 1 : 0);
    mz = walk + pad.mz + (key.KeyW || key.ArrowUp ? 1 : 0) - (key.KeyS || key.ArrowDown ? 1 : 0);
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
  const gap = refire;
  refire = false;
  inp.fire = on && !gap && (held.fire || mouse.fire || key.Space || pad.fire || pend.fire);
  if (adsToggle && !cfg.scopeTap) dropTap();      // the setting was switched off while a tap held the scope up
  inp.ads = mode === 'play' && (adsToggle || held.ads || mouse.ads || key.ShiftLeft || key.ShiftRight || pad.ads || pend.swing);
  inp.reload = on && pend.reload; inp.swap = on && pend.swap; inp.slot = on ? pend.slot : null; inp.zoom = on && pend.zoom; inp.inspect = on && pend.inspect; inp.pause = pend.pause;
  inp.gadget = on && pend.gadgets.length ? pend.gadgets.shift() : null;
  inp.gadgetHold = on ? gripped(inp.gadget) : null;
  inp.board = on && (held.board || key.Tab || pad.board);
  inp.touch = touch; inp.locked = locked;
  const again = gap && on;                      // the second pull comes out one frame later
  pend.lookX = pend.lookY = 0; clearTaps(); pend.fire = again; pend.pause = false;
}

export const Input = {
  get mode() { return mode; },

  init(c) {
    if (ctx) Input.setMode('menu');
    unsub.forEach((off) => off()); unsub = [];
    ctx = c; G = c.G; View = c.View; dom = c.dom || {};
    if (typeof window === 'undefined' || !dom.stage) return;
    touch = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
    unsub = [c.bus.on('pause', onPause), c.bus.on('spawn', onLife), c.bus.on('kill', onLife), c.bus.on('swap', onSwap), c.bus.on('flick', onFlick),
      c.bus.on('chance', onChance)];
    if (!wired) { wired = true; wireAlways(); }
  },

  /** Publish G.input for this frame, then clear the one-frame buffers. */
  update(dt) {
    if (!G) return;
    if (mode === 'play' && wired) pollPad(dt);
    publish(dt);
  },

  /** 'play': read the controls. 'menu': let go of everything and leave every event to the page. */
  setMode(next) {
    next = next === 'play' ? 'play' : 'menu';
    if (!ctx || next === mode) return;      // countdown -> play repeats 'play': thumbs already down must stay down
    mode = next;
    releaseHeld();
    dropTap(); relock = false; pend.pause = false; lockMisses = 0;
    if (!wired) return;
    wire(next === 'play');
    if (next === 'menu') return unlock();
    const a = document.activeElement;
    if (a && a !== document.body && a.blur) a.blur();   // a menu button left focused would be pressed by Space
  },

  /** Vibrate for ms (or a pattern array) when cfg.haptics is on. Safe everywhere; returns whether the phone took it. A new call ends the one that
   *  runs, so while a pattern plays (I tagged somebody, I am out, back in) the short knocks of shots, hits and buttons are left out. */
  rumble(ms) {
    if (!G || !G.cfg || !G.cfg.haptics || typeof navigator === 'undefined') return false;
    const pattern = Array.isArray(ms) ? ms : clamp(Math.round(+ms) || 0, 0, 2000), now = performance.now();
    if (Array.isArray(pattern)) buzzUntil = now + pattern.reduce((sum, v) => sum + v, 0); else if (!pattern) buzzUntil = 0; else if (pattern < KNOCK && now < buzzUntil) return false;
    if (pad.live && performance.now() - padAt < PAD_RECENT_MS) buzzPad(Array.isArray(pattern) ? pattern.reduce((sum, v) => sum + v, 0) : pattern);
    try { return !!(navigator.vibrate && navigator.vibrate(pattern)); } catch (err) { return false; }
  },
};
