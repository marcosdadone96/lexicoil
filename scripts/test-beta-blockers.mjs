#!/usr/bin/env node
/**
 * Blockers confirmed in the pre-launch review of 31 dic 2026: words that could not be saved, a
 * deck that came back after "Clear All", counters doubled by the sync, a pass with one skill,
 * wrong writing feedback, and routes that accepted invite codes without a limit.
 * Offline. Run: node scripts/test-beta-blockers.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

process.env.LC_AI_MODE = 'off';
Object.assign(process.env, {
  AUTH_JWT_SECRET: 'test-secret-for-beta-blockers-only-0123456789',
  BETA_NO_AI: '1', BETA_INVITE_CODE: 'Test-Code',
});
const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('  ok', name); };

const V = require('../js/engine/vocabQuality.js');
const D = require('../js/engine/betaDictionary.js');
const MG = require('../js/ui/exam/moduleGrading.js');
const T = require('../js/engine/offlineTutor.js');
const dict = (pair) => JSON.parse(read(`data/dictionary/${pair}.json`));

await test('at least 95% of the dictionary can be saved (it was 10%)', () => {
  const functionPos = new Set(['preposition', 'conjunction', 'numeral', 'interjection']);
  for (const pair of ['de-es', 'de-en', 'en-es']) {
    const lang = pair.slice(0, 2);
    let ok = 0; let total = 0;
    for (const e of Object.values(dict(pair).entries)) {
      const hit = D.find({ entries: { x: e }, index: { [e[2]]: ['x'], [e[2].toLowerCase()]: ['x'] } }, lang, e[2], '');
      if (!hit || functionPos.has(e[0])) continue;
      const v = V.validateEntry({ ...hit, lang, word: hit.lemma });
      if (v.errors.some((x) => x.startsWith('function_word'))) continue;
      total++; if (v.ok) ok++;
    }
    assert.ok(ok / total >= 0.95, `${pair}: ${ok}/${total}`);
  }
});

await test('dictionary articles never contradict the local lexicon, and are never guessed', () => {
  for (const pair of ['de-es', 'de-en']) {
    for (const [pos, , lemma, noun] of Object.values(dict(pair).entries)) {
      if (pos !== 'noun' || !noun) continue;
      assert.ok(['der', 'die', 'das'].includes(noun[0]), lemma);
      const known = V.DE_NOUNS.get(lemma.toLowerCase());
      if (known && !/^(Erwachsene|Geschwister)/.test(lemma)) assert.equal(noun[0], known.article, lemma);
    }
  }
  const nummer = D.find(dict('de-es'), 'de', 'Nummer', '');
  assert.equal(nummer.article, 'die');
  const base = { lang: 'de', word: 'Xylbock', lemma: 'Xylbock', pos: 'noun', translation: 'algo', source: 'wikdict' };
  assert.ok(V.validateEntry(base).errors.includes('de_noun_missing_article'));
  const card = V.validateEntry({ ...base, article: 'der' });
  assert.ok(card.ok && card.entry.formsIncomplete);
  assert.equal(V.validateEntry({ ...base, article: 'der', source: 'ai' }).ok, false, 'other sources keep the full check');
});

await test('the popup, its button and the card agree on the word', () => {
  const click = (pair, w, context) => {
    const lang = pair.slice(0, 2);
    const r = V.resolveSurface(w, context, { lang, level: 'B1' });
    return D.find(dict(pair), lang, w, context, r.verified ? r : null);
  };
  assert.equal(click('en-es', 'turn', 'Please turn it on.'), null, 'not the meaning of the plain verb');
  assert.equal(click('en-es', 'lives', 'She lives in Leeds.').lemma, 'live');
  assert.ok(click('de-es', 'See', 'Am Strand war die See ruhig.')?.otherWord);
  assert.ok(!click('de-es', 'See', 'Wir schwimmen im See am Ufer.')?.otherWord);
  // Nouns the local analyser does not list used to show the button and then refuse the save.
  const src = read('js/ui/vocabulary/flashcards.js');
  assert.match(src, /fromDictionary=data\.source==='wikdict'&&!resolved\?\.verified/);
  assert.match(src, /if\(data\.otherWord\)return false;/);
  assert.match(read('js/ui/vocabulary/tooltip.js'), /if\(data\.otherWord\)return false;/);
});

const slice = (src, from, to) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from)));

await test('Clear All survives a sync with the copy on the server', () => {
  const cards = ['Haus', 'Tag'].map((w) => ({ id: w, word: w, lemma: w, pos: 'noun', sourceLang: 'de', certification: 'goethe', sourceLevel: 'B1', savedAt: Date.now() - 1000 }));
  const ctx = {
    VocabQuality: V, S: { flashcards: [...cards], deletedFlashcards: [], fcSelected: new Set() },
    confirm: () => true, saveFC() {}, renderFC() {}, localStorage: { setItem() {} },
  };
  vm.runInNewContext(`${slice(read('js/ui/vocabulary/flashcards.js'), 'function clearFC(){', '\n}\n')}\n}\nclearFC();`, ctx);
  assert.equal(ctx.S.flashcards.length, 0);
  assert.equal(V.mergeCards(ctx.S.flashcards, cards, ctx.S.deletedFlashcards).length, 0);
  const again = { ...cards[0], savedAt: Date.now() + 1000 };
  assert.equal(V.mergeCards([again], cards, ctx.S.deletedFlashcards).length, 1, 'saving it again later works');
});

await test('syncing the same profile does not grow the saved-word counters; old inflated ones shrink', () => {
  const ctx = { console, localStorage: { getItem: () => null, setItem() {} } };
  ctx.window = ctx;
  vm.runInNewContext(`${read('js/library/AnalyticsStore.js')};globalThis.A=AnalyticsStore;`, ctx);
  let p = { profiles: { x: { vocabularyGaps: { gelegen: 1 }, examsTaken: 3, lastUpdated: 1 } } };
  for (let i = 0; i < 9; i++) p = ctx.A.mergeProfiles(p, p);
  assert.equal(p.profiles.x.vocabularyGaps.gelegen, 1);
  const fixed = ctx.A.replaceSnapshot({ profiles: { x: { vocabularyGaps: { gelegen: 484 }, examsTaken: 3 } } });
  assert.equal(fixed.profiles.x.vocabularyGaps.gelegen, 3);
});

await test('one skill is not a pass of the whole exam', () => {
  const bp = JSON.parse(read('library/blueprints/cambridge_B1.json'));
  const good = { evaluated: true, scorePct: 100, passed: true };
  const reading = MG.summarizeExam({ lesen: good }, { gradingScope: 'cambridge-scale', blueprint: bp });
  assert.equal(reading.globalPassed, false);
  assert.equal(reading.totalModules, 4);
  // results.js completes the modules left blank before asking for the verdict.
  const fill = slice(read('js/ui/exam/results.js'), '  if(MG&&d.goetheFormat){\n    [[', '  const summary=MG?');
  const ctx = { MG, isDE: true, moduleResults: { schreiben: good }, d: { goetheFormat: true, lesenParts: [1], horenParts: [1], schreibenParts: [1], sprechenParts: [1] } };
  vm.runInNewContext(fill, ctx);
  const s = MG.summarizeExam(ctx.moduleResults, { modular: true, gradingScope: 'modular' });
  assert.deepEqual([s.globalPassed, s.modulesPassed, s.totalModules], [false, 1, 4]);
});

await test('formal letters are recognised; a list of words is not a text', () => {
  const w = (userText, lang, task, minWords = 30) => T.evaluateWriting({ userText, task, minWords, teil: 3 }, { lang });
  const de = w('Sehr geehrter Herr Müller,\n\nleider kann ich am Montag nicht kommen, weil ich arbeiten muss. Können wir uns am Dienstag treffen? Vielen Dank für Ihre Antwort und Ihr Verständnis, ich freue mich auf das Gespräch.\n\nMit freundlichen Grüßen\nAnna Schmidt', 'de', 'Schreiben Sie eine E-Mail an Herrn Müller');
  assert.doesNotMatch(de.summary, /Anrede fehlt|Gruß am Ende fehlt/);
  for (const end of ['Kind regards.', 'Yours sincerely,\nAnna', 'Best wishes!\nAnna']) {
    assert.doesNotMatch(w(`Dear Sam,\nthank you for your email. I will come to the party because it sounds fun.\n${end}`, 'en', 'Write an email to Sam').summary, /closing is missing/, end);
  }
  assert.match(w('Ich komme am Montag nicht, weil ich arbeiten muss.', 'de', 'Schreiben Sie eine E-Mail').summary, /Anrede fehlt.*Gruß am Ende fehlt/);
  const list = 'weil deshalb außerdem trotzdem Prüfungen Wohnungen Computer Tisch Fahrrad Entschuldigung Gesundheit Universität Sonnenblume laufen grün schnell '.repeat(6);
  assert.ok(w(`Liebe Anna, ${list} Viele Grüße`, 'de', 'Schreiben Sie eine E-Mail über Gesundheit', 80).totalScore < 40);
  assert.ok(T.evaluateSpeaking({ teil: 2, transcript: list, situation: 'Gesundheit' }, { lang: 'de' }).totalScore < 40);
});

await test('practice mode: the transcript waits for the first listen', () => {
  const src = read('js/ui/exam/examRunner.js');
  const part = { teil: 2, plays: 2, transcript: 'Guten Tag', questions: [] };
  const ctx = {
    S: {}, esc: String, wrapW: String, stashPassageMeta() {}, passageToolbarHtml: () => '', adminPassageReviewHtml: () => '',
    ui: { lang: 'de', hearIntro: () => '', play: 'Play' }, part,
  };
  const html = (isPrac) => vm.runInNewContext(`${slice(src, 'function renderGoetheHorenPart(', '\n}\n')}\n}\nrenderGoetheHorenPart(part,0,${isPrac},ui)`, ctx);
  assert.match(html(true), /id="trBox_0" hidden/);
  ctx.S.listenPlays_0 = 1;
  assert.doesNotMatch(html(true), /id="trBox_0" hidden/);
  assert.match(html(true), /id="trLock_0"[^>]* hidden/);
  assert.doesNotMatch(html(false), /trBox_/, 'exam mode: never');
});

await test('Hören 4 names the speakers in every published exam', () => {
  const dir = new URL('../library/published-exams/de/B1/', import.meta.url);
  for (const f of fs.readdirSync(dir).filter((x) => /^official/.test(x))) {
    assert.doesNotMatch(fs.readFileSync(new URL(f, dir), 'utf8'), /"([a-d])\) \1"/, f);
  }
});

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
const call = async (fn, body) => {
  const r = await require(`../netlify/functions/${fn}.js`).handler({
    httpMethod: 'POST', headers: { origin: 'https://lexicoil.com', 'x-nf-client-connection-ip': '203.0.113.9' }, body: JSON.stringify(body),
  });
  return { status: r.statusCode, ...JSON.parse(r.body || '{}') };
};

await test('guessing invite codes through register is limited too', async () => {
  const reg = (inviteCode) => call('auth-register', { name: 'A', email: 'a@example.com', password: 'secret1', inviteCode });
  for (let i = 0; i < 10; i++) assert.equal((await reg('bad')).error, 'beta_invite_required');
  const r = await reg('Test-Code');
  assert.deepEqual([r.status, r.error], [429, 'too_many_attempts']);
  assert.equal((await call('auth-invite-check', { inviteCode: 'Test-Code' })).status, 429, 'one counter for every route');
});

await test('beta: nobody can publish exams to the shared pool; 10 mocks a month', async () => {
  assert.deepEqual(await call('exam-pool', { lang: 'de', level: 'B1', exam: {} }), { status: 403, error: 'beta_no_ai' });
  const { maxForPlan } = require('../netlify/functions/lib/quotaLib.js');
  assert.equal(maxForPlan('free'), 10);
  assert.match(read('js/bootstrap/state.js'), /!LcAiMode\.AI_LIVE\?10:5/);
});

console.log(`test-beta-blockers: ${n} ok`);
