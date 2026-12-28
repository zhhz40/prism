// Prism Tag v2 — which recording belongs to what (SPEC 6.14): the plans of the hands (reload, draw, looking over), the
// family of every report and which of its recordings carries over what distance, whose turn it is among the takes of one
// sound, the voice settings of the ids that exist only in sfx-pack.js, and what the ground sounds like.
// Pure tables and functions: no audio context and no DOM, so all of it is tested under Node.
import { WEAPONS, WEAPON_IDS } from '../core/const.js';

/** Moments of a reload (0..1), the same as RL and RL_COVER of render/viewmodel.js (a unit test compares them). */
export const RL = { reach: 0.11, pull: 0.20, seat: 0.66, toCharge: 0.76, charge: 0.88 };
export const RL_LID = { lid: 0.08, reach: 0.27, pull: 0.34, seat: 0.69, shut: 0.83, toCharge: 0.88, charge: 0.95 };

/** Every weapon that fires: tail and distant report (light, mid, heavy: by calibre), pitch of its magazine and action,
 *  how it is loaded (mag, slide, shell, belt), what falls out of it, and how loud the open air answers (0: silenced). */
export const GUNS = {
  pulse:    { cls: 'mid',   pitch: 1.00, load: 'mag',   shed: 'case', air: 0.8 },
  trident:  { cls: 'mid',   pitch: 1.10, load: 'mag',   shed: 'case', air: 0.65 },
  meridian: { cls: 'mid',   pitch: 0.96, load: 'mag',   shed: 'case', air: 1 },
  forge:    { cls: 'mid',   pitch: 0.88, load: 'mag',   shed: 'case', air: 1 },
  volt:     { cls: 'light', pitch: 1.16, load: 'mag',   shed: 'case', air: 0.7 },
  wasp:     { cls: 'light', pitch: 1.05, load: 'mag',   shed: 'case', air: 0 },
  cyclone:  { cls: 'light', pitch: 1.02, load: 'mag',   shed: 'case', air: 0.8 },
  spark:    { cls: 'light', pitch: 1.00, load: 'slide', shed: 'case', air: 1 },
  hush:     { cls: 'light', pitch: 0.94, load: 'slide', shed: 'case', air: 0 },
  buzz:     { cls: 'light', pitch: 1.12, load: 'slide', shed: 'case', air: 0.8 },
  brute:    { cls: 'heavy', pitch: 0.82, load: 'slide', shed: 'case', air: 0.9 },
  longshot: { cls: 'heavy', pitch: 0.86, load: 'mag',   shed: 'case', air: 1.2 },
  skylark:  { cls: 'mid',   pitch: 1.04, load: 'mag',   shed: 'case', air: 1.2 },
  cadence:  { cls: 'heavy', pitch: 0.90, load: 'mag',   shed: 'case', air: 1 },
  scatter:  { cls: 'heavy', pitch: 1.00, load: 'shell', shed: 'hull', air: 1 },
  torrent:  { cls: 'heavy', pitch: 0.90, load: 'mag',   shed: 'hull', air: 0.8 },
  monsoon:  { cls: 'heavy', pitch: 0.78, load: 'belt',  shed: 'case', air: 0.7 },
};

/** The two recordings of its kind from further off: some thirty metres away, and a long way away. */
export const midId = (id) => 'mid_' + (GUNS[id].shed === 'hull' ? 'shot' : GUNS[id].cls);
export const farId = (id) => 'far_' + GUNS[id].cls;
const across = (d, a, b) => Math.max(0, Math.min(1, (d - a) / (b - a))) * Math.PI / 2;
/** How loud the close, the middle and the distant recording of a report are at d metres. One hands over to the next with
 *  the same power in sum, so there is no hole and no bump: never more than two at once. */
export function layers(d, out) {
  const a = across(d, 9, 24), b = across(d, 34, 60);
  out.near = d < 24 ? Math.cos(a) : 0; out.mid = d > 9 && d < 60 ? (d < 34 ? Math.sin(a) : Math.cos(b)) : 0; out.far = d > 34 ? Math.sin(b) : 0;
  return out;
}
/** Whose turn it is among n takes. The queue holds them in the order they were last heard; one of the two that have
 *  rested longest is next, so a burst has no pattern and nothing comes back before n - 2 others were heard. */
export function nextTake(queue, n, rnd) {
  while (queue.length < n) queue.push(queue.length);
  const k = queue.splice(n > 3 && rnd() < 0.5 ? 1 : 0, 1)[0]; queue.push(k); return k;
}

/** Voice settings of the ids that have no synth: [cooldown s, voices at once, priority], and flags as in audio.js def().
 *  dull: metres of air the recording has lost its highs over already. */
const extra = (cool, poly, prio, flags) => ({ cool, poly, prio, wet: 0.06, ...flags });
export const EXTRA = {
  mag_out: extra(0.05, 2, 2), mag_in: extra(0.05, 2, 2), pmag_out: extra(0.05, 2, 2), pmag_in: extra(0.05, 2, 2),
  bolt_back: extra(0.05, 2, 2), bolt_fwd: extra(0.05, 2, 2), slide_back: extra(0.05, 2, 2), slide_fwd: extra(0.05, 2, 2),
  pump: extra(0.1, 2, 2), shell_in: extra(0.05, 2, 2), cover_open: extra(0.1, 1, 2), cover_shut: extra(0.1, 1, 2), belt: extra(0.1, 2, 2),
  cloth: extra(0.05, 2, 1), grip: extra(0.05, 2, 1), heave: extra(0.1, 1, 2),
  tail_light: extra(0.095, 2, 1, { wet: 0 }), tail_mid: extra(0.095, 2, 1, { wet: 0 }), tail_heavy: extra(0.095, 2, 1, { wet: 0 }),
  mid_light: extra(0.05, 3, 2, { ref: 15, dull: 24 }), mid_mid: extra(0.05, 3, 2, { ref: 17, dull: 24 }), mid_heavy: extra(0.05, 3, 2, { ref: 20, dull: 24 }), mid_shot: extra(0.05, 3, 2, { ref: 18, dull: 24 }),
  far_light: extra(0.05, 2, 1, { ref: 21, dull: 60 }), far_mid: extra(0.05, 2, 1, { ref: 24, dull: 60 }), far_heavy: extra(0.05, 2, 1, { ref: 30, dull: 60 }),
  case_stone: extra(0.085, 2, 0), case_floor: extra(0.085, 2, 0), case_soft: extra(0.085, 2, 0), case_hull: extra(0.085, 2, 0),
  bolt_lock: extra(0.1, 1, 2), slide_lock: extra(0.1, 1, 2), sling: extra(0.05, 2, 1), safety: extra(0.05, 1, 1), gear: extra(0.3, 3, 1, { ref: 8 }),
  wall_stone: extra(0.06, 2, 1, { ref: 8, wet: 0.09 }), wall_wood: extra(0.06, 2, 1, { ref: 7 }),
  friend_in: extra(0.12, 2, 2, { ui: 1 }), friend_ready: extra(0.1, 2, 2, { ui: 1 }), link_sent: extra(0.2, 1, 2, { ui: 1 }),
  ui_go: extra(0.05, 2, 3, { ui: 1 }), ui_switch: extra(0.03, 2, 3, { ui: 1 }), ui_done: extra(0.3, 1, 3, { ui: 1 }), mus_menu: extra(1, 1, 0),
  step_in: extra(0.1, 4, 1, { ref: 9, wet: 0.05 }), step_grass: extra(0.1, 4, 1, { ref: 9, wet: 0.02 }), fall: extra(0.1, 3, 2, { ref: 10 }), snap: extra(0.06, 2, 2, { ref: 14 }),
  bounce: extra(0.05, 2, 2, { ref: 10 }), smoke: extra(0.1, 2, 1, { ref: 8 }),
};

/** What stands in while a recording is not there yet: ids that have a synth. */
export const INSTEAD = { ui_go: 'ui_tap', ui_switch: 'ui_tap', ui_done: 'ui_claim', friend_in: 'beep', friend_ready: 'beep', link_sent: 'ui_tap', step_in: 'step', step_grass: 'step', wall_stone: 'wall_hard', wall_wood: 'wall_hard' };

/** One step of the hands: { at: seconds after the start, id, vol, rate }. `hit` is where inside the clip the metal
 *  meets, so that this moment and not the start of the file falls on the picture. */
export const HIT = { mag_in: 0.095, pmag_in: 0.11, bolt_fwd: 0.09, bolt_back: 0.02, slide_fwd: 0.035, slide_back: 0.04, pump: 0.21, shell_in: 0.13, cover_shut: 0.02, grip: 0.008, heave: 0.02 };
const step = (t, id, vol, rate) => ({ at: Math.max(0, t - (HIT[id] || 0) / rate), id, vol, rate });
const SHELL_GAP = 0.27;
/** How many shells go in: what is missing, as many as fit between reaching and working the action. */
export function shellsIn(missing, dur) { return Math.max(1, Math.min(missing | 0, Math.floor((RL.seat + 0.05 - RL.reach) * dur / SHELL_GAP))); }
/** The sounds of reloading `id` over `dur` s. left: rounds still in it (the action is worked only when it was empty). */
export function reloadPlan(id, dur, left) {
  const g = GUNS[id], w = WEAPONS[id], p = [], r = g.pitch, D = dur, part = left > 0;
  if (g.load === 'belt') {
    p.push(step(D * RL_LID.lid, 'cover_open', 1, 0.95), step(D * RL_LID.reach, 'belt', 0.8, 0.92), step(D * RL_LID.pull, 'mag_out', 1, r),
      step(D * RL_LID.seat, 'mag_in', 1, r), step(D * (RL_LID.seat + 0.035), 'belt', 1, 1), step(D * RL_LID.shut, 'cover_shut', 1, 0.95));
    if (!part) p.push(step(D * RL_LID.toCharge + 0.05, 'bolt_back', 1, r), step(D * RL_LID.charge, 'bolt_fwd', 1, r));
    return p;
  }
  if (g.load === 'shell') {
    const n = shellsIn(w.mag - left, D), a = D * (RL.reach + 0.05), b = D * (RL.seat + 0.04), gap = n > 1 ? (b - a) / (n - 1) : 0;
    p.push(step(D * 0.03, 'cloth', 0.8, 1));
    for (let i = 0; i < n; i++) p.push(step(n > 1 ? a + gap * i : b, 'shell_in', 1, 0.97 + (i * 7 % 5) * 0.015));
    if (part) p.push(step(D * 0.86, 'grip', 0.6, r)); else p.push(step(D * RL.charge, 'pump', 1, r));
    return p;
  }
  const small = g.load === 'slide', out = small ? 'pmag_out' : 'mag_out', into = small ? 'pmag_in' : 'mag_in';
  p.push(step(D * RL.reach, out, 1, r), step(D * 0.40, 'cloth', 0.8, 1), step(D * RL.seat, into, 1, r));
  if (!small) p.push(step(D * 0.03, 'sling', 0.7, 1));
  if (part) p.push(step(D * 0.86, 'grip', small ? 0.35 : 0.6, r));
  else p.push(step(D * (RL.toCharge + 0.045), small ? 'slide_back' : 'bolt_back', 1, r), step(D * RL.charge, small ? 'slide_fwd' : 'bolt_fwd', 1, r));
  return p;
}
/** The moment u (0..1) of a draw of D seconds, after the old weapon has gone down (render/gunmotion.js). */
export const drawAt = (D, u) => { const down = Math.min(0.15, D * 0.3); return down + u * (D - down); };
/** The sounds of drawing `id` over D seconds: cloth going down and coming up, then what the hands do with this kind. */
export function drawPlan(id, D) {
  const w = WEAPONS[id], g = GUNS[id], at = (u) => drawAt(D, u), p = [step(0, 'cloth', 0.9, 1.08)];
  if (!g) return [step(0, 'cloth', 0.9, 1.08), step(at(0.1), 'draw_blade', 1, 1)];
  const r = g.pitch; p.push(step(at(0.06), 'cloth', 1, 0.95));
  if (w.fam !== 'sidearm') p.push(step(at(0.16), 'sling', 1, w.fam === 'heavy' ? 0.85 : 1));
  if (w.fam === 'sidearm') p.push(step(at(0.40), 'grip', 0.8, 1.2 * r), step(at(0.66), 'slide_fwd', 0.22, 1.25 * r));
  else if (w.fam === 'sniper') p.push(step(at(0.44), 'grip', 1, 0.85), step(at(0.60), 'bolt_back', 0.7, r), step(at(0.80), 'bolt_fwd', 0.65, r));
  else if (w.fam === 'shotgun') p.push(step(at(0.32), 'grip', 0.8, 0.9), step(at(0.78), 'pump', 0.75, r * 1.04));
  else if (w.fam === 'heavy') p.push(step(at(0.46), 'heave', 1, 0.95), step(at(0.48), 'belt', 0.6, 0.95), step(at(0.60), 'bolt_back', 0.9, r), step(at(0.78), 'bolt_fwd', 0.9, r));
  else p.push(step(at(0.44), 'grip', 1, r), step(at(0.79), 'mag_in', 0.4, 1.15 * r));
  if (w.fam !== 'shotgun') p.push(step(at(0.93), 'safety', 1, w.fam === 'sidearm' ? 1.2 : r));
  return p;
}
/** Looking it over (2.5 s): turned one way, a pat, turned the other, back into the shoulder. */
export function inspectPlan(id) {
  const r = GUNS[id] ? GUNS[id].pitch : 1;
  return [step(0, 'cloth', 1, 1), step(0.36, 'grip', 0.7, 1.1 * r), step(1, 'cloth', 1, 0.92), step(1.08, 'sling', 0.8, 0.95), step(1.42, 'grip', 0.8, r), step(2, 'cloth', 1, 1.05), step(2.28, 'grip', 1, 0.9 * r)];
}
/** The last round is out: what the action does then, and at which pitch. A belt runs dry with the same clack; a bolt
 *  worked by hand and a pump stay as they are. */
export function lastRound(id) {
  const g = GUNS[id], w = WEAPONS[id]; if (!g || g.load === 'shell' || w.bolt || id === 'longshot' || id === 'skylark') return null;
  return { id: g.load === 'slide' ? 'slide_lock' : 'bolt_lock', at: 0.055 / g.pitch, rate: g.pitch };
}
/** What is under the feet and the falling cases: stone in the yard, a floor in a room, nothing hard on a field. */
export const ground = (world, place) => (world !== 'ar' ? 'stone' : place === 'room' ? 'floor' : place === 'field' ? 'grass' : 'stone');
/** The id of a step there. */
export const stepOn = (on) => (on === 'floor' ? 'step_in' : on === 'grass' ? 'step_grass' : 'step');
/** The id of what a shot throws out where it comes down: `on` as ground(), or 'cloth' on a carpet, a sofa, a bed. */
export function shedId(id, on) { const g = GUNS[id]; return !g ? '' : on === 'grass' || on === 'cloth' ? 'case_soft' : g.shed === 'hull' ? 'case_hull' : on === 'floor' ? 'case_floor' : 'case_stone'; }
/** What a shot meets: `soft` cloth over foam, a flat top (n[1]: how far its face looks up) of wood, plaster indoors, render and stone outside. */
export function wallId(hit, on) {
  if (hit.soft) return 'wall_soft';
  const up = hit.n && hit.n[1] > 0.7, high = hit.p && hit.p[1] > 0.25;
  return up && high ? 'wall_wood' : up ? (on === 'floor' ? 'wall_wood' : on === 'grass' ? 'wall_soft' : 'wall_stone') : on === 'floor' ? 'wall_hard' : 'wall_stone';
}
/** Samples a second a recording is decoded at: what is in it, not what the phone runs at. */
export const RATES = { sfx: 44100, soft: 32000, dull: 22050, music: 16000, voice: 24000 };
const DULL = /^(far_|mid_|tail_|strike_|boom$|win$|lose$|drop$|heartbeat$|hurt$)/, SOFT = /^(cloth|sling|gear|rocket|smoke|blade_|step|wall_soft|case_soft|respawn|shield_on)/;
export const rateOf = (id) => (id.startsWith('mus_') ? RATES.music : id.startsWith('vo_') ? RATES.voice : DULL.test(id) ? RATES.dull : SOFT.test(id) ? RATES.soft : RATES.sfx);
/** Order of decoding: my own shots, the interface and the hands, what the hands do with the weapons I carry, then the rest. */
const EARLY = ['ui_tap', 'ui_go', 'ui_switch', 'ui_back', 'beep', 'go', 'hit', 'hit_head', 'hit_shield', 'tagged', 'hurt', 'out', 'step', 'cloth', 'grip', 'mag_out', 'mag_in', 'bolt_back', 'bolt_fwd'];
export function decodeOrder(ids, mine) {
  const hands = new Set(mine.flatMap((g) => [drawPlan(g, 1), ...(GUNS[g] ? [reloadPlan(g, 1, 0), reloadPlan(g, 1, 1)] : [])].flat().map((p) => p.id)));
  const rank = (id) => { const g = id.startsWith('shot_') ? id.slice(5) : ''; if (g && mine.includes(g)) return 0; const e = EARLY.indexOf(id); return e >= 0 ? 1 + e : hands.has(id) ? 40 : g ? 50 : 80; };
  return ids.slice().sort((a, b) => rank(a) - rank(b));
}
export const FIRING = WEAPON_IDS.filter((id) => !WEAPONS[id].melee);
