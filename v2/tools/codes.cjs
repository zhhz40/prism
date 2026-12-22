#!/usr/bin/env node
// Redeem codes for the Prism Tag store (SPEC 12.6). Node 18+, no dependencies. Run it on YOUR machine only.
//
//   node tools/codes.cjs keys <folder>
//       Makes a key pair: <folder>/private.jwk (keep it secret, back it up) and <folder>/public.jwk.
//       Prints the public key as one line to paste into PAY.keys in src/core/const.js.
//   node tools/codes.cjs make <private.jwk> <productId> <count> [--expires YYYY-MM-DD]
//       Prints <count> new codes for a product, each with a ready-to-share game link.
//   node tools/codes.cjs check <public.jwk> <code>
//       Says what a code is and whether that key signed it.
//
// The private key must never be put in the game folder, a repository or a web page: whoever has it can make codes.
// The game only ever holds the public key. A code works once per device (there is no server to count uses).
const fs = require('fs'), path = require('path'), { webcrypto } = require('crypto'), { pathToFileURL } = require('url');
const ROOT = path.resolve(__dirname, '..');
const subtle = webcrypto.subtle, ALG = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };
const load = (rel) => import(pathToFileURL(path.join(ROOT, rel)).href);
class Stop extends Error {}
const stop = (msg) => { throw new Stop(msg); };
const USAGE = [
  'usage:',
  '  node tools/codes.cjs keys <folder>',
  '  node tools/codes.cjs make <private.jwk> <productId> <count> [--expires YYYY-MM-DD]',
  '  node tools/codes.cjs check <public.jwk> <code>',
].join('\n');

const inside = (dir, root) => { const rel = path.relative(root, dir); return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel)); };
const real = (p) => { let cur = path.resolve(p), tail = ''; for (;;) { try { return path.join(fs.realpathSync(cur), tail); } catch (e) { const up = path.dirname(cur); if (up === cur) return path.resolve(p); tail = path.join(path.basename(cur), tail); cur = up; } } };
function readJwk(file, what) {
  let k;
  try { k = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { stop('Cannot read ' + what + ' key file: ' + file); }
  if (!k || k.kty !== 'EC' || k.crv !== 'P-256' || typeof k.x !== 'string' || typeof k.y !== 'string') stop(file + ' is not a P-256 key made by "codes.cjs keys".');
  return k;
}
const oneLine = (k) => JSON.stringify({ kty: 'EC', crv: 'P-256', x: k.x, y: k.y });
const today = () => { const d = new Date(), p = (n) => (n < 10 ? '0' : '') + n; return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };

async function keys(dir) {
  if (!dir) stop(USAGE);
  const target = real(dir);
  if (inside(target, real(ROOT))) stop('Pick a folder outside the game folder (' + ROOT + ').\nThe private key must never be published with the game.');
  const priv = path.join(target, 'private.jwk'), pub = path.join(target, 'public.jwk');
  if (fs.existsSync(priv) || fs.existsSync(pub)) stop('There is already a key in ' + target + '. Nothing was changed.\nCodes made with it keep working only while its public key stays in PAY.keys.');
  fs.mkdirSync(target, { recursive: true });
  const pair = await subtle.generateKey(ALG, true, ['sign', 'verify']);
  const d = await subtle.exportKey('jwk', pair.privateKey), q = await subtle.exportKey('jwk', pair.publicKey);
  fs.writeFileSync(priv, JSON.stringify({ kty: 'EC', crv: 'P-256', x: d.x, y: d.y, d: d.d }) + '\n', { mode: 0o600, flag: 'wx' });
  fs.writeFileSync(pub, oneLine(q) + '\n', { flag: 'wx' });
  console.log('Private key: ' + priv + '   (secret: back it up, never share it, never put it in the game folder)');
  console.log('Public key:  ' + pub);
  console.log('\nPaste this line into PAY.keys in src/core/const.js, then build:\n');
  console.log(oneLine(q));
}

async function make(file, productId, count, rest) {
  if (!file || !productId || count == null) stop(USAGE);
  const jwk = readJwk(file, 'private');
  if (typeof jwk.d !== 'string') stop(file + ' is a public key. Codes are made with private.jwk.');
  const { product, PRODUCTS } = await load('src/core/economy.js'), { PLAY_URL } = await load('src/core/const.js');
  const { codePayload, packCode, parseCode, toB64 } = await load('src/client/pay.js');
  const pr = product(productId);
  if (!pr) stop('Unknown product "' + productId + '". Products: ' + PRODUCTS.map((x) => x.id + ' (' + x.name + ')').join(', '));
  const n = Number(count);
  if (!Number.isInteger(n) || n < 1 || n > 1000) stop('Count is a whole number from 1 to 1000.');
  let expires = null;
  const at = rest.indexOf('--expires');
  if (at >= 0) {
    expires = rest[at + 1];
    if (!/^\d{4}-\d{2}-\d{2}$/.test(expires || '')) stop('--expires needs a day like 2027-01-31.');
    if (expires < today()) stop('That expiry day (' + expires + ') has passed already.');
  }
  if (rest.some((a, i) => at < 0 || (i !== at && i !== at + 1))) stop(USAGE);
  const key = await subtle.importKey('jwk', { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y, d: jwk.d }, ALG, false, ['sign']);
  console.log('# ' + n + ' code' + (n === 1 ? '' : 's') + ' for ' + pr.name + ' ($' + pr.usd.toFixed(2) + ')' + (expires ? ', good until ' + expires : ', no expiry') + (pr.once ? ', one per player' : ''));
  for (let i = 0; i < n; i++) {
    const serial = toB64(webcrypto.getRandomValues(new Uint8Array(12)));
    const payload = codePayload(pr.id, serial, expires);
    const code = packCode(payload, new Uint8Array(await subtle.sign(SIGN, key, payload)));
    if (!parseCode(code)) stop('Internal error: the code just made does not read back.');
    console.log('\nCode: ' + code);
    console.log('Link: ' + PLAY_URL + (PLAY_URL.indexOf('?') >= 0 ? '&' : '?') + 'code=' + code);
  }
}

async function check(file, text) {
  if (!file || !text) stop(USAGE);
  const jwk = readJwk(file, 'public');
  const { product } = await load('src/core/economy.js'), { parseCode, publicJwk } = await load('src/client/pay.js');
  if (typeof jwk.d === 'string') console.log('Note: ' + file + ' is a PRIVATE key. Keep it out of the game; the check uses its public half.');
  const pub = publicJwk({ kty: jwk.kty, crv: jwk.crv, x: jwk.x, y: jwk.y });
  if (!pub) stop(file + ' is not a usable public key.');
  const code = parseCode(text);
  if (!code) { console.log('Not a code: the text is damaged or is something else.'); return 1; }
  const key = await subtle.importKey('jwk', pub, ALG, false, ['verify']);
  const good = await subtle.verify(SIGN, key, code.signature, code.payload), pr = product(code.productId);
  console.log('Product: ' + (pr ? pr.name + ' ($' + pr.usd.toFixed(2) + ')' : code.productId + ' (unknown to this version of the game)'));
  console.log('Serial:  ' + code.serial);
  console.log('Expires: ' + (code.expires ? code.expires + (code.expires < today() ? ' (expired)' : '') : 'never'));
  console.log('Signed:  ' + (good ? 'yes, by this key' : 'NO: this key did not sign it'));
  const ok = good && !!pr && !(code.expires && code.expires < today());
  console.log(ok ? 'This code can be redeemed.' : 'This code will be refused.');
  return ok ? 0 : 1;
}

async function main(argv) {
  const [cmd, ...a] = argv;
  if (cmd === 'keys') return (await keys(a[0])) || 0;
  if (cmd === 'make') return (await make(a[0], a[1], a[2], a.slice(3))) || 0;
  if (cmd === 'check') return check(a[0], a.slice(1).join(' '));
  console.error(USAGE);
  return 2;
}
if (require.main === module) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => { console.error(e instanceof Stop ? e.message : e); process.exit(e instanceof Stop ? 2 : 1); });
}
module.exports = { main };
