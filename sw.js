// Prism Tag service worker. build.cjs fills in the version and the list of files. Online the newest page always wins; the
// stored copy is only for a dead or very slow network. Kept: the game's own files and the few libraries it names. Nothing
// else is ever answered or stored: no camera picture, nothing of another player, no other site.
const VERSION = '53b1b4ccb7b4', FILES = JSON.parse('["./","./icon-192.png","./icon-512.png","./icon-mask-512.png","./apple-touch-icon.png","./manifest.webmanifest","./audio-pack.js","./sfx-pack.js","./stage-pack.js","./trooper-pack.js","./pics-pack.js"]'), LIBS = JSON.parse('["https://cdnjs.cloudflare.com","https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"]');
// Heavy files, by name: a short sum of what is in them. Fetched when the game first wants one and kept from then on, also
// across versions, until its own sum changes. FIRST: those every player needs at once.
const LATER = JSON.parse('{"gun-brute.js":"fe6aa26ec6","gun-buzz.js":"fa2e8c2bd5","gun-cadence.js":"47fbbc0002","gun-cyclone.js":"b5c937d97a","gun-edge.js":"0135d2b830","gun-forge.js":"0925e7e8a7","gun-hands.js":"4103207181","gun-hush.js":"e1c2c97c4d","gun-longshot.js":"090c7e6685","gun-monsoon.js":"27ade93a03","gun-pulse.js":"435610ef29","gun-scatter.js":"987ed22a0d","gun-skylark.js":"53ee832812","gun-spark.js":"eefc99c224","gun-torrent.js":"d2c9c41f46","gun-trident.js":"0a7f9de7ad","gun-volt.js":"bd82224bae","gun-wasp.js":"e19f06d49b","range-pack.js":"75519db0e9"}'), FIRST = JSON.parse('["gun-hands.js","gun-pulse.js","gun-scatter.js","gun-edge.js"]');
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
    else if (FILES.includes('./' + name)) e.respondWith(fresh(e, HOME + name));
  } else if (LIB.test(u.href)) e.respondWith(fixed(e));
});
