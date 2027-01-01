// How well does a friend on another phone look and how fairly are they hit, over a bad line? (SPEC 6.1)
//   node tools/linetest.mjs [--src folder] [--secs 60] [--lines perfect,good,mobile,edge,far] [--view guest,host] [--nofast both] [--json]
// The real Net, Host and Client on made-up lines (test/unit/line.mjs) and a made-up clock, no browser: the host's phone, my
// phone (the one that is watched), a friend who walks about, two more guests and three drones. --src points at the src
// folder of another version of the game, to compare. Every phone has its own clock (the lanes go by it too), its own frames
// and its own line. --nofast host|guest|both: the second channel does not open at that end.
import { fork } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { Clock, LINES, makePeers, asPage, walker } from '../test/unit/line.mjs';

const args = process.argv.slice(2), arg = (k, d) => { const i = args.indexOf('--' + k); return i < 0 ? d : args[i + 1]; };
const here = path.dirname(fileURLToPath(import.meta.url)), SRC = path.resolve(arg('src', path.join(here, '..', 'src'))), SECS = +arg('secs', 60);

const q = (list, p) => { const s = list.slice().sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : 0; };
const mean = (l) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : 0);
const wrap = (d) => ((d % 360) + 540) % 360 - 180;

/** One match over one kind of line, watched from a guest's phone or from the host's. */
export async function play({ src = SRC, line = LINES.perfect, view = 'guest', secs = 60, seed = 5, shots = true, noFast = null } = {}) {
  const from = (f) => import(pathToFileURL(path.join(src, f)).href);
  const [C, Arena, U, { bus }, { G, resetSelf }, { DEFAULT_CFG, newProfile }, { createNet }, { Host }, { Bots }, { Client }] = await Promise.all(
    ['core/const.js', 'core/arena.js', 'core/util.js', 'core/bus.js', 'core/state.js', 'core/store.js', 'net/net.js', 'host/host.js', 'host/bots.js', 'client/client.js'].map(from));
  const clock = new Clock(1000), undo = clock.install(), sizes = { snap: [], down: 0, up: 0 };
  let watch = null, live = false;
  const peers = makePeers(clock, { line: () => line, seed, noFast, tap: (id, side, ch, d) => {
    if (!live || !watch || !id.endsWith(watch)) return;
    if (side === 'host') { sizes.down += Buffer.byteLength(d); if (d.startsWith('{"t":"snap"') || d.startsWith('["s"')) sizes.snap.push(Buffer.byteLength(d)); } else sizes.up += Buffer.byteLength(d);
  } });
  const unpage = asPage(peers.Peer);
  const query = new URLSearchParams('seed=' + seed), PS = 1 / 60;
  const phone = (off) => ({ off, now: () => clock.t + off }), netOf = (ph) => createNet({ clock: ph.now });
  const nets = [], frames = [];
  const beat = (ph, fn, phase) => { const go = () => { fn(ph.now()); clock.in(PS, go); }; clock.in(phase, go); frames.push(go); };
  try {
    // ----- the host's phone
    const hp = phone(0), hostNet = createNet({ newCode: () => 'ABCD' }), Gh = view === 'host' ? G : { role: 'host', net: {}, cfg: {} };
    const Flow = { leave() {} }, mods = { Net: hostNet, Host, Bots, Client, Flow, Input: { rumble() {} } };
    const hctx = { G: Gh, bus, C, Arena, U, Flow, mods, query };
    hostNet.init(hctx); Host.init(hctx);
    let judged = null, hostZero = 0;
    hostNet.onHost = (id, m) => { if (m.t === 'fire' && judged) judged(id, m); Host.onMessage(id, m); };
    hostNet.onPeer = (id, what) => Host.onPeer(id, what);
    const setup = (role) => {
      G.cfg = { ...DEFAULT_CFG, aimAssist: false }; G.profile = { ...newProfile(), name: 'Ada' }; G.profile.cfg = G.cfg;
      resetSelf(G.profile.slots); G.role = role; G.world = 'sim'; G.net = G.net || {};
      G.pose = { ok: false, yaw: 0, pitch: 0, roll: 0, heading: null, fix: null, acc: 999, camera: false, seen: null, anchor: true, err: '' };
    };
    const opening = hostNet.host();
    await clock.run(clock.t + 0.2); await opening;
    const hello = (name) => ({ t: 'hello', pid: name + 'xxxxxxx', name, ver: C.VERSION, slots: ['pulse', 'spark'], mk: [1, 1], skin: 'stock', beam: 'stock', use: [], level: 3 });
    if (view === 'host') { setup('host'); Client.init(hctx); hostNet.onClient = (m) => Client.onMessage(m); }
    Host.open({ mode: 'ffa', mins: 10, world: 'sim', botCount: 0, botLevel: 2, hit: 'both' });
    hostNet.send(view === 'host' ? Client.hello() : hello('Host'));
    // ----- people who only walk: the friend that is watched, and the others. They send what client.js report() sends

    const people = [];
    const person = async (name, where, ph, net = netOf(ph)) => {
      const p = { name, where, net, ph, sendAt: 0, n: 0 };
      if (net !== hostNet) { net.init({ G: { net: {} }, query }); net.hello = () => hello(name); const j = net.join('ABCD'); await clock.run(clock.t + 1.5); await j; }
      p.id = net === hostNet ? 'host' : net.id;
      p.frame = (now) => {
        if (net !== hostNet) net.update(now);
        if (now < p.sendAt) return;
        const l = net.line && net.line(), every = l && l.fast ? 1 / 30 : 1 / 15;
        p.sendAt = p.sendAt + every < now ? now + every : p.sendAt + every;
        const w = p.where(clock.t - 1000), m = { t: 'in', x: Math.round(w.x * 100) / 100, z: Math.round(w.z * 100) / 100, yaw: Math.round(w.yaw * 10) / 10, pitch: Math.round(w.pitch * 10) / 10, w: 'pulse', ads: false, fix: true, acc: 0, seen: null };
        net.send(m);
        if (++p.n % 9 === 0 && live) { net.send({ t: 'fire', w: 'pulse', yaw: m.yaw, pitch: m.pitch, hits: [] }); }
      };
      people.push(p); return p;
    };
    const friend = await person('Friend', walker(seed), phone(52000));
    await person('Cleo', walker(seed + 1, { cx: 14 }), phone(300));
    await person('Dan', walker(seed + 2, { cx: -14 }), phone(8));
    if (view !== 'host') await person('Host', walker(seed + 3, { cz: 12 }), hp, hostNet);
    // ----- my phone
    let mine = hp, myNet = hostNet;
    if (view !== 'host') {
      mine = phone(4321.5); myNet = netOf(mine); setup('guest');
      const gctx = { G, bus, C, Arena, U, Flow, mods: { Net: myNet, Client, Flow, Input: { rumble() {} } }, query };
      myNet.init(gctx); Client.init(gctx); myNet.onClient = (m) => Client.onMessage(m); myNet.hello = () => Client.hello(); myNet.onStatus = (s) => { G.net.status = s; };
      const j = myNet.join('ABCD'); await clock.run(clock.t + 1.5); await j;
      watch = myNet.id;
    } else watch = friend.id;
    // ----- frames, each phone at its own beat
    const out = { t: [], x: [], z: [], yaw: [], tx: [], tz: [], tyaw: [], claims: 0, hits: 0, off: [], late: [], age: [] };
    const inp = () => { G.input = { mx: 0, mz: 0, lookX: 0, lookY: 0, fire: false, ads: false, reload: false, swap: false, gadget: null, gadgetHold: null, board: false, pause: false, touch: false, locked: false }; };
    inp();
    let last = null, shotAt = 0, n = 0;
    const watchFrame = (now) => {
      const dt = last === null ? PS : now - last; last = now;
      G.now = now; G.dt = dt;
      myNet.update(now);
      const v0 = G.players.get(friend.id);
      // I follow the friend with the phone and shoot twice a second
      if (v0 && live && shots) { const s = G.self; s.yaw = U.bearing(s.x, s.z, v0.rx, v0.rz); s.pitch = Math.atan2(1.1 - C.EYE, U.dist2(s.x, s.z, v0.rx, v0.rz)) / U.DEG; s.ammo.pulse = 30; }
      Client.update(dt, now);
      if (view === 'host') Host.update(now);
      const v = G.players.get(friend.id);
      if (!v || !live) return;
      const w = friend.where(clock.t - 1000);
      out.t.push(clock.t); out.x.push(v.rx); out.z.push(v.rz); out.yaw.push(v.ryaw); out.tx.push(w.x); out.tz.push(w.z); out.tyaw.push(w.yaw);
      if (shots && now > shotAt && G.phase === 'play') { shotAt = now + 0.5 + (n++ % 7) * 0.01; seen.push({ t: clock.t, x: v.rx, z: v.rz }); Client.fire(); }
    };
    const seen = [];
    bus.on('shot', (e) => { if (e.mine && live && e.hit && e.hit.id === friend.id) { out.claims++; seen[seen.length - 1].claim = true; } });
    judged = (id, m) => {                                           // when a claim reaches the host: how far is the friend it knows now from what I aimed at?
      if (id !== (view === 'host' ? 'host' : myNet.id) || !live || !(m.hits || []).some((h) => h.id === friend.id)) return;
      const h = Host.H.players.get(friend.id), s = seen.find((q) => q.claim && !q.told); if (!h || !s) return; s.told = true;
      const c = m.hits.find((x) => x.id === friend.id), b = h.trail || [], T = c.at / 1000, J = Math.max(T, Host.H.now - (C.NET ? C.NET.lookBack : 0)), i = b.findIndex((x) => x.t > J);      // the host looks back at its trail, as far as it may (host.js whereAt)
      const at = !Number.isFinite(T) || i < 0 ? h : i === 0 ? b[0] : { x: b[i - 1].x + (b[i].x - b[i - 1].x) * (J - b[i - 1].t) / (b[i].t - b[i - 1].t), z: b[i - 1].z + (b[i].z - b[i - 1].z) * (J - b[i - 1].t) / (b[i].t - b[i - 1].t) };
      out.off.push(Math.hypot(at.x - s.x, at.z - s.z)); out.late.push(clock.t - s.t); if (Number.isFinite(T)) out.age.push(clock.t - T - (hostZero || 0));
    };
    const was = hostNet.toAll; hostNet.toAll = (m, more) => { if (live && m.t === 'ev') for (const e of m.e) if (e.k === 'shot' && e.by === (view === 'host' ? 'host' : myNet.id) && e.hits.some((h) => h.id === friend.id)) out.hits++; was(m, more); };
    beat(mine, watchFrame, 0.0021);
    if (view !== 'host') beat(hp, (now) => { hostNet.update(now); people.find((p) => p.net === hostNet).frame(now); Host.update(now); }, 0.0093);
    people.filter((p) => p.net !== hostNet).forEach((p, i) => beat(p.ph, p.frame, 0.0047 + i * 0.0031));
    for (let i = 0; i < 3; i++) Host.addBot(2);
    if (!Host.start()) throw new Error('the match does not start');
    // nobody who is measured gets hurt or moved by the rules, and every hit counts
    const calm = () => { for (const id of [friend.id, watch, 'host']) { const p = Host.H.players.get(id); if (p) p.hp = 5000; } clock.in(0.03, calm); }; calm();
    await clock.run(clock.t + 12);
    hostZero = clock.t - Host.H.now; live = true; const t0 = clock.t, w0 = peers.wires.find((w) => w.id.endsWith(watch)), b0 = [w0.down.bytes, w0.up.bytes, w0.down.packets];
    await clock.run(t0 + secs);
    live = false;
    // ----- what it was like
    const err = out.t.map((_, i) => Math.hypot(out.x[i] - out.tx[i], out.z[i] - out.tz[i])), yerr = out.t.map((_, i) => Math.abs(wrap(out.yaw[i] - out.tyaw[i])));
    const step = [], ystep = [], jerk = []; let still = 0, moving = 0;
    for (let i = 1; i < out.t.length; i++) {
      const dx = out.x[i] - out.x[i - 1], dz = out.z[i] - out.z[i - 1], d = Math.hypot(dx, dz);
      step.push(d); ystep.push(Math.abs(wrap(out.yaw[i] - out.yaw[i - 1])));
      if (i > 1) jerk.push(Math.hypot(dx - (out.x[i - 1] - out.x[i - 2]), dz - (out.z[i - 1] - out.z[i - 2])));      // how much the step changes from one frame to the next
      const late = Math.max(0, i - 15), tr = Math.hypot(out.tx[i] - out.tx[i - 1], out.tz[i] - out.tz[i - 1]), tl = late ? Math.hypot(out.tx[late] - out.tx[late - 1], out.tz[late] - out.tz[late - 1]) : 0;
      if (Math.min(tr, tl) > 0.017) { moving++; if (d < 0.003) still++; }
    }
    // the delay it is drawn at: the shift of the truth that fits best
    let lag = 0, rest = Infinity;
    for (let k = 0; k < 70; k++) { let s = 0, m = 0; for (let i = 70; i < out.t.length; i += 3) { const a = out.x[i] - out.tx[i - k], b = out.z[i] - out.tz[i - k]; s += a * a + b * b; m++; } s = Math.sqrt(s / m); if (s < rest) { rest = s; lag = k; } }
    return {
      err: mean(err), err95: q(err, 0.95), errMax: q(err, 1), lag: lag / 60, rest, jump: q(step, 1), jump999: q(step, 0.999), jerk: Math.sqrt(mean(jerk.map((j) => j * j))), frozen: still / Math.max(1, moving),
      yerr: mean(yerr), yjump: q(ystep, 1), snap: mean(sizes.snap), snap95: q(sizes.snap, 0.95), snapMax: q(sizes.snap, 1), down: (w0.down.bytes - b0[0]) / secs, up: (w0.up.bytes - b0[1]) / secs, packets: (w0.down.packets - b0[2]) / secs,
      claims: out.claims, hits: out.hits, off: mean(out.off), off95: q(out.off, 0.95), late: mean(out.late), lateMax: q(out.late, 1), age: mean(out.age), age95: q(out.age, 0.95), age99: q(out.age, 0.99), wires: peers.wires.length,
    };
  } finally { Host.close(); undo(); unpage(); }
}

const COLS = [['err', 'error m', 2], ['err95', '95%', 2], ['errMax', 'max', 2], ['lag', 'drawn late s', 3], ['rest', 'wobble m', 3], ['jump', 'jump m', 3], ['frozen', 'frozen %', 1, 100], ['yerr', 'yaw err', 1], ['yjump', 'yaw jump', 1],
  ['snap', 'B/snap', 0], ['snapMax', 'max', 0], ['down', 'B/s down', 0], ['up', 'B/s up', 0], ['claims', 'claims', 0], ['hits', 'counted', 0], ['off', 'judged off m', 2], ['off95', '95%', 2], ['lateMax', 'oldest s', 2]];
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.send && process.env.LINETEST) {
    const o = JSON.parse(process.env.LINETEST);
    const r = await play({ ...o, line: LINES[o.line] }); process.send(r, () => process.exit(0));
  } else {
    const jobs = [];
    for (const view of arg('view', 'guest,host').split(',')) for (const line of arg('lines', Object.keys(LINES).join(',')).split(',')) for (const seed of arg('seeds', '5').split(',')) jobs.push({ view, line, seed: +seed, secs: SECS, src: SRC, noFast: arg('nofast', null) });
    const rows = [];
    const one = async () => { while (jobs.length) { const j = jobs.shift(), n = rows.push(null) - 1; rows[n] = await new Promise((ok, no) => { const c = fork(fileURLToPath(import.meta.url), [], { env: { ...process.env, LINETEST: JSON.stringify(j) } }); let r = null; c.on('message', (m) => { r = m; }); c.on('exit', (code) => (r ? ok({ ...j, ...r }) : no(new Error('failed ' + code)))); }); } };
    await Promise.all([one(), one(), one()]);
    if (args.includes('--json')) console.log(JSON.stringify(rows));
    else {
      console.log(['view', 'line   ', ...COLS.map((c) => c[1])].join(' | '));
      for (const r of rows) console.log([r.view.padEnd(5), r.line.padEnd(7), ...COLS.map(([k, name, d, f]) => (r[k] * (f || 1)).toFixed(d).padStart(name.length))].join(' | '));
    }
  }
}
