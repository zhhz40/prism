// Prism Tag service worker. build.cjs fills in the version and the list of files. Online the newest page always wins; the
// stored copy is only for a dead or very slow network. Kept: the game's own files and the few libraries it names. Nothing
// else is ever answered or stored: no camera picture, nothing of another player, no other site.
// The files of real cover and of the finder of people (room-*.bin, 22 MB and more; the finder's 10 MB in "prismfind-1", the 3.4 MB of the points of the body in "prismpose-1") are none of this worker's business: src/room/files.js keeps them in a cache of
// its own, "prismroom-1", once the player asked for them, and there also the page with their licences, which opens from there when there is no network (the finder's first: a phone that has it gets every new version of it at its next match). Only caches that start with "prism-" are cleaned up here, so they outlive a new version.
const VERSION = '99e974a5235d', FILES = JSON.parse('["./","./icon-192.png","./icon-512.png","./icon-mask-512.png","./apple-touch-icon.png","./manifest.webmanifest","./audio-pack.js","./sfx-pack.js","./stage-pack.js","./trooper-pack.js","./pics-pack.js"]'), LIBS = JSON.parse('["https://cdnjs.cloudflare.com","https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"]');
// Heavy files, by name: a short sum of what is in them. Fetched when the game first wants one and kept from then on, also
// across versions, until its own sum changes. FIRST: those every player needs at once.
const LATER = JSON.parse('{"gun-brute.js":"cf39ec206a","gun-buzz.js":"df38fd52d6","gun-cadence.js":"dd125caafa","gun-cyclone.js":"012d743127","gun-edge.js":"34a92cb996","gun-flash.js":"9a05ebda68","gun-forge.js":"df4dd11a8b","gun-hands.js":"0b9036b76d","gun-hush.js":"be9c54d407","gun-longshot.js":"3db0407f4f","gun-meridian.js":"0d863acbe5","gun-monsoon.js":"886af05d21","gun-nade.js":"d62a6ca329","gun-pulse.js":"435610ef29","gun-scatter.js":"f547db6ee5","gun-skylark.js":"e90e7d614f","gun-spark.js":"266265ff0a","gun-torrent.js":"f20de70114","gun-trident.js":"4f0c7d7b8f","gun-volt.js":"79ed4c6098","gun-wasp.js":"4a41659811","range-pack.js":"0add2acb75"}'), FIRST = JSON.parse('["gun-hands.js","gun-nade.js","gun-pulse.js","gun-scatter.js","gun-edge.js"]');
const OWN = 'prism-' + VERSION, KEEP = 'prism-libs-1', HEAVY = 'prism-packs', SLOW = 3000;
const HOME = new URL('./', self.registration.scope).href;

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const c = await caches.open(OWN);
    await c.addAll(FILES.map((f) => new Request(f, { cache: 'no-cache' })));
    const k = await caches.open(KEEP);
    await Promise.all(LIBS.map(async (u) => { try { if (!(await k.match(u))) await k.add(new Request(u, { mode: 'cors', credentials: 'omit' })); } catch (x) { /* fetched when it is needed */ } }));
    for (const n of FIRST) { try { await heavy(n); } catch (x) { /* fetched when it is needed */ } }
    await self.skipWaiting();
  })());
});
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const n of await caches.keys()) if (n.startsWith('prism-') && n !== OWN && n !== KEEP && n !== HEAVY) await caches.delete(n);
    const c = await caches.open(HEAVY), now = new Set(Object.keys(LATER).map(sumOf));
    for (const q of await c.keys()) if (!now.has(q.url)) await c.delete(q);
    await self.clients.claim();
  })());
});

/** The network first; the stored copy when it fails or takes too long (the answer is still stored for next time). */
async function fresh(e, url) {
  const c = await caches.open(OWN);
  const net = fetch(url, { cache: 'no-cache', credentials: 'same-origin' }).then(async (r) => { if (r.ok && r.type === 'basic') await c.put(url, r.clone()); return r; });
  e.waitUntil(net.catch(() => {}));
  const kept = await c.match(url);
  if (!kept) return net;
  const late = new Promise((done) => setTimeout(done, SLOW));
  try { const r = await Promise.race([net, late]); return r && r.ok ? r : kept; } catch (x) { return kept; }
}
const sumOf = (name) => HOME + name + '?sum=' + LATER[name];
/** A heavy file: the stored copy if it is the right one, else the network, once. */
async function heavy(name) {
  const c = await caches.open(HEAVY), key = sumOf(name), kept = await c.match(key);
  if (kept) return kept;
  const r = await fetch(HOME + name, { cache: 'no-cache', credentials: 'same-origin' });
  if (r.ok && r.type === 'basic') { try { await c.put(key, r.clone()); } catch (x) { /* the phone is full: it plays all the same */ } }
  return r;
}
/** A library with its version in its address never changes: the stored copy first. */
async function fixed(e) {
  const k = await caches.open(KEEP), kept = await k.match(e.request.url);
  if (kept) return kept;
  const r = await fetch(e.request);
  if (r.ok && r.type !== 'opaque') { const copy = r.clone(); e.waitUntil(k.put(e.request.url, copy)); }
  return r;
}
const LIB = /^https:\/\/(cdnjs\.cloudflare\.com\/ajax\/libs\/|cdn\.jsdelivr\.net\/npm\/[^?]*@\d|fonts\.gstatic\.com\/|fonts\.googleapis\.com\/css2|storage\.googleapis\.com\/mediapipe-models\/)/;

self.addEventListener('fetch', (e) => {
  const q = e.request, u = new URL(q.url);
  if (q.method !== 'GET' || q.headers.has('range')) return;
  if (u.origin === self.location.origin) {
    if (!u.href.startsWith(HOME) || u.searchParams.has('test')) return;
    const name = u.pathname.slice(new URL(HOME).pathname.length);
    if (name === '' || name === 'index.html') { if (q.mode === 'navigate' || q.destination === 'document') e.respondWith(fresh(e, HOME)); }
    else if (LATER[name]) e.respondWith(heavy(name));
    else if (name === 'room-notice.txt') e.respondWith(fetch(q).catch(async () => (await caches.match(HOME + name, { cacheName: 'prismfind-1' })) || (await caches.match(HOME + name)) || Response.error()));
    else if (FILES.includes('./' + name)) e.respondWith(fresh(e, HOME + name));
  } else if (LIB.test(u.href)) e.respondWith(fixed(e));
});
