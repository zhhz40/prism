// Prism Tag v2 - Pay (SPEC 12.6): the real-money store and redeem codes. Owner: money agent.
//
// There is no server. A purchase happens on a hosted checkout page; what the buyer brings back is one of two things:
//  - a licence key from a shop that counts its uses (Gumroad: PAY.gumroad). The game asks the shop "is this key real,
//    for which product, used before?" and the shop counts the use, so one key pays out once in the whole world
//    (licenses.js). This is the path for sales.
//  - a redeem code: a signed message only the owner's private key can make, checked offline against the public keys
//    in PAY.keys. The private key never comes near this file, the repository or the build: tools/codes.cjs makes the
//    keys and the codes on the owner's own machine. This is the path for gifts, promotions and other shops.
//
// Honest limits: purchases live on the device, a signed code works once per device (not once in the world), and a
// determined cheater can edit their own save. Accounts and a small server fix all three.
import { PAY } from '../core/const.js';
import { PRODUCTS, product, packBonus, deliver, dayKey, MAX_CODES } from '../core/economy.js';
import { Store, commit } from '../core/store.js';
import { findKey, isShopKey, licenceSerial, redeemGumroad } from './licenses.js';

// ---------------------------------------------------------------- the code format (shared with tools/codes.cjs)
// PT1.<payload>.<signature> - both parts base64url, so a code survives copy/paste, e-mail and a link (?code=...).
// payload   = UTF-8 JSON { p: product id, s: serial (the unique id of this code), e: 'YYYY-MM-DD' last valid day, optional }
// signature = ECDSA P-256 with SHA-256 over the payload bytes exactly as sent, 64 bytes (r then s).
export const CODE_PREFIX = 'PT1';
const MAX_CODE = 512, SIG_BYTES = 64, SIG_CHARS = 86;
const SERIAL_RE = /^[A-Za-z0-9_-]{8,32}$/, DAY_RE = /^\d{4}-\d{2}-\d{2}$/, B64_RE = /^[A-Za-z0-9_-]+$/;
const ALG = { name: 'ECDSA', namedCurve: 'P-256' }, SIGN = { name: 'ECDSA', hash: 'SHA-256' };

const subtle = () => (typeof crypto !== 'undefined' && crypto && crypto.subtle ? crypto.subtle : null);
const win = () => (typeof window !== 'undefined' && window ? window : null);
const own = (o, k) => !!o && Object.prototype.hasOwnProperty.call(o, k);

export function toB64(bytes) {
  let s = ''; for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromB64(text) {
  if (typeof text !== 'string' || !B64_RE.test(text) || text.length % 4 === 1) return null;
  try {
    const s = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4)), out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  } catch (e) { return null; }
}
const realDay = (k) => { if (typeof k !== 'string' || !DAY_RE.test(k)) return false; const d = new Date(k + 'T00:00:00Z'); return !isNaN(d) && d.toISOString().slice(0, 10) === k; };

/** The bytes that get signed for one code. expires: 'YYYY-MM-DD' (the last day the code works) or nothing. */
export function codePayload(productId, serial, expires) {
  if (typeof productId !== 'string' || !productId) throw new Error('a code needs a product id');
  if (typeof serial !== 'string' || !SERIAL_RE.test(serial) || serial === '__proto__') throw new Error('a serial is 8 to 32 letters, digits, - or _');
  if (expires != null && !realDay(expires)) throw new Error('an expiry day looks like 2027-01-31');
  const o = { p: productId, s: serial }; if (expires != null) o.e = expires;
  return new TextEncoder().encode(JSON.stringify(o));
}
/** The text form of a code from its signed bytes and its signature. */
export const packCode = (payload, signature) => CODE_PREFIX + '.' + toB64(payload) + '.' + toB64(signature);

/** What a player typed or pasted, cleaned up: spaces and line breaks go, a pasted game link gives its code, words
 *  around the code are dropped. Two spellings of one code clean to the same text. '' when nothing is left. */
export function cleanCode(text) {
  if (typeof text !== 'string') return '';
  let s = text.length > 4096 ? text.slice(0, 4096) : text;
  const at = s.search(/[?&#]code=/i);
  if (at >= 0) { s = s.slice(at + 6).split(/[&#]/)[0]; try { s = decodeURIComponent(s); } catch (e) { /* keep it as it is */ } }
  s = s.replace(/[^A-Za-z0-9._-]/g, '').replace(/^\.+|\.+$/g, '');
  const from = s.toUpperCase().indexOf(CODE_PREFIX + '.');
  if (from < 0) return s.length > MAX_CODE ? '' : s;
  const parts = s.slice(from + CODE_PREFIX.length + 1).split('.');   // "Your code: PT1...." loses the words in front
  if (parts.length === 2 && parts[1].length > SIG_CHARS) parts[1] = parts[1].slice(0, SIG_CHARS);   // ...and whatever was stuck to its end
  s = CODE_PREFIX + '.' + parts.join('.');
  return s.length > MAX_CODE ? '' : s;
}
/** Take a code apart without checking who signed it. null when it is not a code at all. */
export function parseCode(text) {
  const parts = cleanCode(text).split('.');
  if (parts.length !== 3 || parts[0] !== CODE_PREFIX) return null;
  const payload = fromB64(parts[1]), signature = fromB64(parts[2]);
  if (!payload || !signature || signature.length !== SIG_BYTES) return null;
  let o = null;
  try { o = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(payload)); } catch (e) { return null; }
  if (!o || typeof o !== 'object' || Array.isArray(o)) return null;
  if (typeof o.p !== 'string' || !o.p || typeof o.s !== 'string' || !SERIAL_RE.test(o.s) || o.s === '__proto__') return null;
  if (own(o, 'e') && !realDay(o.e)) return null;
  return { productId: o.p, serial: o.s, expires: own(o, 'e') ? o.e : null, payload, signature };
}

/** A public key from the settings: a JWK object or its JSON text. null when it cannot be used (or is a PRIVATE key). */
export function publicJwk(k) {
  if (typeof k === 'string') { try { k = JSON.parse(k); } catch (e) { return null; } }
  if (!k || typeof k !== 'object' || Array.isArray(k) || own(k, 'd')) return null;      // a key with "d" is a private key: never use it, never ship it
  if (k.kty !== 'EC' || k.crv !== 'P-256') return null;
  const x = fromB64(k.x), y = fromB64(k.y);
  if (!x || !y || x.length !== 32 || y.length !== 32) return null;
  return { kty: 'EC', crv: 'P-256', x: k.x, y: k.y };
}
async function importKeys(list) {
  const s = subtle(), out = [];
  if (!s) return out;
  for (const k of Array.isArray(list) ? list : []) {
    const jwk = publicJwk(k); if (!jwk) continue;
    try { out.push(await s.importKey('jwk', jwk, ALG, false, ['verify'])); } catch (e) { /* not a point on the curve */ }
  }
  return out;
}
/** Was this parsed code signed by one of these keys (CryptoKey list)? */
export async function signedBy(code, keys) {
  const s = subtle();
  if (!s || !code) return false;
  for (const key of keys) {
    try { if (await s.verify(SIGN, key, code.signature, code.payload)) return true; } catch (e) { /* try the next key */ }
  }
  return false;
}

// ---------------------------------------------------------------- the store
const TEXT = {
  off: 'The store is closed right now.',
  codesOff: 'Codes are switched off right now.',
  bad: 'That code is not valid. Check it and try again.',
  expired: 'That code has expired.',
  used: 'That code was already used on this device.',
  owned: 'You already own this.',
  full: 'This device cannot take more codes.',
  pending: 'Checkout is open in a new tab. When you have your code, enter it here.',
  blocked: 'The checkout page was blocked. Allow pop-ups for this site and try again.',
  // licence keys
  pendingKey: 'Checkout is open in a new tab. When you have your licence key, enter it here.',
  badKey: 'That key is not valid for this game. Check it and try again.',
  usedKey: 'That key was already used. A key works once.',
  refunded: 'That purchase was refunded, so its key no longer works.',
  net: 'Could not reach the shop to check your key. Check your connection and try again. The key is not used up.',
  netEmbedded: 'Keys are checked online and this viewer blocks that. Open the game on its own page to use your key.',
  slow: 'Too many tries. Wait a few minutes and try again.',
};
const KEY_TEXT = { bad: 'badKey', used: 'usedKey', refunded: 'refunded', net: 'net', owned: 'owned', full: 'full', off: 'codesOff' };
const TRIES = 8, TRIES_MS = 5 * 60 * 1000;                     // licence-key checks one device may start in five minutes
const no = (why, extra, text) => ({ ok: false, why, text: TEXT[text || why] || '', ...(extra || {}) });
const priceLabel = (usd) => '$' + (Math.round(+usd * 100) / 100).toFixed(2);
const safeLink = (u) => (typeof u === 'string' && /^https:\/\/[^\s"'<>]+$/.test(u) ? u : '');
const linkFor = (id) => (PAY.links && own(PAY.links, id) ? safeLink(PAY.links[id]) : '');
let keys = Promise.resolve([]);
const flying = new Map();                                      // licence key serial -> the redeem that is in the air
const tries = [];                                              // when the last licence-key checks were started

export const Pay = {
  provider: 'off',          // 'off' | 'links' | 'test'
  enabled: false,           // true = the store tab can sell (there is something on sale)
  canRedeem: false,         // true = the code field is shown: signed codes (canCodes) or licence keys (canKeys) work
  canCodes: false,          // true = a usable public key is configured, so signed codes can be checked
  canKeys: false,           // true = a shop's product ids are configured (PAY.gumroad), so its licence keys can be checked
  shops: {},                // { our product id: the shop's product id }
  lastPack: null,           // the product whose checkout this player last opened: its key is looked for there first
  fetch: null,              // tests put their fake shop here; the game uses the browser's fetch
  linkCode: null,           // a code that came with the game link (?code=...): the shop offers it, pay.js never redeems on its own
  help: '',                 // where a buyer can ask for help (PAY.help), shown by the shop when set
  ready: Promise.resolve(), // settles when the public keys are loaded (tests wait for it; the game does not have to)
  now: () => Date.now(),

  init(ctx) {
    this.ctx = ctx || null;
    const w = win();
    // The sandbox delivers without payment, so it is never reachable from a link or a setting: only a test harness
    // that sets the flag before the page boots gets it.
    this.provider = w && w.__ptPayTest === true ? 'test' : PAY.provider === 'links' ? 'links' : 'off';
    this.enabled = this.provider === 'test' || (this.provider === 'links' && PRODUCTS.some((pr) => !!linkFor(pr.id)));
    this.help = typeof PAY.help === 'string' ? PAY.help : '';
    const list = Array.isArray(PAY.keys) ? PAY.keys : [];
    this.canCodes = !!subtle() && list.some((k) => !!publicJwk(k));
    this.shops = shopIds(PAY.gumroad);
    this.canKeys = Object.keys(this.shops).length > 0 && typeof fetchOf(this) === 'function';
    this.canRedeem = this.canCodes || this.canKeys;
    const mine = (keys = importKeys(list));
    this.ready = mine.then((got) => { if (keys === mine && !got.length) { this.canCodes = false; this.canRedeem = this.canKeys; } });   // an older init must not answer for a newer one
    const last = stored(this, 'lastpack', null);
    this.lastPack = typeof last === 'string' && own(this.shops, last) ? last : null;
    flying.clear(); tries.length = 0;
    this.linkCode = readLinkCode(this, ctx, w);
  },

  /** The products on sale: [{ id, name, usd, price (label), give, tag, text, once, bonus (%), owned (one-time products), url }]. */
  products() {
    if (!this.enabled) return [];
    const p = profile(this), out = [];
    for (const pr of PRODUCTS) {
      const url = this.provider === 'links' ? linkFor(pr.id) : '';
      if (this.provider === 'links' && !url) continue;
      out.push({ ...pr, price: priceLabel(pr.usd), bonus: packBonus(pr), owned: !!(pr.once && p && p.perks && p.perks[pr.id] === true), url });
    }
    return out;
  },

  /** Start a purchase. Resolves { ok: true, product, got } when it was delivered, else { ok: false, why, text }.
   *  why: 'off' · 'owned' · 'pending' (checkout opened; the buyer redeems a code afterwards; + url) · 'blocked' (+ url). */
  async buy(productId) {
    const pr = product(productId), p = profile(this);
    if (!this.enabled || !pr || !p) return no('off');
    if (pr.once && p.perks && p.perks[pr.id] === true) return no('owned', { product: pr });
    if (this.provider === 'test') return hand(this, pr.id, 'store');
    const url = linkFor(pr.id), w = win();
    if (!url) return no('off');
    try { if (!w || typeof w.open !== 'function') throw new Error('no window'); w.open(url, '_blank', 'noopener'); } catch (e) { return no('blocked', { product: pr, url }); }
    return this.opened(pr.id);
  },

  /** The checkout page of a product was opened (by buy(), or by a plain link in the shop that the browser follows
   *  itself, which no pop-up blocker stops). Remembers the pack and answers 'pending' with the words to show. */
  opened(productId) {
    const pr = product(productId), url = pr ? linkFor(pr.id) : '';
    if (!pr || !url || this.provider !== 'links') return no('off');
    if (own(this.shops, pr.id)) { this.lastPack = pr.id; keep(this, 'lastpack', pr.id); }
    return no('pending', { product: pr, url }, this.canKeys ? 'pendingKey' : 'pending');
  },

  /** What a code is, without using it: { ok: true, product, expires } or { ok: false, why, text }. */
  async check(code) {
    const c = await verified(this, code);
    if (!c.ok) return c;
    const state = standing(this, c.code);
    return state || { ok: true, product: product(c.code.productId), expires: c.code.expires };
  },

  /** Redeem a signed code or a shop's licence key. Resolves { ok: true, product, got } or { ok: false, why, text }.
   *  why: 'off' (nothing to check against) · 'bad' · 'used' · 'expired' · 'owned' (a one-time product you have) · 'full'
   *  and for licence keys also 'refunded' · 'net' (the shop could not be reached: nothing is decided) · 'slow'. */
  async redeem(code) {
    if (this.canKeys && !parseCode(code) && (!this.canCodes || findKey(code))) return settle(this, code, await redeemKey(this, code));
    const c = await verified(this, code);
    if (!c.ok) return settle(this, code, c);
    // From here on nothing waits: a double tap cannot get between the check and the delivery.
    const refused = standing(this, c.code);
    if (refused) return settle(this, code, refused);
    return settle(this, code, hand(this, c.code.productId, 'code', (p) => { p.codes[c.code.serial] = true; }));
  },
};

const profile = (P) => (P.ctx && P.ctx.G && P.ctx.G.profile && typeof P.ctx.G.profile === 'object' ? P.ctx.G.profile : null);

/** Parse and check the signature. The only step that waits. */
async function verified(P, text) {
  if (!P.canCodes || !profile(P)) return no('off', null, 'codesOff');
  const code = parseCode(text);
  if (!code) return no('bad');
  if (!(await signedBy(code, await keys))) return no('bad');
  return { ok: true, code };
}
/** Why a properly signed code cannot be used on this profile right now, or null when it can. */
function standing(P, code) {
  const p = profile(P), pr = product(code.productId);
  if (!p) return no('off', null, 'codesOff');
  if (!pr) return no('bad');
  if (!p.codes || typeof p.codes !== 'object' || Array.isArray(p.codes)) p.codes = {};
  if (own(p.codes, code.serial)) return no('used', { product: pr });
  if (code.expires && dayKey(P.now()) > code.expires) return no('expired', { product: pr });
  if (pr.once && p.perks && p.perks[pr.id] === true) return no('owned', { product: pr });
  if (Object.keys(p.codes).length >= MAX_CODES) return no('full', { product: pr });
  return null;
}
/** Deliver a product, remember it (mark), save and tell everyone. */
function hand(P, productId, why, mark) {
  const p = profile(P), G = P.ctx.G, r = deliver(p, productId, P.now(), why);
  if (!r.ok) return no(r.why === 'owned' ? 'owned' : 'bad', r.product ? { product: r.product } : null);
  if (mark) mark(p);
  commit(G, why);
  return { ok: true, product: r.product, got: r.got };
}

// ---------------------------------------------------------------- licence keys (a shop counts the uses)
const fetchOf = (P) => { if (typeof P.fetch === 'function') return P.fetch; const w = win(); return w && typeof w.fetch === 'function' ? w.fetch.bind(w) : null; };
const stored = (P, k, d) => { try { return Store.get(k, d); } catch (e) { return d; } };
const keep = (P, k, v) => { try { Store.set(k, v); } catch (e) { /* nowhere to keep it */ } };
/** { our product id: shop product id } for the products this game really sells. */
function shopIds(map) {
  const out = {};
  if (map && typeof map === 'object' && !Array.isArray(map)) for (const id of Object.keys(map)) if (product(id) && typeof map[id] === 'string' && /^[A-Za-z0-9_=-]{4,64}$/.test(map[id])) out[id] = map[id];
  return out;
}
/** Claims this device began and never saw confirmed: { serial: our product id }. Kept apart from the profile, so a
 *  claim note is on disk before the shop counts the use, whatever happens to the page afterwards. */
function claims(P) {
  const c = stored(P, 'claims', null), out = {};
  if (c && typeof c === 'object' && !Array.isArray(c)) for (const k of Object.keys(c).slice(-40)) if (k.slice(0, 2) === 'g:' && typeof c[k] === 'string') out[k] = c[k];
  return out;
}
function claim(P, serial, productId) {
  const c = claims(P);
  if (productId) c[serial] = productId; else delete c[serial];
  keep(P, 'claims', c);
}
const embedded = (P) => { try { const S = P.ctx.mods.Sensors; return !!(S && S.support && S.support().embedded); } catch (e) { return false; } };

async function redeemKey(P, text) {
  if (!P.canKeys || !profile(P)) return no('off', null, 'codesOff');
  const key = findKey(text);
  if (!key) return no('bad', null, 'badKey');
  const serial = licenceSerial(key), p = profile(P);
  if (!p.codes || typeof p.codes !== 'object' || Array.isArray(p.codes)) p.codes = {};
  if (own(p.codes, serial)) { claim(P, serial, null); return no('used', null, 'used'); }
  if (flying.has(serial)) return flying.get(serial);            // a second tap gets the first tap's answer
  const t = P.now();
  while (tries.length && (t - tries[0] > TRIES_MS || t < tries[0])) tries.shift();
  if (tries.length >= TRIES) return no('slow');
  tries.push(t);
  const run = (async () => {
    const r = await redeemGumroad({
      fetchFn: fetchOf(P), products: P.shops, key, prefer: P.lastPack, pending: claims(P),
      note: (s, id) => claim(P, s, id),
      allow: (id) => {                                          // asked before the shop counts the use
        const q = profile(P), pr = product(id);
        if (!q || !pr) return 'bad';
        if (pr.once && q.perks && q.perks[pr.id] === true) return 'owned';
        return q.codes && typeof q.codes === 'object' && Object.keys(q.codes).length >= MAX_CODES ? 'full' : null;
      },
    });
    if (!r.ok) return no(r.why, r.product && product(r.product) ? { product: product(r.product) } : null, r.why === 'net' && embedded(P) ? 'netEmbedded' : KEY_TEXT[r.why] || 'badKey');
    // The shop has counted this key for this device. Nothing waits between here and the save.
    const done = hand(P, r.product, 'key', (q) => { if (!q.codes || typeof q.codes !== 'object' || Array.isArray(q.codes)) q.codes = {}; q.codes[serial] = true; });
    if (done.ok) claim(P, serial, null);                        // not delivered = the note stays, and trying again delivers
    return done;
  })();
  flying.set(serial, run);
  try { return await run; } finally { flying.delete(serial); }
}

// ---------------------------------------------------------------- a code on the game link
function readLinkCode(P, ctx, w) {
  let raw = null;
  try {
    const q = ctx && ctx.query && typeof ctx.query.get === 'function' ? ctx.query : (w && w.location && typeof URLSearchParams !== 'undefined' ? new URLSearchParams(w.location.search || '') : null);
    raw = q ? q.get('code') : null;
  } catch (e) { raw = null; }
  if (typeof raw !== 'string') return null;
  const code = cleanCode(raw);
  if (parseCode(code)) return code;                             // looks like a code; who signed it is checked when it is redeemed
  const key = P.canKeys ? findKey(raw) : '';
  return isShopKey(key) ? key : null;                           // looks like a licence key; the shop is asked when it is redeemed
}
/** After a final answer about the link's code (taken, used, expired, not valid) stop offering it and take it out of
 *  the address bar, so a shared or bookmarked link does not carry it around. */
function settle(P, text, result) {
  const final = result.ok || ['bad', 'used', 'expired', 'owned', 'refunded'].indexOf(result.why) >= 0;
  if (final && P.linkCode && (cleanCode(text) === P.linkCode || findKey(text) === P.linkCode)) {
    P.linkCode = null;
    const w = win();
    try {
      const u = new URL(w.location.href);
      if (u.searchParams.has('code')) { u.searchParams.delete('code'); w.history.replaceState(w.history.state, '', u.pathname + u.search + u.hash); }
    } catch (e) { /* no address bar to tidy */ }
  }
  return result;
}
