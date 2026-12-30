'use strict';

const { assertAiLive } = require('../../../js/config/aiMode.js');

/**
 * Gemini generation for live product (quiz, listening, Schreiben, exams, verify gates).
 */
const { acquire, DailyQuotaError, isDailyQuotaMessage } = require('./geminiRateLimit.js');
const { geminiApiKey } = require('./freeTranslate.js');
const { ProviderError, publicAiErrorResponse } = require('./aiErrors.js');

const DEFAULT_MODEL = 'gemini-2.5-flash';
const TIMEOUT_MS = Number(process.env.GEMINI_PRODUCT_TIMEOUT_MS) || 45000;
const EXAM_TIMEOUT_MS = Number(process.env.GEMINI_EXAM_TIMEOUT_MS) || 120000;

function fetchTimeoutSignal(ms) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return AbortSignal.timeout(ms);
  }
  const ctrl = new AbortController();
  setTimeout(() => ctrl.abort(), ms);
  return ctrl.signal;
}

function productGeminiModel() {
  return (
    String(process.env.GEMINI_PRODUCT_MODEL || process.env.GEMINI_MODEL || DEFAULT_MODEL).trim() ||
    DEFAULT_MODEL
  );
}

function verifyGeminiModel() {
  return String(process.env.GEMINI_VERIFY_MODEL || process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
}

function examGeminiModel() {
  return String(process.env.GEMINI_EXAM_MODEL || process.env.GEMINI_MODEL || 'gemini-2.5-flash').trim();
}

function speakingGeminiModel() {
  return String(
    process.env.GEMINI_SPEAKING_MODEL ||
      process.env.GEMINI_PRODUCT_MODEL ||
      process.env.GEMINI_MODEL ||
      DEFAULT_MODEL,
  ).trim();
}

/** Merge consecutive same-role turns (Gemini requires user/model alternation). */
function normalizeGeminiContents(messages) {
  const out = [];
  for (const m of messages || []) {
    const role = m.role === 'assistant' || m.role === 'model' ? 'model' : 'user';
    const text = String(m.content ?? m.text ?? '').trim();
    if (!text) continue;
    const last = out[out.length - 1];
    if (last && last.role === role) {
      last.parts[0].text += `\n\n${text}`;
    } else {
      out.push({ role, parts: [{ text }] });
    }
  }
  if (out.length && out[0].role !== 'user') {
    out.unshift({ role: 'user', parts: [{ text: '(Session start)' }] });
  }
  return out;
}

/**
 * Multi-turn partner chat (Sprechen turn-based). messages: { role: 'user'|'assistant', content }[].
 */
async function callGeminiPartnerChat({ system, messages, maxTokens, model }) {
  const key = geminiApiKey();
  if (!key) {
    throw new ProviderError('gemini_key_missing', {
      provider: 'gemini',
      upstreamCode: 'gemini_key_missing',
      category: 'provider_auth_or_config',
    });
  }
  await acquire();
  const modelId = String(model || speakingGeminiModel()).trim() || speakingGeminiModel();
  assertAiLive('gemini');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(key)}`;
  const contents = normalizeGeminiContents(messages);
  if (!contents.length) {
    const err = new Error('empty_chat_messages');
    throw err;
  }
  const payload = {
    contents,
    generationConfig: {
      ...generationConfigFor(modelId, maxTokens || 200, false),
      temperature: 0.65,
    },
  };
  delete payload.generationConfig.responseMimeType;
  const sys = String(system || '').trim();
  if (sys) payload.systemInstruction = { parts: [{ text: sys }] };

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: fetchTimeoutSignal(TIMEOUT_MS),
    });
  } catch (err) {
    throw new ProviderError(err?.message || 'gemini_fetch_failed', {
      provider: 'gemini',
      upstreamCode: err?.name || err?.code || 'fetch_failed',
      category: err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'provider_timeout' : 'provider_unavailable',
    });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = data?.error?.message || res.statusText || `HTTP ${res.status}`;
    throw new ProviderError(msg, {
      provider: 'gemini',
      status: res.status,
      upstreamCode: data?.error?.status || data?.error?.code || null,
      daily: res.status === 429 && isDailyQuotaMessage(msg),
    });
  }
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || '').join('').trim();
  if (!text) {
    throw new ProviderError('empty_gemini_response', {
      provider: 'gemini',
      upstreamCode: 'empty_response',
      category: 'provider_empty_response',
      finishReason: data?.candidates?.[0]?.finishReason,
    });
  }
  return {
    text,
    model: modelId,
    usage: data?.usageMetadata || null,
  };
}

/** @deprecated pass-through: gates accept legacy apiKey param but always use Gemini. */
function resolveLiveLlmKey(_legacyApiKey) {
  return geminiApiKey();
}

function generationConfigFor(modelId, maxOutputTokens, jsonMode = true) {
  const cap = 8192;
  const cfg = {
    temperature: 0.25,
    maxOutputTokens: Math.min(Math.max(Number(maxOutputTokens) || 2048, 256), cap),
  };
  if (jsonMode) cfg.responseMimeType = 'application/json';
  const id = String(modelId || '');
  if (id.includes('2.5-flash') && !id.includes('lite')) {
    cfg.thinkingConfig = { thinkingBudget: 0 };
  }
  return cfg;
}

function rejectMissingGeminiKey(jsonResponse, cors) {
  if (geminiApiKey()) return null;
  const err = new ProviderError('gemini_key_missing', {
    provider: 'gemini',
    upstreamCode: 'gemini_key_missing',
    category: 'provider_auth_or_config',
  });
  return publicAiErrorResponse(jsonResponse, cors, err, {
    provider: 'gemini',
    operation: 'gemini_key_check',
    billed: false,
    extra: { userMessage: 'AI is temporarily unavailable. Please try again later.' },
  });
}

async function callGeminiGenerate({
  system,
  userContent,
  maxTokens,
  model,
  jsonMode = true,
  timeoutMs = TIMEOUT_MS,
}) {
  const key = geminiApiKey();
  if (!key) {
    throw new ProviderError('gemini_key_missing', {
      provider: 'gemini',
      upstreamCode: 'gemini_key_missing',
      category: 'provider_auth_or_config',
    });
  }

  await acquire();

  const modelId = String(model || productGeminiModel()).trim() || productGeminiModel();
  assertAiLive('gemini');
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(modelId)}:generateContent?key=${encodeURIComponent(key)}`;

  const payload = {
    contents: [{ role: 'user', parts: [{ text: String(userContent || '') }] }],
    generationConfig: generationConfigFor(modelId, maxTokens, jsonMode),
  };
  const sys = String(system || '').trim();
  if (sys) {
    payload.systemInstruction = { parts: [{ text: sys }] };
  }

  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
      signal: fetchTimeoutSignal(timeoutMs),
    });
  } catch (err) {
    throw new ProviderError(err?.message || 'gemini_fetch_failed', {
      provider: 'gemini',
      upstreamCode: err?.name || err?.code || 'fetch_failed',
      category: err?.name === 'TimeoutError' || err?.name === 'AbortError' ? 'provider_timeout' : 'provider_unavailable',
    });
  }

  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const msg = data?.error?.message || res.statusText || `HTTP ${res.status}`;
    throw new ProviderError(msg, {
      provider: 'gemini',
      status: res.status,
      upstreamCode:
        res.status === 400 && /api key not valid/i.test(msg)
          ? 'invalid_api_key'
          : data?.error?.status || data?.error?.code || null,
      daily: res.status === 429 && isDailyQuotaMessage(msg),
    });
  }

  const parts = data?.candidates?.[0]?.content?.parts || [];
  const text = parts.map((p) => p.text || '').join('').trim();
  const usage = data?.usageMetadata || null;
  if (!text) {
    throw new ProviderError('empty_gemini_response', {
      provider: 'gemini',
      upstreamCode: 'empty_response',
      category: 'provider_empty_response',
      finishReason: data?.candidates?.[0]?.finishReason,
    });
  }
  return { text, model: modelId, usage };
}

async function callGeminiProductJson(opts) {
  return callGeminiGenerate({ ...opts, jsonMode: opts.jsonMode !== false });
}

async function callGeminiUserPrompt({ userContent, maxTokens, model, jsonMode = true, timeoutMs }) {
  return callGeminiGenerate({ userContent, maxTokens, model, jsonMode, timeoutMs, system: '' });
}

module.exports = {
  callGeminiProductJson,
  callGeminiUserPrompt,
  callGeminiGenerate,
  rejectMissingGeminiKey,
  productGeminiModel,
  verifyGeminiModel,
  examGeminiModel,
  speakingGeminiModel,
  callGeminiPartnerChat,
  resolveLiveLlmKey,
  geminiApiKey,
  DailyQuotaError,
  EXAM_TIMEOUT_MS,
};
