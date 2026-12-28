// Real cover: the one door the rest of the game goes through (SPEC, the real room). Real walls, sofas and trees the camera sees hide what the game
// draws behind them. The network that sees it works in a worker (depth.js), the graphics chip cuts with its answers (render/cover.js); this file runs
// them in a match, and answers questions. Each phone judges its own view of its own room; no picture leaves it, nothing is stored.
//
//   Room.state        'off' (yard, menus, switched off, cannot) | 'wait' (coming up) | 'look' (the floor look) | 'on' | 'lost' (dark, moved, nothing to hold on to)
//   Room.ready, sure  do real things hide now; how firmly, 0..1 (it fades in and out in a third of a second)      Room.why  '' | 'dark' | 'moved' | 'blind'
//   Questions, all in the game's own metres and directions (as G.players, G.self). Without an answer they say what the game was like before:
//   Room.hides(x, y, z)       is something real before this point, seen from this phone? The same answer as the picture on the screen gives
//   Room.share(p, size)       0..1: how much of a figure standing at p.x, p.z can be seen
//   Room.ray(from, dir, max)  metres to the first real thing on that way, or null: nothing known there. from: [x, y, z], y over the floor
//   Room.normal(dir, out)     which way the real thing looks that is seen in that direction
//   Room.hideFrom(dir)        metres from which on everything on that way from the eye is hidden, or Infinity: the same number hides() and the picture use. dir is one metre long
//   Room.wall(dir, max, out)  a shot from the eye that meets nobody: metres to the real thing it ends on, or Infinity; out: { t, n: [x, y, z], soft, flat } (soft: a sofa or a bed, by its shape: a guess; flat: something can lie there)
//   Room.meets(x, z, size)    does somebody standing there see the player, and the player him? His head, shoulders or chest are not hidden. true without an answer
//   Room.floor                { ok, sure, tilt } of the floor look
//   Room.stand(x, z, out)     where a bot meant for (x, z) can stand: before the wall, before or behind the sofa, never in them. -> false: nothing known there, the spot is as it was
//   Room.free(x, z), way(ax, az, bx, bz)   may a bot stand there; may it walk straight from a to b?   Room.beyond(x, z)   has the camera seen what is above and behind that spot?
//   Room.touch(p, i, n)       small things (render/physics.js): a ball at p[i..i+2], n[4] its radius -> n[0..3] the way out of what it touches and how deep it is, when deeper than n[3]
//   Room.between(ax, ay, az, bx, by, bz)   does something real stand between these two points, as far as this phone can know? false: no, or not known
//   Room.along(ux, uz, max, out)   the same for a whole way from the player: out: [a, b, c], he may stand up to a metres, and from b to c   Room.plan  the ways round the things (plan.js), for bots
//   Room.seats                places where a bot would be in reach of the player (seats.js), for matches with friends: the only thing about the room a guest's phone says, three points a second
//   Room.onChange(f)          f(state) whenever the state changes          Room.forget()  all that was seen, and the files, go
//   For the screens: ask { part } while the player should point at the floor and turn, read(on): is that line on the screen; hold: a host who is alone waits with the 3-2-1; load { part } while files
//   come; learn(), offer(), answered(), turnOn(), turnOff(), about(), cannot(): the question and the switch.
//
// The memory and the looks turn with G.pose.turn, which has no jumps and no compass in it; the game's directions follow G.pose.yaw. Their difference is taken
// anew every frame. When not sure, soldiers are SHOWN: that is the game as it was.
import { EYE } from '../core/const.js';
import { DEG, clamp } from '../core/util.js';
import { setCfg } from '../core/store.js';
import { Memory, HELD, angle as bearing } from './memory.js';
import { swapMemory } from './see.js';
import { hidden, hideFrom, RIM } from './cut.js';
import { makeCover } from '../render/cover.js';
import { makePlan } from './plan.js';
import { makeSeats } from './seats.js';

const FADE = 0.33, OLD = 1.5, GONE = 6, ASIDE = 30;             // s: fading; a look that no new one confirms is taken off the screen; without any answer nobody is hidden any more; degrees the phone has turned from the last look with metres until one without them counts at once
const UN = 80, VAGUE = 60, DOUBT = 0.8, WIDER = 45, WALLED = 7;  // see vague(): directions; s; so much of the distance from which on it hides; degrees; metres
const DARK = 34, BRIGHT = 42, AGAINST = 2;                       // mean brightness of the picture (0..255) below which it says nothing, and from which on it counts again; looks in a row that contradict what is known
const LOOKS = 5, SPAN = 50, LOW = -14, TRIES = 3;                // the floor look: looks with the floor in them, degrees turned, how far down the phone has to point, tries in one 3-2-1
const SPIN = 12, LONG = 8, AGAIN = 12;                           // in the lobby it starts when the player turns (degrees a second) and rests after so many s; s after which the 3-2-1 asks for it once more
const WALL = 0.85, BEFORE = 0.45, BEHIND = 1.15, CLEAR = 1.5, NEAREST = 1.0, SLIM = 0.7, STEP = 0.4, DEEP = 2.2, LEGS = 0.4;  // a bot stands at this share of the way to a wall at most; metres it keeps before a low thing and behind its front, and better this far behind it where there is room, so that the thing surely hides him; never nearer to the player than this; half the width of a tall thing somebody can hide behind; so much farther all at once is what lies behind the back edge of a low thing; no thing is counted deeper than this; and so far behind that edge he stands
const RING = 720, KEPT = 4, SHIFTED = 0.03, AROUND = 22, OUT = 6;                  // what stands in each of so many directions is kept for s at most, while the player stays within so many metres; degrees beside a look that ask past its edge; metres looked at least
const SLIVER = 0.026, CELL = SLIVER / 3, JUMP = 1.25;                                // radians (1.5 degrees) from one look past an edge to the next, and how much farther the room has to be there than a flat wall would be
const NEED = 1, FIRST = 4, ASKING = 7, REST = 40, ASKS = 3, GOOD = 4;  // in the match: s without knowing what a metre is until the floor is asked for, not in its first s, for so many s, again after so many, so many times; looks that saw it until the ring is full
const BANNER = 2;                                                // s of the match until a line may stand where its first words stood
const CANNOT = 'This phone cannot use real cover. The game plays as before.';      // never over a match: nobody can do anything about it there
const HOLD = 5;                                                  // s the 3-2-1 of a player alone waits for the floor look at most
const LENS_REST = 0.4, WALK_ACC = 12, STEPS = 1.2;               // s without looks after the lens moved; metres: GPS worse than this moves nothing; s of steady steps without GPS until what was seen hides nobody any more
const LASTS = /^(slow|died|memory|wrong|old)$/;                    // given up for one of these it does not begin again with the next match, only when the player switches it on
const FOV = 66;                                                  // the camera's angle nobody has measured or set
const LEDGE = 0.2;                                                         // metres above a point: open there means that something can lie at the point
const MAN = [[0, 1.66], [-0.17, 1.38], [0.17, 1.38], [0, 1.12], [-0.13, 0.9], [0.13, 0.9], [-0.13, 0.5], [0.13, 0.5], [0, 0.18]];      // a figure of 1.8 m: across, up

export function createRoom(opt = {}) {
  const clock = opt.now || (() => performance.now() / 1000), write = opt.setCfg || setCfg, make = opt.cover || makeCover;
  let ctx = null, G = null, D = null, sen = null, cover = null, noChip = false, M = null, memory = null, look = null;
  const P = { run: false, sure: 0, ds: 1, dc: 1, goodAt: -99, lookAt: -99, bareAt: -99, bare: false, dark: false, stale: false, strolled: false, against: 0, gaps: 0, steps: 0, lens: 1, lensAt: -9, now: 0, x: 0, z: 0, sx: 0, sz: 0, lx: 0, lz: 0, countAt: -99, swept: false, failed: false, words: '', gave: '', over: '', later: '', playAt: -99, went: false };
  const F = { step: 'none', looks: 0, lo: 0, hi: 0, tries: 0, part: 0, id: 0, at: 0, was: 0, spin: 0, since: 0, done: -99, need: 0, next: 0, asks: 0, good: 0, unread: false, seen: 0 }, AREA = [0, 0, 0, 0], NOW = { moving: false, calm: 0, cut: false, rate: 60, hush: false }, NONE = {}, hear = [];     // the floor look: 'none' | 'want' | 'do' | 'end' | 'done' | 'late' | 'ask' (in the match: one look down is enough)
  let knows = null, have = false, more = 0, was = 'off', loading = null;      // more: bytes still to come
  const note = () => ctx.Store.get('cover', null) || {}, keep = (part) => ctx.Store.set('cover', { ...note(), ...part });
  const inMatch = () => G.phase === 'countdown' || G.phase === 'play' || G.phase === 'end', lobby = () => G.phase === 'lobby', here = () => (lobby() ? !!G.set && G.set.world === 'ar' : G.world === 'ar' && inMatch()) && !(G.role === 'guest' && G.hostHid === false);      // a host with an older page does not know whom I cannot see

  /* ---------- a match ---------- */
  /** The angle across the whole camera picture, as the game shows it: the settings speak of the part that is on the stage. */
  function wide() { const v = ctx.View, s = v.w / Math.max(1, v.h), c = G.pose.camAspect || 16 / 9, t = Math.tan(clamp(G.cfg.arFov || FOV, 30, 120) * DEG / 2); return 2 * Math.atan(c > s ? t * c / s : t) / DEG; }
  function poseAt(t, out) {
    if (P.now - P.lensAt < LENS_REST || !sen.poseAt(t, out)) return false;
    const lens = G.pose.lens > 1 ? G.pose.lens : 1, w = wide(); out.yaw = out.turn; out.lens = lens; out.hfov = lens > 1 ? 2 * Math.atan(Math.tan(w * DEG / 2) / lens) / DEG : w; out.eye = EYE; out.x = P.x; out.z = P.z; return true;
  }
  function begin() {
    P.run = true; P.failed = false; P.words = P.gave = ''; P.sure = 0; P.stale = P.strolled = P.dark = P.swept = false; P.goodAt = P.lookAt = P.bareAt = -99; P.bare = false; P.against = 0; P.gaps = sen.gaps || 0; P.steps = 0; P.x = P.z = P.lx = P.lz = 0; P.sx = num(G.self && G.self.x); P.sz = num(G.self && G.self.z); look = null; memory = null; M = new Memory(); M.lasts = HELD; K.at.fill(-99); K.seen.fill(0); K.looks = K.n = 0; unsaw(); room.plan.clear(); F.step = 'want'; F.tries = F.asks = F.need = F.next = 0; F.id++;
    if (!cover && !noChip) { cover = make(ctx.R); noChip = !cover; } if (cover) cover.clear(); const id = F.id;
    if (noChip) { P.failed = true; say('old', CANNOT); return; }
    D.start({ video: ctx.dom.cam, poseAt, onAnswer, onMemory, onLag: (s) => { if (sen.cameraDelay) sen.cameraDelay(s); }, turned: () => !!ctx.View.rot, onState: (s, why) => { if (id !== F.id || s === 'on') return; P.failed = true; if (s === 'off') { say(why, D.words()); if (LASTS.test(why)) P.over = why; if (why === 'wrong') other(); } } }).catch(() => { P.failed = true; });
  }
  function halt() { P.run = false; P.sure = 0; F.step = 'none'; F.id++; look = null; memory = null; M = null; D.stop(); if (cover) cover.clear(); over(); }
  /** It has faded out: from now on the switch is off, and the note says why. */
  function over() { if (!P.over) return; keep({ off: P.over }); P.over = ''; write(G, 'cover', false); }
  /** The game itself measures how bright the picture is, without the network (vision.js). */
  function lit(V) { const t = V.tone ? V.tone(ctx.dom.cam) : null; return !!t && t.luma >= BRIGHT; }
  /** One short line, once for each reason on this phone. */
  function say(why, text) { P.words = text; if (note().told === why) return; keep({ told: why }); if (text) P.later = /cover/i.test(text) ? text : 'Real cover is off. ' + text; }
  /** Not over the 3-2-1 and the name of the match: their place is the same on a narrow phone. */
  const quiet = (now) => G.phase !== 'countdown' && (G.phase !== 'play' || now - P.playAt > BANNER);
  function onAnswer(a) {
    if (!P.run) return; const t = P.now; P.lookAt = t; if (a.light >= 0) P.dark = a.light < (P.dark ? BRIGHT : DARK);
    if (F.step === 'do' && a.view.pitch < LOW + 6) F.looks++; if (a.floor) F.need = F.need || t; else if (a.fit) { F.need = 0; F.good++; }
    if (!a.fit) {      // no metres. The last look that had them counts on for a moment; then what the floor alone proves about this one (cutFloor of cut.js)
      if (a.against && ++P.against >= AGAINST) P.stale = true; const gone = !look || t - look.at > old(OLD), off = !!look && !look.bare && elsewhere(look, a.view);
      if (a.cut && (gone || off || look.bare || P.stale) && F.step !== 'do' && F.step !== 'end') { look = { at: t, bare: true }; P.bareAt = t; cover.look(a, t); vague(a.view, t, false); } else if (look && (gone || off)) { look = null; cover.blind(t); } return;
    }
    if (F.step === 'do' || F.step === 'end') return;                    // the metres are only being found out
    touched(a.view); vague(a.view, t, true);
    P.against = 0; P.stale = P.strolled = false; P.goodAt = t; look = { at: t, yaw: a.view.yaw, pitch: a.view.pitch }; cover.look(a, t); P.lx = num(a.view.x); P.lz = num(a.view.z);
  }
  /** Half of this picture lies beside the last look that had metres: what that one says does not help here. */
  const elsewhere = (l, v) => Math.abs((v.yaw - l.yaw + 540) % 360 - 180) > ASIDE || Math.abs(v.pitch - l.pitch) > ASIDE * 0.6;
  function onMemory(m) { if (!P.run || !M || !swapMemory(M, m)) return; memory = m; renew(m.looks); M.px = P.x - P.lx; M.pz = P.z - P.lz; if (cover && F.step !== 'do' && F.step !== 'end') { cover.memory(m); P.goodAt = Math.max(P.goodAt, P.now - 1); } }
  /** What was seen is not true any more. After steps nobody measured (strolled) it is still the same room, a metre or two beside: the bots go by it until a look tells it anew. */
  function doubt() { P.stale = true; P.strolled = false; P.bareAt = -99; unsaw(); D.clear(); if (F.step === 'do') F.step = 'want'; }          // in the middle of the floor look: its looks are gone too, it begins again

  function update(dt, now) {
    if (!ctx) return; P.now = now; if (P.later && quiet(now) && !(P.later === CANNOT && (G.phase === 'play' || G.phase === 'countdown'))) { ctx.bus.emit('toast', { text: P.later, kind: 'info' }); P.later = ''; }
    if (!have && G.cfg.cover && !P.went && here()) { P.went = true; learn().then((c) => { if (c.route && !have && !loading && G.cfg.cover && agreed()) get(); }); }      // the page went away before all pieces were here, or the browser threw them out: on with it, quietly
    if (!here() || !G.cfg.cover || !have) { if (P.run) halt(); tell(); return; }
    const p = G.pose; if (!P.run) { if (!p.ok || !p.camera) { tell(); return; } begin(); }
    if (P.failed) { fade(0, dt); draw(now, dt); if (!P.sure) over(); tell(); return; }
    const d = (num(p.turn) - num(p.yaw)) * DEG; P.dc = Math.cos(d); P.ds = Math.sin(d);
    if (p.lens !== P.lens) { P.lens = p.lens; P.lensAt = now; }
    walked(dt, p); if (sen.gaps !== undefined && sen.gaps !== P.gaps) { P.gaps = sen.gaps; doubt(); }
    if (M) M.tick(now); const V = ctx.mods.Vision || NONE; floorStep(now, p, dt);
    if (!lobby() || F.step !== 'want') { NOW.moving = p.moving === true; NOW.calm = P.dark && !lit(V) ? 3 : lobby() && F.step !== 'do' ? 2 : room.calm; NOW.cut = V.cutAt === now; NOW.rate = room.rate; NOW.hush = room.hush; D.update(now, NOW); }      // waiting for friends costs nothing until he turns, and little after
    const lost = P.stale ? 'moved' : now - P.goodAt > old(GONE) ? 'blind' : '', few = now - P.bareAt <= old(OLD);      // what is remembered is not true any more, or nothing is; but the picture itself still says what stands far behind something near
    P.bare = !!lost && few && (P.stale || !place()); P.why = P.dark ? 'dark' : few ? '' : lost;
    fade(D.state === 'on' && !P.why && !lobby() && F.step !== 'do' && F.step !== 'end' ? 1 : 0, dt);
    if (P.sure > 0.3 && !P.swept && memory) { P.swept = true; cover.sweep(now); }
    draw(now); tell();
  }
  /** A phone whose passes take long has older looks: they count longer, or it would never have any. */
  const old = (s) => Math.max(s, 0.003 * (D.ms || 0));
  const fade = (to, dt) => { P.sure = to > P.sure ? Math.min(to, P.sure + dt / FADE) : Math.max(to, P.sure - dt / FADE); };
  /** Did the player go somewhere? With a good GPS what is known goes with him; without one, or with a rough one that cannot say how far, it is doubted as soon as he walks. */
  function walked(dt, p) {
    const s = G.self, x = num(s && s.x), z = num(s && s.z), dx = x - P.sx, dz = z - P.sz; P.sx = x; P.sz = z;
    if (!p.anchor && !(p.acc > WALK_ACC)) { if (p.moving === true && Math.abs(dx) + Math.abs(dz) < 1) { const X = dx * P.dc - dz * P.ds, Z = dz * P.dc + dx * P.ds; P.x += X; P.z += Z; if (M) { M.px += X; M.pz += Z; } } P.steps = 0; return; }
    P.steps = p.steps ? P.steps + dt : 0; if (P.steps > STEPS) { P.steps = 0; doubt(); P.strolled = true; }
  }
  /** What holds all figures on the screen, in shares of it: only there edges are soft. */
  function area() {
    const cam = ctx.R.camera; if (!cam) return null; E = cam.matrixWorldInverse.elements; Q = cam.projectionMatrix.elements; many = 0; AREA[0] = AREA[1] = 9; AREA[2] = AREA[3] = -9;
    G.players.forEach(widen); if (!many) return null; for (let i = 0; i < 4; i++) AREA[i] = clamp(AREA[i] * 0.5 + 0.5, 0, 1); return AREA;
  }
  let E = null, Q = null, many = 0;
  function widen(q) {
    if (q.isMe || q.alive === false && !(G.now - num(q.diedAt) < 4) || !(q.bot > 0)) return; const x = num(q.rx, num(q.x)), z = num(q.rz, num(q.z)), k = q.boss ? 2.2 : 1;
    const ax = E[0] * x + E[8] * z + E[12], ay = E[1] * x + E[9] * z + E[13], az = -(E[2] * x + E[10] * z + E[14]); if (az < 0.4) return;                // its feet, as the camera sees them
    const cx = ax * Q[0] / az, r = 1.1 * k * Q[0] / az, y0 = (ay - 0.3) * Q[5] / az, y1 = (ay + 2.6 * k) * Q[5] / az, tilt = 0.35 * (y1 - y0); if (cx + r < -1 || cx - r > 1 || y1 < -1 || y0 > 1) return; many++;
    AREA[0] = Math.min(AREA[0], cx - r - tilt * 0.3); AREA[2] = Math.max(AREA[2], cx + r + tilt * 0.3); AREA[1] = Math.min(AREA[1], y0); AREA[3] = Math.max(AREA[3], y1);
  }
  function draw(now) { if (!cover) return; const p = G.pose; cover.frame(now, P.sure, num(p.turn), num(p.pitch), num(p.roll), P.sure > 0.1 ? area() : null, P.bare); }

  /* ---------- the floor look ---------- */
  function floorStep(now, p, dt) {
    const waits = G.phase === 'countdown' || lobby(), turn = Math.abs((num(p.turn) - F.was + 540) % 360 - 180) / Math.max(dt, 0.004); F.was = num(p.turn); F.spin += (Math.min(turn, 200) - F.spin) * Math.min(1, dt * 6);
    if (F.step === 'want' && D.state === 'on') { if (!waits) F.step = 'late'; else if ((!lobby() || (p.pitch < LOW && F.spin > SPIN)) && D.floor(true)) { F.step = 'do'; F.looks = 0; F.lo = F.hi = NaN; F.part = 0; F.since = now; } }
    if (F.step === 'done' || F.step === 'late' || F.step === 'ask') return late(now, dt);
    if (F.step !== 'do') return;
    if (p.pitch < LOW) { const t = num(p.turn), a = F.hi === F.hi ? F.at + ((t - F.at) % 360 + 540) % 360 - 180 : t; F.at = a; F.lo = F.lo < a ? F.lo : a; F.hi = F.hi > a ? F.hi : a; }
    const span = F.hi - F.lo, part = 0.5 * Math.min(1, F.looks / LOOKS) + 0.5 * Math.min(1, (span > 0 ? span : 0) / SPAN); F.part = Math.max(F.part, part);
    if (part < 1 && waits && !(lobby() && now - F.since > LONG)) return;
    const id = F.id; F.step = 'end'; if (!lobby()) F.tries++; D.floor(false).then((f) => { if (id === F.id) found(f); });
  }
  /** In the match itself: nobody has said what a metre is yet (the phone was held up all through the 3-2-1), or it was lost on the way. The same line and ring for some seconds; every look that sees
   *  enough of the floor counts, and what it sees hides from then on. He need not turn, nothing waits for him, and after ASKS times he is left in peace. The HUD gives the line the last
   *  place of all (read): only the seconds in which it is on the screen count, and if he looks down before he ever read it, it was never asked. */
  function late(now, dt) {
    const plays = G.phase === 'play' && !(G.self && G.self.alive === false) && !P.dark;
    if (F.step !== 'ask') { if (!plays || !F.need || now - F.need < NEED || now - P.playAt < FIRST || now < F.next || F.asks >= ASKS) return; F.step = 'ask'; F.asks++; F.good = 0; F.part = 0; F.seen = 0; F.unread = false; return; }
    if (!F.unread) F.seen += dt; F.part = Math.max(F.part, Math.min(1, F.good / GOOD)); const never = F.unread && !F.seen;
    if (never && (!plays || !F.need)) { F.step = 'late'; F.asks--; return; }
    if (F.part >= 1 || !plays || F.seen > ASKING) { F.step = F.part >= 1 ? 'done' : 'late'; F.next = now + REST; }
  }
  function found(f) {
    room.floor = { ok: f.ok, sure: f.sure, tilt: f.tilt };
    if (!f.ok) { F.step = F.tries < TRIES && (G.phase === 'countdown' || G.phase === 'lobby') ? 'want' : 'late'; return; }
    F.step = 'done'; F.done = P.now; if (f.hfov > 0 && f.lensSure > 0.5) angle(f.hfov); if (memory && cover) { cover.memory(memory); P.goodAt = P.now; }
  }
  /** The camera's real angle is known now: everything glued to the picture stays on it better. Not where the player set it by hand. */
  function angle(whole) {
    const have = G.cfg.arFov, n = note(); if (have !== FOV && have !== n.fov) return; const v = ctx.View, s = v.w / Math.max(1, v.h), c = G.pose.camAspect || 16 / 9, t = Math.tan(whole * DEG / 2), a = Math.round(2 * Math.atan(c > s ? t * s / c : t) / DEG * 2) / 2;
    if (!(a >= 45 && a <= 90) || Math.abs(a - have) < 1) return; keep({ fov: a }); write(G, 'arFov', a);
  }

  /* ---------- questions ---------- */
  const num = (v, d = 0) => (Number.isFinite(v) ? v : d), asks = () => P.run && P.sure >= 0.5 && !!M, held = () => (P.bare ? null : memory);      // is anything hidden at all
  /** Is it known where things stand? As long as he is in the same place, a few steps more or less: he may look at a house wall or the sky for a minute, where no look has metres, and the yard behind him is as it was. Whether the picture hides anybody meanwhile (asks) is another question. */
  const place = () => P.run && !P.failed && !!M && !!memory && M.looks > 0 && (!P.stale || P.strolled) && P.now - P.goodAt < HELD, maps = () => place() && !lobby() && F.step !== 'do' && F.step !== 'end';
  /** Game direction -> the memory's. */
  const X = (x, z) => x * P.dc - z * P.ds, Z = (x, z) => z * P.dc + x * P.ds;
  function hides(x, y, z) { if (!asks()) return false; const a = x - num(G.self.x), b = z - num(G.self.z), x1 = X(a, b), z1 = Z(a, b); return hidden(cover.now, held(), x1, y - EYE, z1) || turned(x1, z1); }
  /** A side that has no metres and is not in the picture now: whoever was behind the wall there when he looked at it is behind it still. */
  function turned(x, z) {
    const L = cover.now, i = part(x, z); if (!(P.now - U.saw[i] < VAGUE && x * x + z * z > U.m[i] * U.m[i]) || (!P.bare && M.know(x, 0, z, M.out).trust > 0)) return false; if (!L) return true;      // a hand before the camera is no wall
    const R = L.R, w = -(R[6] * x + R[8] * z); return w < 1e-6 || Math.abs((R[0] * x + R[2] * z) / w / L.tx) > RIM;
  }
  function share(p, size = 1) {
    if (!asks()) return 1; const x = num(p.rx, num(p.x)), z = num(p.rz, num(p.z)), a = x - num(G.self.x), b = z - num(G.self.z), l = Math.sqrt(a * a + b * b) || 1; let n = 0;
    for (let i = 0; i < MAN.length; i++) { const s = MAN[i][0] * size; if (!hides(x - b / l * s, MAN[i][1] * size, z + a / l * s)) n++; } return n / MAN.length;
  }
  function meets(x, z, size = 1) {
    if (!asks()) return true; const a = x - num(G.self.x), b = z - num(G.self.z), l = Math.sqrt(a * a + b * b) || 1;
    for (let i = 0; i < 4; i++) { const s = MAN[i][0] * size; if (!hides(x - b / l * s, MAN[i][1] * size, z + a / l * s)) return true; } return false;
  }
  const from = (dir) => (asks() ? hideFrom(cover.now, held(), X(dir[0], dir[2]), dir[1], Z(dir[0], dir[2])) : Infinity);
  /* Never for the picture. For where bots go (aside), and for who is seen on the sides he has turned away from (turned): something was seen there whose metres nobody has, and by what it says of the floor (cutFloor) it is nearer than (x, z). Whoever is there may still be shown, for the
   * mask is careful; but it may well be a wall he is behind. By UN directions, for VAGUE seconds, until a look has the metres or he moves. What fills the picture this near goes on beside it: WIDER degrees more. */
  const unsaw = () => { U.at.fill(-99); U.ok.fill(-99); U.saw.fill(-99); }, U = { m: new Float64Array(UN), at: new Float64Array(UN).fill(-99), ok: new Float64Array(UN).fill(-99), saw: new Float64Array(UN).fill(-99) }, part = (x, z) => Math.floor((Math.atan2(x, -z) / (2 * Math.PI) + 1) * UN) % UN;
  function vague(v, t, good) {
    const half = Math.atan(Math.tan(v.hfov * DEG / 2) * RIM) / DEG - 0.5, bin = 360 / UN;
    for (let i = 0; i < UN; i++) {
      const off = ((i + 0.5) * bin - v.yaw + 540) % 360 - 180, seen = Math.abs(off) < half + bin / 2; if (Math.abs(off) > half + WIDER) continue;
      if (good) { if (seen) { U.at[i] = U.saw[i] = -99; U.ok[i] = t; } continue; } if (!seen && t - Math.max(U.ok[i], U.saw[i]) < VAGUE) continue;
      const a = (v.yaw + Math.max(-half, Math.min(half, off))) * DEG, m = hideFrom(cover.now, null, Math.sin(a), 0, -Math.cos(a)); if (seen || m < WALLED) { U.m[i] = m; U.at[i] = t; if (seen) U.saw[i] = t; }
    }
  }
  const dim = (i, d) => P.now - U.at[i] < VAGUE && d > U.m[i] * DOUBT;
  /** -> 0: nothing speaks against somebody standing at (x, z). Else the shorter way round the player to where that is so is so many radians to the right (below 0: to the left); and 0 when it is like that all round him */
  function aside(x, z) {
    if (!P.run || P.failed) return 0; const a = x - num(G.self.x), b = z - num(G.self.z), i = part(X(a, b), Z(a, b)), d = Math.sqrt(a * a + b * b); if (!dim(i, d)) return 0;
    for (let q = 1; q <= UN / 2; q++) { if (!dim((i + q) % UN, d)) return q * 2 * Math.PI / UN; if (!dim((i - q + UN) % UN, d)) return -q * 2 * Math.PI / UN; } return 0;
  }
  /** What a shot ends on. The mask decides whether; the memory says how far exactly: the mask itself begins a little behind the thing (Memory.needs). */
  function wall(dir, max, out) {
    const m = from(dir); out.t = Infinity; out.soft = false; if (m === Infinity) return Infinity; if (P.bare) { for (let i = 0; i < 3; i++) out.n[i] = -dir[i]; out.flat = false; return m * 0.93 < max ? out.t = m * 0.93 : Infinity; }
    const x = X(dir[0], dir[2]), z = Z(dir[0], dir[2]), c = M.know(x, dir[1], z, M.out), t = c.trust > 0 && c.m > m * 0.6 && c.m < m * 0.97 ? c.m : m * 0.93; if (!(t < max)) return Infinity;
    const n = normal(dir, out.n), d = -(n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2]); if (!(d > 0.2)) { n[0] = -dir[0]; n[1] = -dir[1]; n[2] = -dir[2]; }      // at an edge nobody can say which way it looks
    // low, and nothing above it at the height of a man's chest: what one sits or lies on. Out of doors it is a hedge as often as a car
    const flat = Math.sqrt(x * x + z * z) * t, up = M.know(x / flat * t, (1.35 - EYE) / flat, z / flat * t, M.out); out.soft = EYE + dir[1] * t < 1.15 && M.open < 0.5 && !(up.trust > 0 && up.m < Math.hypot(flat, EYE - 1.35) * 1.25);
    // can something lie there? By the way it looks; and at the edge of a top, where nobody can say which way it looks: a wall goes on upwards, above a ledge one sees past it
    out.flat = n[1] > 0.6; const h = EYE + dir[1] * t; if (!out.flat && h > 0.15 && h < 1.4) { const l = Math.sqrt(flat * flat + (h + LEDGE - EYE) * (h + LEDGE - EYE)), k = M.know(x * t / l, (h + LEDGE - EYE) / l, z * t / l, M.out); out.flat = k.trust > 0.25 && k.m > l + 0.35; }
    return out.t = t;
  }
  function cast(ax, ay, az, dx, dy, dz, max) { const a = ax - num(G.self.x), b = az - num(G.self.z); return M.ray(X(a, b), ay, Z(a, b), X(dx, dz), dy, Z(dx, dz), max, EYE); }
  function ray(from, dir, max = 60) { if (!maps()) return null; const t = cast(from[0], from[1], from[2], dir[0], dir[1], dir[2], max); return t < Infinity ? t : null; }
  function touch(p, i, n) {
    if (!maps()) return; const a = p[i] - G.self.x, b = p[i + 2] - G.self.z; if (!M.touch(X(a, b), p[i + 1], Z(a, b), n[4], EYE, n)) return;
    const x = n[0], z = n[2]; n[0] = x * P.dc + z * P.ds; n[2] = z * P.dc - x * P.ds;
  }
  /** Asked from both ends, because only the skin of a thing is known, and on this phone's side. What lies in the skin itself is not stopped by it. No metres: then what the picture hides
   *  at one end only (the player's own end it never hides) has something real before it. */
  function between(ax, ay, az, bx, by, bz) {
    let dx = bx - ax, dy = by - ay, dz = bz - az; const l = Math.sqrt(dx * dx + dy * dy + dz * dz), e = 0.3, m = l - 2 * e; if (l < 1.2) return false; if (!maps()) return hides(ax, ay, az) !== hides(bx, by, bz); dx /= l; dy /= l; dz /= l;
    const s = cast(ax + dx * e, ay + dy * e, az + dz * e, dx, dy, dz, m); if (s > 0.01 && s < m) return true; const t = cast(bx - dx * e, by - dy * e, bz - dz * e, -dx, -dy, -dz, m); return t > 0.01 && t < m;
  }
  const NRM = { x: 0, y: 1, z: 0 };
  function normal(dir, out) {
    out[0] = 0; out[1] = 1; out[2] = 0; if (!maps()) return out; const x = X(dir[0], dir[2]), z = Z(dir[0], dir[2]); M.normal(Math.atan2(x, -z) / DEG, Math.atan2(dir[1], Math.sqrt(x * x + z * z)) / DEG, NRM);
    out[0] = NRM.x * P.dc + NRM.z * P.ds; out[1] = NRM.y; out[2] = NRM.z * P.dc - NRM.x * P.ds; return out;
  }
  /** The nearest thing of these heights on the way from the player along (ux, uz), for something as wide as a man. */
  function ahead(ux, uz, y0, y1, max) { let t = Infinity; const x = G.self.x, z = G.self.z; for (let y = y0; y <= y1 + 1e-6; y += 0.3) for (let s = -1; s <= 1; s++) t = Math.min(t, cast(x - uz * 0.28 * s, y, z + ux * 0.28 * s, ux, 0, uz, max)); return t; }
  /** The first tall thing a little to one side of what stands t metres ahead, looked for as far as max; 0: nobody has looked there. */
  const beside = (ux, uz, t, s, max) => (M.know(X(ux * t - uz * s, uz * t + ux * s), 1.5 - EYE, Z(ux * t - uz * s, uz * t + ux * s), M.out).trust > 0.25 ? cast(num(G.self.x), 1.5, num(G.self.z), ux * t - uz * s, 0, uz * t + ux * s, max) * t / Math.sqrt(t * t + s * s) : 0);
  /** 1/metres at 1.5 m height, a radians to the side of (ux, uz) (right is positive), for a thing about t metres off; 0: not known. */
  function off(ux, uz, a, t) { const c = Math.cos(a), n = Math.sin(a), x = ux * c - uz * n, z = uz * c + ux * n, k = M.know(X(x, z), (1.5 - EYE) / Math.max(1, t), Z(x, z), M.out); return k.trust > 0.25 ? 1 / k.m : 0; }
  /** How far one sees past the edge of the tall thing t metres ahead, if it has one within the width of a man to this side. 0: no edge, or nobody knows what is beside it.
   *  From one finger's breadth to the next 1/metres changes evenly along a wall, however steeply the wall runs away from us; at an edge the room is all at once much farther off than that. */
  function edge(ux, uz, t, s) {
    const most = Math.atan2(SLIM, t), from = -Math.atan2(0.28, t); let old = 0, was = off(ux, uz, (from - SLIVER) * s, t), now = off(ux, uz, from * s, t);      // from his other shoulder on: the thing may only brush him
    for (let a = from + SLIVER; a < most + SLIVER; a += SLIVER) {
      const next = off(ux, uz, a * s, t), even = was ? 2 * now - was : now; if (a > 0 && (!next || (now && even < 0.02))) return 0;
      if (now && next && (next * JUMP < even || (old && was && next * JUMP < 3 * was - 2 * old))) return behind(ux, uz, t, s, a);      // the second: a picture draws an edge softly, one look may fall just on it
      old = was; was = now; now = next;
    }
    return 0;
  }
  /** The edge lies less than two looks before a: how far is it past it in his own direction? What one sees right beside an edge goes on behind the thing as evenly as it begins:
   *  the wall of a corridor that starts at the door frame leaves no room there. */
  function behind(ux, uz, t, s, a) {
    let e = a, most = 0, was = off(ux, uz, (a - 2 * SLIVER) * s, t); for (let i = 1; i <= 6; i++) { const c = a + (i - 6) * CELL, k = off(ux, uz, c * s, t); if (!k) return 0; if (was - k > most) { most = was - k; e = c; } was = k; }
    const look = (i) => off(ux, uz, (e + i * CELL) * s, t), k1 = look(1), k2 = look(2), k3 = look(3), k4 = look(4); if (!k1 || !k2) return 0;
    const one = (k1 + k2) / 2, grows = k3 && k4 ? Math.max(0, one - (k3 + k4) / 2) / 2 : 0, m = Math.cos(e) / (one + grows * (e / CELL + 1.5)); return m > t + BEHIND * 1.3 ? m : 0;      // so much nearer with every half degree
  }
  /** What stands t metres ahead is tall: where it ends for somebody who steps behind it. */
  function past(ux, uz, t, max) { const a = beside(ux, uz, t, -SLIM, max), b = beside(ux, uz, t, SLIM, max), m = Math.min(a, b); return m > t + BEHIND * 1.3 || t > 8 ? m : Math.max(edge(ux, uz, t, -1), edge(ux, uz, t, 1)); }
  /** Something low stands there and nobody has seen yet what is above it: it is taken for a wall. Whoever stood behind it would be a chest on a bare wall (the first look at a wall often knows only its lower half). */
  const higher = (ux, uz, low) => (low < Infinity && !(M.know(X(ux, uz), (1.5 - EYE) / Math.max(1, low), Z(ux, uz), M.out).trust > 0) ? low : Infinity);
  /** How far behind its front edge, t metres ahead, a low thing is behind: past its back edge, seen over its top, so that it hides him from there down and he does not stand in its back. Up the
   *  picture from its foot the room is farther off evenly along a seat and all at once behind the edge. BEHIND is the least: of a thing nobody can look over the back is not known. */
  function depth(ux, uz, t) { const a = Math.atan2(0.28, t); return Math.max(BEHIND, Math.min(Math.max(back(ux, uz, t, -a), back(ux, uz, t, 0), back(ux, uz, t, a)) - t, DEEP) + LEGS); }
  /** The last of it that is seen in the column a radians to the side: metres ahead. */
  function back(ux, uz, t, a) {
    const ca = Math.cos(a), sa = Math.sin(a), x = ux * ca - uz * sa, z = uz * ca + ux * sa; let was = 0, most = t, miss = 0;
    for (let e = Math.atan2(0.35 - EYE, t); e < -0.05 && miss < 4; e += CELL) {
      const c = Math.cos(e), k = M.know(X(x * c, z * c), Math.sin(e), Z(x * c, z * c), M.out); if (!(k.trust > 0)) { miss++; continue; } const l = k.m * c; miss = 0;
      if (!was) { if (Math.abs(l - t) < 0.4) was = most = l; continue; } if (l > was + STEP || EYE + k.m * Math.sin(e) > 1.2) break; was = l; if (l > most) most = l;
    }
    return most;
  }
  /* What stands in a direction is found out once and kept: every bot asks for it at every step and the plan all the time, and it is a dozen rays. By the memory's own directions, half a degree each. wall, low: the first
   * tall and the first low thing (ahead); past: where it goes on beside the tall one; rear: where the low one ends (depth), asked for only when somebody needs them. */
  const K = { wall: new Float64Array(RING), low: new Float64Array(RING), past: new Float64Array(RING), by: new Float64Array(RING), rear: new Float64Array(RING), of: new Float64Array(RING), to: new Float64Array(RING), at: new Float64Array(RING).fill(-99), x: 0, z: 0, looks: 0, n: 0, seen: new Uint8Array(RING), ux: 0, uz: 0 };
  /** A look goes into the memory: of what it shows, and a little to both sides, everything is asked anew once the memory is here. */
  function touched(v) {
    K.n++; const t = Math.tan(v.hfov * DEG / 2), r = (v.roll || 0) * DEG, c = Math.abs(Math.cos(r)), s = Math.abs(Math.sin(r)), tx = t * c + t / v.ratio * s, ty = t / v.ratio * c + t * s, p = v.pitch * DEG, z = Math.cos(p) - ty * Math.abs(Math.sin(p));
    const half = z > 0.05 ? Math.atan(tx / z) / DEG + AROUND : 180, from = Math.floor((v.yaw - half) / 360 * RING), n = Math.min(RING, Math.ceil(half / 180 * RING) + 1); for (let i = 0; i < n; i++) K.seen[((from + i) % RING + RING) % RING] = 1;
  }
  /** A new memory is here, made of so many looks. More of them than were seen going in, or none: nothing is as it was. */
  function renew(looks) { const all = looks !== K.looks + K.n; for (let i = 0; i < RING; i++) if (all || K.seen[i]) { K.at[i] = -99; K.seen[i] = 0; } K.looks = looks; K.n = 0; }
  /** The direction (ux, uz), looked at as far as max -> its number; K.ux, K.uz the direction itself. */
  function toward(ux, uz, max) {
    if (Math.abs(P.x - K.x) + Math.abs(P.z - K.z) > SHIFTED) { K.at.fill(-99); K.x = P.x; K.z = P.z; } const c = Math.floor((bearing(X(ux, uz), -Z(ux, uz)) / (2 * Math.PI) + 1) * RING) % RING, a = M.sn[c], b = -M.cn[c]; K.ux = a * P.dc + b * P.ds; K.uz = b * P.dc - a * P.ds;
    if (P.now - K.at[c] < KEPT && K.to[c] >= max) return c; const far = Math.max(max, OUT); K.at[c] = P.now; K.to[c] = far; K.by[c] = K.of[c] = -1; K.wall[c] = ahead(K.ux, K.uz, 1.5, 1.5, far / WALL + 0.6); K.low[c] = ahead(K.ux, K.uz, 0.35, 0.95, far + BEFORE + 0.1); return c;
  }
  const within = (m, max) => (m < max ? m : Infinity), beyondIt = (c, wall) => { if (K.by[c] !== wall) { K.by[c] = wall; K.past[c] = past(K.ux, K.uz, wall, K.to[c] / WALL + 0.6); } return K.past[c]; }, deep = (c, low) => { if (K.of[c] !== low) { K.of[c] = low; K.rear[c] = low + depth(K.ux, K.uz, low); } return K.rear[c]; };
  function stand(x, z, out) {
    out[0] = x; out[1] = z; if (!maps()) return false; const dx = x - num(G.self.x), dz = z - num(G.self.z), d = Math.sqrt(dx * dx + dz * dz); if (!(d > 0.01)) return false; const ux = dx / d, uz = dz / d;
    const c = toward(ux, uz, d); let wall = within(K.wall[c], d / WALL + 0.6), low = within(K.low[c], d + BEFORE + 0.1); if (wall === Infinity && low === Infinity) { if (d >= NEAREST) return false; out[0] = G.self.x + ux * NEAREST; out[1] = G.self.z + uz * NEAREST; return true; } if (wall === Infinity) wall = higher(ux, uz, low);
    if (wall < d / WALL) { const far = beyondIt(c, wall); if (far > wall + BEHIND * 1.3) { low = Math.min(low, wall); wall = far; } }      // a person, a pillar, a lamp, the edge of a wardrobe: one can stand behind it as behind a sofa
    let to = Math.min(d, wall * WALL); const rear = to > low - BEFORE ? deep(c, low) : Infinity; if (to > low - BEFORE && to < rear) { const back = Math.max(rear, Math.min(low + CLEAR, wall * WALL)), front = low - BEFORE; to = back <= wall * WALL && (back - to < to - front || front < NEAREST) ? back : front; }
    to = Math.max(NEAREST, to); if (to !== d) { out[0] = G.self.x + ux * to; out[1] = G.self.z + uz * to; } return true;
  }
  function along(ux, uz, max, out) {
    out[0] = max; out[1] = out[2] = Infinity; if (!maps()) return out; const c = toward(ux, uz, max); let wall = within(K.wall[c], max / WALL), low = within(K.low[c], max + BEFORE); if (wall === Infinity) wall = higher(ux, uz, low); out[2] = Math.min(max, wall * WALL);
    if (wall < max / WALL) { const far = beyondIt(c, wall); if (far > wall + BEHIND * 1.3) { low = Math.min(low, wall); wall = far; out[2] = Math.min(max, wall * WALL); } }
    out[0] = Math.min(out[2], low - BEFORE); out[1] = low < Infinity ? deep(c, low) : Infinity; return out;
  }
  /** Has the camera seen, not long ago, what is to be seen at chest height in the direction of (x, z)? */
  function beyond(x, z) { if (!maps()) return false; const a = x - num(G.self.x), b = z - num(G.self.z), l = Math.sqrt(a * a + b * b) || 1; return M.know(X(a, b) / l, (1.5 - EYE) / l, Z(a, b) / l, M.out).trust > 0.25; }
  const SPOT = [0, 0];
  const free = (x, z) => !stand(x, z, SPOT) || Math.abs(SPOT[0] - x) + Math.abs(SPOT[1] - z) < 0.06;
  function way(ax, az, bx, bz) {
    if (!maps()) return true; const dx = bx - ax, dz = bz - az, l = Math.sqrt(dx * dx + dz * dz); if (l < 0.05) return true;
    for (const y of [0.45, 1.3]) if (cast(ax, y, az, dx, 0, dz, l) < l) return false; for (let t = 0.5; t < l; t += 0.5) if (!free(ax + dx * t / l, az + dz * t / l)) return false; return free(bx, bz);
  }

  /* ---------- the question, the files, the switch ---------- */
  /** What this phone can do, asked once, quietly. idle: only when somebody still needs to know. It wakes the graphics chip, so a player who said no and a phone that cannot are left in peace. */
  function learn(idle) { if (idle && !knows && !G.cfg.cover && note().asked) return Promise.resolve(null); if (!knows) knows = D.can().then(async (c) => { have = c.route ? await D.has() : false; more = c.route && !have ? await D.left() : 0; room.can = c; tell(); return c; }).catch(() => { room.can = { route: '', why: 'old' }; return room.can; }); return knows; }
  const mb = (n) => (n >= 1e6 ? Math.round(n / 1e6) + ' MB' : '1 MB');
  const size = () => mb(more || D.size().wire), agreed = () => note().files === D.key;
  /** Ask the player now? Never over a match that runs: the next lobby or the next Start will do. -> null, or { size, again } for the card. again: he has real cover, but the game has a better network now. */
  function offer() { if (G.phase === 'countdown' || G.phase === 'play' || !room.can || !room.can.route || have || loading) return null; const again = !!G.cfg.cover; return (again ? agreed() : note().asked) ? null : { size: size(), again }; }
  /** He has seen the question, whatever he said. A yes is turnOn(), right after this; without it the switch is off, also for him who had the old files: they are of no use to anybody now. */
  function answered(yes) { const q = offer(); keep({ asked: 1, ...(room.can && room.can.route ? { files: D.key } : null) }); if (!q || !q.again) return; write(G, 'cover', false); if (!yes) D.tidy(); }
  /** The one line for a phone that cannot, or ''. */
  function cannot() { if (!room.can || room.can.route || note().told || !quiet(clock())) return ''; keep({ told: room.can.why || 'old', asked: 1 }); return CANNOT; }
  /** Yes: bring the files if they are not here, or try again what was given up. Needs no more taps. -> did it work? */
  async function turnOn() {
    keep({ asked: 1 }); const no = note().off; keep({ told: '', off: '' }); if (loading) { if (!loading.stop) return false; await loading.job; if (loading) return false; } const c = await learn(); if (!c.route) return false; keep({ files: D.key }); if (P.failed || D.state === 'off') room.wish = true; if (no || D.state === 'off') D.again(); P.words = P.gave = P.over = ''; P.failed = false;
    write(G, 'cover', true); if (have && D.state !== 'off') { if (P.run) halt(); tell(); return true; }
    return get();
  }
  /** The files, or the rest of them: a piece that is here is not loaded again. A line that broke may be asked for once more by the card. */
  async function get() {
    const l = loading = { part: 0, stop: false, job: null }; tell(); l.job = D.get((s) => { l.part = s.part; }).catch(() => ({ ok: false, why: 'error' })); const r = await l.job; loading = null; have = r.ok || have; if (!r.ok) more = await D.left();
    if (!r.ok) { write(G, 'cover', false); D.why = r.why; P.words = D.words(); if (r.why === 'net') keep({ asked: 0 }); if (r.why === 'wrong' && await other()) { ctx.bus.emit('toast', { text: P.words = 'Real cover did not work this way. Another way needs one more download.', kind: 'info' }); tell(); return false; } if (r.why !== 'stopped') ctx.bus.emit('toast', { text: 'Real cover: ' + P.words + (r.why === 'net' ? ' Turn it on again in Settings.' : ''), kind: 'warn' }); }
    tell(); return r.ok;
  }
  /** The graphics chip got the known picture wrong. The processor may do it: other files, so the player is asked once more. -> is there another way? */
  async function other() { knows = null; const c = await learn(); if (c.route && !have) keep({ asked: 0 }); return !!c.route; }
  function turnOff() { write(G, 'cover', false); if (loading) { loading.stop = true; D.halt(); } if (P.run) halt(); tell(); }
  /** For the switch in Settings: { can, on, hint }. */
  function about() {
    const c = room.can; if (!c) return { can: false, on: false, hint: 'Checking this phone.' }; if (!c.route) return { can: false, on: false, hint: 'Not on this phone. ' + words(c.why) };
    if (loading && !loading.stop) return { can: true, on: true, hint: 'Getting it: ' + Math.round(loading.part * 100) + ' %. You can play meanwhile.' };
    if (P.gave === 'hot' && G.cfg.cover) return { can: true, on: true, hint: 'The phone is warm. Real cover is back with the next match.' };
    const no = P.words || (D.state === 'off' ? D.words() : note().off ? words(note().off) : ''); if (no) return { can: true, on: false, hint: no + (/again|reload|normal/i.test(no) ? '' : ' Switch it on to try again.') };
    return { can: true, on: !!G.cfg.cover && have, hint: 'Real walls and furniture hide the bots behind them.' + (have ? '' : ' Downloads ' + size() + ' once.') };
  }
  function words(why) { const w = D.why; D.why = why; const t = D.words(); D.why = w; return t; }
  async function forget() { if (P.run) halt(); have = false; more = 0; write(G, 'cover', false); await D.forget(); tell(); }

  function tell() { const s = room.state; if (s === was) return; was = s; for (const f of hear) f(s); }
  const room = {
    can: null, floor: null,
    /** How much less it looks: 0, 1 half, 2 a quarter. Told by render/order.js, which decides who gives way on a hot or slow phone. */
    calm: 0, wish: false,
    /** Told by order.js too: the pictures a second the game aims for, and: no look just now, the governor is trying out what makes its frames late. */
    rate: 60, hush: false,
    init(c) {
      ctx = c; G = c.G; D = c.mods.Depth; sen = c.mods.Sensors;
      ctx.bus.on('phase', (e) => { if (e && e.to === 'home') P.failed = P.went = false; if (e && e.to === 'play') { P.playAt = clock(); if (G.world === 'ar') learn(true); } if (e && e.to === 'countdown') { P.countAt = clock(); if (P.run && P.failed) halt(); else if (P.run && (F.step === 'late' || (F.step === 'done' && P.now - F.done > AGAIN))) { F.step = 'want'; F.tries = 0; } F.asks = F.next = 0; if (G.world === 'ar') learn(true); } });
      if (G.cfg.cover) learn();
    },
    update, hides, share, hideFrom: from, wall, meets, aside, ray, normal, touch, between, stand, free, beyond, way, along, learn, offer, answered, cannot, turnOn, turnOff, about, forget,
    /** The network comes up behind the menu of a match in the real world, so that the 3-2-1 need not wait for it. */
    warm() { if (G.cfg.cover) learn().then(() => { if (have && !P.run) D.warm(); }); },
    onChange(f) { hear.push(f); },
    get state() { if (!P.run) return 'off'; if (P.failed) return 'off'; if (F.step === 'do' || F.step === 'end') return 'look'; if (D.state !== 'on') return 'wait'; return P.sure >= 0.5 ? 'on' : memory && P.why ? 'lost' : 'wait'; },
    get ready() { return asks(); }, /** and it is known where things stand: bots may be placed by it */ get mapped() { return maps(); }, get sure() { return P.run ? P.sure : 0; }, get why() { return P.run ? P.why || '' : ''; },
    get notice() { return D.notice || ''; },
    get ask() { if (F.step === 'ask' && P.run && !P.failed && G.phase === 'play') { ASK.part = F.part; return ASK; } if (!P.run || P.failed || P.dark || !(G.phase === 'countdown' || lobby()) || !(F.step === 'do' || F.step === 'end' || (F.step === 'want' && lobby() && D.state === 'on'))) return null; ASK.part = F.step === 'end' ? 1 : F.step === 'do' ? F.part : 0; return ASK; },
    get hold() { return P.run && !P.failed && !P.dark && G.phase === 'countdown' && P.now - P.countAt < HOLD && (D.state === 'start' || F.step === 'want' || F.step === 'do' || F.step === 'end'); },
    get load() { return loading && !loading.stop ? loading : null; }, get have() { return have; },
    /** For order.js: is real cover at work in this match; does the network work on a picture right now; give it up for this match ('hot', 'slow'); something else changed how long a frame takes. */
    get works() { return P.run && !P.failed && have && !!G.cfg.cover && here() && inMatch(); }, get busy() { return !!D.busy; }, give(why) { if (P.run && !P.failed) { P.gave = why; D.rest(why); } }, settle() { D.settle(); }, less(most) { return D.less(most); }, get alone() { return D.alone; },
    /** The HUD says in every frame of the match whether the line of `ask` is on the screen: every other line goes first. */
    read(on) { F.unread = !on; },
    /** For tests and the phone check. */
    debug: () => ({ ...P, floor: { ...F }, cover: cover && cover.state ? cover.state() : null, lag: D.lag, ms: D.ms }), get cover() { return cover; }, get memory() { return M; },
  }, ASK = { part: 0 };
  room.plan = makePlan(room, () => G.self); room.seats = makeSeats(room, () => G.self, opt.rnd);
  return room;
}
export const Room = createRoom();
