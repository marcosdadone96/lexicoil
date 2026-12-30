#!/usr/bin/env node
/**
 * Beta without AI: no provider can be contacted while the switch is off, and the fixed-rule
 * tutor corrects real mistakes without inventing them in correct texts.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
delete process.env.LC_AI_MODE;
const mode = require('../js/config/aiMode.js');
const T = require('../js/engine/offlineTutor.js');
let n = 0;
const test = async (name, fn) => { await fn(); n++; console.log('  ok', name); };

await test('server override wins; the barrier throws only when off', () => {
  process.env.LC_AI_MODE = 'on'; assert.equal(mode.aiLive(), true); mode.assertAiLive('x');
  process.env.LC_AI_MODE = 'off'; assert.equal(mode.aiLive(), false);
  assert.throws(() => mode.assertAiLive('x'), { code: 'beta_no_ai' });
});

await test('every server file that knows a provider host has the barrier', () => {
  const HOST = /api\.anthropic\.com|generativelanguage\.googleapis\.com|api\.elevenlabs\.io|api\.mymemory\.translated\.net|api\.openai\.com/;
  const walk = (d) => fs.readdirSync(path.join(ROOT, d), { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(`${d}/${e.name}`) : [`${d}/${e.name}`]);
  const files = walk('netlify/functions').filter((f) => /\.m?js$/.test(f) && HOST.test(read(f)) && /\bfetch\w*\(/.test(read(f)));
  assert.ok(files.length >= 5, 'provider files not found');
  const open = files.filter((f) => !/assertAiLive\('/.test(read(f)));
  assert.deepEqual(open, [], 'provider calls without barrier');
});

await test('paid requests are answered before any fetch or credit reservation', async () => {
  process.env.LC_AI_MODE = 'off';
  let calls = 0;
  const real = globalThis.fetch;
  globalThis.fetch = async () => { calls++; throw new Error('network'); };
  const { handler } = require('../netlify/functions/claude-chat.js');
  for (const body of [{ correctWriting: true }, { generateVocabQuiz: true }, { startGeneration: true }, { prompt: 'x' }, { spellCheckWord: true, word: 'x' }]) {
    const r = await handler({ httpMethod: 'POST', headers: {}, body: JSON.stringify(body) });
    const d = JSON.parse(r.body);
    assert.equal(d.error, 'beta_no_ai', JSON.stringify(body));
    assert.equal(d.billed, false);
  }
  globalThis.fetch = real;
  assert.equal(calls, 0);
});

const fixed = (text, lang) => T.correctText(text, { lang }).correctedText;
await test('German: frequent mistakes are corrected', () => {
  for (const [a, b] of [
    ['Ich habe gestern ins Kino gegangen.', 'Ich bin gestern ins Kino gegangen.'],
    ['Ich bleibe hier, weil ich habe keine Zeit.', 'Ich bleibe hier, weil ich keine Zeit habe.'],
    ['Du hat recht.', 'Du hast recht.'], ['Ich fahre mit mein Bruder.', 'Ich fahre mit meinem Bruder.'],
    ['Ich weiß daß es stimmt.', 'Ich weiß, dass es stimmt.'],
  ]) assert.equal(fixed(a, 'de'), b);
});
await test('English: frequent mistakes are corrected', () => {
  for (const [a, b] of [
    ['She go to work.', 'She goes to work.'], ["I didn't went there.", "I didn't go there."],
    ['I am agree with you.', 'I agree with you.'], ['It depends of the weather.', 'It depends on the weather.'],
  ]) assert.equal(fixed(a, 'en'), b);
});
await test('correct sentences that look like mistakes stay untouched', () => {
  for (const t of ['Das ist das Buch, das du hast.', 'Er sagt, er habe keine Zeit.', 'Die junge Frau liest.', 'Mach etwas, das Freude macht.', 'Ich weiß nicht, was ihr essen wollt.'])
    assert.equal(fixed(t, 'de'), t);
  for (const t of ['Did she go home?', 'What does he do?', 'I saw many of the people is a common phrase.', 'If she were here, we could talk.', 'He can go.'])
    assert.equal(T.correctText(t, { lang: 'en' }).errors.length, 0, t);
});
await test('published exam texts give almost no false alarms (under 1 per 5,000 words)', () => {
  const run = (file, lang) => {
    const seen = new Set();
    const walk = (o, k) => {
      if (typeof o === 'string') { if (o.split(' ').length > 12 && !/^(id|voice|topicTag|passageId|type|correct|module|hash|url|origin|image|question|options|instruction|task)/.test(k || '')) seen.add(o); }
      else if (o && typeof o === 'object') for (const i in o) walk(o[i], Array.isArray(o) ? k : i);
    };
    walk(JSON.parse(read(file)));
    let w = 0; let e = 0;
    for (const t of seen) { w += t.split(/\s+/).length; e += T.correctText(t, { lang }).errors.length; }
    assert.ok(w > 20000, `${file}: too little text read (${w})`);
    assert.ok(e / w < 1 / 5000, `${file}: ${e} alarms in ${w} words`);
  };
  run('data/exams/de_B1.json', 'de'); run('data/exams/en_B1.json', 'en');
});

const TASK = 'Schreiben Sie eine E-Mail an Ihre Freundin Anna. Beschreiben Sie Ihren Urlaub, begründen Sie, warum das Hotel gut war, und machen Sie einen Vorschlag für ein Treffen.';
const GOOD = 'Liebe Anna,\nwie geht es dir? Ich bin gestern aus dem Urlaub zurückgekommen. Zuerst waren wir am Meer, dann haben wir die Stadt besucht. Das Hotel war sehr gut, weil das Frühstück lecker war und die Zimmer ruhig waren. Außerdem war das Personal freundlich. Trotzdem war das Wetter leider nicht immer schön. Ich möchte dir gern die Fotos zeigen, deshalb habe ich einen Vorschlag: Wollen wir uns am Samstag im Café treffen? Danach können wir zusammen spazieren gehen. Schreib mir bitte bald.\nViele Grüße\nTom';
await test('scores order texts sensibly: good > short; copied and wrong language fail', () => {
  const s = (userText) => T.evaluateWriting({ id: '1', teil: 1, task: TASK, userText, minWords: 80 }, { lang: 'de' });
  const good = s(GOOD);
  assert.ok(good.passed && good.totalScore <= 90, `good ${good.totalScore}`);
  assert.equal(good.ruleBased, true);
  assert.equal(Object.values(good.rubric).reduce((a, b) => a + b, 0), good.totalScore);
  assert.ok(!s('Liebe Anna, der Urlaub war gut.').passed);
  assert.ok(!s(`${TASK} ${TASK} ${TASK}`).passed, 'copied task');
  assert.ok(!s('Dear Anna, I was on holiday and it was very good because we had a nice hotel and the food was good. '.repeat(5)).passed, 'English text');
  assert.ok(!s('bla '.repeat(100)).passed, 'repeated word');
  const p3 = T.evaluateWriting({ teil: 3, task: TASK, userText: GOOD, minWords: 40 }, { lang: 'de' });
  assert.equal(p3.rubricMax.wortschatz, 30);
});
await test('speech transcripts are not penalised for missing punctuation', () => {
  const r = T.evaluateSpeaking({ teil: 1, situation: 'Treffen planen', transcript: 'ich denke wir treffen uns am samstag weil ich dann zeit habe' }, { lang: 'de' });
  assert.equal(r.errors.length, 0);
  assert.equal(r.criteria.length, 4);
});
await test('drills, coaching, phrases and partner always answer', () => {
  for (const lang of ['de', 'en']) {
    for (const category of ['wortstellung', 'kasus', 'artikel', 'other', 'unknown']) assert.ok(T.grammarDrill({ lang, category }).length >= 3);
    assert.ok(T.grammarCoaching(lang, []).topics.length);
    for (const p of T.phrases(['Haus', 'house', 'xyz'], { lang })) assert.ok(p.tokens.join(' ') === p.full && p.full.includes(p.blankToken));
    for (let teil = 1; teil <= 4; teil++) {
      const turns = [];
      for (let i = 0; i < 9; i++) {
        const text = T.partnerReply({ lang, teil, personaId: 'talkative', turns });
        assert.ok(text);
        turns.push({ role: 'partner', text }, { role: 'user', text: 'one two three four five six' });
      }
    }
  }
});
await test('dictionary: known traps, context and size of the approved word list', () => {
  const D = require('../js/engine/betaDictionary.js');
  const dict = Object.fromEntries(D.PAIRS.map((p) => [p, JSON.parse(read(`data/dictionary/${p}.json`))]));
  const t = (p, w, ctx = '') => D.find(dict[p], p.slice(0, 2), w, ctx)?.translation || '';
  assert.match(t('de-es', 'aufstehen'), /^levantarse/);
  assert.match(t('de-es', 'toll'), /genial/);
  assert.match(t('en-es', 'or'), /^o$/);
  assert.match(t('en-es', 'went'), /^ir$/);
  assert.match(t('de-en', 'Häuser'), /^house/);
  assert.match(t('de-en', 'Essen', 'Das Essen ist gut'), /food|meal/);
  assert.match(t('en-es', 'book', 'I want to book a room'), /reservar/);
  assert.match(t('en-es', 'book', 'This book is good'), /libro/);
  assert.match(t('de-es', 'Stadt'), /ciudad/);
  assert.equal(t('de-es', 'Müller'), '');
  assert.equal(t('de-es', 'Quatschwortxyz'), '');
  assert.equal(t('en-es', 'constructor'), '');
  for (const p of D.PAIRS) {
    const rows = Object.values(dict[p].entries);
    assert.ok(rows.length > 3000, `${p}: ${rows.length}`);
    assert.ok(dict[p].license.includes('BY-SA'));
    for (const [, text] of rows) assert.ok(text && !/https?:|<|undefined/.test(text), text);
    for (const ids of Object.values(dict[p].index)) for (const id of ids) assert.ok(dict[p].entries[id], id);
  }
});
await test('Pro and credits cannot be bought while AI is off', async () => {
  process.env.LC_AI_MODE = 'off';
  process.env.STRIPE_SECRET_KEY = 'x';
  for (const f of ['stripe-checkout', 'stripe-credit-checkout']) {
    const r = await require(`../netlify/functions/${f}.js`).handler({ httpMethod: 'POST', headers: {}, body: '{}' });
    assert.equal(r.statusCode, 503, f);
  }
});
await test('the page loads the switch first and the replacements last', () => {
  const html = read('index.html');
  const at = (s) => { const i = html.indexOf(s); assert.ok(i > 0, s); return i; };
  assert.ok(at('js/config/aiMode.js') < at('js/engine/offlineTutor.js'));
  assert.ok(at('js/bootstrap/betaNoAi.js') > html.lastIndexOf('js/bootstrap/appFeatures.js'));
  assert.ok(at('js/bootstrap/betaNoAi.js') > html.lastIndexOf('js/services/claudeClient.js'));
});
await test('nothing is replaced in the browser once AI is live', () => {
  const ctx = { LcAiMode: { aiLive: () => true }, window: {}, S: {} };
  vm.runInNewContext(read('js/bootstrap/betaNoAi.js'), ctx);
  assert.deepEqual(Object.keys(ctx.window), []);
});
// ── Reviewer 1, 30 Dec 2026 ──
await test('reviewer 1: the mistakes left on purpose are corrected', () => {
  for (const [a, b] of [
    ['Ich lebe hier seit zwei Monate.', 'Ich lebe hier seit zwei Monaten.'],
    ['Ich spreche mit den Besitzer.', 'Ich spreche mit dem Besitzer.'],
    ['Die Strasse ist lang.', 'Die Straße ist lang.'],
  ]) assert.equal(fixed(a, 'de'), b);
  for (const t of ['Ich finde das viele Essen gut.', 'Ich lerne seit das Kind schläft.'])
    assert.equal(fixed(t, 'de'), t);
});
await test('79 of about 80 words is long enough; an empty task counts as zero', () => {
  const core = require('../js/ui/exam/productionEvalCore.js');
  const fill = core.fillEmptyTasks || globalThis.ProductionEvalCore?.fillEmptyTasks;
  assert.equal(typeof fill, 'function');
  const parts = [{ aufgabe: 1, fieldId: 'a' }, { aufgabe: 2, fieldId: 'b' }];
  const out = fill([{ id: '1', aufgabe: 1, score: 84 }], parts, (p) => (p.fieldId === 'a' ? 'Text' : ''), true);
  assert.equal(out.length, 2);
  assert.equal(out.find((e) => e.empty)?.score, 0);
  const text = Array.from({ length: 79 }, () => 'Wort').join(' ') + '.';
  assert.doesNotMatch(JSON.stringify(T.evaluateWriting({ userText: text, minWords: 80 }, { lang: 'de' })), /Zu kurz/);
});
await test('weak areas do not move without new answers', () => {
  const store = new Map();
  const ctx = vm.createContext({ console, Date, Math, JSON, localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v), removeItem: (k) => store.delete(k) } });
  vm.runInContext(read('js/library/AnalyticsStore.js') + ';globalThis.A = AnalyticsStore;', ctx);
  const day = 86400000;
  const tag = (c, n) => ({ correct: c, total: n, streak: 0 });
  store.set('lc_mastery', JSON.stringify({ profiles: { g: { grammarTags: { dativ: tag(2, 5), futur: tag(3, 7), passiv: tag(1, 2), nebensatz: tag(4, 9) }, topicTags: {}, modules: {}, itemStats: {}, examsTaken: 3, lastUpdated: Date.now() - 6 * day } } }));
  const goal = { id: 'g', subject: 'de', level: 'B1' };
  const before = [...ctx.A.getWeakGrammarTags(goal)];
  assert.deepEqual(before, ['dativ', 'futur', 'nebensatz'], 'two answers are not enough to call a topic weak');
  ctx.A.recordExamResult(goal, {}, null, {});
  assert.deepEqual([...ctx.A.getWeakGrammarTags(goal)], before);
});
await test('a graded exam is always recorded and a resumed one keeps its time', () => {
  const ctx = vm.createContext({ Date, Math, window: {} });
  vm.runInContext(read('js/data/activityTrack.js'), ctx);
  const A = ctx.window.ActivityTrack;
  assert.equal(A.recordSession({ activityLog: [] }, { type: 'exam', sec: 12, score: 80 }).activityLog.length, 1);
  assert.equal(A.recordSession({ activityLog: [] }, { type: 'exam', sec: 12 }).activityLog.length, 0);
  A.beginSession('exam', 'g', 'x', 'k', '900');
  assert.ok(A.elapsedSec() >= 900);
});
await test('Texts asks only for parts that carry a text to read', () => {
  const src = read('netlify/functions/lib/textosPick.js');
  assert.match(src, /\[1, 2, 5\]/);
});
await test('the German sentences the reviewer reported are gone', () => {
  const bad = /günstigen Unterkunft für|Anwendung zu Schulen|, Pünktlich zu sein|Gerichte bearbeitet|niemand war leise|zu konflikten|neues zu erleben|Pragmatik des Reisens|Gartenarbeit Wissen/;
  for (const f of ['data/exams/de_B1.json', 'library/reusable-seed/de_B1.json', 'library/de/B1/questions.json']) assert.doesNotMatch(read(f), bad, f);
});

console.log(`\ntest-beta-no-ai: ${n} OK`);
