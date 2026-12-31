#!/usr/bin/env node
/**
 * Offline B1 vocabulary quality gate (Goethe DE + Cambridge EN).
 * Executes production code only: VocabQuality resolver/validator,
 * SeparableResolve, VerbConjugation, ArticleLexicon, ManualVocab,
 * flashcards save (vm), freeTranslate structured lookup with mocked model,
 * and the vocab-cache handler. No network, no provider spend.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VQ = require(path.join(ROOT, 'js/engine/vocabQuality.js'));
globalThis.VocabQuality = VQ;
globalThis.Lemmatizer = require(path.join(ROOT, 'js/engine/validation/lemmatizer.js'));
const SeparableResolve = require(path.join(ROOT, 'js/engine/separableResolve.js'));
globalThis.SeparableResolve = SeparableResolve;
const VerbConjugation = require(path.join(ROOT, 'js/data/verbConjugation.js'));
const ArticleLexicon = require(path.join(ROOT, 'js/data/articleLexicon.js'));
const ManualVocab = require(path.join(ROOT, 'js/data/manualVocab.js'));
const { lookupVocabStructured } = require(path.join(ROOT, 'netlify/functions/lib/freeTranslate.js'));
const vocabCache = require(path.join(ROOT, 'netlify/functions/vocab-cache.js'));

const corpus = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/fixtures/vocab-quality-b1-corpus.json'), 'utf8'));
const cases = corpus.cases;
const deCases = cases.filter((c) => c.lang === 'de');
const enCases = cases.filter((c) => c.lang === 'en');
assert.ok(deCases.length >= 70, `DE corpus >=70 (got ${deCases.length})`);
assert.ok(enCases.length >= 50, `EN corpus >=50 (got ${enCases.length})`);
console.log(`corpus: ${cases.length} cases (DE ${deCases.length}, EN ${enCases.length})`);

let saveableCount = 0;
for (const c of cases) {
  const r = VQ.resolveSurface(c.surface, c.context, {
    lang: c.lang, certification: c.certification, level: c.level, pos: c.posHint,
  });
  assert.equal(r.lemma, c.lemma, `${c.id} ${c.surface}: lemma ${r.lemma} != ${c.lemma}`);
  assert.equal(r.pos, c.pos, `${c.id} ${c.surface}: pos ${r.pos} != ${c.pos}`);
  assert.equal(r.saveable, c.saveable, `${c.id} ${c.surface}: saveable ${r.saveable} != ${c.saveable} (${r.reason})`);
  assert.equal(r.certification, c.certification, `${c.id} certification`);
  if (c.article) assert.equal(r.article, c.article, `${c.id} article`);
  if (c.plural) assert.equal(r.pluralForm, c.plural, `${c.id} plural`);
  if (c.pluralOnly) assert.equal(r.pluralOnly, true, `${c.id} pluralOnly`);
  if (c.noPlural) assert.equal(r.noPlural, true, `${c.id} noPlural`);
  if (c.countability) assert.equal(r.countability, c.countability, `${c.id} countability`);
  if (c.separability) assert.equal(r.separability, c.separability, `${c.id} separability`);
  if (c.comparative) assert.equal(r.comparative, c.comparative, `${c.id} comparative`);
  if (c.notComparable) assert.equal(r.notComparable, true, `${c.id} notComparable`);
  if (c.senseKey) assert.equal(r.senseKey, c.senseKey, `${c.id} senseKey`);
  for (const [k, v] of Object.entries(c.forms || {})) {
    assert.equal(r.forms?.[k], v, `${c.id} forms.${k}: ${r.forms?.[k]} != ${v}`);
  }
  // production save resolver must agree (no false infinitives)
  const viaSave = SeparableResolve.resolveForSave(c.surface, c.context, c.lang);
  assert.equal(viaSave.word, c.lemma, `${c.id} resolveForSave ${viaSave.word} != ${c.lemma}`);
  assert.ok(!['kinden', 'problemen', 'obwohlen', 'großen'].includes(String(viaSave.word).toLowerCase())
    || c.lemma === viaSave.word, `${c.id} invented lemma`);
  if (c.saveable) {
    saveableCount += 1;
    assert.ok(c.translation, `${c.id} fixture translation for simulated save`);
    const v = VQ.validateEntry({
      ...r, lemma: r.lemma, word: r.lemma, surface: c.surface, context: c.context,
      lang: c.lang, certification: c.certification, level: c.level,
      pos: r.pos, senseKey: r.senseKey || c.senseKey || '',
      translation: c.translation, source: 'local', confidence: 1,
    });
    assert.ok(v.ok, `${c.id} validateEntry: ${v.errors.join(',')}`);
  } else {
    const v = VQ.validateEntry({
      ...r, lemma: r.lemma, word: r.lemma, surface: c.surface, context: c.context,
      lang: c.lang, certification: c.certification, level: c.level,
      pos: r.pos, translation: c.translation || 'x', source: 'local', confidence: 1,
    });
    assert.equal(v.ok, false, `${c.id} must not validate for save (${v.errors})`);
  }
}
console.log(`OK corpus resolution + simulated save validation (${saveableCount} saveable)`);

// ── conjugation principal parts (epenthesis, sibilant, ge-, aux, zu) ─────
const conjCases = [
  ['öffnen', 'öffnet', 'öffnete', 'geöffnet', 'haben', 'zu öffnen'],
  ['warten', 'wartet', 'wartete', 'gewartet', 'haben', 'zu warten'],
  ['sitzen', 'sitzt', 'saß', 'gesessen', 'haben', 'zu sitzen'],
  ['heißen', 'heißt', 'hieß', 'geheißen', 'haben', 'zu heißen'],
  ['verstehen', 'versteht', 'verstand', 'verstanden', 'haben', 'zu verstehen'],
  ['erklären', 'erklärt', 'erklärte', 'erklärt', 'haben', 'zu erklären'],
  ['studieren', 'studiert', 'studierte', 'studiert', 'haben', 'zu studieren'],
  ['anrufen', 'ruft an', 'rief an', 'angerufen', 'haben', 'anzurufen'],
  ['aufstehen', 'steht auf', 'stand auf', 'aufgestanden', 'sein', 'aufzustehen'],
  ['fernsehen', 'sieht fern', 'sah fern', 'ferngesehen', 'haben', 'fernzusehen'],
  ['teilnehmen', 'nimmt teil', 'nahm teil', 'teilgenommen', 'haben', 'teilzunehmen'],
  ['stattfinden', 'findet statt', 'fand statt', 'stattgefunden', 'haben', 'stattzufinden'],
  ['vorbeikommen', 'kommt vorbei', 'kam vorbei', 'vorbeigekommen', 'sein', 'vorbeizukommen'],
  ['nachschlagen', 'schlägt nach', 'schlug nach', 'nachgeschlagen', 'haben', 'nachzuschlagen'],
  ['übernehmen', 'übernimmt', 'übernahm', 'übernommen', 'haben', 'zu übernehmen'],
  ['unterschreiben', 'unterschreibt', 'unterschrieb', 'unterschrieben', 'haben', 'zu unterschreiben'],
];
for (const [lemma, p3, praet, part, aux, zu] of conjCases) {
  const pp = VerbConjugation.principalPartsDe(lemma);
  assert.equal(pp.present3, p3, `${lemma} present3`);
  assert.equal(pp.praeteritum3, praet, `${lemma} praeteritum3`);
  assert.equal(pp.participle, part, `${lemma} participle`);
  assert.equal(pp.aux, aux, `${lemma} aux`);
  assert.equal(pp.zuInfinitive, zu, `${lemma} zuInfinitive`);
}
assert.equal(VerbConjugation.getPresent('öffnen', 'de').forms.du, 'öffnest');
assert.equal(VerbConjugation.getPresent('sitzen', 'de').forms.du, 'sitzt');
assert.equal(VerbConjugation.getPresent('heißen', 'de').forms.du, 'heißt');
assert.equal(VerbConjugation.getImperativ('anrufen', 'de').forms.du, 'ruf an!');
assert.equal(VerbConjugation.getImperativ('warten', 'de').forms.ihr, 'wartet');
console.log('OK conjugation principal parts');

// ── article lexicon: plurals are die/plural, never singular gender ───────
ArticleLexicon.loadSync(JSON.parse(fs.readFileSync(path.join(ROOT, 'data/lexicon/de-gender.json'), 'utf8')));
for (const [word, article, plural] of [['Menschen', 'die', true], ['Kinder', 'die', true], ['Probleme', 'die', true], ['Kind', 'das', false], ['Problem', 'das', false]]) {
  const hit = ArticleLexicon.lookupArticle(word, 'de');
  assert.equal(hit.article, article, `${word} article`);
  assert.equal(!!hit.plural, plural, `${word} plural flag`);
  if (plural) assert.equal(hit.gender, 'p', `${word} gender must be p, not f/n`);
}
console.log('OK article lexicon plurals');

// ── POS / function words by language ─────────────────────────────────────
assert.equal(ManualVocab.isFunctionWord('die', 'en'), false);
assert.equal(ManualVocab.isFunctionWord('man', 'en'), false);
assert.equal(ManualVocab.isFunctionWord('die', 'de'), true);
assert.equal(ManualVocab.isFunctionWord('in', 'en'), true);
assert.equal(ManualVocab.inferPos({ word: 'family', type: 'noun', sourceLang: 'en' }, 'en'), 'noun');
assert.equal(ManualVocab.inferPos({ word: 'table', type: 'noun', sourceLang: 'en' }, 'en'), 'noun');
assert.equal(ManualVocab.inferPos({ word: 'give', type: 'verb', sourceLang: 'en' }, 'en'), 'verb');
assert.equal(ManualVocab.inferPos({ word: 'Kinder', sourceLang: 'de' }, 'de'), 'noun');
console.log('OK POS/function-word language awareness');

// ── identity, dedupe, second sense, sync, tombstone, legacy ─────────────
const bankBench = { word: 'Bank', lemma: 'Bank', pos: 'noun', senseKey: 'bank-bench', sourceLang: 'de', sourceLevel: 'B1', savedAt: 100 };
const bankFin = { ...bankBench, senseKey: 'bank-financial', savedAt: 200 };
assert.notEqual(VQ.identityKey(bankBench), VQ.identityKey(bankFin));
assert.equal(VQ.dedupeDecision(bankBench, [bankBench]).duplicate, true);
assert.equal(VQ.dedupeDecision(bankFin, [bankBench]).duplicate, false, 'second sense creates a new card');
const merged = VQ.mergeCards([bankBench], [bankFin], []);
assert.equal(merged.length, 2, 'both senses survive sync merge');
const afterDelete = VQ.mergeCards([bankBench, bankFin], [], [{ key: VQ.tombstoneKey(bankBench), deletedAt: 300 }]);
assert.equal(afterDelete.length, 1);
assert.equal(afterDelete[0].senseKey, 'bank-financial');
const legacy = { word: 'Bank', savedAt: 100 };
assert.ok(VQ.identityKey(legacy).startsWith('legacy|'), 'legacy without language quarantined');
assert.equal(VQ.mergeCards([legacy], [bankBench], []).length, 2, 'legacy never merges with classified');
console.log('OK identity/dedupe/sync/tombstone/legacy');

// ── validator rejects junk / incomplete / incoherent entries ────────────
const badEntries = [
  { lang: 'de', lemma: 'Kinden', pos: 'verb', translation: 'x', source: 'local', forms: {} },
  { lang: 'de', lemma: 'Kind', pos: 'noun', article: 'die', gender: 'f', plural: 'Kinder', translation: 'niño', source: 'ai', confidence: 0.95 },
  { lang: 'de', lemma: 'Quatschding', pos: 'noun', article: 'das', gender: 'n', translation: 'cosa', source: 'ai', confidence: 0.95 },
  { lang: 'de', lemma: 'obwohl', pos: 'verb', translation: 'aunque', source: 'ai', confidence: 0.95, forms: { present3: 'obwohlt', praeteritum3: 'obwohlte', participle: 'gewohlt', aux: 'haben', prefixType: 'none', reflexive: false } },
  { lang: 'en', lemma: 'information', pos: 'noun', plural: 'informations', countability: 'countable', translation: 'información', source: 'ai', confidence: 0.95 },
  { lang: 'en', lemma: 'take', pos: 'verb', translation: 'tomar', source: 'ai', confidence: 0.95, forms: { past: 'taked', participle: 'taked' } },
  { lang: 'en', lemma: 'zip up', pos: 'phrasal verb', translation: 'subir la cremallera', source: 'ai', confidence: 0.95, forms: { past: 'zipped up', participle: 'zipped up' } },
  { lang: 'de', lemma: 'Kind', pos: 'noun', article: 'das', gender: 'n', plural: 'Kinder', translation: 'https://spam.example', source: 'dict' },
  { lang: 'de', lemma: 'Kind', pos: 'noun', article: 'das', gender: 'n', plural: 'Kinder', translation: '', source: 'local' },
];
for (const [i, e] of badEntries.entries()) {
  const v = VQ.validateEntry(e);
  assert.equal(v.ok, false, `bad entry ${i} must reject (${v.errors})`);
}
console.log('OK validator fail-closed on junk/incomplete/incoherent');

// ── mocked AI structured lookup: good / bad / incomplete / no balance ───
const goodDe = JSON.stringify({
  lemma: 'Kind', pos: 'noun', senseKey: 'child', translation: 'niño', confidence: 0.98,
  article: 'das', gender: 'n', plural: 'Kinder', pluralOnly: false, noPlural: false, forms: {},
});
let r = await lookupVocabStructured(
  { surface: 'Kinder', context: 'Die Kinder spielen.', lang: 'de', to: 'es', level: 'B1' },
  { callModel: async (prompt) => { assert.match(prompt, /ONLY one JSON object/); return goodDe; } },
);
assert.ok(r.entry, 'good AI entry accepted');
assert.equal(r.entry.lemma, 'Kind');
assert.equal(r.entry.verified, true);

const badAi = JSON.stringify({
  lemma: 'kinden', pos: 'verb', translation: 'niños', confidence: 0.99,
  forms: { present3: 'kindet', praeteritum3: 'kindete', participle: 'gekindet', aux: 'haben', prefixType: 'none', reflexive: false },
});
r = await lookupVocabStructured(
  { surface: 'Kinder', context: 'Die Kinder spielen.', lang: 'de', to: 'es' },
  { callModel: async () => badAi },
);
assert.equal(r.entry, null, 'AI lemma contradicting local tables rejected');

r = await lookupVocabStructured(
  { surface: 'Quatschding', context: 'Das Quatschding ist groß.', lang: 'de', to: 'es' },
  { callModel: async () => JSON.stringify({ lemma: 'Quatschding', pos: 'noun', translation: 'cosa', confidence: 0.9 }) },
);
assert.equal(r.entry, null, 'incomplete AI entry (no article/plural) rejected');

r = await lookupVocabStructured(
  { surface: 'Haus', context: 'Das Haus ist groß.', lang: 'de', to: 'es' },
  { callModel: async () => { const e = new Error('quota'); e.status = 429; e.daily = true; throw e; } },
);
assert.equal(r.entry, null);
assert.equal(r.reason, 'quota', 'no-balance/quota is generic, no provider leak');

const savedKey = process.env.GEMINI_API_KEY;
const savedGoogle = process.env.GOOGLE_API_KEY;
delete process.env.GEMINI_API_KEY;
delete process.env.GOOGLE_API_KEY;
r = await lookupVocabStructured({ surface: 'Haus', context: 'Das Haus ist groß.', lang: 'de', to: 'es' });
assert.equal(r.entry, null, 'no key/balance: no entry, no spend');
assert.ok(['unavailable', 'quota'].includes(r.reason) || r.reason, `generic reason ${r.reason}`);
if (savedKey) process.env.GEMINI_API_KEY = savedKey;
if (savedGoogle) process.env.GOOGLE_API_KEY = savedGoogle;
console.log('OK mocked AI lookup good/bad/incomplete/no-balance');

// ── vocab-cache handler: anon cache/local, AI auth gate, PUT disabled ───
const ev = (qs, headers = {}) => ({ httpMethod: 'GET', headers, queryStringParameters: qs });
let res = await vocabCache.handler(ev({ action: 'lookup', from: 'de', to: 'es', text: 'Kinder', context: 'Die Kinder spielen.' }));
assert.ok(['login_required_for_lookup','not_in_beta_dictionary'].includes(JSON.parse(res.body).reason), 'anonymous AI miss blocked');
res = await vocabCache.handler(ev({ action: 'lookup', from: 'xx', to: 'yy', text: 'hola' }));
assert.equal(res.statusCode, 400, 'language pair allowlist');
res = await vocabCache.handler(ev({ action: 'lookup', from: 'de', to: 'es', text: 'x'.repeat(200) }));
assert.equal(res.statusCode, 400, 'vocab length limit');
res = await vocabCache.handler(ev({ action: 'gender', from: 'de', text: 'Kinder' }));
let body = JSON.parse(res.body);
assert.equal(body.found, true, 'local gender served without key/auth');
assert.equal(body.article, 'die');
assert.equal(body.gender, 'p');
res = await vocabCache.handler(ev({ action: 'lemma', from: 'de', text: 'ruft', context: 'Er ruft mich morgen an.' }));
assert.equal(JSON.parse(res.body).lemma, 'anrufen', 'local lemma served without key/auth');
res = await vocabCache.handler({ httpMethod: 'PUT', headers: {}, body: '{}' });
assert.equal(res.statusCode, 403, 'shared PUT disabled');
assert.notEqual(vocabCache._test.cacheKey('de', 'es', 'Bank', 'Ich sitze auf der Bank im Park.'),
  vocabCache._test.cacheKey('de', 'es', 'Bank', 'Ich hebe Geld bei der Bank ab.'), 'cache key includes context');
assert.equal(vocabCache._test.servableCache({ translation: 'spam', source: 'dict' }), null, 'MyMemory/dict cache never served');
console.log('OK vocab-cache handler gates');

// ── flashcards save (production file in vm): fail-closed + second sense ─
{
  const code = fs.readFileSync(path.join(ROOT, 'js/ui/vocabulary/flashcards.js'), 'utf8');
  const ctx = {
    console, VocabQuality: VQ, ManualVocab, VerbConjugation,
    S: { flashcards: [], vocabCache: {}, subject: 'de', level: 'B1', vocabLang: 'es', examSavedWords: [], deletedFlashcards: [] },
    LANGS: [{ code: 'es' }, { code: 'en' }],
    document: { getElementById: () => null },
    localStorage: { setItem() {}, getItem: () => null },
    window: {},
    normWordType: (t) => VQ.normPos(t) === 'phrasal verb' ? 'verb' : VQ.normPos(t),
    translationLang: () => 'es', resolveActiveVocabUiLang: () => 'es',
    fcSourceLevel: (f) => String(f.sourceLevel || '').toUpperCase(),
    isWordSaved: () => false, markVocabSaved: () => {}, saveFC: () => {},
    getProfileFlashcards: () => ctx.S.flashcards, getActiveGoal: () => null,
    isJunkVocabTranslation: (t) => VQ.isJunkText(t),
  };
  ctx.window = ctx;
  vm.runInNewContext(code, ctx);
  // empty/unverified card must not persist
  assert.equal(ctx.saveToFCData({ word: 'Kinder', surface: 'Kinder', context: 'Die Kinder spielen.' }), false);
  assert.equal(ctx.S.flashcards.length, 0, 'no empty card saved');
  // verified card with translation saves with forms/article/plural/cert
  assert.equal(ctx.saveToFCData({
    word: 'Kind', surface: 'Kinder', context: 'Die Kinder spielen.',
    translation_es: 'niño', source: 'local',
  }), true);
  assert.equal(ctx.S.flashcards.length, 1);
  const fc = ctx.S.flashcards[0];
  assert.equal(fc.word, 'Kind');
  assert.equal(fc.article, 'das');
  assert.equal(fc.pluralForm, 'Kinder');
  assert.equal(fc.certification, 'goethe');
  assert.equal(fc.surface, 'Kinder');
  // duplicate identity does not create a second card
  assert.equal(ctx.saveToFCData({
    word: 'Kind', surface: 'Kinder', context: 'Die Kinder spielen.',
    translation_es: 'niño', source: 'local',
  }), false);
  assert.equal(ctx.S.flashcards.length, 1);
  // second sense of Bank creates a second card
  assert.equal(ctx.saveToFCData({
    word: 'Bank', surface: 'Bank', context: 'Ich sitze auf der Bank im Park.',
    translation_es: 'banco (asiento)', source: 'local', senseKey: 'bank-bench',
  }), true);
  assert.equal(ctx.saveToFCData({
    word: 'Bank', surface: 'Bank', context: 'Ich hebe Geld bei der Bank ab.',
    translation_es: 'banco', source: 'local', senseKey: 'bank-financial',
  }), true);
  assert.equal(ctx.S.flashcards.filter((f) => f.word === 'Bank').length, 2, 'second sense = second card');
  // function word never saves
  assert.equal(ctx.saveToFCData({ word: 'obwohl', surface: 'obwohl', context: 'Obwohl es regnet.', translation_es: 'aunque', source: 'local' }), false);
}
console.log('OK flashcards save fail-closed + second sense');

// ── UI source guards: no config leak, apostrophe-safe save handler ───────
const tooltipSrc = fs.readFileSync(path.join(ROOT, 'js/ui/vocabulary/tooltip.js'), 'utf8');
assert.ok(!/GEMINI_API_KEY|\.env|Netlify|gemini-2/.test(tooltipSrc), 'tooltip must not leak provider/config');
assert.ok(!/onclick="[^"]*saveToFC\('\$\{/.test(tooltipSrc), 'save handler must not inline JSON in onclick');
assert.match(tooltipSrc, /saveToFCData\(window\._vtSaveData\)/);
assert.match(tooltipSrc, /vocabFormsLine/, 'tooltip shows article/plural/principal parts');
const freeSrc = fs.readFileSync(path.join(ROOT, 'netlify/functions/lib/freeTranslate.js'), 'utf8');
assert.ok(!/generateContent\?key=/.test(freeSrc), 'provider key must not be in URL query');
assert.match(freeSrc, /x-goog-api-key/);
console.log('OK UI/server source guards');

console.log('\nAll vocab-quality B1 tests passed.\n');
