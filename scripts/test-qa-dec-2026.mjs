#!/usr/bin/env node
/** Regression tests for the client reports of 17 and 29 December 2026. Offline, no AI. */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8').replace(/\r\n/g, '\n');
const require = createRequire(import.meta.url);

/** Source of one top-level function, up to its closing brace in column 0. */
function fn(file, name) {
  const src = read(file);
  const at = src.search(new RegExp(`^(async )?function ${name}\\(`, 'm'));
  assert.ok(at >= 0, `${name} not found in ${file}`);
  return src.slice(at, src.indexOf('\n}\n', at) + 3);
}
function sandbox(extra, sources) {
  const ctx = vm.createContext({ console, Date, Math, clearTimeout, setTimeout, ...extra });
  ctx.window = ctx;
  sources.forEach((s) => vm.runInContext(s, ctx));
  return ctx;
}

// #77 — leaving the results page must not turn a submitted exam back into "in progress".
{
  const saves = [];
  const exam = { lang: 'de', level: 'B1' };
  const ctx = sandbox(
    {
      S: { examData: exam },
      _examAutosaveTimer: null,
      isOfficialMode: () => true,
      saveCurrentExam: (st) => saves.push(st),
      isLoggedInExamUser: () => true,
      initExamSession() {},
      resolveExamGoalId: () => null,
    },
    [
      fn('js/ui/exam/examRunner.js', 'isExamSubmitted'),
      fn('js/ui/exam/examRunner.js', 'flushExamAutosave'),
      fn('js/bootstrap/state.js', 'autosaveSession'),
    ],
  );
  ctx.flushExamAutosave();
  assert.ok(saves.length > 0, 'an open exam is autosaved');
  saves.length = 0;
  ctx.S._submittedExam = exam;
  ctx.flushExamAutosave();
  ctx.autosaveSession();
  assert.deepEqual(saves, [], 'a submitted exam is not autosaved');
  assert.match(read('js/ui/exam/results.js'), /S\._submittedExam=S\.examData;\n\s*clearActiveSession\(\);/);

  const st = sandbox({ savedExamById: (id) => ({ 1: { status: 'completed', completedAt: 200 }, 2: { status: 'in_progress' } })[id] }, [
    fn('js/bootstrap/state.js', 'isSessionOfSubmittedExam'),
  ]);
  assert.equal(st.isSessionOfSubmittedExam({ examSavedId: 1, updatedAt: 100 }), true);
  assert.equal(st.isSessionOfSubmittedExam({ examSavedId: 1, updatedAt: 300 }), false);
  assert.equal(st.isSessionOfSubmittedExam({ examSavedId: 2, updatedAt: 100 }), false);
  console.log('OK   #77 submitted exams stay submitted');
}

// #78 — options never move in an exam that already has a saved copy.
{
  const PP = require(path.join(ROOT, 'js/engine/prompts/partPostprocess.js'));
  const ctx = sandbox(
    { PartPostprocess: PP, isLesenAdsMatchingPart: () => false, normalizeQuestionTypeField() {}, lcDebug: console },
    [
      fn('js/ui/exam/examGeneration.js', 'getPartPostprocess'),
      fn('js/ui/exam/examGeneration.js', 'balanceQuestionList'),
      fn('js/ui/exam/examGeneration.js', 'applyPersonalExamPostprocess'),
    ],
  );
  const exam = () => ({
    lesenParts: [{ questions: Array.from({ length: 12 }, (_, i) => ({
      id: `q${i}`, type: 'multiple_choice', correct: 'A',
      options: ['A', 'B', 'C'].map((key) => ({ key, text: `${key}${i}` })),
    })) }],
  });
  const fresh = exam();
  ctx.applyPersonalExamPostprocess(fresh);
  assert.ok(fresh.lesenParts[0].questions.some((q) => q.correct !== 'A'), 'a new exam is balanced');
  const saved = { ...exam(), _savedId: 5 };
  ctx.applyPersonalExamPostprocess(saved);
  assert.deepEqual(saved.lesenParts, exam().lesenParts, 'a saved exam is untouched');
  console.log('OK   #78 saved answers keep their options');
}

// #79 — the speaking quick module asks for speaking, and every prepared exam has it.
{
  assert.match(read('js/ui/workspace/workspaceUi.js'), /'speaking'\)">\$\{esc\(qLbl\.speaking\)\}/);
  assert.match(read('js/ui/exam/examGeneration.js'), /speaking:\['sprechen'\]/);
  const dir = path.join(ROOT, 'library/published-exams/de/B1');
  for (const f of fs.readdirSync(dir).filter((x) => /^official-/.test(x))) {
    const parts = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).parts;
    assert.ok(parts.some((p) => (p.snapshot?.module || p.module) === 'sprechen'), `${f} has no Sprechen`);
  }
  console.log('OK   #79 Sprechvorbereitung opens Sprechen');
}

// #81/#82 — one attempt is one entry, and syncing twice changes nothing.
{
  const ctx = sandbox({ ActivityTrack: { mergeActivity: (a) => a || [], mergeStudyTime: (a) => a } }, [read('js/services/syncMerge.js')]);
  const id = 1765720000000;
  const local = [{ id, date: '14/12/2026', lang: 'en', level: 'B1', topic: 'home', score: 48 }];
  const server = [
    { id: id - 5000, date: '2026-12-14T12:00:00Z', lang: 'en', level: 'B1', topic: 'work', score: 70 },
    { id, date: '14/12/2026', lang: 'en', level: 'B1', topic: 'home', score: 100 },
  ];
  const once = ctx.mergeSyncPayload({ history: local }, { history: server }).history;
  assert.deepEqual([...once].map((h) => h.score), [48, 70], 'recalculated score wins, newest first');
  const twice = ctx.mergeSyncPayload({ history: once }, { history: server }).history;
  assert.deepEqual([...twice].map((h) => h.score), [48, 70]);
  console.log('OK   #81/#82 no duplicated attempts after a sync');
}

// Speaking — a fixed id per field blocked retries after a refund.
assert.doesNotMatch(read('js/bootstrap/featureSpeaking.js'), /requestId: `speak-\$\{p\.fieldId/);
console.log('OK   speaking uses one billing id per submission');
