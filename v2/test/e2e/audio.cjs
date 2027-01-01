// E2E and measurement for src/audio/audio.js, against demo/audio.demo.js (the sound lab), in headless Chromium.
//   node test/e2e/audio.cjs [--only measure,mix,music,live,events,pack,sfx,hands,fight,where,friend,platform,old,gesture]
// measure  every synthesized id rendered through its builder on an OfflineAudioContext; numbers asserted, table printed
// mix      overlapping shots and a firefight through the whole mixer and limiter, offline
// music    the two generated beds, offline
// live     the real engine: unlock on a click, live synth, startup bake, pan / distance / occlusion, sliders, music
// events   bus events and game state -> sounds, with the game clock driven by the test
// pack     recorded takes through window.PT_AUDIO (base64 WAV made here, two real MP3s) and the announcer queue
// sfx      the recordings of sfx-pack.js: decoding, stand-in, every weapon's sounds, distance, places, voices, levels
// hands    drawing, loading, the last round: every step and its moment
// fight    others near and far, blasts, indoors, everybody at once, ten rounds of each weapon
// where    real walls, front and back, phone and headphones, a bot out of sight, the lobby, a weapon bought, letting go
// friend   a real person in the real world: heard where the camera has him, from the middle when nobody knows, softer beside me
// platform browsers without WebAudio and with a broken one, a call that comes in, a context that is lost, the back-forward cache
// old      the old prefixed, callback-only, panner-less WebKit; no OfflineAudioContext
// gesture  the phone unlock flow in a browser that enforces the autoplay policy (the others run with it switched off)
const path = require('path');
const { chromium } = require('playwright');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { launch, newPage, sleep } = require('../../tools/browser.cjs');
const MP3 = require('./audio.fixtures.cjs');

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const wanted = (g) => !only || only.includes(g);
const SFX_PACK = require('fs').readFileSync(require('path').join(__dirname, '../../assets/sfx-pack.js'), 'utf8');
const results = [];
let group = '';
function check(name, cond, detail) {
  results.push({ group, name, ok: !!cond });
  if (!cond) console.log(`  FAIL [${group}] ${name}${detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''}`);
}
const pad = (s, n) => String(s).padEnd(n);
const note = (label, value) => console.log(`  ${label}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
const rel = (a, b) => Math.round(200 * Math.log10(a / b)) / 10;
const same = (a, b) => JSON.stringify(Object.entries(a).sort()) === JSON.stringify(Object.entries(b).sort());
const NOT_FOUND = /Failed to load resource.*404/;

/** A base64 WAV (16-bit mono): `lead` s of silence, a sine, `lead` s of silence. */
function wav(freq, seconds, amp, lead = 0, sr = 22050) {
  const n = Math.round((seconds + 2 * lead) * sr), buf = Buffer.alloc(44 + n * 2), a = Math.round(lead * sr), b = n - a;
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 2, 4); buf.write('WAVEfmt ', 8); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(sr, 24); buf.writeUInt32LE(sr * 2, 28); buf.writeUInt16LE(2, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 2, 40);
  for (let i = a; i < b; i++) buf.writeInt16LE(Math.round(Math.sin((i - a) / sr * 2 * Math.PI * freq) * amp * 32767 * Math.min(1, (i - a) / 120, (b - i) / 120)), 44 + i * 2);
  return buf.toString('base64');
}
const PACK = {
  hit: wav(1000, 0.15, 0.5), custom_ding: wav(700, 0.2, 0.2), mus_menu: wav(220, 2.0, 0.3),
  vo_first: wav(400, 0.3, 0.9, 0.05), vo_double: wav(500, 0.4, 0.3), vo_win: wav(600, 0.4, 0.3), vo_new_best: wav(620, 0.4, 0.3), vo_zone_ours: wav(450, 0.4, 0.3),
  vo_drop: wav(550, 0.4, 0.3), vo_wave_clear: wav(350, 3.2, 0.3), vo_go: 'data:audio/wav;base64,' + wav(800, 0.25, 0.3),
  silent: wav(440, 0.2, 0), broken: 'AAAAAAAAAAAAAAAAAAAAAAAAAAAA', not_a_string: 42,
  vo_triple: MP3.tone, mus_match: MP3.noise,
};

/** A sound lab page. pack: what audio-pack.js serves (null: 404). init: runs in the page before any of its scripts.
 *  sfx: serve the real sfx-pack.js; without it the synths stand in for every recording, which is what most groups test. */
async function open(browser, srv, pack, init, sfx) {
  const { page, errors, logs } = await newPage(browser, { w: 1280, h: 800, touch: false });
  if (init) await page.addInitScript(init);
  await page.route('**/audio-pack.js', (r) => (pack ? r.fulfill({ contentType: 'application/javascript', body: typeof pack === 'string' ? pack : 'window.PT_AUDIO = Object.assign(window.PT_AUDIO || {}, ' + JSON.stringify(pack) + ');' }) : r.fulfill({ status: 404, body: 'not found' })));
  await page.route('**/sfx-pack.js', (r) => (sfx ? r.fulfill({ contentType: 'application/javascript', body: SFX_PACK }) : r.fulfill({ status: 404, body: 'not found' })));
  await page.goto(`${srv.url}/.tmp/audio.html`);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 180000 });
  const rig = { page, errors, logs };
  /** A real click on the page title: nothing listens there except Sound's own unlock listeners. */
  rig.tapTitle = () => page.getByText('PRISM TAG · SOUND LAB').click();
  rig.state = () => page.evaluate(() => window.__audio.Sound.lab.state());
  rig.by = async () => (await rig.state()).stats.by;
  rig.run = (seconds, drive) => page.evaluate(([s, d]) => window.__audioLab.run(s, d), [seconds, drive || null]);
  rig.gains = () => page.evaluate(() => window.__audioLab.mixGains());
  /** Record the master output while `fn(arg)` runs in the page and for `ms` after it. */
  rig.rec = async (ms, fn, arg) => { await page.evaluate(() => window.__audioLab.recStart()); if (fn) await page.evaluate(fn, arg); await sleep(ms); return page.evaluate(() => window.__audioLab.recStop()); };
  /** What started playing because of `fn(arg)`: { id: count }. The game clock runs `seconds` afterwards. */
  rig.delta = async (fn, arg, seconds = 0.3) => {
    const a = await rig.by(); await page.evaluate(() => { window.__audio.G.now = performance.now() / 1000; }); await page.evaluate(fn, arg); await rig.run(seconds); const b = await rig.by(), d = {};
    for (const k of Object.keys(b)) if (k !== 'gear' && b[k] !== (a[k] || 0)) d[k] = b[k] - (a[k] || 0);       // what hangs on a bot rattles when it likes: it has a check of its own
    return d;
  };
  rig.emit = (name, data, seconds) => rig.delta(([n, d]) => window.__audio.bus.emit(n, d), [name, data], seconds);
  rig.quiet = () => page.waitForFunction(() => window.__audio.Sound.lab.state().voices === 0, null, { timeout: 8000 });
  return rig;
}

// ---------- measure ----------
const SHORT = ['shot_volt', 'dry', 'hit', 'turret_fire', 'beep', 'ui_tap', 'ui_back', 'step'];
async function measure(rig) {
  group = 'measure';
  const rows = await rig.page.evaluate(() => window.__audioLab.measureAll()), m = Object.fromEntries(rows.map((r) => [r.id, r]));
  const ids = await rig.page.evaluate(() => Object.keys(window.__audio.Sound.lab.defs));
  check('every sound id of SPEC 6.14 is rendered (40 or more since the feel round)', rows.length === ids.length && ids.length >= 40, [rows.length, ids.length]);
  console.log('\n' + pad('id', 15) + pad('design', 7) + pad('peak', 7) + pad('min', 7) + pad('max', 7) + pad('rms', 7) + pad('length', 7) + pad('audible', 8) + pad('centroid', 9) + pad('attack', 7) + pad('>300Hz', 7) + 'ch');
  for (const r of rows) {
    console.log(pad(r.id, 15) + pad(r.pk, 7) + pad(r.peakAvgDb, 7) + pad(r.peakMinDb, 7) + pad(r.peakMaxDb, 7) + pad(r.rmsDb, 7) + pad(r.dur.toFixed(2), 7) + pad(r.t40.toFixed(2), 8) + pad(r.centroid, 9) + pad(r.attack, 7) + pad(r.phoneDb, 7) + r.ch);
    check(`${r.id}: no NaN`, r.nan === 0, r.nan);
    check(`${r.id}: not silent`, r.rmsDb > -45 && r.peakDb > -20, [r.rmsDb, r.peakDb]);
    check(`${r.id}: peak between -18 and -0.5 dBFS on all five seeds`, r.peakMinDb >= -18 && r.peakMaxDb <= -0.5, [r.peakMinDb, r.peakMaxDb]);
    check(`${r.id}: average peak within 0.5 dB of its design level`, Math.abs(r.peakAvgDb - r.pk) <= 0.5, [r.peakAvgDb, r.pk]);
    check(`${r.id}: seeds within 3 dB of each other`, r.peakMaxDb - r.peakMinDb <= 3, [r.peakMinDb, r.peakMaxDb]);
    check(`${r.id}: silent after its designed length`, r.tailDb <= -90, r.tailDb);
    check(`${r.id}: audible part fits the designed length`, r.t40 >= 0.02 && r.t40 <= r.dur, [r.t40, r.dur]);
    check(`${r.id}: carries above 300 Hz (phone speaker)`, r.phoneDb >= r.peakDb - 10 && r.phoneDb >= -24, [r.peakDb, r.phoneDb]);
  }
  for (const id of SHORT) check(`${id}: a short sound (<= 0.2 s)`, m[id].dur <= 0.2, m[id].dur);
  const P = m.shot_pulse, S = m.shot_scatter, L = m.shot_longshot, V = m.shot_volt;
  check('guns: longshot has a brighter attack than scatter (energy centroid, first 30 ms)', L.attack > S.attack * 1.3, [L.attack, S.attack]);
  check('guns: the same holds for the magnitude-weighted centroid', L.magAttack > S.magAttack * 1.3, [L.magAttack, S.magAttack]);
  check('guns: volt is the thinnest (highest centroid by far)', V.centroid > 2.5 * Math.max(P.centroid, S.centroid, L.centroid), [V.centroid, P.centroid, S.centroid, L.centroid]);
  check('guns: scatter is the heaviest (lowest centroid)', S.centroid < Math.min(P.centroid, L.centroid, V.centroid), [S.centroid, P.centroid, L.centroid]);
  check('guns: pulse sits in the mids between scatter and volt', P.centroid > S.centroid * 1.5 && P.centroid < V.centroid / 2, [S.centroid, P.centroid, V.centroid]);
  check('guns: longshot rings longest, then scatter, pulse, volt', L.t40 > S.t40 && S.t40 > P.t40 * 2 && P.t40 > V.t40 * 1.5, [L.t40, S.t40, P.t40, V.t40]);
  check('guns: scatter and longshot are stereo, pulse and volt mono', S.ch === 2 && L.ch === 2 && P.ch === 1 && V.ch === 1);
  const apart = await rig.page.evaluate(() => window.__audioLab.apart());
  console.log('\nreports nearest to each other (RMS difference of level-free fingerprints above 300 Hz): ' + apart.slice(0, 6).map((p) => `${p[0]}-${p[1]} ${p[2]} dB`).join(', '));
  check('all 17 blasters can be told apart on a phone speaker (every pair 3.8 dB or more)', apart.length === 136 && apart.every((p) => p[2] >= 3.8), apart.slice(0, 4));
  const guns = [...new Set(apart.flatMap((p) => p.slice(0, 2)))], loud = guns.filter((g) => g !== 'wasp' && g !== 'hush');
  for (const g of guns) check(`${g}: a sharp start (loudest within the first 40 ms) and a tail that ends`, m['shot_' + g].top <= 0.04 && m['shot_' + g].t40 < 0.9, [m['shot_' + g].top, m['shot_' + g].t40]);
  check('the quiet ones are softer than every other report and have no crack', ['wasp', 'hush'].every((q) => loud.every((g) => m['shot_' + q].peakAvgDb <= m['shot_' + g].peakAvgDb - 2.8) && m['shot_' + q].attack < 700), ['wasp', 'hush'].map((q) => m['shot_' + q].attack));
  check('the blade: a hit has weight, a miss is only air', m.blade_hit.centroid * 3 < m.blade_miss.centroid && m.blade_hit.pk > m.blade_miss.pk + 6, [m.blade_hit.centroid, m.blade_miss.centroid]);
  check('draws: a sidearm is the lightest, the heavy one the deepest and loudest', m.draw_side.centroid > 3 * m.draw_shotgun.centroid && m.draw_heavy.centroid < Math.min(m.draw_shotgun.centroid, m.draw_sniper.centroid, m.swap.centroid) && m.draw_heavy.pk > m.draw_shotgun.pk, ['draw_side', 'swap', 'draw_sniper', 'draw_shotgun', 'draw_heavy'].map((id) => m[id].centroid));
  check('hit, head, shield and break are four different sounds', m.hit_head.centroid > m.hit.centroid * 1.3 && m.hit_shield.centroid < m.hit.centroid * 0.8 && m.hit_break.t40 > 2 * m.hit_shield.t40, [m.hit.centroid, m.hit_head.centroid, m.hit_shield.centroid, m.hit_break.t40]);
  for (const kind of ['cell', 'slide', 'pump', 'lid']) {
    const x = await rig.page.evaluate((k) => window.__audioLab.measure('reload', { dur: k === 'lid' ? 4.6 : 2.4, kind: k }), kind), D = kind === 'lid' ? 4.6 : 2.4;
    check(`reload (${kind}): lasts as long as the action, no louder than designed`, x.t40 > D * 0.85 && x.t40 <= x.dur && x.tailDb <= -90 && x.peakMaxDb < -7, [x.t40, x.dur, x.peakMaxDb]);
  }
  check('boom is much lower than hit', m.boom.centroid * 4 < m.hit.centroid, [m.boom.centroid, m.hit.centroid]);
  check('boom is the loudest effect and rumbles for more than a second', rows.every((r) => r.id === 'boom' || r.pk < m.boom.pk) && m.boom.t40 > 1, [m.boom.pk, m.boom.t40]);
  check('hit_head is brighter than hit', m.hit_head.centroid > m.hit.centroid * 1.3, [m.hit_head.centroid, m.hit.centroid]);
  check('kill starts low and resolves upward (two notes)', m.kill.attack < m.kill.centroid, [m.kill.attack, m.kill.centroid]);
  check('hurt is a dull thud', m.hurt.centroid < 250 && m.hurt.centroid * 8 < m.hit.centroid, [m.hurt.centroid, m.hit.centroid]);
  check('flash is far brighter than boom', m.flash.centroid > m.boom.centroid * 4, [m.flash.centroid, m.boom.centroid]);
  check('ui_back is lower than ui_tap', m.ui_back.centroid < m.ui_tap.centroid * 0.7, [m.ui_back.centroid, m.ui_tap.centroid]);
  check('zone_lost is darker than zone_cap', m.zone_lost.centroid < m.zone_cap.centroid * 0.7, [m.zone_lost.centroid, m.zone_cap.centroid]);
  check('lose is darker than win', m.lose.centroid < m.win.centroid * 0.6, [m.lose.centroid, m.win.centroid]);
  check('heartbeat and drop are the lowest sounds', Math.max(m.heartbeat.centroid, m.drop.centroid) < 150, [m.heartbeat.centroid, m.drop.centroid]);
  check('a shot into a sofa is a dull thump, one into a wall cracks', m.wall_soft.centroid * 3 < m.wall_hard.centroid && m.wall_soft.pk < m.wall_hard.pk, [m.wall_soft.centroid, m.wall_hard.centroid]);
  check('whiz is airy', m.whiz.centroid > 2000, m.whiz.centroid);
  const fit = await rig.page.evaluate(async () => [await window.__audioLab.measure('reload', { dur: 2.6 }), await window.__audioLab.measure('strike_siren', { dur: 1.5 })]);
  check('reload fits the weapon reload time (Longshot 2.6 s)', Math.abs(fit[0].dur - 2.74) < 1e-6 && fit[0].t40 > 2.3 && fit[0].t40 <= 2.74 && fit[0].tailDb <= -90, fit[0]);
  check('strike_siren fits the warning time', Math.abs(fit[1].dur - 1.56) < 1e-6 && fit[1].t40 > 1.2 && fit[1].tailDb <= -90, fit[1]);
  return rows;
}

// ---------- mix ----------
async function mix(rig) {
  group = 'mix';
  const m = {}; for (let i = 0; i < 4; i++) Object.assign(m, await rig.page.evaluate((k) => window.__audioLab.mixTests(k), i));       // in four parts, so that a busy machine is not mistaken for a stuck one
  console.log('');
  for (const k of Object.keys(m)) {
    const r = m[k];
    console.log(pad(k, 24) + `peak ${pad(r.peakDb + ' dBFS', 11)} (${pad(r.peak, 6)} of at most ${pad(r.ceiling, 6)})  rms ${pad(r.rmsDb, 6)} in clipper bend ${pad(r.hotPct + '%', 6)} started ${r.started} stolen ${r.stolen} rate-limited ${r.dropped}`);
    check(`${k}: no NaN`, r.nan === 0);
    check(`${k}: stays below 0 dBFS (and under the mixer's ceiling for that volume)`, r.peak < 0.9 && r.peak <= r.ceiling + 0.002, [r.peak, r.ceiling]);
    if (!k.startsWith('first_')) check(`${k}: the soft clipper is touched by under 1% of the samples`, r.hotPct < 1, r.hotPct);
  }
  for (const w of ['pulse', 'scatter', 'longshot', 'volt']) {
    check(`20 overlapping ${w} shots really overlap (voice manager bypassed)`, m['raw_' + w].started === 20 && m['raw_' + w + '_max'].started === 20);
    check(`20 overlapping ${w} shots are louder than one but limited`, m['raw_' + w].peak > m['single_' + w].peak && m['raw_' + w].peak <= m['raw_' + w].ceiling);
  }
  check('rate limit: 20 pulse requests in 100 ms start 2', m.managed_pulse.started === 2 && m.managed_pulse.dropped === 18, m.managed_pulse);
  check('rate limit: a burst of scatter pellets is one blast', m.managed_scatter.started === 1 && m.managed_scatter.dropped === 19, m.managed_scatter);
  check('rate limit: 20 volt requests in 100 ms start 3', m.managed_volt.started === 3, m.managed_volt);
  check('one pulse shot leaves the master around -7 dBFS at default volume', m.single_pulse.peakDb > -8.5 && m.single_pulse.peakDb < -5.5, m.single_pulse.peakDb);
  check('21 voices at once: the 21st steals', m.raw_all4_plus_boom_max.stolen === 1, m.raw_all4_plus_boom_max);
  check('firefight: nearly a hundred sounds, none stolen at this density', m.firefight.started > 90 && m.firefight.stolen === 0, m.firefight);
  for (const k of Object.keys(m).filter((n) => n.startsWith('six_'))) check(`${k}: six blasters firing for 4 s never sound more than 20 voices`, m[k].most <= 20 && m[k].most >= (k.includes('same') ? 6 : 8) && m[k].started > 60, m[k]);
  // A new DynamicsCompressor starts 12 dB down for its first 150 ms; the mixer runs around it until it has settled.
  for (const id of ['ui_tap', 'beep']) check(`the very first sound of a new mixer is as loud as later ones (${id})`, Math.abs(m['first_' + id].peakDb - m['later_' + id].peakDb) <= 0.3, [m['first_' + id].peakDb, m['later_' + id].peakDb]);
  check('a loud first sound is at most 2 dB hotter than later (soft clip only until the limiter takes over)', m.first_boom.peakDb - m.later_boom.peakDb > -0.5 && m.first_boom.peakDb - m.later_boom.peakDb < 2, [m.first_boom.peakDb, m.later_boom.peakDb]);
  check('20 overlapping shots as the very first sound (limiter still settling) are held by the soft clipper at its ceiling', Math.abs(m.first_20_scatter_max.peak - 0.85) < 0.002 && m.first_20_scatter_max.nan === 0, m.first_20_scatter_max.peak);
  for (const [hz, sr] of [[200, 48000], [1000, 48000], [6000, 48000], [1000, 44100], [6000, 44100]]) {
    const w = await rig.page.evaluate(([f, r]) => window.__audioLab.warmup(f, r), [hz, sr]);
    console.log(`warm-up, steady ${hz} Hz tone from the first sample at ${sr} Hz: settled gain ${w.settledDb} dB, first second within ${w.lowDb} .. ${w.highDb} dB of it`);
    check(`limiter warm-up is hidden: a steady ${hz} Hz tone at ${sr} Hz holds its level from 10 ms on`, w.lowDb > -0.3 && w.highDb < 0.3 && Math.abs(w.settledDb - 4.33) < 0.1, w);
  }
  return m;
}

// ---------- music ----------
async function music(rig) {
  group = 'music';
  const out = {};
  for (const name of ['menu']) {
    const r = out[name] = await rig.page.evaluate((n) => window.__audioLab.musicTest(n, 44), name);
    console.log(`\n${pad('mus_' + name, 10)} at the music bus: peak ${r.peakDb} dBFS, rms ${r.rmsDb}, half-second levels ${r.softestHalfSecondDb} .. ${r.loudestHalfSecondDb}, centroid ${r.centroid} Hz, above 300 Hz rms ${r.phoneRmsDb}`);
    check(`${name}: no NaN`, r.nan === 0);
    check(`${name}: never drops out (every half second after the fade-in is audible)`, r.quietHalfSeconds === 0, r.quietHalfSeconds);
    check(`${name}: sits low, under everything else (-25 .. -21 dBFS rms)`, r.rmsDb >= -25 && r.rmsDb <= -21, r.rmsDb);
    check(`${name}: no peak above -6 dBFS at the bus`, r.peakDb <= -6, r.peakDb);
    check(`${name}: even level (half seconds within 7 dB of each other)`, r.loudestHalfSecondDb - r.softestHalfSecondDb <= 7, [r.softestHalfSecondDb, r.loudestHalfSecondDb]);
    check(`${name}: dark`, r.centroid < 400, r.centroid);
    check(`${name}: still there above 300 Hz`, r.phoneRmsDb >= r.rmsDb - 11, [r.rmsDb, r.phoneRmsDb]);
  }
  const at = (left) => rig.page.evaluate(async (t) => {
    const G = window.__audio.G, keep = [G.phase, G.clock.left]; G.phase = 'play'; G.clock.left = t;
    const r = await window.__audioLab.musicTest('match', 16); G.phase = keep[0]; G.clock.left = keep[1]; return r;
  }, left);
  const calm = await at(120), late = await at(28), last = await at(5);
  console.log(`\nmus_match at the music bus: calm ${calm.rmsDb}, with 28 s left ${late.rmsDb}, with 5 s left ${last.rmsDb} dBFS rms`);
  check('match: almost nothing during the fight (under -48 dBFS rms), so that steps are heard', calm.nan === 0 && calm.rmsDb < -48, calm.rmsDb);
  check('match: the last half minute brings the pulse, the last ten seconds quicken it', late.rmsDb > calm.rmsDb + 15 && last.rmsDb > late.rmsDb + 2 && last.rmsDb < -18 && last.peakDb < -3, [calm.rmsDb, late.rmsDb, last.rmsDb, last.peakDb]);
  return out;
}

// ---------- live ----------
async function live(rig, offline) {
  group = 'live';
  const { page } = rig;
  const before = await page.evaluate(() => { const S = window.__audio.Sound; S.play('hit'); S.play('boom', { x: 2, z: 2 }); S.say('first'); S.music('menu'); S.update(0.016, 1); return { st: S.lab.state(), engine: S.lab.engine() === null }; });
  check('before the first gesture nothing is created and calls are no-ops', before.engine && !before.st.unlocked && before.st.started === 0 && before.st.state === 'none', before.st);
  await page.evaluate(() => {
    window.__audio.G.world = 'ar'; window.__audio.G.phase = 'home'; window.__audio.Sound.music('none');
    document.addEventListener('click', () => {
      const lab = window.__audio.Sound.lab;
      window.__first = { baked: lab.state().baked, at: lab.engine().ac.currentTime, rec: window.__audioLab.recStart() }; window.__audio.Sound.play('beep');
    }, { once: true });
  });
  await rig.tapTitle();
  await sleep(600);
  const first = await page.evaluate(() => ({ ...window.__first, out: window.__audioLab.recStop(), st: window.__audio.Sound.lab.state() }));
  check('a click unlocks the engine (own listeners) and the context runs', first.st.unlocked && first.st.state === 'running', first.st.state);
  check('the sound asked for inside that gesture is heard at once, from the live synth', first.rec && !first.baked && first.at < 0.1 && first.out.peak > 0.1 && first.out.onsetMs >= 0 && first.out.onsetMs < 250 && first.out.nan === 0, first);
  const early = await rig.rec(600, () => { window.__early = window.__audio.Sound.lab.state().baked; window.__audio.Sound.play('shot_pulse'); });
  const single = offline ? offline.single_pulse.peak : 0.46, wasLive = !(await page.evaluate(() => window.__early));
  console.log('\nlive engine (output captured at the master, default sliders):');
  note('first sound (beep inside the unlocking click)', `scheduled at context time ${first.at.toFixed(3)} s, heard after ${first.out.onsetMs} ms, peak ${first.out.peak}`);
  note(`shot_pulse 0.6 s later (${wasLive ? 'live synth' : 'bank'})`, `peak ${early.peak} vs offline ${single} (${rel(early.peak, single)} dB)`);
  check(`${wasLive ? 'live synth' : 'bank'} level equals the offline render of the same mix (+-1.5 dB)`, Math.abs(20 * Math.log10(early.peak / single)) < 1.5, [early.peak, single]);

  await page.waitForFunction(() => window.__audio.Sound.lab.state().baked, null, { timeout: 30000 });
  const st = await rig.state(), peaks = await page.evaluate(() => window.__audioLab.bankPeaks()), defs = await page.evaluate(() => { const d = window.__audio.Sound.lab.defs, o = {}; for (const id of Object.keys(d)) o[id] = { pk: d[id].pk, vars: d[id].vars || 1, live: !!d[id].live, dur: d[id].dur }; return o; });
  const fixed = Object.keys(defs).filter((id) => !defs[id].live);
  check('startup bake: every fixed sound is in the bank (reload and strike_siren stay live)', Object.keys(st.bank).length === fixed.length && fixed.length >= 38 && fixed.every((id) => st.bank[id] && !st.bank[id].rec) && !st.bank.reload && !st.bank.strike_siren, Object.keys(st.bank).length);
  check('startup bake: variant counts', fixed.every((id) => st.bank[id].n === defs[id].vars) && st.bank.shot_volt.n === 4 && st.bank.step.n === 4, fixed.map((id) => st.bank[id].n).join(''));
  const off = fixed.filter((id) => peaks[id].some((p) => p < -18.5 || p > -0.5 || Math.abs(p - defs[id].pk) > 3));
  check('startup bake: every baked variant within 3 dB of its design peak', off.length === 0, off.map((id) => [id, defs[id].pk, peaks[id]]));
  await rig.quiet();
  const baked = await rig.rec(600, () => window.__audio.Sound.play('shot_pulse'));
  check('baked playback level equals the offline render too (+-1.5 dB), centred', Math.abs(20 * Math.log10(baked.peak / single)) < 1.5 && Math.abs(baked.peakL - baked.peakR) < 0.2, [baked.peak, single]);
  note('startup bake', `${Object.keys(st.bank).length} ids in the bank; shot_pulse from the bank peaks at ${baked.peak} (${rel(baked.peak, single)} dB vs offline)`);

  // world position
  const at = async (id, o, ms = 700) => { await rig.quiet(); return rig.rec(ms, ([i, p]) => window.__audio.Sound.play(i, p), [id, o]); };
  await page.evaluate(() => { const G = window.__audio.G; G.self.x = 0; G.self.z = 0; G.self.yaw = 0; });
  const right = await at('beep', { x: 8, z: 0 }), left = await at('beep', { x: -8, z: 0 }), front = await at('beep', { x: 0, z: -8 }), centre = await at('beep', {});
  check('pan: a sound to the east of a north-facing player is in the right speaker', right.peakR - right.peakL > 10, right);
  check('pan: to the west it is in the left speaker', left.peakL - left.peakR > 10, left);
  check('pan: straight ahead it is centred', Math.abs(front.peakL - front.peakR) < 0.5, front);
  check('distance: 8 m away is 4 to 8 dB below a centred sound', centre.peakL - front.peakL > 4 && centre.peakL - front.peakL < 8, [centre.peakL, front.peakL]);
  check('the first sound after unlock was as loud as the same sound later (the limiter warm-up is hidden)', Math.abs(20 * Math.log10(first.out.peak / centre.peak)) < 1, [first.out.peak, centre.peak]);
  note('beep centred / 8 m east / 8 m west / 8 m ahead, peak dBFS L|R', `${centre.peakL}|${centre.peakR}  ${right.peakL}|${right.peakR}  ${left.peakL}|${left.peakR}  ${front.peakL}|${front.peakR}; first-ever beep ${rel(first.out.peak, centre.peak)} dB vs later`);
  await page.evaluate(() => { window.__audio.G.self.yaw = 90; });
  const turned = await at('beep', { x: 0, z: -8 });
  check('pan follows my yaw: facing east, a sound to the north is on the left', turned.peakL - turned.peakR > 10, turned);
  await page.evaluate(() => { window.__audio.G.self.yaw = 0; });
  const near = await at('shield_break', { x: 0, z: -4 }), far = await at('shield_break', { x: 0, z: -45 }, 900);
  check('distance: 45 m is much quieter than 4 m and duller, most of all above 8 kHz where the air takes it', near.peakL - far.peakL > 12 && far.centroid < near.centroid * 0.9 && (far.shape[3] - far.rmsL) < (near.shape[3] - near.rmsL) - 8, [near, far]);
  check('distance: the far sound arrives late (speed of sound, capped)', far.onsetMs > near.onsetMs + 60, [near.onsetMs, far.onsetMs]);
  note('shield_break at 4 m / 45 m', `peak ${near.peakL} / ${far.peakL} dBFS, centroid ${near.centroid} / ${far.centroid} Hz, onset ${near.onsetMs} / ${far.onsetMs} ms`);
  const gone = await rig.delta(() => window.__audio.Sound.play('boom', { x: 0, z: -120 }));
  check('distance: beyond earshot nothing plays', same(gone, {}), gone);
  const spot = await page.evaluate(() => {
    const A = window.__audio.Arena, eye = 1.62;
    for (let x = -30; x <= 30; x += 1.5) for (let z = -30; z <= 30; z += 1.5) {
      if (A.blocked('sim', x, z)) continue;
      let open = null, shut = null;
      for (let a = 0; a < 360; a += 15) { const sx = x + 10 * Math.sin(a * Math.PI / 180), sz = z - 10 * Math.cos(a * Math.PI / 180); if (A.blocked('sim', sx, sz)) continue; if (A.los('sim', x, eye, z, sx, 1.3, sz)) open = open || [sx, sz, a]; else shut = shut || [sx, sz, a]; }
      if (open && shut) return { x, z, open, shut };
    }
    return null;
  });
  // The range has no cover of its own any more (real things are the cover): there is nothing to stand behind, and the
  // occlusion checks below only run on an arena that has some.
  check('the range is open: no spot has a blocked direction at 10 m', spot === null, spot);
  if (spot) {
    const face = (p) => page.evaluate(([s, q]) => { const G = window.__audio.G; G.world = 'sim'; G.self.x = s.x; G.self.z = s.z; G.self.yaw = q[2]; }, [spot, p]);
    await face(spot.open); const clear = await at('shield_break', { x: spot.open[0], z: spot.open[1] });
    await face(spot.shut); const blocked = await at('shield_break', { x: spot.shut[0], z: spot.shut[1] });
    check('occlusion: behind a container the same sound is quieter and duller', clear.peakL - blocked.peakL > 3 && blocked.centroid < clear.centroid * 0.8, [clear.peakL, blocked.peakL, clear.centroid, blocked.centroid]);
    note('shield_break 10 m ahead, clear / behind a container', `peak ${clear.peakL} / ${blocked.peakL} dBFS, centroid ${clear.centroid} / ${blocked.centroid} Hz (listener at ${spot.x}, ${spot.z})`);
    await page.evaluate(() => { const G = window.__audio.G; G.world = 'ar'; G.self.x = 0; G.self.z = 0; G.self.yaw = 0; });
  }

  // sliders
  const setCfg = (key, value) => page.evaluate(([k, v]) => { window.__audio.G.cfg[k] = v; window.__audio.bus.emit('cfg', { key: k, value: v }); }, [key, value]);
  const g0 = await rig.gains();
  check('mixer starts from cfg (vol 0.8, sfx 1, voice 1, music 0.5; squared law)', Math.abs(g0.master - 0.64) < 0.01 && g0.sfx === 1 && g0.voice === 1 && Math.abs(g0.music - 0.25) < 0.005, g0);
  for (const [key, node] of [['vol', 'master'], ['sfx', 'sfx'], ['voice', 'voice'], ['music', 'music']]) {
    await setCfg(key, 0.5); await sleep(250); const g = await rig.gains();
    check(`cfg ${key} = 0.5 moves the ${node} gain to 0.25 live`, Math.abs(g[node] - 0.25) < 0.01, g[node]);
  }
  await setCfg('vol', 0); await sleep(250);
  const mute = await at('shot_pulse', {});
  check('vol 0 is silence', mute.peak < 0.0005, mute.peak);
  await setCfg('vol', 1); await setCfg('sfx', 0); await sleep(250);
  const noSfx = await at('shot_pulse', {});
  check('sfx 0 silences effects', noSfx.peak < 0.0005, noSfx.peak);
  for (const [k, v] of [['vol', 0.8], ['sfx', 1], ['voice', 1], ['music', 0.5]]) await setCfg(k, v);
  await sleep(250);

  // voices
  await rig.quiet();
  const s0 = await rig.state();
  await page.evaluate(() => window.__audioLab.recStart());
  const during = await page.evaluate(() => { for (let i = 0; i < 30; i++) window.__audio.Sound.play('kill', { key: 'k' + i, grp: 'g' + i, vol: 0.5 }); return window.__audio.Sound.lab.state(); });
  await sleep(500);
  const flood = await page.evaluate(() => window.__audioLab.recStop()), took = [during.started - s0.started, during.stolen - s0.stolen, during.dropped - s0.dropped, during.voices];
  check('30 sounds in one frame: 20 voices sound, 4 spare strips let new ones steal, the rest are refused', same(took, [24, 4, 6, 20]), took);
  check('30 sounds in one frame stay below 0 dBFS', flood.peak > 0.2 && flood.peak <= 0.546 && flood.nan === 0, flood.peak);
  note('30 x kill in one frame', `started / stolen / refused / sounding ${took.join(' / ')}, output peak ${flood.peak}`);
  await rig.quiet();
  const pellets = await rig.delta(() => { for (let i = 0; i < 8; i++) window.__audio.Sound.play('shot_scatter'); });
  check('8 scatter pellets in one frame are one blast', same(pellets, { shot_scatter: 1 }), pellets);
  const unknown = await rig.delta(() => { window.__audio.Sound.play('no_such_sound'); window.__audio.Sound.play('vo_first'); });
  check('unknown ids are ignored', same(unknown, {}), unknown);
  const loud = await at('beep', { vol: 1.5 }, 400), soft = await at('beep', { vol: 0.5 }, 400), high = await at('beep', { rate: 2 }, 400), low = await at('beep', { rate: 1 }, 400);
  const softDb = 20 * Math.log10(soft.peak / low.peak), loudDb = 20 * Math.log10(loud.peak / low.peak);
  check('opts.vol scales the level (0.5 is -6 dB; 1.5 is up to +3.5 dB, less what the limiter takes)', Math.abs(softDb + 6) < 0.7 && loudDb > 1.5 && loudDb < 3.7, [softDb, loudDb]);
  check('opts.rate changes the pitch', high.centroid > low.centroid * 1.7 && high.centroid < low.centroid * 2.3, [low.centroid, high.centroid]);
  note('beep with vol 0.5 / 1.5, rate 2', `${Math.round(softDb * 10) / 10} dB / +${Math.round(loudDb * 10) / 10} dB, centroid ${low.centroid} -> ${high.centroid} Hz`);

  // music
  await rig.quiet(); await sleep(1500);                 // let the yard reverb ring out
  const silence = await rig.rec(400);
  check('no music and no voices: digital silence', silence.peak < 0.0002, silence.peak);
  await page.evaluate(() => window.__audio.Sound.music('menu')); await sleep(2600);
  const menu = await rig.rec(1500), stMenu = await rig.state();
  check('music("menu") starts the generated bed, well under the effects', stMenu.music && stMenu.music.name === 'menu' && !stMenu.music.rec && menu.rmsL > -52 && menu.rmsL < -26 && menu.quietestDb > -65, [stMenu.music, menu.rmsL, menu.quietestDb]);
  await page.evaluate(() => window.__audioLab.recStart()); await page.evaluate(() => window.__audio.Sound.music('match')); await sleep(3000);
  const cross = await page.evaluate(() => window.__audioLab.recStop()), stMatch = await rig.state();
  check('music("match") fades the menu bed out without a jump', stMatch.music.name === 'match' && cross.quietestDb > -90 && cross.peak < 0.2, [stMatch.music, cross.quietestDb, cross.peak]);
  note('music at the output', `menu bed ${menu.rmsL} dBFS rms (quietest 100 ms ${menu.quietestDb}); 3 s across the cross-fade to match: rms ${cross.rmsL}, quietest 100 ms ${cross.quietestDb}, peak ${cross.peak}`);
  const duck0 = await rig.gains();
  await page.evaluate(() => window.__audio.Sound.play('boom')); await sleep(250);
  const duck1 = await rig.gains(); await sleep(3500); const duck2 = await rig.gains();
  check('an explosion ducks the music and lets it back', duck0.duck > 0.95 && duck1.duck < 0.65 && duck2.duck > 0.93, [duck0.duck, duck1.duck, duck2.duck]);
  note('music duck gain before / 0.25 s into / 3.75 s after a boom', `${duck0.duck} / ${duck1.duck} / ${duck2.duck}`);
  await page.evaluate(() => window.__audio.Sound.music('none')); await sleep(3600);
  const after = await rig.rec(400), stNone = await rig.state();
  check('music("none") fades to silence', stNone.music === null && after.peak < 0.001, [stNone.music, after.peak]);

  // a context that is slow (or refuses) to resume: the gesture's own sound is scheduled, a pile-up is not
  await rig.quiet();
  const stuck = await page.evaluate(async () => {
    const S = window.__audio.Sound, ac = S.lab.engine().ac, resume = ac.resume, wait = (ms) => new Promise((r) => setTimeout(r, ms));
    await ac.suspend(); ac.resume = () => new Promise(() => {});
    const s0 = S.lab.state().started; for (let i = 0; i < 10; i++) S.play('ui_tap', { key: 'a' + i });
    const asleep = S.lab.state().started - s0;
    S.unlock(); for (let i = 0; i < 10; i++) S.play('ui_tap', { key: 'b' + i });
    const woken = S.lab.state().started - s0;
    await wait(650); S.play('ui_tap', { key: 'late' });
    const stale = S.lab.state().started - s0;
    ac.resume = resume; S.unlock(); await wait(300); S.play('ui_tap', { key: 'ok' });
    return { asleep, woken, stale, after: S.lab.state().started - s0, state: ac.state };
  });
  check('suspended context: nothing is scheduled; after a gesture at most 3 sounds wait for it; none once the wake-up went stale', same(stuck, { asleep: 0, woken: 3, stale: 3, after: 4, state: 'running' }), stuck);

  // tab hidden
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(300);
  const hid = await rig.state(), hidPlay = await rig.delta(() => window.__audio.Sound.play('hit'), null, 0.1);
  check('hidden tab: the context is suspended and nothing is scheduled', hid.state === 'suspended' && hid.hidden && same(hidPlay, {}), [hid.state, hidPlay]);
  await page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); document.dispatchEvent(new Event('visibilitychange')); });
  await sleep(300);
  const back = await rig.state(), backPlay = await rig.delta(() => window.__audio.Sound.play('hit'), null, 0.1);
  check('visible again: running and playing', back.state === 'running' && same(backPlay, { hit: 1 }), [back.state, backPlay]);
}

// ---------- events ----------
async function events(rig) {
  group = 'events';
  const { page, emit } = rig;
  if (!(await rig.state()).unlocked) { await rig.tapTitle(); await page.waitForFunction(() => window.__audio.Sound.lab.state().baked, null, { timeout: 30000 }); }
  await page.evaluate(() => {
    const { G, Sound } = window.__audio; Sound.music('none');
    G.meId = 'me'; G.world = 'ar'; G.phase = 'play'; G.role = 'host'; G.paused = false; G.clock.left = 0; G.clock.countdown = 0;
    Object.assign(G.self, { x: 0, z: 0, yaw: 0, speed: 0, hp: 100, alive: true, shield: 0, blindUntil: 0 }); G.self.ammo = { pulse: 24, scatter: 6, longshot: 4, volt: 32 };
    G.players.clear();
    G.players.set('me', { id: 'me', isMe: true, team: 1, bot: 0, alive: true, x: 0, z: 0, rx: 0, rz: 0, speed: 0, shield: 0 });
    G.players.set('b1', { id: 'b1', isMe: false, team: 2, bot: 2, alive: true, x: 6, z: 0, rx: 6, rz: 0, speed: 0, shield: 0 });
    G.ents.turrets = [{ id: 't1', owner: 'b1', team: 2, x: 5, z: -3, yaw: 0, hp: 50 }];
  });
  await rig.run(0.3); await rig.quiet();
  const is = async (name, got, want) => check(name, same(await got, want), await got);
  const mine = (w, extra) => ({ by: 'me', w, o: [0, 1.5, 0], d: [0, 0, -1], len: 40, pellet: 0, mine: true, hit: null, ...extra });
  const theirs = (extra) => ({ by: 'b1', w: 'pulse', o: [6, 1.5, 0], d: [1, 0, 0], len: 30, pellet: 0, mine: false, hit: null, ...extra });

  await is('shot (mine, pulse)', emit('shot', mine('pulse')), { shot_pulse: 1 });
  await is('shot (mine, longshot)', emit('shot', mine('longshot'), 0.6), { shot_longshot: 1, bolt: 1 });
  await is('shot (mine, skylark): the bolt a little sooner', emit('shot', mine('skylark'), 0.4), { shot_skylark: 1, bolt: 1 });
  await is('a swap takes the hands off the bolt', rig.delta((e) => { window.__audio.bus.emit('shot', e); window.__audio.bus.emit('swap', { by: 'me', w: 'spark', draw: 0.38, mine: true }); }, mine('longshot'), 0.6), { shot_longshot: 1, draw_side: 1 });
  for (const w of ['forge', 'trident', 'meridian', 'wasp', 'cyclone', 'spark', 'hush', 'buzz', 'brute', 'cadence', 'torrent', 'monsoon']) await is(`shot (${w})`, emit('shot', mine(w), 0.05), { ['shot_' + w]: 1 });
  await is('shot (mine, scatter: 8 tracers, one blast)', rig.delta((e) => { for (let i = 0; i < 8; i++) window.__audio.bus.emit('shot', { ...e, pellet: i }); }, mine('scatter')), { shot_scatter: 1 });
  await is('shot (mine, volt burst of 6 at 80 ms)', rig.delta(async (e) => { for (let i = 0; i < 6; i++) { window.__audio.bus.emit('shot', e); await new Promise((r) => setTimeout(r, 80)); } }, mine('volt')), { shot_volt: 6 });
  await is('shot (mine) with the magazine nearly empty adds the low-ammo click', rig.delta((e) => { window.__audio.G.self.ammo.pulse = 3; window.__audio.bus.emit('shot', e); window.__audio.G.self.ammo.pulse = 24; }, mine('pulse')), { shot_pulse: 1, dry: 1 });
  await is('shot (mine) that hits a turret ticks', emit('shot', mine('pulse', { hit: { kind: 'turret', id: 't1', p: [5, 1, -3] } })), { shot_pulse: 1, hit: 1 });
  const real = (soft, p = [0.5, 0.6, -2.7]) => ({ kind: 'world', id: null, zone: null, p, n: [0, 0, 1], real: true, soft });
  await is('shot (mine) into the sofa: the thump of it', emit('shot', mine('pulse', { len: 2.8, hit: real(true) })), { shot_pulse: 1, wall_soft: 1 });
  await is('shot (mine) into the wall', emit('shot', mine('pulse', { len: 5, hit: real(false, [0, 1.5, -5]) })), { shot_pulse: 1, wall_hard: 1 });
  await is('eight pellets into the wall are one crack', rig.delta((e) => { for (let i = 0; i < 8; i++) window.__audio.bus.emit('shot', { ...e, pellet: i }); }, mine('scatter', { len: 5, hit: real(false, [0, 1.5, -5]) })), { shot_scatter: 1, wall_hard: 1 });
  await is('shot (another player) into the wall beside me', emit('shot', theirs({ o: [6, 1.5, -5], d: [-1, 0, 0], len: 9, hit: real(false, [-3, 1.5, -5]) })), { shot_pulse: 1, wall_hard: 1 });
  await is('shot (mine) into the ground of the real world: heard there, as it is seen there', emit('shot', mine('pulse', { hit: { kind: 'world', p: [0, 0, -4], n: [0, 1, 0] } })), { shot_pulse: 1, wall_hard: 1 });
  await is('shot (another player, aimed away): their gun, at their position', emit('shot', theirs()), { shot_pulse: 1 });
  await is('shot (another player) passing my head: gun and whiz', emit('shot', theirs({ o: [10, 1.6, -0.5], d: [-1, 0, 0] })), { shot_pulse: 1, whiz: 1 });
  await page.evaluate(() => { const { G } = window.__audio; G.players.set('p9', { ...G.players.get('b1'), id: 'p9', bot: 0 }); });
  await is('a friend\'s shot that GPS has passing my head: only the gun, GPS says nothing about that', emit('shot', theirs({ by: 'p9', sure: 1, o: [10, 1.6, -0.5], d: [-1, 0, 0] })), { shot_pulse: 1 });
  await is('a friend\'s shot that their camera saw go past me: the whistle', emit('near', { by: 'p9', w: 'pulse', x: 0, z: -0.8, d: [-1, 0, 0], miss: 0.8, far: 10 }), { whiz: 1 });
  await is('shot (another player) that hits me: no whiz', emit('shot', theirs({ o: [10, 1.6, 0], d: [-1, 0, 0], len: 10, hit: { kind: 'player', id: 'me', zone: 'body' } })), { shot_pulse: 1 });
  await is('shot (another player) passing 5 m away: no whiz', emit('shot', theirs({ o: [10, 1.6, -5], d: [-1, 0, 0] })), { shot_pulse: 1 });
  await is('shot with an unknown weapon is ignored', emit('shot', mine('banana')), {});

  await is('shot (mine) that ends where a friend may stand: no mark, but heard', emit('shot', mine('pulse', { len: 5, hit: { ...real(false, [0, 1.5, -5]), bare: true } })), { shot_pulse: 1, wall_hard: 1 });
  await is('the first beat on a friend', emit('maybe', { id: 'b1', x: 0, y: 1.3, z: -4, part: 'body', k: 1 }), { wall_soft: 1 });
  await is('my shot at a friend who is just back in and cannot be hurt: one low tick', emit('soaked', { id: 'b1' }), { hit_shield: 1 });
  await is('hitconfirm body', emit('hitconfirm', { to: 'b1', zone: 'body', dmg: 12, kill: false, head: false }), { hit: 1 });
  await is('hitconfirm head', emit('hitconfirm', { to: 'b1', zone: 'head', dmg: 30, kill: false, head: true }), { hit_head: 1 });
  await is('hitconfirm with a kill: the tag leads, no tick under it', emit('hitconfirm', { to: 'b1', zone: 'body', dmg: 12, kill: true, head: false }), { tagged: 1 });
  const soaked = (left) => rig.delta((shield) => {
    const { G, bus } = window.__audio; G.players.get('b1').shield = shield;
    bus.emit('damage', { to: 'b1', by: 'me', amt: 5, src: 'pulse', hp: 90, absorbed: 9, me: false, mine: true }); bus.emit('hitconfirm', { to: 'b1', zone: 'body', dmg: 9, kill: false, head: false });
  }, left);
  await is('hitconfirm on a shield that holds', soaked(20), { hit_shield: 1 });
  await is('hitconfirm that breaks the shield: said once', soaked(0), { hit: 1, hit_break: 1 });
  await is('hitconfirm on a turret does not tick twice', emit('hitconfirm', { to: 't1', zone: 'body', dmg: 12, kill: false, head: false }), {});
  await is('damage to me', emit('damage', { to: 'me', by: 'b1', amt: 14, src: 'pulse', hp: 86, absorbed: 0, me: true, fromYaw: 90 }), { hurt: 1 });
  await is('damage to someone else is silent', emit('damage', { to: 'b1', by: 'me', amt: 14, src: 'pulse', hp: 86, absorbed: 0, me: false, mine: true }), {});
  await is('kill (mine): confirm plus the victim going down over there', emit('kill', { by: 'me', to: 'b1', src: 'pulse', mine: true, me: false }), { tagged: 1, shield_break: 1 });
  await is('kill (me): the call that I am out, and nothing over it', emit('kill', { by: 'b1', to: 'me', src: 'pulse', mine: false, me: true }), { out: 1 });
  await is('two in a row: the tag has told it', emit('streak', { n: 2, label: 'Double', line: 'double' }, 0.5), {});
  await is('streak of three', emit('streak', { n: 3, label: 'Triple Tag', line: 'triple' }, 0.5), { kill: 1 });
  await is('spawn (me)', emit('spawn', { id: 'me', x: 0, z: 0, yaw: 0, me: true }), { back: 1 });
  await is('spawn (other)', emit('spawn', { id: 'b1', x: 5, z: 5, yaw: 0, me: false }), { respawn: 1 });
  await is('reload (mine)', emit('reload', { by: 'me', w: 'pulse', dur: 1.7, mine: true }), { reload: 1 });
  await is('reload (other)', emit('reload', { by: 'b1', w: 'volt', dur: 1.4, mine: false }), { reload: 1 });
  await is('swap (mine)', emit('swap', { by: 'me', w: 'volt', mine: true }), { swap: 1 });
  for (const [w, id] of [['volt', 'swap'], ['brute', 'draw_side'], ['skylark', 'draw_sniper'], ['torrent', 'draw_shotgun'], ['monsoon', 'draw_heavy'], ['edge', 'draw_blade']]) await is(`swap to ${w}`, emit('swap', { by: 'me', w, from: 'pulse', draw: 0.4, mine: true }), { [id]: 1 });
  await is('a draw cut short by the next one: only one of them is left sounding', rig.delta(async () => {
    const { bus, Sound } = window.__audio, on = () => Sound.lab.engine().strips.filter((q) => q.t1 > Sound.lab.engine().ac.currentTime && !q.fading && q.grp === 'hands').length;
    bus.emit('swap', { by: 'me', w: 'monsoon', mine: true }); await new Promise((ok) => setTimeout(ok, 80)); bus.emit('swap', { by: 'me', w: 'pulse', mine: true }); window.__on = on();
  }), { draw_heavy: 1, swap: 1 });
  check('hands: one voice', await page.evaluate(() => window.__on) === 1, await page.evaluate(() => window.__on));
  const swing = (extra) => ({ by: 'me', heavy: false, hit: null, wind: 0, mine: true, ...extra }), cut = { kind: 'player', id: 'b1', zone: 'body', p: [1, 1, 0] };
  await is('blade: quick, missed', emit('swing', swing()), { blade_quick: 1, blade_miss: 1 });
  await is('blade: quick, landed', emit('swing', swing({ hit: cut })), { blade_quick: 1, blade_hit: 1 });
  await rig.quiet();
  const heavy = rig.delta((e) => { const E = window.__audio.Sound.lab.engine(), from = E.ac.currentTime; window.__blow = {}; window.__look = setInterval(() => { for (const q of E.strips) if (/^blade_/.test(q.grp) && q.t0 >= from) window.__blow[q.grp] = q.t0; }, 5); window.__audio.bus.emit('swing', e); }, swing({ heavy: true, wind: 0.22, hit: cut }), 0.5);
  await is('blade: heavy, and the blow', heavy, { blade_heavy: 1, blade_hit: 1 });
  const wound = await page.evaluate(() => { clearInterval(window.__look); return Math.round((window.__blow.blade_hit - window.__blow.blade_heavy) * 1000); });
  check('blade: heavy lands after the wind-up (0.28 s behind the swing)', Math.abs(wound - 280) <= 25, wound);
  await is('blade of another player', emit('swing', { by: 'b1', heavy: true, hit: { ...cut, id: 'me' }, wind: 0, mine: false }), { blade_quick: 1, blade_hit: 1 });
  const scope = (w, lv, secs) => rig.delta(([id, l]) => { Object.assign(window.__audio.G.self, { weapon: id, zoomLv: l }); }, [w, lv], secs || 0.12);
  await scope('longshot', 0);
  await is('scope up', scope('longshot', 1), { scope_in: 1 }); await is('second step', scope('longshot', 2), { scope_step: 1 }); await is('back to the first', scope('longshot', 1), { scope_step: 1 });
  await is('scope down', scope('longshot', 0), { scope_out: 1 }); await scope('pulse', 0); await is('a dot sight has no glass to hear', scope('pulse', 1), {}); await scope('pulse', 0);
  await is('inspect (told twice): once', rig.delta(async () => { const e = { by: 'me', w: 'pulse', mine: true }; window.__audio.bus.emit('inspect', e); await window.__audioLab.run(0.1); window.__audio.bus.emit('inspect', e); }), { inspect: 1 });
  await is('a shot ends looking it over', rig.delta((e) => { const { bus, Sound } = window.__audio; bus.emit('shot', e); window.__on = Sound.lab.engine().strips.filter((q) => q.grp === 'hands' && !q.fading && q.t1 > Sound.lab.engine().ac.currentTime).length; }, mine('pulse')), { shot_pulse: 1 });
  check('and it is silent at once', await page.evaluate(() => window.__on) === 0);
  await rig.delta(() => { window.__audio.bus.emit('inspect', { by: 'me', w: 'pulse', mine: true }); }, null, 0.2);
  await rig.delta(() => { window.__audio.G.self.ads = 0.3; }, null, 0.1);
  const aimed = await page.evaluate(() => { const { Sound } = window.__audio, E = Sound.lab.engine(); return E.strips.filter((q) => q.grp === 'hands' && !q.fading && q.t1 > E.ac.currentTime).length; });
  await rig.delta(() => { window.__audio.G.self.ads = 0; }, null, 0.05); check('raising the sight ends looking it over too, also where there is no glass to hear', aimed === 0, aimed);
  await is('swap (other) is silent', emit('swap', { by: 'b1', w: 'volt', mine: false }), {});
  await is('dry', emit('dry', {}), { dry: 1 });
  await is('gadget shield', emit('gadget', { by: 'me', g: 'shield', dur: 6, mine: true }), { shield_on: 1 });
  await is('gadget flash', emit('gadget', { by: 'me', g: 'flash', from: [0, 1.5, 0], to: [0, 0, -9], dur: 0.9, mine: true }), { throw: 1 });
  await is('gadget nade (other)', emit('gadget', { by: 'b1', g: 'nade', from: [6, 1.5, 0], to: [0, 0, -9], dur: 0.9, mine: false }), { throw: 1 });
  await is('gadget rocket', emit('gadget', { by: 'me', g: 'rocket', from: [0, 1.5, 0], d: [0, 0, -1], speed: 30, maxT: 3, mine: true }), { rocket: 1 });
  await is('gadget turret', emit('gadget', { by: 'me', g: 'turret', to: [2, 0, -2], mine: true }), { turret_place: 1 });
  await is('gadget strike: siren for the warning, then a falling whistle before each of the 3 blasts', emit('gadget', { by: 'me', g: 'strike', to: [5, 0, -5], dur: 0.7, mine: true }, 1.6), { strike_siren: 1, strike_fall: 3 });
  for (const kind of ['nade', 'rocket', 'strike', 'turret']) await is(`boom ${kind}`, emit('boom', { kind, p: [4, 0, -4], r: 5 }), { boom: 1 });
  await is('boom flash', emit('boom', { kind: 'flash', p: [4, 0, -4], r: 8 }), { flash: 1 });
  const open = (await rig.gains()).muffle;
  await page.evaluate(() => window.__audio.bus.emit('blind', { id: 'me', dur: 1.0, me: true })); await rig.run(0.4);
  const blindSt = await rig.state(), blindG = await rig.gains();
  await rig.run(1.2); const clearSt = await rig.state(), clearG = await rig.gains();
  check('blind (me): the ring is held and the world muffled, then both clear', blindSt.ring && blindG.muffle < open * 0.3 && !clearSt.ring && clearG.muffle > open * 0.95, [blindSt.ring, blindG.muffle, clearSt.ring, clearG.muffle, open]);
  const other = await rig.delta(() => window.__audio.bus.emit('blind', { id: 'b1', dur: 1, me: false }));
  check('blind (other) does nothing', same(other, {}) && !(await rig.state()).ring);
  await is('turret fire', emit('turret', { op: 'fire', id: 't1', to: [0, 1, 0], hit: null }), { turret_fire: 1 });
  await is('turret die', emit('turret', { op: 'die', id: 't1' }), { shield_break: 1 });
  await is('turret event for an unknown turret is ignored', emit('turret', { op: 'fire', id: 'nope' }), {});
  await is('drop call: comm chirp', emit('drop', { op: 'call', id: 'd1', kind: 'energy', x: 3, z: 3, eta: 4 }), { beep: 2 });
  await is('drop land', emit('drop', { op: 'land', id: 'd1', kind: 'energy', x: 3, z: 3 }), { drop: 1 });
  await is('drop pick (me)', emit('drop', { op: 'pick', id: 'd1', kind: 'energy', x: 3, z: 3, by: 'me', me: true }), { pickup: 1 });
  await is('zone cap (mine)', emit('zone', { op: 'cap', team: 1, x: 0, z: 0, mine: true }), { zone_cap: 1 });
  await is('zone cap (theirs)', emit('zone', { op: 'cap', team: 2, x: 0, z: 0, mine: false }), { zone_lost: 1 });
  await is('zone move: comm chirp', emit('zone', { op: 'move', x: 9, z: 9 }), { beep: 2 });
  await is('energy', emit('energy', { amt: 1, why: 'time' }), { pickup: 1 });
  await is('wave', emit('wave', { n: 2, count: 6 }), { go: 1 });

  await rig.run(0.5);
  await is('countdown: a beep on 3, 2 and 1', rig.delta(() => window.__audio.setPhase('countdown'), null, 0).then(async (d) => { const a = await rig.by(); await rig.run(4.15, { countdown: 3.99 }); const b = await rig.by(); return { ...d, beep: (b.beep || 0) - (a.beep || 0) }; }), { beep: 3 });
  check('countdown: the music stops', (await rig.state()).musicWant === 'none');
  await is('phase play after the countdown: the horn', rig.delta(() => window.__audio.setPhase('play')), { go: 1 });
  check('phase play: match music is wanted', (await rig.state()).musicWant === 'match');
  await page.evaluate(() => window.__audio.Sound.music('none'));
  await rig.run(0.1, { left: 12 });
  await is('last five seconds of a timed match tick', (async () => { const a = await rig.by(); await rig.run(5.6, { left: 5.5 }); const b = await rig.by(); return { beep: (b.beep || 0) - (a.beep || 0) }; })(), { beep: 5 });
  const beeps = async (seconds, left) => { const a = await rig.by(); await rig.run(seconds, { left }); const b = await rig.by(); return (b.beep || 0) - (a.beep || 0); };
  await page.evaluate(() => { window.__audio.G.phase = 'lobby'; window.__audio.setPhase('countdown'); window.__audio.G.phase = 'play'; });     // a new match: 3 minutes
  const warn = [await beeps(0.3, 180), await beeps(0.9, 60.5), await beeps(0.6, 30.4), await beeps(0.9, 10.5)];
  check('a 3 minute match: a two-note warning at one minute and at ten seconds, nothing in between', same(warn, [0, 2, 0, 2]), warn);
  await page.evaluate(() => { window.__audio.G.phase = 'lobby'; window.__audio.setPhase('countdown'); window.__audio.G.phase = 'play'; });     // a 1 minute match
  const short = [await beeps(0.3, 60.2), await beeps(0.6, 59.8), await beeps(0.9, 10.5)];
  check('a 1 minute match: no one-minute warning, the ten-second one stays', same(short, [0, 0, 2]), short);

  const count = async (id, seconds, setup) => { const a = await rig.by(); await page.evaluate(setup); await rig.run(seconds); const b = await rig.by(); return (b[id] || 0) - (a[id] || 0); };
  const steps = await count('step', 2.05, () => { const G = window.__audio.G; G.world = 'sim'; G.self.speed = 4.4; });
  check('my footsteps follow my speed: 4.4 m/s for 2 s is 5 to 7 steps', steps >= 5 && steps <= 7, steps);
  const slow = await count('step', 2.05, () => { window.__audio.G.self.speed = 2.2; });
  check('half the speed, half the steps', slow >= 2 && slow <= 4, slow);
  const still = await count('step', 1, () => { window.__audio.G.self.speed = 0; });
  check('standing still: no steps', still === 0, still);
  const ar = await count('step', 1.5, () => { const G = window.__audio.G; G.world = 'ar'; G.self.speed = 4.4; });
  check('in AR my real feet make the steps', ar === 0, ar);
  const theirSteps = await count('step', 2.05, () => { const G = window.__audio.G; G.self.speed = 0; G.players.get('b1').speed = 4; });
  check('a drone running 6 m away is heard stepping', theirSteps >= 4 && theirSteps <= 6, theirSteps);
  await page.evaluate(() => { window.__audio.G.players.get('b1').speed = 0; });
  const beats = await count('heartbeat', 2.7, () => { window.__audio.G.self.hp = 20; });
  check('under 30 hp the heart beats (3 to 4 in 2.7 s at 20 hp)', beats >= 3 && beats <= 4, beats);
  const calm = await count('heartbeat', 1.2, () => { window.__audio.G.self.hp = 80; });
  check('back above 30 hp it stops', calm === 0, calm);
  await page.evaluate(() => { window.__audio.G.self.shield = 40; }); await rig.run(0.15);
  await is('my shield running out', rig.delta(() => { window.__audio.G.self.shield = 0; }), { shield_break: 1 });

  await rig.run(0.4);
  await is('result (I win): end horn, then the win stinger', emit('result', { result: { mode: 'ffa', reason: 'limit', winner: { team: 0, id: 'me', draw: false } } }, 1.2), { go: 1, win: 1 });
  await is('result (team loses)', emit('result', { result: { mode: 'team', reason: 'time', winner: { team: 2, id: null, draw: false } } }, 1.2), { go: 1, lose: 1 });
  await is('result (draw): horn only', emit('result', { result: { mode: 'team', reason: 'time', winner: { team: 0, id: null, draw: true } } }, 1.2), { go: 1 });
  await rig.run(1.2);
  await is('the tag that ends the match still gets its confirm, then horn and fanfare', rig.delta(() => {
    const { bus, setPhase } = window.__audio, result = { mode: 'ffa', reason: 'limit', winner: { team: 0, id: 'me', draw: false } };
    bus.emit('hitconfirm', { to: 'b1', zone: 'body', dmg: 12, kill: true, head: false }); bus.emit('kill', { by: 'me', to: 'b1', src: 'pulse', mine: true, me: false });
    setPhase('end'); bus.emit('result', { result }); bus.emit('say', { line: 'win', text: 'Victory!' });
  }, null, 1.2), { tagged: 1, shield_break: 1, go: 1, win: 1 });
  check('phase end brings the menu music back', (await rig.state()).musicWant === 'menu');
  await page.evaluate(() => { window.__audio.Sound.music('none'); window.__audio.G.role = 'solo'; window.__audio.G.paused = true; window.__audio.bus.emit('pause', { on: true }); }); await rig.run(0.3);
  const paused = (await rig.gains()).world;
  await page.evaluate(() => { window.__audio.G.paused = false; window.__audio.bus.emit('pause', { on: false }); }); await rig.run(0.3);
  check('solo pause mutes the world, resume brings it back', paused < 0.01 && (await rig.gains()).world > 0.99, paused);
  await rig.quiet();
  await page.evaluate(() => { const S = window.__audio.Sound; for (let i = 0; i < 4; i++) S.play('boom', { x: 3 + i, z: 0, key: 'b' + i, grp: 'g' + i }); S.play('level_up'); }); await rig.run(0.1);
  const ringing = (await rig.state()).voices;
  await page.evaluate(() => window.__audio.setPhase('home')); await rig.run(0.2);
  const left = (await rig.state()).voices;
  check('leaving to the home screen hushes the world but not interface sounds', ringing === 5 && left === 1, [ringing, left]);
  await page.evaluate(() => window.__audio.Sound.music('none'));
}

// ---------- pack ----------
async function pack(browser, srv) {
  group = 'pack';
  const rig = await open(browser, srv, PACK), { page } = rig;
  await page.evaluate(() => { window.__audio.G.world = 'ar'; window.__audio.Sound.music('menu'); window.PT_AUDIO = { early_take: window.__audioLab.wav(660, 0.2, 0.4) }; });
  await rig.tapTitle();
  await page.waitForFunction(() => { const s = window.__audio.Sound.lab.state(); return s.baked && !s.decoding && s.bank.mus_menu; }, null, { timeout: 30000 });
  await sleep(300);
  const st = await rig.state(), peaks = await page.evaluate(() => window.__audioLab.bankPeaks());
  const takes = ['hit', 'custom_ding', 'mus_menu', 'vo_first', 'vo_double', 'vo_win', 'vo_new_best', 'vo_zone_ours', 'vo_drop', 'vo_wave_clear', 'vo_go', 'vo_triple', 'mus_match'];
  check('every valid take is decoded from base64 (atob + decodeAudioData) into the bank', takes.every((id) => st.bank[id] && st.bank[id].rec), takes.filter((id) => !st.bank[id] || !st.bank[id].rec));
  check('a take already in window.PT_AUDIO before the unlock is used as well', st.bank.early_take && st.bank.early_take.rec, st.bank.early_take);
  check('a silent take, undecodable bytes and a non-string are skipped without an error', !st.bank.silent && !st.bank.broken && !st.bank.not_a_string && rig.errors.length === 0, rig.errors);
  check('the take replaces the synth for its id and survives the startup bake', st.baked && st.bank.hit.rec && st.bank.hit.n === 1 && !st.bank.hurt.rec);
  const design = await page.evaluate(() => window.__audio.Sound.lab.defs.hit.pk);
  check('an sfx take is levelled to the design peak of the sound it replaces', Math.abs(peaks.hit[0] - design) < 0.3, [peaks.hit, design]);
  check('a voice take is trimmed of silence and levelled (0.3 s of speech in a 0.4 s file)', st.bank.vo_first.len > 0.29 && st.bank.vo_first.len < 0.35 && st.bank.vo_first.gain < 0.35, st.bank.vo_first);
  check('a music loop keeps its full length', Math.abs(st.bank.mus_menu.len - 2) < 0.01, st.bank.mus_menu);
  check('a real MP3 voice take decodes; its encoder delay and padding are trimmed (0.3 s of tone)', st.bank.vo_triple && st.bank.vo_triple.len > 0.27 && st.bank.vo_triple.len < 0.4, st.bank.vo_triple);
  check('the recorded loop replaced the generated menu bed', st.music && st.music.name === 'menu' && st.music.rec, st.music);
  const loop = await rig.rec(4500);
  check('recorded music loops without a gap (220 Hz take, 4.5 s across two loop points)', loop.centroid > 180 && loop.centroid < 280 && loop.rmsL > -45 && loop.quietestDb > -40, loop);

  const spoken = async () => (await rig.state()).stats.vo;
  await rig.run(0.2);                                   // the announcer, over the music loop
  await page.evaluate(() => { const S = window.__audio.Sound; S.say('first'); S.say('first'); S.say('headshot'); S.say('not_a_line'); window.__audioLab.recStart(); }); await rig.run(0.15);
  const duck = (await rig.gains()).duck; await rig.run(0.6); const line = await page.evaluate(() => window.__audioLab.recStop());
  check('say("first") speaks the take (400 Hz) over the music and ducks it', line.centroid > 350 && line.centroid < 450 && line.peak > 0.15 && duck < 0.6, [line, duck]);
  await rig.run(1.2);
  const duckAfter = (await rig.gains()).duck;
  check('the music comes back after the line', duckAfter > 0.9, duckAfter);
  check('an immediate repeat, a line without a take and an unknown line say nothing', same(await spoken(), ['first']) && (await rig.state()).queue.length === 0, await spoken());
  console.log('\nrecorded takes (base64 WAV and MP3 through window.PT_AUDIO):');
  note('bank', Object.keys(st.bank).filter((id) => st.bank[id].rec).map((id) => `${id} ${st.bank[id].len.toFixed(2)} s x${Math.round(st.bank[id].gain * 100) / 100}`).join(', '));
  note('music loop (220 Hz take) over 4.5 s', `centroid ${loop.centroid} Hz, rms ${loop.rmsL} dBFS, quietest 100 ms ${loop.quietestDb} dBFS`);
  note('say("first")', `output peak ${line.peak}, centroid ${line.centroid} Hz; music duck gain ${duck} during the line, ${duckAfter} 1.2 s after`);
  await page.evaluate(() => window.__audio.Sound.music('match'));
  await page.waitForFunction(() => { const m = window.__audio.Sound.lab.state().music; return m && m.name === 'match' && m.rec && m.step >= 2; }, null, { timeout: 15000 });
  await sleep(2600);                                    // the menu loop has faded out
  await page.evaluate(() => window.__audioLab.recStart()); await sleep(3000);
  const mp3Loop = await page.evaluate(() => window.__audioLab.recStop(20)), mp3Len = st.bank.mus_match.len;
  check('a real MP3 loop (0.6 s of noise plus the padding MP3 adds) repeats without a hole: quietest 20 ms within 4 dB of the average over 3 s',
    mp3Len > 0.6 && mp3Len < 0.75 && mp3Loop.rmsL > -40 && mp3Loop.quietestDb > mp3Loop.rmsL - 4, [mp3Len, mp3Loop]);
  note('MP3 music loop', `decoded length ${mp3Len.toFixed(3)} s (0.6 s encoded); over 3 s: rms ${mp3Loop.rmsL} dBFS, quietest 20 ms ${mp3Loop.quietestDb} dBFS`);
  await page.evaluate(() => window.__audio.Sound.music('none')); await sleep(3400);

  await rig.run(0.3);
  await page.evaluate(() => { window.__audio.Sound.say('triple'); window.__audioLab.recStart(); }); await rig.run(0.6);
  const mp3Line = await page.evaluate(() => window.__audioLab.recStop());
  check('say("triple") speaks the MP3 take (600 Hz)', same((await spoken()).slice(-1), ['triple']) && mp3Line.centroid > 560 && mp3Line.centroid < 640 && mp3Line.peak > 0.15, mp3Line);
  note('MP3 voice take', `trimmed to ${st.bank.vo_triple.len.toFixed(3)} s; say("triple") peaks at ${mp3Line.peak}, centroid ${mp3Line.centroid} Hz`);
  await rig.run(1.2);

  const hit = await rig.rec(400, () => window.__audio.Sound.play('hit'));
  const used = (await rig.state()).stats;
  check('play("hit") plays the take, not the synth (1 kHz tone instead of the 1.9 kHz tick)', used.rec.hit === 1 && hit.centroid > 900 && hit.centroid < 1100 && hit.peak > 0.1, hit);
  const extra = await rig.delta(() => window.__audio.Sound.play('custom_ding'));
  check('a take with an id outside the table can be played too', same(extra, { custom_ding: 1 }), extra);

  await rig.run(1.2);
  const t0 = Date.now(), seen = []; let n = (await spoken()).length;
  const watch = page.evaluate(async () => {               // when each line starts, on the clock of the sound card
    const E = window.__audio.Sound.lab.engine(), lines = new Set(Object.keys(E.bank).filter((id) => id.startsWith('vo_')).map((id) => E.bank[id][0].buf)), at = [], make = E.ac.createBufferSource.bind(E.ac);
    E.ac.createBufferSource = () => { const n = make(), start = n.start.bind(n); n.start = (t, ...a) => { if (lines.has(n.buffer)) at.push(t); start(t, ...a); }; return n; };
    const S = window.__audio.Sound; S.say('zone_ours'); S.say('drop'); S.say('double'); S.say('win');
    await window.__audioLab.run(2.6); delete E.ac.createBufferSource; return at; });
  while (Date.now() - t0 < 2700) { const v = await spoken(); while (v.length > n) seen.push([v[n++], Date.now() - t0]); await sleep(15); }
  const starts = await watch;
  check('four lines at once: result first, then the streak, then the rest in order', same(seen.map((s) => s[0]), ['win', 'double', 'zone_ours', 'drop']), seen);
  const gaps = starts.slice(1).map((s, i) => Math.round((s - starts[i]) * 1000));
  check('lines never overlap (each waits for the 0.4 s take before it plus a gap)', gaps.length === 3 && gaps.every((g) => g >= 470), gaps);
  note('four lines queued together', seen.map((e) => `${e[0]} @${e[1]} ms`).join(', '));

  await rig.run(1.6);
  await page.evaluate(() => window.__audio.Sound.say('wave_clear')); await rig.run(0.2);
  await page.evaluate(() => window.__audio.Sound.say('drop')); await rig.run(1.2);
  await page.evaluate(() => window.__audio.Sound.say('zone_ours')); await rig.run(2.6);
  const tail = (await spoken()).slice(-2);
  check('a line that waited more than 2.5 s behind a long one is dropped, a fresher one is said', same(tail, ['wave_clear', 'zone_ours']), await spoken());

  await rig.run(1.0);
  const endAt = Date.now(); let heard = -1;
  await page.evaluate(() => { const { bus } = window.__audio; bus.emit('result', { result: { mode: 'ffa', reason: 'limit', winner: { team: 0, id: 'me', draw: false } } }); bus.emit('say', { line: 'win', text: 'Victory!' }); });
  const ending = page.evaluate(() => window.__audioLab.run(1.4)), was = (await spoken()).length;
  while (Date.now() - endAt < 1400) { if (heard < 0 && (await spoken()).length > was) heard = Date.now() - endAt; await sleep(15); }
  await ending;
  check('match end: the horn leads, the verdict line lands with the fanfare 0.45 s later', same((await spoken()).slice(-1), ['win']) && heard >= 400 && heard < 800 && (await rig.by()).win === 1, [heard, await spoken()]);
  note('match end', `"win" line started ${heard} ms after the result`);
  await rig.run(3.0);
  const losses = (await rig.by()).lose || 0, wins = (await rig.by()).win || 0;
  await page.evaluate(() => { const { bus } = window.__audio; bus.emit('result', { result: { mode: 'horde', reason: 'wiped', winner: {}, waves: 6 } }); bus.emit('say', { line: 'new_best', text: 'New personal best!' }); }); await rig.run(1.6);
  check('a wiped-out run that set a record ends on the fanfare and the record, not on the sound of a defeat', same((await spoken()).slice(-1), ['new_best']) && ((await rig.by()).lose || 0) === losses && (await rig.by()).win === wins + 1, [await spoken(), await rig.by()]);
  await rig.run(1.0);
  await page.evaluate(() => { const { G, bus } = window.__audio; G.cfg.voice = 0; bus.emit('cfg', { key: 'voice', value: 0 }); window.__audio.Sound.say('double'); }); await rig.run(0.4);
  await page.evaluate(() => { const { G, bus } = window.__audio; G.cfg.voice = 1; bus.emit('cfg', { key: 'voice', value: 1 }); });
  check('voice volume 0: the announcer stays silent', same((await spoken()).slice(-1), ['new_best']) && (await rig.state()).queue.length === 0, await spoken());
  await rig.run(1.6);
  await page.evaluate(() => { const { G, setPhase } = window.__audio; G.phase = 'lobby'; G.clock.countdown = 3.99; setPhase('countdown'); }); await rig.run(4.1, { countdown: 3.99 });
  await page.evaluate(() => window.__audio.setPhase('play')); await rig.run(0.4);
  check('phase play after the countdown says "go" (data: URL take)', same((await spoken()).slice(-1), ['go']), await spoken());
  const bad = rig.logs.filter((l) => !/decod|EncodingError/i.test(l) && !NOT_FOUND.test(l));   // this page has no sfx-pack.js
  check('no page errors and no failed bus handler on the pack page', rig.errors.length === 0 && bad.length === 0, [rig.errors, bad]);
  await page.close();
}

/** A page with the real packs, me in a yard with a bot six metres to my right, everything decoded. */
async function range(browser, srv, T) {
  const voice = require('fs').readFileSync(path.join(ROOT, 'assets/audio-pack.js'), 'utf8'), rig = await open(browser, srv, voice, null, true), { page } = rig;
  await page.waitForFunction(() => !!window.PT_SFX, null, { timeout: 15000 });
  await page.evaluate((guns) => {
    const { G, Sound } = window.__audio; Sound.music('none'); G.meId = 'me'; G.world = 'ar'; G.phase = 'play'; G.role = 'host'; G.set = { ...G.set, space: 'yard' };
    Object.assign(G.self, { x: 0, z: 0, yaw: 0, speed: 0, hp: 100, alive: true, shield: 0, blindUntil: 0, weapon: 'forge', slots: ['forge', 'spark', 'edge'] });
    G.self.ammo = Object.fromEntries(guns.map((w) => [w, 99])); G.players.clear();
    for (const [id, x] of [['me', 0], ['b1', 6]]) G.players.set(id, { id, isMe: id === 'me', team: id === 'me' ? 1 : 2, bot: id === 'me' ? 0 : 2, alive: true, x, z: 0, rx: x, rz: 0, speed: 0, shield: 0 });
  }, T.FIRING);
  await rig.tapTitle(); await page.waitForFunction(() => { const s = window.__audio.Sound.lab.state(); return s.baked && !s.decoding; }, null, { timeout: 90000 });
  rig.go = async (space) => { await page.evaluate((x) => { const { G, setPhase } = window.__audio; G.set = { ...G.set, space: x }; G.clock.countdown = 0.2; G.phase = 'lobby'; setPhase('countdown'); setPhase('play'); }, space); await rig.run(1); await rig.quiet(); };
  return rig;
}

// ---------- where ----------
/** Where a sound comes from, who gives themselves away, who comes into the lobby. */
async function where(browser, srv) {
  group = 'where';
  const T = await import('../../src/audio/takes.js'), { WEAPONS } = await import('../../src/core/const.js'), rig = await range(browser, srv, T), { page, go } = rig, st = () => rig.state();
  const { makeGauge, gaugeStep, measured, WAYS, PLACES } = await import('../../src/audio/place.js');
  const box = (hx, hz, up) => { const g = makeGauge(), Room = { ray: (f, d, m) => { const t = Math.min(d[0] ? hx / Math.abs(d[0]) : 1e9, d[2] ? hz / Math.abs(d[2]) : 1e9, d[1] > 0 ? up / d[1] : 1e9); return t < m ? t : null; } }; for (let i = 0; i < WAYS; i++) gaugeStep(g, Room, 0, 0); return g; };
  const places = [['small', 'room', measured('room', box(1.6, 2, 0.95))], ['hall', 'room', measured('room', box(6, 9, 2.2))], ['walls', 'yard', measured('yard', box(5, 7, 99))], ['field', 'field', null], ['room', 'room', null], ['yard', 'yard', null], ['square', 'yard', PLACES.square]];
  const count = (list) => list.reduce((o, id) => { o[id] = (o[id] || 0) + 1; return o; }, {}), is = (name, got, want) => check(name, same(got, want), [got, want]);
  // where a sound comes from: behind a real wall, behind me, above me, on a phone and with headphones
  // (nothing rattles on a bot until this is measured: it would be measured with it, and above 3 kHz it is the louder of the two)
  const still = (on) => page.evaluate((q) => { window.__audio.G.players.forEach((p) => { if (q && p.bot) { p.bot = false; p.wasBot = true; } else if (!q && p.wasBot) { p.bot = true; delete p.wasBot; } }); }, on);
  const put = async (o, id = 'shot_forge') => {
    await rig.quiet(); await sleep(350);
    return rig.rec(500, ([i, p]) => { const E = window.__audio.Sound.lab.engine(); E.turn[i] = []; const rnd = E.k.rnd; E.k.rnd = () => 0; window.__audio.Sound.play(i, p); E.k.rnd = rnd; }, [id, o]);
  };
  await still(true);
  await page.evaluate(() => { window.__wall = false; window.__audio.Sound.init({ mods: { Room: { ready: true, mapped: false, between: (ax, ay, az, bx, by, bz) => window.__wall && Math.min(az, bz) < -3 && Math.max(az, bz) > -3 } } }); });
  const clear = await put({ x: 0, y: 1.4, z: -8 }); await page.evaluate(() => { window.__wall = true; }); await sleep(200); await rig.run(0.3); const looks0 = (await st()).looks, walled = await put({ x: 0, y: 1.4, z: -8.2 }), looks1 = (await st()).looks;
  check('a shot behind a real wall is softer and dull', clear.peakL - walled.peakL > 5 && walled.centroid < clear.centroid * 0.7 && walled.airDb < clear.airDb - 12, [clear.airDb, walled.airDb, clear.peakL, walled.peakL, clear.centroid, walled.centroid]); note('forge 8 m away, clear / behind a wall', `peak ${clear.peakL} / ${walled.peakL} dBFS, centroid ${clear.centroid} / ${walled.centroid} Hz`);
  const many = await page.evaluate(async () => { const S = window.__audio.Sound, a = S.lab.state().looks; for (let i = 0; i < 20; i++) { S.play('step', { x: 3, y: 0.1, z: -6 - i * 0.02, key: 'w' + i }); } return S.lab.state().looks - a; });
  check('and the wall is not asked about for every sound of one place', looks1 - looks0 <= 1 && many <= 2, [looks1 - looks0, many]); await page.evaluate(() => { window.__wall = false; }); await rig.run(0.3);
  const front = await put({ x: 0, y: 1.6, z: -6 }), behind = await put({ x: 0, y: 1.6, z: 6 });
  check('phone: what is behind me is softer and duller than what is before me', front.peakL - behind.peakL > 1 && behind.centroid < front.centroid * 0.95 && behind.airDb < front.airDb - 5, [front.airDb, behind.airDb, front.peakL, behind.peakL, front.centroid, behind.centroid]);
  await page.evaluate(() => { const { G, bus } = window.__audio; G.cfg.ears = 'headphones'; bus.emit('cfg', { key: 'ears', value: 'headphones' }); }); check('headphones: chosen in the settings, at once', (await st()).ears === true, (await st()).ears);
  // the browser loads its table of ears first, and lets a sound through as it is until then: seconds on a busy machine
  const since = Date.now(); for (let i = 0; i < 12; i++) { const r = await put({ x: 6, y: 1.6, z: 0 }); if (r.peakR - r.peakL > 3) break; } note('headphones: the table of ears is there after', `${Date.now() - since} ms`);
  // how far the tone of two sounds is apart, dB, their loudness taken out: a head tells above from before it by notches high up
  const tone = (a, b) => { const d = a.shape.map((v, i) => v - b.shape[i]); return Math.round((Math.max(...d) - Math.min(...d)) * 10) / 10; };
  const h = { front: await put({ x: 0, y: 1.6, z: -6 }), behind: await put({ x: 0, y: 1.6, z: 6 }), right: await put({ x: 6, y: 1.6, z: 0 }), left: await put({ x: -6, y: 1.6, z: 0 }), up: await put({ x: 0, y: 6, z: -4 }) };
  note('headphones, forge 6 m away', Object.entries(h).map(([k, r]) => `${k} ${r.peakL}|${r.peakR} dBFS, above 3 kHz ${r.airDb}`).join(', ')); note('phone', `front ${front.peakL} dBFS, above 3 kHz ${front.airDb}, behind ${behind.peakL} dBFS, above 3 kHz ${behind.airDb}`); note('headphones, tone apart, dB', `front to behind ${tone(h.front, h.behind)}, front to above ${tone(h.front, h.up)}, behind to above ${tone(h.behind, h.up)}; loudness ${h.front.rmsL} ${h.behind.rmsL} ${h.up.rmsL}; bands front ${h.front.shape}, behind ${h.behind.shape}, above ${h.up.shape}`);
  check('headphones: left and right by both ears, neither ear silent', h.right.peakR - h.right.peakL > 3 && h.left.peakL - h.left.peakR > 3 && h.right.rmsR - h.right.rmsL > 1.5 && h.left.rmsL - h.left.rmsR > 1.5 && h.right.peakL > -40, [h.right, h.left]);
  check('headphones: as loud as the phone setting (within 4 dB)', Math.abs(Math.max(h.front.peakL, h.front.peakR) - front.peakL) < 4, [h.front.peakL, front.peakL]);
  check('headphones: front, behind and above are three different sounds', tone(h.front, h.behind) > 2 && tone(h.front, h.up) > 2 && tone(h.behind, h.up) > 2, [tone(h.front, h.behind), tone(h.front, h.up), tone(h.behind, h.up), h.front.shape, h.behind.shape, h.up.shape]);
  const mineNow = await rig.rec(400, () => window.__audio.bus.emit('shot', { by: 'me', w: 'forge', o: [0, 1.5, 0], d: [0, 0, -1], len: 40, pellet: 0, mine: true, hit: null })); check('headphones: my own weapon stays in the middle', Math.abs(mineNow.peakL - mineNow.peakR) < 1.5 && mineNow.peak > 0.2, mineNow);
  await page.evaluate(() => { const { G, bus } = window.__audio; G.cfg.ears = 'phone'; bus.emit('cfg', { key: 'ears', value: 'phone' }); });

  // how the place answers a shot of mine: near and hard walls loud and at once, a field faint and late
  const { answers } = await page.evaluate(async (list) => { const answers = {}; for (const [n, k, a] of list) answers[n] = await window.__audioLab.answers(k, a); return { answers }; }, places);
  note('the answer of the place to my shot', Object.entries(answers).map(([k, a]) => `${k} ${a.db} dB (first 50 ms ${a.early})`).join(', '));
  check('a small room answers loudest and at once, a hall less, a walled yard less again, a field least and late', answers.small.db > answers.hall.db && answers.hall.db > answers.walls.db && answers.walls.db > answers.field.db && answers.small.early > -4 && answers.small.early > answers.hall.early && answers.field.early < -8, answers);
  check('every answer is heard, and none covers the shot', Object.values(answers).every((a) => a.db < -5 && a.db > -24), answers);

  // a bot out of sight gives itself away before it shoots
  await still(false);
  const gear = async (x, z) => { const a = (await rig.by()).gear || 0; await page.evaluate(([X, Z]) => { const G = window.__audio.G, b = G.players.get('b1'); Object.assign(b, { x: X, z: Z, rx: X, rz: Z, speed: 0, alive: true }); }, [x, z]); await rig.run(9); return ((await rig.by()).gear || 0) - a; };
  const back = await gear(1, 7), ahead = await gear(0, -7); check('a bot that stands behind me is heard within some seconds, one before my eyes is not', back >= 1 && back <= 3 && ahead === 0, [back, ahead]);
  await page.evaluate(() => { const G = window.__audio.G, b = G.players.get('b1'); Object.assign(b, { x: 6, z: 0, rx: 6, rz: 0 }); });

  await page.evaluate(() => { window.__audio.G.profile = { own: {}, slots: ['pulse', 'scatter'] }; }); await rig.run(0.2);
  is('a weapon bought: the hands take it', await rig.delta(() => { const { G, bus } = window.__audio; G.profile.own['b:brute'] = true; bus.emit('econ', { why: 'buy', cash: 0 }); }, null, WEAPONS.brute.draw + 0.6), count(T.drawPlan('brute', WEAPONS.brute.draw).map((x) => x.id)));
  is('a weapon of mine taken in hand: drawn, with its own sounds; the second place is silent', [await rig.delta(() => { const { G, bus } = window.__audio; G.profile.slots = ['pulse', 'brute']; bus.emit('econ', { why: 'slot', cash: 0 }); }, null, 1.2), await rig.delta(() => { const { G, bus } = window.__audio; G.profile.slots = ['brute', 'pulse']; bus.emit('econ', { why: 'slot', cash: 0 }); }, null, WEAPONS.brute.draw + 0.4)], [{}, count(T.drawPlan('brute', WEAPONS.brute.draw).map((x) => x.id))]);
  await page.evaluate(() => { window.__audio.G.phase = 'lobby'; }); await rig.run(0.2);
  is('a friend comes into the lobby', await rig.delta(() => { window.__audio.G.players.set('f1', { id: 'f1', isMe: false, team: 1, bot: 0, alive: true, x: 0, z: 0, rx: 0, rz: 0, speed: 0, shield: 0 }); }), { friend_in: 1 }); await page.evaluate(() => { const G = window.__audio.G; G.players.delete('f1'); G.phase = 'play'; });
  await go('yard'); await rig.quiet(); await sleep(400); check('every source lets go of the graph when its sound is over', (await st()).alive === 0, (await st()).alive);
  check('no page errors and nothing in the console', rig.errors.length === 0 && rig.logs.length === 0, [rig.errors, rig.logs]);
  await page.close();
}

// ---------- sfx ----------
/** The real packs. T: takes.js, so that what is heard is compared with what was planned. */
async function sfx(browser, srv) {
  group = 'sfx';
  const T = await import('../../src/audio/takes.js'), { WEAPONS, WEAPON_IDS } = await import('../../src/core/const.js');
  const voice = require('fs').readFileSync(path.join(ROOT, 'assets/audio-pack.js'), 'utf8');
  const rig = await open(browser, srv, voice, null, true), { page, emit } = rig, st = () => rig.state();
  await page.waitForFunction(() => !!window.PT_SFX, null, { timeout: 15000 });
  const idle = await st();
  check('the pack is fetched before the first tap, and nothing is created or decoded yet', !idle.unlocked && idle.sfx === 0 && idle.waiting === 0, [idle.unlocked, idle.sfx]);
  await page.evaluate((guns) => {
    const { G, Sound } = window.__audio; Sound.music('none'); G.meId = 'me'; G.world = 'ar'; G.phase = 'play'; G.role = 'host'; G.set = { ...G.set, space: 'yard' };
    Object.assign(G.self, { x: 0, z: 0, yaw: 0, speed: 0, hp: 100, alive: true, shield: 0, blindUntil: 0, weapon: 'forge', slots: ['forge', 'spark', 'edge'] });
    G.self.ammo = Object.fromEntries(guns.map((w) => [w, 99]));
    G.players.clear(); G.players.set('me', { id: 'me', isMe: true, team: 1, bot: 0, alive: true, x: 0, z: 0, rx: 0, rz: 0, speed: 0, shield: 0 });
    G.players.set('b1', { id: 'b1', isMe: false, team: 2, bot: 2, alive: true, x: 6, z: 0, rx: 6, rz: 0, speed: 0, shield: 0 });
    // the first shot comes with the first tap
    document.addEventListener('click', () => { window.__t0 = performance.now(); Sound.unlock(); window.__audio.bus.emit('shot', { by: 'me', w: 'volt', o: [0, 1.5, 0], d: [0, 0, -1], len: 40, pellet: 0, mine: true, hit: null }); window.__first = Sound.lab.state(); }, { once: true });
  }, T.FIRING);
  await rig.tapTitle();
  const first = await page.evaluate(() => window.__first);
  check('a shot with the first tap is heard at once: the synth stands in for the take that is not decoded', first.stats.by.shot_volt === 1 && !first.stats.rec.shot_volt && first.sfx > 80, [first.stats.by, first.sfx]);
  const early = page.waitForFunction(() => { const b = window.__audio.Sound.lab.state().bank; return ['shot_forge', 'shot_spark'].every((id) => b[id] && b[id].rec) && performance.now() - window.__t0; }, null, { timeout: 60000, polling: 20 }).then((h) => h.jsonValue());
  const mine = await early; await page.waitForFunction(() => { const s = window.__audio.Sound.lab.state(); return s.baked && !s.decoding; }, null, { timeout: 100000 });
  const all = await page.evaluate(() => performance.now() - window.__t0), s = await st(), win = {}; new Function('window', SFX_PACK)(win); const P = win.PT_SFX, ids = Object.keys(P);
  note('decoded', `the weapons I carry after ${Math.round(mine)} ms, all ${ids.length} sounds and ${Object.keys(s.bank).length - ids.length} others after ${Math.round(all)} ms (software machine under load)`);
  check('every sound of the pack is decoded with all its takes', ids.every((id) => s.bank[id] && s.bank[id].rec && s.bank[id].n === P[id][2].length), ids.filter((id) => !s.bank[id] || s.bank[id].n !== P[id][2].length));
  const bytes = Object.values(s.bank).reduce((n, b) => n + b.bytes, 0), own = ids.reduce((n, id) => n + s.bank[id].bytes, 0);
  check('decoded sound memory under 25 MB, voice and baked synths included', bytes < 25e6, bytes); note('decoded memory', `${(bytes / 1e6).toFixed(1)} MB, of which the pack ${(own / 1e6).toFixed(1)}`);
  check('the text of the pack is let go once it is decoded', await page.evaluate(() => window.PT_SFX === null), '');
  const pk = await page.evaluate(() => window.__audioLab.bankPeaks()), off = ids.filter((id) => Math.max(...pk[id]) > P[id][0] + 1.5 || Math.max(...pk[id]) < P[id][0] - 2.5 || pk[id].some((v) => v < P[id][0] - 7));
  check('every sound plays at its design level (the start is found, the MP3 adds no peaks; softer takes are as loud to the ear)', off.length === 0, off.map((id) => [id, P[id][0], pk[id]]));
  const len = ids.filter((id) => s.bank[id].len < P[id][2][0][0] - 0.03); check('no take is cut short', len.length === 0, len);

  const shot = (w, extra) => ({ by: 'me', w, o: [0, 1.5, 0], d: [0, 0, -1], len: 40, pellet: 0, mine: true, hit: null, ...extra }), theirs = (w, d, extra) => shot(w, { by: 'b1', mine: false, o: [d, 1.5, 0], d: [1, 0, 0], ...extra });
  const count = (list) => list.reduce((o, id) => { o[id] = (o[id] || 0) + 1; return o; }, {}), is = (name, got, want) => check(name, same(got, want), [got, want]);
  const heard = await page.evaluate(() => { const r = window.__audio.Sound.lab.state().stats.rec; return Object.keys(r).length; });
  for (const w of T.FIRING) {
    const g = T.GUNS[w], want = { ['shot_' + w]: 1, [T.shedId(w, 'stone')]: 1 }; if (g.air) want['tail_' + g.cls] = 1; if (w === 'longshot' || w === 'skylark') want.bolt = 1; if (w === 'scatter') want.pump = 1;
    is(`shot (${w}): its own report, the yard answers${g.air ? '' : ' (not to a silenced one)'}, the case lands`, await emit('shot', shot(w), w === 'longshot' || w === 'skylark' ? 1.15 : 0.95), want);
  }
  check('recordings are what is played', (await st()).stats.rec.shot_monsoon === 1 && heard >= 0, '');
  check('no page errors and nothing in the console', rig.errors.length === 0 && rig.logs.length === 0, [rig.errors, rig.logs]);
  await page.close();
}

// ---------- hands ----------
/** Drawing, loading, the last round: every step of the hands, and its moment. */
async function hands(browser, srv) {
  group = 'hands';
  const T = await import('../../src/audio/takes.js'), { WEAPONS, WEAPON_IDS } = await import('../../src/core/const.js'), rig = await range(browser, srv, T), { page, emit } = rig;
  const count = (list) => list.reduce((o, id) => { o[id] = (o[id] || 0) + 1; return o; }, {});
  const shot = (w, extra) => ({ by: 'me', w, o: [0, 1.5, 0], d: [0, 0, -1], len: 40, pellet: 0, mine: true, hit: null, ...extra }), theirs = (w, d, extra) => shot(w, { by: 'b1', mine: false, o: [d, 1.5, 0], d: [1, 0, 0], ...extra });
  const is = (name, got, want) => check(name, same(got, want), [got, want]);
  for (const w of WEAPON_IDS) is(`draw (${w})`, await emit('swap', { by: 'me', w, draw: WEAPONS[w].draw, mine: true }, WEAPONS[w].draw + 0.1), count(T.drawPlan(w, WEAPONS[w].draw).map((x) => x.id)));
  for (const [w, left] of [['forge', 0], ['spark', 0], ['spark', 3], ['scatter', 0], ['monsoon', 0]]) {
    await page.evaluate(([w, n]) => { window.__audio.G.self.ammo[w] = n; }, [w, left]); const D = WEAPONS[w].reload;
    is(`reload (${w}, ${left} left): step by step`, await emit('reload', { by: 'me', w, dur: D, mine: true }, D + 0.1), count(T.reloadPlan(w, D, left).map((x) => x.id)));
  }
  await page.evaluate(() => { window.__audio.G.self.ammo.forge = 0; }); is('the last round: the action stays open, no other click with it', await emit('shot', shot('forge'), 0.95), { shot_forge: 1, tail_mid: 1, [T.shedId('forge', 'stone')]: 1, bolt_lock: 1 });
  await page.evaluate(() => { window.__audio.G.self.ammo.forge = 3; }); is('the rounds before it: the click that says so', await emit('shot', shot('forge'), 0.95), { shot_forge: 1, tail_mid: 1, [T.shedId('forge', 'stone')]: 1, dry: 1 });
  await page.evaluate(() => { window.__audio.G.self.ammo.forge = 99; });
  const D0 = WEAPONS.forge.reload, plan = T.reloadPlan('forge', D0, 3), took = await page.evaluate(async ([D, n]) => {      // when each step of the hands starts, on the clock of the sound card
    const { Sound, bus } = window.__audio, G = window.__audio.G, E = Sound.lab.engine(), seen = new Map();
    // as in the game: a long frame ago the sound was brought up to date, a new frame has begun (G.now), and in it the reload starts
    window.__manual = true; Sound.update(0.016, performance.now() / 1000); await new Promise((r) => setTimeout(r, 45)); G.now = performance.now() / 1000;
    const t0 = E.ac.currentTime; G.self.ammo.forge = 3; bus.emit('reload', { by: 'me', w: 'forge', dur: D, mine: true });
    const look = setInterval(() => { for (const q of E.strips) if (q.grp === 'hands' && q.t0 >= t0) seen.set(q.t0, 1); }, 4); await window.__audioLab.run(D + 0.1); clearInterval(look); window.__audio.G.self.ammo.forge = 99; return [...seen.keys()].sort((a, b) => a - b).map((t) => t - t0 + E.lag).slice(0, n);      // what the output is late by is taken off beforehand (E.lag), so it is added again
  }, [D0, plan.length]);
  const late = plan.map((x) => x.at).sort((a, b) => a - b).map((t, i) => Math.round((took[i] - t) * 1000)); note('reload (forge): each step against its moment in the picture, ms', late.join(' ') + `; the output is ${Math.round(await page.evaluate(() => (window.__audio.Sound.lab.engine().ac.outputLatency || 0) * 1000))} ms late, the lead for it ${Math.round(await page.evaluate(() => window.__audio.Sound.lab.engine().lag * 1000))} ms`);
  check('the steps of a reload sound within 20 ms of their moment', took.length === plan.length && late.every((v) => Math.abs(v) <= 20), late);
  const blows = await page.evaluate((H) => {              // the moments in each take that are within 9 dB of its loudest and rise out of what was before
    const bank = window.__audio.Sound.lab.engine().bank, out = {};
    for (const id of Object.keys(H)) out[id] = bank[id].map((e) => {
      const x = e.buf.getChannelData(0), sr = e.buf.sampleRate, hop = Math.round(sr / 1000), from = Math.round((e.head || 0) * sr), L = []; let lo = 0;
      for (let i = from; i + 4 * hop < x.length; i += hop) { let s = 0; for (let j = i; j < i + 4 * hop; j++) { lo += 0.04 * (x[j] - lo); const y = x[j] - lo; s += y * y; } L.push(10 * Math.log10(s / 4 / hop + 1e-12)); }
      const top = Math.max(...L), on = []; for (let i = 0; i < L.length; i++) { let low = Infinity; for (let j = Math.max(0, i - 6); j < i - 1; j++) low = Math.min(low, L[j]); if (L[i] > top - 9 && (i < 3 || L[i] - low > 6 || L[i] === top)) on.push(i); } return on; });
    return out;
  }, T.HIT);
  const off20 = Object.entries(T.HIT).flatMap(([id, h]) => blows[id].map((on, i) => [id + '.' + i, Math.round(Math.min(...on.map((m) => Math.abs(m - h * 1000))))])).filter((x) => x[1] > 20);
  check('in every take of the hands the metal meets within 20 ms of where the plan has it', off20.length === 0, off20);
  is('a swap in the middle of a reload stops the hands', await rig.delta(() => { const { bus } = window.__audio; bus.emit('reload', { by: 'me', w: 'forge', dur: 2.4, mine: true }); bus.emit('swap', { by: 'me', w: 'spark', draw: 0.38, mine: true }); }, null, 2), count(T.drawPlan('spark', 0.38).map((x) => x.id)));
  check('no page errors and nothing in the console', rig.errors.length === 0 && rig.logs.length === 0, [rig.errors, rig.logs]);
  await page.close();
}

// ---------- fight ----------
/** Others near and far, blasts, indoors, everybody at once; ten rounds of each weapon through the whole mixer. */
async function fight(browser, srv) {
  group = 'fight';
  const T = await import('../../src/audio/takes.js'), rig = await range(browser, srv, T), { page, emit, go } = rig, st = () => rig.state();
  const shot = (w, extra) => ({ by: 'me', w, o: [0, 1.5, 0], d: [0, 0, -1], len: 40, pellet: 0, mine: true, hit: null, ...extra }), theirs = (w, d, extra) => shot(w, { by: 'b1', mine: false, o: [d, 1.5, 0], d: [1, 0, 0], ...extra });
  const is = (name, got, want) => check(name, same(got, want), [got, want]);
  is('another player close by: the report and the yard', await emit('shot', theirs('forge', 8)), { shot_forge: 1, tail_mid: 1 });
  is('at 16 m the recording made further off joins in', await emit('shot', theirs('forge', 16)), { shot_forge: 1, mid_mid: 1, tail_mid: 1 });
  is('at 30 m only that one', await emit('shot', theirs('forge', 30)), { mid_mid: 1 });
  is('at 45 m the distant one with it', await emit('shot', theirs('forge', 45)), { mid_mid: 1, far_mid: 1 });
  is('at 70 m only that is left', await emit('shot', theirs('longshot', 70)), { far_heavy: 1 });
  is('a silenced one does not carry', await emit('shot', theirs('hush', 60)), { shot_hush: 1 });
  is('a round past my head: it whizzes and cracks', await emit('shot', theirs('forge', 8, { o: [8, 1.6, -0.5], d: [-1, 0, 0] })), { shot_forge: 1, tail_mid: 1, whiz: 1, snap: 1 });
  is('a slow one only whizzes', await emit('shot', theirs('spark', 8, { o: [8, 1.6, -0.5], d: [-1, 0, 0] })), { shot_spark: 1, tail_light: 1, whiz: 1 });
  is('a bot goes down: gear and weapon on the ground', await emit('kill', { by: 'x', to: 'b1', src: 'pulse', mine: false, me: false }), { fall: 1 });
  is('a grenade by hand: the pin, then the lever and the throw as the arm lets go; the host\'s word a moment later adds only the bounces',
    [await emit('prime', { op: 'pin', g: 'nade', mine: true }, 0.4), await emit('prime', { op: 'lever', g: 'nade', mine: true }, 0.05), await emit('prime', { op: 'throw', g: 'nade', mine: true }, 0.1),
      await emit('gadget', { by: 'me', g: 'nade', from: [0, 1.5, 0], to: [4, 0, -4], dur: 0.6, mine: true }, 1.3)], [{ pin: 1 }, { lever: 1 }, { throw: 1 }, { bounce: 3 }]);
  is('a grenade: thrown, it lands and skips', await emit('gadget', { by: 'me', g: 'nade', from: [0, 1.5, 0], to: [4, 0, -4], dur: 0.6, mine: true }, 1.3), { throw: 1, bounce: 3 });
  const near = await rig.delta(() => window.__audio.bus.emit('boom', { p: [1.5, 0, 1], r: 4, kind: 'nade', by: 'b1' }), null, 0.2), rings = (await st()).ring; await rig.run(2); const still = (await st()).ring;
  check('a blast two metres away leaves the ears ringing for a moment, then it is over', near.boom === 1 && rings && !still, [near, rings, still]);
  await rig.delta(() => window.__audio.bus.emit('boom', { p: [12, 0, 1], r: 4, kind: 'nade', by: 'b1' }), null, 0.2); check('one 12 m away does not', !(await st()).ring, '');

  await go('room'); check('the countdown moves the sound indoors', (await st()).place === 'room', (await st()).place);
  is('indoors: no open-air tail (the room answers), the case is dull', await emit('shot', shot('pulse'), 0.9), { shot_pulse: 1, case_floor: 1 });
  const steps = await rig.delta(() => { window.__audio.G.players.get('b1').speed = 4; }, null, 1.8); await page.evaluate(() => { window.__audio.G.players.get('b1').speed = 0; });
  check('indoors: boots on a floor', steps.step_in >= 2 && !steps.step, steps);
  await go('yard');

  const auto = await page.evaluate(async () => {
    const { Sound, bus, G } = window.__audio, A = { ...Sound.lab.state().stats.by }; let most = 0, tails = 0; const E = Sound.lab.engine(), t0 = performance.now(); let n = 0;
    const id = setInterval(() => { for (const w of ['monsoon']) bus.emit('shot', { by: 'me', w, o: [0, 1.5, 0], d: [0, 0, -1], len: 40, pellet: 0, mine: true, hit: null }); for (const [i, w] of ['cyclone', 'volt', 'forge', 'cadence', 'trident'].entries()) bus.emit('shot', { by: 'p' + i, w, o: [3 + 6 * i, 1.5, 4], d: [1, 0, 0], len: 40, pellet: 0, mine: false, hit: null });
      const now = E.ac.currentTime; let v = 0, tl = 0; for (const s of E.strips) if (s.t1 > now && !s.fading) { v++; if (s.grp === 'tail' || s.grp === 'tail@') tl++; } most = Math.max(most, v); tails = Math.max(tails, tl); n++; }, 75);
    await window.__audioLab.run(3); clearInterval(id); return { most, tails, n, sec: (performance.now() - t0) / 1000 };
  });
  check('full auto among five others: tails steal from each other, voices stay in their limits', auto.tails <= 3 && auto.most <= 24, auto); note('full auto, six weapons', `${auto.n} volleys, at most ${auto.most} voices, ${auto.tails} tails`);
  await rig.quiet();
  console.log('\nten rounds of each weapon through the whole mixer, offline (peak dBFS at the default volume, at full volume, rms at full):');
  const rows = {}; for (const w of T.FIRING) rows[w] = [await page.evaluate((x) => window.__audioLab.burst(x, false), w), await page.evaluate((x) => window.__audioLab.burst(x, true), w)];
  for (const w of T.FIRING) { const [a, b] = rows[w]; note(pad(w, 9), `${pad(a.peakDb, 6)} ${pad(b.peakDb, 6)} ${b.rmsDb}  in the soft clipper ${b.hotPct} %`); }
  check('ten rounds of any weapon peak under -1 dBFS, at full volume too', Object.values(rows).every((r) => r.every((x) => x.nan === 0 && x.peakDb < -1)), Object.entries(rows).map(([w, r]) => [w, r[0].peakDb, r[1].peakDb]));
  check('and hardly touch the soft clipper (under 2 % of the samples)', Object.values(rows).every((r) => r[1].hotPct < 2), Object.entries(rows).map(([w, r]) => [w, r[1].hotPct]));
  const fight = [await page.evaluate(() => window.__audioLab.packFight(false)), await page.evaluate(() => window.__audioLab.packFight(true))];
  check('six weapons and a grenade at once stay under -1 dBFS', fight.every((f) => f.nan === 0 && f.peakDb < -1), fight); note('six weapons and a grenade', fight.map((f) => `peak ${f.peakDb}, rms ${f.rmsDb}, clipper ${f.hotPct} %`).join(' | '));
  check('no page errors and nothing in the console', rig.errors.length === 0 && rig.logs.length === 0, [rig.errors, rig.logs]);
  await page.close();
}

// ---------- platform ----------
/** Fresh pages with parts of WebAudio taken away or broken before any game code runs. */
/** A real person in the real world (SPEC 13.21). The client says where he is (`sure` on his shot); what has no such word asks whereis.js. */
async function friend(browser, srv) {
  group = 'friend';
  const T = await import('../../src/audio/takes.js'), rig = await range(browser, srv, T), { page } = rig, ms = (fn, arg, t = 500) => rig.rec(t, fn, arg);
  await page.evaluate(() => { const { G, Sound } = window.__audio; G.players.clear(); G.meId = 'me'; G.players.set('me', { id: 'me', isMe: true, bot: 0, alive: true, x: 0, z: 0, rx: 0, rz: 0, speed: 0, shield: 0 });
    G.players.set('f', { id: 'f', bot: 0, isMe: false, alive: true, team: 2, w: 'pulse', x: 9, z: 0, rx: 9, rz: 0, ryaw: 0, acc: null, speed: 0, shield: 0 }); G.world = 'ar'; Object.assign(G.pose, { ok: true, yaw: 0, heading: 0, fix: null, box: null, found: null, others: [], seen: false, vision: 'on' }); Object.assign(G.self, { x: 0, z: 0, yaw: 0, alive: true });
    window.__theirs = (o) => { const E = Sound.lab.engine(); E.turn = {}; const rnd = E.k.rnd; E.k.rnd = () => 0; window.__audio.bus.emit('shot', { by: 'f', w: 'forge', o: [0, 1.2, -3], d: [0, 0, 1], len: 40, pellet: 0, mine: false, hit: { kind: 'player', id: 'me', zone: 'body', p: [0, 1, 0] }, ...o }); E.k.rnd = rnd; }; });
  const put = async (o, t) => { await rig.quiet(); await sleep(350); return ms((x) => window.__theirs(x), o, t); };
  const pans = () => page.evaluate(() => { const E = window.__audio.Sound.lab.engine(), t = E.ac.currentTime; return E.strips.filter((q) => q.t1 > t && !q.fading && !q.ui).map((q) => Math.round(q.pan.pan.value * 100) / 100); });
  // side: within 5 degrees of where the picture has him
  for (const yaw of [-60, -20, 0, 35, 90]) { await rig.quiet(); const a = yaw * Math.PI / 180; await page.evaluate((o) => window.__theirs({ o, sure: 2 }), [Math.sin(a) * 10, 1.2, -Math.cos(a) * 10]); await sleep(40); const p = (await pans())[0], got = Math.asin(Math.max(-1, Math.min(1, p / 0.95))) * 180 / Math.PI; check(`his gun is heard ${yaw} degrees off, where the camera has him`, Math.abs(got - yaw) < 5, [p, got]); }
  const lost = await put({ sure: 0, o: [9, 1.2, 0] }), right = await put({ sure: 1, o: [9, 1.2, 0] }); check('nobody knows where he is: from the middle, and as far off as people stand here', Math.abs(lost.peakL - lost.peakR) < 0.5 && lost.peak > 0.02 && right.peakR - right.peakL > 3, [lost.peakL, lost.peakR, right.peakL, right.peakR]);
  // near by his own phone is heard too
  const at = (d, o) => put({ o: [0, 1.2, -d], ...o }), rows = {}; for (const d of [3, 20]) { rows[d] = { bot: await at(d), seen: await at(d, { sure: 2 }), told: await at(d, { sure: 1 }) }; note(`his shot ${d} m away, dBFS: peak | first 10 ms`, Object.entries(rows[d]).map(([k, r]) => `${k} ${r.peakL} | ${r.first10}`).join(', ')); }
  check('three metres away and in the picture: about 6 dB softer, and without the first crack', rows[3].bot.peakL - rows[3].seen.peakL > 4.5 && rows[3].bot.peakL - rows[3].seen.peakL < 10 && rows[3].bot.first10 - rows[3].seen.first10 > 10, rows[3]);
  check('not seen, or twenty metres away: as loud as ever', Math.abs(rows[3].bot.peakL - rows[3].told.peakL) < 1 && Math.abs(rows[20].bot.peakL - rows[20].seen.peakL) < 1, [rows[3].told.peakL, rows[20]]);
  await page.evaluate(() => { const { G, bus } = window.__audio; G.cfg.ears = 'headphones'; bus.emit('cfg', { key: 'ears', value: 'headphones' }); }); await at(3); await at(3);
  const inEar = { bot: await at(3), seen: await at(3, { sure: 2 }) }; check('with headphones his own phone is not heard: as loud as ever', Math.abs(inEar.bot.peakL - inEar.seen.peakL) < 1.5, [inEar.bot.peakL, inEar.seen.peakL]); await page.evaluate(() => { const { G, bus } = window.__audio; G.cfg.ears = 'phone'; bus.emit('cfg', { key: 'ears', value: 'phone' }); });
  // the line has used up the time the sound takes
  const wait = async (ping, sure) => { await rig.quiet(); return page.evaluate(([p, q]) => { const { G, Sound } = window.__audio; G.net.ping = p; G.now = performance.now() / 1000; const a = Sound.lab.state().started; window.__theirs({ o: [0, 1.2, -20], sure: q }); G.net.ping = 0; return Sound.lab.state().started - a; }, [ping, sure]); };
  check('twenty metres: a sound is late like the real one, and not later than that when the line was slow', await wait(0, 2) === 0 && await wait(90, 2) > 0 && await wait(90, undefined) === 0); await rig.run(0.4);
  const is = async (name, got, want) => { const g = await got; check(name, same(g, want), [g, want]); }, miss = (o) => rig.delta((x) => window.__theirs({ hit: null, ...x }), o), by = (o, ...ids) => miss(o).then((d) => ids.map((k) => d[k] || 0));
  const past = (o, ...ids) => rig.delta((x) => window.__audio.bus.emit('near', { by: 'f', w: 'pulse', x: 0.6, z: 0, d: [0, 0, 1], miss: 0.6, far: 9, ...x }), o).then((d) => ids.map((k) => d[k] || 0));
  await is('a round that his camera saw pass me: it whistles and cracks', past({}, 'whiz', 'snap'), [1, 1]); await is('... also when nobody knows where he is', past({ x: null, z: null, d: null }, 'whiz', 'snap'), [1, 1]);
  await is('nobody says so, and his place is worked out only: no whistle from sums', by({ sure: 1, o: [0.3, 1.5, -9] }, 'whiz', 'snap'), [0, 0]);
  await is('nobody says so, and my camera has him: by where he stands', by({ sure: 2, o: [0.3, 1.5, -9] }, 'whiz', 'snap'), [1, 1]); await page.evaluate(() => { window.__audio.G.players.get('f')._told = true; }); await is('... not once his phone has told of one: then it is its word alone', by({ sure: 2, o: [0.3, 1.5, -9] }, 'whiz', 'snap'), [0, 0]);
  const sides = []; for (const s of [1, -1, null]) { await rig.quiet(); await page.evaluate((k) => window.__audio.bus.emit('near', { by: 'f', w: 'pulse', x: k && -k, z: 0, d: [0, 0, 1], miss: 1, far: 9 }), s); await sleep(30); sides.push(await page.evaluate(() => { const E = window.__audio.Sound.lab.engine(), q = E.strips.find((v) => v.grp === 'whiz' && v.t1 > E.ac.currentTime); return q ? Math.round(q.pan.pan.value * 100) / 100 : null; })); }
  check('it passes on my left, on my right, and in the middle when nobody knows where he is', sides[0] < -0.4 && sides[1] > 0.4 && Math.abs(sides[2] || 0) < 0.05, sides);
  await is('a friend goes down: no gear falls, no weapon lands', rig.delta(() => window.__audio.bus.emit('kill', { by: 'me', to: 'f', src: 'pulse', mine: true, me: false })), { tagged: 1 });
  await rig.quiet(); await sleep(300); const back = await ms(() => window.__audio.bus.emit('spawn', { id: 'f', x: 9, z: 0, yaw: 0, me: false })); check('he comes back in and nobody knows where: from the middle', Math.abs(back.peakL - back.peakR) < 0.5 && back.peak > 0.005, [back.peakL, back.peakR]);
  // I am hit: what the hand does not feel, the ear does
  const hurt = (amt, o) => rig.delta((e) => window.__audio.bus.emit('damage', { to: 'me', by: 'b1', src: 'pulse', hp: 60, absorbed: 0, me: true, fromYaw: 90, ...e }), { amt, ...o }), buzz = (on) => page.evaluate((v) => { if (v) delete navigator.vibrate; else Object.defineProperty(navigator, 'vibrate', { value: undefined, configurable: true }); }, on);
  const loud = async () => { await rig.quiet(); await sleep(400); return ms(() => window.__audio.bus.emit('damage', { to: 'me', by: 'b1', src: 'pulse', amt: 34, hp: 60, absorbed: 0, me: true, fromYaw: null })); };
  await is('a hit on a phone that buzzes', hurt(34), { hurt: 1 }); const felt = await loud(); await buzz(false); await sleep(400); await is('... on one that cannot: twice, and the second one low', hurt(34), { hurt: 2 }); const heard = await loud();
  await sleep(400); await is('... not when the shield took all of it', hurt(0, { absorbed: 20, hp: 100 }), { hurt: 1 }); note('a hit, dBFS: between 90 and 200 Hz | peak', `buzzes ${felt.low} | ${felt.peakL}, cannot ${heard.low} | ${heard.peakL}`);
  check('at least 4 dB more of it between 90 and 200 Hz, and nothing clips', heard.low - felt.low >= 4 && heard.peak < 0.9, [felt.low, heard.low, heard.peak]); await buzz(true);
  check('no page errors', rig.errors.length === 0, rig.errors); await page.close();
}
async function platform(browser, srv) {
  group = 'platform';
  const poke = () => {
    const { Sound: S, bus } = window.__audio;
    S.unlock(); S.play('hit'); S.play('boom', { x: 3, z: 1 }); S.say('first'); S.music('match');
    bus.emit('shot', { by: 'me', w: 'pulse', mine: true, o: [0, 1.5, 0], d: [0, 0, -1], len: 30, hit: null }); bus.emit('phase', { from: 'home', to: 'play' });
    bus.emit('cfg', { key: 'vol', value: 0.5 }); bus.emit('blind', { id: 'me', dur: 2, me: true }); bus.emit('result', { result: null });
    S.update(0.016, 5); S.update(0.016, 5.5);
    return { st: S.lab.state(), made: window.__made };
  };
  let rig = await open(browser, srv, null, () => { delete window.AudioContext; delete window.webkitAudioContext; });
  await rig.tapTitle();
  const none = await rig.page.evaluate(poke);
  check('no AudioContext in the browser: every call and bus event is a quiet no-op', !none.st.unlocked && none.st.state === 'none' && none.st.started === 0 && rig.errors.length === 0 && rig.logs.length === 0, [none.st.state, rig.errors, rig.logs]);
  await rig.page.close();

  // A device that cannot give a context (each attempt constructs twice: with and without options). `__ok` = it recovers.
  const broken = () => { const AC = window.AudioContext; window.__made = 0; window.AudioContext = function (o) { if (++window.__made > (window.__ok || 1e9)) return new AC(o); throw new Error('no audio device'); }; delete window.webkitAudioContext; };
  const made = async (r, waitMs) => { await sleep(waitMs); await r.tapTitle(); return r.page.evaluate(() => window.__made); };
  rig = await open(browser, srv, null, broken);
  await rig.tapTitle(); await rig.tapTitle();
  const dead = await rig.page.evaluate(poke), tries = [dead.made, await made(rig, 3100), await made(rig, 3100), await made(rig, 3100)];
  check('an AudioContext that cannot be created: silence without errors', !dead.st.unlocked && dead.st.started === 0 && rig.errors.length === 0 && rig.logs.every((l) => NOT_FOUND.test(l)), [rig.errors, rig.logs]);
  check('it is tried again on gestures 3 s apart, three times in all, then left alone', same(tries, [2, 4, 6, 6]) && !(await rig.state()).unlocked, tries);
  await rig.page.close();
  rig = await open(browser, srv, null, broken);
  await rig.page.evaluate(() => { window.__ok = 2; window.__audio.Sound.music('none'); });
  await rig.tapTitle();
  const lost = await rig.state(), back = [await made(rig, 3100), (await rig.state()).unlocked];
  await sleep(400);
  const heard = await rig.rec(400, () => window.__audio.Sound.play('beep'));
  check('a device that comes back is picked up by the next try', !lost.unlocked && same(back, [3, true]) && (await rig.state()).state === 'running' && heard.peak > 0.2 && rig.errors.length === 0, [lost.unlocked, back, heard.peak, rig.errors]);
  await rig.page.close();

  // A phone call: the context stops without the page being hidden. `__held`: resume() is refused as long as the call lasts.
  rig = await open(browser, srv, null, () => {
    const real = AudioContext.prototype.resume; window.__resumes = 0;
    AudioContext.prototype.resume = function () { window.__resumes++; return window.__held || this.__lost ? Promise.reject(new DOMException('interrupted', 'InvalidStateError')) : real.call(this); };
    Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto', addEventListener() {} }, configurable: true });
  });
  await rig.page.evaluate(() => { window.__audio.G.world = 'ar'; window.__audio.Sound.music('none'); });
  await rig.tapTitle(); await rig.page.waitForFunction(() => window.__audio.Sound.lab.state().baked, null, { timeout: 30000 });
  await rig.run(0.2);
  await rig.page.evaluate(async () => { window.__held = true; navigator.audioSession.type = 'auto'; window.__resumes = 0; await window.__audio.Sound.lab.engine().ac.suspend(); });
  await rig.run(2.5);
  const call = await rig.state(), asked = await rig.page.evaluate(() => window.__resumes);
  await rig.page.evaluate(() => { window.__held = false; }); await rig.run(1.3);
  const over = await rig.state(), type = await rig.page.evaluate(() => navigator.audioSession.type), again = await rig.rec(400, () => window.__audio.Sound.play('beep'));
  check('a call stops the sound: it is asked for again about once a second, not every frame', call.state === 'suspended' && asked >= 2 && asked <= 4, [call.state, asked]);
  check('the call ends: sound is back without a tap, still in the "playback" session', over.state === 'running' && over.rebuilt === 0 && again.peak > 0.2 && type === 'playback', [over.state, again.peak, type]);
  await rig.page.evaluate(async () => { const ac = window.__audio.Sound.lab.engine().ac; ac.__lost = true; await ac.suspend(); });
  await rig.run(1.4); const steps = [];
  for (let i = 0; i < 4; i++) { await rig.tapTitle(); await rig.run(0.5); const q = await rig.state(); steps.push([q.rebuilt, q.state]); }
  await sleep(400);
  const fresh = await rig.state(), sound = await rig.rec(500, () => window.__audio.Sound.play('shot_monsoon'));
  check('a context that never comes back is replaced on the third tap, with the whole bank at once', same(steps.map((q) => q[0]), [0, 0, 1, 1]) && fresh.state === 'running' && fresh.baked && Object.keys(fresh.bank).length > 50 && sound.peak > 0.2, [steps, fresh.baked, Object.keys(fresh.bank).length, sound.peak]);
  await rig.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => false }); window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })); }); await sleep(200);
  const away = await rig.state(); await rig.page.evaluate(() => window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }))); await sleep(300);
  check('kept in the back-forward cache: silent while away, running on return', away.hidden && away.state === 'suspended' && (await rig.state()).state === 'running', [away.hidden, away.state]);
  check('no page errors around the interruptions', rig.errors.length === 0 && rig.logs.filter((l) => !NOT_FOUND.test(l)).length === 0, [rig.errors, rig.logs]);
  await rig.page.close();

  // headphones chosen last week: on from the first sound of this visit, and still on when the context had to be built anew
  rig = await open(browser, srv, null, () => { const real = AudioContext.prototype.resume; AudioContext.prototype.resume = function () { return this.__lost ? Promise.reject(new DOMException('interrupted', 'InvalidStateError')) : real.call(this); }; });
  await rig.page.evaluate(() => { window.__audio.G.cfg.ears = 'headphones'; window.__audio.Sound.music('none'); });
  await rig.tapTitle(); await rig.run(0.4);
  const worn = (await rig.state()).ears;
  await rig.page.evaluate(async () => { const ac = window.__audio.Sound.lab.engine().ac; ac.__lost = true; await ac.suspend(); });
  await rig.run(1.4); for (let i = 0; i < 3; i++) { await rig.tapTitle(); await rig.run(0.5); }
  const anew = await rig.state();
  check('headphones saved in the settings count from the first sound on, and in a context built anew', worn === true && anew.rebuilt === 1 && anew.ears === true, [worn, anew.rebuilt, anew.ears]);
  await rig.page.close();

}

/** Browsers that have only some of it. */
async function old(browser, srv) {
  group = 'old';
  let rig = await open(browser, srv, PACK, () => {            // an old WebKit: prefixed names, callback-only decoding, no panner; plus the iOS audio session
    const decode = BaseAudioContext.prototype.decodeAudioData;
    BaseAudioContext.prototype.decodeAudioData = function (data, ok, fail) { decode.call(this, data, ok, fail).catch(() => {}); };
    delete BaseAudioContext.prototype.createStereoPanner;
    window.webkitAudioContext = window.AudioContext; delete window.AudioContext;
    window.webkitOfflineAudioContext = window.OfflineAudioContext; delete window.OfflineAudioContext;
    Object.defineProperty(navigator, 'audioSession', { value: { type: 'auto' }, configurable: true });
  });
  await rig.page.evaluate(() => { window.__audio.G.world = 'ar'; window.__audio.Sound.music('none'); });
  await rig.tapTitle();
  await rig.page.waitForFunction(() => { const s = window.__audio.Sound.lab.state(); return s.baked && !s.decoding; }, null, { timeout: 30000 });
  const was = await rig.state(), session = await rig.page.evaluate(() => navigator.audioSession.type);
  const mid = await rig.rec(500, () => window.__audio.Sound.play('beep')), side = await rig.rec(500, () => window.__audio.Sound.play('beep', { x: 8, z: 0, key: 'side' }));
  check('prefixed webkitAudioContext / webkitOfflineAudioContext: unlocked, running, bank baked', was.unlocked && was.state === 'running' && was.baked && Object.keys(was.bank).length >= 34, [was.state, was.baked]);
  check('callback-only decodeAudioData: the takes are decoded (WAV and MP3)', was.bank.hit && was.bank.hit.rec && was.bank.vo_triple && was.bank.vo_triple.rec && was.bank.mus_match && was.bank.mus_match.rec && !was.bank.broken, Object.keys(was.bank).filter((id) => was.bank[id].rec));
  check('navigator.audioSession is switched to "playback" (iOS: sound with the silent switch on)', session === 'playback', session);
  check('no StereoPanner: sounds play centred at their normal level, distance still applies', Math.abs(rel(mid.peak, 0.297)) < 0.6 && Math.abs(mid.peakL - mid.peakR) < 0.1 && Math.abs(side.peakL - side.peakR) < 0.1 && mid.peakL - side.peakL > 3, [mid.peak, mid.peakL, mid.peakR, side.peakL, side.peakR]);
  check('no page errors on the old-WebKit page', rig.errors.length === 0 && rig.logs.filter((l) => !/decod|EncodingError/i.test(l) && !NOT_FOUND.test(l)).length === 0, [rig.errors, rig.logs]);
  await rig.page.close();

  rig = await open(browser, srv, null);
  await rig.page.evaluate(() => {
    delete window.OfflineAudioContext; delete window.webkitOfflineAudioContext; window.__audio.G.world = 'ar'; window.__audio.Sound.music('none');
    Object.defineProperty(navigator, 'audioSession', { value: Object.defineProperty({}, 'type', { set() { throw new Error('denied'); } }), configurable: true });
  });
  await rig.tapTitle(); await sleep(1500);
  const raw = await rig.rec(600, () => window.__audio.Sound.play('shot_pulse')), rawSt = await rig.state();
  check('no OfflineAudioContext and a refused audio session: no bake, the live synth plays at the designed level', rawSt.unlocked && !rawSt.baked && Object.keys(rawSt.bank).length === 0 && Math.abs(rel(raw.peak, 0.4614)) < 1.5 && rig.errors.length === 0, [rawSt.baked, raw.peak, rig.errors]);
  console.log('\ndegraded platforms:');
  note('old WebKit page (prefixed, callback decode, no panner)', `beep centred ${mid.peak} (L|R ${mid.peakL}|${mid.peakR} dBFS), 8 m east ${side.peakL}|${side.peakR} dBFS; recorded takes ${Object.keys(was.bank).filter((id) => was.bank[id].rec).length}`);
  note('no OfflineAudioContext', `baked ${rawSt.baked}, shot_pulse from the live synth peaks at ${raw.peak}`);
  await rig.page.close();
}

// ---------- gesture ----------
/** Runs in the page before anything else. No page.evaluate may happen before the tap: an evaluate counts as a gesture. */
function armGesture() {
  const wait = setInterval(() => {
    if (!window.__ready || !window.__audio) return;
    clearInterval(wait);
    const S = window.__audio.Sound, ev = window.__ev = [], veil = document.createElement('div');
    const snap = (name) => { const st = S.lab.state(), E = S.lab.engine(); ev.push({ name, state: st.state, started: st.started, t: E ? E.ac.currentTime : -1, active: navigator.userActivation.isActive }); };
    veil.style.cssText = 'position:fixed;inset:0;z-index:99999'; document.body.appendChild(veil);        // the tap must not reach a tile
    S.play('beep'); S.update(0.016, 1); snap('load');
    window.addEventListener('pointerdown', () => { S.unlock(); S.play('ui_tap'); }, { passive: true });   // what main.js does, and a HUD button
    for (const n of ['pointerdown', 'pointerup', 'click']) window.addEventListener(n, () => snap(n), { passive: true });
    document.addEventListener('click', () => { window.__audioLab.recStart(); S.play('beep', { key: 'tap' }); setTimeout(() => snap('later'), 500); }, { once: true });
    console.info('audio-gesture-armed');
  }, 50);
}
async function gesture(srv) {
  group = 'gesture';
  const browser = await chromium.launch({ args: ['--autoplay-policy=document-user-activation-required'] });
  try {
    const { page, errors } = await newPage(browser, { w: 844, h: 390, touch: true });
    for (const f of ['audio', 'sfx']) await page.route(`**/${f}-pack.js`, (r) => r.fulfill({ status: 404, body: 'not found' }));
    const armed = new Promise((ok, fail) => { page.on('console', (m) => { if (m.text() === 'audio-gesture-armed') ok(); }); setTimeout(() => fail(new Error('the sound lab did not load')), 60000); });
    await page.addInitScript(armGesture);
    await page.goto(`${srv.url}/.tmp/audio.html`);
    await armed;
    await page.touchscreen.tap(422, 195);
    await sleep(1000);
    const ev = await page.evaluate(() => window.__ev), out = await page.evaluate(() => window.__audioLab.recStop());
    const at = (name) => ev.find((e) => e.name === name) || {};
    const load = at('load'), down = at('pointerdown'), up = at('pointerup'), click = at('click'), later = at('later');
    console.log('\nphone unlock under the enforced autoplay policy (touch emulation, 844 x 390):');
    for (const e of ev) note(pad(e.name, 12), `gesture ${pad(e.active, 6)} context ${pad(e.state, 10)} sounds scheduled ${e.started}  context time ${e.t < 0 ? '-' : e.t.toFixed(3) + ' s'}`);
    note('output after the tap', `peak ${out.peak}, first sound ${out.onsetMs} ms into the recording`);
    check('before any gesture nothing is created and play() is a no-op', load.state === 'none' && load.started === 0 && load.active === false, load);
    check('finger down is not a gesture yet: the context from that unlock() waits, the tap sound is scheduled on it', down.active === false && down.state === 'suspended' && down.started === 1 && down.t === 0, down);
    check('finger up is the gesture: Sound resumes the context from its own listener', up.active === true && up.started === 1, up);
    check('the click handler can play at once', click.started === 2, click);
    check('the context started with that tap and kept running (0.5 s later its clock reads about 0.5 s)', later.state === 'running' && later.t > 0.35 && later.t < 0.62, later);
    check('both sounds of the first tap are heard', out.peak > 0.15 && out.onsetMs >= 0 && out.onsetMs < 200 && out.nan === 0, out);
    check('no page errors', errors.length === 0, errors);
  } finally { await browser.close(); }
}

(async () => {
  await buildPage('demo/audio.demo.js', path.join(ROOT, '.tmp', 'audio.html'));
  const srv = await startServer(0), browser = await launch();
  let rig = null, mixOut = null;
  try {
    rig = await open(browser, srv, null);
    if (wanted('measure')) await measure(rig);
    if (wanted('mix')) mixOut = await mix(rig);
    if (wanted('music')) await music(rig);
    if (wanted('live')) await live(rig, mixOut);
    if (wanted('events')) await events(rig);
    group = 'page';
    const st = await rig.state();
    if (st.unlocked) check('missing audio-pack.js and sfx-pack.js: one 404 each in the console, nothing else', rig.logs.length === 2 && rig.logs.every((l) => NOT_FOUND.test(l)), rig.logs);
    else check('no console errors', rig.logs.every((l) => NOT_FOUND.test(l)), rig.logs);
    check('no page errors', rig.errors.length === 0, rig.errors);
    if (wanted('pack')) await pack(browser, srv);
    if (wanted('sfx')) await sfx(browser, srv);
    if (wanted('hands')) await hands(browser, srv);
    if (wanted('fight')) await fight(browser, srv);
    if (wanted('where')) await where(browser, srv);
    if (wanted('friend')) await friend(browser, srv);
    if (wanted('platform')) await platform(browser, srv);
    if (wanted('old')) await old(browser, srv);
    if (wanted('gesture')) await gesture(srv);
  } catch (e) { group = 'run'; check('test run completed', false, String(e && e.stack || e)); }
  await browser.close(); await srv.close();
  const failed = results.filter((r) => !r.ok), groups = [...new Set(results.map((r) => r.group))];
  console.log('');
  for (const g of groups) { const rs = results.filter((r) => r.group === g); console.log(`${pad(g, 8)} ${rs.filter((r) => r.ok).length}/${rs.length}`); }
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exit(failed.length ? 1 : 0);
})();
