// The kit for play with real friends: photos, films and numbers of the built game with photographed people in the camera picture.
//   PT_PANOS=<folder> PT_PEOPLE=<folder> PT_FINDER=<folder> node tools/irlset.cjs <tag> [--dir <tree with dist>] [--only day8,room3] [--tier high|phone|low]
//        [--moments all | hit,out0 | 0] [--films all | walk,wall | 0] [--measure 60,120,250,real] [--look 120 | 60 | 250 | real] [--truth 1] [--hud 0] [--role host|guest]
//        [--gps 2.5] [--compass 0] [--friendcompass 6] [--acc 5] [--line 40] [--cost 120] [--still 1] [--sheets 1] [--list 1]
// -> shots/irl/<tag>-<tier>[-truth][-bare]-<scene>[-<moment>].png      844x390, two dots a pixel
//    film/<tag>-<tier>[-truth]-<film>/f000.jpg ... and log.json         30 pictures a second, 844 wide; the log has one line for each of the 60 steps a second
//    shots/irl/<tag>-<tier>[-truth]-numbers.json                        where everything was drawn, what a frame costs, and what the films' logs say (tools/irlfilms.cjs <log.json> reads one again)
//    --sheets 1: shots/irl/<tag>-sheet-<tier>.jpg (the scenes, then the moments of four of them; -more: moments of other scenes), <tag>-sheet-way-<role>.jpg and <tag>-film-<film>.jpg, the contact sheets of everything that is there under this tag
// The way in, screen by screen: tools/irlway.cjs. The films and what is measured in them: tools/irlfilms.cjs. The people in the picture: tools/irlfolk.cjs.
// --moments all: day8, room3, night8 and day15; with --only every scene that is named. --measure: the films' walks at these lengths of a look, logs only, nothing drawn.
//
// WHAT IS REAL. The game is the built one, untouched. Two (or three) of its pages play one match: mine, and a page for every friend, which joins by code, sends
// its poses, shoots, is hit, goes out and comes back as a phone does. My camera picture is a true all-round photograph cut out as a phone's lens sees it, with photographs
// of whole people standing in it on the ground, at a true place in metres (feet on the floor `eye` metres under the lens, as tall as 1.75 m is at that distance). The
// finder is the game's own (src/client/vision.js with the detector's own files); it looks at that picture.
// WHAT IS PRETENDED. The time (one clock for all pages, 60 steps a second), chance (the same numbers at every run), the phone's sensors, GPS and compass with the errors
// asked for, how long a look of the finder takes (--look ms; 'real' = what this machine took), the line between the phones (--line ms, nothing is lost), and the
// friend's own camera: their page is told where I am, for their picture is of no interest here. --truth 1 tells my page too, so what is still off is drawing and not finding.
//
// PT_PANOS holds the all-round pictures (names: PLACES below, CC0 from polyhaven.com), PT_PEOPLE the cut-out people (<name>.png with clear ground, and people.json with
// { w, h, top, foot, x, hip } in dots), PT_FINDER the detector's files ({lib: .../package, model}: lib/ and model.tflite); without PT_FINDER they come from the net.
// None of it is part of the game, and none of it is ever committed.
const path = require('path'), fs = require('fs');
const ROOT = path.join(__dirname, '..'), argv = process.argv.slice(2), opt = (k, d) => { const i = argv.indexOf('--' + k); return i >= 0 ? argv[i + 1] : d; }, flag = (k) => opt(k, '0') === '1';
const TAG = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'irl', TIER = opt('tier', 'high'), DIR = path.resolve(opt('dir', ROOT)), OUT = path.join(ROOT, 'shots', 'irl'), FILM = path.join(ROOT, 'film');
const TRUTH = flag('truth'), HUD = opt('hud', '1') !== '0', LOOK = opt('look', '120') === 'real' ? 'real' : +opt('look', '120'), ROLE = opt('role', 'host'), LINE = +opt('line', '40');
const ERR = { gps: +opt('gps', '2.5'), acc: +opt('acc', '5'), compass: +opt('compass', '0'), friend: +opt('friendcompass', '6') };
const LAT = 24.86, LON = 67.01, FPS = 30, STEP = 1000 / 60;

/** The places. pano: file; eye: metres from the lens to the ground; light, grain, expo: how dark and noisy the camera has it and how long its shutter is open (s);
 *  gain: how the light of the place falls on the people (red, green, blue); shade: how dark it is under their feet; sun: degrees from north and degrees high; */
const PLACES = {
  garden: { pano: 'studio_garden', eye: 1.5, grain: 2, expo: 0.004, gain: [1.5, 1.42, 1.25], shade: 0.5, sun: [35.5, 43.8], sunShade: 0.55 },
  park: { pano: 'abandoned_parking', eye: 1.5, grain: 2, expo: 0.004, gain: [1.05, 1.05, 1.05], shade: 0.5 },
  field: { pano: 'zwartkops_start_afternoon', eye: 1.5, grain: 1.5, expo: 0.002, gain: [1.5, 1.42, 1.3], shade: 0.5, sun: [36, 53], sunShade: 0.62 },
  reading: { pano: 'reading_room', eye: 1.5, grain: 4, expo: 0.012, gain: [0.95, 0.92, 0.86], shade: 0.5 },
  bar: { pano: 'warm_bar', eye: 1.5, light: 0.62, grain: 7, expo: 0.03, gain: [2.1, 1.15, 0.3], shade: 0.6 },
  street: { pano: 'cobblestone_street_night', eye: 1.5, light: 0.4, grain: 9, expo: 0.033, gain: [0.75, 0.6, 0.42], shade: 0.5 },
  stage: { pano: 'summer_stage_02', eye: 1.5, grain: 2, expo: 0.003, gain: [1.1, 1.08, 1.02], shade: 0.5 },
};
/** The scenes. at: [degrees from north, metres] of the friend; photo: which picture of a person; look: where my dot is beside the friend's chest (degrees right, up).
 *  bot: [degrees, metres], mate: a third phone on my side; wall: whoever is further away than m is hidden between these two directions. */
const SCENES = {
  day3: { place: 'garden', at: [-45, 3], photo: 'hoodie', space: 'yard', look: [0, 0] },
  day8: { place: 'park', at: [0, 8], photo: 'front', space: 'yard', look: [0, 0] },
  day15: { place: 'park', at: [0, 15], photo: 'front', space: 'yard', look: [0, 0] },
  day30: { place: 'field', at: [168, 30], photo: 'front', space: 'field', look: [0, 0] },
  sun8: { place: 'field', at: [130, 8], photo: 'stride', space: 'yard', look: [0, 0] },
  room3: { place: 'reading', at: [-125, 3], photo: 'hoodie', space: 'room', look: [0, 0], lane: [[-122, 3], [-152, 3]] },
  room5: { place: 'reading', at: [-145, 5], photo: 'front', space: 'room', look: [0, 0], lane: [[-150, 5], [-131, 5]] },
  lamp4: { place: 'bar', at: [-104, 4], photo: 'front', space: 'room', look: [0, 0], lane: [[-118, 4], [-90, 4]] },
  night8: { place: 'street', at: [-146, 8], photo: 'front', space: 'yard', look: [0, 0], lane: [[-157, 8], [-136, 8]] },
  scope30: { place: 'field', at: [168, 30], photo: 'front', space: 'field', look: [0, 0], gun: 'longshot', ads: true },
  two8: { place: 'park', at: [4, 8], photo: 'front', space: 'yard', mode: 'team', mate: { at: [-5, 8], photo: 'back' }, look: [-1.5, 0] },
  botfront: { place: 'park', at: [1.5, 6], photo: 'front', space: 'yard', bot: [-3, 9], look: [0, 0] },      // the friend is nearer than the bot
  botbehind: { place: 'park', at: [1.5, 11], photo: 'front', space: 'yard', bot: [-2.5, 7], look: [0, 0] },
  wall: { place: 'stage', at: [-128, 8], photo: 'stride', space: 'yard', wall: { from: -118, to: -54, m: 4.6 }, look: [0, 0] },
};
/** The people: how much light their own picture had (gain), and whose legs can swing (seen from the side, in mid step). */
const PHOTOS = { stride: { swing: true, gain: 0.6 }, front: { gain: 1 }, hoodie: { gain: 1 }, back: { gain: 1.2 } }, dress = (photo) => ({ photo, ...PHOTOS[photo] });
const MOMENTS = ['shot', 'hit', 'hit60', 'hit200', 'burst', 'out0', 'out500', 'out2000', 'back', 'missed', 'struck', 'beside', 'iamout'], WITH_MOMENTS = ['day8', 'room3', 'night8', 'day15'];

SCENES.scale8 = { place: 'park', at: [2.5, 8], photo: 'front', space: 'yard', bot: [-4, 8], look: [-0.75, 0] };      // nothing to play: is a friend of 1.75 m as tall as the soldier beside him?
const { clock, redraw, steady, TIERS, W, H } = require('./realset.cjs'), { folk, camera, early } = require('./irlfolk.cjs');
const T = TIERS[TIER], D = Math.PI / 180, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), at = ([deg, m]) => [m * Math.sin(deg * D), -m * Math.cos(deg * D)];

/** One folder with every place, in the form tools/realroom.cjs reads. */
function rooms() {
  const mine = path.join(ROOT, '.tmp', 'irlset'), store = [process.env.PT_PANOS, path.join(ROOT, '.tmp', 'panos')].filter(Boolean), w = 64, h = 32, r = new Float32Array(w * h).fill(8);
  const put = (room, file) => { const dir = path.join(mine, room), to = path.join(dir, 'A.jpg'); if (fs.existsSync(path.join(dir, 'A.json')) && fs.existsSync(to) && fs.realpathSync(to) === fs.realpathSync(file)) return; fs.mkdirSync(dir, { recursive: true }); fs.rmSync(to, { force: true }); fs.symlinkSync(fs.realpathSync(file), to); fs.writeFileSync(path.join(dir, 'A.f32'), Buffer.from(r.buffer)); fs.writeFileSync(path.join(dir, 'A.json'), JSON.stringify({ scene: room, point: 'A', x: 0, y: 0, eye: 1.5, low: -90, high: 90, w, h })); };
  for (const [room, p] of Object.entries(PLACES)) { const file = store.map((d) => path.join(d, p.pano + '.jpg')).find((f) => fs.existsSync(f)); if (file) put(room, file); }
  // what a friend's camera shows is of no interest: a plain grey picture, brighter below
  const bw = 64, bh = 32, bmp = Buffer.alloc(54 + bw * bh * 3); bmp.write('BM'); bmp.writeUInt32LE(bmp.length, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14); bmp.writeInt32LE(bw, 18); bmp.writeInt32LE(bh, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28); for (let i = 0; i < bw * bh; i++) bmp.fill(150 - (i / bw | 0) * 2, 54 + i * 3, 57 + i * 3);
  const plain = path.join(mine, 'plain.bmp'); fs.mkdirSync(mine, { recursive: true }); if (!fs.existsSync(plain)) fs.writeFileSync(plain, bmp); put('blank', plain); return mine;
}
const people = () => { const dir = process.env.PT_PEOPLE; if (!dir || !fs.existsSync(path.join(dir, 'people.json'))) throw new Error('PT_PEOPLE must be a folder with people.json and the cut-out people'); return { dir, list: JSON.parse(fs.readFileSync(path.join(dir, 'people.json'), 'utf8')) }; };

/** One phone: a page of the built game (or none: --still) with its own pretend camera and sensors. */
async function phone(ctx, url, o) {
  const page = await ctx.newPage(), errors = [], { putRoom } = require('./realroom.cjs'); page.setDefaultTimeout(120000); page.on('pageerror', (e) => errors.push(String(e && e.message || e)));
  if (!o.mine) await page.addInitScript(() => { try { window.localStorage.removeItem('prismtag2:profile'); } catch (e) { /* none */ } });
  await page.addInitScript(early); await page.addInitScript(clock, { ratio: o.mine ? T.ratio : 0.5, base: 0 }); await page.addInitScript(redraw); await page.addInitScript(steady, 0);
  const pl = o.mine ? PLACES[o.place] : {}, room = await putRoom(page, { room: o.mine ? o.place : 'blank', point: 'A', fps: FPS, size: o.mine ? [1920, 1080] : [320, 180], light: pl.light, grain: pl.grain, expo: pl.expo, abs: true, gps: true, lat: LAT, lon: LON, acc: ERR.acc, yawError: o.mine ? ERR.compass : ERR.friend });
  const P = people(); await page.route('**/__people/*.png', (r) => r.fulfill({ path: path.join(P.dir, path.basename(new URL(r.request().url()).pathname)), contentType: 'image/png' }));
  const F = process.env.PT_FINDER ? JSON.parse(fs.readFileSync(path.join(process.env.PT_FINDER, 'finder.json'), 'utf8')) : null;
  if (F) await page.route('**/__finder/**', (r) => { const f = new URL(r.request().url()).pathname.split('/__finder/')[1], file = f === 'model.tflite' ? F.model : path.join(F.lib, f.replace(/^lib\//, '')); return fs.existsSync(file) ? r.fulfill({ path: file, contentType: /\.wasm$/.test(f) ? 'application/wasm' : /js$/.test(f) ? 'text/javascript' : 'application/octet-stream' }) : r.fulfill({ status: 404, body: '' }); });
  await page.addInitScript(folk, { me: o.id, draw: !!o.mine, eye: pl.eye || 1.5, people: o.people, photos: o.mine ? P.list : {}, look: o.mine ? LOOK : 60, truth: o.mine ? TRUTH : true, lib: F ? url + '/__finder/lib' : null, model: F ? url + '/__finder/model.tflite' : null, gain: pl.gain || [1, 1, 1], shade: pl.shade || 0, sun: pl.sun || null, sunShade: pl.sunShade, wall: o.wall || null, lat: LAT, lon: LON });
  if (DIR !== ROOT) await page.route(/\/dist\//, (r) => { const f = path.join(DIR, 'dist', decodeURIComponent(new URL(r.request().url()).pathname).split('/dist/')[1]); return fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); });
  const cdp = await ctx.newCDPSession(page); await cdp.send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: o.mine ? 2 : 1, mobile: true, screenOrientation: { type: 'landscapePrimary', angle: 90 } });
  await page.goto(o.still ? url + '/package.json' : `${url}/dist/index.html?test=1&local=1&seed=${o.mine ? 16 : 23}&q=${o.mine ? T.q : 0}${o.query || ''}${o.hash || ''}`);
  return { page, cdp, errors, room, id: o.id, mail: [], mine: !!o.mine };
}

/** A match with every phone in it, all on one clock. */
class Match {
  constructor(name, S, report) { Object.assign(this, { name, S, report, all: [], t: 0, notes: report.notes }); }
  note(s) { this.notes.push(this.name + ': ' + s); }
  say(s) { if (process.env.SAY) console.error(this.name, ((Date.now() - this.from) / 1000).toFixed(1), s); }
  /** One step of the common clock on every phone. draw: my picture is drawn on the glass; read: my page says where friend and marks are. */
  async step(ms = STEP, o = {}) {
    this.t += ms; const go = (p) => { const mail = []; p.mail = p.mail.filter((m) => { if (m.due <= this.t) { mail.push(m.d); return false; } return true; }); return p.page.evaluate(async ([ms, mail, o]) => { const C = window.__clock, W = window.__irl; W.hear(mail); W.on = true; C.skip = !o.draw; C.step(ms); await C.run(0, 0); await new Promise((ok) => { const c = new MessageChannel(); c.port1.onmessage = () => ok(); c.port2.postMessage(0); }); while (C.busy > 0) await new Promise((ok) => C.later(ok, 1)); C.skip = true; if (o.anim) W.anim(); const ev = W.ev ? W.ev.splice(0) : []; const r = o.read ? o.read.map(([a, b]) => W.read(a, b)) : null; if (o.draw) await new Promise((ok) => window.__raf(() => window.__raf(ok))); return { out: W.out.splice(0), ev, r }; }, [ms, mail, p.mine ? o : {}]); };
    const got = await Promise.all(this.all.map(go)); got.forEach((g, i) => { for (const d of g.out) for (const q of this.all) if (q !== this.all[i]) q.mail.push({ due: this.t + LINE, d }); }); return got[0];
  }
  async run(n, ms = STEP, o) { let r = null; for (let i = 0; i < n; i++) r = await this.step(ms, o); return r; }
  /** Steps until f(arg) is true in the page of p. */
  async until(p, f, a, what, ms = 50, max = 400) { for (let i = 0; i < max; i++) { if (await p.page.evaluate(f, a)) return true; await this.step(ms); } this.note('waited in vain: ' + what); return false; }
  /** A promise of the page, while the clock goes on. */
  async ask(p, f, a, ms = 50, max = 600) { await p.page.evaluate(([src, a]) => { window.__ans = null; Promise.resolve().then(() => (0, eval)('(' + src + ')')(a)).then((v) => { window.__ans = { v }; }, (e) => { window.__ans = { e: String(e && e.message || e) }; }); }, [f.toString(), a]); for (let i = 0; i < max; i++) { const r = await p.page.evaluate(() => window.__ans); if (r) { if (r.e) this.note('refused: ' + r.e); return r.v; } await this.step(ms); } this.note('no answer: ' + f.toString().slice(0, 80)); return null; }

  async open(browser, url) {
    this.from = Date.now(); const S = this.S, B = require('./browser.cjs'), first = await B.newPage(browser, { w: W, h: H, touch: true, scale: 2, vision: true }); this.ctx = first.ctx; await first.page.close();
    const who = [{ id: 'foe', name: 'BRAVO', ...dress(S.photo), h: 1.75, keys: [[0, ...at(S.at)]] }]; if (S.mate) who.push({ id: 'mate', name: 'CEDAR', ...dress(S.mate.photo), h: 1.75, keys: [[0, ...at(S.mate.at)]] }); who.push({ id: 'me', name: 'ALPHA', h: 1.75, keys: [[0, 0, 0]] }); this.who = who;
    this.me = await phone(this.ctx, url, { id: 'me', mine: true, place: S.place, people: who.filter((p) => p.id !== 'me'), wall: S.wall, still: this.still }); this.all.push(this.me); if (this.still) return;
    for (const f of who.filter((p) => p.id !== 'me')) this.all.push(await phone(this.ctx, url, { id: f.id, people: who })); this.friends = this.all.slice(1); this.foe = this.all[1]; this.host = ROLE === 'guest' ? this.foe : this.me;
    for (const p of this.all) { for (let i = 0; i < 900 && !(await p.page.evaluate(() => !!(window.__pt && window.__pt.ready) && window.__room.ready && window.__irl.ready)); i++) { await p.page.evaluate(() => window.__clock.run(2, 16, 10)); } }
    this.say('pages up'); await this.me.page.evaluate((h) => { const pt = window.__pt; pt.mods.Sensors.vision.slowMs = 1e9; if (!h) { const s = document.createElement('style'); s.textContent = '#hud, #screens, #toasts, .rc-ask { visibility: hidden !important; } #hud *, #screens * { visibility: hidden !important; }'; document.head.appendChild(s); } }, HUD);
    for (const p of this.all) await p.page.evaluate(([name, gun]) => { const pt = window.__pt, pr = pt.G.profile; pr.name = name; pr.own = pr.own || {}; pr.own['b:pulse'] = true; if (gun) { pr.own['b:' + gun] = true; pr.slots = ['pulse', gun]; } pt.G.cfg.arSafety = true; pt.mods.Sensors.vision.slowMs = 1e9; window.__clock.align(60000); window.__clock.fresh = true; }, [who.find((q) => q.id === p.id).name, p.mine ? S.gun : null]);
    this.t = 60000;
  }
  async join(o = {}) {
    const S = this.S, set = { mode: S.mode || 'ffa', world: 'ar', space: S.space, mins: 10, lives: 0, botCount: 0, botLevel: 1, ...(o.set || {}) }, others = this.all.filter((p) => p !== this.host);
    const code = await this.ask(this.host, (set) => window.__pt.mods.Flow.host(set), set); if (!code) throw new Error('no match'); for (const p of others) { await this.ask(p, (c) => window.__pt.mods.Flow.join(c), code); await this.run(4, 50); }
    await this.until(this.host, (n) => window.__pt.G.lobby.players.filter((p) => !p.bot).length === n, this.all.length, 'everybody in the lobby');
    if (S.bot) { await this.host.page.evaluate(() => window.__pt.mods.Flow.addBot(1)); await this.run(4, 50); }
    if (set.mode === 'team') { await this.me.page.evaluate(() => window.__pt.mods.Flow.setTeam(0)); await this.foe.page.evaluate(() => window.__pt.mods.Flow.setTeam(1)); if (this.friends[1]) await this.friends[1].page.evaluate(() => window.__pt.mods.Flow.setTeam(0)); await this.run(10, 50); }
    for (const p of this.all) { const r = await this.ask(p, (gps) => window.__pt.mods.Flow.prepAR({ camera: true, motion: true, gps, vision: true }), S.space !== 'room', 50, 1200); if (!r || !r.camera || !r.motion) this.note('sensors of ' + p.id + ': ' + JSON.stringify(r)); }
    this.say('sensors on'); if (!o.quick) await this.run(60, 50); await this.until(this.host, () => window.__pt.G.lobby.canStart === true, null, 'the start is allowed', 50, 600); this.finder = await this.me.page.evaluate(() => [window.__irl.finder, window.__pt.G.pose.vision]);
    await this.host.page.evaluate(() => window.__pt.mods.Flow.start()); if (o.stop) return; await this.until(this.me, () => window.__pt.G.phase === 'play', null, 'the match', 50, 600); this.say('play');
    this.ids = Object.fromEntries(await this.host.page.evaluate(() => [...window.__pt.G.players.values()].filter((p) => !(p.bot > 0)).map((p) => [p.name, p.id]))); this.pid = this.ids.BRAVO; this.origin = await this.me.page.evaluate(() => window.__pt.G.origin); if (!this.origin && S.space !== 'room') this.note('the match has no place on the map (nobody had a position when it began)'); this.mate = this.ids.CEDAR;
    // everybody's hp stays full until a scene wants otherwise, and the bot stands or walks where the scene has it
    await this.host.page.evaluate(([bot, mine]) => { const pt = window.__pt, HH = pt.mods.Host.H, C = window.__clock, W = window.__irl; W.mortal = {}; W.bot = bot; if (pt.mods.Bots) pt.mods.Bots.tick = () => {}; C.hold = () => { HH.ents.drops.length = 0; const me = HH.players.get(mine); for (const p of HH.players.values()) { if (!W.mortal[p.id] && p.alive) p.hp = p.hpMax || 100; if (p.bot > 0 && W.bot && me && p.alive) { const q = W.at(W.bot, C.t), v = W.at(W.bot, C.t + 100); p.x = me.x + q.x; p.z = me.z + q.z; p.yaw = v.v > 0.2 ? (Math.atan2(v.x - q.x, q.z - v.z) * 180 / Math.PI + 360) % 360 : (Math.atan2(me.x - p.x, p.z - me.z) * 180 / Math.PI + 360) % 360; p.pitch = 0; p.hist.length = 0; p.posAt = HH.now; } } }; }, [S.bot ? { keys: [[0, ...at(S.bot)]], t0: 0 } : null, this.ids.ALPHA]);
    // the errors of GPS: mine to the west, the friend's to the north-east; the friend's phone points at me
    await this.me.page.evaluate((e) => { window.__irl.gps = [-e, 0]; }, ERR.gps * 0.7); for (const f of this.friends) await f.page.evaluate((e) => { const W = window.__irl; W.gps = [e * 0.6, e * 0.8]; W.aim = { id: 'me', up: 1.3 }; }, ERR.gps);
    // the phone turns once round, so that the game knows the light of the place, as it does in a hand
    await this.me.page.evaluate(() => { window.__irl.show = false; }); const y0 = S.at[0]; for (let i = 0; i <= 36; i++) { await this.me.page.evaluate(([y, p]) => { window.__irl.path = null; window.__irl.aim = null; window.__phone.look(y, p, 0); }, [y0 - 360 + i * 10, i % 4 < 2 ? 6 : -12]); await this.run(3, 50); }
    await this.me.page.evaluate(() => { window.__irl.show = true; }); await this.me.page.evaluate(camera, {}); const gun = S.gun || 'pulse'; await this.take(gun); await this.aim(); await this.run(60, 50); this.say('ready');
  }
  async take(gun) { await this.until(this.me, () => window.__pt.mods.Viewmodel._dbg.probe().w !== undefined, null, 'the weapon'); await this.me.page.evaluate((g) => { const G = window.__pt.G, i = G.self.slots.indexOf(g); if (G.self.weapon !== g && i >= 0) window.__pt.mods.Client.swap(i); }, gun); await this.until(this.me, (g) => { const v = window.__pt.mods.Viewmodel._dbg.probe(); return v.w === g && !!v.real; }, gun, 'the real weapon ' + gun); }
  /** My dot on the friend: `look` degrees beside their chest; lag, wobble: a hand that follows. */
  aim(o = {}) { return this.me.page.evaluate(([l, o]) => { window.__irl.path = null; window.__irl.aim = { id: 'foe', dx: l[0], dy: l[1], up: 1.2, ...o }; }, [this.S.look, o]); }
  vital(id, hp) { return this.host.page.evaluate(([id, hp]) => { const W = window.__irl, p = window.__pt.mods.Host.H.players.get(id); if (hp === null) delete W.mortal[id]; else { W.mortal[id] = 1; if (p) p.hp = hp; } }, [id, hp]); }
  key(type, code) { return this.me.page.evaluate(([t, c]) => window.dispatchEvent(new KeyboardEvent(t, { code: c, bubbles: true, cancelable: true })), [type, code]); }
  ammo() { return this.me.page.evaluate(() => { const s = window.__pt.G.self; s.ammo[s.weapon] = Math.max(s.ammo[s.weapon], window.__pt.C.gunAt(s.weapon, 1).mag); }); }
  /** Steps of 1/60 s until an event `kind` of which ok(e) is true has come in this very frame. */
  async wait(kind, ok, max = 60) { for (let i = 1; i <= max; i++) { const r = await this.step(); for (const [k, e] of r.ev) if (k === kind && ok(e)) return { e, i }; } this.note(`no ${kind} came`); return null; }
  async photo(name) {
    const f = path.join(OUT, `${TAG}-${TIER}${TRUTH ? '-truth' : ''}${HUD ? '' : '-bare'}-${name}.png`); await this.me.page.evaluate(() => window.__irl.photo()); const r = await this.me.cdp.send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(f, Buffer.from(r.data, 'base64')); this.report.shots.push(path.relative(ROOT, f));
    this.report.stats[name] = await this.me.page.evaluate(([ids, b]) => { const pt = window.__pt, e = pt.mods.Engine, s = e.stats(), W = window.__irl, G = pt.G, HH = pt.mods.Host.H, A = pt.mods.Actors.debug(), r = { read: ids.map(([a, b]) => W.read(a, b)), calls: s.calls, tris: s.triangles, ratio: s.pixelRatio, q: s.quality, light: +e.camLight.level.toFixed(2), night: e.night(), vision: G.pose.vision, blind: G.pose.blind, box: G.pose.box ? [G.pose.box.x, G.pose.box.y, G.pose.box.w, G.pose.box.h, G.pose.box.away].map((v) => +(+v).toFixed(2)) : null, looks: W.jobs.length, took: +(W.took.reduce((x, y) => x + y, 0) / (W.took.length || 1)).toFixed(0) }; const bot = [...G.players.values()].find((p) => p.bot > 0), a = bot && A.byId.get(bot.id); if (a) { const hi = pt.ctx.R.toScreen(a.x, 1.75, a.z, {}), lo = pt.ctx.R.toScreen(a.x, 0, a.z, {}); r.bot = { x: +lo.x.toFixed(1), top: +hi.y.toFixed(1), foot: +lo.y.toFixed(1), m: +Math.hypot(a.x - G.self.x, a.z - G.self.z).toFixed(2) }; } return r; }, [[['foe', this.pid], ...(this.mate ? [['mate', this.mate]] : [])]]);
  }
  async close() { for (const p of this.all) { const bad = await p.page.evaluate(() => [...window.__clock.bad, ...(window.__pt ? window.__pt.errors : []), window.__room.error].filter(Boolean)).catch(() => []); this.report.errors.push(...p.errors, ...bad.map((b) => this.name + '/' + p.id + ': ' + b)); } await this.ctx.close(); this.report.seconds[this.name] = Math.round((Date.now() - this.from) / 1000); }
}

const list = (k, all) => { const v = opt(k, '0'); return v === '0' ? [] : v === 'all' ? all : v.split(','); };
module.exports = { Match, PLACES, SCENES, MOMENTS, STEP, at, dress, phone, camera, begin, moments, args: { opt, TAG, OUT, FILM } };

async function moments(m, want) {
  const { S } = m, say = (q) => want.includes(q), me = m.me.page, foe = m.foe.page, P = (n) => m.photo(m.name + '-' + n), alive = (v) => me.evaluate(([id, v]) => (window.__pt.G.players.get(id).alive !== false) === v, [m.pid, v]);
  const mineHit = (e) => e.mine && e.to === m.pid; void S;
  const one = async () => { await m.ammo(); for (let i = 0; i < 40; i++) { if (await me.evaluate(() => window.__pt.mods.Client.fire())) return true; await m.step(); } m.note('no shot left the barrel'); return false; };
  if (['shot', 'hit', 'hit60', 'hit200'].some(say)) {
    await one(); const first = await m.step(); if (say('shot')) await P('shot');      // the host's own hit counts in the very frame of the shot: then "hit" is the frame after it
    const got = first.ev.some(([k, e]) => k === 'damage' && mineHit(e)) ? { i: 0 } : await m.wait('damage', mineHit, 40); if (got) m.report.stats[m.name + '-hit-after'] = got.i + ' frames after the frame of the shot'; if (got && !got.i) await m.step();
    if (say('hit')) await P('hit'); await m.run(4); if (say('hit60')) await P('hit60'); await m.run(8); if (say('hit200')) await P('hit200'); await m.run(90);
  }
  if (say('burst')) { await m.ammo(); await m.key('keydown', 'Space'); for (let n = 0, i = 0; n < 5 && i < 120; i++) { const r = await m.step(); n += r.ev.filter(([k, e]) => k === 'damage' && mineHit(e)).length; if (i === 119) m.note('burst: only ' + n + ' rounds landed in 2 s'); } await P('burst'); await m.key('keyup', 'Space'); await m.run(90); }
  if (['out0', 'out500', 'out2000', 'back'].some(say)) {
    await m.vital(m.pid, 1); await one(); let i = 0; for (; i < 60 && !(await alive(false)); i++) await m.step(); if (i === 60) m.note('the friend did not go out'); if (say('out0')) await P('out0'); await m.vital(m.pid, null);
    await m.run(30); if (say('out500')) await P('out500'); await m.run(90); if (say('out2000')) await P('out2000'); for (i = 0; i < 400 && !(await alive(true)); i++) await m.step(); await m.run(18); if (say('back')) await P('back'); await m.run(120);
  }
  const shoots = async (dx) => { await foe.evaluate((dx) => { const W = window.__irl, s = window.__pt.G.self; W.aim = { id: 'me', up: 1.3, dx }; s.ammo[s.weapon] = 20; }, dx); await m.run(40); for (let i = 0; i < 40; i++) { m.knew = await foe.evaluate(() => { const G = window.__pt.G, W = window.__irl, p = G.pose, q = W.inPicture(W.people.find((w) => w.id === 'me')), r = (v) => Math.round(v * 100) / 100, f = window.__pt.mods.Client.fire(); return f && { seen: p.seen, yaw: r(p.yaw), box: p.box && r(p.box.yaw), found: p.found && [r(p.found.yaw), r(p.found.hw), r(window.__clock.t / 1000 - p.found.at)], iAmAt: q && r(q.x), target: G.self.target && G.self.target.id, t: r(window.__clock.t) }; }); if (m.knew) return true; await m.step(); } m.note('the friend did not shoot'); return false; };
  if (say('missed')) { const hp = () => me.evaluate(() => window.__pt.G.self.hp); for (let n = 0, dx = S.at[1] < 4 ? 20 : 10; n < 4; n++, dx += 4) { const had = await hp(); await shoots(dx); await m.wait('shot', (e) => !e.mine && e.by === m.pid); await m.step(); if ((await hp()) >= had) break; m.report.stats[m.name + '-missed-hit'] = ['a round fired ' + dx + ' degrees past me counted as a hit', m.knew, await foe.evaluate(() => window.__irl.jobs.slice(-3))]; if (n === 3) m.note('every round meant to miss has hit'); await m.vital(m.ids.ALPHA, null); await m.run(150); } await P('missed'); await m.run(60); }
  if (say('struck')) { await shoots(0); await m.wait('damage', (e) => e.me, 90); await m.run(2); await P('struck'); await m.run(90); }
  if (say('beside')) { await m.aim({ dx: -70 }); await m.run(60); await shoots(0); await m.wait('damage', (e) => e.me, 90); await m.run(2); await P('beside'); await m.aim(); await m.run(90); }      // they stand 70 degrees to the right of where I look
  if (say('iamout')) { await m.vital(m.ids.ALPHA, 1); await shoots(0); await m.wait('kill', (e) => e.me, 90); await m.run(30); await P('iamout'); await m.vital(m.ids.ALPHA, null); await m.run(300); }
}

/** The browser and the little server. */
async function begin() {
  process.env.PT_ROOMS = rooms(); fs.mkdirSync(OUT, { recursive: true }); const { startServer } = require('./serve.cjs'), { ARGS } = require('./artest.cjs'), { chromium } = require('playwright'), args = { args: ARGS };
  if (!process.env.PT_FINDER && process.env.HTTPS_PROXY) args.proxy = { server: process.env.HTTPS_PROXY, bypass: '127.0.0.1,localhost' }; const srv = await startServer(0); return { srv, browser: await chromium.launch(args) };
}
async function main() {
  if (flag('sheets')) { await sheets(); return; }
  if (flag('list')) { console.log(Object.keys(SCENES).join(',')); return; }
  const want = opt('only', Object.keys(SCENES).filter((n) => n !== 'scale8').join(',')).split(','), odd = want.filter((n) => !SCENES[n]); if (odd.length || !T) throw new Error('unknown: ' + (odd.join(', ') || TIER)); if (!fs.existsSync(path.join(DIR, 'dist', 'index.html'))) throw new Error('no dist in ' + DIR);
  const { browser, srv } = await begin(), report = { tag: TAG, tier: TIER, look: LOOK, finder: TRUTH ? 'the truth' : 'the real one', shots: [], stats: {}, seconds: {}, notes: [], errors: [] };
  /** After every scene: a run that is cut off keeps what it has. */
  const keep = () => { const nf = path.join(OUT, `${TAG}-${TIER}${TRUTH ? '-truth' : ''}-numbers.json`), had = fs.existsSync(nf) ? JSON.parse(fs.readFileSync(nf, 'utf8')) : {}; fs.writeFileSync(nf, JSON.stringify({ stats: { ...had.stats, ...report.stats }, films: { ...had.films, ...report.films } }, null, 1)); };
  const films = list('films', ['all']), mom = list('moments', MOMENTS);
  for (const name of want) {
    const m = new Match(name, SCENES[name], report); m.still = flag('still');
    try {
      await m.open(browser, srv.url);
      if (m.still) { await still(m); continue; }
      await m.join(); report.stats[name + '-finder'] = m.finder;
      if (films.length) await require('./irlfilms.cjs').play(m, films, { FILM, TAG, TIER, TRUTH, LOOK, LINE, looks: opt('measure', '0') === '0' ? null : opt('measure').split(',').map((l) => (l === 'real' ? l : +l)) });
      else { await base(m); if (mom.length && (opt('only', '') || WITH_MOMENTS.includes(name))) await moments(m, mom); }
      if (+opt('cost', '0')) report.stats[name + '-cost'] = await cost(m, +opt('cost', '0'));
      if (process.env.JOBS) report.stats[name + '-jobs'] = await m.me.page.evaluate(() => window.__irl.jobs.slice(-6));
    } catch (e) { report.notes.push(`${name}: stopped: ${String(e && e.stack || e).slice(0, 700)}`); } finally { if (m.ctx) await m.close(); keep(); }
  }
  await browser.close(); await srv.close(); console.log(JSON.stringify(report, null, 1).replace(/\n\s{3,}/g, ' ')); process.exit(report.errors.length || report.notes.some((n) => /stopped/.test(n)) ? 1 : 0);
}
/** The contact sheets of a tag: one for every tier (scenes, then moments), one for each way in, one for every film (each third frame). */
async function sheets() {
  const { browser, srv } = await begin(), page = await (await browser.newContext({ viewport: { width: 1720, height: 900 } })).newPage(), made = [];
  const sheet = async (name, files, cols, w) => { if (!files.length) return; await page.goto(srv.url + '/package.json'); await page.setContent(`<style>body{margin:0;background:#151515;display:grid;grid-template-columns:repeat(${cols},${w}px);gap:6px 4px;width:${cols * (w + 4)}px;font:12px sans-serif;color:#fd0}img{display:block;width:${w}px;height:${Math.round(w * 390 / 844)}px}</style>` + files.map(([f, t]) => `<div>${t}<img src="${srv.url}/${f}"></div>`).join('')); await page.evaluate(() => Promise.all([...document.images].map((i) => i.decode().catch(() => {})))); await page.screenshot({ path: path.join(OUT, name), type: 'jpeg', quality: 85, fullPage: true }); made.push('shots/irl/' + name); };
  const all = fs.readdirSync(OUT).filter((f) => f.startsWith(TAG + '-') && f.endsWith('.png')).sort(), asked = [...Object.keys(SCENES), ...WITH_MOMENTS.flatMap((s) => MOMENTS.map((k) => s + '-' + k))], more = Object.keys(SCENES).filter((s) => !WITH_MOMENTS.includes(s)).flatMap((s) => MOMENTS.map((k) => s + '-' + k));
  for (const t of Object.keys(TIERS)) for (const kind of ['', '-truth', '-bare', '-truth-bare']) { const p = `${TAG}-${t}${kind}-`; for (const [end, names] of [['', asked], ['-more', more]]) await sheet(`${TAG}-sheet-${t}${kind}${end}.jpg`, names.filter((s) => all.includes(p + s + '.png')).map((s) => ['shots/irl/' + p + s + '.png', s]), 6, 300); }
  for (const r of ['host', 'guest']) { const p = `${TAG}-way-${r}-`; await sheet(`${TAG}-sheet-way-${r}.jpg`, all.filter((f) => f.startsWith(p)).map((f) => ['shots/irl/' + f, f.slice(p.length, -4)]), 4, 420); }
  for (const d of fs.existsSync(FILM) ? fs.readdirSync(FILM).filter((f) => f.startsWith(TAG + '-')) : []) { const f = fs.readdirSync(path.join(FILM, d)).filter((q) => q.endsWith('.jpg')).filter((q, i) => i % 3 === 0); await sheet(`${TAG}-film-${d.slice(TAG.length + 1)}.jpg`, f.map((q) => [`film/${d}/${q}`, q.slice(1, 4) + '  ' + (+q.slice(1, 4) / FPS).toFixed(2) + ' s']), 6, 280); }
  await browser.close(); await srv.close(); console.log(made.join('\n'));
}
/** The scene as it stands: the friend in my sights, the lock on them. */
async function base(m) { if (m.S.ads) { await m.key('keydown', 'ShiftLeft'); await m.run(90); } await m.run(60); await m.photo(m.name); }
/** Only the camera's picture, without the game: to see how the people stand in the place. */
async function still(m) {
  const p = m.me.page; for (let i = 0; i < 400 && !(await p.evaluate(() => window.__room.ready && window.__irl.ready)); i++) await sleep(50);
  const looks = opt('looks', '') ? opt('looks', '').split(';').map((q) => q.split(',').map(Number)) : [[m.S.at[0], Math.atan2(1.2 - 1.5, m.S.at[1]) / D]];
  for (const [i, l] of looks.entries()) { if (l[2]) await p.evaluate((k) => window.__irl.walk('foe', [[0, ...k]]), at([l[0], l[2]])); await p.evaluate(async ([y, q]) => { window.__phone.look(y, q, 0); await window.__clock.run(20, 20, 1); window.__room.redraw(); const c = window.__room.canvas; c.setAttribute('style', 'position:fixed;inset:0;width:100%;height:100%;object-fit:cover'); document.body.style.margin = 0; document.body.appendChild(c); await new Promise((ok) => window.__raf(() => window.__raf(ok))); }, l); const r = await m.me.cdp.send('Page.captureScreenshot', { format: 'png' }), f = path.join(OUT, `${TAG}-still-${m.name}${looks.length > 1 ? i : ''}.png`); fs.writeFileSync(f, Buffer.from(r.data, 'base64')); m.report.shots.push(path.relative(ROOT, f)); }
}
/** What one frame of this moment costs, drawn n times (tools/realset.cjs PT_COST has the same way): ms on this machine. */
const cost = (m, n) => m.me.page.evaluate((N) => { const C = window.__clock, R = window.__pt.ctx.R, gl = R.renderer.getContext(), px = new Uint8Array(4), now = () => Performance.prototype.now.call(performance), out = []; C.skip = false; for (let i = 0; i < N; i++) { const t = now(); C.step(0); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); out.push(now() - t); } C.skip = true; out.sort((a, b) => a - b); return { n: N, min: +out[0].toFixed(2), p25: +out[N >> 2].toFixed(2), med: +out[N >> 1].toFixed(2), size: [gl.drawingBufferWidth, gl.drawingBufferHeight] }; }, n);

if (require.main === module) main().catch((e) => { console.error(e); process.exit(2); });
