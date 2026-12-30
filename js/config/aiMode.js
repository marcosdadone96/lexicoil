/**
 * Single switch for every paid AI provider (Anthropic, Gemini, ElevenLabs).
 *
 * AI_LIVE = false → beta without AI: corrections, lookups and exercises come from fixed code
 *                   (js/engine/offlineTutor.js) and no provider is ever contacted.
 * AI_LIVE = true  → launch version with AI. Change this one line and deploy.
 *
 * Browser and Netlify functions read this same file. Server env BETA_NO_AI=1 forces the
 * no-AI beta fail-closed (it wins over LC_AI_MODE=on); LC_AI_MODE=on|off is the older
 * server-only override (tests, emergencies).
 */
(function (root) {
  const AI_LIVE = false;

  function envFlag(name) {
    if (typeof process === 'undefined' || !process.env) return null;
    const v = String(process.env[name] || '').trim().toLowerCase();
    if (['1', 'true', 'yes', 'on'].includes(v)) return true;
    if (['0', 'false', 'no', 'off'].includes(v)) return false;
    return null;
  }

  function aiLive() {
    if (envFlag('BETA_NO_AI') === true) return false;
    const lc = typeof process !== 'undefined' && process.env
      ? String(process.env.LC_AI_MODE || '').toLowerCase() : '';
    if (lc === 'on') return true;
    if (lc === 'off') return false;
    return AI_LIVE;
  }

  /** True while the no-AI beta is in force (explicit flag or AI_LIVE off). */
  function betaNoAi() {
    return !aiLive();
  }

  /** Last barrier, called right before each paid request. */
  function assertAiLive(provider) {
    if (aiLive()) return;
    const err = new Error('beta_no_ai');
    err.code = 'beta_no_ai';
    err.provider = provider || null;
    throw err;
  }

  const api = { AI_LIVE, aiLive, betaNoAi, assertAiLive };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && root.document) {
    root.LcAiMode = api;
    if (!AI_LIVE) root.LC_DISABLE_LIVE_AI = true;
  }
})(typeof window !== 'undefined' ? window : null);
