#!/usr/bin/env node
/**
 * Saved Practice must survive sign-out/re-entry (reported on production after
 * PR #64: both goals back, Saved Practice card gone), and the beta-50 gate
 * must fail closed. Offline: real client merge/render modules + real server
 * merge/sanitize, no network, no real invite code.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('  ok', name); };

process.env.BETA_NO_AI = '1';
process.env.BETA_INVITE_CODE = 'test-code';
delete process.env.BETA_MAX_USERS;
const { mergeSyncPut, sanitizeSync } = require('../netlify/functions/user-sync.js');

const now = Date.now();
const goals = [
  { id: 'g_de', subject: 'de', level: 'B1', updatedAt: now - 10000 },
  { id: 'g_en', subject: 'en', level: 'B1', updatedAt: now - 9000 },
];
const pushPayload = {
  goals, activeGoalId: 'g_de', flashcards: [], history: [], savedExams: [],
  savedQuizzes: [{ id: `vq_${(now - 4000).toString(36)}_abc123`, goalId: 'g_en', lang: 'en', level: 'B1', questions: [{ q: 'x' }], questionCount: 1, createdAt: now - 4000, updatedAt: now - 4000 }],
  savedPhrases: [{ id: `vp_${(now - 3000).toString(36)}_abc123`, goalId: 'g_de', lang: 'de', level: 'B1', phrases: [{}], createdAt: now - 3000, updatedAt: now - 3000 }],
  savedListening: [{ id: `hg_${(now - 2000).toString(36)}_abc123`, goalId: 'g_en', lang: 'en', level: 'B1', rounds: [{}], createdAt: now - 2000, updatedAt: now - 2000 }],
  savedFlashcardSets: [{ id: `fcset_${(now - 1000).toString(36)}_abc123`, goalId: 'g_de', lang: 'de', level: 'B1', cardIds: ['fc_1'], wordCount: 1, createdAt: now - 1000, updatedAt: now - 1000 }],
  deletedSavedQuizzes: [], deletedSavedPhrases: [], deletedSavedListening: [],
  deletedSavedFlashcardSets: [], deletedGoals: [],
};

function clientCtx() {
  const ctx = {
    console,
    localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
    S: { savedQuizzes: [], savedPhrases: [], savedListening: [], savedFlashcardSets: [], goals: [], flashcards: [] },
    esc: (s) => String(s ?? '').replace(/[&<>"]/g, ''),
    ActivityTrack: { mergeActivity: (a, b) => [...(a || []), ...(b || [])], mergeStudyTime: (a, b) => a || b || {} },
    normalizeGoalLevel: (l) => String(l || '').toUpperCase(),
    vocabT: () => null,
    formatAppDate: () => '1 Jan 2027',
  };
  ctx.window = ctx;
  ctx.globalThis = ctx;
  vm.createContext(ctx);
  for (const f of ['js/services/syncMerge.js', 'js/data/savedVocabQuizzes.js', 'js/data/savedVocabPhrases.js',
    'js/data/savedListeningGames.js', 'js/data/savedFlashcardSets.js', 'js/data/savedVocabPractice.js']) {
    vm.runInContext(read(f), ctx, { filename: f });
  }
  return ctx;
}
const emptyLocal = () => ({
  flashcards: [], history: [], savedExams: [], savedQuizzes: [], savedPhrases: [],
  savedListening: [], savedFlashcardSets: [], goals: [], deletedGoals: [],
  deletedSavedQuizzes: [], deletedSavedPhrases: [], deletedSavedListening: [],
  deletedSavedFlashcardSets: [], deletedFlashcards: [], deletedSavedExams: [],
  activityLog: [], studyTime: {}, mastery: { profiles: {} }, notebook: { tabs: [] }, activeSessions: {},
});

await test('sign-out wipe -> server round-trip -> re-entry renders Saved Practice for both goals', () => {
  const stored = mergeSyncPut({}, sanitizeSync(pushPayload));
  const getData = sanitizeSync(stored);
  const ctx = clientCtx();
  const merged = ctx.mergeSyncPayload(emptyLocal(), getData);
  assert.equal(merged.goals.length, 2);
  for (const k of ['savedQuizzes', 'savedPhrases', 'savedListening', 'savedFlashcardSets']) {
    assert.equal(merged[k].length, 1, `${k} survived re-entry`);
  }
  Object.assign(ctx.S, {
    savedQuizzes: merged.savedQuizzes, savedPhrases: merged.savedPhrases,
    savedListening: merged.savedListening, savedFlashcardSets: merged.savedFlashcardSets,
    goals: merged.goals,
  });
  for (const g of merged.goals) {
    const html = ctx.SavedVocabPractice.renderSavedPracticeHtml(g, true);
    assert.match(html, /vv-saved-practice-panel/, `panel renders for ${g.subject}`);
    assert.match(html, /svq-card/, `card renders for ${g.subject}`);
  }
});

await test('stale empty PUT after re-entry cannot erase saved practice on the server', () => {
  const stored = mergeSyncPut({}, sanitizeSync(pushPayload));
  const after = mergeSyncPut(stored, sanitizeSync({ goals: [], savedQuizzes: [], savedPhrases: [], savedListening: [], savedFlashcardSets: [] }));
  for (const k of ['savedQuizzes', 'savedPhrases', 'savedListening', 'savedFlashcardSets', 'goals']) {
    assert.equal(after[k].length, stored[k].length, `${k} not shrunk by stale PUT`);
  }
});

await test('legacy entries without timestamps keep their place by id time, newest first', () => {
  const legacy = { id: `fcset_${now.toString(36)}_legacy`, goalId: 'g_de', lang: 'de', level: 'B1', cardIds: ['fc_1'], wordCount: 1 };
  const older = Array.from({ length: 25 }, (_, i) => ({
    id: `fcset_${(now - 100000 - i).toString(36)}_old${i}`, goalId: 'g_de', lang: 'de', level: 'B1',
    cardIds: ['fc_1'], wordCount: 1, createdAt: now - 100000 - i, updatedAt: now - 100000 - i,
  }));
  // Client merge (cap 25): the legacy newest entry must not fall off.
  const ctx = clientCtx();
  const merged = ctx.mergeSyncPayload(
    { ...emptyLocal(), savedFlashcardSets: [legacy] },
    { ...emptyLocal(), savedFlashcardSets: older },
  );
  assert.equal(merged.savedFlashcardSets.length, 25);
  assert.equal(merged.savedFlashcardSets[0].id, legacy.id, 'legacy entry sorts first by id time');
  // Server merge + sanitize (old-first input order): same result.
  const server = mergeSyncPut(
    { savedFlashcardSets: older },
    sanitizeSync({ savedFlashcardSets: [...older].reverse().concat(legacy) }),
  );
  assert.equal(server.savedFlashcardSets.length, 25);
  assert.ok(server.savedFlashcardSets.some((e) => e.id === legacy.id), 'server keeps legacy entry');
  // Quizzes: cap slice happens after sorting, so a new quiz beats 30 older ones.
  const oldQuizzes = Array.from({ length: 30 }, (_, i) => ({
    id: `vq_${(now - 100000 - i).toString(36)}_old${i}`, lang: 'en', level: 'B1',
    questions: [{}], createdAt: now - 100000 - i, updatedAt: now - 100000 - i,
  }));
  const fresh = { id: `vq_${now.toString(36)}_fresh1`, lang: 'en', level: 'B1', questions: [{}] };
  const qMerged = ctx.SavedVocabQuizzes.mergeSavedQuizzes([fresh], oldQuizzes, []);
  assert.equal(qMerged.length, 30);
  assert.equal(qMerged[0].id, fresh.id);
  const qServer = mergeSyncPut({ savedQuizzes: oldQuizzes }, sanitizeSync({ savedQuizzes: [fresh] }));
  assert.ok(qServer.savedQuizzes.some((q) => q.id === fresh.id), 'server keeps fresh quiz');
});

await test('goal matching tolerates lang casing/format but not the other certification', () => {
  const ctx = clientCtx();
  ctx.S.savedFlashcardSets = [
    { id: 'fcset_x1', goalId: 'gone_goal', lang: 'DE', level: 'b1', cardIds: ['a'], wordCount: 1, createdAt: now, updatedAt: now },
    { id: 'fcset_x2', goalId: 'gone_goal', lang: 'en-GB', level: 'B1', cardIds: ['a'], wordCount: 1, createdAt: now, updatedAt: now },
    { id: 'fcset_x3', goalId: null, lang: '', level: 'B1', cardIds: ['a'], wordCount: 1, createdAt: now, updatedAt: now },
  ];
  assert.deepEqual(ctx.SavedFlashcardSets.forGoal(goals[0]).map((e) => e.id), ['fcset_x1']);
  assert.deepEqual(ctx.SavedFlashcardSets.forGoal(goals[1]).map((e) => e.id), ['fcset_x2']);
});

await test('panel is above the word list and a late pull repaints the visible screen', () => {
  const hub = read('js/ui/workspace/vocabHub.js');
  const panelAt = hub.indexOf('renderSavedPracticeHtml(goal)');
  const listAt = hub.indexOf('vv-list-panel');
  assert.ok(panelAt > -1 && listAt > -1 && panelAt < listAt, 'saved practice renders before the deck list');
  const auth = read('js/services/authClient.js');
  assert.match(auth, /renderGoalWorkspace\(\)/, 'pull repaints workspace');
  assert.match(auth, /verifySyncRoundTrip/, 'logout verifies server round-trip');
  assert.match(auth, /if \(!synced\) archiveLocalState\(\)/, 'unverified logout archives instead of wiping');
});

await test('beta cap is 50 even if the env value is wrong, and deletion frees the place', async () => {
  const beta = require('../netlify/functions/lib/betaInvite.js');
  process.env.BETA_MAX_USERS = '500';
  assert.equal(beta.betaMaxUsers(), 50, 'env typo cannot widen the beta');
  process.env.BETA_MAX_USERS = 'nonsense';
  assert.equal(beta.betaMaxUsers(), 50);
  delete process.env.BETA_MAX_USERS;
  assert.equal(beta.betaMaxUsers(), 50);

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
  assert.equal((await beta.reserveBetaPlace(store, 'gone@x.com', 'test-code')).ok, true);
  assert.equal(mem.get(beta.COUNT_KEY).value.admitted.length, 1);
  // Account deletion releases the place and the email hash, gate on or off.
  assert.match(read('netlify/functions/lib/accountDelete.js'), /releaseBetaPlace\(store, norm\)/);
  process.env.BETA_NO_AI = '0';
  await beta.releaseBetaPlace(store, 'gone@x.com');
  assert.equal(mem.get(beta.COUNT_KEY).value.admitted.length, 0, 'hash removed on delete');
  process.env.BETA_NO_AI = '1';
});

await test('a failed account read fails closed instead of treating the user as new', () => {
  assert.match(read('netlify/functions/lib/completeSupabaseSession.js'),
    /catch \(_\) \{\s*\n\s*\/\/ A failed read is not a new account[\s\S]*?auth_service_unavailable/);
  assert.match(read('netlify/functions/auth-register.js'), /Unknown whether the account exists: fail closed/);
});

await test('privacy and terms describe the current beta coherently', () => {
  const terms = read('terms.html');
  const privacy = read('privacy.html');
  for (const re of [/invite-only beta for the first 50/, /both Goethe B1 and Cambridge B1/,
    /without AI/, /Pro is not on sale/, /10 mock exams per month across both certifications/,
    /delete your account/]) assert.match(terms, re);
  assert.doesNotMatch(terms, /current paid offer|EUR 13|AI credits per month/);
  for (const re of [/No AI processing during the beta/, /saved practice/,
    /no payments are taken during the beta/, /frees your beta place/,
    /Continue with Google/, /could not sync to our servers first/]) assert.match(privacy, re);
});

console.log(`\ntest-saved-practice-reentry: ${n} OK`);
