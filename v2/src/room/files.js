// Real cover: its files (the network, the runtime, the worker), kept on the phone. They lie beside the game in pieces of half a
// MB (build.cjs cuts them, already packed with gzip), so progress can be shown, a broken line costs one piece and a damaged piece
// is brought again by itself. They have a cache of their own: no part of installing the game, and a new version of the game leaves it
// alone (app/sw.js cleans up only what starts with "prism-"). A piece is known by its content: the same model is never loaded twice.
//   table = { gpu: { run, ort, net }, cpu: { ... } }, each { len: unpacked bytes, parts: [[bytes, sha-256], ...] }   (made by build.cjs)
// They are asked for past the browser's own cache: it would keep the same 22 MB a second time. With them comes the page with the licences (notice).
// Used by the page (get, has, size, left, key, tidy, forget) and by the worker (take). Nothing is loaded before get() is called.

export const CACHE = 'prismroom-1';
const AT_ONCE = 3, TRIES = 4, WAITS = [0, 600, 1800, 4500];                 // pieces at a time; tries a piece; ms before each

/** o: { table, caches, subtle: crypto.subtle, base: address of the game's folder, notice: name of the page with the licences, wait(ms), cache: another cache than CACHE (the finder of people: finder.js) }
 *  A file that two routes share lies there once, under the name of the one (table[route][kind].of). 'pose' (the points of the body: client/pose.js) is a network and nothing else. */
export function makeFiles(o) {
  const { table, caches, subtle, base = '', cache = CACHE } = o, wait = o.wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const list = (route) => {
    const t = table && table[route], out = []; if (!t) return out;
    for (const kind of ['run', 'ort', 'net']) if (t[kind]) t[kind].parts.forEach(([len, sum], i) => out.push({ kind, len, sum, url: `${base}room-${t[kind].of || route}-${kind}-${i + 1}.bin?v=${sum.slice(0, 12)}` }));
    return out;
  };
  const open = () => caches.open(cache);
  const kept = async (c) => new Set((await c.keys()).map((r) => r.url));
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  /** The piece as it lies in the cache, or null when it is missing or not what it should be (then it is thrown out). */
  async function piece(c, p) {
    const r = await c.match(p.url); if (!r) return null;
    let b = null; try { b = await r.arrayBuffer(); if (b.byteLength !== p.len || hex(await subtle.digest('SHA-256', b)) !== p.sum) b = null; } catch (e) { b = null; }
    if (!b) await c.delete(p.url);
    return b;
  }
  let job = null, halt = false, cut = null;
  const ask = (url) => new Request(url, { cache: 'no-store', signal: cut.signal });
  async function fetchAll(route, say) {
    const all = list(route); if (!all.length || !caches) return { ok: false, why: 'files' };
    let c; try { c = await open(); } catch (e) { return { ok: false, why: e && e.name === 'QuotaExceededError' ? 'space' : 'store' }; }
    const said = o.notice ? base + o.notice : '', have = await kept(c), use = new Set(all.map((p) => p.url)).add(said), total = all.reduce((n, p) => n + p.len, 0), todo = all.filter((p) => !have.has(p.url)), other = todo.length > 0;      // other: something new comes, so its page with the licences may be another one too
    for (const url of have) if (!use.has(url)) await c.delete(url);             // an older model, the other route
    let done = total - todo.reduce((n, p) => n + p.len, 0), why = '';
    const tell = () => { if (say && !halt) say({ done, total }); }; tell();
    const bring = async (p) => {
      for (let t = 0; t < TRIES && !why && !halt; t++) {
        if (WAITS[t]) await wait(WAITS[t]);
        try { await c.add(ask(p.url)); } catch (e) {
          if (halt) return; if (e && e.name === 'QuotaExceededError') { why = 'space'; return; }
          if (t === TRIES - 1) why = why || 'net'; continue;
        }
        if (await piece(c, p)) { done += p.len; tell(); return; }
        if (t === TRIES - 1) why = why || (p.kind === 'run' ? 'stale' : 'files');      // straight from the server, and still another one: the game has a new version, and this page is the old one
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (todo.length && !why && !halt) await bring(todo.shift()); }));
    if (why === 'space') { const h = await kept(c); if (!all.every((p) => p.kind === 'run' || h.has(p.url))) await caches.delete(cache); }      // what did fit is of no use on a phone that has no room
    if (!halt && !why && said && (other || !have.has(said))) await c.add(ask(said)).catch(() => {});
    return halt ? { ok: false, why: 'stopped' } : why ? { ok: false, why } : { ok: true, why: '' };
  }
  return {
    /** Is it on this phone? A new version of the game brings a new (small) worker: that alone is no reason to ask the player again. all: the worker too. */
    async has(route, all) {
      const l = list(route).filter((p) => all || p.kind !== 'run'); if (!l.length || !caches) return false;
      try { if (!(await caches.has(cache))) return false; const have = await kept(await open()); return l.every((p) => have.has(p.url)); } catch (e) { return false; }
    },
    /** Bytes: over the wire, and on the phone afterwards. */
    size(route) { const n = list(route).reduce((s, p) => s + p.len, 0); return { wire: n, disk: n }; },
    /** What is still to come of it, in bytes: with another network, nearly all of it; the runtime may be the same. */
    async left(route) { const l = list(route); try { if (!caches || !(await caches.has(cache))) return this.size(route).wire; const have = await kept(await open()); return l.reduce((n, p) => n + (have.has(p.url) ? 0 : p.len), 0); } catch (e) { return this.size(route).wire; } },
    /** Which files these are (the small worker does not count, as in has()): a yes to them is no yes to others. */
    key(route) { let a = 0; for (const p of list(route)) if (p.kind !== 'run') for (const c of p.sum) a = (Math.imul(a, 31) + c.charCodeAt(0)) >>> 0; return route + a.toString(36); },
    /** Bring what is missing. onProgress({ done, total }) in bytes. -> { ok, why: '' | 'net' | 'space' | 'store' | 'files' | 'stale' | 'stopped' }. Never throws. Right after stop(): it waits for that and goes on. */
    get(route, onProgress) {
      if (job && halt) return job.then(() => this.get(route, onProgress));
      if (!job) { halt = false; cut = new AbortController(); job = fetchAll(route, onProgress).catch(() => ({ ok: false, why: 'net' })).then((r) => { job = null; return r; }); }
      return job;
    },
    /** No more pieces, and those under way are cut off. */
    stop() { halt = true; if (cut) cut.abort(); },
    /** Pieces of an older network, or of the other route, that this one has no use for: they go. Nothing is loaded. */
    async tidy(route) { try { if (job || !caches || !(await caches.has(cache))) return; const c = await open(), use = new Set(list(route).map((p) => p.url)); for (const url of await kept(c)) if (!use.has(url)) await c.delete(url); } catch (e) { /* they stay: no harm */ } },
    async forget() { this.stop(); if (job) await job; try { if (caches) await caches.delete(cache); } catch (e) { /* nothing to forget */ } },
    /** One whole file, checked and unpacked. Throws an Error with why = 'files' when a piece is missing or damaged (it is thrown out: get() brings it again). */
    async take(route, kind) {
      const c = await open(), parts = []; let bad = false;
      for (const p of list(route)) if (p.kind === kind) { const b = await piece(c, p); if (b) parts.push(b); else bad = true; }
      if (bad || !parts.length) throw Object.assign(new Error('files'), { why: 'files' });
      return new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    },
  };
}
