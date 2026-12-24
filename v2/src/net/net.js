// Prism Tag v2 — transport + session (SPEC 6.1 and 7). Port of v1 Net / hostMatch / joinMatch / beat.
// The host relays for everyone. Three paths carry the same frames:
//   loopback  the host's (or the solo player's) own client, through a FIFO queue that is never re-entrant
//   local     BroadcastChannel NET_PREFIX + code when the page URL has ?local (tests, several tabs on one machine)
//   online    PeerJS data channels (WebRTC); the library is fetched on first use with the same pinned hash as v1
// A frame is a string: the JSON text of a game message, or '#...' for transport control (join, bye, ping).
// Every message is copied through JSON on every path, so a solo player sees exactly what a remote guest would.
import { NET_PREFIX, RULES } from '../core/const.js';

const PEER_SRI = 'sha384-nlUQ8ZqCbvStErob+biJNzSgltf6urV3VGqhfIfzhmg9RXmpeRm76ELw0pYnKlTR';
const PEER_URLS = [
  'https://unpkg.com/peerjs@1.5.4/dist/peerjs.min.js',                  // v1
  'https://cdn.jsdelivr.net/npm/peerjs@1.5.4/dist/peerjs.min.js',       // the same file (same hash) elsewhere,
  'https://cdnjs.cloudflare.com/ajax/libs/peerjs/1.5.4/peerjs.min.js',  // for when the first CDN is down or blocked
];

const MSG = {
  code: 'Enter the 4-letter match code.',
  none: 'No match with that code.',
  unreachable: 'Could not connect to that match. Check the code, or try a different network.',
  server: 'Could not reach the match server. Check your internet and try again.',
  viewer: 'Online play is not available in this viewer. Open the game in a browser.',
  offline: 'You are offline. Connect to the internet and try again.',
  codes: 'Could not get a free match code. Try again.',
  cancelled: 'Cancelled.',
  reconnecting: 'Reconnecting to the host.',
  lost: 'Lost the connection to the host.',
  hostbye: 'The host ended the match.',
};

const CODE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ';   // v1: no I or O, they read as 1 and 0
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';
const GUEST_ID = /^p[a-z0-9]{6}$/;                 // never collides with 'host', bots 'b1', turrets 't1', drops 'd1'
const HOSTBYE = '{"t":"hostbye"}';
const MAX_CONNS = RULES.maxPlayers * 2;            // transport cap; the host rules enforce the real player limit
const MAX_FRAME = 65536;                           // nothing a guest sends comes close to this
const MAX_CONTROL = 16;                            // '#p123456'
const SOFT_BACKLOG = 49152;                        // bytes still unsent after which droppable frames (snap, in) are skipped
const TO_HOST = 0, TO_CLIENT = 1;

// Guest watchdog in seconds (v1 beat): silence -> hello again, long silence -> lost, own sleep forgiven.
const SILENCE = 4, HELLO_EVERY = 1.5, LOST_AFTER = 30, SLEEP_GAP = 3, PING_EVERY = 2, REDIAL_EVERY = 3;
// Milliseconds.
const OPEN_TIMEOUT = 15000, LOCAL_JOIN_TIMEOUT = 3000, LOCAL_JOIN_RETRY = 400, LOCAL_PROBE = 120;
const SCRIPT_SLOW = 5000, SCRIPT_DEADLINE = 25000, STALE_DIAL = 10000, LINGER = 250, OLD_WIRE = 2000;
const REJOIN = 700, LINE = ['network', 'server-error', 'socket-error', 'socket-closed', 'unavailable-id'];   // a dropped line, or our own old line still registered
const HOST_TRIES = 5, DRAIN_MAX = 5000;

const defer = typeof queueMicrotask === 'function' ? queueMicrotask : (fn) => Promise.resolve().then(fn);
const pickFrom = (chars, n) => { let s = ''; for (let i = 0; i < n; i++) s += chars[Math.floor(Math.random() * chars.length) % chars.length]; return s; };
const makeId = () => 'p' + pickFrom(ID_CHARS, 6);
const shut = (c) => { try { c.close(); } catch (e) { /* already closed */ } };
/** Like setTimeout, but it counts only the time this page is awake: a phone that is locked or shows another app while it
 *  joins must not come back to "could not connect". Returns the function that stops it. */
export function patience(ms, fn) {
  const beat = Math.max(20, Math.min(500, ms / 5));
  let left = ms, last = Date.now();
  const iv = setInterval(() => {
    const t = Date.now(); left -= Math.min(Math.max(0, t - last), beat * 2.5); last = t;       // a longer gap was sleep (a background tab beats once a second)
    if (left <= 0) { clearInterval(iv); fn(); }
  }, beat);
  return () => clearInterval(iv);
}
const taken = () => Object.assign(new Error(MSG.codes), { taken: true });
function parse(frame) {
  try { const m = JSON.parse(frame); return m && typeof m === 'object' ? m : null; } catch (e) { return null; }
}
/** 'ab cd' -> 'ABCD'; anything that is not four letters -> ''. */
function cleanCode(code) {
  const c = String(code == null ? '' : code).toUpperCase().replace(/[^A-Z]/g, '');
  return c.length === 4 ? c : '';
}

// ---------- PeerJS, fetched on first use ----------
let peerLoading = null, cspBlocked = false, cspWatched = false;
const cspWaiters = new Set();

const unavailable = () => new Error(typeof navigator !== 'undefined' && navigator.onLine === false ? MSG.offline : MSG.viewer);
/** A page policy that refuses the match server: the socket dies without the close event PeerJS waits for, so the
 *  attempt would hang until the timeout. The violation report is the only signal; a policy never loosens later. */
function watchCsp() {
  if (cspWatched) return;
  cspWatched = true;
  document.addEventListener('securitypolicyviolation', (e) => {
    if (!/peerjs\.com/i.test(String(e.blockedURI || ''))) return;
    cspBlocked = true;
    for (const tell of [...cspWaiters]) tell();
  });
}
/** Try the CDNs in order. A failed one hands over at once; a slow one keeps going while the next one races it. */
function fetchPeer() {
  return new Promise((resolve, reject) => {
    let next = 0, live = 0, over = false, slow = null;
    const finish = (ok) => {
      if (over) return;
      over = true; clearTimeout(slow); if (enough) enough();
      if (ok) resolve(window.Peer); else reject(unavailable());
    };
    const start = () => {
      if (over || next >= PEER_URLS.length) return;
      const s = document.createElement('script');
      const failed = () => { live--; s.remove(); if (next < PEER_URLS.length) start(); else if (!live) finish(false); };
      s.src = PEER_URLS[next++]; s.integrity = PEER_SRI; s.crossOrigin = 'anonymous'; s.async = true;
      s.onload = () => { if (window.Peer) finish(true); else failed(); };
      s.onerror = failed;
      live++; document.head.appendChild(s);
      clearTimeout(slow); slow = setTimeout(start, SCRIPT_SLOW);
    };
    const enough = patience(SCRIPT_DEADLINE, () => finish(false));
    start();
  });
}
function loadPeer() {
  if (typeof window === 'undefined' || typeof document === 'undefined' || typeof window.RTCPeerConnection !== 'function') return Promise.reject(unavailable());
  watchCsp();
  if (cspBlocked) return Promise.reject(new Error(MSG.viewer));
  if (window.Peer) return Promise.resolve(window.Peer);
  if (!peerLoading) {
    peerLoading = fetchPeer();
    peerLoading.catch(() => { peerLoading = null; });   // let the next tap try again
  }
  return peerLoading;
}
function friendly(e) {
  const type = e && e.type;
  if (type === 'browser-incompatible' || cspBlocked) return new Error(MSG.viewer);
  if (type === 'peer-unavailable') return new Error(MSG.none);
  return new Error(MSG.server);
}

// ---------- local transport: BroadcastChannel, envelope {from, to, d} as v1 ----------
/** Is somebody already hosting this code on this machine? */
function localTaken(code) {
  return new Promise((resolve) => {
    const bc = new BroadcastChannel(NET_PREFIX + code), me = 'probe-' + pickFrom(ID_CHARS, 8);
    const done = (yes) => { clearTimeout(timer); bc.onmessage = null; bc.close(); resolve(yes); };
    const timer = setTimeout(() => done(false), LOCAL_PROBE);
    bc.onmessage = (e) => { const m = e.data; if (m && m.from === 'host' && m.to === me && m.d === '#taken') done(true); };
    bc.postMessage({ from: me, to: 'host', d: '#probe' });
  });
}
function localHost(code, hooks) {
  const bc = new BroadcastChannel(NET_PREFIX + code), ids = new Set();
  const post = (to, d) => { try { bc.postMessage({ from: 'host', to, d }); } catch (e) { /* channel closed */ } };
  bc.onmessage = (e) => {
    const m = e.data;
    if (!m || m.to !== 'host' || typeof m.from !== 'string' || typeof m.d !== 'string') return;
    if (m.d === '#probe') { post(m.from, '#taken'); return; }
    if (m.d === '#join') {
      const fresh = !ids.has(m.from);
      if (fresh && (!GUEST_ID.test(m.from) || ids.size >= MAX_CONNS)) return;
      ids.add(m.from); post(m.from, '#ok');
      if (fresh) hooks.up(m.from);
      return;
    }
    if (ids.has(m.from)) hooks.frame(m.from, m.d);
  };
  return {
    open: () => Promise.resolve(),
    send(to, frame) { if (to == null) ids.forEach((id) => post(id, frame)); else if (ids.has(to)) post(to, frame); },
    drop(id) { if (ids.delete(id)) hooks.down(id); },
    maintain() {},
    close(bye) { if (bye) ids.forEach((id) => post(id, bye)); ids.clear(); bc.onmessage = null; bc.close(); },
  };
}
function localGuest(code, id, hooks) {
  const bc = new BroadcastChannel(NET_PREFIX + code);
  let joined = false, pending = null, retry = null, timer = null;
  const post = (d) => { try { bc.postMessage({ from: id, to: 'host', d }); } catch (e) { /* channel closed */ } };
  const settle = (err) => {
    if (!pending) return;
    const p = pending; pending = null; clearInterval(retry); if (timer) timer();
    if (err) { bc.onmessage = null; bc.close(); p.reject(err); } else p.resolve();
  };
  bc.onmessage = (e) => {
    const m = e.data;
    if (!m || m.from !== 'host' || m.to !== id || typeof m.d !== 'string') return;
    if (m.d === '#ok') { const again = joined; joined = true; if (pending) settle(null); else if (again) hooks.up(); return; }
    if (joined) hooks.frame(m.d);
  };
  return {
    open: () => new Promise((resolve, reject) => {
      pending = { resolve, reject };
      timer = patience(LOCAL_JOIN_TIMEOUT, () => settle(new Error(MSG.none)));   // nobody answers: no such match here
      retry = setInterval(() => post('#join'), LOCAL_JOIN_RETRY);
      post('#join');
    }),
    send(frame) { if (joined) post(frame); },
    redial() { post('#join'); },
    isUp: () => joined,
    close(bye) {
      if (pending) { settle(new Error(MSG.cancelled)); return; }
      if (bye && joined) post(bye);
      joined = false; bc.onmessage = null; bc.close();
    },
  };
}

// ---------- online transport: PeerJS ----------
function peerSend(c, frame, soft) {
  if (!c || !c.open) return;
  if (soft && c.dataChannel && c.dataChannel.bufferedAmount > SOFT_BACKLOG) return;   // congested: this one can be skipped
  try { c.send(frame); } catch (e) { /* closing */ }
}
function destroyLater(peer) {
  if (peer) setTimeout(() => { try { peer.destroy(); } catch (e) { /* gone */ } }, LINGER);   // let the last frame leave
}
function peerHost(Peer, code, hooks) {
  const conns = new Map(), prefix = NET_PREFIX + code + '-';
  let peer = null, opened = false, dead = false, pending = null, timer = null, lastTry = 0;
  const blocked = () => settle(new Error(MSG.viewer));
  function settle(err) {
    if (!pending) return;
    const p = pending; pending = null; if (timer) timer(); cspWaiters.delete(blocked);
    if (err) { dead = true; destroyLater(peer); peer = null; p.reject(err); } else p.resolve();
  }
  /** The broker link dropped: guests already connected are fine, new ones cannot find us. Retry, but not in a tight loop. */
  function rejoinBroker() {
    if (dead || !opened || !peer || peer.destroyed || !peer.disconnected || Date.now() - lastTry < REDIAL_EVERY * 1000) return;
    lastTry = Date.now();
    try { peer.reconnect(); } catch (e) { /* destroyed meanwhile */ }
  }
  function accept(c) {
    const id = String(c.peer || '').startsWith(prefix) ? c.peer.slice(prefix.length) : '';
    if (dead || !GUEST_ID.test(id) || (conns.size >= MAX_CONNS && !conns.has(id))) { shut(c); return; }
    const gone = () => { if (conns.get(id) === c) { conns.delete(id); hooks.down(id); } };
    c.on('open', () => {
      if (dead) { shut(c); return; }
      const old = conns.get(id);
      conns.set(id, c);
      if (old) shut(old); else hooks.up(id);   // a guest that dialled again keeps its id; only the wire is new
    });
    c.on('data', (d) => { if (conns.get(id) === c && typeof d === 'string') hooks.frame(id, d); });
    c.on('close', gone);
    c.on('error', () => { shut(c); gone(); });
  }
  return {
    open: () => new Promise((resolve, reject) => {
      pending = { resolve, reject };
      timer = patience(OPEN_TIMEOUT, () => settle(new Error(MSG.server)));
      cspWaiters.add(blocked);
      try { peer = new Peer(NET_PREFIX + code); } catch (e) { settle(new Error(MSG.viewer)); return; }
      peer.on('open', () => { opened = true; settle(null); });
      peer.on('error', (e) => { if (!opened) settle(e && e.type === 'unavailable-id' ? taken() : friendly(e)); });
      peer.on('connection', accept);
      peer.on('disconnected', rejoinBroker);
    }),
    send(to, frame, soft) { if (to == null) conns.forEach((c) => peerSend(c, frame, soft)); else peerSend(conns.get(to), frame, soft); },
    drop(id) { const c = conns.get(id); if (c) { conns.delete(id); shut(c); hooks.down(id); } },
    maintain: rejoinBroker,
    close(bye) {
      if (dead) return;
      if (bye) conns.forEach((c) => peerSend(c, bye, false));
      dead = true; conns.clear();
      if (pending) settle(new Error(MSG.cancelled)); else { destroyLater(peer); peer = null; }
    },
  };
}
function peerGuest(Peer, code, id, hooks) {
  const hostId = NET_PREFIX + code;
  let peer = null, conn = null, dial = null, dialAt = 0, brokerSeen = false, rtcTrouble = false, dead = false, pending = null, timer = null, wasIn = false, again = 1;
  const blocked = () => settle(new Error(MSG.viewer));
  function settle(err) {
    if (!pending) return;
    const p = pending; pending = null; if (timer) timer(); cspWaiters.delete(blocked);
    if (err) { dead = true; destroyLater(peer); peer = null; p.reject(err); } else p.resolve();
  }
  function wire(c) {
    const gone = () => {
      if (c === dial) { dial = null; if (pending) { if (again-- > 0) startDial(); else settle(new Error(MSG.unreachable)); } return; }
      if (c === conn) { conn = null; hooks.down(); }
    };
    c.on('open', () => {
      if (dead || c !== dial) { shut(c); return; }
      const old = conn;
      dial = null; conn = c;
      if (old) setTimeout(() => shut(old), OLD_WIRE);   // the host swaps wires when its end opens; cutting ours first would look like a drop
      if (pending) settle(null); else hooks.up();
    });
    c.on('data', (d) => { if (c === conn && typeof d === 'string') hooks.frame(d); });
    c.on('close', gone);
    c.on('error', () => { shut(c); gone(); });
  }
  function startDial() {
    if (dead || !peer || peer.destroyed) return;
    if (peer.disconnected) { try { peer.reconnect(); } catch (e) { /* destroyed meanwhile */ } return; }   // 'open' dials
    if (!peer.open) return;
    if (dial) { const stale = dial; dial = null; shut(stale); }
    let c = null;
    try { c = peer.connect(hostId, { reliable: true }); } catch (e) { rtcTrouble = true; }
    if (c) { dial = c; dialAt = Date.now(); wire(c); }
  }
  return {
    open: () => new Promise((resolve, reject) => {
      pending = { resolve, reject };
      timer = patience(OPEN_TIMEOUT, () => settle(new Error(rtcTrouble ? MSG.viewer : brokerSeen ? MSG.unreachable : MSG.server)));
      cspWaiters.add(blocked);
      try { peer = new Peer(hostId + '-' + id); } catch (e) { settle(new Error(MSG.viewer)); return; }
      peer.on('open', () => { brokerSeen = wasIn = true; if (!conn && !dial) startDial(); });
      // The line to the broker dropped while we were still joining (a locked phone, a change of network): dial again until
      // the wait is over. Once we are in, the watchdog's redial does this.
      peer.on('disconnected', () => {
        if (dead || !pending) return;
        const stale = dial; dial = null; brokerSeen = false; if (stale) shut(stale);
        setTimeout(() => { if (pending && !dial) startDial(); }, REJOIN);
      });
      peer.on('error', (e) => {
        const type = e && e.type;
        if (pending && wasIn && LINE.includes(type)) return;           // 'disconnected' follows and dials again
        if (type === 'webrtc') { rtcTrouble = true; return; }          // one bad candidate is not the end; the timeout decides
        if (pending) { settle(type === 'unavailable-id' ? taken() : friendly(e)); return; }
        if (type === 'peer-unavailable' && dial) { const d = dial; dial = null; shut(d); }   // host not registered right now; keep trying
      });
    }),
    send(frame, soft) { peerSend(conn, frame, soft); },
    redial() { if (!dial || Date.now() - dialAt > STALE_DIAL) startDial(); },
    isUp: () => !!(conn && conn.open),
    close(bye) {
      if (dead) return;
      if (bye) peerSend(conn, bye, false);
      dead = true;
      if (pending) settle(new Error(MSG.cancelled)); else { destroyLater(peer); peer = null; }
    },
  };
}

// ---------- session ----------
/** Build an independent Net. The game uses the one exported below; tests make several and may pass {newCode}. */
export function createNet(opts = {}) {
  const newCode = typeof opts.newCode === 'function' ? opts.newCode : () => pickFrom(CODE_LETTERS, 4);
  let ctx = null, useLocal = false, hooked = false;
  let gen = 0;               // session generation: close() bumps it and every late callback of an older session bails out
  let link = null;           // transport for host / guest; null for solo
  let opening = null;        // transport still connecting (so close() can cancel it)
  let byeSent = false;       // the guests already heard {t:'hostbye'} from the host rules
  const queue = [];          // loopback FIFO, flat pairs: direction, frame
  let draining = false, scheduled = false;
  const watch = { last: null, seen: 0, heard: false, hello: -1e9, ping: -1e9, dial: -1e9 };
  let pingSeq = 0, pingAt = 0, ping = 0;

  const net = {
    role: null, id: null, code: null, status: 'idle',
    onHost: null, onClient: null, onPeer: null, onStatus: null, hello: null,

    init(c) {
      ctx = c || null;
      useLocal = !!(ctx && ctx.query && ctx.query.has('local'));
      if (hooked || typeof window === 'undefined' || !window.addEventListener) return;
      hooked = true;
      window.addEventListener('pagehide', sayBye);
    },

    async solo() {
      net.close();
      gen++;
      net.role = 'solo'; net.id = 'host'; net.code = 'SOLO';
      setStatus('open');
    },

    async host() {
      net.close();
      const my = begin();
      try {
        const made = await openHost(my);
        link = made.link; net.role = 'host'; net.id = 'host'; net.code = made.code;
        byeSent = false;
        setStatus('open');
        return made.code;
      } catch (err) { if (my === gen) failed(err); throw err; }
    },

    async join(code) {
      net.close();
      const c = cleanCode(code);
      if (!c) throw new Error(MSG.code);
      const my = begin();
      try {
        const made = await openGuest(c, my);
        link = made.link; net.role = 'guest'; net.id = made.id; net.code = c;
        Object.assign(watch, { last: null, seen: 0, heard: false, hello: -1e9, ping: -1e9, dial: -1e9 });
        setStatus('open');
        if (my !== gen) throw new Error(MSG.cancelled);
        sendHello(); sendPing();
      } catch (err) { if (my === gen) failed(err); throw err; }
    },

    close() {
      if (!net.role && net.status !== 'connecting') return;
      const l = link || opening, bye = net.role === 'host' ? (byeSent ? null : HOSTBYE) : net.role === 'guest' ? '#bye' : null;
      reset();
      if (l) l.close(bye);
      setStatus('closed');
    },

    /** me -> host */
    send(msg) {
      if (!msg || typeof msg !== 'object' || !net.role) return;
      if (net.role === 'guest') link.send(JSON.stringify(msg), msg.t === 'in');
      else push(TO_HOST, JSON.stringify(msg));
    },
    /** host -> everyone, my own client included */
    toAll(msg) {
      if (!msg || typeof msg !== 'object' || (net.role !== 'host' && net.role !== 'solo')) return;
      const frame = JSON.stringify(msg);
      if (msg.t === 'hostbye') byeSent = true; else push(TO_CLIENT, frame);   // my own client needs no goodbye from me
      if (link) link.send(null, frame, msg.t === 'snap');
    },
    /** host -> one player */
    to(id, msg) {
      if (!msg || typeof msg !== 'object' || (net.role !== 'host' && net.role !== 'solo')) return;
      if (id === net.id) { if (msg.t !== 'hostbye') push(TO_CLIENT, JSON.stringify(msg)); } else if (link) link.send(id, JSON.stringify(msg), msg.t === 'snap');
    },

    update(now) {
      if (queue.length) drain();
      if (net.role === 'guest') beat(now);
      else if (net.role === 'host') link.maintain();
    },

    /** Deliver every queued loopback message now, in order (also the ones the handlers queue while this runs). */
    flush() { drain(); },
  };

  function setStatus(status, detail = '') {
    if (net.status === status) return;
    net.status = status;
    if (typeof net.onStatus === 'function') net.onStatus(status, detail);
  }
  function setPing(ms) {
    ping = ms;
    if (ctx && ctx.G && ctx.G.net) ctx.G.net.ping = Math.round(ms);
  }
  function begin() { const my = ++gen; setStatus('connecting'); return my; }
  function reset() {
    gen++; link = null; opening = null; queue.length = 0;
    net.role = null; net.id = null; net.code = null;
    setPing(0);
  }
  function failed(err) { reset(); setStatus('closed', err && err.message ? err.message : ''); }
  /** The session is over for a reason the player has to hear about. */
  function end(status, detail) {
    const l = link;
    reset();
    if (l) l.close(status === 'lost' ? '#bye' : null);
    setStatus(status, detail);
  }

  // ----- loopback -----
  function push(dir, frame) {
    queue.push(dir, frame);
    if (scheduled || draining) return;
    scheduled = true;
    defer(() => { scheduled = false; drain(); });
  }
  function drain() {
    if (draining) return;                    // a handler asked for a flush: the loop below is already on it
    draining = true;
    let firstError = null, n = 0;
    try {
      while (queue.length && n++ < DRAIN_MAX) {
        const dir = queue.shift(), msg = parse(queue.shift());
        try {
          if (!msg) continue;
          if (dir === TO_HOST) { if (net.onHost) net.onHost(net.id, msg); } else if (net.onClient) net.onClient(msg);
        } catch (err) { if (firstError) console.error('[net]', err); else firstError = err; }
      }
    } finally { draining = false; }
    if (queue.length && !scheduled) { scheduled = true; setTimeout(() => { scheduled = false; drain(); }, 0); }   // runaway ping-pong: yield
    if (firstError) throw firstError;
  }

  // ----- hosting -----
  function hostHooks(my) {
    return {
      up(id) { if (my !== gen) return; byeSent = false; if (net.onPeer) net.onPeer(id, 'open'); },
      down(id) { if (my === gen && net.onPeer) net.onPeer(id, 'close'); },
      frame(id, frame) {
        if (my !== gen || !link || frame.length > MAX_FRAME) return;
        if (frame[0] === '#') {
          if (frame.length > MAX_CONTROL) return;
          if (frame[1] === 'p') link.send(id, '#q' + frame.slice(2), false);   // ping -> pong
          else if (frame === '#bye') link.drop(id);
          return;
        }
        const msg = parse(frame);
        if (msg && net.onHost) net.onHost(id, msg);
      },
    };
  }
  async function openHost(my) {
    const Peer = useLocal ? null : await loadPeer();
    for (let tries = 0; tries < HOST_TRIES; tries++) {
      if (my !== gen) throw new Error(MSG.cancelled);
      const code = cleanCode(newCode());
      if (!code || (useLocal && await localTaken(code))) continue;
      if (my !== gen) throw new Error(MSG.cancelled);
      const l = useLocal ? localHost(code, hostHooks(my)) : peerHost(Peer, code, hostHooks(my));
      opening = l;
      try { await l.open(); } catch (err) { if (err && err.taken) continue; throw err; } finally { if (opening === l) opening = null; }
      if (my !== gen) { l.close(null); throw new Error(MSG.cancelled); }
      return { code, link: l };
    }
    throw new Error(MSG.codes);
  }

  // ----- joining -----
  function guestHooks(my) {
    return {
      /** The wire came back after a drop. */
      up() {
        if (my !== gen) return;
        watch.heard = true; watch.hello = watch.last === null ? -1e9 : watch.last;
        setStatus('open');
        if (my !== gen) return;
        sendHello(); sendPing();
      },
      down() {
        if (my !== gen) return;
        watch.dial = -1e9;                                   // dial again on the next beat
        if (net.status === 'open') setStatus('reconnecting', MSG.reconnecting);
      },
      frame(frame) {
        if (my !== gen) return;
        watch.heard = true;
        if (net.status === 'reconnecting') { setStatus('open'); if (my !== gen) return; }
        if (frame[0] === '#') { if (frame[1] === 'q') pong(frame); return; }
        const msg = parse(frame);
        if (!msg) return;
        if (msg.t === 'hostbye') { end('hostbye', MSG.hostbye); return; }
        if (net.onClient) net.onClient(msg);
      },
    };
  }
  async function openGuest(code, my) {
    const Peer = useLocal ? null : await loadPeer();
    for (let tries = 0; tries < HOST_TRIES; tries++) {
      if (my !== gen) throw new Error(MSG.cancelled);
      const id = makeId(), l = useLocal ? localGuest(code, id, guestHooks(my)) : peerGuest(Peer, code, id, guestHooks(my));
      opening = l;
      try { await l.open(); } catch (err) { if (err && err.taken) continue; throw err; } finally { if (opening === l) opening = null; }
      if (my !== gen) { l.close(null); throw new Error(MSG.cancelled); }
      return { id, link: l };
    }
    throw new Error(MSG.server);
  }
  function sendHello() {
    const m = typeof net.hello === 'function' ? net.hello() : null;
    if (m) net.send(m);
  }
  function sendPing() {
    pingSeq = (pingSeq + 1) % 1000000; pingAt = performance.now();
    link.send('#p' + pingSeq, false);
  }
  /** Round trip to the host in ms, smoothed, for G.net.ping. Only the newest ping counts. */
  function pong(frame) {
    if (+frame.slice(2) !== pingSeq) return;
    const rtt = performance.now() - pingAt;
    setPing(ping ? ping * 0.7 + rtt * 0.3 : rtt);
  }
  /** Guest watchdog, v1 beat(): runs on the caller's clock so a frozen tab does not count against the host. */
  function beat(now) {
    const w = watch, my = gen;
    if (w.last === null || now - w.last > SLEEP_GAP || now < w.last) w.seen = now;   // first beat, or this device slept: a fresh chance
    w.last = now;
    if (w.heard) { w.heard = false; w.seen = now; }
    const quiet = now - w.seen, down = !link.isUp();
    if (quiet > LOST_AFTER) { end('lost', MSG.lost); return; }
    if (quiet > SILENCE || down) {
      setStatus('reconnecting', MSG.reconnecting);
      if (my !== gen) return;                                // a status listener closed the session
      if (now - w.dial >= REDIAL_EVERY) { w.dial = now; link.redial(); }
      if (!down && now - w.hello >= HELLO_EVERY) { w.hello = now; sendHello(); }
    }
    if (my === gen && now - w.ping >= PING_EVERY) { w.ping = now; sendPing(); }
  }
  /** The page is going away: tell the other side now instead of letting it wait for a timeout (v1 pagehide). */
  function sayBye() {
    if (!link) return;
    if (net.role === 'guest') link.send('#bye', false);
    else if (net.role === 'host') link.send(null, HOSTBYE, false);
  }

  return net;
}

export const Net = createNet();
