// From a browser tab to the Home Screen with everything the player has (src/client/move.js, SPEC 14.13).
import test from 'node:test';
import assert from 'node:assert/strict';
const box = new Map();
globalThis.window = { localStorage: { getItem: (k) => (box.has(k) ? box.get(k) : null), setItem: (k, v) => box.set(k, String(v)) } };
const { pack, unpack, blank, manifestFor, fits, arrive, stepsFor, canAdd, baseOf, mayTake, state, MARK } = await import('../../src/client/move.js');
const { Store, newProfile, saveProfile, loadProfile, cleanProfile, DEFAULT_CFG } = await import('../../src/core/store.js');
const { levelForXp, xpForLevel, GUN_IDS, BOOST_IDS } = await import('../../src/core/const.js');
const { ITEMS, PRODUCTS, MAX_STOCK, CASH_CAP, XP_CAP } = await import('../../src/core/economy.js');
const { CROSS_STYLES, CROSS_RANGE } = await import('../../src/core/crosshair.js');

/** A made-up player who has played for a while and bought something. */
function veteran() {
  const p = newProfile(); Object.assign(p, { name: 'Zoë ★ 7', xp: xpForLevel(20) + 40, cash: 9419, earned: 31000, spent: 21881, skin: 'neon', slots: ['forge', 'longshot'] });
  Object.assign(p.own, { 'b:forge': true, 'b:longshot': true, 'b:volt': true, 'f:neon': true }); p.marks = { forge: 3 }; p.boosts = { armor: 2 }; p.perks = { starter: true, double: true };
  p.codes = { 'serial-1': true, 'serial-2': true }; p.stats.matches = 61; p.cfg.lefty = true; p.cfg.sens = 1.4; p.cfg.cover = true; p.log = [{ t: 1, k: 'x', id: 'y', c: 2 }];
  return cleanProfile(p);
}
/** A window at an address. */
const at = (hash) => { const w = { location: { hash, pathname: '/prism/', search: '', origin: 'https://play.example', href: 'https://play.example/prism/' + hash }, history: { state: null, replaceState(s, t, u) { w.now = u; } }, now: null }; return w; };
const fresh = () => { box.clear(); for (const k of ['profile', 'came']) Store.set(k, null); box.clear(); };

test('a profile there and back: everything won, bought and set, under a new id', () => {
  const p = veteran(), q = unpack(pack(p));
  assert.equal(levelForXp(q.xp), 20);
  for (const k of ['name', 'xp', 'cash', 'earned', 'spent', 'skin', 'beam', 'slots', 'own', 'marks', 'boosts', 'perks', 'codes', 'stats', 'daily', 'tasks', 'econ']) assert.deepEqual(q[k], p[k], k);
  assert.deepEqual(q.cfg, { ...p.cfg, cover: false });                 // the files of real cover are not here: nothing big is loaded without asking
  assert.notEqual(q.pid, p.pid); assert.ok(q.pid.length >= 6); assert.deepEqual(q.log, []);
  assert.match(pack(p), /^[\w-]+$/); assert.ok(pack(p).length < 3000, 'length ' + pack(p).length);
});
test('the code is found in other text and over broken lines; a piece of it or a changed letter is no code', () => {
  const p = veteran(), w = pack(p);
  assert.equal(unpack('My code: ' + w + ' (keep it)').cash, 9419);
  assert.equal(unpack(w.replace(/(.{70})/g, '$1\n')).cash, 9419);
  assert.equal(unpack(w.slice(0, -1)), null); assert.equal(unpack(w.slice(3)), null);
  const i = 200; assert.equal(unpack(w.slice(0, i) + (w[i] === 'A' ? 'B' : 'A') + w.slice(i + 1)), null);
  for (const bad of ['', null, undefined, 'PT1', 'ABCD', {}, 12]) assert.equal(unpack(bad), null);
});
test('what comes from outside goes through the check of a saved profile', () => {
  const p = veteran(); p.cash = 1e15; p.xp = 'lots'; p.own['b:nothing'] = true; p.own['b:monsoon'] = 'yes'; p.marks = { forge: 9 }; p.perks = { starter: true, everything: true };
  p.cfg = { ...DEFAULT_CFG, sens: 'fast', vol: null, lefty: 1, cross: [], junk: '<b>' }; p.stats = { matches: -4, tags: 'x' }; p.name = { a: 1 }; p.slots = ['railgun', 'railgun']; p.extra = 'x';
  const q = unpack(pack(p));
  assert.equal(q.cash, 9999999); assert.equal(q.xp, 0); assert.ok(!('b:nothing' in q.own) && !('b:monsoon' in q.own)); assert.deepEqual(q.marks, {}); assert.deepEqual(q.perks, { starter: true });
  for (const k of ['sens', 'vol', 'lefty']) assert.equal(q.cfg[k], DEFAULT_CFG[k], k); assert.deepEqual(q.cfg.cross, DEFAULT_CFG.cross);
  assert.equal(q.stats.matches, 0); assert.equal(q.stats.tags, 0); assert.equal(q.name, ''); assert.equal(q.slots.length, 2); assert.ok(!('extra' in q));
  assert.notEqual(q.cfg.cross, DEFAULT_CFG.cross, 'its own copy');
});
test('a made-up code brings no name, number or choice that the game itself could not have made', () => {
  const p = veteran(); Object.assign(p, { name: '  A very   long\n name \u0007 that fills the whole board  ', xp: 1e300 });
  Object.assign(p.cfg, { sens: 1e9, adsSens: -3, vol: 40, sfx: -1, voice: 1e9, music: 1.0001, arFov: 100000, quality: 'ultra', arSpace: 'moon', controls: '__proto__', cross: { style: 'gun', color: 99, size: 1e9, gap: -5, thick: 1e9, outline: 'x', alpha: 0, move: 1 } });
  Object.assign(p.stats, { matches: 1e300, tags: 7.5, shots: 1e999 });
  const q = unpack(pack(p));
  assert.equal(q.name, 'A very long na'); assert.equal(q.xp, XP_CAP); assert.equal(levelForXp(q.xp), 99);
  assert.deepEqual([q.cfg.sens, q.cfg.adsSens, q.cfg.vol, q.cfg.sfx, q.cfg.voice, q.cfg.music, q.cfg.arFov], [2.5, 0.2, 1, 0, 1, 1, 90]);
  assert.deepEqual([q.cfg.quality, q.cfg.arSpace, q.cfg.controls], ['auto', 'room', 'simple']);
  const c = q.cfg.cross; assert.ok(CROSS_STYLES.some((s) => s[0] === c.style)); assert.ok(c.color >= 0 && c.color < 8); for (const k in CROSS_RANGE) assert.ok(c[k] >= CROSS_RANGE[k][0] && c[k] <= CROSS_RANGE[k][1], k); assert.equal(typeof c.outline, 'boolean');
  assert.equal(q.stats.matches, 1e9); assert.equal(q.stats.tags, 7); assert.equal(q.stats.shots, 0);
  const smile = veteran(); smile.name = 'thirteen long\u{1f600}'; assert.equal(cleanProfile(smile).name, 'thirteen long', 'half a sign is none');
});
test('an honest profile comes through the check as it is: a full one of every level, with every choice there is', () => {
  const choice = { quality: ['auto', 'low', 'high'], arSpace: ['room', 'yard', 'field'], controls: ['simple', 'pro'] }, range = { sens: [0.3, 2.5], adsSens: [0.2, 1.2], vol: [0, 1], sfx: [0, 1], voice: [0, 1], music: [0, 1], arFov: [45, 90] };
  for (let level = 1; level <= 99; level++) {
    const p = newProfile(), part = (level - 1) / 98; p.name = ['Zoë ★ 7', 'A', '', 'Fourteen signs', '7'][level % 5]; p.xp = level === 99 ? XP_CAP : xpForLevel(level) + (level > 1 ? 13 : 0); p.cash = Math.round(CASH_CAP * part); p.earned = 5000 * level; p.spent = 4000 * level;
    for (const it of ITEMS) if (!it.many && it.kind !== 'mark') p.own[it.id] = true;
    for (const id of GUN_IDS) p.marks[id] = 2 + (level % 2); for (const id of BOOST_IDS) p.boosts[id] = 1 + (level % MAX_STOCK); for (const x of PRODUCTS) if (x.once) p.perks[x.id] = true;
    p.slots = [GUN_IDS[level % GUN_IDS.length], GUN_IDS[(level + 1) % GUN_IDS.length]]; p.codes = { ['serial-' + level]: true }; p.daily = { day: '2026-07-0' + (1 + level % 9), streak: level }; p.log = [{ t: level, k: 'x', id: 'y', c: 2 }];
    for (const k in p.stats) p.stats[k] = level * 37;
    for (const k in choice) p.cfg[k] = choice[k][level % choice[k].length]; for (const k in range) p.cfg[k] = range[k][0] + (range[k][1] - range[k][0]) * part; for (const k in p.cfg) if (typeof p.cfg[k] === 'boolean') p.cfg[k] = level % 2 === 0;
    p.cfg.cross = { style: CROSS_STYLES[level % CROSS_STYLES.length][0], color: level % 8, size: CROSS_RANGE.size[1], gap: 0, thick: 5, outline: level % 2 === 0, alpha: 3, move: level % 3 === 0 };
    const before = JSON.parse(JSON.stringify(p)), after = cleanProfile(p); assert.equal(levelForXp(after.xp), level); assert.equal(JSON.stringify(after), JSON.stringify(before), 'level ' + level);
    const there = unpack(pack(p)); assert.deepEqual({ ...there, pid: 0, log: 0 }, { ...before, pid: 0, log: 0, cfg: { ...before.cfg, cover: false } });
  }
});
test('the manifest of one player: full addresses on this site, the profile behind the "#", nothing for a new player', () => {
  const file = { name: 'Prism Tag', start_url: './', scope: './', display: 'fullscreen', icons: [{ src: 'icon-192.png', sizes: '192x192' }] }, base = baseOf({ origin: 'https://play.example', pathname: '/prism/', href: 'https://play.example/prism/?x=1#ABCD' });
  assert.equal(base, 'https://play.example/prism/');
  const m = manifestFor(file, base, veteran());
  assert.equal(m.scope, base); assert.equal(m.id, base); assert.equal(m.icons[0].src, base + 'icon-192.png'); assert.equal(m.display, 'fullscreen');
  const u = new URL(m.start_url); assert.equal(u.origin + u.pathname + u.search, base); assert.equal(unpack(u.hash.slice(MARK.length)).cash, 9419);
  assert.equal(manifestFor(file, base, newProfile()).start_url, base);
  assert.equal(file.start_url, './');
  const rich = veteran(); for (let i = 0; i < 4000; i++) rich.codes['serial-number-' + i] = true;
  assert.equal(manifestFor(file, base, rich).start_url, base, 'too long for an address: by hand then');
  assert.ok(!fits(rich), '... and the page can know it'); assert.ok(fits(veteran()));
  assert.equal(Object.keys(unpack(pack(rich)).codes).length, 4002);
});
test('arriving: once, only in the opened app, only where there is no profile, and out of the address at once', () => {
  const p = veteran(), hash = MARK + pack(p);
  fresh(); let w = at(hash); assert.equal(arrive(false, w), 'tab'); assert.equal(w.now, '/prism/'); assert.equal(Store.get('profile', null), null);
  w = at(hash); assert.equal(arrive(true, w), 'came'); assert.equal(w.now, '/prism/'); assert.equal(loadProfile().cash, 9419); assert.equal(Store.get('came', ''), state(p));
  const q = loadProfile(); q.cash = 5; q.xp += 100; saveProfile(q);                       // played on in the app: the icon still carries the old state at every start
  w = at(hash); assert.equal(arrive(true, w), 'own'); assert.equal(w.now, '/prism/'); assert.equal(loadProfile().cash, 5); assert.equal(loadProfile().xp, p.xp + 100);
  fresh(); w = at(hash.slice(0, -9)); assert.equal(arrive(true, w), 'bad'); assert.equal(w.now, '/prism/'); assert.equal(Store.get('profile', null), null);
  fresh(); for (const h of ['', '#ABCD', '#myst']) { w = at(h); assert.equal(arrive(true, w), ''); assert.equal(w.now, null, 'an invitation stays'); }
});
test('the camera angle that came along may be put right here: it was measured, or set by hand, for the camera of another phone or browser', () => {
  fresh(); const p = veteran(); p.cfg.arFov = 61.5; Store.set('cover', { told: 'warm' }); assert.equal(arrive(true, at(MARK + pack(p))), 'came'); assert.equal(loadProfile().cfg.arFov, 61.5, 'it is a good start'); assert.deepEqual(Store.get('cover', null), { told: 'warm', fov: 61.5 }, 'as if it had been found here: the next floor look may change it (room.js)');
});
test('blank: only somebody who never won, played or bought anything', () => {
  assert.ok(blank(newProfile())); assert.ok(blank(null));
  for (const f of [(p) => { p.xp = 1; }, (p) => { p.stats.matches = 1; }, (p) => { p.spent = 900; }, (p) => { p.perks = { double: true }; }, (p) => { p.codes = { a: true }; }]) { const p = newProfile(); f(p); assert.ok(!blank(p)); }
  const daily = newProfile(); daily.cash += 100; assert.ok(blank(daily), 'a daily reward alone is no progress');
});
test('a code takes the place of nothing that was won: only of an empty profile, or of an older copy of itself that was not played with', () => {
  const p = veteran(), q = veteran(); q.xp += 900; q.cash += 300; q.earned += 300; fresh();
  assert.ok(mayTake(newProfile(), p)); assert.ok(!mayTake(p, q), 'progress of its own stays');
  Store.set('came', state(p)); assert.ok(mayTake(p, q), 'came along, untouched since: the newer state may follow'); assert.ok(!mayTake({ ...p, xp: p.xp + 10 }, q), 'played with since');
  Store.set('came', state(q)); assert.ok(!mayTake(q, p), 'never an older one');
});
test('the line says what to tap in the browser that is open', () => {
  const base = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) ';
  const safari = base + 'Version/26.2 Mobile/15E148 Safari/604.1', chrome = base + 'CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1', inside = base + 'Mobile/15E148 SomeApp/1.0';
  assert.match(stepsFor(chrome), /next to the address/); assert.doesNotMatch(stepsFor(safari), /address/);
  for (const ua of [safari, chrome]) { assert.match(stepsFor(ua), /Share.*Add to Home Screen/); assert.ok(stepsFor(ua).length < 80); assert.ok(canAdd(ua)); }
  assert.ok(!canAdd(inside));
});
