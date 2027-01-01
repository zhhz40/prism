// Prism Tag v2 — first-person blasters (SPEC 6.9). Owner: viewmodel agent.
// Models come from guns/*.js (built with gunkit.js), what they look like from gunskin.js, how the hands move them from
// gunmotion.js; this file holds the blaster in front of the eye: staging, recoil, reloads, switches, sights and light.
// Gun space: metres, +x right, +y up, -z forward (muzzle), origin on the bore axis above the trigger.
import { WEAPONS, WEAPON_IDS, SKINS, BEAMS, RULES, END_MOMENT, BLADE, gunAt } from '../core/const.js';
import { clamp, lerp, damp, DEG, angDiff, makeRng, LONGEST } from '../core/util.js';
import { Calm, calmer } from '../core/calm.js';
import { newFlash, flashNow, stepGlare, setGas, fitGas, CALM, gapOf, threadOf } from './muzzle.js';
import { Kit, KIT_DBG, buildMarks, flashCards, handQuat, PALM, FX_CELLS, MAX_PARTS, sat, smooth, seg, easeOut, easeIn, pulse01 } from './gunkit.js';
import { VM_TIME, PLACE, LIGHT, additive, makeTextures, skinUniforms, applySkin, gunLook, fadeLook, lightLook, lookLevels, envLook, bumpLook, disposeLook } from './gunskin.js';
import { DRAW, SWING, makeMotion, resetMotion, stepMotion, takeOver, drawClock, stopMotion, playDraw, takeUp, playInspect, playSwing, drawAct, boltPull, pumpRack, swingOf, keyPose, CH } from './gunmotion.js';
import { ASIDE, aside, reloadBody, shellSeats, shellCell, shellTrack, boltTrack, boltBody, PUMP_BODY, CARRY, carryWant, firstDraw, bendArm, PRESS, pressRun, pressWant, HAND_GO, HAND_SHOT, handLeft } from './handmove.js';
import { triggerFinger, TRIGGER_RATE, armLife, ARM_KICK } from './handmove.js';
import { handFit, armEnds } from './handpose.js';
import { pack as packOf } from './gunpack.js';
import { BUILDERS, HIP, FEEL } from './guns/index.js';
import { PACKED, NOW, CARRIED, SHOWN, askPack, packState, packsReady, packAniso, packSide, stepPacks, keepPacks, packsHeld, repaintPacks, repainting } from './gunpack.js';
import { makeCases, caseOf, magOut } from './cases.js';
import { realReady, realDef, realBounds, realSteps, realLook, realLevel, stepLooks, stepMaterial, stepReady, roomEnv, forgetRoom, markLeft, LEFT } from './realgun.js';
import { tintShare, dimOf } from './roomlight.js';
import { initHands, stepHands, stepMake, dropHands, handThrew, handPoint, handLook, handGuns, handGear, handProbe, leverPoint } from './nadehand.js';

export { HIP, FEEL };

/* global THREE */

// ---------------------------------------------------------------- staging and feel (plain numbers, tested in Node)
const CLIMB_FALL = 5;                            // per second: how fast the climb of held fire eases off
const VIEW_TAN = Math.tan(25 * DEG);            // the weapon camera: 50 degrees top to bottom (SPEC 6.7)
/** Screens narrower than 16:9 pull the blaster in a little, wide ones let it out; on every phone in between it is as far from the dot. */
export const edgeFor = (aspect) => lerp(1, clamp(aspect < 1.77 ? aspect / 1.77 : Math.max(1, (aspect || 0) / 2.164), 0.72, 1.12), 0.6);
/** Where a point of a blaster held in `pose` lands on screen: [x, y, depth], x and y from -1 to 1 (y up). */
export function stagePoint(pose, pt, aspect, out = [0, 0, 0]) {
  const cx = Math.cos(pose.r[0] * DEG), sx = Math.sin(pose.r[0] * DEG), cy = Math.cos(pose.r[1] * DEG), sy = Math.sin(pose.r[1] * DEG), cz = Math.cos(pose.r[2] * DEG), sz = Math.sin(pose.r[2] * DEG);
  const x1 = pt[0] * cz - pt[1] * sz, y1 = pt[0] * sz + pt[1] * cz, z1 = pt[2];               // roll
  const y2 = y1 * cx - z1 * sx, z2 = y1 * sx + z1 * cx;                                        // pitch
  const x3 = x1 * cy + z2 * sy, z3 = -x1 * sy + z2 * cy;                                       // yaw
  const x = pose.p[0] * edgeFor(aspect) + x3, y = pose.p[1] + y2, z = pose.p[2] + z3;
  out[0] = x / (-z * VIEW_TAN * aspect); out[1] = y / (-z * VIEW_TAN); out[2] = -z;
  return out;
}
/** Held feel: how the blaster trails the view. gain: seconds of trail (gainRoll: when the phone is tipped); max: degrees; w: pace (rad/s), z: damping of the spring. */
export const HELD = { gain: 0.018, gainRoll: 0.012, maxYaw: 4.5, maxPitch: 3.2, maxRoll: 2.5, w: 11, z: 0.8, calm: 0.3 };
/** One step after what it trails: a heavy thing in two hands, it swings past by a hair (exact for any dt). */
export function trail(s, want, dt) { s.x -= want; stepSpring(s, dt, HELD.w, HELD.z); s.x += want; }
/** What the hold is about the line of sight -> o [x, y, z (m), roll (degrees)]. a: how far the sight is raised; at full aim half of the roll is left, about the
 *  sight and not about the hand (s: the sight), and half a millimetre of breath along that line, so the sight never leaves the dot. */
export function heldAim(a, lag, roll, s, now, calm, o) {
  const t = o[3] = (lag * 0.5 + roll) * (1 - 0.5 * a), c = 1 - Math.cos(t * DEG), n = Math.sin(t * DEG);
  o[0] = a * (c * s[0] + n * s[1]); o[1] = a * (c * s[1] - n * s[0]); o[2] = a * 0.0005 * Math.sin(now * 1.7) * (calm ? HELD.calm : 1); return o;
}
/** A blast in the real world (R.jolt, 0 to 1, squared already as the engine shakes its own camera on the range: there the camera is the phone's, so the weapon takes it) -> o [pitch, yaw, roll (degrees)]. */
export function joltAt(j, now, calm, o) { const k = Math.min(1, j || 0); for (let i = 0; i < 3; i++) o[i] = k * (2 + 0.4 * i) * (calm ? HELD.calm : 1) * Math.sin(now * (41 + 13 * i) + i); return o; }
/** A hit on me: weapon and hands are knocked away from the side it came from and a spring brings them back, in the real world and on the range (SPEC 14.16). The dot, the aim and the picture of the
 *  camera stay where they are. x, back: metres; yaw, roll: degrees, each at its top; gap: seconds between two knocks; light: of a hit under 30; calm: with reduced motion; ads: with Scope up. */
export const KNOCK = { w: 30, z: 0.7, gap: 0.34, light: 0.58, calm: 0.3, ads: 0.35, x: 0.025, back: 0.022, yaw: 2, roll: 3 };
export const newKnock = () => ({ at: -9, side: spring(), back: spring() });
/** fromYaw: where it came from (degrees; null: nobody knows: straight back at me), yaw: where I look, amt: what it took. -> was it a knock? */
export function knock(s, now, fromYaw, yaw, amt, calm) {
  if (!(amt > 0) || (now >= s.at && now - s.at < KNOCK.gap)) return false;
  const k = (amt < 30 ? KNOCK.light : 1) * (calm ? KNOCK.calm : 1), a = Number.isFinite(fromYaw) ? (fromYaw - yaw) * DEG : 0; s.at = now; kick(s.side, -Math.sin(a) * k, KNOCK.w, KNOCK.z); kick(s.back, Math.cos(a) * k, KNOCK.w, KNOCK.z); return true;
}
/** One frame on -> o [right, back (m), yaw, roll (degrees)]. */
export function stepKnock(s, dt, ads, o) {
  stepSpring(s.side, dt, KNOCK.w, KNOCK.z); stepSpring(s.back, dt, KNOCK.w, KNOCK.z); const k = 1 - (1 - KNOCK.ads) * ads, x = s.side.x * k;
  o[0] = x * KNOCK.x; o[1] = s.back.x * k * KNOCK.back; o[2] = -x * KNOCK.yaw; o[3] = -x * KNOCK.roll; return o;
}
/** Critically damped follower, stepped exactly for any dt: x chases `target` and never swings past a steady one. */
export function critStep(s, target, w, dt) {
  const e = Math.exp(-w * dt), d = s.x - target, c = s.v + w * d;
  s.x = target + (d + c * dt) * e; s.v = (s.v - c * w * dt) * e;
  return s;
}
/** Degrees the blaster trails behind a turn of `speed` degrees a second. */
export function lagTarget(speed, max, calm) { return clamp(speed * HELD.gain, -max, max) * (calm ? HELD.calm : 1); }
/** The room's light as the engine reads it from the camera picture (level about 0.35 in a dark room to 1.6 in
 *  sunlight, r g b a gentle tint around 1) as one multiplier per channel. Neutral when there is none. */
export function roomLight(cam, out = [1, 1, 1]) {
  const ok = cam && typeof cam === 'object' && typeof cam.level === 'number' && cam.level === cam.level;
  const lv = ok ? clamp(cam.level, 0.3, 1.7) : 1, ch = (v) => (ok && typeof v === 'number' && v === v ? clamp(v, 0.8, 1.2) : 1);
  out[0] = lv * ch(cam && cam.r); out[1] = lv * ch(cam && cam.g); out[2] = lv * ch(cam && cam.b);
  return out;
}

let WHITE = null, FLAME = null;
// Beams (SPEC 12): the colour my shots leave in. Fx draws the tracer and the sparks; the flash at my own muzzle is
// drawn here, so both walk the same twelve hues for the 'cycle' beam, one step per trigger pull.
const BEAM = {}, HUES = [];
function beamColours() {
  for (const b of BEAMS) BEAM[b.id] = typeof b.tint === 'number' ? new THREE.Color(b.tint).convertSRGBToLinear() : b.tint === 'cycle' ? HUES : null;
  for (let i = 0; i < 12; i++) {
    const h = i / 12 * 6, f = (n) => { const k = (n + h) % 6; return 1 - 0.74 * Math.max(0, Math.min(k, 4 - k, 1)); };
    HUES.push(new THREE.Color(f(5), f(3), f(1)).convertSRGBToLinear());
  }
}
/** Colour of the flash and the muzzle light for the shown blaster: my beam, or the blaster's own tint for 'stock'. */
function syncBeam() {
  const id = (S.G.profile && S.G.profile.beam) || 'stock', b = BEAM[id] || null, w = S.cur ? S.cur.w : '';
  const key = b === HUES ? A.hue : -1;
  if (S.beam === id && S.beamW === w && S.beamHue === key) return;
  S.beam = id; S.beamW = w; S.beamHue = key;
  S.beamCol.copy(b === HUES ? HUES[A.hue] : b || S.cur.look.tint); S.light.color.copy(S.beamCol).lerp(S.cur && S.cur.model.real ? FLAME : WHITE, S.cur && S.cur.model.real ? 0.8 : 0.3);        // on a real weapon the light of burning powder, with a breath of the tracer's colour
}

// ---------------------------------------------------------------- runtime
// Reload timeline (fractions of the real reload time): reach the cell, pull it, let it drop, fetch a fresh one,
// bring it up, seat it, move to the charging control, work it, return to the handguard. The control is only worked
// when the blaster was empty; with shots left the hand goes straight back.
export const RL = { reach: 0.11, pull: 0.20, away: 0.33, back: 0.46, ready: 0.58, seat: 0.66, toCharge: 0.76, charge: 0.88 };
/** The same for a blaster with a top cover (a moving group 'cover'): the hand opens it first and shuts it after. */
export const RL_COVER = { lid: 0.08, lidUp: 0.17, reach: 0.27, pull: 0.34, away: 0.43, back: 0.52, ready: 0.62, seat: 0.69, lidDown: 0.76, shut: 0.83, toCharge: 0.88, charge: 0.95 };
/** Where the energy cell is at reload progress t (0..1). */
export function reloadCell(t, R = RL) {
  if (!(t >= R.reach) || t >= R.seat) return 'seated';
  if (t <= R.pull) return 'old in hand';
  if (t < R.away) return 'falling';
  if (t < R.back) return 'fetching';
  return 'new in hand';
}
// A hand track is a list of rows [t, key, open, arc, mode]: be at `key` at t; on the way to the next row the hand opens
// by `open`, swings clear of the blaster by `arc` metres and moves as `mode` ('pull' a handle, 'slap', or plainly).
const row = (t, key, open = 0, arc = 0, mode = '') => [t, key, open, arc, mode];
/** The support hand's way through a reload. charge: what it works at the end (null: nothing, straight back). */
export function reloadTrack(R, charge, grab = 0.2) {
  const rows = [row(0, 'hold', 0.7, 0.030)];
  if (R.lid) rows.push(row(R.lid, 'lid'), row(R.lidUp, 'lid', 0.5, 0.02));
  rows.push(row(R.reach, 'cell', grab), row(R.pull, 'cellOut', 0.4), row(R.away, 'away'), row(R.back, 'away', grab), row(R.ready, 'cellOut', grab), row(R.seat, 'cell', 0.6, 0.032));
  if (R.lid) rows.push(row(R.lidDown, 'lid'), row(R.shut, 'lid', 0.6, 0.02));
  if (charge === 'bolt' || charge === 'pump' || charge === 'slap') rows.push(row(R.toCharge, 'pre', charge === 'slap' ? grab : 0, 0, charge === 'bolt' ? 'pull' : charge === 'slap' ? 'slap' : ''), row(R.charge, 'post', 0.6, 0.028));
  else rows.push(row(R.lid ? 0.95 : 0.86, 'hold'));
  rows.push(row(1, 'hold'));
  return rows;
}
/** The support hand's way through a draw of this style: up from below, onto the handguard, then the control or a tap on the cell. */
export function drawTrack(style, charge, hasCell) {
  const h = (DRAW[style] || DRAW.lift).hand; if (!h) return null;
  const rows = [row(0, 'low'), row(h[0], 'low', 0.8, 0.02), row(h[1], 'hold', 0.6, 0.026)];
  if (h.length > 2 && charge === 'bolt') rows.push(row(h[2], 'pre', 0, 0, 'pull'), row(h[3], 'post', 0.6, 0.028), row(h[4], 'hold'));
  else if (h.length > 2 && hasCell) rows.push(row((h[2] + h[3]) / 2 - 0.05, 'cellNear', 0.4, 0, 'slap'), row((h[2] + h[3]) / 2, 'cell', 0.6, 0.028), row(h[4], 'hold'));
  if (rows[rows.length - 1][0] < 1) rows.push(row(1, 'hold'));
  return rows;
}
const GD_KEYS = [row(0, 'hold'), row(0.24, 'wind'), row(0.50, 'throw'), row(0.66, 'throw'), row(1, 'hold')];
const TRAIL = 14, TRAIL_T = 0.085;
// what a model may leave out
const FAM_DRAW = { sidearm: 'snap', pistol: 'snap', shotgun: 'rack', heavy: 'heave', blade: 'flick' };
const FAM_LOOK = { sidearm: 'spin', pistol: 'spin', shotgun: 'tilt', heavy: 'tilt', sniper: 'tilt', blade: 'roll' };
const FAM_FLASH = { shotgun: 'wide', sniper: 'long' };
/** How a blaster is drawn, looked over and how it flashes: what its model says, or what suits its family. */
export function stylesOf(W, def = {}) {
  return { draw: DRAW[def.drawStyle] ? def.drawStyle : FAM_DRAW[W.fam] || 'lift', inspect: def.inspectStyle || FAM_LOOK[W.fam] || 'roll', muzzle: def.muzzleStyle || (W.melee || W.quiet ? 'quiet' : FAM_FLASH[W.fam] || 'open') };
}
/** The aim mark of each kind of sight: which picture, its size as a part of the distance to the sight, how bright at the hip. */
const AIM = { dot: ['aimdot', 0.040, 0.55], ring: ['aimring', 0.105, 0.35], iron: ['aimdot', 0.032, 0.0] };

/** How white it is, on = how far the eye is behind it: the round dot is the player's white dot; the ring keeps the weapon's colour. */
export const aimWhite = (kind, on) => (kind === 'ring' ? 0.3 : 1) * on;
const aimOf = (w) => (!WEAPONS[w] || WEAPONS[w].melee ? null : AIM[WEAPONS[w].sight] || null);

const S = { broken: {}, ctx: null, R: null, G: null, ok: false, tex: {}, skin: null, root: null, rig: null, light: null, trail: null, guns: {}, looks: {}, steps: new Map(), stepSig: '', cur: null, lineup: null, env: undefined, fade: 1, lefty: false, lit: false, warmed: {}, queue: [], frame: 0, previews: {}, room: [1, 1, 1], roomSet: false, flashDiv: 1, rm: null, fill: null, warmRt: null, pics: { jobs: [], done: new Map(), rt: null, cam: null, last: '' }, next: null };
const spring = () => ({ x: 0, v: 0 });
const M = makeMotion();
const A = {
  rng: null, look: false, calm: false, yaw: 0, pitch: 0, lagX: spring(), lagY: spring(), lagR: spring(), roll: 0, bobT: 0, bobAmt: 0, strafe: 0, fwd: 0, ads: 0, adsRaw: 0, sway: 0,
  climb: 0, kz: spring(), kp: spring(), kr: spring(), ky: spring(), jx: spring(), jy: spring(), jr: spring(), kw: 28, kzeta: 0.55,
  shotAt: -9, shotW: '', hue: 0, flash: 0, glare: 0, flashRoll: 0, flashSize: 1, flashLong: 1, gasA: 0, gasB: 1, heat: 0, wispAt: 0, boltT: 9, pumpAt: -1, pumpT: 9, pumpX: 0, boltX: 0, strip: 0, spin: 0, spinTo: 0,
  raise: 0, fresh: true, to: '', stow: 0,        // stow: how far the blaster is put away for a grenade in the hands
  rl: { on: false, w: '', dur: 1, t: 0, pt: 0, synced: false, w8: 0, g: null, empty: true, body: null, track: null, seats: null },
  knock: newKnock(), shove: [0, 0, 0, 0],       // a hit on me: its springs, and what they do to what is held in this frame
  press: spring(), run: 0,                       // held fire: how far it is leaned into, and shots without a pause
  carry: 0, fast: 0,                             // how far it is lowered at a fast walk, and how long that walk has lasted
  gd: { on: false, t: 0, dur: 0.5, amp: 1 },
  swing: { on: false, heavy: false, def: null, landed: false, next: 0, last: -9, back: false, held: false, n: 0 },
  // the support hand: where it is, and what is left of the last place when it is sent somewhere else in the middle of a move
  hp: null, hq: null, hm: 0, onCell: 0, cellK: 0, onPull: 0, pullK: 0, src: '', rp: null, rq: null, rm: 0, rt: 9, rk: HAND_GO, back: false,
};
const _t = {};          // scratch objects (made in init so nothing is allocated per frame)

const cross = (x, a, b) => a < x && b >= x;       // did a timeline pass x between two frames?
/** A damped spring (z < 1) stepped exactly, so a kick looks the same at 20 frames a second as at 120. */
function stepSpring(s, dt, w, z) {
  const wd = w * Math.sqrt(1 - z * z), e = Math.exp(-z * w * dt), c = Math.cos(wd * dt), sn = Math.sin(wd * dt), k = (s.v + z * w * s.x) / wd;
  const x = e * (s.x * c + k * sn); s.v = e * (s.v * c - (s.x * wd + z * w * k) * sn); s.x = x;
}
/** Impulse sized so the spring peaks near `peak`. */
function kick(s, peak, w, z) { s.v += peak * w * (0.92 + 1.8 * z); }
/** A shot is a blow: 45 % of the way at once, the rest as speed, sized for the same top; stepBlow lets it back on a softer spring
 *  (0.75 of the pace, damped 0.9). Exact as well: where it turns round inside a step, the step is cut there. */
function blow(s, peak, w, z) { s.x += 0.45 * peak; s.v += peak * w * (0.857 + 0.907 * z); }
function stepBlow(s, dt, w, z) {
  for (let i = 0; i < 3 && dt > 0 && (s.x || s.v); i++) {
    const up = s.v > 0, W = up ? w : w * 0.75, Z = up ? z : 0.9, d = Math.sqrt(1 - Z * Z); let t = Math.atan(s.v * d / (s.x * W + Z * s.v)) / (W * d); if (!(t > 1e-7)) t += Math.PI / (W * d);
    stepSpring(s, Math.min(t, dt), W, Z); if (t < dt) s.v = up ? 0 : 1e-12; dt -= t;
  }
}
/** No two shots alike: 0.82 to 1.18 times what the table says, from the shot's own chance. */
const uneven = (q) => 0.822 + 0.356 * (q * 97 % 1);

/** One trigger pull (or `shots` of them at the blaster's own pace) through the recoil springs: how far it climbs
 *  (degrees) and pushes back (metres), when, how far it dips under the aim coming back, and when it is at rest;
 *  most: when it has 80 % of its top, half: how long from the top down to half of it (the last shot), tops: how far each shot pushes back.
 *  r: the page's chance (none: every shot as strong as the table says). */
export function recoilTrace(w, shots = 1, dt = 1 / 240, r = null) {
  const f = FEEL[w], gap = WEAPONS[w].gap, kz = spring(), kp = spring(), T = (shots - 1) * gap + 1.5;
  const out = { peakRise: 0, peakBack: 0, peakAt: 0, dip: 0, settleAt: 0, most: 0, half: 0, tops: [] }, back = [];
  let n = 0, climb = 0;
  for (let t = 0; t < T; t += dt) {
    if (n < shots && t >= n * gap - 1e-9) { kickRecoil(kz, kp, f, r && !n ? FIRST : 1, r ? uneven(r()) : 1, r ? uneven(r()) : 1); climb += f.climb || 0; n++; out.tops.push(0); back.length = 0; }
    stepBlow(kz, dt, f.w, f.z); stepBlow(kp, dt, f.w, f.z); climb *= Math.exp(-CLIMB_FALL * dt);
    const rise = kp.x + climb;
    if (rise > out.peakRise) { out.peakRise = rise; out.peakAt = t + dt - (n - 1) * gap; }
    out.tops[n - 1] = Math.max(out.tops[n - 1], kz.x); back.push(kz.x); out.peakBack = Math.max(out.peakBack, kz.x); out.dip = Math.min(out.dip, rise);
    if (n === shots && (Math.abs(rise) > 0.1 * out.peakRise || Math.abs(kz.x) > 0.1 * out.peakBack)) out.settleAt = t + dt - (shots - 1) * gap;
  }
  const top = Math.max(...back), at = back.indexOf(top); out.most = back.findIndex((x) => x >= 0.8 * top) * dt; out.half = (back.findIndex((x, i) => i > at && x < top / 2) - at) * dt; out.top = at * dt; out.end = back[Math.round(0.2 / dt) - 1];      // 0.2 s after the last shot
  return out;
}
/** Held fire, leaned into (handmove.js): a slower spring that goes to where it is wanted and swings past rest once. */
function stepPress(s, want, dt) { s.x -= want; stepSpring(s, dt, 14.5, 0.54); s.x += want; if (!want && Math.abs(s.x) < 1e-5 && Math.abs(s.v) < 1e-4) s.x = s.v = 0; }
/** `shots` at the blaster's own pace: how far it is leaned into, how far past rest it comes back, seconds until it is still. */
export function pressTrace(w, shots, dt = 1 / 240) {
  const gap = WEAPONS[w].gap, s = spring(), out = { peak: 0, dip: 0, still: 0 }, end = (shots - 1) * gap; let n = 0, run = 0, last = -9;
  for (let t = 0; t < end + 2; t += dt) {
    if (n < shots && t >= n * gap - 1e-9) { run = pressRun(run, t - last, gap); last = t; n++; }
    stepPress(s, pressWant(run, t - last, gap), dt); out.peak = Math.max(out.peak, s.x); out.dip = Math.min(out.dip, s.x); if (Math.abs(s.x) > 0.02) out.still = t - end;
  }
  return out;
}
/** The straight-back and climb part of one shot (a: how much of it is left when scoped; b, c: how strong this one is). The first of a string is the hardest. */
const FIRST = 1.15;
function kickRecoil(kz, kp, f, a, b, c) { blow(kz, f.back * a * b, f.w, f.z); blow(kp, f.rise * a * c, f.w, f.z); }

// ---- building and showing blasters
function buildWeapon(w, lite, real) { const g = weaponSteps(w, lite, real); for (;;) { const r = g.next(); if (r.done) return r.value; } }
function* weaponSteps(w, lite, real) {
  const t0 = performance.now(), W = WEAPONS[w], k = new Kit(WEAPON_IDS.indexOf(w) * 101 + 7, lite), def = real ? realDef(w) : (BUILDERS[w] || BUILDERS.pulse)(k), h = def.hands || (def.hands = {}), sizes = real ? realBounds(w) : null;
  if (real) handFit(def, packOf('hands'), packOf(w), w);                  // the gloves as they were closed on this blaster
  const st = def.style = stylesOf(W, real && !W.melee && def.inspectStyle === 'spin' ? { ...def, inspectStyle: 'roll' } : def), has = (g) => !!(real ? sizes[g] : k.out[g]), skip = h.hold ? null : ['handL', 'handLopen'];
  def.hip = def.hip || HIP[w] || HIP.pulse; def.feel = def.feel || FEEL[w] || FEEL.pulse; def.muzzle = def.muzzle || [0, 0, -0.3]; def.sight = def.sight || [0, 0.05, 0]; def.relief = def.relief || 0.2;
  if (real) { const p = def.hip.p, c = aside(def.muzzle); def.hip = { p: [p[0] + c, p[1] - c * 0.8, p[2]], r: def.hip.r }; }
  if (real) k.flash = def.flash; else buildMarks(k, def.mark);
  def.gas = flashCards(k, st.muzzle, W.fam);
  const aim = aimOf(w);
  if (aim) k.to('aim').fx('aimdot', 1, 1, 'rear', { bucket: 'aim' });
  const lo = [9, 9, 9], hi = [-9, -9, -9], gmin = {}, gmax = {};      // size of the blaster, for the finishes and the pictures
  if (real) for (const g of Object.keys(sizes)) { [gmin[g], gmax[g]] = sizes[g]; if (!/^mk/.test(g)) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], gmin[g][c]); hi[c] = Math.max(hi[c], gmax[g][c]); } }
  else for (const g of Object.keys(k.out)) if (!/^(hand|flash|aim|mk)/.test(g)) for (const s of k.out[g].pbr || []) {
    const a = gmin[g] || (gmin[g] = [9, 9, 9]), b = gmax[g] || (gmax[g] = [-9, -9, -9]);
    for (let i = 0; i < s.pos.length; i += 3) for (let c = 0; c < 3; c++) { const v = s.pos[i + c]; if (v < a[c]) a[c] = v; if (v > b[c]) b[c] = v; }
    for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], a[c]); hi[c] = Math.max(hi[c], b[c]); }
  }
  def.box = { lo, hi };
  def.moving = (def.moving || []).filter((m) => m && has(m.group)).map((m) => ({ group: m.group, at: new THREE.Vector3().fromArray(m.at || [0, 0, 0]), axis: new THREE.Vector3().fromArray(m.axis || [1, 0, 0]).normalize(), open: (m.open || 0) * DEG, when: m.when || 'reload' }));
  if (def.reload) {
    const d = def.reload; def.out = new THREE.Vector3().fromArray(d.out).normalize();
    const lid = def.moving.find((m) => m.when === 'reload' && m.group === 'cover');
    def.rl = lid ? RL_COVER : RL;
    if (lid) { const a = gmin.cover, b = gmax.cover; def.lid = { part: 'cover', p: new THREE.Vector3((a[0] + b[0]) / 2, b[1], Math.abs(a[2] - lid.at.z) > Math.abs(b[2] - lid.at.z) ? a[2] * 0.8 + b[2] * 0.2 : b[2] * 0.8 + a[2] * 0.2) }; }
    const light = d.charge === 'slide'; def.bodies = { full: reloadBody(def.rl, d.charge, d.pose.r[2], null, light), part: reloadBody(def.rl, null, d.pose.r[2], null, light) };
    if (h.hold) { def.tracks = { full: reloadTrack(def.rl, d.charge, d.grab), part: reloadTrack(def.rl, null, d.grab), draw: drawTrack(st.draw, d.charge, !!h.cell) }; }
  }
  if (h.hold && !def.tracks) def.tracks = { full: null, part: null, draw: drawTrack(st.draw, null, false) };
  if (def.fitPull && def.bolt && def.bolt.auto === 2) { def.cycle = boltTrack(def.bolt); def.cycleBody = boltBody(def.bolt); }      // a bolt action: worked by hand after every shot
  def.swings = W.melee ? { quick: swingOf(def, 'quick'), back: swingOf(def, 'back'), heavy: swingOf(def, 'heavy') } : null;
  def.pivot = def.grip || (h.R ? new THREE.Vector3().fromArray(PALM).applyQuaternion(h.R.q).add(h.R.p).setX(0).toArray() : [0, -0.06, 0.04]);
  const model = k.fuse(skip); if (real) { yield; yield* realSteps(model, w, def, true); }
  if (real) armEnds(def, packOf('hands'));
  return { w, def, lite: !real && !!lite, ...model, ms: performance.now() - t0 };
}
const ORDER = { solid: 0, hand: 0.5, decal: 1, decalM: 1, glass: 2, light: 3 };
const HAND_HUE = 0.65, ROOM_HUE = 2.5;                            // how much stronger than the lamps' tint the plain room is coloured in a mirror
/** One blaster ready to draw: a node per kit group (plain groups the animation moves and hides) and one mesh per kind of
 *  surface. Before it is drawn the nodes' matrices are written into the uniform the shaders move the parts with. */
function assemble(model, look, bare) {
  const group = new THREE.Group(), parts = {}, meshes = {}, def = model.def, h = def.hands, mz = def.muzzle;
  group.name = 'vm-' + model.w;
  const nodes = model.names.map((name) => { const n = new THREE.Group(); n.name = name; n.userData.hand = name.startsWith('hand'); if (bare && (n.userData.hand || name === 'flash' || name === 'aim')) n.visible = false; parts[name] = n; group.add(n); return n; });
  const gun = { w: model.w, model, def, look, group, parts, nodes, meshes, mk: 1, turn: null };
  const write = () => writeParts(gun);                                   // the solid mesh is always drawn first
  for (const name of Object.keys(model.geo)) {
    const mesh = meshes[name] = new THREE.Mesh(model.geo[name], look[name === 'decalM' ? 'decal' : name]);
    mesh.name = name; mesh.frustumCulled = false; mesh.renderOrder = ORDER[name]; if (name === 'solid') mesh.onBeforeRender = write; if (name === 'decalM' || (bare && name === 'hand')) mesh.visible = false;
    group.add(mesh);
  }
  if (parts.handR && h.R) { parts.handR.position.copy(h.R.p); parts.handR.quaternion.copy(h.R.q); }
  if (parts.handL) { parts.handL.position.copy(h.hold.p); parts.handL.quaternion.copy(h.hold.q); }
  for (const [arm, hand, side] of [['armR', 'handR', 'R'], ['armL', 'handL', 'L']]) if (parts[arm] && parts[hand]) { const n = parts[arm]; n.userData.hand = true; n.userData.of = parts[hand]; n.matrixAutoUpdate = false; const f = def.arms && def.arms[side] && def.arms[side].fore; if (f) n.userData.arm = { fore: new THREE.Vector3().fromArray(f).normalize().toArray(), on: false, at: new THREE.Vector3(), elbow: new THREE.Vector3() }; }
  if (parts.flash) { parts.flash.position.set(mz[0], mz[1], mz[2]); parts.flash.visible = false; }
  const aim = aimOf(model.w);
  if (parts.aim) { parts.aim.position.fromArray(def.sight); parts.aim.scale.setScalar(def.relief * aim[1]); look.cell.value.z = (FX_CELLS[aim[0]] - FX_CELLS.aimdot) / 4; }
  look.span.value.set(def.box.lo[2], def.box.hi[2]); look.gauge.value.x = def.gaugeCells || 8;
  setMark(gun, 1);
  return gun;
}
const _m = [];
/** The nodes' own matrices as three rows each; hidden parts become nothing. gun.turn turns all but the hands. */
function writeParts(gun) {
  const f = gun.look.part.value, m = _m[0];
  for (let i = 0; i < gun.nodes.length; i++) {
    const n = gun.nodes[i], o = i * 12;
    if (!n.visible) { for (let c = 0; c < 12; c++) f[o + c] = 0; continue; }
    const of = n.userData.of; if (of) { if (!of.visible) { for (let c = 0; c < 12; c++) f[o + c] = 0; continue; } n.matrix.multiplyMatrices(of.matrix, _m[1].makeRotationFromQuaternion(n.quaternion)); } else
    if (n.matrixAutoUpdate) n.updateMatrix();
    const e = gun.turn && !n.userData.hand ? m.multiplyMatrices(gun.turn, n.matrix).elements : n.matrix.elements;
    f[o] = e[0]; f[o + 1] = e[4]; f[o + 2] = e[8]; f[o + 3] = e[12]; f[o + 4] = e[1]; f[o + 5] = e[5]; f[o + 6] = e[9]; f[o + 7] = e[13]; f[o + 8] = e[2]; f[o + 9] = e[6]; f[o + 10] = e[10]; f[o + 11] = e[14];
  }
}
/** Show the upgrade plate of mark `mk` (1 = none). */
function setMark(gun, mk) { gun.mk = mk; const P = gun.parts; if (P.mk2) P.mk2.visible = mk === 2; if (P.mk3) P.mk3.visible = mk === 3; }
function tintLook(look, hex) { look.tint.set(hex).convertSRGBToLinear(); look.shine.value[LIGHT.add].copy(look.tint).lerp(WHITE, 0.25); }
/** The place itself all round, once the engine has learned it from the camera (R.roomLight.env); null until then and on the range. */
const placeEnv = () => { const L = S.R.roomLight; return (L && S.G.world === 'ar' && L.env) || null; };
/** What a look mirrors: the engine's yard; for the packed models over a camera picture the place itself, or a plain room while
 *  that is not known, and in the menus always the plain room. */
const envFor = (real, room) => (!S.R.env ? null : real && (room || S.G.world === 'ar') ? (!room && placeEnv()) || roomEnv(S.R.renderer) || S.R.env : S.R.env);
/** Can `w` be drawn from its pack? If not yet, it is asked for; the built model stands in until it is here. */
function wantReal(w, pri) { if (!PACKED[w] || Viewmodel._dbg.built) return false; if (realReady(w)) return true; askPack(w, pri); return false; }
const onItsWay = (w) => !!PACKED[w] && !Viewmodel._dbg.built && packState(w) !== 'gone' && packState('hands') !== 'gone';
function lookFor(w, real) {
  const key = real ? w + '+' : w, own = !!WEAPONS[w], look = S.looks[key] || (S.looks[key] = (real ? realLook.bind(null, w) : gunLook)(S.tex, own ? S.skin : S.plain, S.roomU, envFor(real, false), real ? S.R.quality : S.R.quality > 0));       // a finish is for blasters
  tintLook(look, own ? WEAPONS[w].tint : 0xffffff); return look;
}
/** A pack has arrived while its stand-in is out. A little each frame: the model is put together, then drawn once where
 *  nobody sees it, and takes the stand-in's place at a moment that hides it (not in the middle of a move). */
function swapIn(ms) {
  const n = S.next;
  if (n) {
    const old = S.guns[n.w];
    if (!old || old.model.real) { if (n.gun) freeModel(n.gun.model); S.next = null; return; }
    if (!n.gun) {
      const end = performance.now() + ms;
      try { for (;;) { const r = n.steps.next(); if (r.done) { n.gun = assemble(r.value, lookFor(n.w, true)); n.gun.group.visible = false; setSide(n.gun); S.rig.add(n.gun.group); return; } if (performance.now() > end) return; } } catch (err) { S.next = null; S.broken[n.w] = true; if (typeof console !== 'undefined') console.warn('[viewmodel]', n.w, err); return; }
    }
    if (!n.drawn) { n.drawn = true; drawOnce(n.gun); return; }
    const held = S.cur === old; if (held && S.root.visible && (A.rl.on || M.kind || A.gd.on || A.swing.on || A.flash > 0)) return;
    S.rig.remove(old.group); freeModel(old.model); if (S.looks[n.w]) { disposeLook(S.looks[n.w]); delete S.looks[n.w]; }
    S.guns[n.w] = n.gun; S.warmed[n.w] = true; S.next = null;
    if (held) { S.cur = null; show(n.w); }
    return;
  }
  let waits = false;
  for (const w of Object.keys(S.guns)) if (PACKED[w] && !S.broken[w] && !S.guns[w].model.real && onItsWay(w)) { if (wantReal(w, S.cur && S.cur.w === w ? NOW : CARRIED)) { S.next = { w, steps: weaponSteps(w, false, true), gun: null, drawn: false }; return; } waits = true; }
  S.arrived = waits;
}
function ensureGun(w) {
  if (S.guns[w]) return S.guns[w];
  let real = !S.broken[w] && wantReal(w, NOW), built = null;
  if (real) try { built = buildWeapon(w, false, true); } catch (err) { S.broken[w] = true; real = false; if (typeof console !== 'undefined') console.warn('[viewmodel]', w, err); }      // a bad pack leaves the built model, never an empty hand
  const gun = assemble(built || buildWeapon(w, S.R.quality === 0, false), lookFor(w, real));
  if (!real && PACKED[w] && !S.broken[w]) S.arrived = true;
  gun.group.visible = false; setSide(gun); S.rig.add(gun.group);
  return (S.guns[w] = gun);
}
/** What is carried: it and nothing else keeps its geometry and its pictures. */
const carried = (w) => { const s = S.G.self; return (S.cur && S.cur.w === w) || !!(s && (s.weapon === w || s.blade === w || (s.slots && s.slots.includes(w)))); };
/** Free what is no longer carried, or was built for another quality. The materials of a built model stay (a few numbers);
 *  those of a packed one go with its pictures. */
function freeGuns() {
  for (const w of Object.keys(S.guns)) { const g = S.guns[w]; if (!carried(w) || (!g.model.real && g.model.lite !== (S.R.quality === 0) && !(S.cur === g && S.root.visible))) {
    if (S.cur === g) S.cur = null;
    S.rig.remove(g.group); freeModel(g.model); delete S.guns[w]; delete S.warmed[w];
    if (g.model.real) { disposeLook(g.look); delete S.looks[w + '+']; } } }
  freePacks();
}
/** Packs stay for what is carried and for what a menu is showing or about to. */
function freePacks() { const P = S.pics; keepPacks([...Object.keys(S.guns), ...S.queue, ...P.jobs.map((j) => j.id), ...(P.last ? [P.last] : []), ...(S.next ? [S.next.w] : []), ...handGear(S.G), ...Viewmodel._dbg.keep]); }
function freeModel(model) { for (const g of Object.keys(model.geo)) model.geo[g].dispose(); }
/** What is carried, in the order it should be ready; the packs are asked for in the same order. */
function queueLoadout() {
  const s = S.G.self, slots = (s && s.slots) || (S.G.profile && S.G.profile.slots) || [], all = [...slots, (s && s.blade) || BLADE];
  if (s && BUILDERS[s.weapon] && !all.includes(s.weapon)) all.unshift(s.weapon);
  S.queue = all.filter((w, i) => BUILDERS[w] && all.indexOf(w) === i && !S.warmed[w]);
  S.queue.forEach((w, i) => { if (PACKED[w]) wantReal(w, i ? CARRIED : NOW); }); freePacks();
}
/** No shader is built at a step of the quality ladder: for each one the weapons in hand will ask for on another step a hidden mesh that wears it stands in
 *  the weapon layer before the match, where Engine's warm.js finds it. It goes with the weapon it was taken from. */
function keepSteps() {
  const guns = [...Object.values(S.guns), ...handGuns()].filter((g) => g.model.real), steps = S.R.steps || [];
  const sig = S.R.quality + '/' + steps.join('') + guns.map((g) => g.group.id + (g.look.solid.envMap ? '' : 'p') + ('REAL_LEFT' in g.look.solid.defines ? 'l' : '')).join(); toStep(); if (sig === S.stepSig) return;
  S.stepSig = sig; const had = S.steps, now = new Map();
  for (const e of stepLooks(guns.map((g) => g.look), steps, S.R.quality)) {
    const old = had.get(e.key), gun = guns.find((g) => g.look === e.look), from = gun.meshes[e.hand ? 'hand' : 'solid'];
    if (old && guns.includes(old.userData.gun)) { old.userData.spare = e.spare; had.delete(e.key); now.set(e.key, old); continue; }
    if (!from) continue;
    const m = new THREE.Mesh(from.geometry, stepMaterial(e)); m.visible = false; m.frustumCulled = false; m.userData = { gun, spare: e.spare }; S.root.add(m); now.set(e.key, m);
  }
  for (const m of had.values()) { S.root.remove(m); m.material.dispose(); }
  S.steps = now;
}
/** The ladder has stepped: every packed weapon takes the material of the step. In a match only if its shader is there, or it would be built in the middle of a fight;
 *  one that is not ready keeps what it has until the next menu or countdown. */
function toStep() { const q = S.R.quality, fight = S.G.phase === 'play'; for (const w of Object.keys(S.looks)) { const l = S.looks[w]; if (l.real && l.level !== q && (!fight || stepReady(l, q, S.steps))) realLevel(l, q); } }
function setSide(gun) { const m = gun.meshes; if (m.decal) m.decal.visible = !S.lefty; if (m.decalM) m.decalM.visible = S.lefty; if (S.lefty && gun.model.real) markLeft(gun.look); }
/** Set moving parts, hand and heat back to where a blaster just taken in hand has them. */
function show(w) {
  if (S.cur && S.cur.w === w) return S.cur;
  if (S.cur) S.cur.group.visible = false;
  const gun = S.cur = ensureGun(w), f = gun.def.feel, mz = gun.def.muzzle;
  gun.group.visible = true; gun.turn = null; setSide(gun); S.fade = -1; setFade(1);
  S.beam = null; syncBeam(); S.light.position.set(mz[0] - 0.16, mz[1] + 0.05, mz[2] * 0.6);
  A.kw = f.w; A.kzeta = f.z; A.src = ''; A.heat = 0; A.flash = 0; A.pumpAt = -1; A.pumpT = 9; A.boltT = 9; A.spin = A.spinTo = 0; A.swing.on = false; A.swing.last = -9;
  for (let i = 0; i < TRAIL; i++) S.trail.userData.age[i] = 9;
  return gun;
}
/** Fade every material of the shown blaster (scoped blasters dissolve into the HUD scope). */
function setFade(f) { if (Math.abs(f - S.fade) < 0.002) return; S.fade = f; if (S.cur) fadeLook(S.cur.look, f); }

// ---- events
function onShot(e) {
  const now = S.G.now || 0;
  if (e.w === A.shotW && now - A.shotAt < 0.03) return;      // pellets of one trigger pull share one kick
  const first = e.w !== A.shotW || now - A.shotAt > (WEAPONS[e.w] ? WEAPONS[e.w].gap : 0) * 1.6 + 0.03; if (WEAPONS[e.w]) A.run = pressRun(e.w === A.shotW ? A.run : 0, now - A.shotAt, WEAPONS[e.w].gap); A.shotAt = now; A.shotW = e.w;
  const gun = S.cur; if (!gun || (gun.w !== e.w && BUILDERS[e.w]) || M.kind === 'down') return;
  A.back = M.kind === 'up' || A.gd.on; A.gd.on = false;                  // fired while the support hand was elsewhere (right after a respawn, a turret put down): it comes back at once
  if (M.kind) stopMotion(M);
  syncBeam();
  const f = gun.def.feel, a = 1 - 0.5 * A.ads, r = A.rng, q = r(), p = r();
  kickRecoil(A.kz, A.kp, f, first ? a * FIRST : a, uneven(q), uneven(p)); A.climb += (f.climb || 0) * a;
  kick(A.kr, f.roll * a * (q * 2 - 1), f.w * 1.2, f.z * 0.8); kick(A.ky, f.yaw * a * (p * 2 - 1), f.w * 1.1, f.z);
  const gap = WEAPONS[e.w] ? WEAPONS[e.w].gap : 1; newFlash(A, r, first || gap > 0.33 ? 0 : gap * 1.6 + 0.03, now, A.calm);
  A.heat = Math.min(1, A.heat + f.heat); A.wispAt = 0; A.boltT = 0; A.strip = 1;
  for (const m of gun.def.moving) if (m.when === 'spin') A.spinTo += m.open;
  if (gun.def.pump) A.pumpAt = now + 0.2;
  else if (!(gun.def.bolt && gun.def.bolt.auto === 2)) spend(gun, 1);
}
/** A spent case leaves the port to the right, turning, and falls to the floor of the world (cases.js). */
function spend(gun, side) {
  const at = gun.def.eject || gun.def.vent;
  if (!at || !S.cases || S.fade < 0.5 || WEAPONS[gun.w].melee) return;
  const r = A.rng, e = S.R.camera.matrixWorld.elements, m = S.lefty ? -side : side, kind = caseOf(gun.w, WEAPONS[gun.w]), slow = kind === 'shell' || kind === 'sniper' ? 0.8 : 1, vx = m * (1.35 + r() * 0.55) * slow, vy = (0.55 + r() * 0.45) * slow, vz = 0.10 - r() * 0.45, s = S.G.self;
  portWorld(at, _t.port); const v = _t.spent, d = _t.barrel;
  for (let c = 0; c < 3; c++) { v[c] = e[c] * vx + e[4 + c] * vy + e[8 + c] * vz + (c === 1 ? 0 : (c ? s.vz : s.vx) || 0); d[c] = -e[8 + c]; }
  S.cases.throw(kind, _t.port, v, d, r, m);
}
/** What the camera has seen of the real room, once it knows any (src/room/room.js). */
function realRoom() { const m = S.G.world === 'ar' && S.ctx.mods && S.ctx.mods.Room; return m && m.ready && m.touch ? m : null; }
/** There the old magazine and the lever of a grenade fall on, out of the hand's picture and into the room: on the table, on the floor. */
const DOWN = [0, 0, 0];
function letFall(gun, rlT) {
  if (!S.cases || !realRoom()) return; const e = S.R.camera.matrixWorld.elements, d = _t.barrel; d[0] = -e[8]; d[1] = -e[9]; d[2] = -e[10];
  if (leverPoint(S.R, S.lefty, _t.port, DOWN)) S.cases.throw('lever', _t.port, DOWN, d, A.rng, 0.8);
  const D = gun.def, cell = gun.parts.cell, tau = !cell || !D.reload || !D.hands.cell || A.rl.seats || S.fade < 0.5 ? 0 : magOut(rlT, D.rl, A.rl.dur, A.rl.fell);
  if (!tau) return; A.rl.fell = true; _t.wasP.copy(cell.position); _t.wasQ.copy(cell.quaternion); loose(cell, D, tau);
  const at = _t.a.fromArray((D.hands && D.hands.cellAt) || DOWN0).applyQuaternion(cell.quaternion).add(cell.position); portWorld([at.x, at.y, at.z], _t.port);
  DOWN[0] = 0; DOWN[1] = -9.81 * tau; DOWN[2] = 0; d[0] = e[4]; d[1] = e[5]; d[2] = e[6]; S.cases.throw('mag', _t.port, DOWN, d, A.rng, 0.35);
  cell.position.copy(_t.wasP); cell.quaternion.copy(_t.wasQ); if (rlT < D.rl.back) cell.visible = false;      // after a slow picture it is the new one that is in the hand by now: that stays where it is
}
const DOWN0 = [0, 0, 0];
/** A grenade is in the hands (core/throwing.js). */
const armed = () => { const s = S.G.self; return !!(s && s.prime && s.prime.on); };
function startReload(e) {
  const r = A.rl, s = S.G.self;
  r.on = true; r.w = e.w; r.dur = Math.max(0.5, e.dur || WEAPONS[e.w].reload); r.t = 0; r.pt = 0; r.synced = false; r.fell = false; r.empty = !(s && s.ammo && (s.ammo[e.w] | 0) > 0); A.hn++;
  r.body = r.track = r.seats = null;
  const d = (S.cur && S.cur.w === e.w ? S.cur : S.guns[e.w] || {}).def;
  if (d && d.reload && d.reload.shells && d.tracks) {                       // shells go in one by one, as they are heard
    r.seats = shellSeats(WEAPONS[e.w].mag, r.empty ? 0 : s.ammo[e.w] | 0, r.dur); const last = r.empty ? d.reload.charge : null;
    r.body = reloadBody(d.rl, last, d.reload.pose.r[2], r.seats); r.track = shellTrack(r.seats, last);
  }
  A.gd.on = false; A.pumpAt = -1; if (M.kind === 'inspect' || (M.kind === 'up' && M.u > 0.55)) stopMotion(M);
}
function startSwap(e) {
  if (!S.cur || !BUILDERS[e.w]) return;
  A.rl.on = false; A.gd.on = false; A.swing.on = false; A.fresh = false;
  playDraw(M, S.cur.def.style.draw, (S.G.self && S.G.self.drawDur) || e.draw || WEAPONS[e.w].draw || 0.5, false);
}
function startGadget(g) {
  if (handThrew() || armed()) return;                                // seen leaving the hand: nothing to add
  if (A.rl.on || M.kind === 'down' || M.kind === 'up') return;
  if (M.kind) stopMotion(M);
  const thrown = g === 'nade' || g === 'flash' || g === 'turret';
  A.hn++; A.gd.on = true; A.gd.t = 0; A.gd.dur = thrown ? 0.55 : 0.42; A.gd.amp = thrown ? 1 : 0.55;
}
const handsFree = () => !!S.cur && !armed() && !M.kind && !A.rl.on && !A.gd.on;
function startInspect() {
  const s = S.G.self; if (!handsFree() || !s || s.alive === false || (s.ads || 0) > 0.02) return;
  playInspect(M, S.cur.def.style.inspect);
}
/** The blade. A quick swing starts with the event. The heavy one lands some time after the press: it is drawn back from
 *  the press itself (heldHeavy) and the event only confirms it, whichever of the two moments the event comes at. */
function startSwing(heavy, early) {
  const gun = S.cur, s = A.swing; if (!gun || !gun.def.swings || M.kind === 'down') return;
  const now = S.G.now || 0;
  if (heavy && !early && s.on && s.heavy) return;                                  // already on its way
  s.back = !heavy && !s.back && now - s.last < 0.7; s.last = now;                  // quick ones in a row go there and back
  s.def = gun.def.swings[heavy ? 'heavy' : s.back ? 'back' : 'quick']; s.on = true; s.heavy = heavy; s.n++;
  s.next = now + (heavy ? (WEAPONS[gun.w].heavy || {}).gap || 0.9 : WEAPONS[gun.w].gap || 0.45);
  playSwing(M, s.def);
}
function onSwing(e) {
  startSwing(!!e.heavy, false);
  if (e.hit) { kick(A.kz, 0.010, 24, 0.6); kick(A.jr, 2.4, 22, 0.45); kick(A.ky, 1.6, 22, 0.5); }
}
/** The heavy swing begins to be drawn back the moment Scope is pressed with the blade out. */
function heldHeavy(now, self) {
  const held = !!(S.G.input && S.G.input.ads), was = A.swing.held; A.swing.held = held;
  if (held && !was && S.cur.def.swings && !armed() && now >= A.swing.next && self.alive !== false && !(self.drawUntil > now) && M.kind !== 'up' && !S.G.paused) startSwing(true, true);
}
function respawn() {
  A.blaze = null; A.look = false; A.rl.on = false; A.gd.on = false; A.heat = 0; A.flash = 0; A.glare = 0; A.climb = 0; A.src = ''; A.fresh = true; A.swing.on = false; A.stow = 0; A.work.fill(0); A.carry = A.fast = 0; dropHands();
  resetMotion(M); A.knock = newKnock();
  A.run = 0; for (const s of [A.press, A.kz, A.kp, A.kr, A.ky, A.jx, A.jy, A.jr, A.lagX, A.lagY, A.lagR]) { s.x = 0; s.v = 0; }
}
function listen(bus) {
  bus.on('shot', (e) => {
    if (!e || !e.mine) return;
    if (!e.pellet && BEAM[S.G.profile && S.G.profile.beam] === HUES) A.hue = (A.hue + 1) % HUES.length;     // as Fx counts them
    onShot(e);
  });
  bus.on('reload', (e) => { if (e && e.mine) startReload(e); });
  bus.on('swap', (e) => { if (e && e.mine) startSwap(e); });
  bus.on('gadget', (e) => { if (e && e.mine) startGadget(e.g); });
  bus.on('inspect', (e) => { if (!e || e.mine !== false) startInspect(); });
  bus.on('swing', (e) => { if (e && e.mine) onSwing(e); });
  bus.on('damage', (e) => { if (e && e.me && S.G.self && S.G.self.alive) knock(A.knock, S.G.now || 0, e.fromYaw, S.G.self.yaw, (e.amt || 0) + (e.absorbed || 0), A.calm); });
  bus.on('dry', () => { kick(A.jr, 0.5, 30, 0.5); kick(A.jy, -0.0012, 30, 0.5); A.strip = 1; });
  bus.on('spawn', (e) => { if (e && e.me) respawn(); });
  bus.on('phase', (e) => { if (e && e.to === 'countdown') { respawn(); freeGuns(); queueLoadout(); } });
  bus.on('quality', () => { packSide(S.R.quality === 0 || (navigator.deviceMemory && navigator.deviceMemory <= 2) ? 512 : 1024); const b = S.R.quality > 0 ? S.tex.grain : null; for (const w of Object.keys(S.looks)) bumpLook(S.looks[w], b); toStep(); });
}

// ---- the light a blade leaves behind (one strip, drawn only while it swings)
function makeTrail() {
  const g = new THREE.BufferGeometry(), idx = [];
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3).setUsage(THREE.DynamicDrawUsage));
  g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(TRAIL * 6), 3).setUsage(THREE.DynamicDrawUsage));
  for (let i = 0; i < TRAIL - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
  g.setIndex(idx);
  const m = new THREE.Mesh(g, additive(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, toneMapped: false, side: THREE.DoubleSide })));
  m.name = 'trail'; m.frustumCulled = false; m.visible = false; m.renderOrder = 4; m.userData = { age: new Float32Array(TRAIL).fill(9) };
  return m;
}
/** The strip runs along the curve of the swing itself, sampled at even steps back from now, so it is as smooth at 20
 *  frames a second as at 120. */
function stepTrail(gun, base) {
  const t = S.trail, s = A.swing, on = s.on && M.kind === 'swing' && !A.calm, pos = t.geometry.attributes.position.array, col = t.geometry.attributes.color.array, c = gun.model.real ? WHITE : gun.look.tint, dim = gun.model.real ? 0.14 : 1;        // real steel leaves a breath of light, not a ribbon
  t.visible = false; if (!on) return;
  const from = s.def.at * 0.55, to = s.def.at + 0.09, e = gun.def.edge, tip = (e && e[1]) || gun.def.muzzle, root = (e && e[0]) || _t.root; let any = 0;
  if (!e) for (let k = 0; k < 3; k++) _t.root[k] = tip[k] * (k === 2 ? 0.74 : 1);
  for (let i = 0; i < TRAIL; i++) {
    const at = Math.min(M.t, to + 0.02) - TRAIL_T * i / (TRAIL - 1), live = sat((at - from) / 0.04) * (1 - i / (TRAIL - 1)), a = live * live * sat((to + 0.07 - M.t) / 0.07) * (s.heavy ? (gun.model.real ? 0.24 : 0.5) : 0.36) * dim;
    keyPose(s.def.rows, Math.max(from, at), _t.key); place(_t.pose, base, _t.key);
    for (let v = 0; v < 2; v++) {
      const p = v ? tip : root, o = (i * 2 + v) * 3, b = a * (v ? 1 : 0.12);
      _t.a.set(p[0], p[1], p[2]).applyMatrix4(_t.pose); pos[o] = _t.a.x; pos[o + 1] = _t.a.y; pos[o + 2] = _t.a.z;
      col[o] = lerp(c.r, 1, 0.35) * b; col[o + 1] = lerp(c.g, 1, 0.35) * b; col[o + 2] = lerp(c.b, 1, 0.35) * b;
    }
    any = Math.max(any, a);
  }
  if (any < 0.01) return;
  t.visible = true; t.geometry.attributes.position.needsUpdate = true; t.geometry.attributes.color.needsUpdate = true;
}
/** Matrix of the held pose `b` ([x, y, z, pitch, yaw, roll]) with a move `o` on top. */
function place(m, b, o) { _t.e.set((b[3] + o[3]) * DEG, (b[4] + o[4]) * DEG, (b[5] + o[5]) * DEG, 'YXZ'); return m.compose(_t.c.set(b[0] + o[0], b[1] + o[1], b[2] + o[2]), _t.q3.setFromEuler(_t.e), _t.one); }

/** The engine lights viewScene; if it has not, add the standard pair so the blaster is never drawn black. */
function ensureLights() {
  S.lit = true;
  let has = false;
  S.R.viewScene.traverse((o) => { if (o.isLight && o !== S.light) has = true; });
  if (has) return;
  const key = new THREE.DirectionalLight(0xffd9a8, 1.15), sky = new THREE.HemisphereLight(0x6f7fa8, 0x3a2f28, 0.8); key.position.set(-0.55, 1, 0.5);
  S.root.add(sky); S.root.add(key); S.fill = [sky, 0.8, key, 1.15];
}
/** Reduced motion: the system setting, unless a test pins it. */
/** The room's light (SPEC 13.19): read from the engine's camera light each frame in the real world, eased so a
 *  passing shadow does not make the blaster flicker; the training range keeps its own light. The engine lights the
 *  weapon layer with it (its lamps and the exposure, SPEC 13.20), so only what the blaster and the glass mirror follows
 *  the room here. Returns what the shot flash is divided by, so that it is as strong in a dark room as in sunlight. */
function stepRoom(dt) {
  const E = S.ctx.mods && S.ctx.mods.Engine, r = S.room, t = roomLight(S.G.world === 'ar' && E ? E.camLight : null, _t.room);
  const k = S.roomSet ? 1 - Math.exp(-4 * dt) : 1; S.roomSet = true;
  for (let i = 0; i < 3; i++) { r[i] += (t[i] - r[i]) * k; if (Math.abs(t[i] - r[i]) < 0.002) r[i] = t[i]; }
  const lum = 0.3 * r[0] + 0.6 * r[1] + 0.1 * r[2], own = E && typeof E.lampShare === 'function' ? E.lampShare(lum) : lum;
  lightLook(S.cur.look, own, own); const inHand = handLook(); if (inHand) lightLook(inHand, own, own);
  // what is mirrored: the place itself has its own colours; the plain room that stands in for it takes the colour of the light here
  // (the engine's tint is a gentle one, for lamps; walls and lamps seen in a mirror keep more of their colour)
  const known = !!placeEnv() || !(lum > 0.001), tint = PLACE.tint.value, hue = (v) => (known ? 1 : Math.pow(v / lum, ROOM_HUE)); tint.setRGB(hue(r[0]), hue(r[1]), hue(r[2]));
  if (!known) tint.multiplyScalar(1 / (0.3 * tint.r + 0.6 * tint.g + 0.1 * tint.b));
  else if (lum > 0.001 && S.G.world === 'ar') { const h = tintShare(r, HAND_HUE, _t.hue || (_t.hue = [1, 1, 1])); tint.setRGB(h[0] / Math.max(r[0], 0.01), h[1] / Math.max(r[1], 0.01), h[2] / Math.max(r[2], 0.01)); }      // the place itself is mirrored: 65 % of its hue, as the lamps (engine.js)
  PLACE.hue.value = 1 - 0.7 * dimOf(S.G.world === 'ar', lum);        // in a dim place three tenths of the colour, as the lamps (roomlight.js handHue)
  PLACE.rot.value.setFromMatrix4(S.R.camera.matrixWorld);
  if (S.fill) { S.fill[0].intensity = S.fill[1] * own; S.fill[2].intensity = S.fill[3] * own; }
  return lum / own;
}

/** Make one blaster of the loadout fully ready every few frames: built, on the graphics chip, textures and shaders in
 *  place, by drawing it once into a picture nobody sees. So the first switch in a match does not stall. */
function warm(every, menu) {
  if (!S.queue.length || (S.frame % every) !== every - 1) return;
  // in a menu there is time: a stand-in is not even built while the real one is on its way, and the next one goes first
  const i = S.queue.findIndex((w) => S.guns[w] || !menu || !onItsWay(w) || wantReal(w, CARRIED)); if (i < 0) return;
  const w = S.queue[i];
  if (!S.guns[w]) { ensureGun(w); return; }                              // built on one frame, sent to the chip on another
  S.queue.splice(i, 1); S.warmed[w] = true; drawOnce(S.guns[w]);
}
function drawOnce(gun) {
  if (S.cases && WEAPONS[gun.w] && !WEAPONS[gun.w].melee) S.cases.ready(caseOf(gun.w, WEAPONS[gun.w]));
  const r = S.R.renderer; if (!r.setRenderTarget) return;
  if (!S.warmRt) { S.warmRt = new THREE.WebGLRenderTarget(8, 8); S.warmRt.texture.encoding = r.outputEncoding; }
  offstage(gun.group, () => { for (const n of ['flash', 'aim']) if (gun.parts[n]) gun.parts[n].visible = true; const was = r.getRenderTarget(); r.setRenderTarget(S.warmRt); r.render(S.R.viewScene, S.R.viewCam); r.setRenderTarget(was); if (gun.parts.flash) gun.parts.flash.visible = false; });
}
/** Run `draw` with only `group` standing in the weapon layer (same lamps, so the same shaders), then put all back. */
function offstage(group, draw) {
  const root = S.root.visible, cur = S.cur && S.cur.group.visible, was = group.visible, trail = S.trail.visible;
  if (S.cur) S.cur.group.visible = false;
  S.root.visible = true; group.visible = true; S.trail.visible = false;
  try { draw(); } catch (err) { /* a head start and pictures are never worth a crash */ }
  group.visible = was; if (S.cur) S.cur.group.visible = !!cur; S.trail.visible = trail; S.root.visible = root;
}

// ---- pictures of the blasters for the menus (SPEC 14.8)
/** A blaster side-on, muzzle to the left, w x h pixels, on a clear background. dark: only its shape, in black.
 *  stage: for the home screen: seen with depth from a little in front, under a high lamp, cut to the model. */
function shoot(gun, w, h, dark, stage) {
  const P = S.pics, r = S.R.renderer, ss = dark ? 3 : 2, W = w * ss, H = h * ss, b = gun.def.box, tiltY = dark ? 0 : stage ? 0.30 : 0.20, tiltX = dark ? 0 : stage ? 0.085 : 0.10;
  if (!P.cam) P.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.01, 4);
  if (P.rt && (P.rt.width !== W || P.rt.height !== H)) { P.rt.dispose(); P.rt = null; }
  if (!P.rt) { P.rt = new THREE.WebGLRenderTarget(W, H); P.rt.texture.encoding = r.outputEncoding; }
  const g = gun.group, hold = new THREE.Group(), cx = (b.lo[0] + b.hi[0]) / 2, cy = (b.lo[1] + b.hi[1]) / 2, cz = (b.lo[2] + b.hi[2]) / 2;
  hold.rotation.set(tiltX, Math.PI / 2 - tiltY, 0); hold.position.set(0, 0, -1.5); g.position.set(-cx, -cy, -cz); g.rotation.set(0, 0, 0); hold.add(g); S.root.add(hold);
  const len = b.hi[2] - b.lo[2], tall = b.hi[1] - b.lo[1], deep = b.hi[0] - b.lo[0], pad = dark ? 1 : 1.05, half = Math.max(len * Math.cos(tiltY) + deep * Math.sin(tiltY), (tall + deep * tiltX) * w / h) / 2 * pad;
  const c = P.cam; c.left = -half; c.right = half; c.top = half * h / w; c.bottom = -half * h / w; c.updateProjectionMatrix();
  let eye = c;
  if (stage) { eye = P.eye || (P.eye = new THREE.PerspectiveCamera(24, 1, 0.01, 8)); const far = half * 1.13 * h / w / Math.tan(12 * Math.PI / 180); eye.aspect = w / h; eye.updateProjectionMatrix(); hold.position.set(-len * len / 8 * Math.sin(2 * tiltY) / far, 0, -far); }      // the near end looks longer: moved back to the middle
  const px = new Uint8Array(W * H * 4), col = new THREE.Color(), alpha = r.getClearAlpha(), was = r.getRenderTarget(), side = S.root.scale.x, auto = r.autoClear, expo = r.toneMappingExposure;
  r.getClearColor(col); S.root.scale.x = 1; LEFT.value = 0; r.toneMappingExposure = gun.model.real ? 2.5 : 1.5; if (gun.model.real) lightLook(gun.look, 1.7, 1);      // black steel before a dark wall: a studio lights it harder than a room does
  const place = [PLACE.rot.value.clone(), PLACE.tint.value.clone(), PLACE.hue.value]; PLACE.rot.value.identity(); PLACE.tint.value.setRGB(1, 1, 1); PLACE.hue.value = 1;      // and it stands still there
  if (gun.meshes.light) gun.meshes.light.visible = !dark; if (gun.meshes.decal) gun.meshes.decal.visible = !dark; if (gun.meshes.decalM) gun.meshes.decalM.visible = false;
  const lamps = []; if (gun.model.real) S.R.viewScene.traverse((o) => { if (o.isLight && o !== S.light) for (const c of [o.color, o.groundColor]) if (c) { lamps.push([c, c.clone()]); const l = 0.3 * c.r + 0.6 * c.g + 0.1 * c.b; c.lerp(new THREE.Color(l * 1.02, l, l * 0.97), 0.8); } });      // white light, whatever place was played last
  offstage(hold, () => { r.setRenderTarget(P.rt); r.setClearColor(0x000000, 0); r.autoClear = true; r.clear(true, true, false); r.render(S.R.viewScene, eye); r.readRenderTargetPixels(P.rt, 0, 0, W, H, px); });
  for (const [c, own] of lamps) c.copy(own);
  PLACE.rot.value.copy(place[0]); PLACE.tint.value.copy(place[1]); PLACE.hue.value = place[2];
  r.setRenderTarget(was); r.setClearColor(col, alpha); r.autoClear = auto; r.toneMappingExposure = expo; S.root.scale.x = side; LEFT.value = side < 0 ? 1 : 0; S.root.remove(hold);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d'), im = ctx.createImageData(w, h), d = im.data, n = ss * ss;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let R = 0, G = 0, B = 0, a = 0;
    for (let v = 0; v < ss; v++) for (let u = 0; u < ss; u++) { const i = (((h - 1 - y) * ss + v) * W + x * ss + u) * 4; R += px[i]; G += px[i + 1]; B += px[i + 2]; a += px[i + 3]; }
    const o = (y * w + x) * 4; if (!a) continue;
    if (!dark) { const k = 255 / a; d[o] = R * k; d[o + 1] = G * k; d[o + 2] = B * k; }
    d[o + 3] = dark ? Math.min(255, a / n * 1.02) : a / n;
  }
  ctx.putImageData(im, 0, 0);
  return cv;
}
/** A blaster nobody holds, in its own materials, freed by the caller. */
function display(w, skinId, mk) {
  const real = wantReal(w, SHOWN), held = S.guns[w] && !S.guns[w].model.lite && !!S.guns[w].model.real === real ? S.guns[w] : null;
  const look = (real ? realLook.bind(null, w) : gunLook)(S.tex, skinUniforms(skinId), S.roomOne, envFor(real, true), real ? 2 : true), gun = assemble(held ? held.model : buildWeapon(w, false, real), look, true);
  tintLook(look, WEAPONS[w].tint); setMark(gun, mk === 2 || mk === 3 ? mk : 1); showLights(gun, true); gun.own = !held;
  return gun;
}
/** Menu lights: every cell lit, the lamps on. */
function showLights(gun) { const L = gun.look; L.gauge.value.y = 99; L.gauge.value.z = -1; L.glow.value.copy(L.tint); L.lamp.value.copy(L.tint); L.shine.value[LIGHT.halo].copy(L.tint).multiplyScalar(0.3); }
function freeDisplay(gun) { disposeLook(gun.look); if (gun.own && !(S.guns[gun.w] && S.guns[gun.w].model === gun.model)) freeModel(gun.model); }
/** Between matches: one picture every few frames, so a menu never stutters. A picture waits for its pack; another whose
 *  pack is here goes first. Where the pack cannot be had the built model is drawn. All wait while the phone has the 3D view. */
function stepPictures() {
  const P = S.pics; if (!P.jobs.length || (S.frame % 3) !== 1 || repainting() || S.R.renderer.getContext().isContextLost()) return;
  const i = P.jobs.findIndex((j) => !onItsWay(j.id) || wantReal(j.id, SHOWN)); if (i < 0) return;
  const j = P.jobs.splice(i, 1)[0]; let cv = P.done.get(j.key) || null;
  if (!cv) {
    try { const gun = display(j.id, j.skin, j.mk); cv = shoot(gun, j.w, j.h, false, j.stage); freeDisplay(gun); } catch (err) { cv = null; }
    if (cv) { P.done.set(j.key, cv); if (P.done.size > 48) P.done.delete(P.done.keys().next().value); }
  }
  P.last = j.id; if (!P.jobs.length) freePacks();
  for (const f of j.cbs) { try { f(cv); } catch (err) { /* a menu that is gone */ } }
}

// ---- per-frame steps
function syncScene(dt, now) {
  const G = S.G, self = G.self, R = S.R;
  S.frame++;
  const moment = G.phase === 'end' && G.endAt > 0 && G.now - G.endAt < END_MOMENT;   // the win moment: the blaster stays in hand over the live view
  const skin = (G.profile && G.profile.skin) || 'stock';
  if (skin !== S.skin.id) applySkin(S.skin, SKINS.find((k) => k.id === skin) || SKINS[0]);
  const busy = G.phase === 'play' && !!self && self.alive !== false;
  if (stepPacks(busy ? 2.5 : 9, R.renderer)) { /* that was this frame's share */ } else if (stepMake(busy ? 2.5 : 9, G, armed(), Viewmodel._dbg.built, R.quality === 0)) { /* so was this */ } else if (S.arrived || S.next) swapIn(busy ? 2.5 : 9);
  if (R.env !== S.env || G.world !== S.envWorld || placeEnv() !== S.envPlace) { S.env = R.env; S.envWorld = G.world; S.envPlace = placeEnv(); for (const w of Object.keys(S.looks)) envLook(S.looks[w], envFor(S.looks[w].real, false)); }
  if (!(((G.phase === 'countdown' && !(G.clock && G.clock.walk)) || G.phase === 'play' || moment) && self)) {      // while friends walk apart the weapon is down: it is drawn with the 3-2-1
    S.root.visible = false; A.raise = 0; A.fresh = true; A.rl.on = false; A.look = false; S.roomSet = false; resetMotion(M); A.stow = 0; dropHands();
    const slots = (G.self && G.self.slots) || (G.profile && G.profile.slots); if (slots !== S.slotsOf || (slots && slots.join() !== S.slotKey)) { S.slotsOf = slots; S.slotKey = slots ? slots.join() : ''; freeGuns(); queueLoadout(); }
    warm(8, true); keepSteps(); stepPictures(); return false;
  }
  if (S.pics.rt) { S.pics.rt.dispose(); S.pics.rt = null; }
  const lefty = !!(G.cfg && G.cfg.lefty);
  if (lefty !== S.lefty) { S.lefty = lefty; S.root.scale.x = lefty ? -1 : 1; LEFT.value = lefty ? 1 : 0; for (const w of Object.keys(S.guns)) setSide(S.guns[w]); for (const g of handGuns()) setSide(g); }
  if (G.phase === 'countdown') { warm(8); keepSteps(); }

  const want = BUILDERS[self.weapon] ? self.weapon : 'pulse', left = (self.drawUntil || 0) - now, dur = self.drawDur || 0;
  M.calm = A.calm;
  if (armed()) { if (M.kind) stopMotion(M); A.rl.on = false; A.gd.on = false; } else if (A.stow > 0 && self.alive !== false) { A.fresh = true; A.stow = 0; }      // it comes up again the way it is drawn
  if (A.fresh || !S.cur || (S.cur.w !== want && M.kind !== 'down')) {     // first in hand: only the coming up is seen
    A.fresh = false; show(want); A.raise = self.alive === false ? 0 : 1; resetMotion(M);
    const own = WEAPONS[want].draw || 0.5, early = G.phase === 'countdown'; takeUp(M, S.cur.def.style.draw, early ? firstDraw(own) : own, !early && left <= 0);        // at the start of a match there is time to do it properly
  }
  const clock = drawClock(left, dur);
  if (clock >= 0 && (M.kind === 'down' || M.kind === 'up') && Math.abs(M.dur - dur) > 1e-3) { M.dur = dur; if (M.down) M.down = Math.min(0.15, dur * 0.3); }
  if (stepMotion(M, dt, clock)) { const same = S.cur.w === want; show(want); if (same) { A.src = ''; A.heat *= 0.3; } takeOver(M, S.cur.def.style.draw); }
  if (S.cur.mk !== markOf(self)) setMark(S.cur, markOf(self));
  syncBeam();
  A.raise = sat(A.raise + (self.alive === false ? -dt / 0.22 : dt / 0.28));
  S.root.visible = A.raise > 0.001 || self.alive !== false;
  return S.root.visible;
}
function markOf(self) { const m = self.marks && self.marks[S.cur.w]; return m > 1 ? m : 1; }
function stepLook(dt, self) {
  const yaw = self.yaw - (self.kickYaw || 0), pitch = self.pitch - (self.kickPitch || 0);
  const P = S.G.pose, roll = P && P.ok ? P.roll || 0 : 0;
  if (!A.look) { A.yaw = yaw; A.pitch = pitch; A.roll = roll; A.look = true; }
  // held feel: the blaster trails the view's turning speed by a few degrees, swings a hair past and settles
  const m = S.lefty ? -1 : 1, vy = angDiff(yaw, A.yaw) / dt, vp = (pitch - A.pitch) / dt, vr = angDiff(roll, A.roll) / dt;
  A.yaw = yaw; A.pitch = pitch; A.roll = roll;
  trail(A.lagX, lagTarget(vy, HELD.maxYaw, A.calm) * m, dt); trail(A.lagY, lagTarget(vp, HELD.maxPitch, A.calm), dt);
  trail(A.lagR, lagTarget(vr * HELD.gainRoll / HELD.gain, HELD.maxRoll, A.calm) * m, dt);
}
function stepMove(dt, self) {
  const m = S.lefty ? -1 : 1, k = A.calm ? 0.3 : 0.75, sp = clamp((self.speed || 0) / RULES.walk, 0, 1.3) * k, yr = self.yaw * DEG;
  A.bobAmt = damp(A.bobAmt, sp, 7, dt);
  if (A.bobAmt > 0.03) A.bobT += dt * (2.4 + 7.4 * Math.min(1, sp));
  const right = ((self.vx || 0) * Math.cos(yr) + (self.vz || 0) * Math.sin(yr)) / RULES.walk, fwd = ((self.vx || 0) * Math.sin(yr) - (self.vz || 0) * Math.cos(yr)) / RULES.walk;
  stepPress(A.press, A.run > 1 && !A.rl.on ? pressWant(A.run, (S.G.now || 0) - A.shotAt, WEAPONS[A.shotW].gap) : 0, dt);
  A.fast = sp > 0 && (self.speed || 0) > 2.1 ? A.fast + dt : 0; const idle = M.kind || A.rl.on || A.gd.on || (self.ads || 0) > 0 || S.cur.def.swings ? 0 : (S.G.now || 0) - A.shotAt, want = carryWant(self.speed || 0, A.fast, idle);
  A.carry = damp(A.carry, want, want < A.carry ? 16 : 6, dt);
  A.strafe = damp(A.strafe, clamp(right, -1, 1) * m * k, 6, dt); A.fwd = damp(A.fwd, clamp(fwd, -1, 1) * k, 6, dt);
}
function stepRecoil(dt, now, gun, self) {
  stepBlow(A.kz, dt, A.kw, A.kzeta); stepBlow(A.kp, dt, A.kw, A.kzeta);
  stepSpring(A.kr, dt, A.kw * 1.2, A.kzeta * 0.8); stepSpring(A.ky, dt, A.kw * 1.1, A.kzeta);
  stepSpring(A.jx, dt, 24, 0.5); stepSpring(A.jy, dt, 24, 0.5); stepSpring(A.jr, dt, 22, 0.45); stepKnock(A.knock, dt, A.ads, A.shove); if (S.lefty) for (const i of [0, 2, 3]) A.shove[i] *= -1;      // the left hand's picture is mirrored
  A.heat *= Math.exp(-1.1 * dt); A.strip = damp(A.strip, 0, 10, dt); A.climb *= Math.exp(-CLIMB_FALL * dt);
  A.spin = damp(A.spin, A.spinTo, 26, dt);
  const bo = gun.def.bolt, b0 = A.boltT; A.boltT += dt;
  if (bo && bo.auto === 2 && b0 < bo.delay && A.boltT >= bo.delay) { kick(A.jr, -0.8, 22, 0.5); spend(gun, 1); }
  if (A.pumpAt >= 0 && now >= A.pumpAt) { A.pumpAt = -1; if (self.ammo && (self.ammo[gun.w] | 0) > 0 && !A.rl.on) A.pumpT = 0; }
  const before = A.pumpT; A.pumpT += dt;
  if (gun.def.pump && before < 0.5) {                                    // rack after a shot: back, eject, forward
    if (before < 0.11 && A.pumpT >= 0.11) { kick(A.kz, 0.007, 20, 0.7); kick(A.kp, -0.9, 20, 0.7); spend(gun, 1); }
    if (before < 0.27 && A.pumpT >= 0.27) { kick(A.kz, -0.006, 22, 0.7); kick(A.kp, 0.6, 22, 0.7); }
  }
  // the control worked in the last part of a draw
  const a0 = A.act, a = A.act = drawAct(M), ch = gun.def.reload && gun.def.reload.charge;
  if (a > 0 && a0 >= 0) {
    if (ch === 'bolt') { if (cross(0.66, a0, a)) { kick(A.kz, -0.005, 26, 0.6); kick(A.jr, -1.1, 22, 0.5); } }
    else if (M.style === 'rack' && gun.def.pump) { if (cross(0.45, a0, a)) { kick(A.kz, 0.009, 20, 0.7); kick(A.kp, -1.4, 20, 0.7); } if (cross(0.92, a0, a)) { kick(A.kz, -0.008, 22, 0.7); kick(A.kp, 1.0, 22, 0.7); } }
    else if (cross(0.5, a0, a)) { kick(A.jy, 0.005, 26, 0.5); kick(A.jr, 1.2, 22, 0.5); A.strip = 1; }
  }
}
/** The stretch in which the reload stance is left: with the hand that comes home, after whatever is worked last. */
const LATE = [0.87, 1], MID = [0.80, 0.97], SOON = [0.76, 0.94];
const stanceEnd = (r, R, d) => (R.lid ? LATE : !r.empty ? SOON : d.charge === 'slide' ? MID : LATE);
/** Reload progress 0..1 (and the smooth weight of the reload stance in A.rl.w8). */
function stepReload(dt, now, gun, self) {
  const r = A.rl, d = gun.def.reload, R = gun.def.rl;
  if (r.on && r.w !== gun.w && BUILDERS[r.w]) { if (M.kind === 'down') return -1; r.on = false; }      // drawn and reloaded at once: it waits for the blaster
  if (r.on && !d) r.on = false;
  if (r.on) {
    r.pt = r.t;
    if (self.reloadUntil > now && self.reloadDur > 0.1) { r.t = 1 - (self.reloadUntil - now) / self.reloadDur; r.synced = true; }
    else if (r.synced && !(self.reloadUntil > 0) && r.t < 0.9) r.on = false;        // the client cancelled it
    else if (!S.G.paused) r.t = r.synced ? 1 : r.t + dt / r.dur;                    // the rules' clock has run out: done, however slow the frames
    if (r.t >= 1) r.on = false;
  }
  const target = r.on ? smooth(seg(r.t, 0, 0.10)) * (1 - smooth(seg(r.t, ...stanceEnd(r, R, d)))) : 0;
  r.w8 = r.on ? target : damp(r.w8, 0, 14, dt);
  if (r.on) keyPose(r.body || (r.empty ? gun.def.bodies.full : gun.def.bodies.part), r.t, A.work); else { const k = Math.exp(-14 * dt); for (let i = 0; i < 6; i++) A.work[i] *= k; }
  if (!r.on) return -1;
  if (r.seats) { for (const s of r.seats) if (cross(s, r.pt, r.t)) { kick(A.jr, 0.7, 26, 0.5); A.strip = 1; } } else if (cross(R.pull, r.pt, r.t)) { kick(A.jy, 0.004, 24, 0.5); r.g.set(0, -1, 0).applyQuaternion(_t.q.copy(S.rig.quaternion).invert()); }
  if (!r.seats && cross(R.seat, r.pt, r.t)) { kick(A.jy, 0.006, 26, 0.5); kick(A.jr, 1.6, 22, 0.5); A.strip = 1; }
  if (R.lid && (cross(R.lidUp, r.pt, r.t) || cross(R.shut, r.pt, r.t))) { kick(A.jy, r.t > 0.5 ? -0.006 : 0.004, 24, 0.5); kick(A.kp, r.t > 0.5 ? -0.9 : 0.6, 20, 0.6); }
  if (!r.empty) return r.t;
  const c0 = seg(r.pt, R.toCharge, R.charge), c1 = seg(r.t, R.toCharge, R.charge);
  if (d.charge === 'bolt' && cross(0.66, c0, c1)) { kick(A.kz, -0.006, 26, 0.6); kick(A.jr, -1.2, 22, 0.5); }
  if (d.charge === 'pump' && cross(0.45, c0, c1)) { kick(A.kz, 0.009, 20, 0.7); kick(A.kp, -1.4, 20, 0.7); }
  if (d.charge === 'pump' && cross(0.92, c0, c1)) { kick(A.kz, -0.008, 22, 0.7); kick(A.kp, 1.0, 22, 0.7); }
  if (d.charge === 'slap' && cross(0.999, c0, c1)) { kick(A.jx, 0.007, 24, 0.5); kick(A.jr, -2.2, 22, 0.5); }
  if (d.charge === 'slide' && cross(0.4, c0, c1)) { kick(A.kz, -0.008, 26, 0.6); kick(A.kp, 1.1, 24, 0.6); }
  return r.t;
}
function stepGadget(dt) {
  const g = A.gd;
  if (!g.on) return -1;
  g.t += dt / g.dur;
  if (g.t >= 1) { g.on = false; return -1; }
  return g.t;
}

/** Nothing is added to the hip pose over the camera picture any more: the blaster is held the same in both worlds
 *  (SPEC 13.19). Kept for tools that read it. */
const AR_HIP = [0, 0, 0];
/** How far a bolt-action's scope picture has made way for the bolt after a shot (SPEC 14.6): 0 no, 1 the blaster shows. */
function boltOut(gun, self) {
  const bo = gun.def.bolt; if (!bo || bo.auto !== 2 || self.zoom > 1.6) return 0;
  const gap = gunAt(gun.w, gun.mk).gap || 1; return smooth(seg(A.boltT, 0.05, 0.18)) * (1 - smooth(seg(A.boltT, gap - 0.24, gap - 0.06)));
}
function poseRig(gun, self, now, gdT) {
  const d = gun.def, dbg = Viewmodel._dbg.pose, B = _t.base, o = M.off;
  if (dbg) { S.rig.position.set(dbg.p[0], dbg.p[1], dbg.p[2]); S.rig.rotation.set(dbg.r[0] * DEG, dbg.r[1] * DEG, dbg.r[2] * DEG); A.ads = A.adsRaw = 0; gun.turn = null; return; }
  // a: how far the sight is raised (the client's own aim time, eased). free: how loosely the blaster is held; at full
  // aim it is 0, so the sight sits on the exact centre of the screen and nothing the hands do moves it.
  const hip = d.hip, rl = A.rl.w8, up = gun.def.swings ? 0 : clamp(self.ads || 0, 0, 1), a = smooth(up) * (1 - rl) * (1 - 0.7 * A.out), free = 1 - a, s = d.sight, soft = A.calm ? 0.4 : 1;
  A.ads = a; A.adsRaw = up * (1 - rl);
  const edge = edgeFor(S.R.viewCam.aspect);
  let px = lerp(hip.p[0] * edge, -s[0], a), py = lerp(hip.p[1], -s[1], a) - Math.sin(a * Math.PI) * 0.010, pz = lerp(hip.p[2], -d.relief - s[2], a);
  let rx = hip.r[0] * free, ry = hip.r[1] * free, rz = hip.r[2] * free - Math.sin(a * Math.PI) * 3.5;
  if (rl > 0.0005 && d.reload) {                                        // reload stance: the cell is turned towards the support hand
    const q = d.reload.pose;
    px = lerp(px, q.p[0] * edge + ASIDE[0], rl); py = lerp(py, q.p[1] - (gun.w === 'trident' ? 0 : ASIDE[1]), rl); pz = lerp(pz, q.p[2], rl);
    rx = lerp(rx, q.r[0], rl); ry = lerp(ry, q.r[1], rl); rz = lerp(rz, q.r[2], rl);
  }
  // a slow idle breath
  const br = free * soft;
  py += (Math.sin(now * 1.7) * 0.0016 + Math.sin(now * 0.93 + 1.3) * 0.0009) * br; rx += Math.sin(now * 1.31 + 0.5) * 0.28 * br; ry += Math.sin(now * 0.83) * 0.22 * br;
  // held feel: the muzzle trails a turn, then settles (stepLook)
  const lx = A.lagX.x * free, ly = A.lagY.x * free;
  ry += lx; rx -= ly; px -= lx * 0.0012; py -= ly * 0.0010;
  const v = heldAim(a, A.lagX.x, A.lagR.x, s, now, A.calm, _t.aim); px += v[0]; py += v[1]; pz += v[2]; rz += v[3];
  if (S.R.isAR) { joltAt(S.R.jolt, now, A.calm, v); rx += v[0]; ry += v[1]; rz += v[2]; }
  // walk bob and strafe lean
  const b = A.bobAmt * free, sb = Math.sin(A.bobT), cb = Math.cos(A.bobT * 2);
  px += sb * 0.0065 * b; py += (cb * 0.0042 - 0.004) * b; rz += sb * 1.1 * b; rx += cb * 0.5 * b; ry += sb * 0.45 * b;
  rz -= A.strafe * 2.4 * free; px -= A.strafe * 0.005 * free; pz += A.fwd * 0.006 * free; py -= Math.abs(A.fwd) * 0.002 * free;
  // recoil (back, climb, a twist) and handling jolts
  pz += A.kz.x; py += A.kz.x * 0.12 + A.kp.x * 0.0006 + A.jy.x; px += A.jx.x; rx += A.kp.x + A.climb; rz += A.kr.x + A.jr.x; ry += A.ky.x;
  const hit = A.shove; px += hit[0]; pz += hit[1]; ry += hit[2]; rz += hit[3];      // knocked by a hit on me
  // the gun sags while the support hand is away throwing
  if (gdT >= 0) { const k = pulse01(gdT, 0, 0.25, 0.6, 1) * A.gd.amp; py -= 0.010 * k; rx -= 2.2 * k; rz -= 3 * k; px += 0.006 * k; }
  // what the hands' work does to it (handmove.js): a reload, the bolt or the pump after a shot; and a fast walk carries it low
  const soft2 = A.calm ? 0.4 : 1, y = A.work, z = _t.body; z.fill(0);
  if (d.cycleBody) keyPose(d.cycleBody, A.boltT, z); else if (d.pump && A.pumpT < 0.5) keyPose(PUMP_BODY, A.pumpT, z);
  const c = A.carry * free * soft2, k = A.press.x * free * soft2; for (let i = 0; i < 6; i++) z[i] = z[i] * free * soft2 + y[i] * soft2 + CARRY[i] * c + PRESS[i] * k;
  px += z[0]; py += z[1]; pz += z[2]; rx += z[3]; ry += z[4]; rz += z[5];
  // lowered when down
  const low = 1 - easeOut(A.raise);
  py -= low * 0.27; px += low * 0.05; pz += low * 0.03; rx -= low * 44; rz += low * 16;
  if (A.stow > 0) { const k = A.stow; px += 0.045 * k; py -= 0.25 * k; pz += 0.05 * k; rx -= 40 * k; ry -= 7 * k; rz += 20 * k; }         // out of the way of a grenade
  // on top: the draw, the look over, the swing (gunmotion.js)
  B[0] = px; B[1] = py; B[2] = pz; B[3] = rx; B[4] = ry; B[5] = rz;
  S.rig.position.set(px + o[0], py + o[1], pz + o[2]); S.rig.rotation.set((rx + o[3]) * DEG, (ry + o[4]) * DEG, (rz + o[5]) * DEG);
  if (Math.abs(o[6] % 360) > 0.01) {                                     // turned in the hand
    const p = d.pivot, m = gun.turn = _t.turn; m.makeRotationX(o[6] * DEG);
    const e = m.elements; e[12] = p[0] - (e[0] * p[0] + e[4] * p[1] + e[8] * p[2]); e[13] = p[1] - (e[1] * p[0] + e[5] * p[1] + e[9] * p[2]); e[14] = p[2] - (e[2] * p[0] + e[6] * p[1] + e[10] * p[2]);
  } else gun.turn = null;
}

/** How the breath, the walk and a turn of the view move what the hands hold when it is no blaster. */
function handFeel(now) {
  const f = _t.feel, b = A.bobAmt, br = A.calm ? 0.4 : 1, sb = Math.sin(A.bobT), cb = Math.cos(A.bobT * 2), low = 1 - easeOut(A.raise);
  f.x = sb * 0.0075 * b - A.strafe * 0.005 - A.lagX.x * 0.0016; f.z = A.fwd * 0.006 + low * 0.03;
  f.y = (Math.sin(now * 1.7) * 0.0026 + Math.sin(now * 0.93 + 1.3) * 0.0013) * br + (cb * 0.0050 - 0.004) * b - A.lagY.x * 0.0014 - low * 0.30;
  f.rx = Math.sin(now * 1.31 + 0.5) * 0.9 * br + cb * 0.8 * b - A.lagY.x; f.ry = Math.sin(now * 0.83) * 0.6 * br + sb * 0.6 * b + A.lagX.x; f.rz = Math.sin(now * 1.7 - 0.6) * 0.5 * br + sb * 1.4 * b - A.strafe * 2.4 + A.lagX.x * 0.5;
  const hit = A.shove; f.x += hit[0]; f.z += hit[1]; f.ry += hit[2]; f.rz += hit[3]; return f;
}
/** Named hand keys, resolved into gun space. 'low', 'wind' and 'throw' live in view space, so they look the same with
 *  every blaster; the rest are places on the blaster, wherever its parts are at the moment. */
function handKey(gun, name, p, q) {
  const h = gun.def.hands, d = gun.def.reload;
  if (name === 'onBolt') { p.copy(h.charge.p); q.copy(h.charge.q); p.z += A.boltX; return; }
  if (name === 'near') { handKey(gun, 'away', p, q); p.lerp(h.cell.p, 0.77); q.slerp(h.cell.q, 0.7); return; }
  if (d && h.cell && (name === 'cell' || name === 'cellOut' || name === 'cellNear')) { p.copy(h.cell.p); q.copy(h.cell.q); if (name !== 'cell') p.addScaledVector(gun.def.out, name === 'cellOut' ? d.pull : 0.035); return; }
  if (name === 'away' && h.away) { p.copy(h.away.p); q.copy(h.away.q); return; }
  if (name === 'lid' && gun.def.lid) {
    const n = gun.parts.cover; n.updateMatrix(); q.copy(h.cell.q);
    p.copy(gun.def.lid.p).applyMatrix4(n.matrix).sub(_t.d.set(PALM[0], PALM[1], PALM[2]).applyQuaternion(q)); return;
  }
  if (name === 'pre' || name === 'post') {
    if (d.charge === 'bolt' && h.charge) { p.copy(h.charge.p); q.copy(h.charge.q); if (name === 'post') p.z += gun.def.bolt.travel; return; }
    if (d.charge === 'slap') { p.copy(h.cell.p); q.copy(h.cell.q); if (name === 'pre') p.addScaledVector(gun.def.out, 0.075); return; }
    if (h.rack) { p.copy(h.rack.p); q.copy(h.rack.q); p.z += A.pumpX; return; }
  }
  p.copy(h.hold.p); q.copy(h.hold.q); p.z += A.pumpX;
  if (name !== 'low' && name !== 'wind' && name !== 'throw') return;
  const k = name === 'low' ? _t.low : name === 'wind' ? _t.wind : _t.throw, amp = name === 'low' ? 1 : A.gd.amp;
  _t.m.copy(S.rig.matrix).invert(); _t.c.copy(k.p).applyMatrix4(_t.m); p.lerp(_t.c, amp);
  if (k.q) q.slerp(_t.q3.copy(S.rig.quaternion).invert().multiply(k.q), amp);
}
/** Where the support hand holds something narrower than the handguard (packed models close the fingers further there). */
const CELL_KEYS = { near: 1, onBolt: 0.9, cell: 1, cellOut: 1, cellNear: 1, away: 1, lid: 0.5, pre: 0.9, post: 0.9 }, PULL_KEYS = { pre: 1, post: 1, onBolt: 1 };
/** Evaluate a hand track at t. Writes position and orientation, returns how open the hand is. */
function track(gun, rows, t, p, q) {
  let i = 0; while (i < rows.length - 2 && t >= rows[i + 1][0]) i++;
  const r = rows[i], n = rows[i + 1]; let f = seg(t, r[0], n[0]);
  f = r[4] === 'slap' ? easeIn(f) : r[4] === 'pull' ? easeOut(seg(f, 0.05, 0.6)) : smooth(f);
  handKey(gun, r[1], p, q); handKey(gun, n[1], _t.b, _t.q2);
  p.lerp(_t.b, f); q.slerp(_t.q2, f);
  const bolt = gun.def.fitPull && gun.def.reload.charge === 'bolt';                   // a pose fitted on the bolt handle itself
  A.onPull = bolt ? lerp(PULL_KEYS[r[1]] || 0, PULL_KEYS[n[1]] || 0, smooth(f)) : 0; A.onCell = lerp(bolt && PULL_KEYS[r[1]] ? 0 : CELL_KEYS[r[1]] || 0, bolt && PULL_KEYS[n[1]] ? 0 : CELL_KEYS[n[1]] || 0, smooth(f));
  const bump = Math.sin(Math.PI * f), held = r[1] === 'cell' || r[1] === 'cellOut' || r[1] === 'away', carry = held && r[2] < 0.35 ? r[2] : 0;
  if (r[3]) { p.x -= r[3] * 0.8 * bump; p.y -= r[3] * 0.55 * bump; p.z += r[3] * 0.2 * bump; }
  return r[4] === 'slap' ? r[2] : Math.max(carry, r[2] * bump);
}
function poseHand(gun, dt, rlT, gdT) {
  const node = gun.parts.handL, T = gun.def.tracks; if (!node) return;
  let open = 0, src = 1; A.onCell = 0; A.onPull = 0;
  if (Viewmodel._dbg.pose) handKey(gun, 'hold', _t.a, _t.q);
  else if (rlT >= 0 && T.full) { open = track(gun, A.rl.track || (A.rl.empty ? T.full : T.part), rlT, _t.a, _t.q); src = 2 + 8 * A.hn; }
  else if (gdT >= 0) { open = Math.max(track(gun, GD_KEYS, gdT, _t.a, _t.q), pulse01(gdT, 0.3, 0.5, 0.7, 0.95) * 0.95); src = 3 + 8 * A.hn; }
  else if (gun.def.cycle && !M.kind && A.boltT < gun.def.cycle[gun.def.cycle.length - 1][0] && gun.def.hands.charge) { open = track(gun, gun.def.cycle, A.boltT, _t.a, _t.q); src = 6; }
  else if (M.kind === 'up' && T.draw) { open = track(gun, T.draw, M.u, _t.a, _t.q); src = 4; }
  else {
    handKey(gun, 'hold', _t.a, _t.q);
    if (M.kind === 'inspect' && gun.def.style.inspect === 'spin' && !A.calm) {              // out of the way while it is spun
      const k = pulse01(M.u, 0.01, 0.09, 0.42, 0.54); handKey(gun, 'low', _t.b, _t.q2); _t.a.lerp(_t.b, k); _t.q.slerp(_t.q2, k); open = 0.7 * k; src = 5;
    }
  }
  if (src !== A.src) {                                                    // sent elsewhere: carry on from where it is
    if (A.src) { A.rp.copy(A.hp).sub(_t.a); A.rq.copy(A.hq).multiply(_t.q2.copy(_t.q).invert()); A.rm = A.hm - open; A.rt = 0; } else A.rt = 9;
    A.src = src; A.rk = A.back ? HAND_SHOT : HAND_GO; A.back = false;
  }
  A.rt += dt; const k = handLeft(A.rt, A.rk);
  A.hp.copy(_t.a).addScaledVector(A.rp, k); A.hq.copy(_t.q); if (k > 0) A.hq.premultiply(_t.q2.set(0, 0, 0, 1).slerp(A.rq, k)); A.hm = clamp(open + A.rm * k, 0, 1);
  node.position.copy(A.hp); node.quaternion.copy(A.hq); gun.look.open.value = A.hm;
  if (gun.look.cellK) { A.cellK += (A.onCell - A.cellK) * (1 - Math.exp(-30 * dt)); gun.look.cellK.value = A.cellK; A.pullK += (A.onPull - A.pullK) * (1 - Math.exp(-30 * dt)); gun.look.pullK.value = A.pullK; }
  if (gun.look.pull) { FINGER.k += (triggerFinger(A.boltT) - FINGER.k) * (1 - Math.exp(-TRIGGER_RATE * dt)); gun.look.pull.value = FINGER.k; }
}
const FINGER = { k: 0 };      // the trigger finger: 0 beside the guard, 1 pulled through
const TAKEN = { x: 0, v: 0 }, LIFE = [0, 0, 0];      // the kick as the arms still hold it; what the elbows do just now
/** The arms: each forearm keeps pointing at an elbow that stays with the body while the hand goes about its work, so no
 *  sleeve swings across the picture with the weapon. At the hip it is exactly as it was made. */
const ELBOW = 0.42, GOES_ALONG = 0.32, WRIST = 62, ARMS = ['armR', 'armL'];
function poseArms(gun, now, dt) {
  critStep(TAKEN, A.kz.x, ARM_KICK, dt); const live = (0.3 + 0.7 * (1 - A.ads)) * (A.calm ? 0.4 : 1);
  for (const name of ARMS) {
    const n = gun.parts[name], a = n && n.userData.arm; if (!a) continue;
    const hand = n.userData.of, h = gun.def.hands;
    if (!a.on || a.aspect !== S.R.viewCam.aspect) {                        // where the elbow is: behind the wrist in the hip pose
      const hip = gun.def.hip, own = name === 'armR' ? h.R : h.hold; a.on = true; a.aspect = S.R.viewCam.aspect;
      _t.e.set(hip.r[0] * DEG, hip.r[1] * DEG, hip.r[2] * DEG, 'YXZ'); _t.q3.setFromEuler(_t.e);
      a.at.copy(own.p).applyQuaternion(_t.q3); a.at.x += hip.p[0] * edgeFor(a.aspect); a.at.y += hip.p[1]; a.at.z += hip.p[2];
      a.elbow.fromArray(a.fore).applyQuaternion(own.q).applyQuaternion(_t.q3).multiplyScalar(ELBOW).add(a.at);
    }
    if (Viewmodel._dbg.pose) { n.quaternion.set(0, 0, 0, 1); continue; }
    _t.a.copy(hand.position).applyMatrix4(S.rig.matrix);                                      // the wrist, seen from the eye
    armLife(LIFE, name === 'armR' ? 1 : -1, now, A.bobT, A.bobAmt, A.lagX.x, A.lagY.x, TAKEN.x, live);
    _t.b.copy(_t.a).sub(a.at).multiplyScalar(GOES_ALONG).add(a.elbow).sub(_t.a); const wk = name === 'armL' ? Math.max(A.rl.w8, M.kind === 'up' ? pulse01(M.u, 0.3, 0.6, 0.8, 1) : 0) : 0; _t.b.x += LIFE[0] + ASIDE[2] * wk; _t.b.y += LIFE[1] + ASIDE[3] * wk; _t.b.z += LIFE[2]; _t.b.normalize();   // from it to the elbow
    _t.b.applyQuaternion(_t.q3.copy(S.rig.quaternion).multiply(hand.quaternion).invert());
    bendArm(a.fore, _t.b.toArray(_t.want), WRIST, _t.bend); n.quaternion.fromArray(_t.bend);
  }
}
function poseParts(gun, self, rlT) {
  const d = gun.def, R = d.rl, ch = d.reload && d.reload.charge, c = rlT >= 0 && A.rl.empty ? seg(rlT, R.toCharge, R.charge) : -1, P = gun.parts, act = A.act;
  // pump: racks after each shot, at the end of an empty reload, and when drawn
  A.pumpX = 0;
  if (d.pump) {
    const t = A.pumpT; let pump = t < 0.14 ? easeOut(t / 0.11) : 1 - smooth(seg(t, 0.14, 0.27));
    if (c >= 0 && ch === 'pump') pump = pumpRack(c);
    if (act >= 0 && M.style === 'rack') pump = pumpRack(act);
    A.pumpX = pump * d.pump.travel; if (P.pump) P.pump.position.z = A.pumpX;
  }
  // bolt, charging handle or slide: snaps back and forth on every shot, and is hauled back by hand after an empty reload
  A.boltX = 0;
  if (d.bolt && P.bolt) {
    const bo = d.bolt, bt = A.boltT - (bo.delay || 0), up = bo.rise || 0.025, dry = ch === 'slide' && self.ammo && (self.ammo[gun.w] | 0) <= 0;
    let x = bo.auto && bt >= 0 ? (bt < up ? easeOut(bt / up) : dry ? 1 : 1 - smooth(sat((bt - up) / (bo.slow || 0.05)))) * (bo.auto === 1 && !dry ? 0.7 : 1) : 0;
    if (c >= 0 && ch === 'bolt') x = boltPull(c);
    if (act >= 0 && ch === 'bolt') x = boltPull(act);
    if (rlT >= 0 && ch === 'slide') x = A.rl.empty ? 1 - easeIn(seg(c, 0.36, 0.44)) : 0;      // locked back on an empty cell, let go once the fresh one is in
    A.boltX = x * bo.travel; P.bolt.position.z = A.boltX;
  }
  for (let i = 0; i < d.moving.length; i++) {
    const m = d.moving[i], n = P[m.group]; let k = 0;
    if (m.when === 'reload') { if (rlT >= 0) k = R.lid ? smooth(seg(rlT, R.lid, R.lidUp)) * (1 - easeIn(seg(rlT, R.lidDown, R.shut))) : smooth(seg(rlT, 0.02, 0.10)) * (1 - smooth(seg(rlT, R.seat + 0.02, R.seat + 0.09))); }
    else if (m.when === 'draw') k = M.kind === 'up' ? 1 - smooth(seg(M.u, 0.34, 0.68)) : M.kind === 'down' ? smooth(M.u) : 0;
    else if (m.when === 'fire') k = A.boltT < 0.02 ? sat(A.boltT / 0.02) : 1 - smooth(seg(A.boltT, 0.02, 0.10));
    n.quaternion.setFromAxisAngle(m.axis, m.when === 'spin' ? A.spin : m.open * k); n.position.copy(m.at).applyQuaternion(n.quaternion).negate().add(m.at);
  }
}
/** The old magazine tau seconds after it came out of the weapon. */
function loose(cell, d, tau) { cell.position.copy(d.out).multiplyScalar(d.reload.pull + 0.7 * tau).addScaledVector(A.rl.g, 4.9 * tau * tau); cell.rotation.set(tau * 5.5, 0, tau * 2.2); }
/** Energy cell: seated, in the hand, or falling away. Runs after the hand is posed so it never trails it. */
function poseCell(gun, rlT) {
  const d = gun.def, cell = gun.parts.cell; if (!cell || !d.reload || !d.hands.cell) return;
  const st = rlT < 0 ? 'seated' : A.rl.seats ? shellCell(rlT, A.rl.seats) : reloadCell(rlT, d.rl);
  if (st === 'old in hand' || st === 'new in hand') {
    cell.quaternion.copy(A.hq).multiply(_t.q2.copy(d.hands.cell.q).invert());
    cell.position.copy(d.hands.cell.p).applyQuaternion(cell.quaternion).negate().add(A.hp);
    cell.visible = true;
  } else if (st === 'falling' || st === 'fetching') {
    const tau = (rlT - d.rl.pull) * A.rl.dur; loose(cell, d, tau); cell.visible = tau < 0.5 && !A.rl.fell;
  } else { if (!d.moving.some((m) => m.group === 'cell')) { cell.position.set(0, 0, 0); cell.quaternion.set(0, 0, 0, 1); } cell.visible = true; }
}
function drawGlow(gun, self, now, rlT) {
  const L = gun.look, cells = L.gauge.value.x, mag = gunAt(gun.w, gun.mk).mag, ammo = self.ammo ? (self.ammo[gun.w] | 0) : 0, frac = mag > 0 ? clamp(ammo / mag, 0, 1) : 1, tint = L.tint, R = gun.def.rl;
  let lit = Math.ceil(frac * cells - 1e-6), all = -1, level = 0.5 + 0.5 * frac, lamp = 0.2 + 0.8 * frac;
  const empty = mag > 0 && ammo <= 0;
  if (rlT >= 0) { lit = rlT < R.seat ? 0 : Math.ceil(cells * smooth(seg(rlT, R.seat, 0.96))); level = rlT < R.seat ? 0.5 : 1; lamp = rlT < R.back ? 0.06 : 1; }
  else if (empty) { const on = Math.sin(now * 15) > 0; lit = 0; all = on ? 0.7 : 0.04; level = 1; lamp = on ? 0.5 : 0.04; }       // the whole strip flashes
  const low = frac <= 0.25 && rlT < 0 ? 0.72 + 0.28 * Math.sin(now * 9) : 0.92 + 0.08 * Math.sin(now * 2.6), k = level * low + A.strip * 0.6, h = Math.pow(A.heat, 1.5), sh = L.shine.value;
  L.gauge.value.y = lit; L.gauge.value.z = all;
  L.glow.value.copy(tint).multiplyScalar(k); L.lamp.value.copy(tint).multiplyScalar(lamp * (0.9 + 0.1 * Math.sin(now * 2.6)));
  sh[LIGHT.halo].copy(tint).multiplyScalar(0.34 * k * (lit > 0 || empty ? 0.35 + 0.65 * lit / cells : 0.1));
  sh[LIGHT.heat].setRGB(1.7 * h, 0.42 * h * (0.5 + 0.5 * A.heat), 0.06 * h);
  // the aim mark: faint in its window at the hip, bright once the eye is behind it
  const aim = aimOf(gun.w);
  if (aim) { const on = smooth(seg(A.ads, 0.55, 0.95)); sh[LIGHT.aim].copy(tint).lerp(WHITE, aimWhite(WEAPONS[gun.w].sight, on)).multiplyScalar(lerp(aim[2], 1.25, on)); L.aim.value = A.ads > 0.9 ? 1 : 0; gun.parts.aim.visible = on > 0.01 || aim[2] > 0; }
}
/** For tests: how the gas really lies in the view, from the matrices it is drawn with. gap: the slope between its edge and the dot or
 *  the middle of somebody at nine metres (below 0: it touches); width: of the cloud, as a slope; ahead: how
 *  far its middle lies in front of the muzzle on the glass, along the barrel (below 0: on the stock side). */
function gasSeen(g) {
  const n = g.parts.flash, G = g.def.gas; if (!n || !n.visible || !G) return null;
  n.updateWorldMatrix(true, false); const m = _t.m.multiplyMatrices(S.R.viewCam.matrixWorldInverse, n.matrixWorld), v = new THREE.Vector3(), k = v.setFromMatrixColumn(m, 0).length(), r3 = (x) => Math.round(x * 1000) / 1000;
  let gap = 9; const core = g.look.gas.value[3].z > 0.5;
  for (const [z, r] of core ? [[-G.reach, 0.383 * G.ball]] : [[-0.3 * G.reach, 0.58 * G.ball], [-G.reach, 0.383 * G.ball], [0.004, G.side]]) { v.set(0, 0, z).applyMatrix4(m); gap = Math.min(gap, gapOf(v.x, v.y, -v.z, r * k)); }
  const c = new THREE.Vector3(0, 0, -0.3 * G.reach).applyMatrix4(m), [mx, my, mz] = g.def.muzzle, onGlass = (dz) => { const q = new THREE.Vector3(mx, my, mz + dz); return n.parent.localToWorld(q).applyMatrix4(S.R.viewCam.matrixWorldInverse); };
  const p = onGlass(0), q = onGlass(-0.05), fx = q.x / -q.z - p.x / -p.z, fy = q.y / -q.z - p.y / -p.z, ahead = ((c.x / -c.z - p.x / -p.z) * fx + (c.y / -c.z - p.y / -p.z) * fy) / (Math.hypot(fx, fy) || 1);
  return { gap: r3(gap), width: r3(G.ball * k / -c.z), ahead: r3(ahead), muzzle: [r3(p.x), r3(p.y), r3(-p.z)], size: r3(k) };
}
function drawFlash(gun, dt, now, room) {
  const F = flashNow(A, A.ads, A.calm, room, gun.def.gas ? gun.def.gas.hip : 1), node = gun.parts.flash, L = gun.look, quiet = gun.def.style.muzzle === 'quiet';
  if (node) {
    node.visible = F.on && S.fade > 0.5;
    if (node.visible) {                                                   // torn gas, another cloud every shot (muzzle.js)
      const m = gun.def.muzzle, G = gun.def.gas, long = A.flashLong * (F.core ? 0.2 : 1), hip = 1 - A.ads; let z = A.flashSize * F.size;
      node.parent.updateWorldMatrix(true, false); _t.m.multiplyMatrices(S.R.viewCam.matrixWorldInverse, node.parent.matrixWorld);
      const at = _t.a.set(m[0], m[1], m[2]).applyMatrix4(_t.m), e = _t.m.elements;
      A.gasFit = Math.min(A.gasFit, fitGas(at.x, at.y, -at.z, -e[8] / e[10], -e[9] / e[10], G, F.core ? z / CALM : z, A.flashLong)); z *= 1 + (A.gasFit - 1) * hip;      // clear of the dot at the hip; what is left on the next frame does not grow again
      node.position.set(m[0], m[1] - F.drop, m[2]);
      node.rotation.z = Math.sin(A.flashRoll) * (G.side ? 0.12 : 0.6); node.scale.set(z, z, z * long);
      setGas(L.gas.value, L.shine.value, A, F, S.beam === 'stock' ? null : S.beamCol);
    }
  }
  // the flash lights the blaster and the gloves: full on the frame of the shot whatever the frame rate, gone with it
  S.flashDiv = Math.max(0.3, room);
  S.light.intensity = F.glare * (gun.def.feel.light || 2.4) * (quiet ? 0.18 : gun.model.real ? 2 : 1) * S.fade / S.flashDiv;
  A.flash -= dt; stepGlare(A, dt);
  // firing leaves a thin wisp at the muzzle for a moment
  const thread = S.R.quality > 0 && S.fade > 0.5 && now >= A.wispAt ? threadOf(A.heat, quiet, now - A.shotAt, gunAt(gun.w, gun.mk).gap || 0.2, A.adsRaw) : 0;        // adsRaw: still aiming while a bolt is worked
  if (thread > 0) {
    const F = S.ctx.mods && S.ctx.mods.Fx; A.wispAt = now + (S.R.quality > 1 ? 0.03 : 0.05);      // narrow pieces that overlap: a thread
    if (F && F.wisp) { portWorld(gun.def.muzzle, _t.port); F.wisp(_t.port.x, _t.port.y, _t.port.z, thread); }
  }
}

/** World position that lands on the same pixel as point `pt` of the shown blaster. viewCam and the main camera share
 *  the eye but not the field of view, so the sideways offsets are rescaled by the ratio of the two projections. */
function portWorld(pt, out) {
  const R = S.R, cam = R.camera, gun = S.cur;
  out.set(pt[0], pt[1], pt[2]); if (gun.turn) out.applyMatrix4(gun.turn);
  out.applyMatrix4(gun.group.matrixWorld).applyMatrix4(R.viewCam.matrixWorldInverse);
  const pv = R.viewCam.projectionMatrix.elements, pm = cam.projectionMatrix.elements;
  out.x *= pv[0] / pm[0]; out.y *= pv[5] / pm[5];
  if (out.z > -0.12) out.z = -0.12;
  return out.applyMatrix4(cam.matrixWorld);
}
function muzzleWorld(out) { return S.ok && S.cur ? portWorld(S.cur.def.muzzle, out) : out.set(0.12, -0.1, -0.6).applyMatrix4(S.R.camera.matrixWorld); }

export const Viewmodel = {
  /** Test and demo hooks: a fixed rig pose, model facts, a row of finishes. Not used by the game. */
  _dbg: {
    pose: null,
    arHip: AR_HIP,
    get holdArm() { return KIT_DBG.holdArm; }, set holdArm(v) { KIT_DBG.holdArm = v; },      // staging trials: another bend for the support arm
    keep: [],                                     // packs a tool wants to stay whatever is carried
    get calm() { return Calm.force; }, set calm(v) { Calm.force = v; },      // true or false overrides the system's reduced-motion setting, for the effects too
    feel: (w) => FEEL[w],
    room: () => S.room.slice(),
    /** What the viewmodel itself does with the room's light, each as a multiple of neutral: its shader's multiplier
     *  per channel, the strength of what the blaster and the scope glass mirror, and the strength of the shot flash. */
    lit: () => (S.cur ? { shader: S.roomU.value.toArray(), ...lookLevels(S.cur.look), flash: 1 / S.flashDiv } : null),
    /** Blasters whose geometry is held now, and those already sent to the graphics chip. */
    held: () => ({ built: Object.keys(S.guns), ready: Object.keys(S.warmed), waiting: S.queue.slice(), packs: packsHeld(), real: Object.keys(S.guns).filter((w) => S.guns[w].model.real) }),
    info(w) {
      const g = ensureGun(w), mv = new THREE.Vector3(), m = g.def.muzzle; S.root.updateMatrixWorld(true);
      if (S.cur) mv.fromArray(S.cur.def.muzzle).applyMatrix4(S.cur.group.matrixWorld).applyMatrix4(S.R.viewCam.matrixWorldInverse);
      return { muzzle: m, muzzleView: mv.toArray(), tris: g.model.tris, parts: { ...g.model.parts }, meshes: Object.keys(g.model.geo).filter((n) => n !== 'decalM').length, groups: g.model.names.slice(), style: { ...g.def.style }, real: !!g.model.real, buildMs: Math.round(g.model.ms), visible: !!(S.root && S.root.visible && g.group.visible) };
    },
    /** Where the shown blaster and both hands are on screen, and what the animation is doing: for tests and tools.
     *  Points are [x, y, depth]: x and y in screen units (-1..1, y up), depth in metres in front of the eye. */
    probe() {
      const g = S.cur; if (!S.ok || !g) return null;
      S.root.updateMatrixWorld(true);
      const cam = S.R.viewCam, v = new THREE.Vector3(), d = g.def, P = g.parts, r3 = (n) => Math.round(n * 1000) / 1000, arms = d.arms || {};
      const at = (node, pt) => { v.set(pt[0], pt[1], pt[2]).applyMatrix4(node.matrixWorld).applyMatrix4(cam.matrixWorldInverse); const z = -v.z; v.applyMatrix4(cam.projectionMatrix); return [r3(v.x), r3(v.y), r3(z)]; };
      const bent = (pt, n) => (n ? _t.a.fromArray(pt).applyQuaternion(n.quaternion).toArray() : pt);      // the forearm where the wrist leaves it
      const hand = (node, arm, n) => (node && arm ? { palm: at(node, PALM), back: at(node, [0, 0.05, 0.016]), wrist: at(node, [0, 0, 0]), arm: at(node, bent(arm.fore, n)), end: at(node, bent(arm.end, n)), shown: node.visible } : null);
      const rot = S.rig.rotation, c = g.look.glow.value;
      return {
        w: g.w, visible: !!(S.root.visible && g.group.visible), fade: S.fade,
        rig: { p: S.rig.position.toArray().map(r3), r: [rot.x / DEG, rot.y / DEG, rot.z / DEG].map(r3) },
        muzzle: at(g.group, d.muzzle), sight: at(g.group, d.sight), grip: at(g.group, [0, -0.07, 0.03]),
        handL: hand(P.handL, arms.L, P.armL), handR: hand(P.handR, arms.R, P.armR),
        cell: P.cell ? { p: P.cell.position.toArray().map(r3), seated: P.cell.position.lengthSq() < 1e-10 && P.cell.visible, visible: P.cell.visible, at: at(P.cell, (d.hands && d.hands.cellAt) || [0, 0, 0]) } : null,
        bolt: r3(A.boltX), pump: r3(A.pumpX), reload: { on: A.rl.on, t: r3(A.rl.t), dur: A.rl.dur, empty: A.rl.empty },
        flash: !!(P.flash && P.flash.visible), star: A.gasA, real: !!g.model.real, gas: gasSeen(g), light: r3(S.light.intensity), lightAt: at(S.rig, S.light.position.toArray()),
        glow: r3(c.r + c.g + c.b), heat: r3(g.look.shine.value[LIGHT.heat].r), ads: r3(A.ads), morph: r3(A.hm),
        kick: { rise: r3(A.kp.x + A.climb), back: Math.round(A.kz.x * 1e5) / 1e5 }, lag: { yaw: r3(A.lagX.x), pitch: r3(A.lagY.x) }, calm: A.calm,
        move: { kind: M.kind, style: M.kind === 'inspect' ? d.style.inspect : d.style.draw, u: r3(M.u), t: r3(M.t), dur: r3(M.dur), off: Array.from(M.off, r3) }, hands: handProbe(), stow: r3(A.stow), away: P.handL && d.hands.hold ? r3(Math.hypot(A.hp.x - d.hands.hold.p.x, A.hp.y - d.hands.hold.p.y, A.hp.z - d.hands.hold.p.z - A.pumpX)) : 0, late: r3(A.rp.length() * handLeft(A.rt, A.rk)), bolt2: !!d.cycle, trail: S.trail.visible, swings: A.swing.n,
        open: d.moving.map((m) => r3(2 * Math.acos(Math.min(1, Math.abs(P[m.group].quaternion.w))) / DEG)),
      };
    },
    lineup(w, skinIds, place, mks) {
      if (S.lineup) S.root.remove(S.lineup);
      S.lineup = new THREE.Group(); S.root.add(S.lineup);
      skinIds.forEach((id, i) => { const g = Viewmodel.preview(w, id, false, mks && mks[i]); place(g, i); S.lineup.add(g); });
    },
  },

  /** A static copy of blaster `w` in finish `skinId` (rest pose, own materials, no hands unless asked) for tools.
   *  mk (2 or 3) adds the upgrade plate of that mark. Returns a THREE.Group in gun space (metres, muzzle along -z, origin on the bore above the trigger) or null
   *  without WebGL. */
  preview(w, skinId, withHands, mk) {
    if (!S.ok || !BUILDERS[w]) return null;
    const gun = display(w, skinId || 'stock', mk);
    if (withHands) for (const n of ['handL', 'handR']) if (gun.parts[n]) gun.parts[n].visible = true;
    return gun.group;
  },
  /** A picture of blaster `id` in finish `skinId` for the menus: calls back with a canvas (side-on, muzzle to the left,
   *  clear background; the same canvas for the same picture, so copy it with drawImage), or null without 3D. One is made
   *  every few frames and none while a match is being played: the call waits. o: { w, h, mk, view: 'stage' (the home screen) }. */
  picture(id, skinId, cb, o = {}) {
    if (typeof cb !== 'function') return;
    if (!S.ok || !BUILDERS[id]) { cb(null); return; }
    const w = Math.max(8, Math.min(1024, Math.round(o.w || 320))), h = Math.max(8, Math.min(512, Math.round(o.h || 140))), skin = skinId || 'stock', stage = o.view === 'stage', key = [id, skin, w, h, o.mk || 1, stage ? 's' : ''].join('|'), P = S.pics;
    if (P.done.has(key)) { cb(P.done.get(key)); return; }
    const job = P.jobs.find((j) => j.key === key); if (job) job.cbs.push(cb); else P.jobs.push({ key, id, skin, w, h, mk: o.mk, stage, cbs: [cb] });
  },
  /** Is `id` drawn without fetching anything first? */
  here: (id) => !PACKED[id] || realReady(id) || packState(id) === 'gone',
  /** The shop closed: forget the pictures and what was still to be made. Whoever shows one has drawn a copy. */
  dropPictures() {
    const P = S.pics; P.jobs.length = 0;
    for (const cv of P.done.values()) { cv.width = 0; cv.height = 0; }
    P.done.clear(); P.last = ''; if (P.rt) { P.rt.dispose(); P.rt = null; }
    if (S.ok) freePacks();
  },
  /** For tools (tools/gunicons.cjs): the shape of blaster `id` side-on, muzzle to the left, black on a clear w x h canvas. */
  side(id, w = 640, h = 280) {
    if (!S.ok || !BUILDERS[id]) return null;
    const gun = display(id, 'stock', 1), cv = shoot(gun, w, h, true); freeDisplay(gun);
    return cv;
  },

  /** Nothing in the hands but the weapon at rest: they can look it over (client.js asks before it says so to the picture and the sound). */
  handsFree,
  /** Where a grenade leaves my hand, as a point in the world ([x, y, z] into out) and how it is tilted there (a quaternion into turn); false when no hand is throwing one. Asked
   *  by the Client before the frame's camera is set, so that is done first: a phone being turned is a hand being turned. */
  thrownFrom(out, turn) {
    if (!S.ok) return false;
    const E = S.ctx.mods && S.ctx.mods.Engine; if (E && E.updateCamera) E.updateCamera(0, S.G.now);
    return handPoint(S.R, S.lefty, out, turn);
  },

  init(ctx, R) {
    S.ctx = ctx; S.R = R; S.G = ctx.G;
    if (!R || !R.viewScene || !R.renderer || typeof THREE === 'undefined') return;
    const v = () => new THREE.Vector3(), q = () => new THREE.Quaternion();
    A.rng = makeRng(20260); A.hp = v(); A.hq = q(); A.rp = v(); A.rq = q(); A.rl.g = new THREE.Vector3(0, -1, 0); A.act = -1; A.hn = 0; A.out = 0; _m[0] = new THREE.Matrix4(); _m[1] = new THREE.Matrix4(); A.work = new Float64Array(CH);
    _t.aim = [0, 0, 0, 0]; _t.feel = { x: 0, y: 0, z: 0, rx: 0, ry: 0, rz: 0 };
    Object.assign(_t, { a: v(), b: v(), c: v(), d: v(), port: v(), wasP: v(), wasQ: q(), one: new THREE.Vector3(1, 1, 1), q: q(), q2: q(), q3: q(), m: new THREE.Matrix4(), turn: new THREE.Matrix4(), pose: new THREE.Matrix4(), e: new THREE.Euler(), base: new Float64Array(6), key: new Float64Array(CH), root: [0, 0, 0], body: new Float64Array(CH), want: [0, 0, 0], bend: [0, 0, 0, 1], spent: [0, 0, 0], barrel: [0, 0, 0] });
    _t.low = { p: new THREE.Vector3(-0.09, -0.40, -0.26), q: null };
    _t.wind = { p: new THREE.Vector3(-0.07, -0.25, -0.20), q: handQuat([0.25, 0.75, -0.6], [-0.6, 0.45, 0.65]) };
    _t.throw = { p: new THREE.Vector3(-0.115, -0.085, -0.43), q: handQuat([0.1, 0.35, -0.93], [-0.5, 0.8, 0.3]) };
    const caps = R.renderer.capabilities, aniso = Math.min(4, caps.getMaxAnisotropy ? caps.getMaxAnisotropy() : 1);
    WHITE = new THREE.Color(1, 1, 1); FLAME = new THREE.Color(1.0, 0.74, 0.44); S.beamCol = new THREE.Color(1, 1, 1);
    S.tex = makeTextures(aniso);
    beamColours();
    S.roomU = { value: new THREE.Vector3(1, 1, 1) }; S.roomOne = { value: new THREE.Vector3(1, 1, 1) }; _t.room = [1, 1, 1];
    PLACE.rot.value = new THREE.Matrix3(); PLACE.tint.value = new THREE.Color(1, 1, 1);
    S.skin = skinUniforms((S.G.profile && S.G.profile.skin) || 'stock');
    S.plain = skinUniforms('stock');
    S.env = R.env;
    S.root = new THREE.Group(); S.root.name = 'vm-root'; S.root.visible = false;
    S.rig = new THREE.Group(); S.rig.name = 'vm-rig'; S.rig.rotation.order = 'YXZ';
    S.light = new THREE.PointLight(0xffffff, 0, 2.0, 2);
    S.trail = makeTrail(); if (R.scene) S.cases = makeCases({ scene: R.scene, env: () => R.env, real: realRoom });
    S.rig.add(S.light); S.root.add(S.rig); S.root.add(S.trail); initHands({ assemble: (m, look) => { const g = assemble(m, look); setSide(g); return g; }, look: lookFor, draw: drawOnce, free: (g) => freeModel(g.model) }, S.root); R.viewScene.add(S.root);
    packAniso(aniso); packSide(R.quality === 0 || (navigator.deviceMemory && navigator.deviceMemory <= 2) ? 512 : 1024); packsReady(() => { S.arrived = true; });
    if (R.renderer.domElement && R.renderer.domElement.addEventListener) R.renderer.domElement.addEventListener('webglcontextrestored', () => { forgetRoom(); repaintPacks(); });
    listen(ctx.bus);
    queueLoadout();
    R.muzzle = muzzleWorld;
    S.ok = true;
  },

  update(dt, now) {
    if (!S.ok) return;
    dt = clamp(dt || 0.016, 0.001, LONGEST);
    VM_TIME.value = (now || 0) % 3600;
    if (S.lineup && !this._dbg.pose) { S.root.remove(S.lineup); S.lineup = null; }
    if (!S.lit) ensureLights();
    A.calm = calmer();
    if (S.cases) { S.cases.step(dt, S.R.camera); if (S.G.phase === 'home' || S.G.phase === 'lobby') S.cases.clear(); }
    if (!syncScene(dt, now)) return;
    const gun = S.cur, self = S.G.self, room = stepRoom(dt), W = WEAPONS[gun.w]; if (S.cases) S.cases.light(envFor(true, false), 1);
    if (M.kind === 'inspect' && ((self.ads || 0) > 0.02 || self.alive === false)) stopMotion(M);
    if (gun.def.swings) heldHeavy(now, self);
    if (M.kind !== 'swing') A.swing.on = false;
    stepLook(dt, self); stepMove(dt, self); stepRecoil(dt, now, gun, self);
    A.out = W.scope ? boltOut(gun, self) : 0;
    const rlT = stepReload(dt, now, gun, self), gdT = stepGadget(dt), away = stepHands(dt, self.prime, handFeel(now), A.calm, this._dbg.built); if (armed()) A.stow = away;
    poseRig(gun, self, now, gdT);
    S.rig.updateMatrix();
    poseParts(gun, self, rlT); poseHand(gun, dt, rlT, gdT); poseArms(gun, now, dt); poseCell(gun, rlT); letFall(gun, rlT);
    const seen = W.scope ? 1 - smooth(seg(A.adsRaw, 0.85, 0.97)) * (1 - A.out) : 1;
    setFade(seen); gun.group.visible = seen > 0.02 && A.stow < 0.999;
    S.root.updateMatrixWorld(true);
    drawGlow(gun, self, now, rlT); drawFlash(gun, dt, now, room); stepTrail(gun, _t.base);
  },
};
