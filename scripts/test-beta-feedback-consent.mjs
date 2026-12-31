#!/usr/bin/env node
/**
 * Beta with real users (31 dic 2026): feedback must reach us, and nobody gets
 * promotional email without having ticked the box.
 * Offline. Run: node scripts/test-beta-feedback-consent.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('  ok', name); };
console.error = () => {};

Object.assign(process.env, {
  AUTH_JWT_SECRET: 'test-secret-for-beta-feedback-0123456789', BETA_NO_AI: '1', BETA_INVITE_CODE: 'code',
  SUPABASE_URL: 'https://live.supabase.co', SUPABASE_ANON_KEY: 'anon', RESEND_API_KEY: 'k', OPS_ALERT_EMAIL: 'ops@example.com',
});
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const mem = new Map();
let seq = 0;
const store = {
  async get(k) { return structuredClone(mem.get(k)?.value ?? null); },
  async getWithMetadata(k) { const e = mem.get(k); return e ? { data: structuredClone(e.value), etag: e.etag } : null; },
  async setJSON(k, value, o = {}) {
    const e = mem.get(k);
    if ((o.onlyIfNew && e) || (o.onlyIfMatch && e?.etag !== o.onlyIfMatch)) return { modified: false };
    mem.set(k, { value: structuredClone(value), etag: `e${++seq}` });
    return { modified: true };
  },
  async delete(k) { mem.delete(k); },
};
const blob = require.resolve('../netlify/functions/lib/blobStore.js');
require.cache[blob] = { id: blob, filename: blob, loaded: true, exports: { getStoreForEvent: () => store, STORE_NAME: 'x' } };
const sb = require('../netlify/functions/lib/supabaseAdmin.js');
const { userKey, signAuthToken } = require('../netlify/functions/lib/authLib.js');

let sbUser = {};
let mails = [];
let mailOk = true;
globalThis.fetch = async (url, o = {}) => {
  const u = String(url);
  if (u.includes('api.resend.com')) {
    if (!mailOk) return { ok: false, status: 500, json: async () => ({ message: 'down' }) };
    mails.push(JSON.parse(o.body));
    return { ok: true, status: 200, json: async () => ({ id: 'm' }) };
  }
  if (u.endsWith('/auth/v1/user')) return { ok: true, status: 200, json: async () => sbUser };
  throw new Error(`unexpected fetch ${u}`);
};
let ip = 0;
const call = async (fn, body, headers = {}) => {
  const r = await require(`../netlify/functions/${fn}.js`).handler({
    httpMethod: 'POST', headers: { origin: 'https://lexicoil.com', 'x-nf-client-connection-ip': `203.0.113.${++ip}`, ...headers }, body: JSON.stringify(body),
  });
  return { status: r.statusCode, ...JSON.parse(r.body || '{}') };
};
const consent = (email) => mem.get(userKey(email)).value.marketingConsent;

await test('feedback is saved and emailed, with reply-to the learner', async () => {
  const rows = [];
  sb.isConfigured = () => true;
  sb.insertFeedback = async (r) => { rows.push(r); return 'id1'; };
  const r = await call('submit-feedback', { message: 'The audio stops', email: 'Ana@x.com', page: 'exam' });
  assert.equal(r.status, 200);
  assert.equal(rows[0].message, 'The audio stops');
  assert.equal(mails[0].reply_to, 'ana@x.com');
  assert.match(mails[0].text, /The audio stops[\s\S]*Screen: exam/);
});

await test('one copy is enough; with none the learner is told', async () => {
  sb.insertFeedback = async () => { throw new Error('paused'); };
  assert.equal((await call('submit-feedback', { message: 'database is down' })).status, 200);
  mailOk = false;
  assert.equal((await call('submit-feedback', { message: 'both are down' })).status, 503);
  sb.insertFeedback = async () => 'id2';
  assert.equal((await call('submit-feedback', { message: 'only mail is down' })).status, 200);
  mailOk = true;
  sb.isConfigured = () => false;
});

await test('consent is off unless ticked, for every way of signing up', async () => {
  const reg = (email, extra) => call('auth-register', { name: 'N', email, password: 'secret-1', inviteCode: 'code', ...extra });
  await reg('no@x.com');
  await reg('odd@x.com', { marketingOptIn: 'yes' });
  await reg('yes@x.com', { marketingOptIn: true });
  assert.equal(consent('no@x.com').granted, false);
  assert.equal(consent('odd@x.com').granted, false);
  assert.equal(consent('yes@x.com').granted, true);
  assert.ok(!Number.isNaN(Date.parse(consent('yes@x.com').at)));
  const sup = async (email, meta, body) => {
    sbUser = { id: email, email, user_metadata: meta };
    return call('auth-supabase-session', { access_token: 't', inviteCode: 'code', ...body });
  };
  assert.equal((await sup('s0@x.com', {})).user.marketingOptIn, false);
  assert.equal((await sup('s1@x.com', { marketing_opt_in: true })).user.marketingOptIn, true);
  assert.equal((await sup('g1@x.com', {}, { marketingOptIn: true })).user.marketingOptIn, true);
  // Signing in again must not change a decision already taken.
  assert.equal((await sup('s0@x.com', {}, { marketingOptIn: true })).user.marketingOptIn, false);
});

await test('the account menu can turn it off, and nothing else is lost', async () => {
  const { token } = signAuthToken('yes@x.com', 'N', 0);
  const before = mem.get(userKey('yes@x.com')).value;
  const r = await call('auth-prefs', { marketingOptIn: false }, { authorization: `Bearer ${token}` });
  assert.equal(r.status, 200);
  const after = mem.get(userKey('yes@x.com')).value;
  assert.equal(after.marketingConsent.granted, false);
  assert.equal(after.passwordHash, before.passwordHash);
  assert.equal((await call('auth-prefs', { marketingOptIn: true })).status, 401);
});

await test('both sign-up forms start unticked', () => {
  assert.match(read('index.html'), /<input type="checkbox" id="rOffers">/);
  assert.match(read('landing/src/components/ui/AuthModal.tsx'), /\[offers, setOffers\] = useState\(false\)/);
});

await test('exam question: safe id, asked once per exam', async () => {
  const ls = new Map();
  const sent = [];
  const els = { examFbText: { value: ' Part 3 was hard ' }, examFbSend: {}, examFbMore: {}, examFbError: {}, examFb: { dataset: { exam: 'e1' }, remove() { this.gone = true; } } };
  const ctx = {
    localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, v) },
    document: { getElementById: (id) => els[id], querySelectorAll: () => [] },
    fetch: async (u, o) => { sent.push(JSON.parse(o.body)); return { ok: true }; },
  };
  ctx.window = ctx;
  vm.runInNewContext(read('js/ui/components/feedbackModal.js'), ctx);
  assert.doesNotMatch(ctx.examFeedbackHtml('a"><img src=x>', false), /<img/);
  assert.match(ctx.examFeedbackHtml('e1', true), /Wie war diese Prüfung/);
  ctx.pickExamRating('bad');
  await ctx.sendExamFeedback();
  assert.deepEqual(sent, [{ message: '[exam: bad] Part 3 was hard', page: 'results e1' }]);
  assert.ok(els.examFb.gone);
  assert.equal(ctx.examFeedbackHtml('e1', false), '');
  assert.notEqual(ctx.examFeedbackHtml('e2', false), '');
});

console.log(`\ntest-beta-feedback-consent: ${n} OK`);
