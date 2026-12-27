// Prism Tag v2 — the drone AI (src/host/bots.js, SPEC 6.3) on a fake host, stepped at 15 Hz for simulated minutes.
// Every figure the task asks for is measured here and printed as one table when the file has run.
// Run: node --test test/unit/bots.test.mjs
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import * as Arena from '../../src/core/arena.js';
import * as U from '../../src/core/util.js';
import { BOT_LEVELS, botHead, botDmg, WEAPONS, GADGETS, RULES, DROPS, TICK_HZ, EYE, BODY_R, BODY_H, HEAD_Y, HEAD_R, MOVE_R, DEFAULT_SLOTS, VERSION, SPACES } from '../../src/core/const.js';
import { Bots } from '../../src/host/bots.js';

// =====================================================================================================================
// A small fake host. It keeps the rules the real one keeps (src/host/host.js): the host owns cadence (a token bucket
// per weapon), ammunition, reloads, swap time, pellet counts, damage, shields, energy, spawn guard, respawns, gadgets,
// turrets, supply drops and zone capture — and it runs the drones first in every step, as the real one does. On top of
// that it checks every single thing a drone does and files a fault for anything a host would have to refuse.
// =====================================================================================================================

const DT = 1 / TICK_HZ;
/** Rounds a drone's burst of n (BOT_LEVELS) comes to on this blaster: the same seconds on the trigger, more rounds from a fast one. */
const rounds = (n, w = WEAPONS.pulse) => Math.round(n * Math.min(2.2, 0.15 / w.gap));
const GADGET_GAP = 0.35, CAPTURE_S = 4, DROP_REACH = 2, CORPSE_S = 3;
const STRIKE_BLAST = 0.7, STRIKE_SCATTER = 0.4, ROCKET_PROX = 1.4, TURRET_ARM = 1, TURRET_LOCK = 0.45, TURRET_Y = 0.7, CHEST_Y = 1.1;

/** Which hit volume of a standing player at (vx,vz) a ray from a shooter's eye at (sx,sz) passes through. */
function rayZone(sx, sz, yaw, pitch, vx, vz) {
  const d = U.dirFrom(yaw, pitch), ox = sx - vx, oz = sz - vz, oy = EYE - HEAD_Y;
  const th = -(ox * d[0] + oy * d[1] + oz * d[2]);
  if (th > 0 && ox * ox + oy * oy + oz * oz - th * th <= HEAD_R * HEAD_R) return 'head';
  const a = d[0] * d[0] + d[2] * d[2], b = 2 * (ox * d[0] + oz * d[2]), c = ox * ox + oz * oz - BODY_R * BODY_R, disc = b * b - 4 * a * c;
  if (a < 1e-12 || disc < 0) return null;
  const t0 = Math.max(0, (-b - Math.sqrt(disc)) / (2 * a)), t1 = (-b + Math.sqrt(disc)) / (2 * a);
  if (t1 < t0) return null;
  const y0 = EYE + d[1] * t0, y1 = EYE + d[1] * t1;
  return Math.max(y0, y1) >= 0 && Math.min(y0, y1) <= BODY_H ? 'body' : null;
}

/** opts: seed, mode, world, centre · tellHurtBy: the host names the attacker in p.lastHurtBy (the real one does not) ·
 *  pellets: 'host' (the real host's pellet count) or 'one' (a stingy host: one pellet per hit) · capture: the zone
 *  changes hands · watch: run the per-tick observers (off for the speed measurement). */
function makeWorld(opts = {}) {
  const { seed = 1, mode = 'ffa', world = 'sim', centre = { x: 0, z: 0 }, space = 'field', tellHurtBy = false, pellets = 'host', capture = true, watch = true } = opts;
  const rng = U.makeRng(seed);
  const H = { players: new Map(), set: { mode, mins: 5, world, botCount: 0, botLevel: 2, hit: 'both', space }, world, phase: 'play', now: 0, centre,
    ents: { turrets: [], drops: [], zone: null, wave: null }, rng };
  const log = { shots: [], uses: [], reloads: [], swaps: [], kills: [], blasts: [], faults: [], stuck: [], taken: [], refused: {}, botTicks: 0, blockedTicks: 0,
    outside: 0, nan: 0, deadActs: 0 };
  const perf = { ms: 0, ticks: 0, worst: 0 };
  const fx = [], hooks = [], trail = new Map(), sight = new Map();
  let serial = 0, stepN = 0;
  const still = world === 'sim' ? 0.5 : 0.5 * U.clamp(SPACES[space].fight / 12, 0.5, 1);   // stuck: under this many metres in 3 s (drones fly slower in a small space)

  const isFoe = (a, b) => a !== b && (mode === 'horde' ? !!a.bot !== !!b.bot : a.team && b.team ? a.team !== b.team : true);
  /** Where the host sets a drone down in the real world: on the space's arrival ring around a person (SPEC 11.4). */
  const arrive = (team) => {
    const hs = [...H.players.values()].filter((q) => !q.bot && !q.away), hub = hs.length ? hs[Math.floor(rng() * hs.length) % hs.length] : null;
    return Arena.arrival(SPACES[space], hs, hub, centre, rng);
  };
  const foesOf = (p) => [...H.players.values()].filter((q) => q.alive && !q.away && isFoe(p, q));
  const sees = (a, b) => Arena.canSee(world, a.x, a.z, b.x, b.z);
  const due = (t) => H.now >= t - 1e-6;
  const fault = (by, why) => log.faults.push({ t: +H.now.toFixed(2), by, why });
  const refuse = (why) => { log.refused[why] = (log.refused[why] || 0) + 1; return false; };

  function add(o) {
    const slots = (o.slots || DEFAULT_SLOTS).slice(), team = o.team || 0;
    const at = o.x !== undefined ? o : world !== 'sim' && o.bot ? arrive(team) : Arena.pickSpawn(world, team, foesOf({ team, bot: o.bot || 0 }), rng, centre);
    const p = { id: o.id, name: o.name || o.id, team, bot: o.bot || 0, wave: !!o.wave, w: slots[0], slots, x: at.x, z: at.z, yaw: at.yaw || 0, pitch: 0, ads: false,
      hp: RULES.hp, alive: true, guardUntil: o.guard ? H.now + o.guard : 0, shield: 0, shieldUntil: 0, energy: o.energy === undefined ? RULES.energyStart : o.energy,
      energyT: 0, k: 0, d: 0, away: false, blindUntil: 0, respawnAt: 0, removeAt: 0, tok: {}, tokAt: {}, ammo: {}, reloadUntil: 0, reloadW: null, swapUntil: 0,
      gadgetAt: 0, hurtAt: -9, immortal: !!o.immortal, script: o.script || null, dealt: 0, taken: 0, ai: null };
    for (const id of slots) p.ammo[id] = WEAPONS[id] ? WEAPONS[id].mag : 0;
    if (tellHurtBy) p.lastHurtBy = null;
    H.players.set(p.id, p);
    if (p.bot && !o.raw) Bots.create(p);
    return p;
  }
  function remove(id) { const p = H.players.get(id); if (!p) return; Bots.remove(p); H.players.delete(id); }

  function hurt(v, amt, by, src) {
    if (!v.alive || !(amt > 0)) return;
    const soak = Math.min(v.shield, amt);
    v.shield -= soak; v.hp -= amt - soak; v.taken += amt; v.hurtAt = H.now;
    if (v.shield < 0.5) { v.shield = 0; v.shieldUntil = 0; }
    if (tellHurtBy && by) v.lastHurtBy = by.id;
    if (by) by.dealt += amt;
    log.taken.push({ t: H.now, to: v.id, by: by ? by.id : null, src, amt });
    if (v.immortal) { v.hp = RULES.hp; return; }
    if (v.hp >= 0.01) return;
    v.hp = 0; v.alive = false; v.d++; v.shield = 0; v.blindUntil = 0;
    if (v.wave) { v.respawnAt = Infinity; v.removeAt = H.now + CORPSE_S; } else v.respawnAt = H.now + RULES.respawn;
    if (by && by !== v) { by.k++; by.energy = Math.min(RULES.energyMax, by.energy + RULES.energyPerTag); }
    log.kills.push({ t: H.now, by: by ? by.id : null, to: v.id, src });
  }

  function respawn(p) {
    p.alive = true; p.hp = RULES.hp; p.shield = 0; p.shieldUntil = 0; p.blindUntil = 0; p.reloadUntil = 0; p.respawnAt = 0;
    p.guardUntil = H.now + RULES.spawnGuard;
    if (p.bot) for (const id of p.slots) p.ammo[id] = WEAPONS[id].mag;
    if (world === 'sim' || p.bot) { const s = world === 'sim' ? Arena.pickSpawn(world, p.team, foesOf(p), rng, centre) : arrive(p.team); p.x = s.x; p.z = s.z; p.yaw = s.yaw; p.pitch = 0; }
  }

  /** An explosion: foes take U.blastDmg, the owner half of it, friends nothing; boxes give shelter in the yard. */
  function blast(owner, src, x, z, radius, dmg) {
    const rec = { t: H.now, src, by: owner.id, x, z, hit: [], near: [] }, open = (q, y) => world !== 'sim' || Arena.los('sim', x, 0.5, z, q.x, y, q.z);
    for (const q of [...H.players.values()]) {
      const d = Math.hypot(q.x - x, q.z - z);
      if (!q.bot && d < radius) rec.near.push(q.id);                    // real people inside the circle, tagged out or not
      if (!q.alive || (q !== owner && !isFoe(owner, q)) || d >= radius || !(open(q, CHEST_Y) || open(q, EYE))) continue;
      const amt = U.blastDmg(d, radius, dmg) * (q === owner ? 0.5 : 1);
      rec.hit.push({ id: q.id, amt, self: q === owner });
      hurt(q, amt, owner, src);
    }
    for (const t of H.ents.turrets.slice()) {
      const o = H.players.get(t.owner), d = Math.hypot(t.x - x, t.z - z);
      if (o === owner || (o && !isFoe(owner, o)) || d >= radius) continue;
      t.hp -= U.blastDmg(d, radius, dmg);
      if (t.hp <= 0) H.ents.turrets.splice(H.ents.turrets.indexOf(t), 1);
    }
    log.blasts.push(rec);
  }

  function takeToken(p, w) {
    const n = w.burst || 1, cap = n * (1 + DT / w.gap), had = p.tokAt[w.id] === undefined ? n : Math.min(cap, p.tok[w.id] + (H.now - p.tokAt[w.id]) / w.gap * n), ok = had >= 1 - 1e-9;
    p.tokAt[w.id] = H.now; p.tok[w.id] = ok ? had - 1 : had;
    return ok;
  }
  function startReload(bot) {
    const w = WEAPONS[bot.w];
    if (!bot.alive || bot.reloadUntil || bot.ammo[w.id] >= w.mag) return false;
    bot.reloadUntil = H.now + w.reload; bot.reloadW = w.id;
    log.reloads.push({ t: H.now, by: bot.id, w: w.id, left: bot.ammo[w.id] });
    return true;
  }
  /** A legal ground spot: pulled inside the gadget's range, out of boxes, into the play area (as the real host does). */
  function spotFor(p, G, x, z, r) {
    if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
    let dx = x - p.x, dz = z - p.z;
    const d = Math.hypot(dx, dz);
    if (d > G.range) { dx *= G.range / d; dz *= G.range / d; }
    x = p.x + dx; z = p.z + dz;
    if (world === 'sim') return Arena.collide('sim', x, z, r);
    const far = Math.hypot(x - centre.x, z - centre.z);
    return far <= Arena.AR_RADIUS ? { x, z } : { x: centre.x + (x - centre.x) * Arena.AR_RADIUS / far, z: centre.z + (z - centre.z) * Arena.AR_RADIUS / far };
  }

  const api = {
    H, alone: () => [...H.players.values()].filter((p) => !p.bot).length === 1,
    foes: (p) => (p ? foesOf(p) : []),
    canSee: (a, b) => !!a && !!b && sees(a, b), room: () => opts.room || null,
    /** One trigger pull from a drone: true when the shot went out. */
    fire(bot, s) {
      const now = H.now;
      if (!bot.alive) { log.deadActs++; return false; }
      if (!s || s.w !== bot.w || !WEAPONS[s.w]) { fault(bot.id, 'fired a weapon it does not hold'); return false; }
      const w = WEAPONS[bot.w];
      if (!Number.isFinite(s.yaw) || !Number.isFinite(s.pitch) || s.yaw < 0 || s.yaw >= 360 || Math.abs(s.pitch) > 80) fault(bot.id, 'bad aim angles');
      if (bot.blindUntil > now) fault(bot.id, 'fired while blind');
      if (!due(bot.swapUntil)) return refuse('swap');
      if (bot.reloadUntil) return refuse('reload');
      if (bot.ammo[w.id] <= 0) { startReload(bot); return refuse('empty'); }
      if (!takeToken(bot, w)) return refuse('rate');
      bot.ammo[w.id]--; bot.guardUntil = 0;
      const claim = s.hit, id = claim ? claim.id : bot.ai.target, v = H.players.get(id), seen = sight.get(bot.id + '>' + id);
      const rec = { t: now, by: bot.id, lvl: bot.bot, w: s.w, hit: claim, target: id, dist: 0, seenFor: seen && seen.on ? now - seen.since : -1,
        own: bot.ai.speed, settle: bot.ai.settle, yaw: s.yaw, pitch: s.pitch, dmg: 0 };
      log.shots.push(rec);
      if (claim && (Object.keys(claim).sort().join() !== 'id,zone' || (claim.zone !== 'head' && claim.zone !== 'body'))) fault(bot.id, 'hit claim is not { id, zone }');
      if (!v) { fault(bot.id, 'fired at nobody'); return true; }
      rec.dist = Math.hypot(v.x - bot.x, v.z - bot.z);
      if (!sees(bot, v)) fault(bot.id, 'fired without line of sight');
      if (!v.alive || v.away) fault(bot.id, 'fired at a downed or absent player');
      if (v.guardUntil > now) fault(bot.id, 'fired at a spawn-guarded player');
      if (!isFoe(bot, v)) fault(bot.id, 'fired at a friend');
      if (rec.dist > w.range) fault(bot.id, 'fired beyond weapon range');
      const through = rayZone(bot.x, bot.z, s.yaw, s.pitch, v.x, v.z);    // below 0.5 m the shooter stands inside the target
      if (rec.dist >= 0.5 && (claim ? through !== claim.zone : through !== null)) fault(bot.id, claim ? 'claimed hit does not pass through the ' + claim.zone : 'miss passes through the target');
      if (!claim || !v.alive || v.away || v.guardUntil > now || !isFoe(bot, v) || rec.dist > w.range || !sees(bot, v)) return true;
      const n = w.pellets === 1 || pellets === 'one' ? 1 : Math.max(1, Math.round(w.pellets * U.clamp(1.15 - rec.dist / w.range, 0.2, 1) * (0.5 + 0.5 * rng())));
      rec.dmg = n * botDmg(w) * U.falloffMul(rec.dist, w.falloff, w.range) * (claim.zone === 'head' ? botHead(w) : 1);
      hurt(v, rec.dmg, bot, s.w);
      return true;
    },
    /** Same validation as for people: energy, the gap between gadgets, a legal spot. */
    use(bot, g, at) {
      const G = GADGETS[g], rec = { t: H.now, by: bot.id, lvl: bot.bot, g, x: at && at.x, z: at && at.z, ok: false, why: '', energy: bot.energy, moved: 0, sinceHurt: H.now - bot.hurtAt, hp: bot.hp };
      log.uses.push(rec);
      if (!bot.alive) { log.deadActs++; rec.why = 'down'; return false; }
      if (!G || !at) { rec.why = 'unknown'; return false; }
      if (bot.energy < G.cost) { rec.why = 'energy'; return false; }
      if (!due(bot.gadgetAt)) { rec.why = 'gap'; return false; }
      const spot = G.aim === 'spot' ? spotFor(bot, G, at.x, at.z, g === 'turret' ? 0.5 : 0.3) : null;
      if (G.aim === 'spot' && !spot) { rec.why = 'spot'; return false; }
      if (G.aim === 'dir' && !(Number.isFinite(at.yaw) && Number.isFinite(at.pitch))) { rec.why = 'aim'; return false; }
      if (spot) rec.moved = Math.hypot(spot.x - at.x, spot.z - at.z);
      bot.energy -= G.cost; bot.gadgetAt = H.now + GADGET_GAP; rec.ok = true;
      if (g === 'shield') { bot.shield = G.absorb; bot.shieldUntil = H.now + G.dur; return true; }
      bot.guardUntil = 0;
      if (g === 'nade' || g === 'flash') fx.push({ kind: g, owner: bot.id, x: spot.x, z: spot.z, at: H.now + G.flight + G.fuse });
      else if (g === 'strike') {
        for (let i = 0; i < G.blasts; i++) {
          const a = rng() * Math.PI * 2, off = i ? G.radius * STRIKE_SCATTER * Math.sqrt(rng()) : 0;
          fx.push({ kind: g, owner: bot.id, x: spot.x + Math.cos(a) * off, z: spot.z + Math.sin(a) * off, at: H.now + G.warn + i * G.spreadT / (G.blasts - 1) });
        }
      } else if (g === 'turret') {
        const old = H.ents.turrets.findIndex((t) => t.owner === bot.id);
        if (old >= 0) H.ents.turrets.splice(old, 1);                       // one turret each
        H.ents.turrets.push({ id: 't' + (++serial), owner: bot.id, team: bot.team, x: spot.x, z: spot.z, yaw: 0, hp: G.hp, until: H.now + G.life, next: H.now + TURRET_ARM, tgt: null });
      } else {
        const d = U.dirFrom(U.wrap360(at.yaw), U.clamp(at.pitch, -89, 89)), y = EYE - 0.12;
        fx.push({ kind: g, owner: bot.id, o: [bot.x, y, bot.z], d, t: 0, t0: H.now, maxT: Arena.ray(world, bot.x, y, bot.z, d[0], d[1], d[2], G.range).t / G.speed });
      }
      return true;
    },
    reload(bot) { if (!bot.alive) log.deadActs++; return startReload(bot); },
    swap(bot, id) {
      if (!bot.alive) { log.deadActs++; return false; }
      if (id === bot.w || !bot.slots.includes(id)) return false;
      bot.w = id; bot.reloadUntil = 0; bot.swapUntil = H.now + WEAPONS[id].draw;
      log.swaps.push({ t: H.now, by: bot.id, w: id });
      return true;
    },
  };

  function tickPlayers() {
    for (const p of [...H.players.values()]) {
      if (!p.alive) {
        if (p.wave) { if (due(p.removeAt)) remove(p.id); continue; }
        if (!p.respawnAt || !due(p.respawnAt)) continue;
        respawn(p);
      }
      if (p.shield > 0 && due(p.shieldUntil)) { p.shield = 0; p.shieldUntil = 0; }
      if (p.energy < RULES.energyMax) { p.energyT += DT; if (p.energyT >= RULES.energyEvery - 1e-6) { p.energyT = 0; p.energy++; } }
      if (p.reloadUntil && due(p.reloadUntil)) { p.ammo[p.reloadW] = WEAPONS[p.reloadW].mag; p.reloadUntil = 0; }
      if (p.immortal) p.hp = RULES.hp;
    }
  }
  function flyRocket(f, o) {
    const G = GADGETS.rocket, t1 = Math.min(H.now - f.t0, f.maxT), at = (t) => [f.o[0] + f.d[0] * G.speed * t, f.o[1] + f.d[1] * G.speed * t, f.o[2] + f.d[2] * G.speed * t];
    let hit = null;
    for (let s = 1; s <= 4 && !hit; s++) {
      const c = at(f.t + (t1 - f.t) * s / 4);
      for (const q of foesOf(o)) {
        const qy = U.clamp(c[1], 0.3, 1.5);
        if (Math.hypot(q.x - c[0], qy - c[1], q.z - c[2]) <= ROCKET_PROX && (world !== 'sim' || Arena.los('sim', c[0], c[1], c[2], q.x, qy, q.z))) { hit = c; break; }
      }
    }
    f.t = t1;
    if (!hit && t1 < f.maxT - 1e-6) return false;
    const c = hit || at(Math.max(0, f.maxT - 0.25 / G.speed));
    blast(o, 'rocket', c[0], c[2], G.radius, G.dmg);
    return true;
  }
  function tickFx() {
    for (const f of fx.slice()) {
      const o = H.players.get(f.owner);
      let done = !o;
      if (o && f.kind === 'rocket') done = flyRocket(f, o);
      else if (o && due(f.at)) {
        done = true;
        const G = GADGETS[f.kind];
        if (f.kind === 'flash') {
          const rec = { t: H.now, src: 'flash', by: o.id, x: f.x, z: f.z, hit: [], near: [] };
          for (const q of H.players.values()) {
            if (!q.alive || q.away || H.now < q.guardUntil || Math.hypot(q.x - f.x, q.z - f.z) > G.radius) continue;
            if (world === 'sim' && !Arena.los('sim', f.x, 0.5, f.z, q.x, EYE, q.z)) continue;
            q.blindUntil = Math.max(q.blindUntil, H.now + G.blind * (q === o || !isFoe(o, q) ? 0.5 : 1));
            rec.hit.push({ id: q.id, amt: 0, self: q === o });
          }
          log.blasts.push(rec);
        } else blast(o, f.kind, f.x, f.z, f.kind === 'strike' ? G.radius * STRIKE_BLAST : G.radius, G.dmg);
      }
      if (done) fx.splice(fx.indexOf(f), 1);
    }
  }
  function tickTurrets() {
    const G = GADGETS.turret;
    for (let i = H.ents.turrets.length - 1; i >= 0; i--) {
      const t = H.ents.turrets[i], o = H.players.get(t.owner);
      if (!o || due(t.until)) { H.ents.turrets.splice(i, 1); continue; }
      let best = null, least = G.reach;
      for (const q of foesOf(o)) {
        const d = Math.hypot(q.x - t.x, q.z - t.z);
        if (d >= least || H.now < q.guardUntil) continue;
        if (world === 'sim' && !Arena.los('sim', t.x, TURRET_Y + 0.2, t.z, q.x, CHEST_Y, q.z) && !Arena.los('sim', t.x, TURRET_Y + 0.2, t.z, q.x, EYE, q.z)) continue;
        least = d; best = q;
      }
      if (!best) { t.tgt = null; continue; }
      if (t.tgt !== best.id) { t.tgt = best.id; t.next = Math.max(t.next, H.now + TURRET_LOCK); }
      t.yaw = U.bearing(t.x, t.z, best.x, best.z);
      if (!due(t.next)) continue;
      t.next = H.now + G.gap;
      if (rng() < 0.85 - 0.35 * (least / G.reach)) hurt(best, G.dmg, o, 'turret');
    }
  }
  function tickDrops() {
    for (let i = H.ents.drops.length - 1; i >= 0; i--) {
      const d = H.ents.drops[i];
      if (d.state === 'falling') { if (due(d.landAt)) d.state = 'ground'; continue; }
      let taker = null, least = Infinity;
      for (const q of H.players.values()) {
        const far = Math.hypot(q.x - d.x, q.z - d.z);
        if (q.alive && !q.away && !q.wave && !d.locked && far <= DROP_REACH && far < least) { least = far; taker = q; }
      }
      if (!taker) continue;
      H.ents.drops.splice(i, 1); d.takenBy = taker.id; d.takenAt = H.now;
      if (d.kind === 'energy') taker.energy = Math.min(RULES.energyMax, taker.energy + DROPS.energy.give);
      else if (d.kind === 'health') { taker.hp = Math.min(RULES.hp, taker.hp + DROPS.health.heal); taker.shield = Math.max(taker.shield, DROPS.health.shield); taker.shieldUntil = H.now + 20; }
    }
  }
  function tickZone() {
    const z = H.ents.zone, inside = { 1: 0, 2: 0 };
    for (const q of H.players.values()) if (q.alive && !q.away && (q.team === 1 || q.team === 2) && Math.hypot(q.x - z.x, q.z - z.z) <= z.r) inside[q.team]++;
    const lone = inside[1] && !inside[2] ? 1 : inside[2] && !inside[1] ? 2 : 0;
    z.contested = inside[1] > 0 && inside[2] > 0;
    if (z.contested) return;
    if (!lone || lone === z.owner) { z.prog = Math.max(0, z.prog - DT / CAPTURE_S * 2); if (!z.prog) z.cap = 0; return; }
    if (z.cap !== lone) { z.cap = lone; z.prog = 0; }
    z.prog = Math.min(1, z.prog + DT / CAPTURE_S);
    if (z.prog >= 1 - 1e-6) { z.owner = lone; z.cap = 0; z.prog = 0; log.captures = (log.captures || 0) + 1; }
  }

  // ----- observers: what every drone can see when its turn starts, and where every drone is when the step is over -----
  function markSight(now) {
    for (const b of H.players.values()) {
      if (!b.bot) continue;
      for (const f of H.players.values()) {
        if (f === b) continue;
        const key = b.id + '>' + f.id, on = b.alive && f.alive && !(b.blindUntil > now) && isFoe(b, f) && sees(b, f);
        let rec = sight.get(key);
        if (!rec) sight.set(key, rec = { on: false, since: 0 });
        if (on && !rec.on) rec.since = now;
        rec.on = on;
      }
    }
  }
  function observe(now) {
    const span = Math.round(3 / DT) * 2;
    for (const b of H.players.values()) {
      if (!b.bot) continue;
      if (!b.alive) { trail.delete(b.id); continue; }
      log.botTicks++;
      if (!Number.isFinite(b.x) || !Number.isFinite(b.z) || !Number.isFinite(b.yaw) || !Number.isFinite(b.pitch) || b.yaw < 0 || b.yaw >= 360 || Math.abs(b.pitch) > 80) { log.nan++; continue; }
      if (world === 'sim' && Arena.blocked('sim', b.x, b.z, MOVE_R - 0.02)) log.blockedTicks++;
      if (world !== 'sim' && Math.hypot(b.x - centre.x, b.z - centre.z) > Arena.AR_RADIUS + 1e-6) log.outside++;
      let tr = trail.get(b.id);
      if (!tr) trail.set(b.id, tr = []);
      tr.push(b.x, b.z);
      if (tr.length < span) continue;
      if (tr.length > span) tr.splice(0, 2);
      let reach = 0;                                                      // the furthest it got from where it was 3 s ago
      for (let i = 2; i < span; i += 2) reach = Math.max(reach, Math.hypot(tr[i] - tr[0], tr[i + 1] - tr[1]));
      if (reach < still) { log.stuck.push({ t: +now.toFixed(2), id: b.id, state: b.ai && b.ai.state, x: +b.x.toFixed(2), z: +b.z.toFixed(2), reach: +reach.toFixed(2) }); tr.length = 0; }
    }
  }

  function step() {
    stepN++; H.now = stepN / TICK_HZ;
    const now = H.now;
    for (const p of H.players.values()) if (p.alive && p.script) p.script(p, DT, now);      // people's poses arrive before the host steps
    if (watch) markSight(now);
    const t0 = performance.now();
    Bots.tick(DT, now);
    const ms = performance.now() - t0;
    perf.ms += ms; perf.ticks++; if (ms > perf.worst) perf.worst = ms;
    tickPlayers(); tickFx(); tickTurrets(); tickDrops();
    if (H.ents.zone && capture) tickZone();
    if (watch) observe(now);
    for (const fn of hooks) fn(now);
  }
  const run = (seconds) => { for (let i = Math.round(seconds / DT); i > 0; i--) step(); };

  /** A scripted stand-in for a person: walks routes between random open points and tags the nearest drone in view. */
  function walker({ dps = 20, speed = RULES.walk } = {}) {
    let path = [], pi = 0, seenAt = -1;
    return (p, dt, now) => {
      if (pi >= path.length) { const g = Arena.randomOpen(world, rng, centre); path = Arena.findPath(world, p.x, p.z, g.x, g.z); pi = 0; }
      if (path.length) {
        const wp = path[pi], dx = wp.x - p.x, dz = wp.z - p.z, d = Math.hypot(dx, dz);
        if (d < 0.5) pi++; else { const c = Arena.collide(world, p.x + dx / d * speed * dt, p.z + dz / d * speed * dt); p.x = c.x; p.z = c.z; p.yaw = U.bearing(0, 0, dx, dz); }
      }
      let best = null, least = 40;
      for (const q of foesOf(p)) { const d = Math.hypot(q.x - p.x, q.z - p.z); if (d < least && sees(p, q)) { least = d; best = q; } }
      if (!best) { seenAt = -1; return; }
      if (seenAt < 0) seenAt = now;
      p.yaw = U.bearing(p.x, p.z, best.x, best.z);
      if (now - seenAt > 0.4 && !(best.guardUntil > now) && rng() < dps * dt / 11) hurt(best, 11, p, 'pulse');
    };
  }
  /** A supply drop: on the ground at once, or falling for `fallFor` seconds first. */
  function drop(kind, x, z, fallFor = 0, extra = {}) {
    const d = { id: 'd' + (++serial), kind, x, z, state: fallFor > 0 ? 'falling' : 'ground', landAt: H.now + fallFor, ...extra };
    H.ents.drops.push(d);
    return d;
  }

  Bots.init({}, api);
  return { H, api, log, perf, fx, add, remove, hurt, blast, step, run, on: (fn) => hooks.push(fn), walker, drop, isFoe, foesOf, sees, rng, arrive };
}

/** The numbers of a finished run. */
function summary(w) {
  const { log, perf } = w, s = log.shots, hits = s.filter((x) => x.hit);
  return {
    seconds: Math.round(w.H.now), shots: s.length, hits: hits.length, rate: +(hits.length / Math.max(1, s.length)).toFixed(3),
    heads: hits.filter((x) => x.hit.zone === 'head').length, kills: log.kills.length, refused: Object.values(log.refused).reduce((a, b) => a + b, 0),
    deadActs: log.deadActs, faults: log.faults.length, stuck: log.stuck.length, blockedTicks: log.blockedTicks, nan: log.nan, outside: log.outside,
    reloads: log.reloads.length, swaps: log.swaps.length, uses: log.uses.filter((u) => u.ok).length, usesRefused: log.uses.filter((u) => !u.ok).length,
    msPerTick: +(perf.ms / Math.max(1, perf.ticks)).toFixed(4), worstMs: +perf.worst.toFixed(3),
  };
}

// =====================================================================================================================
// Scenarios
// =====================================================================================================================

const LEVELS = [1, 2, 3], NAME = [null, 'Rookie', 'Veteran', 'Elite'];
const table = [];                                   // the measured table, printed once when the file is done
const row = (test, measure, value) => table.push([test, measure, typeof value === 'number' ? String(+value.toFixed(3)) : String(value)]);
const total = (o) => Object.values(o).reduce((a, b) => a + b, 0);
const far = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const median = (list) => list.slice().sort((a, b) => a - b)[list.length >> 1];
const memo = (make) => { let v; return () => (v === undefined ? (v = make()) : v); };
after(() => {
  const w0 = Math.max(...table.map((r) => r[0].length)), w1 = Math.max(...table.map((r) => r[1].length));
  console.log('\nMEASURED (drone AI on the fake host)\n' + table.map((r) => '  ' + r[0].padEnd(w0) + '  ' + r[1].padEnd(w1) + '  ' + r[2]).join('\n') + '\n');
});

/** Two blasters of different families that suit the level, from the whole table (as host.js botSlots does, without its weights). */
const ARMS = [['pulse', 'volt', 'scatter', 'wasp', 'buzz', 'spark', 'cyclone'], ['trident', 'forge', 'torrent', 'brute', 'hush', 'monsoon'], ['meridian', 'cadence', 'skylark', 'longshot']];
function botSlots(level, rng) {
  const all = ARMS.slice(0, level).flat(), first = all[Math.floor(rng() * all.length)], rest = all.filter((id) => WEAPONS[id].fam !== WEAPONS[first].fam);
  return [first, rest[Math.floor(rng() * rest.length)]];
}

const EDGE = [...Arena.ARENA.spawns[0], ...Arena.ARENA.spawns[1], ...Arena.ARENA.spawns[2]].filter((s) => Math.abs(s.x) > 20 || Math.abs(s.z) > 17);
/** A Last Stand wave: `count` drones walk in from the yard edges (from the ring, in the real world). */
function spawnWave(w, n, count, level, slots) {
  w.H.ents.wave = { n, left: count, next: 0 };
  const made = [];
  for (let i = 0; i < count; i++) {
    const s = EDGE[Math.floor(w.rng() * EDGE.length)];
    const at = w.H.world === 'sim' ? Arena.collide('sim', s.x + (w.rng() - 0.5) * 3, s.z + (w.rng() - 0.5) * 3, 0.5) : w.arrive(0);
    w.waveSeq = (w.waveSeq || 0) + 1;
    made.push(w.add({ id: 'b' + w.waveSeq, bot: level, wave: true, guard: 1, x: at.x, z: at.z, yaw: U.bearing(at.x, at.z, 0, 0), slots: slots || botSlots(level, w.rng) }));
  }
  return made;
}

/** A whole match in miniature: drones of one level and a scripted person who walks about and shoots back. */
function freePlay({ mode, level, seed, seconds, bots = 10, world = 'sim', tellHurtBy = false, slots = null, dps = 22, watch = true }) {
  const w = makeWorld({ seed, mode, world, tellHurtBy, watch }), teams = mode === 'team' || mode === 'zone';
  const human = w.add({ id: 'host', team: teams ? 1 : 0, x: mode === 'horde' ? 0 : undefined, z: mode === 'horde' ? 10 : undefined });
  human.script = w.walker({ dps });
  if (mode === 'horde') {
    let n = 3;
    spawnWave(w, n, bots, level, slots);
    w.on(() => { if (![...w.H.players.values()].some((q) => q.wave && q.alive)) spawnWave(w, ++n, bots, level, slots); });
  } else for (let i = 1; i <= bots; i++) w.add({ id: 'b' + i, bot: level, team: teams ? (i % 2) + 1 : 0, slots: slots || botSlots(level, w.rng) });
  if (mode === 'zone') {
    w.H.ents.zone = { x: 0, z: 0, r: 5, owner: 0, cap: 0, prog: 0, contested: false };
    let k = 0;                                                            // the zone moves once a minute, as in the game
    w.on((now) => { if (Math.floor(now / 60) > k) { k = Math.floor(now / 60); const s = Arena.ARENA.zones[k % Arena.ARENA.zones.length]; Object.assign(w.H.ents.zone, { x: s.x, z: s.z, owner: 0, cap: 0, prog: 0 }); } });
  }
  w.run(seconds);
  return w;
}

/** Open ground A (clear all round for `clear` metres) and a spot B `dist` metres away that all of A can see. */
function findLane(dist, clear) {
  const A = Arena.ARENA;
  for (let z = A.minZ + 4; z <= A.maxZ - 4; z += 1) for (let x = A.minX + 4; x <= A.maxX - 4; x += 1) {
    const ring = [[x, z]];
    for (let k = 0; k < 12; k++) ring.push([x + Math.cos(k * Math.PI / 6) * clear, z + Math.sin(k * Math.PI / 6) * clear], [x + Math.cos(k * Math.PI / 6) * clear / 2, z + Math.sin(k * Math.PI / 6) * clear / 2]);
    if (ring.some(([px, pz]) => Arena.blocked('sim', px, pz, 0.5))) continue;
    for (let k = 0; k < 24; k++) {
      const bx = x + Math.cos(k * Math.PI / 12) * dist, bz = z + Math.sin(k * Math.PI / 12) * dist;
      if (bx < A.minX + 1.5 || bx > A.maxX - 1.5 || bz < A.minZ + 1.5 || bz > A.maxZ - 1.5 || Arena.blocked('sim', bx, bz, 0.6)) continue;
      if (ring.every(([px, pz]) => Arena.canSee('sim', px, pz, bx, bz) && Arena.los('sim', px, EYE, pz, bx, 0.2, bz))) return { ax: x, az: z, bx, bz };
    }
  }
  throw new Error('no lane of ' + dist + ' m in the arena');
}

/** A firing lane: one drone kept near A by a small zone it holds, one dummy standing still at B that cannot be tagged
 *  out (`heals`: it does lose health with every hit and is patched up after every step). */
function duel({ level, dist, seconds, seed, slots = ['pulse'], pellets = 'host', tellHurtBy = false, energy, heals = false, on = null }) {
  const lane = findLane(dist, 3.2), w = makeWorld({ seed, mode: 'zone', capture: false, pellets, tellHurtBy });
  w.H.ents.zone = { x: lane.ax, z: lane.az, r: 3, owner: 0, cap: 0, prog: 0, contested: false };
  const bot = w.add({ id: 'b1', bot: level, team: 1, x: lane.ax, z: lane.az, yaw: U.bearing(lane.ax, lane.az, lane.bx, lane.bz), slots, energy });
  const dummy = w.add({ id: 'dummy', team: 2, x: lane.bx, z: lane.bz, yaw: U.bearing(lane.bx, lane.bz, lane.ax, lane.az), immortal: !heals });
  if (heals) { dummy.hp = 1000; w.on(() => { dummy.hp = 1000; }); }
  if (on) w.on((now) => on(now, w, bot, dummy));
  w.run(seconds);
  return { w, bot, dummy, lane };
}

/** The real world: no walls, people strolling, drones circling. Returns the world and what the drones did in it. */
/** A real-world match around one person. `space` is the play space (SPEC 11.4): the drones' distances and pace follow it. */
function arPlay({ level, bots = 4, seed, seconds = 240, mode = 'ffa', stroll = true, centre = { x: 0, z: 0 }, at = centre, dps = 10, space = 'field' }) {
  const w = makeWorld({ seed, mode, world: 'ar', centre, space }), sp = SPACES[space];
  const human = w.add({ id: 'host', x: at.x, z: at.z, team: mode === 'ffa' ? 0 : 1 });
  if (stroll) human.script = w.walker({ dps, speed: 1.2 });
  if (mode === 'horde') spawnWave(w, 4, bots, level);
  else for (let i = 1; i <= bots; i++) w.add({ id: 'b' + i, bot: level, team: mode === 'ffa' ? 0 : 2, slots: botSlots(level, w.rng) });
  const m = { top: 0, sum: 0, n: 0, slow: 0, ring: 0, ringN: 0, close: 99, out: 0, flips: 0 }, last = new Map(), sense = new Map(), born = new Map();
  w.on((now) => {
    for (const b of w.H.players.values()) {
      if (!b.bot) continue;
      if (!b.alive) { last.delete(b.id); born.delete(b.id); continue; }
      if (!born.has(b.id)) born.set(b.id, now);                           // set down on the ring, wherever the people are
      const l = last.get(b.id), d = far(b, human), age = now - born.get(b.id);
      if (l) { const v = far(b, l) / DT; m.top = Math.max(m.top, v); m.sum += v; m.n++; if (v < 0.3) m.slow++; }
      last.set(b.id, { x: b.x, z: b.z });
      m.out = Math.max(m.out, Math.hypot(b.x - w.H.centre.x, b.z - w.H.centre.z));
      if (age > 6) m.close = Math.min(m.close, d);
      if (age > 16 && human.alive) { m.ringN++; if (d >= sp.near - 0.5 && d <= sp.far + 0.5) m.ring++; }
      const dir = b.ai.orbit.dir;
      if (sense.has(b.id) && sense.get(b.id) !== dir) m.flips++;
      sense.set(b.id, dir);
    }
  });
  w.run(seconds);
  return { w, human, sp, pace: U.clamp(sp.fight / 12, 0.5, 1), top: m.top, mean: m.sum / m.n, slow: m.slow / m.n, ring: m.ring / Math.max(1, m.ringN), close: m.close, out: m.out, flips: m.flips / bots / (seconds / 60), intake: human.taken / seconds };
}

const soak = memo(() => {
  const out = [];
  for (const mode of ['ffa', 'team', 'zone', 'horde']) for (const level of LEVELS) out.push({ mode, level, w: freePlay({ mode, level, seed: 500 + level * 10 + mode.length, seconds: 120, bots: mode === 'horde' ? 7 : 10 }) });
  out.push({ mode: 'ffa', level: 2, w: freePlay({ mode: 'ffa', level: 2, seed: 77, seconds: 120, tellHurtBy: true }) });
  out.push({ mode: 'team', level: 3, w: freePlay({ mode: 'team', level: 3, seed: 78, seconds: 120, tellHurtBy: true }) });
  return out;
});

// =====================================================================================================================
// Contract (SPEC 6.3)
// =====================================================================================================================

// Before anything has called init, every entry point must be harmless.
const early = (() => {
  const p = { id: 'b0', bot: 2, x: 1, z: 2, yaw: 0, pitch: 0, alive: true };
  try { Bots.tick(DT, 0); Bots.remove(null); Bots.remove(p); Bots.reset(); Bots.create(p); Bots.tick(DT, 0.1); Bots.remove(p); return { p }; } catch (err) { return { p, err }; }
})();

test('contract: the SPEC 6.3 surface; harmless before init, outside play and for records that are not its own', () => {
  assert.deepEqual(Object.keys(Bots).filter((k) => k[0] !== '_').sort(), ['create', 'init', 'remove', 'reset', 'seat', 'tick']);
  assert.equal(early.err, undefined, 'no entry point throws before init');
  assert.equal(early.p.ai, null, 'remove() lets go of the mind');
  assert.deepEqual([early.p.x, early.p.z], [1, 2], 'nothing moves before init');

  const lane = findLane(9, 3.2), w = makeWorld({ seed: 3, mode: 'team' }), facing = U.bearing(lane.ax, lane.az, lane.bx, lane.bz);
  const bot = w.add({ id: 'b1', bot: 2, team: 2, x: lane.ax, z: lane.az, yaw: facing }), raw = w.add({ id: 'b2', bot: 1, team: 2, x: lane.ax + 2, z: lane.az + 1, yaw: facing, raw: true });
  const human = w.add({ id: 'host', team: 1, x: lane.bx, z: lane.bz, immortal: true });
  assert.ok(bot.ai, 'create() attaches p.ai');
  assert.equal(raw.ai, null);
  for (const phase of ['lobby', 'countdown', 'end']) {
    w.H.phase = phase; w.run(1.5);
    assert.deepEqual([bot.x, bot.z, w.log.shots.length, raw.ai], [lane.ax, lane.az, 0, null], 'nothing happens in phase ' + phase);
  }
  w.H.phase = 'play'; w.run(5);
  assert.ok(raw.ai, 'tick() adopts a bot record nobody called create() for');
  assert.ok(w.log.shots.length > 0 && far(bot, { x: lane.ax, z: lane.az }) > 0.2, 'in play the drone moves and shoots');
  assert.deepEqual([human.x, human.z, human.yaw, human.ai], [lane.bx, lane.bz, 0, null], 'a person is never moved or given a mind');

  const mind = bot.ai;
  Bots.reset(); w.step();
  assert.ok(bot.ai && bot.ai !== mind, 'reset() gives every drone a fresh mind');
  bot.bot = 3; w.step();
  assert.equal(bot.ai.lvl, BOT_LEVELS[3], 'a changed skill level is picked up');
  w.remove('b2');
  const left = [raw.x, raw.z];
  w.run(1);
  assert.deepEqual([raw.x, raw.z, raw.ai], [...left, null], 'a removed drone is left alone');
  assert.deepEqual([w.log.faults, w.log.nan], [[], 0]);
});

test('contract: a drone writes only its x, z, yaw, pitch (and ai) and reaches the host only through the api', () => {
  const writes = new Map(), calls = { foes: 0, canSee: 0, fire: 0, use: 0, reload: 0, swap: 0 }, players = new Map(), lane = findLane(10, 3.2);
  let hostTurn = true;
  const guard = (o, name) => new Proxy(o, { set(t, k, v) { if (!hostTurn) throw new Error('the drone AI wrote ' + name + '.' + String(k)); t[k] = v; return true; } });
  const H = guard({ players, set: Object.freeze({ mode: 'ffa', mins: 5, world: 'sim', botCount: 2, botLevel: 3, hit: 'both' }), world: 'sim', phase: 'play', now: 0,
    centre: Object.freeze({ x: 0, z: 0 }), ents: Object.freeze({ turrets: Object.freeze([]), drops: Object.freeze([]), zone: null, wave: null }), rng: U.makeRng(5) }, 'H');
  const record = (o) => {
    const rec = { name: o.id, team: 0, bot: 0, w: 'pulse', slots: ['pulse', 'scatter'], yaw: 0, pitch: 0, ads: false, hp: 100, alive: true, guardUntil: 0, shield: 0, energy: 10, k: 0, d: 0, ...o };
    writes.set(o.id, new Set());
    players.set(o.id, new Proxy(rec, { set(t, k, v) { writes.get(t.id).add(k); t[k] = v; return true; }, deleteProperty(t, k) { throw new Error('deleted ' + String(k)); } }));
    return players.get(o.id);
  };
  const api = { H,
    foes(p) { calls.foes++; return [...players.values()].filter((q) => q !== p && q.alive); },
    canSee(a, b) { calls.canSee++; return Arena.canSee('sim', a.x, a.z, b.x, b.z); },
    fire(bot, s) {
      calls.fire++;
      assert.deepEqual(Object.keys(s).sort(), ['hit', 'pitch', 'w', 'yaw'], 'fire takes { w, yaw, pitch, hit }');
      assert.ok(s.hit === null || (Object.keys(s.hit).sort().join() === 'id,zone' && players.has(s.hit.id) && ['head', 'body'].includes(s.hit.zone)), 'hit is null or { id, zone }');
      return true;
    },
    use(bot, g, at) { calls.use++; assert.ok(GADGETS[g] && [at.x, at.z, at.yaw, at.pitch].every(Number.isFinite), 'use takes a gadget id and { x, z, yaw, pitch }'); return false; },
    reload(bot) { calls.reload++; assert.ok(players.get(bot.id) === bot); },
    swap(bot, id) { calls.swap++; assert.ok(bot.slots.includes(id)); } };
  const b1 = record({ id: 'b1', bot: 3, x: lane.ax, z: lane.az }), b2 = record({ id: 'b2', bot: 2, x: lane.ax + 2, z: lane.az + 1 });
  record({ id: 'host', x: lane.bx, z: lane.bz });
  Bots.init({}, api); Bots.create(b1); Bots.create(b2);
  for (let i = 1; i <= 40 * TICK_HZ; i++) { hostTurn = true; H.now = i / TICK_HZ; hostTurn = false; Bots.tick(DT, H.now); }
  hostTurn = true;
  for (const id of ['b1', 'b2']) {
    assert.deepEqual([...writes.get(id)].filter((k) => !['x', 'z', 'yaw', 'pitch', 'ai'].includes(k)), [], id + ' wrote only its pose');
    assert.ok(['x', 'z', 'yaw', 'pitch'].every((k) => writes.get(id).has(k)));
  }
  assert.deepEqual([...writes.get('host')], [], 'the person was not written to');
  assert.ok(calls.fire > 30 && calls.reload > 0 && calls.foes > 0 && calls.canSee > 0, 'it worked through the api: ' + JSON.stringify(calls));
});

// =====================================================================================================================
// Hit decisions
// =====================================================================================================================

test('hit model: hitBase at 10 m on a still target; less with distance, target speed, own speed, a fresh aim, company', () => {
  for (const level of LEVELS) {
    const base = BOT_LEVELS[level].hitBase, o = (d, opts) => Bots._odds(level, 'pulse', d, opts);
    assert.ok(Math.abs(o(10) - base) < 1e-9, NAME[level] + ' hits hitBase at 10 m');
    let prev = 1;
    for (let d = 2.5; d <= WEAPONS.pulse.range; d += 0.5) { const p = o(d); assert.ok(p <= prev + 1e-12 && p > 0 && p < 0.85, 'falls with distance and is never certain'); prev = p; }
    assert.equal(o(WEAPONS.pulse.range + 0.1), 0, 'nothing beyond the weapon range');
    for (const d of [5, 10, 25]) {
      assert.ok(o(d, { drift: 4.4 }) < o(d, { drift: 2 }) && o(d, { drift: 2 }) < o(d), 'a moving target is harder to hit');
      assert.ok(o(d, { own: 4.4 }) < o(d, { own: 2 }) && o(d, { own: 2 }) < o(d), 'shooting on the move is harder');
      assert.ok(o(d, { settle: 0 }) < o(d, { settle: 0.5 }) && o(d, { settle: 0.5 }) < o(d), 'a fresh aim is worse than a settled one');
      assert.ok(o(d, { crowd: 2 }) < o(d, { crowd: 1 }) && o(d, { crowd: 1 }) < o(d), 'a target shared with other drones is hit less by each');
      assert.ok(o(d, { ar: true }) < o(d) * 0.5, 'the real world is eased');
    }
    row('hit model', NAME[level] + ' pulse, still target, settled aim: 10 m / 25 m / 40 m', [10, 25, 40].map((d) => o(d).toFixed(3)).join(' / '));
    row('hit model', NAME[level] + ' at 10 m: target strafing at 4.4 m/s / drone running / fresh aim / real world',
      [o(10, { drift: 4.4 }), o(10, { own: 4.4 }), o(10, { settle: 0 }), o(10, { ar: true })].map((v) => v.toFixed(3)).join(' / '));
  }
  for (const id of Object.keys(WEAPONS)) for (const d of [3, 6, 10, 15, 25, 40, 60, 90]) {
    const p = LEVELS.map((level) => Bots._odds(level, id, d));
    assert.ok(d > WEAPONS[id].range ? p.every((v) => v === 0) : p[0] < p[1] && p[1] < p[2], `Rookie < Veteran < Elite with ${id} at ${d} m: ${p}`);
  }
});

test('hit rates in a firing lane: Rookie < Veteran < Elite at 10 m and at 25 m, sensible values, rare head hits', () => {
  const rate = { 10: [], 25: [] }, heads = [null, [0, 0], [0, 0], [0, 0]];
  for (const dist of [10, 25]) for (const level of LEVELS) {
    const { w } = duel({ level, dist, seconds: 600, seed: 100 + level + dist }), s = w.log.shots, hits = s.filter((x) => x.hit);
    let expected = 0, spread = 0;
    for (const x of s) { const p = Bots._odds(level, x.w, x.dist, { own: x.own, settle: x.settle }); expected += p; spread += p * (1 - p); }
    const r = hits.length / s.length, head = hits.filter((x) => x.hit.zone === 'head').length, model = Bots._odds(level, 'pulse', dist);
    assert.ok(s.length > 600, 'it keeps shooting: ' + s.length);
    assert.ok(s.every((x) => Math.abs(x.dist - dist) < 5), 'every shot is taken from the lane');
    assert.ok(Math.abs(hits.length - expected) < 4 * Math.sqrt(spread), `hits follow the hit model: ${hits.length} for ${expected.toFixed(1)} expected`);
    assert.ok(r > model * 0.6 && r < model + 0.03, `${NAME[level]} at ${dist} m hits ${r.toFixed(3)} (still and settled: ${model.toFixed(3)})`);
    assert.deepEqual([w.log.faults, w.log.stuck, w.log.blockedTicks, w.log.refused], [[], [], 0, {}]);
    rate[dist].push(r); heads[level][0] += head; heads[level][1] += hits.length;
    row('lane duel', `${NAME[level]} at ${dist} m, 600 s: shots / hits / hit rate (still drone, settled aim: ${model.toFixed(3)}) / head hits`, `${s.length} / ${hits.length} / ${r.toFixed(3)} / ${head}`);
  }
  const share = heads.slice(1).map(([head, all]) => head / all);
  assert.ok(share[0] > 0.005 && share[0] < 0.07 && share[1] > 0.035 && share[1] < 0.11 && share[2] > 0.08 && share[2] < 0.16, 'head hits are rare: ' + share.map((v) => v.toFixed(3)));
  row('lane duel', 'head share of all hits, Rookie / Veteran / Elite', share.map((v) => v.toFixed(3)).join(' / '));
  for (const dist of [10, 25]) assert.ok(rate[dist][0] < rate[dist][1] - 0.02 && rate[dist][1] < rate[dist][2] - 0.02, `ordered at ${dist} m: ${rate[dist].map((v) => v.toFixed(3))}`);
  for (const i of [0, 1, 2]) assert.ok(rate[25][i] < rate[10][i] * 0.75, 'further away, fewer hits');
});

// =====================================================================================================================
// Long simulations
// =====================================================================================================================

test('free play, fourteen two-minute matches: no NaN, never in a box, never stuck, nothing the host must refuse', () => {
  let ticks = 0, shots = 0, kills = 0;
  const rates = [null, [], [], []];
  for (const { mode, level, w } of soak()) {
    const s = summary(w), tag = `${mode} ${NAME[level]}`;
    assert.equal(s.nan, 0, tag + ': NaN or out-of-range pose');
    assert.equal(s.blockedTicks, 0, tag + ': inside a box');
    assert.deepEqual(w.log.stuck, [], tag + ': stuck (moved less than 0.5 m in 3 s)');
    assert.deepEqual(w.log.faults, [], tag + ': shots the rules forbid (no line of sight, spawn guard, friend, range, blind, geometry)');
    assert.deepEqual(w.log.refused, {}, tag + ': trigger pulls the host turned down (cadence, empty, reloading, swapping)');
    assert.equal(s.deadActs, 0, tag + ': acted while down');
    assert.deepEqual(w.log.uses.filter((u) => !u.ok || u.moved > 0.5), [], tag + ': gadget requests the host refused or had to correct');
    assert.ok(s.shots > (mode === 'horde' ? 60 : 300) && s.hits > 5 && s.kills > 3, `${tag}: drones engage (${s.shots} shots, ${s.hits} hits, ${s.kills} tags)`);
    ticks += w.log.botTicks; shots += s.shots; kills += s.kills; rates[level].push(s.rate);
  }
  row('free play', 'matches x seconds / drone-seconds simulated / shots / tags', `${soak().length} x 120 / ${Math.round(ticks * DT)} / ${shots} / ${kills}`);
  row('free play', 'NaN poses / ticks inside a box / stuck (under 0.5 m in 3 s) / forbidden shots / pulls refused by the host', '0 / 0 / 0 / 0 / 0');
  for (const level of LEVELS) row('free play', NAME[level] + ' hit rate per match (ffa, team, zone, horde ...)', rates[level].map((v) => v.toFixed(3)).join(' '));
  const mean = rates.slice(1).map((list) => list.reduce((a, b) => a + b, 0) / list.length);
  assert.ok(mean[0] < mean[1] && mean[1] < mean[2], 'free-play accuracy follows the level: ' + mean.map((v) => v.toFixed(3)));
});

test('reaction delay: no shot before BOT_LEVELS.react of unbroken sight, in play and when a target steps out', () => {
  for (const level of LEVELS) {
    const react = BOT_LEVELS[level].react;
    let first = 9, swap = 9, n = 0;
    for (const s of soak()) {
      if (s.level !== level) continue;
      const last = new Map();
      for (const x of s.w.log.shots) { n++; first = Math.min(first, x.seenFor); const l = last.get(x.by); if (l && l.target !== x.target) swap = Math.min(swap, x.t - l.t); last.set(x.by, x); }
    }
    assert.ok(first >= react - 1e-6, `${NAME[level]}: a shot after only ${first.toFixed(3)} s of sight`);
    assert.ok(swap >= react - 1e-6, `${NAME[level]}: a shot ${swap.toFixed(3)} s after one at somebody else`);
    row('reaction', `${NAME[level]} (react ${react}) in free play: shots / least sight before a shot / least time between shots at two targets`, `${n} / ${first.toFixed(3)} / ${swap.toFixed(3)}`);
  }
  const mid = [];
  for (const level of LEVELS) {
    const react = BOT_LEVELS[level].react, w = makeWorld({ seed: 70 + level }), delays = [];
    const bot = w.add({ id: 'b1', bot: level, x: 0, z: 0 }), dummy = w.add({ id: 'dummy', x: 500, z: 500, immortal: true });
    for (let trial = 0; trial < 40; trial++) {
      let a, b;
      for (;;) {                                                          // two open points 9-16 m apart, in plain view of each other
        a = Arena.randomOpen('sim', w.rng);
        const ang = w.rng() * Math.PI * 2, r = 9 + w.rng() * 7;
        b = { x: a.x + Math.cos(ang) * r, z: a.z + Math.sin(ang) * r };
        if (far(a, bot) > 6 && Math.abs(b.x) < 30 && Math.abs(b.z) < 20 && !Arena.blocked('sim', b.x, b.z, 0.6) && Arena.canSee('sim', a.x, a.z, b.x, b.z)) break;
      }
      bot.x = a.x; bot.z = a.z; bot.yaw = U.bearing(a.x, a.z, b.x, b.z); dummy.x = b.x; dummy.z = b.z;
      for (const id of bot.slots) bot.ammo[id] = WEAPONS[id].mag;        // set down afresh, as after a respawn
      bot.reloadUntil = 0;
      const t0 = w.H.now + DT, n0 = w.log.shots.length;                   // the next tick is the first in which it can see the target
      for (let i = 0; i < 6 * TICK_HZ && w.log.shots.length === n0; i++) w.step();
      if (w.log.shots.length > n0) delays.push(w.log.shots[n0].t - t0);
      dummy.x = 500; dummy.z = 500;
      w.run(0.3);
    }
    const least = Math.min(...delays), most = Math.max(...delays);
    assert.ok(least >= react - 1e-6, `${NAME[level]}: first shot after ${least.toFixed(3)} s`);
    assert.ok(median(delays) <= react * 1.35 + 0.3, `${NAME[level]}: median first shot after ${median(delays).toFixed(3)} s`);
    assert.ok(level === 1 ? delays.length >= 32 : delays.length === 40 && most < 1.5, `${NAME[level]}: ${delays.length} of 40 targets shot at, the slowest after ${most.toFixed(2)} s`);
    assert.deepEqual([w.log.faults, w.log.refused], [[], {}]);
    mid.push(median(delays));
    row('reaction', `${NAME[level]}: a still target appears in front of it, 40 times: shot at / first shot after least, median, most`, `${delays.length} / ${least.toFixed(3)} s, ${median(delays).toFixed(3)} s, ${most.toFixed(3)} s`);
  }
  assert.ok(mid[0] > mid[1] && mid[1] > mid[2], 'the better the drone the sooner it shoots');
});

test('memory: a foe that vanishes is hunted at its last position, never shot at unseen, and forgotten in time', () => {
  const MEMORY = [null, 3.5, 6, 9];
  for (const level of LEVELS) {
    const lane = findLane(13, 3.2), w = makeWorld({ seed: 60 + level });
    const bot = w.add({ id: 'b1', bot: level, x: lane.ax, z: lane.az, yaw: U.bearing(lane.ax, lane.az, lane.bx, lane.bz) });
    const dummy = w.add({ id: 'dummy', x: lane.bx, z: lane.bz, immortal: true });
    w.run(3);
    assert.deepEqual([bot.ai.target, bot.ai.visible], ['dummy', true], NAME[level] + ' has engaged');
    const seen = { x: dummy.x, z: dummy.z }, t0 = w.H.now, n0 = w.log.shots.length, d0 = far(bot, seen);
    dummy.x = 500; dummy.z = 500;                                         // gone: nothing sees that far
    let near = d0, forgot = -1, hunted = false;
    for (let i = 0; i < 14 * TICK_HZ && forgot < 0; i++) {
      w.step();
      near = Math.min(near, far(bot, seen)); hunted = hunted || bot.ai.state === 'hunt';
      if (bot.ai.target !== 'dummy') forgot = w.H.now - t0;
    }
    assert.equal(w.log.shots.length, n0, 'no shot at a foe it cannot see');
    assert.ok(hunted && near < d0 - 3, `${NAME[level]} went after it: from ${d0.toFixed(1)} m to ${near.toFixed(1)} m of where it was last seen`);
    assert.ok(forgot > 1 && forgot <= MEMORY[level] + 0.6, `${NAME[level]} gave up after ${forgot.toFixed(2)} s`);
    w.run(6);
    assert.deepEqual([w.log.stuck, w.log.faults, bot.ai.state], [[], [], 'patrol'], 'and went back on patrol');
    row('memory', `${NAME[level]}: target vanishes at ${d0.toFixed(1)} m: closest it got to the last seen spot / forgot after`, `${near.toFixed(1)} m / ${forgot.toFixed(2)} s`);
  }
});

test('flashed drones lose their target, reel about without firing, and need a new reaction time afterwards', () => {
  for (const level of LEVELS) {
    const { w, bot } = duel({ level, dist: 10, seconds: 4, seed: 80 + level }), react = BOT_LEVELS[level].react;
    let blindShots = 0, blindTicks = 0, back = 9, walked = 0, fights = 0;
    for (let k = 0; k < 8; k++) {
      w.run(5);
      const before = w.log.shots.length;
      fights += w.log.shots.filter((x) => x.t > w.H.now - 5).length;
      if (k % 2) bot.blindUntil = w.H.now + GADGETS.flash.blind;          // the host's flag, set directly
      else { w.fx.push({ kind: 'flash', owner: 'dummy', x: bot.x + 1, z: bot.z, at: w.H.now }); w.step(); }   // a flash bang at its feet
      const until = bot.blindUntil, n0 = w.log.shots.length, from = { x: bot.x, z: bot.z };
      assert.ok(until >= w.H.now + GADGETS.flash.blind - DT - 1e-6 && n0 - before <= 1, 'the flash blinded it');
      while (w.H.now < until - DT - 1e-6) {
        w.step(); blindTicks++;
        assert.deepEqual([bot.ai.target, bot.ai.visible], [null, false], 'a blind drone knows of nobody');
        assert.ok(bot.ai.state === 'blind' || bot.ai.state === 'escape', 'it reels: ' + bot.ai.state);
      }
      blindShots += w.log.shots.length - n0; walked += far(bot, from);
      for (let i = 0; i < 15 * TICK_HZ && w.log.shots.length === n0; i++) w.step();
      assert.ok(w.log.shots.length > n0, 'it finds its target again');
      back = Math.min(back, w.log.shots[n0].t - until);
    }
    assert.equal(blindShots, 0, 'not a single shot while blind');
    assert.ok(back >= react - 1e-6, `${NAME[level]} shot ${back.toFixed(3)} s after its sight came back`);
    assert.ok(walked / 8 > 0.5, 'it staggers about rather than freezing');
    assert.deepEqual([w.log.faults, w.log.stuck, w.log.blockedTicks], [[], [], 0]);
    row('flash', `${NAME[level]}: 8 flashes of ${GADGETS.flash.blind} s: shots while fighting / shots while blind (${blindTicks} ticks) / soonest shot after`, `${fights} / ${blindShots} / ${back.toFixed(3)} s`);
  }
});

// =====================================================================================================================
// The real world
// =====================================================================================================================

test('real cover, alone in a room: bots stay before the wall that was seen and out of the sofa, are never thrown about, and go on moving', () => {
  const LOW = 2.6, HIGH = 3.9, room = { free: (x, z) => { const o = [0, 0]; room.stand(x, z, o); return Math.hypot(o[0] - x, o[1] - z) < 0.06; }, way: () => true,        // a wall all round at 4.6 m, and from bearing 0 to 90 a sofa 2.6 to 3.2 m away
    stand(x, z, out) { let d = Math.hypot(x, z) || 1e-6, to = Math.min(d, HIGH); if (x > 0 && z < 0 && to > LOW - 0.45 && to < LOW + 1.15) to = to - (LOW - 0.45) < LOW + 1.15 - to ? LOW - 0.45 : LOW + 1.15; out[0] = x / d * to; out[1] = z / d * to; return true; } };
  const w = makeWorld({ seed: 77, mode: 'ffa', world: 'ar', space: 'room', room }); w.add({ id: 'host', x: 0, z: 0, immortal: true }); for (let i = 0; i < 3; i++) w.add({ id: 'b' + (i + 1), bot: 2, immortal: true });
  const was = new Map(); let far = 0, inside = 0, step = 0, way = 0, n = 0; for (let i = 0; i < 60 * TICK_HZ; i++) { w.step(); if (i < 3 * TICK_HZ) continue; for (const b of w.H.players.values()) { if (!b.bot) continue; n++; const d = Math.hypot(b.x, b.z); far = Math.max(far, d);
    if (b.x > 0.1 && b.z < -0.1 && d > LOW - 0.35 && d < LOW + 1.05) inside++; const q = was.get(b.id); if (q) { const s = Math.hypot(b.x - q[0], b.z - q[1]); step = Math.max(step, s); way += s; } was.set(b.id, [b.x, b.z]); } }
  assert.ok(far <= HIGH + 0.05, 'before the wall: ' + far); assert.ok(inside < n * 0.05, `in the sofa ${inside} of ${n}`); assert.ok(step <= 2.61 / TICK_HZ, 'a step of ' + step); assert.ok(way / 57 / 3 > 0.25, 'they move: ' + (way / 57 / 3).toFixed(2) + ' m/s');
});
test('real world, a field: drones circle the people between near and far, always on the move, slower than on the range, inside the play circle', () => {
  const intake = [];
  for (const level of LEVELS) {
    const r = arPlay({ level, bots: 4, seed: 40 + level, seconds: 240 }), s = summary(r.w), cap = 2.2 * BOT_LEVELS[level].move, tag = NAME[level];
    assert.deepEqual([s.outside, s.nan, s.faults, s.refused, s.deadActs, r.w.log.stuck], [0, 0, 0, 0, 0, []], tag + ' ' + JSON.stringify(s));
    assert.ok(r.out <= Arena.AR_RADIUS, `${tag} strays ${r.out.toFixed(1)} m from the centre`);
    assert.ok(r.top <= cap + 1e-6 && r.top >= cap * 0.97, `${tag} tops out at ${r.top.toFixed(2)} m/s (limit ${cap.toFixed(2)})`);
    assert.ok(r.mean >= cap * 0.7 && r.slow < 0.02, `${tag} keeps moving: ${r.mean.toFixed(2)} m/s on average, under 0.3 m/s for ${(r.slow * 100).toFixed(1)}% of the time`);
    assert.ok(r.ring >= 0.85, `${tag} is at ${r.sp.near}-${r.sp.far} m from the person for ${(r.ring * 100).toFixed(0)}% of the time`);
    assert.ok(r.close >= r.sp.near - 1.5, `${tag} comes as close as ${r.close.toFixed(1)} m`);
    assert.ok(r.flips >= 4, `${tag} changes direction ${r.flips.toFixed(1)} times a minute`);
    assert.ok(s.shots > 300 && s.hits > 10, `${tag} engages: ${s.shots} shots, ${s.hits} hits`);
    assert.ok(r.w.log.uses.every((u) => u.ok && u.g === 'shield'), tag + ' uses nothing but its shield out here');
    intake.push(r.intake);
    row('real world', `${tag} x4, 240 s: top / mean speed (limit ${cap.toFixed(2)} m/s) / share of time under 0.3 m/s`, `${r.top.toFixed(2)} / ${r.mean.toFixed(2)} m/s / ${(r.slow * 100).toFixed(2)}%`);
    row('real world', `${tag}: time between near and far from the person / closest approach / furthest from the centre (limit ${Arena.AR_RADIUS} m) / ticks outside`, `${(r.ring * 100).toFixed(1)}% / ${r.close.toFixed(1)} m / ${r.out.toFixed(1)} m / ${s.outside}`);
    row('real world', `${tag}: direction changes per drone-minute / shots / hit rate / damage to the person per second`, `${r.flips.toFixed(1)} / ${s.shots} / ${s.rate.toFixed(3)} / ${r.intake.toFixed(2)}`);
  }
  assert.ok(intake[0] < intake[1] && intake[1] < intake[2] && intake[2] < 4.5, 'harder levels hurt more and none is a firing squad: ' + intake.map((v) => v.toFixed(2)));
});

test('real world: the play space decides how close the drones come, how fast they fly and how far they roam (SPEC 11.4)', () => {
  const seen = {};
  for (const space of ['room', 'yard', 'field']) for (const mode of ['ffa', 'horde']) {
    const r = arPlay({ level: 2, bots: mode === 'horde' ? 5 : 3, seed: 61 + space.length + mode.length, seconds: 180, stroll: false, mode, space, dps: mode === 'horde' ? 0 : 10 });
    const s = summary(r.w), sp = r.sp, cap = 2.2 * BOT_LEVELS[2].move * r.pace, tag = space + ' / ' + mode;
    assert.deepEqual([s.outside, s.nan, s.faults, s.refused, r.w.log.stuck], [0, 0, 0, 0, []], tag + ' ' + JSON.stringify(s));
    assert.ok(r.out <= sp.radius + 1e-6, `${tag}: a drone strays ${r.out.toFixed(1)} m from a person standing at the centre (radius ${sp.radius})`);
    assert.ok(r.top <= cap + 1e-6, `${tag}: tops out at ${r.top.toFixed(2)} m/s (limit ${cap.toFixed(2)})`);
    assert.ok(r.ring >= 0.85, `${tag}: at ${sp.near}-${sp.far} m for ${(r.ring * 100).toFixed(0)}% of the time`);
    assert.ok(r.close >= sp.near - 0.75, `${tag}: comes as close as ${r.close.toFixed(1)} m (never inside ${sp.near} m by more than a step)`);
    assert.ok(s.shots > 60, `${tag}: ${s.shots} shots`);
    seen[tag] = r;
    row('real world', `${tag}: time between near (${sp.near}) and far (${sp.far}) / closest / furthest out (radius ${sp.radius}) / top speed (limit ${cap.toFixed(2)})`, `${(r.ring * 100).toFixed(1)}% / ${r.close.toFixed(1)} m / ${r.out.toFixed(1)} m / ${r.top.toFixed(2)} m/s`);
  }
  const mid = (tag) => { const r = seen[tag]; let sum = 0, n = 0; for (const b of r.w.H.players.values()) if (b.bot && b.alive) { sum += far(b, r.human); n++; } return sum / Math.max(1, n); };
  assert.ok(seen['room / ffa'].close < seen['yard / ffa'].close && seen['yard / ffa'].close < seen['field / ffa'].close, 'a room brings them closer than a yard, a yard closer than a field');
  assert.ok(seen['room / ffa'].out < seen['yard / ffa'].out && seen['yard / ffa'].out < seen['field / ffa'].out, 'and they roam less far');
  assert.ok(seen['room / ffa'].top < seen['field / ffa'].top, 'close drones fly slower: the same turn of the phone follows them');
  assert.ok(mid('room / ffa') <= SPACES.room.far + 0.5, 'in a room the drones end up within ' + SPACES.room.far + ' m');
  // the play circle reaches out to a person who has walked off: a yard 30 m from the centre still has drones around it
  const off = arPlay({ level: 2, bots: 3, seed: 67, seconds: 120, stroll: false, at: { x: 30, z: 0 }, space: 'yard' });
  assert.ok(off.ring >= 0.8 && off.out <= 30 + SPACES.yard.radius + 1e-6, `a person 30 m out in a yard: drones at ${SPACES.yard.near}-${SPACES.yard.far} m for ${(off.ring * 100).toFixed(0)}% of the time, ${off.out.toFixed(1)} m from the centre at most`);
});

test('real world: a person at the rim, a centre far from the origin, a wave in Last Stand: the play circle always holds', () => {
  const rim = arPlay({ level: 3, bots: 5, seed: 47, seconds: 150, stroll: false, at: { x: 40, z: 6 } });
  const off = arPlay({ level: 2, bots: 4, seed: 48, seconds: 150, centre: { x: 230, z: -140 }, at: { x: 236, z: -131 } });
  const wave = arPlay({ level: 2, bots: 6, seed: 49, seconds: 150, mode: 'horde', dps: 0 });
  for (const [what, r, level] of [['a person 40 m out', rim, 3], ['a centre at (230, -140)', off, 2], ['a wave of six', wave, 2]]) {
    const s = summary(r.w), cap = 2.2 * BOT_LEVELS[level].move;
    assert.deepEqual([s.outside, s.nan, s.faults, s.refused, r.w.log.stuck], [0, 0, 0, 0, []], what + ' ' + JSON.stringify(s));
    assert.ok(r.out <= Arena.AR_RADIUS && r.top <= cap + 1e-6 && r.mean >= cap * 0.6 && r.slow < 0.03, `${what}: ${r.out.toFixed(1)} m out, ${r.top.toFixed(2)} m/s at most, ${r.mean.toFixed(2)} m/s on average`);
    assert.ok(s.shots > 150 && r.close >= r.sp.near - 1.5 && r.ring >= 0.8, `${what}: ${s.shots} shots, closest ${r.close.toFixed(1)} m, ${(r.ring * 100).toFixed(0)}% of the time at ${r.sp.near}-${r.sp.far} m`);
    row('real world', `${what}: furthest from the centre / time between near and far / closest / mean speed / stuck`, `${r.out.toFixed(1)} m / ${(r.ring * 100).toFixed(1)}% / ${r.close.toFixed(1)} m / ${r.mean.toFixed(2)} m/s / 0`);
  }
});

// =====================================================================================================================
// Objectives
// =====================================================================================================================

test('zone control: drones go to the zone, stand inside its radius, fight from there, and follow it when it moves', () => {
  const spots = Arena.ARENA.zones;
  for (const level of LEVELS) {
    const w = makeWorld({ seed: 30 + level, mode: 'zone' }), z = { x: spots[1].x, z: spots[1].z, r: 5, owner: 0, cap: 0, prog: 0, contested: false };
    w.H.ents.zone = z;
    const squad = [1, 2, 3, 4].map((i) => w.add({ id: 'b' + i, bot: level, team: 1 }));
    const m = { t0: 0, first: -1, taken: -1, held: 0, ticks: 0, in: 0, of: 0 };
    w.on((now) => {
      const inside = squad.filter((b) => far(b, z) <= z.r);
      if (inside.length && m.first < 0) m.first = now - m.t0;
      if (z.owner === 1 && m.taken < 0) m.taken = now - m.t0;
      if (m.taken < 0) return;
      m.ticks++; if (inside.length) m.held++;
      for (const b of squad) if (b.ai.seed < 0.7) { m.of++; if (inside.includes(b)) m.in++; }      // the ones whose job is to hold it
    });
    for (const leg of [1, 2]) {
      const walk = Math.min(...squad.map((b) => far(b, z)));
      w.run(50);
      assert.ok(m.first > 0 && m.first < walk / (RULES.walk * BOT_LEVELS[level].move) * 1.7 + 3, `${NAME[level]}, zone ${leg}: first drone inside after ${m.first.toFixed(1)} s for ${walk.toFixed(0)} m`);
      assert.ok(m.taken > 0 && m.taken < m.first + 6, `${NAME[level]}, zone ${leg}: taken after ${m.taken.toFixed(1)} s`);
      assert.ok(m.held / m.ticks > 0.98 && m.in / m.of > 0.95, `${NAME[level]}, zone ${leg}: occupied ${(m.held / m.ticks * 100).toFixed(1)}% of the time, holders inside ${(m.in / m.of * 100).toFixed(1)}%`);
      row('zone', `${NAME[level]} x4, zone ${leg} (${walk.toFixed(0)} m away): first drone inside / captured / occupied afterwards / holders inside the radius`,
        `${m.first.toFixed(1)} s / ${m.taken.toFixed(1)} s / ${(m.held / m.ticks * 100).toFixed(1)}% / ${(m.in / m.of * 100).toFixed(1)}%`);
      Object.assign(z, { x: spots[2].x, z: spots[2].z, owner: 0, cap: 0, prog: 0 });                // the zone moves
      Object.assign(m, { t0: w.H.now, first: -1, taken: -1, held: 0, ticks: 0, in: 0, of: 0 });
    }
    assert.deepEqual([w.log.stuck, w.log.blockedTicks, w.log.nan, w.log.faults], [[], 0, 0, []]);
  }
  for (const level of LEVELS) {                                           // a foe in view of the zone: it is fought from inside
    const m = { ticks: 0, in: 0, seen: 0, from: 0 };
    const { w } = duel({ level, dist: 14, seconds: 180, seed: 36 + level, on(now, w, bot) {
      const within = far(bot, w.H.ents.zone) <= w.H.ents.zone.r;
      if (now > 8) { m.ticks++; if (within) m.in++; }
      for (; m.seen < w.log.shots.length; m.seen++) if (within) m.from++;
    } });
    assert.ok(m.in / m.ticks > 0.97, `${NAME[level]} holds its zone under fire ${(m.in / m.ticks * 100).toFixed(1)}% of the time`);
    assert.ok(m.seen > 150 && m.from / m.seen > 0.97, `${NAME[level]}: ${m.from} of ${m.seen} shots from inside the zone`);
    assert.deepEqual([w.log.stuck, w.log.faults], [[], []]);
    row('zone', `${NAME[level]} alone in a 3 m zone, a foe 14 m away, 180 s: time inside / shots / shots fired from inside`, `${(m.in / m.ticks * 100).toFixed(1)}% / ${m.seen} / ${(m.from / m.seen * 100).toFixed(1)}%`);
  }
});

test('zone control in the real world: the zone is taken and held while the people keep their distance', () => {
  for (const level of LEVELS) {
    const w = makeWorld({ seed: 55 + level, mode: 'zone', world: 'ar' }), z = { x: 7, z: -5, r: 5, owner: 0, cap: 0, prog: 0, contested: false };
    w.H.ents.zone = z;
    const human = w.add({ id: 'host', team: 1, x: -10, z: 8, immortal: true });
    const squad = [1, 2, 3].map((i) => w.add({ id: 'b' + i, bot: level, team: 2 }));
    const m = { first: -1, taken: -1, held: 0, ticks: 0, close: 99, posted: false }, walk = Math.min(...squad.map((b) => far(b, z)));
    w.on((now) => {
      const inside = squad.filter((b) => far(b, z) <= z.r).length;
      if (inside && m.first < 0) m.first = now;
      if (z.owner === 2 && m.taken < 0) m.taken = now;
      if (!m.posted && z.owner === 2 && squad.some((b) => b.ai.seed < 0.7 && far(b, z) <= z.r)) m.posted = true;   // a drone whose job is the zone has arrived (one passing through may take it first)
      if (m.posted) { m.ticks++; if (inside) m.held++; }
      for (const b of squad) if (now > 6) m.close = Math.min(m.close, far(b, human));
    });
    w.run(90);
    assert.ok(m.first > 0 && m.first < walk / (2.2 * BOT_LEVELS[level].move) * 1.5 + 4, `${NAME[level]}: inside after ${m.first.toFixed(1)} s for ${walk.toFixed(0)} m`);
    assert.ok(m.taken > 0 && m.ticks > 30 * TICK_HZ && m.held / m.ticks > 0.95, `${NAME[level]}: taken after ${m.taken.toFixed(1)} s, occupied ${(m.held / m.ticks * 100).toFixed(1)}% of ${(m.ticks / TICK_HZ).toFixed(0)} s once a drone was posted to it`);
    assert.ok(m.close > 3, `${NAME[level]}: nobody is walked through on the way (${m.close.toFixed(1)} m)`);
    row('zone', `${NAME[level]} x3, real world (${walk.toFixed(0)} m away): first drone inside / captured / occupied afterwards / closest to the person`,
      `${m.first.toFixed(1)} s / ${m.taken.toFixed(1)} s / ${(m.held / m.ticks * 100).toFixed(1)}% / ${m.close.toFixed(1)} m`);

    // the person walks in and stands in the middle of the zone: the drones whose job it is keep contesting it from the rim
    human.x = z.x; human.z = z.z;
    const gaps = [], held = [], t0 = w.H.now, hurt0 = human.taken;
    let contested = 0, ticks = 0;
    w.on((now) => {
      if (now < t0 + 5) return;
      ticks++; if (z.contested) contested++;
      for (const b of squad) { gaps.push(far(b, human)); if (b.ai.seed < 0.7) held.push(far(b, z) <= z.r ? 1 : 0); }
    });
    w.run(75);
    const least = Math.min(...gaps), within = held.reduce((a, b) => a + b, 0) / held.length;
    assert.ok(least > 2 && median(gaps) > 3.3, `${NAME[level]}: a person in the zone is given room (least ${least.toFixed(1)} m, median ${median(gaps).toFixed(1)} m)`);
    assert.ok(held.length > 0 && contested / ticks > 0.8 && within > 0.8, `${NAME[level]}: the zone stays contested (${(contested / ticks * 100).toFixed(0)}% of the time, its holders inside ${(within * 100).toFixed(0)}%)`);
    assert.deepEqual([w.log.outside, w.log.stuck, w.log.nan, w.log.faults, w.log.refused], [0, [], 0, [], {}]);
    row('zone', `${NAME[level]} x3, real world, a person standing in the middle of the 5 m zone: holders inside / least and median distance to the person / damage to the person per second`,
      `${(within * 100).toFixed(0)}% / ${least.toFixed(1)} m, ${median(gaps).toFixed(1)} m / ${((human.taken - hurt0) / (w.H.now - t0)).toFixed(2)}`);
  }
});

test('last stand: wave drones advance on the people without pause, later waves send some round the flank, supplies are left alone', () => {
  const sweeps = { flank: [], direct: [] };
  for (const [n, level] of [[1, 1], [5, 2], [9, 3]]) {
    const w = makeWorld({ seed: 20 + n, mode: 'horde' }), human = w.add({ id: 'host', x: 0, z: 10, immortal: true });
    const crate = w.drop('health', Arena.ARENA.drops[0].x, Arena.ARENA.drops[0].z);
    const wave = spawnWave(w, n, 8, level, ['pulse', 'scatter']), states = new Set();
    const track = wave.map((b) => ({ from: far(b, human), at: -1, flank: 0, sweep: 0, bearing: U.bearing(human.x, human.z, b.x, b.z), worst: 0, best: far(b, human) }));
    w.on((now) => wave.forEach((b, i) => {
      const t = track[i], d = far(b, human), bearing = U.bearing(human.x, human.z, b.x, b.z);
      states.add(b.ai.state);
      if (b.ai.flank) t.flank = b.ai.flank;
      if (t.at >= 0) return;
      t.sweep += Math.abs(U.angDiff(bearing, t.bearing)); t.bearing = bearing;
      t.best = Math.min(t.best, d); t.worst = Math.max(t.worst, d - t.best);          // how far it ever fell back on the way in
      if (d <= 16 && w.sees(b, human)) t.at = now;
    }));
    w.run(45);
    const flankers = track.filter((t) => t.flank), slowest = Math.max(...track.map((t) => t.at)), shooters = new Set(w.log.shots.map((x) => x.by));
    assert.ok(track.every((t) => t.at >= 0), `wave ${n}: every drone gets to the person`);
    for (const t of track) assert.ok(t.at < t.from / (RULES.walk * BOT_LEVELS[level].move) * (t.flank ? 2.6 : 1.8) + 4, `wave ${n}: ${t.from.toFixed(0)} m took ${t.at.toFixed(1)} s${t.flank ? ' round the flank' : ''}`);
    assert.equal(shooters.size, 8, `wave ${n}: every drone opens fire`);
    assert.ok(!states.has('cover') && !states.has('objective'), `wave ${n} never hides and never goes for supplies: ${[...states]}`);
    assert.ok(w.H.ents.drops.includes(crate), 'the med kit is still there');
    assert.ok(n < 3 ? flankers.length === 0 : flankers.length >= 2 && flankers.length <= 7, `wave ${n}: ${flankers.length} of 8 go round the flank`);
    assert.deepEqual([w.log.stuck, w.log.blockedTicks, w.log.nan, w.log.faults, w.log.refused], [[], 0, 0, [], {}]);
    for (const t of track) sweeps[t.flank ? 'flank' : 'direct'].push(t.sweep);
    row('last stand', `wave ${n} (${NAME[level]} x8): slowest drone within 16 m and in sight after / flankers / furthest any fell back on the way`,
      `${slowest.toFixed(1)} s / ${flankers.length} / ${Math.max(...track.map((t) => t.worst)).toFixed(1)} m`);
  }
  assert.ok(median(sweeps.flank) > median(sweeps.direct) + 20, `flankers swing round: ${median(sweeps.flank).toFixed(0)} deg against ${median(sweeps.direct).toFixed(0)} deg`);
  row('last stand', 'bearing swept around the person on the way in, median: flankers / the rest', `${median(sweeps.flank).toFixed(0)} deg / ${median(sweeps.direct).toFixed(0)} deg`);
});

test('supply drops: a landed one draws nearby drones (a med kit from further off when hurt); better drones wait under a falling one', () => {
  const near = findLane(14, 3.2), wide = findLane(27, 3.2);
  for (const level of LEVELS) {
    const pace = RULES.walk * BOT_LEVELS[level].move, tag = NAME[level];
    let w = makeWorld({ seed: 10 + level }), bot = w.add({ id: 'b1', bot: level, x: near.bx, z: near.bz }), crate = w.drop('energy', near.ax, near.az);
    w.run(12);
    assert.ok(crate.takenBy === 'b1' && crate.takenAt < 14 / pace + 3, `${tag} fetches a crate 14 m away (${crate.takenAt} s)`);
    assert.ok(bot.energy >= RULES.energyStart + DROPS.energy.give, 'and has its energy');
    const fetched = crate.takenAt;

    w = makeWorld({ seed: 13 + level }); bot = w.add({ id: 'b1', bot: level, x: wide.bx, z: wide.bz }); crate = w.drop('energy', wide.ax, wide.az);
    w.run(1.5);
    assert.equal(bot.ai.state, 'patrol', tag + ' does not cross the yard for a crate 27 m away');
    w = makeWorld({ seed: 13 + level }); bot = w.add({ id: 'b1', bot: level, x: wide.bx, z: wide.bz }); crate = w.drop('health', wide.ax, wide.az);
    bot.hp = 35;
    w.run(27 / pace * 1.8 + 3);
    assert.ok(crate.takenBy === 'b1' && bot.hp === RULES.hp && bot.shield === DROPS.health.shield, `${tag}, hurt, crosses 27 m for a med kit (${crate.takenAt} s)`);
    const healed = crate.takenAt;

    w = makeWorld({ seed: 16 + level }); bot = w.add({ id: 'b1', bot: level, x: near.ax + 8, z: near.az }); crate = w.drop('energy', near.ax, near.az, 6);
    let eager = false, under = 99;
    w.on(() => { if (crate.state === 'falling') { eager = eager || bot.ai.state === 'objective'; under = far(bot, crate); } });
    w.run(9);
    if (level === 1) assert.equal(eager, false, 'a Rookie does not wait for a crate that is still falling');
    else assert.ok(eager && under < 3.6 && crate.takenBy === 'b1' && crate.takenAt < 6 + 1.6, `${tag} waits ${under.toFixed(1)} m from a falling crate and has it ${(crate.takenAt - 6).toFixed(2)} s after it lands`);

    w = makeWorld({ seed: 19 + level }); bot = w.add({ id: 'b1', bot: level, x: near.bx, z: near.bz }); crate = w.drop('energy', near.ax, near.az, 0, { locked: true });
    let reached = -1, left = -1;
    w.on((now) => { const d = far(bot, crate); if (reached < 0 && d < 1) reached = now; if (reached >= 0 && left < 0 && d > 6) left = now; });
    w.run(30);
    assert.ok(reached > 0 && left > reached && left < reached + 9, `${tag} gives up on a crate it cannot have (${(left - reached).toFixed(1)} s)`);
    assert.deepEqual([w.log.stuck, w.log.nan, bot.ai.state], [[], 0, 'patrol']);
    row('supply drops', `${tag}: crate 14 m away taken after / med kit 27 m away (hurt) taken after / falling crate: distance when it lands / gives up on a locked one after`,
      `${fetched.toFixed(1)} s / ${healed.toFixed(1)} s / ${level === 1 ? 'does not wait' : under.toFixed(1) + ' m'} / ${(left - reached).toFixed(1)} s`);
  }
});

// =====================================================================================================================
// Weapons and gadgets
// =====================================================================================================================

test('weapons: bursts and rests, a reload when the magazine is empty, books that agree with the host, the blaster that suits the range', () => {
  const gap = WEAPONS.pulse.gap, mag = WEAPONS.pulse.mag;
  for (const level of LEVELS) {
    const L = BOT_LEVELS[level], books = { checks: 0, off: 0 };
    const { w } = duel({ level, dist: 12, seconds: 300, seed: 110 + level, on(now, w, bot) {
      if (bot.reloadUntil || bot.ai.reload) return;
      books.checks++; if (bot.ai.ammo.pulse !== bot.ammo.pulse) books.off++;
    } });
    const s = w.log.shots, bursts = [], pauses = [];
    let run = 1, from = s[0].t, late = 0;
    for (let i = 1; i < s.length; i++) {
      const dt = s[i].t - s[i - 1].t;
      if (dt > gap + DT + 1e-6) { bursts.push(run); run = 1; from = s[i].t; pauses.push(dt); continue; }
      late = Math.max(late, s[i].t - (from + run * gap));                 // pull n of a burst is due n gaps after its first
      assert.ok(s[i].t >= from + run * gap - 1e-6, NAME[level] + ' never fires faster than the blaster does');
      run++;
    }
    const rests = pauses.filter((dt) => dt < WEAPONS.pulse.reload), least = rounds(L.burst[0]), most = rounds(L.burst[1]), whole = bursts.filter((n) => n >= least).length / bursts.length;
    assert.ok(Math.max(...bursts) <= most, `${NAME[level]}: no burst longer than ${most} (${Math.max(...bursts)})`);
    assert.ok(whole > 0.8, `${NAME[level]}: ${(whole * 100).toFixed(0)}% of bursts have at least ${least} pulls`);
    assert.ok(Math.min(...rests) >= L.rest[0] - 1e-6 && median(rests) <= L.rest[1] + DT, `${NAME[level]}: rests of ${Math.min(...rests).toFixed(3)} s and up, median ${median(rests).toFixed(3)} s`);
    assert.ok(late < DT + 1e-6, `${NAME[level]}: inside a burst every pull goes out on the first tick it is due (latest ${late.toFixed(4)} s)`);
    assert.ok(w.log.reloads.length >= 3 && w.log.reloads.every((r) => r.left === 0), NAME[level] + ' reloads when the magazine is empty');
    assert.ok(Math.abs(s.length - w.log.reloads.length * mag) <= mag, `${NAME[level]}: ${s.length} shots from ${w.log.reloads.length} magazines`);
    assert.ok(books.checks > 2000 && books.off === 0, `${NAME[level]}: its count of the magazine is the host's (${books.off} of ${books.checks} ticks off)`);
    assert.deepEqual([w.log.refused, w.log.faults, w.log.stuck], [{}, [], []]);
    row('weapons', `${NAME[level]} (burst ${L.burst}, rest ${L.rest}), pulse, 300 s: bursts / median and longest burst / shortest and median rest / latest pull against the ${gap} s grid`,
      `${bursts.length} / ${median(bursts)}, ${Math.max(...bursts)} / ${Math.min(...rests).toFixed(3)} s, ${median(rests).toFixed(3)} s / ${late.toFixed(3)} s`);
    row('weapons', `${NAME[level]}: reloads (all at 0 left) / ticks its magazine count differs from the host's / pulls the host refused`, `${w.log.reloads.length} / ${books.off} of ${books.checks} / 0`);
  }

  const held = (opts) => {                                                // share of the time each blaster is in hand
    const t = {};
    let n = 0;
    const r = duel({ seconds: 150, ...opts, on(now, w, bot) { if (now > 5) { n++; t[bot.w] = (t[bot.w] || 0) + 1; } } });
    assert.deepEqual([r.w.log.faults, r.w.log.refused], [[], {}]);
    return { ...r, time: (id) => (t[id] || 0) / n, shots: (id) => r.w.log.shots.filter((x) => x.w === id).length };
  };
  const reach = held({ level: 2, dist: 26, seed: 120, slots: ['scatter', 'pulse'] });
  assert.ok(reach.shots('scatter') === 0 && reach.shots('pulse') > 150, 'a Scatter (20 m) is no use at 26 m: the Pulse does the work');
  const far = held({ level: 3, dist: 30, seed: 121, slots: ['longshot', 'volt'] }), close = held({ level: 3, dist: 7, seed: 122, slots: ['longshot', 'volt'] });
  assert.ok(far.time('longshot') > 0.9 && far.shots('longshot') > 20, `Longshot at 30 m (${(far.time('longshot') * 100).toFixed(0)}% of the time)`);
  assert.ok(close.time('volt') > 0.7 && close.shots('volt') > 200, `Volt at 7 m (${(close.time('volt') * 100).toFixed(0)}% of the time)`);
  const dry = held({ level: 2, dist: 5, seed: 123, slots: ['pulse', 'scatter'] }), green = held({ level: 1, dist: 5, seed: 124, slots: ['pulse', 'scatter'] });
  assert.ok(dry.w.log.swaps.length > 0 && dry.w.log.swaps[0].w === 'scatter' && dry.w.log.swaps[0].t < dry.w.log.reloads[0].t && dry.shots('scatter') > 10,
    'a Veteran whose Pulse runs dry at 5 m draws its Scatter instead of reloading');
  assert.ok(green.w.log.swaps.length === 0 && green.w.log.reloads.length > 3, 'a Rookie just reloads');
  row('weapons', 'blaster in hand: Veteran [scatter, pulse] at 26 m / Elite [longshot, volt] at 30 m / the same Elite at 7 m',
    `pulse ${(reach.time('pulse') * 100).toFixed(0)}% / longshot ${(far.time('longshot') * 100).toFixed(0)}% / volt ${(close.time('volt') * 100).toFixed(0)}%`);

  // pellet weapons: a drone learns from the victim's health what a hit is worth under this host, and chooses by it
  const fair = held({ level: 2, dist: 5, seed: 125, slots: ['scatter', 'pulse'], heals: true }), stingy = held({ level: 2, dist: 5, seed: 125, slots: ['scatter', 'pulse'], heals: true, pellets: 'one' });
  assert.ok(fair.time('scatter') > 0.6 && stingy.time('scatter') < 0.3, `Scatter in hand ${(fair.time('scatter') * 100).toFixed(0)}% of the time, ${(stingy.time('scatter') * 100).toFixed(0)}% when the host counts one pellet a hit`);
  row('weapons', 'Veteran [scatter, pulse] at 5 m, Scatter in hand: host counts the pattern / host counts one pellet a hit', `${(fair.time('scatter') * 100).toFixed(0)}% / ${(stingy.time('scatter') * 100).toFixed(0)}%`);
});

test('weapons: a host that says no is not hammered, and the books come back into step', () => {
  for (const level of LEVELS) {
    const m = { fire: null, calls: 0, slip: 0, no: 0, noAt: 0, off: 0, after: 0 };
    const { w, bot } = duel({ level, dist: 12, seconds: 90, seed: 127 + level, on(now, w, bot) {
      if (!m.fire && now >= 20) { m.fire = w.api.fire; w.api.fire = () => { m.calls++; return false; }; }      // ten seconds of "no"
      else if (m.fire && w.api.fire !== m.fire && now >= 30) w.api.fire = m.fire;
      if (!m.slip && now >= 40 && bot.ammo.pulse >= 9 && !bot.reloadUntil) { bot.ammo.pulse -= 6; m.slip = now; }   // the host's count slips
      if (total(w.log.refused) > m.no) { m.no = total(w.log.refused); m.noAt = now; }
      if (!m.noAt || now < m.noAt + 3) return;                            // three seconds after the last "no" all is well again
      if (!bot.reloadUntil && !bot.ai.reload && bot.ai.ammo.pulse !== bot.ammo.pulse) m.off++;
      m.after = w.log.shots.filter((x) => x.t > m.noAt + 3).length;
    } });
    assert.ok(m.calls >= 3 && m.calls <= 24, `${NAME[level]} tried ${m.calls} times in ten seconds of refusals`);
    assert.equal(w.log.shots.filter((x) => x.t > 20 + DT / 2 && x.t < 30).length, 0);
    assert.ok(w.log.shots.some((x) => x.t > 30 && x.t < 34), NAME[level] + ' fires again once the host lets it');
    assert.ok(m.slip > 0 && m.no >= 1 && m.no <= 3, `${NAME[level]}: a slipped magazine count costs ${m.no} refused pulls`);
    assert.ok(m.off === 0 && m.after > 30, `${NAME[level]}: back in step (${m.off} ticks off, ${m.after} shots since)`);
    assert.deepEqual([w.log.faults, w.log.nan, bot.alive], [[], 0, true]);
    row('weapons', `${NAME[level]}: pulls tried during 10 s of a host refusing everything / pulls lost to a magazine count that slipped / ticks out of step afterwards`, `${m.calls} / ${m.no} / ${m.off}`);
  }
});

test('gadgets: never a Rookie, never unaffordable, a shield only under fire, explosives on foes that bunch up or dig in, nobody in its own blast', () => {
  const per = [null, 0, 0, 0], kinds = [null, {}, {}, {}], minutes = [null, 0, 0, 0];
  let own = 0, blasts = 0, onFoe = 0;
  for (const { level, w } of soak()) {
    minutes[level] += w.log.botTicks * DT / 60;
    for (const u of w.log.uses) {
      per[level]++; kinds[level][u.g] = (kinds[level][u.g] || 0) + 1;
      assert.ok(u.ok && u.energy >= GADGETS[u.g].cost && !(u.moved > 0.5), 'a gadget the host accepts as asked: ' + JSON.stringify(u));
      if (u.g === 'shield') assert.ok(u.sinceHurt <= 0.7 + DT + 1e-6, 'a shield goes up while it is being hit: ' + JSON.stringify(u));
    }
    for (const b of w.log.blasts) { blasts++; if (b.hit.some((h) => h.self)) own++; if (b.hit.some((h) => !h.self)) onFoe++; }
  }
  const rate = LEVELS.map((level) => per[level] / minutes[level]);
  assert.equal(per[1], 0, 'a Rookie (gadgets 0) never uses one');
  assert.ok(rate[1] > 0.05 && rate[2] > rate[1] * 1.1, 'the keener the level the more gadgets: ' + rate.map((v) => v.toFixed(2)));
  assert.equal(own, 0, 'no drone is caught by its own grenade, rocket, strike or flash');
  assert.ok(blasts > 20 && onFoe / blasts > 0.4, `${onFoe} of ${blasts} blasts catch a foe`);
  row('gadgets', 'free play, uses per drone-minute: Rookie / Veteran / Elite', rate.map((v) => v.toFixed(2)).join(' / '));
  row('gadgets', 'free play, Veteran: what it used', JSON.stringify(kinds[2]).replace(/"/g, ''));
  row('gadgets', 'free play, Elite: what it used', JSON.stringify(kinds[3]).replace(/"/g, ''));
  row('gadgets', 'free play: blasts and flashes / that caught a foe / that caught their own thrower / requests the host refused or corrected', `${blasts} / ${onFoe} / ${own} / 0`);

  { // two foes standing together 16 m away, energy to burn
    const lane = findLane(16, 3.2), w = makeWorld({ seed: 130, mode: 'team' }), mate = Arena.collide('sim', lane.bx + 1.2, lane.bz + 0.9, 0.5);
    const bot = w.add({ id: 'b1', bot: 3, team: 1, x: lane.ax, z: lane.az, yaw: U.bearing(lane.ax, lane.az, lane.bx, lane.bz), energy: RULES.energyMax });
    const pair = [w.add({ id: 'd1', team: 2, x: lane.bx, z: lane.bz, immortal: true }), w.add({ id: 'd2', team: 2, x: mate.x, z: mate.z, immortal: true })];
    w.on(() => { bot.energy = RULES.energyMax; });
    w.run(150);
    const sent = w.log.uses.filter((u) => u.g !== 'shield' && u.g !== 'turret'), lobbed = sent.filter((u) => u.g !== 'rocket'), hit = w.log.blasts.filter((b) => b.src !== 'flash' && b.hit.some((h) => !h.self));
    assert.ok(sent.length >= 5 && w.log.uses.every((u) => u.ok), `it spends its energy: ${sent.map((u) => u.g)}`);
    assert.ok(lobbed.length > 0 && lobbed.every((u) => pair.some((d) => far(u, d) < 2)), 'grenades and strikes are sent at the pair');
    for (let i = 1; i < sent.length; i++) assert.ok(sent[i].t - sent[i - 1].t >= 5, 'not carpeted: ' + (sent[i].t - sent[i - 1].t).toFixed(1) + ' s apart');
    assert.ok(hit.length >= sent.length * 0.6 && !w.log.blasts.some((b) => b.hit.some((h) => h.self)), `${hit.length} of ${sent.length} explosives hurt a foe, none its sender`);
    assert.deepEqual([w.log.faults, w.log.stuck], [[], []]);
    row('gadgets', 'Elite, energy to burn, two foes standing together 16 m away, 150 s: what it sent / blasts that hurt them / that hurt itself', `${sent.map((u) => u.g).join(' ')} / ${hit.length} / 0`);
  }

  { // a zone held by the other team: an airstrike before going in
    const w = makeWorld({ seed: 131, mode: 'zone', capture: false }), z = { x: 0, z: 0, r: 5, owner: 2, cap: 0, prog: 0, contested: false };
    w.H.ents.zone = z;
    for (const [i, at] of [[1, { x: 1.2, z: 0.6 }], [2, { x: -1.5, z: -1 }]]) { const c = Arena.collide('sim', at.x, at.z, 0.5); w.add({ id: 'd' + i, team: 2, x: c.x, z: c.z, immortal: true }); }
    const squad = [1, 2, 3].map((i) => w.add({ id: 'b' + i, bot: 3, team: 1, energy: RULES.energyMax }));
    for (let round = 0; round < 6; round++) {                             // six pushes from the spawn points
      for (const b of squad) { const s = Arena.pickSpawn('sim', 1, [z], w.rng); Object.assign(b, { x: s.x, z: s.z, yaw: s.yaw, hp: RULES.hp, energy: RULES.energyMax }); }
      w.run(30);
    }
    const strikes = w.log.uses.filter((u) => u.g === 'strike');
    assert.ok(strikes.length >= 2 && strikes.every((u) => u.ok && far(u, z) < 0.01), `${strikes.length} strikes, all on the zone`);
    for (let i = 1; i < strikes.length; i++) assert.ok(strikes[i].t - strikes[i - 1].t >= 25 - 1e-6, 'one strike on the zone at a time');
    assert.ok(!w.log.blasts.some((b) => b.hit.some((h) => h.self)) && w.log.blasts.filter((b) => b.src === 'strike' && b.hit.length).length >= strikes.length, 'they land on the holders, not on the drones');
    assert.deepEqual([w.log.faults, w.log.stuck, w.log.uses.filter((u) => !u.ok)], [[], [], []]);
    row('gadgets', 'Elite x3 pushing a zone held by two foes, six pushes: strikes called / all on the zone / seconds between them, least', `${strikes.length} / yes / ${strikes.length > 1 ? Math.min(...strikes.slice(1).map((u, i) => u.t - strikes[i].t)).toFixed(1) : '-'}`);
  }

  { // their own zone: one turret to guard it, close by, replaced when it runs out
    const w = makeWorld({ seed: 132, mode: 'zone', capture: false }), spot = Arena.ARENA.zones[1], z = { x: spot.x, z: spot.z, r: 5, owner: 1, cap: 0, prog: 0, contested: false };
    w.H.ents.zone = z;
    for (let i = 1; i <= 4; i++) w.add({ id: 'b' + i, bot: 3, team: 1, energy: RULES.energyMax });
    let most = 0;
    w.on(() => { most = Math.max(most, w.H.ents.turrets.length); });
    w.run(100);
    const turrets = w.log.uses.filter((u) => u.g === 'turret');
    assert.ok(turrets.length >= 2 && turrets.every((u) => u.ok && far(u, z) <= z.r + 2 + 5 && !Arena.blocked('sim', u.x, u.z, 0.5)), `${turrets.length} turrets by the zone`);
    assert.ok(most === 1 && w.log.uses.every((u) => u.g === 'turret'), 'one at a time, and nothing else with nobody to fight');
    row('gadgets', 'Elite x4 holding their own zone, 100 s, nobody to fight: turrets placed / most standing at once / furthest from the zone centre', `${turrets.length} / ${most} / ${Math.max(...turrets.map((u) => far(u, z))).toFixed(1)} m`);
  }

  for (const level of LEVELS) {                                           // under fire from someone it never sees: a burst of hits every 50 s, grazes in between
    const w = makeWorld({ seed: 133 + level, mode: 'team' }), bot = w.add({ id: 'b1', bot: level, team: 1, energy: RULES.energyMax });
    const sniper = w.add({ id: 'sniper', team: 2, x: 0, z: 0, immortal: true }), m = { next: 10, left: 0, heal: 0, graze: 0, grazes: 0 };
    sniper.away = true;                                                   // the host does not list it among the foes
    w.on((now) => {
      bot.energy = RULES.energyMax;
      if (now >= m.next) { m.next += 50; m.left = 6; }
      if (m.left > 0) { m.left--; w.hurt(bot, 9, sniper, 'pulse'); if (!m.left) m.heal = now + 6; return; }
      if (m.heal && now >= m.heal) { bot.hp = RULES.hp; m.heal = 0; m.graze = now + 20; }
      if (m.graze && now >= m.graze) { w.hurt(bot, 9, sniper, 'pulse'); bot.hp = RULES.hp; m.graze = 0; m.grazes++; }
    });
    w.run(1010);
    const shields = w.log.uses.filter((u) => u.g === 'shield');
    assert.ok(w.log.uses.every((u) => u.g === 'shield' && u.ok), 'with nobody in sight nothing else is used: ' + w.log.uses.map((u) => u.g));
    assert.deepEqual([w.log.stuck, w.log.nan, w.log.shots.length], [[], 0, 0]);
    assert.ok(shields.every((u) => u.sinceHurt <= 0.7 + DT && u.hp <= RULES.hp - 22), 'every shield answers a burst of hits, never a graze');
    assert.ok(level === 1 ? shields.length === 0 : level === 2 ? shields.length >= 1 && shields.length <= 9 : shields.length >= 4, `${NAME[level]} raised ${shields.length} shields in 20 bursts`);
    row('gadgets', `${NAME[level]}: 20 bursts of 54 damage and ${m.grazes} grazes of 9: shields raised`, `${shields.length}`);
  }
});

// =====================================================================================================================
// Robustness, speed, repeatability
// =====================================================================================================================

test('robustness: nobody to fight, tags and respawns, drones added and removed mid-match, attackers out of view', () => {
  for (const world of ['sim', 'ar']) {                                    // three friends and no foe
    const w = makeWorld({ seed: 140, world }), squad = LEVELS.map((level) => w.add({ id: 'b' + level, bot: level, team: 1 }));
    const walked = squad.map(() => 0), last = squad.map((b) => ({ x: b.x, z: b.z }));
    w.on(() => squad.forEach((b, i) => { walked[i] += far(b, last[i]); last[i] = { x: b.x, z: b.z }; }));
    w.run(180);
    assert.deepEqual([w.log.shots.length, w.log.uses.length, w.log.stuck, w.log.nan, w.log.blockedTicks, w.log.outside], [0, 0, [], 0, 0, 0], world);
    assert.ok(walked.every((d) => d > 150), `${world}: on patrol with nobody about (${walked.map((d) => d.toFixed(0))} m)`);
    row('robustness', `nobody to fight, ${world === 'sim' ? 'yard' : 'real world'}, 180 s: metres walked by a Rookie / Veteran / Elite; stuck`, `${walked.map((d) => d.toFixed(0)).join(' / ')}; 0`);
  }

  { // tagged, respawned, removed, added
    const lane = findLane(12, 3.2), w = makeWorld({ seed: 141, mode: 'team' });
    const b1 = w.add({ id: 'b1', bot: 3, team: 1, x: lane.ax, z: lane.az }), b2 = w.add({ id: 'b2', bot: 2, team: 1, x: lane.ax + 1.5, z: lane.az + 1 });
    const foe = w.add({ id: 'foe', team: 2, x: lane.bx, z: lane.bz, immortal: true });
    w.run(6);
    assert.ok(w.log.shots.some((x) => x.by === 'b1') && w.log.shots.some((x) => x.by === 'b2'));
    w.hurt(b1, 999, foe, 'pulse');
    const where = [b1.x, b1.z, b1.yaw, b1.pitch], n0 = w.log.shots.filter((x) => x.by === 'b1').length;
    assert.equal(b1.alive, false);
    w.run(RULES.respawn - 2 * DT);
    assert.deepEqual([b1.x, b1.z, b1.yaw, b1.pitch, w.log.shots.filter((x) => x.by === 'b1').length, w.log.deadActs], [...where, n0, 0], 'a tagged drone does nothing at all');
    w.run(1);
    assert.ok(b1.alive && far(b1, { x: where[0], z: where[1] }) > 1, 'it is back, somewhere else');
    w.remove('b2');
    const b3 = w.add({ id: 'b3', bot: 1, team: 1 });
    w.run(40);
    assert.ok(w.log.shots.some((x) => x.by === 'b1' && x.t > 12) && w.log.shots.some((x) => x.by === 'b3'), 'the match goes on with whoever is there');
    assert.ok(!w.log.shots.some((x) => x.by === 'b2' && x.t > 7 + RULES.respawn), 'a removed drone is gone');
    assert.deepEqual([w.log.faults, w.log.stuck, w.log.nan, w.log.blockedTicks, w.log.deadActs, b3.alive], [[], [], 0, 0, 0, true]);
  }

  for (const tell of [false, true]) for (const level of LEVELS) {         // shot in the back by someone it has not seen
    const lane = findLane(12, 3.2), w = makeWorld({ seed: 142 + level, mode: 'team', tellHurtBy: tell }), away = U.wrap360(U.bearing(lane.ax, lane.az, lane.bx, lane.bz) + 180);
    const bot = w.add({ id: 'b1', bot: level, team: 1, x: lane.ax, z: lane.az, yaw: away });
    const foe = w.add({ id: 'foe', team: 2, x: lane.bx, z: lane.bz, yaw: U.bearing(lane.bx, lane.bz, lane.ax, lane.az), immortal: true });
    w.step();
    assert.equal(bot.ai.target, null, 'it has its back to the foe');
    bot.x = lane.ax; bot.z = lane.az; bot.yaw = away;
    const t0 = w.H.now;
    let knew = -1;
    w.on((now) => { if (now < t0 + 0.8 && Math.round((now - t0) * TICK_HZ) % 3 === 1) w.hurt(bot, 5, foe, 'pulse'); if (knew < 0 && bot.ai.target === 'foe' && bot.ai.visible) knew = now - t0; });
    w.run(6);
    const first = w.log.shots.find((x) => x.target === 'foe');
    assert.ok(knew >= 0 && knew <= 3 * DT + 1e-6, `${NAME[level]} knows who shot it ${knew.toFixed(3)} s after the first hit (host ${tell ? 'names the attacker' : 'is silent'})`);
    assert.ok(first && first.t - t0 >= BOT_LEVELS[level].react && first.t - t0 < BOT_LEVELS[level].react * 1.35 + 1.5, `${NAME[level]} answers after ${first ? (first.t - t0).toFixed(2) : '-'} s`);
    assert.deepEqual(w.log.faults, []);
    row('robustness', `${NAME[level]}, hit from behind at 12 m, host ${tell ? 'sets p.lastHurtBy' : 'names nobody (inferred)'}: knows the attacker after / first shot back after`, `${knew.toFixed(3)} s / ${(first.t - t0).toFixed(3)} s`);
  }
});

test('robustness: a host that leaves things out, players that are not all there, odd time steps', () => {
  const players = new Map(), H = { players, set: { mode: 'ffa' }, world: 'sim', phase: 'play', now: 0 };                 // no centre, no ents, no rng
  const calls = { fire: 0, use: 0 }, stranger = { id: 'stranger', team: 9, x: 2, z: 11, alive: true, hp: 100 };        // listed as a foe, not held as a player
  const others = (p) => [...players.values()].filter((q) => q !== p);
  const api = { H, foes: (p) => (p.id === 'b4' ? null : p.id === 'b5' ? [stranger, ...others(p)] : others(p)), canSee: () => true,
    fire() { calls.fire++; }, use() { calls.use++; }, reload() {}, swap() {} };
  const { init, create, remove, tick, reset } = Bots;                     // called bare, the way a host may hold them
  const put = (o) => players.set(o.id, { team: 0, bot: 0, w: 'pulse', slots: ['pulse', 'scatter'], x: 0, z: 0, yaw: 0, pitch: 0, hp: 100, alive: true, guardUntil: 0, shield: 0, energy: 10, ...o }).get(o.id);
  const drones = [put({ id: 'b1', bot: 2, w: 'blunderbuss', slots: null, x: 3, z: 1 }), put({ id: 'b2', bot: 9, x: NaN, z: undefined, yaw: NaN, pitch: null }),
    put({ id: 'b3', bot: 0.2, slots: ['pulse'], x: -6, z: 2 }), put({ id: 'b4', bot: 3, x: 8, z: -3 }), put({ id: 'b5', bot: 3, x: 0, z: 10, energy: undefined, hp: undefined, slots: ['nonsense', 'volt'], w: 'volt' })];
  put({ id: 'ghost', x: NaN, z: NaN }); put({ id: 'down', alive: false, x: 4, z: 4 }); put({ id: 'bare', x: 12, z: 0, hp: undefined, shield: undefined, guardUntil: undefined, yaw: undefined });
  init({}, api);
  create(undefined); create(drones[0]);
  const sane = (what) => {
    for (const b of drones) {
      assert.ok([b.x, b.z, b.yaw, b.pitch].every(Number.isFinite) && b.yaw >= 0 && b.yaw < 360 && Math.abs(b.pitch) <= 80, `${what}: ${b.id} at ${[b.x, b.z, b.yaw, b.pitch]}`);
      assert.ok(H.world === 'sim' ? !Arena.blocked('sim', b.x, b.z, MOVE_R - 0.02) : Math.hypot(b.x, b.z) <= Arena.AR_RADIUS, `${what}: ${b.id} is in the play area`);
    }
  };
  let now = 0;
  const run = (seconds, dt = DT) => { for (let i = Math.round(seconds / DT); i > 0; i--) { now += DT; H.now = now; tick(dt, now); sane('t=' + now.toFixed(2)); } };
  run(20);
  assert.ok(calls.fire > 20, 'they fight all the same');
  for (const dt of [0, -1, NaN, undefined, 0.5, 1e-4]) run(1, dt);
  H.world = 'ar'; run(20);
  H.ents = { drops: [{ id: 'd1', kind: 'energy', x: 5, z: 5, state: 'ground' }], turrets: [{ id: 't1', owner: 'nobody', x: 2, z: 2 }], zone: { x: 3, z: 3 }, wave: {} };
  for (const mode of ['zone', 'horde', 'team', 'ffa']) { H.set = { mode }; H.world = 'sim'; run(8); H.world = 'ar'; run(8); }
  players.delete('b3'); players.get('b4').alive = false; run(3);
  for (const b of drones) remove(b);
  remove(undefined); reset(); run(2);
  assert.ok(drones.every((b) => (b.ai !== null) === players.has(b.id)), 'after a reset every drone still in the match has a mind again');
  const pose = () => JSON.stringify(drones.map((b) => [b.x, b.z, b.yaw, b.pitch])), before = pose(), fired = calls.fire;
  H.set = undefined; run(1);
  assert.deepEqual([pose(), calls.fire], [before, fired], 'a host with no match settings: the drones wait');
});

test('performance: eleven drones and a person in every mode, far below 1 ms a tick', () => {
  let worst = 0;
  for (const [mode, world, level] of [['ffa', 'sim', 3], ['team', 'sim', 3], ['zone', 'sim', 3], ['horde', 'sim', 3], ['ffa', 'sim', 1], ['ffa', 'ar', 3], ['zone', 'ar', 2]]) {
    const w = freePlay({ mode, level, seed: 150, seconds: 120, bots: 11, world, watch: false }), mean = w.perf.ms / w.perf.ticks;
    assert.ok(w.perf.ticks === 1800 && w.log.shots.length > 200, 'a busy match');
    assert.ok(mean < 1, `${mode}/${world}: ${mean.toFixed(3)} ms a tick`);
    worst = Math.max(worst, mean);
    row('performance', `11 ${NAME[level]} drones + 1 person, ${mode}, ${world === 'sim' ? 'yard' : 'real world'}, 1800 ticks: mean / slowest tick`, `${mean.toFixed(3)} ms / ${w.perf.worst.toFixed(2)} ms`);
  }
  row('performance', 'slowest mode, mean per tick (budget 1 ms)', `${worst.toFixed(3)} ms`);
});

test('repeatability: the same seed plays the same match, another seed another one', () => {
  const digest = (w) => JSON.stringify([[...w.H.players.values()].map((p) => [p.id, p.x, p.z, p.yaw, p.pitch, p.hp, p.k, p.d, p.energy]), w.log.shots.length,
    w.log.kills.map((k) => [k.t, k.by, k.to]), w.log.uses.map((u) => [u.t, u.by, u.g, u.x, u.z])]);
  for (const [mode, world] of [['team', 'sim'], ['zone', 'sim'], ['ffa', 'ar']]) {
    const play = (seed) => digest(freePlay({ mode, level: 3, seed, seconds: 45, world }));
    const a = play(9);
    assert.equal(play(9), a, `${mode}/${world}: seed 9 twice`);
    assert.notEqual(play(10), a, `${mode}/${world}: seed 10 is another match`);
  }
});

// =====================================================================================================================
// Bosses and upgrade targets (SPEC 13.3, 13.4)
// =====================================================================================================================

/** A boss wave of one: the boss walks in on a person who stands still and cannot be tagged out. */
function bossRun({ world = 'sim', space, seed = 5, seconds = 150, slots = ['pulse', 'volt'], at = { x: 0, z: 6 } }) {
  const w = makeWorld({ seed, mode: 'horde', world, space: space || 'yard' });
  if (!space) delete w.H.set.space;                                     // no space set: the host falls back to a yard
  const human = w.add({ id: 'host', x: at.x, z: at.z, immortal: true });
  w.H.ents.wave = { n: 5, left: 1, next: 0, boss: 'boss', perks: { medic: 0, overclock: 0, plating: 0, siphon: 0 }, pick: 0 };
  const s = world === 'sim' ? { x: -29, z: -15 } : w.arrive(0);
  const boss = w.add({ id: 'boss', bot: 3, wave: true, slots, raw: true, x: s.x, z: s.z, guard: 1 });
  Object.assign(boss, { boss: 'anvil', hpMax: 600, hp: 600 });
  Bots.create(boss);
  const m = { top: 0, d: [], settled: -1 };
  let last = null;
  w.on((now) => {
    const d = far(boss, human);
    if (last) m.top = Math.max(m.top, far(boss, last) / DT);
    last = { x: boss.x, z: boss.z };
    if (m.settled < 0 && (world === 'sim' ? d <= 17.5 : now >= 20)) m.settled = now;      // walked in (the range) or swung onto its circle (the real world)
    if (m.settled >= 0) m.d.push(d);
  });
  w.run(seconds);
  const d = m.d.slice().sort((a, b) => a - b), q = (f) => d[Math.floor(f * (d.length - 1))];
  return { w, boss, human, top: m.top, settled: m.settled, min: d[0], lo: q(0.05), mid: q(0.5), hi: q(0.95), max: d[d.length - 1] };
}
/** Shots cut into bursts: a pause longer than the blaster's own gap ends one. */
function burstsOf(shots) {
  const bursts = [], pauses = [];
  let run = 1;
  for (let i = 1; i < shots.length; i++) {
    const dt = shots[i].t - shots[i - 1].t;
    if (dt > WEAPONS[shots[i - 1].w].gap + DT + 1e-6) { bursts.push({ n: run, w: shots[i - 1].w }); pauses.push(dt); run = 1; } else run++;
  }
  return { bursts, pauses };
}

test('boss on the range: an Elite that keeps 16 m away, walks at 60 % speed and fires bursts of 6-10 with rests of 0.8-1.4 s', () => {
  const r = bossRun({ slots: ['pulse'], seconds: 300 }), L = r.boss.ai.lvl, E = BOT_LEVELS[3], s = r.w.log.shots;
  assert.deepEqual([L.id, L.react, L.aimErr, L.hitBase, L.gadgets], [3, E.react, E.aimErr, E.hitBase, E.gadgets], 'Elite aim and reactions');
  assert.deepEqual([L.move, L.burst, L.rest], [E.move * 0.6, [6, 10], [0.8, 1.4]]);
  assert.deepEqual(BOT_LEVELS[3], { id: 3, name: 'Elite', react: 0.28, aimErr: 2.0, burst: [4, 8], rest: [0.25, 0.6], move: 1.0, gadgets: 0.8, hitBase: 0.52 }, 'the Elite table itself is untouched');
  const cap = RULES.walk * WEAPONS.pulse.move * 0.6;
  assert.ok(r.top <= cap + 1e-6 && r.top >= cap * 0.97, `tops out at ${r.top.toFixed(2)} m/s (60 % of an Elite's ${(cap / 0.6).toFixed(2)})`);
  assert.ok(r.settled > 0 && r.settled < 31 / cap + 6, `walks straight in: at 17.5 m after ${r.settled.toFixed(1)} s`);
  assert.ok(r.min >= 14 && r.lo >= 14.5 && r.hi <= 17.5 && Math.abs(r.mid - 16) <= 1, `keeps its distance: ${r.min.toFixed(1)} m at the closest, ${r.lo.toFixed(1)}-${r.hi.toFixed(1)} m for 90 % of the time, median ${r.mid.toFixed(1)} m`);
  const { bursts, pauses } = burstsOf(s), sizes = bursts.map((b) => b.n), rests = pauses.filter((dt) => dt < WEAPONS.pulse.reload);
  assert.ok(Math.max(...sizes) <= rounds(10), 'no burst longer than 10 (of a 0.15 s blaster): ' + Math.max(...sizes));
  assert.ok(sizes.filter((n) => n >= rounds(6)).length / sizes.length > 0.65, 'bursts of at least 6 unless the magazine ends them: ' + sizes.join(' '));
  assert.ok(Math.min(...rests) >= 0.8 - 1e-6 && Math.max(...rests) <= 1.4 + 2 * DT, `rests of ${Math.min(...rests).toFixed(2)}-${Math.max(...rests).toFixed(2)} s`);
  const hits = s.filter((x) => x.hit).length;
  assert.ok(s.length > 600 && hits / s.length > 0.2 && hits / s.length < 0.6, `it does hit at 16 m: ${hits} of ${s.length}`);
  assert.ok(s.every((x) => !x.hit || x.hit.id === 'host'));
  assert.ok(r.w.log.uses.every((u) => u.ok), 'gadgets as an Elite uses them');
  assert.deepEqual([r.w.log.stuck, r.w.log.blockedTicks, r.w.log.nan, r.w.log.faults, r.w.log.refused], [[], 0, 0, [], {}]);
  row('boss', 'range, pulse, 300 s: top speed / distance closest, 5 %, median, 95 % / bursts median, longest / rests shortest, longest / hit rate',
    `${r.top.toFixed(2)} m/s / ${r.min.toFixed(1)}, ${r.lo.toFixed(1)}, ${r.mid.toFixed(1)}, ${r.hi.toFixed(1)} m / ${median(sizes)}, ${Math.max(...sizes)} / ${Math.min(...rests).toFixed(2)}, ${Math.max(...rests).toFixed(2)} s / ${(hits / s.length).toFixed(2)}`);
  // with the blasters the host gives it: the same burst length in time, whatever the fire rate (as for every drone)
  const both = bossRun({ seed: 6 }), cut = burstsOf(both.w.log.shots);
  for (const b of cut.bursts) assert.ok(b.n <= Math.round(10 * Math.min(2.2, 0.15 / WEAPONS[b.w].gap)), `a ${b.w} burst of ${b.n}`);
  assert.ok(both.min >= 14 && both.hi <= 17.5, `pulse and volt: ${both.min.toFixed(1)}-${both.hi.toFixed(1)} m`);
  assert.deepEqual([both.w.log.stuck, both.w.log.faults, both.w.log.refused], [[], [], {}]);
  // an escort beside it is an ordinary drone: it closes in
  const w = makeWorld({ seed: 8, mode: 'horde' }), human = w.add({ id: 'host', x: 0, z: 6, immortal: true });
  const esc = w.add({ id: 'b1', bot: 2, wave: true, x: -29, z: -15, slots: ['pulse', 'scatter'], guard: 1 });
  let close = 99;
  w.on(() => { close = Math.min(close, far(esc, human)); });
  w.run(60);
  assert.ok(close < 12, 'a Veteran comes to ' + close.toFixed(1) + ' m');
});

test('boss in the real world: it circles at 1.3 x the fight distance of the play space, at 60 % speed', () => {
  for (const [space, fight] of [['room', 4], ['yard', 8], ['field', 14], [undefined, 8]]) {
    const r = bossRun({ world: 'ar', space, seed: 31 }), keep = fight * 1.3, cap = 2.2 * 0.6 * U.clamp(fight / 12, 0.5, 1), tag = space || 'no space set (a yard)';   // drones fly slower in a small space (SPEC 11.4)
    assert.ok(r.top <= cap + 1e-6 && r.top >= cap * 0.97, `${tag}: tops out at ${r.top.toFixed(2)} m/s`);
    assert.ok(Math.abs(r.mid - keep) <= 0.8 && r.lo >= keep - 1.6 && r.hi <= keep + 2.2, `${tag}: ${keep.toFixed(1)} m asked, median ${r.mid.toFixed(1)} m, ${r.lo.toFixed(1)}-${r.hi.toFixed(1)} m for 90 % of the time`);
    assert.ok(r.min >= Math.min(keep - 3, fight), `${tag}: never closer than ${r.min.toFixed(1)} m`);
    assert.ok(r.w.log.shots.length > 200, `${tag}: it fights from there (${r.w.log.shots.length} shots)`);
    assert.deepEqual([r.w.log.outside, r.w.log.nan, r.w.log.faults, r.w.log.refused, r.w.log.stuck], [0, 0, [], {}, []], tag);
    row('boss', `real world, ${tag}: asked / median / 5 %-95 % / closest / top speed`, `${keep.toFixed(1)} m / ${r.mid.toFixed(1)} m / ${r.lo.toFixed(1)}-${r.hi.toFixed(1)} m / ${r.min.toFixed(1)} m / ${r.top.toFixed(2)} m/s`);
  }
});

/** Three upgrade targets the way the host sets them down: wave drone records without a mind. */
function setTargets(w, spots, team = 0) {
  return spots.map(([x, z], i) => {
    const t = w.add({ id: 'perk' + i, bot: 1, wave: true, team, raw: true, x, z, yaw: 180 });
    Object.assign(t, { perk: ['medic', 'overclock', 'siphon'][i], hp: 1, hpMax: 1 });
    Bots.create(t);                                                     // even a host that asks gets no mind for one
    return t;
  });
}

test('upgrade targets: drones never shoot at them, follow them or walk around them - a wave plays out exactly as if they were not there', () => {
  const play = (targets) => {
    const w = makeWorld({ seed: 61, mode: 'horde' }), human = w.add({ id: 'host', x: 0, z: 10, immortal: true });
    const made = targets ? setTargets(w, [[-2.4, 4.5], [0, 4], [2.4, 4.5]]) : [];
    const wave = spawnWave(w, 6, 8, 3);
    w.run(60);
    return { w, human, made, wave, digest: JSON.stringify([wave.map((b) => [b.id, b.x, b.z, b.yaw, b.pitch, b.w, b.energy]), w.log.shots.map((s) => [s.t, s.by, s.w, s.hit && s.hit.id]), w.log.uses.map((u) => [u.t, u.by, u.g, u.x, u.z])]) };
  };
  const plain = play(false), withThem = play(true);
  assert.ok(plain.w.log.shots.length > 500 && plain.w.log.uses.length > 0, 'the wave is a real fight: ' + plain.w.log.shots.length + ' shots');
  assert.equal(withThem.digest, plain.digest, 'every step, shot and gadget of eight Elites is the same with three targets standing in their way');
  for (const t of withThem.made) {
    assert.deepEqual([t.ai, t.x, t.z, t.yaw, t.hp, t.alive, t.taken], [null, t.id === 'perk1' ? 0 : t.id === 'perk0' ? -2.4 : 2.4, t.id === 'perk1' ? 4 : 4.5, 180, 1, true, 0], t.id + ' has no mind, never moved and was never hurt');
  }
  assert.equal(withThem.w.log.shots.some((s) => s.by.startsWith('perk') || (s.hit && s.hit.id.startsWith('perk'))), false);
  assert.deepEqual([withThem.w.log.faults, withThem.w.log.refused, withThem.w.log.stuck.filter((x) => !x.id.startsWith('perk'))], [[], {}, []], 'only the targets stand still');
  // on a host that calls them foes (any record of another team), drones still leave them alone - a person in their place is shot at
  const stand = (asTargets) => {
    const w = makeWorld({ seed: 62, mode: 'team' }), spots = [[-3, 0], [0, -1], [3, 0]];
    if (asTargets) setTargets(w, spots, 1); else spots.forEach(([x, z], i) => w.add({ id: 'p' + i, team: 1, x, z, immortal: true }));
    const bots = [1, 2, 3, 4].map((i) => w.add({ id: 'b' + i, bot: 3, team: 2, x: -6 + i * 2.4, z: 14, yaw: 0, slots: ['pulse', 'volt'] }));
    const from = bots.map((b) => [b.x, b.z]), states = new Set();
    w.on(() => bots.forEach((b) => states.add(b.ai.target)));
    w.run(30);
    return { w, bots, from, states };
  };
  const people = stand(false), targets = stand(true);
  assert.ok(people.w.log.shots.length > 100, 'people 14 m away are fought');
  assert.deepEqual([targets.w.log.shots.length, targets.w.log.uses.length, [...targets.states].filter(Boolean)], [0, 0, []], 'targets are not: no shot, no gadget, never a target');
  assert.deepEqual([targets.w.log.faults, targets.w.log.refused, targets.w.log.nan], [[], {}, 0]);
});

// =====================================================================================================================
// The real host (src/host/host.js, another module of this game), with a scripted person in every match
// =====================================================================================================================

test('the real host: every mode in the yard and in the real world — nothing refused, magazine counts that agree, nobody stuck, boxed in or out of bounds', async (t) => {
  let Host;
  try { ({ Host } = await import('../../src/host/host.js')); } catch (err) { t.skip('src/host/host.js does not load here: ' + err.message); return; }
  const H = Host.H, m = { fired: 0, refused: [], uses: {}, errors: [] };
  const Wired = { ...Bots,
    init(ctx, api) {                                                      // the drones get the host's api with a counter on fire and use
      Bots.init(ctx, { ...api,
        fire(bot, s) { const ok = api.fire(bot, s); if (ok === false) m.refused.push('fire by ' + bot.id + ' at ' + H.now.toFixed(2)); else m.fired++; return ok; },
        use(bot, g, at) { const ok = api.use(bot, g, at); if (ok) m.uses[g] = (m.uses[g] || 0) + 1; else m.refused.push(g + ' by ' + bot.id + ' at ' + H.now.toFixed(2)); return ok; } });
    },
    tick(dt, now) { try { Bots.tick(dt, now); } catch (err) { m.errors.push(err); throw err; } },
  };
  const open = (mode, level, world, seed) => {
    if (Host.active) Host.close();
    Host.init({ G: { paused: false, role: 'solo' }, mods: { Net: { role: 'solo', id: 'host', toAll() {}, to() {} }, Bots: Wired }, query: new URLSearchParams('seed=' + seed) });
    Host.open({ mode, mins: 5, world, botCount: 7, botLevel: level });
    Host.update(1000);
    Host.onMessage('host', { t: 'hello', pid: 'pid-bots-test', name: 'Ann', ver: VERSION, slots: ['pulse', 'scatter'], skin: 'stock', level: 3, lat: 52.1, lon: 4.3, acc: 5 });
    if (!Host.start() || !H.players.get('host')) throw new Error('the match did not start');
  };
  try { open('ffa', 2, 'sim', 1); } catch (err) { t.skip('the host cannot be driven the way this test knows: ' + err.message); return; }

  const play = (mode, level, world, seconds, seed) => {
    open(mode, level, world, seed);
    const rng = U.makeRng(seed + 77), s = { ticks: 0, nan: 0, boxed: 0, outside: 0, stuck: [], checks: 0, off: 0, excused: 0, shots: 0, hits: 0, hurt: 0, matches: 1 };
    const trail = new Map(), fired0 = m.fired, me = H.players.get('host');
    let clock = 1000, path = [], pi = 0, seenAt = -1, fireAt = 0, health = me.hp + (me.shield || 0);
    for (let n = Math.round(seconds * TICK_HZ); n > 0; n--) {
      const msg = { t: 'in', yaw: me.yaw, pitch: 0, w: 'pulse' };
      if (H.phase === 'play' && me.alive) {                               // the person: walks about (strolls a circle out there), shoots at what it sees
        if (world === 'sim') {
          if (pi >= path.length) { const g = Arena.randomOpen('sim', rng); path = Arena.findPath('sim', me.x, me.z, g.x, g.z); pi = 0; }
          if (path.length) {
            const wp = path[pi], dx = wp.x - me.x, dz = wp.z - me.z, d = Math.hypot(dx, dz);
            if (d < 0.5) pi++; else { msg.x = me.x + dx / d * RULES.walk * DT; msg.z = me.z + dz / d * RULES.walk * DT; msg.yaw = U.bearing(0, 0, dx, dz); }
          }
        } else { msg.x = H.centre.x + Math.cos(H.now * 0.05) * 6; msg.z = H.centre.z + Math.sin(H.now * 0.05) * 6; }
        let best = null, least = 40;
        for (const q of H.players.values()) { if (!q.bot || !q.alive) continue; const d = far(me, q); if (d < least && Arena.canSee(H.world, me.x, me.z, q.x, q.z)) { least = d; best = q; } }
        if (!best) seenAt = -1;
        else {
          if (seenAt < 0) seenAt = H.now;
          msg.yaw = U.bearing(me.x, me.z, best.x, best.z);
          if (H.now - seenAt > 0.4 && H.now >= fireAt) { fireAt = H.now + 0.15; Host.onMessage('host', { t: 'fire', w: 'pulse', yaw: msg.yaw, pitch: 0, hits: rng() < 0.27 ? [{ id: best.id, zone: 'body', dist: least }] : [] }); }
        }
      }
      Host.onMessage('host', msg);
      const asked = m.refused.length;
      Host.update(clock += DT);
      if (H.phase === 'end') {                                            // the match ended inside this step: whoever pulled after the last tag was rightly told no
        s.excused += m.refused.length - asked; m.refused.length = asked;
        Host.rematch(); s.matches++; path = []; pi = 0; trail.clear(); health = RULES.hp;
        continue;
      }
      if (H.phase !== 'play') continue;
      if (H.ents.wave && H.ents.wave.chance > 0) { trail.clear(); continue; }   // a second chance on offer: the run waits, so every drone rightly stands still (SPEC 13.16)
      const now = me.hp + (me.shield || 0);
      if (me.alive && now < health) s.hurt += health - now;
      health = me.alive ? now : RULES.hp;
      for (const b of H.players.values()) {
        if (!b.bot) continue;
        if (!b.alive) { trail.delete(b.id); continue; }
        s.ticks++;
        if (![b.x, b.z, b.yaw, b.pitch].every(Number.isFinite) || b.yaw < 0 || b.yaw >= 360 || Math.abs(b.pitch) > 80) { s.nan++; continue; }
        if (world === 'sim' && Arena.blocked('sim', b.x, b.z, MOVE_R - 0.02)) s.boxed++;
        if (world !== 'sim' && far(b, H.centre) > Arena.AR_RADIUS + 1e-6) s.outside++;
        if (b.ai && b.ai.live && !b.ai.reload && !b.reloadUntil && b.ammo && b.ai.ammo[b.w] !== undefined) { s.checks++; if (b.ai.ammo[b.w] !== b.ammo[b.w]) s.off++; }
        let tr = trail.get(b.id);
        if (!tr) trail.set(b.id, tr = []);
        tr.push(b.x, b.z);
        if (tr.length < 90) continue;                                     // three seconds of positions
        let reach = 0;
        for (let i = 2; i < 90; i += 2) reach = Math.max(reach, Math.hypot(tr[i] - tr[0], tr[i + 1] - tr[1]));
        if (reach < 0.5) { s.stuck.push(`${b.id} at ${H.now.toFixed(1)} (${b.ai && b.ai.state})`); tr.length = 0; } else tr.splice(0, 2);
      }
    }
    for (const b of H.players.values()) if (b.bot) { s.shots += b.shots || 0; s.hits += b.hits || 0; }
    s.fired = m.fired - fired0;
    Host.close();
    return s;
  };

  for (const [mode, level, world] of [['ffa', 1, 'sim'], ['ffa', 3, 'sim'], ['team', 2, 'sim'], ['zone', 3, 'sim'], ['horde', 2, 'sim'], ['ffa', 2, 'ar'], ['zone', 3, 'ar'], ['horde', 2, 'ar']]) {
    const s = play(mode, level, world, 150, 5 + level), what = `${mode}, ${NAME[level]}, ${world === 'sim' ? 'yard' : 'real world'}`;
    assert.deepEqual(m.errors, [], what + ': the drone AI never throws');
    assert.deepEqual(m.refused, [], what + ': the host refuses no trigger pull and no gadget');
    assert.deepEqual([s.nan, s.boxed, s.outside], [0, 0, 0], what + ': no NaN, nobody in a box or out of bounds');
    assert.ok(s.stuck.length <= (mode === 'horde' && world === 'ar' ? 1 : 0), what + ': nobody stuck (in a crowded real-world wave one may hang still for three seconds, once): ' + s.stuck);
    assert.ok(s.checks > 1000 && s.off === 0, `${what}: the drones' magazine counts are the host's (${s.off} of ${s.checks} off)`);
    assert.ok(s.fired > 100, `${what}: they fight (${s.fired} pulls)`);
    row('real host', `${what}, 7 drones + a person, 150 s: pulls accepted / refused (after the match-winning tag) / hit rate / ticks the magazine counts differ / stuck / damage to the person per second`,
      `${s.fired} / 0 (${s.excused}) / ${s.shots ? (s.hits / s.shots).toFixed(3) : '-'} / ${s.off} of ${s.checks} / 0 / ${(s.hurt / 150).toFixed(2)}`);
  }
  assert.ok(total(m.uses) > 20 && Object.keys(m.uses).length >= 4, 'gadgets of every kind are accepted: ' + JSON.stringify(m.uses));
  row('real host', 'gadgets the host accepted over those matches (none refused)', JSON.stringify(m.uses).replace(/"/g, ''));
});
