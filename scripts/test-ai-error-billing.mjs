#!/usr/bin/env node
/**
 * PR2 acceptance: public AI errors never leak provider/billing detail, and
 * failed AI work does not consume quota/credits or leave a reusable ticket.
 * Fully offline: in-memory blob store + mocked provider fetch.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const FN = (p) => path.join(ROOT, 'netlify/functions', p);

process.env.AUTH_JWT_SECRET = 'test-secret-for-ai-error-billing';
process.env.ANTHROPIC_API_KEY = `sk-ant-${'x'.repeat(48)}`;
process.env.GEMINI_API_KEY = 'test-gemini-key';
process.env.GEMINI_RATE_LIMIT_SKIP = '1';
delete process.env.SUPABASE_URL;
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const data = new Map();
const etags = new Map();
let etagN = 0;
const store = {
  async get(key, opts) {
    const v = data.get(key);
    if (v == null) return null;
    return opts?.type === 'json' ? JSON.parse(v) : v;
  },
  async getWithMetadata(key, opts) {
    if (!data.has(key)) return null;
    return { data: await store.get(key, opts), etag: etags.get(key), metadata: {} };
  },
  async setJSON(key, val, opts = {}) {
    if (opts.onlyIfNew && data.has(key)) return { modified: false };
    if (opts.onlyIfMatch && etags.get(key) !== opts.onlyIfMatch) return { modified: false };
    data.set(key, JSON.stringify(val));
    etags.set(key, `e${++etagN}`);
    return { modified: true };
  },
  async delete(key) { data.delete(key); },
};
const json = (k) => (data.has(k) ? JSON.parse(data.get(k)) : null);
const put = (k, v) => { data.set(k, JSON.stringify(v)); etags.set(k, `e${++etagN}`); };

require.cache[FN('lib/blobStore.js')] = {
  id: FN('lib/blobStore.js'),
  filename: FN('lib/blobStore.js'),
  loaded: true,
  exports: { getStoreForEvent: () => store, STORE_NAME: 'lexicoil-data' },
};

let providerMode = 'billing';
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('generativelanguage.googleapis.com')) {
    if (providerMode === 'gemini_429') {
      const payload = { error: { message: 'Rate limit exceeded for secret-project', status: 'RESOURCE_EXHAUSTED' } };
      return { ok: false, status: 429, json: async () => payload, text: async () => JSON.stringify(payload) };
    }
    const payload = { candidates: [{ content: { parts: [{ text: '{"questions":[]}' }] } }] };
    return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
  }
  if (u.includes('api.anthropic.com')) {
    if (providerMode === 'timeout') {
      const err = new Error('The operation timed out');
      err.name = 'TimeoutError';
      throw err;
    }
    if (providerMode === 'parse') {
      const payload = { content: [{ type: 'text', text: 'not json' }], stop_reason: 'end_turn', usage: {} };
      return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
    }
    if (providerMode === 'empty') {
      const payload = { content: [{ type: 'text', text: '' }], stop_reason: 'end_turn', usage: {} };
      return { ok: true, status: 200, json: async () => payload, text: async () => JSON.stringify(payload) };
    }
    const payload = {
      error: {
        type: 'invalid_request_error',
        message: 'Your credit balance is too low to access the Anthropic API. Please go to Plans & Billing.',
      },
    };
    return { ok: false, status: 400, json: async () => payload, text: async () => JSON.stringify(payload) };
  }
  return { ok: false, status: 404, json: async () => ({}), text: async () => '' };
};

const { userKey, signAuthToken } = require(FN('lib/authLib.js'));
const { classifyProviderError, publicAiErrorBody, ProviderError } = require(FN('lib/aiErrors.js'));
const aiCredits = require(FN('lib/aiCredits.js'));
const quotaLib = require(FN('lib/quotaLib.js'));

put(userKey('free@example.com'), { name: 'Free', email: 'free@example.com', plan: 'free', tokenVersion: 1 });
put(userKey('pro@example.com'), { name: 'Pro', email: 'pro@example.com', plan: 'pro', pro: true, tokenVersion: 1 });
const tokenFor = (email) => signAuthToken(email, 'T', 1).token;
const ev = (body, email = 'free@example.com') => ({
  httpMethod: 'POST',
  headers: {
    'content-type': 'application/json',
    origin: 'https://lexicoil.com',
    'x-forwarded-for': '203.0.113.10',
    ...(email ? { authorization: `Bearer ${tokenFor(email)}` } : {}),
  },
  queryStringParameters: null,
  body: JSON.stringify(body),
});
const call = async (handler, event) => {
  const res = await handler(event);
  return { status: res.statusCode, body: JSON.parse(res.body || '{}') };
};

let failed = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failed += 1;
};
const noLeak = (body) => !/credit balance|billing|secret-project|api key|sk-ant|Plans &/i.test(JSON.stringify(body));

// ── Classification / public contract ───────────────────────────────────────
check('billing classified internally', classifyProviderError(new ProviderError('credit balance too low', { status: 400 })) === 'provider_billing_or_capacity');
check('429 classified rate limited', classifyProviderError(new ProviderError('slow down', { status: 429 })) === 'provider_rate_limited');
const timeoutErr = new Error('timed out'); timeoutErr.name = 'TimeoutError';
check('timeout classified', classifyProviderError(timeoutErr) === 'provider_timeout');
const publicBilling = publicAiErrorBody(new ProviderError('credit balance too low', { status: 400 }), { requestId: 'req-test' });
check('public billing body sanitized', publicBilling.error === 'ai_unavailable' && publicBilling.billed === false && noLeak(publicBilling));

// Avoid requiring @netlify/blobs in this offline test; provider fetch is mocked.
require.cache[FN('lib/geminiRateLimit.js')] = {
  id: FN('lib/geminiRateLimit.js'),
  filename: FN('lib/geminiRateLimit.js'),
  loaded: true,
  exports: {
    acquire: async () => ({ skipped: true }),
    DailyQuotaError: class DailyQuotaError extends Error {},
    isDailyQuotaMessage: () => false,
  },
};
const chat = require(FN('claude-chat.js')).handler;

// ── Translation: provider billing failure refunds reserved quota ───────────
providerMode = 'billing';
let r = await call(chat, ev({ prompt: 'Translate: Hallo', aiAction: 'translation', requestId: 'translate-provider-1' }));
check('translation billing -> ai_unavailable', r.status === 503 && r.body.error === 'ai_unavailable' && r.body.billed === false && !!r.body.requestId, `${r.status} ${r.body.error}`);
check('translation billing does not leak', noLeak(r.body));
check('translation quota refunded', (json('quota:free@example.com')?.used || 0) === 0, `used=${json('quota:free@example.com')?.used}`);

// ── Translation timeout -> try_again_later + refund ────────────────────────
providerMode = 'timeout';
r = await call(chat, ev({ prompt: 'Translate: Hallo', aiAction: 'translation', requestId: 'translate-timeout-1' }));
check('translation timeout -> try_again_later', r.status === 503 && r.body.error === 'try_again_later' && r.body.billed === false);
check('translation timeout quota refunded', (json('quota:free@example.com')?.used || 0) === 0);

// ── Writing correction charged before provider: refund without client id ──
providerMode = 'billing';
r = await call(chat, ev({
  correctWriting: true,
  aiAction: 'writing_correction',
  lang: 'de',
  level: 'B1',
  task: 'Write',
  userText: 'Hallo, ich schreibe einen kurzen Text.',
}, 'pro@example.com'));
check('writing provider failure sanitized', r.status === 503 && r.body.error === 'ai_unavailable' && noLeak(r.body));
check('writing credit refunded without client requestId', (json('quota:pro@example.com')?.aiUsed || 0) === 0, `aiUsed=${json('quota:pro@example.com')?.aiUsed}`);

// ── Parse failure: no credit consumption ───────────────────────────────────
providerMode = 'parse';
r = await call(chat, ev({
  correctWriting: true,
  aiAction: 'writing_correction',
  lang: 'de',
  level: 'B1',
  task: 'Write',
  userText: 'Hallo, ich schreibe einen kurzen Text.',
  requestId: 'writing-parse-1',
}, 'pro@example.com'));
check('writing parse_failed billed false', r.status === 200 && r.body.error === 'parse_failed' && r.body.billed === false);
check('writing parse credit refunded', (json('quota:pro@example.com')?.aiUsed || 0) === 0);

// ── Score production: no err.message leak, credits refunded ────────────────
providerMode = 'billing';
r = await call(chat, ev({
  scoreProductionModules: true,
  lang: 'de',
  level: 'B1',
  schreiben: [{ id: 'w1', task: 'Write', text: 'Hallo Welt, dies ist ein Text.' }],
  sprechen: [],
}, 'pro@example.com'));
check('score eval_unavailable sanitized', r.status === 503 && r.body.error === 'eval_unavailable' && noLeak(r.body));
check('score credit refunded without client requestId', (json('quota:pro@example.com')?.aiUsed || 0) === 0);

// ── Gemini 429 quiz: try_again_later, no charge ────────────────────────────
providerMode = 'gemini_429';
r = await call(chat, ev({
  generateVocabQuiz: true,
  aiAction: 'vocab_quiz',
  lang: 'de',
  level: 'B1',
  words: ['Haus', 'Baum', 'Wasser', 'Buch'],
  requestId: 'quiz-429-1',
}, 'pro@example.com'));
check('quiz 429 -> try_again_later', r.status === 503 && r.body.error === 'try_again_later' && r.body.billed === false && noLeak(r.body));
check('quiz 429 no credit charge', (json('quota:pro@example.com')?.aiUsed || 0) === 0);

// ── Ticket chunk failure: automatic release + ticket cannot be reused ─────
providerMode = 'billing';
const start = await call(chat, ev({
  startGeneration: true,
  scope: 'exam_generation',
  maxChunks: 4,
  requestId: 'ticket-start-1',
}, 'pro@example.com'));
check('ticket issued after quota reserve', start.status === 200 && !!start.body.ticket && json('quota:pro@example.com')?.used === 1);
r = await call(chat, ev({
  prompt: '{"exam":true}',
  examGeneration: true,
  aiAction: 'exam_generation',
  genTicket: start.body.ticket,
  requestId: 'ticket-chunk-1',
}, 'pro@example.com'));
check('ticket chunk billing sanitized', r.status === 503 && r.body.error === 'ai_unavailable' && r.body.billed === false && noLeak(r.body));
check('ticket chunk failure auto-refunds quota', (json('quota:pro@example.com')?.used || 0) === 0, `used=${json('quota:pro@example.com')?.used}`);
r = await call(chat, ev({
  prompt: '{"exam":true}',
  examGeneration: true,
  aiAction: 'exam_generation',
  genTicket: start.body.ticket,
  requestId: 'ticket-chunk-2',
}, 'pro@example.com'));
check('released ticket cannot generate again', r.status === 403 && r.body.error === 'ticket_released');

// ── Credit ledger: duplicate charge/refund and concurrent charge preserved ─
const proEvent = ev({}, 'pro@example.com');
const [c1, c2] = await Promise.all([
  aiCredits.confirmAiCreditConsumption(proEvent, 'writing_correction', { requestId: 'ledger-a' }),
  aiCredits.confirmAiCreditConsumption(proEvent, 'writing_correction', { requestId: 'ledger-a' }),
]);
check('same credit request charged once', !c1.error && !c2.error && json('quota:pro@example.com')?.aiUsed === 1, `aiUsed=${json('quota:pro@example.com')?.aiUsed}`);
await aiCredits.confirmAiCreditConsumption(proEvent, 'grammar_coaching', { requestId: 'ledger-b' });
check('second distinct charge applied', json('quota:pro@example.com')?.aiUsed === 2);
const [refund1, refund2] = await Promise.all([
  aiCredits.releaseAiCreditConsumption(proEvent, 'writing_correction', { requestId: 'ledger-a' }),
  aiCredits.releaseAiCreditConsumption(proEvent, 'writing_correction', { requestId: 'ledger-a' }),
]);
check('same credit refunded once, concurrent charge preserved', refund1.refunded && refund2.refunded && json('quota:pro@example.com')?.aiUsed === 1, `aiUsed=${json('quota:pro@example.com')?.aiUsed}`);
const recobro = await aiCredits.confirmAiCreditConsumption(proEvent, 'writing_correction', { requestId: 'ledger-a' });
check('refunded credit request cannot be charged again', recobro.error === 'ai_charge_already_refunded' && json('quota:pro@example.com')?.aiUsed === 1);

// ── Quota ledger: duplicate increment/decrement ────────────────────────────
const quotaCheck = await quotaLib.checkQuota(proEvent);
const [q1, q2] = await Promise.all([
  quotaLib.incrementQuota(quotaCheck, { requestId: 'quota-ledger-1' }),
  quotaLib.incrementQuota(quotaCheck, { requestId: 'quota-ledger-1' }),
]);
check('same quota request incremented once', !q1.error && !q2.error && json('quota:pro@example.com')?.used === 1, `used=${json('quota:pro@example.com')?.used}`);
const [d1, d2] = await Promise.all([
  quotaLib.decrementQuota(quotaCheck, { requestId: 'quota-ledger-1' }),
  quotaLib.decrementQuota(quotaCheck, { requestId: 'quota-ledger-1' }),
]);
check('same quota request refunded once', d1.refunded && d2.refunded && json('quota:pro@example.com')?.used === 0, `used=${json('quota:pro@example.com')?.used}`);

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
