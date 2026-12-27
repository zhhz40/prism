// The phone check: what this phone can do, measured in about 20 seconds with the game's own parts, so that one picture of the screen says it all.
// Nothing is sent anywhere and nothing is stored: the camera picture goes where it goes in a match (into the person finder and the network of real
// cover, both on the phone), and the line to friends is tried between two ends that are both on this phone, without asking any server.
//
//   runCheck(env, say) -> what was found (the shape of EMPTY), or null when it was closed. Call it from a tap: iPhones ask for the sensors only there.
//        env: { mods, video, win, nav, now(), RTC, secs, last (the last real-world match, from the profile), on (the camera was on before), show(on) (the picture itself, behind the page), stop: { now } };
//        say(found so far, part 0..1) twice a second. Whoever closes it sets stop.now and calls stop.end(): everything is let go at that moment
//        and not a second time later, when the camera may already belong to somebody else.
//   rowsOf(found, done) -> twelve { k, label, value, mark: 'ok' | 'meh' | 'bad' | 'wait' }          the words on the screen (src/ui/check.js); one more after a real-world match
//   heldLine(found) -> the plain line for a phone whose browser held the game at 30 pictures a second, or ''
//   checkCode(found) -> "PC-....": the same in 24 letters, 32 with a match in it; checkFrom(code) -> found again, or null. tools/phone-code.mjs reads one on a computer.
// The home screen draws no 3D: `fps` is what the screen and the page manage beside the finder. How a match runs, and how warm it gets, is told by the last
// one in the real world (`last`: lastmatch.js, from the profile, env.last). What it does not say: whether two phones reach each other through their networks
// (that needs the friend: both ends of the line are on this phone).
import { lastOf } from './lastmatch.js';

export const EMPTY = { os: 'Other', osv: 0, model: '', browser: 'Other', bv: 0, chip: '', fps: 0, slow: 0, cam: { w: 0, h: 0, fps: 0, delay: 0 }, no: { camera: false, motion: false }, help: '', turn: 0, north: false, step: 0,
  find: { state: 'off', why: '', ms: 0, where: 'worker', gpu: false }, cover: { route: '', why: '', here: false, ms: 0, state: 'off', step: 0 }, line: 0, sound: 0, mem: 0, cores: 0,
  held: false, last: null };                                           // held: here and now the browser hands out an even 30; last: the last real-world match (lastmatch.js)

/* ---------------------------------------------------------------- names */
/** ua: navigator.userAgent; hints: the answer of getHighEntropyValues, where there is one; touch: maxTouchPoints; home: navigator.standalone. */
export function whatPhone(ua, hints, touch, home) {
  const u = String(ua || ''), n = (re) => { const m = re.exec(u); return m ? +m[1] : 0; }, pad = /Macintosh/.test(u) && touch > 1, ios = /iPhone|iPad|iPod/.test(u) || pad, android = /Android/.test(u);
  const o = { os: ios ? 'iOS' : android ? 'Android' : 'Other', osv: 0, model: '', browser: 'Other', bv: 0 };
  const named = [['Samsung', /SamsungBrowser\/(\d+)/], ['Edge', /Edg(?:A|iOS)?\/(\d+)/], ['Opera', /OPR\/(\d+)/], ['Firefox', /(?:Firefox|FxiOS)\/(\d+)/], ['Chrome', /CriOS\/(\d+)/]];
  for (const [name, re] of named) if (n(re)) { o.browser = name; o.bv = n(re); break; }
  if (ios && home) { if (!o.bv) o.browser = 'Safari'; }                              // on the home screen: Safari without its name and number
  else if (/; wv\)|FBAN|FBAV|Instagram|Line\/|MicroMessenger|TikTok|musical_ly/.test(u) || (ios && !o.bv && !/Version\//.test(u))) { o.browser = 'In an app'; o.bv = 0; } else if (!o.bv && n(/Chrome\/(\d+)/)) { o.browser = 'Chrome'; o.bv = n(/Chrome\/(\d+)/); } else if (!o.bv && n(/Version\/(\d+)/)) { o.browser = 'Safari'; o.bv = n(/Version\/(\d+)/); }
  if (ios) { o.model = pad || /iPad/.test(u) ? 'iPad' : 'iPhone'; o.osv = Math.max(pad ? 0 : n(/OS (\d+)_/), o.browser === 'Safari' ? o.bv : 0); }      // since iOS 26 the system's number in there stands still at 18; the browser's own is the system's
  if (ios && home && !o.bv && o.osv === 18) o.osv = 0;                                // ... and here there is none: 18 or anything later
  if (android) { const m = /Android (\d+)(?:[.\d]*); ([^;)]+?)(?: Build[^)]*)?\)/.exec(u); if (!(m && m[1] === '10' && m[2] === 'K')) { o.osv = n(/Android (\d+)/); if (m && !/^(Mobile|Tablet|K|rv)/.test(m[2])) o.model = m[2]; } }
  if (hints) { if (hints.model) o.model = String(hints.model).slice(0, 24); const v = parseInt(hints.platformVersion, 10); if (android && v > 0) o.osv = v; const b = o.browser === 'Chrome' && (hints.fullVersionList || []).find((x) => x.brand === 'Google Chrome'); if (b) o.bv = parseInt(b.version, 10) || o.bv; }
  return o;
}
/** The graphics chip out of what WebGL calls it. */
export function chipName(name) {
  const s = String(name || ''), m = /(Adreno|Xclipse|Mali-G|Immortalis-G)[^\d]*(\d{2,4})/i.exec(s); if (m) { const k = ['Adreno ', 'Xclipse ', 'Mali-G', 'Immortalis-G'].find((x) => x.trim().toLowerCase() === m[1].toLowerCase()); return k + m[2]; }
  if (/Apple/i.test(s)) return 'Apple GPU'; if (/PowerVR/i.test(s)) return 'PowerVR'; if (/SwiftShader|llvmpipe/i.test(s)) return 'Software'; return s.replace(/^ANGLE \(/, '').slice(0, 22).trim();
}

/* ---------------------------------------------------------------- the code */
const A = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ', LENS = [24, 32], PRIME = 251, MARK = 97;         // no 0/O, 1/I. The number is a multiple of a prime plus 97: one wrong letter, or two that changed places, never is
const OS = ['Other', 'iOS', 'Android', ''], BROWSER = ['Other', 'Safari', 'Chrome', 'Samsung', 'Firefox', 'Edge', 'Opera', 'In an app'], CHIP = ['', 'Apple GPU', 'Adreno ', 'Mali-G', 'Immortalis-G', 'Xclipse ', 'PowerVR', '?'];
const SIZE = [[0, 0], [640, 480], [960, 540], [1280, 720], [1280, 960], [1920, 1080], [1920, 1440], [1, 1]], FIND_WHY = ['', 'load', 'slow', 'error'], FIND = ['off', 'loading', 'on', 'failed'], ROUTE = ['', 'gpu', 'cpu'], WHYS = ['', 'old', 'slow', 'memory', 'net', 'space', 'files', 'error', 'hot', 'wrong'];
const STATE = ['off', 'absent', 'on', 'start'], MEM = [0, 1, 2, 3, 4, 6, 8, 16, 32], CORES = [0, 2, 4, 6, 8, 10, 12], at = (list, v) => Math.max(0, list.indexOf(v));
const near = (list, v) => { let b = 0; for (let i = 0; i < list.length; i++) if (Math.abs(list[i] - v) < Math.abs(list[b] - v)) b = i; return b; };
/** [how many values, value -> whole number, whole number -> value put into the result], in the order they are packed. */
const FIELDS = [
  [4, (r) => version(r), () => {}],                                                             // the version of the code itself: 0 = 24 letters, up to here; 1 = 32, with LATER behind it
  [4, (r) => at(OS, r.os), (o, v) => { o.os = OS[v]; }], [64, (r) => r.osv, (o, v) => { o.osv = v; }],
  [8, (r) => at(BROWSER, r.browser), (o, v) => { o.browser = BROWSER[v]; }], [256, (r) => r.bv, (o, v) => { o.bv = v; }],
  [8, (r) => { const i = CHIP.findIndex((c, k) => k && r.chip.startsWith(c)); return i > 0 ? i : r.chip ? 7 : 0; }, (o, v) => { o.chip = CHIP[v]; }], [1024, (r) => parseInt((/(\d+)$/.exec(r.chip) || [])[1], 10), (o, v) => { if (v) o.chip += v; }],
  [64, (r) => r.fps / 2, (o, v) => { o.fps = v * 2; }], [32, (r) => r.slow / 4, (o, v) => { o.slow = v * 4; }],
  [8, (r) => { const a = Math.max(r.cam.w, r.cam.h), b = Math.min(r.cam.w, r.cam.h), i = SIZE.findIndex((s) => s[0] === a && s[1] === b); return i < 0 ? 7 : i; }, (o, v) => { [o.cam.w, o.cam.h] = SIZE[v]; }], [2, (r) => +(r.cam.h > r.cam.w), (o, v) => { if (v) o.cam = { ...o.cam, w: o.cam.h, h: o.cam.w }; }], [64, (r) => r.cam.fps, (o, v) => { o.cam.fps = v; }], [32, (r) => r.cam.delay / 8, (o, v) => { o.cam.delay = v * 8; }],
  [64, (r) => r.turn / 2, (o, v) => { o.turn = v * 2; }], [32, (r) => r.step / 4, (o, v) => { o.step = v * 4; }], [2, (r) => +r.north, (o, v) => { o.north = !!v; }], [2, (r) => +r.no.camera, (o, v) => { o.no.camera = !!v; }], [2, (r) => +r.no.motion, (o, v) => { o.no.motion = !!v; }],
  [4, (r) => at(FIND, r.find.state), (o, v) => { o.find.state = FIND[v]; }], [4, (r) => at(FIND_WHY, r.find.why), (o, v) => { o.find.why = FIND_WHY[v]; }], [64, (r) => r.find.ms / 8, (o, v) => { o.find.ms = v * 8; }], [2, (r) => +(r.find.where === 'page'), (o, v) => { o.find.where = v ? 'page' : 'worker'; }], [2, (r) => +r.find.gpu, (o, v) => { o.find.gpu = !!v; }],
  [3, (r) => at(ROUTE, r.cover.route), (o, v) => { o.cover.route = ROUTE[v]; }], [10, (r) => at(WHYS, r.cover.why), (o, v) => { o.cover.why = WHYS[v]; }], [2, (r) => +r.cover.here, (o, v) => { o.cover.here = !!v; }], [128, (r) => r.cover.ms / 8, (o, v) => { o.cover.ms = v * 8; }],
  [4, (r) => at(STATE, r.cover.state), (o, v) => { o.cover.state = STATE[v]; }], [3, (r) => r.cover.step, (o, v) => { o.cover.step = v; }],
  [3, (r) => r.line, (o, v) => { o.line = v; }], [3, (r) => r.sound, (o, v) => { o.sound = v; }], [9, (r) => near(MEM, r.mem), (o, v) => { o.mem = MEM[v]; }], [7, (r) => near(CORES, r.cores), (o, v) => { o.cores = CORES[v]; }],
];
/** With version 1: what the last real-world match was like. Only there when there is something to say, so a phone that has not played has the code it always had. */
const WIDE = [[0, 0], [1280, 720], [1920, 1080], [1, 1]], of = (r, k) => (r.last ? r.last[k] : 0), into = (k, by) => (o, v) => { if (o.last) o.last[k] = v * by; };
const LATER = [
  [2, (r) => +!!r.held, (o, v) => { o.held = !!v; }], [12, (r) => (r.last ? Math.max(1, of(r, 'secs') / 30) : 0), (o, v) => { o.last = v ? { secs: v * 30 } : null; }],
  [43, (r) => of(r, 'first') / 3, into('first', 3)], [43, (r) => of(r, 'end') / 3, into('end', 3)], [3, (r) => of(r, 'held'), into('held', 1)], [7, (r) => of(r, 'tier'), into('tier', 1)], [6, (r) => of(r, 'heat'), into('heat', 1)],
  [4, (r) => { const i = WIDE.findIndex((s) => s[0] === Math.max(of(r, 'w'), of(r, 'h')) && s[1] === Math.min(of(r, 'w'), of(r, 'h'))); return i < 0 ? 3 : i; }, (o, v) => { if (o.last) [o.last.w, o.last.h] = WIDE[v]; }],
  [32, (r) => of(r, 'cam') / 2, into('cam', 2)], [24, (r) => of(r, 'find') / 12, into('find', 12)], [64, (r) => of(r, 'cover') / 16, into('cover', 16)],
];
const version = (r) => (r.last || r.held ? 1 : 0), fieldsOf = (v) => (v ? [...FIELDS, ...LATER] : [...FIELDS]);
/** Both calls need whole numbers of any size. A browser without them (before 2018) has no code; the numbers are made in here, or its page would not load at all. */
const big = () => (typeof BigInt === 'function' ? BigInt : null);
export function checkCode(r) {
  const B = big(), kind = version(r); if (!B) return ''; let n = B(0); for (const [size, put] of fieldsOf(kind)) { const v = Math.round(put(r)); n = n * B(size) + B(v > 0 ? Math.min(size - 1, v) : 0); }
  let v = n * B(PRIME) + B(MARK), s = ''; const base = B(32); for (let i = 0; i < LENS[kind]; i++) { s = A[Number(v % base)] + s; v /= base; } return 'PC-' + s.match(/.{4}/g).join('-');
}
export function checkFrom(code) {
  const s = String(code == null ? '' : code).toUpperCase().replace(/[\s-]/g, '').replace(/^PC(?=(.{24}|.{32})$)/, ''); const B = big(), kind = LENS.indexOf(s.length); if (kind < 0 || !B) return null;
  let v = B(0); for (const ch of s) { const i = A.indexOf(ch); if (i < 0) return null; v = v * B(32) + B(i); } if (v % B(PRIME) !== B(MARK)) return null;
  let n = v / B(PRIME); const o = JSON.parse(JSON.stringify(EMPTY)); for (const [size, , get] of fieldsOf(kind).reverse()) { const k = B(size); const val = Number(n % k); n /= k; o.$ = o.$ || []; o.$.push([get, val]); }
  if (n !== B(0)) return null; const all = o.$.reverse(); if (all[0][1] !== kind) return null; for (const [get, val] of all) get(o, val); delete o.$; return o;
}

/* ---------------------------------------------------------------- the words */
const WHY = { old: 'Needs a newer browser', slow: 'This phone is too slow', memory: 'Not enough memory', net: 'The download stopped', space: 'No room on the phone', files: 'The files were damaged', error: 'Did not start here', hot: 'The phone was too warm', wrong: 'Not on this phone' };
/** One plain line for a phone whose browser holds the game at 30 pictures a second, in the last match or now; '' for every other. No page can switch that off, only the player. */
export function heldLine(r) {
  return r.held || (r.last && r.last.held) ? 'Your browser held the game at 30 pictures a second. What helps: ' + (r.os === 'iOS' ? 'Low Power Mode off' : 'battery saving off') + ', and let the phone cool down.' : '';
}
/** How the last real-world match ran. */
function lastRow(l) {
  const same = Math.abs(l.first - l.end) <= 6; return [same ? l.end + ' a second' : l.first + ' a second at first, ' + l.end + ' at the end', l.end < 28 ? 'bad' : l.end < 50 || l.held ? 'meh' : 'ok'];
}
/** The numbers are for whoever reads the code; here stand words. "Not allowed" is a tap away from right, "No sensor" is not: never the one for the other. */
export function rowsOf(r, done) {
  const c = r.cover, f = r.find, no = r.no || {}, per = (n) => Math.round(n) + ' a second', wait = ['…', 'wait'], or = (v) => (done ? v : wait), row = (k, label, [value, mark]) => ({ k, label, value, mark }), REFUSED = ['Not allowed', 'bad'];
  const works = (n) => (n < 25 ? ['Works, slowly', 'meh'] : ['Works', 'ok']);
  const scan = c.state === 'off' && c.why ? [WHY[c.why] || 'Not on this phone', 'meh'] : !c.route ? or(['Not on this phone', 'meh']) : !c.here ? ['Can do it, not downloaded yet', 'ok'] : c.ms ? (c.ms > 400 ? ['Works, slowly', 'meh'] : ['Works', 'ok']) : or(['Did not start here', 'meh']);
  return [
    row('phone', 'Phone', [r.os === 'Other' ? 'Computer' : (r.model || r.os + ' phone') + (r.osv ? ', ' + r.os + ' ' + r.osv : ''), 'ok']),
    row('browser', 'Browser', r.browser === 'In an app' ? ['Open it in ' + (r.os === 'iOS' ? 'Safari' : 'Chrome'), 'bad'] : r.browser === 'Safari' && !r.bv ? ['Home screen', 'ok'] : [r.browser === 'Other' ? 'Not known' : r.browser + ' ' + (r.bv || ''), r.browser === 'Other' ? 'meh' : 'ok']),
    row('chip', 'Graphics', [r.chip || 'Not told', 'ok']),
    row('fps', 'Screen', r.fps ? [per(r.fps) + (r.slow > 50 ? ', uneven' : ''), r.fps < 28 ? 'bad' : r.fps < 50 || r.slow > 50 ? 'meh' : 'ok'] : or(['Not measured', 'bad'])),
    row('sound', 'Sound', r.sound === 2 ? ['On', 'ok'] : or([r.sound ? 'Off until you tap' : 'None', 'meh'])),
    row('line', 'Link to friends', r.line ? ['Ready, network not tested', 'ok'] : or(['Did not open', r.cam.w ? 'bad' : 'meh'])),                   // without the camera's yes a browser may hide the phone's own address
    row('camera', 'Camera', no.camera ? REFUSED : r.cam.w ? [r.cam.w + ' x ' + r.cam.h + (r.cam.fps ? ', ' + per(r.cam.fps) : ''), r.cam.fps && r.cam.fps < 20 ? 'meh' : 'ok'] : or(['No picture', 'bad'])),
    row('turn', 'Turning', no.motion ? REFUSED : r.turn ? works(r.turn) : or(r.step ? ['Turn the phone to test it', 'meh'] : ['No sensor', 'bad'])),    // Android says nothing while a phone lies still
    row('north', 'Compass', no.motion ? REFUSED : r.north ? ['Yes', 'ok'] : or(['No', 'meh'])),
    row('step', 'Steps', no.motion ? REFUSED : r.step ? works(r.step) : or(['No sensor', 'meh'])),
    row('find', 'Finding people', f.state === 'on' && f.ms ? (f.ms > 180 ? ['Slow', 'meh'] : [f.ms > 70 ? 'Good' : 'Quick', 'ok']) : f.state === 'failed' ? [f.why === 'load' ? 'Did not load' : f.why === 'slow' ? 'This phone is too slow' : 'Not on this phone', 'bad'] : or([f.state === 'loading' ? 'Still loading' : no.camera || !r.cam.w ? 'Needs the camera' : 'Not tried', 'meh'])),
    row('cover', 'Real cover', scan), ...(r.last ? [row('last', 'Last match', lastRow(r.last))] : []),
  ];
}

/* ---------------------------------------------------------------- the run */
/** Two ends of a line on this phone: the ordered one a match cannot do without (1) and the fast one beside it (2), as src/net/net.js opens them. */
function line(RTC) {
  const L = { got: 0, close() { for (const p of ends) { try { p.close(); } catch (e) { /* closed */ } } ends.length = 0; } }, ends = [], open = [0, 0]; if (!RTC) return L;
  (async () => {
    const a = new RTC({ iceServers: [] }), b = new RTC({ iceServers: [] }); ends.push(a, b);
    for (const p of ends) [['sure', { negotiated: true, id: 9 }], ['fast', { negotiated: true, id: 10, ordered: false, maxRetransmits: 0 }]].forEach(([name, o], i) => { const ch = p.createDataChannel(name, o); ch.onopen = () => { open[i]++; if (open[0] > 1) L.got = open[1] > 1 ? 2 : 1; }; });
    a.onicecandidate = (e) => { if (e.candidate) b.addIceCandidate(e.candidate).catch(() => {}); }; b.onicecandidate = (e) => { if (e.candidate) a.addIceCandidate(e.candidate).catch(() => {}); };
    const offer = await a.createOffer(); await a.setLocalDescription(offer); await b.setRemoteDescription(offer); const reply = await b.createAnswer(); await b.setLocalDescription(reply); await a.setRemoteDescription(reply);
  })().catch(() => {});
  return L;
}
const AWAY = 0.5;                                                       // a gap this long (s) between two frames: another app was in front, nothing was measured
export async function runCheck(env, say) {
  const { mods, video, win, nav, now } = env, { Sensors, Depth, Sound, Engine } = mods, secs = env.secs || 20, stop = env.stop || { now: false }, show = env.show && !env.on ? env.show : () => {}, r = JSON.parse(JSON.stringify(EMPTY)), attempt = (f, d) => { try { const v = f(); return v === undefined ? d : v; } catch (e) { return d; } };
  show(true);
  const asked = Sensors ? Sensors.prep({ camera: true, motion: true, vision: true }) : Promise.resolve({});                                  // first and at once: the iPhone asks only inside the tap
  Object.assign(r, whatPhone(nav.userAgent, null, nav.maxTouchPoints, nav.standalone), { chip: chipName(attempt(() => Engine.chip(), '')), mem: nav.deviceMemory || 0, cores: nav.hardwareConcurrency || 0, last: lastOf(env.last) }); say(r, 0);
  const told = nav.userAgentData && nav.userAgentData.getHighEntropyValues ? nav.userAgentData.getHighEntropyValues(['model', 'platformVersion', 'fullVersionList']).then((h) => { Object.assign(r, whatPhone(nav.userAgent, h, nav.maxTouchPoints, nav.standalone)); }, () => {}) : null;
  const count = { turn: 0, north: 0, step: 0, film: 0 }, gaps = new Float32Array(8192); let n = 0, filming = true;
  const onTurn = (e) => { if (e.alpha !== null && e.alpha !== undefined) count.turn++; if (e.absolute === true || (Number.isFinite(e.webkitCompassHeading) && !(e.webkitCompassAccuracy < 0))) r.north = true; };      // the game's own rule (iosCompass in sensors.js)
  const onNorth = (e) => { if (e.alpha !== null && e.alpha !== undefined) { count.north++; r.north = true; } }, onStep = (e) => { const g = e.acceleration || e.accelerationIncludingGravity; if (g && g.x !== null) count.step++; };
  const film = () => { if (!filming) return; count.film++; attempt(() => video.requestVideoFrameCallback(film)); };
  const used = { depth: false }; let wire = null, gone = false;
  const away = stop.end = () => {
    if (gone) return; gone = true; filming = false; show(false); win.removeEventListener('deviceorientation', onTurn); win.removeEventListener('deviceorientationabsolute', onNorth); win.removeEventListener('devicemotion', onStep);
    if (wire) wire.close(); if (used.depth) attempt(() => Depth.stop()); if (Sensors && !env.on) attempt(() => Sensors.stop());
  };
  try {
    const [had] = await Promise.all([asked, told]); if (stop.now) return null;
    if (had && had.refused) { r.no.camera = !!had.refused.camera; r.no.motion = !!had.refused.motion; if (r.no.camera || r.no.motion) r.help = (had.errors || [])[0] || ''; }
    wire = line(env.RTC);                                              // after the camera: until then a browser may keep the phone's own address to itself
    win.addEventListener('deviceorientation', onTurn); win.addEventListener('deviceorientationabsolute', onNorth); win.addEventListener('devicemotion', onStep);
    const filmed = !!(video && attempt(() => { video.requestVideoFrameCallback(film); return true; }, false));
    if (Depth) (async () => {
      const c = await Depth.can(); if (stop.now) return; r.cover.route = c.route; r.cover.why = c.why; if (!c.route) return; r.cover.here = await Depth.has(); r.cover.wire = Depth.size().wire; r.cover.state = r.cover.here ? 'start' : 'absent'; if (!r.cover.here || stop.now) return;
      used.depth = true; const on = await Depth.start({ video, poseAt: (t, o) => { o.hfov = 66; o.eye = 1.5; return Sensors.poseAt(t, o); }, onAnswer() {}, onMemory() {}, onState: (s, why) => { r.cover.state = s; r.cover.why = why; } }); if (on) r.cover.state = 'on';
    })().catch(() => {});
    const V = Sensors && Sensors.vision; let last = now(), spoke = 0, past = 0;                          // past: the seconds this page was really looked at
    await new Promise((ok) => {
      const tick = () => {
        const t = now(), d = t - last; last = t; past += Math.min(d, AWAY); if (stop.now || past >= secs) { ok(); return; }
        if (past > 1 && d < AWAY && n < gaps.length) gaps[n++] = d * 1000;
        if (V) attempt(() => V.update(t, 1)); if (used.depth) attempt(() => Depth.update(t, { moving: false, calm: V ? V.calm : 0, cut: !!V && V.cutAt === t }));
        if (past - spoke >= 0.5) { spoke = past; gather(); say(r, past / secs); }
        win.requestAnimationFrame(tick);
      };
      win.requestAnimationFrame(tick);
    });
    if (stop.now) return null; gather(); r.cover.state = r.cover.state === 'start' ? 'off' : r.cover.state; say(r, 1); return r;

    function gather() {
      if (n > 20) { const g = gaps.slice(0, n).sort(); let sum = 0; for (let i = 0; i < n; i++) sum += g[i]; r.fps = Math.round(1000 * n / sum); r.slow = Math.round(g[Math.min(n - 1, Math.floor(n * 0.99))]); r.held = n > 60 && g[Math.floor(n * 0.05)] > 28 && g[Math.floor(n * 0.95)] < 39 && r.fps >= 28 && r.fps <= 32; }      // an even 30: the browser's doing. A slow phone is uneven
      if (video && video.videoWidth) { const s = attempt(() => video.srcObject.getVideoTracks()[0].getSettings(), null) || {}; Object.assign(r.cam, { w: video.videoWidth, h: video.videoHeight, fps: filmed ? Math.round(count.film / past) : Math.round(s.frameRate || 0), delay: Math.round(1000 * attempt(() => Sensors.cameraDelay(), 0)) }); }
      r.turn = Math.round(Math.max(count.turn, count.north) / past); r.step = Math.round(count.step / past); r.line = wire.got;
      const s = attempt(() => Sound.lab.state(), null); r.sound = !s ? 0 : s.state === 'running' ? 2 : 1;
      if (V) Object.assign(r.find, { state: V.state, why: V.why || '', ms: Math.round(V.ms || 0), where: V.where === 'page' ? 'page' : 'worker', gpu: V.delegate === 'GPU' });
      if (used.depth) { r.cover.ms = Math.round(Depth.ms || 0); r.cover.step = Depth.step || 0; }
    }
  } finally { away(); }
}
