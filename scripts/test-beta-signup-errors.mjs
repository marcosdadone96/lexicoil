#!/usr/bin/env node
/**
 * Beta sign-up must fail where the person can still fix it (30 dic 2026):
 *   1. confirmed email signs up again → "you already have an account", not "check your inbox";
 *   2. wrong invite code → rejected BEFORE the Supabase identity exists;
 *   3. confirmed identity without a valid code → can enter the code when signing in.
 * Offline: in-memory store, stubbed fetch and Supabase SDK. Run: node scripts/test-beta-signup-errors.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('  ok', name); };

Object.assign(process.env, {
  AUTH_JWT_SECRET: 'test-secret-for-beta-signup-only-0123456789',
  BETA_NO_AI: '1', BETA_INVITE_CODE: 'Test-Code', BETA_MAX_USERS: '2',
  SUPABASE_URL: 'https://live.supabase.co', SUPABASE_ANON_KEY: 'anon',
});
delete process.env.SUPABASE_SERVICE_ROLE_KEY;

const mem = new Map();
let seq = 0;
const store = {
  async get(k) { return mem.get(k)?.value ?? null; },
  async getWithMetadata(k) { const e = mem.get(k); return e ? { data: e.value, etag: e.etag } : null; },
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

let meta = {};
globalThis.fetch = async (url) => {
  const u = String(url);
  if (u.includes('grant_type=password')) return { ok: true, status: 200, json: async () => ({ access_token: 'tok' }) };
  if (u.endsWith('/auth/v1/user')) return { ok: true, status: 200, json: async () => ({ id: 'u1', email: 'old@example.com', user_metadata: meta }) };
  throw new Error(`unexpected fetch ${u}`);
};
const call = async (fn, body, ip = '203.0.113.5') => {
  const r = await require(`../netlify/functions/${fn}.js`).handler({
    httpMethod: 'POST', headers: { origin: 'https://lexicoil.com', 'x-nf-client-connection-ip': ip }, body: JSON.stringify(body),
  });
  return { status: r.statusCode, ...JSON.parse(r.body || '{}') };
};
const ADMITTED = 'beta:invite:admitted:v1';

await test('invite check: wrong code rejected, right one accepted in any case, no place taken', async () => {
  assert.equal((await call('auth-invite-check', { email: 'a@x.com', inviteCode: 'nope' })).error, 'beta_invite_required');
  assert.equal((await call('auth-invite-check', { email: 'a@x.com', inviteCode: ' test-code ' })).ok, true);
  assert.equal(mem.has(ADMITTED), false);
});

await test('invite check: 10 wrong codes block that IP only; right codes never count', async () => {
  for (let i = 0; i < 12; i++) assert.equal((await call('auth-invite-check', { inviteCode: 'TEST-CODE' }, '198.51.100.1')).status, 200);
  for (let i = 0; i < 10; i++) assert.equal((await call('auth-invite-check', { inviteCode: 'bad' }, '198.51.100.2')).status, 403);
  assert.equal((await call('auth-invite-check', { inviteCode: 'TEST-CODE' }, '198.51.100.2')).error, 'too_many_attempts');
  assert.equal((await call('auth-invite-check', { inviteCode: 'TEST-CODE' }, '198.51.100.3')).status, 200);
});

await test('invite check: full beta says so, except to someone already admitted', async () => {
  const { reserveBetaPlace } = require('../netlify/functions/lib/betaInvite.js');
  await reserveBetaPlace(store, 'a@x.com', 'test-code');
  await reserveBetaPlace(store, 'b@x.com', 'test-code');
  assert.equal((await call('auth-invite-check', { email: 'c@x.com', inviteCode: 'test-code' })).error, 'beta_full');
  assert.equal((await call('auth-invite-check', { email: 'a@x.com', inviteCode: 'test-code' })).ok, true);
  mem.delete(ADMITTED);
});

await test('sign-in: old identity without code is asked for it, then gets in and takes one place', async () => {
  meta = { beta_invite_code: 'typo' };
  const cred = { email: 'old@example.com', password: 'secret-1' };
  assert.equal((await call('auth-login', cred)).error, 'beta_invite_required');
  assert.equal(mem.has('user:old@example.com'), false);
  const r = await call('auth-login', { ...cred, inviteCode: 'test-code' });
  assert.equal(r.status, 200, JSON.stringify(r));
  assert.equal(mem.get(ADMITTED).value.admitted.length, 1);
  assert.equal((await call('auth-login', cred)).status, 200, 'the code is asked for only once');
});

await test('a stale code in the browser does not beat the right one given at sign-up', async () => {
  mem.clear();
  meta = { beta_invite_code: 'test-code' };
  assert.equal((await call('auth-supabase-session', { access_token: 'tok', inviteCode: 'stale' })).status, 200);
});

function browser({ invite = 200, signUp, session = 200 }) {
  const calls = [];
  const ls = new Map();
  const fields = { rInvite: { value: 'CODE' }, lInvite: { value: '' }, registerForm: { style: { display: '' } } };
  const client = { auth: {
    signUp: async (a) => { calls.push(['signUp', a]); return signUp; },
    signOut: async () => {},
    signInWithOAuth: async () => { calls.push(['google']); return { error: null }; },
    onAuthStateChange: () => {}, getSession: async () => ({ data: {} }),
  } };
  const ctx = {
    console, setTimeout, clearTimeout, URL, URLSearchParams, S: {},
    lcDebug: { warn() {}, error() {} },
    localStorage: { getItem: (k) => ls.get(k) ?? null, setItem: (k, v) => ls.set(k, v), removeItem: (k) => ls.delete(k) },
    document: { getElementById: (id) => fields[id] || null, addEventListener() {} },
    addEventListener() {},
    location: { search: '', hash: '', pathname: '/app.html', href: 'https://lexicoil.com/app.html' },
    SupabaseAuth: { init: async () => true, ensureReady: async () => true, isReady: () => true, getClient: () => client, getEmailRedirectUrl: () => '', getOAuthRedirectUrl: () => '' },
    saveUser() {}, applyUserFromServer() {},
    fetch: async (url, o = {}) => {
      const name = String(url).split('/').pop();
      calls.push([name, o.body && JSON.parse(o.body)]);
      const res = (status, d) => ({ ok: status < 400, status, json: async () => d });
      if (name === 'auth-config') return res(200, { enabled: true, supabase: true, supabaseUrl: 'https://s', supabaseAnonKey: 'k' });
      if (name === 'auth-invite-check') return res(invite, invite === 200 ? { ok: true } : { error: 'beta_invite_required' });
      if (name === 'auth-login') return res(session, { error: 'beta_invite_required' });
      return res(200, {});
    },
  };
  ctx.window = ctx;
  vm.runInNewContext(`${read('js/services/authClient.js')}\n;globalThis.Auth = Auth;`, ctx);
  return { Auth: ctx.Auth, calls, ls, fields, did: (k) => calls.filter((c) => c[0] === k) };
}

await test('app: wrong code never reaches Supabase sign-up', async () => {
  const b = browser({ invite: 403 });
  await assert.rejects(b.Auth.register('N', 'n@x.com', 'secret-1'), { code: 'beta_invite_required' });
  assert.equal(b.did('signUp').length, 0);
});

await test('app: confirmed email → email_taken; new email → pending confirmation', async () => {
  const taken = browser({ signUp: { data: { session: null, user: { identities: [] } }, error: null } });
  await assert.rejects(taken.Auth.register('N', 'n@x.com', 'secret-1'), { code: 'email_taken' });
  const fresh = browser({ signUp: { data: { session: null, user: { identities: [{}] } }, error: null } });
  assert.equal((await fresh.Auth.register('N', 'n@x.com', 'secret-1')).pendingConfirmation, true);
});

await test('app: sign-in sends the code; Google keeps it for the way back', async () => {
  const b = browser({ session: 403 });
  b.fields.registerForm.style.display = 'none';
  b.fields.lInvite.value = 'FROM-LOGIN';
  await assert.rejects(b.Auth.login('n@x.com', 'secret-1'), { code: 'beta_invite_required' });
  assert.equal(b.did('auth-login')[0][1].inviteCode, 'FROM-LOGIN');
  await b.Auth.signInWithGoogle();
  assert.equal(b.did('google').length, 1);
  assert.equal(b.ls.get('lc_beta_invite'), 'FROM-LOGIN');
});

console.log(`\ntest-beta-signup-errors: ${n} OK`);
