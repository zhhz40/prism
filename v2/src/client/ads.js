// Prism Tag v2 - Ads (SPEC 12.7): rewarded ads ("watch to double your cash"). Owner: pay agent.
// Placeholder with the contract API; everything is off until the module is written.
export const Ads = {
  provider: 'off',          // 'off' | 'gpt' | 'test'
  init(ctx) { this.ctx = ctx; },
  /** Can a rewarded ad be offered right now? */
  ready() { return false; },
  /** Show one rewarded ad. Resolves { ok: true } only when the reward was earned, else { ok: false, why }. */
  async rewarded() { return { ok: false, why: 'off' }; },
};
