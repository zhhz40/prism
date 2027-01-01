// Prism Tag v2 — the short form of the host's snapshots, and of the messages that go with them (SPEC 6.1.1). Pure: no clock, no wire.
// The rules and the client only ever see the full, readable message; this file turns it into the few numbers that changed
// since a snapshot the other phone is known to have, and back into exactly the same message.
//   take(msg)          snapshot -> Q, whole numbers in rows (null: not a snapshot this file knows; it travels as it is)
//   diff(base, q)      what changed, as a JSON-ready list. base null = everything
//   join(base, list)   the Q at the other end; null when the list makes no sense
//   give(q)            Q -> the message
// A cell of a row is a whole number (the value times its scale), a text, or a box: [] = not there, [value] = any other value.
// Numbers travel as the difference to the base, so a player who walks and looks round costs about 20 characters.

const MISSING = [];
const isInt = Number.isSafeInteger;
/** [key, kind]. A number = the scale of a numeric field; 'b' = true or false; 's' = a text; 'age' = ms before the snapshot. The ones that
 *  change most come first: the mask of a row stays short. No table may have more than 30 fields (one bit each, one for the rest). */
const PLAYER = [['x', 100], ['z', 100], ['yaw', 10], ['pitch', 10], ['at', 'age'], ['hp', 1], ['shield', 1], ['energy', 1], ['score', 1], ['w', 's'], ['ads', 'b'], ['guard', 'b'],
  ['alive', 'b'], ['k', 1], ['d', 1], ['a', 1], ['streak', 1], ['over', 'b'], ['acc', 1], ['away', 'b'], ['lives', 1], ['mk', 1], ['name', 's'], ['team', 1], ['bot', 1],
  ['skin', 's'], ['beam', 's'], ['hpMax', 1], ['boss', 's'], ['perk', 's']];
const TURRET = [['yaw', 10], ['hp', 1], ['x', 100], ['z', 100], ['owner', 's'], ['team', 1]];
const DROP = [['state', 's'], ['x', 100], ['z', 100], ['kind', 's']];
const ZONE = [['prog', 100], ['contested', 'b'], ['owner', 1], ['cap', 1], ['x', 100], ['z', 100], ['r', 100]];
const WAVE = [['next', 10], ['left', 1], ['pick', 10], ['chance', 10], ['n', 1], ['boss', 's'], ['perks', 's']];
const HEAD = [['at', 1], ['left', 10], ['score', 's']];
/** The pose a guest sends, in the same cells (packPose). */
const POSE = [['x', 100], ['z', 100], ['yaw', 10], ['pitch', 10], ['w', 's'], ['ads', 'b'], ['fix', 'b'], ['acc', 10], ['seen', 's'], ['lat', 's'], ['lon', 's'], ['cam', 'b'], ['dark', 'b']];
const LISTS = [PLAYER, TURRET, DROP, ZONE, WAVE];
for (const t of [...LISTS, HEAD, POSE]) t.keys = new Set([t === HEAD || t === POSE ? 't' : 'id', ...t.map((f) => f[0])]);

const plain = (o) => !!o && typeof o === 'object' && !Array.isArray(o);
const same = (a, b) => a === b || (typeof a === 'object' && typeof b === 'object' && JSON.stringify(a) === JSON.stringify(b));

/** One value -> a cell. Whatever a kind cannot say exactly goes in a box. */
function cell(v, kind, at) {
  if (v === undefined) return MISSING;
  if (kind === 's') return typeof v === 'string' ? v : [v];
  if (kind === 'b') return v === true ? 1 : v === false ? 0 : [v];
  if (kind === 'age') return isInt(v) && isInt(at) ? at - v : [v];
  if (typeof v !== 'number') return [v];
  const n = Math.round(v * kind) + 0;
  return isInt(n) && n / kind === v ? n : [v];
}
function value(c, kind, at) {
  if (Array.isArray(c)) return c[0] && typeof c[0] === 'object' ? JSON.parse(JSON.stringify(c[0])) : c[0];      // a copy: the reader may change what it gets
  if (kind === 's') return c;
  if (kind === 'b') return c === 1;
  if (kind === 'age') return at - c;
  return c / kind;
}
function rowOf(o, table, at) {
  const row = new Array(table.length + 1);
  for (let i = 0; i < table.length; i++) row[i] = cell(o[table[i][0]], table[i][1], at);
  let rest = null;                                                        // fields this file has never heard of travel as they are
  for (const k in o) if (!table.keys.has(k) && o[k] !== undefined) (rest = rest || {})[k] = o[k];
  row[table.length] = rest ? [rest] : MISSING;
  return row;
}
function objOf(row, table, at, out = {}) {
  for (let i = 0; i < table.length; i++) { const c = row[i]; if (!Array.isArray(c) || c.length) out[table[i][0]] = value(c, table[i][1], at); }
  const rest = row[table.length];
  return Array.isArray(rest) && rest.length ? Object.assign(out, rest[0]) : out;
}
/** [mask, changed cells...] or null. */
function rowDiff(base, row) {
  const out = [0]; let mask = 0;
  for (let i = 0; i < row.length; i++) {
    const c = row[i], b = base ? base[i] : MISSING;
    if (same(b, c)) continue;
    mask |= 1 << i; out.push(typeof c === 'number' && typeof b === 'number' ? c - b : c);
  }
  out[0] = mask;
  return mask ? out : null;
}
function rowJoin(base, list, from, width) {
  const mask = list[from], row = new Array(width); let n = from + 1;
  if (!isInt(mask)) return null;
  for (let i = 0; i < width; i++) {
    const b = base ? base[i] : MISSING;
    if (!(mask & (1 << i))) { row[i] = b; continue; }
    const c = list[n++];
    if (c === undefined || c === null || typeof c === 'boolean') return null;
    row[i] = typeof c === 'number' && typeof b === 'number' ? c + b : c;
  }
  return n === list.length ? row : null;
}

// ---------- lists of things with an id ----------
function takeList(list, table, at) {
  const ids = [], rows = new Map();
  for (const o of list) {
    if (!plain(o) || typeof o.id !== 'string' || rows.has(o.id)) return null;
    ids.push(o.id); rows.set(o.id, rowOf(o, table, at));
  }
  return { ids, rows };
}
/** 0 = nothing changed; else [ids or 0 when the same ones stand in the same order, [place, mask, cells...], ...]. */
function listDiff(base, cur) {
  const known = base && base.ids.length === cur.ids.length && cur.ids.every((id, i) => id === base.ids[i]), out = [known ? 0 : cur.ids];
  cur.ids.forEach((id, i) => { const d = rowDiff(base ? base.rows.get(id) : null, cur.rows.get(id)); if (d) { d.unshift(i); out.push(d); } });
  return known && out.length === 1 ? 0 : out;
}
function listJoin(base, d, width) {
  if (d === 0) return base || null;
  if (!Array.isArray(d)) return null;
  const ids = d[0] === 0 ? base && base.ids : d[0], rows = new Map();
  if (!Array.isArray(ids) || ids.some((id) => typeof id !== 'string')) return null;
  for (const id of ids) rows.set(id, (base && base.rows.get(id)) || null);
  for (let i = 1; i < d.length; i++) {
    const id = Array.isArray(d[i]) ? ids[d[i][0]] : undefined, row = id === undefined ? null : rowJoin(rows.get(id), d[i], 1, width);
    if (!row) return null;
    rows.set(id, row);
  }
  for (const r of rows.values()) if (!r) return null;                     // somebody new without a word about them
  return { ids, rows };
}

// ---------- the snapshot ----------
const one = (o) => (o ? [{ ...o, id: '' }] : []);
export function take(m) {
  const e = m && m.ents;
  if (!m || m.t !== 'snap' || !Array.isArray(m.players) || !plain(e) || !Array.isArray(e.turrets) || !Array.isArray(e.drops)) return null;
  for (const k of ['zone', 'wave']) if (e[k] !== null && (!plain(e[k]) || 'id' in e[k])) return null;
  const { players, ents, ...top } = m, { turrets, drops, zone, wave, ...more } = e, at = isInt(m.at) ? m.at : undefined;
  if ('more' in m) return null;
  if (Object.keys(more).length) top.more = more;
  const lists = [m.players, turrets, drops, one(zone), one(wave)].map((l, i) => takeList(l, LISTS[i], at));
  return lists.every(Boolean) ? { head: rowOf(top, HEAD, at), lists } : null;
}
export function give(q) {
  const top = objOf(q.head, HEAD, undefined, { t: 'snap' }), at = top.at, more = top.more, L = q.lists.map((l, i) => l.ids.map((id) => objOf(l.rows.get(id), LISTS[i], at, i < 3 ? { id } : {})));
  delete top.more;
  return { ...top, players: L[0], ents: { turrets: L[1], drops: L[2], zone: L[3][0] || null, wave: L[4][0] || null, ...more } };
}
export function diff(base, q) {
  const out = [rowDiff(base && base.head, q.head) || 0, ...q.lists.map((l, i) => listDiff(base && base.lists[i], l))];
  while (out.length > 1 && out[out.length - 1] === 0) out.pop();
  return out;
}
export function join(base, d) {
  if (!Array.isArray(d) || d.length > LISTS.length + 1) return null;
  const head = d[0] === 0 ? base && base.head : Array.isArray(d[0]) ? rowJoin(base && base.head, d[0], 0, HEAD.length + 1) : null;
  if (!head) return null;
  const lists = LISTS.map((t, i) => listJoin(base && base.lists[i], d[i + 1] === undefined ? 0 : d[i + 1], t.length + 1));
  return lists.every(Boolean) ? { head, lists } : null;
}

// ---------- a guest's pose, and the events of a tick ----------
export const packPose = (m) => rowDiff(null, rowOf(m, POSE)) || [0];
export function openPose(list) {
  const row = Array.isArray(list) ? rowJoin(null, list, 0, POSE.length + 1) : null;
  return row ? objOf(row, POSE, undefined, { t: 'in' }) : null;
}

const E4 = 10000, EYES = 162;
const ints = (a, k) => Array.isArray(a) && a.length === 3 && a.every((v) => typeof v === 'number' && isInt(Math.round(v * k))) ? a.map((v) => Math.round(v * k) + 0) : null;
const back = (a, i, k) => [a[i] / k, a[i + 1] / k, a[i + 2] / k];
/** The events there are many of, as a list whose first item says which. Checked against the original: what does not come back exactly stays as it is. */
const SHORT = {
  shot: { in(e) { const o = ints(e.o, 100), d = ints(e.d, E4); return o && d ? ['s', e.by, e.w, o[0], o[2], o[1] - EYES, ...d, Math.round(e.len * 100), e.n, ...e.hits.map((h) => { const p = ints(h.p, 100); return h.turret === undefined ? [h.id, h.zone, ...p] : [h.turret, h.zone, ...p, 1]; })] : null; },
    out: (a) => ({ k: 'shot', by: a[1], w: a[2], o: [a[3] / 100, (a[5] + EYES) / 100, a[4] / 100], d: back(a, 6, E4), len: a[9] / 100, n: a[10],
      hits: a.slice(11).map((h) => (h[5] ? { turret: h[0], zone: h[1], p: back(h, 2, 100) } : { id: h[0], zone: h[1], p: back(h, 2, 100) })) }) },
  dmg: { in: (e) => ['d', e.to, e.by, e.amt, e.src, e.zone, e.hp, e.absorbed], out: (a) => ({ k: 'dmg', to: a[1], by: a[2], amt: a[3], src: a[4], zone: a[5], hp: a[6], absorbed: a[7] }) },
  energy: { in: (e) => ['e', e.id, e.amt, e.why], out: (a) => ({ k: 'energy', id: a[1], amt: a[2], why: a[3] }) },
  near: { in: (e) => ['n', e.by, e.to, e.off], out: (a) => ({ k: 'near', by: a[1], to: a[2], off: a[3] }) },      // an older page skips a list it does not know
};
const OPEN = { n: [4, SHORT.near.out], s: [11, SHORT.shot.out], d: [8, SHORT.dmg.out], e: [4, SHORT.energy.out] };      // the least there must be of each
const sorted = (o) => (Array.isArray(o) ? o.map(sorted) : plain(o) ? Object.fromEntries(Object.keys(o).sort().map((k) => [k, sorted(o[k])])) : o);
function packEvent(e) {
  const s = plain(e) && Object.prototype.hasOwnProperty.call(SHORT, e.k) ? SHORT[e.k] : null;
  if (!s) return e;
  try { const a = JSON.parse(JSON.stringify(s.in(e))); return a && JSON.stringify(sorted(s.out(a))) === JSON.stringify(sorted(e)) ? a : e; } catch (err) { return e; }
}
/** A message as it goes over the line: an 'ev' with its events in their short form, anything else untouched. */
export function packMsg(m) { return m && m.t === 'ev' && Array.isArray(m.e) ? { ...m, e: m.e.map(packEvent) } : m; }
export function openMsg(m) {
  if (!plain(m)) return null;
  if (m.t !== 'ev' || !Array.isArray(m.e)) return m;
  return { ...m, e: m.e.map((e) => { if (!Array.isArray(e)) return e; const f = OPEN[e[0]]; try { return f && e.length >= f[0] ? f[1](e) : null; } catch (err) { return null; } }).filter(Boolean) };
}
