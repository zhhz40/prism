// How the numbers play (SPEC 14.2): node tools/balance.cjs [--old <tree>] [--only table|down|wave|arms] [--quick]
// The real Host, Bots and Client run in Node with a fake clock. --old: another checkout of the game to compare with; left
// out, the numbers it gave before the armoury round are used (BEFORE). Fails when a drone takes a standing person down, or a
// typical player clears a wave with the starters, more than 15 % faster or slower than before.
const path = require('path');
const { pathToFileURL } = require('url');
const arg = (k) => { const i = process.argv.indexOf(k); return i < 0 ? null : process.argv[i + 1]; };
const only = arg('--only'), quick = process.argv.includes('--quick'), HERE = path.join(__dirname, '..');
const LIMIT = 0.15, SPACES = ['room', 'yard', 'field'], LEVELS = ['Rookie', 'Veteran', 'Elite'], WAVES = [1, 5, 10];
const BEFORE = { down: [[83.8, 34.2, 18.6], [81.7, 35.4, 19.0], [126.7, 45.9, 22.0]], wave: [[9.9, 26.3, 32.0], [12.0, 34.4, 42.6]] };
const pad = (s, n) => String(s).padStart(n), mean = (a) => a.reduce((x, y) => x + y, 0) / Math.max(1, a.length);

async function game(tree) {
  const load = (f) => import(pathToFileURL(path.join(tree, 'src', f)).href);
  const [C, Arena, U, B, S, St, Ho, Bo, Cl] = await Promise.all(['core/const.js', 'core/arena.js', 'core/util.js', 'core/bus.js', 'core/state.js', 'core/store.js', 'host/host.js', 'host/bots.js', 'client/client.js'].map(load));
  const { G } = S, { Host } = Ho, { Client } = Cl, { bus } = B;
  let T = 100, withClient = true;
  const box = [];
  const Net = { id: 'host', role: 'solo', send: (m) => Host.onMessage('host', m), to: (id, m) => { if (id === 'host') box.push(m); }, toAll: (m) => { box.push(m); } };
  const Input = { rumble() {} };
  function open(set, seed, role = 'solo') {
    Net.role = role;
    if (Host.active) Host.close();
    if (G.phase !== 'home') S.setPhase('home');
    S.resetMatch();
    const ctx = { G, bus, C, Arena, U, Flow: { leave() {} }, mods: { Net, Host, Bots: Bo.Bots, Client, Input }, query: new URLSearchParams('seed=' + seed) };
    G.test = true; G.cfg = { ...St.DEFAULT_CFG, aimAssist: true }; G.profile = { ...St.newProfile(), name: 'Ada' }; G.profile.cfg = G.cfg; S.resetSelf(G.profile.slots);
    Object.assign(G, { role: 'solo', meId: null, origin: null, paused: false, world: set.world });
    Object.assign(G.input, { fire: false, ads: false, touch: true, lookX: 0, lookY: 0, reload: false, swap: false });
    G.pose = { ok: true, yaw: 0, pitch: 0, roll: 0, turn: null, heading: null, fix: null, acc: 999, camera: true, camAspect: 16 / 9, lag: 0, vision: 'off', seen: null, box: null, dark: false, moving: null, anchor: true, err: '' };
    box.length = 0;
    Host.init(ctx); Client.init(ctx);
    Host.open({ mins: 60, hit: 'both', botCount: 0, botLevel: 1, ...set });
    Host.onMessage('host', Client.hello()); drain(); Host.start(); drain();
  }
  function drain() { const list = box.splice(0); if (withClient) for (const m of list) Client.onMessage(m); }
  const DT = 1 / 30;
  function frame(dt = DT) { T += dt; G.now = T; G.dt = dt; if (withClient) Client.update(dt, T); Host.update(T); drain(); G.input.swap = false; G.input.reload = false; }

  /** Seconds one drone needs to down a standing person (healing left out), over many drones with whatever they carry. A friend is in the match, but away: so the drone stays what was picked (alone it follows the player, SPEC 6.3.1: tools/solo.mjs). */
  function down(space, level) {
    withClient = false;
    let secs = 0, hurt = 0;
    for (let seed = 1; seed <= (quick ? 60 : 240); seed++) {
      open({ mode: 'ffa', world: 'ar', space }, seed, 'host'); const pose = () => Host.onMessage('host', { t: 'in', x: 0, z: 0, yaw: 0, pitch: 0, w: 'pulse', fix: true, lat: 52, lon: 13, acc: 5 });
      Host.onMessage('ann', { ...Client.hello(), pid: 'pid-ann-away', name: 'Ann' }); const ann = Host.H.players.get('ann'), gone = () => { ann.seen = Host.H.now - 20; ann.away = true; };
      pose(); Host.onMessage('ann', { t: 'in', x: 0, z: 0, yaw: 0, pitch: 0, w: 'pulse', fix: true, lat: 52, lon: 13, acc: 5 }); Host.addBot(level); Host.start(); const me = Host.H.players.get('host');
      while (Host.H.phase !== 'play') { gone(); pose(); frame(1 / 15); }
      me.guardUntil = 0;
      for (let t = 0; t < 45; t += 1 / 15) { me.seen = Host.H.now; me.away = false; me.hp = 1e6; gone(); frame(1 / 15); hurt += 1e6 - me.hp; }
      secs += 45;
    }
    return secs / hurt * 100;
  }

  /** Mean seconds from the first drone of wave n to the last one tagged, for a typical player with the starters in `space`. */
  function wave(space, n, slots, runs) {
    withClient = true;
    const out = [], rng = U.makeRng(77 + n);
    const gauss = () => rng() + rng() + rng() + rng() + rng() + rng() - 3;       // about +-0.7 rms
    for (let seed = 1; seed <= runs; seed++) {
      open({ mode: 'horde', world: 'ar', space }, seed);
      if (slots) { Host.close(); G.profile.slots = slots; for (const id of slots) G.profile.own['b:' + id] = true; Host.open({ mins: 60, mode: 'horde', world: 'ar', space }); Host.onMessage('host', Client.hello()); drain(); Host.start(); drain(); }
      Host.skipToWave(n);
      let t0 = null, err = [0, 0], on = 0, rest = 0, aim = null, yaw = 0, pitch = 0;
      for (let t = 0; t < 400; t += DT) {
        const me = Host.H.players.get('host'), w = Host.H.ents.wave, s = G.self, inp = G.input;
        me.hp = 100; me.lives = 3;
        if (t0 === null && w && w.n === n) t0 = Host.H.now;
  
        if (t0 !== null && (w.next > 0 || w.pick > 0)) { out.push(Host.H.now - t0); break; }
        // the player: picks whoever is nearest to where they look, turns there, wobbles, fires in short bursts while about on target
        let best = null, low = Infinity;
        for (const v of G.players.values()) {
          if (!v.foe || !v.alive || v.guard || v.perk) continue;
          const off = Math.abs(U.angDiff(U.bearing(s.x, s.z, v.rx, v.rz), yaw)), d = U.dist2(s.x, s.z, v.rx, v.rz), score = off / 60 + d / 12 + (aim === v.id ? -0.8 : 0);
          if (score < low) { low = score; best = v; }
        }
        err[0] += -err[0] * 2.2 * DT + gauss() * 0.62; err[1] += -err[1] * 2.2 * DT + gauss() * 0.4;
        inp.fire = false; inp.ads = false;
        if (best) {
          if (aim !== best.id) { aim = best.id; rest = T + 0.25; }                   // sees them, decides
          const d = Math.max(1, U.dist2(s.x, s.z, best.rx, best.rz)), k = best.boss ? C.bossOf(best.boss).size : 1;
          const want = U.bearing(s.x, s.z, best.rx, best.rz), up = Math.atan2(1.2 * k - C.EYE, d) / U.DEG, turn = U.angDiff(want, yaw);
          yaw = U.wrap360(yaw + U.clamp(turn * 7 * DT, -200 * DT, 200 * DT)); pitch += (up - pitch) * Math.min(1, 7 * DT);
          inp.ads = d > 9;
          const gun = C.WEAPONS[s.weapon], near = d < 5.5, close = s.slots.find((id) => C.WEAPONS[id].pellets > 1);
          if (close && (near ? s.weapon !== close && s.ammo[close] > 0 : s.weapon === close) && !s.reloadUntil && T > on) { inp.swap = true; on = T + 2; }
          const wide = Math.atan2(0.42 * k, d) / U.DEG;
          if (T > rest && Math.abs(turn) < wide + 1.5 && !me.away) { inp.fire = gun.auto || !inp._was; if (gun.auto && s.lastShot > 0 && !inp._hold) { inp._hold = T; } if (inp._hold && T - inp._hold > (d > 9 ? 0.45 : 0.8)) { rest = T + 0.3; inp._hold = 0; } } else inp._hold = 0;
        } else inp._hold = 0;
        inp._was = inp.fire;
        G.pose.yaw = U.wrap360(yaw + err[0]); G.pose.pitch = pitch + err[1];
        frame();
      }
    }
    return mean(out);
  }
  return { C, U, down, wave };
}

const within = (a, b) => Math.abs(a / b - 1) <= LIMIT;
function table(C, U) {
  const secs = (w, n) => { const mag = w.burst ? Math.floor((n - 1) / w.burst) * w.gap + ((n - 1) % w.burst) * w.burstGap : (n - 1) * w.gap; return mag + (w.melee ? 0 : Math.floor((n - 1) / w.mag) * w.reload); };
  const hits = (w, d, zone, shield) => {
    let hp = 100, s = shield, n = 0;
    const on = w.pellets > 1 ? Math.max(1, Math.round(w.pellets * Math.min(1, (Math.atan2(zone === 'head' ? C.HEAD_R : C.BODY_R, d) / U.DEG / w.spreadAds) ** 2))) : 1;
    if (d > w.range) return Infinity;
    while (hp > 1e-9 && n < 99) { n++; const amt = on * w.dmg * C.zoneMul(w, zone) * U.falloffMul(d, w.falloff, w.range), past = s > 0 ? amt * w.pen * C.SHIELD_PEN : 0, soak = Math.min(s, amt - past); s -= soak; hp -= amt - soak; }
    return n;
  };
  const AT = [5, 15, 30, 60], cell = (n) => (n === Infinity ? '-' : n), out = [];
  console.log('Hits to down at ' + AT.join(', ') + ' m (- = out of range; the blade at 2 m); seconds = body, no shield, from the first shot');
  console.log(pad('', 13) + '  body          head          legs          body+80 shield head+80 shield seconds              draw  mag/down');
  for (const id of C.WEAPON_IDS) {
    const w = C.WEAPONS[id], row = (zone, sh) => AT.map((d) => pad(cell(hits(w, w.melee && d === 5 ? 2 : d, zone, sh)), 3)).join('');
    const s = AT.map((d) => { const n = hits(w, w.melee && d === 5 ? 2 : d, 'body', 0); return n === Infinity ? Infinity : secs(w, n); });
    out.push({ id, s });
    console.log(w.name.padEnd(13) + [row('body', 0), row('head', 0), row('legs', 0), row('body', 80), row('head', 80)].map((x) => x.padEnd(14)).join('') + s.map((x) => pad(x === Infinity ? '-' : x.toFixed(2), 5)).join('') + pad(w.draw.toFixed(2), 7) + pad(w.melee ? '-' : (w.mag / hits(w, 5, 'body', 0)).toFixed(1), 6));
  }
  return out;
}

(async () => {
  const now = await game(HERE), old = arg('--old') ? await game(path.resolve(arg('--old'))) : null;
  let bad = 0;
  const line = (name, was, is) => { const ok = within(is, was); if (!ok) bad++; console.log('  ' + name.padEnd(18) + pad(was.toFixed(1), 7) + ' s ->' + pad(is.toFixed(1), 7) + ' s ' + pad(((is / was - 1) * 100).toFixed(0), 5) + ' %' + (ok ? '' : '   OUT')); };
  if (!only || only === 'table') table(now.C, now.U);
  if (!only || only === 'down') {
    console.log('A lone drone downs a standing person (real world)');
    SPACES.forEach((sp, i) => LEVELS.forEach((l, j) => line(sp + ' ' + l, old ? old.down(sp, j + 1) : BEFORE.down[i][j], now.down(sp, j + 1))));
  }
  if (!only || only === 'wave') {
    console.log('A typical player clears a wave with the starters (real world, room / yard)');
    ['room', 'yard'].forEach((sp, i) => WAVES.forEach((n, j) => { const runs = quick ? 4 : 10; line(sp + ' wave ' + n, old ? old.wave(sp, n, null, runs) : BEFORE.wave[i][j], now.wave(sp, n, null, runs)); }));
  }
  if (only === 'arms') console.log('Seconds to clear wave 4 with one blaster (room, yard)');
  if (only === 'arms') for (const id of now.C.GUN_IDS) console.log(id.padEnd(10) + ['room', 'yard'].map((sp) => pad(now.wave(sp, 4, [id, id === 'spark' ? 'pulse' : 'spark'], 4).toFixed(1), 7)).join(''));
  console.log(bad ? bad + ' out of bounds' : 'All within bounds.');
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
