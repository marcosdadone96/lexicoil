#!/usr/bin/env node
/** Beta sin IA, 50 usuarios: flag fail-closed, invitación/cupo y ambas certificaciones. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('  ok', name); };

delete process.env.LC_AI_MODE;
const mode = require('../js/config/aiMode.js');

await test('BETA_NO_AI=1 wins over LC_AI_MODE=on and errors as beta_no_ai', () => {
  process.env.BETA_NO_AI = '1';
  process.env.LC_AI_MODE = 'on';
  assert.equal(mode.betaNoAi(), true);
  assert.equal(mode.aiLive(), false);
  assert.throws(() => mode.assertAiLive('gemini'), { code: 'beta_no_ai' });
  process.env.BETA_NO_AI = '0';
  assert.equal(mode.aiLive(), true);
  delete process.env.BETA_NO_AI;
  delete process.env.LC_AI_MODE;
});

await test('every beta-gated route answers beta_no_ai without billing', async () => {
  process.env.BETA_NO_AI = '1';
  let calls = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async () => { calls++; throw new Error('network'); };
  try {
    const ev = (body) => ({ httpMethod: 'POST', headers: {}, body: JSON.stringify(body || {}) });
    const cases = [
      ['claude-chat', { correctWriting: true }],
      ['speaking-chat', { action: 'start' }],
      ['speaking-realtime-session', { action: 'start' }],
      ['exam-hybrid-execute', { lang: 'de', level: 'B1', module: 'lesen' }],
      ['content-staging', {}],
      ['stripe-checkout', {}],
      ['stripe-credit-checkout', {}],
    ];
    for (const [name, body] of cases) {
      const r = await require(`../netlify/functions/${name}.js`).handler(ev(body));
      const d = JSON.parse(r.body);
      assert.equal(d.error, 'beta_no_ai', `${name}: ${r.body}`);
      assert.notEqual(d.billed, true, name);
    }
    const bg = await require('../netlify/functions/vocab-bg-trigger.js').handler(
      { httpMethod: 'POST', headers: {}, body: '{}' });
    assert.equal(bg.statusCode, 401, 'bg trigger stays internal-only');
  } finally {
    globalThis.fetch = real;
  }
  assert.equal(calls, 0);
});

// In-memory CAS store with etag semantics like Netlify Blobs.
function memStore() {
  const data = new Map();
  let seq = 0;
  return {
    async get(key) { return data.get(key)?.value ?? null; },
    async getWithMetadata(key) {
      const e = data.get(key);
      return e ? { data: e.value, etag: e.etag } : null;
    },
    async setJSON(key, value, opts = {}) {
      const existing = data.get(key);
      if (opts.onlyIfNew && existing) return { modified: false };
      if (opts.onlyIfMatch && (!existing || existing.etag !== opts.onlyIfMatch)) return { modified: false };
      data.set(key, { value, etag: `e${++seq}` });
      return { modified: true };
    },
  };
}

await test('invite code required, cap enforced, same email idempotent, release frees place', async () => {
  process.env.BETA_NO_AI = '1';
  process.env.BETA_INVITE_CODE = 'test-code';
  process.env.BETA_MAX_USERS = '2';
  delete require.cache[require.resolve('../netlify/functions/lib/betaInvite.js')];
  const { reserveBetaPlace, releaseBetaPlace } = require('../netlify/functions/lib/betaInvite.js');
  const store = memStore();
  assert.equal((await reserveBetaPlace(store, 'a@x.com', 'wrong')).error, 'beta_invite_required');
  assert.equal((await reserveBetaPlace(store, 'a@x.com', '')).error, 'beta_invite_required');
  assert.equal((await reserveBetaPlace(store, 'a@x.com', 'test-code')).ok, true);
  const again = await reserveBetaPlace(store, 'A@x.com', 'test-code');
  assert.equal(again.ok, true);
  assert.equal(again.already, true);
  assert.equal((await reserveBetaPlace(store, 'b@x.com', 'test-code')).ok, true);
  assert.equal((await reserveBetaPlace(store, 'c@x.com', 'test-code')).error, 'beta_full');
  await releaseBetaPlace(store, 'b@x.com');
  assert.equal((await reserveBetaPlace(store, 'c@x.com', 'test-code')).ok, true);
  // No invite code configured -> fail closed, never open registration.
  delete process.env.BETA_INVITE_CODE;
  assert.equal((await reserveBetaPlace(memStore(), 'd@x.com', 'test-code')).error, 'beta_not_configured');
  delete process.env.BETA_MAX_USERS;
});

await test('beta account can access both Goethe B1 and Cambridge B1; AI-live restores one', () => {
  const src = read('js/bootstrap/freePlan.js');
  const run = (aiLive) => {
    const store = {};
    const ctx = {
      window: {},
      localStorage: {
        getItem: (k) => store[k] ?? null,
        setItem: (k, v) => { store[k] = v; },
        removeItem: (k) => { delete store[k]; },
      },
      document: { getElementById: () => null },
      S: { plan: 'free', subject: 'de', level: 'B1' },
      Auth: { isGuest: () => false },
      ExamProfile: { certLabel: (lang, level) => `${lang} ${level}`, getActive: () => null },
      LcAiMode: { aiLive: () => aiLive },
      console,
    };
    ctx.globalThis = ctx.window;
    vm.runInNewContext(src, ctx);
    ctx.window.applyFreeCombo({ plan: 'free', freeCombo: { lang: 'de', level: 'B1' } });
    return { ctx, store };
  };
  const beta = run(false);
  assert.equal(beta.ctx.window.canAccessCombo('de', 'B1'), true);
  assert.equal(beta.ctx.window.canAccessCombo('en', 'B1'), true);
  assert.equal(beta.ctx.window.canAccessCombo('en', 'B2'), false);
  assert.equal(JSON.parse(beta.store.lc_profiles).length, 2);
  const live = run(true);
  assert.equal(live.ctx.window.canAccessCombo('de', 'B1'), true);
  assert.equal(live.ctx.window.canAccessCombo('en', 'B1'), false);
  assert.equal(JSON.parse(live.store.lc_profiles).length, 1);
});

await test('terms and register UI describe the free invite beta, not a sale', () => {
  const terms = read('terms.html');
  assert.match(terms, /invite-only beta for the first 50/);
  assert.match(terms, /Pro is not on sale/);
  assert.doesNotMatch(terms, /EUR 13|AI credits per month/);
  assert.match(read('index.html'), /id="rInvite"/);
  assert.match(read('landing/src/components/ui/AuthModal.tsx'), /Beta invite code/);
});

delete process.env.BETA_NO_AI;
console.log(`\ntest-beta-invite-50: ${n} OK`);
