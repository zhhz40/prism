// Sound lab: every synthesized id rendered offline and drawn as a spectrogram with its measured numbers, plus a board
// to audition the live engine (tiles play, sliders are the cfg mixer, "Firefight" feeds fake bus events).
//   node tools/shot.cjs demo/audio.demo.js --w 1600 --h 1100 --steps all,weapons,armoury,hands,blasts,music,mix --touch 0
// test/e2e/audio.cjs drives window.__audioLab (measurements) and window.__audio (the live module) from this page.
import { GUNS as TAKES } from '../src/audio/takes.js';
import { placeOf } from '../src/audio/place.js';
import { Sound } from '../src/audio/audio.js';
import { bus } from '../src/core/bus.js';
import { G, resetSelf, setPhase } from '../src/core/state.js';
import { DEFAULT_CFG } from '../src/core/store.js';
import { WEAPONS, WEAPON_IDS, GADGETS } from '../src/core/const.js';
import { dirFrom, makeRng } from '../src/core/util.js';
import * as Arena from '../src/core/arena.js';

const lab = Sound.lab, SR = 48000, GUNS = WEAPON_IDS.filter((id) => !WEAPONS[id].melee), FIRST = ['pulse', 'scatter', 'longshot', 'volt'];
G.cfg = { ...DEFAULT_CFG }; G.profile = { cfg: G.cfg }; G.meId = 'me'; resetSelf();
Sound.init({});

// ---------- analysis ----------
function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit;
    if (i < j) { const a = re[i]; re[i] = re[j]; re[j] = a; const b = im[i]; im[i] = im[j]; im[j] = b; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < half; k++) {
        const xr = re[i + k + half] * cr - im[i + k + half] * ci, xi = re[i + k + half] * ci + im[i + k + half] * cr;
        re[i + k + half] = re[i + k] - xr; im[i + k + half] = im[i + k] - xi; re[i + k] += xr; im[i + k] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}
const N = 2048, hann = new Float32Array(N).map((_, i) => 0.5 - 0.5 * Math.cos(2 * Math.PI * i / (N - 1)));
/** Magnitude spectrum of N samples starting at `from` (Hann window, zero padded past `to`). */
function spectrum(x, from, to, out) {
  const re = new Float32Array(N), im = new Float32Array(N);
  for (let i = 0; i < N; i++) { const j = from + i; re[i] = j >= 0 && j < to ? x[j] * hann[i] : 0; }
  fft(re, im);
  for (let b = 0; b < N / 2; b++) out[b] = Math.hypot(re[b], im[b]);
  return out;
}
/** Mean frequency of x[from..to), weighted by spectral power (pow 2: where the energy sits) or magnitude (pow 1). */
function centroid(x, sr, from, to, pow) {
  const acc = new Float64Array(N / 2), mag = new Float32Array(N / 2); let num = 0, den = 0;
  for (let p = from; p < to; p += N / 4) { spectrum(x, p, to, mag); for (let b = 0; b < N / 2; b++) acc[b] += pow === 2 ? mag[b] * mag[b] : mag[b]; }
  for (let b = 1; b < N / 2; b++) { num += acc[b] * b * sr / N; den += acc[b]; }
  return den > 0 ? num / den : 0;
}
/** Peak and RMS of x after a high-pass at hz. At 300 Hz that is what a phone speaker can still deliver. */
function above(x, sr, hz) {
  const w = 2 * Math.PI * hz / sr, cs = Math.cos(w), al = Math.sin(w) / (2 * Math.SQRT1_2), a0 = 1 + al;
  const b0 = (1 + cs) / 2 / a0, b1 = -(1 + cs) / a0, a1 = -2 * cs / a0, a2 = (1 - al) / a0;
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0, peak = 0, sum = 0;
  for (let i = 0; i < x.length; i++) { const y = b0 * x[i] + b1 * x1 + b0 * x2 - a1 * y1 - a2 * y2; x2 = x1; x1 = x[i]; y2 = y1; y1 = y; if (Math.abs(y) > peak) peak = Math.abs(y); sum += y * y; }
  return { peak, rms: Math.sqrt(sum / Math.max(1, x.length)) };
}
const dB = (v) => (v > 1e-9 ? 20 * Math.log10(v) : -180);
const r1 = (v) => Math.round(v * 10) / 10, r2 = (v) => Math.round(v * 100) / 100;
/** Numbers for one rendered buffer. `dur` = designed length: anything after it must be silence. */
function analyze(buf, dur) {
  const sr = buf.sampleRate, n = buf.length, ch = buf.numberOfChannels, mono = new Float32Array(n);
  let peak = 0, nan = 0, tail = 0, sum = 0;
  const end = Math.min(n, Math.round(dur * sr));
  for (let c = 0; c < ch; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) { const v = d[i], a = Math.abs(v); if (!Number.isFinite(v)) nan++; if (a > peak) peak = a; if (i >= end && a > tail) tail = a; mono[i] += v / ch; }
  }
  let last = 0; for (let i = n - 1; i >= 0; i--) if (Math.abs(mono[i]) > peak * 0.01) { last = i; break; }
  let top = 0; for (let i = 0; i < n; i++) if (Math.abs(mono[i]) > Math.abs(mono[top])) top = i;
  for (let i = 0; i <= last; i++) sum += mono[i] * mono[i];
  return { ch, nan, top: Math.round(top / sr * 1000) / 1000, peakDb: r1(dB(peak)), rmsDb: r1(dB(Math.sqrt(sum / (last + 1)))), t40: Math.round(last / sr * 1000) / 1000,
    tailDb: r1(dB(tail)), centroid: Math.round(centroid(mono, sr, 0, last + 1, 2)), attack: Math.round(centroid(mono, sr, 0, Math.round(sr * 0.03), 2)),
    magCentroid: Math.round(centroid(mono, sr, 0, last + 1, 1)), magAttack: Math.round(centroid(mono, sr, 0, Math.round(sr * 0.03), 1)),
    phoneDb: r1(dB(above(mono, sr, 300).peak)), mono };
}
const cache = new Map(), SEEDS = [2024, 7, 99, 31337, 5];
function peakOf(buf) { let p = 0; for (let c = 0; c < buf.numberOfChannels; c++) { const d = buf.getChannelData(c); for (let i = 0; i < d.length; i++) p = Math.max(p, Math.abs(d[i])); } return dB(p); }
/** Measure one id. The noise layers start at seeded random offsets, so the peak is taken over five seeds: the
 *  calibrated gain puts their average on the design level, and the spread shows how much variants differ. */
async function measure(id, opts) {
  const key = id + JSON.stringify(opts || {}); if (cache.has(key)) return cache.get(key);
  const d = lab.defs[id], dur = d.len ? d.len(opts || {}) : d.dur, buf = await lab.render(id, opts, SEEDS[0], SR), m = analyze(buf, dur), peaks = [peakOf(buf)];
  for (let i = 1; i < SEEDS.length; i++) peaks.push(peakOf(await lab.render(id, opts, SEEDS[i], SR)));
  const avg = peaks.reduce((a, b) => a + b, 0) / peaks.length;
  m.id = id; m.dur = dur; m.pk = d.pk; m.gain = d.g; m.peakAvgDb = r1(avg); m.peakMinDb = r1(Math.min(...peaks)); m.peakMaxDb = r1(Math.max(...peaks));
  m.suggest = Math.round(d.g * Math.pow(10, (d.pk - avg) / 20) * 1000) / 1000;
  cache.set(key, m); return m;
}
/** What the ear goes by, on a phone speaker: how the energy above 300 Hz is spread over eight bands (to 12 kHz) and five
 *  stretches of time, in dB below the loudest patch (at most 36), so level plays no part. */
const EDGES = [300, 480, 760, 1200, 1900, 3000, 4800, 7600, 12000], SLICES = [0, 0.02, 0.06, 0.14, 0.3, 0.7];
function fingerprint(m) {
  const mag = new Float32Array(N / 2), out = []; let top = 0;
  for (let s = 0; s < SLICES.length - 1; s++) {
    const a = Math.round(SLICES[s] * SR), b = Math.round(SLICES[s + 1] * SR), sum = new Float64Array(8);
    for (let p = a; p < b; p += N / 4) { spectrum(m.mono, p, Math.min(b, p + N, m.mono.length), mag); for (let i = 1; i < N / 2; i++) { const f = i * SR / N, k = EDGES.findIndex((e) => f < e) - 1; if (k >= 0) sum[k] += mag[i] * mag[i]; } }
    for (const v of sum) { out.push(v); top = Math.max(top, v); }
  }
  return out.map((v) => Math.max(-36, 10 * Math.log10(v / top + 1e-9)));
}
/** How far apart the reports are: for every pair the RMS difference of their fingerprints (dB), nearest first. */
async function apart() {
  const list = []; for (const id of GUNS) list.push([id, fingerprint(await measure('shot_' + id))]);
  const out = [];
  for (let i = 0; i < list.length; i++) for (let j = 0; j < i; j++) out.push([list[j][0], list[i][0], r1(Math.sqrt(list[i][1].reduce((q, v, k) => q + (v - list[j][1][k]) ** 2, 0) / 40))]);
  return out.sort((a, b) => a[2] - b[2]);
}
function strip(m) { const o = { ...m }; delete o.mono; return o; }
/** Output numbers of a mix render. `master` = master gain: `hotPct` counts samples inside the soft clipper's bend and
 *  `ceiling` is the most the output can ever be at that volume. */
function mixStats(buf, master) {
  let peak = 0, nan = 0, hot = 0, sum = 0; const n = buf.length, bend = 0.7 * master;
  for (let c = 0; c < buf.numberOfChannels; c++) {
    const d = buf.getChannelData(c);
    for (let i = 0; i < n; i++) { const a = Math.abs(d[i]); if (!Number.isFinite(d[i])) nan++; if (a > peak) peak = a; if (a > bend) hot++; sum += a * a; }
  }
  return { peak: Math.round(peak * 1e4) / 1e4, peakDb: r1(dB(peak)), rmsDb: r1(dB(Math.sqrt(sum / (n * buf.numberOfChannels)))), nan, hotPct: Math.round(hot / (n * buf.numberOfChannels) * 1e4) / 100,
    ceiling: Math.round(lab.ceiling * master * 1e4) / 1e4 };
}
const T0 = 0.3;   // scenarios start here: for its first 0.2 s a new mixer runs around the limiter while it settles
/** A deterministic 4 s firefight: two rifles, a Volt burst, shotgun blasts, a grenade, hits and steps around the listener. */
function firefight(rig) {
  const rng = makeRng(5), sp = (x, z, ref) => lab.spatial(0, 0, 0, x, z, ref || 9, {}), play = (id, t, o, at) => rig.play(id, T0 + t, o, at);
  for (let t = 0.05; t < 3.8; t += 0.15) play('shot_pulse', t, { rate: 0.97 + rng() * 0.06 });
  for (let t = 0.3; t < 3.6; t += 0.08) if (Math.floor(t / 0.7) % 2 === 0) play('shot_volt', t, { key: 'v1', grp: 'shot_volt@', rate: 0.95 + rng() * 0.1 }, sp(8, -6));
  for (let t = 0.2; t < 3.8; t += 0.17) play('shot_pulse', t, { key: 'p2', grp: 'shot_pulse@' }, sp(-14, -9));
  for (let t = 0.5; t < 3.8; t += 0.9) play('shot_scatter', t, { key: 's3', grp: 'shot_scatter@' }, sp(5, 4));
  for (let t = 0.4; t < 3.8; t += 0.35) { play('hit', t); play('step', t + 0.1); }
  play('boom', 1.5, {}, sp(6, -3, 16)); play('hurt', 1.52); play('kill', 2.4); play('shot_longshot', 2.9, { key: 'l4', grp: 'shot_longshot@' }, sp(-20, 10));
}
const scenarios = {
  // twenty shots of each weapon started 5 ms apart with the voice manager bypassed (distinct keys and groups)
  raw: (id) => (rig) => { for (let i = 0; i < 20; i++) rig.play(id, T0 + i * 0.005, { key: 'k' + i, grp: 'g' + i }); },
  // the same request stream through the normal rate limit and polyphony
  managed: (id) => (rig) => { for (let i = 0; i < 20; i++) rig.play(id, T0 + i * 0.005); },
  single: (id) => (rig) => { rig.play(id, T0); },
  // the very first thing a new mixer plays (the tap that unlocked the audio)
  first: (id) => (rig) => { rig.play(id, 0.002); },
};
/** Six blasters at once for 4 s as the game plays them: mine in the middle, five others 3 to 12 m away, everyone holding
 *  the trigger. The highest number of voices sounding at one moment is noted on the rig. */
const SIX = [['rapid', 'monsoon', ['volt', 'cyclone', 'buzz', 'wasp', 'forge']], ['heavy', 'cadence', ['torrent', 'brute', 'monsoon', 'scatter', 'skylark']], ['same', 'monsoon', ['monsoon', 'monsoon', 'monsoon', 'monsoon', 'monsoon']]];
const AROUND = [[3, -1], [-5, -4], [2, -8], [-9, 5], [8, 9]];
const six = (own, others) => (rig) => {
  const shots = [];
  [own, ...others].forEach((w, i) => { for (let t = 0.05 + i * 0.013; t < 4; t += Math.max(WEAPONS[w].gap, 0.05)) shots.push([t, w, i]); });
  shots.sort((a, b) => a[0] - b[0]);
  for (const [t, w, i] of shots) {
    const id = 'shot_' + w; let most = 0;
    if (!i) rig.play(id, T0 + t); else rig.play(id, T0 + t, { key: id + i, grp: id + '@', prio: 2 }, lab.spatial(0, 0, 0, AROUND[i - 1][0], AROUND[i - 1][1], lab.defs[id].ref || lab.ref, {}));
    for (const s of rig.E.strips) if (s.t1 > T0 + t && !s.fading) most++;
    rig.E.most = Math.max(rig.E.most || 0, most);
  }
};
async function mixRun(seconds, fn, cfg) {
  let E = null; const c = { ...DEFAULT_CFG, ...cfg }, buf = await lab.mix(seconds, (rig) => { E = rig.E; fn(rig); }, c, SR);
  return { ...mixStats(buf, c.vol * c.vol), most: E.most || 0, started: E.started, stolen: E.stolen, dropped: E.dropped };
}
const LOUD = { vol: 1, sfx: 1, voice: 1, music: 1 };
/** A steady quiet tone (`hz`) through the whole mixer from the first sample. A new limiter starts 12 dB down and takes
 *  150 ms to settle; the mixer must hide that. Returns the settled gain and the lowest / highest 5 ms level of the
 *  first second (dB re settled), plus the level at a few instants around the hand-over to the limiter. */
async function warmup(hz, sr) {
  const buf = await lab.mix(1.2, (rig) => {
    const ac = rig.E.ac, o = ac.createOscillator(), g = ac.createGain(); o.frequency.value = hz; g.gain.value = 0.05; o.connect(g); g.connect(rig.E.mix.sfx); o.start(0);
  }, LOUD, sr), d = buf.getChannelData(0), win = Math.round(sr * 0.005);
  const level = (from) => { let p = 0; for (let i = from; i < from + win; i++) p = Math.max(p, Math.abs(d[i])); return p; }, ref = level(sr);
  const out = { hz, sr, settledDb: r2(dB(ref / 0.05)), lowDb: 0, highDb: -200, at: {} };
  for (let p = Math.round(sr * 0.01); p + win < sr; p += win) { const v = r2(dB(level(p) / ref)); out.lowDb = Math.min(out.lowDb, v); out.highDb = Math.max(out.highDb, v); }
  for (const ms of [10, 30, 60, 100, 150, 170, 180, 190, 210, 300]) out.at[ms] = r2(dB(level(Math.round(sr * ms / 1000)) / ref));
  return out;
}
/** Ten rounds of a weapon at its own pace, from the recordings the page has decoded, with the open-air tails they leave. */
const burst = (w, vol) => mixRun(1.2 + 10 * Math.max(WEAPONS[w].gap, 0.05), (rig) => {
  rig.E.bank = lab.engine().bank; const g = TAKES[w], id = 'shot_' + w;
  for (let i = 0; i < 10; i++) { const t = T0 + i * Math.max(WEAPONS[w].gap, 0.05); rig.play(id, t, { rate: 0.97 + (i % 4) * 0.02 }); if (g.air) rig.play('tail_' + g.cls, t, { vol: g.air, key: 'tail', grp: 'tail', poly: 2 }); }
}, vol);
/** The firefight of mixTests() with recordings: six people holding the trigger, and a grenade. */
const packFight = (vol) => mixRun(4.8, (rig) => { rig.E.bank = lab.engine().bank; six('forge', ['monsoon', 'cyclone', 'cadence', 'scatter', 'skylark'])(rig); rig.play('boom', T0 + 1.5, {}, lab.spatial(0, 0, 0, 5, -3, 16, {})); }, vol);
/** part: 0 the first two weapons, 1 the other two, 2 the crowds, 3 the first sounds of a mixer; none: all of them. */
async function mixTests(part) {
  const all = part == null, out = {}, bed = (rig) => { rig.music('match', 0); rig.tick(4.8); firefight(rig); };
  for (const w of all ? FIRST : part < 2 ? FIRST.slice(part * 2, part * 2 + 2) : []) {
    out['single_' + w] = await mixRun(2.5, scenarios.single('shot_' + w));
    out['managed_' + w] = await mixRun(2.5, scenarios.managed('shot_' + w));
    out['raw_' + w] = await mixRun(2.5, scenarios.raw('shot_' + w));
    out['raw_' + w + '_max'] = await mixRun(2.5, scenarios.raw('shot_' + w), LOUD);
  }
  if (all || part === 2) {
  out.raw_all4_plus_boom_max = await mixRun(3.3, (rig) => { let i = 0; for (const w of FIRST) for (let n = 0; n < 5; n++) rig.play('shot_' + w, T0 + (i++) * 0.004, { key: 'k' + i, grp: 'g' + i }); rig.play('boom', T0 + 0.01); }, LOUD);
  for (const [name, own, others] of SIX) { out['six_' + name] = await mixRun(4.8, six(own, others)); out['six_' + name + '_max'] = await mixRun(4.8, six(own, others), LOUD); }
  out.firefight = await mixRun(4.8, bed);
  out.firefight_max = await mixRun(4.8, bed, LOUD);
  }
  if (!all && part !== 3) return out;
  for (const id of ['ui_tap', 'beep', 'boom']) { out['first_' + id] = await mixRun(2.8, scenarios.first(id)); out['later_' + id] = await mixRun(2.8, scenarios.single(id)); }
  out.first_20_scatter_max = await mixRun(2.5, (rig) => { for (let i = 0; i < 20; i++) rig.play('shot_scatter', 0.002 + i * 0.005, { key: 'k' + i, grp: 'g' + i }); }, LOUD);
  return out;
}
/** Level, tone and continuity of a generated bed over `seconds`, after its 1.8 s fade-in. Taken at the music bus input
 *  (before its slider and the limiter), so the numbers are the bed itself. */
async function musicTest(name, seconds) {
  const buf = await lab.mix(seconds, (rig) => { rig.music(name, 0); rig.tick(seconds); }, {}, SR, 'musicIn');
  const sr = buf.sampleRate, L = buf.getChannelData(0), R = buf.getChannelData(1), from = Math.round(sr * 2.5), win = Math.round(sr * 0.5);
  let peak = 0, sum = 0, nan = 0, quiet = 0, loudest = -200, softest = 0, cnt = 0;
  const mono = new Float32Array(buf.length);
  for (let i = 0; i < buf.length; i++) { mono[i] = (L[i] + R[i]) / 2; if (!Number.isFinite(mono[i])) nan++; }
  for (let p = from; p + win <= buf.length; p += win) {
    let s = 0; for (let i = p; i < p + win; i++) { s += (L[i] * L[i] + R[i] * R[i]) / 2; peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); }
    const d = dB(Math.sqrt(s / win)); sum += s; cnt += win; if (d < -50) quiet++; loudest = Math.max(loudest, d); softest = Math.min(softest, d);
  }
  const rms = Math.sqrt(sum / cnt);
  return { name, seconds, peakDb: r1(dB(peak)), rmsDb: r1(dB(rms)), nan, quietHalfSeconds: quiet, loudestHalfSecondDb: r1(loudest), softestHalfSecondDb: r1(softest),
    centroid: Math.round(centroid(mono, sr, from, buf.length, 2)), phoneRmsDb: r1(dB(above(mono.subarray(from), sr, 300).rms)), airRmsDb: r1(dB(above(mono.subarray(from), sr, 5000).rms)),
    suggest: Math.round(lab.music[name].g * Math.pow(10, (-15.5 - dB(rms)) / 20) * 1000) / 1000, mono, sr };
}
/** A base64 WAV (16-bit mono sine) so the PT_AUDIO path can be tested without any mp3. */
function wav(freq, seconds, amp, sr = 22050) {
  const n = Math.round(seconds * sr), ab = new ArrayBuffer(44 + n * 2), dv = new DataView(ab);
  const text = (o, s) => { for (let i = 0; i < s.length; i++) dv.setUint8(o + i, s.charCodeAt(i)); };
  text(0, 'RIFF'); dv.setUint32(4, 36 + n * 2, true); text(8, 'WAVEfmt '); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 1, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 2, true); dv.setUint16(32, 2, true); dv.setUint16(34, 16, true); text(36, 'data'); dv.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) dv.setInt16(44 + i * 2, Math.round(Math.sin(i / sr * 2 * Math.PI * freq) * amp * 32767 * Math.min(1, i / 200, (n - i) / 200)), true);
  let bin = ''; const u8 = new Uint8Array(ab); for (let i = 0; i < u8.length; i++) bin += String.fromCharCode(u8[i]);
  return btoa(bin);
}
// ---------- live output capture (level meter in the header, recordings for the e2e test) ----------
const cap = { sp: null, l: 0, r: 0, rec: null };
/** Tap the master output of the running engine with a ScriptProcessor (gapless, unlike an analyser poll). */
function tap() {
  const E = lab.engine(); if (!E) return false;
  if (cap.sp && cap.sp.context === E.ac) return true;                // a rebuilt engine (a phone call) needs a new tap
  cap.sp = E.ac.createScriptProcessor(1024, 2, 2);
  cap.sp.onaudioprocess = (ev) => {
    const L = ev.inputBuffer.getChannelData(0), R = ev.inputBuffer.getChannelData(1); let l = 0, r = 0;
    for (let i = 0; i < L.length; i++) { l = Math.max(l, Math.abs(L[i])); r = Math.max(r, Math.abs(R[i])); }
    cap.l = Math.max(l, cap.l * 0.8); cap.r = Math.max(r, cap.r * 0.8);
    if (cap.rec) { cap.rec.l.push(L.slice()); cap.rec.r.push(R.slice()); }
  };
  E.mix.master.connect(cap.sp); cap.sp.connect(E.ac.destination);
  return true;
}
function join(parts) { const out = new Float32Array(parts.reduce((n, p) => n + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; }
function recStart() { if (!tap()) return false; cap.rec = { l: [], r: [] }; return true; }
/** Stop recording and describe what came out of the speakers: per-channel peak and RMS (dBFS), the quietest window of
 *  `winMs` (a gap shows up there), onset, centroid, NaN count. */
function recStop(winMs = 100) {
  const rec = cap.rec; cap.rec = null; if (!rec) return null;
  const L = join(rec.l), R = join(rec.r), sr = lab.engine().ac.sampleRate, mono = new Float32Array(L.length);
  let pl = 0, pr = 0, sl = 0, sr2 = 0, nan = 0, first = -1;
  for (let i = 0; i < L.length; i++) {
    const a = Math.abs(L[i]), b = Math.abs(R[i]); if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) nan++;
    if (a > pl) pl = a; if (b > pr) pr = b; sl += a * a; sr2 += b * b; mono[i] = (L[i] + R[i]) / 2; if (first < 0 && (a > 0.003 || b > 0.003)) first = i;
  }
  const n = Math.max(1, L.length), tailFrom = Math.max(0, L.length - Math.round(sr * 0.25)), win = Math.round(sr * winMs / 1000); let tail = 0, quiet = Infinity;
  for (let i = tailFrom; i < L.length; i++) tail = Math.max(tail, Math.abs(L[i]), Math.abs(R[i]));
  for (let p = 0; p + win <= L.length; p += win) { let e = 0; for (let i = p; i < p + win; i++) e += mono[i] * mono[i]; quiet = Math.min(quiet, Math.sqrt(e / win)); }
  let start = 0; for (let i = Math.max(0, first), e = Math.min(L.length, i + Math.round(sr * 0.01)); i < e; i++) start = Math.max(start, Math.abs(L[i]), Math.abs(R[i]));
  let low = 0; const from = Math.max(0, first), m = Math.min(L.length - from, Math.round(sr * 0.2)); for (let f = 90; f <= 200; f += 5) { let c = 0, q = 0; const w = 2 * Math.PI * f / sr; for (let i = 0; i < m; i++) { const v = L[from + i] + R[from + i]; c += v * Math.cos(w * i); q += v * Math.sin(w * i); } low += (c * c + q * q) / (m * m); }
  return { low: r1(10 * Math.log10(low + 1e-12)), first10: r1(dB(start)), quietestDb: r1(dB(quiet === Infinity ? 0 : quiet)), seconds: Math.round(n / sr * 100) / 100, peak: Math.round(Math.max(pl, pr) * 1e4) / 1e4, peakL: r1(dB(pl)), peakR: r1(dB(pr)), rmsL: r1(dB(Math.sqrt(sl / n))), rmsR: r1(dB(Math.sqrt(sr2 / n))),
    nan, onsetMs: first < 0 ? -1 : Math.round(first / sr * 1000), lastQuarterSecondPeakDb: r1(dB(tail)), centroid: Math.round(centroid(mono, sr, 0, mono.length, 2)), airDb: r1(dB(above(mono, sr, 3000).rms)),
    shape: [1000, 2000, 4000, 8000, 12000].map((hz) => r1(dB(above(mono, sr, hz).rms))) };
}
/** Peak (dBFS) of every baked or recorded buffer in the live bank: { id: [variant peaks] }. */
function bankPeaks() {
  const E = lab.engine(), out = {}; if (!E) return out;
  for (const id of Object.keys(E.bank)) {
    out[id] = E.bank[id].map((e) => {
      let pk = 0; const a = Math.floor(e.head * e.buf.sampleRate), b = Math.min(e.buf.length, a + Math.ceil(e.len * e.buf.sampleRate));
      for (let c = 0; c < e.buf.numberOfChannels; c++) { const d = e.buf.getChannelData(c); for (let i = a; i < b; i++) pk = Math.max(pk, Math.abs(d[i])); }
      return r1(dB(pk * e.gain));
    });
  }
  return out;
}
/** Take over the frame loop for `seconds` (same clock, so the two can alternate): Sound.update on a steady 12 ms
 *  timer, as main.js would call it. drive = { countdown, left } counts those game clocks down from the given values. */
async function run(seconds, drive) {
  window.__manual = true;
  const t0 = performance.now(); let last = t0, el = 0;
  while (el < seconds) {
    await new Promise((r) => setTimeout(r, 12));
    const t = performance.now(), dt = Math.min(0.05, (t - last) / 1000); last = t; el = (t - t0) / 1000;
    if (drive && drive.countdown != null) G.clock.countdown = Math.max(0, drive.countdown - el);
    if (drive && drive.left != null) G.clock.left = Math.max(0, drive.left - el);
    G.now = t / 1000; G.dt = dt; Sound.update(dt, t / 1000);
  }
  window.__manual = false;
}
/** How a place answers a shot of mine: its answer beside the shot itself (dB), and how much of the answer comes in the first 50 ms (dB). */
async function answers(place, answer, id = 'shot_spark') {
  const quiet = { ...DEFAULT_CFG, vol: 0.35, sfx: 0.7, place }, base = answer || placeOf(place), take = lab.engine().bank;
  const one = async (wet) => { const b = await lab.mix(2.4, (rig) => { rig.E.bank = take; rig.play(id, 0.1, { rate: 1 }); }, { ...quiet, answer: { ...base, wet } }, 48000); return [b.getChannelData(0), b.getChannelData(1)]; };
  const dry = await one(0), wet = await one(base.wet), n = dry[0].length, cut = Math.round(0.15 * 48000); let d = 0, w = 0, early = 0;
  for (let c = 0; c < 2; c++) for (let i = 0; i < n; i++) { const x = dry[c][i], y = wet[c][i] - x; d += x * x; w += y * y; if (i < cut) early += y * y; }
  return { db: r1(10 * Math.log10(w / d + 1e-12)), early: r1(10 * Math.log10(early / (w + 1e-30) + 1e-12)) };
}
window.__audioLab = {
  answers,
  run, warmup, measure: async (id, opts) => strip(await measure(id, opts)),
  measureAll: async () => { const out = []; for (const id of lab.ids) out.push(strip(await measure(id))); return out; },
  mixTests, apart, burst: (w, max) => burst(w, max ? LOUD : null), packFight: (max) => packFight(max ? LOUD : null), musicTest: async (name, seconds) => strip(await musicTest(name, seconds)), wav, recStart, recStop, bankPeaks,
  mixGains: () => { const m = lab.engine().mix, o = {}; for (const key of ['master', 'sfx', 'voice', 'music', 'duck', 'world']) o[key] = Math.round(m[key].gain.value * 1e4) / 1e4; o.muffle = Math.round(m.muffle.frequency.value); return o; },
};
window.__audio = { Sound, bus, G, setPhase, Arena };

// ---------- drawing ----------
const HEAT = [[0, 6, 9, 8], [0.3, 20, 44, 74], [0.55, 150, 60, 30], [0.8, 255, 107, 26], [1, 255, 244, 214]];
function heat(v) {
  let i = 1; while (i < HEAT.length - 1 && v > HEAT[i][0]) i++;
  const a = HEAT[i - 1], b = HEAT[i], t = Math.min(1, Math.max(0, (v - a[0]) / (b[0] - a[0])));
  return [a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
}
/** Spectrogram (log frequency 40 Hz - 20 kHz, 70 dB range) with the waveform and a time scale along the bottom. */
function drawSound(cv, x, sr, seconds) {
  const g = cv.getContext('2d'), W = cv.width, H = cv.height, wave = Math.round(H * 0.24), sh = H - wave, img = g.createImageData(W, sh), mag = new Float32Array(N / 2);
  const n = Math.round(seconds * sr), lo = Math.log(40), hi = Math.log(20000);
  for (let px = 0; px < W; px++) {
    spectrum(x, Math.round(px / W * n) - N / 2, x.length, mag);
    for (let py = 0; py < sh; py++) {
      const f = Math.exp(hi - (py / sh) * (hi - lo)), bin = Math.min(N / 2 - 1, Math.max(1, Math.round(f * N / sr)));
      const c = heat((dB(mag[bin] / (N / 4)) + 78) / 70), o = (py * W + px) * 4;
      img.data[o] = c[0]; img.data[o + 1] = c[1]; img.data[o + 2] = c[2]; img.data[o + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0); g.fillStyle = '#0b0e0c'; g.fillRect(0, sh, W, wave); g.fillStyle = '#e9eee4';
  for (let px = 0; px < W; px++) {
    let mx = 0; const a = Math.floor(px / W * n), b = Math.floor((px + 1) / W * n);
    for (let i = a; i < b && i < x.length; i++) mx = Math.max(mx, Math.abs(x[i]));
    g.fillRect(px, sh + wave / 2 - mx * wave / 2, 1, Math.max(1, mx * wave));
  }
  g.fillStyle = 'rgba(233,238,228,.55)'; g.font = '10px monospace';
  for (const f of [100, 1000, 10000]) { const y = (hi - Math.log(f)) / (hi - lo) * sh; g.fillRect(0, y, 5, 1); g.fillText(f >= 1000 ? f / 1000 + 'k' : f, 7, y + 3); }
  if (H < 200) return;                      // the small overview tiles have no room for a time scale
  const tick = seconds <= 0.6 ? 0.05 : seconds <= 6 ? 0.5 : 5;
  for (let t = tick; t < seconds - 1e-6; t += tick) g.fillRect(Math.round(t / seconds * W), H - 4, 1, 4);
  g.textAlign = 'right'; g.fillText(`${r2(seconds)} s · tick ${tick} s`, W - 4, H - 7); g.textAlign = 'left';
}
const el = (tag, css, text) => { const e = document.createElement(tag); if (css) e.style.cssText = css; if (text != null) e.textContent = text; return e; };
const root = el('div', 'position:fixed;inset:0;z-index:100;overflow:auto;background:var(--base);color:var(--ink);font:500 15px var(--ui);padding:14px 18px;-webkit-user-select:none;user-select:none');
document.body.appendChild(root);
const head = el('div', 'display:flex;flex-wrap:wrap;gap:8px 10px;align-items:center;margin-bottom:6px');
const title = el('div', 'font:900 30px var(--display);letter-spacing:.04em;margin-right:14px', 'PRISM TAG · SOUND LAB');
const status = el('div', 'font:500 12px var(--mono);color:var(--dim);margin-bottom:10px;min-height:16px');
const body = el('div', '');
root.append(head, status, body); head.appendChild(title);
function button(label, fn) {
  const b = el('button', 'font:700 15px var(--ui);letter-spacing:.06em;text-transform:uppercase;padding:9px 14px;min-height:44px;border:1px solid var(--line);border-radius:var(--r);background:var(--panel-solid);color:var(--ink)', label);
  b.addEventListener('click', () => { Sound.unlock(); fn(); }); head.appendChild(b); return b;
}
const sliders = el('div', 'display:flex;gap:14px;align-items:center;min-height:44px');    // one group: wraps as a whole
function slider(key) {
  const wrap = el('label', 'display:flex;align-items:center;gap:6px;font:600 13px var(--mono);color:var(--dim)', key), s = el('input', 'width:90px');
  s.type = 'range'; s.min = 0; s.max = 1; s.step = 0.05; s.value = G.cfg[key];
  s.addEventListener('input', () => { G.cfg[key] = +s.value; bus.emit('cfg', { key, value: +s.value }); });
  wrap.appendChild(s); sliders.appendChild(wrap);
}
/** Empty the board and lay it out for tiles with w-pixel pictures: as many columns as fit, one narrow column on a phone. */
function board(w) { body.textContent = ''; body.style.cssText = `display:grid;grid-template-columns:repeat(auto-fill,min(100%,${w + 14}px));gap:8px`; }
function tile(m, w, h, onPlay) {
  const t = el('button', 'display:block;box-sizing:border-box;width:100%;text-align:left;padding:6px;border:1px solid var(--line);border-radius:var(--r);background:var(--panel-solid);color:var(--ink)');
  const cv = el('canvas', 'display:block;width:100%;height:auto'); cv.width = w; cv.height = h;
  t.append(el('div', 'font:700 14px var(--mono);margin-bottom:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis', m.label || m.id), cv,
    el('div', 'font:500 11px var(--mono);color:var(--dim);margin-top:4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis', m.note));
  drawSound(cv, m.mono, m.sr || SR, m.span);
  if (onPlay) t.addEventListener('click', () => { Sound.unlock(); onPlay(); });
  return t;
}
/** Tile caption. Both centroids are energy-weighted: of the whole sound, and of its first 30 ms (the attack). */
const note = (m, short) => (short ? `${m.peakDb} dB · ${m.t40.toFixed(2)} s · ${m.centroid} Hz` : `${m.peakDb} dB peak · audible ${m.t40.toFixed(2)} s · centroid ${m.centroid} Hz · first 30 ms ${m.attack} Hz`);
/** One tile per id. `shared`: all tiles get the time axis of the longest sound, so their lengths can be compared. */
async function grid(ids, w, h, shared) {
  const all = []; for (const id of ids) all.push(await measure(id));
  board(w);
  const longest = Math.max(...all.map((m) => m.dur));
  for (const m of all) body.appendChild(tile({ ...m, note: note(m, w < 300), span: shared ? longest : m.dur }, w, h, () => Sound.play(m.id)));
}
async function showMusic() {
  board(1500);
  for (const name of ['menu', 'match']) {
    const m = await musicTest(name, 34);
    body.appendChild(tile({ ...m, label: 'mus_' + name + ' (generated bed, 34 s)', span: 34, note: `at the music bus: ${m.peakDb} dB peak · ${m.rmsDb} dB rms · centroid ${m.centroid} Hz · above 300 Hz ${m.phoneRmsDb} dB rms · half-second level ${m.softestHalfSecondDb} to ${m.loudestHalfSecondDb} dB` }, 1500, 300, () => Sound.music(name)));
  }
}
async function showMix() {
  board(1500);
  const add = async (label, seconds, fn, cfg) => {
    const c = { ...DEFAULT_CFG, ...cfg }, buf = await lab.mix(seconds, fn, c, SR), s = mixStats(buf, c.vol * c.vol), mono = new Float32Array(buf.length), L = buf.getChannelData(0), R = buf.getChannelData(1);
    for (let i = 0; i < mono.length; i++) mono[i] = (L[i] + R[i]) / 2;
    body.appendChild(tile({ label, mono, span: seconds, note: `master peak ${s.peakDb} dBFS (${s.peak}) · rms ${s.rmsDb} dB · ${s.hotPct}% of samples in the soft-clip zone` }, 1500, 250));
  };
  await add('20 x shot_scatter, 5 ms apart, voice manager bypassed, through the master limiter', 2.2, scenarios.raw('shot_scatter'));
  await add('firefight (two rifles, Volt, Scatter, grenade, hits, steps) over the match bed, default sliders', 4.5, (rig) => { rig.music('match', 0); rig.tick(4.5); firefight(rig); });
}

// ---------- live board ----------
const sim = { on: false, t: 0, next: 0, rng: makeRng(77) };
function fakePlayers() {
  G.players.clear(); G.phase = 'play'; G.world = 'ar';      // open ground: no occlusion while auditioning
  G.players.set('me', { id: 'me', isMe: true, alive: true, team: 0, bot: 0, x: 0, z: 0, rx: 0, rz: 0, speed: 0, shield: 0 });
  for (let i = 1; i <= 4; i++) G.players.set('b' + i, { id: 'b' + i, bot: 2, alive: true, team: 0, w: WEAPON_IDS[i - 1], rx: 0, rz: 0, x: 0, z: 0, speed: 3.5, shield: 0, a: i * 1.6 });
}
function simulate(dt, now) {
  const r = sim.rng; sim.t += dt; G.self.speed = 4; G.self.yaw = (sim.t * 20) % 360;
  for (const p of G.players.values()) { if (p.isMe) continue; p.a += dt * 0.25; p.rx = p.x = Math.cos(p.a) * (6 + 5 * Math.sin(p.a * 0.7 + 1)); p.rz = p.z = Math.sin(p.a) * (6 + 5 * Math.cos(p.a * 0.5)); }
  if (now < sim.next) return;
  sim.next = now + 0.08 + r() * 0.1;
  const p = G.players.get('b' + (1 + Math.floor(r() * 4))), mine = r() < 0.45, w = mine ? G.self.weapon : p.w;
  const aim = dirFrom(Math.atan2(-p.rx, p.rz) * 180 / Math.PI + (r() - 0.5) * 8, 0);
  bus.emit('shot', mine ? { by: 'me', w, mine: true, o: [0, 1.5, 0], d: dirFrom(G.self.yaw, 0), len: 30, hit: null } : { by: p.id, w, mine: false, o: [p.rx, 1.4, p.rz], d: aim, len: 40, hit: null });
  if (mine && r() < 0.4) bus.emit('hitconfirm', { to: p.id, zone: r() < 0.25 ? 'head' : 'body', head: r() < 0.25, kill: r() < 0.12, dmg: 11 });
  if (!mine && r() < 0.12) bus.emit('damage', { to: 'me', by: p.id, amt: 9, me: true, fromYaw: (Math.atan2(p.rx, -p.rz) * 180 / Math.PI + 360) % 360 });
  if (r() < 0.02) bus.emit('boom', { kind: 'nade', p: [p.rx, 0, p.rz], r: GADGETS.nade.radius });
}
button('Unlock audio', () => {});
button('Menu music', () => Sound.music('menu'));
button('Match music', () => Sound.music('match'));
button('No music', () => Sound.music('none'));
const fight = button('Firefight', () => { sim.on = !sim.on; fight.style.borderColor = sim.on ? 'var(--hot)' : 'var(--line)'; if (sim.on) fakePlayers(); else G.phase = 'home'; });
button('Flash me', () => { fakePlayers(); bus.emit('boom', { kind: 'flash', p: [2, 0, -3], r: 8 }); bus.emit('blind', { id: 'me', dur: 2.8, me: true }); });
button('Low health', () => { fakePlayers(); G.self.hp = G.self.hp < 30 ? 100 : 18; });
for (const key of ['vol', 'sfx', 'voice', 'music']) slider(key);
head.appendChild(sliders);

let prev = performance.now();
function frame(t) {
  window.requestAnimationFrame(frame);
  const now = t / 1000, dt = Math.min(0.05, Math.max(0.001, (t - prev) / 1000)); prev = t; G.now = now; G.dt = dt;
  if (sim.on) simulate(dt, now);
  if (!window.__manual) Sound.update(dt, now);
  const s = lab.state();
  tap();
  status.textContent = `out ${cap.sp ? r1(dB(cap.l)) + ' / ' + r1(dB(cap.r)) + ' dB' : 'not started'} · context ${s.state} · ${s.baked ? 'bank baked (' + Object.keys(s.bank).length + ' ids)' : 'live synth'} · voices ${s.voices} · started ${s.started} · stolen ${s.stolen} · rate-limited ${s.dropped} · music ${s.music ? s.music.name + (s.music.rec ? ' (take)' : ' (generated)') : 'none'}`;
}
window.requestAnimationFrame(frame);

const WEAPONS4 = ['shot_pulse', 'shot_scatter', 'shot_longshot', 'shot_volt'];
const BLASTS = ['boom', 'flash', 'rocket', 'strike_siren', 'strike_fall', 'shield_on', 'shield_break', 'drop', 'respawn'];
window.__step = async (name) => {
  if (name === 'weapons') await grid(WEAPONS4, 760, 330, true);
  else if (name === 'armoury') await grid([...GUNS.map((id) => 'shot_' + id), 'blade_quick', 'blade_heavy', 'blade_hit'], 290, 170);
  else if (name === 'hands') await grid(['reload', 'bolt', 'swap', 'draw_side', 'draw_sniper', 'draw_shotgun', 'draw_heavy', 'draw_blade', 'scope_in', 'scope_step', 'scope_out', 'inspect', 'hit', 'hit_head', 'hit_shield', 'hit_break'], 290, 170);
  else if (name === 'blasts') await grid(BLASTS, 500, 230);
  else if (name === 'music') await showMusic();
  else if (name === 'mix') await showMix();
  else await grid(lab.ids, 236, 84);
};
window.__info = () => lab.state();
window.__step('all').then(() => { window.__ready = true; });
