// The recorded sounds: every weapon and every step of the hands has a take in assets/sfx-pack.js, the plans meet the
// moments of the picture, and the pack keeps its limits (bytes, seconds, decoded memory).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { Sound } from '../../src/audio/audio.js';
import { WEAPONS, WEAPON_IDS } from '../../src/core/const.js';
import * as T from '../../src/audio/takes.js';

const read = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
const src = read('assets/sfx-pack.js'), win = {}; vm.runInNewContext(src, { window: win });
const PACK = win.PT_SFX, lab = Sound.lab;
/** RL-like tables of the view model, read from its source (it needs three.js to be imported). */
const table = (name) => vm.runInNewContext('(' + read('src/render/viewmodel.js').match(new RegExp(`${name} = (\\{[^}]*\\})`))[1] + ')');

test('every weapon that fires has its own recorded report with four takes or more', () => {
  assert.deepEqual(Object.keys(T.GUNS).sort(), T.FIRING.slice().sort()); assert.equal(T.FIRING.length, 17);
  const seen = new Set();
  for (const id of T.FIRING) {
    const t = PACK['shot_' + id]; assert.ok(t, id); assert.ok(t[2].length >= 4, id);
    for (const [, b64] of t[2]) { assert.ok(!seen.has(b64), id + ' shares a take'); seen.add(b64); }
  }
  for (const id of ['blade_quick', 'blade_hit', 'blade_miss', 'draw_blade']) assert.ok(PACK[id], 'the blade: ' + id);
});

test('takes come in turn: none returns before most of the others were heard, and a burst has no pattern', () => {
  const rnd = (() => { let a = 7; return () => (a = a * 16807 % 2147483647) / 2147483647; })();
  for (const n of [4, 5, 6]) {
    const q = [], seen = []; for (let i = 0; i < 400; i++) seen.push(T.nextTake(q, n, rnd));
    for (let i = 0; i < 400; i++) for (let k = 1; k < n - 1 && i + k < 400; k++) assert.notEqual(seen[i], seen[i + k], `take ${seen[i]} of ${n} again after ${k}`);
    const times = seen.reduce((o, k) => { o[k]++; return o; }, new Array(n).fill(0)); assert.ok(times.every((t) => t > 400 / n * 0.7), times.join());
    let same = 0; for (let i = n; i < 400; i++) if (seen[i] === seen[i - n]) same++; assert.ok(same < 400 * 0.8, `${n}: the round of takes is not the same each time`);
  }
  const q = []; assert.deepEqual([0, 1, 2, 3].map(() => T.nextTake(q, 1, rnd)), [0, 0, 0, 0]); T.nextTake(q, 4, rnd); assert.equal(q.length, 4, 'takes that are decoded later join in');
});

test('distance: the close, the middle and the distant recording hand over with the same power, never more than two at once', () => {
  let was = null; const o = {};
  for (let d = 0; d <= 90; d += 0.5) {
    T.layers(d, o); const p = o.near ** 2 + o.mid ** 2 + o.far ** 2; assert.ok(Math.abs(p - 1) < 1e-9, d + ' m: ' + p);
    assert.ok([o.near, o.mid, o.far].filter((v) => v > 1e-6).length <= 2, d + ' m');
    if (was) assert.ok(o.near <= was.near + 1e-9 && o.far >= was.far - 1e-9, d + ' m'); was = { ...o };
  }
  T.layers(5, o); assert.deepEqual(o, { near: 1, mid: 0, far: 0 }); T.layers(29, o); assert.ok(o.near === 0 && o.mid === 1); T.layers(70, o); assert.ok(o.far === 1 && o.mid === 0);
  for (const id of T.FIRING) for (const x of [T.midId(id), T.farId(id)]) { assert.ok(PACK[x] && PACK[x][2].length >= 3, x); assert.ok(T.EXTRA[x], x); }
});

test('a report is never louder from further away, whatever recording plays it', () => {
  const o = {}, db = (v) => 20 * Math.log10(v), M = { near: -21, mid: -25, far: -25.5 };      // loudness of the takes as tools/sfx/look.py measures them (mid calibre)
  let was = 0; for (let d = 2; d <= 80; d += 2) {
    T.layers(d, o); const s = (ref, m, v) => (v ? (v * lab.spatial(0, 0, 0, 0, -d, ref, {}).gain * 10 ** (m / 20)) ** 2 : 0);
    const l = db(Math.sqrt(s(9, M.near, o.near) + s(T.EXTRA.mid_mid.ref, M.mid, o.mid) + s(T.EXTRA.far_mid.ref, M.far, o.far))); if (was) assert.ok(l < was + 0.3, `${d} m: ${l.toFixed(1)} after ${was.toFixed(1)}`); was = l;
  }
});

test('the last round out: the action stays open, except where a hand works it', () => {
  for (const id of T.FIRING) { const l = T.lastRound(id); if (['scatter', 'longshot', 'skylark'].includes(id)) assert.equal(l, null, id); else assert.ok(PACK[l.id] && l.at > 0.02 && l.at < 0.09, id); }
  assert.equal(T.lastRound('spark').id, 'slide_lock'); assert.equal(T.lastRound('forge').id, 'bolt_lock'); assert.equal(T.lastRound('edge'), null);
});

test('a shot sounds like what it meets: plaster indoors, render outside, a wooden top, cloth', () => {
  const hit = (n, p, soft) => ({ n, p, soft }), wall = hit([0, 0, 1], [0, 1.4, -3], false), table = hit([0, 1, 0], [0, 0.75, -2], false), floor = hit([0, 1, 0], [0, 0, -2], false);
  assert.equal(T.wallId(wall, 'floor'), 'wall_hard'); assert.equal(T.wallId(wall, 'stone'), 'wall_stone'); assert.equal(T.wallId(table, 'floor'), 'wall_wood'); assert.equal(T.wallId(floor, 'floor'), 'wall_wood');
  assert.equal(T.wallId(floor, 'stone'), 'wall_stone'); assert.equal(T.wallId(floor, 'grass'), 'wall_soft'); assert.equal(T.wallId(hit([0, 1, 0], [0, 0.45, -2], true), 'floor'), 'wall_soft');
  for (const id of ['wall_hard', 'wall_stone', 'wall_wood', 'wall_soft']) assert.ok(PACK[id][2].length >= 3, id + ' in a few versions');
});

test('what was made by the computer before is recorded now', () => {
  for (const id of ['tagged', 'out', 'back', 'heartbeat', 'wall_hard', 'wall_soft', 'strike_siren', 'strike_fall', 'turret_fire', 'mus_menu']) assert.ok(PACK[id], id);
  assert.deepEqual(lab.ids.filter((id) => !PACK[id]).sort(), ['bolt', 'draw_heavy', 'draw_shotgun', 'draw_side', 'draw_sniper', 'inspect', 'reload', 'respawn', 'swap'].filter((id) => !PACK[id]).sort(), 'only what is played step by step has no recording of its own');
});

test('silenced weapons are softer than every other by design, have no open-air tail and do not carry', () => {
  for (const id of T.FIRING) {
    const quiet = !!WEAPONS[id].quiet; assert.equal(T.GUNS[id].air === 0, quiet, id);
    if (quiet) for (const o of T.FIRING.filter((x) => !WEAPONS[x].quiet)) assert.ok(PACK['shot_' + id][0] <= PACK['shot_' + o][0] - 6.5, `${id} under ${o}`);
  }
  assert.equal(T.GUNS.longshot.cls, 'heavy'); assert.equal(T.GUNS.volt.cls, 'light');
});

test('every id a plan or an event can ask for is in the pack or has a synth', () => {
  const ask = new Set([...Object.keys(T.EXTRA), ...['stone', 'floor', 'grass'].map(T.stepOn)]);
  for (const id of WEAPON_IDS) {
    for (const s of [...T.drawPlan(id, WEAPONS[id].draw), ...T.inspectPlan(id)]) ask.add(s.id);
    if (!WEAPONS[id].melee) { for (const left of [0, 1]) for (const s of T.reloadPlan(id, WEAPONS[id].reload, left)) ask.add(s.id); for (const g of ['stone', 'floor', 'grass', 'cloth']) ask.add(T.shedId(id, g)); ask.add(T.midId(id)); ask.add(T.farId(id)); if (T.lastRound(id)) ask.add(T.lastRound(id).id); }
  }
  for (const id of ask) assert.ok(PACK[id], id + ' is not in the pack');
  for (const id of Object.keys(PACK)) assert.ok(lab.defs[id] || T.EXTRA[id], id + ' has no voice settings');
  for (const id of Object.keys(T.EXTRA)) { const e = T.EXTRA[id]; assert.ok(!lab.defs[id] && e.poly >= 1 && e.poly <= 4 && e.cool >= 0.03 && e.prio >= 0 && e.prio <= 3, id); }
});

test('the reload steps meet the moments of the picture', () => {
  const rl = table('RL'), lid = table('RL_COVER');
  for (const k of Object.keys(T.RL)) assert.equal(T.RL[k], rl[k], 'RL.' + k);
  for (const k of Object.keys(T.RL_LID)) assert.equal(T.RL_LID[k], lid[k], 'RL_COVER.' + k);
});

test('a reload is told step by step, in order and inside its time; the action is worked only when it was empty', () => {
  for (const id of T.FIRING) {
    const D = WEAPONS[id].reload, empty = T.reloadPlan(id, D, 0), some = T.reloadPlan(id, D, 1), ids = (p) => p.map((s) => s.id);
    for (const p of [empty, some]) for (const s of p) assert.ok(s.at >= 0 && s.at < D && s.vol > 0 && s.vol <= 1 && s.rate > 0.7 && s.rate < 1.4, `${id} ${s.id} at ${s.at}`);
    const works = (p) => ids(p).some((x) => x === 'bolt_fwd' || x === 'slide_fwd' || x === 'pump');
    assert.ok(works(empty), id + ' is charged when empty'); assert.ok(!works(some), id + ' is not charged with a round left');
    if (T.GUNS[id].load !== 'shell') { const o = empty.findIndex((s) => /mag_out/.test(s.id)), i = empty.findIndex((s) => /mag_in/.test(s.id)); assert.ok(o >= 0 && i > o && empty[i].at > empty[o].at, id); }
  }
  const belt = T.reloadPlan('monsoon', 4, 0).map((s) => s.id);
  assert.deepEqual(['cover_open', 'mag_in', 'cover_shut', 'bolt_fwd'].map((x) => belt.indexOf(x)).every((v, i, a) => v >= 0 && (!i || v > a[i - 1])), true);
});

test('a pump weapon is fed shell by shell: as many as are missing, as many as fit', () => {
  const n = (left, D = WEAPONS.scatter.reload) => T.reloadPlan('scatter', D, left).filter((s) => s.id === 'shell_in');
  assert.equal(n(5).length, 1); assert.equal(n(3).length, 3); assert.ok(n(0).length >= 4);
  assert.ok(n(0, 1).length < n(0).length, 'a faster reload has fewer');
  const at = n(0).map((s) => s.at); for (let i = 1; i < at.length; i++) assert.ok(at[i] - at[i - 1] > 0.2, 'shells do not run into each other');
});

test('a draw has cloth first and ends with the hand on the weapon, inside its time; no two families alike', () => {
  const seen = new Map();
  for (const id of WEAPON_IDS) {
    const D = WEAPONS[id].draw, p = T.drawPlan(id, D); assert.equal(p[0].id, 'cloth', id);
    for (const s of p) assert.ok(s.at >= 0 && s.at < D, `${id} ${s.id} ${s.at}`);
    const k = WEAPONS[id].fam === 'smg' ? 'rifle' : WEAPONS[id].fam, key = p.map((s) => s.id).join(); if (seen.has(k)) assert.equal(seen.get(k), key); seen.set(k, key);
  }
  assert.equal(new Set(seen.values()).size, seen.size);
});

test('cases ring on stone, are dull on a floor and only just heard on grass, a carpet or a sofa; steps know the ground', () => {
  assert.equal(T.ground('sim', 'yard'), 'stone'); assert.equal(T.ground('ar', 'room'), 'floor'); assert.equal(T.ground('ar', 'field'), 'grass');
  assert.equal(T.shedId('pulse', 'stone'), 'case_stone'); assert.equal(T.shedId('pulse', 'floor'), 'case_floor'); assert.equal(T.shedId('scatter', 'stone'), 'case_hull');
  assert.equal(T.shedId('pulse', 'grass'), 'case_soft'); assert.equal(T.shedId('scatter', 'cloth'), 'case_soft'); assert.equal(T.shedId('edge', 'stone'), '');
  assert.ok(PACK.case_soft[0] < PACK.case_floor[0] && PACK.case_floor[0] <= PACK.case_stone[0]);
  assert.deepEqual(['stone', 'floor', 'grass'].map(T.stepOn), ['step', 'step_in', 'step_grass']);
});

test('the pack keeps its limits: under 1.8 MB, MP3, under 25 MB decoded together with the voice', () => {
  assert.ok(src.length < 1.8e6, `${src.length} bytes`);
  let held = 0; for (const [id, [pk, soft, takes]] of Object.entries(PACK)) {
    assert.ok(pk <= -1 && pk >= -30 && (soft === 0 || soft === 1), id);
    for (const [sec, b64, head] of takes) { assert.ok(sec >= 0.04 && sec < (id.startsWith('mus_') ? 13 : 3), id); held += sec * T.rateOf(id); assert.ok(typeof head === 'number' && Math.abs(head) < 1000, id + ' knows where it starts'); const h = Buffer.from(b64.slice(0, 8), 'base64'); assert.ok(h[0] === 0xff && (h[1] & 0xe6) === 0xe2, id + ' is an MP3 frame, no tag before it'); }
  }
  const vo = {}; vm.runInNewContext(read('assets/audio-pack.js'), { window: vo });
  const voice = Object.values(vo.PT_AUDIO).reduce((n, b) => n + (b.length - b.indexOf(',') - 1) * 0.75 / 8000, 0);      // 64 kbit/s
  const bytes = (held + voice * T.RATES.voice) * 4;
  assert.ok(bytes < 25e6, `${(bytes / 1e6).toFixed(1)} MB: ${(held * 4 / 1e6).toFixed(1)} MB of effects, ${voice.toFixed(1)} s of voice`);
});

test('decoding starts with what I carry and the interface', () => {
  const o = T.decodeOrder(Object.keys(PACK), ['forge', 'spark']);
  assert.deepEqual(o.slice(0, 2).sort(), ['shot_forge', 'shot_spark']); assert.equal(o[2], 'ui_tap'); assert.equal(o.length, Object.keys(PACK).length);
  assert.ok(o.indexOf('shot_volt') < o.indexOf('boom'));
});

test('what the hands do with the weapons I carry is decoded before the shots of the others', () => {
  const mine = ['pulse', 'hush', 'scatter'], o = T.decodeOrder(Object.keys(PACK), mine), at = (id) => o.indexOf(id);
  const others = Math.min(...o.filter((id) => id.startsWith('shot_') && !mine.includes(id.slice(5))).map(at));
  for (const id of ['slide_fwd', 'slide_back', 'pmag_out', 'pmag_in', 'shell_in', 'pump', 'bolt_back']) assert.ok(at(id) >= 0 && at(id) < others, id + ' comes at ' + at(id) + ', the first shot of another weapon at ' + others);
  assert.ok(at('cover_open') > others, 'what only a belt-fed weapon needs can wait');
});
