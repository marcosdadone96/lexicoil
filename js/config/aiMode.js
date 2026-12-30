/**
 * Single switch for every paid AI provider (Anthropic, Gemini, ElevenLabs).
 *
 * AI_LIVE = false → beta without AI: corrections, lookups and exercises come from fixed code
 *                   (js/engine/offlineTutor.js) and no provider is ever contacted.
 * AI_LIVE = true  → launch version with AI. Change this one line and deploy.
 *
 * Browser and Netlify functions read this same file. LC_AI_MODE=on|off overrides it on the
 * server only (tests, emergencies).
 */
(function (root) {
  const AI_LIVE = false;

  function aiLive() {
    if (typeof process !== 'undefined' && process.env) {
      const v = String(process.env.LC_AI_MODE || '').toLowerCase();
      if (v === 'on') return true;
      if (v === 'off') return false;
    }
    return AI_LIVE;
  }

  /** Last barrier, called right before each paid request. */
  function assertAiLive(provider) {
    if (aiLive()) return;
    const err = new Error('ai_paused');
    err.code = 'ai_paused';
    err.provider = provider || null;
    throw err;
  }

  const api = { AI_LIVE, aiLive, assertAiLive };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  if (root && root.document) {
    root.LcAiMode = api;
    if (!AI_LIVE) root.LC_DISABLE_LIVE_AI = true;
  }
})(typeof window !== 'undefined' ? window : null);
