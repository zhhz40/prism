// A made-up line between phones, for the tests of the net code (SPEC 6.1). Nothing here is shipped.
//   Clock   time that only moves when a test says so: setTimeout, setInterval, Date.now and performance.now follow it
//   Line    one direction of a wire: delay, jitter, loss, bursts of loss, reordering and holes, the same for the same seed
//   makePeers()  a stand-in for the PeerJS library over such lines: a connection has the reliable, ordered channel PeerJS
//           opens, and conn.peerConnection.createDataChannel() makes further ones, the way a browser does
// The model: a message longer than one packet travels in several and is there when all of them are. What the reliable
// channel loses is sent again after three later packets got through and the word of that is back, or after a timeout that
// doubles (400 ms at least, as in the SCTP code of the browsers); later messages wait for it. What the fast channel loses
// is gone, and what overtakes arrives first. Congestion control is not modelled: real bad lines are worse for the
// reliable channel than this one is.
export const MTU = 1150;                 // payload of one packet (SCTP packets of 1191 bytes in dcsctp, minus the headers)
const RTO = 0.4, OPENS = { open: true };       // the first thing on a channel tells the other end that it is there

export function rngOf(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** The lines everything is measured on. delay and jitter are one way, in seconds; jitter is even within +/- jitter,
 *  as `tc netem delay 80ms 30ms` does it, so packets also overtake each other. */
export const LINES = {
  perfect: { delay: 0.002, jitter: 0, loss: 0 },
  good: { delay: 0.03, jitter: 0.004, loss: 0.01 },
  mobile: { delay: 0.08, jitter: 0.03, loss: 0.03 },
  edge: { delay: 0.15, jitter: 0.06, loss: 0.08, burst: 0.2 },     // loss comes in bursts of about 0.2 s
  far: { delay: 0.4, jitter: 0.03, loss: 0.02 },                   // a very slow one, steady: longer there and back than NET.lookBack
};

export class Clock {
  constructor(t0 = 1000) { this.t = t0; this.q = []; this.n = 0; this.real = null; }
  at(t, fn) {
    const e = { t: Math.max(t, this.t), n: this.n++, fn, off: false }, q = this.q;
    let lo = 0, hi = q.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (q[m].t < e.t || (q[m].t === e.t && q[m].n < e.n)) lo = m + 1; else hi = m; }
    q.splice(lo, 0, e);
    return e;
  }
  in(s, fn) { return this.at(this.t + s, fn); }
  /** Move on to time t. Everything due on the way happens in order; promises settle in between. */
  async run(t) {
    for (let i = 0; i < 30; i++) await null;                           // whatever was just started gets as far as it can
    while (this.q.length && this.q[0].t <= t) {
      const e = this.q.shift();
      if (e.off) continue;
      this.t = e.t; e.fn();
      for (let i = 0; i < 4; i++) await null;
    }
    this.t = t;
  }
  /** Take over the page's timers and clocks until undo() is called. */
  install() {
    const g = globalThis, c = this, was = { st: g.setTimeout, ct: g.clearTimeout, si: g.setInterval, ci: g.clearInterval, dn: Date.now, pn: performance.now };
    const every = (e, ms, fn) => { e.ev = c.in(ms / 1000, () => { if (e.off) return; every(e, ms, fn); fn(); }); };
    const stop = (e) => { if (e && typeof e === 'object') { e.off = true; if (e.ev) e.ev.off = true; } };
    g.setTimeout = (fn, ms = 0, ...a) => c.in(Math.max(0, ms) / 1000, () => fn(...a));
    g.setInterval = (fn, ms = 0) => { const e = { off: false }; every(e, Math.max(1, ms), fn); return e; };
    g.clearTimeout = stop; g.clearInterval = stop;
    Date.now = () => Math.round(1.7e12 + c.t * 1000);
    performance.now = () => c.t * 1000;
    return () => { g.setTimeout = was.st; g.clearTimeout = was.ct; g.setInterval = was.si; g.clearInterval = was.ci; Date.now = was.dn; performance.now = was.pn; };
  }
}

/** One direction of a line. o = { delay, jitter, loss, burst, holes: [[from, to], ...] }, times in seconds. */
export class Line {
  constructor(clock, o = {}, seed = 1) {
    this.clock = clock; this.o = { delay: 0, jitter: 0, loss: 0, burst: 0, holes: [], ...o }; this.rng = rngOf(seed);
    this.bytes = 0; this.packets = 0; this.lost = 0; this.bad = false; this.turn = 0; this.waiting = []; this.back = null;
  }
  /** Bursts: the line is bad for a while and lets a quarter through, and good in between with a small rest of loss. */
  drops() {
    const { loss, burst, holes } = this.o, t = this.clock.t;
    if (holes.some(([a, b]) => t >= a && t < b)) return true;
    if (!burst) return this.rng() < loss;
    const share = Math.max(1e-6, (loss - 0.01) / (0.75 - 0.01));       // of the time the line is bad
    while (t >= this.turn) {
      this.bad = this.turn > 0 && !this.bad;
      this.turn = Math.max(this.turn, 1e-9) + (this.turn > 0 ? 0 : t) - Math.log(1 - this.rng()) * (this.bad ? burst : burst * (1 - share) / share);
    }
    return this.rng() < (this.bad ? 0.75 : 0.01);
  }
  wait() { const { delay, jitter } = this.o; return Math.max(0, delay + (this.rng() * 2 - 1) * jitter); }
  /** One packet. tries: how often it was sent before, or -1 when nobody sends it again. */
  packet(size, there, tries) {
    this.bytes += size; this.packets++;
    if (this.drops()) {
      this.lost++;
      if (tries < 0) return;
      const w = { misses: 0, done: false };
      w.resend = () => { if (w.done) return; w.done = true; this.waiting = this.waiting.filter((q) => q !== w); this.packet(size, there, tries + 1); };
      if (!tries) this.waiting.push(w);                                 // only the first loss is noticed by what follows, later ones by the timeout
      this.clock.in(Math.max(RTO, 2 * this.o.delay + 4 * this.o.jitter) * 2 ** Math.min(6, tries), w.resend);
      return;
    }
    const owed = this.waiting.slice(), way = this.wait();
    this.clock.in(way, () => {
      there();
      // the other side says what it misses: three such reports and it is sent again
      if (owed.length) this.clock.in(this.back ? this.back.wait() : way, () => { for (const w of owed) if (!w.done && ++w.misses >= 3) w.resend(); });
    });
  }
  message(size, there, reliable) {
    let left = Math.max(1, Math.ceil(size / MTU)), rest = size;
    const part = () => { if (--left === 0) there(); };
    for (let n = left; n > 0; n--) { const s = Math.min(MTU, rest); rest -= s; this.packet(s, part, reliable ? 0 : -1); }
  }
}

/** A stand-in for the PeerJS library. line(guestPeerId) -> { up, down }: the two directions, as Line options.
 *  noFast: conn.peerConnection has no createDataChannel at the 'host' end, the 'guest' end or 'both'.
 *  tap(id, side, channel, text): told of every message that leaves an end. channel = '' for PeerJS's own.
 *  peers.cut(id) breaks the wire of a guest without a word; peers.wires = every connection made, with its lines and byte counts. */
export function makePeers(clock, { line = () => ({}), noFast = null, seed = 1, tap = null } = {}) {
  const reg = new Map(), wires = [];
  let n = 0;
  class Emitter {
    constructor() { this._on = {}; }
    on(k, fn) { (this._on[k] = this._on[k] || []).push(fn); return this; }
    emit(k, a) { for (const fn of (this._on[k] || []).slice()) fn(a); }
  }
  class Channel {
    constructor(end, label, init) {
      this.end = end; this.label = label; this.id = init.id; this.negotiated = init.negotiated === true; this.ordered = init.ordered !== false; this.maxRetransmits = init.maxRetransmits ?? null;
      this.readyState = 'connecting'; this.bufferedAmount = 0; this.onopen = this.onmessage = this.onclose = this.onerror = null; this.sent = 0;
    }
    get far() { return this.end.far.chans.get(this.id); }
    _open() { if (this.readyState !== 'connecting') return; this.readyState = 'open'; if (this.onopen) this.onopen({}); }
    send(d) {
      if (this.readyState !== 'open') throw new Error('InvalidStateError');
      const w = this.end.wire, size = typeof d === 'string' ? Buffer.byteLength(d) : d.byteLength;
      this.sent += size;
      if (tap) tap(w.id, this.end.side, this.label, d);
      if (w.cut) return;
      this.end.out.message(size, () => {
        const far = this.far;
        if (!w.cut && !w.closed && far && far.readyState === 'open' && far.onmessage) far.onmessage({ data: d });
      }, false);
    }
    close() { if (this.readyState === 'closed') return; this.readyState = 'closed'; const f = this.far; clock.in(this.end.out.o.delay, () => { if (f) f._closed(); }); if (this.onclose) this.onclose({}); }
    _closed() { if (this.readyState === 'closed') return; this.readyState = 'closed'; if (this.onclose) this.onclose({}); }
  }
  /** One end of a wire: a PeerJS DataConnection. */
  class Conn extends Emitter {
    constructor(wire, peer, side) {
      super();
      this.wire = wire; this.peer = peer; this.side = side; this.open = false; this.chans = new Map(); this.seq = 0; this.due = 0; this.held = new Map(); this.sent = 0; this.fastSent = 0;
      this.dataChannel = { bufferedAmount: 0, readyState: 'connecting' };
      this.peerConnection = {
        connectionState: 'connecting',
        createDataChannel: noFast === side || noFast === 'both' ? undefined : (label, init = {}) => {
          if (!init.negotiated) throw new Error('a channel PeerJS does not know of would take the place of its own');
          if (this.chans.has(init.id)) throw new Error('OperationError: id in use');
          const c = new Channel(this, label, init); this.chans.set(init.id, c);
          if (this.open) clock.in(0, () => c._open());
          return c;
        },
      };
    }
    send(d) {
      if (!this.open) return;
      const size = d === OPENS ? 12 : Buffer.byteLength(d) + 3, k = this.seq++, far = this.far, w = this.wire;      // BinaryPack puts up to three bytes in front
      this.sent += size;
      if (tap && d !== OPENS) tap(w.id, this.side, '', d);
      if (w.cut) return;
      this.out.message(size, () => { if (w.cut || w.closed) return; far.held.set(k, d); while (far.held.has(far.due)) { const m = far.held.get(far.due); far.held.delete(far.due++); if (m === OPENS) far._up(); else far.emit('data', m); } }, true);
    }
    _up() { this.open = true; this.dataChannel.readyState = 'open'; this.peerConnection.connectionState = 'connected'; this.emit('open'); for (const c of this.chans.values()) c._open(); }
    _down() { if (!this.open) return; this.open = false; this.dataChannel.readyState = 'closed'; for (const c of this.chans.values()) c._closed(); this.emit('close'); }
    close() { const w = this.wire, was = this.open; w.closed = true; this._down(); if (was) clock.in(this.out.o.delay, () => this.far._down()); }
  }
  class Peer extends Emitter {
    constructor(id) {
      super();
      this.id = id; this.open = false; this.destroyed = false; this.disconnected = false; this.mine = [];
      clock.in(0.05, () => {
        if (this.destroyed) return;
        if (reg.has(id)) { this.emit('error', { type: 'unavailable-id' }); return; }
        reg.set(id, this); this.open = true; this.emit('open', id);
      });
    }
    reconnect() { this.disconnected = false; }
    connect(to) {
      const host = reg.get(to), o = line(this.id) || {}, k = ++n;
      const wire = { id: this.id, cut: false, closed: false, up: new Line(clock, o.up || o, seed * 7919 + k * 2), down: new Line(clock, o.down || o, seed * 104729 + k * 2 + 1) };
      wire.up.back = wire.down; wire.down.back = wire.up;
      const a = new Conn(wire, to, 'guest'), b = new Conn(wire, this.id, 'host');
      a.far = b; b.far = a; a.out = wire.up; b.out = wire.down; wire.guest = a; wire.host = b; wires.push(wire); this.mine.push(a);
      if (!host || host.destroyed) { clock.in(0.05, () => this.emit('error', { type: 'peer-unavailable' })); return a; }
      host.mine.push(b);
      clock.in(0.1, () => host.emit('connection', b));
      clock.in(0.2, () => { if (!wire.closed) { a.open = true; a.send(OPENS); a._up(); } });
      return a;
    }
    destroy() { if (this.destroyed) return; this.destroyed = true; this.open = false; if (reg.get(this.id) === this) reg.delete(this.id); for (const c of this.mine) if (c.open) c.close(); }
  }
  return { Peer, wires, cut(id) { for (const w of wires) if (w.id.endsWith(id)) w.cut = true; }, reg };
}

/** Put the stand-in where net.js looks for the library. Returns the undo. */
export function asPage(Peer) {
  const g = globalThis, w = g.window, d = g.document;
  g.window = { Peer, RTCPeerConnection: function RTCPeerConnection() {}, addEventListener() {} };
  g.document = { addEventListener() {} };
  return () => { if (w === undefined) delete g.window; else g.window = w; if (d === undefined) delete g.document; else g.document = d; };
}

/** A person walking about: speeds up, slows down, stops, turns on the spot and looks round. where(t) -> {x, z, yaw, pitch}. */
export function walker(seed, { cx = 0, cz = 0, r = 9, speed = 4, dt = 1 / 240 } = {}) {
  const rng = rngOf(seed), track = [];
  let x = cx, z = cz, vx = 0, vz = 0, yaw = rng() * 360, vyaw = 0, want = 0, next = 0, gx = cx, gz = cz, look = yaw, pitch = 0, t = 0;
  const extend = (to) => {
    while (t <= to) {
      if (t >= next) { next = t + 0.6 + rng() * 2.2; const a = rng() * 2 * Math.PI, q = r * Math.sqrt(rng()); gx = cx + Math.cos(a) * q; gz = cz + Math.sin(a) * q; want = rng() < 0.2 ? 0 : speed * (0.4 + 0.6 * rng()); look = yaw + (rng() * 2 - 1) * 140; }
      const dx = gx - x, dz = gz - z, d = Math.hypot(dx, dz) || 1, v = d < 0.3 ? 0 : want, ax = dx / d * v - vx, az = dz / d * v - vz, al = Math.hypot(ax, az) || 1, a = Math.min(al, 9 * dt);
      vx += ax / al * a; vz += az / al * a; x += vx * dt; z += vz * dt;
      const wy = Math.max(-260, Math.min(260, (look - yaw) * 6)); vyaw += Math.max(-1500 * dt, Math.min(1500 * dt, wy - vyaw)); yaw += vyaw * dt;
      pitch = 6 * Math.sin(t * 1.7 + seed);
      track.push([x, z, yaw, pitch]); t += dt;
    }
  };
  return (at) => {
    extend(at + dt); const f = Math.max(0, at) / dt, i = Math.floor(f), k = f - i, a = track[i], b = track[i + 1] || a, m = (n) => a[n] + (b[n] - a[n]) * k, y = m(2);
    return { x: m(0), z: m(1), yaw: ((y % 360) + 360) % 360, pitch: m(3) };
  };
}
