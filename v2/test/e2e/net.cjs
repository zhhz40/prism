// E2E for src/net/net.js in headless Chromium against demo/net.demo.js (the real Net, wired like main.js).
//   node test/e2e/net.cjs [--only online,lanes,errors,reconnect,local]
// Online play runs the real PeerJS library and real WebRTC data channels between separate browser contexts. Only the
// signalling broker (wss://0.peerjs.com) is played by this script, and the three CDN copies of PeerJS come from
// ./vendor. The browser is sealed (every request that is not loopback or answered here dies at a dead proxy), so
// nothing leaves the machine. Local play (?local=1) is two tabs of one context over BroadcastChannel.
const path = require('path'), fs = require('fs');
const { buildPage, ROOT } = require('../../build.cjs');
const { startServer } = require('../../tools/serve.cjs');
const { newPage, sleep, VENDOR } = require('../../tools/browser.cjs');
const { chromium } = require('playwright');
const launchSealed = () => chromium.launch({ args: ['--proxy-server=http://127.0.0.1:9'] });

const SRI = 'sha384-nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR';
const URLS = ['https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js', 'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js', 'https://cdnjs.cloudflare.com/ajax/libs/peerjs/1.5.4/peerjs.min.js'];
const CDN = /(unpkg\.com|cdn\.jsdelivr\.net\/npm|cdnjs\.cloudflare\.com\/ajax\/libs)\/peerjs/;
const PEER_FILE = path.join(VENDOR, 'peerjs.min.js');
const PREFIX = 'prismtag-v2-';
const GUEST = /^p[a-z0-9]{6}$/;
const TEXT = {
  code: 'Enter the 4-letter match code.',
  none: 'No match with that code.',
  unreachable: 'Could not connect to that match. Check the code, or try a different network.',
  server: 'Could not reach the match server. Check your internet and try again.',
  viewer: 'Online play is not available in this viewer. Open the game in a browser.',
  offline: 'You are offline. Connect to the internet and try again.',
  codes: 'Could not get a free match code. Try again.',
  reconnecting: 'Reconnecting to the host.',
  lost: 'Lost the connection to the host.',
  hostbye: 'The host ended the match.',
};

const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const results = [], pages = [];
let group = '';
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
function check(name, cond, detail) {
  results.push({ group, name, ok: !!cond });
  if (!cond) console.log(`  FAIL [${group}] ${name}${detail !== undefined ? '  -> ' + JSON.stringify(detail) : ''}`);
}

/** The PeerServer protocol as PeerJS 1.5.4 speaks it: OPEN, ID-TAKEN, relay by dst, EXPIRE for nobody home. */
function makeBroker() {
  const B = { clients: new Map(), log: [], down: false, mute: false };
  B.attach = (ctx) => ctx.routeWebSocket(/0\.peerjs\.com/, (ws) => {
    const id = new URL(ws.url()).searchParams.get('id');
    if (B.down) { B.log.push('refused ' + id); ws.close(); return; }
    if (B.clients.has(id)) { B.log.push('taken ' + id); ws.send(JSON.stringify({ type: 'ID-TAKEN', payload: { msg: 'ID is taken' } })); ws.close(); return; }
    B.clients.set(id, ws); B.log.push('open ' + id);
    ws.send(JSON.stringify({ type: 'OPEN' }));
    ws.onMessage((raw) => {
      let m; try { m = JSON.parse(raw); } catch (e) { return; }
      if (m.type === 'HEARTBEAT' || B.mute) return;
      const dst = B.clients.get(m.dst);
      if (dst) dst.send(JSON.stringify({ type: m.type, src: id, dst: m.dst, payload: m.payload }));
      else if (m.type === 'OFFER') setTimeout(() => { try { ws.send(JSON.stringify({ type: 'EXPIRE', src: m.dst, dst: id })); } catch (e) { /* socket gone */ } }, 300);
    });
    ws.onClose(() => { if (B.clients.get(id) === ws) { B.clients.delete(id); B.log.push('close ' + id); } });
  });
  B.kick = (id) => { const ws = B.clients.get(id); if (ws) { B.clients.delete(id); B.log.push('kick ' + id); ws.close(); } };
  B.count = (line) => B.log.filter((l) => l === line).length;
  return B;
}

/** One lab page in its own browser context. opts: {query, csp, noRtc, cdn: 'vendor'|'none'|'tampered', wrapPeer, expectLogs}.
 *  broker = null leaves the page's WebSocket alone (the routed one is a stand-in that a page policy cannot block). */
async function open(browser, srv, broker, opts = {}) {
  const { query = '', csp = null, noRtc = false, cdn = 'vendor', wrapPeer = false } = opts;
  const { ctx, page, errors, logs } = await newPage(browser, { w: 844, h: 390, touch: false });
  const rig = { ctx, page, errors, logs, scripts: [], cdn, crashed: false, expectLogs: !!opts.expectLogs, name: opts.name || 'page' + pages.length };
  pages.push(rig);
  if (broker) await broker.attach(ctx);
  await ctx.route(CDN, (r) => {
    const url = r.request().url(), n = URLS.indexOf(url);
    rig.scripts.push(url);
    if (rig.cdn === 'none') return r.abort();
    if (rig.cdn === 'tampered' && n < 2) return r.fulfill({ body: 'window.__tampered = 1; window.Peer = function () {};', contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' } });
    return r.fulfill({ path: PEER_FILE, contentType: 'application/javascript', headers: { 'access-control-allow-origin': '*' } });
  });
  if (noRtc) await ctx.addInitScript(() => { delete window.RTCPeerConnection; delete window.webkitRTCPeerConnection; });
  const url = `${srv.url}/.tmp/net.html?test=1&${query}`;
  if (csp) await page.route(/\.tmp\/net\.html/, (r) => r.fulfill({ body: fs.readFileSync(path.join(ROOT, '.tmp', 'net.html')), contentType: 'text/html; charset=utf-8', headers: { 'content-security-policy': csp } }));
  await page.goto(url);
  await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
  if (wrapPeer) {                       // the library is already there, in a wrapper that lets the test cut wires
    await page.addScriptTag({ path: PEER_FILE });
    await page.evaluate(() => { const P = window.Peer; window.__peers = []; window.Peer = class extends P { constructor(...a) { super(...a); window.__peers.push(this); } }; });
  }
  return rig;
}
const call = (rig, fn, ...a) => rig.page.evaluate(async ([fn, a]) => {
  try { return { ok: true, v: await window.__lab[fn](...a) }; } catch (e) { return { ok: false, error: String(e && e.message) }; }
}, [fn, a]);
const state = (rig, kind, name = 'main') => rig.page.evaluate(([name, kind]) => window.__lab.state(name, kind), [name, kind]);
const hello = (rig, name = 'main') => rig.page.evaluate((name) => window.__lab.labs.get(name).hello, name);
/** Poll the page's lab until test(state) holds; returns the state (or the last one seen after the timeout). */
async function waitState(rig, test, ms = 5000, name = 'main') {
  const t0 = Date.now(); let s = await state(rig, undefined, name);
  while (!test(s) && Date.now() - t0 < ms) { await sleep(25); s = await state(rig, undefined, name); }
  return s;
}
const of = (s, kind) => s.log.filter((x) => x[0] === kind).map((x) => x[1]);
const timed = async (p) => { const t0 = Date.now(); const r = await p; r.ms = Date.now() - t0; return r; };

async function online(browser, srv) {
  group = 'online';
  const broker = makeBroker();
  const H = await open(browser, srv, broker, { name: 'host' }), A = await open(browser, srv, broker, { name: 'ann' }), B = await open(browser, srv, broker, { name: 'bob' });
  check('PeerJS is not on the page before it is needed', await H.page.evaluate(() => typeof window.Peer === 'undefined' && !document.querySelector('script[src*="peerjs"]')));
  const hosted = await timed(call(H, 'host'));
  const code = hosted.v;
  check('host() resolves with a 4-letter code', hosted.ok && /^[A-HJ-NP-Z]{4}$/.test(code), hosted);
  const tag = await H.page.evaluate(() => { const s = document.querySelector('script[src*="peerjs"]'); return s ? [s.src, s.integrity, s.crossOrigin] : null; });
  check('PeerJS was fetched lazily from the v1 URL with the v1 hash', same(tag, [URLS[0], SRI, 'anonymous']) && same(H.scripts, [URLS[0]]), { tag, scripts: H.scripts });
  check('the host registered with the broker as NET_PREFIX + code', broker.clients.has(PREFIX + code), [...broker.clients.keys()]);
  let hs = await state(H);
  check('host state', same([hs.role, hs.id, hs.code, hs.status], ['host', 'host', code, 'open']) && same(of(hs, 'status'), [['connecting'], ['open']]), hs);

  const [ja, jb] = await Promise.all([timed(call(A, 'join', code.toLowerCase())), timed(call(B, 'join', code))]);
  check('two guests join', ja.ok && jb.ok, { ja, jb });
  const as = await state(A), bs = await state(B);
  check('guest state', [as, bs].every((s) => s.role === 'guest' && GUEST.test(s.id) && s.code === code && s.status === 'open' && same(of(s, 'status'), [['connecting'], ['open']])) && as.id !== bs.id, { as, bs });
  check('guests registered as NET_PREFIX + code + "-" + id', broker.clients.has(`${PREFIX}${code}-${as.id}`) && broker.clients.has(`${PREFIX}${code}-${bs.id}`), [...broker.clients.keys()]);
  hs = await waitState(H, (s) => of(s, 'host').length >= 3 && of(s, 'peer').length >= 2);
  const peers = of(hs, 'peer').map((p) => p.join(' ')).sort();
  check('the host hears onPeer(id, "open") for both', same(peers, [as.id + ' open', bs.id + ' open'].sort()), of(hs, 'peer'));
  const hellos = of(hs, 'host').filter((m) => m[1].t === 'hello');
  const want = [['host', await hello(H)], [as.id, await hello(A)], [bs.id, await hello(B)]];
  check('join() sent each hello, tagged with the sender id', hellos.length === 3 && want.every((w) => hellos.some((x) => same(x, w))), hellos);

  await call(A, 'send', { t: 'fire', n: 1, yaw: 12.5, pitch: -3.2 });
  await call(B, 'send', { t: 'team', team: 1 });
  hs = await waitState(H, (s) => of(s, 'host').length >= 5);
  const tail = of(hs, 'host').slice(3);
  check('guest -> host messages arrive with the right sender', tail.some((m) => same(m, [as.id, { t: 'fire', n: 1, yaw: 12.5, pitch: -3.2 }])) && tail.some((m) => same(m, [bs.id, { t: 'team', team: 1 }])), tail);

  await call(H, 'to', as.id, { t: 'welcome', id: as.id });
  await call(H, 'toAll', { t: 'lobby', players: 3 });
  await call(H, 'to', 'host', { t: 'welcome', id: 'host' });
  const a2 = await waitState(A, (s) => of(s, 'client').length >= 2), b2 = await waitState(B, (s) => of(s, 'client').length >= 1);
  hs = await waitState(H, (s) => of(s, 'client').length >= 2);
  check('to(id) reaches one guest, toAll everyone, to("host") only the host itself',
    same(of(a2, 'client'), [{ t: 'welcome', id: as.id }, { t: 'lobby', players: 3 }]) && same(of(b2, 'client'), [{ t: 'lobby', players: 3 }]) && same(of(hs, 'client'), [{ t: 'lobby', players: 3 }, { t: 'welcome', id: 'host' }]),
    { a: of(a2, 'client'), b: of(b2, 'client'), h: of(hs, 'client') });

  await H.page.evaluate(() => window.__lab.toAll({ t: 'end', pad: 'x'.repeat(100000), tail: 'ok' }));
  const a3 = await waitState(A, (s) => of(s, 'client').length >= 3);
  const big = of(a3, 'client')[2];
  check('a 100 KB message survives PeerJS chunking', !!big && big.t === 'end' && big.pad.length === 100000 && big.tail === 'ok', big && { t: big.t, len: big.pad && big.pad.length });
  await A.page.evaluate(() => { window.__lab.send({ t: 'use', pad: 'y'.repeat(70000) }); window.__lab.send({ t: 'reload', after: true }); });
  hs = await waitState(H, (s) => of(s, 'host').some((m) => m[1].after === true));
  check('an oversized frame from a guest is dropped, the next one still arrives', of(hs, 'host').some((m) => m[1].after === true) && !of(hs, 'host').some((m) => m[1].t === 'use'), of(hs, 'host').map((m) => m[1].t));

  await sleep(6500);                                           // nobody says anything: only pings keep the session alive
  const idle = await state(A);
  check('6.5 s without game traffic: still open, ping measured', idle.status === 'open' && same(of(idle, 'status'), [['connecting'], ['open']]) && Number.isInteger(idle.ping) && idle.ping >= 0 && idle.ping < 250, { status: idle.status, ping: idle.ping, log: of(idle, 'status') });
  check('no hello spam while idle', of(await state(H), 'host').filter((m) => m[1].t === 'hello').length === 3);

  let t0 = Date.now();
  await call(A, 'close');
  hs = await waitState(H, (s) => of(s, 'peer').some((p) => same(p, [as.id, 'close'])));
  check('a guest that leaves is reported with onPeer(id, "close") at once', of(hs, 'peer').some((p) => same(p, [as.id, 'close'])) && Date.now() - t0 < 1500, { ms: Date.now() - t0, peers: of(hs, 'peer') });
  check('the guest that left is closed', same(of(await state(A), 'status'), [['connecting'], ['open'], ['closed']]));

  t0 = Date.now();
  await B.page.close();                                        // the tab is simply closed
  hs = await waitState(H, (s) => of(s, 'peer').some((p) => same(p, [bs.id, 'close'])), 40000);
  check('a guest whose tab closes is reported too', of(hs, 'peer').some((p) => same(p, [bs.id, 'close'])), of(hs, 'peer'));
  console.log(`  closed tab noticed by the host after ${Date.now() - t0} ms`);

  const C = await open(browser, srv, broker, { name: 'cat' });
  const jc = await call(C, 'join', code);
  hs = await waitState(H, (s) => of(s, 'peer').length >= 5);
  check('a late guest can still join', jc.ok && of(hs, 'peer').length === 5, { jc, peers: of(hs, 'peer') });
  await call(H, 'close');
  const cs = await waitState(C, (s) => s.status === 'hostbye');
  check('when the host leaves, guests report hostbye and are out', cs.status === 'hostbye' && cs.role === null && same(of(cs, 'status').slice(-1), [['hostbye', TEXT.hostbye]]) && !of(cs, 'client').some((m) => m.t === 'hostbye'), cs);
  await sleep(600);
  check('the host peer left the broker', !broker.clients.has(PREFIX + code), [...broker.clients.keys()]);
  check('a code whose host is gone gives "No match"', same(await call(C, 'join', code), { ok: false, error: TEXT.none }));
}

/** The two lanes on real data channels (SPEC 6.1.1): the fast one opens at both ends beside PeerJS's own, carries the
 *  snapshots and the poses, and when it is closed, was never there or the other end is an older version, nobody misses anything. */
async function lanes(browser, srv) {
  group = 'lanes';
  const broker = makeBroker();
  const H = await open(browser, srv, broker, { name: 'host', wrapPeer: true }), A = await open(browser, srv, broker, { name: 'ann', wrapPeer: true });
  const B = await open(browser, srv, broker, { name: 'bob', wrapPeer: true }), C = await open(browser, srv, broker, { name: 'cat', wrapPeer: true });
  await B.page.evaluate(() => { RTCPeerConnection.prototype.createDataChannel = ((was) => function (label, o) { if (label === 'fast') throw new TypeError('not here'); return was.call(this, label, o); })(RTCPeerConnection.prototype.createDataChannel); });      // a browser that cannot
  await C.page.evaluate(() => {                                    // an older version of the game: '#f1' means nothing to it
    const old = window.Peer; window.Peer = class extends old { connect(...a) { const c = super.connect(...a), send = c.send.bind(c), on = c.on.bind(c); c.send = (d, x) => { if (d !== '#f1') send(d, x); }; c.on = (k, fn) => on(k, k === 'data' ? (d) => { if (d !== '#f1') fn(d); } : fn); return c; } };
  });
  const code = (await call(H, 'host')).v, joined = [];
  for (const rig of [A, B, C]) joined.push(await call(rig, 'join', code));
  check('all three join', joined.every((j) => j.ok), joined);
  const [a, b, c] = [(await state(A)).id, (await state(B)).id, (await state(C)).id];
  /** The host sends n snapshots of eight people, one every 1/15 s, and an event with every fifth; the guests answer with poses and shots. */
  const play = async (from, n) => {
    const run = (rig, fn) => rig.page.evaluate(fn, [from, n, [a, b, c]]);
    // was the fast lane heard at any time? noted while the messages flow: 0.8 s after the last one it counts as shut
    await Promise.all([run(H, async ([from, n, ids]) => {
      const net = window.__lab.net(), heard = window.__heard = window.__heard || {};
      for (let k = from; k < from + n; k++) {
        const players = []; for (let i = 0; i < 8; i++) players.push({ id: 'p' + i, name: 'Player ' + i, team: 0, bot: 0, skin: 'stock', beam: 'stock', mk: 1, w: 'pulse', x: Math.round(100 * Math.sin(k / 9 + i) * 8) / 100 + 0, z: i + k / 100, yaw: (k * 3 + i * 45) % 360, pitch: 0, ads: false, hp: 100, alive: true, guard: false, shield: 0, over: false, energy: 3, k: 0, d: 0, a: 0, score: k, streak: 0, lives: 0, away: false, acc: 4, at: 1000 + k * 67 });
        const ev = k % 5 === 0; net.toAll({ t: 'snap', at: 1000 + k * 67, left: 200, players, ents: { turrets: [], drops: [], zone: null, wave: null }, score: { 1: 0, 2: 0 } }, ev);
        if (ev) net.toAll({ t: 'ev', e: [{ k: 'say', line: 'n' + k, to: null }] });
        await new Promise((r) => setTimeout(r, 1000 / 15)); for (const id of ids) heard[id] = heard[id] || net.line(id).fast;
      }
    }), ...[A, B, C].map((rig) => run(rig, async ([from, n]) => {
      const net = window.__lab.net(), heard = window.__heard = window.__heard || {};
      for (let k = from; k < from + n; k++) { net.send({ t: 'in', x: k / 10, z: 0, yaw: 0, pitch: 0, w: 'pulse', ads: false, fix: true, acc: 0, seen: null }); if (k % 7 === 0) net.send({ t: 'fire', w: 'pulse', yaw: k, pitch: 0, hits: [] }); await new Promise((r) => setTimeout(r, 1000 / 15)); heard[net.id] = heard[net.id] || net.line().fast; }
    }))]);
    await sleep(400);
  };
  const line = (rig, id) => rig.page.evaluate((id) => { const net = window.__lab.net(); return { ...net.line(id), heard: window.__heard[id || net.id] }; }, id);
  /** Messages per data channel at this end, from the browser itself. */
  const counts = (rig) => rig.page.evaluate(async () => { const out = {}; for (const c of [].concat(...Object.values(window.__peers[0].connections))) (await c.peerConnection.getStats()).forEach((r) => { if (r.type === 'data-channel') { const o = out[r.label === 'fast' ? 'fast' : 'own'] = out[r.label === 'fast' ? 'fast' : 'own'] || { sent: 0, got: 0, bytes: 0 }; o.sent += r.messagesSent; o.got += r.messagesReceived; o.bytes += r.bytesReceived; } }); return out; });
  await play(1, 30);
  const [la, ha, lb, hb, lc, hc] = [await line(A), await line(H, a), await line(B), await line(H, b), await line(C), await line(H, c)];
  check('the fast lane is in use at both ends', la.on && la.heard && ha.on && ha.heard, { la, ha });
  check('a browser that cannot open it knows the lanes and stays on the sure one', lb.on && !lb.fast && !lb.heard && hb.on && !hb.fast && !hb.heard, { lb, hb });
  check('an older version of the game is spoken to as ever', !lc.on && !hc.on, { lc, hc });
  const made = await A.page.evaluate(() => { const c = [].concat(...Object.values(window.__peers[0].connections)).find((q) => q.open)._fast; return [c.readyState, c.ordered, c.maxRetransmits, c.negotiated, c.id]; });
  check('the channel: open, unordered, nothing sent twice, agreed on beforehand', same(made, ['open', false, 0, true, 10]), made);
  const before = await counts(A), t0 = Date.now();
  await play(31, 60);
  const after = await counts(A), snaps = (s) => of(s, 'client').filter((m) => m.t === 'snap').map((m) => m.players[0].score), says = (s) => of(s, 'client').filter((m) => m.t === 'ev').map((m) => +m.e[0].line.slice(1));
  const got = { secs: (Date.now() - t0) / 1000, fast: after.fast.got - before.fast.got, own: after.own.got - before.own.got, bytes: (after.fast.bytes + after.own.bytes - before.fast.bytes - before.own.bytes) / 60 };
  check('the snapshots come by the fast channel, only events and pings by the other', got.fast >= 55 && got.own < Math.min(60, 14 + 3 * got.secs), got);      // the pings go by the clock: more of them on a slow machine
  console.log(`  snapshots of eight over the real channel: ${got.bytes.toFixed(0)} bytes each, everything included`);
  check('a snapshot takes far less than the 2 KB it did', got.bytes < 700, got);
  const all = Array.from({ length: 90 }, (_, i) => i + 1), fives = all.filter((k) => k % 5 === 0);
  let [as, bs, cs, hs] = [await state(A), await state(B), await state(C), await state(H)];
  for (const [name, s] of [['fast', as], ['sure', bs], ['old', cs]]) {
    const k = snaps(s); check(`${name}: at least 88 of 90 snapshots, in order, and all events once`, k.length >= 88 && k.every((v, i) => !i || v > k[i - 1]) && same(says(s), fives), { n: k.length, says: says(s) });
    const m = of(s, 'client').filter((q) => q.t === 'snap').pop(); check(`${name}: a snapshot is the message the host sent`, !!m && m.players.length === 8 && m.players[7].name === 'Player 7' && m.at === 1000 + 67 * m.players[0].score && m.ents.zone === null && Object.keys(m.players[0]).length === 28, m);
  }
  for (const id of [a, b, c]) { const yaws = of(hs, 'host').filter((m) => m[0] === id && m[1].t === 'fire').map((m) => m[1].yaw), poses = of(hs, 'host').filter((m) => m[0] === id && m[1].t === 'in').length; check('every shot of a guest once, in order, and its poses', same(yaws, all.filter((k) => k % 7 === 0)) && poses >= 86, { id, yaws, poses }); }

  const mid = play(91, 45); await sleep(1000);                    // and now the fast channel is closed while it is in use
  await H.page.evaluate(() => { for (const c of [].concat(...Object.values(window.__peers[0].connections))) if (c._fast) c._fast.close(); });
  await mid; as = await state(A); hs = await state(H);
  const k = snaps(as).filter((v) => v > 90);
  check('closed in the middle: hardly a snapshot is missing, no event is', k.length >= 41 && k.every((v, i) => !i || v > k[i - 1]) && same(says(as), Array.from({ length: 27 }, (_, i) => (i + 1) * 5)), { n: k.length, says: says(as) });
  check('no reconnecting, nobody thrown out', same(of(as, 'status'), [['connecting'], ['open']]) && !(await line(A)).fast && of(hs, 'peer').every((p) => p[1] === 'open'), of(as, 'status'));
}

async function errors(browser, srv) {
  group = 'errors';
  const broker = makeBroker();
  const H = await open(browser, srv, broker, { name: 'host' }), G = await open(browser, srv, broker, { name: 'guest' });
  const code = (await call(H, 'host')).v;

  let r = await timed(call(G, 'join', code === 'QQQQ' ? 'RRRR' : 'QQQQ'));
  check('unknown code: "No match with that code."', !r.ok && r.error === TEXT.none && r.ms < 4000, r);
  let gs = await state(G);
  check('a failed join ends closed with the reason and no role', gs.status === 'closed' && gs.role === null && same(of(gs, 'status'), [['connecting'], ['closed', TEXT.none]]), gs);
  r = await call(G, 'join', 'AB1');
  check('bad code format', !r.ok && r.error === TEXT.code, r);

  await call(H, 'make', 'second', [code, 'WXYZ']);
  r = await call(H, 'host', 'second');
  check('a taken code is retried with a new one', r.ok && r.v === 'WXYZ' && broker.count('taken ' + PREFIX + code) === 1 && broker.clients.has(PREFIX + 'WXYZ'), { r, log: broker.log });
  await call(H, 'make', 'third', [code, 'WXYZ', code, 'WXYZ', code]);
  r = await call(H, 'host', 'third');
  check('five taken codes in a row: a readable failure', !r.ok && r.error === TEXT.codes, r);
  r = await call(G, 'join', 'WXYZ');
  check('the retried lobby can be joined', r.ok, r);
  await call(G, 'close');

  broker.down = true;
  r = await timed(call(G, 'join', code));
  check('broker unreachable while joining', !r.ok && r.error === TEXT.server && r.ms < 4000, r);
  const X = await open(browser, srv, broker, { name: 'x' });
  r = await timed(call(X, 'host'));
  check('broker unreachable while hosting', !r.ok && r.error === TEXT.server && r.ms < 4000, r);
  broker.down = false;
  r = await call(X, 'host');
  check('hosting works on the next try', r.ok && /^[A-HJ-NP-Z]{4}$/.test(r.v), r);
  await call(X, 'close');

  const N = await open(browser, srv, broker, { name: 'nortc', noRtc: true });
  r = await timed(call(N, 'host'));
  check('no WebRTC: the viewer message, at once, without fetching anything', !r.ok && r.error === TEXT.viewer && r.ms < 1000 && N.scripts.length === 0, { r, scripts: N.scripts });
  r = await call(N, 'join', code);
  check('no WebRTC: joining says the same', !r.ok && r.error === TEXT.viewer, r);
  r = await call(N, 'solo');
  check('practice still works there', r.ok && (await state(N)).status === 'open', r);

  const S = await open(browser, srv, broker, { name: 'blocked', cdn: 'none', expectLogs: true });
  r = await timed(call(S, 'host'));
  check('PeerJS cannot load from any CDN: the match server is out of reach (no word of a viewer: this is a browser)', !r.ok && r.error === TEXT.server && same(S.scripts, URLS) && r.ms < 4000, { r, scripts: S.scripts });
  await S.ctx.setOffline(true);
  r = await call(S, 'join', code);
  check('and when the device is offline it says so', !r.ok && r.error === TEXT.offline, r);
  await S.ctx.setOffline(false);
  S.cdn = 'vendor';
  r = await call(S, 'join', code);
  check('the next tap tries the download again', r.ok, r);
  await call(S, 'close');

  const T = await open(browser, srv, broker, { name: 'tampered', cdn: 'tampered', expectLogs: true });
  r = await call(T, 'join', code);
  const tampered = await T.page.evaluate(() => [window.__tampered === undefined, typeof window.Peer, document.querySelectorAll('script[src*="peerjs"]').length]);
  check('copies that fail the hash are not run; the next CDN is used', r.ok && same(T.scripts, URLS) && same(tampered, [true, 'function', 1]), { r, scripts: T.scripts, tampered });
  await call(T, 'close');

  // Real sockets from here on (no stand-in broker): in the sealed browser they cannot reach anything.
  const R = await open(browser, srv, null, { name: 'refused', expectLogs: true });
  r = await timed(call(R, 'host'));
  check('a real socket that cannot reach the broker: "Could not reach the match server"', !r.ok && r.error === TEXT.server && r.ms < 4000, r);
  const C1 = await open(browser, srv, null, { name: 'csp-connect', csp: "connect-src 'self'", expectLogs: true });
  r = await timed(call(C1, 'host'));
  check('strict page policy blocking the broker: the viewer message, without waiting for a timeout', !r.ok && r.error === TEXT.viewer && r.ms < 2000, r);
  check('the policy really was what stopped it', C1.logs.some((l) => /Content Security Policy/i.test(l) && /peerjs\.com/.test(l)), C1.logs);
  r = await timed(call(C1, 'join', code));
  check('same when joining, and it does not even try a second time', !r.ok && r.error === TEXT.viewer && r.ms < 500 && C1.logs.filter((l) => /Content Security Policy/i.test(l)).length === 1, { r, logs: C1.logs });
  r = await call(C1, 'solo');
  check('practice is unaffected there', r.ok && (await state(C1)).status === 'open', r);
  const C2 = await open(browser, srv, null, { name: 'csp-script', csp: "script-src 'self' 'unsafe-inline'", expectLogs: true });
  r = await timed(call(C2, 'host'));
  check('strict page policy blocking the CDNs: the viewer message', !r.ok && r.error === TEXT.viewer && r.ms < 2000 && C2.scripts.length === 0, { r, scripts: C2.scripts });

  broker.mute = true;                                          // the broker takes the offer and the host never answers
  r = await timed(call(G, 'join', code));
  check('host unreachable: readable failure after the 15 s limit', !r.ok && r.error === TEXT.unreachable && r.ms > 14000 && r.ms < 17000, r);
  broker.mute = false;
  r = await call(G, 'join', code);
  check('and the same guest gets in once the host answers', r.ok, r);

  // a phone that is locked while it joins loses its line to the broker; the join carries on by itself
  const L = await open(browser, srv, broker, { name: 'locked' });
  broker.mute = true; const joining = timed(call(L, 'join', code)); await sleep(1500);
  const mine = [...broker.clients.keys()].filter((k) => k.startsWith(PREFIX + code + '-')).pop();
  broker.down = true; broker.kick(mine); await sleep(1500); broker.down = false; broker.mute = false;          // two seconds without any network
  r = await joining;
  check('the line drops while joining: it dials again by itself and gets in', r.ok && broker.count('open ' + mine) >= 2, { r, log: broker.log.slice(-8) });
}

async function reconnect(browser, srv) {
  group = 'reconnect';
  const broker = makeBroker();
  const H = await open(browser, srv, broker, { name: 'host', wrapPeer: true }), A = await open(browser, srv, broker, { name: 'ann', wrapPeer: true });
  const code = (await call(H, 'host')).v;
  check('a library that is already on the page is used as it is', H.scripts.length === 0 && !!code, H.scripts);
  await call(A, 'join', code);
  const aid = (await state(A)).id;
  await waitState(H, (s) => of(s, 'peer').length >= 1);
  const cut = (rig) => rig.page.evaluate(() => { const all = [].concat(...Object.values(window.__peers[0].connections)).filter((c) => c.open); all.forEach((c) => c.close()); return all.length; });

  let n = await cut(H);                                        // the wire dies at the host's end
  let as = await waitState(A, (s) => of(s, 'status').length >= 4 && s.status === 'open', 12000);
  let hs = await waitState(H, (s) => of(s, 'peer').length >= 3 && of(s, 'host').filter((m) => m[0] === aid && m[1].t === 'hello').length >= 2, 12000);
  check('wire cut at the host: the guest goes reconnecting, dials again and is back', n === 1 && same(of(as, 'status'), [['connecting'], ['open'], ['reconnecting', TEXT.reconnecting], ['open']]), of(as, 'status'));
  check('the host sees close, then open, then a fresh hello', same(of(hs, 'peer'), [[aid, 'open'], [aid, 'close'], [aid, 'open']]) && of(hs, 'host').filter((m) => m[0] === aid && m[1].t === 'hello').length === 2, { peer: of(hs, 'peer'), host: of(hs, 'host') });
  check('the guest kept its id', (await state(A)).id === aid);

  n = await cut(A);                                            // and now at the guest's end
  as = await waitState(A, (s) => of(s, 'status').length >= 6 && s.status === 'open', 12000);
  hs = await waitState(H, (s) => of(s, 'peer').length >= 5, 12000);
  check('wire cut at the guest: back again', n === 1 && same(of(as, 'status').slice(-2), [['reconnecting', TEXT.reconnecting], ['open']]) && same(of(hs, 'peer').slice(-2), [[aid, 'close'], [aid, 'open']]), { status: of(as, 'status'), peer: of(hs, 'peer') });
  await call(H, 'to', aid, { t: 'ev', after: 'cuts' });
  await call(A, 'send', { t: 'reload', after: 'cuts' });
  as = await waitState(A, (s) => of(s, 'client').some((m) => m.after === 'cuts'));
  hs = await waitState(H, (s) => of(s, 'host').some((m) => m[1].after === 'cuts'));
  check('messages flow both ways on the new wire', of(as, 'client').some((m) => m.after === 'cuts') && of(hs, 'host').some((m) => m[0] === aid && m[1].after === 'cuts'));

  broker.kick(PREFIX + code);                                  // the host loses the broker, not its guests
  const t0 = Date.now();
  while (!(broker.count('open ' + PREFIX + code) >= 2) && Date.now() - t0 < 8000) await sleep(50);
  check('host dropped by the broker registers again under the same code', broker.count('open ' + PREFIX + code) === 2 && broker.clients.has(PREFIX + code), broker.log.slice(-6));
  const D = await open(browser, srv, broker, { name: 'dan' });
  const jd = await call(D, 'join', code);
  check('new guests can join after that', jd.ok, jd);
  await call(H, 'toAll', { t: 'lobby', after: 'kick' });
  as = await waitState(A, (s) => of(s, 'client').some((m) => m.after === 'kick'));
  check('and the old guest never noticed', of(as, 'client').some((m) => m.after === 'kick') && of(as, 'status').length === 6, of(as, 'status'));
  const did = (await state(D)).id;
  await call(D, 'close');
  hs = await waitState(H, (s) => of(s, 'peer').some((p) => same(p, [did, 'close'])));       // or his "close" is counted as the other guest's below
  check('the guest that left after the kick is reported, and only that one', same(of(hs, 'peer').slice(-2), [[did, 'open'], [did, 'close']]), of(hs, 'peer'));

  const peersBefore = of(await state(H), 'peer').length, statusBefore = of(await state(A), 'status').length;
  const frozen = H.page.evaluate(() => window.__lab.freeze(6500));   // the host tab stalls for 6.5 s
  as = await waitState(A, (s) => s.status === 'reconnecting', 9000);
  check('host stalls: the guest shows reconnecting after about 4 s', as.status === 'reconnecting', of(as, 'status'));
  await frozen;
  as = await waitState(A, (s) => s.status === 'open', 9000);
  await sleep(1500);
  as = await state(A); hs = await state(H);
  check('host is back: the guest is open again', as.status === 'open' && same(of(as, 'status').slice(statusBefore), [['reconnecting', TEXT.reconnecting], ['open']]), of(as, 'status').slice(statusBefore));
  check('the host never reported that guest as gone', of(hs, 'peer').length === peersBefore, of(hs, 'peer').slice(peersBefore));
  await call(H, 'to', aid, { t: 'ev', after: 'stall' });
  as = await waitState(A, (s) => of(s, 'client').some((m) => m.after === 'stall'));
  check('and still delivers to it', of(as, 'client').some((m) => m.after === 'stall'));

  const cdp = await H.ctx.newCDPSession(H.page);               // the host device dies: no goodbye
  H.crashed = true;
  cdp.send('Page.crash').catch(() => {});
  await sleep(300);
  const end = await A.page.evaluate(async () => {
    const lab = window.__lab, net = lab.net(); lab.auto = false;
    const seen = []; let now = performance.now() / 1000 + 1;
    net.update(now);
    for (let i = 0; i < 80 && net.role; i++) { now += 0.5; net.update(now); if (seen[seen.length - 1] !== net.status) seen.push(net.status); await new Promise((r) => setTimeout(r, 10)); }
    return { seen, role: net.role, id: net.id, code: net.code, last: lab.state('main', 'status').log.slice(-1)[0] };
  });
  check('host dies without a word: reconnecting, then lost after 30 s of silence', same(end.seen.slice(-2), ['reconnecting', 'lost']) && end.role === null && same(end.last, ['lost', TEXT.lost]), end);
}

async function local(browser, srv) {
  group = 'local';
  const broker = makeBroker();
  const H = await open(browser, srv, broker, { name: 'host', query: 'local=1' });
  const tab = async (name) => {
    const page = await H.ctx.newPage(), rig = { ctx: H.ctx, page, errors: [], logs: [], scripts: H.scripts, name };
    page.on('pageerror', (e) => rig.errors.push(String(e && e.message || e)));
    page.on('console', (m) => { if (m.type() === 'error') rig.logs.push(m.text()); });
    pages.push(rig);
    await page.goto(`${srv.url}/.tmp/net.html?test=1&local=1`);
    await page.waitForFunction(() => window.__ready === true, null, { timeout: 30000 });
    return rig;
  };
  const A = await tab('ann'), B = await tab('bob');
  const code = (await call(H, 'host')).v;
  check('?local=1: hosting needs no PeerJS and no broker', /^[A-HJ-NP-Z]{4}$/.test(code) && H.scripts.length === 0 && broker.log.length === 0 && await H.page.evaluate(() => typeof window.Peer === 'undefined'), { code, scripts: H.scripts, log: broker.log });
  const ja = await call(A, 'join', code), jb = await call(B, 'join', code);
  const as = await state(A), bs = await state(B);
  let hs = await waitState(H, (s) => of(s, 'peer').length >= 2 && of(s, 'host').length >= 3);
  check('two tabs join over BroadcastChannel', ja.ok && jb.ok && same(of(hs, 'peer'), [[as.id, 'open'], [bs.id, 'open']]) && of(hs, 'host').filter((m) => m[1].t === 'hello').length === 3, { ja, jb, hs });
  await call(A, 'send', { t: 'fire', n: 3 });
  await call(H, 'toAll', { t: 'lobby', players: 3 });
  await call(H, 'to', bs.id, { t: 'welcome', id: bs.id });
  hs = await waitState(H, (s) => of(s, 'host').some((m) => m[1].t === 'fire'));
  const a2 = await waitState(A, (s) => of(s, 'client').length >= 1), b2 = await waitState(B, (s) => of(s, 'client').length >= 2);
  check('messages are addressed like online', of(hs, 'host').some((m) => same(m, [as.id, { t: 'fire', n: 3 }])) && same(of(a2, 'client'), [{ t: 'lobby', players: 3 }]) && same(of(b2, 'client'), [{ t: 'lobby', players: 3 }, { t: 'welcome', id: bs.id }]), { a: of(a2, 'client'), b: of(b2, 'client') });

  const C = await tab('cat');
  let r = await timed(call(C, 'join', code === 'QQQQ' ? 'RRRR' : 'QQQQ'));
  check('no host on that code: fails after about 3 s', !r.ok && r.error === TEXT.none && r.ms > 2500 && r.ms < 5000, r);
  await call(C, 'make', 'rival', [code, 'LMNP']);
  r = await call(C, 'host', 'rival');
  check('a second host on the same machine gets another code', r.ok && r.v === 'LMNP', r);
  await call(C, 'close', 'rival');

  await sleep(6500);
  const idle = await state(A);
  check('6.5 s idle: still open (pings)', idle.status === 'open' && same(of(idle, 'status'), [['connecting'], ['open']]), of(idle, 'status'));

  await A.page.close();
  hs = await waitState(H, (s) => of(s, 'peer').some((p) => same(p, [as.id, 'close'])), 4000);
  check('closing a guest tab tells the host (pagehide bye)', of(hs, 'peer').some((p) => same(p, [as.id, 'close'])), of(hs, 'peer'));
  await H.page.close();
  const bEnd = await waitState(B, (s) => s.status === 'hostbye', 4000);
  check('closing the host tab ends the match for the guests', bEnd.status === 'hostbye' && same(of(bEnd, 'status').slice(-1), [['hostbye', TEXT.hostbye]]), of(bEnd, 'status'));
}

(async () => {
  await buildPage('demo/net.demo.js', path.join(ROOT, '.tmp', 'net.html'));
  const srv = await startServer(0), browser = await launchSealed();
  const groups = { online, lanes, errors, reconnect, local };
  try {
    for (const [name, run] of Object.entries(groups)) {
      if (only && !only.includes(name)) continue;
      const t0 = Date.now();
      try { await run(browser, srv); } catch (e) { group = name; check('ran to the end', false, String(e && e.stack || e)); }
      console.log(`${name}: ${results.filter((r) => r.group === name && r.ok).length}/${results.filter((r) => r.group === name).length} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
    }
    group = 'pages';
    for (const p of pages) {
      check(`no uncaught errors on ${p.name}`, p.errors.length === 0, p.errors);
      if (!p.expectLogs && !p.crashed) check(`no console errors on ${p.name}`, p.logs.length === 0, p.logs.slice(0, 5));
    }
  } finally { await browser.close(); await srv.close(); }
  const failed = results.filter((r) => !r.ok);
  console.log(JSON.stringify({ checks: results.length, passed: results.length - failed.length, failed: failed.map((f) => `[${f.group}] ${f.name}`) }, null, 1));
  process.exit(failed.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
