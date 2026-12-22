// Licence keys checked with the shop that sold them: the Gumroad adapter against a fake shop.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanKey, licenceSerial, redeemGumroad } from '../../src/client/licenses.js';

const PRODUCTS = { cash1: 'gum-stack', cash2: 'gum-case', starter: 'gum-starter', double: '' };

/** A stand-in for the shop: keys per product with a use counter, like the real verify call. */
function shop(keys) {
  const calls = [], s = { keys, calls, drop: 0, down: false, status: 0 };
  s.fetch = async (url, opt) => {
    const q = new URLSearchParams(opt.body), pid = q.get('product_id'), key = q.get('license_key'), claim = q.get('increment_uses_count') === 'true';
    calls.push({ url, pid, key, claim, method: opt.method, type: opt.headers['Content-Type'] });
    if (s.down) throw new TypeError('Failed to fetch');
    if (s.status) return { status: s.status, json: async () => { throw new SyntaxError('not json'); } };
    const k = keys[key];
    const answer = (status, body) => ({ status, json: async () => body });
    if (!k || k.product !== pid) return answer(404, { success: false, message: 'That license does not exist for the provided product.' });
    if (k.disabled) return answer(404, { success: false, message: 'This license key has been disabled.' });
    if (claim) k.uses++;
    if (claim && s.drop > 0) { s.drop--; throw new TypeError('Failed to fetch'); }      // counted, but the answer is lost
    return answer(200, { success: true, uses: k.uses, purchase: { refunded: !!k.refunded, chargebacked: !!k.chargebacked, test: !!k.test } });
  };
  return s;
}

/** The notes a device keeps about claims it began. */
function notes(start = {}) {
  const pending = { ...start }, log = [];
  return { pending, log, note: (serial, id) => { log.push([serial, id]); if (id) pending[serial] = id; else delete pending[serial]; } };
}

const go = (s, n, key, extra = {}) => redeemGumroad({ fetchFn: s.fetch, products: PRODUCTS, key, pending: n.pending, note: n.note, ...extra });

test('cleanKey: spaces and line breaks go, junk is refused', () => {
  assert.equal(cleanKey('  ABCD1234-EF567890-ABCD1234-EF567890 \n'), 'ABCD1234-EF567890-ABCD1234-EF567890');
  assert.equal(cleanKey('ABCD1234-EF56\n7890-ABCD 1234'), 'ABCD1234-EF567890-ABCD1234');
  for (const bad of ['', null, undefined, 'short', 'has/slash/in-the-key', '<script>alert(1)</script>', '-leading-dash-key', 'x'.repeat(200), {}, 42]) assert.equal(cleanKey(bad), '', String(bad));
  assert.equal(licenceSerial('ABCD1234'), 'g:ABCD1234');
});

test('a fresh key pays out once: checked first, then claimed, with the claim noted in between', async () => {
  const s = shop({ 'KEY-AAAA-BBBB-0001': { product: 'gum-case', uses: 0 } }), n = notes();
  const r = await go(s, n, ' KEY-AAAA-BBBB-0001 ');
  assert.deepEqual(r, { ok: true, product: 'cash2', serial: 'g:KEY-AAAA-BBBB-0001', test: false });
  assert.deepEqual(s.calls.map((c) => [c.pid, c.claim]), [['gum-stack', false], ['gum-case', false], ['gum-case', true]], 'looks first, claims once');
  assert.ok(s.calls.every((c) => c.url === 'https://api.gumroad.com/v2/licenses/verify' && c.method === 'POST' && c.type === 'application/x-www-form-urlencoded'));
  assert.deepEqual(n.log, [['g:KEY-AAAA-BBBB-0001', 'cash2']], 'the claim was noted before the shop counted it');
  assert.equal(s.keys['KEY-AAAA-BBBB-0001'].uses, 1);
});

test('the same key a second time, here or on another device, is refused and counted no further', async () => {
  const s = shop({ 'KEY-AAAA-BBBB-0002': { product: 'gum-stack', uses: 0 } }), a = notes(), b = notes();
  assert.equal((await go(s, a, 'KEY-AAAA-BBBB-0002')).ok, true);
  delete a.pending['g:KEY-AAAA-BBBB-0002'];                     // the caller delivered and forgot the note
  assert.deepEqual(await go(s, a, 'KEY-AAAA-BBBB-0002'), { ok: false, why: 'used' });
  assert.deepEqual(await go(s, b, 'KEY-AAAA-BBBB-0002'), { ok: false, why: 'used' });
  assert.equal(s.keys['KEY-AAAA-BBBB-0002'].uses, 1, 'a refused try does not use the key up further');
});

test('the pack whose checkout was opened last is tried first', async () => {
  const s = shop({ 'KEY-AAAA-BBBB-0003': { product: 'gum-starter', uses: 0 } }), n = notes();
  const r = await go(s, n, 'KEY-AAAA-BBBB-0003', { prefer: 'starter' });
  assert.equal(r.product, 'starter');
  assert.deepEqual(s.calls.map((c) => c.pid), ['gum-starter', 'gum-starter'], 'two calls in all');
});

test('unknown, refunded and disabled keys', async () => {
  const s = shop({
    'KEY-REFUNDED-0001': { product: 'gum-stack', uses: 0, refunded: true },
    'KEY-CHARGEBK-0001': { product: 'gum-case', uses: 0, chargebacked: true },
    'KEY-DISABLED-0001': { product: 'gum-stack', uses: 0, disabled: true },
  }), n = notes();
  assert.deepEqual(await go(s, n, 'KEY-NOT-THERE-0001'), { ok: false, why: 'bad' });
  assert.deepEqual(await go(s, n, 'KEY-REFUNDED-0001'), { ok: false, why: 'refunded' });
  assert.deepEqual(await go(s, n, 'KEY-CHARGEBK-0001'), { ok: false, why: 'refunded' });
  assert.deepEqual(await go(s, n, 'KEY-DISABLED-0001'), { ok: false, why: 'refunded' });
  assert.deepEqual(await go(s, n, 'not a key!'), { ok: false, why: 'bad' });
  assert.ok(s.calls.every((c) => !c.claim), 'nothing was claimed');
  assert.deepEqual(n.pending, {});
});

test('no network: nothing is decided, nothing is lost', async () => {
  const s = shop({ 'KEY-AAAA-BBBB-0004': { product: 'gum-stack', uses: 0 } }), n = notes();
  s.down = true;
  assert.deepEqual(await go(s, n, 'KEY-AAAA-BBBB-0004'), { ok: false, why: 'net' });
  s.down = false; s.status = 503;
  assert.deepEqual(await go(s, n, 'KEY-AAAA-BBBB-0004'), { ok: false, why: 'net' });
  s.status = 429;
  assert.deepEqual(await go(s, n, 'KEY-AAAA-BBBB-0004'), { ok: false, why: 'net' });
  s.status = 0;
  assert.equal((await go(s, n, 'KEY-AAAA-BBBB-0004')).ok, true, 'works once the shop answers');
});

test('the shop counts the claim but the answer is lost: the next try still pays out, exactly once', async () => {
  const s = shop({ 'KEY-AAAA-BBBB-0005': { product: 'gum-case', uses: 0 } }), n = notes();
  s.drop = 1;
  assert.deepEqual(await go(s, n, 'KEY-AAAA-BBBB-0005'), { ok: false, why: 'net' });
  assert.equal(s.keys['KEY-AAAA-BBBB-0005'].uses, 1, 'the shop did count it');
  assert.deepEqual(n.pending, { 'g:KEY-AAAA-BBBB-0005': 'cash2' }, 'the device remembers that it began this claim');
  const before = s.calls.length;
  assert.deepEqual(await go(s, n, 'KEY-AAAA-BBBB-0005'), { ok: true, product: 'cash2', serial: 'g:KEY-AAAA-BBBB-0005', test: false });
  assert.deepEqual(s.calls.slice(before).map((c) => [c.pid, c.claim]), [['gum-case', false]], 'the product it began with is asked first; no second claim');
  assert.equal(s.keys['KEY-AAAA-BBBB-0005'].uses, 1);
  // Another device, which never began a claim, gets nothing from the same key.
  assert.deepEqual(await go(s, notes(), 'KEY-AAAA-BBBB-0005'), { ok: false, why: 'used' });
});

test('a note for a claim that never reached the shop is simply claimed again', async () => {
  const s = shop({ 'KEY-AAAA-BBBB-0006': { product: 'gum-stack', uses: 0 } }), n = notes({ 'g:KEY-AAAA-BBBB-0006': 'cash1' });
  assert.equal((await go(s, n, 'KEY-AAAA-BBBB-0006')).ok, true);
  assert.equal(s.keys['KEY-AAAA-BBBB-0006'].uses, 1);
});

test('a stale note does not turn somebody else\'s used key into a pay-out', async () => {
  const s = shop({ 'KEY-AAAA-BBBB-0007': { product: 'gum-stack', uses: 2 }, 'KEY-AAAA-BBBB-0008': { product: 'gum-case', uses: 1 } });
  const n = notes({ 'g:KEY-AAAA-BBBB-0007': 'cash1', 'g:KEY-AAAA-BBBB-0008': 'cash1' });
  assert.deepEqual(await go(s, n, 'KEY-AAAA-BBBB-0007'), { ok: false, why: 'used' }, 'used twice: not ours alone');
  assert.deepEqual(await go(s, n, 'KEY-AAAA-BBBB-0008'), { ok: false, why: 'used' }, 'noted for another product');
  assert.deepEqual(n.pending, {}, 'both stale notes are gone');
});

test('two devices race for one key: one wins', async () => {
  const s = shop({ 'KEY-AAAA-BBBB-0009': { product: 'gum-stack', uses: 0 } }), a = notes(), b = notes();
  const [ra, rb] = await Promise.all([go(s, a, 'KEY-AAAA-BBBB-0009'), go(s, b, 'KEY-AAAA-BBBB-0009')]);
  assert.equal([ra, rb].filter((r) => r.ok).length, 1, JSON.stringify([ra, rb]));
  assert.equal([ra, rb].filter((r) => !r.ok && r.why === 'used').length, 1);
});

test('a seller\'s own test purchase is flagged; nothing configured means off', async () => {
  const s = shop({ 'KEY-TEST-0000-0001': { product: 'gum-stack', uses: 0, test: true } }), n = notes();
  assert.equal((await go(s, n, 'KEY-TEST-0000-0001')).test, true);
  assert.deepEqual(await redeemGumroad({ fetchFn: s.fetch, products: {}, key: 'KEY-TEST-0000-0001' }), { ok: false, why: 'off' });
  assert.deepEqual(await redeemGumroad({ fetchFn: s.fetch, products: { cash1: '' }, key: 'KEY-TEST-0000-0001' }), { ok: false, why: 'off' });
  assert.deepEqual(await redeemGumroad({ fetchFn: null, products: PRODUCTS, key: 'KEY-TEST-0000-0001' }), { ok: false, why: 'off' });
});

test('answers that make no sense are treated as "no network", never as a pay-out', async () => {
  for (const body of [{ success: true }, { success: true, uses: 'many' }, { success: true, uses: -1 }, { success: 'yes', uses: 0 }, null, 'ok']) {
    const fetchFn = async () => ({ status: 200, json: async () => body });
    const r = await redeemGumroad({ fetchFn, products: PRODUCTS, key: 'KEY-AAAA-BBBB-0010', pending: {}, note() {} });
    assert.deepEqual(r, { ok: false, why: 'net' }, JSON.stringify(body));
  }
});

// ------------------------------------------------------------------------------------------------ added with the store wiring
import { findKey, isShopKey } from '../../src/client/licenses.js';

test('findKey: the key is found inside whatever was pasted, in one spelling', () => {
  const K = 'ABCD1234-EF567890-ABCD1234-EF567890';
  assert.equal(findKey(K), K);
  assert.equal(findKey('  abcd1234-ef567890-abcd1234-ef567890\n'), K, 'small letters and spaces');
  assert.equal(findKey('Your license key: ' + K + '. Thanks for buying!'), K, 'words around it');
  assert.equal(findKey('https://play.example/prism/?code=' + K + '&x=1'), K, 'inside a link');
  assert.equal(findKey('ABCD1234-EF56\n7890-ABCD1234-EF567890'), K, 'a line break in the middle');
  assert.equal(findKey('some-other-shop-key_123'), 'some-other-shop-key_123', 'another shape is passed on as typed');
  for (const bad of ['', null, undefined, 'short', 'PT1.abc.def', 'a b c', 'key with a dot.in-it', '<b>x</b>', {}, 7]) assert.equal(findKey(bad), '', String(bad));
  assert.equal(isShopKey(K), true);
  for (const bad of ['', K.toLowerCase(), K + '-ABCD1234', K.slice(0, 26), 'GHIJ1234-EF567890-ABCD1234-EF567890', null, 5]) assert.equal(isShopKey(bad), false, String(bad));
});

test('allow: a refusal before the claim leaves the key unused for someone else', async () => {
  const calls = [], uses = { n: 0 };
  const fetchFn = async (url, o) => {
    const q = new URLSearchParams(o.body); calls.push(q.get('increment_uses_count'));
    if (q.get('product_id') !== 'gp-starter') return { status: 404, json: async () => ({ success: false, message: 'That license does not exist for the provided product.' }) };
    if (q.get('increment_uses_count') === 'true') uses.n++;
    return { status: 200, json: async () => ({ success: true, uses: uses.n, purchase: {} }) };
  };
  const notes = {}, note = (s, id) => { if (id) notes[s] = id; else delete notes[s]; };
  const key = 'ABCD1234-EF567890-ABCD1234-EF567890', products = { starter: 'gp-starter' };
  const asked = [];
  const r1 = await redeemGumroad({ fetchFn, products, key, pending: notes, note, allow: (id) => { asked.push(id); return 'owned'; } });
  assert.deepEqual(r1, { ok: false, why: 'owned', product: 'starter' });
  assert.deepEqual(asked, ['starter']);
  assert.equal(uses.n, 0, 'the shop counted nothing'); assert.deepEqual(notes, {}, 'no claim was begun');
  assert.ok(!calls.includes('true'), 'no counting call was made');
  const r2 = await redeemGumroad({ fetchFn, products, key, pending: notes, note, allow: () => null });
  assert.equal(r2.ok, true); assert.equal(r2.product, 'starter'); assert.equal(uses.n, 1);
});
