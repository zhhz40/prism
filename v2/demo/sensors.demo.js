// Sensor lab: the real src/client/sensors.js on a bare page, wired the way main.js wires it.
// On a phone: tap a button, then turn around. The line drawn over the camera must stay on the real horizon and the
// letters on it must sit over north, east, south and west, however the phone is held.
// On a desktop: add ?fake=abs (Android), ?fake=rel (no compass) or ?fake=ios and drag to turn a simulated phone
// (wheel = roll). test/e2e/sensors.cjs drives the page through window.__lab.
import { Sensors } from '../src/client/sensors.js';
import { G } from '../src/core/state.js';
import { bus } from '../src/core/bus.js';
import { View } from '../src/core/view.js';
import { loadProfile } from '../src/core/store.js';
import { DEG, clamp, wrap360, angDiff } from '../src/core/util.js';

const query = new URLSearchParams(location.search);
const $ = (id) => document.getElementById(id);
const dom = { stage: $('stage'), gl: $('gl'), hud: $('hud'), screens: $('screens'), cam: $('cam'), toasts: $('toasts') };
G.test = query.has('test');
G.profile = loadProfile(); G.cfg = G.profile.cfg;
const ctx = { G, bus, View, dom, mods: { Sensors }, query };
View.init(dom.stage);
Sensors.init(ctx);
document.body.classList.add('ar');          // show #cam behind the stage, as Flow does in a real-world match
dom.gl.style.display = 'none';

function el(tag, css, text) {
  const n = document.createElement(tag);
  if (css) n.style.cssText = css;
  if (text != null) n.textContent = text;
  return n;
}
const SHADE = 'text-shadow:0 1px 2px #000,0 0 6px rgba(0,0,0,.8)';
const root = el('div', 'position:absolute;inset:0;overflow:hidden;pointer-events:auto;touch-action:none;font:600 15px var(--ui);color:var(--ink)');

/* ---------- the world drawn over the camera: horizon and compass ---------- */

const sky = el('div', 'position:absolute;left:50%;top:50%;width:0;height:0');
const horizon = el('div', 'position:absolute;left:-2000px;width:4000px;height:2px;margin-top:-1px;background:var(--hot);box-shadow:0 0 6px rgba(0,0,0,.9)');
sky.appendChild(horizon);
const NAMES = { 0: 'N', 45: 'NE', 90: 'E', 135: 'SE', 180: 'S', 225: 'SW', 270: 'W', 315: 'NW' };
const marks = [];
for (let b = 0; b < 360; b += 15) {
  const name = NAMES[b], tick = el('div', `position:absolute;top:0;width:2px;margin-left:-1px;height:${name ? 18 : 9}px;margin-top:${name ? -9 : -4}px;background:var(--ink);box-shadow:0 0 4px #000`);
  const label = el('div', `position:absolute;top:-36px;width:60px;margin-left:-30px;text-align:center;font:900 ${name && name.length === 1 ? 26 : 15}px var(--display);letter-spacing:.04em;${SHADE}`, name || String(b));
  if (b === 0) label.style.color = 'var(--hot)';
  sky.append(tick, label); marks.push({ b, tick, label });
}
const sight = el('div', 'position:absolute;left:50%;top:50%;width:26px;height:26px;margin:-13px 0 0 -13px;border:2px solid var(--ink);border-radius:50%;box-shadow:0 0 5px #000, inset 0 0 5px #000');
const pinned = el('div', `position:absolute;left:0;right:0;top:58%;text-align:center;font:700 16px var(--ui);letter-spacing:.08em;text-transform:uppercase;color:var(--dim);${SHADE}`);

function paintSky() {
  const p = G.pose, f = (View.w / 2) / Math.tan((((G.cfg && G.cfg.arFov) || 66) / 2) * DEG);
  sky.style.display = p.ok ? '' : 'none';
  pinned.textContent = p.ok ? '' : 'No pose yet. Start the sensors, then move the phone.';
  if (!p.ok) return;
  const pitch = clamp(p.pitch, -80, 80) * DEG, y = f * Math.tan(pitch);
  sky.style.transform = `rotate(${-(p.roll || 0)}deg)`;               // phone rolled clockwise: the world turns the other way
  horizon.style.top = y + 'px';
  for (const m of marks) {
    const d = angDiff(m.b, p.yaw), show = Math.abs(d) < 62;
    m.tick.style.display = m.label.style.display = show ? '' : 'none';
    if (!show) continue;
    const x = f * Math.tan(d * DEG) / Math.cos(pitch);
    m.tick.style.transform = `translate(${x}px, ${y}px)`; m.label.style.transform = `translate(${x}px, ${y}px)`;
  }
}

/* ---------- read-out ---------- */

const panel = el('div', 'position:absolute;left:max(10px,var(--sa-l));top:max(8px,var(--sa-t));width:min(46%,330px);padding:8px 10px 9px;background:var(--panel);border:1px solid var(--line);border-radius:var(--r)');
const title = el('div', 'font:900 24px/1 var(--display);letter-spacing:.05em;margin-bottom:6px', 'SENSOR LAB');
const rows = el('div', 'display:grid;grid-template-columns:auto 1fr;gap:2px 10px;font:500 13px/1.25 var(--mono)');
const cell = {};
for (const [key, label] of [['aim', 'aim'], ['heading', 'compass'], ['camera', 'camera'], ['fix', 'position'], ['seen', 'in sights'], ['angle', 'screen'], ['can', 'this phone']]) {
  const k = el('div', 'color:var(--dim);text-transform:uppercase;font:700 12px/1.35 var(--ui);letter-spacing:.1em', label), v = el('div', 'min-width:0;overflow-wrap:anywhere');
  rows.append(k, v); cell[key] = v;
}
const trouble = el('div', 'margin-top:6px;font:600 14px/1.25 var(--ui);color:var(--warn)');
panel.append(title, rows, trouble);

const bar = el('div', 'position:absolute;right:max(10px,var(--sa-r));top:max(8px,var(--sa-t));display:flex;flex-direction:column;gap:7px;align-items:stretch;width:176px');
const outcome = el('div', `position:absolute;left:max(10px,var(--sa-l));right:max(10px,var(--sa-r));bottom:max(8px,var(--sa-b));font:600 14px/1.3 var(--ui);${SHADE}`);

const deg = (v) => (v == null ? '--' : (Math.round(v * 10) / 10).toFixed(1) + '°');
const tone = (node, good) => { node.style.color = good == null ? 'var(--dim)' : good ? 'var(--ok)' : 'var(--bad)'; };
function paintPanel() {
  const p = G.pose, can = Sensors.support(), track = dom.cam.srcObject && dom.cam.srcObject.getVideoTracks()[0];
  cell.aim.textContent = p.ok ? `yaw ${deg(p.yaw)}  pitch ${deg(p.pitch)}  roll ${deg(p.roll)}` : 'no reading';
  tone(cell.aim, p.ok ? true : null);
  cell.heading.textContent = p.heading == null ? (p.ok ? 'none: aim is relative to where you started' : '--') : deg(p.heading) + ' from north';
  tone(cell.heading, p.heading == null ? null : true);
  cell.camera.textContent = p.camera ? `live ${dom.cam.videoWidth}x${dom.cam.videoHeight}${track && track.label ? '  ' + track.label.slice(0, 22) : ''}` : 'off';
  tone(cell.camera, p.camera ? true : null);
  cell.fix.textContent = p.fix ? `${p.fix.lat.toFixed(5)}, ${p.fix.lon.toFixed(5)}  ±${Math.round(p.acc)} m  ${Math.max(0, G.now - p.fix.t).toFixed(1)} s old` : (p.anchor ? 'no fix: pinned at the arena origin' : '--');
  tone(cell.fix, p.fix ? p.acc <= 20 : null);
  cell.seen.textContent = p.seen == null ? 'unknown (no detector running)' : p.seen ? 'a person' : 'nobody';
  tone(cell.seen, p.seen);
  cell.angle.textContent = `${View.screenAngle()}°  stage ${View.w}x${View.h}${View.rot ? '  turned' : ''}`;
  cell.can.textContent = ['secure', 'camera', 'motion', 'gps'].map((k) => (can[k] ? '' : 'no ') + k).join('  ');
  tone(cell.can, can.secure && can.camera && can.motion && can.gps);
  trouble.textContent = p.err || '';
}

/* ---------- controls ---------- */

const lab = { G, View, Sensors, ctx, result: null, asked: 0, answered: 0, frames: 0 };
function showResult(r) {
  outcome.textContent = r.errors.length ? r.errors.join('  ') : 'Running: ' + (['camera', 'motion', 'gps'].filter((k) => r[k]).join(', ') || 'nothing');
  outcome.style.color = r.errors.length ? 'var(--warn)' : 'var(--ink)';
}
/** Must be called straight from a tap: prep() asks iOS for the motion sensors before anything else. */
lab.prep = (want) => {
  lab.asked++;
  outcome.textContent = 'Asking your phone…'; outcome.style.color = 'var(--dim)';
  return Sensors.prep(want).then((r) => { lab.result = r; lab.answered++; showResult(r); return r; });
};
lab.stop = () => { Sensors.stop(); lab.result = null; outcome.textContent = 'Stopped.'; outcome.style.color = 'var(--dim)'; };
lab.lock = (on) => { View.setLock(on); return View.rot; };
function button(id, label, run) {
  const b = el('button', 'padding:9px 10px;font:700 16px var(--ui);letter-spacing:.07em;text-transform:uppercase;color:var(--ink);background:var(--panel-solid);border:1px solid var(--line);border-radius:var(--r)', label);
  b.id = id; b.addEventListener('click', run);
  return b;
}
bar.append(
  button('labAll', 'All sensors', () => lab.prep({ camera: true, motion: true, gps: true })),
  button('labSolo', 'Camera + motion', () => lab.prep({ camera: true, motion: true, gps: false })),
  button('labStop', 'Stop', () => lab.stop()),
  button('labTurn', 'Turn the stage', () => lab.lock(!View.lock)),
);
root.append(sky, sight, pinned, panel, bar, outcome);
dom.screens.appendChild(root);

/* ---------- a simulated phone (desktop, tests) ---------- */

/** The W3C deviceorientation angles of a phone whose camera looks along compass `yaw` at `pitch`, the picture rolled
 *  clockwise by `roll`, while its screen is used at `hold` degrees (0 portrait, 90 landscape with the top edge left). */
function anglesFor(yaw, pitch, roll, hold) {
  const ps = yaw * DEG, th = pitch * DEG, ro = roll * DEG, A = hold * DEG;
  const look = [Math.sin(ps) * Math.cos(th), Math.cos(ps) * Math.cos(th), Math.sin(th)];                 // east, north, up
  const up0 = [-Math.sin(ps) * Math.sin(th), -Math.cos(ps) * Math.sin(th), Math.cos(th)], right0 = [Math.cos(ps), -Math.sin(ps), 0];
  const sUp = up0.map((v, i) => v * Math.cos(ro) + right0[i] * Math.sin(ro)), sRight = right0.map((v, i) => v * Math.cos(ro) - up0[i] * Math.sin(ro));
  const x = sRight.map((v, i) => Math.cos(A) * v + Math.sin(A) * sUp[i]), y = sRight.map((v, i) => -Math.sin(A) * v + Math.cos(A) * sUp[i]);
  const z0 = (v) => (Math.abs(v) < 1e-12 ? 0 : v), asin = (v) => Math.asin(clamp(v, -1, 1));
  const R11 = z0(x[0]), R21 = z0(x[1]), R31 = z0(x[2]), R12 = z0(y[0]), R22 = z0(y[1]), R32 = z0(y[2]), R33 = z0(-look[2]);
  let al, be, ga;                                                                                        // W3C spec, "rotation matrix to Euler angles"
  if (R33 > 0) { al = Math.atan2(-R12, R22); be = asin(R32); ga = Math.atan2(-R31, R33); }
  else if (R33 < 0) { al = Math.atan2(R12, -R22); be = -asin(R32); be += be >= 0 ? -Math.PI : Math.PI; ga = Math.atan2(R31, -R33); }
  else if (R31 > 0) { al = Math.atan2(-R12, R22); be = asin(R32); ga = -Math.PI / 2; }
  else if (R31 < 0) { al = Math.atan2(R12, -R22); be = -asin(R32); be += be >= 0 ? -Math.PI : Math.PI; ga = -Math.PI / 2; }
  else { al = Math.atan2(R21, R11); be = R32 > 0 ? Math.PI / 2 : -Math.PI / 2; ga = 0; }
  return { alpha: wrap360(al / DEG), beta: be / DEG, gamma: ga / DEG };
}
const phone = {
  kind: null, yaw: 0, pitch: 0, roll: 0, zero: 0, timer: 0, sent: 0, compass: true, compassLag: 0,
  /** kind: 'abs' Android (north-referenced events plus the relative ones, 37 degrees apart) | 'rel' no compass | 'ios'.
   *  opts.hold fixes how the phone is held; by default it is held the way the page is shown. */
  start(kind, opts = {}) {
    phone.stop();
    Object.assign(phone, { kind, zero: kind === 'abs' ? 37 : kind === 'rel' ? 0 : 143, hold: opts.hold == null ? null : opts.hold, compass: opts.compass !== false, compassLag: 0 });
    phone.timer = setInterval(phone.send, 16);
    phone.send();
  },
  stop() { if (phone.timer) clearInterval(phone.timer); phone.timer = 0; phone.kind = null; },
  look(yaw, pitch = 0, roll = 0) { phone.yaw = wrap360(yaw); phone.pitch = pitch; phone.roll = roll; if (phone.timer) phone.send(); },
  send() {
    const a = anglesFor(phone.yaw, phone.pitch, phone.roll, phone.hold == null ? View.screenAngle() : phone.hold), shifted = { ...a, alpha: wrap360(a.alpha + phone.zero) };
    if (phone.kind === 'abs') window.dispatchEvent(new DeviceOrientationEvent('deviceorientationabsolute', { ...a, absolute: true }));
    const ev = new DeviceOrientationEvent('deviceorientation', { ...shifted, absolute: false });
    if (phone.kind === 'ios') {
      const top = Math.atan2(-Math.cos(a.beta * DEG) * Math.sin(a.alpha * DEG), Math.cos(a.beta * DEG) * Math.cos(a.alpha * DEG)) / DEG;   // where the top edge points
      Object.defineProperty(ev, 'webkitCompassHeading', { value: phone.compass ? wrap360(top + phone.compassLag) : NaN });
      Object.defineProperty(ev, 'webkitCompassAccuracy', { value: phone.compass ? 15 : -1 });
    }
    window.dispatchEvent(ev); phone.sent++;
  },
};
lab.phone = phone; lab.anglesFor = anglesFor;
if (query.get('fake')) {
  phone.start(query.get('fake'));
  let drag = null;
  root.addEventListener('pointerdown', (e) => { if (e.target === root || e.target === sight) drag = { x: e.clientX, y: e.clientY }; });
  window.addEventListener('pointerup', () => { drag = null; });
  window.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const d = View.delta(e.clientX - drag.x, e.clientY - drag.y); drag = { x: e.clientX, y: e.clientY };
    phone.look(phone.yaw - d.x * 0.25, clamp(phone.pitch + d.y * 0.25, -89, 89), phone.roll);
  });
  root.addEventListener('wheel', (e) => { phone.look(phone.yaw, phone.pitch, clamp(phone.roll + Math.sign(e.deltaY) * 3, -180, 180)); }, { passive: true });
}

/* ---------- frame loop, as main.js ---------- */

let last = 0;
function frame(t) {
  requestAnimationFrame(frame);
  const now = t / 1000, dt = Math.min(0.05, Math.max(0, now - last));
  last = now; G.now = now; G.dt = dt;
  Sensors.update(dt, now);
  paintSky(); paintPanel();
  lab.frames++;
}
requestAnimationFrame(frame);

window.__lab = lab;
window.__pt = { G, bus, ctx, mods: ctx.mods, View };
/** Screenshots (tools/shot.cjs): each step starts from a stopped lab with a simulated phone of its own. */
window.__step = async (name) => {
  phone.stop(); lab.stop(); lab.lock(name === 'turned');
  if (name === 'all') { phone.start('abs'); phone.look(24, 6, -5); await lab.prep({ camera: true, motion: true, gps: true }); }
  if (name === 'solo') { phone.start('rel'); phone.look(300, -12, 8); await lab.prep({ camera: true, motion: true, gps: false }); }
  if (name === 'turned') { phone.start('abs'); phone.look(95, 4, 0); await lab.prep({ camera: true, motion: true, gps: false }); }
};
window.__info = () => {
  const s = dom.cam.srcObject, tracks = s ? s.getTracks().map((x) => ({ kind: x.kind, state: x.readyState })) : [];
  return { pose: JSON.parse(JSON.stringify(G.pose)), support: Sensors.support(), result: lab.result, cam: { w: dom.cam.videoWidth, h: dom.cam.videoHeight, paused: dom.cam.paused, tracks }, view: { w: View.w, h: View.h, rot: View.rot, angle: View.screenAngle() } };
};
window.__ready = true;
