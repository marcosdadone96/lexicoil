#!/usr/bin/env node
/** Offline regression tests for the vocabulary area (segunda prueba beta). */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const V = require(path.join(ROOT, 'js/engine/vocabQuality.js'));
const BetaDictionary = require(path.join(ROOT, 'js/engine/betaDictionary.js'));

const now = Date.now();
const card = (over = {}) => ({
  id: 'fc_1', word: 'Baum', lemma: 'Baum', pos: 'noun', type: 'noun',
  sourceLang: 'de', sourceLevel: 'B1', article: 'der', pluralForm: 'Bäume',
  translations: { en: 'tree' }, savedAt: now - 10000, updatedAt: now - 10000,
  ...over,
});

// ── Sync timestamps: nextReview is not a modification time ────────────────
{
  const reviewed = card({ nextReview: now + 30 * 86400000 });
  const tomb = [{ key: V.tombstoneKey(reviewed), deletedAt: now - 1000 }];
  assert.equal(V.isTombstoned(reviewed, tomb), true,
    'a future nextReview must not resurrect a deleted card');
  assert.equal(V.mergeCards([reviewed], [], tomb).length, 0);
  console.log('OK  tombstone beats future nextReview (Clear All does not resurrect)');
}

// ── Undo / re-add: a card newer than its tombstone lives ──────────────────
{
  const deletedAt = now - 1000;
  const restored = card({ updatedAt: deletedAt + 1 });
  const tomb = [{ key: V.tombstoneKey(restored), deletedAt }];
  assert.equal(V.mergeCards([restored], [], tomb).length, 1);
  console.log('OK  undo/re-add newer than tombstone survives sync');
}

// ── Future updatedAt/deletedAt are clamped, never win forever ─────────────
{
  const future = now + 365 * 86400000;
  assert.ok(V.safeTimestamp(future) <= Date.now() + 5 * 60 * 1000);
  assert.equal(V.safeTimestamp('junk'), 0);
  assert.equal(V.safeTimestamp(-5), 0);
  const poisoned = card({ updatedAt: future });
  const tomb = [{ key: V.tombstoneKey(poisoned), deletedAt: now + 60000 }];
  assert.equal(V.isTombstoned(poisoned, tomb), true,
    'clamped future updatedAt still loses to a later deletion');
  const freshEdit = card({ updatedAt: now, translations: { en: 'tree (edited)' } });
  const merged = V.mergeCards([freshEdit], [card({ updatedAt: future })], []);
  assert.equal(merged.length, 1);
  console.log('OK  future updatedAt/deletedAt clamped to a safe window');
}

// ── Legacy false/URL cards: hidden from counts, data not rewritten ───────
{
  const good = card();
  const urlGloss = card({
    id: 'fc_url', word: 'Haus', lemma: 'Haus',
    translations: { en: 'https://mymemory.example/house' },
  });
  const urlWord = card({ id: 'fc_url2', word: 'https://spam.example', lemma: 'https://spam.example' });
  const dupOld = card({ id: 'fc_dup_old', updatedAt: now - 50000 });
  const noPosTwin = card({ id: 'fc_nopos', pos: '', type: '' });
  const deck = [good, urlGloss, urlWord, dupOld, noPosTwin];
  const snapshot = JSON.stringify(deck);
  const view = V.displayableCards(deck);
  assert.deepEqual(view.map((f) => f.id), ['fc_1'],
    'URL-gloss, URL-word, duplicate and no-POS twin collapse to one counted card');
  assert.equal(JSON.stringify(deck), snapshot, 'stored data must not be rewritten');
  assert.equal(V.isQuarantinedCard(urlGloss), true);
  assert.equal(V.isQuarantinedCard(good), false);
  // A quarantined copy must not block saving the word properly.
  const dup = V.dedupeDecision(
    { word: 'Haus', lemma: 'Haus', pos: 'noun', sourceLang: 'de', sourceLevel: 'B1' },
    [urlGloss],
  );
  assert.equal(dup.duplicate, false);
  console.log('OK  legacy URL/false cards quarantined from view+counts, data intact');
}

// ── container / liquid glosses ─────────────────────────────────────────────
{
  const dict = (pair) => JSON.parse(read(`data/dictionary/${pair}.json`));
  const beh = BetaDictionary.find(dict('de-es'), 'de', 'Behälter', 'Der Behälter ist voll.', null);
  assert.equal(beh.translation, 'recipiente, contenedor');
  assert.ok(!/container/.test(beh.translation), 'Spanish gloss must not carry the English word');
  const cont = BetaDictionary.find(dict('de-es'), 'de', 'Container', 'Der Container ist voll.', null);
  assert.equal(cont.translation, 'contenedor');
  const flu = BetaDictionary.find(dict('de-es'), 'de', 'Flüssigkeit', 'Die Flüssigkeit ist klar.', null);
  assert.equal(flu.translation, 'líquido');
  assert.equal(flu.article, 'die');
  const fluPl = BetaDictionary.find(dict('de-en'), 'de', 'Flüssigkeiten', 'Die Flüssigkeiten sind klar.', null);
  assert.equal(fluPl.translation, 'liquid');
  const liqAdj = BetaDictionary.find(dict('en-es'), 'en', 'liquid', 'Use a liquid soap.', null);
  assert.equal(liqAdj.pos, 'adjective', '"a liquid soap" is an adjective');
  const liqNoun = BetaDictionary.find(dict('en-es'), 'en', 'liquid', 'Pour the liquid into a glass.', null);
  assert.equal(liqNoun.pos, 'noun', '"the liquid into" is a noun');
  const overrides = JSON.parse(read('data/dictionary/overrides.json'));
  assert.equal(overrides.de['Behälter|noun'].es, 'recipiente, contenedor');
  assert.equal(overrides.de['Flüssigkeit|noun'].en, 'liquid');
  console.log('OK  container/liquid/Behälter/Flüssigkeit glosses + POS in context');
}

// ── Popup: fade/ghost/off-screen/route/exam-mode (source contract) ───────
{
  const tooltip = read('js/ui/vocabulary/tooltip.js');
  const css = read('assets/css/app.css');
  assert.match(tooltip, /function closeVocabPopup\(\)/);
  assert.match(tooltip, /addEventListener\('hashchange',closeVocabPopup\)/);
  assert.match(tooltip, /addEventListener\('popstate',closeVocabPopup\)/);
  assert.match(tooltip, /addEventListener\('scroll'/);
  assert.match(tooltip, /e\.key==='Escape'/);
  assert.match(tooltip, /isOfficialMode\(\)\)\{if\(TT\?\.classList\.contains\('show'\)\)closeVocabPopup\(\)/);
  assert.match(tooltip, /TT\.innerHTML=''/, 'closed popup leaves no ghost content');
  assert.match(tooltip, /aria-hidden','true'/);
  assert.match(tooltip, /TT\.offsetHeight/, 'position measured, not assumed 290x230');
  assert.match(css, /\.vocab-tooltip\{[^}]*visibility:hidden/);
  assert.match(css, /\.vocab-tooltip\.show\{[^}]*visibility:visible/);
  assert.match(css, /width:min\(290px,calc\(100vw - 16px\)\)/);
  assert.match(css, /max-height:calc\(100dvh - 16px\)/);
  console.log('OK  popup closes on route/scroll/Escape/official mode, no ghost, on-screen');
}

// ── Clear All: visible, own confirm, scoped, tombstones, undo ────────────
{
  const fc = read('js/ui/vocabulary/flashcards.js');
  const hub = read('js/ui/workspace/vocabHub.js');
  assert.match(hub, /onclick="clearFC\(\)">Clear all \(/);
  assert.match(fc, /cb\.textContent='Clear all \('/);
  assert.match(fc, /function confirmClearFC\(/);
  assert.match(fc, /role="alertdialog"/);
  assert.doesNotMatch(fc.slice(fc.indexOf('async function clearFC')), /confirm\(/);
  assert.match(fc, /function undoClearFC\(\)/);
  assert.match(fc, /updatedAt:restoredAt/);
  assert.match(fc, /fcMatchesGoal\(fc,goal\)/, 'Clear All is scoped to the visible goal deck');
  assert.match(fc, /S\.deletedFlashcards=\[\.\.\.gone/);
  console.log('OK  Clear All visible in hub+deck, own confirm, tombstones, undo');
}

// ── Counts agree: every deck view goes through displayableCards ──────────
{
  assert.match(read('js/data/goalStore.js'), /VocabQuality\.displayableCards\(deck\)/);
  assert.match(read('js/ui/workspace/vocabHub.js'), /displayableCards\(raw\)/);
  assert.match(read('js/bootstrap/theme.js'), /displayableCards\(raw\)/);
  console.log('OK  badge/hub/deck counts share one displayable deck');
}

// ── Sync merge (client + server) cannot resurrect or be poisoned ─────────
{
  const merge = read('js/services/syncMerge.js');
  assert.match(merge, /VocabQuality\.mergeCards\(local, server, tombstones\)/);
  assert.doesNotMatch(merge, /nextReview/);
  const server = read('netlify/functions/user-sync.js');
  assert.match(server, /function safeTs\(value\)/);
  assert.match(server, /VocabQuality\.mergeCards\(base\.flashcards, inc\.flashcards, deletedFlashcards\)/);
  assert.match(server, /mergeTombstones\(base\.deletedFlashcards, inc\.deletedFlashcards\)/);
  assert.doesNotMatch(server, /savedAt \|\| fc\.nextReview/);
  assert.match(server, /!isFcTombstoned\(f, fcTombstones\)/);
  console.log('OK  client+server sync clamp timestamps and union tombstones');
}

console.log('\nAll vocab segunda-prueba tests passed.');
