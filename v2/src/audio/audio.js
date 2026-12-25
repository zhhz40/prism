// Prism Tag v2 — sound engine (SPEC 6.14).
// Every id is synthesized from layered oscillators and noise by builder functions that only need a BaseAudioContext,
// so the same code feeds the live mix, the startup bake (one offline render sliced into a sample bank) and the
// measurement lab. Recorded takes from window.PT_AUDIO replace the synth per id. Nothing here touches the DOM or an
// AudioContext before unlock(); until then, without WebAudio, and under Node every call is a no-op.
// The sounds of the game are recordings in sfx-pack.js (window.PT_SFX, made by tools/sfx). They are decoded one by one
// after the first gesture; until a take is there, and wherever the pack is missing, the synth of the same id plays.
import { G } from '../core/state.js';
import { bus } from '../core/bus.js';
import { DEFAULT_CFG } from '../core/store.js';
import { RULES, WEAPONS, GADGETS, MODES, LINES, EYE, spaceOf } from '../core/const.js';
import { los } from '../core/arena.js';
import { GUNS, EXTRA, reloadPlan, drawPlan, inspectPlan, ground, shedId, farShare, decodeOrder } from './takes.js';
import { clamp, lerp, DEG, dist2, bearing, angDiff, makeRng } from '../core/util.js';

const MAX_VOICES = 20, STRIPS = 24;          // audible voices; the spare strips cover the fade of stolen ones
const LOOKAHEAD = 0.4;                       // seconds of music scheduled ahead of the audio clock
const REF = 9, HEAR = 85;                    // metres: half-volume distance, and where world sounds are dropped
const SOUND_SPEED = 343, MAX_LAG = 0.18;     // distant events arrive late, like the real thing
const VERB = 0.5;                            // yard reverb return level
const COMP_LAG = 0.006, COMP_GAIN = 1.646;   // the limiter's look-ahead, and its make-up gain below threshold (measured)
const WARM = 0.16;                           // seconds a new limiter needs before its gain is usable
const CLIP_KNEE = 0.7, CLIP_TOP = (1 + CLIP_KNEE) / 2;   // soft clipper after the limiter: where it bends, and its ceiling
const VOICE_RMS = 0.14, MUSIC_RMS = 0.16;    // loudness targets for recorded voice and music takes (music then meets its slider)
const HP_LOW = 30, STRIDE = 1.5, STEP_HEAR = 16, WHIZ_R = 1.8, SNAP_R = 4.5, RING = 0.05;
const RATES = { sfx: 44100, voice: 32000 };   // decoded sample rates: what the recordings hold, not what the phone runs at
const BLAST_R = 4.5;                         // a blast closer than this (metres) leaves the ears ringing for a moment
const STING = 0.45;                          // the verdict fanfare and its announcer line follow the end horn by this
const RISE = 1.26;                           // pitch step of a two-note chirp (a major third)
const EARLY_MAX = 3;                         // sounds that may be scheduled while a woken context is not running yet
const BOOT_TRIES = 3, BOOT_GAP = 3000;       // a context that cannot be created is tried again on later gestures (ms apart)
const NONE = Object.freeze({});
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
/** How a place answers a loud sound. n: seconds of tail, tau: its decay, rise: how slowly it builds; slaps: echoes off
 *  walls, the first after `first` s and then `gap` (+ `jit`) s apart, each `fall` of the one before; wet: reverb send. */
const TAILS = {
  room: { n: 0.5, tau: 0.075, rise: 0.008, first: 0.006, gap: 0.011, jit: 0.008, slaps: 7, fall: 0.78, wet: 0.75 },
  yard: { n: 1.2, tau: 0.2, rise: 0.04, first: 0.03, gap: 0.034, jit: 0.022, slaps: 7, fall: 0.7, wet: 1 },
  field: { n: 1.9, tau: 0.42, rise: 0.12, first: 0.11, gap: 0.12, jit: 0.05, slaps: 5, fall: 0.62, wet: 1.5 },
};
const tailOf = (kind) => TAILS[kind] || TAILS.yard;
/** A few slap-backs, then a tail that darkens as it decays. */
function placeIR(ac, kind) {
  const T = tailOf(kind), sr = ac.sampleRate, n = Math.round(sr * T.n), buf = ac.createBuffer(2, n, sr), rnd = makeRng(1701);
  for (let c = 0; c < 2; c++) {
    const d = buf.getChannelData(c); let lp = 0;
    for (let i = 0; i < n; i++) {
      const t = i / sr, x = (rnd() * 2 - 1) * Math.exp(-t / T.tau) * Math.min(1, t / T.rise);
      lp += (0.05 + 0.55 * Math.exp(-t / (T.tau * 1.5))) * (x - lp); d[i] = lp * 0.6;
    }
    for (let e = 0; e < T.slaps; e++) {
      const at = Math.round(sr * (T.first + T.gap * e + rnd() * T.jit)), amp = Math.pow(T.fall, e) * (rnd() < 0.5 ? -1 : 1);
      for (let j = 0; j < 120 && at + j < n; j++) d[at + j] += amp * (rnd() * 2 - 1) * Math.exp(-j / 26);
    }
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
/** Two-operator FM layer for electric and metallic colours. s: f -> to, ratio, idx -> idxTo, and the env fields. */
function fm(k, out, t, s) {
  const ac = k.ac, car = ac.createOscillator(), mod = ac.createOscillator(), dev = ac.createGain(), g = ac.createGain();
  const r = k.rate, end = t + (s.glide || s.d), last = (s.to || s.f) * r;
  from(car.frequency, s.f * r, t); from(mod.frequency, s.f * r * s.ratio, t);
  if (s.to) { car.frequency.exponentialRampToValueAtTime(last, end); mod.frequency.exponentialRampToValueAtTime(last * s.ratio, end); }
  from(dev.gain, s.idx * s.f * r, t); dev.gain.exponentialRampToValueAtTime(Math.max(1, s.idxTo * last), t + s.d);
  env(g.gain, t, s); chain(mod, dev); dev.connect(car.frequency); chain(car, g, out);
  car.start(t); mod.start(t); car.stop(t + s.d + 0.012); mod.stop(t + s.d + 0.012); k.src.push(car, mod);
}
/** Saturation stage: layers sent through it are glued together and their tails come up. Returns its input. */
function drive(k, out, amount) {
  const pre = gainNode(k.ac, amount), sh = k.ac.createWaveShaper();
  sh.curve = k.sh.sat; chain(pre, sh, out); return pre;
}
/** Tremolo / flutter stage: gain swings by +-depth at hz for d seconds. Returns its input. */
function wobble(k, out, t, hz, depth, d) {
  const g = gainNode(k.ac, 1), l = k.ac.createOscillator(), a = gainNode(k.ac, depth);
  l.frequency.value = hz; chain(l, a); a.connect(g.gain); g.connect(out);
  l.start(t); l.stop(t + d + 0.02); k.src.push(l); return g;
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

// Pulse Rifle: tight, punchy mid. Crack, a fast saw "pew", a chest thump, a short air tail.
def('shot_pulse', [-5, 0.605, 0.42, 0.06, 3, 3], { wet: 0.1, vars: 3 }, (k, t, o) => {
  const d = drive(k, o, 0.5);
  hiss(k, d, t, { f: 2600, to: 1400, q: 0.8, d: 0.09, v: 0.7, a: 0.001 });
  tone(k, d, t, { w: 'sawtooth', f: 720, to: 170, glide: 0.07, d: 0.2, v: 0.6, lp: 2600 });
  tone(k, d, t, { w: 'square', f: 1440, to: 420, glide: 0.045, d: 0.09, v: 0.2 });
  tone(k, d, t, { f: 190, to: 68, glide: 0.06, d: 0.17, v: 0.6 });
  hiss(k, o, t + 0.01, { ft: 'lowpass', f: 2200, to: 500, d: 0.38, v: 0.1, a: 0.004 });
});
// Scatter: wide and heavy. Stereo blast, low body and sub, a spray of pellets, a long yard tail, the action cycling.
def('shot_scatter', [-3, 0.719, 1.0, 0.3, 2, 3], { wet: 0.12, st: 1, vars: 2 }, (k, t, o) => {
  const d = drive(k, o, 0.42);
  hiss(k, d, t, { ft: 'lowpass', f: 5200, to: 500, glide: 0.16, d: 0.42, v: 0.95, a: 0.001, st: 1 });
  tone(k, d, t, { w: 'sawtooth', f: 300, to: 62, glide: 0.12, d: 0.34, v: 0.55, lp: 1400 });
  tone(k, d, t, { f: 120, to: 40, glide: 0.16, d: 0.46, v: 1, a: 0.003 });
  hiss(k, d, t + 0.011, { buf: 'crackle', f: 3200, q: 0.7, d: 0.12, v: 0.5, a: 0.001 });
  hiss(k, o, t + 0.02, { ft: 'lowpass', f: 1500, to: 280, d: 0.95, v: 0.16, a: 0.01, st: 1 });
  hiss(k, o, t + 0.44, { f: 1900, q: 2.5, d: 0.05, v: 0.12, a: 0.001 });
  hiss(k, o, t + 0.53, { f: 2600, q: 2.5, d: 0.05, v: 0.14, a: 0.001 });
});
// Longshot: a sharp crack that leads clean (the thump would swallow it in the saturation), a fast zip from high to
// mid, a deep thump, then a long resonant ring and a rolling echo.
def('shot_longshot', [-3, 0.445, 1.55, 0.4, 2, 3], { wet: 0.14, st: 1, vars: 2 }, (k, t, o) => {
  const d = drive(k, o, 0.5);
  hiss(k, o, t, { ft: 'highpass', f: 3800, d: 0.07, v: 0.7, a: 0.0005 });
  hiss(k, d, t, { f: 2400, q: 0.7, d: 0.1, v: 0.5, a: 0.0005 });
  tone(k, d, t, { w: 'sawtooth', f: 3200, to: 380, glide: 0.09, d: 0.26, v: 0.42, lp: 6000 });
  tone(k, d, t + 0.004, { f: 150, to: 46, glide: 0.12, d: 0.4, v: 0.95, a: 0.004 });
  tone(k, o, t + 0.005, { f: 486, d: 1.5, v: 0.2, a: 0.004 });
  tone(k, o, t + 0.005, { f: 491, d: 1.4, v: 0.14, a: 0.004 });
  tone(k, o, t + 0.005, { f: 733, d: 1.1, v: 0.1, a: 0.004 });
  tone(k, o, t + 0.005, { f: 1212, d: 0.7, v: 0.06, a: 0.004 });
  hiss(k, o, t + 0.03, { f: 1800, to: 500, q: 0.6, d: 1.3, v: 0.13, a: 0.02, st: 1 });
});
// Volt: thin, fast, electric. FM zap, a tick, a small body and a fizz of sparks.
def('shot_volt', [-8, 0.39, 0.14, 0.045, 3, 3], { wet: 0.08, vars: 4 }, (k, t, o) => {
  fm(k, o, t, { f: 1500, to: 620, ratio: 2.41, idx: 3.2, idxTo: 0.3, glide: 0.04, d: 0.09, v: 0.5, a: 0.001 });
  hiss(k, o, t, { ft: 'highpass', f: 5200, d: 0.03, v: 0.4, a: 0.0005 });
  tone(k, o, t, { w: 'triangle', f: 260, to: 120, glide: 0.03, d: 0.08, v: 0.4 });
  hiss(k, o, t + 0.004, { buf: 'crackle', f: 4600, q: 1.2, d: 0.1, v: 0.2, a: 0.001 });
});
// The rest of the rack. Each report is a sharp transient, a body that says how heavy it is and a short tail; every one
// has a colour of its own (test/e2e/audio.cjs measures how far apart they are). ref: metres at which it is half as loud.
// Forge: the heavy rifle. A hoarse bark, low and slow to die, with a knock in the chest.
def('shot_forge', [-4, 0.567, 0.5, 0.065, 3, 3], { wet: 0.12, vars: 3, ref: 10 }, (k, t, o) => {
  const d = drive(k, o, 0.62);
  hiss(k, o, t, { ft: 'highpass', f: 2600, d: 0.03, v: 0.26, a: 0.0005 });
  hiss(k, d, t, { f: 980, to: 430, q: 0.8, d: 0.2, v: 0.85, a: 0.001 });
  tone(k, d, t, { w: 'sawtooth', f: 400, to: 88, glide: 0.14, d: 0.34, v: 0.65, lp: 1300 });
  tone(k, d, t, { w: 'sawtooth', f: 418, to: 95, glide: 0.14, d: 0.3, v: 0.35, lp: 1300 });
  tone(k, d, t, { f: 150, to: 50, glide: 0.09, d: 0.26, v: 0.8, a: 0.002 });
  hiss(k, o, t + 0.012, { f: 620, to: 380, q: 0.6, d: 0.48, v: 0.2, a: 0.004 });
});
// Trident: three quick dry cracks to a pull, so each is short, hard and bright on top of a small knock.
def('shot_trident', [-6, 0.378, 0.24, 0.045, 4, 3], { wet: 0.1, vars: 4 }, (k, t, o) => {
  const d = drive(k, o, 0.6);
  hiss(k, o, t, { ft: 'highpass', f: 5400, d: 0.05, v: 0.5, a: 0.0005 });
  hiss(k, d, t, { f: 4400, to: 2600, q: 1.1, d: 0.055, v: 0.7, a: 0.0005 });
  tone(k, d, t, { w: 'square', f: 1180, to: 420, glide: 0.03, d: 0.07, v: 0.36, lp: 5000 });
  tone(k, d, t, { f: 260, to: 105, glide: 0.035, d: 0.11, v: 0.5 });
  hiss(k, o, t + 0.006, { f: 4200, to: 2200, q: 0.8, d: 0.2, v: 0.09, a: 0.002 });
});
// Meridian: a long clean barrel. The crack is followed by a singing tone and an even, airy tail.
def('shot_meridian', [-5, 0.525, 0.62, 0.06, 3, 3], { wet: 0.13, vars: 3, ref: 10 }, (k, t, o) => {
  const d = drive(k, o, 0.5);
  hiss(k, o, t, { ft: 'highpass', f: 3400, d: 0.035, v: 0.4, a: 0.0005 });
  hiss(k, d, t, { f: 2100, to: 1300, q: 0.9, d: 0.1, v: 0.5, a: 0.001 });
  tone(k, d, t, { w: 'sawtooth', f: 1150, to: 300, glide: 0.06, d: 0.18, v: 0.45, lp: 3400 });
  tone(k, d, t, { f: 175, to: 74, glide: 0.06, d: 0.18, v: 0.55 });
  fm(k, o, t + 0.004, { f: 860, to: 790, ratio: 1.5, idx: 1.6, idxTo: 0.1, d: 0.5, v: 0.17, a: 0.003 });
  hiss(k, o, t + 0.02, { f: 1500, to: 800, q: 0.6, d: 0.55, v: 0.1, a: 0.01 });
});
// Wasp: shrouded. No crack at all: a soft pat of air, the small thump under it and the bolt ticking over.
def('shot_wasp', [-12, 0.275, 0.2, 0.05, 3, 3], { wet: 0.03, vars: 4, ref: 4 }, (k, t, o) => {
  const d = drive(k, o, 0.75);
  hiss(k, d, t, { ft: 'lowpass', f: 1700, to: 420, d: 0.12, v: 0.7, a: 0.003 });
  tone(k, d, t, { f: 310, to: 120, glide: 0.04, d: 0.12, v: 0.6, a: 0.003 });
  hiss(k, o, t + 0.026, { f: 3100, q: 2, d: 0.025, v: 0.4, a: 0.001 });
  hiss(k, o, t + 0.01, { f: 700, q: 0.8, d: 0.18, v: 0.16, a: 0.006 });
});
// Cyclone: a fast, tinny rattle. Loose metal over a hollow midrange, hardly any low end.
def('shot_cyclone', [-7, 0.411, 0.2, 0.045, 3, 3], { wet: 0.08, vars: 4 }, (k, t, o) => {
  const d = drive(k, o, 0.55);
  hiss(k, d, t, { f: 1700, q: 1.6, d: 0.07, v: 0.7, a: 0.0008 });
  tone(k, d, t, { w: 'square', f: 610, to: 290, glide: 0.05, d: 0.12, v: 0.42, lp: 2200 });
  fm(k, o, t + 0.002, { f: 1370, to: 1240, ratio: 1.76, idx: 1.2, idxTo: 0.2, d: 0.17, v: 0.32, a: 0.001 });
  tone(k, d, t, { f: 220, to: 110, glide: 0.03, d: 0.09, v: 0.35 });
  hiss(k, o, t + 0.03, { buf: 'crackle', f: 2600, q: 1.4, d: 0.15, v: 0.2, a: 0.001 });
});
// Spark: the first sidearm. A light clean snap with a small bright ping.
def('shot_spark', [-7, 0.351, 0.26, 0.08, 3, 3], { wet: 0.09, vars: 3 }, (k, t, o) => {
  hiss(k, o, t, { ft: 'highpass', f: 2900, d: 0.04, v: 0.65, a: 0.0005 });
  tone(k, o, t, { w: 'triangle', f: 1250, to: 340, glide: 0.035, d: 0.12, v: 0.6 });
  tone(k, o, t, { f: 230, to: 105, glide: 0.04, d: 0.12, v: 0.45 });
  tone(k, o, t + 0.003, { f: 2380, d: 0.22, v: 0.1, a: 0.002 });
  hiss(k, o, t + 0.01, { f: 2500, to: 1100, q: 0.8, d: 0.22, v: 0.09, a: 0.003 });
});
// Hush: the other quiet one, lower and slower than Wasp: one round thup and a breath of gas.
def('shot_hush', [-11, 0.31, 0.34, 0.1, 3, 3], { wet: 0.03, vars: 3, ref: 4.5 }, (k, t, o) => {
  tone(k, o, t, { f: 215, to: 74, glide: 0.06, d: 0.2, v: 0.85, a: 0.004 });
  tone(k, o, t, { w: 'triangle', f: 430, to: 150, glide: 0.05, d: 0.1, v: 0.22, a: 0.004 });
  hiss(k, o, t, { ft: 'lowpass', f: 760, to: 260, d: 0.16, v: 0.5, a: 0.005 });
  hiss(k, o, t + 0.02, { f: 1150, to: 600, q: 0.7, d: 0.3, v: 0.13, a: 0.02 });
});
// Buzz: a pocket hornet. The report itself is ripped by a fast flutter, so a burst snarls.
def('shot_buzz', [-7, 0.315, 0.24, 0.06, 3, 3], { wet: 0.08, vars: 4 }, (k, t, o) => {
  const d = drive(k, o, 0.7), w = wobble(k, d, t, 92, 0.75, 0.2);
  hiss(k, o, t, { ft: 'highpass', f: 4200, d: 0.02, v: 0.25, a: 0.0005 });
  tone(k, w, t, { w: 'sawtooth', f: 830, to: 560, glide: 0.1, d: 0.2, v: 0.5, lp: 5200, lpTo: 2400 });
  tone(k, w, t, { w: 'square', f: 1245, to: 850, glide: 0.1, d: 0.16, v: 0.28, lp: 5200 });
  hiss(k, w, t, { f: 2700, q: 1, d: 0.12, v: 0.4, a: 0.001 });
  tone(k, o, t, { f: 240, to: 120, glide: 0.03, d: 0.09, v: 0.4 });
});
// Brute: a hand cannon. One huge knock, a crack on top, and the frame ringing after it.
def('shot_brute', [-3, 0.493, 0.8, 0.15, 2, 3], { wet: 0.15, vars: 2, ref: 12 }, (k, t, o) => {
  const d = drive(k, o, 0.72);
  hiss(k, o, t, { ft: 'highpass', f: 2400, d: 0.045, v: 0.5, a: 0.0005 });
  hiss(k, d, t, { ft: 'lowpass', f: 3400, to: 380, glide: 0.12, d: 0.26, v: 0.8, a: 0.001 });
  tone(k, d, t, { w: 'sawtooth', f: 360, to: 66, glide: 0.09, d: 0.3, v: 0.6, lp: 1500 });
  tone(k, d, t, { f: 128, to: 40, glide: 0.13, d: 0.42, v: 1, a: 0.002 });
  fm(k, o, t + 0.006, { f: 1310, ratio: 1.83, idx: 1.3, idxTo: 0.05, d: 0.62, v: 0.19, a: 0.002 });
  tone(k, o, t + 0.006, { f: 1322, d: 0.7, v: 0.08, a: 0.002 });
  hiss(k, o, t + 0.03, { ft: 'lowpass', f: 1300, to: 260, d: 0.74, v: 0.14, a: 0.015 });
});
// Skylark: the light long barrel. A whip: all crack and a thin falling zip, little weight, a short high ring.
def('shot_skylark', [-4, 0.511, 0.95, 0.4, 2, 3], { wet: 0.15, st: 1, vars: 2, ref: 14 }, (k, t, o) => {
  hiss(k, o, t, { ft: 'highpass', f: 4600, d: 0.05, v: 0.75, a: 0.0005 });
  const d = drive(k, o, 0.5);
  hiss(k, d, t, { f: 3300, to: 1700, q: 0.8, d: 0.09, v: 0.55, a: 0.0005 });
  tone(k, d, t, { w: 'sawtooth', f: 4300, to: 820, glide: 0.07, d: 0.17, v: 0.4, lp: 7500 });
  tone(k, d, t + 0.003, { f: 210, to: 82, glide: 0.07, d: 0.2, v: 0.55, a: 0.003 });
  tone(k, o, t + 0.004, { f: 1046, d: 0.8, v: 0.1, a: 0.003 });
  tone(k, o, t + 0.004, { f: 1055, d: 0.7, v: 0.08, a: 0.003 });
  hiss(k, o, t + 0.02, { f: 2600, to: 1100, q: 0.6, d: 0.85, v: 0.1, a: 0.015, st: 1 });
});
// Cadence: the repeating long gun. A square, hard slam with a steel action closing right behind it.
def('shot_cadence', [-3, 0.557, 0.85, 0.15, 3, 3], { wet: 0.14, st: 1, vars: 2, ref: 14 }, (k, t, o) => {
  const d = drive(k, o, 0.7);
  hiss(k, o, t, { ft: 'highpass', f: 3000, d: 0.04, v: 0.5, a: 0.0005 });
  hiss(k, d, t, { f: 1700, to: 800, q: 0.7, d: 0.14, v: 0.7, a: 0.0008 });
  tone(k, d, t, { w: 'square', f: 640, to: 130, glide: 0.07, d: 0.22, v: 0.5, lp: 2200 });
  tone(k, d, t + 0.002, { f: 142, to: 48, glide: 0.1, d: 0.34, v: 0.9, a: 0.003 });
  hiss(k, o, t + 0.085, { f: 2900, q: 2.6, d: 0.04, v: 0.2, a: 0.001 });
  tone(k, o, t + 0.085, { w: 'triangle', f: 540, to: 460, d: 0.09, v: 0.12, a: 0.001 });
  hiss(k, o, t + 0.03, { f: 1100, to: 420, q: 0.6, d: 0.75, v: 0.15, a: 0.015, st: 1 });
});
// Torrent: the fast shotgun. Tighter and brighter than Scatter, a slap in place of a rumble, no pump behind it.
def('shot_torrent', [-4, 0.638, 0.55, 0.15, 3, 3], { wet: 0.12, st: 1, vars: 3, ref: 10 }, (k, t, o) => {
  const d = drive(k, o, 0.5);
  hiss(k, d, t, { ft: 'lowpass', f: 7000, to: 900, glide: 0.1, d: 0.22, v: 0.95, a: 0.0008, st: 1 });
  tone(k, d, t, { w: 'sawtooth', f: 420, to: 105, glide: 0.07, d: 0.18, v: 0.5, lp: 2000 });
  tone(k, d, t, { f: 165, to: 58, glide: 0.08, d: 0.24, v: 0.8, a: 0.002 });
  hiss(k, d, t + 0.006, { buf: 'crackle', f: 4200, q: 0.7, d: 0.1, v: 0.55, a: 0.001 });
  hiss(k, o, t + 0.015, { ft: 'lowpass', f: 2300, to: 500, d: 0.5, v: 0.13, a: 0.006, st: 1 });
});
// Monsoon: the big one. A deep chug with a belt clanking on top; at full tilt the thuds run into one another.
def('shot_monsoon', [-6, 0.51, 0.36, 0.05, 3, 3], { wet: 0.12, vars: 4, ref: 13 }, (k, t, o) => {
  const d = drive(k, o, 0.45);
  hiss(k, d, t, { ft: 'lowpass', f: 2200, to: 420, glide: 0.05, d: 0.11, v: 0.7, a: 0.001 });
  tone(k, d, t, { w: 'sawtooth', f: 250, to: 74, glide: 0.07, d: 0.2, v: 0.75, lp: 900 });
  tone(k, d, t, { f: 112, to: 44, glide: 0.08, d: 0.24, v: 1, a: 0.002 });
  fm(k, o, t + 0.034, { f: 1160, to: 1080, ratio: 2.31, idx: 1.5, idxTo: 0.1, d: 0.12, v: 0.36, a: 0.001 });
  hiss(k, o, t + 0.034, { f: 3400, q: 2, d: 0.04, v: 0.3, a: 0.001 });
  hiss(k, o, t + 0.02, { ft: 'lowpass', f: 1000, to: 260, d: 0.32, v: 0.14, a: 0.005 });
});

// The blade: light humming through air. quick is one cut; heavy winds up for 0.22 s and falls. hit sizzles, miss only
// lets the hum swing past.
const WIND = WEAPONS.edge.heavy.wind;
def('blade_quick', [-10, 0.695, 0.34, 0.12, 2, 3], { wet: 0.05, vars: 3, ref: 5 }, (k, t, o) => {
  hiss(k, o, t, { f: 700, to: 3400, glide: 0.09, q: 1.3, d: 0.22, v: 0.6, a: 0.05 });
  fm(k, o, t, { f: 210, to: 420, ratio: 1.01, idx: 2.4, idxTo: 0.6, glide: 0.1, d: 0.32, v: 0.22, a: 0.05 });
  tone(k, o, t, { w: 'sawtooth', f: 330, to: 620, glide: 0.09, d: 0.24, v: 0.12, a: 0.05, lp: 2400 });
});
def('blade_heavy', [-8, 0.594, WIND + 0.46, 0.3, 2, 3], { wet: 0.07, vars: 2, ref: 6 }, (k, t, o) => {
  tone(k, o, t, { w: 'sawtooth', f: 105, to: 330, glide: WIND, d: WIND + 0.1, v: 0.12, a: WIND * 0.9, lp: 1400 });
  fm(k, o, t, { f: 120, to: 250, ratio: 1.01, idx: 1.5, idxTo: 2.5, glide: WIND, d: WIND + 0.12, v: 0.16, a: WIND * 0.9 });
  const at = t + WIND - 0.05;
  hiss(k, o, at, { f: 420, to: 2300, glide: 0.1, q: 1, d: 0.34, v: 0.8, a: 0.05 });
  tone(k, o, at, { w: 'sawtooth', f: 520, to: 150, glide: 0.2, d: 0.42, v: 0.2, a: 0.04, lp: 2000 });
  tone(k, o, at, { f: 170, to: 62, glide: 0.18, d: 0.36, v: 0.45, a: 0.03 });
});
def('blade_hit', [-6, 0.452, 0.42, 0.1, 2, 3], { wet: 0.06, vars: 2, ref: 6 }, (k, t, o) => {
  const d = drive(k, o, 0.6);
  hiss(k, d, t, { f: 2700, to: 900, q: 0.8, d: 0.09, v: 0.8, a: 0.0008 });
  tone(k, d, t, { f: 180, to: 60, glide: 0.07, d: 0.2, v: 0.9 });
  hiss(k, o, t + 0.01, { buf: 'crackle', f: 4200, q: 0.9, d: 0.36, v: 0.4, a: 0.001 });
  fm(k, o, t, { f: 640, to: 300, ratio: 1.41, idx: 3.5, idxTo: 0.4, glide: 0.2, d: 0.34, v: 0.22 });
});
def('blade_miss', [-15, 0.403, 0.36, 0.12, 2, 1], { wet: 0.05, ref: 4 }, (k, t, o) => {
  hiss(k, o, t, { f: 2600, to: 700, glide: 0.2, q: 1.1, d: 0.3, v: 0.5, a: 0.03 });
  fm(k, o, t, { f: 400, to: 190, ratio: 1.01, idx: 1.6, idxTo: 0.3, glide: 0.25, d: 0.34, v: 0.2, a: 0.03 });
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
  tone(k, o, at(R.reach), { f: 900, to: 320, glide: 0.12, d: 0.18, v: 0.1 });
  slide(k, o, at(R.seat - 0.07), D * 0.06, 700 * low, 1500 * low, 0.2);
  thud(k, o, at(R.seat), 190 * low, big ? 0.75 : small ? 0.35 : 0.5); click(k, o, at(R.seat), 1900 * low, 0.5);
  tone(k, o, at(R.seat), { w: 'sawtooth', f: 280 * low, to: 1250 * low, glide: D * 0.2, d: D * 0.22, v: 0.06, a: D * 0.17, lp: 2400 });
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
def('draw_heavy', [-9, 0.385, 1.24, 0.05, 2, 2], drawn(1.1), (k, t, o, p) => {
  const D = p.dur || 1.1, land = drawAt(D, 0.5), pull = drawAt(D, 0.62), shut = drawAt(D, 0.78);
  slide(k, o, t, 0.15, 900, 400, 0.2); slide(k, o, t + drawAt(D, 0.05), land * 0.6, 260, 800, 0.35);
  thud(k, o, t + land, 130, 0.7); fm(k, o, t + land, { f: 470, ratio: 1.73, idx: 1.6, idxTo: 0.1, d: 0.24, v: 0.24, a: 0.001 });
  hiss(k, o, t + land + 0.02, { buf: 'crackle', f: 1900, q: 1.2, d: 0.26, v: 0.3, a: 0.002 });
  click(k, o, t + pull, 1300, 0.5); slide(k, o, t + pull, (shut - pull) * 0.8, 600, 1100, 0.3); click(k, o, t + shut, 1500, 0.7); thud(k, o, t + shut, 150, 0.6);
});
// The blade: it lights with a rising hum that settles and fades.
def('draw_blade', [-12, 0.459, 0.8, 0.05, 2, 2], { live: 1, wet: 0.05, len: (o) => (o.dur || 0.3) + 0.5 }, (k, t, o, p) => {
  const D = p.dur || 0.3, d = D + 0.46;
  hiss(k, o, t, { f: 1800, to: 5200, glide: D * 0.6, q: 1.4, d: D * 0.9, v: 0.35, a: D * 0.3 });
  fm(k, o, t, { f: 74, to: 148, ratio: 2.01, idx: 5, idxTo: 1.6, glide: D * 0.7, d, v: 0.4, a: D * 0.5 });
  tone(k, wobble(k, o, t, 11, 0.25, d), t, { w: 'sawtooth', f: 148, to: 296, glide: D * 0.7, d, v: 0.18, a: D * 0.5, lp: 1800, lpTo: 700 });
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
// Hit marker: a crisp tick. The head version is brighter and rings; the tag confirm is two rising notes with weight.
def('hit', [-9, 0.388, 0.1, 0.035, 3, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { f: 1850, d: 0.09, v: 0.6, a: 0.001 });
  tone(k, o, t, { f: 2775, d: 0.06, v: 0.25, a: 0.001 });
  hiss(k, o, t, { ft: 'highpass', f: 6500, d: 0.015, v: 0.3, a: 0.0005 });
});
def('hit_head', [-8, 0.395, 0.22, 0.05, 2, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { f: 2960, d: 0.2, v: 0.55, a: 0.001 });
  tone(k, o, t, { f: 4440, d: 0.14, v: 0.3, a: 0.001 });
  tone(k, o, t, { w: 'triangle', f: 5920, d: 0.08, v: 0.12, a: 0.001 });
  hiss(k, o, t, { ft: 'highpass', f: 7500, d: 0.02, v: 0.4, a: 0.0005 });
});
// The shield took it: a glassy zap in place of the tick. The one that breaks it: a crack and a falling chord.
def('hit_shield', [-10, 0.461, 0.16, 0.035, 3, 3], { ui: 1 }, (k, t, o) => {
  fm(k, o, t, { f: 1180, to: 820, ratio: 1.68, idx: 1.8, idxTo: 0.2, glide: 0.08, d: 0.14, v: 0.5, a: 0.001 });
  tone(k, o, t, { f: 3340, d: 0.07, v: 0.16, a: 0.001 });
  hiss(k, o, t, { f: 5200, q: 1.5, d: 0.04, v: 0.3, a: 0.0008 });
});
def('hit_break', [-7, 0.425, 0.42, 0.1, 2, 3], { ui: 1 }, (k, t, o) => {
  hiss(k, o, t, { ft: 'highpass', f: 3800, d: 0.06, v: 0.5, a: 0.0005 });
  hiss(k, o, t + 0.008, { buf: 'crackle', ft: 'highpass', f: 2800, d: 0.3, v: 0.45, a: 0.001 });
  notes(k, o, t, [[2093, 0, 0.16], [1568, 0.045, 0.18], [1046.5, 0.09, 0.3]], { w: 'triangle', v: 0.42, a: 0.001 });
  tone(k, o, t, { f: 210, to: 90, glide: 0.08, d: 0.14, v: 0.4 });
});
def('kill', [-6, 0.519, 0.45, 0.25, 2, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { w: 'triangle', f: 880, d: 0.16, v: 0.55 });
  tone(k, o, t, { f: 1760, d: 0.1, v: 0.15 });
  tone(k, o, t, { f: 170, to: 80, glide: 0.07, d: 0.14, v: 0.5 });
  hiss(k, o, t, { ft: 'highpass', f: 6000, d: 0.02, v: 0.25, a: 0.0005 });
  tone(k, o, t + 0.085, { w: 'triangle', f: 1318.5, d: 0.34, v: 0.6 });
  tone(k, o, t + 0.085, { f: 2637, d: 0.26, v: 0.2 });
  tone(k, o, t + 0.085, { f: 3955, d: 0.12, v: 0.07 });
});
// I tagged somebody: a punch, then three notes that climb and stay. Nothing like the tick of a hit, and more than twice as long as the longest of them.
def('tagged', [-5, 0.524, 0.95, 0.25, 2, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { f: 190, to: 62, glide: 0.09, d: 0.22, v: 0.6 });
  hiss(k, o, t, { ft: 'highpass', f: 5200, d: 0.03, v: 0.3, a: 0.0005 });
  notes(k, o, t, [[784, 0, 0.16], [1175, 0.075, 0.18], [1568, 0.15, 0.74]], { w: 'triangle', v: 0.5, h: 0.03 });
  tone(k, o, t + 0.15, { f: 2352, d: 0.6, v: 0.22 });
  tone(k, o, t + 0.15, { f: 3136, d: 0.42, v: 0.16 });
  tone(k, o, t + 0.15, { w: 'square', f: 784, d: 0.3, v: 0.07, lp: 3200 });
});
// I am out: the loudest thing a phone's small speaker can do, between 1 and 3.5 kHz where it is strongest, so that the friend across the garden hears
// that the tag landed. Three falling calls, then everything runs down. Not in the ears only: it is meant for the room.
def('out', [-3, 0.706, 1.55, 0.5, 1, 3], { ui: 1, duck: 0.2 }, (k, t, o) => {
  const d = drive(k, o, 0.9);
  tone(k, d, t, { f: 170, to: 55, glide: 0.12, d: 0.3, v: 0.5 });
  for (let i = 0; i < 3; i++) {
    const f = 3100 - i * 420, at = t + i * 0.165;
    tone(k, d, at, { w: 'square', f, to: f * 0.68, glide: 0.14, d: 0.165, h: 0.1, v: 0.6, a: 0.004 });
    tone(k, d, at, { w: 'sawtooth', f: f / 2, to: f * 0.34, glide: 0.14, d: 0.165, h: 0.1, v: 0.4, a: 0.004 });
  }
  tone(k, d, t + 0.5, { w: 'sawtooth', f: 2100, to: 190, glide: 0.85, d: 1.0, h: 0.42, v: 0.55, a: 0.01, lp: 6500, lpTo: 900 });
  tone(k, d, t + 0.5, { w: 'square', f: 1062, to: 96, glide: 0.85, d: 1.0, h: 0.42, v: 0.3, a: 0.01, lp: 6500, lpTo: 900 });
});
// Back in: the same three steps upwards, bright and short.
def('back', [-5, 0.561, 0.95, 0.5, 1, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { w: 'sawtooth', f: 260, to: 1560, glide: 0.24, d: 0.3, h: 0.16, v: 0.22, a: 0.03, lp: 5000 });
  notes(k, o, t, [[1047, 0.12, 0.16], [1397, 0.22, 0.16], [2093, 0.32, 0.6]], { w: 'triangle', v: 0.5, h: 0.03 });
  tone(k, o, t + 0.32, { f: 3140, d: 0.4, v: 0.2 });
  tone(k, o, t + 0.32, { f: 150, to: 70, glide: 0.08, d: 0.22, v: 0.4 });
});
def('hurt', [-6, 0.486, 0.32, 0.07, 3, 3], { ui: 1 }, (k, t, o) => {
  tone(k, o, t, { f: 150, to: 52, glide: 0.1, d: 0.3, v: 1 });
  tone(k, o, t, { w: 'triangle', f: 300, to: 110, glide: 0.08, d: 0.16, v: 0.3 });
  hiss(k, o, t, { ft: 'lowpass', f: 700, to: 200, d: 0.18, v: 0.7, a: 0.001 });
  hiss(k, o, t, { f: 950, d: 0.05, v: 0.3, a: 0.001 });
});
// Shield: partials gliding up under a fast shimmer, air sweeping with them, and a soft lock ping.
def('shield_on', [-10, 0.407, 0.85, 0.2, 2, 2], {}, (k, t, o) => {
  const w = wobble(k, o, t, 15, 0.35, 0.8);
  tone(k, w, t, { f: 330, to: 990, glide: 0.42, d: 0.8, v: 0.3, a: 0.28 });
  tone(k, w, t, { w: 'triangle', f: 495, to: 1485, glide: 0.42, d: 0.75, v: 0.2, a: 0.3 });
  tone(k, w, t, { f: 663, to: 1980, glide: 0.45, d: 0.7, v: 0.12, a: 0.32, det: 9 });
  hiss(k, w, t, { f: 1800, to: 7500, glide: 0.45, q: 1.6, d: 0.7, v: 0.22, a: 0.3 });
  tone(k, o, t + 0.42, { f: 1320, d: 0.4, v: 0.22, a: 0.006 });
  tone(k, o, t + 0.42, { f: 1980, d: 0.3, v: 0.1, a: 0.006 });
});
def('shield_break', [-8, 0.358, 0.62, 0.1, 3, 2], {}, (k, t, o) => {
  const d = drive(k, o, 0.7);                         // evens out the random spikes of the crackle
  hiss(k, d, t, { buf: 'crackle', ft: 'highpass', f: 3000, d: 0.35, v: 0.9, a: 0.001 });
  hiss(k, d, t, { f: 5200, to: 1800, q: 0.9, d: 0.16, v: 0.5, a: 0.001 });
  tone(k, o, t, { w: 'sawtooth', f: 880, to: 90, glide: 0.38, d: 0.55, v: 0.35, lp: 2600, lpTo: 400 });
  fm(k, o, t, { f: 420, to: 140, ratio: 1.41, idx: 4, idxTo: 0.5, glide: 0.3, d: 0.4, v: 0.25 });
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
  tone(k, d, t, { w: 'square', f: 2400, to: 900, glide: 0.03, d: 0.06, v: 0.25, a: 0.001 });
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
// Rocket: ignition whoosh, a fluttering burn that recedes, the motor tone dropping away, a launch kick.
def('rocket', [-6, 0.572, 1.25, 0.1, 2, 2], { wet: 0.1 }, (k, t, o) => {
  const d = drive(k, o, 0.55), burn = wobble(k, d, t, 38, 0.4, 1.25);
  hiss(k, d, t, { f: 600, to: 2400, glide: 0.18, q: 0.8, d: 0.5, v: 0.8, a: 0.012 });
  hiss(k, burn, t + 0.03, { ft: 'lowpass', f: 900, to: 260, glide: 0.9, d: 1.2, v: 0.6, a: 0.05 });
  tone(k, d, t, { w: 'sawtooth', f: 160, to: 70, glide: 0.8, d: 1, v: 0.3, lp: 600 });
  tone(k, d, t, { f: 110, to: 50, glide: 0.1, d: 0.25, v: 0.6 });
});
def('turret_place', [-10, 0.604, 0.9, 0.2, 2, 2], {}, (k, t, o) => {
  tone(k, o, t, { f: 130, to: 58, glide: 0.07, d: 0.22, v: 0.45 });
  hiss(k, o, t, { ft: 'lowpass', f: 900, d: 0.1, v: 0.5, a: 0.001 });
  tone(k, o, t + 0.1, { w: 'sawtooth', f: 170, to: 430, glide: 0.3, d: 0.42, v: 0.22, a: 0.05, lp: 1800 });
  hiss(k, o, t + 0.42, { f: 2600, q: 2.5, d: 0.04, v: 0.45, a: 0.001 });
  hiss(k, o, t + 0.51, { f: 3300, q: 2.5, d: 0.04, v: 0.5, a: 0.001 });
  notes(k, o, t, [[880, 0.6, 0.12], [1174.7, 0.68, 0.2]], { w: 'triangle', v: 0.24 });
});
def('turret_fire', [-9, 0.359, 0.16, 0.08, 3, 1], { vars: 2 }, (k, t, o) => {
  tone(k, o, t, { w: 'square', f: 560, to: 230, glide: 0.035, d: 0.1, v: 0.35, lp: 3000 });
  hiss(k, o, t, { f: 3100, q: 1.2, d: 0.05, v: 0.5, a: 0.0008 });
  tone(k, o, t, { f: 140, to: 70, glide: 0.04, d: 0.12, v: 0.55 });
});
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
def('step', [-17, 0.225, 0.12, 0.1, 4, 0], { vars: 4, ref: 6, wet: 0.05 }, (k, t, o) => {
  tone(k, o, t, { f: 105, to: 58, glide: 0.035, d: 0.1, v: 0.45 });
  hiss(k, o, t, { f: 1300, q: 0.7, d: 0.09, v: 0.8, a: 0.004 });
  hiss(k, o, t + 0.012, { ft: 'highpass', f: 4200, d: 0.03, v: 0.18, a: 0.001 });
});
// Near miss: narrow noise and a faint tone dropping in pitch as the shot passes, with a snap at the closest point.
def('whiz', [-10, 0.882, 0.26, 0.09, 2, 2], { vars: 3, ref: 12 }, (k, t, o) => {
  hiss(k, o, t, { f: 3600, to: 1000, glide: 0.16, q: 5, d: 0.24, v: 0.9, a: 0.045 });
  tone(k, o, t, { f: 2900, to: 850, glide: 0.16, d: 0.22, v: 0.12, a: 0.04 });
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
def('respawn', [-10, 0.364, 1.0, 0.12, 2, 2], {}, (k, t, o) => {
  tone(k, o, t, { f: 180, to: 1100, glide: 0.5, d: 0.75, v: 0.3, a: 0.4 });
  tone(k, o, t, { w: 'triangle', f: 270, to: 1650, glide: 0.5, d: 0.7, v: 0.14, a: 0.42 });
  hiss(k, o, t, { f: 1200, to: 6500, glide: 0.5, q: 1.4, d: 0.7, v: 0.3, a: 0.42 });
  notes(k, o, t, [[880, 0.5, 0.45], [1318.5, 0.5, 0.45]], { w: 'triangle', v: 0.25 });
  tone(k, o, t + 0.5, { f: 120, to: 60, glide: 0.08, d: 0.25, v: 0.5 });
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
/** world -> muffle -> sfx; clean -> sfx; voice; music -> duck; all -> limiter -> soft clip -> master -> out. */
function makeMix(ac, cfg) {
  const sh = shared(ac), m = {
    world: gainNode(ac, 1), clean: gainNode(ac, 1), muffle: ac.createBiquadFilter(), sfx: gainNode(ac, vol2(cfg.sfx)),
    voice: gainNode(ac, vol2(cfg.voice)), musicIn: gainNode(ac, 1), duck: gainNode(ac, 1), music: gainNode(ac, vol2(cfg.music)),
    verb: ac.createConvolver(), verbOut: gainNode(ac, VERB), pre: gainNode(ac, 1), comp: ac.createDynamicsCompressor(),
    limited: gainNode(ac, 0), clip: ac.createWaveShaper(), master: gainNode(ac, vol2(cfg.vol)), open: ac.sampleRate / 2,
  };
  m.muffle.type = 'lowpass'; m.muffle.Q.value = 0; m.muffle.frequency.value = m.open;
  m.clip.curve = sh.clip;
  const c = m.comp; c.threshold.value = -10; c.knee.value = 6; c.ratio.value = 12; c.attack.value = 0.003; c.release.value = 0.15;
  chain(m.world, m.muffle, m.sfx, m.pre, m.comp, m.limited, m.clip, m.master, ac.destination);
  chain(m.clean, m.sfx); chain(m.verb, m.verbOut, m.muffle); chain(m.voice, m.pre); chain(m.musicIn, m.duck, m.music, m.pre);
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
/** Give the reverb the tail of a place. An impulse response is the slowest part of starting up, so the live engine
 *  builds it a moment after the gesture that unlocked it and not inside it (until then world sounds are dry). */
function reverbOn(E, kind) {
  const ir = shared(E.ac).ir, k = TAILS[kind] ? kind : 'yard';
  if (E.place === k) return;
  if (!ir[k]) ir[k] = placeIR(E.ac, k);
  E.mix.verb.buffer = ir[k]; E.place = k;
}
const placeNow = () => (G.world === 'ar' ? spaceOf(G.set).id : 'yard');
/** The place of this match (called while nothing rings: at the countdown). */
function settle() {
  const E = S.E; if (!E || !E.place) return;
  try { reverbOn(E, placeNow()); } catch (e) { /* the tail of the last place stays */ }
}
/** A channel strip: level -> distance low-pass -> pan -> world or clean bus, plus a reverb send. Reused by every voice. */
function makeStrip(ac, m) {
  const s = { in: gainNode(ac, 0), lp: ac.createBiquadFilter(), pan: ac.createStereoPanner ? ac.createStereoPanner() : null,
    world: gainNode(ac, 0), clean: gainNode(ac, 0), send: gainNode(ac, 0), src: [], grp: '', prio: 0, ui: false, t0: -1, t1: -1, fading: false };
  s.lp.type = 'lowpass'; s.lp.Q.value = 0; s.lp.frequency.value = m.open;
  const tail = s.pan || s.lp; s.in.connect(s.lp); if (s.pan) s.lp.connect(s.pan);
  chain(tail, s.world, m.world); chain(tail, s.clean, m.clean); chain(tail, s.send, m.verb);
  return s;
}
function makeEngine(ac, cfg) {
  const mix = makeMix(ac, cfg), strips = [];
  for (let i = 0; i < STRIPS; i++) strips.push(makeStrip(ac, mix));
  return { ac, k: makeKit(ac, 11), mix, strips, scratch: [], bank: {}, last: new Map(), rr: {}, track: null, dying: [], active: 0,
    place: '', duckEnd: 0, duckTo: 1, started: 0, stolen: 0, dropped: 0, baked: false };
}

// ---------- voices ----------
function steal(E, s, at) {
  s.in.gain.cancelScheduledValues(at); s.in.gain.setTargetAtTime(0, at, 0.006);
  for (let i = 0; i < s.src.length; i++) { try { s.src[i].stop(at + 0.04); } catch (e) { /* already stopped */ } }
  s.t1 = at + 0.04; s.fading = true; E.stolen++;
}
/** A free strip for a new voice, stealing the oldest of its group past `poly` or the least important when full. */
function claim(E, grp, poly, prio, at) {
  let free = null, same = 0, oldest = null, active = 0, victim = null;
  for (let i = 0; i < E.strips.length; i++) {
    const s = E.strips[i];
    if (s.t1 <= at) { if (!free) free = s; continue; }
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
function setStrip(s, at, g, lp, pan, ui, wet) {
  s.in.gain.cancelScheduledValues(at); s.in.gain.setValueAtTime(g, at);
  s.lp.frequency.setValueAtTime(lp, at); if (s.pan) s.pan.pan.setValueAtTime(pan, at);
  s.world.gain.setValueAtTime(ui ? 0 : 1, at); s.clean.gain.setValueAtTime(ui ? 1 : 0, at); s.send.gain.setValueAtTime(wet, at);
}
function playBuf(E, s, e, at, rate) {
  const n = E.ac.createBufferSource(); n.buffer = e.buf; n.playbackRate.value = rate;
  n.connect(s.in); n.start(at, e.head, e.len); s.src.push(n);
  return e.len / rate;
}
/** Start one voice at audio time `at`. o: vol, rate, pan, dur, kind, key (rate-limit key), grp and poly (at most poly
 *  voices of a group, the oldest gives way), prio; sp: spatial() or null. */
function startVoice(E, id, o, sp, at) {
  const def = DEFS[id] || EXTRA[id] || FALLBACK, bank = E.bank[id];
  if (!bank && !def.build) return false;
  const key = o.key || id, last = E.last.get(key);
  if (last !== undefined && at - last < def.cool) { E.dropped++; return false; }
  const grp = o.grp || id, prio = o.prio != null ? o.prio : def.prio, s = claim(E, grp, o.poly || def.poly, prio, at);
  if (!s) { E.dropped++; return false; }
  E.last.set(key, at); E.started++;
  const e = bank ? bank[E.rr[id] = ((E.rr[id] || 0) + 1 + (E.k.rnd() < 0.35 ? 1 : 0)) % bank.length] : null;
  const stereo = e ? e.buf.numberOfChannels > 1 : !!def.st, ui = !!def.ui && !sp, rate = o.rate || 1;
  const level = (o.vol != null ? o.vol : 1) * (sp ? sp.gain * crowd(E.active) : 1) * (e ? e.gain : def.g) * (stereo || !s.pan ? 1 : Math.SQRT2);
  setStrip(s, at, level, sp ? sp.lp : E.mix.open, sp ? sp.pan : o.pan || 0, ui, ui ? 0 : Math.min(0.7, (sp ? sp.wet : def.wet) * tailOf(E.place).wet));
  s.src.length = 0; s.grp = grp; s.prio = prio; s.ui = ui; s.t0 = at; s.fading = false;
  let dur;
  if (e) dur = playBuf(E, s, e, at, rate);
  else { E.k.rate = rate; E.k.src = s.src; def.build(E.k, at, s.in, o); dur = def.len ? def.len(o) : def.dur; }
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
  n.buffer = e.buf; chain(n, g, tr.bus);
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
  E.scratch.length = 0;
}

// ---------- world position ----------
/** Where a world sound sits for a listener at (lx, lz) facing lyaw: gain, pan -1..1, low-pass Hz, reverb send, metres. */
function spatial(lx, lz, lyaw, sx, sz, ref, out) {
  const d = dist2(lx, lz, sx, sz), rel = d > 0.05 ? angDiff(bearing(lx, lz, sx, sz), lyaw) * DEG : 0;
  const back = (1 - Math.cos(rel)) / 2;                 // 0 in front, 1 directly behind
  out.dist = d; out.pan = Math.sin(rel) * Math.min(1, d / 1.5) * 0.92;
  out.gain = (1 - 0.2 * back) / (1 + Math.pow(d / ref, 1.4));
  out.lp = clamp(19000 * Math.exp(-d / 26) * (1 - 0.4 * back), 900, 19000);
  out.wet = clamp(0.1 + d / 70, 0.1, 0.55);
  return out;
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
  E: null, dead: false, tries: 0, triedAt: -1e9, hidden: false, wokeAt: -1e9, early: 0, inited: false,
  ran: false, clock: -1, clockAt: 0, nudgeAt: 0, taps: 0, tapAt: 0, rebuilt: 0, bank: null, baked: false,   // see watch()
  now: 0, dt: 0, rnd: makeRng(90210), vo: makeAnnouncer(),
  musicWant: 'none', musicOn: null,
  pend: [], spare: [],                        // sounds waiting for their moment: {at, id, o}, and used records
  keys: new Map(),                            // rate-limit and group names per player, made once
  sight: 0, sightOf: '', lookEnd: 0, threwAt: -9, soakTo: null, soak: 0, soakAt: -9,
  packAsked: false, sfxAsked: false, tailAt: -9, sfx: null, decoders: null, packSeen: {}, decodeQ: [], decoding: false,
  trk: new Map(), turrets: new Map(),         // per-player stride / shield memory; last known turret positions
  stride: 0, foot: 1, beatAt: 0, shield: 0, shieldHit: -9, hp: 100, healing: false,
  ring: null, ringUntil: 0, ringFor: 2.8,
  cdN: 0, endN: 0, leftMax: 0, verdict: '', verdictAt: 0,
  stats: { by: {}, rec: {}, vo: [] },
};
const SP = { dist: 0, pan: 0, gain: 1, lp: 19000, wet: 0.1 };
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
  try { if (ac) S.E = makeEngine(ac, cfgNow()); } catch (e) { S.E = null; }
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
      S.sfx[id] = r[2].length; for (const t of r[2]) S.decodeQ.push({ id, b64: t[1], sec: t[0], pk: r[0], soft: r[1] });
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
    const ac = decoderAt(E, job.sec ? RATES.sfx : id.startsWith('vo_') ? RATES.voice : 1e9);
    const p = ac.decodeAudioData(bytes.buffer, done, () => done(null)); if (p && p.catch) p.catch(() => done(null));
  } catch (e) { done(null); }
}
/** Store a take of sfx-pack.js. Decoders disagree about the silence an MP3 begins with, so the start is found by ear:
 *  the first sample that comes near the peak. Length and level come from the pack. */
function addSfx(E, job, buf) {
  const d = buf.getChannelData(0), sr = buf.sampleRate, n = d.length; let peak = 0, i = 0;
  for (let j = 0; j < n; j++) { const a = d[j] < 0 ? -d[j] : d[j]; if (a > peak) peak = a; }
  if (peak < 0.002) return;
  const near = peak * (job.soft ? 0.012 : 0.07); while (i < n && d[i] < near && d[i] > -near) i++;
  const a = Math.max(0, i - Math.round(sr * (job.soft ? 0.004 : 0.0008))), m = Math.min(Math.ceil(job.sec * sr), n - a), cut = E.ac.createBuffer(1, m, sr);
  cut.getChannelData(0).set(d.subarray(a, a + m));                        // only what is heard is kept in memory
  const e = { buf: cut, gain: Math.pow(10, job.pk / 20) / 0.92, head: 0, len: m / sr, rec: true };
  const have = E.bank[job.id]; if (have && have[0].rec) have.push(e); else E.bank[job.id] = [e];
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
/** Play a sound now. With o.x / o.z it is a world sound: attenuated, panned, filtered, occluded and (far away) late. */
function emit(id, o, arrived) {
  const E = live(); if (!E) return false;
  const def = DEFS[id] || EXTRA[id]; let sp = null;
  if (coming(id) && !ready(E, id)) hurry(id);
  if (!(def && def.build) && !E.bank[id]) return false;
  if (o.x != null && o.z != null) {
    const s = G.self, lx = s ? s.x : 0, lz = s ? s.z : 0;
    sp = spatial(lx, lz, s ? s.yaw : 0, o.x, o.z, (def && def.ref) || REF, SP);
    if (sp.dist > HEAR) return false;
    if (sp.dist > 2 && !los(G.world, lx, EYE, lz, o.x, 1.3, o.z)) { sp.gain *= 0.6; sp.lp = Math.max(700, sp.lp * 0.33); sp.wet = Math.min(0.6, sp.wet + 0.12); }
    if (!arrived && sp.dist > 12) { later(Math.min(sp.dist / SOUND_SPEED, MAX_LAG), id, o); return true; }
  }
  if (sp && id.startsWith('far_')) sp.lp = Math.max(sp.lp, 3200);      // the take is dull already
  if (!startVoice(E, id, o, sp, E.ac.currentTime + 0.002)) return false;
  if (E.ac.state !== 'running') S.early++;
  count(S.stats.by, id); if (E.bank[id] && E.bank[id][0].rec) count(S.stats.rec, id);
  return true;
}
const FIELDS = ['x', 'z', 'vol', 'rate', 'pan', 'dur', 'kind', 'part', 'key', 'grp', 'poly', 'prio'];
function fill(to, o) { for (let i = 0; i < FIELDS.length; i++) to[FIELDS[i]] = o[FIELDS[i]]; return to; }
/** Options for a sound that is played at once: one record used again and again, so a firefight leaves no litter. */
const ONE = fill({}, NONE);
function opt(vol, rate, x, z) { fill(ONE, NONE); ONE.vol = vol; ONE.rate = rate; ONE.x = x; ONE.z = z; return ONE; }
function later(delay, id, o) {
  if (!live()) return;
  const p = S.spare.pop() || { at: 0, id: '', o: {} }; p.at = S.now + delay; p.id = id; fill(p.o, o); S.pend.push(p);
}
function unpend(i) { const p = S.pend[i], top = S.pend.pop(); if (i < S.pend.length) S.pend[i] = top; S.spare.push(p); return p; }
function firePending(now) {
  for (let i = S.pend.length - 1; i >= 0; i--) {
    if (now < S.pend[i].at) continue;
    const p = unpend(i); if (now - p.at < 0.5) emit(p.id, p.o, true);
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
    const p = plan[i]; opt((o ? o.vol : 1) * p.vol, p.rate, o ? o.x : null, o ? o.z : null); ONE.grp = o ? 'hands@' + o.key : 'hands'; ONE.poly = 3; if (o) { ONE.prio = 1; ONE.key = p.id + o.key; }
    if (p.at < 0.012) emit(p.id, ONE); else later(p.at, p.id, ONE);
  }
  return true;
}
/** What a shot leaves behind once it is out: the open air answering, and the case landing. Only with recordings, and
 *  each kind in a group of its own, so that full auto holds two tails and not twenty. */
function aftermath(id, x, z) {
  const E = live(), g = GUNS[id], tail = g && 'tail_' + g.cls; if (!E || !g) return;
  const mine = x == null;
  if (g.air && E.place !== 'room' && ready(E, tail)) { const o = opt(g.air * (E.place === 'field' ? 1.25 : 1) * (mine ? (S.now - S.tailAt < 0.2 ? 0.55 : 1) : 0.7), 0.96 + S.rnd() * 0.08, x, z); o.grp = mine ? 'tail' : 'tail@'; o.poly = mine ? 2 : 1; o.key = mine ? 'tail' : 'tail@'; emit(tail, o); if (mine) S.tailAt = S.now; }   // under full auto it steps back
  if (!mine) return;
  const shed = shedId(id, ground(G.world, E.place)); if (!shed || !ready(E, shed)) return;
  const o = opt((g.air ? 0.8 : 1) * (0.75 + S.rnd() * 0.35), (g.cls === 'heavy' ? 0.82 : g.cls === 'mid' ? 0.94 : 1.1) + S.rnd() * 0.12); o.pan = 0.3 + S.rnd() * 0.35; o.key = 'case'; o.grp = 'case';
  later((BOLT[id] ? BOLT[id][0] + 0.55 : id === 'scatter' ? 0.75 : 0.44) + S.rnd() * 0.09, shed, o);
}
/** Start the next announcer line when the voice is free. */
function announce(E, now) {
  const line = S.vo.next(now); if (!line) return;
  const take = E.bank['vo_' + line]; if (!take || cfgNow().voice <= 0) return;
  const e = take[0], at = E.ac.currentTime + 0.01, n = E.ac.createBufferSource();
  n.buffer = e.buf; chain(n, gainNode(E.ac, e.gain), E.mix.voice); n.start(at, e.head, e.len);
  duck(E, 0.4, e.len + 0.25, at); S.vo.hold(now, e.len);
  S.stats.vo.push(line); if (S.stats.vo.length > 32) S.stats.vo.shift();
}

// ---------- game glue ----------
function resetMatch() {
  for (let i = S.pend.length - 1; i >= 0; i--) unpend(i);
  S.trk.clear(); S.turrets.clear(); S.vo.clear();
  S.stride = 0; S.beatAt = 0; S.shield = 0; S.ringUntil = 0; S.cdN = 0; S.endN = 0; S.leftMax = 0; S.verdictAt = 0;
  S.keys.clear(); S.sight = 0; S.lookEnd = 0; S.soakTo = null;
  if (S.E) S.E.last.clear();
}
const posX = (p) => (p.rx != null ? p.rx : p.x), posZ = (p) => (p.rz != null ? p.rz : p.z);
/** Play at a player's position, or centred when it is me. */
function atPlayer(id, sound, o) {
  const p = G.players.get(id); if (!p) return;
  if (p.isMe || id === G.meId) emit(sound, o); else emit(sound, { ...o, x: posX(p), z: posZ(p) });
}
/** Names for the reports of one other player's blaster: [rate-limit key, group]. */
function shotNames(by, id) {
  let k = S.keys.get(by); if (!k) S.keys.set(by, k = {});
  return k[id] || (k[id] = [id + by, id + '@', 'far' + by]);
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
  const along = (s.x - o[0]) * d[0] + (EYE - o[1]) * d[1] + (s.z - o[2]) * d[2];
  if (along < 3 || along > (e.len || 0) - 0.2) return;
  const cx = o[0] + d[0] * along, cy = o[1] + d[1] * along, cz = o[2] + d[2] * along, miss = Math.hypot(cx - s.x, cy - EYE, cz - s.z);
  if (miss < WHIZ_R) emit('whiz', opt(1.15 - 0.5 * miss / WHIZ_R, 0.9 + S.rnd() * 0.25, cx, cz));
  const g = GUNS[e.w]; if (g && g.air && g.cls !== 'light' && miss < SNAP_R) emit('snap', opt(1 - 0.75 * miss / SNAP_R, 0.92 + S.rnd() * 0.16, cx, cz));   // faster than sound: it cracks as it goes by
}
/** A shot ends on a real wall or in a real sofa: heard there, a moment after the report. */
function meets(e, vol) { const p = e.hit.p, o = opt(vol * (e.pellet ? 0.6 : 1), 0.92 + S.rnd() * 0.16, p[0], p[2]); later(0.02 + Math.min(0.1, (e.len || 0) / 400), e.hit.soft ? 'wall_soft' : 'wall_hard', o); }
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
  for (let i = 0; i < n; i++) later(Math.max(0, warn + i * gap - 0.8), 'strike_fall', { x: to[0], z: to[2], rate: 0.92 + 0.08 * i, key: 'fall' + i });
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

const ON = {
  phase({ from, to }) {
    if (to === 'countdown') { resetMatch(); setTimeout(settle, 0); S.musicWant = 'none'; return; }
    if (to === 'play') { S.musicWant = 'match'; if (from === 'countdown') { emit('go', NONE); Sound.say('go'); } return; }
    S.musicWant = 'menu';
    if (to === 'end') return;                 // the last tag still gets its confirm; the world rings out
    for (let i = S.pend.length - 1; i >= 0; i--) unpend(i);
    if (S.E) hush(S.E, S.E.ac.currentTime);
  },
  cfg() { applyCfg(); },
  pause({ on }) { const E = S.E; if (E) E.mix.world.gain.setTargetAtTime(on && G.role === 'solo' ? 0 : 1, E.ac.currentTime, 0.03); },
  shot(e) {
    const w = WEAPONS[e.w]; if (!w || w.melee) return;
    const id = SHOT_ID[e.w];
    if (!e.mine) {
      if (e.o) {                                // near: its own report; far: more and more the dull one of its calibre
        const s = G.self, E = live(), g = GUNS[e.w] || GUNS.pulse, far = 'far_' + g.cls, d = s ? dist2(s.x, s.z, e.o[0], e.o[2]) : 0, m = g.air && E && ready(E, far) ? farShare(d) : 0, n = shotNames(e.by, id);
        if (m < 0.9) { const o = opt(1 - m, 0.95 + S.rnd() * 0.1, e.o[0], e.o[2]); o.key = n[0]; o.grp = n[1]; o.prio = 2; emit(id, o); }
        if (m > 0.1) { const o = opt(m, 0.94 + S.rnd() * 0.12, e.o[0], e.o[2]); o.key = n[2]; o.grp = 'far@'; o.poly = 3; o.prio = 1; emit(far, o); }
        else if (d > 2) aftermath(e.w, e.o[0], e.o[2]);
      }
      whiz(e); if (e.hit && e.hit.real) meets(e, 0.8); return;
    }
    if (e.hit && e.hit.real) meets(e, 1);
    const r = opt(1, 0.97 + S.rnd() * 0.06); if (S.E && ready(S.E, id)) r.poly = 2;       // a recording rings on: the round after next cuts it
    if (!emit(id, r)) return;
    busy(); aftermath(e.w);
    const left = G.self && G.self.ammo ? G.self.ammo[e.w] : null, fam = HANDS[w.fam], bolt = BOLT[e.w];
    if (left != null && left <= Math.max(1, w.mag * 0.2)) { const o = opt(0.5, 1.25 * fam.dry); o.key = 'low'; emit('dry', o); }   // the magazine is running out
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
    const o = opt(e.heavy ? 1.2 : 1, e.heavy ? 0.72 : 1, posX(p), posZ(p)); o.key = shotNames(e.by, 'blade')[0]; emit('blade_quick', o);
    if (h) emit('blade_hit', opt(vol, rate, posX(p), posZ(p)));
  },
  inspect(e) { if (e && e.mine !== false) lookOver(S.now); },
  /** Body, head, a shield that held, a shield I just broke: four different answers to a hit. */
  hitconfirm(e) {
    if (e.to != null && !G.players.has(e.to) && findTurret(e.to)) return;      // a turret: the shot already ticked
    const soak = S.soakTo === e.to && S.now - S.soakAt < 0.05 ? S.soak : 0; S.soakTo = null;
    emit(e.head ? 'hit_head' : soak === 1 ? 'hit_shield' : 'hit', opt(1, e.zone === 'legs' ? 0.88 : 1));
    if (soak === 2) emit('hit_break', NONE);
    if (e.kill) later(0.07, 'tagged', NONE);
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
  },
  kill(e) {
    if (e.me) { S.ringUntil = 0; handsOff(); emit('out', NONE); return; }
    if (e.mine) later(0.07, 'tagged', NONE);
    const p = G.players.get(e.to);
    if (p && p.boss) { emit('boom', { x: posX(p), z: posZ(p), vol: 1.15, rate: 0.72 }); later(0.35, 'level_up', { vol: 0.8, key: 'bossdown' }); return; }   // a boss goes down with a blast and a fanfare
    if (p && !emit('fall', { x: posX(p), z: posZ(p), rate: 0.94 + S.rnd() * 0.12, prio: 2 })) emit('shield_break', { x: posX(p), z: posZ(p), vol: 0.5, rate: 1.25, prio: 1 });   // gear and weapon hit the ground
  },
  streak(e) { later(0.22, 'kill', { rate: 1.12 + Math.min(e.n || 2, 10) * 0.04, key: 'streak' }); if (e.line) Sound.say(e.line); },
  spawn(e) { if (G.phase !== 'play') return; if (e.me) emit('back', NONE); else emit('respawn', { x: e.x, z: e.z, vol: 0.6, prio: 1 }); },
  reload(e) {
    const w = WEAPONS[e.w], dur = e.dur || (w ? w.reload : 2), kind = w ? HANDS[w.fam].load : 'cell';
    const left = e.mine && G.self && G.self.ammo ? G.self.ammo[e.w] || 0 : 0, plan = GUNS[e.w] ? reloadPlan(e.w, dur, left) : null, p = e.mine ? null : G.players.get(e.by);
    if (e.mine) { S.lookEnd = 0; handsOff(); if (!plan || !steps(plan)) hands('reload', dur, kind, 0, left > 0); }
    else if (!plan || !p || !steps(plan.filter((s) => s.id !== 'cloth'), { x: posX(p), z: posZ(p), vol: 0.8, key: e.by })) atPlayer(e.by, 'reload', { dur, kind, vol: 0.7, prio: 1, key: 'reload' + e.by });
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
    const line = e && e.line; if (!line) return;
    if (S.verdictAt && (line === 'win' || line === 'lose' || line === 'draw' || line === 'new_best')) { S.verdict = line === 'new_best' ? 'win' : line; S.verdictAt = S.now; S.vo.wait(S.now + STING); }
    Sound.say(line);
  },
  energy() { emit('pickup', { vol: 0.28, rate: 1.5, key: 'energy' }); },
  result(e) { S.verdict = verdict((e && e.result) || G.result); S.verdictAt = S.now + 0.3; },
};

/** 3-2-1 beeps from the countdown clock; in a timed match a falling chirp at one minute and at ten seconds (the
 *  moments the host announces, heard even without recorded voice) and a quiet tick on each of the last five seconds. */
function clocks() {
  if (G.phase === 'countdown') {
    const n = Math.ceil(G.clock.countdown);
    if (n !== S.cdN) { S.cdN = n; if (n >= 1 && n <= 3) { emit('beep', NONE); Sound.say(n === 3 ? 'three' : n === 2 ? 'two' : 'one'); } }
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
/** Boots on stone, or on a floor (and softer on grass) where the match is played indoors or on a field. */
function stepId() { return S.E && ground(G.world, S.E.place) !== 'stone' && ready(S.E, 'step_in') ? 'step_in' : 'step'; }
/** My footsteps follow the distance I cover; slower while aiming. Only in the yard: in AR my real feet do it. */
function footsteps(dt) {
  const s = G.self; if (!s || !s.alive || G.world !== 'sim') return;
  const v = s.speed || 0; if (v < 0.7) { S.stride = Math.min(S.stride, STRIDE * 0.6); return; }
  S.stride += v * dt; if (S.stride < STRIDE) return;
  S.stride -= STRIDE; S.foot = -S.foot;
  emit(stepId(), { vol: clamp(0.45 + 0.55 * v / RULES.walk, 0.45, 1.05), rate: 0.94 + S.rnd() * 0.12, pan: S.foot * 0.12 });
}
/** Heartbeat under 30 hp (faster and louder as it drops), my shield giving out, and health starting to grow back. */
function vitals(now) {
  const s = G.self; if (!s) return;
  if (s.alive && s.hp > 0 && s.hp < HP_LOW) {
    const x = s.hp / HP_LOW;
    if (now >= S.beatAt) { emit('heartbeat', { vol: lerp(1, 0.55, x) }); S.beatAt = now + lerp(0.6, 0.95, x); }
  } else S.beatAt = 0;
  const sh = s.shield || 0, hit = now - S.shieldHit < 0.5;
  if (S.shield > 0 && sh <= 0 && s.alive) emit('shield_break', { vol: hit ? 1 : 0.45, rate: hit ? 1 : 0.8 });
  const healing = !!s.healing && !!s.alive;
  if (healing && !S.healing && !(S.E && ready(S.E, 'cloth') && emit('cloth', { vol: 0.8, key: 'heal' }))) emit('shield_on', { vol: 0.3, rate: 1.7, key: 'heal' });   // health starts to grow back: a soft rising tone
  S.shield = sh; S.hp = s.hp; S.healing = healing;
}
/** Other players: footsteps I can hear close by (drones always, people only in the yard) and their shields breaking. */
function eachPlayer(p) {
  if (p.isMe || p.id === G.meId) return;
  let t = S.trk.get(p.id); if (!t) { t = { acc: 0, shield: 0 }; S.trk.set(p.id, t); }
  const sh = p.shield || 0, x = posX(p), z = posZ(p), s = G.self;
  if (t.shield > 0 && sh <= 0 && p.alive) emit('shield_break', { x, z, vol: 0.6, prio: 1 });
  t.shield = sh;
  if (!p.alive || !(p.speed > 1.2) || (G.world !== 'sim' && !p.bot)) return;
  t.acc += p.speed * S.dt; if (t.acc < STRIDE) return;
  t.acc = 0;
  if (s && dist2(s.x, s.z, x, z) < STEP_HEAR) emit(stepId(), { x, z, vol: 1.5, rate: 0.9 + S.rnd() * 0.16, key: 'step' + p.id });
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
    const g = gainNode(E.ac, 0), osc = [3620, 3624].map((f) => { const o = E.ac.createOscillator(); o.frequency.value = f; o.connect(g); o.start(t); return o; });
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
 *  `tap` names a mixer node to record in place of the master output (e.g. 'musicIn', 'pre'). */
function renderMix(seconds, fn, cfg, sampleRate, tap) {
  const OAC = offlineCtor(), sr = sampleRate || 48000;
  if (!OAC) return Promise.reject(new Error('no OfflineAudioContext'));
  const off = new OAC(2, Math.ceil(seconds * sr), sr), E = makeEngine(off, { ...DEFAULT_CFG, ...cfg });
  reverbOn(E);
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
    place: E ? E.place : '', queue: S.vo.q.map((e) => e.line), pending: S.pend.length, ring: !!S.ring, stats: S.stats };
}

export const Sound = {
  /** Subscribe to the bus. Audio itself starts in unlock(), which main.js calls from the first user gestures. */
  init() {
    if (S.inited) return; S.inited = true;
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
    S.now = now; S.dt = dt; watch();
    const E = live(); if (!E) return;
    const t = E.ac.currentTime;
    if (S.musicOn !== S.musicWant) { S.musicOn = S.musicWant; setMusic(E, S.musicWant, t + 0.02); }
    tickMusic(E, t + LOOKAHEAD, t);
    firePending(now); announce(E, now); clocks();
    if (S.verdictAt && now >= S.verdictAt) stinger();
    if (G.phase === 'play' && !(G.paused && G.role === 'solo')) { sights(now); footsteps(dt); vitals(now); G.players.forEach(eachPlayer); rememberTurrets(); }
    ringing(E, now);
  },
  /** Play a sound id. opts: {x, z} world position in metres (omit for a centred sound), vol (1 = designed level), rate (pitch). */
  play(id, opts) { emit(id, opts || NONE); },
  /** Queue an announcer line (a LINES key). Silent when no recorded take vo_<line> is loaded. */
  say(line) {
    const E = live(); if (!E || !LINES[line] || !E.bank['vo_' + line]) return;
    S.vo.push(line, S.now);
  },
  /** 'menu' | 'match' | 'none'. Cross-fades; a recorded mus_<name> take replaces the generated bed. */
  music(name) { S.musicWant = MUSIC[name] ? name : 'none'; },
  lab: { ids: SFX_IDS, defs: DEFS, rates: RATES, music: MUSIC, ceiling: CLIP_TOP, ref: REF, hands: HANDS, tail: (kind) => tailOf(kind).tau * tailOf(kind).wet, render: renderDef, mix: renderMix, spatial, announcer: makeAnnouncer, state: labState, engine: () => S.E },
};
