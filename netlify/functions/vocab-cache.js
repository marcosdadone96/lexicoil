'use strict';

/**
 * vocab-cache — validated vocabulary lookup cache (Goethe/Cambridge B1).
 *
 * Security/quality contract:
 *  - Allowlisted B1 language pairs and strict length limits only.
 *  - Validated cache / local resolution is served anonymously and without
 *    any provider key (demo/local keep working with no balance).
 *  - A cache miss that would call the AI provider requires authentication
 *    plus a per-user/IP rate limit. Anonymous AI spend is impossible.
 *  - AI answers are structured JSON, parsed and validated server-side
 *    (VocabQuality) before being shown, saved or cached. Unvalidated
 *    third-party glosses are never served or cached as truth.
 *  - Cache keys include context/sense/POS/version, so different senses of
 *    the same surface never overwrite each other.
 *  - Shared-cache PUT is disabled: no client can overwrite entries that
 *    other learners see.
 *  - Error reasons are generic; provider/model/config details never leak.
 */
const crypto = require('crypto');
const { aiLive } = require('../../js/config/aiMode.js');
const { clientIp } = require('./lib/clientIp.js');
let getStoreForEvent = () => null;
try { ({ getStoreForEvent } = require('./lib/blobStore.js')); } catch (_) { /* offline/local: memory cache only */ }
const { corsHeaders, jsonResponse, getBearer } = require('./lib/http.js');
const { verifyAuthToken } = require('./lib/authLib.js');
const { freeTranslate, isJunkTranslation, lookupVocabStructured } = require('./lib/freeTranslate.js');
const VocabQuality = require('../../js/engine/vocabQuality.js');
const { isPassageText, isCompletePassageTranslation } = require('../../js/engine/passageTranslate.js');

const PASSAGE_MAX = 4000;
const VOCAB_TEXT_MAX = 80;
const CONTEXT_MAX = 500;
const AI_LIMIT = 60; // AI misses per identity per hour
const AI_WINDOW_MS = 60 * 60 * 1000;

// B1 product pairs only (subject de/en → UI languages; en→en = definition).
const ALLOWED_PAIRS = new Set([
  'de>en', 'de>es', 'de>fr', 'de>it',
  'en>es', 'en>fr', 'en>it', 'en>en', 'en>de',
]);

const memCache = global.__lexicoilVocabMemCache || (global.__lexicoilVocabMemCache = new Map());
const memRate = global.__lexicoilVocabRate || (global.__lexicoilVocabRate = new Map());

function normalizeText(text) {
  return String(text || '').trim().normalize('NFC').toLowerCase().replace(/\s+/g, ' ');
}
function textHash(text) {
  return crypto.createHash('sha256').update(normalizeText(text)).digest('hex').slice(0, 24);
}
/** Cache identity: version + pair + surface + context + POS + sense. */
function cacheKey(from, to, text, context, pos, senseKey) {
  const parts = [
    VocabQuality.CACHE_VERSION, from, to,
    textHash(text), textHash(String(context || '').slice(0, CONTEXT_MAX)),
    VocabQuality.normPos(pos || '') || '-', String(senseKey || 'default').toLowerCase(),
  ];
  return `vocab:${parts.join(':')}`;
}
function ipHash(ip) {
  return crypto.createHash('sha256').update(String(ip)).digest('hex').slice(0, 16);
}
async function cacheGet(store, key) {
  if (memCache.has(key)) return memCache.get(key);
  if (!store) return null;
  try {
    const entry = await store.get(key, { type: 'json' });
    if (entry) memCache.set(key, entry);
    return entry;
  } catch (_) {
    return null;
  }
}
async function cacheSet(store, key, payload) {
  memCache.set(key, payload);
  if (!store) return;
  try {
    await store.setJSON(key, payload);
  } catch (_) {
    /* in-memory fallback for this process */
  }
}
async function checkAiRateLimit(store, event, auth) {
  const identity = auth?.userId || auth?.email || ipHash(clientIp(event));
  const key = `ratelimit_vocab_ai:${identity}`;
  const now = Date.now();
  let entry = memRate.get(key) || null;
  if (!entry && store) {
    try { entry = await store.get(key, { type: 'json' }); } catch (_) { entry = null; }
  }
  if (!entry || now - entry.since > AI_WINDOW_MS) {
    entry = { count: 1, since: now };
  } else if (entry.count >= AI_LIMIT) {
    return false;
  } else {
    entry = { count: entry.count + 1, since: entry.since };
  }
  memRate.set(key, entry);
  if (store) {
    try { await store.setJSON(key, entry); } catch (_) { /* memory limiter still applies */ }
  }
  return true;
}
function genericReason(reason) {
  if (reason === 'quota' || reason === 'rate_limited') return 'quota';
  if (reason === 'timeout') return 'timeout';
  return 'unavailable';
}
function publicEntry(entry) {
  if (!entry) return null;
  const { ...rest } = entry;
  delete rest.locallyVerified;
  return { ...rest, source: entry.source === 'gemini' ? 'ai' : entry.source };
}
/** A cached payload is servable only if structured+validated, or a legacy
 *  provider translation (display-only, verified:false). Dict/MyMemory and
 *  junk payloads are never served. */
function servableCache(entry) {
  if (!entry || typeof entry !== 'object') return null;
  if (entry.entry && entry.entry.verified) {
    const v = VocabQuality.validateEntry(entry.entry);
    if (v.ok) return { entry: publicEntry(v.entry), translation: v.entry.translation, verified: true };
    return null;
  }
  if (entry.translation && !isJunkTranslation(entry.translation)
    && ['gemini', 'ai', 'manual', 'cache'].includes(String(entry.source || ''))) {
    return { entry: null, translation: entry.translation, verified: false };
  }
  return null;
}

exports.handler = async (event) => {
  const cors = corsHeaders(event, 'GET, PUT, OPTIONS');
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors };
  try {
    const store = getStoreForEvent(event);

    if (event.httpMethod === 'PUT') {
      // Shared cache is server-written only (validated entries). Client PUT
      // previously let any signed-in user overwrite everyone else's gloss.
      return jsonResponse(403, cors, { error: 'shared_cache_write_disabled', saved: false });
    }
    if (event.httpMethod !== 'GET') return jsonResponse(405, cors, { error: 'method_not_allowed' });

    const params = event.queryStringParameters || {};
    const action = String(params.action || 'translate').trim().toLowerCase();
    const from = String(params.from || '').trim().toLowerCase().slice(0, 2);
    const to = String(params.to || '').trim().toLowerCase().slice(0, 2);
    const text = String(params.text || '').trim();
    const context = String(params.context || '').trim().slice(0, CONTEXT_MAX);
    const pos = VocabQuality.normPos(params.pos || '');
    const senseKey = String(params.senseKey || '').trim().slice(0, 60);
    const level = String(params.level || 'B1').trim().toUpperCase().slice(0, 4);
    const auth = verifyAuthToken(getBearer(event));
    const authed = !!auth.ok;

    const requireAiAccess = async () => {
      if (!aiLive()) return jsonResponse(200, cors, { found: false, reason: 'not_in_beta_dictionary' });
      if (!authed) return jsonResponse(200, cors, { found: false, reason: 'login_required_for_lookup' });
      const allowed = await checkAiRateLimit(store, event, auth);
      if (!allowed) return jsonResponse(200, cors, { found: false, reason: 'quota' });
      return null;
    };

    // ── structured lookup (primary path) ────────────────────────────────
    if (action === 'lookup') {
      if (!ALLOWED_PAIRS.has(`${from}>${to}`) || !text || text.length > VOCAB_TEXT_MAX) {
        return jsonResponse(400, cors, { error: 'invalid_params' });
      }
      const key = cacheKey(from, to, text, context, pos, senseKey);
      const cached = servableCache(await cacheGet(store, key));
      if (cached?.entry) {
        return jsonResponse(200, { ...cors, 'Cache-Control': 'public, max-age=86400' },
          { found: true, entry: cached.entry, translation: cached.translation, verified: true, source: 'cache' });
      }
      const blocked = await requireAiAccess();
      if (blocked) return blocked;
      const result = await lookupVocabStructured({ surface: text, context, lang: from, to, level });
      if (result.entry) {
        await cacheSet(store, key, { entry: result.entry, source: 'ai', createdAt: Date.now(), version: VocabQuality.CACHE_VERSION });
        return jsonResponse(200, { ...cors, 'Cache-Control': 'public, max-age=86400' },
          { found: true, entry: publicEntry(result.entry), translation: result.entry.translation, verified: true, source: 'ai' });
      }
      const resolved = VocabQuality.resolveSurface(text, context, { lang: from, level, pos, senseKey });
      return jsonResponse(200, cors, {
        found: false, reason: genericReason(result.reason),
        resolved: resolved.verified ? { lemma: resolved.lemma, pos: resolved.pos, forms: resolved.forms, article: resolved.article, pluralForm: resolved.pluralForm } : null,
      });
    }

    // ── separable lemma safety net ──────────────────────────────────────
    if (action === 'lemma') {
      if (from !== 'de' || !text || text.length > VOCAB_TEXT_MAX || context.length < 8) {
        return jsonResponse(400, cors, { error: 'invalid_params' });
      }
      const local = VocabQuality.resolveSurface(text, context, { lang: 'de', level });
      if (local.verified && local.pos === 'verb') {
        return jsonResponse(200, cors, { found: true, lemma: local.lemma.replace(/^sich\s+/, ''), source: 'local' });
      }
      const key = cacheKey('de', 'lemma', text, context, 'verb', senseKey);
      const cached = await cacheGet(store, key);
      if (cached?.lemma && VocabQuality.DE_VERBS.has(String(cached.lemma).toLowerCase())) {
        return jsonResponse(200, cors, { found: true, lemma: cached.lemma, source: 'cache' });
      }
      const blocked = await requireAiAccess();
      if (blocked) return blocked;
      const { resolveSeparableLemma } = require('./lib/freeTranslate.js');
      const result = await resolveSeparableLemma(text, context);
      const lemma = String(result?.lemma || '').toLowerCase();
      // Accept only a verified verb lemma or a coherent separable reunification.
      const coherent = lemma && (VocabQuality.DE_VERBS.has(lemma)
        || VocabQuality.resolveSurface(lemma, context, { lang: 'de' }).verified);
      if (coherent && !isJunkTranslation(lemma)) {
        await cacheSet(store, key, { lemma, source: 'ai', createdAt: Date.now(), version: VocabQuality.CACHE_VERSION });
        return jsonResponse(200, cors, { found: true, lemma, source: 'ai' });
      }
      return jsonResponse(200, cors, { found: false, reason: genericReason(result?.reason) });
    }

    // ── German noun article safety net ──────────────────────────────────
    if (action === 'gender') {
      if (from !== 'de' || !text || text.length > VOCAB_TEXT_MAX) {
        return jsonResponse(400, cors, { error: 'invalid_params' });
      }
      const local = VocabQuality.resolveSurface(text, context, { lang: 'de', level });
      if (local.verified && local.pos === 'noun') {
        const plural = local.pluralOnly || local.surfaceForm === 'plural' || local.surfaceForm === 'plural-dative';
        return jsonResponse(200, cors, {
          found: true, article: plural ? 'die' : local.article,
          gender: plural ? 'p' : local.gender, plural: !!plural,
          lemma: local.lemma, pluralForm: local.pluralForm, source: 'local',
        });
      }
      const key = cacheKey('de', 'gender', text, context, 'noun', senseKey);
      const cached = await cacheGet(store, key);
      if (cached?.article && ['der', 'die', 'das'].includes(cached.article) && cached.verified) {
        return jsonResponse(200, cors, { found: true, article: cached.article, gender: cached.gender, plural: !!cached.plural, source: 'cache' });
      }
      const blocked = await requireAiAccess();
      if (blocked) return blocked;
      // Article alone is not verification: require a full structured entry.
      const result = await lookupVocabStructured({ surface: text, context, lang: 'de', to: 'es', level });
      if (result.entry?.pos === 'noun' && result.entry.article) {
        const payload = {
          article: result.entry.article, gender: result.entry.gender,
          plural: !!result.entry.pluralOnly, verified: true, source: 'ai', createdAt: Date.now(),
        };
        await cacheSet(store, key, payload);
        return jsonResponse(200, cors, { found: true, ...payload });
      }
      return jsonResponse(200, cors, { found: false, reason: genericReason(result.reason) });
    }

    // ── legacy translate / passage ──────────────────────────────────────
    if (action !== 'translate') return jsonResponse(400, cors, { error: 'invalid_params' });
    if (!ALLOWED_PAIRS.has(`${from}>${to}`) || !text) {
      return jsonResponse(400, cors, { error: 'invalid_params' });
    }
    if (text.length > PASSAGE_MAX) return jsonResponse(400, cors, { error: 'too_long' });
    const key = cacheKey(from, to, text, context, pos, senseKey);
    const cached = servableCache(await cacheGet(store, key));
    if (cached && (!isPassageText(text) || isCompletePassageTranslation(text, cached.translation))) {
      return jsonResponse(200, { ...cors, 'Cache-Control': 'public, max-age=86400' }, {
        found: true, translation: cached.translation, entry: cached.entry,
        verified: cached.verified, source: 'cache',
      });
    }
    // Short vocab text goes through structured lookup, never bare gloss AI.
    if (!isPassageText(text) && text.length <= VOCAB_TEXT_MAX) {
      const blocked = await requireAiAccess();
      if (blocked) return blocked;
      const result = await lookupVocabStructured({ surface: text, context, lang: from, to, level });
      if (result.entry) {
        await cacheSet(store, key, { entry: result.entry, source: 'ai', createdAt: Date.now(), version: VocabQuality.CACHE_VERSION });
        return jsonResponse(200, cors, {
          found: true, translation: result.entry.translation,
          entry: publicEntry(result.entry), verified: true, source: 'ai',
        });
      }
      return jsonResponse(200, cors, { found: false, reason: genericReason(result.reason) });
    }
    // Passage translation: authenticated + rate-limited, never cached as vocab truth.
    const blocked = await requireAiAccess();
    if (blocked) return blocked;
    const result = await freeTranslate(text, from, to, context || undefined);
    if (result?.translation && !isJunkTranslation(result.translation)
      && isCompletePassageTranslation(text, result.translation)) {
      return jsonResponse(200, cors, { found: true, translation: result.translation, verified: false, source: 'ai' });
    }
    return jsonResponse(200, cors, { found: false, reason: genericReason(result?.reason) });
  } catch (err) {
    console.error('[vocab-cache]', err?.message || err);
    return jsonResponse(200, cors, { found: false, reason: 'unavailable' });
  }
};

exports._test = { cacheKey, servableCache, ALLOWED_PAIRS, normalizeText, textHash };
