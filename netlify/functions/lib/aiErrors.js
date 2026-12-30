'use strict';

/**
 * Public AI error contract.
 *
 * Provider responses can mention account balance, billing, keys, model
 * configuration, or other operational details. Those details belong in
 * structured server logs only; clients receive a stable code, a friendly
 * message, and a request id they can quote to support.
 */

const crypto = require('crypto');

const PUBLIC_MESSAGES = Object.freeze({
  ai_unavailable: 'AI is temporarily unavailable. Please try again later.',
  try_again_later: 'AI is busy right now. Please try again in a moment.',
  ai_credits_exhausted: 'You do not have enough AI credits for this action.',
  quota_exceeded: 'You have reached your monthly exam quota.',
  invalid_request: 'That request could not be processed. Please check it and try again.',
  parse_failed: 'AI returned an unusable result. No credits were used.',
  eval_unavailable: 'AI evaluation is temporarily unavailable. Please try again later.',
  partner_unavailable: 'The speaking partner is temporarily unavailable. Please try again later.',
  verify_unavailable: 'Exam verification is temporarily unavailable. Please try again later.',
  live_gen_disabled: 'Live exam generation is temporarily unavailable.',
  quota_service_unavailable: 'Billing could not be confirmed, so the result was not delivered. Please try again.',
});

class ProviderError extends Error {
  constructor(message, opts = {}) {
    super(message || 'provider_error');
    this.name = 'ProviderError';
    this.provider = opts.provider || 'ai';
    this.status = Number(opts.status) || null;
    this.upstreamCode = opts.upstreamCode || opts.code || null;
    this.code = this.upstreamCode;
    this.category = opts.category || null;
    this.daily = opts.daily === true;
    this.finishReason = opts.finishReason || null;
  }
}

function newAiRequestId(prefix = 'ai') {
  const rand = typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID().replace(/-/g, '').slice(0, 24)
    : crypto.randomBytes(12).toString('hex');
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

function sanitizeForLog(value, max = 240) {
  return String(value || '')
    .replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, '[email]')
    .replace(/\b(sk-[A-Za-z0-9_-]{8,}|AIza[A-Za-z0-9_-]{8,}|Bearer\s+[A-Za-z0-9._-]+)/gi, '[secret]')
    .replace(/([?&](?:key|api_key|token)=)[^&\s]+/gi, '$1[secret]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function classifyProviderError(err, opts = {}) {
  const status = Number(opts.status || err?.status || err?.statusCode) || null;
  const upstreamCode = String(opts.upstreamCode || err?.upstreamCode || err?.code || '').toLowerCase();
  const message = String(opts.message || err?.message || '').toLowerCase();
  const haystack = `${upstreamCode} ${message}`;

  if (err?.category) return err.category;
  if (/timeout|timed out|aborterror|deadline|etimedout/.test(haystack) || err?.name === 'AbortError' || err?.name === 'TimeoutError') {
    return 'provider_timeout';
  }
  if (/credit balance|billing|payment required|insufficient_quota|quota exceeded.*billing|balance.*low|out of credits|purchase credits/.test(haystack)) {
    return 'provider_billing_or_capacity';
  }
  if (status === 429 || /rate.?limit|too many requests|resource_exhausted|daily quota|quota.*exceeded/.test(haystack)) {
    return 'provider_rate_limited';
  }
  if (status === 401 || status === 403 || /api key|invalid_api_key|authentication|permission denied|key_missing|key_misconfigured|unauthorized/.test(haystack)) {
    return 'provider_auth_or_config';
  }
  if (/empty_.*response|empty response|no candidates|finishreason.*safety/.test(haystack)) {
    return 'provider_empty_response';
  }
  if (/parse_failed|unparseable|invalid json|malformed/.test(haystack)) {
    return 'provider_parse_failed';
  }
  if (status === 400 || /invalid_request|invalid request|model.*not found|unknown model/.test(haystack)) {
    // A model/configuration 400 is operational, not something the learner can fix.
    if (/model|api key|configuration/.test(haystack)) return 'provider_auth_or_config';
    return 'provider_invalid_request';
  }
  if (status >= 500 || /overloaded|unavailable|econnreset|enotfound|fetch failed|network/.test(haystack)) {
    return 'provider_unavailable';
  }
  return 'internal_error';
}

function publicCodeForCategory(category, fallback = 'ai_unavailable') {
  if (category === 'provider_rate_limited' || category === 'provider_timeout') return 'try_again_later';
  if (category === 'provider_parse_failed' || category === 'provider_empty_response') return fallback === 'ai_unavailable' ? 'ai_unavailable' : fallback;
  if (category === 'provider_invalid_request') return 'invalid_request';
  return fallback;
}

function logAiError({ requestId, provider = 'ai', operation = 'ai', err = null, category = null, status = null, billed = false, refund = null } = {}) {
  const resolvedCategory = category || classifyProviderError(err, { status });
  const resolvedStatus = Number(status || err?.status || err?.statusCode) || null;
  const alert = resolvedCategory === 'provider_billing_or_capacity' || resolvedCategory === 'provider_auth_or_config';
  const entry = {
    event: alert ? 'ai_provider_capacity_alert' : 'ai_provider_error',
    requestId: requestId || null,
    provider,
    operation,
    category: resolvedCategory,
    providerStatus: resolvedStatus,
    upstreamCode: sanitizeForLog(err?.upstreamCode || err?.code || '', 80) || null,
    // Truncated/sanitized operational detail for server logs only.
    detail: sanitizeForLog(err?.message || '', 240) || null,
    billed,
    refund,
    alert,
  };
  console.error(`[ai-error] ${JSON.stringify(entry)}`);
  return entry;
}

function publicAiErrorBody(err, opts = {}) {
  const requestId = opts.requestId || newAiRequestId();
  const category = opts.category || classifyProviderError(err, opts);
  const code = opts.code || publicCodeForCategory(category, opts.fallbackCode || 'ai_unavailable');
  return {
    ok: false,
    error: code,
    message: opts.message || PUBLIC_MESSAGES[code] || PUBLIC_MESSAGES.ai_unavailable,
    requestId,
    billed: opts.billed === true,
    ...(opts.extra || {}),
  };
}

function publicAiErrorResponse(jsonResponse, cors, err, opts = {}) {
  const requestId = opts.requestId || newAiRequestId();
  const category = opts.category || classifyProviderError(err, opts);
  if (opts.log !== false) {
    logAiError({
      requestId,
      provider: opts.provider || err?.provider || 'ai',
      operation: opts.operation || 'ai',
      err,
      category,
      status: opts.status,
      billed: opts.billed === true,
      refund: opts.refund || null,
    });
  }
  const body = publicAiErrorBody(err, { ...opts, requestId, category });
  const status = opts.statusCode || (body.error === 'invalid_request' ? 400 : body.error === 'ai_credits_exhausted' ? 402 : body.error === 'quota_exceeded' ? 429 : 503);
  return jsonResponse(status, cors, body);
}

module.exports = {
  PUBLIC_MESSAGES,
  ProviderError,
  newAiRequestId,
  sanitizeForLog,
  classifyProviderError,
  publicCodeForCategory,
  logAiError,
  publicAiErrorBody,
  publicAiErrorResponse,
};
