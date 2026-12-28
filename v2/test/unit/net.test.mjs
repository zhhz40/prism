// node --test test/unit/net.test.mjs
// Net in Node: loopback (solo / host), the BroadcastChannel transport (?local) and the guest watchdog on a fake clock.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createNet, Net, patience } from '../../src/net/net.js';
import { NET_PREFIX } from '../../src/core/const.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(cond, what, ms = 2000) {
  const t0 = Date.now();
  while (!cond()) { if (Date.now() - t0 > ms) assert.fail('timed out waiting for ' + what); await sleep(2); }
}
/** A Net wired like main.js wires it, recording everything it reports. */
function make(t, name, opts = {}) {
  const net = createNet(opts), log = { host: [], client: [], peer: [], status: [] };
  const G = { net: { code: '', status: 'idle', ping: 0 } };
  net.init({ query: new URLSearchParams(opts.online ? '' : 'local=1'), G });
  net.onHost = (id, msg) => log.host.push([id, msg]);
  net.onClient = (msg) => log.client.push(msg);
  net.onPeer = (id, what) => log.peer.push([id, what]);
  net.onStatus = (status, detail) => log.status.push(detail ? [status, detail] : [status]);
  net.hello = () => ({ t: 'hello', pid: 'pid-' + name, name, ver: '2.0', slots: ['pulse', 'scatter'], skin: 'volt', level: 3 });
  t.after(() => net.close());
  return { net, log, G };
}
/** The host side of the local transport played by the test, so it can go silent on command. */
function fakeHost(t, code) {
  const bc = new BroadcastChannel(NET_PREFIX + code);
  const h = {
    seen: [], accept: true, pong: false,
    post(to, d) { bc.postMessage({ from: 'host', to, d }); },
    say(to, msg) { h.post(to, JSON.stringify(msg)); },
    count(start) { return h.seen.filter((m) => m.d.startsWith(start)).length; },
  };
  bc.onmessage = (e) => {
    const m = e.data;
    if (m.to !== 'host') return;
    h.seen.push(m);
    if (m.d === '#join' && h.accept) h.post(m.from, '#ok');
    if (m.d.startsWith('#p') && h.pong) h.post(m.from, '#q' + m.d.slice(2));
  };
  t.after(() => bc.close());
  return h;
}
const HELLO = '{"t":"hello"';

test('the exported Net has the SPEC 6.1 surface and starts idle', () => {
  for (const k of ['role', 'id', 'code']) assert.equal(Net[k], null, k);
  assert.equal(Net.status, 'idle');
  for (const k of ['onHost', 'onClient', 'onPeer', 'onStatus', 'hello']) assert.ok(k in Net, k);
  for (const k of ['init', 'solo', 'host', 'join', 'close', 'send', 'toAll', 'to', 'update', 'flush']) assert.equal(typeof Net[k], 'function', k);
  Net.close(); Net.flush(); Net.update(1); Net.send({ t: 'in' }); Net.toAll({ t: 'snap' }); Net.to('host', { t: 'ev' });   // harmless when idle
  assert.equal(Net.status, 'idle');
});

test('solo: loopback is asynchronous, in order, and copies the message', async (t) => {
  const { net, log } = make(t, 'solo');
  await net.solo();
  assert.deepEqual([net.role, net.id, net.code, net.status], ['solo', 'host', 'SOLO', 'open']);
  assert.deepEqual(log.status, [['open']]);
  const order = [];
  net.onHost = (id, msg) => order.push(['host', id, msg]);
  net.onClient = (msg) => order.push(['client', msg]);
  const hello = { t: 'hello', slots: ['pulse'] };
  net.send(hello);
  net.toAll({ t: 'lobby', n: 1 });
  net.to('host', { t: 'welcome', id: 'host' });
  net.to('b1', { t: 'ev', lost: true });            // a bot is not a peer: goes nowhere
  net.to('pzzzzzz', { t: 'ev', lost: true });
  net.send({ t: 'in', x: 1.25, bad: NaN, skip: undefined });
  hello.slots.push('changed after send');
  assert.equal(order.length, 0, 'nothing is delivered inside send()');
  await null;                                         // one microtask later
  assert.deepEqual(order, [
    ['host', 'host', { t: 'hello', slots: ['pulse'] }],
    ['client', { t: 'lobby', n: 1 }],
    ['client', { t: 'welcome', id: 'host' }],
    ['host', 'host', { t: 'in', x: 1.25, bad: null }],
  ]);
  assert.notEqual(order[0][2], hello, 'the receiver gets its own copy');
});

test('flush() delivers now, in FIFO order, and is never re-entrant', async (t) => {
  const { net } = make(t, 'flush');
  await net.solo();
  const order = []; let depth = 0, deepest = 0;
  const enter = () => { depth++; deepest = Math.max(deepest, depth); };
  net.onHost = (id, msg) => { enter(); order.push('H' + msg.n); net.toAll({ t: 'r', n: msg.n }); net.to('host', { t: 'r2', n: msg.n + 0.5 }); net.flush(); depth--; };
  net.onClient = (msg) => { enter(); order.push('C' + msg.n); if (msg.t === 'r' && msg.n < 3) net.send({ t: 'q', n: msg.n + 1 }); net.flush(); depth--; };
  net.send({ t: 'q', n: 1 });
  assert.deepEqual(order, []);
  net.flush();
  assert.deepEqual(order, ['H1', 'C1', 'C1.5', 'H2', 'C2', 'C2.5', 'H3', 'C3', 'C3.5']);
  assert.equal(deepest, 1, 'a handler never runs inside another handler');
  await sleep(5);
  assert.equal(order.length, 9, 'the scheduled drain found nothing left');
});

test('flush() makes the flow.js start sequence deterministic', async (t) => {
  const { net, log } = make(t, 'flow');
  await net.solo();
  let players = 0;
  net.onHost = (id, msg) => { if (msg.t === 'hello') { players++; net.to(id, { t: 'welcome', id, phase: 'lobby' }); net.toAll({ t: 'lobby', players }); } };
  net.send(net.hello()); net.flush();
  assert.equal(players, 1);
  assert.deepEqual(log.client, [{ t: 'welcome', id: 'host', phase: 'lobby' }, { t: 'lobby', players: 1 }]);
  net.toAll({ t: 'phase', phase: 'countdown' }); net.flush();
  assert.equal(log.client.length, 3);
});

test('a throwing handler does not lose the messages behind it', async (t) => {
  const { net, log } = make(t, 'throw');
  await net.solo();
  net.onHost = (id, msg) => { if (msg.n === 1) throw new Error('boom'); log.host.push(msg.n); };
  net.send({ n: 1 }); net.send({ n: 2 }); net.toAll({ n: 3 });
  assert.throws(() => net.flush(), /boom/);
  assert.deepEqual(log.host, [2]);
  assert.deepEqual(log.client, [{ n: 3 }]);
});

test('close() drops what is still queued, reports closed once, and a new session starts clean', async (t) => {
  const { net, log } = make(t, 'close');
  await net.solo();
  net.send({ n: 1 }); net.send({ n: 2 });
  net.onHost = (id, msg) => { log.host.push(msg.n); net.close(); };
  net.flush();
  assert.deepEqual(log.host, [1], 'closing inside a handler stops the drain');
  assert.deepEqual([net.role, net.id, net.code, net.status], [null, null, null, 'closed']);
  net.close(); net.send({ n: 3 }); net.toAll({ n: 4 }); net.flush();
  assert.deepEqual(log.status, [['open'], ['closed']]);
  net.onHost = (id, msg) => log.host.push(msg.n);
  await net.solo();
  net.send({ n: 5 }); net.flush();
  assert.deepEqual(log.host, [1, 5]);
  assert.deepEqual(log.status, [['open'], ['closed'], ['open']]);
});

test('join() refuses codes that are not four letters', async (t) => {
  const { net, log } = make(t, 'bad');
  for (const bad of ['', 'ABC', 'ABCDE', '12', null, undefined, 'A-B', 'AB1C']) {
    await assert.rejects(net.join(bad), { message: 'Enter the 4-letter match code.' }, String(bad));
  }
  assert.deepEqual(log.status, []);
  assert.equal(net.status, 'idle');
});

test('local transport: a host and two guests talk; to(id) and toAll address the right ones', async (t) => {
  const h = make(t, 'host'), a = make(t, 'ann'), b = make(t, 'bob');
  const code = await h.net.host();
  assert.match(code, /^[A-HJ-NP-Z]{4}$/);
  assert.deepEqual([h.net.role, h.net.id, h.net.code, h.net.status], ['host', 'host', code, 'open']);
  assert.deepEqual(h.log.status, [['connecting'], ['open']]);

  await a.net.join(code.toLowerCase());                       // any case, as typed
  await b.net.join(' ' + code + ' ');
  for (const g of [a, b]) {
    assert.match(g.net.id, /^p[a-z0-9]{6}$/);
    assert.deepEqual([g.net.role, g.net.code, g.net.status], ['guest', code, 'open']);
    assert.deepEqual(g.log.status, [['connecting'], ['open']]);
  }
  assert.notEqual(a.net.id, b.net.id);
  await until(() => h.log.host.length === 2, 'both hellos');
  assert.deepEqual(h.log.peer, [[a.net.id, 'open'], [b.net.id, 'open']]);
  assert.deepEqual(h.log.host, [[a.net.id, a.net.hello()], [b.net.id, b.net.hello()]], 'join() sent the hello');

  h.net.send(h.net.hello());                                  // the host's own client, through loopback
  h.net.flush();
  assert.deepEqual(h.log.host[2], ['host', h.net.hello()]);

  a.net.send({ t: 'fire', n: 7, yaw: 12.5 });
  b.net.send({ t: 'team', team: 1 });
  await until(() => h.log.host.length === 5, 'guest messages');
  assert.deepEqual(h.log.host.slice(3), [[a.net.id, { t: 'fire', n: 7, yaw: 12.5 }], [b.net.id, { t: 'team', team: 1 }]]);

  h.net.to(a.net.id, { t: 'welcome', id: a.net.id });
  h.net.to(b.net.id, { t: 'welcome', id: b.net.id });
  h.net.to('host', { t: 'welcome', id: 'host' });
  h.net.toAll({ t: 'lobby', players: 3 });
  h.net.toAll({ t: 'snap', n: 1 });
  await until(() => a.log.client.length === 3 && b.log.client.length === 3 && h.log.client.length === 3, 'fan-out');
  assert.deepEqual(a.log.client, [{ t: 'welcome', id: a.net.id }, { t: 'lobby', players: 3 }, { t: 'snap', n: 1 }]);
  assert.deepEqual(b.log.client, [{ t: 'welcome', id: b.net.id }, { t: 'lobby', players: 3 }, { t: 'snap', n: 1 }]);
  assert.deepEqual(h.log.client, [{ t: 'welcome', id: 'host' }, { t: 'lobby', players: 3 }, { t: 'snap', n: 1 }]);

  // what guests cannot do
  a.net.toAll({ t: 'snap', forged: true }); a.net.to(b.net.id, { t: 'ev', forged: true });
  await sleep(20);
  assert.equal(b.log.client.length, 3);
  assert.equal(h.log.client.length, 3);
});

test('local transport: matches with different codes do not hear each other', async (t) => {
  const h1 = make(t, 'h1', { newCode: () => 'AAAA' }), h2 = make(t, 'h2', { newCode: () => 'BBBB' }), g = make(t, 'g');
  await h1.net.host(); await h2.net.host();
  await g.net.join('BBBB');
  await until(() => h2.log.host.length === 1, 'hello at the right host');
  h1.net.toAll({ t: 'lobby', from: 1 }); h2.net.toAll({ t: 'lobby', from: 2 });
  await until(() => g.log.client.length === 1, 'lobby');
  await sleep(20);
  assert.deepEqual(g.log.client, [{ t: 'lobby', from: 2 }]);
  assert.deepEqual(h1.log.peer, []);
  assert.deepEqual(h1.log.host, []);
});

test('local transport: joining a code nobody hosts fails after a few seconds', async (t) => {
  const g = make(t, 'lonely');
  const t0 = Date.now();
  await assert.rejects(g.net.join('ZZZZ'), { message: 'No match with that code.' });
  const took = Date.now() - t0;
  assert.ok(took > 2500 && took < 4500, 'took ' + took + ' ms');
  assert.deepEqual(g.log.status, [['connecting'], ['closed', 'No match with that code.']]);
  assert.deepEqual([g.net.role, g.net.id, g.net.code], [null, null, null]);
  // and the same Net can then join a real one
  const h = make(t, 'late', { newCode: () => 'ZZZZ' });
  await h.net.host();
  await g.net.join('ZZZZ');
  assert.equal(g.net.status, 'open');
});

test('patience: a wait counts only the time this page was awake', async (t) => {
  const stand = (ms) => { const t0 = Date.now(); while (Date.now() - t0 < ms); };             // the page stands still: locked phone, other app
  const fired = [], run = (ms) => { const t0 = Date.now(); let awake = 0; const stop = patience(ms, () => fired.push([ms, Date.now() - t0, awake])); t.after(stop); return { stop, sleep(n) { stand(n); awake -= n; } }; };
  const a = run(300); await sleep(60); a.sleep(700); await sleep(20);
  assert.equal(fired.length, 0, 'a freeze of 0.7 s does not use up a wait of 0.3 s'); await until(() => fired.length === 1, 'the wait to end after its own time awake', 1500);
  assert.ok(fired[0][1] > 850, 'and it still waits for the rest: ' + fired[0][1]);
  const b = run(200); await until(() => fired.length === 2, 'a plain wait', 1500); assert.ok(fired[1][1] >= 180 && fired[1][1] < 700, 'awake all the time it is an ordinary wait: ' + fired[1][1]);
  const c = run(120); c.stop(); await sleep(300); assert.equal(fired.length, 2, 'stopped is stopped'); b.stop();
});
test('local transport: a guest that closes is reported to the host and stops receiving', async (t) => {
  const h = make(t, 'host'), a = make(t, 'ann'), b = make(t, 'bob');
  const code = await h.net.host();
  await a.net.join(code); await b.net.join(code);
  await until(() => h.log.peer.length === 2, 'both open');
  const aid = a.net.id;
  a.net.close();
  assert.deepEqual([a.net.role, a.net.id, a.net.status], [null, null, 'closed']);
  await until(() => h.log.peer.length === 3, 'close at host');
  assert.deepEqual(h.log.peer[2], [aid, 'close']);
  h.net.to(aid, { t: 'ev', late: 1 }); h.net.toAll({ t: 'lobby', players: 2 });
  await until(() => b.log.client.length === 1, 'bob still hears');
  await sleep(20);
  assert.deepEqual(a.log.client, []);
  assert.deepEqual(a.log.status, [['connecting'], ['open'], ['closed']]);
  assert.equal(h.net.status, 'open');
});

test('hostbye: guests report it and leave; the host does not send it to itself', async (t) => {
  const h = make(t, 'host'), a = make(t, 'ann'), b = make(t, 'bob');
  const code = await h.net.host();
  await a.net.join(code); await b.net.join(code);
  await until(() => h.log.peer.length === 2, 'both open');
  h.net.toAll({ t: 'hostbye' });
  h.net.flush();
  await until(() => a.net.status === 'hostbye' && b.net.status === 'hostbye', 'hostbye at guests');
  for (const g of [a, b]) {
    assert.deepEqual(g.log.status, [['connecting'], ['open'], ['hostbye', 'The host ended the match.']]);
    assert.deepEqual([g.net.role, g.net.id, g.net.code], [null, null, null]);
    assert.deepEqual(g.log.client, [], 'hostbye is a transport matter, not a game message');
  }
  assert.deepEqual(h.log.client, []);
  h.net.close();
  assert.deepEqual(h.log.status, [['connecting'], ['open'], ['closed']]);
});

test('hostbye: a host that just closes still tells every guest, and a guest joining mid-drain is safe', async (t) => {
  const h = make(t, 'host'), a = make(t, 'ann');
  const code = await h.net.host();
  await a.net.join(code);
  await until(() => h.log.peer.length === 1, 'open');
  a.net.onStatus = (status, detail) => { a.log.status.push([status, detail]); if (status === 'hostbye') a.net.close(); };   // what Flow.leave does
  h.net.close();
  await until(() => a.net.status === 'hostbye', 'hostbye');
  assert.deepEqual(a.log.status.slice(-1), [['hostbye', 'The host ended the match.']]);
  await assert.rejects(a.net.join(code), { message: 'No match with that code.' });
});

test('hosting retries when the code is taken and gives up politely', async (t) => {
  const first = make(t, 'first', { newCode: () => 'QQQQ' });
  assert.equal(await first.net.host(), 'QQQQ');
  const codes = ['QQQQ', 'qqqq', 'RRRR', 'SSSS'];
  const second = make(t, 'second', { newCode: () => codes.shift() });
  assert.equal(await second.net.host(), 'RRRR');
  assert.deepEqual(codes, ['SSSS']);
  const g = make(t, 'g');
  await g.net.join('QQQQ');
  await until(() => first.log.peer.length === 1, 'guest lands at the first host');
  assert.deepEqual(second.log.peer, []);
  let asked = 0;
  const third = make(t, 'third', { newCode: () => { asked++; return 'QQQQ'; } });
  await assert.rejects(third.net.host(), { message: 'Could not get a free match code. Try again.' });
  assert.equal(asked, 5);
  assert.deepEqual(third.log.status, [['connecting'], ['closed', 'Could not get a free match code. Try again.']]);
});

test('close() while joining cancels the attempt', async (t) => {
  const g = make(t, 'quit');
  const p = g.net.join('YYYY');
  await sleep(50);
  assert.equal(g.net.status, 'connecting');
  g.net.close();
  await assert.rejects(p, { message: 'Cancelled.' });
  assert.deepEqual(g.log.status, [['connecting'], ['closed']]);
  await sleep(50);
  assert.equal(g.net.status, 'closed');
});

test('starting a new session closes the old one', async (t) => {
  const h = make(t, 'host'), a = make(t, 'ann');
  const code = await h.net.host();
  await a.net.join(code);
  await until(() => h.log.peer.length === 1, 'open');
  await h.net.solo();                                         // the host goes off to practise
  assert.deepEqual([h.net.role, h.net.code], ['solo', 'SOLO']);
  assert.deepEqual(h.log.status, [['connecting'], ['open'], ['closed'], ['open']]);
  await until(() => a.net.status === 'hostbye', 'guest hears hostbye');
  h.net.toAll({ t: 'snap' }); h.net.flush();
  await sleep(20);
  assert.deepEqual(a.log.client, []);
});

test('watchdog: 4 s of host silence -> reconnecting + hello again; 30 s -> lost', async (t) => {
  const host = fakeHost(t, 'WDOG'), g = make(t, 'wd');
  await g.net.join('WDOG');
  await until(() => host.count(HELLO) === 1 && host.count('#p') === 1, 'hello and first ping');
  host.accept = false;                                        // from here on the host is frozen: no answers at all
  let now = 100;
  for (; now <= 104; now += 0.5) g.net.update(now);           // exactly 4.0 s: not yet
  assert.equal(g.net.status, 'open');
  g.net.update(now);                                          // 4.5 s
  assert.equal(g.net.status, 'reconnecting');
  assert.deepEqual(g.log.status.slice(-1), [['reconnecting', 'Reconnecting to the host.']]);
  await until(() => host.count(HELLO) === 2, 'hello resent at once');
  for (now += 0.5; now <= 110; now += 0.5) g.net.update(now);
  await sleep(20);
  assert.equal(host.count(HELLO), 5, 'one hello every 1.5 s: at 104.5, 106, 107.5, 109');
  assert.ok(host.count('#join') >= 3, 'and it knocks again every 3 s');

  host.say(g.net.id, { t: 'lobby', back: true });             // the host is back
  await until(() => g.net.status === 'open', 'open again');
  assert.deepEqual(g.log.client, [{ t: 'lobby', back: true }]);
  g.net.update(now);                                          // stamps the moment it was heard

  const from = now;
  for (now += 0.5; now <= from + 30; now += 0.5) g.net.update(now);
  assert.equal(g.net.status, 'reconnecting', '30.0 s: still trying');
  g.net.update(now);
  assert.equal(g.net.status, 'lost');
  assert.deepEqual(g.log.status, [
    ['connecting'], ['open'], ['reconnecting', 'Reconnecting to the host.'], ['open'],
    ['reconnecting', 'Reconnecting to the host.'], ['lost', 'Lost the connection to the host.'],
  ]);
  assert.deepEqual([g.net.role, g.net.id, g.net.code], [null, null, null]);
  await until(() => host.count('#bye') === 1, 'a parting bye in case the host can still hear');
  g.net.update(now + 1);                                      // nothing left to watch
  assert.equal(g.net.status, 'lost');
});

test('watchdog: answered pings count as life, and measure the round trip', async (t) => {
  const host = fakeHost(t, 'PING'), g = make(t, 'pinger');
  host.pong = true;
  await g.net.join('PING');
  for (let now = 50; now <= 70; now += 0.5) { g.net.update(now); await sleep(3); }
  assert.equal(g.net.status, 'open', 'a quiet lobby is not a lost host');
  assert.deepEqual(g.log.status, [['connecting'], ['open']]);
  assert.equal(host.count(HELLO), 1, 'no hello spam');
  const pings = host.count('#p');
  assert.ok(pings >= 10 && pings <= 12, pings + ' pings in 20 s');
  assert.ok(Number.isInteger(g.G.net.ping) && g.G.net.ping >= 0 && g.G.net.ping < 500, 'ping ' + g.G.net.ping);
  host.pong = false; host.accept = false;                     // the host freezes
  let now = 70.5;
  for (; now <= 76; now += 0.5) { g.net.update(now); await sleep(1); }
  assert.equal(g.net.status, 'reconnecting');
});

test('watchdog: a real host answers pings without any game traffic', async (t) => {
  const h = make(t, 'host'), g = make(t, 'guest');
  await g.net.join(await h.net.host());
  for (let now = 10; now <= 22; now += 0.5) { g.net.update(now); h.net.update(now); await sleep(3); }
  assert.equal(g.net.status, 'open');
  assert.deepEqual(g.log.status, [['connecting'], ['open']]);
  assert.equal(h.log.host.length, 1, 'only the hello reached the host rules');
  assert.ok(Number.isInteger(g.G.net.ping) && g.G.net.ping >= 0);
});

test('watchdog: time this device slept is forgiven', async (t) => {
  const host = fakeHost(t, 'DOZE'), g = make(t, 'sleepy');
  await g.net.join('DOZE');
  await until(() => host.count(HELLO) === 1, 'hello');
  let now = 10;
  for (; now <= 13; now += 0.5) g.net.update(now);            // 3 s of silence so far
  now = 500;                                                  // the phone was locked for 8 minutes
  g.net.update(now);
  assert.equal(g.net.status, 'open', 'not lost, not even reconnecting');
  for (now += 0.5; now <= 504; now += 0.5) g.net.update(now);
  assert.equal(g.net.status, 'open', 'the host gets a fresh 4 s');
  g.net.update(504.5);
  assert.equal(g.net.status, 'reconnecting');
  now = 504.5;
  for (let i = 0; i < 5; i++) { now += 20; g.net.update(now); }   // a throttled tab that only ticks every 20 s
  assert.equal(g.net.status, 'reconnecting', 'long gaps never add up to lost');
  for (now += 0.5; g.net.status === 'reconnecting' && now < 700; now += 0.5) g.net.update(now);
  assert.equal(g.net.status, 'lost');
  assert.ok(Math.abs(now - 0.5 - (604.5 + 30.5)) < 0.01, 'lost 30 s after the last wake, at ' + (now - 0.5));
});

test('watchdog: the host re-admitting the guest brings the session back with a fresh hello', async (t) => {
  const host = fakeHost(t, 'BACK'), g = make(t, 'again');
  await g.net.join('BACK');
  await until(() => host.count(HELLO) === 1, 'hello');
  host.accept = false;                                        // the host forgets us and goes quiet
  let now = 0;
  for (; now <= 6; now += 0.5) g.net.update(now);
  assert.equal(g.net.status, 'reconnecting');
  await sleep(20);
  const hellos = host.count(HELLO), joins = host.count('#join');
  assert.ok(joins >= 2, 'knocked again');
  host.post(g.net.id, '#ok');                                 // let it back in
  await until(() => g.net.status === 'open', 'open');
  await until(() => host.count(HELLO) === hellos + 1, 'hello after the wire came back');
  assert.deepEqual(g.log.status.slice(-2), [['reconnecting', 'Reconnecting to the host.'], ['open']]);
});

test('a status listener that closes the session inside the callback is safe (Flow.leave does this)', async (t) => {
  const host = fakeHost(t, 'LEAV'), g = make(t, 'leaver');
  await g.net.join('LEAV');
  g.net.onStatus = (status) => { g.log.status.push([status]); if (status === 'reconnecting') g.net.close(); };
  for (let now = 0; now <= 6; now += 0.5) g.net.update(now);
  assert.deepEqual(g.log.status.slice(-2), [['reconnecting'], ['closed']]);
  assert.equal(g.net.role, null);
  await until(() => host.count('#bye') === 1, 'bye');
});

test('without ?local and without a browser, online play fails with the viewer message', async (t) => {
  const n = make(t, 'online', { online: true });
  const viewer = 'Online play is not available in this viewer. Open the game in a browser.';
  await assert.rejects(n.net.host(), { message: viewer });
  await assert.rejects(n.net.join('ABCD'), { message: viewer });
  assert.deepEqual(n.log.status, [['connecting'], ['closed', viewer], ['connecting'], ['closed', viewer]]);
  await n.net.solo();                                         // practice still works
  assert.equal(n.net.status, 'open');
});

test('the library for playing together cannot be fetched: only a page inside another one speaks of "this viewer"', async (t) => {
  const page = (framed) => {
    const w = { RTCPeerConnection: function () {} }; w.self = w; w.top = framed ? {} : w;
    globalThis.window = w;
    globalThis.document = { addEventListener() {}, createElement: () => ({ remove() {} }), head: { appendChild(s) { setTimeout(() => s.onerror(), 0); } } };
  };
  t.after(() => { delete globalThis.window; delete globalThis.document; });
  page(false);
  await assert.rejects(make(t, 'plain', { online: true }).net.host(), { message: 'Could not reach the match server. Check your internet and try again.' });
  page(true);
  await assert.rejects(make(t, 'framed', { online: true }).net.join('ABCD'), { message: 'Online play is not available in this viewer. Open the game in a browser.' });
});
