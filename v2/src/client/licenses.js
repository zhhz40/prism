// Prism Tag v2 — licence keys checked with the shop that sold them (SPEC 12.6).
// There is no server of ours. A shop that issues one licence key per sale and offers a public "verify" call lets
// the game ask, straight from the page: is this key real, which product is it for, how often has it been used?
// The shop counts the uses, so one key pays out on one device only, everywhere in the world.
// Pure: the caller passes fetch and keeps the "claim begun" notes (so a lost answer never costs a buyer their pack).

/** Gumroad: no token needed, calls from a web page are allowed, `uses` is counted on their side. */
const GUMROAD_URL = 'https://api.gumroad.com/v2/licenses/verify';
const WAIT_MS = 12000;

/** What the buyer pasted, without spaces or line breaks; '' when it cannot be a licence key. */
export function cleanKey(text) {
  const k = String(text == null ? '' : text).replace(/\s+/g, '');
  return /^[A-Za-z0-9][A-Za-z0-9_-]{7,95}$/.test(k) ? k : '';
}

/** The licence key inside whatever was pasted ("Your key: 1A2B3C4D-..." or a link that carries it); '' when there is none. */
export function findKey(text) {
  const t = String(text == null ? '' : text).slice(0, 4096);
  const m = /(?:^|[^A-Za-z0-9])([A-Fa-f0-9]{8}(?:-[A-Fa-f0-9]{8}){3})(?![A-Za-z0-9])/.exec(t);
  if (m) return m[1].toUpperCase();
  const k = cleanKey(t);                                    // another shape: passed on as typed, unless it is plainly just words
  if (isShopKey(k.toUpperCase())) return k.toUpperCase();   // the shop's shape with a line break inside it
  return k.length >= 16 && /\d/.test(k) ? k : '';
}

/** Does this look exactly like a key the shop hands out (four groups of eight)? */
export const isShopKey = (k) => typeof k === 'string' && /^[A-F0-9]{8}(?:-[A-F0-9]{8}){3}$/.test(k);

/** The name a redeemed licence key is remembered under in the profile (`profile.codes`). */
export const licenceSerial = (key) => 'g:' + key;

/** One call to the shop. Resolves { status: 'ok' | 'unknown' | 'disabled' | 'net', uses, refunded, test }. */
async function gumroadVerify(fetchFn, productId, key, claim, waitMs) {
  const body = 'product_id=' + encodeURIComponent(productId) + '&license_key=' + encodeURIComponent(key) + '&increment_uses_count=' + (claim ? 'true' : 'false');
  const ctl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => ctl.abort(), waitMs) : null;
  try {
    const res = await fetchFn(GUMROAD_URL, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' }, body, signal: ctl ? ctl.signal : undefined });
    let json = null;
    try { json = await res.json(); } catch (e) { json = null; }
    if (res.status === 200 && json && json.success === true) {
      const uses = Number(json.uses), pu = json.purchase && typeof json.purchase === 'object' ? json.purchase : {};
      if (!Number.isFinite(uses) || uses < 0) return { status: 'net' };
      return { status: 'ok', uses, refunded: !!(pu.refunded || pu.chargebacked || pu.disputed), test: pu.test === true };
    }
    if (res.status === 404 && json && json.success === false) {
      return { status: /disabled|expired|revoked/i.test(String(json.message || '')) ? 'disabled' : 'unknown' };
    }
    return { status: 'net' };          // busy, rate-limited, a proxy page: nothing is known, so nothing is decided
  } catch (e) {
    return { status: 'net' };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Turn a Gumroad licence key into one of our products, at most once.
 *   products  { ourProductId: gumroadProductId }   (entries without an id are skipped)
 *   prefer    our product id to try first (the pack whose checkout the player last opened), optional
 *   pending   { serial: ourProductId }  claims this device began and never saw confirmed
 *   note      (serial, ourProductId | null) => void   keep / forget such a claim; must be saved before it returns
 *   allow     (ourProductId) => null | reason   asked once the product is known and BEFORE the shop counts the use:
 *             a reason (for example 'owned') stops there, so the key stays unused and can go to someone else
 * Resolves { ok: true, product, serial, test } — the caller then delivers the product, records the serial in the
 * profile and forgets the claim — or { ok: false, why: 'bad' | 'used' | 'refunded' | 'net' | 'off' | reason, product? }.
 */
export async function redeemGumroad({ fetchFn, products, key, prefer, pending, note, allow, waitMs = WAIT_MS }) {
  const k = findKey(key);
  const ids = Object.keys(products || {}).filter((id) => typeof products[id] === 'string' && products[id]);
  if (typeof fetchFn !== 'function' || !ids.length) return { ok: false, why: 'off' };
  if (!k) return { ok: false, why: 'bad' };
  const serial = licenceSerial(k), mine = pending && typeof pending[serial] === 'string' ? pending[serial] : null;
  const order = [mine, prefer, ...ids].filter((id, i, a) => id && ids.includes(id) && a.indexOf(id) === i);
  const keep = typeof note === 'function' ? note : () => {};

  let product = null, seen = null;
  for (const id of order) {
    const r = await gumroadVerify(fetchFn, products[id], k, false, waitMs);
    if (r.status === 'net') return { ok: false, why: 'net' };
    if (r.status === 'disabled') { if (mine) keep(serial, null); return { ok: false, why: 'refunded' }; }
    if (r.status === 'ok') { product = id; seen = r; break; }
  }
  if (!product) { if (mine) keep(serial, null); return { ok: false, why: 'bad' }; }
  if (seen.refunded) { if (mine) keep(serial, null); return { ok: false, why: 'refunded' }; }

  // This device began the claim earlier and the shop counted it, but the answer never arrived: it is ours.
  if (seen.uses === 1 && mine === product) return { ok: true, product, serial, test: !!seen.test };
  if (seen.uses !== 0) { if (mine) keep(serial, null); return { ok: false, why: 'used' }; }
  const stop = typeof allow === 'function' ? allow(product) : null;
  if (stop) return { ok: false, why: String(stop), product };       // nothing was counted: the key is still good

  keep(serial, product);                                   // remember before the shop counts the use
  const c = await gumroadVerify(fetchFn, products[product], k, true, waitMs);
  if (c.status === 'net') return { ok: false, why: 'net' };       // the note stays: trying again settles it
  if (c.status !== 'ok' || c.refunded) { keep(serial, null); return { ok: false, why: c.status === 'ok' || c.status === 'disabled' ? 'refunded' : 'bad' }; }
  if (c.uses !== 1) { keep(serial, null); return { ok: false, why: 'used' }; }     // another device got there first
  return { ok: true, product, serial, test: !!c.test };
}
