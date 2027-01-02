// Real cover: its files, in pieces, in a cache of their own (src/room/files.js). A fake server and a fake cache with faults.
import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { createContext, runInContext } from 'node:vm';
import { readFileSync } from 'node:fs';
import { createHash, webcrypto } from 'node:crypto';
import { makeFiles, CACHE } from '../../src/room/files.js';
import { WHY } from '../../src/room/route.js';

const SW = readFileSync(new URL('../../app/sw.js', import.meta.url), 'utf8').replace(/\/\*__LATER__\*\//, '{}').replace(/\/\*__(FIRST|FILES|LIBS)__\*\//g, '[]');
const sha = (b) => createHash('sha256').update(b).digest('hex'), rnd = (n, s) => { const o = Buffer.alloc(n); for (let i = 0; i < n; i++) { s = (s * 16807) % 2147483647; o[i] = s & 255; } return o; };
/** Three files cut into pieces, as build.cjs does it. */
function site(size = 5000) {
  const raw = { run: Buffer.from('/* worker */'), ort: rnd(900, 3), net: rnd(size, 5) }, web = {}, t = {};
  for (const k in raw) { const z = gzipSync(raw[k]), parts = []; for (let i = 0; i * 2000 < z.length; i++) { const p = z.subarray(i * 2000, (i + 1) * 2000); web[`room-gpu-${k}-${i + 1}.bin`] = p; parts.push([p.length, sha(p)]); } t[k] = { len: raw[k].length, parts }; }
  return { raw, web, table: { gpu: t } };
}
function fakeCaches(web, fault = () => null) {
  const all = new Map(), log = [];
  const open = async (n) => {
    if (!all.has(n)) all.set(n, new Map()); const m = all.get(n), key = (r) => (typeof r === 'string' ? r : r.url);
    return {
      async add(r) {
        const url = key(r), name = url.split('/').pop().split('?')[0], n1 = log.filter((l) => l.name === name).length; log.push({ name, url, mode: r.cache || '' });
        const f = fault(name, n1); if (f === 'hang') await new Promise((_, no) => r.signal.addEventListener('abort', () => { log.cut = (log.cut || 0) + 1; no(new DOMException('stopped', 'AbortError')); })); if (f === 'net') throw new TypeError('Failed to fetch'); if (f === 'space') throw Object.assign(new Error('full'), { name: 'QuotaExceededError' });
        let b = web[name]; if (!b) throw new TypeError('404'); if (f === 'cut') b = b.subarray(0, 700); if (f === 'wrong') { b = Buffer.from(b); b[9] ^= 1; }
        m.set(url, Buffer.from(b));
      },
      async match(r) { const b = m.get(key(r)); return b && { arrayBuffer: async () => b.buffer.slice(b.byteOffset, b.byteOffset + b.length) }; },
      async delete(r) { return m.delete(key(r)); }, async keys() { return [...m.keys()].map((url) => ({ url })); }, m,
    };
  };
  return { open, async has(n) { return all.has(n); }, async delete(n) { return all.delete(n); }, all, log };
}
const make = (s, c, over) => makeFiles({ table: s.table, caches: c, subtle: webcrypto.subtle, base: 'https://x/prism/', wait: () => Promise.resolve(), ...over });

test('nothing is loaded until it is asked for; then every piece, checked, with progress that only grows', async () => {
  const s = site(), c = fakeCaches(s.web), f = make(s, c);
  assert.equal(await f.has('gpu'), false); assert.equal(c.log.length, 0);
  const total = Object.values(s.web).reduce((n, b) => n + b.length, 0); assert.equal(f.size('gpu').wire, total); assert.equal(f.size('gpu').disk, total);
  const seen = []; assert.deepEqual(await f.get('gpu', (p) => seen.push(p.done)), { ok: true, why: '' });
  assert.ok(seen.every((v, i) => !i || v >= seen[i - 1]) && seen.at(-1) === total, seen.join());
  assert.equal(await f.has('gpu'), true); assert.equal(c.log.length, Object.keys(s.web).length); assert.ok(c.all.has(CACHE) && c.all.size === 1);
  for (const k in s.raw) assert.equal(Buffer.compare(Buffer.from(await f.take('gpu', k)), s.raw[k]), 0, k);
});
test('the cache is not one the service worker cleans up with a new version of the game', () => { assert.ok(!CACHE.startsWith('prism-')); });
test('asked twice at once: one download', async () => { const s = site(), c = fakeCaches(s.web), f = make(s, c); await Promise.all([f.get('gpu'), f.get('gpu')]); assert.equal(c.log.length, Object.keys(s.web).length); });
test('a cut piece, a wrong piece and a dropped line are noticed and fetched again, past the browser\'s own cache', async () => {
  for (const kind of ['cut', 'wrong', 'net']) {
    const s = site(), c = fakeCaches(s.web, (n, i) => (n === 'room-gpu-net-2.bin' && i < 2 ? kind : null)), f = make(s, c);
    assert.deepEqual(await f.get('gpu'), { ok: true, why: '' }, kind); const l = c.log.filter((x) => x.name === 'room-gpu-net-2.bin');
    assert.equal(l.length, 3); assert.ok(c.log.every((x) => x.mode === 'no-store'), 'every try goes past the browser\'s own cache, and leaves no second copy in it'); assert.equal(Buffer.compare(Buffer.from(await f.take('gpu', 'net')), s.raw.net), 0);
  }
});
test('what cannot be had is said, and what did arrive is kept for the next try', async () => {
  let broken = true; const s = site(9000), c = fakeCaches(s.web, (n) => (broken && n === 'room-gpu-net-4.bin' ? 'net' : null)), f = make(s, c);
  assert.deepEqual(await f.get('gpu'), { ok: false, why: 'net' }); assert.equal(await f.has('gpu'), false);
  broken = false; const n = c.log.length; assert.equal((await f.get('gpu')).ok, true); assert.ok(c.log.length - n <= 2, 'only what was missing: ' + (c.log.length - n));
  const full = fakeCaches(s.web, () => 'space'); assert.deepEqual(await make(s, full).get('gpu'), { ok: false, why: 'space' }); assert.ok(full.log.length <= 3, 'a full phone is not asked again and again');
  const bad = fakeCaches(s.web, (x) => (x === 'room-gpu-ort-1.bin' ? 'wrong' : null)); assert.deepEqual(await make(s, bad).get('gpu'), { ok: false, why: 'files' });
});
test('stopping: no more pieces are asked for', async () => {
  const s = site(30000), c = fakeCaches(s.web), f = make(s, c), r = f.get('gpu', (p) => { if (p.done > 0) f.stop(); });
  assert.deepEqual(await r, { ok: false, why: 'stopped' }); assert.ok(c.log.length < Object.keys(s.web).length);
});
test('damage found later: the piece goes, take() says so, get() brings only that one', async () => {
  const s = site(), c = fakeCaches(s.web), f = make(s, c); await f.get('gpu'); const m = c.all.get(CACHE), k = [...m.keys()].find((u) => /net-1/.test(u)); m.set(k, m.get(k).subarray(0, 50));
  await assert.rejects(f.take('gpu', 'net'), (e) => e.why === 'files'); assert.equal(await f.has('gpu'), false);
  const n = c.log.length; assert.equal((await f.get('gpu')).ok, true); assert.equal(c.log.length, n + 1);
});
test('a new version of the game: the same model is not loaded again, only the small worker; what is no longer used goes', async () => {
  const a = site(), c = fakeCaches(a.web), f = make(a, c); await f.get('gpu');
  const b = { ...a, table: JSON.parse(JSON.stringify(a.table)), web: { ...a.web } }, z = gzipSync(Buffer.from('/* new worker */')); b.web['room-gpu-run-1.bin'] = z; b.table.gpu.run = { len: 16, parts: [[z.length, sha(z)]] };
  const d = fakeCaches(b.web); d.all.set(CACHE, c.all.get(CACHE)); const g = make(b, d);
  assert.equal(await g.has('gpu'), true, 'the player is not asked again'); assert.equal(await g.has('gpu', true), false);
  assert.equal((await g.get('gpu')).ok, true); assert.deepEqual(d.log.map((l) => l.name), ['room-gpu-run-1.bin']); assert.equal(d.all.get(CACHE).size, Object.keys(b.web).length);
});
test('another network: what is still to come is counted without what is here already, and a yes to the old files is no yes to the new ones', async () => {
  const a = site(), c = fakeCaches(a.web), f = make(a, c), all = f.size('gpu').wire; assert.equal(await f.left('gpu'), all); await f.get('gpu'); assert.equal(await f.left('gpu'), 0);
  const b = { ...a, table: JSON.parse(JSON.stringify(a.table)), web: { ...a.web } }, z = Buffer.alloc(400, 7); b.web['room-gpu-net-1.bin'] = z; b.table.gpu.net.parts[0] = [z.length, sha(z)]; const d = fakeCaches(b.web); d.all.set(CACHE, c.all.get(CACHE)); const g = make(b, d);
  assert.equal(await g.has('gpu'), false); assert.equal(await g.left('gpu'), 400, 'the runtime and the other pieces are here'); assert.notEqual(g.key('gpu'), f.key('gpu')); assert.equal(make(a, c).key('gpu'), f.key('gpu'));
  const w = { ...a, table: JSON.parse(JSON.stringify(a.table)) }; w.table.gpu.run.parts[0][1] = 'ab' + w.table.gpu.run.parts[0][1].slice(2); assert.equal(make(w, c).key('gpu'), f.key('gpu'), 'another worker is no other network');
});
test('he does not want the new network: what only the old one needed goes from the phone at once, what both use stays', async () => {
  const s = site(), c = fakeCaches(s.web); await make(s, c).get('gpu'); const z = rnd(1500, 11), next = { gpu: { ...s.table.gpu, net: { len: 1500, parts: [[z.length, sha(z)]] } } }; for (let i = 0; i < 2; i++) await make({ table: next }, c).tidy('gpu');
  const left = [...c.all.get(CACHE).keys()]; assert.ok(left.length > 0 && left.every((u) => !/-net-/.test(u)), left.join()); assert.equal(left.length, s.table.gpu.run.parts.length + s.table.gpu.ort.parts.length); assert.equal(c.log.length, Object.keys(s.web).length, 'nothing was loaded for it');
  const none = fakeCaches({}); await make(s, none).tidy('gpu'); assert.equal(none.all.size, 0, 'and it makes no cache where there is none'); await make(s, null).tidy('gpu');
});
test('forget: all of it goes', async () => { const s = site(), c = fakeCaches(s.web), f = make(s, c); await f.get('gpu'); await f.forget(); assert.equal(await f.has('gpu'), false); assert.equal(c.all.has(CACHE) && c.all.get(CACHE).size > 0, false); });
test('a game built without the files, or a browser without a cache, says no and never throws', async () => {
  const f = makeFiles({ table: null, caches: null, subtle: null, base: '' }); assert.equal(await f.has('gpu'), false); assert.deepEqual(f.size('gpu'), { wire: 0, disk: 0 }); assert.deepEqual(await f.get('gpu'), { ok: false, why: 'files' }); await f.forget();
});
test('stopping in the middle of a slow piece: the requests are cut off at once, and switching it on again right away goes on with what is missing', async () => {
  let slow = true; const s = site(30000), c = fakeCaches(s.web, (n) => (slow && /net-[5-9]/.test(n) ? 'hang' : null)), f = make(s, c), a = f.get('gpu'); for (let i = 0, was = -1, still = 0; i < 400 && still < 6; i++) { await new Promise((r) => setTimeout(r, 5)); const n = c.all.has(CACHE) ? c.all.get(CACHE).size : 0; still = n >= 4 && n === was ? still + 1 : 0; was = n; } const came = c.all.get(CACHE).size; assert.ok(came >= 4 && came < Object.keys(s.web).length, String(came));
  f.stop(); slow = false; const n = c.log.length, b = f.get('gpu'); assert.deepEqual(await a, { ok: false, why: 'stopped' }); assert.equal(c.log.cut, 3, 'three were under way'); assert.deepEqual(await b, { ok: true, why: '' }); assert.equal(c.log.length - n, Object.keys(s.web).length - came, 'only what was missing'); assert.equal(await f.has('gpu', true), true);
});
test('a full phone: what did fit goes again; a network that was here before stays', async () => {
  const s = site(9000), c = fakeCaches(s.web, (n) => (n === 'room-gpu-net-4.bin' ? 'space' : null)); assert.deepEqual(await make(s, c).get('gpu'), { ok: false, why: 'space' }); assert.equal(c.all.has(CACHE) ? c.all.get(CACHE).size : 0, 0, 'nothing of it is left on a phone without room');
  const d = fakeCaches(s.web), f = make(s, d); await f.get('gpu'); const t = JSON.parse(JSON.stringify(s.table)); t.gpu.run.parts[0][1] = 'f'.repeat(64); const e = fakeCaches(s.web, () => 'space'); e.all.set(CACHE, d.all.get(CACHE)); assert.equal((await make({ table: t }, e).get('gpu')).why, 'space'); assert.ok(e.all.get(CACHE).size >= Object.keys(s.web).length - 1, 'only the new small worker did not fit');
});
test('a page left open over a new version: only the worker of the old one is not to be had any more; the line says what helps', async () => {
  const s = site(), web = { ...s.web, 'room-gpu-run-1.bin': gzipSync(Buffer.from('/* the worker of the next version */')) }, c = fakeCaches(web), r = await make(s, c).get('gpu'); assert.deepEqual(r, { ok: false, why: 'stale' }); assert.match(WHY.stale, /Reload the page/); assert.ok(c.all.get(CACHE).size > 0, 'what came is kept: the next version has the same network');
});
test('a browser window that keeps nothing says so: that is no full phone', async () => {
  const s = site(), no = { open: async () => { throw new DOMException('The operation is insecure.', 'SecurityError'); }, has: async () => { throw new DOMException('no', 'SecurityError'); } }; assert.deepEqual(await make(s, no).get('gpu'), { ok: false, why: 'store' }); assert.match(WHY.store, /cannot keep files/);
  const full = { open: async () => { throw Object.assign(new Error('full'), { name: 'QuotaExceededError' }); } }; assert.equal((await make(s, full).get('gpu')).why, 'space');
});
test('the page with the licences comes along, so that it opens without a network too; a missing one is no reason to fail', async () => {
  const s = site(), c = fakeCaches({ ...s.web, 'room-notice.txt': Buffer.from('Apache License') }), f = make(s, c, { notice: 'room-notice.txt' }); assert.equal((await f.get('gpu')).ok, true); assert.ok(c.all.get(CACHE).has('https://x/prism/room-notice.txt')); const n = c.log.length; assert.equal((await f.get('gpu')).ok, true); assert.equal(c.log.length, n, 'and stays'); assert.ok(c.all.get(CACHE).has('https://x/prism/room-notice.txt'));
  const d = fakeCaches(s.web); assert.deepEqual(await make(s, d, { notice: 'room-notice.txt' }).get('gpu'), { ok: true, why: '' });
});
test('a new version brings its page with the licences along, for it may name more than the old one; without a network the phone shows the one that came with the finder of people, whichever lies there longer', async () => {
  const s = site(), name = 'room-notice.txt', at = 'https://x/prism/' + name, c = fakeCaches({ ...s.web, [name]: Buffer.from('old') }); await make(s, c, { notice: name }).get('gpu');
  const z = gzipSync(Buffer.from('/* new worker */')), b = { table: JSON.parse(JSON.stringify(s.table)) }; b.table.gpu.run = { len: 16, parts: [[z.length, sha(z)]] }; const d = fakeCaches({ ...s.web, 'room-gpu-run-1.bin': z, [name]: Buffer.from('old and new') }); d.all.set(CACHE, c.all.get(CACHE));
  assert.equal((await make(b, d, { notice: name }).get('gpu')).ok, true); assert.equal(d.all.get(CACHE).get(at).toString(), 'old and new'); const n = d.log.length; assert.equal((await make(b, d, { notice: name }).get('gpu')).ok, true); assert.equal(d.log.length, n, 'and no second time');
  const e = fakeCaches(s.web); e.all.set(CACHE, new Map(d.all.get(CACHE))); b.table.gpu.run.parts[0][1] = sha(s.web['room-gpu-run-1.bin']); b.table.gpu.run.parts[0][0] = s.web['room-gpu-run-1.bin'].length; assert.equal((await make(b, e, { notice: name }).get('gpu')).ok, true); assert.equal(e.all.get(CACHE).get(at).toString(), 'old and new', 'the line broke: the old one is better than none');
  // the service worker, without a network
  const on = {}, kept = { [CACHE]: 'of real cover', 'prismfind-1': 'of the finder' }, answer = async (list) => { const ctx = { self: { location: new URL('https://x/prism/sw.js'), registration: { scope: 'https://x/prism/' }, addEventListener: (k, f) => { on[k] = f; } }, URL, Response, fetch: async () => { throw new TypeError('offline'); }, caches: { match: async (u, o) => { const k = o && o.cacheName ? [o.cacheName] : list; for (const q of k) if (list.includes(q) && u === at) return new Response(kept[q]); } } }; createContext(ctx); runInContext(SW, ctx); let r = null; on.fetch({ request: { method: 'GET', url: at, headers: new Headers() }, respondWith: (p) => { r = p; } }); return (await r).text(); };
  assert.equal(await answer([CACHE, 'prismfind-1']), 'of the finder'); assert.equal(await answer([CACHE]), 'of real cover');
});
