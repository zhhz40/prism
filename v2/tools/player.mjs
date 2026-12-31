// A person with a phone, as far as the rules can tell (SPEC 6.3.1): turns, aims late and unsteadily, fires in bursts, reloads, stands or strolls.
// solo() plays a whole match alone against bots with the real Host and the real Bots, no page, some two thousand times faster than life.
// Used by tools/solo.mjs and test/unit/solofight.test.mjs. No picture and nothing of any real person is in here: PEOPLE are numbers.
import path from 'node:path';
import { pathToFileURL } from 'node:url';

/** react: s from a bot coming into the picture to doing something about it · point: the same for one only an edge pointer tells of · decide: s on
 *  target before the first shot · turn: deg/s the phone is swung at most · follow: how quickly it closes in · lag: s the eye and hand are behind ·
 *  lead: how much of that he makes up by swinging along · shake: deg the phone is off, hip and scoped, sideways and up · neat: how near the middle
 *  he wants the dot before he shoots, in half widths of a body, loose: deg on top of that · burst, rest: s on and off the trigger · high: metres off the
 *  ground he aims at · walk: m/s he strolls at, share: of the time · slots, mk: what he carries · raise: from how many metres on he uses the scope, scope: the
 *  second one, if it is a long rifle. `him` is set so that against the bots as they were until 2026-12 he does what was measured then: 20-0 in 3 to 4 minutes,
 *  three shots in ten hit, half of the tags or more on the head, a Veteran costs him 7 health in a field and 12 to 17 in a yard before he is down. */
export const PEOPLE = {
  him:   { react: [0.8, 1.4], point: [1.25, 2.0], decide: [0.45, 0.95], turn: 90, follow: 5.5, lag: 0.16, lead: 0.6, shake: [6.0, 3.6], neat: 1.3, loose: 0.25, burst: [0.45, 0.86], rest: [0.15, 0.32], high: 1.45, walk: 0.7, share: 0.35, slots: ['meridian', 'cadence'], mk: [2, 1], raise: 14, scope: 22 },
  fresh: { react: [0.9, 1.6], point: [1.7, 2.8], decide: [0.5, 1.2], turn: 70, follow: 4, lag: 0.22, lead: 0.4, shake: [7.5, 6.0], neat: 1.8, loose: 0.6, burst: [0.4, 1.2], rest: [0.3, 0.7], high: 1.2, walk: 0.7, share: 0.25, slots: ['pulse', 'scatter'], mk: [1, 1], raise: 25, scope: 40 },
  ace:   { react: [0.35, 0.6], point: [0.8, 1.3], decide: [0.15, 0.4], turn: 160, follow: 8, lag: 0.13, lead: 0.8, shake: [3.0, 1.4], neat: 1.1, loose: 0.2, burst: [0.4, 0.8], rest: [0.12, 0.25], high: 1.5, walk: 0.9, share: 0.5, slots: ['meridian', 'cadence'], mk: [3, 2], raise: 12, scope: 22 },
};

export async function load(tree) {
  const at = (f) => import(pathToFileURL(path.join(tree, 'src', f)).href);
  const F = await at('core/form.js').catch(() => ({})), [C, U, Ho, Bo, Cl] = await Promise.all(['core/const.js', 'core/util.js', 'host/host.js', 'host/bots.js', 'client/client.js'].map(at));
  return { C, U, Host: Ho.Host, Bots: Bo.Bots, rayBody: Cl.rayBody, sprayAt: Cl.sprayAt, formKey: F.formKey };
}

const DT = 1 / 60, SHOWN = 0.1, VIEW = 31, TRAIL = 64;
/** One match alone. set: Host.open's; who: a row of PEOPLE; o: { seed, Room, form (how far off the skill picked the bots start), role: 'host' = a match of his own nobody else is in, each(t, H),
 *  kick: share of every kick that lifts his view (none: only the phone moves it; 0.4 until 2026-12, when the pay of an hour alone was measured) }.
 *  -> { k, d, secs, heads, shots, hits, acc, bots: { shots, hits, acc }, lives: [s a bot lived], lost: [health he cost], first: [s from a new life to his first shot], ... } */
export function solo(K, set, who, o = {}) {
  const { C, U, Host, Bots, rayBody, sprayAt } = K, H = Host.H, P = who, rng = U.makeRng((o.seed || 1) * 7919 + 13), rr = (r) => r[0] + (r[1] - r[0]) * rng();
  const gauss = () => (rng() + rng() + rng() + rng() + rng() + rng() - 3) * 1.414;
  const R = { k: 0, d: 0, secs: 0, heads: 0, shots: 0, hits: 0, lives: [], lost: [], first: [], seen2shot: [], seen2tag: [], tags: [], hurt: 0, result: null, pay: null };
  let result = null;
  const Net = { role: o.role || 'solo', id: 'host', toAll(m) { if (m.t === 'end') result = m.result; if (m.t === 'ev') for (const e of m.e) event(e); }, to() {} };
  const ctx = { G: { paused: false }, mods: { Net, Bots, Room: o.Room || null }, query: new URLSearchParams('seed=' + (o.seed || 1)) };
  const born = new Map(), cost = new Map(), tries = new Map(), shown = new Map(), open = new Map();
  function event(e) {
    if (e.k === 'shot' && e.by !== 'host') { const b = born.get(e.by); if (b !== undefined && !tries.has(e.by)) { tries.set(e.by, 1); R.first.push(H.now - b); } }
    if (e.k === 'dmg' && e.to === 'host') { cost.set(e.by, (cost.get(e.by) || 0) + e.amt); R.hurt += e.amt; }
    if (e.k === 'kill' && e.by === 'host' && e.to !== 'host') { R.tags.push(H.now); if (e.head) R.heads++; if (born.has(e.to)) R.lives.push(H.now - born.get(e.to)); R.lost.push(cost.get(e.to) || 0); cost.delete(e.to); if (open.has(e.to)) R.seen2tag.push(H.now - open.get(e.to)); }
    if (e.k === 'spawn' && e.id !== 'host') { born.set(e.id, H.now); tries.delete(e.id); shown.delete(e.id); open.delete(e.id); }
  }
  if (Host.active) Host.close();
  Host.init(ctx); Host.open({ mode: 'ffa', world: 'ar', space: 'yard', mins: 5, lives: 0, botCount: 1, botLevel: 2, hit: 'both', ...set, ...(o.form !== undefined && K.formKey ? { form: { [K.formKey({ mode: 'ffa', world: 'ar', ...set }, set.botLevel || 2)]: o.form } } : {}) });
  Host.onMessage('host', { t: 'hello', pid: 'pid-player-x', name: 'me', ver: C.VERSION, slots: P.slots, mk: P.mk, skin: 'stock', level: 20 }); const fix = o.role === 'host' ? { fix: true, lat: 52, lon: 13, acc: 5 } : { fix: false, acc: null };
  if (o.role === 'host') { Host.onMessage('host', { t: 'in', x: 0, z: 0, yaw: 0, pitch: 0, w: P.slots[0], ...fix }); for (let i = 0; i < (set.botCount || 1); i++) Host.addBot(set.botLevel || 2); } Host.start();
  let T = 0, yaw = 0, pitch = 0, x = 0, z = 0, way = 0, walkT = 0, walking = false, nx = 0, ny = 0, aim = null, ready = 0, on = 0, off = 0, w = P.slots[0], swapT = 0, loadT = 0, next = 0, zoom = 0, drift = 0, go = 0, run = 0, last = -9, climb = 0; const off2 = [0, 0];
  const gun = (id) => C.gunAt(id, P.mk[P.slots.indexOf(id)]), mag = {}; for (const id of P.slots) mag[id] = gun(id).mag;
  const past = (t, b) => { const l = t.list; for (let i = l.length - 1; i >= 0; i--) if (l[i][0] <= b) return l[i]; return l[0]; };
  while (!result && T < 60 * 62) {
    T += DT; Host.onMessage('host', { t: 'in', x, z, yaw: U.wrap360(yaw), pitch, w, ads: zoom > 0.5, ...fix }); Host.update(T);
    if (H.phase === 'countdown') continue;
    if (H.phase !== 'play') break;
    const me = H.players.get('host'), now = H.now + 0; if (!R.t0) R.t0 = now;
    if (o.each) o.each(T, H, { yaw, x, z, aim });
    if (T > walkT) { walking = rng() < P.share; walkT = T + 1.5 + 3 * rng(); way = rng() * 6.283; if (Math.hypot(x, z) > 2.5) way = Math.atan2(-z, -x) + (rng() - 0.5); }
    if (walking) { x += Math.cos(way) * P.walk * DT; z += Math.sin(way) * P.walk * DT; }
    // what the screen shows: every bot where he stood a tenth of a second ago
    let best = null, low = Infinity;
    for (const b of H.players.values()) {
      if (!b.bot || (me.team && b.team === me.team)) continue; let t = shown.get(b.id); const here = b.alive && !b.away && !(o.Room && !o.Room.meets(b.x, b.z)); if (!here) { if (t) t.list.length = 0; continue; }
      if (!t) shown.set(b.id, t = { list: [], b: 0 }); if (!t.list.length || dist(t.list[t.list.length - 1], b) > 3) { t.list.length = 0; }
      t.list.push([T, b.x, b.z]); if (t.list.length > TRAIL) t.list.shift();
      const s = past(t, T - SHOWN), a = U.angDiff(U.bearing(x, z, s[1], s[2]), yaw), inView = Math.abs(a) < VIEW / (zoom > 0.5 ? 2.2 : 1), d = Math.hypot(s[1] - x, s[2] - z);
      if (inView && !open.has(b.id)) { open.set(b.id, H.now); }
      const score = (inView ? 0 : 60) + Math.abs(a) * 0.5 + d * 0.8 - (aim === b.id ? 25 : 0); if (score < low) { low = score; best = { b, t, s, inView, d }; }
    }
    if (!me.alive) { aim = null; on = 0; continue; }
    const k = Math.exp(-DT / 0.32), sx = zoom > 0.5 ? P.shake[1] : P.shake[0]; nx = nx * k + gauss() * sx * Math.sqrt(1 - k * k); ny = ny * k + gauss() * sx * Math.sqrt(1 - k * k);
    climb *= Math.exp(-DT * 5); if (!best) { aim = null; on = 0; zoom = 0; if (mag[w] < gun(w).mag * 0.6 && T > loadT) { loadT = T + gun(w).reload + 0.3; mag[w] = gun(w).mag; } pitch += (0 - pitch) * 3 * DT; continue; }
    if (aim !== best.b.id) { aim = best.b.id; ready = T + rr(best.inView ? P.react : P.point); on = 0; go = 0; }
    const s = past(best.t, T - SHOWN - P.lag), s0 = past(best.t, T - SHOWN - P.lag - 0.12), was = U.bearing(x, z, s[1], s[2]), rate = s[0] > s0[0] ? U.angDiff(was, U.bearing(x, z, s0[1], s0[2])) / (s[0] - s0[0]) : 0;
    drift += (rate - drift) * 6 * DT;
    const d = Math.max(0.6, best.d), want = was + drift * P.lag * P.lead, up = Math.atan2(P.high - C.EYE, d) / U.DEG;
    if (T > ready) { yaw = U.wrap360(yaw + U.clamp((U.angDiff(want, yaw) * P.follow + drift * P.lead) * DT, -P.turn * DT, P.turn * DT)); pitch += U.clamp((up - pitch) * P.follow * DT, -P.turn * DT, P.turn * DT); }
    const real = U.angDiff(U.bearing(x, z, best.s[1], best.s[2]), yaw + nx), half = Math.atan2(C.BODY_R, d) / U.DEG;
    zoom += ((d > P.raise && T > ready && Math.abs(real) < 14 ? 1 : 0) - zoom) * 7 * DT;
    const far = P.slots[1], hold = far && C.WEAPONS[far].fam === 'sniper' && d > P.scope ? far : P.slots[0];
    if (hold !== w && T > swapT && !on) { w = hold; swapT = T + C.WEAPONS[w].draw + 1.2; loadT = Math.max(loadT, T + C.WEAPONS[w].draw); Host.onMessage('host', { t: 'swap', w }); }
    if (mag[w] <= 0 && T > loadT) { loadT = T + gun(w).reload + 0.25; mag[w] = gun(w).mag; on = 0; }
    if (best.b.guardUntil > H.now) { go = 0; on = 0; continue; }                 // the shimmer is still round him: a shot would do nothing
    const near = Math.abs(real) < half * P.neat + P.loose; if (near && !go) go = T + rr(P.decide);
    if (T < loadT || T < ready || !go || T < go) continue;
    if (!on && T > off && near) { on = T + rr(P.burst); }
    if (on && T > on) { on = 0; off = T + rr(P.rest); }
    if (!on || T < next) continue;
    const W = gun(w); if (!W.auto && !near) continue;
    next = Math.max(next + W.gap, T) ; if (!W.auto) next = T + Math.max(W.gap, 0.34) * (1 + 0.35 * rng());
    mag[w]--; const cone = zoom > 0.5 ? W.spreadAds : W.spreadHip, hits = [];
    // nothing pushes the view of a phone; the later rounds of a held trigger land a fifth of the spray off the dot (client.js setSpread)
    run = T - last > Math.max(0.3, W.gap * 2.5) ? 0 : run + 1; last = T; sprayAt(W, run, off2); const kept = 0.2 * (zoom > 0.5 ? 0.72 : 1);
    for (let i = 0; i < W.pellets; i++) {
      const a = rng() * 6.283, c = cone * Math.sqrt(rng()), D = U.dirFrom(yaw + nx + off2[0] * kept + Math.cos(a) * c, pitch + ny + climb + off2[1] * kept + Math.sin(a) * c), h = rayBody(x, C.EYE, z, D[0], D[1], D[2], best.s[1], best.s[2], Math.min(0.22, 0.05 + d * 0.009));
      if (h) hits.push({ id: best.b.id, zone: h.zone, dist: +h.t.toFixed(2) });
    }
    if (open.has(best.b.id) && !best.t.shot) { best.t.shot = true; R.seen2shot.push(H.now - open.get(best.b.id)); }
    climb += W.kick[0] * (o.kick || 0); Host.onMessage('host', { t: 'fire', w, yaw: U.wrap360(yaw + nx), pitch: pitch + ny, hits });
  }
  function dist(a, b) { return Math.hypot(a[1] - b.x, a[2] - b.z); }
  const row = result && result.board.find((q) => !q.bot), foes = result ? result.board.filter((q) => q.bot) : [], me = H.players.get('host');
  Object.assign(R, { k: row ? row.k : 0, d: row ? row.d : 0, rival: Math.max(0, ...foes.map((q) => q.k)), secs: H.now - R.t0, shots: me.shots, hits: me.hits, acc: me.hits / Math.max(1, me.shots), win: !!result && !!result.winner && (result.winner.id === 'host' || (result.winner.team > 0 && result.winner.team === me.team)), reason: result && result.reason, result });
  const bs = [...H.players.values()].filter((q) => q.bot); R.bots = { shots: bs.reduce((n, q) => n + q.shots, 0), hits: bs.reduce((n, q) => n + q.hits, 0) }; R.bots.acc = R.bots.hits / Math.max(1, R.bots.shots); R.skill = H.form ? H.form.q : null;
  return R;
}
