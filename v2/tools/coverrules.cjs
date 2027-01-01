// Real things in the rules (SPEC, real things in the rules), in the browser, for tools/artest.cjs: the made-up room of tools/coverscene.cjs, the game's own
// code after the network. rules: shots over the sofa and into it, at the wardrobe with a bot behind it, grenades against the wall, over the sofa and onto it,
// the old magazine on the floor, a bot that hides and comes back. modes: a whole match alone of each mode with real things on. mixed: two phones, one of them with real things
// and one without. friend: a real person in the camera picture, whose body the depth network sees too (PT_FRIEND=day or dim: one of the two).
// ages: this page and an older one in one match, each as the host once (PT_OLD=folder with the older build's files, PT_AGES=host or guest: which of them is the old one); and the link of each, opened on the other.
// seats: a friend far off with real things of his own: his phone says where a bot is in reach, and the bots come there.
// spot: the same in a Room as the lobby opens it: the camera is the tag check, no phone is asked where it is, and the host holds both friends at one spot.
// K: what artest.cjs lends: { scenario, phonePage, duoLobby, st, until, sleep, withClip }.
const { makeEyesIn, twoPictures, un } = require('./coverscene.cjs');

module.exports = (K) => {
  const { scenario, phonePage, duoLobby, st, until, sleep, withClip } = K, DEG = Math.PI / 180, r2 = (v) => +(+v).toFixed(2);

  /** What one phone can be told to do. Places are metres in its made-up room: x right, z back, the phone at 0, 0; the game may be turned and moved against it. */
  async function phone(page) {
    await page.evaluate(() => {
      const pt = window.__pt, G = pt.G, D = Math.PI / 180, W = window.__r = { shots: [], gadgets: [], booms: [], way: [], fly: null }; pt.G.cfg.arSafety = true;
      W.off = () => (G.pose.yaw - window.__phone.yaw) * D;
      W.game = (x, z) => { const n = W.off(); return [G.self.x + x * Math.cos(n) - z * Math.sin(n), G.self.z + z * Math.cos(n) + x * Math.sin(n)]; };
// every change of what the phone says about its real things, with the reason: { s since the start, ready, why, state, gaps }
      W.states = []; { let was = ''; const t0 = performance.now(); setInterval(() => { const R = pt.mods.Room, d = R.debug ? R.debug() : {}, k = [R.ready ? 'on' : 'off', R.why || d.why || '', R.state, pt.mods.Sensors.gaps, pt.G.phase].join(' '); if (k !== was && W.states.length < 80) { was = k; W.states.push(((performance.now() - t0) / 1000).toFixed(0) + ': ' + k); } }, 50); }
            W.room = (x, z) => { const n = W.off(), a = x - G.self.x, b = z - G.self.z; return [a * Math.cos(n) + b * Math.sin(n), b * Math.cos(n) - a * Math.sin(n)]; };
      const put = (p) => { const q = W.room(p[0], p[2]); return [q[0], p[1], q[1]]; };
      pt.bus.on('shot', (e) => { if (e.mine) W.shots.push({ hit: e.hit ? { kind: e.hit.kind, id: e.hit.id, p: put(e.hit.p), n: [...e.hit.n], real: !!e.hit.real, soft: !!e.hit.soft } : null, len: e.len }); });
      pt.bus.on('gadget', (e) => { const g = { g: e.g, mine: !!e.mine, by: e.by, to: put(e.to), up: e.to[1], raw: [...e.to], knocks: e.knocks ? e.knocks.length : 0, plan: null }; if (e.plan) { g.plan = []; for (let i = 0; i < e.plan.length; i += 3) g.plan.push(put([e.plan[i], e.plan[i + 1], e.plan[i + 2]])); } W.gadgets.push(g); });
      pt.bus.on('boom', (e) => { W.booms.push({ kind: e.kind, p: put(e.p), raw: [...e.p] }); });
      // where the grenade in the picture is, frame by frame
      const see = () => { window.requestAnimationFrame(see); if (!W.fly) return; pt.ctx.R.world.traverse((o) => { if (!/^props-(nade|flash)/.test(o.name) || !o.visible) return; for (let i = 0; i < o.count; i++) { const a = o.instanceMatrix.array, k = i * 16; if (Math.abs(a[k]) + Math.abs(a[k + 1]) + Math.abs(a[k + 2]) > 0.01) W.fly.push(put([a[k + 12], a[k + 13], a[k + 14]])); } }); }; see();
    });
    const F = {
      page,
      cov: () => page.evaluate(() => { const R = window.__pt.mods.Room; return { state: R.state, ready: R.ready, sure: +R.sure.toFixed(2), why: R.why, ask: !!R.ask, phase: window.__pt.G.phase, on: !!window.__pt.G.cfg.cover, can: R.can && R.can.route, camera: !!window.__pt.G.pose.camera, pose: !!window.__pt.G.pose.ok, run: R.debug().run, failed: R.debug().failed, got: window.__cover ? [window.__cover.gets, window.__cover.looks, window.__cover.floors.length] : null }; }),
      // turned 70 degrees a second at most: a jump is what sensors do that slept, and what was seen counts for nothing after it
      glide: async (yaw, pitch, settle = 600) => { await page.evaluate(([y, p]) => new Promise((done) => { const Q = window.__phone, a = [Q.yaw, Q.pitch], t0 = performance.now(), T = Math.max(1, Math.abs(y - a[0]) / 70, Math.abs(p - a[1]) / 70) * 1000; const f = () => { const k = Math.min(1, (performance.now() - t0) / T), e = k * k * (3 - 2 * k); Q.look(a[0] + (y - a[0]) * e, a[1] + (p - a[1]) * e, 0); if (k < 1) setTimeout(f, 16); else done(); }; f(); }), [yaw, pitch]); await F.steady(); await sleep(settle); },
      /** Until the game's own direction has caught up with the phone: it goes by frames, and this machine may draw two a second. A picture taken before would be put beside its place. */
      steady: () => page.evaluate(() => new Promise((done) => { const P = window.__pt.G.pose, t0 = performance.now(); let turn = P.turn, pitch = P.pitch, same = 0; const f = () => { same = Math.abs(P.turn - turn) < 0.05 && Math.abs(P.pitch - pitch) < 0.05 ? same + 1 : 0; turn = P.turn; pitch = P.pitch; if (same >= 5 || performance.now() - t0 > 15000) done(); else requestAnimationFrame(f); }; requestAnimationFrame(f); })),
      aim: (x, y, z, settle) => F.glide(Math.atan2(x, -z) / DEG, Math.atan2(y - 1.62, Math.hypot(x, z)) / DEG, settle),
      /** n more pictures of what the phone sees now. When this machine stood still for more than a second the sensors were away, and the game rightly forgets the room (SPEC 17): then one looks round again, as a player does. */
      looks: async (n = 2) => {
        const more = async () => { const k = await page.evaluate(() => window.__cover.looks); await until(page, (m) => window.__cover.looks >= m, k + n, 20000); await sleep(200); }, gaps = () => page.evaluate(() => window.__pt.mods.Sensors.gaps);
        await more(); for (let i = 0; i < 4 && F.known !== undefined && await gaps() !== F.known; i++) { const [y, p] = await page.evaluate(() => [window.__phone.yaw, window.__phone.pitch]); F.lost++; F.known = await gaps(); await F.around(more); await F.glide(y, p); await more(); }
      },
      around: async (more) => { for (const [y, p] of [[-28, -12], [0, -14], [28, -12], [0, -4]]) { await F.glide(y, p, 200); await more(); } },
      /** The floor look in the 3-2-1, which waits for it: this machine draws a few frames a second. */
      floor: async () => {
        await page.evaluate(() => { if (!window.__pt.mods.Host.H || window.__pt.G.role === 'client') return; const t = setInterval(() => { const H = window.__pt.mods.Host.H, R = window.__pt.mods.Room; if (H.phase === 'countdown' && R.state !== 'on') { H.playAt = H.now + 3.4; window.__pt.G.clock.countdown = 3.4; } else if (H.phase === 'play') clearInterval(t); }, 60); });
        await until(page, () => window.__pt.mods.Room.ask, null, 20000); await F.glide(-30, -32, 400);
        for (let i = 0; i <= 30 && (i <= 5 || await page.evaluate(() => !!window.__pt.mods.Room.ask)); i++) await F.glide(5 - 35 * Math.cos(i * 0.6), -31 + 3 * Math.sin(i), 60);
        const on = await until(page, () => window.__pt.mods.Room.state === 'on', null, 15000); await until(page, () => window.__pt.G.phase === 'play', null, 20000); return on;
      },
      /** Look round once, so that all of the room is known. */
      round: async () => { F.lost = 0; F.known = await page.evaluate(() => window.__pt.mods.Sensors.gaps); for (const [y, p] of [[-28, -12], [0, -14], [28, -12], [0, -4]]) { await F.glide(y, p, 200); await F.looks(2); } },
      me: () => page.evaluate(() => { const s = window.__pt.G.self; return { hp: s.hp, alive: s.alive, energy: s.energy, target: s.target && s.target.id, aim: { ...s.aim } }; }),
      fire: async () => { const k = await page.evaluate(() => { const pt = window.__pt, s = pt.G.self; s.ammo[s.weapon] = Math.max(8, s.ammo[s.weapon]); const n = window.__r.shots.length; pt.mods.Client.fire(); return n; }); await until(page, (n) => window.__r.shots.length > n, k, 4000); await sleep(350); return page.evaluate((n) => window.__r.shots[n] || null, k); },
      /** The grenade button, tapped as a thumb does; then everything there is to know about that throw. */
      toss: async (label) => {
        const k = await page.evaluate(() => { const W = window.__r, H = window.__pt.mods.Host.H; if (H && H.players) for (const q of H.players.values()) if (!q.bot) q.energy = 9; window.__pt.G.self.energy = 9; W.fly = []; const el = document.querySelector('[data-act="g:nade"]'), r = el.getBoundingClientRect(), t = (type) => el.dispatchEvent(new PointerEvent(type, { pointerId: 9, pointerType: 'touch', clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, bubbles: true, cancelable: true })); t('pointerdown'); setTimeout(() => t('pointerup'), 60); return [W.gadgets.length, W.booms.length]; });
        await until(page, (n) => window.__r.gadgets.length > n, k[0], 12000); if (label) { await sleep(500); await label(); } await until(page, (n) => window.__r.booms.length > n, k[1], 12000); await sleep(200);
        return page.evaluate(([a, b]) => { const W = window.__r, fly = W.fly; W.fly = null; return { e: W.gadgets[a] || null, boom: W.booms[b] || null, fly }; }, k);
      },
    };
    return F;
  }
  /** On the host's page: the bot stands at (x, z) of phone F's room, whole and alive. */
  const place = async (host, F, id, x, z, hp = 100) => { const at = await F.page.evaluate(([x, z]) => window.__r.game(x, z), [x, z]); const got = await host.evaluate(([id, at, hp]) => { const H = window.__pt.mods.Host.H, b = id ? H.players.get(id) : [...H.players.values()].find((q) => q.bot); b.x = at[0]; b.z = at[1]; b.hp = hp; b.shield = 0; b.alive = true; b.guardUntil = 0; return b.id; }, [id, at, hp]); await sleep(900); return got; };
  /** How far the middle of a bot's chest is from the line of the shot h, in metres: under 0.2 the shot would have hit him, if nothing stood between. */
  const past = (page, id, h) => page.evaluate(([id, p]) => { const G = window.__pt.G, q = G.players.get(id); if (!q || !p) return 9; const at = window.__r.room(q.rx, q.rz), d = [p[0], p[1] - 1.62, p[2]], l = Math.hypot(...d), b = [at[0], 1.25 - 1.62, at[1]], t = b.reduce((a, v, i) => a + v * d[i] / l, 0); return t > l ? +Math.hypot(...b.map((v, i) => v - d[i] / l * t)).toFixed(2) : 9; }, [id, h && h.hit && h.hit.p]);      // in the measure of the made-up room: the phone stands at 0, 0
  const hpOf = (host, id) => host.evaluate((id) => window.__pt.mods.Host.H.players.get(id).hp, id);
  /** How far the drawn grenade was from the way it was flown, and where it lay last. */
  const off = (t) => { if (!t.e || !t.e.plan || !t.fly || !t.fly.length) return null; let worst = 0; for (const p of t.fly) { let d = 1e9; for (let i = 1; i < t.e.plan.length; i++) { const a = t.e.plan[i - 1], b = t.e.plan[i], v = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = v[0] ** 2 + v[1] ** 2 + v[2] ** 2, k = l > 1e-9 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * v[0] + (p[1] - a[1]) * v[1] + (p[2] - a[2]) * v[2]) / l)) : 0; d = Math.min(d, Math.hypot(p[0] - a[0] - k * v[0], p[1] - a[1] - k * v[1], p[2] - a[2] - k * v[2])); } worst = Math.max(worst, d); } return { worst: r2(worst), last: t.fly[t.fly.length - 1].map(r2), frames: t.fly.length }; };

  async function rules(browser, base) {
    const s = scenario('rules'), E = await makeEyesIn(), p = await phonePage(browser, base + '&seed=5', { gps: false }), { page } = p; await E.put(page); const F = await phone(page);
    await page.evaluate(() => { const pt = window.__pt; window.__tick = pt.mods.Bots.tick; pt.mods.Bots.tick = () => {}; pt.mods.Room.turnOn(); setInterval(() => { const H = pt.mods.Host.H; if (H.ents) H.ents.drops.length = 0; }, 100); return pt.mods.Flow.practice({ mode: 'ffa', world: 'ar', botCount: 1, botLevel: 3, mins: 30, space: 'room' }); });
    s.check('real things are on', await F.floor(), await F.cov()); await F.round();

    // ---- shots
    // PT_PART=shots, nades or bot runs that part alone: together they take four minutes
    const only = process.env.PT_PART || '', part = (n) => !only || only === n; let id = null, h, hp, t; if (part('shots')) {
    id = await place(page, F, null, -0.6, -4.9); await F.aim(-0.6, 1.5, -4.9); await F.looks(2); h = await F.fire(); hp = await hpOf(page, id);
    s.check('over the sofa: head and chest of the bot behind it can be hit', h && h.hit && h.hit.id === id && hp < 100, { h, hp }); await s.shot(page, 'over');
    await place(page, F, id, -0.6, -4.9); await F.aim(-0.6, 0.5, -2.9); await F.looks(2); const who = (await F.me()).target; h = await F.fire(); hp = await hpOf(page, id);
    s.check('into the sofa: it ends on its front, no tag, no name in the sights', h && h.hit && h.hit.kind === 'world' && h.hit.real && Math.abs(h.hit.p[2] + 2.9) < 0.2 && h.hit.n[2] > 0.7 && hp === 100 && !who, { h, hp, who }); for (let i = 0; i < 3; i++) { await F.glide(Math.atan2(-0.6 + i * 0.25, 2.9) / DEG, -21 + i, 100); await F.fire(); } await s.shot(page, 'into');
    await F.aim(2.1, 1.3, -2.7); await F.looks(2); await place(page, F, id, 3.1, -4.0); h = await F.fire(); hp = await hpOf(page, id); let by = await past(page, id, h); const mask = await page.evaluate((id) => { const pt = window.__pt, q = pt.G.players.get(id), R = pt.mods.Room; return { share: +R.share({ x: q.rx, z: q.rz }).toFixed(2), sure: R.sure, off: +(pt.G.pose.turn - window.__phone.yaw).toFixed(1) }; }, id);
    s.check('at the wardrobe with the bot behind it: the wardrobe takes the shot', h && h.hit && h.hit.real && Math.abs(h.hit.p[2] + 2.7) < 0.2 && hp === 100 && by < 0.3, { h, hp, by, mask }); await s.shot(page, 'wardrobe');

    }
    if (part('nades')) {
    // ---- grenades
    id = await place(page, F, id, 3.2, 1.5); await F.aim(-2.6, 1.5, -6.2); await F.looks(3); t = await F.toss(() => s.shot(page, 'throw')); let far = t.e && t.e.plan ? Math.min(...t.e.plan.map((q) => q[2])) : 0;
    // where this phone believes the wall is, at five heights on the way of the throw (the made-up wall stands at z -6.2)
    const believed = await page.evaluate(() => { const pt = window.__pt, G = pt.G, M = pt.mods.Room.memory; return [1.5, 1.2, 0.9, 0.6, 0.3].map((y) => { const x = -2.6 - G.self.x, h = y - 1.62, z = -6.2 - G.self.z, l = Math.hypot(x, h, z), A = (pt.mods.Room.turn || 0), k = M.know(x / l, h / l, z / l, M.out); return [y, +(G.self.z + z / l * k.m).toFixed(2), +k.trust.toFixed(2), A]; }); });
    s.check('against the wall: it reaches it, comes back and lies before it', t.e && t.e.plan && far < -5.8 && far > -6.5 && t.e.to[2] > far + 0.15 && t.e.up < 0.1, { far: r2(far), to: t.e && t.e.to.map(r2), knocks: t.e && t.e.knocks, plan: t.e && t.e.plan && t.e.plan.filter((q, i) => i % 6 === 0).map((q) => q.map(r2)), believed });
    s.check('it goes off where it lay, and the picture showed that way', t.boom && t.e && Math.hypot(t.boom.p[0] - t.e.to[0], t.boom.p[2] - t.e.to[2]) < 0.05 && off(t) && off(t).worst < 0.06, { boom: t.boom && t.boom.p.map(r2), off: off(t) });
    await F.aim(-0.6, 0.85, -3.35); await F.looks(2); t = await F.toss(() => sleep(700).then(() => s.shot(page, 'lies'))); s.check('onto the sofa: it stays up there', t.e && Math.abs(t.e.up - 0.85) < 0.2 && t.e.to[2] < -2.8 && t.e.to[2] > -3.9 && t.boom && Math.abs(t.boom.raw[1] - t.e.up - 0.5) < 0.02 && off(t).worst < 0.06, { to: t.e && t.e.to.map(r2), boom: t.boom && t.boom.raw.map(r2), off: off(t) });
    await place(page, F, id, -0.6, -5.2); await F.aim(-0.6, 1.0, -5.2); await F.looks(2); t = await F.toss(); hp = await hpOf(page, id);
    s.check('over the sofa: it falls behind it and gets the bot there', t.e && t.e.to[2] < -3.75 && t.e.up < 0.1 && hp < 100, { to: t.e && t.e.to.map(r2), hp });
    await place(page, F, id, 2.1, -4.3); await F.aim(2.1, 0, -1.9); await F.looks(2); t = await F.toss(); hp = await hpOf(page, id);
    s.check('before the wardrobe: the bot behind it is spared', t.e && t.e.to[2] > -2.7 && t.boom && hp === 100, { to: t.e && t.e.to.map(r2), hp });

    // ---- the old magazine falls into the room
    await F.glide(0, -10); const before = await page.evaluate(() => { const pt = window.__pt, s = pt.G.self; s.ammo[s.weapon] = 3; return { hp: s.hp, alive: s.alive, prime: s.prime.on, reload: pt.mods.Client.reload() }; });
    // it is asked in every frame until it lies still: how many frames a second this machine draws must not decide
    const { y, rest, ways } = await page.evaluate(() => new Promise((done) => { const t0 = performance.now(), ways = []; let y = null, was = null, same = 0; const f = () => { let m = null; window.__pt.ctx.R.scene.traverse((o) => { if (o.name === 'cases-mag' && o.visible && o.count) m = +o.instanceMatrix.array[13].toFixed(4); }); if (m !== null) { if (y === null) y = m; if (ways.length < 60) ways.push(m); same = m === was ? same + 1 : 0; was = m; } if (same >= 4 || performance.now() - t0 > 20000 || (y !== null && m === null)) done({ y, rest: was, ways }); else requestAnimationFrame(f); }; f(); }));
    s.check('the old magazine lands on the floor of the room and lies there', y !== null && rest !== null && rest > 0 && rest < 0.06, { y, rest, ways, before });

    }
    if (part('bot')) {
    // ---- a bot that hides and comes back
    id = await place(page, F, id, 0.9, -2.4, 34); await F.aim(1.2, 1.2, -3); await F.looks(2);
    // ten times a second: when, does the player see him, what he is about, where, how much of him shows, does he hide behind something low
    await page.evaluate((id) => {
      const pt = window.__pt, H = pt.mods.Host.H, b = H.players.get(id), L = window.__log = []; b.lastHurtBy = [...H.players.values()].find((q) => !q.bot).id; b.lastHurt = H.now; pt.mods.Bots.tick = window.__tick;
      setInterval(() => {
        const q = H.players.get(id); if (!q) return; if (q.alive) q.hp = Math.min(q.hp, 60); const me = [...H.players.values()].find((v) => !v.bot), c = q.ai && q.ai.rc, R = pt.mods.Room; me.hp = 100; me.alive = true;
        L.push({ t: +H.now.toFixed(2), seen: R.meets(q.x, q.z), mode: c && c.mode || '', at: window.__r.room(q.x, q.z).map((v) => +v.toFixed(1)), share: +R.share({ x: q.x, z: q.z }).toFixed(2), half: !!(c && c.half), hp: Math.round(q.hp), on: R.state, shot: +(+(q.ai && q.ai.shotAt) || 0).toFixed(2), lvl: q.ai && q.ai.lvl ? q.ai.lvl.id : -1 });
      }, 100);
    }, id);
    // the rule (src/room/plan.js): where he waits at most a quarter of him shows, behind something low at most two thirds; then he comes out and fires (behind something low he just stands up and fights on over it: no step to the side, so no 'shoot')
    const hid = (q) => q.mode === 'wait' && q.share <= (q.half ? 0.67 : 0.25); const came = (L, i) => i >= 0 ? L.slice(i).find((q) => q.seen && q.shot > L[i].t && (q.mode === 'shoot' || !q.mode)) || null : null;
    const log = () => page.evaluate(() => window.__log); for (const end = Date.now() + 60000; Date.now() < end;) { const l = await log(); if (came(l, l.findIndex(hid))) break; await sleep(500); } await sleep(4000);
    const L = await log(), walk = L.filter((q, i) => !i || q.mode !== L[i - 1].mode || q.on !== L[i - 1].on).map((q) => [q.t, q.mode, ...q.at, q.hp, q.share, q.on, q.lvl].join(' ')).slice(0, 40), first = L.findIndex(hid), out = came(L, first); let run = 0, most = 0; for (let i = 1; i < L.length; i++) { run = L[i].seen ? 0 : run + L[i].t - L[i - 1].t; most = Math.max(most, run); }
    s.check('a hurt bot steps behind a real thing, comes out again and shoots; he is never out of sight for long', first >= 0 && !!out && most < 9, { hid: L[first], out, unseen: r2(most), modes: [...new Set(L.map((q) => q.mode))], waits: L.filter((q) => q.mode === 'wait').length, last: L.slice(-1), walk }); await s.shot(page, 'hides');
    }
    s.notes.push('stood still and looked round again: ' + F.lost); s.notes.push('real things: ' + (await page.evaluate(() => window.__r.states)).join(' | ')); const a = await st(page); s.check('no errors', !a.errors.length && !p.errors.length, [a.errors, p.errors]); await p.ctx.close(); return s;
  }

  /** Runs in the page: a player who turns the phone as a person does (never faster than 70 degrees a second), at the nearest bot he can see, and shoots; with none in sight he looks round. */
  function player() {
    const pt = window.__pt, G = pt.G, D = Math.PI / 180, wrap = window.__a.wrap, W = window.__who = { seen: 0, all: 0, unseen: 0, most: 0, on: true, tags: 0, hidden: new Map() }; let last = performance.now(), way = 1;
    pt.bus.on('kill', (e) => { if (e.mine) W.tags++; });
    setInterval(() => {
      const now = performance.now(), dt = Math.min(0.2, (now - last) / 1000); last = now; if (G.phase !== 'play' || !G.self.alive) return; const Q = window.__phone, R = pt.mods.Room, off = wrap(G.pose.yaw - Q.yaw); let best = null, bd = 1e9, live = 0, open = 0;
      for (const q of G.players.values()) { if (q.isMe || !q.foe || !q.alive || q.perk) continue; live++; const vis = !R.ready || R.share(q) > 0.15; if (vis) open++; const h = vis ? 0 : (W.hidden.get(q.id) || 0) + dt; W.hidden.set(q.id, h); W.most = Math.max(W.most, h); if (!vis) continue; const d = Math.hypot(q.rx - G.self.x, q.rz - G.self.z), turn = Math.abs(wrap(Math.atan2(q.rx - G.self.x, -(q.rz - G.self.z)) / D - G.self.yaw)); if (d + turn * 0.05 < bd) { bd = d + turn * 0.05; best = q; } }
      if (live) { W.all += dt; if (!open) W.unseen += dt; else W.seen += dt; } let yaw = Q.yaw + way * 40, pitch = -8; if (Q.yaw > 60) way = -1; else if (Q.yaw < -60) way = 1;
      if (best) { const dx = best.rx - G.self.x, dz = best.rz - G.self.z; yaw = Q.yaw + wrap(Math.atan2(dx, -dz) / D - off - Q.yaw); pitch = Math.atan2(1.15 - 1.62, Math.hypot(dx, dz)) / D; }
      const m = 70 * dt, c = (v) => Math.max(-m, Math.min(m, v)); Q.look(Q.yaw + c(yaw - Q.yaw), Q.pitch + c(pitch - Q.pitch), 0); const s = G.self;
      if (!W.on || !best) return; if (s.ammo[s.weapon] <= 0 && !(s.reloadUntil > G.now)) pt.mods.Client.reload(); else if (Math.abs(wrap(yaw - Q.yaw)) < 3) pt.mods.Client.fire();
    }, 40);
  }
  async function modes(browser, base, only) {
    const s = scenario('modes');
    for (const mode of only || ['ffa', 'team', 'zone', 'horde']) {      // PT_PART=ffa, team, zone or horde: that one alone
      if (process.env.PT_PART && process.env.PT_PART !== mode) continue;
      const E = await makeEyesIn(), p = await phonePage(browser, base + '&seed=8', { gps: false }), { page } = p; await E.put(page); const F = await phone(page);
      await page.evaluate((mode) => { const pt = window.__pt; pt.mods.Room.turnOn(); return pt.mods.Flow.practice({ mode, world: 'ar', botCount: mode === 'team' || mode === 'zone' ? 4 : 3, botLevel: 2, mins: 1, space: 'room' }); }, mode);
      const on = await F.floor(); await page.evaluate(player); const t0 = Date.now(); let shot = false;
      while (Date.now() - t0 < 230000 && (await page.evaluate(() => window.__pt.G.phase)) === 'play') { await sleep(2000); if (!shot && Date.now() - t0 > 25000) { shot = true; await s.shot(page, mode); } if (mode === 'horde' && Date.now() - t0 > 60000) await page.evaluate(() => { window.__who.on = false; }); }
      const over = await until(page, () => ['end', 'results'].includes(window.__pt.G.phase) || !!(document.getElementById('endTitle') && document.getElementById('endTitle').getClientRects().length), null, 10000), a = await st(page), w = await page.evaluate(() => { const W = window.__who; return { seen: +W.seen.toFixed(1), unseen: +W.unseen.toFixed(1), most: +W.most.toFixed(1), tags: W.tags, state: window.__pt.mods.Room.state, foeShots: window.__a.foe.shots, hurt: window.__a.mine.hurt }; });
      s.check(`${mode}: real things on, the whole match runs to its end`, on && over, { on, phase: a.phase, secs: Math.round((Date.now() - t0) / 1000) }); s.check(`${mode}: bots are hit, and they shoot`, w.tags > 0 && w.foeShots > 0, w);
      s.check(`${mode}: somebody is in sight most of the time, nobody is gone for long`, w.seen > w.unseen * 2 && w.most < 15, w); s.check(`${mode}: no errors`, !a.errors.length && !p.errors.length, [a.errors, p.errors]); s.notes.push(mode + ' ' + JSON.stringify(w)); await p.ctx.close();
    }
    return s;
  }

  async function mixed(browser, base) {
    // the made-up network comes before the lobby asks whether this phone can do it: for that the game tries the processor for 12 ms, a busy machine fails, and it asks only once
    const s = scenario('mixed'), E = await makeEyesIn(); let d; try { d = await duoLobby(browser, base, { mode: 'ffa', world: 'ar', hit: 'gps', mins: 10, lives: 0 }, { drone: 1, before: (q) => E.put(q) }); } catch (e) { s.check('the lobby opens', false, String(e && e.message || e).split('\n')[0]); return s; }
    const host = d.a.page, page = d.page; await page.evaluate(() => { window.__pt.mods.Room.turnOn(); }); const F = await phone(page), G = await phone(host); await host.evaluate(() => { const pt = window.__pt; window.__tick = pt.mods.Bots.tick; pt.mods.Bots.tick = () => {}; setInterval(() => { pt.mods.Host.H.ents.drops.length = 0; }, 100); return pt.mods.Flow.start(); });
    // nobody waits for the floor look among friends: he does it in the 3-2-1 or while he plays
    await page.bringToFront(); await until(page, () => window.__pt.G.phase === 'play' || window.__pt.G.phase === 'countdown', null, 20000); for (let i = 0; i <= 40 && (await F.cov()).state !== 'on'; i++) await F.glide(5 - 35 * Math.cos(i * 0.6), -31 + 3 * Math.sin(i), 60);
    await until(page, () => window.__pt.G.phase === 'play', null, 20000); s.check('the guest has real things, the host has none', (await F.cov()).state === 'on' && (await G.cov()).state !== 'on', [await F.cov(), await G.cov()]); await F.round();
    const guest = await page.evaluate(() => window.__pt.G.meId), veil = () => host.evaluate((g) => { const v = window.__pt.mods.Host.H.players.get(g).veil; return v ? [...v] : []; }, guest); await host.evaluate(() => { for (const q of window.__pt.mods.Host.H.players.values()) q.guardUntil = 0; });
    let id = await place(host, F, null, 3.1, -4.0); await F.aim(2.1, 1.3, -2.7); await F.looks(2); let v = []; const t0 = Date.now(); while (Date.now() - t0 < 8000) { v = await veil(); if (v.includes(id)) break; await sleep(150); }
    s.check('the host hears which bot the guest cannot see', v.includes(id), v.includes(id) ? v : { v, guest: await page.evaluate((id) => { const pt = window.__pt, q = pt.G.players.get(id), R = pt.mods.Room; return { phase: pt.G.phase, bot: q && [q.rx, q.rz], share: q ? R.share({ x: q.rx, z: q.rz }) : null, high: q ? R.hides(q.rx, 1.2, q.rz) : null, state: R.state, sure: R.sure }; }, id) }); s.notes.push('heard after ms: ' + (Date.now() - t0));
    let h = await F.fire(), hp = await hpOf(host, id); const by = await past(page, id, h); s.check('the guest shoots the wardrobe, not the bot behind it', h && h.hit && h.hit.real && hp === 100 && by < 0.3, { h, hp, by }); await s.shot(page, 'guest');
    const saw = await host.evaluate((id) => { const v = window.__pt.G.players.get(id); return v ? { alive: v.alive, x: v.rx } : null; }, id); s.check('for the host that bot is where it was', saw && saw.alive, saw);
    await place(host, F, id, -0.6, -2.1); await F.glide(-10, -8); await sleep(1300); v = await veil(); s.check('stepped out: he sees it again', !v.includes(id), v);
    await place(host, F, id, 3, 2); await F.aim(-0.6, 0.85, -3.35); await F.looks(2); const n0 = await host.evaluate(() => [window.__r.gadgets.length, window.__r.booms.length]), t = await F.toss(); await sleep(400); const got = await host.evaluate(([a, b]) => ({ e: window.__r.gadgets[a] || null, boom: window.__r.booms[b] || null }), n0), near = (a, b, m) => a && b && Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < m;
    s.check('his grenade lies on his sofa, on both phones at the same place and height', t.e && t.e.up > 0.6 && got.e && near(t.e.raw, got.e.raw, 0.03) && t.boom && got.boom && near(t.boom.raw, got.boom.raw, 0.011), { his: t.e && t.e.raw, host: got.e && got.e.raw, booms: [t.boom && t.boom.raw, got.boom && got.boom.raw] });
    // the host, without real things, plays as always: the bot in the open and his shot at it
    await place(host, G, id, 0.5, -3); await host.bringToFront(); await G.aim(0.5, 1.2, -3, 900); h = await G.fire(); hp = await hpOf(host, id); s.check('the host hits as he always did', h && h.hit && h.hit.id === id && !h.hit.real && hp < 100, { h, hp });
    await host.evaluate((g) => { window.__pt.mods.Bots.tick = window.__tick; const V = window.__visit = { sent: false, met: false }; setInterval(() => { for (const b of window.__pt.mods.Host.H.players.values()) { const c = b.bot && b.ai && b.ai.rc; if (c && c.to === g) { V.sent = true; V.met = V.met || c.met; } } }, 100); }, guest);
    // the only bot stands beside the host, 12 m from the friend. Until the friend has looked that way nothing is known there and the bot shows; then his wall hides the bot,
    // for 2 s there is nobody to be seen, and the bot has to come over (visits in bots.js)
    await place(host, G, id, 0.5, -3); const from = await page.evaluate((id) => { const pt = window.__pt, q = pt.G.players.get(id), R = pt.mods.Room; return { share: q ? R.share({ x: q.rx, z: q.rz }) : null, state: R.state }; }, id);
    await page.bringToFront(); await page.evaluate(player); const t1 = Date.now(); await until(host, () => window.__visit.met, null, 45000); const came = Math.round((Date.now() - t1) / 100) / 10, first = await page.evaluate(() => +window.__who.seen.toFixed(1)); await sleep(20000); const a = await st(host), b = await st(page), w = await page.evaluate(() => { const W = window.__who; return { seen: +W.seen.toFixed(1), unseen: +W.unseen.toFixed(1), most: +W.most.toFixed(1), tags: W.tags }; }); const visit = await host.evaluate(() => window.__visit), why = await host.evaluate(() => { const H = window.__pt.mods.Host.H; return { phase: H.phase, lives: H.set.lives, result: H.result ? { reason: H.result.reason, winner: H.result.winner } : null }; }); s.notes.push(JSON.stringify(w)); await s.shot(page, 'play');
    s.check('a friend who sees nobody is visited by the only bot, and gets to see him', w.most > 2 && visit.sent && visit.met && w.seen - first > 1, { from, came, first, ...visit, ...w });
    s.check('half a minute of play: both still in it', a.phase === 'play' && b.phase === 'play', [a.phase, b.phase, w, why]); s.check('no errors on either', !a.errors.length && !b.errors.length && !d.a.errors.length && !d.berr.length, [a.errors, b.errors, d.a.errors, d.berr]); await d.a.ctx.close(); return s;
  }
  /** A person in the camera picture (the clip shows them 4.6 m away), found by the real finder; for the depth network their body is one more thing of the made-up room, before a wall. */
  const WITH_BODY = { box: [-3.6, 0, -6.8, 3.6, 2.6, 2.5], things: [{ name: 'friend', at: [-0.27, 0, -4.8, 0.27, 1.76, -4.45] }] };
  async function friend(_, base) {
    const s = scenario('friend');
    for (const [how, clip, light] of [['day', 'person', 120], ['dim', 'dusk', 50]]) {
      if (process.env.PT_FRIEND && process.env.PT_FRIEND !== how) continue; const browser = await withClip(clip), tag = how + ': ';
      try {
        const E = await makeEyesIn(WITH_BODY); E.how.light = light; const d = await duoLobby(browser, base, { mode: 'ffa', world: 'ar', hit: 'both', mins: 10, lives: 1 }, { drone: 1, metres: 4.6, vision: true, first: (q) => E.put(q) }), page = d.a.page;
        await page.evaluate(() => { const pt = window.__pt; pt.G.cfg.arSafety = true; pt.mods.Sensors.vision.slowMs = 1e9; pt.mods.Bots.tick = () => {}; pt.mods.Room.turnOn(); setInterval(() => { const H = pt.mods.Host.H; if (H.ents) H.ents.drops.length = 0; for (const q of H.players ? H.players.values() : []) q.energy = 0; }, 100); });      // no energy: no gadget to set down, so the player's own aim ring is not on the floor, half behind the friend's legs (it is drawn, but not over them)
        const F = await phone(page); await page.bringToFront(); await page.evaluate(() => window.__pt.mods.Flow.start()); s.check(tag + 'real cover is on in a match with a friend', await F.floor(), await F.cov()); await F.round();
        await page.evaluate(() => { for (const q of window.__pt.mods.Host.H.players.values()) q.guardUntil = 0; }); const id = await place(page, F, null, 3, 2); await F.glide(0, -6); await F.looks(2);
        const seen = await until(page, () => window.__pt.G.pose.seen === true && window.__pt.mods.Lock.id && window.__pt.mods.Lock.k > 0.9, null, 40000), who = () => page.evaluate(() => { const pt = window.__pt, G = pt.G, f = [...G.players.values()].find((q) => q.name === 'BRAVO'), M = pt.mods.Room, v = pt.mods.Sensors.vision, h = pt.mods.Host.H.players.get(f.id); return { friend: f.id, lock: pt.mods.Lock.id, target: G.self.target && G.self.target.id, hp: h.hp, alive: h.alive, lives: h.lives, body: +(M.wall([0, -0.1, -0.995], 60, { n: [0, 0, 0] }) || 0).toFixed(2), luma: v.luma, dark: G.pose.dark, room: [M.state, M.ready, M.sure], night: pt.mods.Engine.night() }; });
        let w = await who(); s.check(tag + 'the camera has the friend in the sights, and the network has their body as a thing 4.4 m away', seen && w.lock === w.friend && w.target === w.friend && Math.abs(w.body - 4.5) < 0.35, w);
        /** Everything the game draws over the friend, with real cover and without it: how many points it has, and how many the friend's own body takes away. The bot is far off to the side. */
        const over = async () => { const P = await page.evaluate(twoPictures, { id: null, light: true }), A = un(P.bare), B = un(P.cut); let all = 0, gone = 0; const box = [1e4, 1e4, 0, 0]; for (let i = 0; i < A.length; i++) if (A[i] > 40) { all++; if (B[i] < A[i] - 40) { gone++; const x = i % P.w, y = Math.floor(i / P.w); box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); } } return gone ? { all, gone, box, of: [P.w, P.h] } : { all, gone }; };
        const why = () => page.evaluate(() => { const L = window.__pt.mods.Lock, p = window.__pt.G.pose, b = p.box; return { tooClose: L.near, lock: L.id, k: +(L.k || 0).toFixed(2), seen: p.seen, span: b && +(b.span || 0).toFixed(2), wide: b && +(b.w / b.h).toFixed(2), away: b && +(b.away || 0).toFixed(2) }; });
        let o = await over(); if (o.all <= 200) o.why = await why(); s.check(tag + 'their name and what else is drawn over them is whole', o.all > 200 && o.gone <= o.all * 0.02, o); await s.shot(page, how + '-seen');
        // the bot goes and stands behind the friend; PT_PART=shots leaves this out, PT_PART=looks what comes after it (the whole takes about 110 s on a busy machine)
        if (process.env.PT_PART !== 'shots') { await place(page, F, id, 0.05, -5.9); await F.looks(2); await sleep(300); const j = await E.judge(page, id, { edge: 3 }); s.check(tag + 'a bot behind the friend is hidden by the friend, and stands out on both sides of them', j.hid > 300 && j.shown < j.hid * 0.08 && j.open > 0 && j.cut < j.open * 0.1, j); await s.shot(page, how + '-bot-behind'); await place(page, F, id, 3, 2); }
        if (process.env.PT_PART === 'looks') { const e = await st(page); s.check(tag + 'no errors so far', !e.errors.length && !d.a.errors.length, [e.errors, d.a.errors]); continue; }
        const n0 = await page.evaluate(() => window.__r.shots.length); let h = await F.fire(); w = await who(); s.check(tag + 'the shot hits the friend, not a thing', h && h.hit && h.hit.kind === 'player' && h.hit.id === w.friend && !h.hit.real && w.hp < 100, { h, w }); await sleep(60); await s.shot(page, how + '-hit'); o = await over(); s.check(tag + 'and the light of the hit is whole too', o.gone <= o.all * 0.03, o);
        for (let i = 0; i < 14 && (await who()).alive; i++) { await F.fire(); } w = await who(); s.check(tag + 'they are tagged out', !w.alive, w); const out = await page.evaluate(() => window.__pt.G.now); await until(page, (t) => window.__pt.G.now > t + 1.5, out, 9000);
        const sign = await until(page, () => { const L = window.__pt.mods.Lock; return L.out !== null && L.k > 0.9; }, null, 6000); o = await over(); await s.shot(page, how + '-out'); s.check(tag + 'the OUT sign over them is whole', sign && o.all > 600 && o.gone <= o.all * 0.02, { sign, ...o });
        const real = await page.evaluate((n) => window.__r.shots.slice(n).filter((q) => q.hit && q.hit.real).length, n0); s.check(tag + 'no shot at them left a mark on a real thing', real === 0, real);
        const a = await st(page), b = await st(d.page); s.check(tag + 'no errors on either', !a.errors.length && !b.errors.length && !d.a.errors.length && !d.berr.length, [a.errors, b.errors, d.a.errors, d.berr]); s.notes.push(tag + JSON.stringify(w));
      } catch (e) { s.check(tag + 'ran to the end', false, String(e && e.stack || e).split('\n').slice(0, 3)); } finally { await browser.close(); }
    }
    return s;
  }
  /** Somebody still has the page of last week open. Whoever is the host: both play, both are tagged, and the page with real things keeps them to itself where the host does not understand them (a page
   *  from before real cover); a newer old page understands them, and they work. */
  async function ages(browser, base) {
    const s = scenario('ages'), dir = process.env.PT_OLD || ''; if (!dir) { s.notes.push('no older build: PT_OLD=folder'); return s; }
    for (const old of ['host', 'guest']) {
      if (process.env.PT_AGES && process.env.PT_AGES !== old) continue; const tag = 'old page as ' + old + ': ', E = await makeEyesIn(); let d;
      const mine = old === 'host' ? { before: (q) => E.put(q) } : { first: (q) => E.put(q) };
      try { d = await duoLobby(browser, base, { mode: 'ffa', world: 'ar', hit: 'gps', mins: 10, lives: 0 }, { drone: 1, metres: 6, ...mine, [old + 'Dist']: dir }); } catch (e) { s.check(tag + 'they meet in a lobby', false, String(e && e.message || e).split('\n')[0]); continue; }
      const host = d.a.page, guest = d.page, me = old === 'host' ? guest : host, other = old === 'host' ? host : guest; const knows = await other.evaluate(() => !!window.__pt.mods.Room), alone = old === 'host' && !knows;      // older than real cover, or only older
      s.check(tag + 'they meet in a lobby' + (knows ? '' : ', one with real things in the game and one without'), await me.evaluate(() => !!window.__pt.mods.Room), null); s.notes.push('the old page ' + (knows ? 'has' : 'has no') + ' real cover');
      { // the link the host sends, tapped on a third phone that has the other page: it must lead into this game there too (a page from before the invitation reads "#CODE" behind the address and nothing else)
        const link = await host.evaluate(async () => { let url = ''; Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (t) => { url = t; } } }); const b = document.getElementById('btnCopy'); if (b) b.click(); for (let i = 0; i < 60 && !url; i++) await new Promise((r) => setTimeout(r, 50)); return url; }).catch(() => ''), u = link ? new URL(link) : null;
        const third = u ? await phonePage(browser, base + '&local=1' + (u.search.length > 1 ? '&' + u.search.slice(1) : '') + u.hash, { gps: false, dist: old === 'guest' ? dir : undefined }).catch(() => null) : null;
        const got = third ? await third.page.evaluate(() => { const f = document.getElementById('joinCode'), t = document.querySelector('.sc-inv-title'); return { field: f ? f.value : null, invite: !!document.querySelector('.sc-invited'), title: t ? t.textContent : '' }; }) : null;
        const invited = !!got && got.invite && /invited|wants to play/.test(got.title) && u.hash === '#' + d.code;      // a page from before the invitation puts the code into its Join field
        s.check(tag + (old === 'guest' ? 'the link the new page sends is read by the old one: it opens the invitation, or the code stands in its Join field' : 'the link the old page sends opens the invitation on the new one'), invited || (old === 'guest' && !!got && got.field === d.code), { link, got }); if (third) await third.ctx.close(); }
      await me.evaluate(() => { const pt = window.__pt; pt.mods.Room.turnOn(); pt.G.cfg.arSafety = true; Object.defineProperty(pt.G.pose, 'dark', { get: () => true, set() {}, configurable: true }); }); await host.evaluate(() => { const pt = window.__pt; pt.mods.Bots.tick = () => {}; setInterval(() => { pt.mods.Host.H.ents.drops.length = 0; }, 100); return pt.mods.Flow.start(); });
      const F = await phone(me), play = (q) => until(q, () => window.__pt.G.phase === 'play', null, 25000); await me.bringToFront(); if (old === 'guest') await F.floor(); s.check(tag + 'both play', await play(host) && await play(guest), [(await st(host)).phase, (await st(guest)).phase]);
      for (let i = 0; old === 'host' && (alone ? i < 14 : i <= 40 && (await F.cov()).state !== 'on'); i++) await F.glide(5 - 35 * Math.cos(i * 0.6), -31 + 3 * Math.sin(i), 60); await sleep(800); const c = await F.cov();
      if (alone) s.check(tag + 'my real things stay out of a match whose host does not know them, and nobody asks me for the floor', !c.ready && c.state !== 'on' && !c.ask, c); else s.check(tag + 'my real things work', c.ready && c.state === 'on', c);
      await host.evaluate(() => { for (const q of window.__pt.mods.Host.H.players.values()) { q.guardUntil = 0; if (q.bot) { q.x = 9; q.z = 9; } } }); const by = old === 'host' ? [180, 0] : [0, 180];      // where each of them looks to see the other: the guest stands in the north
      const fight = async (from, to, yaw) => { await from.bringToFront(); await from.evaluate((y) => window.__phone.look(y, 0, 0), yaw); await sleep(900); for (let i = 0; i < 40 && (await st(to)).mine.deaths === 0; i++) { await from.evaluate(() => { const g = window.__pt.G.self; if (g.ammo[g.weapon] <= 0) window.__pt.mods.Client.reload(); else window.__pt.mods.Client.fire(); }); await sleep(150); } return [(await st(from)).mine, (await st(to)).mine]; };
      let r = await fight(me, other, by[0]); s.check(tag + 'the new page tags the old one', r[1].deaths === 1 && r[0].kills === 1, r); await sleep(500); r = await fight(other, me, by[1]); s.check(tag + 'and the old one tags the new one', r[1].deaths >= 1 && r[0].kills >= 1, r); await until(me, () => window.__pt.G.self.alive, null, 12000);
      if (old === 'guest') { const id = await place(me, F, null, 2.1, -4.3); await me.bringToFront(); await F.aim(3.6, 1.3, -0.6); const n = await other.evaluate(() => window.__booms = (window.__pt.bus.on('boom', () => { window.__booms++; }), 0)); let t = null, thrown = 0;
        for (; thrown < 4 && !(t && t.e && t.e.knocks > 0); thrown++) { await F.looks(3); t = await F.toss(); }      // a slow machine has not measured the wall yet and throws through it: look longer, throw again
        await sleep(600); const saw = await other.evaluate(() => window.__booms), far = t.e && t.e.plan ? Math.max(...t.e.plan.map((q) => q[0])) : 99, of = { far: r2(far), to: t.e && t.e.to.map(r2), knocks: t.e && t.e.knocks, thrown, saw };
        s.check(tag + 'my grenade comes back from my wall', far < 3.8 && t.e.knocks > 0 && id !== null, of); s.check(tag + 'and every one I threw goes off in the old page too', n === 0 && saw === thrown, of); }
      const a = await st(host), b = await st(guest); s.check(tag + 'no errors on either, both still in it', !a.errors.length && !b.errors.length && !d.a.errors.length && !d.berr.length && a.phase === 'play' && b.phase === 'play', [a.errors, b.errors, d.a.errors, d.berr, a.phase, b.phase]); await d.a.ctx.close();
    }
    return s;
  }
  /** The friend of d (a two-phone lobby) has real things of his own, the host has no real cover (a guest's floor look waits for nobody in a match; here the 3-2-1 waits for it): his phone says places, the host knows them and nothing else,
   *  and the bots come where that phone sees them. o.tap: the host taps Start in the lobby, which asks his phone for what the game needs; o.share: of the looks, how many must find a bot in the friend's reach; o.also(host, guest): more to check while they play. */
  async function reached(s, d, o = {}) {
    const host = d.a.page, guest = d.page; await host.evaluate(() => window.__pt.mods.Flow.addBot(1));
    await guest.evaluate(() => { const pt = window.__pt, S = pt.mods.Room.seats, words = S.words; pt.mods.Room.turnOn(); Object.defineProperty(pt.G.pose, 'dark', { get: () => true, set() {}, configurable: true }); window.__said = []; S.words = (now) => { const v = words(now); if (v) window.__said.push([performance.now() / 1000, ...v]); return v; }; });
    await host.evaluate((tap) => { const pt = window.__pt; pt.G.cfg.arSafety = true; setInterval(() => { const H = pt.mods.Host.H; if (H.phase === 'countdown' && !window.__go) H.playAt = H.now + 3.4; for (const q of H.players.values()) if (!q.bot) q.hp = 100; }, 100); if (!tap) return pt.mods.Flow.start(); document.getElementById('btnStart').click(); return null; }, !!o.tap);
    if (o.tap) s.check('the host taps Start, his phone is asked, and the 3-2-1 runs', await until(host, () => window.__pt.G.phase === 'countdown' || window.__pt.G.phase === 'play', null, 25000), await host.evaluate(() => [window.__pt.G.phase, !!window.__pt.G.pose.camera, !!window.__pt.G.pose.ok, (document.querySelector('.sc-modal') || {}).innerText || '']));
    const F = await phone(guest); await guest.bringToFront(); const go = until(guest, () => window.__pt.mods.Room.state === 'on', null, 60000).then(() => host.evaluate(() => { window.__go = true; })); const on = await F.floor(); await go;
    for (let i = 0; i < 12 && !(await guest.evaluate(() => window.__pt.mods.Room.mapped)); i++) await F.glide(5 - 35 * Math.cos(i * 0.6), -31 + 3 * Math.sin(i), 60); s.check('the guest showed the floor, his real things are known', on && await guest.evaluate(() => window.__pt.mods.Room.mapped), await F.cov());
    const G = [...await host.evaluate(() => [...window.__pt.mods.Host.H.players.values()].map((q) => [q.id, q.bot]))].find(([id, bot]) => !bot && id !== 'host'), id = G && G[0], rows = [], known = new Set(); let some = 0;
    for (let k = 0; k < 26; k++) {
      await F.glide(40 * Math.sin(k * 0.7), -8, 60); const h = await host.evaluate((id) => { const H = window.__pt.mods.Host.H, g = H.players.get(id), o = [...H.players.values()].find((q) => !q.bot && q.id !== id); return { g: [g.x, g.z], posts: (g.posts || []).map((q) => [q.x, q.z]), own: !!o.posts, bots: [...H.players.values()].filter((q) => q.bot && q.alive && !q.away).map((q) => [q.x, q.z]) }; }, id);
      if (h.posts.length) some++; for (const p of h.posts) known.add(p.map((v) => v.toFixed(1)).join()); const near = await guest.evaluate((l) => l.map(([x, z]) => window.__pt.mods.Room.meets(x, z)), h.bots); rows.push({ own: h.own, in: h.bots.filter((b, i) => near[i] && Math.hypot(b[0] - h.g[0], b[1] - h.g[1]) < 9).length, bots: h.bots.length }); if (k > 13 && rows.filter((r) => r.in).length > 9) break;
    }
    const said = await guest.evaluate(() => window.__said), words = said.filter((m) => m.length > 1), all = new Set(words.flatMap((m) => { const l = []; for (let i = 1; i < m.length; i += 2) l.push(m[i].toFixed(1) + ',' + m[i + 1].toFixed(1)); return l; })), secs = said.length > 1 ? said[said.length - 1][0] - said[0][0] : 0;
    s.check('his phone says places, three at a time and no more than once a second', words.length >= 4 && words.every((m) => m.length <= 7 && m.length % 2 === 1) && said.length <= secs + 2, { said: said.length, secs: +secs.toFixed(1), last: words[words.length - 1] });
    s.check('they are in the host\'s game as he said them, and the host, who has no real cover, has none of his own', some > 3 && known.size > 2 && [...known].every((p) => all.has(p)) && !rows.some((r) => r.own), { some, known: known.size, all: all.size, strange: [...known].filter((p) => !all.has(p)).slice(0, 4) });
    const there = rows.filter((r) => r.in).length; s.check('a bot stands where the guest\'s own phone would see him, most of the time', there >= rows.length * (o.share || 0.5), { there, of: rows.length, rows: rows.map((r) => r.in + '/' + r.bots).join(' ') });
    if (o.also) await o.also(host, guest);
    const a = await st(host), b = await st(guest); s.check('no errors on either, both still in it', !a.errors.length && !b.errors.length && !d.a.errors.length && !d.berr.length && a.phase === 'play' && b.phase === 'play', [a.errors, b.errors, d.a.errors, d.berr, a.phase, b.phase]); await d.a.ctx.close(); return s;
  }
  /** The host has no real cover, his friend thirty metres off has: where each of them is the phones say (the tag check is the location). */
  async function seats(browser, base) {
    const s = scenario('seats'), E = await makeEyesIn(), d = await duoLobby(browser, base, { mode: 'ffa', world: 'ar', hit: 'gps', mins: 10, lives: 0, space: 'room' }, { drone: 1, metres: 30, before: (q) => E.put(q) }); return reached(s, d);
  }
  /** A Room as the lobby opens it (SPEC 15.2; Flow.host picks the tag check for a room: the camera): no phone is asked where it is, and neither would say. The host holds both friends at one spot of the frame, and the friend,
   *  who has real things of his own, still has bots where his phone sees them. The phones are made ready by the lobby's own buttons: "I am ready" on the friend's, Start on the host's. */
  async function spot(browser, base) {
    const s = scenario('spot'), E = await makeEyesIn(), asked = (q) => q.evaluate(() => { window.__place = 0; const g = navigator.geolocation; for (const k of ['watchPosition', 'getCurrentPosition']) { const was = g[k].bind(g); g[k] = (...a) => { window.__place++; return was(...a); }; } });
    const d = await duoLobby(browser, base, { mode: 'ffa', world: 'ar', mins: 10, lives: 0, space: 'room' }, { drone: 1, gps: false, prep: 'lobby', first: asked, before: async (q) => { await asked(q); await E.put(q); } }), host = d.a.page, guest = d.page;
    const lobby = await guest.evaluate(() => ({ set: window.__pt.G.set, rows: [...document.querySelectorAll('.sc-lb-ar .sc-check b')].map((b) => b.textContent), camera: !!window.__pt.G.pose.camera, motion: !!window.__pt.G.pose.ok, head: (document.querySelector('.sc-lb-ar h2') || {}).textContent }));
    s.check('a Room opens with the camera as its tag check, and the friend\'s lobby asks for the camera and motion and for no location', (await host.evaluate(() => window.__pt.G.set.hit)) === 'cam' && lobby.set.hit === 'cam' && lobby.set.space === 'room' && lobby.rows.join() === 'Camera,Motion' && lobby.camera && lobby.motion, lobby);
    return reached(s, d, { tap: true, share: 0.5, also: async () => {
      const at = await host.evaluate(() => [...window.__pt.mods.Host.H.players.values()].filter((q) => !q.bot).map((q) => ({ x: q.x, z: q.z, fix: !!q.fix, live: window.__pt.mods.Host.H.now - q.fixAt < 12 })));
      s.check('the host holds both friends at one spot: nobody has said where he is', at.length === 2 && Math.hypot(at[0].x - at[1].x, at[0].z - at[1].z) < 1 && at.every((q) => !q.fix && !q.live), at);
      const n = [await host.evaluate(() => window.__place), await guest.evaluate(() => window.__place)]; s.check('neither phone was asked where it is, from the lobby to the match', n[0] === 0 && n[1] === 0, n);
    } });
  }
  return { rules, modes, mixed, friend, ages, seats, spot, phone, place };
};
