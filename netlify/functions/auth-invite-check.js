'use strict';

/**
 * Checks a beta invite code BEFORE the browser creates the Supabase identity.
 * Supabase sign-up never sees the code, so a typo used to surface only after the
 * person had confirmed their email. Read-only: the place is reserved later, in
 * auth-register / completeSupabaseSession. Never says whether an email has an account.
 */
const { getStoreForEvent } = require('./lib/blobStore.js');
const { corsHeaders, parseJsonBody, jsonResponse } = require('./lib/http.js');
const { checkIpRateLimit, recordIpRateLimitHit } = require('./lib/ipRateLimit.js');
const { checkBetaInvite } = require('./lib/betaInvite.js');

const LIMIT = 10;
const WINDOW_MS = 15 * 60 * 1000;

exports.handler = async (event) => {
  const cors = corsHeaders(event);
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors };
  if (event.httpMethod !== 'POST') return jsonResponse(405, cors, { error: 'method_not_allowed' });

  let body;
  try {
    body = parseJsonBody(event);
  } catch (_) {
    return jsonResponse(400, cors, { error: 'invalid_json' });
  }

  const store = getStoreForEvent(event);
  const rl = await checkIpRateLimit(store, event, 'ratelimit_invite', { limit: LIMIT, windowMs: WINDOW_MS });
  if (!rl.ok) return jsonResponse(429, cors, { error: 'too_many_attempts' });

  const result = await checkBetaInvite(store, body?.email, body?.inviteCode);
  if (!result.ok) {
    // Only wrong codes count, so a classroom behind one IP is not locked out.
    if (result.error === 'beta_invite_required') await recordIpRateLimitHit(store, { ...rl, windowMs: WINDOW_MS });
    return jsonResponse(result.status || 403, cors, { error: result.error });
  }
  return jsonResponse(200, cors, { ok: true });
};
