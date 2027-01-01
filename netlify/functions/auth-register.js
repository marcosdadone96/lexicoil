'use strict';

const bcrypt = require('bcryptjs');
const { getStoreForEvent } = require('./lib/blobStore.js');
const {
  getJwtSecret,
  normalizeEmail,
  userKey,
  signAuthToken,
  getTokenVersion,
} = require('./lib/authLib.js');
const { corsHeaders, parseJsonBody, authSessionResponse, jsonResponse } = require('./lib/http.js');
const { parseFreeComboFromBody, ensureUserFreeCombo, freeComboForResponse } = require('./lib/freeComboLib.js');
const { checkIpRateLimit, recordIpRateLimitHit } = require('./lib/ipRateLimit.js');
const { reserveBetaPlace, releaseBetaPlace, INVITE_LIMIT, INVITE_WINDOW_MS } = require('./lib/betaInvite.js');
const { marketingConsentRecord } = require('./lib/marketingConsent.js');
const {
  skipEmailVerify,
  createEmailVerifyToken,
  sendUserVerifyEmail,
} = require('./lib/emailVerify.js');

const REGISTER_LIMIT = 5;
const REGISTER_WINDOW_MS = 24 * 60 * 60 * 1000;

exports.handler = async (event) => {
  const cors = corsHeaders(event);
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors };
  if (event.httpMethod !== 'POST') {
    return jsonResponse(405, cors, { error: 'method_not_allowed' });
  }
  if (!getJwtSecret()) {
    return jsonResponse(503, cors, { error: 'auth_not_configured' });
  }

  let body;
  try {
    body = parseJsonBody(event);
  } catch (_) {
    return jsonResponse(400, cors, { error: 'invalid_json' });
  }

  const name = String(body.name || '').trim().slice(0, 80);
  const email = normalizeEmail(body.email);
  const password = String(body.password || '');
  if (!name || !email || password.length < 6) {
    return jsonResponse(400, cors, { error: 'invalid_fields' });
  }

  const store = getStoreForEvent(event);
  const rl = await checkIpRateLimit(store, event, 'ratelimit_register', {
    limit: REGISTER_LIMIT,
    windowMs: REGISTER_WINDOW_MS,
  });
  if (!rl.ok) {
    return jsonResponse(429, cors, { error: 'too_many_registrations' });
  }

  const key = userKey(email);

  // Beta gate: new accounts need an invite code and a free place (max 50).
  // Existing emails keep the normal email_taken path without consuming a place.
  let betaReservation = null;
  let existingUser = null;
  if (store) {
    try {
      existingUser = await store.get(key, { type: 'json' });
    } catch (_) {
      // Unknown whether the account exists: fail closed, do not reserve.
      return jsonResponse(503, cors, { error: 'auth_service_unavailable' });
    }
  }
  if (!existingUser) {
    // Same counter as auth-invite-check: guessing codes here must not get around its limit.
    const inviteRl = await checkIpRateLimit(store, event, 'ratelimit_invite', { limit: INVITE_LIMIT, windowMs: INVITE_WINDOW_MS });
    if (!inviteRl.ok) return jsonResponse(429, cors, { error: 'too_many_attempts' });
    betaReservation = await reserveBetaPlace(store, email, body.inviteCode || body.betaInviteCode);
    if (!betaReservation.ok) {
      if (betaReservation.error === 'beta_invite_required') await recordIpRateLimitHit(store, { ...inviteRl, windowMs: INVITE_WINDOW_MS });
      return jsonResponse(betaReservation.status || 403, cors, { error: betaReservation.error });
    }
  }

  const requireVerify = !skipEmailVerify();
  const user = ensureUserFreeCombo({
    name,
    email,
    passwordHash: bcrypt.hashSync(password, 10),
    plan: 'free',
    pro: false,
    createdAt: Date.now(),
    freeCombo: parseFreeComboFromBody(body),
    emailVerified: requireVerify ? false : true,
    emailVerifiedAt: requireVerify ? null : Date.now(),
    marketingConsent: marketingConsentRecord(body.marketingOptIn, 'register'),
  });

  // B-3 fix: atomic write with onlyIfNew — prevents race-condition account overwrite
  const writeResult = await store.setJSON(key, user, { onlyIfNew: true });
  if (writeResult && writeResult.modified === false) {
    if (betaReservation?.gated && !betaReservation.already) await releaseBetaPlace(store, email);
    return jsonResponse(409, cors, { error: 'email_taken' });
  }

  await recordIpRateLimitHit(store, { ...rl, windowMs: REGISTER_WINDOW_MS });

  if (requireVerify) {
    try {
      const token = await createEmailVerifyToken(store, email);
      await sendUserVerifyEmail(email, name, token);
    } catch (err) {
      console.error('[auth-register] verify email failed:', err.message);
    }
    return jsonResponse(200, cors, {
      pendingConfirmation: true,
      email,
      message: 'Check your email to confirm your account before signing in.',
    });
  }

  const session = signAuthToken(email, name, getTokenVersion(user));
  return authSessionResponse(200, cors, {
    expiresAt: session.expiresAt,
    user: {
      name,
      email,
      plan: 'free',
      pro: false,
      freeCombo: freeComboForResponse(user),
    },
  }, session.token, event);
};
