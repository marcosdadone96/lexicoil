#!/usr/bin/env node
/** Persistence: stale/empty PUT must never shrink server goals/history/mastery. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
const { handler: userSyncHandler, mergeSyncPut } = require('../netlify/functions/user-sync.js');
// Regression (preview PR65): module.exports must not overwrite exports.handler,
// or Netlify serves 502 HandlerNotFound and no goal/saved data ever syncs.
assert.equal(typeof userSyncHandler, 'function', 'user-sync exports.handler survives module.exports');
const unauth = await userSyncHandler({ httpMethod: 'GET', headers: {}, body: '' });
assert.ok([401, 503].includes(unauth.statusCode), `user-sync handler runs (${unauth.statusCode}, not 502 HandlerNotFound)`);
const VocabQuality = require('../js/engine/vocabQuality.js');

const base = {
  goals: [
    { id: 'g_de', subject: 'de', level: 'B1', updatedAt: 1000 },
    { id: 'g_en', subject: 'en', level: 'B1', updatedAt: 2000 },
  ],
  activeGoalId: 'g_en',
  history: [
    { id: 3000, lang: 'en', level: 'B1', score: 92, correction: { parts: [1] } },
    { id: 2000, lang: 'de', level: 'B1', score: 95 },
  ],
  flashcards: [],
  mastery: { profiles: { de_B1: { grammarTags: { a: { correct: 1, total: 4 } }, topicTags: {}, modules: {}, vocabularyGaps: {}, examsTaken: 3, lastUpdated: 3000 } } },
  notebook: { tabs: [{ id: 'n1', title: 'Notes', html: 'x', updatedAt: 1000 }] },
  activityLog: [{ id: 'a1', ts: 3000, day: '2027-01-01', type: 'exam', sec: 600 }],
  studyTime: { byDay: { '2027-01-01': 600 }, lastActiveDay: '2027-01-01' },
  savedPhrases: [{ id: 'p1', updatedAt: 1000 }],
};

// Stale empty client (post-wipe / old device) cannot erase anything.
const stale = mergeSyncPut(base, { goals: [], history: [], mastery: { profiles: {} }, notebook: { tabs: [] }, activityLog: [], savedPhrases: [] });
assert.equal(stale.goals.length, 2, 'goals survive stale PUT');
assert.equal(stale.activeGoalId, 'g_en');
assert.equal(stale.history.length, 2, 'history survives stale PUT');
assert.equal(stale.mastery.profiles.de_B1.examsTaken, 3, 'mastery survives stale PUT');
assert.equal(stale.notebook.tabs.length, 1);
assert.equal(stale.activityLog.length, 1);
assert.equal(stale.savedPhrases.length, 1);

// Slim incoming history does not erase rich fields already on the server.
const slim = mergeSyncPut(base, { history: [{ id: 3000, lang: 'en', level: 'B1', score: 92 }] });
assert.deepEqual(slim.history.find((h) => h.id === 3000).correction, { parts: [1] });

// Deleted goal tombstone wins; newer goal edit wins over older copy.
const deleted = mergeSyncPut(base, { deletedGoals: [{ id: 'g_en', deletedAt: Date.now() }] });
assert.deepEqual(deleted.goals.map((g) => g.id), ['g_de'], 'tombstoned goal does not resurrect');
const edited = mergeSyncPut(base, { goals: [{ id: 'g_de', subject: 'de', level: 'B1', examDate: '2027-06-01', updatedAt: Date.now() }] });
assert.equal(edited.goals.find((g) => g.id === 'g_de').examDate, '2027-06-01');
assert.equal(edited.goals.length, 2);

// Client: flush before logout, honest push, archive on failure, slim history.
const auth = read('js/services/authClient.js');
assert.match(auth, /\(await pushSyncImmediate\(\)\) && verifySyncRoundTrip\(\)/, 'logout flushes and verifies round-trip');
assert.match(auth, /Promise\.race\(\[[\s\S]*?setTimeout\(\(\) => resolve\(false\), 6000\)/, 'logout flush has a timeout');
assert.match(auth, /if \(!synced\) archiveLocalState\(\)/, 'failed flush archives local state');
assert.match(auth, /if \(!res\.ok\) throw new Error\(`sync_\$\{res\.status\}`\)/, 'push checks response');
assert.match(auth, /lc_sync_dirty/, 'dirty flag + retry');
assert.match(auth, /slimHistoryForSync/, 'history slimmed for transport');
assert.match(auth, /archivedLocalState\(owner\)/, 'archive restored on same-owner re-entry');
assert.match(auth, /GoalStore\.afterLoad\(\)/, 'goal context restored after pull');

// Vocab quarantine: spam gloss + known poisoned pair hidden, good card kept.
assert.equal(VocabQuality.isQuarantinedCard({ word: 'anbieten', translation: 'fivestar.example.com/x' }), true);
assert.equal(VocabQuality.isQuarantinedCard({ word: 'Auswirkung', translation: 'Training' }), true);
assert.equal(VocabQuality.isQuarantinedCard({ word: 'Auswirkung', translation: 'consecuencia' }), false);
assert.equal(VocabQuality.isQuarantinedCard({ word: 'appen', translation: 'x' }), true);

// Results copy: session count, not deck total.
const results = read('js/ui/exam/results.js');
assert.match(results, /savedThisSession/, 'session saved count');
assert.doesNotMatch(results, /You saved \$\{deckN\} words from this session/);

// Audio/confirm/transcript safety.
const runner = read('js/ui/exam/examRunner.js');
assert.match(runner, /_listeningInFlight\.size/, 'one clip at a time');
assert.match(runner, /id="trBox_legacy" hidden/, 'legacy transcript locked pre-listen');
const ws = read('js/ui/workspace/workspaceUi.js');
assert.doesNotMatch(ws, /Cancel — Start a new exam \(current progress will be discarded\)/);
assert.match(ws, /nothing is discarded/);

console.log('OK sync persistence regressions');
