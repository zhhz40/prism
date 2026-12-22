// The money side: store providers, redeem codes (signed, checked offline), the codes tool, rewarded ads.
// node --test test/unit/pay.test.mjs
// Keys are made in memory or in the system temp folder. No key is ever written into the project.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PAY, ADS, PLAY_URL, DEFAULT_SLOTS } from '../../src/core/const.js';
import * as E from '../../src/core/economy.js';
import { bus } from '../../src/core/bus.js';
import { Pay, CODE_PREFIX, codePayload, packCode, parseCode, cleanCode, publicJwk, toB64, fromB64 } from '../../src/client/pay.js';
import { Ads, GPT_URL, AD_TIMES } from '../../src/client/ads.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const TOOL = path.join(ROOT, 'tools/codes.cjs');
const subtle = globalThis.crypto.subtle;
const ALG = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const SHIPPED = { pay: JSON.parse(JSON.stringify(PAY)), ads: JSON.parse(JSON.stringify(ADS)) };
const at = (y, m, d, h = 12) => new Date(y, m - 1, d, h).getTime();
const NOW = at(2026, 12, 22);
const clone = (v) => JSON.parse(JSON.stringify(v));

// ------------------------------------------------------------------------------------------------ helpers
async function keyPair() {
  const pair = await subtle.generateKey(ALG, true, ['sign', 'verify']), full = await subtle.exportKey('jwk', pair.publicKey);
  return { priv: pair.privateKey, pub: { kty: 'EC', crv: 'P-256', x: full.x, y: full.y }, privJwk: await subtle.exportKey('jwk', pair.privateKey) };
}
let serialNo = 0;
const newSerial = () => 'serial' + String(++serialNo).padStart(6, '0');
async function makeCode(priv, productId, { serial = newSerial(), expires = null, payload = null } = {}) {
  const bytes = payload || codePayload(productId, serial, expires);
  return packCode(bytes, new Uint8Array(await subtle.sign(SIGN, priv, bytes)));
}
function fakeWindow({ search = '', flags = {} } = {}) {
  const w = { opened: [], replaced: [], saved: {}, ...flags };
  w.location = { search, href: 'https://play.example/prism/' + search };
  w.history = { state: null, replaceState(state, title, url) { w.replaced.push(url); } };
  w.open = (...a) => { w.opened.push(a); return null; };
  w.localStorage = { getItem: (k) => (k in w.saved ? w.saved[k] : null), setItem: (k, v) => { w.saved[k] = v; } };
  return w;
}
/** Boot the store the way main.js does: settings in PAY, flags on window, then Pay.init(ctx). */
async function boot({ provider = 'off', links = {}, keys = [], flags = {}, search = '', profile = null, now = NOW, help = '' } = {}) {
  Object.assign(PAY, { provider, links, keys, help });
  const w = fakeWindow({ search, flags });
  globalThis.window = w;
  const G = { profile: profile || E.upgradeProfile({ pid: 'buyer', xp: 0, skin: 'stock', slots: DEFAULT_SLOTS.slice() }) };
  const events = [], off = bus.on('econ', (e) => events.push(e));
  Pay.now = () => now;
  Pay.init({ G, bus, query: new URLSearchParams(search) });
  await Pay.ready;
  return { G, p: G.profile, w, events, off, setNow: (t) => { Pay.now = () => t; } };
}
function restore() {
  Object.assign(PAY, clone(SHIPPED.pay)); Object.assign(ADS, clone(SHIPPED.ads));
  delete globalThis.window;
  Pay.now = () => Date.now();
}
const savedProfile = (w) => JSON.parse(w.saved['prismtag2:profile'] || 'null');
const LINKS = { cash1: 'https://pay.example/b/stack', cash3: 'https://pay.example/b/vault', starter: 'https://pay.example/b/starter', double: 'https://pay.example/b/double' };

test.afterEach(restore);

// ------------------------------------------------------------------------------------------------ shipped state
test('shipped settings: the store and the ads are off and hold no private key', async () => {
  assert.equal(SHIPPED.pay.provider, 'off'); assert.equal(SHIPPED.ads.provider, 'off');
  for (const k of SHIPPED.pay.keys) { assert.ok(publicJwk(k), 'a key in PAY.keys is a usable public key'); assert.equal(Object.prototype.hasOwnProperty.call(typeof k === 'string' ? JSON.parse(k) : k, 'd'), false, 'never a private key'); }
  for (const k of ['provider', 'enabled', 'canRedeem']) assert.ok(k in Pay, 'Pay.' + k);
  for (const k of ['init', 'products', 'buy', 'redeem']) assert.equal(typeof Pay[k], 'function', 'Pay.' + k);
  const t = await boot(clone(SHIPPED.pay));
  assert.deepEqual([Pay.provider, Pay.enabled, Pay.canRedeem, Pay.linkCode], ['off', false, SHIPPED.pay.keys.length > 0, null]);
  assert.deepEqual(Pay.products(), []);
  const r = await Pay.buy('cash1');
  assert.deepEqual([r.ok, r.why], [false, 'off']);
  if (!SHIPPED.pay.keys.length) { const c = await Pay.redeem('PT1.abc.def'); assert.deepEqual([c.ok, c.why], [false, 'off']); }
  assert.equal(t.p.cash, E.START_CASH); assert.deepEqual(t.events, []); assert.deepEqual(t.w.opened, []);
  t.off();
});

test('no private key and no key file anywhere in the source or the build', () => {
  const hits = [], secret = /["']?\bd["']?\s*:\s*["'][A-Za-z0-9_-]{40,}["']/;
  const walk = (dir) => {
    for (const name of fs.readdirSync(dir)) {
      const f = path.join(dir, name), st = fs.statSync(f);
      if (st.isDirectory()) { walk(f); continue; }
      if (/\.jwk$|private.*\.(json|pem|key)$/i.test(name)) hits.push('key file: ' + f);
      else if (/\.(js|cjs|mjs|html|json|md)$/.test(name) && secret.test(fs.readFileSync(f, 'utf8'))) hits.push('private key text: ' + f);
    }
  };
  for (const d of ['src', 'tools', 'demo', 'dist', 'test']) if (fs.existsSync(path.join(ROOT, d))) walk(path.join(ROOT, d));
  assert.deepEqual(hits, []);
});

// ------------------------------------------------------------------------------------------------ providers
test('links: only products with a checkout page are listed, with price, bonus, owned and url', async () => {
  const t = await boot({ provider: 'links', links: LINKS });
  assert.deepEqual([Pay.provider, Pay.enabled], ['links', true]);
  const list = Pay.products();
  assert.deepEqual(list.map((x) => x.id), ['cash1', 'cash3', 'starter', 'double'], 'catalogue order, linked products only');
  for (const x of list) {
    const pr = E.product(x.id);
    assert.equal(x.url, LINKS[x.id]); assert.equal(x.name, pr.name); assert.equal(x.usd, pr.usd); assert.deepEqual(x.give, pr.give);
    assert.match(x.price, /^\$\d+\.\d\d$/); assert.equal(x.price, '$' + pr.usd.toFixed(2));
    assert.equal(x.bonus, E.packBonus(pr)); assert.equal(x.owned, false);
  }
  assert.equal(list[0].price, '$0.99'); assert.equal(list[0].bonus, 0); assert.ok(list[1].bonus > 0, 'a bigger pack shows its bonus');
  t.p.perks.starter = true;
  assert.deepEqual(Pay.products().map((x) => [x.id, x.owned]), [['cash1', false], ['cash3', false], ['starter', true], ['double', false]]);
  list[0].name = 'hacked'; assert.equal(E.product('cash1').name, 'Stack', 'the list is a copy');
  t.off();
});

test('links: buy opens the checkout page in a new tab and delivers nothing', async () => {
  const t = await boot({ provider: 'links', links: LINKS });
  const r = await Pay.buy('cash3');
  assert.deepEqual([r.ok, r.why, r.url, r.product.id], [false, 'pending', LINKS.cash3, 'cash3']);
  assert.ok(r.text.length > 0 && r.text.length < 90);
  assert.deepEqual(t.w.opened, [[LINKS.cash3, '_blank', 'noopener']]);
  assert.equal(t.p.cash, E.START_CASH, 'delivery is by code, never by opening a page');
  assert.deepEqual(t.events, []); assert.deepEqual(t.p.perks, {});
  // Not for sale: no link, unknown ids, hostile ids.
  for (const id of ['cash2', 'cash4', 'nope', '', null, undefined, '__proto__', 'constructor', 'toString', {}, ['cash1']]) {
    const x = await Pay.buy(id);
    assert.deepEqual([x.ok, x.why], [false, 'off'], 'buy ' + String(id));
  }
  // A one-time product you already have is not sold twice.
  t.p.perks.double = true;
  const again = await Pay.buy('double');
  assert.deepEqual([again.ok, again.why], [false, 'owned']);
  assert.equal(t.w.opened.length, 1, 'only the first call opened a page');
  // A browser that refuses to open the page.
  t.w.open = () => { throw new Error('blocked'); };
  const blocked = await Pay.buy('cash1');
  assert.deepEqual([blocked.ok, blocked.why, blocked.url], [false, 'blocked', LINKS.cash1]);
  t.off();
});

test('links: only real https pages count as a checkout link', async () => {
  const links = { cash1: 'javascript:alert(1)', cash2: 'http://pay.example/x', cash3: '//pay.example/x', cash4: 'https://pay.example/ok', starter: 42, double: 'https://pay.example/a b' };
  const t = await boot({ provider: 'links', links });
  assert.deepEqual(Pay.products().map((x) => x.id), ['cash4']);
  assert.equal((await Pay.buy('cash1')).why, 'off'); assert.deepEqual(t.w.opened, []);
  t.off();
  const none = await boot({ provider: 'links', links: { cash1: 'data:text/html,x' } });
  assert.deepEqual([Pay.provider, Pay.enabled, Pay.products().length], ['links', false, 0], 'nothing to sell = the store stays hidden');
  none.off();
  for (const junk of [null, undefined, 'x', 7, []]) { const j = await boot({ provider: 'links', links: junk }); assert.equal(Pay.enabled, false); j.off(); }
});

test('the sandbox is switched on only by window.__ptPayTest === true set before boot', async () => {
  const offCases = [
    { provider: 'test' }, { provider: 'test', search: '?pay=test' }, { provider: 'off', search: '?pay=test&test=1' }, { provider: 'links', links: LINKS, search: '?pay=test' },
    { provider: 'test', flags: { __ptPayTest: 'true' } }, { provider: 'test', flags: { __ptPayTest: 1 } }, { provider: 'test', flags: { __ptPayTest: {} } }, { provider: 'TEST' }, { provider: true },
  ];
  for (const c of offCases) {
    const t = await boot(c);
    assert.notEqual(Pay.provider, 'test', JSON.stringify(c));
    if (c.provider !== 'links') { assert.deepEqual([Pay.provider, Pay.enabled, Pay.products().length], ['off', false, 0], JSON.stringify(c)); assert.equal((await Pay.buy('cash1')).why, 'off'); }
    assert.equal(t.p.cash, E.START_CASH);
    t.off();
  }
  // Setting the flag after boot changes nothing.
  const late = await boot({ provider: 'off' });
  globalThis.window.__ptPayTest = true;
  assert.equal((await Pay.buy('cash1')).why, 'off'); assert.equal(late.p.cash, E.START_CASH);
  late.off();
});

test('sandbox: delivers at once, saves and tells everyone', async () => {
  const t = await boot({ flags: { __ptPayTest: true } });
  assert.deepEqual([Pay.provider, Pay.enabled], ['test', true]);
  assert.deepEqual(Pay.products().map((x) => x.id), E.PRODUCTS.map((x) => x.id));
  assert.ok(Pay.products().every((x) => x.url === ''));
  const r = await Pay.buy('cash2');
  assert.deepEqual([r.ok, r.product.id, r.got.cash], [true, 'cash2', 24000]);
  assert.equal(t.p.cash, E.START_CASH + 24000);
  assert.deepEqual(t.events, [{ why: 'store', cash: E.START_CASH + 24000 }]);
  assert.equal(savedProfile(t.w).cash, E.START_CASH + 24000, 'the profile was saved');
  assert.deepEqual(t.w.opened, [], 'no page is opened');
  const s = await Pay.buy('starter');
  assert.equal(s.ok, true); assert.deepEqual(s.got, { cash: 6000, items: ['b:volt', 'f:neon'], boosts: { armor: 3 } });
  assert.ok(E.owns(t.p, 'b:volt') && E.owns(t.p, 'f:neon')); assert.equal(E.stock(t.p, 'armor'), 3);
  assert.equal(Pay.products().find((x) => x.id === 'starter').owned, true);
  const twice = await Pay.buy('starter');
  assert.deepEqual([twice.ok, twice.why], [false, 'owned']);
  assert.equal(t.p.cash, E.START_CASH + 30000); assert.equal(t.events.length, 2);
  assert.equal((await Pay.buy('double')).ok, true); assert.equal(t.p.perks.double, true);
  for (const id of ['nope', '__proto__', null]) assert.equal((await Pay.buy(id)).ok, false);
  assert.equal(t.p.log[0].k, 'store');
  t.off();
});

// ------------------------------------------------------------------------------------------------ the code format
test('codes: the text form survives copy and paste', async () => {
  const k = await keyPair(), code = await makeCode(k.priv, 'cash1', { serial: 'abcDEF12345_-', expires: '2027-01-31' });
  assert.match(code, /^PT1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{86}$/);
  assert.ok(code.length < 200, 'short enough to paste (' + code.length + ')');
  assert.equal(encodeURIComponent(code), code, 'safe in a link as it is');
  const c = parseCode(code);
  assert.deepEqual([c.productId, c.serial, c.expires, c.signature.length], ['cash1', 'abcDEF12345_-', '2027-01-31', 64]);
  const mid = Math.floor(code.length / 2);
  const variants = [
    '  ' + code + '\n', code.slice(0, 20) + ' ' + code.slice(20, mid) + '\r\n' + code.slice(mid), code.replace(/(.{8})/g, '$1 '), '\t' + code.split('').join('\u200b'),
    '"' + code + '"', 'Your code: ' + code + '.', 'pt1' + code.slice(3), PLAY_URL + '?code=' + code, PLAY_URL + '?test=1&code=' + code + '&x=1#top', '<' + code + '>',
    'Thanks for buying Prism Tag cash!\nYour code is ' + code + '\nHave fun.', code + ' (enter it in the shop)', 'Code:' + code + ',', PLAY_URL + '#code=' + code,
  ];
  for (const v of variants) {
    const got = parseCode(v);
    assert.ok(got, 'reads: ' + JSON.stringify(v.slice(0, 40)));
    assert.deepEqual([got.productId, got.serial, got.expires], ['cash1', 'abcDEF12345_-', '2027-01-31']);
    assert.deepEqual([...got.signature], [...c.signature]);
    assert.equal(cleanCode(v), code, 'every spelling cleans to the same text');
  }
  assert.equal(parseCode(await makeCode(k.priv, 'cash1')).expires, null, 'no expiry = it does not run out');
});

test('codes: everything that is not a code is turned away without a crash', () => {
  const sig = toB64(new Uint8Array(64)), pay = (o) => toB64(new TextEncoder().encode(typeof o === 'string' ? o : JSON.stringify(o)));
  const junk = [
    null, undefined, 0, 42, true, {}, [], () => 1, '', ' ', 'hello', 'PT1', 'PT1.', 'PT1..', 'PT1.a.b', 'PT2.' + pay({ p: 'cash1', s: 'serial000001' }) + '.' + sig,
    'PT1.' + pay({ p: 'cash1', s: 'serial000001' }), 'PT1.' + pay({ p: 'cash1', s: 'serial000001' }) + '.' + sig + '.' + sig,
    'PT1.' + pay({ p: 'cash1', s: 'serial000001' }) + '.' + toB64(new Uint8Array(63)), 'PT1.' + pay({ p: 'cash1', s: 'serial000001' }) + '.' + toB64(new Uint8Array(32)),
    'PT1.' + pay('not json') + '.' + sig, 'PT1.' + pay('null') + '.' + sig, 'PT1.' + pay('[1,2]') + '.' + sig, 'PT1.' + pay('"cash1"') + '.' + sig,
    'PT1.' + pay({ s: 'serial000001' }) + '.' + sig, 'PT1.' + pay({ p: 'cash1' }) + '.' + sig, 'PT1.' + pay({ p: 7, s: 'serial000001' }) + '.' + sig, 'PT1.' + pay({ p: '', s: 'serial000001' }) + '.' + sig,
    'PT1.' + pay({ p: 'cash1', s: 'short' }) + '.' + sig, 'PT1.' + pay({ p: 'cash1', s: 'has space 1234' }) + '.' + sig, 'PT1.' + pay({ p: 'cash1', s: '__proto__' }) + '.' + sig,
    'PT1.' + pay({ p: 'cash1', s: 'x'.repeat(33) }) + '.' + sig, 'PT1.' + pay({ p: 'cash1', s: ['serial000001'] }) + '.' + sig,
    'PT1.' + pay({ p: 'cash1', s: 'serial000001', e: 'tomorrow' }) + '.' + sig, 'PT1.' + pay({ p: 'cash1', s: 'serial000001', e: '2027-02-30' }) + '.' + sig,
    'PT1.' + pay({ p: 'cash1', s: 'serial000001', e: 20270131 }) + '.' + sig, 'PT1.' + pay({ p: 'cash1', s: 'serial000001', e: null }) + '.' + sig,
    'PT1.' + toB64(new Uint8Array([0xff, 0xfe, 0xfd])) + '.' + sig, 'PT1.' + pay({ p: 'x'.repeat(600), s: 'serial000001' }) + '.' + sig, 'A'.repeat(100000),
  ];
  for (const j of junk) assert.equal(parseCode(j), null, 'not a code: ' + String(j).slice(0, 60));
  assert.equal(fromB64('a'), null); assert.equal(fromB64('ab+/'), null); assert.equal(fromB64(''), null); assert.equal(fromB64(null), null);
  assert.deepEqual([...fromB64(toB64(new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255])))], [0, 1, 2, 250, 251, 252, 253, 254, 255]);
  assert.throws(() => codePayload('cash1', 'bad serial!')); assert.throws(() => codePayload('', 'serial000001')); assert.throws(() => codePayload('cash1', '__proto__'));
  assert.throws(() => codePayload('cash1', 'serial000001', '31-01-2027')); assert.throws(() => codePayload('cash1', 'serial000001', '2027-13-01'));
  assert.deepEqual(Object.keys(Object.prototype), []);
});

test('keys: only public P-256 keys are usable; a private key is refused', async () => {
  const k = await keyPair();
  assert.deepEqual(publicJwk(k.pub), k.pub);
  assert.deepEqual(publicJwk(JSON.stringify(k.pub)), k.pub, 'the one-line text form works too');
  assert.deepEqual(publicJwk({ ...k.pub, ext: true, key_ops: ['verify'], alg: 'ES256' }), k.pub, 'extra public fields are dropped');
  assert.equal(publicJwk(k.privJwk), null, 'a key with "d" is a private key');
  assert.equal(publicJwk({ ...k.pub, d: '' }), null);
  for (const junk of [null, undefined, '', 'x', '{', 7, [], {}, { kty: 'RSA', n: 'x', e: 'AQAB' }, { ...k.pub, crv: 'P-384' }, { ...k.pub, x: 'short' }, { ...k.pub, y: undefined }, { ...k.pub, x: k.pub.x + 'AAAA' }, { ...k.pub, x: '!!!' }]) {
    assert.equal(publicJwk(junk), null, 'not a key: ' + JSON.stringify(junk));
  }
  // canRedeem follows the keys, whatever the store provider is.
  for (const [keys, want] of [[[], false], [[k.pub], true], [[JSON.stringify(k.pub)], true], [['junk', null, {}, k.pub], true], [[k.privJwk], false], [['junk', {}], false], [null, false], ['x', false],
    [[{ kty: 'EC', crv: 'P-256', x: toB64(new Uint8Array(32).fill(1)), y: toB64(new Uint8Array(32).fill(2)) }], false]]) {
    const t = await boot({ keys });
    assert.equal(Pay.canRedeem, want, 'keys ' + JSON.stringify(keys).slice(0, 80)); assert.equal(Pay.enabled, false);
    t.off();
  }
});

test('keys: starting again right away keeps the newer settings', async () => {
  const k = await keyPair(), bad = { kty: 'EC', crv: 'P-256', x: toB64(new Uint8Array(32).fill(1)), y: toB64(new Uint8Array(32).fill(2)) };
  globalThis.window = fakeWindow();
  const G = { profile: E.upgradeProfile({ pid: 'again' }) };
  Object.assign(PAY, { keys: [bad] }); Pay.init({ G, bus }); const first = Pay.ready;      // looks like a key, is not a point on the curve
  Object.assign(PAY, { keys: [k.pub] }); Pay.init({ G, bus });                              // ...and the page starts the store again at once
  await first; await Pay.ready;
  assert.equal(Pay.canRedeem, true, 'the answer about the old keys does not switch the new ones off');
  assert.equal((await Pay.redeem(await makeCode(k.priv, 'cash1'))).ok, true);
  Object.assign(PAY, { keys: [k.pub] }); Pay.init({ G, bus }); const good = Pay.ready;
  Object.assign(PAY, { keys: [bad] }); Pay.init({ G, bus });
  await good; await Pay.ready;
  assert.equal(Pay.canRedeem, false);
  assert.equal((await Pay.redeem(await makeCode(k.priv, 'cash1'))).why, 'off');
});

// ------------------------------------------------------------------------------------------------ redeeming
test('redeem: a good code delivers once, is remembered and saved', async () => {
  const k = await keyPair(), t = await boot({ keys: [k.pub] });
  assert.deepEqual([Pay.provider, Pay.enabled, Pay.canRedeem], ['off', false, true], 'codes work without a store');
  const code = await makeCode(k.priv, 'cash3', { serial: 'gift00000001' });
  const seen = await Pay.check(code);
  assert.deepEqual([seen.ok, seen.product.id, seen.expires], [true, 'cash3', null]);
  assert.equal(t.p.cash, E.START_CASH, 'looking at a code does not use it'); assert.deepEqual(t.p.codes, {});
  const r = await Pay.redeem(code);
  assert.deepEqual([r.ok, r.product.id, r.got.cash], [true, 'cash3', 55000]);
  assert.equal(t.p.cash, E.START_CASH + 55000);
  assert.deepEqual(t.p.codes, { gift00000001: true });
  assert.deepEqual(t.events, [{ why: 'code', cash: E.START_CASH + 55000 }]);
  assert.deepEqual([t.p.log[0].k, t.p.log[0].id, t.p.log[0].c], ['code', 'cash3', 55000]);
  const saved = savedProfile(t.w);
  assert.equal(saved.cash, E.START_CASH + 55000); assert.deepEqual(saved.codes, { gift00000001: true }, 'the used code is in the save');
  assert.deepEqual(E.upgradeProfile(clone(saved)).codes, { gift00000001: true }, 'and it survives a reload');
  // Again, in any spelling: used.
  for (const again of [code, ' ' + code + ' ', code.replace(/(.{10})/g, '$1\n'), PLAY_URL + '?code=' + code, 'pt1' + code.slice(3)]) {
    const x = await Pay.redeem(again);
    assert.deepEqual([x.ok, x.why], [false, 'used']); assert.ok(x.text.length > 0);
  }
  assert.equal((await Pay.check(code)).why, 'used');
  assert.equal(t.p.cash, E.START_CASH + 55000); assert.equal(t.events.length, 1);
  // The same serial signed again (a second copy of the code) is the same code.
  const copy = await makeCode(k.priv, 'cash4', { serial: 'gift00000001' });
  assert.equal((await Pay.redeem(copy)).why, 'used');
  // Another code for the same product is new money.
  assert.equal((await Pay.redeem(await makeCode(k.priv, 'cash3'))).ok, true);
  assert.equal(t.p.cash, E.START_CASH + 110000);
  t.off();
});

test('redeem: every refusal has its reason and gives nothing', async () => {
  const k = await keyPair(), other = await keyPair(), t = await boot({ keys: [k.pub] });
  const untouched = () => { assert.equal(t.p.cash, E.START_CASH); assert.deepEqual(t.p.codes, {}); assert.deepEqual(t.events, []); assert.equal(t.w.saved['prismtag2:profile'], undefined); };
  const good = await makeCode(k.priv, 'cash1'), parts = good.split('.');
  const refuse = async (code, why, label) => { const r = await Pay.redeem(code); assert.deepEqual([r.ok, r.why], [false, why], label); assert.equal(typeof r.text, 'string'); assert.ok(r.text.length > 5 && r.text.length < 90, label + ': a short plain line'); untouched(); };

  // bad: not a code, or not signed by the owner.
  for (const j of [null, undefined, '', '   ', 'hello', 12345, {}, [], 'PT1.x.y', 'A'.repeat(5000)]) await refuse(j, 'bad', 'junk ' + String(j).slice(0, 20));
  await refuse(await makeCode(other.priv, 'cash4'), 'bad', 'signed with a key the game does not know');
  const swapped = toB64(new TextEncoder().encode(JSON.stringify({ p: 'cash4', s: parseCode(good).serial })));
  await refuse('PT1.' + swapped + '.' + parts[2], 'bad', 'a bigger product under an old signature');
  const reSerial = toB64(new TextEncoder().encode(JSON.stringify({ p: 'cash1', s: 'another00001' })));
  await refuse('PT1.' + reSerial + '.' + parts[2], 'bad', 'a new serial under an old signature');
  const sig = fromB64(parts[2]); sig[10] ^= 1;
  await refuse('PT1.' + parts[1] + '.' + toB64(sig), 'bad', 'one bit of the signature flipped');
  await refuse('PT1.' + parts[1] + '.' + toB64(new Uint8Array(64)), 'bad', 'an empty signature');
  await refuse('PT1.' + parts[1] + '.' + toB64(new Uint8Array(64).fill(255)), 'bad', 'a signature out of range');
  // bad: properly signed, but for something this game does not sell.
  for (const id of ['nope', 'b:volt', '__proto__', 'constructor', 'toString', 'CASH1']) await refuse(await makeCode(k.priv, id), 'bad', 'unknown product ' + id);

  // expired: the day after the last valid day (the player's own calendar day).
  const dated = await makeCode(k.priv, 'cash1', { expires: '2026-12-21' });
  await refuse(dated, 'expired', 'ran out yesterday');
  assert.equal((await Pay.check(dated)).why, 'expired');
  t.setNow(at(2031, 1, 1)); await refuse(await makeCode(k.priv, 'cash1', { expires: '2030-12-31' }), 'expired', 'ran out last year'); t.setNow(NOW);

  // owned: a one-time product the player already has. The code is not used up.
  t.p.perks.double = true;
  const dbl = await makeCode(k.priv, 'double', { serial: 'double000001' });
  await refuse(dbl, 'owned', 'Double Cash twice');
  delete t.p.perks.double;

  // off: no key, no profile.
  const noKeys = await boot({ keys: [] });
  for (const c of [good, 'junk', null]) { const r = await Pay.redeem(c); assert.deepEqual([r.ok, r.why], [false, 'off']); }
  assert.equal((await Pay.check(good)).why, 'off');
  assert.equal(noKeys.p.cash, E.START_CASH); noKeys.off();
  Object.assign(PAY, { keys: [k.pub] }); Pay.init({ G: { profile: null }, bus }); await Pay.ready;
  assert.equal((await Pay.redeem(good)).why, 'off', 'no profile to deliver to');
  Pay.init(null); await Pay.ready;
  assert.equal((await Pay.redeem(good)).why, 'off'); assert.equal((await Pay.buy('cash1')).why, 'off'); assert.deepEqual(Pay.products(), []);
  t.off();
});

test('redeem: the last valid day still works, at any hour', async () => {
  const k = await keyPair();
  for (const hour of [0, 12, 23]) {
    const t = await boot({ keys: [k.pub], now: at(2026, 12, 31, hour) });
    const r = await Pay.redeem(await makeCode(k.priv, 'cash1', { expires: '2026-12-31' }));
    assert.equal(r.ok, true, 'hour ' + hour); t.off();
  }
  const t = await boot({ keys: [k.pub], now: at(2027, 1, 1, 0) });
  assert.equal((await Pay.redeem(await makeCode(k.priv, 'cash1', { expires: '2026-12-31' }))).why, 'expired', 'midnight ends it');
  // A used code says "used" even after it has run out.
  const c = await makeCode(k.priv, 'cash1', { expires: '2027-01-05' });
  assert.equal((await Pay.redeem(c)).ok, true); t.setNow(at(2027, 2, 1));
  assert.equal((await Pay.redeem(c)).why, 'used');
  t.off();
});

test('redeem: one-time products, and a refused code stays usable for someone else', async () => {
  const k = await keyPair(), t = await boot({ keys: [k.pub] });
  const a = await makeCode(k.priv, 'starter', { serial: 'starter00001' }), b = await makeCode(k.priv, 'starter', { serial: 'starter00002' });
  const r = await Pay.redeem(a);
  assert.equal(r.ok, true); assert.deepEqual(r.got, { cash: 6000, items: ['b:volt', 'f:neon'], boosts: { armor: 3 } });
  assert.equal(t.p.perks.starter, true);
  const second = await Pay.redeem(b);
  assert.deepEqual([second.ok, second.why, second.product.id], [false, 'owned', 'starter']);
  assert.deepEqual(t.p.codes, { starter00001: true }, 'the second code was not used up');
  assert.equal(t.p.cash, E.START_CASH + 6000);
  const pack = await makeCode(k.priv, 'cash1', { serial: 'stack0000001' });
  assert.equal((await Pay.redeem(pack)).ok, true);
  t.off();
  // Honest limit (SPEC 12.6): there is no server, so "once" means once per device.
  const friend = await boot({ keys: [k.pub], profile: E.upgradeProfile({ pid: 'friend', xp: 0 }) });
  assert.equal((await Pay.redeem(b)).ok, true, 'the unused code works for a friend');
  assert.equal((await Pay.redeem(a)).why, 'owned', 'one starter pack per player');
  assert.equal((await Pay.redeem(pack)).ok, true, 'a used code works again on another device: codes are not counted anywhere');
  assert.equal(friend.p.cash, E.START_CASH + 6000 + 4000);
  friend.off();
});

test('redeem: a double tap pays once', async () => {
  const k = await keyPair(), t = await boot({ keys: [k.pub] });
  const code = await makeCode(k.priv, 'cash2');
  const results = await Promise.all([Pay.redeem(code), Pay.redeem(code), Pay.redeem(' ' + code), Pay.redeem(code)]);
  assert.deepEqual(results.map((r) => r.ok || r.why).sort(), [true, 'used', 'used', 'used'].sort());
  assert.equal(t.p.cash, E.START_CASH + 24000); assert.equal(t.events.length, 1);
  const s = await makeCode(k.priv, 'starter');
  const both = await Promise.all([Pay.redeem(s), Pay.redeem(await makeCode(k.priv, 'starter'))]);
  assert.deepEqual(both.map((r) => r.ok || r.why).sort(), [true, 'owned'].sort());
  assert.equal(E.stock(t.p, 'armor'), 3);
  t.off();
});

test('redeem: any of the configured keys signs, in any order, next to junk entries', async () => {
  const a = await keyPair(), b = await keyPair(), c = await keyPair();
  const t = await boot({ keys: ['junk', a.privJwk, JSON.stringify(a.pub), null, b.pub] });
  assert.equal(Pay.canRedeem, true);
  assert.equal((await Pay.redeem(await makeCode(a.priv, 'cash1'))).ok, true, 'first key');
  assert.equal((await Pay.redeem(await makeCode(b.priv, 'cash1'))).ok, true, 'second key (the owner can change keys and old codes keep working)');
  assert.equal((await Pay.redeem(await makeCode(c.priv, 'cash1'))).why, 'bad', 'a key that is not in the list');
  assert.equal(t.p.cash, E.START_CASH + 8000);
  t.off();
  // A private key pasted into the settings by mistake is never used.
  const mistake = await boot({ keys: [c.privJwk] });
  assert.equal(Pay.canRedeem, false); assert.equal((await Pay.redeem(await makeCode(c.priv, 'cash1'))).why, 'off');
  mistake.off();
});

test('redeem: the cash cap, a full code list and a broken code list', async () => {
  const k = await keyPair(), t = await boot({ keys: [k.pub] });
  t.p.cash = E.CASH_CAP - 100;
  const r = await Pay.redeem(await makeCode(k.priv, 'cash4'));
  assert.deepEqual([r.ok, r.got.cash, t.p.cash], [true, 100, E.CASH_CAP], 'the result says what really arrived');
  for (const junk of [null, undefined, 'x', 7, []]) {
    t.p.codes = junk; t.p.cash = 0;
    assert.equal((await Pay.redeem(await makeCode(k.priv, 'cash1'))).ok, true, 'codes = ' + JSON.stringify(junk));
    assert.equal(Object.keys(t.p.codes).length, 1);
  }
  t.p.codes = {}; for (let i = 0; i < E.MAX_CODES; i++) t.p.codes['old' + String(i).padStart(9, '0')] = true;
  t.p.cash = 0;
  const full = await Pay.redeem(await makeCode(k.priv, 'cash1'));
  assert.deepEqual([full.ok, full.why, t.p.cash], [false, 'full', 0], 'no code is ever forgotten, so no more are taken');
  assert.equal(Object.keys(E.upgradeProfile(clone(t.p)).codes).length, E.MAX_CODES);
  t.off();
});

test('a code on the game link is offered, never redeemed on its own, and leaves the address bar when it is settled', async () => {
  const k = await keyPair(), code = await makeCode(k.priv, 'cash1');
  const t = await boot({ keys: [k.pub], search: '?code=' + code });
  assert.equal(Pay.linkCode, code);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(t.p.cash, E.START_CASH, 'nothing happens until the player says so'); assert.deepEqual(t.events, []); assert.deepEqual(t.w.replaced, []);
  assert.equal((await Pay.check(Pay.linkCode)).product.id, 'cash1');
  assert.equal(Pay.linkCode, code, 'looking does not settle it');
  assert.equal((await Pay.redeem(Pay.linkCode)).ok, true);
  assert.equal(Pay.linkCode, null); assert.deepEqual(t.w.replaced, ['/prism/']);
  t.off();
  // Other parameters stay; a refused code is settled too.
  const used = await boot({ keys: [k.pub], search: '?test=1&code=' + code + '&x=2', profile: t.p });
  assert.equal(Pay.linkCode, code);
  assert.equal((await Pay.redeem('  ' + code)).why, 'used');
  assert.equal(Pay.linkCode, null); assert.deepEqual(used.w.replaced, ['/prism/?test=1&x=2']);
  used.off();
  // Typing a different code leaves the link's code on offer.
  const two = await boot({ keys: [k.pub], search: '?code=' + (await makeCode(k.priv, 'cash2')) });
  const mine = Pay.linkCode;
  assert.equal((await Pay.redeem(await makeCode(k.priv, 'cash1'))).ok, true);
  assert.equal(Pay.linkCode, mine); assert.deepEqual(two.w.replaced, []);
  two.off();
  // Not a code: nothing to offer. Without keys it is still read (the shop decides what to show).
  for (const search of ['', '?code=', '?code=hello', '?code=PT1.x.y', '?pay=test', '?code=' + 'A'.repeat(3000)]) { const n = await boot({ keys: [k.pub], search }); assert.equal(Pay.linkCode, null, search.slice(0, 30)); n.off(); }
  // The address bar is used when main.js gave no query object.
  Object.assign(PAY, { keys: [k.pub] }); globalThis.window = fakeWindow({ search: '?code=' + code });
  Pay.init({ G: { profile: E.upgradeProfile({ pid: 'z' }) }, bus }); await Pay.ready;
  assert.equal(Pay.linkCode, code);
});

// ------------------------------------------------------------------------------------------------ tools/codes.cjs
const run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { encoding: 'utf8', cwd: ROOT });

test('codes tool: keys, make, check, and its codes redeem in the game', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pt-keys-'));
  assert.ok(path.relative(ROOT, dir).startsWith('..'), 'the key folder is outside the project');
  try {
    const keys = run('keys', path.join(dir, 'k'));
    assert.equal(keys.status, 0, keys.stderr);
    const privFile = path.join(dir, 'k', 'private.jwk'), pubFile = path.join(dir, 'k', 'public.jwk');
    const priv = JSON.parse(fs.readFileSync(privFile, 'utf8')), pub = JSON.parse(fs.readFileSync(pubFile, 'utf8'));
    assert.equal(typeof priv.d, 'string'); assert.deepEqual(Object.keys(pub).sort(), ['crv', 'kty', 'x', 'y']);
    if (process.platform !== 'win32') assert.equal(fs.statSync(privFile).mode & 0o077, 0, 'only the owner can read the private key');
    const line = keys.stdout.trim().split('\n').pop();
    assert.deepEqual(JSON.parse(line), pub, 'the last line is the public key to paste into PAY.keys');
    assert.ok(!keys.stdout.includes(priv.d), 'the private part is never printed');
    // A second run never overwrites a key.
    const again = run('keys', path.join(dir, 'k'));
    assert.notEqual(again.status, 0); assert.deepEqual(JSON.parse(fs.readFileSync(privFile, 'utf8')), priv);

    const made = run('make', privFile, 'cash2', '3');
    assert.equal(made.status, 0, made.stderr);
    const codes = [...made.stdout.matchAll(/^Code: (\S+)$/gm)].map((m) => m[1]), links = [...made.stdout.matchAll(/^Link: (\S+)$/gm)].map((m) => m[1]);
    assert.equal(codes.length, 3); assert.equal(new Set(codes).size, 3); assert.equal(new Set(codes.map((c) => parseCode(c).serial)).size, 3, 'every code has its own serial');
    assert.deepEqual(links, codes.map((c) => PLAY_URL + '?code=' + c));
    assert.ok(!made.stdout.includes(priv.d));
    const dated = run('make', privFile, 'starter', '1', '--expires', '2099-01-01');
    assert.equal(dated.status, 0, dated.stderr);
    const datedCode = /^Code: (\S+)$/m.exec(dated.stdout)[1];
    assert.equal(parseCode(datedCode).expires, '2099-01-01');

    // The game takes them: pasted, and from the link.
    const t = await boot({ keys: [line] });
    assert.equal(Pay.canRedeem, true);
    assert.equal((await Pay.redeem(codes[0])).ok, true);
    assert.equal((await Pay.redeem(links[1])).ok, true, 'a pasted link works like its code');
    assert.equal(t.p.cash, E.START_CASH + 48000);
    assert.equal((await Pay.redeem(codes[0])).why, 'used');
    const linked = await boot({ keys: [pub], search: new URL(links[2]).search, profile: t.p });
    assert.equal(Pay.linkCode, codes[2]); assert.equal((await Pay.redeem(Pay.linkCode)).ok, true); assert.equal(linked.p.cash, E.START_CASH + 72000);
    assert.equal((await Pay.redeem(datedCode)).ok, true); assert.equal(linked.p.perks.starter, true);
    linked.setNow(at(2099, 1, 2));
    const late = await boot({ keys: [pub], now: at(2099, 1, 2) });
    assert.equal((await Pay.redeem(datedCode)).why, 'expired');
    late.off(); linked.off(); t.off();

    // check says what a code is.
    const ok = run('check', pubFile, codes[0]);
    assert.equal(ok.status, 0, ok.stdout + ok.stderr); assert.match(ok.stdout, /Case/); assert.match(ok.stdout, /yes, by this key/); assert.match(ok.stdout, /can be redeemed/);
    const spaced = run('check', pubFile, ...codes[1].match(/.{1,40}/g));
    assert.equal(spaced.status, 0, 'a code broken into pieces still reads');
    const tampered = codes[0].slice(0, -4) + (codes[0].endsWith('AAAA') ? 'BBBB' : 'AAAA');
    const bad = run('check', pubFile, tampered);
    assert.equal(bad.status, 1); assert.match(bad.stdout, /NO/); assert.match(bad.stdout, /will be refused/);
    assert.equal(run('check', pubFile, 'hello').status, 1);
    fs.mkdirSync(path.join(dir, 'other')); assert.equal(run('keys', path.join(dir, 'other')).status, 0);
    const foreign = run('check', path.join(dir, 'other', 'public.jwk'), codes[0]);
    assert.equal(foreign.status, 1, 'another key did not sign it'); assert.match(foreign.stdout, /NO/);

    // Mistakes are refused with a plain line.
    for (const [args, re] of [
      [['make', pubFile, 'cash1', '1'], /public key/], [['make', privFile, 'nope', '1'], /Unknown product/], [['make', privFile, 'cash1', '0'], /whole number/],
      [['make', privFile, 'cash1', '1.5'], /whole number/], [['make', privFile, 'cash1', '1001'], /whole number/], [['make', privFile, 'cash1', '1', '--expires', '2020-01-01'], /passed/],
      [['make', privFile, 'cash1', '1', '--expires', 'soon'], /day like/], [['make', privFile, 'cash1', '1', 'extra'], /usage/], [['make', path.join(dir, 'missing.jwk'), 'cash1', '1'], /Cannot read/],
      [['make'], /usage/], [['check', pubFile], /usage/], [[], /usage/], [['what'], /usage/],
    ]) {
      const r = run(...args);
      assert.equal(r.status, 2, args.join(' ')); assert.match(r.stderr, re, args.join(' ')); assert.equal(r.stdout.includes('Code: '), false);
    }
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

test('codes tool: never writes a key into the project', () => {
  const before = execFileSync('find', [ROOT, '-name', '*.jwk', '-not', '-path', '*/node_modules/*'], { encoding: 'utf8' });
  for (const where of ['.', 'src', 'tools/keys', '.tmp/keys', 'dist', path.join(ROOT, 'vendor', 'k'), path.join(ROOT, 'src', '..', 'secret')]) {
    const r = run('keys', where);
    assert.equal(r.status, 2, where); assert.match(r.stderr, /outside the game folder/);
  }
  assert.equal(execFileSync('find', [ROOT, '-name', '*.jwk', '-not', '-path', '*/node_modules/*'], { encoding: 'utf8' }), before);
  for (const d of ['tools/keys', '.tmp/keys', 'secret', 'vendor/k']) assert.equal(fs.existsSync(path.join(ROOT, d)), false, d + ' was not created');
});

// ------------------------------------------------------------------------------------------------ ads
/** A clock the test moves by hand. */
function fakeClock() {
  const c = { t: 1e6, timers: [], id: 0 };
  c.now = () => c.t;
  c.setTimeout = (fn, ms) => { const id = ++c.id; c.timers.push({ id, at: c.t + ms, fn }); return id; };
  c.clearTimeout = (id) => { c.timers = c.timers.filter((x) => x.id !== id); };
  c.tick = (ms) => { const end = c.t + ms; for (;;) { const due = c.timers.filter((x) => x.at <= end).sort((a, b) => a.at - b.at)[0]; if (!due) break; c.timers = c.timers.filter((x) => x !== due); c.t = due.at; due.fn(); } c.t = end; };
  return c;
}
/** A small stand-in for Google Publisher Tag: the calls ads.js makes are logged, the test plays the events. */
function fakeGpt(win, { nullSlot = false } = {}) {
  const g = { log: [], slots: [], listeners: {}, nullSlot, loaded: false };
  const pub = { addEventListener(name, fn) { (g.listeners[name] = g.listeners[name] || []).push(fn); g.log.push('listen:' + name); } };
  g.load = () => {                                   // the script arrives: queued commands run, later ones run at once
    const tag = win.googletag, queued = tag.cmd.slice();
    Object.assign(tag, {
      apiReady: true, enums: { OutOfPageFormat: { REWARDED: 4, INTERSTITIAL: 5 } }, pubads: () => pub,
      defineOutOfPageSlot(unit, format) { g.log.push('define:' + unit + ':' + format); if (g.nullSlot) return null; const slot = { n: g.slots.length + 1, addService(s) { assert.equal(s, pub); g.log.push('service'); return slot; } }; g.slots.push(slot); return slot; },
      enableServices() { g.log.push('enable'); }, display(slot) { g.log.push('display:' + slot.n); }, destroySlots(list) { g.log.push('destroy:' + list.map((s) => s.n).join()); return true; },
    });
    tag.cmd = { push: (fn) => { fn(); return 1; } };
    g.loaded = true;
    for (const fn of queued) fn();
  };
  g.fire = (name, ev) => { for (const fn of g.listeners[name] || []) fn(ev); };
  g.count = (prefix) => g.log.filter((x) => x.startsWith(prefix)).length;
  g.last = () => g.slots[g.slots.length - 1];
  /** Google says the ad for the newest slot is loaded. Returns the event (shown counts makeRewardedVisible calls). */
  g.ready = (slot = g.last()) => { const ev = { slot, shown: 0, makeRewardedVisible() { ev.shown++; return true; } }; g.fire('rewardedSlotReady', ev); return ev; };
  return g;
}
function fakeDoc() {
  const d = { scripts: [], body: { children: [], appendChild(el) { el.parentNode = d.body; d.body.children.push(el); }, removeChild(el) { d.body.children = d.body.children.filter((x) => x !== el); el.parentNode = null; } } };
  d.createElement = (tag) => ({ tag, style: {}, setAttribute() {} });
  d.head = { appendChild(el) { d.scripts.push(el); } };
  return d;
}
function bootAds({ provider = 'off', unit = '', flags = {}, nullSlot = false } = {}) {
  Object.assign(ADS, { provider, unit });
  const clock = fakeClock(), win = { ...flags }, doc = fakeDoc(), gpt = fakeGpt(win, { nullSlot }), events = [];
  const off = bus.on('ads', (e) => events.push(e.ready));
  Ads.init({ bus }, { win, doc, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  return { clock, win, doc, gpt, events, off, phase: (to) => bus.emit('phase', { from: 'x', to }) };
}
const UNIT = '/1234567/prism_rewarded';
const settled = async (promise) => { let done = false, value; promise.then((v) => { done = true; value = v; }); for (let i = 0; i < 5; i++) await Promise.resolve(); return { done, value }; };

test('ads: off by default, and nothing is loaded', async () => {
  for (const k of ['init', 'ready', 'rewarded']) assert.equal(typeof Ads[k], 'function'); assert.ok('provider' in Ads);
  for (const c of [clone(SHIPPED.ads), { provider: 'off', unit: UNIT }, { provider: 'gpt', unit: '' }, { provider: 'gpt', unit: 'not a unit' }, { provider: 'gpt', unit: 'https://evil.example/x.js' },
    { provider: 'test' }, { provider: 'test', flags: { __ptAdsTest: 'true' } }, { provider: 'test', flags: { __ptAdsTest: 1 } }, { provider: 'GPT', unit: UNIT }, { provider: null, unit: null }]) {
    const t = bootAds(c);
    assert.equal(Ads.provider, 'off', JSON.stringify(c)); assert.equal(Ads.ready(), false);
    assert.deepEqual(await Ads.rewarded(), { ok: false, why: 'off' });
    assert.deepEqual(t.doc.scripts, [], 'no script'); assert.equal(t.win.googletag, undefined); assert.deepEqual(t.clock.timers, []);
    t.phase('play'); t.phase('end'); assert.deepEqual(t.doc.scripts, []);
    t.off();
  }
});

test('ads: the stand-in runs 3 seconds, then grants; only the boot flag switches it on', async () => {
  const t = bootAds({ flags: { __ptAdsTest: true } });
  assert.equal(Ads.provider, 'test'); assert.equal(Ads.ready(), true); assert.deepEqual(t.doc.scripts, [], 'the stand-in loads nothing');
  const first = Ads.rewarded();
  assert.equal(Ads.ready(), false, 'not offered again while one runs');
  assert.equal(t.doc.body.children.length, 1, 'something is on screen'); assert.equal(t.doc.body.children[0].textContent, 'Test ad');
  assert.deepEqual(await Ads.rewarded(), { ok: false, why: 'busy' }, 'never two at once');
  t.clock.tick(2999); assert.equal((await settled(first)).done, false, 'not before 3 seconds');
  t.clock.tick(1); assert.deepEqual(await first, { ok: true });
  assert.equal(t.doc.body.children.length, 0); assert.equal(Ads.ready(), true);
  const second = Ads.rewarded(); t.clock.tick(AD_TIMES.test); assert.deepEqual(await second, { ok: true });
  assert.deepEqual(t.events, [true, false, true, false, true], 'screens hear when an offer comes and goes');
  t.off();
  // A page without a body still works.
  Object.assign(ADS, { provider: 'off', unit: '' });
  const clock = fakeClock(); Ads.init({ bus }, { win: { __ptAdsTest: true }, doc: null, now: clock.now, setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  const bare = Ads.rewarded(); clock.tick(3000); assert.deepEqual(await bare, { ok: true });
});

test('ads (fake Google tag): the script is loaded only for gpt, and one ad is fetched when a match starts', async () => {
  const t = bootAds({ provider: 'gpt', unit: UNIT });
  assert.equal(Ads.provider, 'gpt');
  assert.equal(t.doc.scripts.length, 1); assert.equal(t.doc.scripts[0].src, GPT_URL); assert.equal(t.doc.scripts[0].async, true);
  assert.equal(GPT_URL, 'https://securepubads.g.doubleclick.net/tag/js/gpt.js');
  assert.equal(Ads.ready(), false);
  assert.deepEqual(await Ads.rewarded(), { ok: false, why: 'none' }, 'asked before the script arrived: a polite no');
  t.phase('play'); assert.deepEqual(t.gpt.log, [], 'nothing can be asked before the script is in');
  t.gpt.load();
  assert.deepEqual(t.gpt.log, ['listen:rewardedSlotReady', 'listen:rewardedSlotGranted', 'listen:rewardedSlotClosed', 'listen:slotRenderEnded', 'enable']);
  assert.equal(t.gpt.count('define'), 0, 'no ad is fetched on the home screen');
  t.phase('lobby'); t.phase('home'); assert.equal(t.gpt.count('define'), 0);
  t.phase('countdown');
  assert.deepEqual(t.gpt.log.slice(5), ['define:' + UNIT + ':4', 'service', 'display:1']);
  assert.equal(Ads.state, 'loading'); assert.equal(Ads.ready(), false);
  t.phase('play'); t.phase('end'); Ads.preload(); Ads.preload();
  assert.equal(t.gpt.count('define'), 1, 'never two requests at once');
  const ev = t.gpt.ready();
  assert.equal(Ads.ready(), true); assert.equal(ev.shown, 0, 'the ad waits until the player asks');
  t.phase('end'); Ads.preload(); assert.equal(t.gpt.count('define'), 1, 'a kept ad is not fetched again');
  assert.deepEqual(t.events, [true]);
  t.off();
});

test('ads (fake Google tag): shown on request, granted only by the granted signal, slot destroyed on close', async () => {
  const t = bootAds({ provider: 'gpt', unit: UNIT }); t.gpt.load(); t.phase('play');
  const ev = t.gpt.ready();
  t.gpt.fire('rewardedSlotGranted', { slot: t.gpt.last(), payload: { type: 'cash', amount: 1 } });      // before the player asked: means nothing
  const p = Ads.rewarded();
  assert.equal(ev.shown, 1); assert.equal(Ads.state, 'showing'); assert.equal(Ads.ready(), false);
  assert.deepEqual(await Ads.rewarded(), { ok: false, why: 'busy' }); assert.equal(ev.shown, 1, 'never shown twice');
  t.phase('end'); assert.equal(t.gpt.count('define'), 1, 'no new request while one is on screen');
  assert.equal((await settled(p)).done, false);
  t.gpt.fire('rewardedSlotGranted', { slot: { n: 99 } });                                             // somebody else's slot
  t.gpt.fire('rewardedSlotClosed', { slot: { n: 99 } });
  assert.equal((await settled(p)).done, false);
  t.gpt.fire('rewardedSlotGranted', { slot: t.gpt.last(), payload: null });
  assert.equal((await settled(p)).done, false, 'it resolves when the ad is closed');
  t.gpt.fire('rewardedSlotClosed', { slot: t.gpt.last() });
  assert.deepEqual(await p, { ok: true });
  assert.equal(t.gpt.log[t.gpt.log.length - 1], 'destroy:1'); assert.equal(Ads.state, 'idle'); assert.equal(Ads.ready(), false);
  assert.deepEqual(t.clock.timers, [], 'no timer is left running');
  // Closed early: no reward. The earlier grant does not carry over.
  t.phase('countdown'); assert.equal(t.gpt.count('define'), 2);
  const ev2 = t.gpt.ready(), p2 = Ads.rewarded();
  assert.equal(ev2.shown, 1);
  t.gpt.fire('rewardedSlotGranted', { slot: { n: 99 } }); t.gpt.fire('rewardedSlotGranted', { slot: t.gpt.slots[0] }); t.gpt.fire('rewardedSlotGranted', null);   // not this ad's reward
  t.gpt.fire('rewardedSlotClosed', { slot: t.gpt.last() });
  assert.deepEqual(await p2, { ok: false, why: 'closed' });
  assert.equal(t.gpt.log[t.gpt.log.length - 1], 'destroy:2');
  // Events of a destroyed slot are ignored.
  t.gpt.fire('rewardedSlotGranted', { slot: t.gpt.slots[1] }); t.gpt.fire('rewardedSlotReady', { slot: t.gpt.slots[0], makeRewardedVisible() { assert.fail('an old ad was shown'); } });
  assert.equal(Ads.ready(), false);
  assert.deepEqual(t.events, [true, false, true, false]);
  t.off();
});

test('ads (fake Google tag): no ad, no slot, slow ads and broken ads end politely', async () => {
  // Google cannot make a rewarded slot on this page or device.
  let t = bootAds({ provider: 'gpt', unit: UNIT, nullSlot: true }); t.gpt.load(); t.phase('play');
  assert.equal(t.gpt.count('define'), 1); assert.equal(Ads.ready(), false); assert.equal(Ads.state, 'idle');
  assert.deepEqual(await Ads.rewarded(), { ok: false, why: 'none' });
  t.phase('end'); Ads.preload(); assert.equal(t.gpt.count('define'), 1, 'not asked again right away');
  t.clock.tick(AD_TIMES.retry); t.gpt.nullSlot = false; t.phase('countdown');
  assert.equal(t.gpt.count('define'), 2, 'asked again later'); assert.equal(Ads.state, 'loading');
  t.off();

  // Nothing to show (empty render).
  t = bootAds({ provider: 'gpt', unit: UNIT }); t.gpt.load(); t.phase('play');
  t.gpt.fire('slotRenderEnded', { slot: { n: 99 }, isEmpty: true }); assert.equal(Ads.state, 'loading');
  t.gpt.fire('slotRenderEnded', { slot: t.gpt.last(), isEmpty: false }); assert.equal(Ads.state, 'loading');
  t.gpt.fire('slotRenderEnded', { slot: t.gpt.last(), isEmpty: true });
  assert.equal(Ads.state, 'idle'); assert.equal(t.gpt.log[t.gpt.log.length - 1], 'destroy:1'); assert.deepEqual(t.clock.timers, []);
  t.off();

  // The ad never arrives.
  t = bootAds({ provider: 'gpt', unit: UNIT }); t.gpt.load(); t.phase('play');
  t.clock.tick(AD_TIMES.load - 1); assert.equal(Ads.state, 'loading');
  t.clock.tick(1); assert.equal(Ads.state, 'idle'); assert.equal(t.gpt.log[t.gpt.log.length - 1], 'destroy:1');
  t.gpt.ready(t.gpt.slots[0]); assert.equal(Ads.ready(), false, 'a late answer for a dropped slot is ignored');
  t.off();

  // The player asks while it is still loading: wait a little, then show it, or give up politely.
  t = bootAds({ provider: 'gpt', unit: UNIT }); t.gpt.load(); t.phase('play');
  let p = Ads.rewarded();
  assert.deepEqual(await Ads.rewarded(), { ok: false, why: 'busy' });
  assert.equal(t.gpt.count('define'), 1);
  t.clock.tick(3000); const ev = t.gpt.ready();
  for (let i = 0; i < 5; i++) await Promise.resolve();
  assert.equal(ev.shown, 1);
  t.gpt.fire('rewardedSlotGranted', { slot: t.gpt.last() }); t.gpt.fire('rewardedSlotClosed', { slot: t.gpt.last() });
  assert.deepEqual(await p, { ok: true });
  t.phase('countdown'); p = Ads.rewarded();
  t.clock.tick(AD_TIMES.ask); assert.deepEqual(await p, { ok: false, why: 'none' });
  assert.equal(Ads.state, 'loading', 'the ad keeps loading for a later offer');
  const late = t.gpt.ready(); assert.equal(Ads.ready(), true); assert.equal(late.shown, 0, 'and is not shown behind the player\'s back');
  t.off();

  // Asked with nothing loading: one request is made for it.
  t = bootAds({ provider: 'gpt', unit: UNIT }); t.gpt.load();
  p = Ads.rewarded(); assert.equal(t.gpt.count('define'), 1);
  const e3 = t.gpt.ready(); for (let i = 0; i < 5; i++) await Promise.resolve(); assert.equal(e3.shown, 1);
  // ...and that ad never reports back: the screen is not left hanging, and no reward is made up.
  t.clock.tick(AD_TIMES.show); assert.deepEqual(await p, { ok: false, why: 'closed' }); assert.equal(Ads.state, 'idle');
  t.phase('play'); t.gpt.ready(); p = Ads.rewarded();
  t.gpt.fire('rewardedSlotGranted', { slot: t.gpt.last() }); t.clock.tick(AD_TIMES.show);
  assert.deepEqual(await p, { ok: true }, 'a granted reward is kept even if the close signal is lost');
  t.off();

  // An ad that throws when shown.
  t = bootAds({ provider: 'gpt', unit: UNIT }); t.gpt.load(); t.phase('play');
  t.gpt.fire('rewardedSlotReady', { slot: t.gpt.last(), makeRewardedVisible() { throw new Error('boom'); } });
  assert.deepEqual(await Ads.rewarded(), { ok: false, why: 'closed' }); assert.equal(Ads.state, 'idle'); assert.deepEqual(t.clock.timers, []);
  t.off();

  // A kept ad goes stale: it is dropped and a fresh one is fetched.
  t = bootAds({ provider: 'gpt', unit: UNIT }); t.gpt.load(); t.phase('play'); t.gpt.ready();
  t.clock.tick(AD_TIMES.keep); assert.equal(Ads.ready(), true);
  t.clock.tick(1); assert.equal(Ads.ready(), false);
  t.phase('end'); assert.equal(t.gpt.count('destroy:1'), 1); assert.equal(t.gpt.count('define'), 2); assert.equal(Ads.state, 'loading');
  t.off();

  // The script is blocked (ad blocker, strict page rules, offline).
  t = bootAds({ provider: 'gpt', unit: UNIT });
  t.doc.scripts[0].onerror();
  t.phase('play'); assert.equal(Ads.ready(), false); assert.deepEqual(await Ads.rewarded(), { ok: false, why: 'none' });
  assert.deepEqual(t.gpt.log, []); assert.deepEqual(t.clock.timers, []);
  t.off();

  // A tag that breaks while it is set up.
  t = bootAds({ provider: 'gpt', unit: UNIT });
  t.win.googletag.cmd.push(() => { t.win.googletag.pubads = () => { throw new Error('broken'); }; });
  const queue = t.win.googletag.cmd.slice(); t.gpt.load = null; for (const fn of queue.reverse()) fn();
  t.phase('play'); assert.equal(Ads.ready(), false); assert.deepEqual(await Ads.rewarded(), { ok: false, why: 'none' });
  t.off();
});

test('ads: a new init forgets the old state and its listeners', async () => {
  const a = bootAds({ provider: 'gpt', unit: UNIT }); a.gpt.load(); a.phase('play'); a.gpt.ready();
  assert.equal(Ads.ready(), true);
  const b = bootAds({ provider: 'off' });
  assert.equal(Ads.ready(), false); assert.deepEqual(await Ads.rewarded(), { ok: false, why: 'off' });
  b.phase('play'); assert.equal(a.gpt.count('define'), 1, 'the old listener is gone');
  a.off(); b.off();
});

// ------------------------------------------------------------------------------------------------ licence keys (a shop counts the uses)
import { Store } from '../../src/core/store.js';

const GUM = { cash1: 'gp-stack', cash3: 'gp-vault', starter: 'gp-starter', double: 'gp-double' };
const K1 = 'AAAA1111-BBBB2222-CCCC3333-DDDD4444', K2 = '0123ABCD-4567EF01-89ABCDEF-01234567', K3 = 'FFFF0000-EEEE1111-DDDD2222-CCCC3333';
/** A stand-in for the shop's licence check: keys = { KEY: { product, uses, refunded, disabled } }. */
function fakeShop(keys) {
  const shop = { keys, calls: [], down: false, dropAnswers: 0 };
  const miss = (message) => ({ status: 404, json: async () => ({ success: false, message }) });
  shop.fetch = async (url, o) => {
    const q = new URLSearchParams(o.body), k = keys[q.get('license_key')], inc = q.get('increment_uses_count') === 'true';
    shop.calls.push({ url, product: q.get('product_id'), key: q.get('license_key'), inc });
    if (shop.down) throw new TypeError('Failed to fetch');
    if (!k || k.product !== q.get('product_id')) return miss('That license does not exist for the provided product.');
    if (k.disabled) return miss('This license key has been disabled.');
    if (inc) k.uses++;
    if (inc && shop.dropAnswers > 0) { shop.dropAnswers--; throw new TypeError('Failed to fetch'); }
    return { status: 200, json: async () => ({ success: true, uses: k.uses, purchase: { refunded: !!k.refunded, test: !!k.test } }) };
  };
  return shop;
}
async function bootShop(shop, o = {}) {
  PAY.gumroad = 'gumroad' in o ? o.gumroad : GUM;
  Pay.fetch = shop ? shop.fetch : null;
  return boot({ provider: 'links', links: LINKS, ...o });
}
const claimsOf = (w) => JSON.parse(w.saved['prismtag2:claims'] || '{}');
test.afterEach(() => { Pay.fetch = null; Store.set('claims', {}); Store.set('lastpack', null); });

test('licence keys: shipped settings ask no shop, and starting the store makes no network call', async () => {
  assert.deepEqual(SHIPPED.pay.gumroad, {}, 'no shop is configured in the shipped settings');
  const shop = fakeShop({});
  Pay.fetch = shop.fetch;
  const t = await boot(clone(SHIPPED.pay));
  assert.deepEqual([Pay.canKeys, Pay.canRedeem], [false, SHIPPED.pay.keys.length > 0]);
  const r = await Pay.redeem(K1);
  assert.equal(r.ok, false);
  assert.equal(shop.calls.length, 0, 'nothing was asked');
  t.off();
  const u = await bootShop(shop);
  assert.deepEqual([Pay.canKeys, Pay.canRedeem, Pay.canCodes], [true, true, false]);
  assert.equal(shop.calls.length, 0, 'configured, and still nothing is asked until a key is entered');
  u.off();
});

test('licence keys: a real key delivers once in the whole world', async () => {
  const shop = fakeShop({ [K1]: { product: 'gp-stack', uses: 0 } });
  const t = await bootShop(shop), cash = t.p.cash;
  const r = await Pay.redeem('  ' + K1.toLowerCase() + '\n');
  assert.equal(r.ok, true, JSON.stringify(r)); assert.equal(r.product.id, 'cash1'); assert.equal(r.got.cash, 4000);
  assert.equal(t.p.cash, cash + 4000); assert.equal(t.p.codes['g:' + K1], true);
  assert.equal(savedProfile(t.w).cash, cash + 4000, 'saved'); assert.equal(savedProfile(t.w).codes['g:' + K1], true);
  assert.deepEqual(claimsOf(t.w), {}, 'the claim note is gone once the pack is delivered');
  assert.equal(shop.keys[K1].uses, 1);
  assert.deepEqual(t.events.map((e) => e.why), ['key']);
  assert.ok(shop.calls.every((c) => c.url === 'https://api.gumroad.com/v2/licenses/verify'));
  const asked = shop.calls.length;
  const again = await Pay.redeem(K1);
  assert.deepEqual([again.ok, again.why], [false, 'used']); assert.ok(again.text);
  assert.equal(shop.calls.length, asked, 'a key this device already used is refused without asking the shop');
  assert.equal(t.p.cash, cash + 4000);
  t.off();
  // another phone, the same key
  const other = await bootShop(shop), had = other.p.cash;
  const r2 = await Pay.redeem(K1);
  assert.deepEqual([r2.ok, r2.why], [false, 'used']); assert.ok(/once/.test(r2.text));
  assert.equal(other.p.cash, had); assert.equal(shop.keys[K1].uses, 1, 'the shop counted nothing more');
  assert.deepEqual(other.p.codes, {}); assert.deepEqual(claimsOf(other.w), {});
  other.off();
});

test('licence keys: the pack is found whichever it is, and the checkout last opened is asked first', async () => {
  const shop = fakeShop({ [K1]: { product: 'gp-starter', uses: 0 }, [K2]: { product: 'gp-vault', uses: 0 } });
  const t = await bootShop(shop);
  const o = Pay.opened('starter');
  assert.deepEqual([o.ok, o.why, o.url], [false, 'pending', LINKS.starter]); assert.ok(/licence key/.test(o.text));
  assert.equal(Pay.lastPack, 'starter');
  const r = await Pay.redeem(K1);
  assert.equal(r.ok, true); assert.equal(r.product.id, 'starter');
  assert.deepEqual(shop.calls.map((c) => [c.product, c.inc]), [['gp-starter', false], ['gp-starter', true]], 'two calls: look, then count');
  assert.equal(t.p.perks.starter, true);
  shop.calls.length = 0;
  const r2 = await Pay.redeem(K2);                                  // a key for another pack than the one last opened
  assert.equal(r2.ok, true); assert.equal(r2.product.id, 'cash3'); assert.equal(r2.got.cash, 55000);
  assert.equal(shop.calls[0].product, 'gp-starter', 'the last opened pack is asked first'); assert.equal(shop.calls.filter((c) => c.inc).length, 1);
  t.off();
  const again = await bootShop(shop);                               // the last opened pack is remembered over a restart
  assert.equal(Pay.lastPack, 'starter');
  again.off();
});

test('licence keys: buy() still opens the checkout page and delivers nothing', async () => {
  const shop = fakeShop({});
  const t = await bootShop(shop), cash = t.p.cash;
  const r = await Pay.buy('cash1');
  assert.deepEqual([r.ok, r.why, r.url], [false, 'pending', LINKS.cash1]);
  assert.deepEqual(t.w.opened, [[LINKS.cash1, '_blank', 'noopener']]);
  assert.equal(t.p.cash, cash); assert.equal(shop.calls.length, 0);
  assert.equal(Pay.opened('nothing').why, 'off'); assert.equal(Pay.opened('cash2').why, 'off', 'a pack without a checkout page');
  t.off();
});

test('licence keys: a lost answer is made good on the next try, exactly once', async () => {
  const shop = fakeShop({ [K1]: { product: 'gp-stack', uses: 0 } });
  const t = await bootShop(shop), cash = t.p.cash;
  shop.dropAnswers = 1;                                             // the shop counts the use, the answer never arrives
  const r = await Pay.redeem(K1);
  assert.deepEqual([r.ok, r.why], [false, 'net']); assert.ok(r.text);
  assert.equal(shop.keys[K1].uses, 1); assert.equal(t.p.cash, cash, 'nothing delivered yet');
  assert.deepEqual(claimsOf(t.w), { ['g:' + K1]: 'cash1' }, 'the claim note was on disk before the shop counted');
  const r2 = await Pay.redeem(K1);
  assert.equal(r2.ok, true, JSON.stringify(r2)); assert.equal(t.p.cash, cash + 4000);
  assert.equal(shop.keys[K1].uses, 1, 'not counted twice'); assert.deepEqual(claimsOf(t.w), {});
  const r3 = await Pay.redeem(K1);
  assert.equal(r3.why, 'used'); assert.equal(t.p.cash, cash + 4000);
  t.off();
  // a different phone never had the note: for it the key is simply used
  const shop2 = fakeShop({ [K2]: { product: 'gp-stack', uses: 1 } });
  const u = await bootShop(shop2), had = u.p.cash;
  assert.equal((await Pay.redeem(K2)).why, 'used'); assert.equal(u.p.cash, had);
  u.off();
});

test('licence keys: refunded, disabled, unknown and unreachable give nothing and say why', async () => {
  const shop = fakeShop({ [K1]: { product: 'gp-stack', uses: 0, refunded: true }, [K2]: { product: 'gp-vault', uses: 0, disabled: true } });
  const t = await bootShop(shop), before = JSON.stringify(t.p);
  const a = await Pay.redeem(K1); assert.deepEqual([a.ok, a.why], [false, 'refunded']); assert.ok(/refunded/.test(a.text));
  const b = await Pay.redeem(K2); assert.deepEqual([b.ok, b.why], [false, 'refunded']);
  const c = await Pay.redeem(K3); assert.deepEqual([c.ok, c.why], [false, 'bad']); assert.ok(/not valid/.test(c.text));
  shop.down = true;
  const d = await Pay.redeem(K3); assert.deepEqual([d.ok, d.why], [false, 'net']); assert.ok(/not used up/.test(d.text));
  shop.down = false;
  const calls = shop.calls.length;
  for (const junk of ['', '   ', 'hello', 'PT1.abc.def', '<script>x</script>', 'a.b.c.d']) {
    const r = await Pay.redeem(junk); assert.deepEqual([r.ok, r.why], [false, 'bad'], junk); assert.ok(r.text);
  }
  assert.equal(shop.calls.length, calls, 'text that cannot be a key never reaches the shop');
  assert.equal(JSON.stringify(t.p), before, 'the profile is untouched');
  assert.equal(shop.keys[K1].uses + shop.keys[K2].uses, 0); assert.deepEqual(claimsOf(t.w), {});
  assert.deepEqual(t.events, []);
  t.off();
});

test('licence keys: a one-time pack you already own leaves the key unused', async () => {
  const shop = fakeShop({ [K1]: { product: 'gp-double', uses: 0 }, [K2]: { product: 'gp-double', uses: 0 } });
  const t = await bootShop(shop);
  assert.equal((await Pay.redeem(K1)).ok, true); assert.equal(t.p.perks.double, true);
  const r = await Pay.redeem(K2);
  assert.deepEqual([r.ok, r.why], [false, 'owned']); assert.equal(r.product.id, 'double'); assert.ok(r.text);
  assert.equal(shop.keys[K2].uses, 0, 'the second key can still go to a friend'); assert.deepEqual(claimsOf(t.w), {});
  t.off();
  const friend = await bootShop(shop);
  assert.equal((await Pay.redeem(K2)).ok, true); assert.equal(friend.p.perks.double, true); assert.equal(shop.keys[K2].uses, 1);
  friend.off();
});

test('licence keys: a double tap pays once', async () => {
  const shop = fakeShop({ [K1]: { product: 'gp-stack', uses: 0 } });
  const t = await bootShop(shop), cash = t.p.cash;
  const [a, b, c] = await Promise.all([Pay.redeem(K1), Pay.redeem(K1.toLowerCase()), Pay.redeem(' ' + K1)]);
  assert.equal(a.ok, true); assert.equal(b.ok, true); assert.equal(c.ok, true, 'every tap gets the one answer');
  assert.equal(t.p.cash, cash + 4000, 'delivered once'); assert.equal(shop.keys[K1].uses, 1);
  assert.equal(shop.calls.filter((x) => x.inc).length, 1); assert.equal(t.events.length, 1);
  t.off();
});

test('licence keys: guessing is slowed down', async () => {
  const shop = fakeShop({ [K1]: { product: 'gp-stack', uses: 0 } });
  const t = await bootShop(shop);
  const guess = (i) => 'ABCDEF' + String(i).padStart(2, '0') + '-00000000-00000000-00000000';
  for (let i = 0; i < 8; i++) assert.equal((await Pay.redeem(guess(i))).why, 'bad');
  const calls = shop.calls.length;
  const stop = await Pay.redeem(K1);
  assert.deepEqual([stop.ok, stop.why], [false, 'slow']); assert.ok(stop.text);
  assert.equal(shop.calls.length, calls, 'the shop is not asked while slowed down'); assert.equal(shop.keys[K1].uses, 0);
  t.setNow(NOW + 5 * 60 * 1000 + 1000);
  assert.equal((await Pay.redeem(K1)).ok, true, 'and works again a few minutes later');
  t.off();
});

test('licence keys and signed codes work side by side', async () => {
  const pair = await keyPair(), shop = fakeShop({ [K1]: { product: 'gp-stack', uses: 0 } });
  const t = await bootShop(shop, { keys: [pair.pub] }), cash = t.p.cash;
  assert.deepEqual([Pay.canKeys, Pay.canCodes, Pay.canRedeem], [true, true, true]);
  const code = await makeCode(pair.priv, 'cash1');
  const a = await Pay.redeem(code);
  assert.equal(a.ok, true); assert.equal(shop.calls.length, 0, 'a signed code is checked offline');
  const b = await Pay.redeem(K1);
  assert.equal(b.ok, true); assert.equal(t.p.cash, cash + 8000);
  const forged = code.slice(0, -4) + (code.slice(-4) === 'AAAA' ? 'BBBB' : 'AAAA'), calls = shop.calls.length;
  const c = await Pay.redeem(forged);
  assert.deepEqual([c.ok, c.why], [false, 'bad']); assert.equal(shop.calls.length, calls, 'a broken code is not sent to the shop');
  const d = await Pay.redeem('not a code');
  assert.deepEqual([d.ok, d.why], [false, 'bad']); assert.equal(shop.calls.length, calls);
  t.off();
});

test('a licence key on the game link waits for a tap and leaves the address bar when settled', async () => {
  const shop = fakeShop({ [K1]: { product: 'gp-stack', uses: 0 } });
  const t = await bootShop(shop, { search: '?code=' + K1.toLowerCase() + '&x=1' }), cash = t.p.cash;
  assert.equal(Pay.linkCode, K1); assert.equal(shop.calls.length, 0, 'nothing is asked or redeemed on its own'); assert.equal(t.p.cash, cash);
  const r = await Pay.redeem(Pay.linkCode);
  assert.equal(r.ok, true); assert.equal(Pay.linkCode, null);
  assert.equal(t.w.replaced.length, 1); assert.ok(!/code=/.test(t.w.replaced[0])); assert.ok(/x=1/.test(t.w.replaced[0]));
  t.off();
  for (const junk of ['hello-world-123', 'AAAA1111-BBBB2222', '<b>', K1 + 'X']) {
    const u = await bootShop(shop, { search: '?code=' + encodeURIComponent(junk) });
    assert.equal(Pay.linkCode, null, junk); u.off();
  }
  PAY.gumroad = {};
  const off = await boot({ provider: 'links', links: LINKS, search: '?code=' + K1 });
  assert.equal(Pay.linkCode, null, 'no shop configured: a key on the link is ignored'); off.off();
});

test('licence keys: only ids of real products with a plausible shop id are used', async () => {
  const shop = fakeShop({ [K1]: { product: 'gp-stack', uses: 0 } });
  const t = await bootShop(shop, { gumroad: { cash1: 'gp-stack', nothing: 'gp-x', cash2: '', cash3: 7, cash4: 'has spaces', starter: null, double: 'x'.repeat(80) } });
  assert.deepEqual(Pay.shops, { cash1: 'gp-stack' });
  assert.equal((await Pay.redeem(K1)).ok, true);
  t.off();
  for (const bad of [null, [], 'gp-stack', 5]) { const u = await bootShop(shop, { gumroad: bad }); assert.deepEqual([Pay.canKeys, Object.keys(Pay.shops).length], [false, 0]); u.off(); }
});
