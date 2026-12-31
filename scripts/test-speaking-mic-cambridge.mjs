#!/usr/bin/env node
/**
 * 30 dic 2026, first real microphone test: the last phrase of every recording was written twice,
 * and a Cambridge speaking test with four answers came back "0% · not scored".
 * Run: node scripts/test-speaking-mic-cambridge.mjs
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const read = (p) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
let n = 0;
const test = (name, fn) => { fn(); n++; console.log('  ok', name); };
const res = (...xs) => xs.map(([t, isFinal = true]) => Object.assign([{ transcript: t }], { isFinal }));

function mic(initial = '') {
  const els = {};
  const el = (id) => (els[id] ||= { value: '', style: { setProperty() {} }, classList: { add() {}, remove() {} }, focus() {} });
  const recs = [];
  class SR { constructor() { recs.push(this); } start() {} stop() {} }
  const ctx = { console, setInterval: () => 1, clearInterval() {}, navigator: { userAgent: 'x' }, lcToast() {}, S: {}, document: { getElementById: el }, SpeechRecognition: SR };
  ctx.window = ctx;
  vm.runInNewContext(read('js/ui/exam/speakingMic.js'), ctx);
  ctx.initSpeakingMic('f', 'en');
  el('f').value = initial;
  return { ctx, ta: el('f'), start: () => { ctx.startSpeakingMic('f'); return recs.at(-1); }, stop: () => ctx.stopSpeakingMic('f') };
}

test('the final that arrives after Stop replaces the provisional text', () => {
  const m = mic();
  const r = m.start();
  r.onresult({ resultIndex: 0, results: res(['a family by the sea']) });
  r.onresult({ resultIndex: 1, results: res(['a family by the sea'], [' looking at the map', false]) });
  m.stop();
  r.onresult({ resultIndex: 1, results: res(['a family by the sea'], [' looking at the map']) });
  assert.equal(m.ta.value, 'a family by the sea looking at the map');
});

test('Android: cumulative finals are not added up', () => {
  const m = mic();
  m.start().onresult({ resultIndex: 0, results: res(['you cannot'], ['You cannot explain'], ['you cannot explain nothing']) });
  assert.equal(m.ta.value, 'you cannot explain nothing');
});

test('a second recording continues the text; a late result of the first is ignored', () => {
  const m = mic('Typed before.');
  const a = m.start();
  a.onresult({ resultIndex: 0, results: res(['one']) });
  m.stop();
  const b = m.start();
  a.onresult({ resultIndex: 0, results: res(['one one']) });
  b.onresult({ resultIndex: 0, results: res(['two']) });
  assert.equal(m.ta.value, 'Typed before. one two');
});

test('a correction by hand after Stop is respected', () => {
  const m = mic();
  const r = m.start();
  r.onresult({ resultIndex: 0, results: res(['I live in Lockhart', false]) });
  m.stop();
  m.ta.value = 'I live in Loja';
  r.onresult({ resultIndex: 0, results: res(['I live in Lockhart']) });
  assert.equal(m.ta.value, 'I live in Loja');
});

test('real repetitions inside one phrase are kept', () => {
  const m = mic();
  m.start().onresult({ resultIndex: 0, results: res(['it is very very good'], ['good for me']) });
  assert.equal(m.ta.value, 'it is very very good good for me');
});

test('examiner and partner lines are not scored as the learner\'s', () => {
  const T = require('../js/engine/offlineTutor.js');
  const own = 'I usually travel by bus because it is cheap.\nI prefer the mountains.';
  const mixed = 'Examiner: How do you travel?\nMe: I usually travel by bus because it is cheap.\nPartner: Nice.\nIch: I prefer the mountains.';
  const s = (transcript) => T.evaluateSpeaking({ teil: 1, situation: 'travel', transcript }, { lang: 'en' });
  assert.equal(s(mixed).transcript, own);
  assert.equal(s(mixed).score, s(own).score);
});

test('Cambridge exams send writing and speaking to be scored', () => {
  const MG = require('../js/ui/exam/moduleGrading.js');
  const PEC = require('../js/ui/exam/productionEvalCore.js');
  const bp = JSON.parse(read('library/blueprints/cambridge_B1.json'));
  assert.equal(MG.getGradingScope(bp, { lang: 'en', level: 'B1' }), 'cambridge-scale');
  assert.match(read('js/ui/exam/results.js'), /hasProdEval=\(modular\|\|wholeExam\|\|cambridge\)/);
  const mods = PEC.applyProductionEvalToModules({}, { ok: true, schreiben: [{ teil: 1, score: 80 }, { teil: 2, score: 60 }], sprechen: [{ score: 60 }, { score: 70 }] }, 60, MG);
  assert.equal(mods.schreiben.scorePct, 70, 'the two writing parts weigh the same');
  const sum = MG.summarizeExam(mods, { gradingScope: 'cambridge-scale', blueprint: bp });
  assert.equal(sum.modulesEvaluated, 2);
  assert.ok(sum.overallScale >= 140);
  assert.equal(sum.globalPassed, false, 'two of four skills are not a pass of the exam');
  const objective = { evaluated: true, scorePct: 70, passed: true };
  assert.equal(MG.summarizeExam({ ...mods, lesen: objective, horen: objective }, { gradingScope: 'cambridge-scale', blueprint: bp }).globalPassed, true);
});

test('English writing feedback has no German labels', () => {
  const T = require('../js/engine/offlineTutor.js');
  const r = T.evaluateWriting({ teil: 1, task: 'Write an email', userText: 'Dear Sam, she go to work every day.', minWords: 80 }, { lang: 'en' });
  assert.equal(r.grammarPoints[0].tag, 'verb forms');
});

test('no Cambridge exam shows internal task names as points to cover', () => {
  const B = require('../js/engine/sprechenBriefing.js');
  const brief = B.briefingForPart || B.SprechenBriefing?.briefingForPart || globalThis.SprechenBriefing.briefingForPart;
  const raw = JSON.parse(read('data/exams/en_B1.json'));
  let parts = 0;
  for (const e of Array.isArray(raw) ? raw : raw.exams) for (const p of e.sprechenParts || e.speakingParts) {
    parts++;
    const b = brief(p);
    assert.ok(b.intro, `${e.id} part ${p.teil}: no task text`);
    for (const x of b.bullets) assert.doesNotMatch(x, /^[a-z]+(_[a-z]+)*$/, `${e.id} part ${p.teil}`);
  }
  assert.equal(parts, 64);
});

test('every Cambridge Part 2 has its own photo, and describing it counts as on topic', () => {
  const T = require('../js/engine/offlineTutor.js');
  const seen = new Set();
  for (const e of JSON.parse(read('data/exams/en_B1.json'))) {
    const p = e.sprechenParts.find((x) => x.teil === 2);
    assert.ok(fs.statSync(new URL(`../${p.photoUrl}`, import.meta.url)).size > 20000, e.examId);
    seen.add(p.photoUrl);
    assert.ok(p.photoAlt.length > 80, e.examId);
    assert.doesNotMatch(p.situation, /It shows/, 'the task must not describe the photo');
  }
  assert.equal(seen.size, 16);
  const say = 'I think a father and his children play football with a ball because it is sunny and the mother watches';
  const task = { teil: 2, situation: 'Look at the photograph.', transcript: say };
  const on = T.evaluateSpeaking({ ...task, photoAlt: 'A family playing football. The father kicks the ball, the mother watches.' }, { lang: 'en' });
  const off = T.evaluateSpeaking({ ...task, photoAlt: 'A woman choosing peaches at a market stall.' }, { lang: 'en' });
  assert.ok(on.score > off.score);
});

console.log(`\ntest-speaking-mic-cambridge: ${n} OK`);
