// Real cover: its files (the network, the runtime, the worker), kept on the phone. They lie beside the game in pieces of about
// 2 MB (build.cjs cuts them, already packed with gzip), so progress can be shown, a broken line costs one piece and a damaged piece
// is brought again by itself. They have a cache of their own: no part of installing the game, and a new version of the game leaves it
// alone (app/sw.js cleans up only what starts with "prism-"). A piece is known by its content: the same model is never loaded twice.
//   table = { gpu: { run, ort, net }, cpu: { ... } }, each { len: unpacked bytes, parts: [[bytes, sha-256], ...] }   (made by build.cjs)
// Used by the page (get, has, size, forget) and by the worker (take). Nothing is loaded before get() is called.

export const CACHE = 'prismroom-1';
const AT_ONCE = 3, TRIES = 4, WAITS = [0, 600, 1800, 4500];                 // pieces at a time; tries a piece; ms before each

/** o: { table, caches, subtle: crypto.subtle, base: address of the game's folder, wait(ms) } */
export function makeFiles(o) {
  const { table, caches, subtle, base = '' } = o, wait = o.wait || ((ms) => new Promise((r) => setTimeout(r, ms)));
  const list = (route) => {
    const t = table && table[route], out = []; if (!t) return out;
    for (const kind of ['run', 'ort', 'net']) t[kind].parts.forEach(([len, sum], i) => out.push({ kind, len, sum, url: `${base}room-${route}-${kind}-${i + 1}.bin?v=${sum.slice(0, 12)}` }));
    return out;
  };
  const open = () => caches.open(CACHE);
  const kept = async (c) => new Set((await c.keys()).map((r) => r.url));
  const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
  /** The piece as it lies in the cache, or null when it is missing or not what it should be (then it is thrown out). */
  async function piece(c, p) {
    const r = await c.match(p.url); if (!r) return null;
    let b = null; try { b = await r.arrayBuffer(); if (b.byteLength !== p.len || hex(await subtle.digest('SHA-256', b)) !== p.sum) b = null; } catch (e) { b = null; }
    if (!b) await c.delete(p.url);
    return b;
  }
  let job = null, halt = false;
  async function fetchAll(route, say) {
    const all = list(route); if (!all.length || !caches) return { ok: false, why: 'files' };
    let c; try { c = await open(); } catch (e) { return { ok: false, why: 'space' }; }
    const have = await kept(c), use = new Set(all.map((p) => p.url)), total = all.reduce((n, p) => n + p.len, 0), todo = all.filter((p) => !have.has(p.url));
    for (const url of have) if (!use.has(url)) await c.delete(url);             // an older model, the other route
    let done = total - todo.reduce((n, p) => n + p.len, 0), why = '';
    const tell = () => { if (say && !halt) say({ done, total }); }; tell();
    const bring = async (p) => {
      for (let t = 0; t < TRIES && !why && !halt; t++) {
        if (WAITS[t]) await wait(WAITS[t]);
        try { await c.add(t ? new Request(p.url, { cache: 'reload' }) : p.url); } catch (e) {
          if (e && e.name === 'QuotaExceededError') { why = 'space'; return; }
          if (t === TRIES - 1) why = why || 'net'; continue;
        }
        if (await piece(c, p)) { done += p.len; tell(); return; }
        if (t === TRIES - 1) why = why || 'files';
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, async () => { while (todo.length && !why && !halt) await bring(todo.shift()); }));
    return halt ? { ok: false, why: 'stopped' } : why ? { ok: false, why } : { ok: true, why: '' };
  }
  return {
    /** Is it on this phone? A new version of the game brings a new (small) worker: that alone is no reason to ask the player again. all: the worker too. */
    async has(route, all) {
      const l = list(route).filter((p) => all || p.kind !== 'run'); if (!l.length || !caches) return false;
      try { if (!(await caches.has(CACHE))) return false; const have = await kept(await open()); return l.every((p) => have.has(p.url)); } catch (e) { return false; }
    },
    /** Bytes: over the wire, and on the phone afterwards. */
    size(route) { const n = list(route).reduce((s, p) => s + p.len, 0); return { wire: n, disk: n }; },
    /** Bring what is missing. onProgress({ done, total }) in bytes. -> { ok, why: '' | 'net' | 'space' | 'files' | 'stopped' }. Never throws. */
    get(route, onProgress) {
      if (!job) { halt = false; job = fetchAll(route, onProgress).catch(() => ({ ok: false, why: 'net' })).then((r) => { job = null; return r; }); }
      return job;
    },
    stop() { halt = true; },
    async forget() { halt = true; if (job) await job; try { if (caches) await caches.delete(CACHE); } catch (e) { /* nothing to forget */ } },
    /** One whole file, checked and unpacked. Throws an Error with why = 'files' when a piece is missing or damaged (it is thrown out: get() brings it again). */
    async take(route, kind) {
      const c = await open(), parts = []; let bad = false;
      for (const p of list(route)) if (p.kind === kind) { const b = await piece(c, p); if (b) parts.push(b); else bad = true; }
      if (bad || !parts.length) throw Object.assign(new Error('files'), { why: 'files' });
      return new Response(new Blob(parts).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
    },
  };
}
