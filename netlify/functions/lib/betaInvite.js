'use strict';

/**
 * Beta invite gate: while BETA_NO_AI is on, new accounts need the shared invite
 * code (env BETA_INVITE_CODE, never in the repo) and at most BETA_MAX_USERS
 * (default 50) distinct emails are admitted. Reservations live in one CAS
 * record keyed by sha256(email), so concurrent registrations cannot overshoot
 * the cap and a retry by the same email does not consume a second place.
 * Existing accounts are never gated here: callers only reserve for new users.
 */
const crypto = require('crypto');
const { betaNoAi } = require('../../../js/config/aiMode.js');
const { casWriteJson } = require('./casBlob.js');

/** Wrong codes allowed per IP, shared by every route that accepts one. */
const INVITE_LIMIT = 10;
const INVITE_WINDOW_MS = 15 * 60 * 1000;

const COUNT_KEY = 'beta:invite:admitted:v1';

function betaGateEnabled() {
  return betaNoAi();
}

function betaMaxUsers() {
  const n = Number(process.env.BETA_MAX_USERS);
  // The beta is 50 places: a mistyped env value must never widen it.
  return Number.isFinite(n) && n > 0 ? Math.min(50, Math.floor(n)) : 50;
}

function emailHash(email) {
  return crypto.createHash('sha256').update(String(email || '').trim().toLowerCase()).digest('hex');
}

function inviteCodeOk(code) {
  // Case-insensitive: the code is dictated and typed on phones.
  const expected = String(process.env.BETA_INVITE_CODE || '').trim().toUpperCase();
  if (!expected) return null; // not configured: caller fails closed
  const given = String(code || '').trim().toUpperCase();
  if (!given || given.length !== expected.length) return false;
  try {
    return crypto.timingSafeEqual(Buffer.from(given), Buffer.from(expected));
  } catch {
    return false;
  }
}

/**
 * Reserve a beta place for a NEW account.
 * Returns { ok:true, already?:boolean, count } or { ok:false, error, status }.
 * When the gate is off this is a no-op success (normal launch registration).
 */
async function reserveBetaPlace(store, email, inviteCode) {
  if (!betaGateEnabled()) return { ok: true, gated: false };
  const codeOk = inviteCodeOk(inviteCode);
  if (codeOk === null) return { ok: false, status: 503, error: 'beta_not_configured' };
  if (!codeOk) return { ok: false, status: 403, error: 'beta_invite_required' };
  if (!store) return { ok: false, status: 503, error: 'beta_not_configured' };
  const hash = emailHash(email);
  const max = betaMaxUsers();
  try {
    return await casWriteJson(store, COUNT_KEY, (current) => {
      const admitted = Array.isArray(current?.admitted) ? current.admitted : [];
      if (admitted.includes(hash)) {
        return { skip: true, result: { ok: true, gated: true, already: true, count: admitted.length } };
      }
      if (admitted.length >= max) {
        return { skip: true, result: { ok: false, status: 403, error: 'beta_full', count: admitted.length } };
      }
      const next = [...admitted, hash];
      return {
        payload: { admitted: next, max, updatedAt: Date.now() },
        result: { ok: true, gated: true, count: next.length },
      };
    }, { logTag: '[beta-invite]' });
  } catch (err) {
    console.error('[beta-invite] reservation failed:', err.message);
    return { ok: false, status: 503, error: 'beta_not_configured' };
  }
}

/** Same answer reserveBetaPlace would give, without taking a place. */
async function checkBetaInvite(store, email, inviteCode) {
  if (!betaGateEnabled()) return { ok: true, gated: false };
  const codeOk = inviteCodeOk(inviteCode);
  if (codeOk === null || !store) return { ok: false, status: 503, error: 'beta_not_configured' };
  if (!codeOk) return { ok: false, status: 403, error: 'beta_invite_required' };
  try {
    const current = await store.get(COUNT_KEY, { type: 'json' });
    const admitted = Array.isArray(current?.admitted) ? current.admitted : [];
    if (admitted.length >= betaMaxUsers() && !admitted.includes(emailHash(email))) {
      return { ok: false, status: 403, error: 'beta_full' };
    }
    return { ok: true, gated: true };
  } catch (err) {
    console.error('[beta-invite] check failed:', err.message);
    return { ok: false, status: 503, error: 'beta_not_configured' };
  }
}

/**
 * Release a reservation when account creation then fails (e.g. email taken)
 * or the account is deleted. Runs even if the gate is currently off: the
 * admitted hash must not outlive the account or keep its place taken.
 */
async function releaseBetaPlace(store, email) {
  if (!store) return;
  const hash = emailHash(email);
  try {
    await casWriteJson(store, COUNT_KEY, (current) => {
      const admitted = Array.isArray(current?.admitted) ? current.admitted : [];
      if (!admitted.includes(hash)) return { skip: true, result: false };
      return {
        payload: { admitted: admitted.filter((h) => h !== hash), max: betaMaxUsers(), updatedAt: Date.now() },
        result: true,
      };
    }, { logTag: '[beta-invite]' });
  } catch (err) {
    console.warn('[beta-invite] release failed:', err.message);
  }
}

module.exports = { betaGateEnabled, betaMaxUsers, checkBetaInvite, reserveBetaPlace, releaseBetaPlace, COUNT_KEY, INVITE_LIMIT, INVITE_WINDOW_MS };
