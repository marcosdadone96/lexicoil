'use strict';

const { aiLive } = require('../../js/config/aiMode.js');
const { getStoreForEvent } = require('./lib/blobStore.js');
const { verifyAuthToken } = require('./lib/authLib.js');
const { getQuotaState } = require('./lib/quotaLib.js');
const { isPaidPlan } = require('./lib/actionAccessLib.js');
const { checkAiCredits, confirmAiCreditConsumption } = require('./lib/aiCredits.js');
const { parseRequestId } = require('./lib/requestId.js');
const { ProviderError, logAiError, publicAiErrorResponse } = require('./lib/aiErrors.js');
const { corsHeaders, getBearer, parseJsonBody, jsonResponse } = require('./lib/http.js');
const { synthesize } = require('./lib/ttsProvider.js');
const { resolveVoiceId } = require('./lib/ttsVoices.js');
const { isOfficialExamClip } = require('./lib/examAudioManifest.js');
const {
  AUDIO_MAX_BYTES,
  normalizeTtsInput,
  textHash,
  cacheKey,
  readBundledAudioBuffer,
} = require('./lib/ttsCacheLib.js');

const TEXT_MAX = 4000;
const officialSynthesisInFlight = new Map();

async function loadCachedAudio(store, voice, text, lang) {
  const candidates=[];const add=(v)=>{const s=String(v||'').trim().slice(0,32);if(s&&!candidates.includes(s))candidates.push(s);};
  add(voice);try{add(resolveVoiceId(voice,lang));}catch(_){}
  const l=String(lang||'en').slice(0,2).toLowerCase();add(l==='de'?'de-DE':l==='es'?'es-ES':'en-GB');add('default');
  if (store) for(const v of candidates){
    try{const entry=await store.get(cacheKey(v,text),{type:'json'});if(entry?.audioBase64){const buf=Buffer.from(entry.audioBase64,'base64');if(buf.length>=1024&&buf.length<=AUDIO_MAX_BYTES)return buf;}}catch(_){}
  }
  return readBundledAudioBuffer(voice, text, lang, resolveVoiceId, __dirname);
}

function audioResponse(cors, buf) {
  return jsonResponse(
    200,
    { ...cors, 'Cache-Control': 'public, max-age=604800' },
    { found: true, audioBase64: buf.toString('base64'), contentType: 'audio/mpeg' },
  );
}

function validVoice(voice) {
  return /^[a-zA-Z0-9._-]{1,32}$/.test(String(voice || 'default'));
}

function validLang(lang) {
  return !lang || /^[a-z]{2}(-[A-Z]{2})?$/.test(String(lang));
}

async function synthesizeOfficialExamClip(store, text, voice, lang) {
  const key = cacheKey(voice, text);
  if (!officialSynthesisInFlight.has(key)) {
    officialSynthesisInFlight.set(key, (async () => {
      const audio = await synthesize(text, voice, lang);
      if (!audio || !audio.length || audio.length > AUDIO_MAX_BYTES) return null;
      if (store) {
        try {
          await store.setJSON(key, {
            audioBase64: audio.toString('base64'),
            contentType: 'audio/mpeg',
            voice,
            lang,
            textHash: textHash(text),
            createdAt: Date.now(),
            source: 'official-exam',
          });
        } catch (_) {
          // Audio can still be served; a later play will retry caching.
        }
      }
      return audio;
    })());
  }
  try {
    return await officialSynthesisInFlight.get(key);
  } finally {
    officialSynthesisInFlight.delete(key);
  }
}

exports.handler = async (event) => {
  const cors = corsHeaders(event, 'GET, POST, OPTIONS');
  if (event.httpMethod === 'OPTIONS') return { statusCode: 204, headers: cors };

  const store = getStoreForEvent(event);

  if (event.httpMethod === 'GET') {
    const params = event.queryStringParameters || {};
    const text = normalizeTtsInput(params.text || '');
    const voice = String(params.voice || 'default').trim();
    const lang = String(params.lang || '').trim();

    if (!text || text.length > TEXT_MAX) {
      return jsonResponse(400, cors, { error: 'invalid_text' });
    }
    if (!validVoice(voice) || !validLang(lang)) {
      return jsonResponse(400, cors, { error: 'invalid_params' });
    }

    const buf = await loadCachedAudio(store, voice, text, lang);
    if (buf) return audioResponse(cors, buf);
    return jsonResponse(200, cors, { found: false });
  }

  if (event.httpMethod === 'POST') {
    let body;
    try {
      body = parseJsonBody(event);
    } catch (_) {
      return jsonResponse(400, cors, { error: 'invalid_json' });
    }

    const text = normalizeTtsInput(body.text || '');
    const voice = String(body.voice || 'default').trim();
    const lang = String(body.lang || '').trim();

    if (!text || text.length > TEXT_MAX) {
      return jsonResponse(400, cors, { error: 'invalid_text' });
    }
    if (!validVoice(voice) || !validLang(lang)) {
      return jsonResponse(400, cors, { error: 'invalid_params' });
    }

    const existing = await loadCachedAudio(store, voice, text, lang);
    // Cached / bundled audio is free — no auth required (POST body avoids URL length limits)
    if (existing) return audioResponse(cors, existing);

    if (!aiLive()) return jsonResponse(200, cors, { found: false, unavailable: true, error: 'beta_no_ai', code: 'beta_no_ai', billed: false });

    // Official B1 exam listening is not a Pro feature. The committed manifest
    // allowlists exact served voice+transcript hashes; arbitrary text cannot
    // use this path. First play synthesizes and caches in Blobs for later plays.
    if (isOfficialExamClip({ purpose: body.purpose, level: body.level, lang, voice, text })) {
      const audio = await synthesizeOfficialExamClip(store, text, voice, lang);
      if (!audio) return jsonResponse(503, cors, { error: 'audio_unavailable', found: false });
      return audioResponse(cors, audio);
    }

    const auth = verifyAuthToken(getBearer(event));
    if (!auth.ok) return jsonResponse(200, cors, { found: false });

    const qState = await getQuotaState(event);
    if (!qState.ok) {
      if (qState.error === 'token_revoked') {
        return jsonResponse(401, cors, { error: 'token_revoked' });
      }
      return jsonResponse(403, cors, { error: 'pro_required' });
    }
    if (!isPaidPlan(qState.plan)) {
      return jsonResponse(403, cors, { error: 'pro_required' });
    }

    // B-6 fix: TTS synthesis consumes 1 AI credit per uncached request
    const creditCheck = await checkAiCredits(event, 'tts');
    if (!creditCheck.ok) {
      const status = creditCheck.error === 'ai_credits_exhausted' ? 402 : 403;
      return jsonResponse(status, cors, {
        error: creditCheck.error,
        remaining: creditCheck.remaining,
        aiUsed: creditCheck.used,
        aiMax: creditCheck.max,
        autoRechargeFailed: creditCheck.autoRechargeFailed || false,
        reason: creditCheck.reason || undefined,
      });
    }

    // The app never sent a requestId, so this used to synthesise (paid) and then answer 400.
    // Voice + text hash is a natural idempotency key: a retry of the same clip is not billed twice.
    const requestId =
      parseRequestId(body.requestId) || `tts_${voice}_${textHash(text)}`.slice(0, 80);

    let audio = null;
    try {
      audio = await synthesize(text, voice, lang);
    } catch (err) {
      logAiError({ requestId, provider: 'tts', operation: 'tts_synthesis', err, billed: false });
      return jsonResponse(200, cors, {
        unavailable: true,
        error: 'ai_unavailable',
        message: 'Audio is temporarily unavailable. Please try again later.',
        requestId,
        billed: false,
      });
    }
    if (!audio || !audio.length || audio.length > AUDIO_MAX_BYTES) {
      logAiError({
        requestId,
        provider: 'tts',
        operation: 'tts_synthesis',
        err: new ProviderError('empty_tts_response', { provider: 'tts', category: 'provider_empty_response' }),
        billed: false,
      });
      return jsonResponse(200, cors, {
        unavailable: true,
        error: 'ai_unavailable',
        message: 'Audio is temporarily unavailable. Please try again later.',
        requestId,
        billed: false,
      });
    }

    // Credit confirmed only after a successful synthesis. If confirmation
    // fails, withhold (and do not cache) the audio instead of delivering it
    // with silently inconsistent billing.
    let aiMeta = null;
    try {
      aiMeta = await confirmAiCreditConsumption(event, 'tts', { requestId });
    } catch (err) {
      logAiError({ requestId, operation: 'tts_credit_confirm', err, billed: false });
    }
    if (!aiMeta || aiMeta.error) {
      return publicAiErrorResponse(jsonResponse, cors, new Error(aiMeta?.error || 'credit_confirm_failed'), {
        requestId,
        operation: 'tts_credit_confirm',
        code: aiMeta?.error === 'ai_credits_exhausted' ? 'ai_credits_exhausted' : 'quota_service_unavailable',
        statusCode: aiMeta?.error === 'ai_credits_exhausted' ? 402 : 503,
        billed: false,
        extra: { remaining: aiMeta?.remaining, aiUsed: aiMeta?.aiUsed, aiMax: aiMeta?.aiMax },
      });
    }

    const key = cacheKey(voice, text);
    if (store) await store.setJSON(key, {
      audioBase64: audio.toString('base64'),
      contentType: 'audio/mpeg',
      voice,
      lang,
      textHash: textHash(text),
      createdAt: Date.now(),
      source: 'cloud',
    });

    return audioResponse(cors, audio);
  }

  return jsonResponse(405, cors, { error: 'method_not_allowed' });
};
