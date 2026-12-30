'use strict';

const { assertAiLive } = require('../../../js/config/aiMode.js');

const { getQuotaState } = require('./quotaLib.js');
const { checkActionAccess, feedbackLevelForPlan, isPaidPlan } = require('./actionAccessLib.js');
const { ProviderError } = require('./aiErrors.js');

/** Extract first JSON object from AI text (no logging of content). */
function extractJsonObject(raw) {
  let s = String(raw || '').replace(/```json\s*|```/gi, '').trim();
  const start = s.indexOf('{');
  if (start < 0) return null;
  s = s.slice(start);
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (inStr) {
      if (esc) esc = false;
      else if (c === '\\') esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}') {
      depth--;
      if (depth === 0) {
        try {
          return JSON.parse(s.slice(0, i + 1));
        } catch (_) {
          return null;
        }
      }
    }
  }
  try {
    return JSON.parse(s);
  } catch (_) {
    return null;
  }
}

function certName(lang) {
  if (lang === 'de') return 'Goethe-Zertifikat';
  if (lang === 'es') return 'DELE';
  return 'Cambridge English';
}

async function requireActionAccess(event, action) {
  const state = await getQuotaState(event);
  if (!state.ok) {
    if (state.error === 'token_revoked') {
      return { ok: false, status: 401, error: 'token_revoked' };
    }
    return { ok: false, status: 401, error: 'login_required' };
  }
  if (!state.authenticated) {
    return { ok: false, status: 401, error: 'login_required' };
  }
  const access = checkActionAccess(state.plan, action);
  if (!access.ok) {
    return {
      ok: false,
      status: access.error === 'login_required' ? 401 : 403,
      error: access.error,
      plan: state.plan,
    };
  }
  return {
    ok: true,
    plan: state.plan,
    feedbackLevel: feedbackLevelForPlan(state.plan),
    paid: isPaidPlan(state.plan),
  };
}

/** @deprecated use requireActionAccess(event, action) */
async function requireProPlan(event) {
  const state = await getQuotaState(event);
  if (!state.ok) {
    if (state.error === 'token_revoked') {
      return { ok: false, status: 401, error: 'token_revoked' };
    }
    return { ok: false, status: 401, error: 'login_required' };
  }
  if (!state.authenticated) {
    return { ok: false, status: 401, error: 'login_required' };
  }
  if (!isPaidPlan(state.plan)) {
    return { ok: false, status: 403, error: 'pro_only', plan: state.plan };
  }
  return { ok: true, plan: state.plan, feedbackLevel: 'full', paid: true };
}

async function callAnthropicJson(apiKey, { model, maxTokens, system, userContent, timeoutMs = 50000 }) {
  let res;
  try {
    assertAiLive('anthropic');
    res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system: system || undefined,
        messages: [{ role: 'user', content: userContent }],
      }),
      signal: typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
        ? AbortSignal.timeout(timeoutMs)
        : undefined,
    });
  } catch (err) {
    throw new ProviderError(err?.message || 'anthropic_fetch_failed', {
      provider: 'anthropic',
      upstreamCode: err?.name || err?.code || 'fetch_failed',
      category: err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'provider_timeout' : 'provider_unavailable',
    });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg =
      data?.error?.message ||
      (typeof data?.error === 'string' ? data.error : '') ||
      `Anthropic API error (${res.status})`;
    throw new ProviderError(msg, {
      provider: 'anthropic',
      status: res.status,
      upstreamCode: data?.error?.type || data?.error?.code || null,
    });
  }
  const text = (data.content || []).map((part) => part.text || '').join('');
  if (!String(text).trim()) {
    throw new ProviderError('empty_anthropic_response', {
      provider: 'anthropic',
      upstreamCode: 'empty_response',
      category: 'provider_empty_response',
    });
  }
  return { text, usage: data.usage || null };
}

module.exports = {
  extractJsonObject,
  certName,
  requireProPlan,
  requireActionAccess,
  feedbackLevelForPlan,
  callAnthropicJson,
};
