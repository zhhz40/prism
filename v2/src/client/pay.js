// Prism Tag v2 - Pay (SPEC 12.6): the real-money store and redeem codes. Owner: pay agent.
// Placeholder with the contract API; everything is off until the module is written.
export const Pay = {
  provider: 'off',          // 'off' | 'links' | 'test'
  enabled: false,           // true = the store tab can sell (provider is not 'off')
  canRedeem: false,         // true = a public key is configured, so the code field is shown
  init(ctx) { this.ctx = ctx; },
  /** The products on sale: [{ id, name, usd, price (label), give, tag, text, bonus (%), owned (once-products), url }]. */
  products() { return []; },
  /** Start a purchase. Resolves { ok: true, product, got } when it was delivered, else { ok: false, why }. */
  async buy(productId) { return { ok: false, why: 'off' }; },
  /** Redeem a code. Resolves { ok: true, product, got } or { ok: false, why }. */
  async redeem(code) { return { ok: false, why: 'off' }; },
};
