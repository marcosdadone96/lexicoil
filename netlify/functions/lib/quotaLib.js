'use strict';

// LexiCoil — quotaLib.js
// Server-side quota management using Netlify Blobs (CAS + idempotency).

const crypto        = require('crypto');
const { getStoreForEvent } = require('./blobStore.js');
const { clientIp } = require('./clientIp.js');
const { casWriteJson, readIdempotentResult, writeIdempotentResult } = require('./casBlob.js');
const { verifyAuthToken, userKey } = require('./authLib.js');
const { getBearer }  = require('./http.js');
const { betaNoAi } = require('../../../js/config/aiMode.js');
const { applyMonthlyAiReset, buildQuotaPayload } = require('./aiQuotaState.js');
const { aiMaxForPlan } = require('./freeTrialLib.js');
const PersonalPoolQuota = require('../../../js/library/personalPoolQuota.js');

const GUEST_MAX     = 2;
const FREE_MAX      = 5;
const BETA_FREE_MAX = 10; // two certifications to try, no Pro to buy (same value in js/bootstrap/state.js)
const PRO_MAX       = 12;
const GUEST_TTL_SEC = 30 * 24 * 60 * 60; // 30 days

function getMonthKey(date) {
  const { getMonthKey: monthKey } = require('./freeTrialLib.js');
  return monthKey(date);
}

function hashIp(ip) {
  // A-3 fix: use a dedicated salt so rotating AUTH_JWT_SECRET doesn't reset guest quotas
  const salt = process.env.GUEST_IP_SALT || process.env.AUTH_JWT_SECRET || process.env.LEXICOIL_JWT_SECRET || 'lexicoil-guest';
  return crypto.createHash('sha256').update(`${ip}:${salt}`).digest('hex').slice(0, 32);
}

async function loadUser(store, email) {
  try {
    return await store.get(userKey(email), { type: 'json' });
  } catch (_) {
    return null;
  }
}

function resolvePlan(user) {
  if (!user) return 'free';
  const plan = String(user.plan || '').toLowerCase();
  if (plan === 'pro_max') return 'pro_max';
  if (user.pro || plan === 'pro') return 'pro';
  return 'free';
}

function maxForPlan(plan) {
  if (plan === 'pro' || plan === 'pro_max') return PRO_MAX;
  if (plan === 'guest') return GUEST_MAX;
  return betaNoAi() ? BETA_FREE_MAX : FREE_MAX;
}

// Returns full quota state object � used by checkQuota and incrementQuota
async function getQuotaState(event) {
  const store = getStoreForEvent(event);
  const token = getBearer(event);
  const auth  = token ? verifyAuthToken(token) : { ok: false };

  if (auth.ok) {
    const user = await loadUser(store, auth.email);
    if (!user) return { ok: false, error: 'unauthorized', status: 401 };
    if (user.tokenVersion != null && auth.payload.tv !== user.tokenVersion) {
      return { ok: false, error: 'token_revoked', status: 401 };
    }

    const plan  = resolvePlan(user);
    const month = getMonthKey();
    const qKey  = `quota:${auth.email}`;
    let used = 0;
    const max = maxForPlan(plan);
    const aiMax = aiMaxForPlan(plan, user, month);
    try {
      const q = await store.get(qKey, { type: 'json' });
      if (q && q.month === month) used = Number(q.used) || 0;
    } catch (_) { /* fresh user */ }

    return {
      ok: true,
      authenticated: true,
      email: auth.email,
      plan,
      used,
      max,
      month,
      store,
      qKey,
      user,
      aiMax,
    };
  }

  // Guest � identified by IP hash
  const ipHash = hashIp(clientIp(event));
  const gKey   = `guest_quota:${ipHash}`;
  let used = 0;
  let expiresAt = 0;
  try {
    const g = await store.get(gKey, { type: 'json' });
    if (g) {
      expiresAt = g.expiresAt || 0;
      used = (expiresAt && Date.now() > expiresAt) ? 0 : (Number(g.used) || 0);
    }
  } catch (_) { /* fresh guest */ }

  return {
    ok: true,
    authenticated: false,
    plan: 'guest',
    used,
    max: GUEST_MAX,
    store,
    gKey,
    ipHash,
    expiresAt,
  };
}

// Returns { ok, used, max, plan, state } or { ok:false, status, error, ... }
async function checkQuota(event) {
  const state = await getQuotaState(event);
  if (!state.ok) {
    return {
      ok: false,
      status: state.status || (state.error === 'token_revoked' || state.error === 'unauthorized' ? 401 : 403),
      error: state.error || 'unauthorized',
    };
  }

  const cappedUsed = Math.min(Number(state.used) || 0, state.max);

  if (cappedUsed >= state.max) {
    return {
      ok:     false,
      status: 429,
      error:  'quota_exceeded',
      used:   cappedUsed,
      max:    state.max,
      plan:   state.plan,
    };
  }

  return {
    ok:    true,
    used:  state.used,
    max:   state.max,
    plan:  state.plan,
    state,
  };
}

function quotaIdemKey(scopeKey, requestId) {
  return `${scopeKey}:idem:${requestId}`;
}

function quotaRefundIdemKey(scopeKey, requestId) {
  return `${scopeKey}:idem:refund:${requestId}`;
}

function ledgerEntry(record, id) {
  return (Array.isArray(record?.billingLedger) ? record.billingLedger : []).find((e) => e?.id === id) || null;
}

function withLedgerEntry(record, entry) {
  const ledger = Array.isArray(record?.billingLedger) ? record.billingLedger : [];
  return [...ledger.filter((e) => e?.id !== entry.id), entry].slice(-200);
}

// Call after a successful AI generation to persist the new count (CAS + optional idempotency).
async function incrementQuota(quotaCheck, opts = {}) {
  if (!quotaCheck) return null;
  const s = quotaCheck.state || quotaCheck;
  if (!s || !s.ok || !s.store) return null;

  const scopeKey = s.authenticated ? s.qKey : s.gKey;
  const requestId = opts.requestId || s.requestId || null;
  const month = getMonthKey();

  if (requestId) {
    const priorRefund = await readIdempotentResult(s.store, quotaRefundIdemKey(scopeKey, requestId));
    if (priorRefund) {
      return {
        used: priorRefund.used,
        max: priorRefund.max ?? s.max,
        plan: priorRefund.plan ?? s.plan,
        error: 'quota_charge_already_refunded',
        refunded: true,
      };
    }
    const idemKey = quotaIdemKey(scopeKey, requestId);
    const prior = await readIdempotentResult(s.store, idemKey);
    if (prior) return prior;
  }

  const result = await casWriteJson(
    s.store,
    scopeKey,
    (current) => {
      let used = 0;
      let expiresAt = s.expiresAt;

      if (s.authenticated) {
        if (current && current.month === month) {
          used = Number(current.used) || 0;
        }
      } else if (current) {
        expiresAt = current.expiresAt || s.expiresAt;
        used =
          expiresAt && Date.now() > expiresAt ? 0 : Number(current.used) || 0;
      }

      const cappedUsed = Math.min(used, s.max);
      if (requestId && ledgerEntry(current, `quota_refund:${requestId}`)) {
        return {
          skip: true,
          result: { used: cappedUsed, max: s.max, plan: s.plan, error: 'quota_charge_already_refunded', refunded: true },
        };
      }
      if (requestId && ledgerEntry(current, `quota_charge:${requestId}`)) {
        return {
          skip: true,
          result: { used: cappedUsed, max: s.max, plan: s.plan, duplicate: true },
        };
      }
      if (cappedUsed >= s.max) {
        return {
          skip: true,
          result: {
            used: cappedUsed,
            max: s.max,
            plan: s.plan,
            error: 'quota_exceeded',
          },
        };
      }

      const newUsed = cappedUsed + 1;
      const version = (current?.version || 0) + 1;
      const aiMax = s.aiMax ?? aiMaxForPlan(s.plan, s.user, month);

      if (s.authenticated) {
        const normalized = applyMonthlyAiReset(current, aiMax, month);
        const withLedger = requestId
          ? { ...normalized, billingLedger: withLedgerEntry(normalized, { id: `quota_charge:${requestId}`, kind: 'quota_charge', requestId, month, at: Date.now() }) }
          : normalized;
        const payload = buildQuotaPayload({ ...withLedger, used: newUsed }, true);
        return {
          payload,
          result: {
            used: newUsed,
            max: s.max,
            plan: s.plan,
          },
        };
      }

      const payload = {
        used: newUsed,
        createdAt: current?.createdAt || Date.now(),
        expiresAt: expiresAt || Date.now() + GUEST_TTL_SEC * 1000,
        version,
        billingLedger: requestId
          ? withLedgerEntry(current, { id: `quota_charge:${requestId}`, kind: 'quota_charge', requestId, month, at: Date.now() })
          : (Array.isArray(current?.billingLedger) ? current.billingLedger.slice(-200) : []),
      };

      return {
        payload,
        result: {
          used: newUsed,
          max: s.max,
          plan: s.authenticated ? s.plan : 'guest',
        },
      };
    },
    { logTag: '[quota-cas]' },
  );

  if (requestId && result && !result.error) {
    const idemKey = quotaIdemKey(scopeKey, requestId);
    return writeIdempotentResult(s.store, idemKey, result);
  }
  return result;
}

function personalPoolIdemKey(scopeKey, module, requestId) {
  return `personal_pool:${scopeKey}:${module}:${requestId}`;
}

/** Pre-flight personal Lesen/Hören pool quota (no AI credits). */
async function checkPersonalPoolQuota(event, module) {
  const mod = PersonalPoolQuota.normalizeModule(module);
  if (!mod) return { ok: false, error: 'invalid_module' };
  const state = await getQuotaState(event);
  if (!state.ok || !state.authenticated) {
    return { ok: false, error: 'login_required', status: 401, module: mod };
  }
  const month = getMonthKey();
  let current = null;
  try {
    current = await state.store.get(state.qKey, { type: 'json' });
  } catch (_) {
    current = null;
  }
  const aiMax = state.aiMax ?? aiMaxForPlan(state.plan, state.user, month);
  const rec = applyMonthlyAiReset(current, aiMax, month);
  const max = PersonalPoolQuota.maxFor(state.plan, mod);
  const used = PersonalPoolQuota.usedFromRecord(rec, mod);
  if (used >= max) {
    return {
      ok: false,
      error: 'personal_pool_quota_exceeded',
      status: 429,
      module: mod,
      used,
      max,
      plan: state.plan,
    };
  }
  return { ok: true, state, module: mod, used, max, plan: state.plan, rec };
}

async function incrementPersonalPoolQuota(check, opts = {}) {
  if (!check?.ok || !check.state) return null;
  const s = check.state;
  const mod = check.module;
  const requestId = opts.requestId || null;
  const month = getMonthKey();
  const field = mod === 'lesen' ? 'personalLesenUsed' : 'personalHorenUsed';

  if (requestId) {
    const idemKey = personalPoolIdemKey(s.qKey, mod, requestId);
    const prior = await readIdempotentResult(s.store, idemKey);
    if (prior) return prior;
  }

  const result = await casWriteJson(
    s.store,
    s.qKey,
    (current) => {
      const aiMax = s.aiMax ?? aiMaxForPlan(s.plan, s.user, month);
      const normalized = applyMonthlyAiReset(current, aiMax, month);
      const max = PersonalPoolQuota.maxFor(s.plan, mod);
      const used = PersonalPoolQuota.usedFromRecord(normalized, mod);
      if (used >= max) {
        return {
          skip: true,
          result: {
            error: 'personal_pool_quota_exceeded',
            module: mod,
            used,
            max,
            plan: s.plan,
          },
        };
      }
      const nextUsed = used + 1;
      const payload = buildQuotaPayload(
        { ...normalized, [field]: nextUsed },
        true,
      );
      return {
        payload,
        result: {
          module: mod,
          used: nextUsed,
          max,
          plan: s.plan,
          personalLesenUsed: payload.personalLesenUsed,
          personalHorenUsed: payload.personalHorenUsed,
        },
      };
    },
    { logTag: '[personal-pool-cas]' },
  );

  if (requestId && result) {
    const idemKey = personalPoolIdemKey(s.qKey, mod, requestId);
    return writeIdempotentResult(s.store, idemKey, result);
  }
  return result;
}

// Refund one exam quota unit after a failed AI call (CAS + optional idempotency).
async function decrementQuota(quotaCheck, opts = {}) {
  if (!quotaCheck) return null;
  const s = quotaCheck.state || quotaCheck;
  if (!s || !s.ok || !s.store) return null;

  const scopeKey = s.authenticated ? s.qKey : s.gKey;
  const requestId = opts.requestId || null;
  const month = getMonthKey();

  if (requestId) {
    const refundIdemKey = quotaRefundIdemKey(scopeKey, requestId);
    const priorRefund = await readIdempotentResult(s.store, refundIdemKey);
    if (priorRefund) return priorRefund;

    const incIdemKey = quotaIdemKey(scopeKey, requestId);
    const incPrior = await readIdempotentResult(s.store, incIdemKey);
    // The authoritative charge may be only in the quota record ledger if the
    // mirror write failed; the CAS below checks both.
    var hasExternalIncrement = !!incPrior;
  }

  const result = await casWriteJson(
    s.store,
    scopeKey,
    (current) => {
      let used = 0;
      let expiresAt = s.expiresAt;

      if (s.authenticated) {
        if (current && current.month === month) {
          used = Number(current.used) || 0;
        }
      } else if (current) {
        expiresAt = current.expiresAt || s.expiresAt;
        used =
          expiresAt && Date.now() > expiresAt ? 0 : Number(current.used) || 0;
      }

      if (requestId && ledgerEntry(current, `quota_refund:${requestId}`)) {
        return {
          skip: true,
          result: { used: Math.min(used, s.max), max: s.max, plan: s.plan, refunded: true, duplicate: true },
        };
      }
      if (requestId && !hasExternalIncrement && !ledgerEntry(current, `quota_charge:${requestId}`)) {
        return {
          skip: true,
          result: { skipped: true, reason: 'no_increment', used: Math.min(used, s.max), max: s.max, plan: s.plan },
        };
      }
      const newUsed = Math.max(0, Math.min(used, s.max) - 1);
      const version = (current?.version || 0) + 1;
      const aiMax = s.aiMax ?? aiMaxForPlan(s.plan, s.user, month);

      if (s.authenticated) {
        const normalized = applyMonthlyAiReset(current, aiMax, month);
        const withLedger = requestId
          ? { ...normalized, billingLedger: withLedgerEntry(normalized, { id: `quota_refund:${requestId}`, kind: 'quota_refund', requestId, month, at: Date.now() }) }
          : normalized;
        const payload = buildQuotaPayload({ ...withLedger, used: newUsed }, true);
        return {
          payload,
          result: {
            used: newUsed,
            max: s.max,
            plan: s.plan,
            refunded: true,
          },
        };
      }

      const payload = {
        used: newUsed,
        createdAt: current?.createdAt || Date.now(),
        expiresAt: expiresAt || Date.now() + GUEST_TTL_SEC * 1000,
        version,
        billingLedger: requestId
          ? withLedgerEntry(current, { id: `quota_refund:${requestId}`, kind: 'quota_refund', requestId, month, at: Date.now() })
          : (Array.isArray(current?.billingLedger) ? current.billingLedger.slice(-200) : []),
      };

      return {
        payload,
        result: {
          used: newUsed,
          max: s.max,
          plan: 'guest',
          refunded: true,
        },
      };
    },
    { logTag: '[quota-refund-cas]' },
  );

  if (requestId) {
    if (result?.skipped) return result;
    const refundIdemKey = quotaRefundIdemKey(scopeKey, requestId);
    // Keep the charge mirror/ledger so the same request id cannot be charged
    // again after its refund.
    return writeIdempotentResult(s.store, refundIdemKey, result);
  }
  return result;
}

module.exports = {
  GUEST_MAX,
  FREE_MAX,
  PRO_MAX,
  getMonthKey,
  getQuotaState,
  checkQuota,
  incrementQuota,
  decrementQuota,
  quotaIdemKey,
  quotaRefundIdemKey,
  maxForPlan,
  resolvePlan,
  checkPersonalPoolQuota,
  incrementPersonalPoolQuota,
};
