// Prism Tag v2 — sound engine (SPEC 6.14).
// Every id is synthesized from layered oscillators and noise by builder functions that only need a BaseAudioContext,
// so the same code feeds the live mix, the startup bake (one offline render sliced into a sample bank) and the
// measurement lab. Recorded takes from window.PT_AUDIO replace the synth per id. Nothing here touches the DOM or an
// AudioContext before unlock(); until then, without WebAudio, and under Node every call is a no-op.
// The sounds of the game are recordings in sfx-pack.js (window.PT_SFX, made by tools/sfx). They are decoded one by one
// after the first gesture; until a take is there, and wherever the pack is missing, the synth of the same id plays: noise,
// knocks and struck metal, no zap and no beam. What belongs together, and whose turn it is, is in takes.js; how the place
// answers and what a wall takes away is in place.js.
import { G } from '../core/state.js';
import { bus } from '../core/bus.js';
import { DEFAULT_CFG } from '../core/store.js';
import { RULES, WEAPONS, GADGETS, MODES, LINES, EYE, spaceOf } from '../core/const.js';
import { los } from '../core/arena.js';
import { GUNS, EXTRA, INSTEAD, reloadPlan, drawPlan, inspectPlan, lastRound, ground, stepOn, shedId, wallId, midId, farId, layers, nextTake, rateOf, RATES, decodeOrder } from './takes.js';
import { PLACES, placeOf, makeGauge, gaugeStep, measured, shade, muffle } from './place.js';
import { clamp, lerp, DEG, dist2, bearing, angDiff, makeRng } from '../core/util.js';
import { Where, SEEN } from '../client/whereis.js';

const MAX_VOICES = 20, STRIPS = 24;          // audible voices; the spare strips cover the fade of stolen ones
const LOOKAHEAD = 0.4;                       // seconds of music scheduled ahead of the audio clock
const REF = 9, HEAR = 85;                    // metres: half-volume distance, and where world sounds are dropped
const SOUND_SPEED = 343, MAX_LAG = 0.18;     // distant events arrive late, like the real thing
const VERB = 2;                              // return level of the place's answer: at a send of 0.12 a shot in a room comes back some 9 dB under itself
const COMP_LAG = 0.006, COMP_GAIN = 1.646;   // the limiter's look-ahead, and its make-up gain below threshold (measured)
const WARM = 0.16;                           // seconds a new limiter needs before its gain is usable
const CLIP_KNEE = 0.7, CLIP_TOP = (1 + CLIP_KNEE) / 2;   // soft clipper after the limiter: where it bends, and its ceiling
const VOICE_RMS = 0.14, MUSIC_RMS = 0.16;    // loudness targets for recorded voice and music takes (music then meets its slider)
const HP_LOW = 30, STRIDE = 1.5, STEP_HEAR = 18, WHIZ_R = 1.8, SNAP_R = 4.5, RING = 0.05;
const GEAR_HEAR = 14, UNSEEN = 40;           // metres and degrees off my view from which a bot's gear is heard
const BLAST_R = 4.5;                         // a blast closer than this (metres) leaves the ears ringing for a moment
const STING = 0.45;                          // the verdict fanfare and its announcer line follow the end horn by this
const RISE = 1.26;                           // pitch step of a two-note chirp (a major third)
const EARLY_MAX = 3;                         // sounds that may be scheduled while a woken context is not running yet
const EARS = 8, EAR_GAIN = 1.25;             // strips that can place a sound around the head, and what the panner takes away (measured)
const BOOT_TRIES = 3, BOOT_GAP = 3000;       // a context that cannot be created is tried again on later gestures (ms apart)
const NONE = Object.freeze({}), NOTHING = Object.freeze([]);
const NOTE = (midi) => 440 * Math.pow(2, (midi - 69) / 12);

// ---------- shared material (context independent) ----------
const sharedBySr = new Map();
/** Noise beds and shaper curves (and the yard impulse response, once a reverb asks for it): built once per sample
 *  rate, usable in any context. */
function shared(ac) {
  const sr = ac.sampleRate; let s = sharedBySr.get(sr);
  if (!s) { s = { noise: whiteNoise(ac), crackle: crackleNoise(ac), ir: {}, sat: satCurve(), clip: clipCurve() }; sharedBySr.set(sr, s); }
  return s;
}
function whiteNoise(ac) {
  const sr = ac.sampleRate, buf = ac.createBuffer(1, Math.round(sr * 2), sr), d = buf.getChannelData(0), rnd = makeRng(4242);
  for (let i = 0; i < d.length; i++) d[i] = rnd() * 2 - 1;
  return buf;
}
/** Sparse random ticks with tiny decays: debris, sparks and glass when filtered and shaped. */
function crackleNoise(ac) {
  const sr = ac.sampleRate, buf = ac.createBuffer(1, Math.round(sr * 2), sr), d = buf.getChannelData(0), rnd = makeRng(977);
  for (let i = 0; i < d.length;) {
    i += Math.floor((0.004 + rnd() * rnd() * 0.07) * sr);
    const amp = (0.25 + 0.75 * rnd()) * (rnd() < 0.5 ? -1 : 1), tau = (0.0003 + rnd() * 0.0016) * sr;
    for (let j = 0; j < tau * 5 && i + j < d.length; j++) d[i + j] += amp * (rnd() * 2 - 1) * Math.exp(-j / tau);
  }
  return buf;
}
/** The answer of a place (place.js): the echoes of its walls one by one, then a tail that darkens as it decays. Left and
 *  right get their own noise and their own share of every echo, so that it stands around the head and not in it. Of one
 *  energy whatever its length: the browser's own levelling gives a small hard room less than an open field. How loud it
 *  answers is said by `wet` alone. */
function placeIR(ac, P) {
  const sr = ac.sampleRate, n = Math.round(sr * P.n), buf = ac.createBuffer(2, n, sr), rnd = makeRng(1701);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c); let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, x = (rnd() * 2 - 1) * Math.exp(-t / P.tau) * Math.min(1, t / P.rise);
      lp += (0.05 + 0.55 * Math.exp(-t / (P.tau * 1.5))) * (x - lp); d[i] = lp * P.level;
    }
    for (const [t, v] of P.echoes) {                       // a wall gives back a short, slightly smeared blow; from far off a duller one
      const at = Math.round(sr * t * (1 + 0.012 * (c ? 1 : -1) * rnd())), amp = v * (0.75 + 0.5 * rnd()) * (rnd() < 0.5 ? -1 : 1), soft = 1 / (1 + t * 9); let y = 0;
      for (let j = 0; j < 160 && at + j < n; j++) { y += soft * ((rnd() * 2 - 1) - y); d[at + j] += amp * y / Math.sqrt(soft) * Math.exp(-j / 30); }
    }
    let e = 0; for (let i = 0; i < n; i++) e += d[i] * d[i];
    const g = e > 0 ? 1 / Math.sqrt(e) : 0; for (let i = 0; i < n; i++) d[i] *= g;
  }
  return buf;
}
function satCurve() {
  const n = 1025, c = new Float32Array(n), norm = Math.tanh(3);
  for (let i = 0; i < n; i++) c[i] = Math.tanh(3 * (i / (n - 1) * 2 - 1)) / norm;
  return c;
}
/** Output safety: linear to CLIP_KNEE, then a parabola that is flat when the input reaches full scale (a shaper
 *  clamps anything beyond), so the mix never exceeds CLIP_TOP and the curve has no corner. */
function clipCurve() {
  const n = 2049, c = new Float32Array(n), span = 1 - CLIP_KNEE;
  for (let i = 0; i < n; i++) {
    const x = i / (n - 1) * 2 - 1, a = Math.abs(x), u = (a - CLIP_KNEE) / span, y = a <= CLIP_KNEE ? a : CLIP_KNEE + span * (u - u * u / 2);
    c[i] = x < 0 ? -y : y;
  }
  return c;
}

// ---------- synthesis kit: layers that work on any BaseAudioContext ----------
/** k.rate scales every pitch of the sound being built; k.src collects its sources so a voice can be cut short. */
function makeKit(ac, seed) { return { ac, sh: shared(ac), rnd: makeRng(seed), rate: 1, src: [] }; }
function gainNode(ac, v) { const n = ac.createGain(); n.gain.value = v; return n; }
function chain() { for (let i = 1; i < arguments.length; i++) arguments[i - 1].connect(arguments[i]); }

/** Give a param its value from now on and from time t. Setting .value as well matters: a sound rarely starts on a
 *  render-quantum boundary, and until its first automation event a param would still run at the node default. */
function from(p, v, t) { p.value = v; p.setValueAtTime(v, t); }
/** Level envelope: rise to s.v in s.a, optional hold s.h, exponential fall, silent at t + s.d (reads as about d / 2). */
function env(p, t, s) {
  const a = s.a || 0.002;
  from(p, 0, t); p.linearRampToValueAtTime(s.v, t + a);
  if (s.h) p.setValueAtTime(s.v, t + a + s.h);
  p.exponentialRampToValueAtTime(s.v * 0.001, t + s.d); p.linearRampToValueAtTime(0, t + s.d + 0.004);
}
function lowpass(ac, t, s) {
  const f = ac.createBiquadFilter(); f.type = 'lowpass'; f.Q.value = 0; from(f.frequency, s.lp, t);
  if (s.lpTo) f.frequency.exponentialRampToValueAtTime(s.lpTo, t + s.d);
  return f;
}
/** Oscillator layer. s: w (wave), f -> to over glide (default d), det (cents), lp -> lpTo, and the env fields. */
function tone(k, out, t, s) {
  const ac = k.ac, o = ac.createOscillator(), g = ac.createGain(), r = k.rate;
  o.type = s.w || 'sine'; from(o.frequency, s.f * r, t);
  if (s.to) o.frequency.exponentialRampToValueAtTime(s.to * r, t + (s.glide || s.d));
  if (s.det) o.detune.value = s.det;
  env(g.gain, t, s);
  if (s.lp) chain(o, lowpass(ac, t, s), g); else o.connect(g);
  g.connect(out); o.start(t); o.stop(t + s.d + 0.012); k.src.push(o);
}
/** Filtered noise layer. s: ft (filter type), f -> to over glide, q, buf ('crackle'), rate, st (decorrelated stereo). */
function hiss(k, out, t, s) {
  const ac = k.ac, f = ac.createBiquadFilter(), g = ac.createGain(), r = k.rate, wide = s.st ? ac.createChannelMerger(2) : null;
  f.type = s.ft || 'bandpass'; f.Q.value = s.q != null ? s.q : (f.type === 'bandpass' ? 1 : 0);
  from(f.frequency, s.f * r, t);
  if (s.to) f.frequency.exponentialRampToValueAtTime(s.to * r, t + (s.glide || s.d));
  env(g.gain, t, s);
  for (let c = 0; c < (wide ? 2 : 1); c++) {
    const n = ac.createBufferSource(); n.buffer = s.buf ? k.sh[s.buf] : k.sh.noise; n.loop = true;
    if (s.rate) n.playbackRate.value = s.rate;
    if (wide) n.connect(wide, 0, c); else n.connect(f);
    n.start(t, k.rnd() * 1.5); n.stop(t + s.d + 0.012); k.src.push(n);
  }
  if (wide) wide.connect(f);
  chain(f, g, out);
}
/** Saturation stage: layers sent through it are glued together and their tails come up. Returns its input. */
function drive(k, out, amount) {
  const pre = gainNode(k.ac, amount), sh = k.ac.createWaveShaper();
  sh.curve = k.sh.sat; chain(pre, sh, out); return pre;
}
/** A struck thing: its partials (times hz; metal has them where no string does), each gone sooner the higher it is, and the
 *  dry blow itself. ring: seconds of the lowest one. */
const METAL = [1, 2.76, 5.4], WOOD = [1, 3.93];
function struck(k, out, t, hz, v, ring, parts) {
  (parts || METAL).forEach((m, i) => tone(k, out, t, { f: hz * m, d: ring / (1 + i * 0.9), v: v * 0.6 / (1 + i * 0.8), a: 0.0008 }));
  hiss(k, out, t, { f: Math.min(9000, hz * 3), q: 0.7, d: 0.022, v: v * 0.8, a: 0.0005 });
}
/** A short melody or chord: notes = [[hz, offset, d]], shared layer fields in s. */
function notes(k, out, t, list, s) {
  for (const n of list) tone(k, out, t + n[1], { ...s, f: n[0], d: n[2] });
}

// ---------- the sounds ----------
// def(id, [design peak dBFS, calibrated gain, seconds, cooldown, polyphony, priority], flags, builder(k, t, out, opts))
// flags: ui (feedback, bypasses the world filter and reverb), st (stereo layers), wet (reverb send), vars (baked
// variants), duck (music level while it plays), ref (half-volume distance), live (built per call: depends on opts.dur).
const DEFS = {};
function def(id, m, flags, build) {
  DEFS[id] = { id, pk: m[0], g: m[1], dur: m[2], cool: m[3], poly: m[4], prio: m[5], wet: 0.06, ...flags, build };
}

// A report without its recording: the crack of it, the blast (noise that closes), the push underneath, the action, the air.
// crack, top, mid, low: Hz of its parts; fall: seconds of the blast; push: Hz of the pressure; act: when the action is
// heard. test/e2e/audio.cjs measures how far apart the seventeen are. ref: metres at which it is half as loud.
const report = (s) => (k, t, o) => {
  const d = drive(k, o, s.hard || 0.55);
  if (s.crack) hiss(k, o, t, { ft: 'highpass', f: s.crack, d: 0.03, v: s.cv, a: 0.0005 });
  hiss(k, d, t, { ft: 'lowpass', f: s.top, to: s.low, glide: s.fall * 0.5, d: s.fall, v: s.mid ? 0.6 : 0.95, a: 0.0008, st: s.st });
  if (s.mid) hiss(k, d, t, { f: s.mid, to: s.mid * 0.6, q: s.q || 0.8, d: s.fall * 0.7, v: 0.6, a: 0.0008 });
  tone(k, d, t, { f: s.push, to: s.push * 0.36, glide: 0.07, d: Math.max(0.09, s.fall), v: s.pv, a: 0.002 });
  if (s.act) hiss(k, o, t + s.act, { f: s.af, q: 2.2, d: 0.035, v: s.acv || 0.22, a: 0.001 });
  if (s.air) hiss(k, o, t + 0.02, { ft: 'lowpass', f: s.low * 3.2, to: s.low, d: s.air, v: s.av || 0.13, a: 0.012, st: s.st });
};
def('shot_pulse', [-5, 0.462, 0.42, 0.06, 3, 3], { wet: 0.1, vars: 3 }, report({ crack: 2600, cv: 0.45, top: 3600, low: 800, fall: 0.13, mid: 1500, push: 190, pv: 0.7, act: 0.06, af: 2300, acv: 0.42, air: 0.34 }));
def('shot_scatter', [-3, 0.67, 1.0, 0.3, 2, 3], { wet: 0.12, st: 1, vars: 2 }, report({ crack: 2200, cv: 0.2, top: 2600, low: 240, fall: 0.5, push: 120, pv: 1, air: 0.9, st: 1, hard: 0.42 }));
def('shot_longshot', [-3, 0.417, 1.55, 0.4, 2, 3], { wet: 0.14, st: 1, vars: 2 }, report({ crack: 3800, cv: 0.85, top: 5200, low: 420, fall: 0.34, mid: 2400, push: 150, pv: 0.9, air: 1.45, av: 0.3, st: 1 }));
def('shot_volt', [-8, 0.27, 0.14, 0.045, 3, 3], { wet: 0.08, vars: 4 }, report({ crack: 5600, cv: 0.9, top: 9000, low: 3000, fall: 0.07, mid: 5200, push: 420, pv: 0.12 }));
def('shot_forge', [-4, 0.603, 0.5, 0.065, 3, 3], { wet: 0.12, vars: 3, ref: 10 }, report({ crack: 2400, cv: 0.2, top: 2100, low: 420, fall: 0.28, mid: 850, q: 1.3, push: 150, pv: 0.85, act: 0.085, af: 1500, acv: 0.6, air: 0.46 }));
def('shot_trident', [-6, 0.418, 0.24, 0.045, 4, 3], { wet: 0.1, vars: 4 }, report({ crack: 5000, cv: 0.55, top: 6500, low: 1500, fall: 0.09, mid: 3600, push: 260, pv: 0.45, act: 0.05, af: 3900 }));
def('shot_meridian', [-5, 0.468, 0.62, 0.06, 3, 3], { wet: 0.13, vars: 3, ref: 10 }, report({ crack: 3400, cv: 0.5, top: 4200, low: 900, fall: 0.13, mid: 1900, push: 175, pv: 0.55, air: 0.58, av: 0.32 }));
def('shot_wasp', [-12, 0.277, 0.2, 0.05, 3, 3], { wet: 0.03, vars: 4, ref: 4 }, report({ top: 1500, low: 420, fall: 0.1, push: 290, pv: 0.6, act: 0.026, af: 3100, acv: 0.3, hard: 0.75 }));
def('shot_cyclone', [-7, 0.537, 0.2, 0.045, 3, 3], { wet: 0.08, vars: 4 }, report({ crack: 3000, cv: 0.2, top: 2800, low: 1100, fall: 0.1, mid: 1700, q: 1.8, push: 230, pv: 0.35, act: 0.034, af: 2600, acv: 0.55 }));
def('shot_spark', [-7, 0.312, 0.26, 0.08, 3, 3], { wet: 0.09, vars: 3 }, report({ crack: 2900, cv: 0.8, top: 5000, low: 800, fall: 0.11, mid: 2500, push: 240, pv: 0.5, air: 0.22, av: 0.08 }));
def('shot_hush', [-11, 0.29, 0.34, 0.1, 3, 3], { wet: 0.03, vars: 3, ref: 4.5 }, report({ top: 700, low: 240, fall: 0.17, push: 205, pv: 0.9, air: 0.3, av: 0.16, act: 0.09, af: 1500, acv: 0.1, hard: 0.7 }));
def('shot_buzz', [-7, 0.425, 0.24, 0.06, 3, 3], { wet: 0.08, vars: 4 }, report({ crack: 4200, cv: 0.35, top: 3200, low: 600, fall: 0.075, mid: 2900, q: 1.6, push: 330, pv: 0.45, act: 0.045, af: 5200, acv: 0.5, hard: 0.7 }));
def('shot_brute', [-3, 0.496, 0.8, 0.15, 2, 3], { wet: 0.15, vars: 2, ref: 12 }, report({ crack: 2000, cv: 0.55, top: 1300, low: 260, fall: 0.2, mid: 560, push: 128, pv: 1, act: 0.13, af: 2600, acv: 0.4, air: 0.7, av: 0.3, hard: 0.72 }));
def('shot_skylark', [-4, 0.382, 0.95, 0.4, 2, 3], { wet: 0.15, st: 1, vars: 2, ref: 14 }, report({ crack: 4600, cv: 1, top: 6800, low: 1200, fall: 0.12, mid: 3300, push: 210, pv: 0.4, air: 0.88, av: 0.2, st: 1 }));
def('shot_cadence', [-3, 0.522, 0.85, 0.15, 3, 3], { wet: 0.14, st: 1, vars: 2, ref: 14 }, report({ crack: 3000, cv: 0.45, top: 3000, low: 520, fall: 0.2, mid: 1300, push: 142, pv: 0.9, act: 0.085, af: 2900, acv: 0.45, air: 0.8, av: 0.16, st: 1, hard: 0.7 }));
def('shot_torrent', [-4, 0.524, 0.55, 0.15, 3, 3], { wet: 0.12, st: 1, vars: 3, ref: 10 }, report({ crack: 5200, cv: 0.35, top: 8000, low: 1500, fall: 0.24, push: 165, pv: 0.6, act: 0.05, af: 5200, acv: 0.4, air: 0.5, st: 1 }));
def('shot_monsoon', [-6, 0.5, 0.36, 0.05, 3, 3], { wet: 0.12, vars: 4, ref: 13 }, report({ crack: 2200, cv: 0.1, top: 1100, low: 330, fall: 0.15, push: 115, pv: 1, act: 0.036, af: 3400, acv: 0.6, air: 0.3, av: 0.14, hard: 0.45 }));

// The blade: steel through air. quick is one cut; heavy winds up for 0.22 s and falls. hit lands, miss is only air.
const WIND = WEAPONS.edge.heavy.wind;
def('blade_quick', [-10, 1.12, 0.34, 0.12, 2, 3], { wet: 0.05, vars: 3, ref: 5 }, (k, t, o) => {
  hiss(k, o, t, { f: 900, to: 3400, glide: 0.09, q: 1.3, d: 0.22, v: 0.6, a: 0.05 });
  hiss(k, o, t + 0.03, { f: 420, to: 1100, glide: 0.1, q: 0.9, d: 0.24, v: 0.3, a: 0.05 });
});
def('blade_heavy', [-8, 0.764, WIND + 0.46, 0.3, 2, 3], { wet: 0.07, vars: 2, ref: 6 }, (k, t, o) => {
  slide(k, o, t, WIND * 0.8, 500, 900, 0.1); const at = t + WIND - 0.05;
  hiss(k, o, at, { f: 420, to: 2300, glide: 0.1, q: 1, d: 0.34, v: 0.8, a: 0.05 });
  tone(k, o, at, { f: 170, to: 62, glide: 0.18, d: 0.36, v: 0.35, a: 0.03 });
});
def('blade_hit', [-6, 0.523, 0.42, 0.1, 2, 3], { wet: 0.06, vars: 2, ref: 6 }, (k, t, o) => {
  const d = drive(k, o, 0.6);
  hiss(k, d, t, { f: 1500, to: 600, q: 0.8, d: 0.09, v: 0.8, a: 0.0008 });
  tone(k, d, t, { f: 180, to: 60, glide: 0.07, d: 0.2, v: 0.9 });
  hiss(k, o, t + 0.012, { ft: 'lowpass', f: 1800, to: 500, d: 0.2, v: 0.3, a: 0.004 });
});
def('blade_miss', [-15, 0.584, 0.36, 0.12, 2, 1], { wet: 0.05, ref: 4 }, (k, t, o) => {
  hiss(k, o, t, { f: 3400, to: 1500, glide: 0.2, q: 1.1, d: 0.3, v: 0.5, a: 0.03 });
});
def('dry', [-13, 0.626, 0.1, 0.12, 2, 3], { wet: 0.03 }, (k, t, o) => {
  hiss(k, o, t, { f: 2400, q: 1.5, d: 0.03, v: 0.4, a: 0.0008 });
  tone(k, o, t, { w: 'square', f: 1250, to: 900, d: 0.025, v: 0.3, a: 0.001 });
  hiss(k, o, t + 0.05, { f: 1500, q: 1.5, d: 0.03, v: 0.2, a: 0.001 });
  tone(k, o, t + 0.05, { w: 'square', f: 900, to: 700, d: 0.02, v: 0.15, a: 0.001 });
});
// What the hands do. Reloads and draws are built to the length of the action (opts.dur) and follow its picture:
// RL are the moments of render/viewmodel.js, a draw goes down for a moment and then through the curve of gunmotion.js.
const RL = { reach: 0.11, pull: 0.20, seat: 0.66, toCharge: 0.76, charge: 0.88 };
const RL_LID = { reach: 0.27, pull: 0.34, seat: 0.69, toCharge: 0.88, charge: 0.95 };                 // RL_COVER there: under a top cover
/** A hard click of metal: v loud, hz high or low. */
function click(k, o, t, hz, v) {
  hiss(k, o, t, { f: hz, q: 2.2, d: 0.035, v, a: 0.0008 });
  tone(k, o, t, { w: 'triangle', f: hz * 0.24, to: hz * 0.17, glide: 0.02, d: 0.05, v: v * 0.4, a: 0.001 });
}
/** Weight arriving: a low knock with a dull slap on it. */
function thud(k, o, t, hz, v) {
  tone(k, o, t, { f: hz, to: hz * 0.45, glide: 0.05, d: 0.15, v });
  hiss(k, o, t, { ft: 'lowpass', f: 900, d: 0.05, v: v * 0.5, a: 0.001 });
}
/** Metal sliding on metal, or cloth when it is low and soft. */
function slide(k, o, t, d, f, to, v) { hiss(k, o, t, { f, to, glide: d, q: 1.3, d: d + 0.05, v, a: d * 0.35 }); }
// Reload: the catch, the cell out, the new one home, then the action if the blaster was empty (opts.part: it was not).
// opts.kind: cell (a charging handle), slide (a sidearm), pump (a shotgun), lid (the heavy one: cover up, a big cell,
// cover down).
def('reload', [-11, 0.46, 2.14, 0.3, 2, 2], { wet: 0.04, live: 1, len: (o) => (o.dur || 2) + 0.14 }, (k, t, o, p) => {
  const D = p.dur || 2, at = (u) => t + D * u, kind = p.kind || 'cell', big = kind === 'lid', small = kind === 'slide', low = big ? 0.7 : small ? 1.25 : 1, R = big ? RL_LID : RL;
  slide(k, o, t, 0.08, 700, 1500, 0.14);
  if (big) { click(k, o, at(0.08), 1700, 0.45); slide(k, o, at(0.085), D * 0.07, 500, 1300, 0.2); thud(k, o, at(0.17), 210, 0.35); }
  click(k, o, at(R.reach), 2900 * low, 0.45);
  slide(k, o, at(R.reach) + 0.02, D * (R.pull - R.reach), 1300 * low, 620 * low, 0.24);
  slide(k, o, at(R.seat - 0.07), D * 0.06, 700 * low, 1500 * low, 0.2);
  thud(k, o, at(R.seat), 190 * low, big ? 0.75 : small ? 0.35 : 0.5); click(k, o, at(R.seat), 1900 * low, 0.5);
  if (big) { slide(k, o, at(0.77), D * 0.05, 1300, 500, 0.2); thud(k, o, at(0.83), 160, 0.7); click(k, o, at(0.83), 1500, 0.5); }
  const c0 = at(R.toCharge), c = D * (R.charge - R.toCharge);
  if (p.part) thud(k, o, at(0.86), 240 * low, 0.14);                                     // the hand back on the handguard
  else if (kind === 'pump') {
    slide(k, o, c0 + c * 0.1, c * 0.34, 900, 1500, 0.25); click(k, o, c0 + c * 0.45, 1500, 0.55);
    slide(k, o, c0 + c * 0.55, c * 0.34, 1500, 900, 0.25); click(k, o, c0 + c * 0.92, 2100, 0.65); thud(k, o, c0 + c * 0.92, 230, 0.35);
  } else {
    slide(k, o, c0 + c * 0.05, c * 0.5, 1000 * low, 2300 * low, 0.22); click(k, o, c0 + c * 0.72, 3100 * low, small ? 0.45 : 0.6);
    tone(k, o, c0 + c * 0.72, { f: 250 * low, to: 130 * low, glide: 0.04, d: 0.1, v: small ? 0.25 : 0.4 });
  }
  slide(k, o, at(0.94), 0.05, 1100, 700, 0.12);
});
// The bolt of Longshot and Skylark worked between shots: up and back, a beat, home. Longshot's own pace; Skylark plays it faster.
def('bolt', [-13, 0.39, 0.5, 0.3, 1, 2], { wet: 0.04, vars: 2 }, (k, t, o) => {
  click(k, o, t, 2300, 0.5); slide(k, o, t + 0.015, 0.09, 1000, 2100, 0.3); click(k, o, t + 0.11, 1600, 0.45);
  slide(k, o, t + 0.15, 0.14, 2000, 900, 0.26); click(k, o, t + 0.31, 2700, 0.6); thud(k, o, t + 0.31, 230, 0.4);
});
/** The moment u (0..1) of a draw of D seconds, after the old one has gone down. */
const drawAt = (D, u) => { const down = Math.min(0.15, D * 0.3); return down + u * (D - down); };
const drawn = (dur) => ({ live: 1, wet: 0.04, len: (o) => (o.dur || dur) + 0.14 });
// Rifles and SMGs: swung up, caught by the other hand, the cell tapped home.
def('swap', [-14, 0.417, 0.74, 0.05, 2, 2], drawn(0.6), (k, t, o, p) => {
  const D = p.dur || 0.6;
  slide(k, o, t, 0.13, 1700, 700, 0.2); slide(k, o, t + drawAt(D, 0.08), 0.12, 700, 1900, 0.3);
  thud(k, o, t + drawAt(D, 0.44), 260, 0.22); click(k, o, t + drawAt(D, 0.62), 2300, 0.4); click(k, o, t + drawAt(D, 0.79), 2900, 0.5);
  tone(k, o, t + drawAt(D, 0.79), { f: 210, to: 120, glide: 0.03, d: 0.09, v: 0.35 });
});
// Sidearms: out of the pouch and one light click.
def('draw_side', [-15, 0.573, 0.54, 0.05, 2, 2], drawn(0.4), (k, t, o, p) => {
  const D = p.dur || 0.4;
  slide(k, o, t, 0.07, 1500, 2600, 0.24); click(k, o, t + drawAt(D, 0.4), 3700, 0.55); click(k, o, t + drawAt(D, 0.66), 4400, 0.22);
});
// Snipers: a long swing, the bolt drawn and closed, a tick of glass.
def('draw_sniper', [-13, 0.506, 1.04, 0.05, 2, 2], drawn(0.9), (k, t, o, p) => {
  const D = p.dur || 0.9, act = drawAt(D, 0.56), shut = drawAt(D, 0.8);
  slide(k, o, t, 0.15, 1300, 550, 0.2); slide(k, o, t + drawAt(D, 0.05), 0.2, 500, 1500, 0.3); thud(k, o, t + drawAt(D, 0.44), 200, 0.35);
  click(k, o, t + act, 2100, 0.4); slide(k, o, t + act + 0.01, (shut - act) * 0.7, 1000, 2000, 0.24);
  click(k, o, t + shut, 2500, 0.55); thud(k, o, t + shut, 210, 0.35); tone(k, o, t + shut + 0.05, { f: 3100, d: 0.08, v: 0.08, a: 0.001 });
});
// Shotguns: the rack, back and forward.
def('draw_shotgun', [-11, 0.413, 0.84, 0.05, 2, 2], drawn(0.7), (k, t, o, p) => {
  const D = p.dur || 0.7, a = drawAt(D, 0.44), b = drawAt(D, 0.6), c = drawAt(D, 0.8);
  slide(k, o, t, 0.14, 600, 1500, 0.22);
  slide(k, o, t + a, b - a, 700, 1300, 0.35); click(k, o, t + b, 1500, 0.6); thud(k, o, t + b, 250, 0.35);
  slide(k, o, t + b + 0.02, (c - b) * 0.8, 1300, 700, 0.35); click(k, o, t + c, 2000, 0.75); thud(k, o, t + c, 200, 0.5);
});
// Monsoon: hauled up, dropped into the arms, the handle thrown, everything on it still rattling.
def('draw_heavy', [-9, 0.414, 1.24, 0.05, 2, 2], drawn(1.1), (k, t, o, p) => {
  const D = p.dur || 1.1, land = drawAt(D, 0.5), pull = drawAt(D, 0.62), shut = drawAt(D, 0.78);
  slide(k, o, t, 0.15, 900, 400, 0.2); slide(k, o, t + drawAt(D, 0.05), land * 0.6, 260, 800, 0.35);
  thud(k, o, t + land, 130, 0.7); struck(k, o, t + land, 470, 0.24, 0.2);
  hiss(k, o, t + land + 0.02, { buf: 'crackle', f: 1900, q: 1.2, d: 0.26, v: 0.3, a: 0.002 });
  click(k, o, t + pull, 1300, 0.5); slide(k, o, t + pull, (shut - pull) * 0.8, 600, 1100, 0.3); click(k, o, t + shut, 1500, 0.7); thud(k, o, t + shut, 150, 0.6);
});
// The blade: out of its sheath, steel along a hard edge.
def('draw_blade', [-12, 0.753, 0.8, 0.05, 2, 2], { live: 1, wet: 0.05, len: (o) => (o.dur || 0.3) + 0.5 }, (k, t, o, p) => {
  const D = p.dur || 0.3;
  slide(k, o, t, D * 0.8, 1800, 5200, 0.4); slide(k, o, t, D * 0.5, 700, 1500, 0.2);
  tone(k, o, t + D * 0.8, { f: 2600, d: 0.4, v: 0.16, a: 0.001 }); tone(k, o, t + D * 0.8, { f: 4150, d: 0.25, v: 0.1, a: 0.001 }); click(k, o, t + D * 0.8, 3600, 0.3);
});
// The scope: the glass coming up to the eye, a softer click for the second step, and down again.
def('scope_in', [-14, 0.648, 0.17, 0.05, 2, 2], { wet: 0.02 }, (k, t, o) => {
  slide(k, o, t, 0.07, 900, 2600, 0.24); click(k, o, t + 0.06, 3300, 0.5); tone(k, o, t + 0.06, { f: 2350, d: 0.09, v: 0.1, a: 0.001 });
});
def('scope_step', [-17, 0.659, 0.09, 0.05, 2, 2], { wet: 0.02 }, (k, t, o) => {
  click(k, o, t, 2500, 0.4); tone(k, o, t + 0.012, { f: 1750, d: 0.06, v: 0.12, a: 0.001 });
});
def('scope_out', [-16, 0.919, 0.14, 0.05, 2, 2], { wet: 0.02 }, (k, t, o) => {
  slide(k, o, t, 0.08, 2300, 800, 0.35); click(k, o, t + 0.01, 1900, 0.3);
});
// Looking it over (2.5 s): turned one way, a pat, turned the other, back into the shoulder.
def('inspect', [-16, 0.467, 2.45, 0.8, 1, 1], { wet: 0.03 }, (k, t, o) => {
  slide(k, o, t, 0.22, 600, 1500, 0.3); click(k, o, t + 0.36, 2700, 0.3); slide(k, o, t + 1.0, 0.3, 1400, 700, 0.28);
  click(k, o, t + 1.42, 2100, 0.34); click(k, o, t + 1.5, 3200, 0.2); slide(k, o, t + 2.0, 0.24, 700, 1300, 0.28); thud(k, o, t + 2.28, 260, 0.35);
});
// A shot of mine that landed: a short dry slap. On a helmet it is steel.
def('hit', [-6, 0.655, 0.1, 0.035, 3, 3], { ui: 1 }, (k, t, o) => {
  hiss(k, o, t, { f: 1250, to: 800, glide: 0.03, q: 0.6, d: 0.07, v: 0.8, a: 0.001 }); hiss(k, o, t + 0.0005, { f: 1450, q: 0.5, d: 0.05, v: 0.8, a: 0.001 });
  tone(k, o, t, { f: 520, to: 240, glide: 0.03, d: 0.06, v: 0.35 });
});
def('hit_head', [-8, 0.353, 0.22, 0.05, 2, 3], { ui: 1 }, (k, t, o) => {
  struck(k, o, t, 2350, 0.8, 0.17); hiss(k, o, t, { f: 4600, q: 0.8, d: 0.03, v: 0.6, a: 0.0005 }); tone(k, o, t, { f: 380, to: 200, glide: 0.03, d: 0.07, v: 0.15 });
});
// The plate took it: a duller clack in place of the slap. The one that breaks it: a crack, and pieces falling.
def('hit_shield', [-8, 0.466, 0.16, 0.035, 3, 3], { ui: 1 }, (k, t, o) => {
  struck(k, o, t, 620, 0.8, 0.09); hiss(k, o, t, { f: 1500, q: 1, d: 0.04, v: 0.35, a: 0.0008 });
});
def('hit_break', [-7, 0.425, 0.42, 0.1, 2, 3], { ui: 1 }, (k, t, o) => {
  hiss(k, o, t, { ft: 'highpass', f: 2600, d: 0.06, v: 0.5, a: 0.0005 }); struck(k, o, t, 540, 0.5, 0.12);
  hiss(k, o, t + 0.008, { buf: 'crackle', f: 2400, q: 0.6, d: 0.34, v: 0.6, a: 0.001 });
  tone(k, o, t, { f: 210, to: 90, glide: 0.08, d: 0.14, v: 0.4 });
});
def('kill', [-6, 0.519, 0.45, 0.25, 2, 3], { ui: 1 }, (k, t, o) => {
  struck(k, o, t, 520, 0.7, 0.09, WOOD); tone(k, o, t, { f: 170, to: 80, glide: 0.07, d: 0.14, v: 0.4 });
  struck(k, o, t + 0.095, 780, 0.9, 0.26, WOOD); hiss(k, o, t + 0.095, { f: 2400, q: 1.4, d: 0.04, v: 0.3, a: 0.0008 });
});
// I tagged somebody: one dry blow on a steel target and the latch behind it. It leads: nothing else of mine sounds with it.
def('tagged', [-5, 0.396, 0.36, 0.25, 2, 3], { ui: 1 }, (k, t, o) => {
  struck(k, o, t, 940, 1, 0.22); hiss(k, o, t, { f: 1700, q: 0.7, d: 0.05, v: 0.7, a: 0.0005 });
  tone(k, o, t, { f: 260, to: 110, glide: 0.05, d: 0.12, v: 0.5 }); click(k, o, t + 0.085, 2600, 0.55);
});
// I am out: the loudest thing a phone's small speaker can do, between 1 and 3.5 kHz where it is strongest, so that the friend across the garden hears
// that the tag landed. Three blows on a steel plate, each lower, then the gear goes down. Not in the ears only: it is meant for the room.
def('out', [-3, 0.706, 1.45, 0.5, 1, 3], { ui: 1, duck: 0.2 }, (k, t, o) => {
  const d = drive(k, o, 0.9);
  for (let i = 0; i < 3; i++) { const at = t + i * 0.19, hz = 1240 * Math.pow(0.84, i); struck(k, d, at, hz, 1, 0.5); tone(k, d, at, { f: hz * 1.51, d: 0.36, v: 0.4, a: 0.001 }); hiss(k, d, at, { f: 2300, q: 0.8, d: 0.07, v: 0.8, a: 0.0005 }); }
  thud(k, d, t + 0.7, 200, 0.7); hiss(k, d, t + 0.7, { buf: 'crackle', f: 2200, q: 0.9, d: 0.6, v: 0.8, a: 0.002 }); click(k, d, t + 0.98, 1500, 0.4);
});
// Back in: the action worked once, and two bright strokes that climb.
def('back', [-5, 0.561, 0.95, 0.5, 1, 3], { ui: 1 }, (k, t, o) => {
  slide(k, o, t, 0.1, 1000, 2100, 0.3); click(k, o, t + 0.13, 2500, 0.6); thud(k, o, t + 0.13, 240, 0.4);
  struck(k, o, t + 0.27, 1180, 0.7, 0.3); struck(k, o, t + 0.4, 1570, 0.8, 0.42);
});
def('hurt', [-6, 0.486, 0.32, 0.07, 3, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { f: 150, to: 52, glide: 0.1, d: 0.3, v: 1 });
  tone(k, o, t, { w: 'triangle', f: 300, to: 110, glide: 0.08, d: 0.16, v: 0.3 });
  hiss(k, o, t, { ft: 'lowpass', f: 700, to: 200, d: 0.18, v: 0.7, a: 0.001 });
  hiss(k, o, t, { f: 950, d: 0.05, v: 0.3, a: 0.001 });
});
// Plates: the strap pulled, the plate home, the clasp.
def('shield_on', [-10, 0.392, 0.62, 0.2, 2, 2], {}, (k, t, o) => {
  hiss(k, o, t, { buf: 'crackle', f: 3200, q: 0.6, d: 0.24, v: 0.7, a: 0.04 }); slide(k, o, t, 0.2, 900, 2000, 0.25);
  thud(k, o, t + 0.27, 230, 0.6); struck(k, o, t + 0.27, 480, 0.4, 0.08); click(k, o, t + 0.5, 3100, 0.45);
});
def('shield_break', [-8, 0.313, 0.62, 0.1, 3, 2], {}, (k, t, o) => {
  const d = drive(k, o, 0.7);                         // evens out the random spikes of the crackle
  hiss(k, d, t, { buf: 'crackle', f: 2600, q: 0.5, d: 0.42, v: 0.9, a: 0.001 }); struck(k, d, t, 390, 0.7, 0.16);
  hiss(k, d, t, { f: 3000, to: 1200, q: 0.9, d: 0.12, v: 0.6, a: 0.001 }); tone(k, o, t, { f: 200, to: 90, glide: 0.08, d: 0.18, v: 0.5 });
});
// a grenade by hand: the ring and its pin drawn out, then the lever that springs away
def('pin', [-15, 0.442, 0.22, 0.08, 1, 3], { wet: 0.03 }, (k, t, o) => {
  slide(k, o, t, 0.09, 2600, 4200, 0.22); click(k, o, t + 0.1, 3900, 0.5); tone(k, o, t + 0.1, { f: 4100, d: 0.09, v: 0.12, a: 0.001 });
});
def('lever', [-14, 0.576, 0.28, 0.08, 1, 3], { wet: 0.05 }, (k, t, o) => {
  click(k, o, t, 3000, 0.6); tone(k, o, t + 0.004, { f: 2700, to: 2300, d: 0.2, v: 0.16, a: 0.001 }); tone(k, o, t + 0.004, { f: 4350, d: 0.12, v: 0.07, a: 0.001 });
});
def('throw', [-13, 1.038, 0.34, 0.1, 2, 2], {}, (k, t, o) => {
  hiss(k, o, t, { f: 500, to: 1900, glide: 0.11, q: 1.4, d: 0.3, v: 0.5, a: 0.07 });
  hiss(k, o, t + 0.02, { ft: 'lowpass', f: 900, d: 0.2, v: 0.2, a: 0.05 });
});
// Flash: a bright stereo burst and pop, then two slowly beating ringing tones (Sound holds the ring while I am blinded).
def('flash', [-3, 0.723, 1.4, 0.05, 2, 3], { st: 1, duck: 0.5, ref: 14 }, (k, t, o) => {
  const d = drive(k, o, 0.5);
  hiss(k, d, t, { f: 4200, q: 0.45, d: 0.22, v: 1, a: 0.0005, st: 1 });
  tone(k, d, t, { f: 140, to: 50, glide: 0.08, d: 0.2, v: 0.6 });
  tone(k, o, t + 0.02, { f: 3620, d: 1.35, v: 0.1, a: 0.03 });
  tone(k, o, t + 0.02, { f: 3624, d: 1.2, v: 0.07, a: 0.03 });
});
// Explosion: sub drop and chest punch, a broadband fireball whose low-pass closes slowly, a crack, falling debris.
def('boom', [-2, 0.792, 2.3, 0.05, 4, 3], { st: 1, vars: 2, duck: 0.45, ref: 16, wet: 0.14 }, (k, t, o) => {
  const d = drive(k, o, 0.45);
  tone(k, d, t, { f: 98, to: 27, glide: 0.55, d: 1.5, v: 1, a: 0.004 });
  tone(k, d, t, { w: 'triangle', f: 180, to: 44, glide: 0.3, d: 0.7, v: 0.5 });
  hiss(k, d, t, { ft: 'lowpass', f: 6500, to: 110, glide: 1.3, d: 2, v: 0.9, st: 1 });
  hiss(k, d, t, { ft: 'highpass', f: 1400, d: 0.07, v: 0.8, a: 0.0005 });
  hiss(k, o, t + 0.12, { buf: 'crackle', f: 2400, q: 0.6, d: 1.2, v: 0.8, a: 0.05, h: 0.25 });
  hiss(k, o, t + 0.5, { buf: 'crackle', rate: 0.55, f: 1500, q: 0.7, d: 1.6, v: 0.5, a: 0.1, h: 0.3 });
});
// Rocket: ignition whoosh, a burn that recedes, a launch kick.
def('rocket', [-6, 0.64, 1.25, 0.1, 2, 2], { wet: 0.1 }, (k, t, o) => {
  const d = drive(k, o, 0.55);
  hiss(k, d, t, { f: 600, to: 2400, glide: 0.18, q: 0.8, d: 0.5, v: 0.8, a: 0.012 });
  hiss(k, d, t + 0.03, { ft: 'lowpass', f: 900, to: 260, glide: 0.9, d: 1.2, v: 0.6, a: 0.05 });
  tone(k, d, t, { f: 110, to: 50, glide: 0.1, d: 0.25, v: 0.6 });
});
def('turret_place', [-10, 0.47, 0.72, 0.2, 2, 2], {}, (k, t, o) => {
  thud(k, o, t, 170, 0.7); hiss(k, o, t, { ft: 'lowpass', f: 900, d: 0.1, v: 0.5, a: 0.001 });
  slide(k, o, t + 0.16, 0.12, 900, 1700, 0.2); click(k, o, t + 0.34, 1900, 0.5); click(k, o, t + 0.5, 2700, 0.55);
});
def('turret_fire', [-9, 0.326, 0.16, 0.08, 3, 1], { vars: 2 }, report({ crack: 3200, cv: 0.4, top: 2600, low: 700, fall: 0.1, mid: 2000, push: 210, pv: 0.5, act: 0.04, af: 3000 }));
// Airstrike warning: two detuned saws wailing up and down through a horn-like filter for opts.dur seconds.
def('strike_siren', [-8, 0.343, 3.06, 0.5, 1, 2], { live: 1, ref: 30, len: (o) => (o.dur || 3) + 0.06 }, (k, t, o, p) => {
  const ac = k.ac, D = p.dur || 3, f = ac.createBiquadFilter(), g = ac.createGain();
  f.type = 'lowpass'; f.frequency.value = 1700; f.Q.value = 3;
  env(g.gain, t, { a: 0.08, v: 0.5, h: D - 0.45, d: D });
  for (const cents of [0, 9]) {
    const os = ac.createOscillator(), fr = os.frequency; os.type = 'sawtooth'; os.detune.value = cents; from(fr, 470, t);
    for (let x = 0; x < D; x += 0.9) { fr.linearRampToValueAtTime(760, t + x + 0.5); fr.linearRampToValueAtTime(470, t + x + 0.9); }
    os.connect(f); os.start(t); os.stop(t + D + 0.03); k.src.push(os);
  }
  chain(f, g, o);
});
def('strike_fall', [-8, 0.709, 0.9, 0.1, 3, 2], { ref: 20 }, (k, t, o) => {
  tone(k, o, t, { f: 2600, to: 700, glide: 0.8, d: 0.86, v: 0.4, a: 0.6 });
  tone(k, o, t, { w: 'triangle', f: 2650, to: 715, glide: 0.8, d: 0.86, v: 0.15, a: 0.6 });
  hiss(k, o, t, { f: 3000, to: 900, glide: 0.8, q: 3, d: 0.86, v: 0.35, a: 0.62 });
});
// Supply crate landing: a heavy thud, the crate rattling, the chute settling.
def('drop', [-6, 0.523, 0.75, 0.2, 2, 2], { ref: 14 }, (k, t, o) => {
  const d = drive(k, o, 0.5);
  tone(k, d, t, { f: 115, to: 42, glide: 0.12, d: 0.4, v: 1 });
  tone(k, d, t, { w: 'triangle', f: 220, to: 80, glide: 0.1, d: 0.2, v: 0.45 });
  hiss(k, d, t, { ft: 'lowpass', f: 1200, to: 300, d: 0.22, v: 0.7, a: 0.001 });
  hiss(k, o, t + 0.05, { buf: 'crackle', f: 1500, q: 1.2, d: 0.4, v: 0.5, a: 0.002 });
  hiss(k, o, t + 0.1, { ft: 'lowpass', f: 600, d: 0.6, v: 0.18, a: 0.15 });
});
def('pickup', [-9, 0.727, 0.52, 0.1, 2, 3], { ui: 1 }, (k, t, o) => {
  notes(k, o, t, [[659.3, 0, 0.14], [880, 0.065, 0.14], [1318.5, 0.13, 0.36]], { w: 'triangle', v: 0.42 });
  notes(k, o, t, [[1318.5, 0, 0.12], [1760, 0.065, 0.12], [2637, 0.13, 0.2]], { v: 0.12 });
  hiss(k, o, t + 0.13, { ft: 'highpass', f: 7000, d: 0.12, v: 0.12, a: 0.01 });
});
def('zone_cap', [-9, 1.051, 0.72, 1, 1, 3], { ui: 1 }, (k, t, o) => {
  notes(k, o, t, [[587.3, 0, 0.3], [880, 0, 0.3], [784, 0.13, 0.56], [1174.7, 0.13, 0.56]], { w: 'sawtooth', v: 0.22, a: 0.006, lp: 2600, lpTo: 1100 });
  notes(k, o, t, [[1174.7, 0, 0.2], [1568, 0.13, 0.4]], { v: 0.1 });
});
def('zone_lost', [-9, 1.029, 0.85, 1.5, 1, 3], { ui: 1 }, (k, t, o) => {
  notes(k, o, t, [[440, 0, 0.3], [523.3, 0, 0.3], [349.2, 0.15, 0.3], [440, 0.15, 0.3], [293.7, 0.3, 0.52], [349.2, 0.3, 0.52]],
    { w: 'sawtooth', v: 0.22, a: 0.008, lp: 1300, lpTo: 500 });
});
def('beep', [-11, 0.54, 0.18, 0.05, 3, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { f: 880, d: 0.16, v: 0.5, a: 0.004, h: 0.05 });
  tone(k, o, t, { f: 1760, d: 0.1, v: 0.08, a: 0.004 });
});
// Match horn: a stacked saw chord through a closing filter, an octave blip and a thump on top.
def('go', [-6, 0.671, 0.8, 0.3, 2, 3], { ui: 1 }, (k, t, o) => {
  notes(k, o, t, [[220, 0, 0.75], [277.2, 0, 0.75], [329.6, 0, 0.75], [440, 0, 0.75]], { w: 'sawtooth', v: 0.22, a: 0.012, h: 0.28, lp: 2400, lpTo: 900 });
  tone(k, o, t, { w: 'square', f: 880, d: 0.3, v: 0.1, a: 0.004, h: 0.1, lp: 3000 });
  tone(k, o, t, { f: 110, to: 55, glide: 0.1, d: 0.3, v: 0.5 });
  hiss(k, o, t, { f: 2000, d: 0.06, v: 0.3, a: 0.001 });
});
def('ui_tap', [-15, 0.302, 0.06, 0.03, 3, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { f: 1500, to: 1150, glide: 0.02, d: 0.05, v: 0.5, a: 0.001 });
  hiss(k, o, t, { ft: 'highpass', f: 5000, d: 0.012, v: 0.2, a: 0.0005 });
});
def('ui_back', [-15, 0.364, 0.11, 0.03, 3, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { f: 760, to: 430, glide: 0.05, d: 0.1, v: 0.5 });
  hiss(k, o, t, { f: 1800, d: 0.02, v: 0.12, a: 0.001 });
});
// Shop and wallet feedback, in the family of ui_tap: sines and triangles, soft attacks, nothing above a gentle level.
// Bought: two warm notes going up a fifth with a light sparkle on the second.
def('ui_buy', [-12, 0.487, 0.36, 0.08, 2, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { w: 'triangle', f: 784, d: 0.13, v: 0.45, a: 0.004 });
  tone(k, o, t, { f: 1568, d: 0.09, v: 0.1, a: 0.004 });
  tone(k, o, t + 0.075, { w: 'triangle', f: 1174.7, d: 0.28, v: 0.5, a: 0.004 });
  tone(k, o, t + 0.075, { f: 2349.3, d: 0.2, v: 0.13, a: 0.004 });
  hiss(k, o, t + 0.075, { ft: 'highpass', f: 6000, d: 0.03, v: 0.08, a: 0.002 });
});
// Cash counting up: one small round blip, made to be played many times in a row (pass rate to climb).
def('ui_cash', [-17, 0.264, 0.07, 0.03, 3, 2], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { f: 1320, to: 1760, glide: 0.018, d: 0.06, v: 0.5, a: 0.002 });
  tone(k, o, t, { w: 'triangle', f: 2640, d: 0.03, v: 0.1, a: 0.002 });
});
// Cannot buy: two low, rounded knocks falling a little. Says "no" without a buzzer.
def('ui_deny', [-14, 0.401, 0.24, 0.12, 2, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { f: 392, to: 330, glide: 0.05, d: 0.09, v: 0.5, a: 0.004 });
  tone(k, o, t, { w: 'triangle', f: 784, to: 660, glide: 0.05, d: 0.06, v: 0.12, a: 0.004 });
  tone(k, o, t + 0.11, { f: 330, to: 262, glide: 0.06, d: 0.12, v: 0.5, a: 0.004 });
  tone(k, o, t + 0.11, { w: 'triangle', f: 660, to: 524, glide: 0.06, d: 0.08, v: 0.1, a: 0.004 });
});
// Daily reward: three notes up and a soft held chord with a little air on top.
def('ui_claim', [-11, 0.513, 0.8, 0.3, 1, 3], { ui: 1 }, (k, t, o) => {
  notes(k, o, t, [[659.3, 0, 0.16], [880, 0.08, 0.16], [1318.5, 0.16, 0.5]], { w: 'triangle', v: 0.4, a: 0.004 });
  notes(k, o, t, [[1318.5, 0, 0.1], [1760, 0.08, 0.1], [2637, 0.16, 0.36]], { v: 0.1, a: 0.004 });
  notes(k, o, t, [[880, 0.16, 0.6], [1108.7, 0.16, 0.6]], { v: 0.14, a: 0.02 });
  hiss(k, o, t + 0.16, { ft: 'highpass', f: 6500, d: 0.25, v: 0.06, a: 0.02 });
});
def('level_up', [-8, 0.963, 1.25, 0.5, 1, 3], { ui: 1 }, (k, t, o) => {
  notes(k, o, t, [[523.3, 0, 0.22], [659.3, 0.075, 0.22], [784, 0.15, 0.22], [1046.5, 0.225, 0.22]], { w: 'triangle', v: 0.36 });
  notes(k, o, t, [[1046.5, 0, 0.14], [1318.5, 0.075, 0.14], [1568, 0.15, 0.14], [2093, 0.225, 0.14]], { v: 0.1 });
  notes(k, o, t, [[523.3, 0.32, 0.85], [784, 0.32, 0.85], [1046.5, 0.32, 0.85], [1318.5, 0.32, 0.85]], { w: 'sawtooth', v: 0.13, a: 0.01, h: 0.15, lp: 3200, lpTo: 1200 });
  hiss(k, o, t + 0.32, { ft: 'highpass', f: 6500, d: 0.4, v: 0.1, a: 0.02 });
});
// Footstep on wet asphalt: a low heel thud, a scuff, a faint wet tick.
def('step', [-17, 0.225, 0.12, 0.1, 4, 0], { vars: 4, ref: 9, wet: 0.05 }, (k, t, o) => {
  tone(k, o, t, { f: 105, to: 58, glide: 0.035, d: 0.1, v: 0.45 });
  hiss(k, o, t, { f: 1300, q: 0.7, d: 0.09, v: 0.8, a: 0.004 });
  hiss(k, o, t + 0.012, { ft: 'highpass', f: 4200, d: 0.03, v: 0.18, a: 0.001 });
});
// Near miss: narrow noise and a faint tone dropping in pitch as the shot passes, with a snap at the closest point.
def('whiz', [-10, 0.955, 0.26, 0.09, 2, 2], { vars: 3, ref: 12 }, (k, t, o) => {
  hiss(k, o, t, { f: 3600, to: 1000, glide: 0.16, q: 5, d: 0.24, v: 0.9, a: 0.045 });
  hiss(k, o, t + 0.05, { ft: 'highpass', f: 6000, d: 0.02, v: 0.25, a: 0.0005 });
});
// A shot that ends on something real (SPEC, the real room): on a wall a dry crack, the knock of it and grit that falls; in a sofa a dull thump and a breath of cloth.
def('wall_hard', [-11, 0.346, 0.34, 0.06, 2, 1], { vars: 3, ref: 7, wet: 0.09 }, (k, t, o) => {
  hiss(k, o, t, { f: 3400, to: 1300, glide: 0.03, q: 0.8, d: 0.05, v: 1, a: 0.0005 });
  tone(k, o, t, { f: 420, to: 170, glide: 0.03, d: 0.07, v: 0.5 });
  hiss(k, o, t + 0.03, { buf: 'crackle', ft: 'highpass', f: 2600, d: 0.28, v: 0.5, a: 0.004 });
});
def('wall_soft', [-13, 0.256, 0.24, 0.06, 2, 1], { vars: 3, ref: 5, wet: 0.03 }, (k, t, o) => {
  tone(k, o, t, { f: 190, to: 85, glide: 0.05, d: 0.16, v: 0.9 });
  hiss(k, o, t, { ft: 'lowpass', f: 900, to: 380, glide: 0.08, d: 0.14, v: 0.7, a: 0.002 });
  hiss(k, o, t + 0.02, { f: 1500, q: 0.6, d: 0.14, v: 0.1, a: 0.02 });
});
// Heartbeat: lub-dub. The sub carries it on headphones, the 300-500 Hz knock on a phone speaker.
def('heartbeat', [-9, 0.283, 0.42, 0.3, 2, 2], { ui: 1 }, (k, t, o) => {
  const d = drive(k, o, 0.6);
  for (const [dt, v] of [[0, 1], [0.2, 0.7]]) {
    tone(k, d, t + dt, { f: 68, to: 42, glide: 0.08, d: 0.2, v: v * 0.5 });
    tone(k, d, t + dt, { w: 'triangle', f: 136, to: 84, glide: 0.08, d: 0.16, v: v * 0.3 });
    tone(k, o, t + dt, { f: 470, to: 300, glide: 0.06, d: 0.09, v: v * 0.42 });
    hiss(k, o, t + dt, { f: 430, q: 1.2, d: 0.09, v: v * 0.8, a: 0.003 });
  }
});
def('respawn', [-10, 0.485, 0.6, 0.12, 2, 2], {}, (k, t, o) => {
  slide(k, o, t, 0.18, 600, 1400, 0.4); thud(k, o, t + 0.2, 210, 0.7); click(k, o, t + 0.33, 2200, 0.5); hiss(k, o, t + 0.2, { buf: 'crackle', f: 1800, q: 1, d: 0.3, v: 0.4, a: 0.002 });
});
// Victory: a rising D major call into a held chord with a drum and shimmer. Defeat: a slow fall in D minor.
def('win', [-6, 0.532, 2.2, 2, 1, 3], { ui: 1, duck: 0.35 }, (k, t, o) => {
  const brass = { w: 'sawtooth', v: 0.2, a: 0.015, h: 0.06, lp: 3000, lpTo: 1200 };
  notes(k, o, t, [[587.3, 0, 0.26], [740, 0.16, 0.26], [880, 0.32, 0.26]], brass);
  notes(k, o, t, [[293.7, 0.5, 1.65], [440, 0.5, 1.65], [587.3, 0.5, 1.65], [740, 0.5, 1.65], [1174.7, 0.5, 1.65]], { ...brass, v: 0.15, h: 0.5 });
  tone(k, o, t + 0.5, { f: 147, to: 73, glide: 0.2, d: 0.9, v: 0.6 });
  hiss(k, o, t + 0.5, { ft: 'highpass', f: 5000, d: 1.2, v: 0.12, a: 0.004 });
});
def('lose', [-7, 0.626, 2.2, 2, 1, 3], { ui: 1, duck: 0.35 }, (k, t, o) => {
  const dark = { w: 'sawtooth', v: 0.24, a: 0.03, h: 0.12, lp: 1500, lpTo: 500 };
  notes(k, o, t, [[587.3, 0, 0.5], [466.2, 0.28, 0.5], [392, 0.56, 0.5]], dark);
  notes(k, o, t, [[293.7, 0.84, 1.3], [146.8, 0.84, 1.3]], { ...dark, h: 0.4, lp: 900, lpTo: 300 });
  tone(k, o, t + 0.84, { f: 110, to: 52, glide: 1, d: 1.3, v: 0.5, a: 0.02 });
});
const SFX_IDS = Object.keys(DEFS);
const SMALL = 0.08;                          // a sound with a send below this is a small one: a step wakes no echo from the house fronts
const FALLBACK = { cool: 0.03, poly: 4, prio: 2, wet: 0.06 };   // voice settings for a take with an id outside DEFS

// ---------- generated music beds ----------
// The menu has a low, quiet pulse; a fight has next to nothing, so that boots and shots are heard, until its last seconds.
// Every part keeps something above 300 Hz: a phone speaker plays nothing below that.
const MENU_CHORDS = [[38, 45, 53, 57], [38, 45, 52, 57], [34, 41, 50, 57], [36, 43, 52, 55]];   // Dm, D sus, Bb, C: low and open
const LAST_S = 30, FINAL_S = 10;             // seconds before the end from which the pulse is heard, and quickens
const MUSIC = {
  menu: { dt: 0.5, g: 0.42, start: menuStart, step: menuStep },            // g: bed level, set from measurement
  match: { dt: 0.25, g: 0.7, start: matchStart, step: matchStep },
};
/** Feedback echo into the track bus; returns its input (the dry signal passes too). */
function echo(tr, ac, time, feedback, cut) {
  const input = gainNode(ac, 1), d = ac.createDelay(2), f = ac.createBiquadFilter(), g = gainNode(ac, feedback);
  d.delayTime.value = time; f.type = 'lowpass'; f.frequency.value = cut; f.Q.value = 0;
  chain(input, d, f, g, d); f.connect(tr.bus); input.connect(tr.bus); tr.fx.push(d, f, g, input);
  return input;
}
/** One pad chord: soft triangles, a little apart left and right, behind a low filter, cross-fading with its neighbours. */
function pad(k, out, t, chord, len, fade) {
  const ac = k.ac, end = t + len + fade;
  for (const side of [-1, 1]) {
    const f = ac.createBiquadFilter(), g = ac.createGain(), p = ac.createStereoPanner ? ac.createStereoPanner() : null;
    f.type = 'lowpass'; f.Q.value = 0; from(f.frequency, 500, t);
    f.frequency.linearRampToValueAtTime(900, t + len * 0.6); f.frequency.linearRampToValueAtTime(450, end);
    from(g.gain, 0, t); g.gain.linearRampToValueAtTime(0.16, t + fade);
    g.gain.setValueAtTime(0.16, t + len); g.gain.linearRampToValueAtTime(0, end);
    for (const m of chord) { const o = ac.createOscillator(); o.type = 'triangle'; o.frequency.value = NOTE(m); o.detune.value = side * 5; o.connect(f); o.start(t); o.stop(end + 0.05); }
    chain(f, g); if (p) { p.pan.value = side * 0.4; chain(g, p, out); } else g.connect(out);
  }
}
/** One beat of the pulse: a muffled drum, two strokes close together like a heart, with a knock a phone can play. */
function beat(k, o, t, v) {
  tone(k, o, t, { f: 74, to: 46, glide: 0.09, d: 0.4, v: v * 0.45, a: 0.005 });
  tone(k, o, t, { w: 'triangle', f: 330, to: 210, glide: 0.09, d: 0.2, v: v * 0.36, a: 0.004 });
  hiss(k, o, t, { f: 520, q: 0.9, d: 0.1, v: v * 0.7, a: 0.003 });
}
function menuStart(E, tr) { tr.echo = echo(tr, E.ac, 0.75, 0.25, 700); }
/** Menu: a slow dark pad, one chord every 16 s, under a pulse of two muffled strokes every two seconds. */
function menuStep(E, tr, i, t) {
  const k = E.k, bar = Math.floor(i / 32), s = i % 4;
  if (tr.mark !== bar) { tr.mark = bar; pad(k, tr.bus, t, MENU_CHORDS[bar % 4], 16, 5); }
  if (s === 0) { beat(k, tr.echo, t, 0.8); beat(k, tr.bus, t + 0.32, 0.42); }
}
/** Match: open air, so low that it is felt rather than heard. */
function matchStart(E, tr, t) {
  const ac = E.ac, n = ac.createBufferSource(), f = ac.createBiquadFilter(), g = gainNode(ac, 0.010);
  n.buffer = shared(ac).noise; n.loop = true; f.type = 'lowpass'; f.frequency.value = 420; f.Q.value = 0; chain(n, f, g, tr.bus); n.start(t); tr.keep.push(n);
}
/** Seconds the match still has, 0 when it is not played against the clock. */
const secondsLeft = () => (G.phase === 'play' && G.clock.left > 0 ? G.clock.left : 0);
/** Match: silence, then in the last half minute the drum of the menu comes up, and in the last ten seconds it doubles
 *  with a dry tick between the strokes. */
function matchStep(E, tr, i, t) {
  const left = secondsLeft(), k = E.k, o = tr.bus; if (!left || left > LAST_S) return;
  const last = left <= FINAL_S, s = i % (last ? 2 : 4), v = last ? 1.15 : lerp(1, 0.5, (left - FINAL_S) / (LAST_S - FINAL_S));
  if (s === 0) beat(k, o, t, v);
  else if (last || s === 1) { if (!last) beat(k, o, t + 0.05, v * 0.5); else hiss(k, o, t, { f: 2600, q: 1.6, d: 0.03, v: 0.2, a: 0.001 }); }
}

// ---------- mixer ----------
/** Slider value 0..1 to gain (squared, so half way is about -12 dB). */
const vol2 = (v) => { const x = clamp(+v || 0, 0, 1); return x * x; };
/** world -> muffle -> calm -> sfx; clean -> sfx; voice -> under; music -> duck; all -> limiter -> soft clip -> master -> out.
 *  calm: the world steps back a little while my health is low; under: the announcer while steps and shots are close. */
function makeMix(ac, cfg) {
  const sh = shared(ac), m = {
    world: gainNode(ac, 1), clean: gainNode(ac, 1), calm: gainNode(ac, 1), under: gainNode(ac, 1), muffle: ac.createBiquadFilter(), sfx: gainNode(ac, vol2(cfg.sfx)),
    voice: gainNode(ac, vol2(cfg.voice)), musicIn: gainNode(ac, 1), duck: gainNode(ac, 1), music: gainNode(ac, vol2(cfg.music)),
    verb: ac.createConvolver(), verbOut: gainNode(ac, VERB), pre: gainNode(ac, 1), comp: ac.createDynamicsCompressor(),
    limited: gainNode(ac, 0), clip: ac.createWaveShaper(), master: gainNode(ac, vol2(cfg.vol)), open: ac.sampleRate / 2,
  };
  m.verb.normalize = false;                   // placeIR levels its answers itself
  m.muffle.type = 'lowpass'; m.muffle.Q.value = 0; m.muffle.frequency.value = m.open;
  m.clip.curve = sh.clip;
  const c = m.comp; c.threshold.value = -10; c.knee.value = 6; c.ratio.value = 12; c.attack.value = 0.003; c.release.value = 0.15;
  chain(m.world, m.muffle, m.calm, m.sfx, m.pre, m.comp, m.limited, m.clip, m.master, ac.destination);
  chain(m.clean, m.sfx); chain(m.verb, m.verbOut, m.muffle); chain(m.voice, m.under, m.pre); chain(m.musicIn, m.duck, m.music, m.pre);
  warmStart(ac, m);
  return m;
}
/** A new DynamicsCompressor starts about 12 dB down and needs 150 ms to reach its working gain, which would swallow
 *  the first sound after unlock (usually the tap that unlocked it). Until then the mix takes a matched path around
 *  it, with the same delay and make-up gain, then cross-fades to the limiter. */
function warmStart(ac, m) {
  const sr = ac.sampleRate, t = ac.currentTime + WARM, lead = ac.createDelay(0.05), early = gainNode(ac, COMP_GAIN);
  lead.delayTime.value = Math.floor(COMP_LAG * sr) / sr; chain(m.pre, lead, early, m.clip);
  early.gain.setValueAtTime(COMP_GAIN, t); early.gain.linearRampToValueAtTime(0, t + 0.04);
  m.limited.gain.setValueAtTime(0, t); m.limited.gain.linearRampToValueAtTime(1, t + 0.04);
}
/** Give the reverb the answer of a place. An impulse response is the slowest part of starting up, so the live engine
 *  builds it a moment after the gesture that unlocked it and not inside it (until then world sounds are dry). `P`: as
 *  measured; a kind of place is kept once built, a measured one only as long as it stands. */
function reverbOn(E, kind, P) {
  const ir = shared(E.ac).ir, k = PLACES[kind] ? kind : 'yard', A = P || PLACES[k], key = A.key || (A === PLACES.square ? 'square' : k);
  if (E.place === k && E.heard === key) return;
  E.mix.verb.buffer = A.key ? placeIR(E.ac, A) : ir[key] || (ir[key] = placeIR(E.ac, A));
  E.place = k; E.heard = key; E.room = A;
}
const placeNow = () => (G.world === 'ar' ? spaceOf(G.set).id : 'yard');
/** ... and how it answers: the training yard as it is built, a real place as far as the phone has measured it. */
const answerNow = () => (G.world === 'ar' ? measured(placeNow(), S.gauge) : PLACES.square);
/** The place of this match (called while nothing rings: at the countdown, and while I am out). */
function settle() {
  const E = S.E; if (!E || !E.place) return;
  try { reverbOn(E, placeNow(), answerNow()); } catch (e) { /* the answer of the last place stays */ }
}
/** The real room, if the phone knows one (SPEC 17, 18). */
const roomNow = () => { const R = G.world === 'ar' && S.ctx && S.ctx.mods && S.ctx.mods.Room; return R && R.ready ? R : null; };
/** One look round a frame until the place is known, then one now and then. */
function lookRound(now) {
  const R = roomNow(), s = G.self; if (!R || !R.mapped || typeof R.ray !== 'function' || !s || (S.gauge.full && now < S.lookAt)) return;
  S.lookAt = now + 0.25; try { gaugeStep(S.gauge, R, s.x, s.z); } catch (e) { /* not known then */ }
}
const NEAR_WALL = 0.5, SHADE_T = 0.15;
/** How much stands between me and (x, y, z), 0..1: the yard as it is built, or the real things the phone knows. A place is
 *  asked about once in a while and not for every sound of it. */
function between(x, y, z) {
  const s = G.self, R = roomNow(), sim = G.world === 'sim'; if (!s || !(sim || (R && typeof R.between === 'function'))) return 0;
  const M = S.shades; let old = M[0];
  for (let i = 0; i < M.length; i++) { const m = M[i]; if (S.now - m.at < SHADE_T && Math.abs(m.x - x) < NEAR_WALL && Math.abs(m.z - z) < NEAR_WALL && Math.abs(m.y - y) < 1) return m.k; if (m.at < old.at) old = m; }
  old.at = S.now; old.x = x; old.y = y; old.z = z;
  try { old.k = shade(sim ? yardShut : (ax, ay, az, bx, by, bz) => R.between(ax, ay, az, bx, by, bz), s.x, EYE, s.z, x, y, z); } catch (e) { old.k = 0; }
  S.looks++; return old.k;
}
const yardShut = (ax, ay, az, bx, by, bz) => !los('sim', ax, ay, az, bx, by, bz);
/** A channel strip: level -> distance low-pass -> pan -> world or clean bus, plus a reverb send. Reused by every voice.
 *  The first EARS strips can also place a sound around the head (HRTF): made when headphones are chosen, used by what
 *  has a place in the world, and costing nothing while no such sound is on. */
function makeStrip(ac, m) {
  const s = { in: gainNode(ac, 0), lp: ac.createBiquadFilter(), pan: ac.createStereoPanner ? ac.createStereoPanner() : null,
    world: gainNode(ac, 0), clean: gainNode(ac, 0), send: gainNode(ac, 0), ear: null, flat: null, orb: null, inEar: false, src: [], grp: '', prio: 0, ui: false, t0: -1, t1: -1, fading: false, px: null, pz: 0, py: 0 };
  s.lp.type = 'lowpass'; s.lp.Q.value = 0; s.lp.frequency.value = m.open;
  const tail = s.pan || s.lp; s.in.connect(s.lp); if (s.pan) s.lp.connect(s.pan);
  chain(tail, s.world, m.world); chain(tail, s.clean, m.clean); chain(tail, s.send, m.verb);
  return s;
}
/** Headphones: the strip gets a way through a panner that knows how a head hears front, back, above and below. */
function giveEar(ac, m, s) {
  if (s.ear || !ac.createPanner) return;
  s.flat = gainNode(ac, 1); s.orb = gainNode(ac, 0); const tail = s.pan || s.lp;
  tail.disconnect(); s.lp.disconnect(); s.lp.connect(s.flat); s.lp.connect(s.orb); if (s.pan) s.flat.connect(s.pan);
  const out = s.pan || s.flat; chain(out, s.world, m.world); chain(out, s.clean, m.clean); chain(s.lp, s.send, m.verb);
  s.ear = newEar(ac); chain(s.orb, s.ear, s.world);
}
function newEar(ac) { const p = ac.createPanner(); p.panningModel = 'HRTF'; p.distanceModel = 'linear'; p.rolloffFactor = 0; p.refDistance = 1; return p; }
/** Where the sound of a strip comes from. A new sound gets a new panner: one that has sounded glides from its last place
 *  to the next over 40 ms, and the crack of a shot would be over before it arrives. */
function aim(s, sp, fresh) {
  if (fresh) { const p = newEar(fresh); s.orb.disconnect(); s.ear.disconnect(); chain(s.orb, p, s.world); s.ear = p; }
  const p = s.ear; if (p.positionX) { p.positionX.value = sp.ex; p.positionY.value = sp.ey; p.positionZ.value = sp.ez; } else p.setPosition(sp.ex, sp.ey, sp.ez);
}
function makeEngine(ac, cfg) {
  const mix = makeMix(ac, cfg), strips = [];
  for (let i = 0; i < STRIPS; i++) strips.push(makeStrip(ac, mix));
  const E = { ac, k: makeKit(ac, 11), mix, strips, scratch: [], bank: {}, last: new Map(), turn: {}, track: null, dying: [], active: 0,
    place: '', heard: '', room: PLACES.yard, ears: false, duckEnd: 0, duckTo: 1, started: 0, stolen: 0, dropped: 0, alive: 0, baked: false, lag: 0 };
  hearWith(E, cfg.ears); return E;
}
/** Phone speakers, or headphones (cfg.ears; Settings). */
function hearWith(E, ears) {
  E.ears = ears === 'headphones'; if (!E.ears) return;
  try { for (let i = 0; i < EARS; i++) giveEar(E.ac, E.mix, E.strips[i]); } catch (e) { E.ears = false; }
}
/** A source lets go of the graph when its sound is over, and the last one of a voice takes the layers of the voice along:
 *  nothing stays behind for the collector to find in the middle of a fight. */
function watchOver(E, list, first, nodes) {
  let left = list.length - first; E.alive += left;
  for (let i = first; i < list.length; i++) list[i].onended = function () { this.onended = null; this.disconnect(); E.alive--; if (!--left) for (const n of nodes) n.disconnect(); };
}

// ---------- voices ----------
function steal(E, s, at) {
  s.in.gain.cancelScheduledValues(at); s.in.gain.setTargetAtTime(0, at, 0.006);
  for (let i = 0; i < s.src.length; i++) { try { s.src[i].stop(at + 0.04); } catch (e) { /* already stopped */ } }
  s.t1 = at + 0.04; s.fading = true; E.stolen++;
}
/** A free strip for a new voice, stealing the oldest of its group past `poly` or the least important when full. */
function claim(E, grp, poly, prio, at, ear) {
  let free = null, fit = false, same = 0, oldest = null, active = 0, victim = null;
  for (let i = 0; i < E.strips.length; i++) {
    const s = E.strips[i];
    if (s.t1 <= at) { if (!free || (!fit && !!s.ear === ear)) { free = s; fit = !!s.ear === ear; } continue; }
    if (s.fading) continue;
    active++;
    if (s.grp === grp) { same++; if (!oldest || s.t0 < oldest.t0) oldest = s; }
    if (!victim || s.prio < victim.prio || (s.prio === victim.prio && s.t0 < victim.t0)) victim = s;
  }
  E.active = active;
  if (!free) return null;
  if (same >= poly) steal(E, oldest, at);
  else if (active >= MAX_VOICES) { if (victim.prio > prio) return null; steal(E, victim, at); }
  return free;
}
/** The more is sounding, the lower the next sound of the world comes in, so a crowd is as loud as a duel and the
 *  limiter has little to do. What is mine keeps its level. */
const crowd = (active) => (active > 3 ? Math.pow(3 / active, 0.8) : 1);
function setStrip(s, at, g, lp, pan, ui, wet, round) {
  if (s.ear) { s.flat.gain.setValueAtTime(round ? 0 : 1, at); s.orb.gain.setValueAtTime(round ? EAR_GAIN : 0, at); }
  s.in.gain.cancelScheduledValues(at); s.in.gain.setValueAtTime(g, at);
  s.lp.frequency.setValueAtTime(lp, at); if (s.pan) s.pan.pan.setValueAtTime(pan, at);
  s.world.gain.setValueAtTime(ui ? 0 : 1, at); s.clean.gain.setValueAtTime(ui ? 1 : 0, at); s.send.gain.setValueAtTime(wet, at);
}
function playBuf(E, s, e, at, rate) {
  const n = E.ac.createBufferSource(); n.buffer = e.buf; n.playbackRate.value = rate;
  n.connect(s.in); n.start(at, e.head, e.len); s.src.push(n); watchOver(E, s.src, 0, NOTHING);
  return e.len / rate;
}
/** Start one voice at audio time `at`. o: vol, rate, pan, dur, kind, key (rate-limit key), grp and poly (at most poly
 *  voices of a group, the oldest gives way), prio; sp: spatial() or null. */
function startVoice(E, id, o, sp, at) {
  const def = DEFS[id] || EXTRA[id] || FALLBACK, bank = E.bank[id];
  if (!bank && !def.build) return false;
  const key = o.key || id, last = E.last.get(key);
  if (last !== undefined && Math.abs(at - last) < def.cool) { E.dropped++; return false; }
  const grp = o.grp || id, prio = o.prio != null ? o.prio : def.prio, round = !!sp && E.ears && prio > 0, s = claim(E, grp, o.poly || def.poly, prio, at, round);
  if (!s) { E.dropped++; return false; }
  E.last.set(key, at); E.started++;
  const e = bank ? bank[bank.length > 1 ? nextTake(E.turn[id] || (E.turn[id] = []), bank.length, E.k.rnd) : 0] : null;
  const stereo = e ? e.buf.numberOfChannels > 1 : !!def.st, ui = !!def.ui && !sp, rate = o.rate || 1, ear = round && !!s.ear;
  const level = (o.vol != null ? o.vol : 1) * (sp ? sp.gain * crowd(E.active) : 1) * (e ? e.gain : def.g) * (stereo || !s.pan || ear ? 1 : Math.SQRT2);
  setStrip(s, at, level, sp ? (ear ? sp.lpEar : sp.lp) : E.mix.open, sp ? sp.pan : o.pan || 0, ui, ui ? 0 : Math.min(1, (sp ? sp.wet * (def.wet < SMALL ? 0.5 : 1) : def.wet) * E.room.wet), ear);
  if (o.blunt) { s.in.gain.setValueAtTime(0, at); s.in.gain.linearRampToValueAtTime(level, at + BLUNT); }
  if (ear) aim(s, sp, E.ac);
  s.src = []; s.grp = grp; s.prio = prio; s.ui = ui; s.t0 = at; s.fading = false; s.px = sp && o.x != null ? o.x : null; s.pz = o.z || 0; s.py = o.y != null ? o.y : 1.3; s.inEar = ear;
  let dur;
  if (e) dur = playBuf(E, s, e, at, rate);
  else {
    const bus = gainNode(E.ac, 1); bus.connect(s.in); E.k.rate = rate; E.k.src = s.src; def.build(E.k, at, bus, o); watchOver(E, s.src, 0, [bus]);
    dur = def.len ? def.len(o) : def.dur;
  }
  s.t1 = at + dur + 0.02;
  if (def.duck) duck(E, lerp(1, def.duck, sp ? clamp(sp.gain * 2.5, 0, 1) : 1), dur * 0.45, at);
  return true;
}
/** Fade every voice of a group. */
function still(E, grp, at) {
  for (let i = 0; i < E.strips.length; i++) { const s = E.strips[i]; if (s.t1 > at && s.grp === grp && !s.fading) steal(E, s, at); }
}
/** Fade every world voice (leaving a match). */
function hush(E, at) {
  for (let i = 0; i < E.strips.length; i++) { const s = E.strips[i]; if (s.t1 > at && !s.ui && !s.fading) steal(E, s, at); }
}
/** Pull the music down to `to` for `hold` seconds; overlapping requests keep the deepest level and the latest end. */
function duck(E, to, hold, at) {
  if (to >= 1) return;
  const p = E.mix.duck.gain, busy = at < E.duckEnd;
  E.duckTo = busy ? Math.min(E.duckTo, to) : to; E.duckEnd = Math.max(E.duckEnd, at + hold);
  p.cancelScheduledValues(at); p.setTargetAtTime(E.duckTo, at, 0.04); p.setTargetAtTime(1, E.duckEnd, 0.35);
}

// ---------- music ----------
function newTrack(E, name, rec, dt, level) {
  const tr = { name, rec, dt, step: 0, next: 0, mark: -1, bus: gainNode(E.ac, level), fade: gainNode(E.ac, 0), keep: [], fx: [], echo: null, e: null, xf: 0, fn: null, dieAt: 0 };
  chain(tr.bus, tr.fade, E.mix.musicIn); return tr;
}
const FADE_IN = new Float32Array(33).map((_, i) => Math.sin(i / 32 * Math.PI / 2)), FADE_OUT = FADE_IN.slice().reverse();
/** One pass of a recorded loop, cross-faded (equal power) into the next so an imperfect loop point is never heard. */
function takeStep(E, tr, i, t) {
  const n = E.ac.createBufferSource(), g = gainNode(E.ac, 1), e = tr.e, p = g.gain;
  n.buffer = e.buf; chain(n, g, tr.bus); watchOver(E, [n], 0, [g]);
  if (i) p.setValueCurveAtTime(FADE_IN, t, tr.xf);
  p.setValueCurveAtTime(FADE_OUT, t + e.len - tr.xf, tr.xf);
  n.start(t, e.head, e.len);
}
function retire(E, tr, at) {
  const p = tr.fade.gain, v = p.value;
  p.cancelScheduledValues(at); p.setValueAtTime(v, at); p.setTargetAtTime(0, at, 0.45);
  for (const n of tr.keep) { try { n.stop(at + 3); } catch (e) { /* already stopped */ } }
  tr.dieAt = at + 3; E.dying.push(tr);
}
/** Cross-fade to a bed: 'menu' | 'match' | anything else for silence. A recorded take wins over the generated bed. */
function setMusic(E, name, at) {
  const cur = E.track, take = E.bank['mus_' + name], rec = !!take;
  if (cur && cur.name === name && cur.rec === rec) return;
  if (cur) retire(E, cur, at);
  E.track = null;
  if (!MUSIC[name]) return;
  let tr;
  if (rec) { const e = take[0]; tr = newTrack(E, name, true, 0, e.gain); tr.e = e; tr.xf = Math.min(2, e.len * 0.2); tr.dt = e.len - tr.xf; tr.fn = takeStep; }
  else { const m = MUSIC[name]; tr = newTrack(E, name, false, m.dt, m.g); tr.fn = m.step; m.start(E, tr, at); }
  tr.next = at + 0.05; tr.fade.gain.setValueAtTime(0, at); tr.fade.gain.linearRampToValueAtTime(1, at + 1.8);
  E.track = tr;
}
/** Schedule the current bed up to audio time `until` and free beds that have faded out. */
function tickMusic(E, until, now) {
  for (let i = E.dying.length - 1; i >= 0; i--) {
    const d = E.dying[i]; if (now < d.dieAt) continue;
    d.fade.disconnect(); for (const n of d.fx) n.disconnect(); E.dying.splice(i, 1);
  }
  const tr = E.track; if (!tr) return;
  if (tr.next < now) {                      // fell behind (a long frame): a loop restarts now, a pattern keeps its place
    if (tr.rec) tr.next = now + 0.03; else { const skip = Math.ceil((now + 0.03 - tr.next) / tr.dt); tr.step += skip; tr.next += skip * tr.dt; }
  }
  E.k.rate = 1; E.k.src = E.scratch;
  while (tr.next < until) { tr.fn(E, tr, tr.step, tr.next); tr.step++; tr.next += tr.dt; }
  watchOver(E, E.scratch, 0, NOTHING); E.scratch.length = 0;
}

// ---------- world position ----------
/** Where a world sound sits for a listener at (lx, lz) facing lyaw: gain, pan -1..1, low-pass Hz, reverb send, metres.
 *  `dull`: metres of air its recording has been through already. sy: its height (default: the ear's). Two speakers in a
 *  phone cannot tell front from back or up from down, so what is behind is softer, duller and more of the place than of
 *  itself, and what comes from below loses a little brightness; for headphones ex, ey, ez point the way and lpEar leaves
 *  that part to the panner. */
function spatial(lx, lz, lyaw, sx, sz, ref, out, dull, sy) {
  const d = dist2(lx, lz, sx, sz), rel = d > 0.05 ? angDiff(bearing(lx, lz, sx, sz), lyaw) * DEG : 0, dy = sy != null ? sy - EYE : 0;
  const back = (1 - Math.cos(rel)) / 2, near = Math.min(1, d / 1.5);                 // 0 in front, 1 directly behind
  const far = Math.sqrt(d * d + dy * dy), up = far > 0.3 ? dy / far : 0, air = clamp(19000 * Math.exp(-Math.max(0, d - (dull || 0)) / 26), 900, 19000);
  out.dist = d; out.pan = Math.sin(rel) * near * 0.95;
  out.gain = (1 - 0.22 * back) / (1 + Math.pow(d / ref, 1.4));
  out.lp = clamp(air * (1 - 0.89 * back * near) * (up < 0 ? 1 + 0.45 * up : 1), 900, 19000); out.lpEar = air;
  out.wet = clamp(0.1 + d / 70 + 0.1 * back * near, 0.1, 0.55);
  const flat = Math.sqrt(1 - up * up); out.ex = Math.sin(rel) * flat * near; out.ey = up; out.ez = -Math.cos(rel) * flat;
  return out;
}
/** What is still sounding stays where it is in the world while I turn. */
function follow(E) {
  const s = G.self, t = E.ac.currentTime; if (!s || Math.abs(angDiff(s.yaw, S.faced)) < 2.5) return;
  S.faced = s.yaw;
  for (let i = 0; i < E.strips.length; i++) {
    const q = E.strips[i]; if (q.px == null || q.fading || q.t1 < t + 0.1) continue;
    const sp = spatial(s.x, s.z, s.yaw, q.px, q.pz, REF, SP2, 0, q.py);
    if (q.inEar) aim(q, sp); else if (q.pan) q.pan.pan.setTargetAtTime(sp.pan, t, 0.02);
  }
}

// ---------- announcer queue (pure logic) ----------
const VO_STALE = 2.5, VO_GAP = 0.12, VO_REPEAT = 1.5, VO_MAX = 6;
const VO_PRIO = { win: 3, lose: 3, draw: 3, nade_near: 3, clutch: 3, flawless: 3, new_best: 3, behind: 2, side_l: 2, side_r: 2, double: 2, triple: 2, rampage: 2, unstoppable: 2, legendary: 2, first: 2, three: 2, two: 2, one: 2, go: 2 };
// countdown lines, warnings and calls about this very moment are worthless late
const VO_AGE = { three: 0.6, two: 0.6, one: 0.6, go: 0.8, nade_near: 0.7, behind: 1, side_l: 1, side_r: 1, nade_out: 1, flash_out: 1 };
/** One voice at a time; streak, countdown, warning and result lines jump the queue; lines that waited too long are dropped. */
function makeAnnouncer() {
  return {
    q: [], until: 0, lastLine: '', lastAt: -9,
    push(line, now) {
      if (line === this.lastLine && now - this.lastAt < VO_REPEAT) return false;
      this.lastLine = line; this.lastAt = now;
      const q = this.q, prio = VO_PRIO[line] || 1;
      if (q.length >= VO_MAX) {
        let low = 0; for (let i = 1; i < q.length; i++) if (q[i].prio < q[low].prio) low = i;
        if (q[low].prio > prio) return false;
        q.splice(low, 1);
      }
      q.push({ line, at: now, prio }); return true;
    },
    /** The line to start at `now`, or null while one is speaking or nothing fresh is waiting. */
    next(now) {
      const q = this.q; if (!q.length || now < this.until) return null;
      let keep = 0, best = -1;
      for (let i = 0; i < q.length; i++) {
        const e = q[i]; if (now - e.at > (VO_AGE[e.line] || VO_STALE)) continue;
        if (best < 0 || e.prio > q[best].prio) best = keep;
        q[keep++] = e;
      }
      q.length = keep; if (best < 0) return null;
      return q.splice(best, 1)[0].line;
    },
    hold(now, dur) { this.until = now + dur + VO_GAP; },
    /** Keep the voice back until `t` (never shortens a line that is being spoken). */
    wait(t) { if (t > this.until) this.until = t; },
    clear() { this.q.length = 0; this.until = 0; },
  };
}

// ---------- runtime state ----------
const S = {
  E: null, dead: false, tries: 0, triedAt: -1e9, hidden: false, wokeAt: -1e9, early: 0, inited: false, ctx: null, gauge: makeGauge(), lookAt: 0, lagAt: 0, looks: 0, faced: 0, shades: Array.from({ length: 6 }, () => ({ at: -9, x: 0, y: 0, z: 0, k: 0 })),
  ran: false, clock: -1, clockAt: 0, nudgeAt: 0, taps: 0, tapAt: 0, rebuilt: 0, bank: null, baked: false,   // see watch()
  now: 0, dt: 0, rnd: makeRng(90210), vo: makeAnnouncer(),
  musicWant: 'none', musicOn: null,
  pend: [], spare: [],                        // sounds waiting for their moment: {at, id, o}, and used records
  keys: new Map(),                            // rate-limit and group names per player, made once
  sight: 0, sightOf: '', lookEnd: 0, threwAt: -9, soakTo: null, soak: 0, soakAt: -9,
  packAsked: false, sfxAsked: false, tailAt: -9, saying: -9, saidLow: false, softAt: 0, soft: false, shotAt: -9, lobby: null, own: null, profile: null, sfx: null, decoders: null, packSeen: {}, decodeQ: [], decoding: false,
  trk: new Map(), turrets: new Map(),         // per-player stride / shield memory; last known turret positions
  stride: 0, foot: 1, beatAt: 0, shield: 0, shieldHit: -9, hp: 100, healing: false,
  low: false, ring: null, ringUntil: 0, ringFor: 2.8,
  cdN: 0, endN: 0, leftMax: 0, verdict: '', verdictAt: 0,
  stats: { by: {}, rec: {}, vo: [] },
};
const SP = { dist: 0, pan: 0, gain: 1, lp: 19000, wet: 0.1 }, SP2 = {}, LAYERS = { near: 1, mid: 0, far: 0 };
const CFG = { vol: 0, sfx: 0, voice: 0, music: 0 };
const ms = () => (typeof performance !== 'undefined' ? performance.now() : 0);
const ctor = () => (typeof window !== 'undefined' ? window.AudioContext || window.webkitAudioContext || null : null);
const offlineCtor = () => (typeof window !== 'undefined' ? window.OfflineAudioContext || window.webkitOfflineAudioContext || null : null);

function cfgNow() {
  const c = G.cfg || DEFAULT_CFG;
  for (const key in CFG) CFG[key] = typeof c[key] === 'number' ? c[key] : DEFAULT_CFG[key];
  return CFG;
}
function applyCfg() {
  const E = S.E; if (!E) return;
  const c = cfgNow(), m = E.mix, t = E.ac.currentTime;
  m.master.gain.setTargetAtTime(vol2(c.vol), t, 0.03); m.sfx.gain.setTargetAtTime(vol2(c.sfx), t, 0.03);
  m.voice.gain.setTargetAtTime(vol2(c.voice), t, 0.03); m.music.gain.setTargetAtTime(vol2(c.music), t, 0.03);
}
/** The engine when sound can be scheduled right now, else null. A context woken by a gesture needs a moment to run:
 *  the sound of that gesture is scheduled anyway, but only a few, so a context that starts late cannot burst. */
function live() {
  const E = S.E; if (!E || S.hidden) return null;
  if (E.ac.state === 'running') { S.early = 0; return E; }
  return ms() - S.wokeAt < 500 && S.early < EARLY_MAX ? E : null;
}
function resume(ac) { try { const p = ac.resume(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* refused: tried again */ } }
function wake() {
  const ac = S.E && S.E.ac; if (!ac || S.hidden || ac.state === 'running' || ac.state === 'closed') return;
  S.wokeAt = ms(); resume(ac);
}
/** iPhone: without this the ringer switch silences the page. Asked again after an interruption, which may undo it. */
function claimSession() {
  try { const a = navigator.audioSession; if (a && a.type !== 'playback') a.type = 'playback'; } catch (e) { /* not offered here */ }
}
function boot() {
  const AC = ctor(); let ac = null;
  S.triedAt = ms(); claimSession();
  try { ac = new AC({ latencyHint: 'interactive' }); } catch (e) { try { ac = new AC(); } catch (e2) { ac = null; } }
  try { if (ac) S.E = makeEngine(ac, { ...cfgNow(), ears: (G.cfg || DEFAULT_CFG).ears }); } catch (e) { S.E = null; }
  if (!S.E) {                                 // no audio device right now (a call, another app): the game goes on silent
    if (++S.tries >= BOOT_TRIES) S.dead = true;
    if (ac) { try { ac.close(); } catch (e) { /* nothing to close */ } }
    return;
  }
  const E = S.E;
  S.wokeAt = S.clockAt = ms(); S.clock = -1; S.ran = false;
  ac.onstatechange = () => { if (S.E === E && ac.state !== 'running') S.nudgeAt = Math.min(S.nudgeAt, ms() - NUDGE + 150); };
  if (S.bank) { E.bank = S.bank; E.baked = S.baked; }
  loadPack();
  setTimeout(() => { try { reverbOn(E, placeNow()); } catch (e) { /* the mix stays dry */ } }, 120);
  setTimeout(() => bake(E), 400);
}
const NUDGE = 1000, FROZEN = 1200;           // ms between tries to get the sound back; a clock that stands this long is stuck
/** A call, an alarm or another app takes the sound away without hiding the page: the context reads 'interrupted' or
 *  'suspended', or claims to run while its clock stands still. Every frame looks; what was running is asked for again
 *  once a second, and the next taps do what only a gesture may (unstick). */
function watch() {
  const E = S.E; if (!E || S.hidden) return;
  const ac = E.ac, t = ms();
  if (ac.state === 'running') { if (ac.currentTime !== S.clock) { S.clock = ac.currentTime; S.clockAt = t; S.taps = 0; S.ran = S.clock > 0; } }
  else if (S.ran && ac.state !== 'closed' && t - S.nudgeAt >= NUDGE) { S.nudgeAt = t; claimSession(); resume(ac); }
}
/** In a gesture, with a context that ran once and is stuck: first resume it (or stop and start a frozen one); if two
 *  more taps have not helped, build a new one. The sample bank moves over, so nothing is rendered again. */
function unstick() {
  const E = S.E, t = ms(); if (!E || !S.ran || S.hidden || t - S.clockAt < FROZEN || t - S.tapAt < 400) return;
  const ac = E.ac, frozen = ac.state === 'running'; S.tapAt = t;
  if (++S.taps < 3 && ac.state !== 'closed') {
    if (frozen) { try { const p = ac.suspend(); if (p && p.then) p.then(() => resume(ac), () => {}); } catch (e) { /* the next tap builds a new one */ } }
    return;
  }
  S.taps = 0; S.tries = 0; S.rebuilt++; S.bank = E.bank; S.baked = E.baked; S.E = null; S.musicOn = null; S.ring = null;
  try { const p = ac.close(); if (p && p.catch) p.catch(() => {}); } catch (e) { /* already gone */ }
  boot();
}
/** The page went out of sight or came back (tab, app switch, lock screen, back button). */
function onVisibility(e) {
  const gone = document.hidden || (e && e.type === 'pagehide') || false, ac = S.E && S.E.ac;
  if (gone !== S.hidden || gone) { S.vo.clear(); for (let i = S.pend.length - 1; i >= 0; i--) unpend(i); }
  S.hidden = gone; S.clockAt = ms();
  if (!ac || ac.state === 'closed') return;
  if (!gone) { if (S.ran) { claimSession(); resume(ac); } return; }
  try { const p = ac.suspend(); if (p && p.catch) p.catch(() => {}); } catch (err) { /* already stopped by the phone */ }
}

// ---------- sample bank: startup bake and recorded takes ----------
function render(off) {
  return new Promise((ok, fail) => {
    off.oncomplete = (e) => ok(e.renderedBuffer);
    try { const p = off.startRendering(); if (p && p.catch) p.catch(fail); } catch (e) { fail(e); }
  });
}
/** Render every fixed sound once, offline, and slice it into buffers: one node per voice after that. In batches of a
 *  few seconds of sound, one after another, so that no frame builds hundreds of nodes and no phone holds one huge
 *  render. Until its batch is done a sound is played by the live synth. */
const BATCH = 7;
function bake(E) {
  const OAC = offlineCtor(); if (!OAC || E.baked || E.baking) return;
  const sr = E.ac.sampleRate, queue = []; let next = 0;
  for (const id of SFX_IDS) { const d = DEFS[id]; if (!d.live && !coming(id)) for (let v = (E.bank[id] || []).length; v < (d.vars || 1); v++) queue.push(d); }
  let k = null; E.baking = true;
  const step = () => {
    const jobs = []; let t = 0.01;
    while (next < queue.length && (t < BATCH || !jobs.length)) { const d = queue[next++]; jobs.push({ d, at: Math.ceil(t * sr) / sr }); t += d.dur + 0.03; }
    if (!jobs.length) { E.baked = true; return; }
    let off;
    try {
      off = new OAC(2, Math.ceil(t * sr), sr); if (!k) k = makeKit(off, 2024); k.ac = off; k.src.length = 0;
      for (const j of jobs) { const g = gainNode(off, j.d.g); g.connect(off.destination); j.d.build(k, j.at, g, NONE); }
    } catch (e) { return; }                              // no offline rendering here: the live synth carries on
    render(off).then((big) => { for (const j of jobs) slice(E, big, j); setTimeout(step, 30); }, () => {});
  };
  step();
}
/** A variant is one draw of the noise, and a draw can come out hot or thin. None plays further than this from the
 *  design peak of its sound (dB): the ones inside it are left as they are. */
const VAR_DB = 2.5;
function slice(E, big, j) {
  const id = j.d.id, sr = big.sampleRate, have = E.bank[id];
  if (have && (have[0].rec || have.length >= (j.d.vars || 1))) return;       // a recorded take owns this id, or it is complete
  const n = Math.ceil(j.d.dur * sr), from = Math.round(j.at * sr), ch = j.d.st ? 2 : 1, buf = E.ac.createBuffer(ch, n, sr);
  let peak = 0;
  for (let c = 0; c < ch; c++) {
    const d = buf.getChannelData(c); d.set(big.getChannelData(c).subarray(from, from + n));
    for (let i = 0; i < n; i++) { const a = d[i] < 0 ? -d[i] : d[i]; if (a > peak) peak = a; }
  }
  const off = peak > 1e-4 && Number.isFinite(j.d.pk) ? 20 * Math.log10(peak) - j.d.pk : 0;
  (have || (E.bank[id] = [])).push({ buf, gain: Math.pow(10, (clamp(off, -VAR_DB, VAR_DB) - off) / 20), head: 0, len: j.d.dur, rec: false });
}
/** Ask for the two packs (either may be missing) and take whatever window.PT_AUDIO and window.PT_SFX hold. */
function loadPack() {
  if (S.packAsked || typeof document === 'undefined') return; S.packAsked = true;
  ingest(); script('audio-pack.js', ingest); loadSfx();
}
function script(src, done) {
  try {
    const s = document.createElement('script'); s.src = src; s.async = true;
    s.onload = done; s.onerror = () => {}; document.head.appendChild(s);
  } catch (e) { /* no takes: the synth covers everything */ }
}
/** The recorded sounds of the game. Asked for shortly after the page has loaded, so that they are usually here before
 *  the first gesture; only then are they decoded. */
function loadSfx() { if (S.sfxAsked || typeof document === 'undefined') return; S.sfxAsked = true; if (window.PT_SFX) ingest(); else script('sfx-pack.js', ingest); }
/** A take of this id is on its way: the synth stands in for it live, and is not baked. */
const coming = (id) => !!(S.sfx && S.sfx[id]);
/** A recorded take of this id can be played now. */
const ready = (E, id) => { const b = E.bank[id]; return !!b && b[0].rec; };
/** Somebody needs this one: decode it next. */
function hurry(id) {
  if (!coming(id)) return; const q = S.decodeQ;
  let to = 0; for (let i = 0; i < q.length; i++) if (q[i].id === id) { const j = q[i]; q.splice(i, 1); q.splice(to++, 0, j); }
}
/** Queue every take that is new, one job per take: {id, b64, sec, pk, soft} (sec 0: a voice or music take, or a stand-in
 *  of any length from PT_AUDIO, which wins over PT_SFX). */
function ingest() {
  if (!S.E || typeof window === 'undefined') return;
  const pack = window.PT_AUDIO, sfx = window.PT_SFX;
  if (pack && typeof pack === 'object') for (const id of Object.keys(pack)) { if (!S.packSeen[id] && typeof pack[id] === 'string') { S.packSeen[id] = true; S.decodeQ.push({ id, b64: pack[id], sec: 0 }); } }
  if (sfx && typeof sfx === 'object' && !S.sfx) {
    S.sfx = {}; const s = G.self, mine = [s && s.weapon].concat((s && s.slots) || []).filter((x) => typeof x === 'string');
    for (const id of decodeOrder(Object.keys(sfx), mine)) {
      const r = sfx[id]; if (!Array.isArray(r) || !Array.isArray(r[2]) || S.packSeen[id]) continue;
      S.sfx[id] = r[2].length; for (const t of r[2]) S.decodeQ.push({ id, b64: t[1], sec: t[0], head: +t[2] || 0, bar: +t[3] || 0.5, pk: r[0], soft: r[1] });
    }
    window.PT_SFX = null;                     // the text is large: each piece is let go once it is decoded
  }
  const late = (j) => (j.id.startsWith('mus_') ? 2 : j.id.startsWith('vo_') ? 1 : 0);
  S.decodeQ.sort((a, b) => late(a) - late(b));          // short sounds first, then the voice; long music decodes last
  decodeNext();
}
/** A decoder that gives buffers at a fixed rate, so that a phone running at 48 kHz (or 96) does not hold more than the
 *  recordings have. Phones that cannot do it decode at their own rate. */
function decoderAt(E, rate) {
  const D = S.decoders || (S.decoders = {}), OAC = offlineCtor();
  if (D[rate] === undefined) { try { D[rate] = OAC && rate < E.ac.sampleRate ? new OAC(1, 1, rate) : null; } catch (e) { D[rate] = null; } }
  return D[rate] || E.ac;
}
const DECODE_GAP = 8;                        // ms between two takes, so that no frame carries more than one
function decodeNext() {
  const E = S.E; if (S.decoding || !S.decodeQ.length) return;
  const job = S.decodeQ.shift(), id = job.id; let settled = false; S.decoding = true;
  const done = (buf) => {
    if (settled) return; settled = true;
    try { if (buf) { if (job.sec) addSfx(E, job, buf); else addTake(E, id, buf); } } catch (e) { /* a broken take: the synth stays */ }
    setTimeout(() => { S.decoding = false; decodeNext(); }, DECODE_GAP);
  };
  try {
    const b64 = job.b64, raw = atob(b64.slice(b64.indexOf(',') + 1)), bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    const ac = decoderAt(E, job.sec || id.startsWith('vo_') ? rateOf(id) : 1e9);
    const p = ac.decodeAudioData(bytes.buffer, done, () => done(null)); if (p && p.catch) p.catch(() => done(null));
  } catch (e) { done(null); }
}
/** Store a take of sfx-pack.js. Every decoder puts its own silence before an MP3, and the coder smears a blow over the
 *  milliseconds before it. The pack says how far the first sample within half of the peak (or another
 *  share of it, where that is surer) lies behind the true start: so the start is found to the sample, and the smear is cut away. Only what is heard is kept in memory. */
function addSfx(E, job, buf) {
  const d = buf.getChannelData(0), sr = buf.sampleRate, n = d.length; let peak = 0, i = 0;
  for (let j = 0; j < n; j++) { const a = d[j] < 0 ? -d[j] : d[j]; if (a > peak) peak = a; }
  if (peak < 0.002) return;
  const bar = peak * job.bar; while (i < n && d[i] < bar && d[i] > -bar) i++;
  const a = clamp(i - Math.round(sr * job.head / 1000), 0, n - 1), m = Math.min(Math.ceil(job.sec * sr), n - a), cut = E.ac.createBuffer(1, m, sr), out = cut.getChannelData(0);
  out.set(d.subarray(a, a + m)); const fade = Math.min(m, Math.round(sr * 0.0003)); for (let j = 0; j < fade; j++) out[j] *= j / fade;
  const e = { buf: cut, gain: Math.pow(10, job.pk / 20) / 0.92, head: 0, len: m / sr, rec: true };
  const have = E.bank[job.id]; if (have && have[0].rec) have.push(e); else E.bank[job.id] = [e];
  if (job.id === 'mus_' + S.musicOn) S.musicOn = null;      // the recorded bed takes over from the made one
}
/** Store a decoded take: trimmed of silence, levelled to the synth it replaces (or the voice / music target). */
function addTake(E, id, buf) {
  const sr = buf.sampleRate, n = buf.length, hop = n > sr * 8 ? 4 : 1; let peak = 0, sum = 0, cnt = 0, first = n, lastI = 0;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i += hop) {
      const a = Math.abs(d[i]); if (a > peak) peak = a;
      if (a > 0.004) { sum += a * a; cnt++; if (i < first) first = i; if (i > lastI) lastI = i; }
    }
  }
  if (peak < 0.002 || lastI <= first) return;           // an empty take: keep the synth
  const rms = Math.sqrt(sum / cnt), def = DEFS[id], loop = id.startsWith('mus_');       // a loop keeps its exact length
  const head = loop ? 0 : Math.max(0, first / sr - 0.005), len = loop ? n / sr : Math.min(n / sr, lastI / sr + 0.03) - head;
  const want = def ? Math.pow(10, def.pk / 20) / peak : (loop ? MUSIC_RMS : VOICE_RMS) / rms;
  E.bank[id] = [{ buf, gain: clamp(Math.min(want, 0.9 / peak), 0.1, 6), head, len, rec: true }];
  if (id === 'mus_' + S.musicOn) S.musicOn = null;       // re-apply so the take replaces the generated bed
}

// ---------- playing ----------
function count(table, id) { table[id] = (table[id] || 0) + 1; }
const HIT_GAP = 0.02, BLUNT = 0.03;          // o.blunt: a sound without its first crack comes up in this time (s)
const DUE = 0.002;                           // the soonest a sound can be asked for (seconds from now)
/** Play a sound now, or `wait` seconds from now to the sample. With o.x / o.z it is a world sound: attenuated, panned,
 *  filtered, dulled by what stands between, and (far away) late. o.y: its height. o.away: so many metres off, and nobody
 *  knows where: as far as that, from the middle. o.lag: how late the news of it already is (s). */
function emit(id, o, arrived, wait) {
  const E = live(); if (!E) return false;
  if (coming(id) && !ready(E, id)) hurry(id);
  let def = DEFS[id] || EXTRA[id], sp = null;
  if (!(def && def.build) && !E.bank[id]) { id = INSTEAD[id]; def = DEFS[id]; if (!def) return false; }       // no recording yet: the nearest thing that can be made
  if (o.x != null && o.z != null) {
    const s = G.self, lx = s ? s.x : 0, lz = s ? s.z : 0, y = o.y != null ? o.y : 1.3;
    sp = spatial(lx, lz, s ? s.yaw : 0, o.x, o.z, (def && def.ref) || REF, SP, def && def.dull, y);
    if (sp.dist > HEAR) return false;
    if (!arrived && sp.dist > 12 && !(o.lag >= sp.dist / SOUND_SPEED)) { later(Math.max(0, Math.min(sp.dist / SOUND_SPEED, MAX_LAG) - (o.lag || 0)), id, o); return true; }
    if (sp.dist > 1) { const k = between(o.x, y, o.z); if (k > 0) { muffle(sp, k); sp.lpEar = Math.min(sp.lpEar, sp.lp); } }
  } else if (o.away > 0) sp = spatial(0, 0, 0, 0, -o.away, (def && def.ref) || REF, SP, def && def.dull, 1.3);
  if (!startVoice(E, id, o, sp, E.ac.currentTime + DUE + (wait > 0 ? wait : 0))) return false;
  if (E.ac.state !== 'running') S.early++;
  count(S.stats.by, id); if (E.bank[id] && E.bank[id][0].rec) count(S.stats.rec, id);
  return true;
}
const FIELDS = ['x', 'y', 'z', 'vol', 'rate', 'pan', 'dur', 'kind', 'part', 'key', 'grp', 'poly', 'prio', 'away', 'blunt', 'lag'];
function fill(to, o) { for (let i = 0; i < FIELDS.length; i++) to[FIELDS[i]] = o[FIELDS[i]]; return to; }
/** Options for a sound that is played at once: one record used again and again, so a firefight leaves no litter. */
const ONE = fill({}, NONE);
function opt(vol, rate, x, z) { fill(ONE, NONE); ONE.vol = vol; ONE.rate = rate; ONE.x = x; ONE.z = z; return ONE; }
/** ... `delay` seconds after the frame that asks for it: G.now, the clock of the picture. S.now is set last in a frame,
 *  so what happens in one would be timed from the frame before. */
function later(delay, id, o) {
  if (!live()) return;
  const p = S.spare.pop() || { at: 0, id: '', o: {} }; p.at = Math.max(S.now, G.now || 0) + delay; p.id = id; fill(p.o, o); S.pend.push(p);
}
function unpend(i) { const p = S.pend[i], top = S.pend.pop(); if (i < S.pend.length) S.pend[i] = top; S.spare.push(p); return p; }
const AHEAD = 0.12;
/** What falls due in the next AHEAD seconds is handed to the audio clock now, for its own moment: a step of the hands sits
 *  where the picture has it, and one long frame does not make it late. E.lag: what the phone's output is behind the picture. */
function firePending(now) {
  const lag = S.E ? S.E.lag : 0;
  for (let i = S.pend.length - 1; i >= 0; i--) {
    const wait = S.pend[i].at - now - lag; if (wait > AHEAD) continue;
    const p = unpend(i); if (wait > -0.5) emit(p.id, p.o, true, wait);
  }
}
/** My hands do one thing at a time: what they were doing falls silent, and so does what they were about to do. */
function handsOff() {
  for (let i = S.pend.length - 1; i >= 0; i--) if (S.pend[i].o.grp === 'hands') unpend(i);
  const E = live(); if (E) still(E, 'hands', E.ac.currentTime);
}
function hands(id, dur, kind, delay, part) {
  const o = opt(1, 1); o.dur = dur; o.kind = kind; o.part = !!part; o.grp = 'hands'; o.poly = 1;
  if (delay) later(delay, id, o); else emit(id, o);
}
/** The hands as recorded steps (takes.js), each at its moment. False while a take is missing: then the synth of the whole
 *  action plays instead, and what is missing is decoded next. o.x, o.z: somebody else's hands. */
function steps(plan, o) {
  const E = live(); if (!E) return false; let all = true;
  for (let i = 0; i < plan.length; i++) if (!ready(E, plan[i].id)) { hurry(plan[i].id); all = false; }
  if (!all) return false;
  for (let i = 0; i < plan.length; i++) {
    const p = plan[i]; opt((o ? o.vol : 1) * p.vol * (0.91 + S.rnd() * 0.18), p.rate * (0.98 + S.rnd() * 0.04), o ? o.x : null, o ? o.z : null); if (o) ONE.away = o.away; ONE.grp = o ? 'hands@' + o.key : 'hands'; ONE.poly = 3; if (o) { ONE.y = 1.2; ONE.prio = 2; ONE.key = p.id + o.key; }
    if (p.at < 0.012) emit(p.id, ONE); else later(p.at, p.id, ONE);
  }
  return true;
}
/** What a shot leaves behind once it is out: the open air answering, and the case landing on what is there. Only with
 *  recordings, and each kind in a group of its own, so that full auto holds two tails and not twenty. */
function aftermath(id, x, z) {
  const E = live(), g = GUNS[id], tail = g && 'tail_' + g.cls; if (!E || !g) return;
  const mine = x == null;
  if (g.air && E.place !== 'room' && ready(E, tail)) { const o = opt(g.air * (E.place === 'field' ? 1.25 : 1) * (mine ? (S.now - S.tailAt < 0.2 ? 0.55 : 1) : 0.7), 0.96 + S.rnd() * 0.08, x, z); o.grp = mine ? 'tail' : 'tail@'; o.poly = mine ? 2 : 1; o.key = mine ? 'tail' : 'tail@'; emit(tail, o); if (mine) S.tailAt = S.now; }   // under full auto it steps back
  if (!mine) return;
  const shed = shedId(id, softBy() ? 'cloth' : ground(G.world, E.place)); if (!shed || !ready(E, shed)) return;
  const o = opt((g.air ? 0.8 : 1) * (0.7 + S.rnd() * 0.4), (g.cls === 'heavy' ? 0.82 : g.cls === 'mid' ? 0.94 : 1.1) + S.rnd() * 0.12); o.pan = 0.25 + S.rnd() * 0.45; o.key = 'case'; o.grp = 'case';
  later((BOLT[id] ? BOLT[id][0] + 0.55 : id === 'scatter' ? 0.75 : 0.44) + S.rnd() * 0.09, shed, o);
}
/** Is there a sofa or a bed close on my right, where the cases fall? Asked now and then of the real room. */
const RIGHT = [0, 0, 0], THERE = { t: Infinity, n: [0, 1, 0], soft: false, flat: true };
function softBy() {
  const R = roomNow(), s = G.self; if (!R || !R.mapped || typeof R.wall !== 'function' || !s) return false; if (S.now < S.softAt) return S.soft;
  S.softAt = S.now + 1; const a = (s.yaw + 70) * DEG; RIGHT[0] = Math.sin(a) * 0.8; RIGHT[1] = -0.6; RIGHT[2] = -Math.cos(a) * 0.8;
  try { S.soft = R.wall(RIGHT, 2.2, THERE) < 2.2 && !!THERE.soft; } catch (e) { S.soft = false; } return S.soft;
}
/** Somebody's step, magazine or shot close by while the announcer speaks: the voice goes 3 dB under it for a moment. */
function giveWay(E) {
  if (S.now > S.saying) return; const p = E.mix.under.gain, t = E.ac.currentTime;
  p.cancelScheduledValues(t); p.setTargetAtTime(0.7, t, 0.012); p.setTargetAtTime(1, t + 0.35, 0.12);
}
/** Start the next announcer line when the voice is free. */
function announce(E, now) {
  const line = S.vo.next(now); if (!line) return;
  const take = E.bank['vo_' + line]; if (!take || cfgNow().voice <= 0) return;
  const e = take[0], at = E.ac.currentTime + 0.01, n = E.ac.createBufferSource();
  const g = gainNode(E.ac, e.gain); n.buffer = e.buf; chain(n, g, E.mix.voice); n.start(at, e.head, e.len); watchOver(E, [n], 0, [g]); S.saying = now + e.len;
  duck(E, 0.4, e.len + 0.25, at); S.vo.hold(now, e.len);
  S.stats.vo.push(line); if (S.stats.vo.length > 32) S.stats.vo.shift();
}

// ---------- game glue ----------
function resetMatch() {
  for (let i = S.pend.length - 1; i >= 0; i--) unpend(i);
  S.trk.clear(); S.turrets.clear(); S.vo.clear();
  S.stride = 0; S.beatAt = 0; S.shield = 0; S.ringUntil = 0; S.cdN = 0; S.endN = 0; S.leftMax = 0; S.verdictAt = 0;
  S.saidLow = false; S.saying = -9; S.keys.clear(); S.sight = 0; S.lookEnd = 0; S.soakTo = null;
  if (S.E) S.E.last.clear();
}
const posX = (p) => (p.rx != null ? p.rx : p.x), posZ = (p) => (p.rz != null ? p.rz : p.z);
/** Where somebody else is heard -> { x, z }, or { away } when nobody knows: a real person is where the camera has him or where he is worked out to be (SPEC 13.24). */
const AT = {};
function spot(p) {
  if (!Where.real(p)) { AT.x = posX(p); AT.z = posZ(p); AT.away = undefined; return AT; }
  const w = Where.of(p, G.now), s = G.self; AT.x = AT.z = AT.away = undefined;
  if (w.sure && s) { AT.x = s.x + Math.sin(w.yaw * DEG) * w.dist; AT.z = s.z - Math.cos(w.yaw * DEG) * w.dist; } else AT.away = w.dist; return AT;
}
/** A shot of a friend is heard twice when he stands beside me: from his own phone at once and from mine after the line. So near by, mine comes softer and without its crack (headphones hear only mine). */
const CLOSE = 8, CLOSE_VOL = 0.5;
/** How late the news of what a real person does is when it gets here (s): my half of the line, and his, as long as mine. */
const lineLag = (by) => { const ms = (G.net && G.net.ping) || 0; return Math.min(0.3, ms / (by === 'host' ? 2000 : 1000)); };
/** Play at a player's position, or centred when it is me. */
function atPlayer(id, sound, o) {
  const p = G.players.get(id); if (!p) return;
  if (p.isMe || id === G.meId) emit(sound, o); else emit(sound, { ...o, ...spot(p) });
}
/** Names for the reports of one other player's blaster: [rate-limit key, group]. */
function shotNames(by, id) {
  let k = S.keys.get(by); if (!k) S.keys.set(by, k = {});
  return k[id] || (k[id] = [id + by, id + '@', 'far' + by, 'mid' + by]);
}
/** Sounds of the hands per weapon family: how it is drawn, which reload it has, and the pitch of its empty click. */
const HANDS = {
  rifle: { draw: 'swap', load: 'cell', dry: 1 }, smg: { draw: 'swap', load: 'cell', dry: 1.1 }, sidearm: { draw: 'draw_side', load: 'slide', dry: 1.25 },
  sniper: { draw: 'draw_sniper', load: 'cell', dry: 0.88 }, shotgun: { draw: 'draw_shotgun', load: 'pump', dry: 0.82 },
  heavy: { draw: 'draw_heavy', load: 'lid', dry: 0.68 }, blade: { draw: 'draw_blade', load: '', dry: 1 },
};
/** Bolt actions: seconds after the shot at which the hand works the bolt, and how fast (the timing of the models). */
const BOLT = { longshot: [0.34, 1], skylark: [0.24, 1.19] };
const LOOK_T = 2.5;                          // how long looking a blaster over takes
function lookOver(now) {
  const s = G.self; if (!s || !s.alive || now < S.lookEnd || now < s.reloadUntil || now < s.drawUntil) return;
  S.lookEnd = now + LOOK_T; if (!steps(inspectPlan(s.weapon))) hands('inspect');
}
/** Something with more point to it than looking the blaster over. */
function busy() { if (S.lookEnd > S.now) handsOff(); S.lookEnd = 0; }
/** My own action is centred; anyone else's comes from `pos` ([x, y, z]) or their player position. */
function actor(e, sound, pos, o) {
  if (e.mine) emit(sound, o); else if (pos) emit(sound, { ...o, x: pos[0], z: pos[2] }); else atPlayer(e.by, sound, o);
}
/** Two quick notes, like a radio call sign: rising for news (a drop, the zone moving), falling for a time warning. */
function chirp(rate, step) {
  emit('beep', { vol: 0.45, rate, key: 'chirp' }); later(0.11, 'beep', { vol: 0.45, rate: rate * step, key: 'chirp2' });
}
/** A shot that passes close to my head without hitting me. */
function whiz(e) {
  const s = G.self, o = e.o, d = e.d; if (!s || !s.alive || !o || !d) return;
  if (e.hit && e.hit.kind === 'player' && e.hit.id === G.meId) return;
  if (e.sure !== undefined && (e.sure !== SEEN || (G.players.get(e.by) || NONE)._told)) return;      // a friend: GPS does not know where his round went. His camera does (near); until it has told a first one, mine, if it has him
  const along = (s.x - o[0]) * d[0] + (EYE - o[1]) * d[1] + (s.z - o[2]) * d[2];
  if (along < 3 || along > (e.len || 0) - 0.2) return;
  const cx = o[0] + d[0] * along, cy = o[1] + d[1] * along, cz = o[2] + d[2] * along, miss = Math.hypot(cx - s.x, cy - EYE, cz - s.z);
  if (miss < WHIZ_R) emit('whiz', opt(1.15 - 0.5 * miss / WHIZ_R, 0.9 + S.rnd() * 0.25, cx, cz));
  const g = GUNS[e.w]; if (g && g.air && g.cls !== 'light' && miss < SNAP_R) emit('snap', opt(1 - 0.75 * miss / SNAP_R, 0.92 + S.rnd() * 0.16, cx, cz));   // faster than sound: it cracks as it goes by
}
/** A shot ends on something real: heard there, as what it is, a moment after the report. */
function meets(e, vol) {
  const p = e.hit.p, o = opt(vol * (e.pellet ? 0.6 : 1) * (0.85 + S.rnd() * 0.25), 0.93 + S.rnd() * 0.14, p[0], p[2]); o.y = p[1];
  o.key = o.grp = 'wall'; o.poly = 3; later(0.02 + Math.min(0.1, (e.len || 0) / 400), wallId(e.hit, ground(G.world, S.E ? S.E.place : '')), o);
}
/** A thrown thing lands and skips once more. Recordings only. */
function bounces(e) {
  const at = e.dur > 0 ? e.dur : 0.8, hard = ground(G.world, S.E ? S.E.place : '') !== 'grass' ? 1 : 0.35, o = { x: e.to[0], z: e.to[2] };
  if (e.knocks) { e.knocks.forEach((k, i) => later(k.t, 'bounce', { x: k.x, z: k.z, vol: hard * Math.min(1, k.v / 4), rate: 1 + 0.08 * i, key: 'bounce' + (i + 1) })); return; }      // in a real room: when and where it does knock
  later(at, 'bounce', { ...o, vol: hard, rate: 1, key: 'bounce1' }); later(at + 0.24, 'bounce', { ...o, vol: 0.45 * hard, rate: 1.12, key: 'bounce2' }); later(at + 0.38, 'bounce', { ...o, vol: 0.2 * hard, rate: 1.2, key: 'bounce3' });
}
function strike(e) {
  const to = e.to; if (!to) return;
  const warn = e.dur || GADGETS.strike.warn, n = GADGETS.strike.blasts, gap = GADGETS.strike.spreadT / n;
  emit('strike_siren', { x: to[0], z: to[2], dur: warn });
  for (let i = 0; i < n; i++) later(Math.max(0, warn + i * gap - 0.8), 'strike_fall', { x: to[0], y: 12, z: to[2], rate: 0.92 + 0.08 * i, key: 'fall' + i });
}
function findTurret(id) {
  const list = G.ents.turrets || [];
  for (let i = 0; i < list.length; i++) if (list[i].id === id) return list[i];
  return S.turrets.get(id) || null;
}
/** Did I win? Decided here from the result; the client's own win / lose / draw line overrides it when it arrives. */
function verdict(r) {
  const w = r && r.winner, me = G.players.get(G.meId);
  if (!w || w.draw) return 'draw';
  if (r.mode === 'horde') return r.reason === 'wiped' ? 'lose' : 'win';
  if (MODES[r.mode] && MODES[r.mode].teams) return me && me.team === w.team ? 'win' : 'lose';
  return w.id === G.meId ? 'win' : 'lose';
}
function stinger() {
  S.verdictAt = 0; emit('go', { vol: 0.7, rate: 0.75, key: 'horn' });
  if (S.verdict !== 'draw') later(STING, S.verdict, NONE);
}
const SHOT_ID = {}; for (const id of Object.keys(WEAPONS)) SHOT_ID[id] = 'shot_' + id;
const BOOMS = { nade: [1, 1], rocket: [0.95, 1.12], strike: [1.15, 0.86], turret: [0.6, 1.5] };   // [volume, pitch]

const STREAK_NEWS = 3;
/** Lines that are not said: the tag has told them already. */
const TOLD = new Set(['first', 'double', 'headshot', 'payback']);
const ON = {
  phase({ from, to }) {
    if (to !== 'play') stepBack(false);
    if (to === 'countdown') { resetMatch(); setTimeout(settle, 0); S.musicWant = 'none'; S.lobby = null; return; }
    if (to === 'play') { S.musicWant = 'match'; if (from === 'countdown' && !Sound.say('go')) emit('go', NONE); return; }
    S.musicWant = 'menu';
    if (to === 'end') return;                 // the last tag still gets its confirm; the world rings out
    for (let i = S.pend.length - 1; i >= 0; i--) unpend(i);
    if (S.E) hush(S.E, S.E.ac.currentTime);
  },
  cfg(e) { applyCfg(); if (e && e.key === 'ears' && S.E) hearWith(S.E, (G.cfg || DEFAULT_CFG).ears); },
  pause({ on }) { const E = S.E; if (E) E.mix.world.gain.setTargetAtTime(on && G.role === 'solo' ? 0 : 1, E.ac.currentTime, 0.03); },
  shot(e) {
    const w = WEAPONS[e.w]; if (!w || w.melee) return;
    const id = SHOT_ID[e.w];
    if (!e.mine) {
      if (e.o) {                                // near: its own report; further off the one recorded there, of its calibre
        const s = G.self, E = live(), g = GUNS[e.w] || GUNS.pulse, lost = e.sure === 0, d = lost ? spaceOf(G.set).fight : s ? dist2(s.x, s.z, e.o[0], e.o[2]) : 0, lag = e.sure === undefined ? 0 : lineLag(e.by), beside = e.sure === SEEN && d <= CLOSE && !!E && !E.ears, n = shotNames(e.by, id), L = layers(d, LAYERS);
        const mid = midId(e.w), far = farId(e.w); if (!g.air || !E || !ready(E, far) || !ready(E, mid)) { L.near = 1; L.mid = L.far = 0; }
        if (E && d < 16) giveWay(E);
        const rate = 0.97 + S.rnd() * 0.06, put = (what, v, key, grp, poly, prio) => { if (v < 0.08) return; const o = opt(beside ? v * CLOSE_VOL : v, rate, lost ? null : e.o[0], e.o[2]); if (lost) o.away = d; o.blunt = beside; o.lag = lag; o.y = e.o[1]; o.key = key; o.grp = grp; o.poly = poly; o.prio = prio; emit(what, o); };
        put(id, L.near, n[0], n[1], undefined, 2); put(mid, L.mid, n[3], 'mid@', 3, 2); put(far, L.far, n[2], 'far@', 3, 1);
        if (L.near > 0.3 && d > 2 && !beside && !lost) aftermath(e.w, e.o[0], e.o[2]);
      }
      const t = S.trk.get(e.by); if (t) t.heard = S.now;
      whiz(e); if (e.hit && e.hit.real) meets(e, 0.8); return;
    }
    if (e.hit && (e.hit.real || (G.world === 'ar' && e.hit.kind === 'world'))) meets(e, 1);      // the ground out there too, which needs no finder
    // no two shots are the same: a take of its own, a hair of pitch, a hair of level, and the first after a rest a little fuller
    const r = opt((0.93 + S.rnd() * 0.11) * (S.now - S.shotAt > 0.6 ? 1.04 : 1), 0.982 + S.rnd() * 0.036); if (S.E && ready(S.E, id)) r.poly = 2;       // a recording rings on: the round after next cuts it
    if (!emit(id, r)) return;
    S.shotAt = S.now; busy(); aftermath(e.w);
    const left = G.self && G.self.ammo ? G.self.ammo[e.w] : null, fam = HANDS[w.fam], bolt = BOLT[e.w], last = left === 0 ? lastRound(e.w) : null;
    if (last && ready(S.E, last.id)) { const o = opt(1, last.rate); o.grp = 'hands'; o.poly = 2; later(last.at, last.id, o); }      // the last one: the action stays open, and it is heard
    else if (left != null && left <= Math.max(1, w.mag * 0.2)) { const o = opt(0.75, 1.25 * fam.dry); o.key = 'low'; later(0.045, 'dry', o); }   // the magazine is running out: after the blow, where a phone still plays it
    if (GUNS[e.w] && GUNS[e.w].load === 'shell' && left !== 0) { const o = opt(1, 1); o.grp = 'hands'; o.poly = 2; later(0.2, 'pump', o); }      // the recorded blast has no action in it
    if (bolt && left !== 0) { const o = opt(1, bolt[1]); o.grp = 'hands'; o.poly = 1; later(bolt[0], 'bolt', o); }
    if (e.hit && e.hit.kind === 'turret') emit('hit', opt(0.7, 0.7));
  },
  /** The blade: the cut, then what became of it. A heavy one of mine is told at the press and lands `wind` s later. */
  swing(e) {
    const wind = e.mine && e.heavy ? (e.wind != null ? e.wind : WIND) : 0, h = e.hit, what = h ? 'blade_hit' : 'blade_miss';
    const vol = !h ? 1 : h.kind === 'player' || h.kind === 'turret' ? (e.heavy ? 1.1 : 0.85) : 0.55, rate = (e.heavy ? 0.82 : 1) * (h && h.kind !== 'player' ? 1.35 : 1);
    if (e.mine) { busy(); emit(e.heavy ? 'blade_heavy' : 'blade_quick', opt(1, 0.96 + S.rnd() * 0.08)); later(wind + 0.06, what, opt(vol, rate)); return; }
    const p = G.players.get(e.by); if (!p) return;
    const q = spot(p), o = opt(e.heavy ? 1.2 : 1, e.heavy ? 0.72 : 1, q.x, q.z); o.away = q.away; o.key = shotNames(e.by, 'blade')[0]; emit('blade_quick', o);
    if (h) { const b = opt(vol, rate, q.x, q.z); b.away = q.away; emit('blade_hit', b); }
  },
  inspect(e) { if (e && e.mine !== false) lookOver(S.now); },
  /** A friend's round went past me, as their camera saw it (SPEC 6.1.3): the whistle on that side, and the crack of what flies faster than sound. */
  near(e) {
    const g = GUNS[e.w]; emit('whiz', opt(1.15 - 0.5 * Math.min(1, e.miss / WHIZ_R), 0.9 + S.rnd() * 0.25, e.x, e.z));
    if (g && g.air && g.cls !== 'light' && e.miss < SNAP_R) emit('snap', opt(1 - 0.75 * e.miss / SNAP_R, 0.92 + S.rnd() * 0.16, e.x, e.z));
  },
  /** My shot is at a friend (SPEC 13.20), and nobody has said yet what it did: short and dull, as a round goes into cloth, and at once, behind the crack of the shot. */
  maybe() { emit('wall_soft', opt(0.75, 0.95 + S.rnd() * 0.1), false, HIT_GAP); },
  /** My shot is at a friend who is just back in, and does not count: a low tick, nothing of the crisp one of a hit. */
  soaked() { emit('hit_shield', opt(0.45, 0.7), false, HIT_GAP); },
  /** Body, head, a shield that held, a shield I just broke, a tag: five different answers, one at a time, and each a
   *  moment behind the crack of the shot that would swallow it. */
  hitconfirm(e) {
    if (e.to != null && !G.players.has(e.to) && findTurret(e.to)) return;      // a turret: the shot already ticked
    const soak = S.soakTo === e.to && S.now - S.soakAt < 0.05 ? S.soak : 0; S.soakTo = null;
    if (e.kill) { emit('tagged', opt(1, e.head ? 1.1 : 1), false, HIT_GAP); return; }            // the tag leads: one dry blow, and no tick under it
    emit(e.head ? 'hit_head' : soak === 1 ? 'hit_shield' : 'hit', opt(1, (e.zone === 'legs' ? 0.88 : 1) * (0.97 + S.rnd() * 0.06)), false, HIT_GAP);
    if (soak === 2) emit('hit_break', NONE, false, HIT_GAP);
  },
  damage(e) {
    if (!e.me) {
      if (!e.mine || !(e.absorbed > 0)) return;
      const p = G.players.get(e.to), t = S.trk.get(e.to), broke = !!p && !(p.shield > 0);
      S.soakTo = e.to; S.soak = broke ? 2 : 1; S.soakAt = S.now;
      if (broke && t) t.shield = 0;           // my own confirm says it: eachPlayer need not say it again
      return;
    }
    const s = G.self, soft = e.absorbed > 0 && (e.hp != null ? e.hp >= S.hp : !(e.amt > 0));
    if (e.absorbed > 0) S.shieldHit = S.now;
    if (e.hp != null) S.hp = e.hp;
    emit('hurt', { vol: soft ? 0.5 : clamp(0.65 + (e.amt || 0) / 80, 0.65, 1.2), rate: soft ? (S.E && ready(S.E, 'hurt') ? 1.25 : 1.7) : 1,
      pan: s && e.fromYaw != null ? Math.sin(angDiff(e.fromYaw, s.yaw) * DEG) * 0.7 : 0 });
    // a phone that cannot buzz (an iPhone): the same blow again, slower, so that it has a body between 90 and 200 Hz
    if (!soft && !(typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function')) emit('hurt', { vol: (e.amt || 0) >= 30 ? 1.1 : 0.8, rate: S.E && ready(S.E, 'hurt') ? 0.6 : 1.2, key: 'body' });
  },
  kill(e) {
    if (e.me) { S.ringUntil = 0; handsOff(); emit('out', NONE); setTimeout(settle, 1700); return; }
    if (e.mine) emit('tagged', opt(1, e.head ? 1.1 : 1));
    const p = G.players.get(e.to);
    if (p && p.boss) { emit('boom', { x: posX(p), z: posZ(p), vol: 1.15, rate: 0.72 }); later(0.35, 'level_up', { vol: 0.8, key: 'bossdown' }); return; }   // a boss goes down with a blast and a fanfare
    if (p && !Where.real(p) && !emit('fall', { x: posX(p), z: posZ(p), rate: 0.94 + S.rnd() * 0.12, prio: 2 })) emit('shield_break', { x: posX(p), z: posZ(p), vol: 0.5, rate: 1.25, prio: 1 });   // gear and weapon hit the ground; nothing falls off somebody real
  },
  /** Three in a row and more is news: a second blow and the voice. Two are told by the tag itself. */
  streak(e) { if (!((e.n || 0) >= STREAK_NEWS)) return; later(0.26, 'kill', { vol: 0.8, rate: 1.05 + Math.min(e.n, 10) * 0.03, key: 'streak' }); if (e.line) Sound.say(e.line); },
  spawn(e) { if (G.phase !== 'play') return; if (e.me) emit('back', NONE); else { const p = G.players.get(e.id), at = Where.real(p) ? spot(p) : e; emit('respawn', { x: at.x, z: at.z, away: at.away, vol: at.away ? 0.4 : 0.6, prio: 1 }); } },
  reload(e) {
    const w = WEAPONS[e.w], dur = e.dur || (w ? w.reload : 2), kind = w ? HANDS[w.fam].load : 'cell';
    const left = e.mine && G.self && G.self.ammo ? G.self.ammo[e.w] || 0 : 0, plan = GUNS[e.w] ? reloadPlan(e.w, dur, left) : null, p = e.mine ? null : G.players.get(e.by);
    if (e.mine) { S.lookEnd = 0; handsOff(); if (!plan || !steps(plan)) hands('reload', dur, kind, 0, left > 0); }
    else if (!plan || !p || !steps(plan.filter((s) => s.id !== 'cloth' && s.id !== 'sling'), { ...spot(p), vol: 1.25, key: e.by })) atPlayer(e.by, 'reload', { dur, kind, vol: 0.7, prio: 1, key: 'reload' + e.by });
  },
  swap(e) {
    const w = WEAPONS[e.w]; if (!e.mine || !w) return;
    S.lookEnd = 0; S.sight = 0; S.sightOf = w.id; handsOff(); const D = e.draw > 0 ? e.draw : w.draw; if (!steps(drawPlan(w.id, D))) hands(HANDS[w.fam].draw, D);
  },
  dry() { const w = G.self && WEAPONS[G.self.weapon]; busy(); emit('dry', opt(1, w ? HANDS[w.fam].dry : 1)); },
  /** My own grenade by hand (SPEC 14.14): heard as the hands do it. The host's `gadget` follows with the flight. */
  prime(e) {
    if (!e || !e.mine) return;
    if (e.op === 'start') { S.lookEnd = 0; handsOff(); steps([{ id: 'cloth', at: 0, vol: 0.8, rate: 1 }]); }
    else if (e.op === 'pin' || e.op === 'lever') emit(e.op, NONE);
    else if (e.op === 'throw') { S.threwAt = S.now; emit('throw', NONE); }
  },
  gadget(e) {
    const g = e.g;
    if (g === 'shield') actor(e, 'shield_on', null, NONE);
    else if (g === 'flash' || g === 'nade' || g === 'smoke') { if (!(e.mine && S.now - S.threwAt < 1)) actor(e, 'throw', e.from, NONE); if (e.to) bounces(e); }
    else if (g === 'rocket') actor(e, 'rocket', e.from, NONE);
    else if (g === 'turret' && e.to) emit('turret_place', { x: e.to[0], z: e.to[2] });
    else if (g === 'strike') strike(e);
  },
  boom(e) {
    const p = e.p; if (!p) return;
    if (e.kind === 'flash') { emit('flash', { x: p[0], z: p[2] }); return; }
    if (e.kind === 'smoke') { emit('smoke', { x: p[0], z: p[2] }); later(0.62, 'smoke', { x: p[0], z: p[2], vol: 0.7, rate: 0.93, key: 'smoke2' }); return; }
    const s = G.self, d = s && s.alive ? dist2(s.x, s.z, p[0], p[2]) : 99;
    if (d < BLAST_R && !(S.ringUntil > S.now)) { S.ringFor = 1.6; S.ringUntil = S.now + 0.7 + 0.9 * (1 - d / BLAST_R); }
    const m = BOOMS[e.kind] || BOOMS.nade; emit('boom', { x: p[0], z: p[2], vol: m[0] * (S.E && ready(S.E, 'boom') ? 1.3 : 1), rate: m[1] });
  },
  blind(e) { if (e.me) { S.ringFor = e.dur || GADGETS.flash.blind; S.ringUntil = S.now + S.ringFor; } },
  turret(e) {
    const t = findTurret(e.id); if (!t) return;
    if (e.op === 'fire') emit('turret_fire', { x: t.x, z: t.z, rate: 0.96 + S.rnd() * 0.08, key: 'tf' + e.id });
    else emit('shield_break', { x: t.x, z: t.z, vol: e.op === 'die' ? 0.8 : 0.4, rate: e.op === 'die' ? 0.9 : 0.7 });
  },
  drop(e) {
    if (e.op === 'call') chirp(1.5, RISE);
    else if (e.op === 'land') emit('drop', { x: e.x, z: e.z, vol: 1.1 });
    else if (e.op === 'pick') { if (e.me) emit('pickup', NONE); else emit('pickup', { x: e.x, z: e.z, vol: 0.6, prio: 1 }); }
  },
  zone(e) {
    if (e.op === 'move') chirp(1.2, RISE);
    else if (e.op === 'cap') emit(e.mine ? 'zone_cap' : 'zone_lost', NONE);
    else if (e.op === 'lost' && e.mine) emit('zone_lost', NONE);
  },
  /** A wave: one horn. A boss wave: two low ones. */
  wave(e) {
    if (e && e.boss) { emit('go', { vol: 0.9, rate: 0.5, key: 'boss' }); later(0.45, 'go', { vol: 0.9, rate: 0.42, key: 'boss2' }); }
    else emit('go', { vol: 0.6, rate: 0.8, key: 'wave' });
  },
  /** Upgrades after a boss: a shimmer when they appear, a chime when one is taken, a soft step back when the time runs out. */
  perk(e) {
    const op = e && e.op;
    if (op === 'offer') emit('shield_on', { vol: 0.7, rate: 1.35, key: 'perk' });
    else if (op === 'take') { emit('ui_claim', { key: 'perk' }); later(0.14, 'pickup', { vol: 0.7, rate: 0.8, key: 'perk2' }); }
    else if (op === 'gone') emit('ui_back', { vol: 0.8, key: 'perk' });
  },
  /** Second chance (SPEC 13.16): a held note when it is offered, the claim chime when it is taken; the world is
   *  silent while an ad plays. */
  chance(e) {
    const op = e && e.op, E = S.E;
    if (op === 'ad') { if (E) E.mix.world.gain.setTargetAtTime(e.on ? 0 : 1, E.ac.currentTime, 0.03); return; }
    if (op === 'offer') emit('shield_on', { vol: 0.8, rate: 0.7, key: 'chance' });
    else if (op === 'take') emit('ui_claim', { key: 'chance' });
  },
  say(e) {
    const line = e && e.line; if (!line || TOLD.has(line)) return;
    if (line === 'low_hp' || line === 'low_hp_solo') { if (S.saidLow) return; S.saidLow = true; }      // the heart says it every time, the voice once
    if (S.verdictAt && (line === 'win' || line === 'lose' || line === 'draw' || line === 'new_best')) { S.verdict = line === 'new_best' ? 'win' : line; S.verdictAt = S.now; S.vo.wait(S.now + STING); }
    Sound.say(line);
  },
  /** A weapon was bought (after the till), or taken in hand: it is drawn, with its own sounds. */
  econ(e) {
    const was = S.own, held = S.held; S.own = owned(); S.held = inHand(); if (!e || !was || S.profile !== G.profile) return;
    const id = e.why === 'buy' ? S.own.find((x) => !was.includes(x)) : e.why === 'slot' && S.held !== held ? S.held : ''; if (id && WEAPONS[id]) steps(drawPlan(id, WEAPONS[id].draw).map((p) => ({ ...p, at: p.at + (e.why === 'buy' ? 0.32 : 0.12) })));
  },
  energy() { emit('pickup', { vol: 0.28, rate: 1.5, key: 'energy' }); },
  result(e) { S.verdict = verdict((e && e.result) || G.result); S.verdictAt = S.now + 0.3; },
};

const inHand = () => (G.profile && G.profile.slots && G.profile.slots[0]) || '';
/** The weapons in the profile, as the shop writes them. */
const owned = () => { const o = (G.profile && G.profile.own) || {}; return Object.keys(o).filter((k) => k.startsWith('b:') && o[k] === true && GUNS[k.slice(2)]).map((k) => k.slice(2)); };
/** The lobby: somebody comes in. Known from the list of players, so that it is heard whichever way they came. */
function lobby() {
  if (G.phase !== 'lobby') { S.lobby = null; return; }
  const was = S.lobby, now = S.lobby = new Set(); let came = 0;
  G.players.forEach((p) => { if (p.isMe || p.id === G.meId || p.bot) return; now.add(p.id); if (was && !was.has(p.id)) came++; });
  if (came) emit('friend_in', NONE);
}
/** 3-2-1 from the countdown clock, by the voice or (without one) by a knock, never both; in a timed match a falling chirp at one minute and at ten seconds (the
 *  moments the host announces, heard even without recorded voice) and a quiet tick on each of the last five seconds. */
function clocks() {
  if (G.phase === 'countdown') {
    const n = Math.ceil(G.clock.countdown);
    if (n !== S.cdN) { S.cdN = n; if (n === 1) settle(); if (n >= 1 && n <= 3 && !Sound.say(n === 3 ? 'three' : n === 2 ? 'two' : 'one')) emit('beep', NONE); }
  } else if (G.phase === 'play') {
    const left = G.clock.left, n = Math.ceil(left);
    if (left > S.leftMax) S.leftMax = left;
    if (n === S.endN) return;
    S.endN = n;
    if (n >= 1 && n <= 5 && S.leftMax > 10) emit('beep', { vol: 0.5, rate: 0.75, key: 'tick' });
    else if (n === 60 && S.leftMax > 90) chirp(1.26, 1 / RISE);
    else if (n === 10 && S.leftMax > 20) chirp(1.5, 1 / RISE);
  }
}
/** Things the picture does without an event: the scope coming up, its second step, coming down; and a blaster that is
 *  looked over. Only a real scope has glass to hear. */
function sights(now) {
  const s = G.self; if (!s) return;
  if ((s.ads || 0) > 0.02) busy();                                     // the model stops looking the weapon over there, whatever its sight is
  const w = WEAPONS[s.weapon], lv = s.alive && w && w.scope ? s.zoomLv | 0 : 0;
  if (s.weapon !== S.sightOf) { S.sightOf = s.weapon; S.sight = lv; }
  if (lv !== S.sight) {
    if (lv && !S.sight) busy();
    emit(!lv ? 'scope_out' : S.sight ? 'scope_step' : 'scope_in', opt(1, S.sight > lv && lv ? 0.88 : 1)); S.sight = lv;
  }
}
/** Boots on what the match is played on. */
const stepId = () => stepOn(ground(G.world, S.E ? S.E.place : ''));
/** My footsteps follow the distance I cover; slower while aiming. Only in the yard: in AR my real feet do it. */
function footsteps(dt) {
  const s = G.self; if (!s || !s.alive || G.world !== 'sim') return;
  const v = s.speed || 0; if (v < 0.7) { S.stride = Math.min(S.stride, STRIDE * 0.6); return; }
  S.stride += v * dt; if (S.stride < STRIDE) return;
  S.stride -= STRIDE; S.foot = -S.foot;
  emit(stepId(), { vol: 0.3 * clamp(0.45 + 0.55 * v / RULES.walk, 0.45, 1.05), rate: 0.94 + S.rnd() * 0.12, pan: S.foot * 0.12 });
}
/** Little health: the world steps back a little and leaves room for the heart. */
function stepBack(low) { if (low === S.low || !S.E) return; S.low = low; S.E.mix.calm.gain.setTargetAtTime(low ? 0.8 : 1, S.E.ac.currentTime, 0.3); }
/** Heartbeat under 30 hp (faster and louder as it drops), my shield giving out, and health starting to grow back. */
function vitals(now) {
  const s = G.self; if (!s) return;
  if (s.alive && s.hp > 0 && s.hp < HP_LOW) {
    const x = s.hp / HP_LOW;
    if (now >= S.beatAt) { emit('heartbeat', { vol: lerp(1, 0.55, x) }); S.beatAt = now + lerp(0.6, 0.95, x); }
  } else S.beatAt = 0;
  stepBack(s.alive && s.hp > 0 && s.hp < HP_LOW);
  const sh = s.shield || 0, hit = now - S.shieldHit < 0.5;
  if (S.shield > 0 && sh <= 0 && s.alive) emit('shield_break', { vol: hit ? 1 : 0.45, rate: hit ? 1 : 0.8 });
  const healing = !!s.healing && !!s.alive;
  if (healing && !S.healing && !(S.E && ready(S.E, 'cloth') && emit('cloth', { vol: 0.8, key: 'heal' }))) emit('shield_on', { vol: 0.3, rate: 1.7, key: 'heal' });   // health starts to grow back: a soft rising tone
  S.shield = sh; S.hp = s.hp; S.healing = healing;
}
/** Other players: footsteps I can hear close by (bots always, people only in the yard), their shields breaking, and what
 *  hangs on a bot that stands where I do not look: now and then it gives itself away, on its side, before it shoots. */
function eachPlayer(p) {
  if (p.isMe || p.id === G.meId) return;
  let t = S.trk.get(p.id); if (!t) { t = { acc: 0, shield: 0, heard: S.now, gear: S.now + 0.8 + S.rnd() * 1.2 }; S.trk.set(p.id, t); }
  const sh = p.shield || 0, x = posX(p), z = posZ(p), s = G.self;
  if (t.shield > 0 && sh <= 0 && p.alive) emit('shield_break', { ...spot(p), vol: 0.6, prio: 1 });
  t.shield = sh;
  if (!p.alive || !s || (G.world !== 'sim' && !p.bot)) return;
  const d = dist2(s.x, s.z, x, z);
  if (p.bot && S.now >= t.gear) {
    t.gear = S.now + 3.5 + S.rnd() * 3;
    if (d < GEAR_HEAR && d > 1 && S.now - t.heard > 1.5 && Math.abs(angDiff(bearing(s.x, s.z, x, z), s.yaw)) > UNSEEN && emit('gear', { x, y: 1, z, rate: 0.94 + S.rnd() * 0.12, key: 'gear' + p.id })) t.heard = S.now;
  }
  if (!(p.speed > 1.2)) return;
  t.acc += p.speed * S.dt; if (t.acc < STRIDE) return;
  t.acc = 0;
  if (d < STEP_HEAR) { t.heard = S.now; if (S.E && d < 12) giveWay(S.E); emit(stepId(), { x, y: 0.1, z, vol: 1.2 * clamp(p.speed / 3.5, 0.7, 1.15), rate: 0.9 + S.rnd() * 0.16, key: 'step' + p.id, grp: 'step@' }); }
}
function rememberTurrets() {
  const list = G.ents.turrets || [];
  for (let i = 0; i < list.length; i++) {
    const t = list[i]; let c = S.turrets.get(t.id); if (!c) { c = { x: 0, z: 0 }; S.turrets.set(t.id, c); }
    c.x = t.x; c.z = t.z;
  }
}
/** While I am blinded: hold a ringing tone and muffle the world, both easing back as my sight returns. */
function ringing(E, now) {
  const s = G.self, until = Math.max(S.ringUntil, (s && s.blindUntil) || 0), left = G.phase === 'play' && s && s.alive ? until - now : 0;
  const t = E.ac.currentTime, m = E.mix;
  if (left <= 0) {
    if (!S.ring) return;
    S.ring.gain.setTargetAtTime(0, t, 0.05); for (const o of S.ring.osc) o.stop(t + 0.4);
    m.muffle.frequency.setTargetAtTime(m.open, t, 0.15); S.ring = null; return;
  }
  if (!S.ring) {
    const g = gainNode(E.ac, 0), osc = [3620, 3624].map((f) => { const o = E.ac.createOscillator(); o.frequency.value = f; o.connect(g); o.start(t); return o; }); watchOver(E, osc, 0, [g]);
    g.connect(m.clean); S.ring = { gain: g.gain, osc };
  }
  const x = clamp(left / Math.max(0.5, S.ringFor), 0, 1);
  S.ring.gain.setTargetAtTime(RING * Math.min(1, left / 0.9), t, 0.06);
  m.muffle.frequency.setTargetAtTime(650 * Math.pow(m.open / 650, 1 - x), t, 0.08);
}

// ---------- measurement lab (used by demo/audio.demo.js and the tests; the game does not call it) ----------
/** Render one synthesized id through its builder on an OfflineAudioContext. Resolves with the AudioBuffer. */
function renderDef(id, opts, seed, sampleRate) {
  const OAC = offlineCtor(), d = DEFS[id], o = opts || NONE, sr = sampleRate || 48000;
  if (!OAC || !d) return Promise.reject(new Error('cannot render ' + id));
  const dur = d.len ? d.len(o) : d.dur, off = new OAC(d.st ? 2 : 1, Math.ceil((dur + 0.3) * sr), sr), k = makeKit(off, seed || 2024);
  const g = gainNode(off, d.g * (o.vol != null ? o.vol : 1)); g.connect(off.destination); k.rate = o.rate || 1;
  d.build(k, 0, g, o);
  return render(off);
}
/** Render `seconds` of the whole engine (strips, buses, limiter). fn(rig) schedules with rig.play(id, at, opts, sp).
 *  `tap` names a mixer node to record in place of the master output (e.g. 'musicIn', 'pre'). cfg.place, cfg.answer: where (place.js). */
function renderMix(seconds, fn, cfg, sampleRate, tap) {
  const OAC = offlineCtor(), sr = sampleRate || 48000;
  if (!OAC) return Promise.reject(new Error('no OfflineAudioContext'));
  const off = new OAC(2, Math.ceil(seconds * sr), sr), E = makeEngine(off, { ...DEFAULT_CFG, ...cfg });
  reverbOn(E, (cfg && cfg.place) || 'yard', cfg && cfg.answer);
  if (tap) { E.mix.master.disconnect(); E.mix[tap].connect(off.destination); }
  fn({ E, play: (id, at, o, sp) => startVoice(E, id, o || NONE, sp || null, at), music: (name, at) => setMusic(E, name, at || 0),
    tick: (until) => tickMusic(E, until, 0) });
  return render(off);
}
function labState() {
  const E = S.E, bank = {}; let voices = 0;
  if (E) { for (const id of Object.keys(E.bank)) bank[id] = { n: E.bank[id].length, bytes: E.bank[id].reduce((n, e) => n + e.buf.length * e.buf.numberOfChannels * 4, 0), rec: E.bank[id][0].rec, len: E.bank[id][0].len, gain: E.bank[id][0].gain }; }
  if (E) { const t = E.ac.currentTime; for (const s of E.strips) if (s.t1 > t && !s.fading) voices++; }
  return { unlocked: !!E, state: E ? E.ac.state : 'none', hidden: S.hidden, rebuilt: S.rebuilt, baked: !!(E && E.baked), bank, voices,
    started: E ? E.started : 0, stolen: E ? E.stolen : 0, dropped: E ? E.dropped : 0, decoding: S.decoding || S.decodeQ.length > 0,
    sfx: S.sfx ? Object.keys(S.sfx).length : 0, waiting: S.decodeQ.length, music: E && E.track ? { name: E.track.name, rec: E.track.rec, step: E.track.step } : null, musicWant: S.musicWant,
    place: E ? E.place : '', heard: E ? E.heard : '', ears: !!(E && E.ears), alive: E ? E.alive : 0, looks: S.looks, queue: S.vo.q.map((e) => e.line), pending: S.pend.length, ring: !!S.ring, stats: S.stats };
}

export const Sound = {
  /** Subscribe to the bus. Audio itself starts in unlock(), which main.js calls from the first user gestures. */
  init(ctx) {
    if (ctx) S.ctx = ctx; if (S.inited) return; S.inited = true; S.own = owned(); S.held = inHand();
    for (const name of Object.keys(ON)) bus.on(name, ON[name]);
    S.musicWant = G.phase === 'play' ? 'match' : G.phase === 'countdown' ? 'none' : 'menu';
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    for (const type of ['pointerup', 'touchend', 'click']) window.addEventListener(type, Sound.unlock, { passive: true, capture: true });
    document.addEventListener('visibilitychange', onVisibility);
    for (const type of ['pagehide', 'pageshow', 'focus']) window.addEventListener(type, onVisibility);
    const soon = () => setTimeout(() => { if (ctor()) loadSfx(); }, 800);        // once the page stands, and usually before the first tap
    if (document.readyState === 'complete') soon(); else window.addEventListener('load', soon, { once: true });
    try { navigator.audioSession.addEventListener('statechange', () => { S.nudgeAt = 0; }); } catch (e) { /* not an iPhone */ }
  },
  /** Create or resume the audio context. Must run inside a user gesture; safe to call on every one. */
  unlock() {
    if (S.dead || !ctor()) return;
    if (!S.E) { if (ms() - S.triedAt < BOOT_GAP) return; boot(); }
    unstick(); wake();
  },
  update(dt, now) {
    S.now = now; S.dt = dt; watch(); if (S.profile !== G.profile) { S.profile = G.profile; S.own = owned(); S.held = inHand(); }
    const E = live(); if (!E) return;
    const t = E.ac.currentTime;
    if (S.musicOn !== S.musicWant) { S.musicOn = S.musicWant; setMusic(E, S.musicWant, t + 0.02); }
    tickMusic(E, t + LOOKAHEAD, t);
    if (now >= S.lagAt) { S.lagAt = now + 2; E.lag = clamp((E.ac.outputLatency || 0) - 0.03, 0, 0.06); }      // the picture is a frame or two late itself
    lookRound(now); firePending(now); announce(E, now); clocks(); lobby(); follow(E);
    if (S.verdictAt && now >= S.verdictAt) stinger();
    if (G.phase === 'play' && !(G.paused && G.role === 'solo')) { sights(now); footsteps(dt); vitals(now); G.players.forEach(eachPlayer); rememberTurrets(); }
    ringing(E, now);
  },
  /** Play a sound id. opts: {x, z} world position in metres (omit for a centred sound), vol (1 = designed level), rate (pitch). */
  play(id, opts) { emit(id, opts || NONE); },
  /** Queue an announcer line (a LINES key). False, and silent, when no recorded take vo_<line> is loaded or the voice is off. */
  say(line) {
    const E = live(); if (!E || !LINES[line] || !E.bank['vo_' + line] || cfgNow().voice <= 0) return false;
    return S.vo.push(line, S.now);
  },
  /** 'menu' | 'match' | 'none'. Cross-fades; a recorded mus_<name> take replaces the generated bed. */
  music(name) { S.musicWant = MUSIC[name] ? name : 'none'; },
  lab: { ids: SFX_IDS, defs: DEFS, rates: RATES, music: MUSIC, ceiling: CLIP_TOP, ref: REF, hands: HANDS, tail: (kind) => placeOf(kind).tau * placeOf(kind).wet, render: renderDef, mix: renderMix, spatial, announcer: makeAnnouncer, state: labState, engine: () => S.E, between, ears: hearWith },
};
